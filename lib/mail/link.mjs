// Mail → firma + bağlam (fırsat ya da proje) eşleştirme (deterministik; yapay zekâ kullanmaz).
// Firma: 1) kişi e-postası  2) firma alan adı (genel sağlayıcılar hariç)  3) yazışma zinciri.
// Bağlam yalnız kanıtla bağlanır, sırayla (`link.contextBy`):
//   ref     — konuda fırsat no (DL-…), proje no (PRJ-…) ya da belge no (Q-/PI-/INV-/PL-…)
//   thread  — inReplyTo/references bağlı bir maile gidiyor → onun bağlamı
//   keyword — konuda firmanın açık proje/fırsatlarından tam olarak birinin `keywords[]`'ü geçiyor
// Kanıt yoksa mail yalnız firmaya bağlanır (bağlam triyajda verilir). "Firmanın tek açık fırsatı"
// tahmini 2026-10-26'da kaldırıldı: proje yazışmalarını teklif fırsatına yapıştırıyordu.
// Eşleşmeyen mail `link: null` kalır → ajan triyajı.
import fs from 'node:fs';
import path from 'node:path';
import { dirs, DOC_TYPES, isMailMeta } from '../paths.mjs';
import { loadAll, readJson, writeJson, listJsonFiles } from '../store.mjs';
import { mailConfig } from './config.mjs';

const CLOSED_DEAL = new Set(['won', 'lost']);
const CLOSED_PROJECT = new Set(['done', 'cancelled']);

/** Karşılaştırma için katlama: Türkçe küçük harf, ı→i, aksan/çengel düşer (LUMOSİS = Lumosis = LUMOSIS). */
export const fold = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Katlanmış metinde anahtar kelime, kelime sınırıyla ("mes" "mesaj"ın içinde eşleşmez). */
export function hasKeyword(foldedText, keyword) {
  const k = fold(keyword).trim();
  if (!k) return false;
  const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(foldedText);
}

export function buildIndex() {
  const { items: companies } = loadAll(dirs.companies);
  const { items: deals } = loadAll(dirs.deals);
  const { items: projects } = loadAll(dirs.projects);
  const byEmail = new Map();
  const byDomain = new Map();
  for (const c of companies) {
    for (const p of c.contacts || []) if (p.email) byEmail.set(p.email.toLowerCase(), c.id);
    for (const d of c.emailDomains || []) byDomain.set(d.toLowerCase().replace(/^@/, ''), c.id);
  }
  const docDeal = new Map();
  for (const folder of Object.values(DOC_TYPES)) {
    for (const d of loadAll(path.join(dirs.documents, folder)).items) if (d.number) docDeal.set(d.number.toUpperCase(), { dealId: d.dealId || null, projectId: d.projectId || null, companyId: d.companyId || null });
  }
  // Anahtar kelimeyle eşleşebilecek açık bağlamlar: fırsat yalnız kendi firmasında, proje müşteride ve ortaklarında
  const contexts = [];
  for (const d of deals) if (!CLOSED_DEAL.has(d.stage) && (d.keywords || []).length) contexts.push({ kind: 'deal', id: d.id, projectId: d.projectId || null, companies: new Set([d.companyId]), keywords: d.keywords });
  for (const p of projects) if (!CLOSED_PROJECT.has(p.status) && (p.keywords || []).length) contexts.push({ kind: 'project', id: p.id, companies: new Set([p.companyId, ...(p.partnerIds || [])]), keywords: p.keywords });
  return {
    byEmail, byDomain, docDeal, contexts,
    dealIds: new Set(deals.map((d) => d.id)), projectIds: new Set(projects.map((p) => p.id)),
    thread: new Map(), // messageId → { companyId, dealId, projectId } — linkAll doldurur
  };
}

const REF_RE = /\b(?:DL|PRJ|Q|PI|INV|PL)-\d{4}-\d{3,5}\b/gi;

/** Konudaki anahtar kelimeler: tek aday → o; proje + o projenin tek fırsatı → fırsat (daha özel); başka çoklu → yok. */
function keywordContext(subject, companyId, contexts) {
  const s = fold(subject);
  const hits = contexts.filter((c) => c.companies.has(companyId) && c.keywords.some((k) => hasKeyword(s, k)));
  if (hits.length === 1) return hits[0];
  const deals = hits.filter((h) => h.kind === 'deal');
  const projs = hits.filter((h) => h.kind === 'project');
  if (projs.length === 1 && deals.length === 1 && deals[0].projectId === projs[0].id) return deals[0];
  return null;
}

