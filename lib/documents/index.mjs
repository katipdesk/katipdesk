// Ticari belge API'si — bin/sa.mjs ve diğer betikler yalnız bu dosyayı import eder.
// Sözleşme: core/modules/core/data-model.md §3.6 · ayrıntı: core/modules/documents/documents.md
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, OUTPUT, dirs, DOC_TYPES, rel, settingsFile } from '../paths.mjs';
import { readJson, writeJson, writeText, listJsonFiles, nextNumber, today, exists } from '../store.mjs';
import { computeTotals, packingTotals } from './calc.mjs';
import { renderHtml, buyerFromCompany, logoDataUri } from './render.mjs';
import { htmlToPdf, findBrowser } from './pdf.mjs';
import { warn } from '../log.mjs';

const DEFAULT_PREFIXES = { quote: 'Q', proforma: 'PI', invoice: 'INV', 'packing-list': 'PL' };
const FOLDER_TO_TYPE = Object.fromEntries(Object.entries(DOC_TYPES).map(([t, f]) => [f, t]));
const MAX_SPLIT = 50; // çeki listesi önerisinde adet başına koli üst sınırı

const docSettings = () => readJson(settingsFile('documents.json'), {});
const sellerOf = () => readJson(path.join(dirs.settings, 'seller.json'), {});
const companyFile = (id) => path.join(dirs.companies, `${id}.json`);
const loadCompany = (id) => (id ? readJson(companyFile(id), null) : null);
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

function assertType(type) {
  if (!DOC_TYPES[type]) throw new Error(`Bilinmeyen belge tipi: ${type} (geçerli: ${Object.keys(DOC_TYPES).join(', ')})`);
}

/**
 * Belge referansını JSON dosya yoluna çevirir.
 * Kabul: dosya yolu · "invoices/INV-2026-0001" · "invoice/INV-2026-0001" · "INV-2026-0001".
 */
export function resolveDocRef(ref) {
  if (!ref) throw new Error('Belge referansı boş');
  const s = String(ref).replace(/\\/g, '/').replace(/\.json$/i, '');
  for (const cand of [String(ref), path.resolve(ROOT, String(ref)), path.resolve(String(ref))]) {
    if (cand.endsWith('.json') && exists(cand) && fs.statSync(cand).isFile()) return path.resolve(cand);
  }
  const parts = s.split('/').filter(Boolean);
  if (parts.length >= 2) {
    const folderKey = parts[parts.length - 2];
    const folder = DOC_TYPES[folderKey] || (FOLDER_TO_TYPE[folderKey] ? folderKey : null);
    if (folder) {
      const f = path.join(dirs.documents, folder, `${parts[parts.length - 1]}.json`);
      if (exists(f)) return f;
    }
  }
  const number = parts[parts.length - 1];
  for (const folder of Object.values(DOC_TYPES)) {
    const f = path.join(dirs.documents, folder, `${number}.json`);
    if (exists(f)) return f;
  }
  throw new Error(`Belge bulunamadı: ${ref}`);
}

export const loadDocument = (ref) => readJson(resolveDocRef(ref));

/** Kaynak belgenin refs anahtarı (packing-list → packingList). */
const refKey = (type) => (type === 'packing-list' ? 'packingList' : type);

function productOf(sku) {
  if (!sku) return null;
  return readJson(path.join(dirs.products, `${sku}.json`), null);
}

/** Fatura/proforma kalemlerinden çeki listesi kolileri önerir (düzenlenmek üzere). */
function suggestPackages(items) {
  const packages = [];
  let n = 0;
  for (const it of items || []) {
    const p = productOf(it.sku);
    const qty = Number(it.qty) || 0;
    const base = { sku: it.sku || null, description: it.description || p?.description || '', unit: it.unit || p?.unit || 'pcs' };
    const type = p?.packageType || 'package';
    if (Number.isInteger(qty) && qty >= 1 && qty <= MAX_SPLIT && p && (p.netWeightKg || p.grossWeightKg)) {
      for (let i = 0; i < qty; i++) {
        packages.push({
          no: String(++n), type,
          items: [{ ...base, qty: 1 }],
          netKg: p.netWeightKg ?? null, grossKg: p.grossWeightKg ?? null,
          dims: p.dimensionsCm ? clone(p.dimensionsCm) : null,
        });
      }
    } else {
      const mul = (v) => (v === null || v === undefined ? null : Math.round(v * qty * 100) / 100);
      packages.push({
        no: String(++n), type,
        items: [{ ...base, qty }],
        netKg: p ? mul(p.netWeightKg) : null, grossKg: p ? mul(p.grossWeightKg) : null,
        dims: null,
      });
    }
  }
  return packages;
}

