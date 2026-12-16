// Dosya tabanlı veri deposu. Her kayıt tek bir JSON dosyasıdır (git'te satır satır
// diff alınır, iki ajanın değişikliği birleştirilebilir). Kayıtlar 2 boşluk girintili,
// anahtar sırası korunarak, sonda yeni satırla yazılır — gereksiz diff üretmemek için.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const exists = (p) => fs.existsSync(p);
export const ensureDir = (d) => fs.mkdirSync(d, { recursive: true });

export function readJson(file, fallback = undefined) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (e) {
    if (fallback !== undefined && e.code === 'ENOENT') return fallback;
    if (fallback !== undefined && e.code !== 'ENOENT') throw new Error(`${file}: JSON okunamadı — ${e.message}`);
    throw e;
  }
}

/** İçerik değişmediyse dosyaya dokunmaz (gereksiz commit ve cockpit tetiklemesi olmasın). */
export function writeJson(file, data) {
  ensureDir(path.dirname(file));
  const text = JSON.stringify(data, null, 2) + '\n';
  if (exists(file) && fs.readFileSync(file, 'utf8') === text) return false;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return true;
}

export function writeText(file, text) {
  ensureDir(path.dirname(file));
  if (exists(file) && fs.readFileSync(file, 'utf8') === text) return false;
  fs.writeFileSync(file, text);
  return true;
}

/** Bir klasördeki (özyinelemeli) .json dosyalarını sıralı listeler. */
export function listJsonFiles(dir, { recursive = true, skip = [] } = {}) {
  if (!exists(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || skip.includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (recursive) out.push(...listJsonFiles(full, { recursive, skip })); }
    else if (e.name.endsWith('.json')) out.push(full);
  }
  return out.sort();
}

/** Klasördeki kayıtları okur; bozuk dosya tüm listeyi düşürmez, `errors`a yazılır. */
export function loadAll(dir, opts = {}) {
  const items = [];
  const errors = [];
  for (const f of listJsonFiles(dir, opts)) {
    try { items.push({ ...readJson(f), __file: f }); }
    catch (e) { errors.push({ file: f, error: e.message }); }
  }
  return { items, errors };
}

const TR = { ç: 'c', ğ: 'g', ı: 'i', İ: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', Ö: 'o', Ş: 's', Ü: 'u' };
export function slugify(s, max = 60) {
  return String(s ?? '')
    .replace(/[çğıİöşüÇĞÖŞÜ]/g, (c) => TR[c])
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, max).replace(/-+$/, '') || 'kayit';
}

export const shortHash = (s, n = 10) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, n);

/** Yerel takvim günü `YYYY-MM-DD` (UTC değil: Türkiye'de 00:00–03:00 arası UTC günü bir gün geridedir). */
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => localDay();
export const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

/** `PREFIX-YYYY-NNNN` biçiminde sıradaki numara; mevcut dosya adlarından türetilir (ayrı sayaç dosyası yok → çakışma yok). */
export function nextNumber(dir, prefix, year = new Date().getFullYear(), pad = 4) {
  const re = new RegExp(`^${prefix}-${year}-(\\d+)\\.json$`);
  let max = 0;
  if (exists(dir)) for (const f of fs.readdirSync(dir)) { const m = f.match(re); if (m) max = Math.max(max, Number(m[1])); }
  return `${prefix}-${year}-${String(max + 1).padStart(pad, '0')}`;
}
