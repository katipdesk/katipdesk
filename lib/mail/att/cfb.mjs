// Küçük, salt okunur OLE2 / Compound File Binary (CFB) okuyucu — eski Office (xls, doc) ekleri için.
// Biçim: [MS-CFB]. Yalnız dizin girişlerini listeler ve bir akışı (stream) bellekte okur; hiçbir
// akış yorumlanmaz ya da çalıştırılmaz. Döngülü/bozuk zincire karşı her zincir adımı sayılır.
export class CfbError extends Error {}

const SIG = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ENDOFCHAIN = 0xfffffffe, FREESECT = 0xffffffff;
const MAX_STREAM = 64 * 1024 * 1024;

export const isCfb = (buf) => Buffer.isBuffer(buf) && buf.length >= 512 && buf.subarray(0, 8).equals(SIG);

/**
 * @param {Buffer} buf
 * @returns {{ entries: {name: string, type: number, size: number, path: string}[], find(name): object|null, read(entryOrName): Buffer|null }}
 */
export function openCfb(buf) {
  if (!isCfb(buf)) throw new CfbError('OLE (CFB) dosyası değil');
  const major = buf.readUInt16LE(0x1a);
  const shift = buf.readUInt16LE(0x1e);
  const miniShift = buf.readUInt16LE(0x20);
  if (!((major === 3 && shift === 9) || (major === 4 && shift === 12)) || miniShift !== 6) throw new CfbError('OLE başlığı geçersiz');
  const SS = 1 << shift, MSS = 1 << miniShift;
  const nFat = buf.readUInt32LE(0x2c), dirStart = buf.readUInt32LE(0x30);
  const cutoff = buf.readUInt32LE(0x38), miniFatStart = buf.readUInt32LE(0x3c), nMiniFat = buf.readUInt32LE(0x40);
  let difat = buf.readUInt32LE(0x44); const nDifat = buf.readUInt32LE(0x48);
  const maxSectors = Math.ceil(buf.length / SS);
  if (nFat > maxSectors || nMiniFat > maxSectors || nDifat > maxSectors) throw new CfbError('OLE başlığı geçersiz');

  const off = (s) => (s + 1) * SS;
  const sector = (s) => {
    if (off(s) >= buf.length) throw new CfbError('OLE sektörü dosya dışında');
    return buf.subarray(off(s), Math.min(off(s) + SS, buf.length));
  };

  // FAT sektörlerinin listesi: başlıktaki 109 + DIFAT zinciri
  const fatSecs = [];
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(buf.readUInt32LE(0x4c + i * 4));
  for (let k = 0; k < nDifat && difat !== ENDOFCHAIN && difat !== FREESECT && fatSecs.length < nFat; k++) {
    const d = sector(difat);
    for (let i = 0; i < SS / 4 - 1 && fatSecs.length < nFat; i++) fatSecs.push(d.readUInt32LE(i * 4));
    difat = d.readUInt32LE(SS - 4);
  }
  const fat = new Uint32Array(fatSecs.length * (SS / 4));
  fatSecs.forEach((s, i) => { const d = sector(s); for (let j = 0; j < SS / 4 && j * 4 + 4 <= d.length; j++) fat[i * (SS / 4) + j] = d.readUInt32LE(j * 4); });

  const chain = (start, table, limit) => {
    const out = [];
    for (let s = start; s !== ENDOFCHAIN && s !== FREESECT; s = table[s]) {
      if (s >= table.length || out.length > limit) throw new CfbError('OLE zinciri bozuk');
      out.push(s);
    }
    return out;
  };
  const readChain = (start, size) => {
    const secs = chain(start, fat, maxSectors);
    const parts = secs.map(sector);
    const all = Buffer.concat(parts);
    return size == null ? all : all.subarray(0, size);
  };

  // Dizin
  const dir = readChain(dirStart, null);
  const raw = [];
  for (let i = 0; i + 128 <= dir.length; i += 128) {
    const nlen = dir.readUInt16LE(i + 64);
    const type = dir[i + 66];
    const name = nlen >= 2 && nlen <= 64 ? dir.subarray(i, i + nlen - 2).toString('utf16le') : '';
    raw.push({
      name, type,
      left: dir.readUInt32LE(i + 68), right: dir.readUInt32LE(i + 72), child: dir.readUInt32LE(i + 76),
      start: dir.readUInt32LE(i + 116),
      size: major === 3 ? dir.readUInt32LE(i + 120) : dir.readUInt32LE(i + 120) + dir.readUInt32LE(i + 124) * 2 ** 32,
    });
  }
  if (!raw.length || raw[0].type !== 5) throw new CfbError('OLE kök dizini yok');

  // Ağaçtan yol adları (kardeşler kırmızı-siyah ağaç; döngüye karşı ziyaret kümesi)
  const seen = new Set();
  const entries = [];
  const walk = (id, parent) => {
    if (id >= raw.length || id === FREESECT || seen.has(id)) return;
    seen.add(id);
    const e = raw[id];
    walk(e.left, parent);
    const p = parent ? `${parent}/${e.name}` : e.name;
    if (e.type === 1 || e.type === 2) entries.push({ name: e.name, type: e.type, size: e.size, path: p, start: e.start });
    if (e.type === 1) walk(e.child, p);
    walk(e.right, parent);
  };
  walk(raw[0].child, '');

  // Mini akış (küçük akışlar kökün akışında, 64 baytlık mini sektörlerle)
  let miniFat = null, miniStream = null;
  const ensureMini = () => {
    if (miniFat) return;
    const mf = nMiniFat ? readChain(miniFatStart, null) : Buffer.alloc(0);
    miniFat = new Uint32Array(mf.length / 4);
    for (let i = 0; i < miniFat.length; i++) miniFat[i] = mf.readUInt32LE(i * 4);
    miniStream = raw[0].size ? readChain(raw[0].start, raw[0].size) : Buffer.alloc(0);
  };

  function read(ref) {
    const e = typeof ref === 'string' ? entries.find((x) => x.type === 2 && x.name === ref) : ref;
    if (!e || e.type !== 2) return null;
    if (e.size > MAX_STREAM || e.size > buf.length * 2) throw new CfbError('OLE akışı çok büyük');
    if (e.size === 0) return Buffer.alloc(0);
    if (e.size < cutoff) {
      ensureMini();
      const secs = chain(e.start, miniFat, miniFat.length);
      const parts = secs.map((s) => { if ((s + 1) * MSS > miniStream.length) throw new CfbError('OLE mini sektörü dışarıda'); return miniStream.subarray(s * MSS, (s + 1) * MSS); });
      return Buffer.concat(parts).subarray(0, e.size);
    }
    const out = readChain(e.start, e.size);
    if (out.length < e.size) throw new CfbError('OLE akışı kesik');
    return out;
  }

  return { entries, find: (name) => entries.find((x) => x.name === name) || null, read };
}
