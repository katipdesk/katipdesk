// Test yardımcısı: gerçek ek kullanmadan sentetik zip (xlsx/docx), OLE/CFB ve BIFF8 (xls) üretir.
// Yalnız testler kullanır; üretilen dosyalar diske yazılmaz.
import zlib from 'node:zlib';

// ---- ZIP ------------------------------------------------------------------------------------
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };

/** entries: { name: string|Buffer } → zip Buffer (deflate). opts.fakeSize: { name: usize } beyan edilen boyutu bozar. */
export function makeZip(entries, { store = false, fakeSize = {} } = {}) {
  const locals = [], central = [];
  let off = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const comp = store ? data : zlib.deflateRawSync(data);
    const nameB = Buffer.from(name, 'utf8');
    const usize = fakeSize[name] ?? data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(store ? 0 : 8, 8);
    lh.writeUInt32LE(crc32(data), 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(usize, 22); lh.writeUInt16LE(nameB.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(store ? 0 : 8, 10);
    ch.writeUInt32LE(crc32(data), 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(usize, 24); ch.writeUInt16LE(nameB.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nameB, comp); central.push(ch, nameB);
    off += 30 + nameB.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

const CT = (extra = '') => `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${extra}</Types>`;
const REL = (rels) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

/** Küçük xlsx: paylaşılan dize, satır içi dize, sayı, tarih stili, mantıksal, formül (kayıtlı değer). */
export function makeXlsx(extra = {}) {
  return makeZip({
    '[Content_Types].xml': CT(),
    '_rels/.rels': REL([['rId1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': '<workbook xmlns:r="r"><workbookPr/><sheets><sheet name="Fiyatlar" sheetId="1" r:id="rId1"/><sheet name="Gizli" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': REL([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'sharedStrings', 'sharedStrings.xml'], ['rId4', 'styles', 'styles.xml']]),
    'xl/sharedStrings.xml': '<sst><si><t>Ürün</t></si><si><r><t>Fi</t></r><r><t xml:space="preserve">yat &amp; KDV</t></r><rPh><t>x</t></rPh></si><si><t>Çelik_x000D_</t></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="4"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData>'
      + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'
      + '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="2"><v>1250.5</v></c><c r="C2" s="1"><v>45992</v></c><c r="D2" t="b"><v>1</v></c></row>'
      + '<row r="4"><c r="A4" t="inlineStr"><is><t>satır içi</t></is></c><c r="B4"><f>B2*2</f><v>2501</v></c><c r="C4" t="str"><f>A1</f><v>Ürün</v></c><c r="E4" t="e"><v>#DIV/0!</v></c></row>'
      + '</sheetData></worksheet>',
    'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>',
    ...extra,
  });
}

export function makeDocx(body, extra = {}) {
  return makeZip({
    '[Content_Types].xml': CT(),
    '_rels/.rels': REL([['rId1', 'officeDocument', 'word/document.xml']]),
    'word/document.xml': `<w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`,
    ...extra,
  });
}
export const P = (t) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;

// ---- CFB (OLE2) -----------------------------------------------------------------------------
const FREE = 0xffffffff, END = 0xfffffffe, FATSECT = 0xfffffffd, NONE = 0xffffffff;

/**
 * items: [{ name, data? (Buffer → akış, yoksa depo), parent? (depo adı) }] → CFB v3 Buffer.
 * 4096 bayttan küçük akışlar mini akışa yazılır (gerçek dosyalar gibi).
 */
export function makeCfb(items) {
  const SS = 512, MSS = 64;
  const entries = [{ name: 'Root Entry', type: 5, kids: [] }];
  const byName = new Map();
  for (const it of items) {
    const e = { name: it.name, type: it.data ? 2 : 1, data: it.data || null, kids: [] };
    entries.push(e); byName.set(it.name, e);
    (it.parent ? byName.get(it.parent) : entries[0]).kids.push(entries.length - 1);
  }
  // mini akış
  const mini = [], miniFat = [];
  for (const e of entries) {
    if (e.type !== 2 || e.data.length >= 4096 || !e.data.length) continue;
    const n = Math.ceil(e.data.length / MSS), start = miniFat.length;
    for (let k = 0; k < n; k++) miniFat.push(k === n - 1 ? END : start + k + 1);
    const b = Buffer.alloc(n * MSS); e.data.copy(b); mini.push(b);
    e.start = start; e.mini = true;
  }
  const miniStream = Buffer.concat(mini);
  const secs = (len) => Math.ceil(len / SS);
  const nDir = secs(entries.length * 128), nMiniFat = secs(miniFat.length * 4), nMini = secs(miniStream.length);
  const big = entries.filter((e) => e.type === 2 && !e.mini && e.data.length);
  const nBig = big.reduce((a, e) => a + secs(e.data.length), 0);
  let nFat = 1;
  while (Math.ceil((nFat + nDir + nMiniFat + nMini + nBig) / 128) > nFat) nFat++;
  const total = nFat + nDir + nMiniFat + nMini + nBig;
  const fat = new Array(nFat * 128).fill(FREE);
  let cur = 0;
  const alloc = (n) => { const s = cur; for (let k = 0; k < n; k++) fat[s + k] = k === n - 1 ? END : s + k + 1; cur += n; return n ? s : END; };
  for (let k = 0; k < nFat; k++) fat[cur++] = FATSECT;
  const dirStart = alloc(nDir), miniFatStart = alloc(nMiniFat), miniStart = alloc(nMini);
  for (const e of big) e.start = alloc(secs(e.data.length));
  entries[0].start = miniStream.length ? miniStart : END; entries[0].size = miniStream.length;

  const out = Buffer.alloc(SS * (1 + total));
  const h = out.subarray(0, SS);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(h);
  h.writeUInt16LE(0x3e, 0x18); h.writeUInt16LE(3, 0x1a); h.writeUInt16LE(0xfffe, 0x1c); h.writeUInt16LE(9, 0x1e); h.writeUInt16LE(6, 0x20);
  h.writeUInt32LE(nFat, 0x2c); h.writeUInt32LE(dirStart, 0x30); h.writeUInt32LE(4096, 0x38);
  h.writeUInt32LE(nMiniFat ? miniFatStart : END, 0x3c); h.writeUInt32LE(nMiniFat, 0x40); h.writeUInt32LE(END, 0x44); h.writeUInt32LE(0, 0x48);
  for (let i = 0; i < 109; i++) h.writeUInt32LE(i < nFat ? i : FREE, 0x4c + i * 4);
  const at = (s) => SS * (s + 1);
  fat.forEach((v, i) => out.writeUInt32LE(v >>> 0, at(Math.floor(i / 128)) + (i % 128) * 4));
  // dizin: çocuklar sağ kardeş zinciri
  entries.forEach((e, i) => {
    const o = at(dirStart) + i * 128;
    const nm = Buffer.from(e.name + '\0', 'utf16le'); nm.copy(out, o);
    out.writeUInt16LE(nm.length, o + 64); out[o + 66] = e.type; out[o + 67] = 1;
    out.writeUInt32LE(NONE, o + 68); out.writeUInt32LE(NONE, o + 72); out.writeUInt32LE(e.kids[0] ?? NONE, o + 76);
    out.writeUInt32LE((e.start ?? END) >>> 0, o + 116); out.writeUInt32LE(e.type === 5 ? e.size : e.data?.length || 0, o + 120);
  });
  for (const e of entries) e.kids.forEach((k, j) => { if (j + 1 < e.kids.length) out.writeUInt32LE(e.kids[j + 1], at(dirStart) + k * 128 + 72); });
  miniFat.forEach((v, i) => out.writeUInt32LE(v >>> 0, at(miniFatStart) + i * 4));
  miniStream.copy(out, at(miniStart));
  for (const e of big) e.data.copy(out, at(e.start));
  return out;
}

// ---- BIFF8 (xls Workbook akışı) -------------------------------------------------------------
const rec = (type, data) => { const h = Buffer.alloc(4); h.writeUInt16LE(type, 0); h.writeUInt16LE(data.length, 2); return Buffer.concat([h, data]); };
const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16LE(x, i * 2)); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
const f64 = (v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return b; };
const bof = (dt) => rec(0x0809, Buffer.concat([u16(0x0600, dt), Buffer.alloc(12)]));
const eof = () => rec(0x000a, Buffer.alloc(0));
/** XLUnicodeString; high=true → UTF-16 */
const xlstr = (s, high = /[^\x00-\xff]/.test(s), cchBytes = 2) => Buffer.concat([cchBytes === 2 ? u16(s.length) : Buffer.from([s.length]), Buffer.from([high ? 1 : 0]), Buffer.from(s, high ? 'utf16le' : 'latin1')]);

/**
 * sheets: [{ name, kind?: 0|1 (1 = XLM makro sayfası), hidden?, cells: [[r, c, value, opts]] }]
 * value: string → LABELSST, number → NUMBER (opts.date → tarih XF), {rk:n} → RK, {formulaStr:s}, {bool:b}
 * sst: paylaşılan dizeler (CONTINUE bölmesini test etmek için splitAt ile bölünür)
 */
export function makeXlsWorkbook({ sheets, splitSst = null, date1904 = false }) {
  const sst = [];
  const idx = (s) => { let i = sst.indexOf(s); if (i < 0) { sst.push(s); i = sst.length - 1; } return i; };
  const sheetStreams = sheets.map((sh) => {
    const parts = [bof(sh.kind === 1 ? 0x0040 : 0x0010)];
    for (const [r, c, v, o = {}] of sh.cells) {
      const xf = o.date ? 1 : 0;
      if (typeof v === 'string') parts.push(rec(0x00fd, Buffer.concat([u16(r, c, xf), u32(idx(v))])));
      else if (typeof v === 'number') parts.push(rec(0x0203, Buffer.concat([u16(r, c, xf), f64(v)])));
      else if (v.rk != null) parts.push(rec(0x027e, Buffer.concat([u16(r, c, xf), u32((v.rk << 2) | 2)])));
      else if (v.bool != null) parts.push(rec(0x0205, Buffer.concat([u16(r, c, xf), Buffer.from([v.bool ? 1 : 0, 0])])));
      else if (v.formulaStr != null) {
        parts.push(rec(0x0006, Buffer.concat([u16(r, c, xf), Buffer.from([0, 0, 0, 0, 0, 0, 0xff, 0xff]), u16(0), u32(0), u16(0)])));
        parts.push(rec(0x0207, xlstr(v.formulaStr)));
      }
    }
    parts.push(eof());
    return Buffer.concat(parts);
  });
  // SST kaydı (+ isteğe bağlı CONTINUE bölmesi)
  const sstBody = Buffer.concat([u32(sst.length), u32(sst.length), ...sst.map((s) => xlstr(s))]);
  let sstRecs;
  if (splitSst != null) {
    // splitSst: bölünecek dizenin karakter sırası değil, bayt konumu; CONTINUE yeni bayrak baytıyla başlar
    const { at, high } = splitSst;
    sstRecs = Buffer.concat([rec(0x00fc, sstBody.subarray(0, at)), rec(0x003c, Buffer.concat([Buffer.from([high ? 1 : 0]), sstBody.subarray(at)]))]);
  } else sstRecs = rec(0x00fc, sstBody);
  const bsRec = (pos, sh) => rec(0x0085, Buffer.concat([u32(pos), Buffer.from([sh.hidden ? 1 : 0, sh.kind || 0]), xlstr(sh.name, false, 1)]));
  const head = [bof(0x0005), rec(0x0022, u16(date1904 ? 1 : 0)), rec(0x041e, Buffer.concat([u16(164), xlstr('dd.mm.yyyy')])),
    rec(0x00e0, Buffer.concat([u16(0, 0), Buffer.alloc(16)])), rec(0x00e0, Buffer.concat([u16(0, 164), Buffer.alloc(16)]))];
  const headLen = head.reduce((a, b) => a + b.length, 0);
  const bsLen = sheets.reduce((a, sh) => a + bsRec(0, sh).length, 0);
  let pos = headLen + bsLen + sstRecs.length + 4;
  const bs = sheets.map((sh, i) => { const r = bsRec(pos, sh); pos += sheetStreams[i].length; return r; });
  return Buffer.concat([...head, ...bs, sstRecs, eof(), ...sheetStreams]);
}

export const makeXls = (wbOpts, extraItems = []) => makeCfb([{ name: 'Workbook', data: makeXlsWorkbook(wbOpts) }, ...extraItems]);
