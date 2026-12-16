// Kurulum ve güncelleme: `sa init <klasör>` yeni bir Katip çalışma deposu kurar, `sa upgrade` paket
// güncellendikten sonra pakete ait dosyaları depoda yeniler. Ayrıntı: core/modules/workspace/workspace.md
//
// Dosya sahipliği (plan docs/plans/sablon-depo.md Faz 6):
//   paketin (MANAGED) — init yazar, upgrade her sürümde yeniler, elle düzenlenmez:
//       core/** (+ core/VERSION), AGENTS.md, CLAUDE.md, GEMINI.md, .github/copilot-instructions.md,
//       .env.example, bin/sa.mjs (paketteki komut satırına kısayol)
//   kurulumun — init bir kez yazar, upgrade dokunmaz:
//       local/RULES.md, docs/**, config/*.json, data/**, output/**, .vscode/**, README.md, package.json, .gitignore
//       (.gitignore'a upgrade yalnız eksik zorunlu satırları ekler, hiçbir satırı silmez)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PKG, PKG_NAME, ROOT, DOC_TYPES } from './paths.mjs';

export const MANAGED_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', '.env.example'];
export const MANAGED_DIRS = ['core'];
export const SHIM = 'bin/sa.mjs';
export const TEMPLATE_DIR = path.join(PKG, 'templates', 'workspace');
const IGNORE_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

export const pkgVersion = (dir = PKG) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || null; } catch { return null; }
};

/** Depoya yazılan komut kısayolu: çekirdek kurallardaki `node bin/sa.mjs …` kullanıcı deposunda da çalışır. */
export const shimSource = () => `#!/usr/bin/env node
// Katip komut kısayolu — kod npm paketinde (node_modules/${PKG_NAME}). Elle düzenlenmez; sa upgrade yeniler.
await import('${PKG_NAME}/bin/sa.mjs');
`;

/** Klasör adından npm paket adı: küçük harf, Türkçe harfler sadeleşir, yalnız [a-z0-9-]. */
export function slugName(name) {
  const s = String(name || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'katip-deposu';
}

/** Bir klasörün altındaki dosyalar (göreli, '/' ayraçlı, sıralı). */
export function listFiles(dir) {
  const out = [];
  const walk = (d, pre) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (IGNORE_NAMES.has(e.name)) continue;
      const r = pre ? `${pre}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r); else out.push(r);
    }
  };
  walk(dir, '');
  return out.sort();
}

/** Kaynak → hedef ayna farkı: { added, changed, removed } (göreli yollar). `keep` hedefte korunur. */
export function diffTree(src, dst, { keep = [] } = {}) {
  const a = listFiles(src), b = new Set(listFiles(dst));
  const added = [], changed = [];
  for (const f of a) {
    if (!b.has(f)) added.push(f);
    else if (!fs.readFileSync(path.join(src, f)).equals(fs.readFileSync(path.join(dst, f)))) changed.push(f);
    b.delete(f);
  }
  const removed = [...b].filter((f) => !keep.includes(f)).sort();
  return { added, changed, removed };
}

const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
const write = (to, text) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, text); };

/** Klasörü kaynakla aynalar (fazla dosyaları siler, `keep` hariç). Dönen: diffTree sonucu. */
export function mirrorDir(src, dst, opts = {}) {
  const d = diffTree(src, dst, opts);
  for (const f of [...d.added, ...d.changed]) copy(path.join(src, f), path.join(dst, f));
  for (const f of d.removed) fs.rmSync(path.join(dst, f));
  // boşalan alt klasörleri temizle
  const prune = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) prune(path.join(dir, e.name));
    if (dir !== dst && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  };
  prune(dst);
  return d;
}

/**
 * Pakete ait dosyaları depoya yazar ya da yeniler (init ve upgrade ortak). Dönen: { added, changed, removed }
 * — depo köküne göre yollar.
 */
export function syncManaged(root, { pkg = PKG, version = pkgVersion(pkg) } = {}) {
  const res = { added: [], changed: [], removed: [] };
  const note = (d, pre) => { for (const k of Object.keys(res)) res[k].push(...d[k].map((f) => `${pre}/${f}`)); };
  for (const dir of MANAGED_DIRS) note(mirrorDir(path.join(pkg, dir), path.join(root, dir), { keep: ['VERSION'] }), dir);
  const single = (rel, text) => {
    const to = path.join(root, rel);
    const old = fs.existsSync(to) ? fs.readFileSync(to, 'utf8') : null;
    if (old === text) return;
    write(to, text);
    res[old === null ? 'added' : 'changed'].push(rel);
  };
  for (const f of MANAGED_FILES) if (fs.existsSync(path.join(pkg, f))) single(f, fs.readFileSync(path.join(pkg, f), 'utf8'));
  single(SHIM, shimSource());
  if (version) single('core/VERSION', `${version}\n`);
  return res;
}

/** .gitignore'da eksik zorunlu satırları sona ekler (hiçbir satırı silmez). Dönen: eklenen satırlar. */
export function ensureGitignore(root, templateFile = path.join(TEMPLATE_DIR, 'gitignore')) {
  const want = fs.readFileSync(templateFile, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const file = path.join(root, '.gitignore');
  const have = new Set((fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').split('\n').map((l) => l.trim()));
  const missing = want.filter((l) => !have.has(l));
  if (missing.length) fs.appendFileSync(file, `${fs.existsSync(file) && !fs.readFileSync(file, 'utf8').endsWith('\n') ? '\n' : ''}# sa upgrade ekledi\n${missing.join('\n')}\n`);
  return missing;
}

/** Kurulum deposunun package.json'ı. */
export function workspacePackageJson(name, spec) {
  return {
    name: slugName(name), version: '0.0.0', private: true,
    description: 'Katip çalışma deposu — satış verisi ve ajan kuralları (kod: npm paketi katipdesk)',
    scripts: { check: 'sa check', sync: 'sa sync', cockpit: 'sa cockpit serve --open', upgrade: 'sa upgrade' },
    dependencies: { [PKG_NAME]: spec },
  };
}

/** Veri klasörleri (boşken git'te görünsünler diye .gitkeep). */
export const DATA_DIRS = ['data/settings', 'data/companies', 'data/deals', 'data/projects', 'data/activities', 'data/tasks', 'data/products',
  'data/mail', 'data/telegram', ...Object.values(DOC_TYPES).map((d) => `data/documents/${d}`), 'output/documents'];

const run = (cmd, args, cwd, opts = {}) => spawnSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true, shell: process.platform === 'win32' && cmd === 'npm', ...opts });

