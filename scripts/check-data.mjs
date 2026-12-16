#!/usr/bin/env node
/**
 * Veri denetleyicisi — data/** (sözleşme: core/modules/core/data-model.md)
 *   JSON geçerliliği · dosya adı = kimlik · zorunlu alanlar · sözlük değerleri ·
 *   kırık companyId/dealId/projectId referansları · belge tipi/klasör uyumu · mail bağları.
 * Kullanım: node scripts/check-data.mjs [--quiet]   (SA_DATA_DIR ile başka klasör)
 * Çıkış: hata varsa 1. Uyarılar çıkışı kırmaz.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA, dirs, DOC_TYPES, rel, isMailMeta, settingsFile } from '../lib/paths.mjs';
import { listJsonFiles, readJson, localDay } from '../lib/store.mjs';

const quiet = process.argv.includes('--quiet');
const errors = [];
const warnings = [];
const err = (f, m) => errors.push(`${rel(f)}: ${m}`);
const warn = (f, m) => warnings.push(`${rel(f)}: ${m}`);
const DATE_RE = /^\d{4}-\d{2}-\d{2}/;
const isDate = (s) => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(s));
const base = (f) => path.basename(f, '.json');

function load(dir, opts) {
  const out = [];
  for (const f of listJsonFiles(dir, opts)) {
    try { out.push({ f, d: readJson(f) }); } catch (e) { err(f, `geçersiz JSON — ${e.message.split('—').pop().trim()}`); }
  }
  return out;
}

const pipeline = readJson(settingsFile('pipeline.json'), { stages: [] }); // yoksa paketle gelen varsayılan
const STAGES = new Set((pipeline.stages || []).map((s) => s.id));
// pipeline.json / documents.json yoksa varsayılan geçerlidir (core/defaults/settings); künyenin varsayılanı yoktur.
if (!fs.existsSync(path.join(dirs.settings, 'seller.json'))) warn(path.join(dirs.settings, 'seller.json'), 'satıcı künyesi yok — core/defaults/settings/seller.json şablonundan doldurun');

const companies = load(dirs.companies);
const companyIds = new Set();
for (const { f, d } of companies) {
  if (d.id !== base(f)) err(f, `id (${d.id}) dosya adıyla aynı değil`);
  if (!d.name) err(f, 'name yok');
  if (!['customer', 'prospect', 'supplier', 'partner'].includes(d.type)) err(f, `type geçersiz: ${d.type}`);
  if (d.country && !/^[A-Z]{2}$/.test(d.country)) warn(f, `country ISO-2 değil: ${d.country}`);
  for (const c of d.contacts || []) if (c.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email)) warn(f, `kişi e-postası geçersiz: ${c.email}`);
  companyIds.add(d.id);
}
const refCompany = (f, id) => { if (id && !companyIds.has(id)) err(f, `companyId bulunamadı: ${id}`); };

const deals = load(dirs.deals);
const dealIds = new Set(deals.map(({ d }) => d.id));
for (const { f, d } of deals) {
  if (d.id !== base(f)) err(f, `id (${d.id}) dosya adıyla aynı değil`);
  if (!d.title) err(f, 'title yok');
  if (!d.companyId) err(f, 'companyId yok'); else refCompany(f, d.companyId);
  if (STAGES.size && !STAGES.has(d.stage)) err(f, `stage pipeline.json'da yok: ${d.stage}`);
  if (d.amount != null && typeof d.amount !== 'number') err(f, 'amount sayı olmalı');
  if (d.currency && !/^[A-Z]{3}$/.test(d.currency)) err(f, `currency ISO-4217 değil: ${d.currency}`);
  if (d.stage === 'lost' && !d.lostReason) warn(f, 'kaybedilen fırsatta lostReason yok');
}
const refDeal = (f, id) => { if (id && !dealIds.has(id)) err(f, `dealId bulunamadı: ${id}`); };

const PROJECT_STATUS = ['planned', 'active', 'on-hold', 'done', 'cancelled'];
const projects = load(dirs.projects);
const projectIds = new Set(projects.map(({ d }) => d.id));
for (const { f, d } of projects) {
  if (d.id !== base(f)) err(f, `id (${d.id}) dosya adıyla aynı değil`);
  if (!d.title) err(f, 'title yok');
  if (!d.companyId) err(f, 'companyId yok'); else refCompany(f, d.companyId);
  if (!PROJECT_STATUS.includes(d.status)) err(f, `status geçersiz: ${d.status}`);
  for (const id of d.partnerIds || []) refCompany(f, id);
  refDeal(f, d.dealId);
  if (d.keywords != null && (!Array.isArray(d.keywords) || d.keywords.some((k) => typeof k !== 'string' || !k.trim()))) err(f, 'keywords boş olmayan metin dizisi olmalı');
  for (const k of ['startDate', 'endDate']) if (d[k] && !isDate(d[k])) err(f, `${k} geçersiz: ${d[k]}`);
}
const refProject = (f, id) => { if (id && !projectIds.has(id)) err(f, `projectId bulunamadı: ${id}`); };
for (const { f, d } of deals) {
  refProject(f, d.projectId);
  if (d.keywords != null && (!Array.isArray(d.keywords) || d.keywords.some((k) => typeof k !== 'string' || !k.trim()))) err(f, 'keywords boş olmayan metin dizisi olmalı');
}

for (const { f, d } of load(dirs.tasks)) {
  if (d.id !== base(f)) err(f, `id (${d.id}) dosya adıyla aynı değil`);
  if (!d.title) err(f, 'title yok');
  if (d.due && !isDate(d.due)) err(f, `due geçersiz: ${d.due}`);
  if (!['open', 'done', 'cancelled'].includes(d.status)) err(f, `status geçersiz: ${d.status}`);
  if (d.type != null && !['todo', 'request'].includes(d.type)) err(f, `type geçersiz: ${d.type}`);
  if (d.type === 'request' && !d.projectId && !d.companyId) warn(f, 'talepte projectId ya da companyId yok');
  refCompany(f, d.companyId); refDeal(f, d.dealId); refProject(f, d.projectId);
}

for (const { f, d } of load(dirs.activities)) {
  if (d.id !== base(f)) err(f, `id (${d.id}) dosya adıyla aynı değil`);
  if (!isDate(d.date)) err(f, `date geçersiz: ${d.date}`);
  if (!['call', 'meeting', 'visit', 'fair', 'note', 'email'].includes(d.type)) err(f, `type geçersiz: ${d.type}`);
  if (d.status != null && !['planned', 'done', 'cancelled'].includes(d.status)) err(f, `status geçersiz: ${d.status}`);
  if (d.end != null && (!isDate(d.end) || (isDate(d.date) && Date.parse(d.end) < Date.parse(d.date)))) err(f, `end geçersiz ya da başlangıçtan önce: ${d.end}`);
  if (d.status === 'planned' && isDate(d.date) && String(d.date).slice(0, 10) < localDay()) warn(f, 'tarihi geçmiş planlanan görüşme — yapıldıysa status: done + summary, yapılmadıysa cancelled');
  refCompany(f, d.companyId); refDeal(f, d.dealId); refProject(f, d.projectId);
}

for (const { f, d } of load(dirs.products)) {
  if (d.sku !== base(f)) err(f, `sku (${d.sku}) dosya adıyla aynı değil`);
  if (!d.name) err(f, 'name yok');
}

const docNumbers = new Set();
const docs = [];
for (const [type, folder] of Object.entries(DOC_TYPES)) {
  for (const x of load(path.join(dirs.documents, folder))) { docs.push({ ...x, type }); docNumbers.add(x.d.number); }
}
for (const { f, d, type } of docs) {
  if (d.number !== base(f)) err(f, `number (${d.number}) dosya adıyla aynı değil`);
  if (d.type !== type) err(f, `type (${d.type}) klasörle uyuşmuyor (${type})`);
  if (!isDate(d.date)) err(f, 'date geçersiz');
  if (!d.companyId && !d.buyer) err(f, 'companyId ya da buyer gerekli');
  refCompany(f, d.companyId); refDeal(f, d.dealId); refProject(f, d.projectId);
  if (type === 'packing-list') { if (!(d.packages || []).length) warn(f, 'koli yok'); }
  else {
    if (!(d.items || []).length) warn(f, 'kalem yok');
    if (!d.currency) err(f, 'currency yok');
    for (const [i, it] of (d.items || []).entries()) if (typeof it.qty !== 'number' || typeof it.unitPrice !== 'number') err(f, `kalem ${i + 1}: qty/unitPrice sayı olmalı`);
  }
  for (const [k, v] of Object.entries(d.refs || {})) if (k !== 'customerOrder' && v && !docNumbers.has(v)) warn(f, `refs.${k} belgesi bulunamadı: ${v}`);
  if (!['draft', 'issued', 'sent', 'accepted', 'paid', 'cancelled'].includes(d.status)) err(f, `status geçersiz: ${d.status}`);
}

// Yerel spam listesi (data/settings/spam-list.json): her girdi { match: "adres" | "@alanadi" }
{
  const f = path.join(dirs.settings, 'spam-list.json');
  if (fs.existsSync(f)) {
    let l; try { l = readJson(f); } catch (e) { err(f, `JSON okunamadı: ${e.message}`); }
    for (const k of ['block', 'allow']) for (const e of l?.[k] || []) if (!/^[^@\s]*@[^@\s]+\.[^@\s]+$/.test(String(e?.match || ''))) err(f, `${k}: match geçersiz: ${JSON.stringify(e)}`);
  }
}

let mailCount = 0;
for (const { f, d } of load(dirs.mail, { skip: ['att'] })) {
  if (isMailMeta(f)) continue;
  mailCount++;
  if (!d.id || !d.date || !d.from) err(f, 'mail kaydı eksik (id/date/from)');
  if (d.link) { if (d.link.companyId && !companyIds.has(d.link.companyId)) warn(f, `link.companyId bulunamadı: ${d.link.companyId}`); if (d.link.dealId && !dealIds.has(d.link.dealId)) warn(f, `link.dealId bulunamadı: ${d.link.dealId}`); if (d.link.projectId && !projectIds.has(d.link.projectId)) warn(f, `link.projectId bulunamadı: ${d.link.projectId}`); }
}

if (!quiet) for (const w of warnings) console.log(`⚠  ${w}`);
for (const e of errors) console.log(`✖  ${e}`);
console.log(`check-data (${rel(DATA)}): ${companies.length} firma, ${deals.length} fırsat, ${projects.length} proje, ${docs.length} belge, ${mailCount} mail — ${errors.length} hata, ${warnings.length} uyarı`);
process.exitCode = errors.length ? 1 : 0;
