// xlsx / docx (Office Open XML) — tehlike denetimi ve salt okunur metin/tablo çıkarıcı.
// Zip bellekte açılır (zip.mjs), XML DTD reddeden tarayıcıyla okunur (xml.mjs). Formül hesaplanmaz,
// dış bağlantı/şablon/gömülü nesne açılmaz; yalnız kayıtlı değer ve metin döner.
import path from 'node:path';
import { openZip } from './zip.mjs';
import { scanXml, decodeOoxml } from './xml.mjs';
import { isCfb, openCfb } from './cfb.mjs';
import { isDateFormat, serialToDate, SHEET_LIMITS } from './cells.mjs';
import { toSheet } from './xls.mjs';

const lower = (s) => s.toLowerCase();

/** Rels dosyası → [{id, type, target, external}] */
function rels(zip, file) {
  const out = [];
  const x = zip.text(file);
  if (!x) return out;
  scanXml(x, { open: (n, a) => { if (n === 'Relationship') out.push({ id: a.Id, type: String(a.Type || ''), target: String(a.Target || ''), external: /^external$/i.test(a.TargetMode || '') }); } });
  return out;
}
const relsOf = (part) => path.posix.join(path.posix.dirname(part), '_rels', path.posix.basename(part) + '.rels');
const resolve = (part, target) => (target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(part), target)));

/**
 * Çekimde kaydedilmemesi gereken etkin içerik. @returns {string|null}
 * VBA, XLM makro sayfası, ActiveX, OLE paketi, makro etkin içerik türü, dış şablon / dış OLE, DDE.
 */
export function ooxmlDanger(zip) {
  const names = zip.names.map(lower);
  if (names.some((n) => /(^|\/)vbaproject\.bin$/.test(n))) return 'makro (VBA) içeriyor';
  if (names.some((n) => n.startsWith('xl/macrosheets/') || n.startsWith('xl/dialogsheets/'))) return 'Excel 4.0 (XLM) makro sayfası içeriyor';
  if (names.some((n) => /(^|\/)activex\//.test(n))) return 'ActiveX denetimi içeriyor';
  const ct = zip.text('[Content_Types].xml') || '';
  if (/macroEnabled/i.test(ct)) return 'makro etkin belge türü';
  for (const n of zip.names) {
    const l = lower(n);
    if (l.endsWith('.rels')) {
      for (const r of rels(zip, n)) {
        if (r.external && /\/(attachedTemplate|oleObject|subDocument|frame)$/i.test(r.type)) return `dış ${r.type.split('/').pop()} bağlantısı (uzaktan şablon/nesne)`;
      }
    }
    if (/(^|\/)embeddings\/[^/]+\.bin$/.test(l)) {
      const b = zip.read(n);
      if (isCfb(b)) {
        const c = openCfb(b);
        if (c.entries.some((e) => /ole10native/i.test(e.name))) return 'paketlenmiş gömülü dosya (OLE Package)';
        if (c.entries.some((e) => /^(_vba_project_cur|macros|_vba_project)$/i.test(e.name))) return 'gömülü nesnede makro';
      }
    }
    if (/^xl\/externallinks\/[^/]+\.xml$/.test(l) && /<(\w+:)?ddeLink\b/.test(zip.text(n) || '')) return 'DDE bağlantısı (komut çalıştırabilir)';
  }
  // Word alan kodları: DDE / DDEAUTO. Word bir alanın talimat parçalarını (instrText) ARALIKSIZ
  // birleştirir; saldırgan "DD" + "EAUTO" diye böler → parçalar boşluksuz eklenir, alan sınırında boşluk.
  for (const n of zip.names.filter((x) => /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i.test(x))) {
    let instr = '', inInstr = false;
    scanXml(zip.text(n) || '', {
      open: (name, a) => {
        if (name === 'instrText') inInstr = true;
        else if (name === 'fldChar') instr += ' ';
        else if (name === 'fldSimple' && a.instr) instr += ` ${a.instr} `;
      },
      close: (name) => { if (name === 'instrText') inInstr = false; },
      text: (t) => { if (inInstr) instr += t; },
    });
    if (/\bDDE(AUTO)?\b/i.test(instr)) return 'DDE alanı (komut çalıştırabilir)';
  }
  return null;
}

// ---- xlsx ---------------------------------------------------------------------------------

const colIndex = (ref) => { let n = 0; for (const ch of String(ref).toUpperCase()) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); } return n - 1; };
const rowIndex = (ref) => { const m = /(\d+)$/.exec(String(ref)); return m ? Number(m[1]) - 1 : -1; };