/**
 * `sa init <klasör>`: yeni çalışma deposu. Seçenekler: spec (npm sürüm/arşiv; varsayılan ^<sürüm>),
 * install (npm install, varsayılan true), git (git init + ilk commit, varsayılan true).
 */
export function initWorkspace(target, { spec, install = true, git = true, pkg = PKG, cwd = process.cwd(), log = console.log } = {}) {
  if (!target || target === true) throw new Error('klasör adı gerekli: sa init <klasör>');
  const root = path.resolve(cwd, String(target));
  if (root.split(path.sep).includes('node_modules')) throw new Error('node_modules içine kurulmaz');
  if (root === pkg || root.startsWith(pkg + path.sep)) throw new Error('Katip paketinin (geliştirme deposunun) içine kurulmaz');
  if (fs.existsSync(root) && listFiles(root).some((f) => !f.startsWith('.git/'))) throw new Error(`klasör boş değil: ${root}`);
  const version = pkgVersion(pkg);
  spec = spec && spec !== true ? String(spec) : `^${version}`;

  // 1. pakete ait dosyalar
  const managed = syncManaged(root, { pkg, version });
  // 2. kurulumun dosyaları (şablondan, bir kez)
  const tpl = path.join(pkg, 'templates', 'workspace');
  // npm paketine `.gitignore` adlı dosya girmez; şablonda `gitignore` olarak durur
  for (const f of listFiles(tpl)) copy(path.join(tpl, f), path.join(root, f === 'gitignore' ? '.gitignore' : f));
  for (const d of DATA_DIRS) write(path.join(root, d, '.gitkeep'), '');
  copy(path.join(pkg, 'core', 'defaults', 'settings', 'seller.json'), path.join(root, 'data', 'settings', 'seller.json'));
  write(path.join(root, 'package.json'), `${JSON.stringify(workspacePackageJson(path.basename(root), spec), null, 2)}\n`);
  log(`kuruldu: ${root} (katipdesk ${version}, ${managed.added.length} paket dosyası)`);

  // 3. npm install (kod node_modules'a gelir; bin/sa.mjs kısayolu onu çağırır)
  let installed = null;
  if (install) {
    log('npm install …');
    const r = run('npm', ['install', '--no-audit', '--no-fund'], root, { stdio: 'inherit' });
    installed = r.status === 0;
    if (!installed) log('uyarı: npm install başarısız — internet bağlantısını kontrol edip klasörde `npm install` çalıştırın');
  }
  // 4. git
  let committed = null;
  if (git) {
    const g = (...a) => run('git', a, root);
    if (g('init', '-b', 'main').status !== 0 && g('init').status !== 0) log('uyarı: git init başarısız — git kurulu mu?');
    else {
      g('add', '-A');
      const c = g('commit', '-m', `Katip kuruldu (katipdesk ${version})`);
      committed = c.status === 0;
      if (!committed) log('not: ilk commit atılamadı (git kullanıcı adı/e-postası tanımlı değil olabilir) — kurulum sohbetinde ajan tamamlar');
    }
  }
  return { root, version, spec, files: managed.added.length, installed, committed };
}

