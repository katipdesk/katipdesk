// Ek önizlemesi — sunucu tarafı. Ek hiçbir zaman çalıştırılmaz ya da işletim sisteminin uygulamasıyla
// açılmaz: Office/metin burada kod çalıştırmayan okuyucuyla JSON tabloya/metne indirgenir (sayfa
// textContent ile basar); görsel ve PDF yalnız doğrulanmış türle ham bayt olarak verilir (PDF'i
// tarayıcıda köksüz sandbox iframe içindeki pdf.js çizer — cockpit/viewer/). Ayrıntı:
// core/modules/mail/mail-preview.md
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, dirs } from '../../paths.mjs';
import { attachmentDanger } from '../filter.mjs';
import { readXlsx, readDocx } from './ooxml.mjs';
import { readXls } from './xls.mjs';
import { pdfFlags } from './inspect.mjs';
import { SHEET_LIMITS } from './cells.mjs';

/** Uzantı → önizleme türü. Listede olmayan (doc, eski biçimler, arşivler) önizlenmez. */
export const PREVIEW_KIND = { pdf: 'pdf', png: 'image', jpg: 'image', jpeg: 'image', txt: 'text', csv: 'sheets', xlsx: 'sheets', xls: 'sheets', docx: 'doc' };
/** Ham bayt olarak verilen türler ve sabit içerik türleri (mailin söylediği tür kullanılmaz). */
export const RAW_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
export const TEXT_MAX = 200_000;

export const previewKind = (filename) => PREVIEW_KIND[path.extname(String(filename || '')).slice(1).toLowerCase()] || null;

export class PreviewError extends Error { constructor(msg, code = 422) { super(msg); this.code = code; } }

/**
 * Kayıttaki depo-göreli ek yolunu mutlak yola çevirir; yalnız data/mail/<hesap>/…/att/… altı kabul edilir
 * (../ ya da sembolik bağla başka dosyaya ulaşılamaz).
 */
export function attachmentFile(relPath) {
  const abs = path.resolve(ROOT, String(relPath || ''));
  const mailRoot = fs.realpathSync(dirs.mail);
  const real = fs.realpathSync(abs); // yoksa ENOENT fırlatır
  const relInside = path.relative(mailRoot, real);
  if (!relInside || relInside.startsWith('..') || path.isAbsolute(relInside) || !relInside.split(path.sep).includes('att')) throw new PreviewError('ek yolu mail arşivinin dışında', 403);
  return real;
}

/** UTF-8 (BOM'lu/BOM'suz), UTF-16 BOM; değilse Windows-1254 (Türkçe Windows/Excel CSV'si). */
export function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'UTF-16LE' };
  if (buf[0] === 0xfe && buf[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'UTF-16BE' };
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(buf), encoding: 'UTF-8' }; }
  catch { /* UTF-8 değil */ }
  try { return { text: new TextDecoder('windows-1254').decode(buf), encoding: 'Windows-1254' }; }
  catch { return { text: buf.toString('latin1'), encoding: 'Latin-1' }; }
}

/** RFC 4180 CSV; ayraç ilk satırdan seçilir (; , sekme). Hücreler düz metindir (formül yorumlanmaz). */
export function parseCsv(text, limits = SHEET_LIMITS) {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const count = (ch) => { let n = 0, q = false; for (const c of first) { if (c === '"') q = !q; else if (!q && c === ch) n++; } return n; };
  const delim = [';', ',', '\t'].reduce((best, ch) => (count(ch) > count(best) ? ch : best), ';');
  const rows = []; let row = [], cell = '', q = false, maxC = 0, totalRows = 0;
  const endRow = () => { row.push(cell); cell = ''; totalRows++; maxC = Math.max(maxC, row.length); if (rows.length < limits.maxRows) rows.push(row.slice(0, limits.maxCols)); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; endRow(); }
    else cell += c;
  }
  if (cell !== '' || row.length) endRow();
  const nc = Math.min(maxC, limits.maxCols);
  return {
    rows: rows.map((r) => Array.from({ length: nc }, (_, k) => (r[k] === '' || r[k] == null ? null : r[k]))),
    totalRows, totalCols: maxC, truncated: totalRows > limits.maxRows || maxC > limits.maxCols, delimiter: delim === '\t' ? 'sekme' : delim,
  };
}

/**
 * Bir ekin önizlemesi. a = mail kaydındaki ek ({filename, contentType, path}).
 * @returns {{ kind, filename, size, flags: {warn: string[], info: string[]}, ... }}
 */
export function previewAttachment(a) {
  if (!a?.path) throw new PreviewError('ek kaydedilmemiş', 404);
  const ext = path.extname(String(a.filename || '')).slice(1).toLowerCase();
  const kind = PREVIEW_KIND[ext];
  if (!kind) throw new PreviewError(`.${ext || '?'} önizlenmez`, 415);
  const file = attachmentFile(a.path);
  const buf = fs.readFileSync(file);
  // Bugünkü kurallarla yeniden denetim: eski arşivde kalmış makrolu dosya önizlenmez.
  const danger = attachmentDanger(a.filename, ext, a.contentType, buf);
  if (danger) throw new PreviewError(`güvenlik: ${danger} — önizlenmez (sa mail attcheck)`, 422);
  const base = { kind, filename: a.filename, size: buf.length, flags: { warn: [], info: [] } };
  switch (ext) {
    case 'pdf': { const f = pdfFlags(buf); return { ...base, flags: f }; }
    case 'png': case 'jpg': case 'jpeg': return { ...base, contentType: RAW_TYPES[ext] };
    case 'txt': {
      const { text, encoding } = decodeText(buf);
      return { ...base, text: text.slice(0, TEXT_MAX), truncated: text.length > TEXT_MAX, flags: { warn: [], info: [`Kodlama: ${encoding}`] } };
    }
    case 'csv': {
      const { text, encoding } = decodeText(buf);
      const s = parseCsv(text);
      return { ...base, sheets: [{ name: a.filename, hidden: false, ...s }], flags: { warn: [], info: [`Kodlama: ${encoding} · ayraç ${s.delimiter}`] } };
    }
    case 'xlsx': case 'xls': {
      const r = ext === 'xlsx' ? readXlsx(buf) : readXls(buf);
      return { ...base, sheets: r.sheets, flags: { warn: [], info: r.flags } };
    }
    case 'docx': { const r = readDocx(buf); return { ...base, blocks: r.blocks, flags: { warn: [], info: r.flags } }; }
    default: throw new PreviewError('önizlenmez', 415);
  }
}

/** Ham bayt (yalnız PDF ve görsel) — tür uzantıdan ve doğrulanmış imzadan, mailden değil. */
export function rawAttachment(a) {
  if (!a?.path) throw new PreviewError('ek kaydedilmemiş', 404);
  const ext = path.extname(String(a.filename || '')).slice(1).toLowerCase();
  if (!RAW_TYPES[ext]) throw new PreviewError('bu tür ham verilmez', 415);
  const buf = fs.readFileSync(attachmentFile(a.path));
  const danger = attachmentDanger(a.filename, ext, a.contentType, buf);
  if (danger) throw new PreviewError(`güvenlik: ${danger}`, 422);
  return { buf, contentType: RAW_TYPES[ext] };
}
