#!/usr/bin/env node
/**
 * Yayın kapısı — npm paketine iş verisi ya da kişisel bilgi girmesin (karar 2026-10-26 ve 2026-12-15,
 * docs/decisions.md). Bu depo hem Katip'in kaynağı hem sahibinin gerçek iş verisini taşır; paket yalnız
 * çekirdeği (kod + core/ kuralları) taşımalı. İki kapı:
 *
 *   1. Yol: `npm pack --dry-run --json` dosya listesinde yasak yol (data/, config/, local/, .env …) var mı.
 *   2. İçerik: paketlenecek metin dosyalarında yerel veriden türetilen bir işaret geçiyor mu — firma adının
 *      ayırt edici kelimeleri, firma kimliği, alan adları, kişi ad-soyadı ve e-postası, proje adları, satıcı
 *      künyesi (ünvan, vergi no, IBAN, telefon, e-posta, web), mail hesap adresleri. Bulunan işaret çıktıda
 *      kısaltılır (`Ka..`) — tam ad terminale de yazılmaz.
 *
 * Yerel veri yoksa (temiz kurulum, CI) içerik kapısı atlanır. LICENSE (bilinçli telif satırı) ve
 * cockpit/vendor/ (değiştirilmemiş üçüncü taraf kodu) taranmaz.
 * package.json → prepublishOnly bunu çalıştırır; elle: node scripts/check-package.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { PKG as ROOT, DATA, CONFIG } from '../lib/paths.mjs'; // ROOT burada paket kökü (npm pack); yerel veri DATA/CONFIG'ten
const FORBIDDEN = [/^data\//, /^config\//, /^output\//, /^local\//, /^\.env$/, /^\.env\./, /^docs\/AGENT-LOG/, /^docs\/plans\//, /^docs\/decisions/, /^dev-docs\//, /^\.runtime\//, /^cockpit\/data\.js$/];
const ALLOWED_ENV = new Set(['.env.example']);
const NO_SCAN = [/^LICENSE$/, /^cockpit\/vendor\//];
const TEXT = /\.(mjs|cjs|js|json|md|html|css|txt|example)$/;

/** Karşılaştırma biçimi: Türkçe küçük harf, ı→i, aksan düşer, harf/rakam dışı her şey tek boşluk. */
export const fold = (s) => String(s ?? '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const short = (s) => `${String(s).trim().slice(0, 2)}..`;

// Firma adlarında sık geçen genel kelimeler — tek başına işaret sayılmaz (tam ünvan yine aranır).
const STOP = new Set(fold(`
  anonim sirketi limited ticaret sanayi sanayii ithalat ihracat pazarlama danismanlik muhendislik
  tekstil textile textiles iplik dokuma orme boya apre konfeksiyon mensucat makina makine makineleri
  otomasyon elektrik elektronik yazilim bilisim bilgisayar teknoloji teknolojileri sistem sistemleri
  endustri endustriyel kimya plastik metal enerji insaat grup group holding global genel uluslararasi
  international trading industry industries company corporation turkiye turkey istanbul izmir bursa ankara
  kayseri gaziantep denizli adana kocaeli tekirdag marmara anadolu yatirim uretim urunleri hizmetleri
  lojistik nakliyat polyester naylon basincli kaplar ambalaj kagit gida tarim saglik medikal otomotiv
  yedek parca dis tic san ltd sti tld musteri firma sirket proje projesi guncel
  satis sales destek support muhasebe iletisim contact admin office bilgi
`).split(' '));

const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com', 'yahoo.com', 'yandex.com', 'yandex.com.tr', 'icloud.com', 'me.com', 'msn.com', 'mynet.com', 'proton.me', 'protonmail.com']);
const PLACEHOLDER = /doldur|\.json\b|^(firma|örnek|ornek|example)$/i;

function readJsonDir(dir) {
  const d = path.join(DATA, dir);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.json')).flatMap((f) => {
    try { return [JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'))]; } catch { return []; }
  });
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(path.isAbsolute(file) ? file : path.join(DATA, file), 'utf8')); } catch { return null; }
}

