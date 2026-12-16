#!/usr/bin/env node
/**
 * Doküman ve ajan belleği denetleyicisi — Katip (katipdesk)
 *
 * AGENTS.md "Ortak çalışma protokolü" → iş sonu adımı. Amaç: birden fazla ajan aynı
 * depoda çalışırken yapının bozulmaması ve bilginin kaybolmaması.
 *
 *   1. Kanonik dosyalar duruyor mu.
 *   2. Araç işaretçileri (CLAUDE.md, GEMINI.md, copilot) hâlâ işaretçi mi; AGENTS.md giriş dosyası iki
 *      katmanı (core/AGENTS.core.md + local/RULES.md) içeri alıyor mu ve gövde taşımıyor mu.
 *   3. Modül dokümanlarının künyesi ve zorunlu bölümleri (1/3/6).
 *   4. Her modül dokümanına kural dosyalarındaki indeksten (ya da ana dokümandan) ulaşılıyor mu.
 *   5. docs/plans/**: künye, durum sözlüğü, çift indeks kaydı, arşiv yeri, 90 gün tazelik.
 *   6. Relatif linkler kırık mı.
 *   7. AGENT-LOG satır biçimi, sıra, uzunluk, dosya boyutu.
 *   8. Dokümana / config'e sır sızmış mı.
 *   9. Tek-depo kuralı: depo kökünün dışına giden link var mı (başka depoya yönlendirme).
 *  10. Çekirdek taşınabilirliği: core/** yalnız core/ ve her kurulumda bulunan dosyalara link verir.
 *
 * Kullanım: node scripts/check-docs.mjs   Çıkış: hata varsa 1. Uyarılar çıkışı kırmaz.
 */
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, PKG } from '../lib/paths.mjs'; // çalışma deposu (npm ile kurulmuşsa paketin değil, kullanıcının deposu)
const DEV = ROOT === PKG; // Katip'in geliştirme deposu mu, sa init ile kurulmuş bir kullanıcı deposu mu
const errors = [];
const warnings = [];
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const err = (f, m) => errors.push(`${f}: ${m}`);
const warn = (f, m) => warnings.push(`${f}: ${m}`);
const read = (p) => fs.readFileSync(p, 'utf8').replace(/^﻿/, '');
const exists = (p) => fs.existsSync(p);
const abs = (p) => path.join(ROOT, p);
const d0 = new Date();
const TODAY = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`; // yerel gün
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s) => DATE_RE.test(s) && !Number.isNaN(Date.parse(s));
const daysSince = (d) => Math.floor((Date.parse(TODAY) - Date.parse(d)) / 86400000);

function collectMd(dir, skip = []) {
  if (!exists(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || skip.includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...collectMd(full, skip));
    else if (e.name.endsWith('.md')) out.push(full);
  }
  return out.sort();
}

function links(doc, body) {
  const out = [];
  const clean = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const m of clean.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const raw = m[1];
    if (/^(https?:|mailto:|#|tel:|data:|file:)/.test(raw) || /[<>{}]/.test(raw)) continue;
    const t = raw.split('#')[0];
    if (t) out.push({ raw, resolved: path.resolve(path.dirname(doc), decodeURIComponent(t)) });
  }
  return out;
}

function kunye(body) {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => /^\|\s*Alan\s*\|\s*Değer\s*\|/.test(l));
  if (start === -1) return null;
  const out = {};
  for (let i = start + 2; i < lines.length && lines[i].trim().startsWith('|'); i++) {
    const c = lines[i].split('|').map((x) => x.trim());
    if (c[1]) out[c[1]] = c[2] ?? '';
  }
  return out;
}

function tableRows(body, headerRe) {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => headerRe.test(l));
  if (start === -1) return null;
  const rows = [];
  for (let i = start + 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push({ line: i + 1, cells: lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()) });
  return rows;
}

// 1. kanonik dosyalar
const RULE_FILES = ['AGENTS.md', 'core/AGENTS.core.md', 'local/RULES.md']; // giriş + çekirdek + yerel katman
const CANONICAL = [...RULE_FILES, 'CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', 'README.md',
  'docs/AGENT-LOG.md', 'docs/decisions.md', 'core/modules/_TEMPLATE.md', 'docs/plans/README.md',
  ...(DEV ? ['docs/plans/archive/README.md', 'dev-docs/README.md'] : [])]; // ikisi yalnız geliştirme deposunda
for (const f of CANONICAL) if (!exists(abs(f))) err(f, 'kanonik dosya eksik');

// 2. işaretçiler
for (const f of ['CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md']) {
  if (!exists(abs(f))) continue;
  const b = read(abs(f));
  if (!/AGENTS\.md/.test(b)) err(f, 'AGENTS.md\'ye yönlendirmiyor');
  if (b.split('\n').length > 45) warn(f, 'işaretçi uzamış (>45 satır) — kural gövdesi AGENTS.md\'ye taşınmalı');
  if (/^#+\s*(Ortak çalışma protokolü|Modül indeksi|Planlar)/m.test(b)) err(f, 'kural gövdesi kopyalanmış — yalnız işaretçi olmalı');
}
if (exists(abs('AGENTS.md'))) {
  const b = read(abs('AGENTS.md'));
  for (const layer of ['core/AGENTS.core.md', 'local/RULES.md']) if (!b.includes(`](${layer})`)) err('AGENTS.md', `giriş dosyası ${layer} katmanını içeri almıyor`);
  if (b.split('\n').length > 40) warn('AGENTS.md', 'giriş dosyası uzamış (>40 satır) — kural core/ ya da local/ içine');
  if (/^#+\s*(Ortak çalışma protokolü|Modül indeksi|Planlar)/m.test(b)) err('AGENTS.md', 'giriş dosyasına kural gövdesi yazılmış — core/ ya da local/ içine taşı');
}
if (exists(abs('CLAUDE.md'))) {
  const b = read(abs('CLAUDE.md'));
  for (const layer of ['core/AGENTS.core.md', 'local/RULES.md']) if (!new RegExp(`^@${layer.replace('.', '\\.')}\\s*$`, 'm').test(b)) err('CLAUDE.md', `@${layer} içe alma satırı yok`);
}

// 3-4. modül dokümanları
const ruleLinks = RULE_FILES.filter((f) => exists(abs(f))).flatMap((f) => links(abs(f), read(abs(f))).map((l) => l.resolved));
const moduleDocs = collectMd(abs('core/modules')).filter((f) => !f.endsWith('_TEMPLATE.md'));
const reachable = new Set(ruleLinks);
let grew = true;
while (grew) {
  grew = false;
  for (const f of moduleDocs) if (reachable.has(f)) for (const l of links(f, read(f))) if (!reachable.has(l.resolved)) { reachable.add(l.resolved); grew = true; }
}
for (const f of moduleDocs) {
  const b = read(f);
  const k = kunye(b);
  if (!k) { err(rel(f), 'künye tablosu yok (| Alan | Değer |)'); continue; }
  if (!k['Durum']) err(rel(f), 'künyede Durum yok');
  if (!isDate(k['Güncelleme'] || '')) err(rel(f), `künyede Güncelleme tarihi geçersiz: "${k['Güncelleme'] || ''}"`);
  for (const s of ['1', '3', '6']) if (!new RegExp(`^##\\s+${s}\\.`, 'm').test(b)) warn(rel(f), `şablon bölümü §${s} yok`);
  if (!reachable.has(f)) err(rel(f), 'core/AGENTS.core.md modül indeksinden ya da ana dokümandan ulaşılamıyor');
}

