// Eski Excel (.xls, BIFF8) — salt okunur hücre çıkarıcı ve XLM makro sayfası tespiti.
// Biçim: [MS-XLS]. Yalnız metin / sayı / tarih / mantıksal hücreler ve formüllerin KAYITLI son değeri
// okunur; formül hesaplanmaz, makro (VBA, XLM) kaydı yorumlanmaz. Şifreli dosya (FILEPASS) okunmaz.
import { openCfb } from './cfb.mjs';
import { isDateFormat, serialToDate, SHEET_LIMITS } from './cells.mjs';

export class XlsError extends Error {}

const R = { BOF: 0x0809, EOF: 0x000a, FILEPASS: 0x002f, DATEMODE: 0x0022, FORMAT: 0x041e, XF: 0x00e0, BOUNDSHEET: 0x0085, SST: 0x00fc, CONTINUE: 0x003c,
  LABELSST: 0x00fd, LABEL: 0x0204, NUMBER: 0x0203, RK: 0x027e, MULRK: 0x00bd, FORMULA: 0x0006, STRING: 0x0207, BOOLERR: 0x0205 };
const SHEET_TYPE = { 0: 'worksheet', 1: 'macro', 2: 'chart', 6: 'vba' };

function records(s) {
  const out = [];
  for (let p = 0; p + 4 <= s.length;) {
    const type = s.readUInt16LE(p), len = s.readUInt16LE(p + 2);
    if (p + 4 + len > s.length) break;
    out.push({ type, pos: p, data: s.subarray(p + 4, p + 4 + len) });
    p += 4 + len;
  }
  return out;
}

/** CONTINUE kayıtlarına bölünmüş veri üzerinde okuyucu. Karakter dizisi bölünürse yeni parça bir bayrak baytıyla başlar. */
class Seg {
  constructor(segs) { this.s = segs; this.i = 0; this.p = 0; }
  ok() { while (this.i < this.s.length && this.p >= this.s[this.i].length) { this.i++; this.p = 0; } return this.i < this.s.length; }
  u8() { if (!this.ok()) throw new XlsError('SST kesik'); return this.s[this.i][this.p++]; }
  u16() { return this.u8() | (this.u8() << 8); }
  u32() { return (this.u16() + this.u16() * 65536) >>> 0; }
  skip(n) { while (n > 0) { if (!this.ok()) return; const k = Math.min(n, this.s[this.i].length - this.p); this.p += k; n -= k; } }
  chars(cch, high) {
    let out = '';
    while (cch > 0) {
      if (this.i >= this.s.length) throw new XlsError('SST kesik');
      let seg = this.s[this.i];
      if (this.p >= seg.length) { this.i++; this.p = 0; if (this.i >= this.s.length) throw new XlsError('SST kesik'); seg = this.s[this.i]; high = seg[this.p++] & 1; }
      const avail = high ? (seg.length - this.p) >> 1 : seg.length - this.p;
      const k = Math.min(cch, avail);
      out += high ? seg.toString('utf16le', this.p, this.p + 2 * k) : seg.toString('latin1', this.p, this.p + k);
      this.p += high ? 2 * k : k; cch -= k;
      if (k === 0) this.p = seg.length;
    }
    return out;
  }
}

/** Tek kayıt içindeki XLUnicodeString (cch u16, bayrak u8, karakterler). */
function xlString(d, at, cchBytes = 2) {
  const cch = cchBytes === 2 ? d.readUInt16LE(at) : d[at];
  const high = d[at + cchBytes] & 1;
  const s = at + cchBytes + 1;
  return high ? d.toString('utf16le', s, Math.min(d.length, s + 2 * cch)) : d.toString('latin1', s, Math.min(d.length, s + cch));
}

function rk(v) {
  let n;
  if (v & 2) n = v >> 2; // 30 bit işaretli tamsayı
  else { const b = Buffer.alloc(8); b.writeUInt32LE(v & 0xfffffffc, 4); n = b.readDoubleLE(0); }
  return v & 1 ? n / 100 : n;
}

function workbookStream(buf) {
  const cfb = openCfb(buf);
  const wb = cfb.entries.find((e) => e.type === 2 && e.name === 'Workbook');
  if (!wb) {
    if (cfb.entries.some((e) => e.name === 'Book')) throw new XlsError('Excel 5/95 biçimi — önizleme yok');
    throw new XlsError('Excel çalışma kitabı akışı yok');
  }
  return { cfb, stream: cfb.read(wb) };
}

function globals(stream) {
  const recs = records(stream);
  const g = { sheets: [], sst: [], formats: new Map(), xf: [], date1904: false, encrypted: false };
  if (!recs.length || recs[0].type !== R.BOF || recs[0].data.readUInt16LE(0) !== 0x0600) throw new XlsError('BIFF8 değil (Excel 97 öncesi biçim)');
  for (let k = 0; k < recs.length; k++) {
    const { type, data } = recs[k];
    if (type === R.EOF) break;
    if (type === R.FILEPASS) { g.encrypted = true; break; }
    if (type === R.DATEMODE) g.date1904 = data.readUInt16LE(0) === 1;
    else if (type === R.FORMAT && data.length >= 5) g.formats.set(data.readUInt16LE(0), xlString(data, 2));
    else if (type === R.XF && data.length >= 4) g.xf.push(data.readUInt16LE(2));
    else if (type === R.BOUNDSHEET && data.length >= 8) {
      g.sheets.push({ pos: data.readUInt32LE(0), hidden: (data[4] & 3) !== 0, kind: SHEET_TYPE[data[5]] || `tür ${data[5]}`, name: xlString(data, 6, 1) });
    } else if (type === R.SST) {
      const segs = [data];
      while (recs[k + 1]?.type === R.CONTINUE) segs.push(recs[++k].data);
      const r = new Seg(segs);
      r.skip(4); const unique = r.u32();
      try {
        for (let n = 0; n < unique && n < 1_000_000; n++) {
          const cch = r.u16(), fl = r.u8();
          const cRun = fl & 8 ? r.u16() : 0, cbExt = fl & 4 ? r.u32() : 0;
          g.sst.push(r.chars(cch, fl & 1));
          r.skip(4 * cRun); r.skip(cbExt);
        }
      } catch { /* bozuk SST: okunabilenler kalır */ }
    }
  }
  return g;
}

