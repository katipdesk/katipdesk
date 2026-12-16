// Apple Notes → data/** içe aktarımı (plan: docs/plans/takvim.md Faz 4). Tekrar çalıştırılabilir:
// her kayıt `notesKey` taşır; var olan kayıt yeniden yazılmaz (kullanıcının sonradan yaptığı değişiklik —
// iş açma/kapama, fırsat aşaması — korunur), yalnız yeni görüşme ve madde eklenir.
//
// Eşleme (kullanıcı, 2026-10-28):
//   Notes klasörü → firma tipi (+ fırsat): Müşteriler → customer · Partner → partner ·
//   Fırsatlar → prospect + açık fırsat (lead) · Kaybedilen → prospect + kaybedilen fırsat · diğer → prospect.
//   Klasör bilgisi firmada `tags: ["notes:<klasör>"]` olarak kalır.
//   [GG.AA.YYYY SS:DD - Tür] → aktivite; checklist maddesi → takip işi, **status: done** (işaret okunamıyor —
//   kullanıcı gerekenleri yeniden açar), vade yok, alt maddeler işin notu. [Bakım Anlaşması] iş açmaz
//   (bakım takibi istenmiyor). [Notlar] metni → firma `notes`.
import path from 'node:path';
import { dirs, rel, settingsFile } from '../paths.mjs';
import { loadAll, readJson, writeJson, exists, slugify, nextNumber, today as todayFn } from '../store.mjs';
import { parseNote, treeText } from './parse.mjs';

const FOLDER = {
  'Müşteriler': { type: 'customer', deal: null },
  Partner: { type: 'partner', deal: null },
  'Fırsatlar': { type: 'prospect', deal: 'lead' },
  Kaybedilen: { type: 'prospect', deal: 'lost' },
};
const TYPE_RANK = { customer: 3, partner: 2, prospect: 1 };
const fold = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const TZ = '+03:00'; // Türkiye, yaz saati yok
const BY = 'claude-opus-5.5';

/** Notes başlığındaki firma adını mevcut firmaya bağlar: kimlik = slug, ya da ad aynı / adla başlıyor. */
export function matchCompany(name, companies) {
  const s = slugify(name);
  const f = fold(name);
  return companies.find((c) => c.id === s) || companies.find((c) => fold(c.name) === f)
    || (f.length >= 4 ? companies.find((c) => fold(c.name).startsWith(f + ' ')) : null) || null;
}