// 5. planlar
const STATUSES = ['📝 taslak', '⏸ beklemede', '🚧 uygulanıyor', '✅ uygulandı', '⚪ iptal'];
const CLOSED = ['✅ uygulandı', '⚪ iptal'];
const plansReadme = exists(abs('docs/plans/README.md')) ? read(abs('docs/plans/README.md')) : '';
const archReadme = exists(abs('docs/plans/archive/README.md')) ? read(abs('docs/plans/archive/README.md')) : '';
const linkedFrom = (file, body) => new Set(links(file, body).map((l) => l.resolved));
const inAgents = new Set(ruleLinks);
const inIndex = linkedFrom(abs('docs/plans/README.md'), plansReadme);
const inArch = linkedFrom(abs('docs/plans/archive/README.md'), archReadme);
for (const f of collectMd(abs('docs/plans')).filter((f) => !f.endsWith('README.md'))) {
  const b = read(f);
  const k = kunye(b);
  const archived = rel(f).startsWith('docs/plans/archive/');
  if (!k) { err(rel(f), 'plan künyesi yok (| Alan | Değer |)'); continue; }
  const st = k['Durum'] || '';
  if (!STATUSES.includes(st)) err(rel(f), `Durum sözlük dışı: "${st}"`);
  for (const a of ['Kapsam', 'Karar tarihi', 'Güncelleme']) if (!k[a]) err(rel(f), `künyede ${a} yok`);
  for (const a of ['Karar tarihi', 'Güncelleme']) if (k[a] && !isDate(k[a])) err(rel(f), `${a} geçersiz tarih`);
  if (archived) {
    if (!CLOSED.includes(st)) err(rel(f), 'arşivde ama durumu kapalı değil');
    if (!inArch.has(f)) err(rel(f), 'arşiv indeksinde (docs/plans/archive/README.md) yok');
  } else {
    if (CLOSED.includes(st)) err(rel(f), 'kapanmış plan docs/plans/archive/ altına taşınmalı');
    if (!inAgents.has(f)) err(rel(f), 'local/RULES.md planlar tablosunda yok');
    if (!inIndex.has(f)) err(rel(f), 'docs/plans/README.md indeksinde yok');
    if (k['Güncelleme'] && isDate(k['Güncelleme']) && daysSince(k['Güncelleme']) > 90 && !(st.startsWith('⏸') && k['Uyanma tetiği'])) warn(rel(f), `90 günden eski (${k['Güncelleme']}) — gözden geçirip Güncelleme'yi tazele`);
  }
}

