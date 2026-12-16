// Katip çalışma alanı eklentisi — yalnız cockpit sayfası olan klasörde etkinleşir
// (package.json → activationEvents). Kurulum: node bin/sa.mjs vscode install
// Ayrıntı: core/modules/cockpit/cockpit.md §3 "VS Code çalışma alanı"
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

let child = null; // bu pencerenin başlattığı cockpit sunucusu (varsa)
let output = null;

// Geliştirme deposunda cockpit/index.html köktedir; npm ile kurulan kullanıcı deposunda paketin içindedir.
const PAGES = [['cockpit', 'index.html'], ['node_modules', 'katipdesk', 'cockpit', 'index.html']];

function cockpitPage(folder) {
  for (const p of PAGES) { const f = path.join(folder.uri.fsPath, ...p); if (fs.existsSync(f)) return f; }
  return null;
}

function cockpitFolder() {
  return (vscode.workspace.workspaceFolders || []).find((f) => f.uri.scheme === 'file' && cockpitPage(f));
}

async function run(command, ...args) {
  try { return await vscode.commands.executeCommand(command, ...args); } catch (e) {
    console.warn(`[katip] ${command}: ${e && e.message}`);
    return undefined;
  }
}

/** Zamanlayıcının başlattığı canlı sunucunun portu: config/automation.json → cockpit.port. */
function cockpitPort(folder) {
  try { return Number(JSON.parse(fs.readFileSync(path.join(folder.uri.fsPath, 'config', 'automation.json'), 'utf8'))?.cockpit?.port) || 4310; } catch { return 4310; }
}
function serverUp(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 800 }, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

/** Sunucuyu çalıştıracak Node: zamanlayıcının kaydettiği (.runtime/schedule.json) ya da editörün kendi Node'u. */
function nodeCommand(folder) {
  try {
    const n = JSON.parse(fs.readFileSync(path.join(folder.uri.fsPath, '.runtime', 'schedule.json'), 'utf8')).node;
    if (n && fs.existsSync(n)) return { cmd: n, env: {} };
  } catch { /* zamanlayıcı kurulmamış */ }
  return { cmd: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
}

/**
 * Canlı sunucu yoksa başlatır (bu pencereye bağlı alt süreç; pencere kapanınca durur).
 * Zamanlayıcı kuruluysa sunucu zaten oturum boyunca çalışır, burada yalnız yoklanır.
 */
async function ensureServer(folder, port) {
  if (await serverUp(port)) return true;
  if (!child || child.exitCode != null) {
    const sa = path.join(path.dirname(path.dirname(cockpitPage(folder))), 'bin', 'sa.mjs');
    if (!fs.existsSync(sa)) return false;
    const { cmd, env } = nodeCommand(folder);
    output ??= vscode.window.createOutputChannel('Katip');
    output.appendLine(`[katip] cockpit sunucusu başlatılıyor: ${cmd} ${sa} cockpit serve --port ${port}`);
    try {
      child = spawn(cmd, [sa, 'cockpit', 'serve', '--port', String(port)], { cwd: folder.uri.fsPath, env: { ...process.env, ...env }, windowsHide: true });
      child.stdout.on('data', (d) => output.append(String(d)));
      child.stderr.on('data', (d) => output.append(String(d)));
      child.on('exit', (code) => { output.appendLine(`[katip] cockpit sunucusu durdu (${code})`); child = null; });
      child.on('error', (e) => { output.appendLine(`[katip] başlatılamadı: ${e.message}`); child = null; });
    } catch (e) { output.appendLine(`[katip] başlatılamadı: ${e.message}`); return false; }
  }
  for (let i = 0; i < 25; i++) { // ~5 sn
    await new Promise((r) => setTimeout(r, 200));
    if (await serverUp(port)) return true;
    if (!child) break; // süreç düştü (ör. port başka programda)
  }
  return false;
}

async function openCockpit(folder) {
  const cfg = vscode.workspace.getConfiguration('katip', folder.uri);
  const custom = String(cfg.get('cockpit.url') || '').trim();
  const fileUrl = vscode.Uri.file(cockpitPage(folder)).toString();
  if (await hasBrowser()) {
    // Cockpit localhost'tan açılır (canlı + spam düğmeleri yazabilir); sunucu yoksa başlatılır.
    // Başlatılamazsa dosya kipi (salt okunur). reuseUrlFilter: açık (ya da geri yüklenmiş) aynı adresli
    // sekme varsa ikincisi açılmaz; hash'siz adres verilir ki seçili sekme/çekmece (#t=…) korunsun.
    const port = cockpitPort(folder);
    let url = custom ? custom.split('#')[0] : null;
    if (!url) {
      const up = cfg.get('cockpit.startServer', true) ? await ensureServer(folder, port) : await serverUp(port);
      url = up ? `http://127.0.0.1:${port}/` : fileUrl;
      if (!up) output?.appendLine('[katip] sunucu yok — cockpit dosyadan (salt okunur) açıldı');
    }
    return run('workbench.action.browser.open', { url, reuseUrlFilter: url });
  }
  // Dahili tarayıcı yoksa (Antigravity IDE, eski VS Code) hiçbir şey yapılmaz — şimdilik yalnız VS Code.
}

const hasBrowser = async () => (await vscode.commands.getCommands(true)).includes('workbench.action.browser.open');

/** Sayfanın <title>'ı: geri yüklenen tarayıcı sekmesinin etiketi budur (sayfa yüklenmeden önce de). */
function cockpitTitle(folder) {
  try { return /<title>([^<]+)<\/title>/i.exec(fs.readFileSync(cockpitPage(folder), 'utf8'))?.[1].trim() || null; } catch { return null; }
}

/**
 * Önceki oturumdan geri yüklenen cockpit sekmesi var mı? Tarayıcı sekmesinin API'de URL'si yok; etiketi
 * sayfa başlığıdır. reuseUrlFilter açılışta geri yüklenen sekmeyi yakalamıyor (VS Code 1.144: her açılışta
 * ikinci "Satış Cockpit" sekmesi açılıyordu), bu yüzden sekme etiketlerine ayrıca bakılır.
 */
function cockpitTabOpen(title) {
  return vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.label === title && !(t.input instanceof vscode.TabInputText)));
}

