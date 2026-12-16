// Cockpit veri üreteci — data/** + günlük + planlar + senkron durumunu toplar, türetilmiş
// göstergeleri hesaplar ve cockpit/data.js'ye `window.__COCKPIT__ = {...};` olarak yazar.
// Sayfa (cockpit/index.html) yalnız çizer; hesap burada yapılır.
// Sözleşme: core/modules/core/data-model.md · core/modules/cockpit/cockpit.md
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ROOT, DATA, OUTPUT, RUNTIME, COCKPIT, dirs, DOC_TYPES, rel, isMailMeta, settingsFile } from '../paths.mjs';
import { readJson, listJsonFiles, writeText, exists, localDay } from '../store.mjs';
import { computeTotals, packingTotals, isOverdue } from '../documents/calc.mjs';
import { spamView, mailSig } from '../mail/spamlist.mjs';
import { previewKind } from '../mail/att/preview.mjs';
import { calendarEvents } from './calendar.mjs';

export const DATA_FILE = path.join(COCKPIT, 'data.js');
const MAIL_TEXT_MAX = 1500;
const NO_CONTACT_DAYS = 45; // "uzun süredir temas yok" eşiği (aktif müşteri/aday)
const EXPIRING_DAYS = 7; // teklif süresi dolmak üzere eşiği

const DEFAULT_STAGES = [
  { id: 'lead', label: 'Aday', probability: 10 },
  { id: 'qualified', label: 'Nitelikli', probability: 25 },
  { id: 'proposal', label: 'Teklif', probability: 50 },
  { id: 'negotiation', label: 'Pazarlık', probability: 75 },
  { id: 'won', label: 'Kazanıldı', probability: 100, closed: true },
  { id: 'lost', label: 'Kaybedildi', probability: 0, closed: true },
];

// ------------------------------------------------------------------ yardımcılar