/** Maddedeki #etiketler: #acil → yüksek öncelik; başlıktan çıkarılır. */
export function itemTitle(text) {
  const tags = (text.match(/#[\p{L}\p{N}_]+/gu) || []).map((t) => t.slice(1).toLocaleLowerCase('tr'));
  const title = text.replace(/\s*#[\p{L}\p{N}_]+/gu, '').trim();
  return { title: title || text, priority: tags.includes('acil') ? 'high' : 'normal', tags };
}

/** Notlardan yazılacak kayıtların planı (yazmaz). `ctx`: mevcut kayıtlar. */
export function planImport(notes, ctx) {
  const today = ctx.today;
  const companies = [...ctx.companies];
  const deals = [...ctx.deals];
  const byKey = (arr) => new Map(arr.filter((x) => x.notesKey).map((x) => [x.notesKey, x]));
  const actKeys = byKey(ctx.activities);
  const taskKeys = byKey(ctx.tasks);
  const out = { companies: [], deals: [], activities: [], tasks: [], skipped: { activities: 0, tasks: 0 } };
  const usedActIds = new Set(ctx.activities.map((a) => a.id));
  let taskNo = ctx.nextTask;
  const nextTaskId = () => `T-${ctx.year}-${String(taskNo++).padStart(4, '0')}`;
  let dealNo = ctx.nextDeal;

  for (const note of notes) {
    const p = parseNote(note);
    if (!p.company) continue;
    if (ctx.skip?.has(slugify(p.company))) { out.skipped.notes = (out.skipped.notes || 0) + 1; continue; }
    const fm = FOLDER[note.folder] || { type: 'prospect', deal: null };
    const tag = `notes:${note.folder || '?'}`;

    // ---- firma
    let co = matchCompany(p.company, companies);
    if (!co) {
      co = {
        id: slugify(p.company), name: p.company, type: fm.type, status: 'active',
        country: null, city: null, address: null, taxId: null, website: null, emailDomains: [], contacts: [],
        tags: [tag], source: `Apple Notes / ${note.folder}`, owner: ctx.owner || null,
        notes: p.notes ? `Apple Notes [Notlar]:\n${p.notes}` : '', notesKey: `note:${note.id}`,
        createdAt: today, updatedAt: today,
      };
      companies.push(co);
      out.companies.push({ action: 'create', record: co });
    } else {
      const upd = { ...co };
      let changed = false;
      if (!(upd.tags || []).includes(tag)) { upd.tags = [...(upd.tags || []), tag]; changed = true; }
      if (TYPE_RANK[fm.type] > (TYPE_RANK[upd.type] || 0) && upd.type !== 'supplier') { upd.type = fm.type; changed = true; }
      if (p.notes && !String(upd.notes || '').includes('Apple Notes [Notlar]')) { upd.notes = [upd.notes, `Apple Notes [Notlar]:\n${p.notes}`].filter(Boolean).join('\n\n'); changed = true; }
      if (changed) {
        upd.updatedAt = today;
        Object.assign(co, upd);
        const prev = out.companies.find((x) => x.record.id === co.id);
        if (prev) prev.record = co; else out.companies.push({ action: 'update', record: co });
      }
    }

    // ---- fırsat (Fırsatlar / Kaybedilen klasörü)
    let dealId = null;
    // Firma artık aday değilse (kullanıcı iş ortağı/müşteri yaptı) Notes klasöründen fırsat açılmaz.
    if (fm.deal && co.type === 'prospect') {
      const key = `note:${note.id}:deal`;
      let d = deals.find((x) => x.notesKey === key);
      if (!d) {
        const dates = p.activities.map((a) => a.date).sort();
        const first = dates[0] || note.created.slice(0, 10);
        const last = dates[dates.length - 1] || note.modified.slice(0, 10);
        const id = `DL-${ctx.year}-${String(dealNo++).padStart(4, '0')}`;
        d = {
          id, title: `${p.company} – fırsat (Notes)`, companyId: co.id, stage: fm.deal,
          amount: null, currency: null, probability: null, expectedClose: null, owner: ctx.owner || null, products: [],
          nextStep: null, nextStepDate: null, lostReason: fm.deal === 'lost' ? '? — Apple Notes "Kaybedilen" klasöründeydi, neden yazılmamış' : null,
          history: fm.deal === 'lost'
            ? [{ date: first, stage: 'lead', note: 'Apple Notes kaydı başladı' }, { date: last, stage: 'lost', note: 'Apple Notes "Kaybedilen" klasöründe (tarih: son görüşme ya da notun son değişikliği ?)' }]
            : [{ date: first, stage: 'lead', note: 'Apple Notes "Fırsatlar" klasöründen aktarıldı; konu, aşama ve tutar ?' }],
          notes: 'Apple Notes içe aktarımı (2026-10-28). Konu ve tutar kullanıcı tarafından doldurulacak (?).',
          notesKey: key, createdAt: today, updatedAt: today,
        };
        deals.push(d);
        out.deals.push({ action: 'create', record: d });
      }
      dealId = d.id;
    }

    // ---- görüşmeler + maddeler
    for (const a of p.activities) {
      const key = `note:${note.id}:${a.date}${a.time ? ' ' + a.time : ''} ${a.rawType}`;
      let act = actKeys.get(key);
      const ctxLink = ctx.linkFor?.(co.id, a.date) || {};
      if (!act) {
        // aynı firmanın aynı günündeki, Notes'tan gelmemiş tek kayıt (elle açılmış) → onu zenginleştir
        const twin = ctx.activities.find((x) => !x.notesKey && x.companyId === co.id && String(x.date).slice(0, 10) === a.date);
        const top = a.items[0]?.text;
        const subject = a.type === 'note' ? a.rawType : (a.extra || (top ? itemTitle(top).title.slice(0, 90) : '') || a.rawType);
        const summary = [a.lines.join('\n'), treeText(a.items)].filter(Boolean).join('\n');
        if (twin) {
          act = { ...twin, notesKey: key, summary: [twin.summary, summary && `Apple Notes:\n${summary}`].filter(Boolean).join('\n\n'), source: 'apple-notes' };
          out.activities.push({ action: 'update', record: act });
        } else {
          let id = `${a.date}-${co.id}-${slugify(a.rawType, 20)}`;
          for (let k = 2; usedActIds.has(id); k++) id = `${a.date}-${co.id}-${slugify(a.rawType, 20)}-${k}`;
          usedActIds.add(id);
          act = {
            id, date: a.time ? new Date(`${a.date}T${a.time}:00${TZ}`).toISOString().replace(/\.\d{3}Z$/, 'Z') : a.date,
            type: a.type, status: a.status, ...(a.location ? { location: a.location } : {}),
            companyId: co.id, dealId: dealId || ctxLink.dealId || null, projectId: ctxLink.projectId || null, contact: null,
            subject, summary,
            createdBy: BY, createdAt: today, source: 'apple-notes', notesKey: key,
          };
          out.activities.push({ action: 'create', record: act });
        }
        actKeys.set(key, act);
      } else out.skipped.activities++;
      const actFile = rel(act.__file ? path.resolve(act.__file) : path.join(dirs.activities, String(act.date).slice(0, 4), `${act.id}.json`));

      a.items.forEach((it, i) => {
        const tkey = `${key}#${i}:${it.text.slice(0, 60)}`;
        if (taskKeys.has(tkey)) { out.skipped.tasks++; return; }
        const { title, priority } = itemTitle(it.text);
        const sub = treeText(it.children);
        const t = {
          id: nextTaskId(), title, type: fm.type === 'customer' ? 'request' : 'todo', due: null, status: 'done', priority,
          companyId: co.id, dealId: dealId || ctxLink.dealId || null, projectId: ctxLink.projectId || null, owner: ctx.owner || null,
          source: actFile,
          notes: [sub, `Apple Notes ${a.date} ${a.rawType} görüşmesinden. İşaret okunamadığı için "bitti" aktarıldı (kullanıcı kararı) — sürüyorsa status: open.`].filter(Boolean).join('\n'),
          doneAt: null, notesKey: tkey, createdAt: a.date, updatedAt: today,
        };
        taskKeys.set(tkey, t);
        out.tasks.push({ action: 'create', record: t });
      });
    }

    // [Bakım Anlaşması] satırı iş açmaz (kullanıcı, 2026-10-28: bakım takibi istenmiyor); metin firma notunda kalır.
  }
  return out;
}

/**
 * Görüşmenin bağlamı, kanıtla: firmanın tek açık projesi varsa ve görüşme projenin başlangıcından sonraysa
 * proje; öncesindeyse projeyi doğuran (kazanılan) fırsat. Başka durumda bağlam yok (tahmin yok).
 */
export function projectLinker(projects) {
  const by = new Map();
  for (const p of projects) {
    if (['done', 'cancelled'].includes(p.status) || !p.startDate) continue;
    by.set(p.companyId, by.has(p.companyId) ? null : p); // iki proje → belirsiz
  }
  return (companyId, date) => {
    const p = by.get(companyId);
    if (!p) return {};
    return date >= p.startDate ? { projectId: p.id } : p.dealId ? { dealId: p.dealId } : {};
  };
}

/** Yeni kayıtların sahibi: `data/settings/pipeline.json` → `defaultOwner` (yoksa boş). Koda kişi adı yazılmaz. */
export const defaultOwner = () => readJson(settingsFile('pipeline.json'), {})?.defaultOwner || null;

/** Mevcut kayıtları okur, planı yapar, `dryRun` değilse yazar. Dönen: sayılar + yazılan dosyalar. */
export function importNotes(notes, { dryRun = false, skip = [], owner = defaultOwner(), linkFor = projectLinker(loadAll(dirs.projects).items) } = {}) {
  const today = todayFn();
  const year = Number(today.slice(0, 4));
  const num = (dir, prefix) => Number(nextNumber(dir, prefix, year).split('-').pop());
  const ctx = {
    today, year, linkFor, owner, skip: new Set(skip.map((x) => slugify(x))),
    companies: loadAll(dirs.companies).items, deals: loadAll(dirs.deals).items,
    activities: loadAll(dirs.activities).items, tasks: loadAll(dirs.tasks).items,
    nextTask: num(dirs.tasks, 'T'), nextDeal: num(dirs.deals, 'DL'),
  };
  const plan = planImport(notes, ctx);
  const strip = ({ __file, ...r }) => r;
  const written = [];
  if (!dryRun) {
    for (const { record } of plan.companies) { const f = path.join(dirs.companies, `${record.id}.json`); writeJson(f, strip(record)); written.push(rel(f)); }
    for (const { record } of plan.deals) { const f = path.join(dirs.deals, `${record.id}.json`); writeJson(f, strip(record)); written.push(rel(f)); }
    for (const { record } of plan.activities) {
      const f = record.__file ? path.resolve(record.__file) : path.join(dirs.activities, String(record.date).slice(0, 4), `${record.id}.json`);
      writeJson(f, strip(record)); written.push(rel(f));
    }
    for (const { record } of plan.tasks) { const f = path.join(dirs.tasks, `${record.id}.json`); writeJson(f, strip(record)); written.push(rel(f)); }
  }
  const count = (arr) => arr.reduce((a, x) => { a[x.action] = (a[x.action] || 0) + 1; return a; }, {});
  return {
    dryRun, notes: notes.length,
    companies: count(plan.companies), deals: count(plan.deals), activities: count(plan.activities), tasks: count(plan.tasks), skipped: plan.skipped,
    written: written.length,
    preview: dryRun ? { companies: plan.companies.map((x) => `${x.action} ${x.record.id} (${x.record.type})`), deals: plan.deals.map((x) => `${x.record.id} ${x.record.companyId} ${x.record.stage}`) } : undefined,
  };
}