/** Açılışta editörlerin geri yüklenmesini bekler (en çok ~3 sn); cockpit sekmesi görünürse true. */
async function waitForRestoredCockpit(folder) {
  const title = cockpitTitle(folder);
  if (!title) return false;
  for (let i = 0; i < 15; i++) {
    if (cockpitTabOpen(title)) return true;
    // Başka sekmeler geri yüklendiyse ve cockpit aralarında yoksa beklemeye gerek yok.
    if (i >= 3 && vscode.window.tabGroups.all.some((g) => g.tabs.length)) return false;
    await new Promise((r) => setTimeout(r, 200));
  }
  return cockpitTabOpen(title);
}

async function applyLayout(folder, { force = false } = {}) {
  if (!(await hasBrowser())) return; // düzen yalnız cockpit açılabiliyorsa uygulanır
  const cfg = vscode.workspace.getConfiguration('katip', folder.uri);
  if (force || cfg.get('startup.hideSideBar', true)) await run('workbench.action.closeSidebar');
  if (force || cfg.get('startup.openCockpit', true)) {
    if (!force && await waitForRestoredCockpit(folder)) {
      // VS Code sekmeyi kendisi geri yükledi: yenisi açılmaz; sekme localhost'tan yüklenebilsin diye sunucu yoklanır.
      if (!String(cfg.get('cockpit.url') || '').trim() && cfg.get('cockpit.startServer', true)) await ensureServer(folder, cockpitPort(folder));
    } else await openCockpit(folder);
  }
  if (force || cfg.get('startup.showChat', true)) await run('workbench.action.focusAuxiliaryBar');
}

exports.activate = async function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('katip.openCockpit', () => { const f = cockpitFolder(); if (f) return openCockpit(f); }),
    vscode.commands.registerCommand('katip.applyLayout', () => { const f = cockpitFolder(); if (f) return applyLayout(f, { force: true }); }),
  );
  const folder = cockpitFolder();
  if (folder) await applyLayout(folder);
};

exports.deactivate = function deactivate() {
  if (child && child.exitCode == null) { try { child.kill(); } catch { /* zaten durmuş */ } }
};