/** XLM (Excel 4.0) makro sayfası adları — çekimde tehlike sayılır. */
export function xlsMacroSheets(buf) {
  const { stream } = workbookStream(buf);
  return globals(stream).sheets.filter((s) => s.kind === 'macro').map((s) => s.name);
}

/** @returns {{ sheets: {name, hidden, rows, totalRows, totalCols, truncated}[], flags: string[], encrypted: boolean }} */
export function readXls(buf, limits = SHEET_LIMITS) {
  const { stream } = workbookStream(buf);
  const g = globals(stream);
  const flags = [];
  if (g.encrypted) return { sheets: [], flags: ['Şifreli Excel dosyası — içerik okunamaz'], encrypted: true };
  const isDate = (ixfe) => { const f = g.xf[ixfe]; return f != null && isDateFormat(f, g.formats.get(f)); };
  const sheets = [];
  let formulas = 0;
  for (const sh of g.sheets) {
    if (sh.kind !== 'worksheet') { if (sh.kind === 'macro') flags.push(`Makro sayfası "${sh.name}" gösterilmedi`); continue; }
    if (sheets.length >= limits.maxSheets) { flags.push(`İlk ${limits.maxSheets} sayfa gösterildi`); break; }
    const cells = new Map(); let maxR = -1, maxC = -1;
    const put = (r, c, v) => {
      if (r > maxR) maxR = r; if (c > maxC) maxC = c;
      if (r >= limits.maxRows || c >= limits.maxCols || v == null || v === '') return;
      let row = cells.get(r); if (!row) cells.set(r, (row = new Map())); row.set(c, v);
    };
    const num = (ixfe, n) => (isDate(ixfe) ? serialToDate(n, g.date1904) : n);
    if (sh.pos + 4 > stream.length || stream.readUInt16LE(sh.pos) !== R.BOF) continue;
    const recs = records(stream.subarray(sh.pos));
    let depth = 0, pending = null;
    for (const { type, data: d } of recs) {
      if (type === R.BOF) { depth++; continue; }
      if (type === R.EOF) { if (--depth <= 0) break; continue; }
      if (depth !== 1 || d.length < 6) { if (type === R.STRING && pending && depth === 1) { put(pending[0], pending[1], xlString(d, 0)); pending = null; } continue; }
      const r = d.readUInt16LE(0), c = d.readUInt16LE(2), ixfe = d.readUInt16LE(4);
      if (type === R.LABELSST && d.length >= 10) put(r, c, g.sst[d.readUInt32LE(6)] ?? '');
      else if (type === R.LABEL && d.length >= 9) put(r, c, xlString(d, 6));
      else if (type === R.NUMBER && d.length >= 14) put(r, c, num(ixfe, d.readDoubleLE(6)));
      else if (type === R.RK && d.length >= 10) put(r, c, num(ixfe, rk(d.readUInt32LE(6))));
      else if (type === R.MULRK) {
        const last = d.readUInt16LE(d.length - 2);
        for (let k = 0, col = c; col <= last && 4 + k * 6 + 6 <= d.length - 2; k++, col++) put(r, col, num(d.readUInt16LE(4 + k * 6), rk(d.readUInt32LE(4 + k * 6 + 2))));
      } else if (type === R.BOOLERR && d.length >= 8) put(r, c, d[7] ? '#HATA' : !!d[6]);
      else if (type === R.FORMULA && d.length >= 14) {
        formulas++;
        if (d[12] === 0xff && d[13] === 0xff) {
          if (d[6] === 0) pending = [r, c]; // değer sonraki STRING kaydında
          else if (d[6] === 1) put(r, c, !!d[8]);
          else if (d[6] === 2) put(r, c, '#HATA');
        } else put(r, c, num(ixfe, d.readDoubleLE(6)));
      } else if (type === R.STRING && pending) { put(pending[0], pending[1], xlString(d, 0)); pending = null; }
    }
    sheets.push(toSheet(sh.name, sh.hidden, cells, maxR, maxC, limits));
  }
  if (formulas) flags.push('Formüller hesaplanmadı — dosyada kayıtlı son değer gösteriliyor');
  if (sheets.some((s) => s.hidden)) flags.push('Gizli sayfa var');
  return { sheets, flags, encrypted: false };
}

export function toSheet(name, hidden, cells, maxR, maxC, limits) {
  const nr = Math.min(maxR + 1, limits.maxRows), nc = Math.min(maxC + 1, limits.maxCols);
  const rows = [];
  for (let r = 0; r < nr; r++) { const row = cells.get(r); rows.push(Array.from({ length: nc }, (_, c) => row?.get(c) ?? null)); }
  while (rows.length && rows[rows.length - 1].every((v) => v == null)) rows.pop();
  return { name, hidden: !!hidden, rows, totalRows: maxR + 1, totalCols: maxC + 1, truncated: maxR + 1 > limits.maxRows || maxC + 1 > limits.maxCols };
}