// 10. çekirdek taşınabilir mi: core/** paketle her kuruluma gider; yalnız her kurulumda bulunan dosyalara link verir
const PORTABLE = new Set(['AGENTS.md', 'local/RULES.md', 'docs/AGENT-LOG.md', 'docs/decisions.md', 'docs/plans/README.md', 'docs/plans', '.env.example']);
for (const f of collectMd(abs('core'))) {
  for (const l of links(f, read(f))) {
    const t = rel(l.resolved);
    if (!(t === 'core' || t.startsWith('core/') || PORTABLE.has(t))) err(rel(f), `çekirdekten yalnız bu depoda olan dosyaya link: ${l.raw} — düz metin yaz (\`${t}\`) ya da bilgiyi core/ içine taşı`);
  }
}

// 6. kırık linkler + 9. tek-depo kuralı
const allMd = [...['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'README.md', '.github/copilot-instructions.md'].map(abs).filter(exists),
  ...collectMd(abs('core')), ...collectMd(abs('local')),
  ...collectMd(abs('docs')), ...collectMd(abs('dev-docs'), ['examples'])];
for (const f of allMd) {
  const b = read(f);
  for (const l of links(f, b)) if (!exists(l.resolved)) err(rel(f), `kırık link: ${l.raw}`);
  if (!rel(f).startsWith('docs/AGENT-LOG') && !rel(f).startsWith('docs/decisions') && links(f, b).some((l) => rel(l.resolved).startsWith('..'))) warn(rel(f), 'depo dışına link var — bu depo tekil projedir, bilgi buraya taşınmalı');
}

// 7. AGENT-LOG
const LOG = abs('docs/AGENT-LOG.md');
if (exists(LOG)) {
  const b = read(LOG);
  const rows = tableRows(b, /^\|\s*Tarih\s*\|\s*Agent\s*\|\s*Kapsam\s*\|\s*Ne değişti\s*\|\s*Doküman\s*\|/);
  if (!rows) err('docs/AGENT-LOG.md', 'tablo başlığı bulunamadı (| Tarih | Agent | Kapsam | Ne değişti | Doküman |)');
  else {
    let prev = '9999-99-99';
    for (const r of rows) {
      const [d, agent, scope, what] = r.cells;
      if (r.cells.length < 5) { err('docs/AGENT-LOG.md', `satır ${r.line}: 5 sütun olmalı`); continue; }
      if (!isDate(d)) err('docs/AGENT-LOG.md', `satır ${r.line}: tarih geçersiz "${d}"`);
      if (!agent || !scope || !what) err('docs/AGENT-LOG.md', `satır ${r.line}: boş alan`);
      if (d > prev) warn('docs/AGENT-LOG.md', `satır ${r.line}: sıra bozuk (yeni satır en üste)`);
      if (what.length > 600) warn('docs/AGENT-LOG.md', `satır ${r.line}: ${what.length} karakter (hedef ≤600 — ayrıntı dokümana)`);
      prev = isDate(d) ? d : prev;
    }
  }
  const size = fs.statSync(LOG).size;
  if (size > 24 * 1024) warn('docs/AGENT-LOG.md', `${Math.round(size / 1024)} KB > 24 KB — eski satırları docs/agent-log-archive.md'ye taşı`);
}

// 8. sır taraması
const SECRET_RES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'özel anahtar'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'GitHub token'],
  [/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/, 'API anahtarı'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS anahtarı'],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/\b(?:password|parola|şifre|pass)\s*[:=]\s*["']?[^\s"'`<>{}]{6,}/i, 'parola değeri'],
];
const scanFiles = [...allMd, ...['config', '.claude'].flatMap((d) => (exists(abs(d)) ? fs.readdirSync(abs(d), { recursive: true }).map((x) => path.join(abs(d), x)) : []))
  .filter((f) => /\.(json|md|mjs|txt|ya?ml)$/.test(f) && !f.endsWith('settings.local.json'))];
for (const f of scanFiles) {
  const b = read(f);
  for (const [re, name] of SECRET_RES) if (re.test(b)) err(rel(f), `olası sır: ${name} — değeri .env'e taşı, yalnız adını yaz`);
}
if (exists(abs('.env'))) {
  const ignored = read(abs('.gitignore')).split('\n').some((l) => l.trim() === '.env');
  if (!ignored) err('.gitignore', '.env git dışı değil');
}

// çıktı
for (const w of warnings) console.log(`⚠  ${w}`);
for (const e of errors) console.log(`✖  ${e}`);
console.log(`check-docs: ${errors.length} hata, ${warnings.length} uyarı`);
process.exitCode = errors.length ? 1 : 0;