export function matchMail(mail, idx, freeDomains) {
  const own = new Set(); // karşı taraf adresleri
  const cands = mail.direction === 'out' ? [...(mail.to || []), ...(mail.cc || [])] : [mail.from, ...(mail.cc || [])];
  for (const a of cands) if (a?.address) own.add(a.address.toLowerCase());
  let companyId = null, matchedBy = null;
  for (const a of own) if (idx.byEmail.has(a)) { companyId = idx.byEmail.get(a); matchedBy = 'contact'; break; }
  if (!companyId) for (const a of own) {
    const dom = a.split('@')[1];
    if (dom && !freeDomains.has(dom) && idx.byDomain.has(dom)) { companyId = idx.byDomain.get(dom); matchedBy = 'domain'; break; }
  }

  let dealId = null, projectId = null, contextBy = null;
  // 1) konuda numara
  for (const ref of (mail.subject || '').match(REF_RE) || []) {
    const r = ref.toUpperCase();
    if (r.startsWith('DL-')) { if (idx.dealIds.has(r)) { dealId = r; break; } continue; }
    if (r.startsWith('PRJ-')) { if (idx.projectIds?.has(r)) { projectId = r; break; } continue; }
    const d = idx.docDeal.get(r);
    if (d) { dealId = d.dealId; projectId = d.dealId ? null : d.projectId; companyId ||= d.companyId; matchedBy ||= 'document-ref'; break; }
  }
  if (dealId || projectId) contextBy = 'ref';

  // 2) yazışma zinciri: en yakın ata önce (inReplyTo, sonra references sondan başa)
  if (idx.thread?.size) {
    const ids = [mail.inReplyTo, ...[...(mail.references || [])].reverse()].filter(Boolean);
    for (const id of ids) {
      const t = idx.thread.get(id);
      if (!t) continue;
      if (!companyId && t.companyId) { companyId = t.companyId; matchedBy = 'thread'; }
      if (!contextBy && (t.dealId || t.projectId)) { dealId = t.dealId || null; projectId = dealId ? null : t.projectId || null; contextBy = 'thread'; }
      if (companyId && contextBy) break;
    }
  }

  // 3) konuda anahtar kelime (yalnız firması bilinen mailde)
  if (!contextBy && companyId && idx.contexts?.length) {
    const c = keywordContext(mail.subject, companyId, idx.contexts);
    if (c) { if (c.kind === 'deal') dealId = c.id; else projectId = c.id; contextBy = 'keyword'; }
  }

  return companyId ? { companyId, dealId, projectId, matchedBy, contextBy } : null;
}

const ctxOf = (l) => ({ companyId: l.companyId || null, dealId: l.dealId || null, projectId: l.projectId || null });
const sameLink = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Eşleştirmenin okuduğu alanlar (bellekte yalnız bunlar tutulur; gövde okunup bırakılır). */
function headOf(f) {
  let m;
  try { m = readJson(f); } catch { return null; }
  return { f, date: m.date || '', messageId: m.messageId || null, inReplyTo: m.inReplyTo || null, references: m.references || [], direction: m.direction, from: m.from, to: m.to, cc: m.cc, subject: m.subject, link: m.link || null, triage: m.triage || null };
}

/**
 * link'i boş mailleri eşleştirir. `all:true` otomatik bağlanmışları da yeniden hesaplar (eşleşmeyenin
 * eski bağı silinir); `matchedBy: "manual"` bağa hiçbir zaman dokunmaz. Mailler tarih sırasıyla işlenir ki
 * cevap, aynı turda bağlanan atasının bağlamını alsın.
 */
export function linkAll({ all = false } = {}) {
  const cfg = mailConfig();
  const free = new Set((cfg.freeDomains || []).map((d) => d.toLowerCase()));
  const idx = buildIndex();
  let matched = 0, unmatched = 0, scanned = 0, changed = 0, pending = 0;
  if (!fs.existsSync(dirs.mail)) return { matched, unmatched, scanned, changed, pending };
  const heads = listJsonFiles(dirs.mail, { skip: ['att'] }).filter((f) => !isMailMeta(f)).map(headOf).filter(Boolean)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const keep = (h) => h.link && (h.link.matchedBy === 'manual' || !all);
  for (const h of heads) if (keep(h) && h.messageId) idx.thread.set(h.messageId, ctxOf(h.link));
  for (const h of heads) {
    scanned++;
    if (!h.triage) pending++;
    if (keep(h)) continue;
    const link = matchMail(h, idx, free);
    if (link) { matched++; if (h.messageId) idx.thread.set(h.messageId, ctxOf(link)); }
    else if (!h.triage) unmatched++;
    if (!sameLink(h.link, link)) {
      const m = readJson(h.f);
      m.link = link;
      writeJson(h.f, m);
      changed++;
    }
  }
  return { matched, unmatched, scanned, changed, pending };
}

function listMails(want, limit) {
  if (!fs.existsSync(dirs.mail)) return [];
  const out = [];
  for (const f of listJsonFiles(dirs.mail, { skip: ['att'] }).reverse()) {
    if (isMailMeta(f)) continue;
    try {
      const m = readJson(f);
      if (want(m)) out.push({
        file: f, date: m.date, direction: m.direction, from: m.from?.address, to: (m.to || []).map((t) => t.address).join(', '), subject: m.subject,
        ...(m.link ? { companyId: m.link.companyId, dealId: m.link.dealId || null, projectId: m.link.projectId || null, matchedBy: m.link.matchedBy, contextBy: m.link.contextBy || null } : {}),
      });
    } catch { /* bozuk dosya check-data'da görünür */ }
    if (out.length >= limit) break;
  }
  return out;
}

/** Eşleşmemiş ve triyajı yapılmamış mailler (firması bulunamayan). */
export const unmatchedMails = (limit = 50) => listMails((m) => !m.link && !m.triage, limit);

/** Triyajı yapılmamış bütün mailler, bağıyla — ajan bağlamı (fırsat / proje / talep / yalnız firma) burada verir. */
export const pendingMails = (limit = 50) => listMails((m) => !m.triage, limit);