/** Depoda pakete ait dosyalarda commit'lenmemiş değişiklik var mı (git yoksa boş). */
export function dirtyManaged(root) {
  const r = run('git', ['status', '--porcelain', '--', ...MANAGED_DIRS, ...MANAGED_FILES, SHIM], root);
  if (r.status !== 0) return [];
  return r.stdout.split('\n').filter(Boolean).map((l) => l.slice(3));
}

/**
 * `sa upgrade`: (1) install ise `npm update katipdesk`, sonra güncel paketin kendi upgrade'i çalışır (yeni kod
 * yeni dosyaları yazar); (2) install=false ise bu paketin dosyalarıyla depoyu yeniler + .gitignore + sa check.
 */
export function upgradeWorkspace({ root = ROOT, pkg = PKG, install = true, force = false, from, check: runCheck = true, log = console.log } = {}) {
  if (path.resolve(root) === path.resolve(pkg)) throw new Error('geliştirme deposunda upgrade yok — çekirdek burada geliştirilir');
  if (!fs.existsSync(path.join(root, 'package.json'))) throw new Error(`Katip deposu bulunamadı: ${root}`);
  const installedDir = path.join(root, 'node_modules', PKG_NAME);
  if (install) {
    const before = pkgVersion(installedDir);
    log(`npm update ${PKG_NAME} (kurulu: ${before || '—'}) …`);
    const r = run('npm', ['update', PKG_NAME, '--no-audit', '--no-fund'], root, { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('npm update başarısız — internet bağlantısını kontrol edin');
    const next = path.join(installedDir, 'bin', 'sa.mjs');
    const args = [next, 'upgrade', '--no-install', ...(force ? ['--force'] : []), ...(before ? ['--from', before] : [])];
    const c = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true, env: { ...process.env, SA_ROOT: root } });
    return { delegated: true, status: c.status };
  }
  const dirty = dirtyManaged(root);
  if (dirty.length && !force) throw new Error(`pakete ait dosyalarda commit'lenmemiş değişiklik var (${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? ' …' : ''}) — önce commit'leyin ya da geri alın; kuruluma özel kural local/RULES.md'ye yazılır. Yine de ezmek için --force`);
  const oldCore = fs.existsSync(path.join(root, 'core', 'VERSION')) ? fs.readFileSync(path.join(root, 'core', 'VERSION'), 'utf8').trim() : null;
  const version = pkgVersion(pkg);
  const changes = syncManaged(root, { pkg, version });
  const gitignore = ensureGitignore(root, path.join(pkg, 'templates', 'workspace', 'gitignore'));
  // testler kapatır: sa check testleri çalıştırır, testler upgrade'i dener — döngü olmasın
  const check = runCheck ? spawnSync(process.execPath, [path.join(pkg, 'bin', 'sa.mjs'), 'check'], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, SA_ROOT: root } }) : null;
  return { from: from || oldCore, to: version, ...changes, gitignore, check: check ? { ok: check.status === 0, output: (check.stdout + check.stderr).trim().split('\n').slice(-4).join('\n') } : { ok: true, output: 'atlandı' } };
}