/** Çeki listesinden kalem listesi (fiyatsız) — nadir kullanım: PL → fatura. */
function itemsFromPackages(packages) {
  const map = new Map();
  for (const p of packages || []) for (const it of p.items || []) {
    const key = `${it.sku || ''}|${it.description || ''}|${it.unit || ''}`;
    const cur = map.get(key) || { sku: it.sku || null, description: it.description || '', hsCode: productOf(it.sku)?.hsCode || '', qty: 0, unit: it.unit || 'pcs', unitPrice: productOf(it.sku)?.unitPrice ?? 0, discountPct: 0 };
    cur.qty += Number(it.qty) || 0;
    map.set(key, cur);
  }
  return [...map.values()];
}

/**
 * Yeni taslak belge oluşturur.
 * @param {'quote'|'proforma'|'invoice'|'packing-list'} type
 * @param {{company?:string, from?:string, deal?:string, date?:string}} opts
 * @returns {{number:string, file:string}}
 */
export function newDocument(type, { company, from, deal, date } = {}) {
  assertType(type);
  const settings = docSettings();
  const defaults = settings.defaults || {};
  const prefix = (settings.prefixes || {})[type] || DEFAULT_PREFIXES[type];
  const docDate = date || today();
  const folderDir = path.join(dirs.documents, DOC_TYPES[type]);
  const number = nextNumber(folderDir, prefix, Number(docDate.slice(0, 4)));

  const src = from ? loadDocument(from) : null;
  const isPL = type === 'packing-list';

  const doc = {
    number,
    type,
    date: docDate,
    lang: src?.lang || defaults.lang || 'en',
    status: 'draft',
    companyId: src?.companyId || null,
    dealId: src?.dealId || null,
    refs: src ? { ...(src.refs || {}), [refKey(src.type)]: src.number } : {},
    buyer: clone(src?.buyer) || null,
    consignee: clone(src?.consignee) || null,
  };
  if (src && src.type === type) delete doc.refs[refKey(type)]; // aynı tipten kopya: kendine atıf olmasın

  if (isPL) {
    doc.transport = clone(src?.transport) || { mode: '', from: '', to: '', vehicle: '' };
    doc.packages = src?.packages ? clone(src.packages) : suggestPackages(src?.items);
    doc.marks = src?.marks || '';
    doc.notes = '';
  } else {
    doc.currency = src?.currency || defaults.currency || 'EUR';
    doc.incoterm = src?.incoterm || '';
    doc.incotermPlace = src?.incotermPlace || '';
    doc.paymentTerms = src?.paymentTerms || '';
    doc.deliveryTime = src?.deliveryTime || '';
    if (type === 'quote') doc.validUntil = addDays(docDate, defaults.quoteValidDays ?? 30);
    if (type === 'invoice') doc.dueDate = addDays(docDate, defaults.invoiceDueDays ?? 30);
    doc.transport = clone(src?.transport) || null;
    doc.items = src?.items ? clone(src.items) : src?.packages ? itemsFromPackages(src.packages) : [];
    doc.charges = clone(src?.charges) || [];
    doc.vatRate = src?.vatRate ?? defaults.vatRate ?? 0;
    doc.notes = src?.notes || '';
    if (type === 'invoice') doc.payments = [];
  }

  if (deal) {
    const d = readJson(path.join(dirs.deals, `${deal}.json`), null);
    if (!d) throw new Error(`Fırsat bulunamadı: ${deal}`);
    doc.dealId = deal;
    if (!company && !doc.companyId) doc.companyId = d.companyId || null;
    // Kaynak belge yoksa fırsattan ön doldurma: para birimi + ürün kartlarından 1'er adet kalem.
    if (!src && !isPL) {
      if (d.currency) doc.currency = d.currency;
      if (!doc.items.length && Array.isArray(d.products)) {
        doc.items = d.products.map((sku) => {
          const p = productOf(sku);
          return { sku, description: p?.description || p?.name || sku, hsCode: p?.hsCode || '', qty: 1, unit: p?.unit || 'pcs', unitPrice: p?.unitPrice ?? 0, discountPct: 0 };
        });
      }
    }
  }
  if (company) {
    const c = loadCompany(company);
    if (!c) throw new Error(`Firma bulunamadı: ${company}`);
    doc.companyId = company;
    doc.buyer = buyerFromCompany(c);
  } else if (!doc.buyer && doc.companyId) {
    const c = loadCompany(doc.companyId);
    if (c) doc.buyer = buyerFromCompany(c);
  }
  if (isPL && !doc.marks && doc.packages?.length) {
    const who = doc.buyer?.name?.split(/\s+/)[0]?.toUpperCase() || '';
    const to = (doc.transport?.to || '').split(',')[0].toUpperCase();
    doc.marks = [who, to, `1-${doc.packages.length}`].filter(Boolean).join(' / ');
  }
  if (!doc.companyId) warn('documents', `${number}: firma bağlı değil (companyId boş) — alıcıyı elle doldurun`);

  doc.createdAt = today();
  doc.updatedAt = today();
  const file = path.join(folderDir, `${number}.json`);
  writeJson(file, doc);
  return { number, file };
}