function dayStr(d) { return d.toISOString().slice(0, 10); }
function addDays(s, n) { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return dayStr(d); }
function daysBetween(a, b) { return Math.round((Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86400000); }
const maxStr = (...xs) => xs.filter(Boolean).sort().pop() || null;
const addMoney = (bag, cur, amt) => { const c = cur || '—'; bag[c] = Math.round(((bag[c] || 0) + (Number(amt) || 0)) * 100) / 100; };

/** Bozuk JSON listeyi düşürmez; hata `errors`a gider. */
function loadDir(dir, errors, opts) {
  const out = [];
  for (const f of listJsonFiles(dir, opts)) {
    try {
      const v = readJson(f);
      if (v && typeof v === 'object' && !Array.isArray(v)) out.push({ ...v, __file: rel(f) });
      else errors.push({ file: rel(f), error: 'JSON nesne değil' });
    } catch (e) { errors.push({ file: rel(f), error: e.message.replace(/^.*?: /, '') }); }
  }
  return out;
}

function loadOne(file, errors, fallback = null) {
  if (!exists(file)) return fallback;
  try { return readJson(file); } catch (e) { errors.push({ file: rel(file), error: e.message.replace(/^.*?: /, '') }); return fallback; }
}

/** Markdown tablosunu (başlığı `headerRe` ile eşleşen ilk tablo) satır nesnelerine çevirir. */
function mdTable(text, headerRe, limit = Infinity) {
  const lines = text.split(/\r?\n/);
  const i = lines.findIndex((l) => headerRe.test(l));
  if (i === -1) return [];
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  const header = cells(lines[i]);
  const rows = [];
  for (let j = i + 2; j < lines.length && lines[j].trim().startsWith('|') && rows.length < limit; j++) {
    const c = cells(lines[j]);
    rows.push(Object.fromEntries(header.map((h, k) => [h, c[k] ?? ''])));
  }
  return rows;
}

function gitLog() {
  try {
    const r = spawnSync('git', ['log', '--date=short', '--pretty=format:%h\t%ad\t%an\t%s', '-15'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) return [];
    return r.stdout.split('\n').filter(Boolean).map((l) => { const [sha, date, author, ...s] = l.split('\t'); return { sha, date, author, subject: s.join('\t') }; });
  } catch { return []; }
}

function outputLinks(dirName, number) {
  const out = {};
  for (const ext of ['html', 'pdf']) {
    const f = path.join(OUTPUT, 'documents', dirName, `${number}.${ext}`);
    if (exists(f)) out[ext] = path.relative(COCKPIT, f).split(path.sep).join('/');
  }
  return out;
}

// ------------------------------------------------------------------ toplama

export function collect() {
  const errors = [];
  const today = localDay(); // yerel gün: görevin "bugün" kovası ve vade karşılaştırmaları makinenin takvimine göre
  const weekEnd = addDays(today, 7 - ((new Date(today).getUTCDay() + 6) % 7) - 1); // pazar
  const month = today.slice(0, 7);
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  const quarterStart = `${today.slice(0, 4)}-${String(q * 3 + 1).padStart(2, '0')}-01`;

  // ---- ayarlar
  const seller = loadOne(path.join(dirs.settings, 'seller.json'), errors);
  const pipeline = loadOne(settingsFile('pipeline.json'), errors) || {};
  const docSettings = loadOne(settingsFile('documents.json'), errors);
  const stages = Array.isArray(pipeline.stages) && pipeline.stages.length ? pipeline.stages : DEFAULT_STAGES;
  const staleDays = Number(pipeline.staleDays) || 14;
  const stageById = new Map(stages.map((s) => [s.id, s]));
  const isClosed = (st) => stageById.get(st)?.closed || st === 'won' || st === 'lost';

  // ---- kayıtlar
  const companies = loadDir(dirs.companies, errors);
  const deals = loadDir(dirs.deals, errors);
  const projects = loadDir(dirs.projects, errors);
  const activities = loadDir(dirs.activities, errors);
  const tasks = loadDir(dirs.tasks, errors);
  const products = loadDir(dirs.products, errors);
  const companyById = new Map(companies.map((c) => [c.id, c]));
  const nameOf = (id) => companyById.get(id)?.name || id || null;

  // ---- belgeler
  const documents = [];
  for (const [type, dirName] of Object.entries(DOC_TYPES)) {
    for (const d of loadDir(path.join(dirs.documents, dirName), errors)) {
      const base = {
        number: d.number || path.basename(d.__file, '.json'), type: d.type || type, date: d.date || null,
        status: d.status || 'draft', companyId: d.companyId || null, companyName: nameOf(d.companyId) || d.buyer?.name || null,
        dealId: d.dealId || null, projectId: d.projectId || null, currency: d.currency || null, refs: d.refs || {}, dueDate: d.dueDate || null,
        validUntil: d.validUntil || null, incoterm: d.incoterm || null, file: d.__file, links: outputLinks(dirName, d.number || path.basename(d.__file, '.json')),
      };
      if (type === 'packing-list') {
        const t = packingTotals(d);
        Object.assign(base, { packages: t.packages, netKg: t.netKg, grossKg: t.grossKg, volumeM3: t.volumeM3 });
      } else {
        const t = computeTotals(d);
        Object.assign(base, { total: t.total, paid: t.paid, balance: t.balance, itemCount: (d.items || []).length });
        if (type === 'invoice') base.overdue = isOverdue({ ...d, type: 'invoice' }, today);
        if (type === 'quote' && base.validUntil && !['accepted', 'cancelled', 'draft'].includes(base.status)) {
          const left = daysBetween(base.validUntil, today);
          base.expiry = left < 0 ? 'expired' : left <= EXPIRING_DAYS ? 'expiring' : null;
          base.daysLeft = left;
        }
      }
      documents.push(base);
    }
  }
  documents.sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.number.localeCompare(a.number));

  // ---- mailler
  const mails = [];
  const mailAccounts = new Set();
  const stored = { ids: new Set(), sigs: new Set() }; // spam görünümünde kayıtlı mailler tekrar listelenmez
  if (exists(dirs.mail)) {
    for (const acc of fs.readdirSync(dirs.mail, { withFileTypes: true })) {
      if (!acc.isDirectory() || acc.name.startsWith('.')) continue;
      mailAccounts.add(acc.name);
      for (const m of loadDir(path.join(dirs.mail, acc.name), errors, { skip: ['att', 'attachments'] })) {
        if (isMailMeta(m.__file)) continue;
        if (m.messageId) stored.ids.add(m.messageId);
        stored.sigs.add(mailSig(m));
        const text = String(m.text || '');
        const triage = m.triage?.status || null;
        mails.push({
          id: m.id || path.basename(m.__file, '.json'), account: m.account || acc.name, mailbox: m.mailbox || null,
          direction: m.direction || 'in', date: m.date || null, from: m.from || null, to: m.to || [], cc: m.cc || [],
          subject: m.subject || '(konu yok)', snippet: m.snippet || text.slice(0, 160),
          text: text.length > MAIL_TEXT_MAX ? text.slice(0, MAIL_TEXT_MAX) + ' …' : text, truncated: text.length > MAIL_TEXT_MAX,
          attachments: (m.attachments || []).map((a) => ({ filename: a.filename, size: a.size, path: a.path || null, kind: a.path ? previewKind(a.filename) : null, skipped: a.skipped || null })),
          companyId: m.link?.companyId || null, companyName: nameOf(m.link?.companyId), dealId: m.link?.dealId || null,
          projectId: m.link?.projectId || null, matchedBy: m.link?.matchedBy || null, contextBy: m.link?.contextBy || null, triage, triageNote: m.triage?.note || null,
          state: triage === 'ignored' ? 'ignored' : m.link?.companyId ? 'linked' : triage ? 'triaged' : 'unmatched',
          file: m.__file,
        });
      }
    }
  }
  mails.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  // ---- spam klasörü (sunucu, yalnız başlık) + elenen bülten — mail gövdesi yok
  const spam = { items: [], accounts: {} };
  for (const acc of mailAccounts) {
    try {
      const v = spamView(acc, stored, { limit: 300 });
      spam.accounts[acc] = { junk: v.junk, scannedAt: v.scannedAt, spam: v.spam.length, bulk: v.bulk.length };
      spam.items.push(...v.spam, ...v.bulk);
    } catch (e) { errors.push({ file: `data/mail/${acc}/spam.json`, error: e.message }); }
  }
  spam.items.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  // ---- fırsatlar
  const lastTouch = new Map(); // companyId → en yeni temas günü
  const touch = (id, d) => { if (id && d) lastTouch.set(id, maxStr(lastTouch.get(id), String(d).slice(0, 10))); };
  for (const a of activities) touch(a.companyId, a.date);
  for (const m of mails) touch(m.companyId, m.date);
  for (const d of documents) if (d.status !== 'draft') touch(d.companyId, d.date);

  const dealsOut = deals.map((d) => {
    const st = stageById.get(d.stage);
    const prob = d.probability ?? st?.probability ?? 0;
    const closed = isClosed(d.stage);
    const nextOverdue = !closed && d.nextStepDate && d.nextStepDate < today;
    const idle = !closed && d.updatedAt && daysBetween(today, d.updatedAt) > staleDays;
    const wonDate = d.stage === 'won' ? ([...(d.history || [])].reverse().find((h) => h.stage === 'won')?.date || d.updatedAt || d.expectedClose) : null;
    return {
      id: d.id || path.basename(d.__file, '.json'), title: d.title || '(başlıksız)', companyId: d.companyId || null, companyName: nameOf(d.companyId),
      projectId: d.projectId || null, stage: d.stage || 'lead', amount: Number(d.amount) || 0, currency: d.currency || '—', probability: prob, closed,
      expectedClose: d.expectedClose || null, owner: d.owner || null, products: d.products || [], nextStep: d.nextStep || null,
      nextStepDate: d.nextStepDate || null, lostReason: d.lostReason || null, history: d.history || [], updatedAt: d.updatedAt || null,
      wonDate, nextOverdue: !!nextOverdue, stale: !!(nextOverdue || idle || (!closed && !d.nextStep)), staleReason: nextOverdue ? 'sonraki adım tarihi geçti' : idle ? `${staleDays}+ gündür güncellenmedi` : !closed && !d.nextStep ? 'sonraki adım yok' : null,
      file: d.__file,
    };
  });

  const pipelineOpen = {}; const pipelineWeighted = {}; const wonMonth = {}; const wonQuarter = {};
  const byStage = stages.map((s) => ({ ...s, count: 0, totals: {} }));
  const stageIdx = new Map(byStage.map((s, i) => [s.id, i]));
  for (const d of dealsOut) {
    const s = byStage[stageIdx.get(d.stage)];
    if (s) { s.count++; addMoney(s.totals, d.currency, d.amount); }
    if (!d.closed) { addMoney(pipelineOpen, d.currency, d.amount); addMoney(pipelineWeighted, d.currency, d.amount * d.probability / 100); }
    if (d.stage === 'won' && d.wonDate) {
      if (d.wonDate.slice(0, 7) === month) addMoney(wonMonth, d.currency, d.amount);
      if (d.wonDate >= quarterStart) addMoney(wonQuarter, d.currency, d.amount);
    }
  }

  // ---- takip işleri
  const tasksOut = tasks.map((t) => {
    const open = (t.status || 'open') === 'open';
    const bucket = !open ? 'done' : !t.due ? 'later' : t.due < today ? 'overdue' : t.due === today ? 'today' : t.due <= weekEnd ? 'week' : 'later';
    return {
      id: t.id || path.basename(t.__file, '.json'), title: t.title || '(başlıksız)', due: t.due || null, status: t.status || 'open',
      priority: t.priority || 'normal', companyId: t.companyId || null, companyName: nameOf(t.companyId), dealId: t.dealId || null,
      type: t.type === 'request' ? 'request' : 'todo', projectId: t.projectId || null, requestedBy: t.requestedBy || null, notes: t.notes || null,
      owner: t.owner || null, source: t.source || null, doneAt: t.doneAt || null, bucket, file: t.__file,
    };
  }).sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));

  // ---- aktiviteler
  const activitiesOut = activities.map((a) => ({
    id: a.id || path.basename(a.__file, '.json'), date: a.date || null, type: a.type || 'note', direction: a.direction || null,
    companyId: a.companyId || null, companyName: nameOf(a.companyId), dealId: a.dealId || null, projectId: a.projectId || null, contact: a.contact || null,
    subject: a.subject || '', summary: a.summary || '', createdBy: a.createdBy || null,
    status: a.status || 'done', end: a.end || null, location: a.location || null, file: a.__file,
  })).sort((a, b) => String(b.date).localeCompare(String(a.date)));

  // ---- projeler (satılmış, yürüyen iş — hunide değil)
  const PROJECT_CLOSED = new Set(['done', 'cancelled']);
  const projectsOut = projects.map((p) => {
    const id = p.id || path.basename(p.__file, '.json');
    let lt = null;
    for (const x of [...mails, ...activities]) if (x.projectId === id && x.date) lt = maxStr(lt, String(x.date).slice(0, 10));
    const pt = tasksOut.filter((t) => t.projectId === id);
    return {
      id, title: p.title || '(başlıksız)', companyId: p.companyId || null, companyName: nameOf(p.companyId),
      partners: (p.partnerIds || []).map((cid) => ({ id: cid, name: nameOf(cid) })), status: p.status || 'active', closed: PROJECT_CLOSED.has(p.status),
      dealId: p.dealId || null, startDate: p.startDate || null, endDate: p.endDate || null, owner: p.owner || null, keywords: p.keywords || [], notes: p.notes || '',
      openRequests: pt.filter((t) => t.type === 'request' && t.status === 'open').length, openTasks: pt.filter((t) => t.status === 'open').length,
      mails: mails.filter((m) => m.projectId === id).length, deals: dealsOut.filter((d) => d.projectId === id).map((d) => d.id),
      lastTouch: lt, daysSinceTouch: lt ? daysBetween(today, lt) : null, updatedAt: p.updatedAt || null, file: p.__file,
    };
  }).sort((a, b) => Number(a.closed) - Number(b.closed) || String(b.lastTouch || '').localeCompare(String(a.lastTouch || '')) || a.title.localeCompare(b.title, 'tr'));

  // ---- firmalar
  const companiesOut = companies.map((c) => {
    const cd = dealsOut.filter((d) => d.companyId === c.id);
    const openDeals = cd.filter((d) => !d.closed);
    const openTotals = {}; for (const d of openDeals) addMoney(openTotals, d.currency, d.amount);
    const lt = lastTouch.get(c.id) || null;
    return {
      id: c.id || path.basename(c.__file, '.json'), name: c.name || c.id, type: c.type || 'prospect', status: c.status || 'active',
      country: c.country || null, city: c.city || null, address: c.address || null, taxId: c.taxId || null, website: c.website || null,
      emailDomains: c.emailDomains || [], contacts: c.contacts || [], tags: c.tags || [], source: c.source || null, owner: c.owner || null,
      notes: c.notes || '', openDeals: openDeals.length, openTotals, lastTouch: lt, daysSinceTouch: lt ? daysBetween(today, lt) : null,
      openTasks: tasksOut.filter((t) => t.companyId === c.id && t.status === 'open').length,
      projects: projectsOut.filter((p) => !p.closed && (p.companyId === c.id || p.partners.some((x) => x.id === c.id))).length, file: c.__file,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'tr'));

  // ---- alacaklar
  const receivable = {}; const overdueReceivable = {};
  for (const d of documents) {
    if (d.type !== 'invoice' || ['paid', 'cancelled', 'draft'].includes(d.status) || !(d.balance > 0.005)) continue;
    addMoney(receivable, d.currency, d.balance);
    if (d.overdue) addMoney(overdueReceivable, d.currency, d.balance);
  }

  const since7 = addDays(today, -7);
  const lists = {
    overdueTasks: tasksOut.filter((t) => t.bucket === 'overdue').map((t) => t.id),
    todayTasks: tasksOut.filter((t) => t.bucket === 'today').map((t) => t.id),
    weekTasks: tasksOut.filter((t) => t.bucket === 'week').map((t) => t.id),
    staleDeals: dealsOut.filter((d) => d.stale).map((d) => d.id),
    unmatchedMails: mails.filter((m) => m.state === 'unmatched').map((m) => m.id),
    overdueInvoices: documents.filter((d) => d.overdue).map((d) => d.number),
    expiringQuotes: documents.filter((d) => d.expiry).map((d) => d.number),
    noContact: companiesOut.filter((c) => c.status === 'active' && ['customer', 'prospect'].includes(c.type) && (c.daysSinceTouch == null || c.daysSinceTouch > NO_CONTACT_DAYS)).map((c) => c.id),
    nextSteps: dealsOut.filter((d) => !d.closed && d.nextStepDate && d.nextStepDate <= weekEnd).sort((a, b) => a.nextStepDate.localeCompare(b.nextStepDate)).map((d) => d.id),
  };

  const calendar = calendarEvents({ activities: activitiesOut, tasks: tasksOut, deals: dealsOut, documents, projects: projectsOut, today });

  const kpi = {
    pipelineOpen, pipelineWeighted, wonMonth, wonQuarter, receivable, overdueReceivable,
    openDeals: dealsOut.filter((d) => !d.closed).length,
    activeProjects: projectsOut.filter((p) => !p.closed).length,
    openRequests: tasksOut.filter((t) => t.type === 'request' && t.status === 'open').length,
    overdueTasks: lists.overdueTasks.length, todayTasks: lists.todayTasks.length, weekTasks: lists.weekTasks.length,
    mails7d: mails.filter((m) => m.date && m.date.slice(0, 10) >= since7).length,
    unmatchedMails: lists.unmatchedMails.length, staleDeals: lists.staleDeals.length,
    overdueInvoices: lists.overdueInvoices.length, expiringQuotes: lists.expiringQuotes.length,
    companies: companiesOut.length, customers: companiesOut.filter((c) => c.type === 'customer').length,
    docsMonth: documents.filter((d) => d.date && d.date.slice(0, 7) === month && d.status !== 'draft').length,
    calendarToday: calendar.filter((e) => e.date === today && e.status !== 'done' && e.status !== 'cancelled').length,
    plannedUpcoming: activitiesOut.filter((a) => a.status === 'planned' && String(a.date).slice(0, 10) >= today).length,
  };

  // ---- günlük, planlar, senkron
  const logFile = path.join(ROOT, 'docs/AGENT-LOG.md');
  const agentLog = exists(logFile) ? mdTable(fs.readFileSync(logFile, 'utf8'), /^\|\s*Tarih\s*\|/, 30) : [];
  const planFile = path.join(ROOT, 'docs/plans/README.md');
  const plans = exists(planFile) ? mdTable(fs.readFileSync(planFile, 'utf8'), /^\|\s*Plan\s*\|\s*Durum\s*\|/).filter((r) => r.Plan) : [];
  const lastSync = loadOne(path.join(RUNTIME, 'last-sync.json'), errors);
  const schedule = loadOne(path.join(RUNTIME, 'schedule.json'), errors);

  let mailConfigured = false;
  const mailCfg = path.join(ROOT, 'config/mail.json');
  if (exists(mailCfg)) { try { const c = readJson(mailCfg); mailConfigured = (c.accounts || []).some((a) => a.enabled !== false); } catch { /* yok say */ } }

  return {
    version: 1, today, weekEnd, month, quarterStart, dataDir: rel(DATA) || '.', staleDays, noContactDays: NO_CONTACT_DAYS,
    seller: seller ? { name: seller.name || null, shortName: seller.shortName || null } : null,
    settings: { stages, documents: docSettings ? { prefixes: docSettings.prefixes || {}, defaults: docSettings.defaults || {} } : null },
    kpi, lists, stages: byStage,
    companies: companiesOut, deals: dealsOut, projects: projectsOut, activities: activitiesOut, tasks: tasksOut, calendar,
    products: products.map((p) => ({ sku: p.sku, name: p.name, hsCode: p.hsCode || null, unitPrice: p.unitPrice ?? null, currency: p.currency || null, active: p.active !== false, file: p.__file })),
    documents, mails, mailAccounts: [...mailAccounts].sort(), mailConfigured, spam,
    agentLog, plans, gitLog: gitLog(), lastSync, schedule, errors,
  };
}

// ------------------------------------------------------------------ yazma

export function buildCockpit({ quiet } = {}) {
  const content = collect();
  const hash = crypto.createHash('sha1').update(JSON.stringify(content)).digest('hex').slice(0, 16);
  // Hash değişmediyse dosyadaki generatedAt korunur → dosyaya dokunulmaz.
  let generatedAt = new Date().toISOString();
  if (exists(DATA_FILE)) {
    const m = fs.readFileSync(DATA_FILE, 'utf8').match(/"hash":"([0-9a-f]+)","generatedAt":"([^"]+)"/);
    if (m && m[1] === hash) generatedAt = m[2];
  }
  const data = { hash, generatedAt, ...content };
  const text = `/* Üretilen dosya — elle düzenlenmez. node bin/sa.mjs cockpit build */\nwindow.__COCKPIT__ = ${JSON.stringify(data)};\n`;
  const changed = writeText(DATA_FILE, text);
  if (!quiet) console.log(`cockpit: ${rel(DATA_FILE)} ${changed ? 'güncellendi' : 'değişmedi'} (hash ${hash}, ${content.errors.length} veri hatası)`);
  return { file: DATA_FILE, data, hash, changed };
}