export function readXlsx(buf, limits = SHEET_LIMITS) {
  const zip = openZip(buf);
  const root = rels(zip, '_rels/.rels').find((r) => /\/officeDocument$/.test(r.type));
  const wbPart = root ? resolve('', root.target) : 'xl/workbook.xml';
  const wbXml = zip.text(wbPart);
  if (!wbXml) throw new Error('çalışma kitabı bulunamadı');
  const wbRels = new Map(rels(zip, relsOf(wbPart)).map((r) => [r.id, r]));

  const sheetDefs = []; let date1904 = false;
  scanXml(wbXml, { open: (n, a) => {
    if (n === 'workbookPr' && /^(1|true)$/i.test(a.date1904 || '')) date1904 = true;
    if (n === 'sheet') sheetDefs.push({ name: a.name || '?', hidden: /hidden/i.test(a.state || ''), rel: wbRels.get(a.id) });
  } });

  // Paylaşılan dizeler: <si> içindeki <t>'ler (fonetik <rPh> hariç)
  const sst = [];
  const sstRel = [...wbRels.values()].find((r) => /\/sharedStrings$/.test(r.type));
  const sstXml = zip.text(sstRel ? resolve(wbPart, sstRel.target) : 'xl/sharedStrings.xml');
  if (sstXml) {
    let cur = null, inT = false, rph = 0;
    scanXml(sstXml, {
      open: (n, _a, self) => { if (n === 'si') cur = ''; else if (n === 'rPh' && !self) rph++; else if (n === 't' && !self) inT = true; },
      close: (n) => { if (n === 'si') { sst.push(decodeOoxml(cur ?? '')); cur = null; } else if (n === 'rPh') rph = Math.max(0, rph - 1); else if (n === 't') inT = false; },
      text: (t) => { if (inT && !rph && cur != null) cur += t; },
    });
  }

  // Stiller: cellXfs sırası → numFmtId; özel biçim kodları
  const fmts = new Map(); const xfs = [];
  const stRel = [...wbRels.values()].find((r) => /\/styles$/.test(r.type));
  const stXml = zip.text(stRel ? resolve(wbPart, stRel.target) : 'xl/styles.xml');
  if (stXml) {
    let inXfs = false;
    scanXml(stXml, {
      open: (n, a, self) => { if (n === 'numFmt') fmts.set(Number(a.numFmtId), a.formatCode || ''); else if (n === 'cellXfs' && !self) inXfs = true; else if (n === 'xf' && inXfs) xfs.push(Number(a.numFmtId || 0)); },
      close: (n) => { if (n === 'cellXfs') inXfs = false; },
    });
  }
  const isDate = (s) => { const f = xfs[Number(s)]; return f != null && isDateFormat(f, fmts.get(f)); };

  const flags = [];
  const sheets = [];
  let formulas = 0, drawings = 0;
  for (const def of sheetDefs) {
    if (!def.rel || !/\/worksheet$/.test(def.rel.type)) continue;
    if (sheets.length >= limits.maxSheets) { flags.push(`İlk ${limits.maxSheets} sayfa gösterildi`); break; }
    const xml = zip.text(resolve(wbPart, def.rel.target));
    if (!xml) continue;
    if (/<(\w+:)?drawing\b/.test(xml)) drawings++;
    const cells = new Map(); let maxR = -1, maxC = -1;
    let rowNo = -1, colNo = -1, c = null, buf = '', inV = false, inIsT = false, inIs = false;
    scanXml(xml, {
      open: (n, a, self) => {
        if (n === 'row') { rowNo = a.r ? Number(a.r) - 1 : rowNo + 1; colNo = -1; }
        else if (n === 'c') { const r = a.r ? rowIndex(a.r) : rowNo; colNo = a.r ? colIndex(a.r) : colNo + 1; c = { r: r < 0 ? rowNo : r, col: colNo, t: a.t || 'n', s: a.s, v: '', is: '' }; if (self) c = null; }
        else if (c && n === 'v' && !self) { inV = true; buf = ''; }
        else if (c && n === 'is') inIs = true;
        else if (c && inIs && n === 't' && !self) inIsT = true;
        else if (c && n === 'f') formulas++;
      },
      close: (n) => {
        if (n === 'v' && inV) { inV = false; if (c) c.v = buf; }
        else if (n === 't' && inIsT) inIsT = false;
        else if (n === 'is') inIs = false;
        else if (n === 'c' && c) {
          let v = null;
          if (c.t === 's') v = sst[Number(c.v)] ?? '';
          else if (c.t === 'inlineStr') v = decodeOoxml(c.is);
          else if (c.t === 'str') v = decodeOoxml(c.v);
          else if (c.t === 'b') v = c.v === '1';
          else if (c.t === 'e') v = c.v || '#HATA';
          else if (c.t === 'd') v = c.v;
          else if (c.v !== '') { const num = Number(c.v); v = Number.isFinite(num) ? (isDate(c.s) ? serialToDate(num, date1904) : num) : c.v; }
          if (c.r > maxR) maxR = c.r; if (c.col > maxC) maxC = c.col;
          if (v != null && v !== '' && c.r < limits.maxRows && c.col < limits.maxCols) { let row = cells.get(c.r); if (!row) cells.set(c.r, (row = new Map())); row.set(c.col, v); }
          c = null;
        }
      },
      text: (t) => { if (inV) buf += t; else if (inIsT && c) c.is += t; },
    });
    sheets.push(toSheet(def.name, def.hidden, cells, maxR, maxC, limits));
  }
  if (formulas) flags.push('Formüller hesaplanmadı — dosyada kayıtlı son değer gösteriliyor');
  if (drawings) flags.push(`${drawings} sayfada görsel / grafik / şekil var — gösterilmez`);
  if (zip.names.some((n) => /^xl\/externalLinks\//i.test(n))) flags.push('Dış bağlantılar güncellenmedi');
  if (sheets.some((s) => s.hidden)) flags.push('Gizli sayfa var');
  return { sheets, flags };
}

// ---- docx ---------------------------------------------------------------------------------

export const DOC_LIMITS = { maxBlocks: 3000, maxChars: 300000 };

export function readDocx(buf, limits = DOC_LIMITS) {
  const zip = openZip(buf);
  const root = rels(zip, '_rels/.rels').find((r) => /\/officeDocument$/.test(r.type));
  const part = root ? resolve('', root.target) : 'word/document.xml';
  const xml = zip.text(part);
  if (!xml) throw new Error('belge gövdesi bulunamadı');
  const blocks = [];
  let chars = 0, truncated = false;
  let para = null, inT = false, tbl = 0, table = null, row = null, cell = null;
  const push = (b) => { if (blocks.length >= limits.maxBlocks || chars >= limits.maxChars) { truncated = true; return; } blocks.push(b); };
  scanXml(xml, {
    open: (n, _a, self) => {
      if (n === 'tbl') { tbl++; if (tbl === 1) table = []; }
      else if (n === 'tr' && tbl === 1) { row = []; table.push(row); }
      else if (n === 'tc' && tbl === 1) cell = [];
      else if (n === 'p' && !self) para = '';
      else if (n === 't' && !self) inT = true;
      else if (para != null && n === 'tab') para += '\t';
      else if (para != null && (n === 'br' || n === 'cr')) para += '\n';
    },
    close: (n) => {
      if (n === 't') inT = false;
      else if (n === 'p' && para != null) {
        const text = decodeOoxml(para); chars += text.length; para = null;
        if (tbl && cell) cell.push(text); else if (!tbl) push({ p: text });
      } else if (n === 'tc' && tbl === 1 && cell) { row?.push(cell.join('\n').trim()); cell = null; }
      else if (n === 'tbl') { tbl--; if (tbl === 0 && table) { push({ table }); table = null; } }
    },
    text: (t) => { if (inT && para != null) para += t; },
  });
  // ardışık boş paragrafları tek boşluğa indir
  const out = blocks.filter((b, i) => !(b.p === '' && blocks[i - 1]?.p === ''));
  const flags = ['Görseller, biçim ve üst/alt bilgi gösterilmez'];
  if (truncated) flags.push('Belge uzun — ilk bölüm gösterildi');
  return { blocks: out, flags, truncated };
}
