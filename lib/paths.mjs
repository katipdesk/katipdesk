// Yolların tek kaynağı. Bütün betikler yolu buradan alır; böylece veri klasörü test/demo için
// SA_DATA_DIR ile başka yere çevrilebilir.
//
// İki kök vardır (plan docs/plans/sablon-depo.md Faz 4):
//   PKG  — kodun yeri: bin/, lib/, scripts/, test/, cockpit sayfası. Bu dosyanın konumundan gelir.
//   ROOT — çalışma deposu: data/, output/, config/, .env, .runtime/, git. Sırayla:
//          1. SA_ROOT ortam değişkeni;
//          2. çalışma dizininden yukarı doğru ilk "Katip deposu": package.json'ı `katipdesk` adını taşıyan
//             (geliştirme deposu) ya da `katipdesk`'e bağımlı olan (npm ile kurulmuş kullanıcı deposu);
//             node_modules içindeki klasörler sayılmaz;
//          3. bulunamazsa: kod bir node_modules içinde değilse PKG (geliştirme deposu — eski davranış),
//             içindeyse çalışma dizini.
// Geliştirme deposunda ikisi aynı klasördür; davranış değişmez.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG_NAME = 'katipdesk';
export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const inNodeModules = (dir) => path.resolve(dir).split(path.sep).includes('node_modules');

/** Klasör bir Katip deposu mu: package.json adı katipdesk ya da katipdesk bağımlılığı var. */
export function isWorkspace(dir) {
  if (inNodeModules(dir)) return false;
  let pj;
  try { pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return false; }
  return pj?.name === PKG_NAME || Boolean(pj?.dependencies?.[PKG_NAME] || pj?.devDependencies?.[PKG_NAME]);
}

/** Başlangıç klasöründen köke doğru ilk Katip deposu; yoksa null. */
export function findWorkspace(start) {
  for (let d = path.resolve(start); ; d = path.dirname(d)) {
    if (isWorkspace(d)) return d;
    if (path.dirname(d) === d) return null;
  }
}

/** Çalışma deposunu çözer. Dönen `source`: SA_ROOT | cwd | package | none (bulunamadı, çalışma dizini). */
export function resolveRoot({ env = process.env, cwd = process.cwd(), pkg = PKG } = {}) {
  if (env.SA_ROOT) return { root: path.resolve(cwd, env.SA_ROOT), source: 'SA_ROOT' };
  const found = findWorkspace(cwd);
  if (found) return { root: found, source: 'cwd' };
  return inNodeModules(pkg) ? { root: path.resolve(cwd), source: 'none' } : { root: pkg, source: 'package' };
}

const resolved = resolveRoot();
export const ROOT = resolved.root;
export const ROOT_SOURCE = resolved.source;
// Alt süreçler (sa check, cockpit üretimi, senkron denetimi, Telegram ajanı) çalışma dizinleri farklı olsa da
// aynı depoyu görsün: çözülen kök ortama yazılır, çocuk süreç 1. adımdan bulur.
process.env.SA_ROOT = ROOT;
export const DATA = path.resolve(ROOT, process.env.SA_DATA_DIR || 'data');
export const OUTPUT = path.resolve(ROOT, process.env.SA_OUTPUT_DIR || 'output');
export const RUNTIME = path.resolve(ROOT, process.env.SA_RUNTIME_DIR || '.runtime'); // git dışı: log, kilit, geçici
export const ENV_FILE = path.resolve(ROOT, process.env.SA_ENV_FILE || '.env'); // sırlar (git dışı)
export const CONFIG = path.resolve(ROOT, process.env.SA_CONFIG_DIR || 'config');
export const COCKPIT = path.join(ROOT, 'cockpit'); // çalışma deposunda: üretilen data.js
export const COCKPIT_APP = path.join(PKG, 'cockpit'); // paketle gelen sayfa: index.html, viewer/, vendor/
export const DEFAULTS = path.join(PKG, 'core', 'defaults'); // paketle gelen varsayılan ayarlar ve şablonlar

export const dirs = {
  settings: path.join(DATA, 'settings'),
  companies: path.join(DATA, 'companies'),
  deals: path.join(DATA, 'deals'),
  projects: path.join(DATA, 'projects'),
  activities: path.join(DATA, 'activities'),
  tasks: path.join(DATA, 'tasks'),
  products: path.join(DATA, 'products'),
  mail: path.join(DATA, 'mail'),
  telegram: path.join(DATA, 'telegram'), // git dışı: bota gelen işler
  documents: path.join(DATA, 'documents'),
};

/**
 * Ayar dosyasının okunacağı yol: kurulumun kendi dosyası (`<ayar>/<ad>`) varsa o, yoksa paketle gelen varsayılan
 * (`<varsayılan>/settings/<ad>`). Kullanıcı dosyayı yazana dek yeni sürümün varsayılanı kendiliğinden geçerlidir.
 * seller.json için kullanılmaz: künyenin varsayılanı yoktur, core/defaults/settings/seller.json yalnız şablondur.
 */
export function resolveSettingsFile(name, settingsDir = dirs.settings, defaultsDir = DEFAULTS) {
  const own = path.join(settingsDir, name);
  return fs.existsSync(own) ? own : path.join(defaultsDir, 'settings', name);
}
export const settingsFile = (name) => resolveSettingsFile(name);

// Belge tipi → klasör adı (data/documents/<klasör>, output/documents/<klasör>)
export const DOC_TYPES = {
  quote: 'quotes',
  proforma: 'proformas',
  invoice: 'invoices',
  'packing-list': 'packing-lists',
};

/** data/mail/<hesap>/ altında mail kaydı OLMAYAN dosyalar: kaldığı yer + spam klasörü indeksi. */
export const MAIL_META_FILES = new Set(['state.json', 'spam.json']);
export const isMailMeta = (f) => MAIL_META_FILES.has(path.basename(f));

export const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