const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

function outputPaths(type, number) {
  const base = path.join(OUTPUT, 'documents', DOC_TYPES[type], number);
  return { html: `${base}.html`, pdf: `${base}.pdf` };
}

/** Belgenin çıktısını etkileyen dosyalar (onlyChanged karşılaştırması için). */
function inputsOf(file, doc, seller) {
  const list = [file, path.join(dirs.settings, 'seller.json'), settingsFile('documents.json')];
  if (doc.companyId && !doc.buyer) list.push(companyFile(doc.companyId));
  if (seller?.logo) list.push(path.isAbsolute(seller.logo) ? seller.logo : path.resolve(dirs.settings, seller.logo));
  return list;
}

/**
 * Belgeyi HTML (+ PDF) olarak basar.
 * PDF yalnız HTML içeriği değiştiyse ya da PDF yoksa yeniden üretilir (PDF baytları her
 * üretimde değişir — gereksiz commit olmasın). `force` her durumda yeniden üretir.
 * @returns {{number:string, html:string, pdf:string|null, changed:boolean}}
 */
export function renderDocument(ref, { pdf = true, force = false } = {}) {
  const file = resolveDocRef(ref);
  const doc = readJson(file);
  assertType(doc.type);
  const number = path.basename(file, '.json');
  if (doc.number && doc.number !== number) warn('documents', `${rel(file)}: dosya adı (${number}) ile number (${doc.number}) farklı`);
  const seller = sellerOf();
  const html = renderHtml(doc, {
    seller,
    company: loadCompany(doc.companyId),
    settings: docSettings(),
    logo: logoDataUri(seller, dirs.settings),
  });
  const out = outputPaths(doc.type, number);
  const changed = writeText(out.html, html);
  if (!changed) { const now = new Date(); try { fs.utimesSync(out.html, now, now); } catch { /* geç */ } }
  let pdfPath = exists(out.pdf) ? out.pdf : null;
  if (pdf && (changed || force || !exists(out.pdf))) pdfPath = htmlToPdf(out.html, out.pdf);
  return { number, html: out.html, pdf: pdfPath, changed };
}

/**
 * Bütün belgeleri basar. onlyChanged: girdileri HTML'den yeni olanlar (ya da PDF'i eksik olanlar).
 * Hata belgeyi atlar, listeyi düşürmez.
 */
export function renderAll({ pdf = true, onlyChanged = true } = {}) {
  const results = [];
  const seller = sellerOf();
  const canPdf = pdf && !!findBrowser();
  for (const [type, folder] of Object.entries(DOC_TYPES)) {
    for (const file of listJsonFiles(path.join(dirs.documents, folder), { recursive: false })) {
      const number = path.basename(file, '.json');
      try {
        if (onlyChanged) {
          const doc = readJson(file);
          const out = outputPaths(doc.type || type, number);
          const newest = Math.max(...inputsOf(file, doc, seller).map(mtime));
          const htmlOk = exists(out.html) && mtime(out.html) >= newest;
          const pdfOk = !canPdf || exists(out.pdf);
          if (htmlOk && pdfOk) continue;
        }
        results.push(renderDocument(file, { pdf }));
      } catch (e) {
        results.push({ number, error: e.message });
        warn('documents', `${rel(file)}: ${e.message}`);
      }
    }
  }
  return results;
}

/** Özet liste: cockpit ve CLI için. */
export function listDocuments() {
  const out = [];
  for (const [type, folder] of Object.entries(DOC_TYPES)) {
    for (const file of listJsonFiles(path.join(dirs.documents, folder), { recursive: false })) {
      let doc;
      try { doc = readJson(file); } catch (e) { out.push({ type, number: path.basename(file, '.json'), error: e.message, file: rel(file) }); continue; }
      const t = doc.type === 'packing-list' ? null : computeTotals(doc);
      const pt = doc.type === 'packing-list' ? packingTotals(doc) : null;
      const o = outputPaths(doc.type || type, path.basename(file, '.json'));
      out.push({
        type: doc.type || type,
        number: doc.number || path.basename(file, '.json'),
        date: doc.date || null,
        status: doc.status || null,
        companyId: doc.companyId || null,
        dealId: doc.dealId || null,
        currency: doc.currency || null,
        total: t ? t.total : null,
        balance: t && doc.type === 'invoice' ? t.balance : null,
        dueDate: doc.dueDate || null,
        packages: pt ? pt.packages : null,
        grossKg: pt ? pt.grossKg : null,
        file: rel(file),
        html: exists(o.html) ? rel(o.html) : null,
        pdf: exists(o.pdf) ? rel(o.pdf) : null,
      });
    }
  }
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.number.localeCompare(b.number));
}