/** Yerel veriden işaret listesi: { phrase (katlanmış), compact (yalnız kimlik/numara), label, kind }. */
export function markers({ companies = [], projects = [], seller = null, mail = null, owners = [] } = {}) {
  const out = new Map();
  const phrase = (raw, kind, { words = false } = {}) => {
    if (PLACEHOLDER.test(String(raw ?? ''))) return; // doldurulmamış şablon değeri işaret değildir
    const f = fold(raw);
    if (f.length >= 5 && !STOP.has(f)) out.set(`p:${f}`, { phrase: f, label: short(raw), kind });
    if (words) for (const w of f.split(' ')) if (w.length >= 5 && !STOP.has(w) && !/^\d+$/.test(w)) out.set(`p:${w}`, { phrase: w, label: short(w), kind });
  };
  const person = (raw, kind) => { const f = fold(raw); if (f.split(' ').length >= 2) phrase(raw, kind); };
  const number = (raw, kind) => { const c = fold(raw).replace(/ /g, ''); if (c.length >= 8) out.set(`c:${c}`, { compact: c, label: `${c.slice(0, 2)}..`, kind }); };
  const email = (raw, kind) => { if (raw && String(raw).includes('@')) phrase(raw, kind); };
  const domain = (raw, kind) => {
    if (!raw) return;
    const host = String(raw).replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].toLowerCase();
    if (FREE_MAIL.has(host)) return;
    phrase(host, kind);
    phrase(host.split('.')[0], kind); // alan adının asıl adı: firma.com.tr → firma
  };
  const ownDomains = new Set();
  for (const a of mail?.accounts || []) for (const x of [a.user, ...(a.addresses || [])]) if (x) {
    email(x, 'mail hesabı');
    const [local, host] = String(x).split('@');
    phrase(local, 'mail kullanıcı adı'); // kişi adıysa (ad@firma) tek başına da aranır; genel adlar STOP'ta
    ownDomains.add(host);
  }
  for (const o of owners) phrase(o, 'kayıt sahibi (owner)');
  for (const c of companies) {
    phrase(c.name, 'firma', { words: true });
    phrase(String(c.id || '').replace(/-/g, ' '), 'firma kimliği');
    number(c.taxId, 'firma vergi no');
    for (const d of c.emailDomains || []) domain(d, 'firma alan adı');
    domain(c.website, 'firma web');
    for (const p of c.contacts || []) { person(p.name, 'kişi'); email(p.email, 'kişi e-postası'); number(p.phone, 'kişi telefonu'); }
  }
  for (const p of projects) { phrase(p.title, 'proje', { words: true }); for (const k of p.keywords || []) phrase(k, 'proje anahtar kelimesi'); }
  if (seller) {
    phrase(seller.name, 'satıcı ünvanı', { words: true });
    phrase(seller.shortName, 'satıcı kısa adı', { words: true });
    number(seller.taxId, 'satıcı vergi no');
    number(seller.phone, 'satıcı telefonu');
    email(seller.email, 'satıcı e-postası');
    domain(seller.website, 'satıcı web');
    for (const b of seller.bankAccounts || []) number(b.iban, 'IBAN');
    if (seller.signatory?.name) person(seller.signatory.name, 'imza yetkilisi');
  }
  for (const d of ownDomains) if (d) domain(d, 'mail alan adı');
  return [...out.values()];
}

/** Bir metinde geçen işaretler: [{ line, label, kind }]. İfade kelime sınırıyla, numara bitişik aranır. */
export function scanText(text, list) {
  const hits = [];
  String(text).split('\n').forEach((raw, i) => {
    const f = ` ${fold(raw)} `;
    const c = f.replace(/ /g, '');
    for (const m of list) if (m.phrase ? f.includes(` ${m.phrase} `) : c.includes(m.compact)) hits.push({ line: i + 1, label: m.label, kind: m.kind });
  });
  return hits;
}

/**
 * Etiket kapısı: ön sürüm (`0.1.0-alpha.0`) `latest` olarak yayınlanmaz — `npm install katipdesk` diyen herkes onu
 * alırdı. npm 11 package.json → publishConfig.tag'i yok sayıyor; etiket komut satırından gelir (`--tag next`).
 * Dönen: hata metni ya da null. Yayın dışı (elle çalıştırma, npm pack) hiçbir şey denetlemez.
 */
export function tagProblem({ version, command, tag }) {
  if (command !== 'publish') return null;
  const pre = String(version || '').includes('-');
  if (pre && (!tag || tag === 'latest')) return `ön sürüm ${version} "latest" etiketiyle yayınlanamaz — npm publish --tag next`;
  return null;
}

function main() {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const tp = tagProblem({ version, command: process.env.npm_command, tag: process.env.npm_config_tag });
  if (tp) { console.error(`✖  ${tp}`); process.exit(1); }
  const r = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, shell: process.platform === 'win32' });
  if (r.status !== 0) { console.error(`check-package: npm pack çalışmadı — ${r.stderr}`); process.exit(1); }
  let files;
  try { files = JSON.parse(r.stdout)[0].files.map((f) => f.path); } catch (e) { console.error(`check-package: npm pack çıktısı okunamadı — ${e.message}`); process.exit(1); }

  const bad = files.filter((f) => !ALLOWED_ENV.has(f) && FORBIDDEN.some((re) => re.test(f)));
  for (const f of bad) console.log(`✖  pakete girmemeli: ${f}`);

  const companies = readJsonDir('companies');
  const projects = readJsonDir('projects');
  const owners = [...new Set([...companies, ...projects, ...readJsonDir('deals')].map((r) => r.owner).filter(Boolean))];
  const list = markers({ companies, projects, seller: readJson('settings/seller.json'), mail: readJson(path.join(CONFIG, 'mail.json')), owners });
  let leaks = 0;
  if (!list.length) console.log('check-package: yerel veri yok — içerik taraması atlandı');
  else {
    for (const f of files.filter((p) => TEXT.test(p) && !NO_SCAN.some((re) => re.test(p)))) {
      for (const h of scanText(fs.readFileSync(path.join(ROOT, f), 'utf8'), list)) { leaks++; console.log(`✖  ${f}:${h.line} — ${h.kind} (${h.label})`); }
    }
  }
  console.log(`check-package: ${files.length} dosya, ${bad.length} yasak yol, ${list.length} işaretle ${leaks} içerik bulgusu${bad.length ? ' — package.json → files beyaz listesini düzelt' : ''}${leaks ? ' — gerçek adı kurmaca adla değiştir ya da local/ içine taşı' : ''}`);
  process.exit(bad.length || leaks ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
