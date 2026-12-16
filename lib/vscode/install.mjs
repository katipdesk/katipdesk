// VS Code çalışma alanı eklentisini (lib/vscode/extension) paketleyip kurar.
// Bağımlılıksız: .vsix basit bir zip'tir (sıkıştırmasız yazılır), kurulum `code --install-extension`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PKG, RUNTIME, rel } from '../paths.mjs';

const EXT_DIR = path.join(PKG, 'lib', 'vscode', 'extension');
const OUT_DIR = path.join(RUNTIME, 'vscode');

function manifest() {
  return JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'package.json'), 'utf8'));
}

export function extensionId() {
  const m = manifest();
  return `${m.publisher}.${m.name}`;
}

// --- editör bulma ---
// VS Code ailesi (VS Code, Antigravity IDE, Cursor, Windsurf…) aynı düzeni taşır:
// <uygulama>/resources/app/product.json → applicationName (CLI adı) + dataFolderName (~/.<ad>/extensions).
function editorAt(appDir) {
  try {
    const product = JSON.parse(fs.readFileSync(path.join(appDir, 'product.json'), 'utf8'));
    if (!product.applicationName || !product.dataFolderName) return null;
    const bin = path.join(appDir, 'bin', product.applicationName + (process.platform === 'win32' ? '.cmd' : ''));
    if (!fs.existsSync(bin)) return null;
    return { name: product.nameShort || product.applicationName, app: product.applicationName, cli: bin, dataDir: path.join(os.homedir(), product.dataFolderName) };
  } catch { return null; }
}

/** Editörün çalıştırılabilir yolundan (görevlerde ${execPath}) uygulama klasörü. */
function editorFromExec(execPath) {
  const appDir = process.platform === 'darwin'
    ? path.join(execPath.slice(0, execPath.indexOf('.app/') + 4), 'Contents', 'Resources', 'app')
    : path.join(path.dirname(execPath), 'resources', 'app');
  return editorAt(appDir);
}

/** Makinedeki VS Code ailesi editörleri (desteklenmeyenler dahil; süzme targets()'ta). */
export function findEditors() {
  const home = os.homedir();
  const roots = process.platform === 'darwin'
    ? ['/Applications', path.join(home, 'Applications')]
    : process.platform === 'win32'
      ? [path.join(process.env.LOCALAPPDATA || '', 'Programs'), process.env.ProgramFiles || 'C:\\Program Files']
      : ['/usr/share', '/opt', path.join(home, '.local', 'share')];
  const found = [];
  for (const root of roots) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { continue; }
    for (const n of names) {
      if (process.platform === 'darwin' && !n.endsWith('.app')) continue;
      const appDir = process.platform === 'darwin'
        ? path.join(root, n, 'Contents', 'Resources', 'app')
        : path.join(root, n, 'resources', 'app');
      const e = editorAt(appDir);
      if (e && !found.some((f) => f.cli === e.cli)) found.push(e);
    }
  }
  return found;
}

function isInstalled(editor) {
  if (!editor.dataDir) return false;
  const m = manifest();
  return fs.existsSync(path.join(editor.dataDir, 'extensions', `${m.publisher}.${m.name}-${m.version}`));
}

// Şimdilik yalnız VS Code (kullanıcı kararı 2026-10-23): dahili tarayıcı VS Code'da var; Antigravity IDE'de
// cockpit açılamadı. Başka editör yalnız --cli ile elle verilirse kurulur.
const SUPPORTED = new Set(['code', 'code-insiders']);
const supported = (e) => SUPPORTED.has(e.app);

/** Hedef editörler: --cli (tek CLI) > --exec (görevi çalıştıran editör; VS Code değilse boş) > makinedeki VS Code'lar. */
function targets({ cli: explicit, exec } = {}) {
  const given = explicit || process.env.SA_VSCODE_CLI;
  if (given) return [{ name: path.basename(given), cli: given, dataDir: null }];
  if (exec) {
    const e = editorFromExec(exec);
    if (!e) throw new Error(`editör tanınmadı: ${exec}`);
    return supported(e) ? [e] : [];
  }
  const all = findEditors().filter(supported);
  if (!all.length) throw new Error('VS Code bulunamadı — --cli <yol> ya da SA_VSCODE_CLI ile verin');
  return all;
}

function cli(bin, args) {
  const win = process.platform === 'win32';
  const r = win
    ? spawnSync(`"${bin}" ${args.map((a) => `"${a}"`).join(' ')}`, { encoding: 'utf8', shell: true })
    : spawnSync(bin, args, { encoding: 'utf8' });
  if (r.error) throw new Error(`${bin} çalıştırılamadı: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${path.basename(bin)} ${args[0]} başarısız: ${(r.stderr || r.stdout || '').trim()}`);
  return (r.stdout || '').trim();
}

// --- en küçük zip yazıcı (STORE) ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, n, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(0, 10); c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += local.length + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** lib/vscode/extension → .runtime/vscode/<id>-<sürüm>.vsix */
export function buildVsix() {
  const m = manifest();
  const files = fs.readdirSync(EXT_DIR).filter((f) => fs.statSync(path.join(EXT_DIR, f)).isFile());
  const vsixManifest = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${xml(m.name)}" Version="${xml(m.version)}" Publisher="${xml(m.publisher)}" />
    <DisplayName>${xml(m.displayName)}</DisplayName>
    <Description xml:space="preserve">${xml(m.description)}</Description>
    <Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xml(m.engines.vscode)}" /></Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code" /></Installation>
  <Dependencies />
  <Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" /></Assets>
</PackageManifest>
`;
  const contentTypes = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension=".json" ContentType="application/json" /><Default Extension=".js" ContentType="application/javascript" /><Default Extension=".vsixmanifest" ContentType="text/xml" /></Types>
`;
  const entries = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes) },
    { name: 'extension.vsixmanifest', data: Buffer.from(vsixManifest) },
    ...files.map((f) => ({ name: `extension/${f}`, data: fs.readFileSync(path.join(EXT_DIR, f)) })),
  ];
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, `${m.publisher}.${m.name}-${m.version}.vsix`);
  fs.writeFileSync(file, zip(entries));
  return file;
}

export function install(opts = {}) {
  const list = targets(opts);
  let vsix = null;
  const results = [];
  for (const e of list) {
    if (opts.ifMissing && isInstalled(e)) { results.push({ editor: e.name, status: 'zaten kurulu' }); continue; }
    vsix ||= buildVsix();
    try {
      cli(e.cli, ['--install-extension', vsix, '--force']);
      results.push({ editor: e.name, status: 'kuruldu' });
    } catch (err) { results.push({ editor: e.name, status: 'hata', error: err.message }); }
  }
  return { extension: extensionId(), vsix: vsix && rel(vsix), results };
}

export function uninstall(opts = {}) {
  return {
    extension: extensionId(),
    results: targets(opts).map((e) => {
      try { cli(e.cli, ['--uninstall-extension', extensionId()]); return { editor: e.name, status: 'kaldırıldı' }; } catch (err) { return { editor: e.name, status: 'hata', error: err.message }; }
    }),
  };
}
