// Küçük, salt okunur ZIP okuyucu — xlsx/docx (OOXML) ekleri için. Bağımlılık yok (node:zlib).
// Dosya diske AÇILMAZ: istenen giriş bellekte çözülür, yalnız adıyla okunur (zip-slip yok).
// Zip bombasına karşı: giriş sayısı, giriş başına ve toplam açılmış boyut, sıkıştırma oranı sınırlı.
// Desteklenmeyen (ve reddedilen): şifreli giriş, zip64, çok parçalı arşiv, store/deflate dışı yöntem.
import zlib from 'node:zlib';

export const ZIP_LIMITS = { maxEntries: 5000, maxEntryBytes: 32 * 1024 * 1024, maxTotalBytes: 128 * 1024 * 1024, maxRatio: 200 };

const EOCD = 0x06054b50, CDH = 0x02014b50, LFH = 0x04034b50;

export class ZipError extends Error {}

/**
 * @param {Buffer} buf
 * @returns {{ names: string[], has(name): boolean, read(name): Buffer|null, text(name): string|null }}
 */
export function openZip(buf, limits = ZIP_LIMITS) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new ZipError('zip değil');
  // Sondan geriye EOCD imzası (yorum alanı en fazla 65535 bayt)
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('zip dizini bulunamadı');
  const disk = buf.readUInt16LE(eocd + 4), cdDisk = buf.readUInt16LE(eocd + 6);
  const count = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12), cdOff = buf.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0) throw new ZipError('çok parçalı zip desteklenmiyor');
  if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) throw new ZipError('zip64 desteklenmiyor');
  if (count > limits.maxEntries) throw new ZipError(`zip'te çok fazla dosya (${count})`);
  if (cdOff + cdSize > buf.length) throw new ZipError('zip dizini bozuk');

  const entries = new Map();
  let p = cdOff, declared = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CDH) throw new ZipError('zip dizini bozuk');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString(flags & 0x800 ? 'utf8' : 'latin1');
    p += 46 + nlen + xlen + clen;
    if (csize === 0xffffffff || usize === 0xffffffff || lho === 0xffffffff) throw new ZipError('zip64 desteklenmiyor');
    declared += usize;
    entries.set(name, { name, flags, method, csize, usize, lho });
  }
  if (declared > limits.maxTotalBytes) throw new ZipError('zip açılınca çok büyük (zip bombası?)');

  let opened = 0;
  function read(name) {
    const e = entries.get(name);
    if (!e) return null;
    if (e.flags & 0x1) throw new ZipError('şifreli zip girişi');
    if (e.usize > limits.maxEntryBytes) throw new ZipError(`zip girişi çok büyük: ${name}`);
    if (e.csize > 0 && e.usize > 1024 * 1024 && e.usize / e.csize > limits.maxRatio) throw new ZipError('sıkıştırma oranı şüpheli (zip bombası?)');
    if (e.lho + 30 > buf.length || buf.readUInt32LE(e.lho) !== LFH) throw new ZipError('zip girişi bozuk');
    const start = e.lho + 30 + buf.readUInt16LE(e.lho + 26) + buf.readUInt16LE(e.lho + 28);
    if (start + e.csize > buf.length) throw new ZipError('zip girişi kesik');
    const raw = buf.subarray(start, start + e.csize);
    let out;
    if (e.method === 0) out = Buffer.from(raw);
    else if (e.method === 8) {
      try { out = zlib.inflateRawSync(raw, { maxOutputLength: Math.min(e.usize, limits.maxEntryBytes) || 1 }); }
      catch (err) { throw new ZipError(`zip girişi açılamadı: ${name} (${err.code || err.message})`); }
    } else throw new ZipError(`desteklenmeyen sıkıştırma yöntemi ${e.method}`);
    if (out.length !== e.usize) throw new ZipError(`zip girişi boyutu tutmuyor: ${name}`);
    opened += out.length;
    if (opened > limits.maxTotalBytes) throw new ZipError('zip açılınca çok büyük (zip bombası?)');
    return out;
  }
  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    read,
    text: (name) => { const b = read(name); return b ? b.toString('utf8') : null; },
  };
}
