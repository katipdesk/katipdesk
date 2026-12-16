// Zamanlanmış görev kurulumu — çalıştığı işletim sistemine göre:
//   macOS   → launchd LaunchAgent (~/Library/LaunchAgents/*.plist)
//   Windows → Görev Zamanlayıcı (schtasks) + cockpit için Başlangıç klasörü kısayolu
//   Linux   → kullanıcı crontab'ı
// Üç görev: (1) senkron — her N dakikada `sa sync`; (2) cockpit — oturum açılınca `sa cockpit serve`;
// (3) Telegram botu — `sa telegram serve` (config/telegram.json enabled + .env'de token varsa).
// Kurulum kaydı .runtime/schedule.json'a yazılır (git dışı, makineye özel).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, PKG, RUNTIME } from '../paths.mjs';
import { writeJson, readJson, shortHash, nowIso, ensureDir } from '../store.mjs';
import { automationConfig } from '../automation.mjs';
import { telegramConfig, hasToken } from '../telegram/config.mjs';

const NODE = process.execPath;
const CLI = path.join(PKG, 'bin', 'sa.mjs'); // kod paketten; görevler ROOT'ta çalışır (WorkingDirectory / cd)
const LOGS = path.join(RUNTIME, 'logs');
const TAG = `katipdesk-${shortHash(ROOT, 6)}`; // aynı makinede iki klon çakışmasın
const SCHEDULE_FILE = path.join(RUNTIME, 'schedule.json');

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, ...opts });
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() };
};
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ------------------------------------------------------------------ macOS

const macLabel = (kind) => `com.${TAG}.${kind}`;
const macPlist = (kind) => path.join(os.homedir(), 'Library', 'LaunchAgents', `${macLabel(kind)}.plist`);
const uid = () => process.getuid?.() ?? run('id', ['-u']).out;

function macWrite(kind, args, { interval, keepAlive }) {
  const pathEnv = [path.dirname(NODE), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${macLabel(kind)}</string>
  <key>ProgramArguments</key>
  <array>${[NODE, CLI, ...args].map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>WorkingDirectory</key><string>${xml(ROOT)}</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(pathEnv)}</string></dict>
  <key>RunAtLoad</key><true/>
  ${interval ? `<key>StartInterval</key><integer>${interval * 60}</integer>` : ''}
  ${keepAlive ? '<key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>' : ''}
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(path.join(LOGS, `launchd-${kind}.log`))}</string>
  <key>StandardErrorPath</key><string>${xml(path.join(LOGS, `launchd-${kind}.log`))}</string>
</dict>
</plist>
`;
  const file = macPlist(kind);
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, body);
  run('launchctl', ['bootout', `gui/${uid()}/${macLabel(kind)}`]);
  const r = run('launchctl', ['bootstrap', `gui/${uid()}`, file]);
  if (r.code !== 0) throw new Error(`launchctl bootstrap ${kind}: ${r.out}`);
  return { name: macLabel(kind), kind, detail: file };
}

function macRemove(kind) {
  run('launchctl', ['bootout', `gui/${uid()}/${macLabel(kind)}`]);
  try { fs.unlinkSync(macPlist(kind)); return true; } catch { return false; }
}

const macStatus = (kind) => {
  const r = run('launchctl', ['print', `gui/${uid()}/${macLabel(kind)}`]);
  if (r.code !== 0) return { kind, installed: false };
  const state = r.out.match(/\bstate = ([^\n]+)/)?.[1]?.trim();
  const lastExit = r.out.match(/last exit code = (.+)/)?.[1];
  return { kind, installed: true, state, lastExit };
};

// ------------------------------------------------------------------ Windows

const winTask = (kind) => `${TAG}-${kind}`;
const winStartup = (kind = 'cockpit') => path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', `${TAG}-${kind}.vbs`);

/** Konsol penceresi açmadan çalıştıran .vbs sarmalayıcı (.runtime altında). */
function winWrappers(kind, args) {
  ensureDir(RUNTIME);
  const cmdFile = path.join(RUNTIME, `${kind}.cmd`);
  fs.writeFileSync(cmdFile, `@echo off\r\nchcp 65001 >nul\r\ncd /d "${ROOT}"\r\n"${NODE}" "${CLI}" ${args.join(' ')} >> "${path.join(LOGS, `task-${kind}.log`)}" 2>&1\r\n`);
  const vbsFile = path.join(RUNTIME, `${kind}-hidden.vbs`);
  // wscript UTF-8 okumaz; Türkçe karakterli yol için UTF-16LE + BOM yazılır.
  fs.writeFileSync(vbsFile, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`CreateObject("WScript.Shell").Run """${cmdFile}""", 0, False\r\n`, 'utf16le')]));
  return vbsFile;
}

function winInstallSync(interval) {
  const vbs = winWrappers('sync', ['sync']);
  const r = run('schtasks', ['/Create', '/F', '/TN', winTask('sync'), '/SC', 'MINUTE', '/MO', String(interval), '/TR', `wscript.exe "${vbs}"`]);
  if (r.code !== 0) throw new Error(`schtasks: ${r.out}`);
  return { name: winTask('sync'), kind: 'sync', detail: `Görev Zamanlayıcı → ${winTask('sync')}` };
}

/** Oturum açılınca başlayan sürekli servis (cockpit, telegram). ONLOGON görevi çoğu makinede yönetici ister; Başlangıç klasörü istemez. */
function winInstallStartup(kind, args) {
  const vbs = winWrappers(kind, args);
  fs.copyFileSync(vbs, winStartup(kind));
  run('wscript.exe', [vbs]); // hemen başlat (zaten çalışıyorsa ikinci kopya kendi kendine çıkar: cockpit portu dolu, bot kilidi)
  return { name: `${TAG}-${kind}`, kind, detail: winStartup(kind) };
}

const winStatus = (kind) => {
  if (kind !== 'sync') return { kind, installed: fs.existsSync(winStartup(kind)) };
  const r = run('schtasks', ['/Query', '/TN', winTask(kind), '/V', '/FO', 'LIST']);
  if (r.code !== 0) return { kind, installed: false };
  const pick = (k) => r.out.match(new RegExp(`${k}:\\s*(.+)`))?.[1]?.trim();
  return { kind, installed: true, state: pick('Status'), lastRun: pick('Last Run Time'), lastExit: pick('Last Result') };
};

// ------------------------------------------------------------------ Linux (cron)

const CRON_MARK = `# ${TAG}`;
function cronSet(lines) {
  const cur = run('crontab', ['-l']).out.split('\n').filter((l) => l && !l.includes(CRON_MARK) && !l.startsWith('no crontab'));
  const next = [...cur, ...lines.map((l) => `${l} ${CRON_MARK}`)].join('\n') + '\n';
  const r = spawnSync('crontab', ['-'], { input: next, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`crontab: ${r.stderr}`);
}
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// ------------------------------------------------------------------ dışa açılan

export function install({ interval, cockpit, telegram } = {}) {
  const cfg = automationConfig();
  const minutes = Number(interval || cfg.sync.intervalMinutes) || 30;
  const withCockpit = cockpit ?? cfg.cockpit.autostart;
  const withTelegram = (telegram ?? telegramConfig().enabled) && hasToken(); // token yoksa servis kurulmaz
  const port = cfg.cockpit.port;
  ensureDir(LOGS);
  const tasks = [];
  if (process.platform === 'darwin') {
    tasks.push(macWrite('sync', ['sync'], { interval: minutes }));
    if (withCockpit) tasks.push(macWrite('cockpit', ['cockpit', 'serve', '--port', String(port)], { keepAlive: true }));
    else macRemove('cockpit');
    if (withTelegram) tasks.push(macWrite('telegram', ['telegram', 'serve'], { keepAlive: true }));
    else macRemove('telegram');
  } else if (process.platform === 'win32') {
    tasks.push(winInstallSync(minutes));
    if (withCockpit) tasks.push(winInstallStartup('cockpit', ['cockpit', 'serve', '--port', String(port)]));
    if (withTelegram) tasks.push(winInstallStartup('telegram', ['telegram', 'serve']));
    else { try { fs.unlinkSync(winStartup('telegram')); } catch { /* yok */ } }
  } else {
    const log = path.join(LOGS, 'cron.log');
    const lines = [`*/${Math.min(minutes, 59)} * * * * cd ${q(ROOT)} && ${q(NODE)} ${q(CLI)} sync >> ${q(log)} 2>&1`];
    if (withCockpit) lines.push(`@reboot cd ${q(ROOT)} && ${q(NODE)} ${q(CLI)} cockpit serve --port ${port} >> ${q(log)} 2>&1`);
    if (withTelegram) lines.push(`@reboot cd ${q(ROOT)} && ${q(NODE)} ${q(CLI)} telegram serve >> ${q(log)} 2>&1`);
    cronSet(lines);
    tasks.push({ name: TAG, kind: 'cron', detail: 'crontab -l' });
  }
  const rec = { installedAt: nowIso(), platform: process.platform, node: NODE, intervalMinutes: minutes, cockpitPort: withCockpit ? port : null, telegram: withTelegram, tasks };
  writeJson(SCHEDULE_FILE, rec);
  return rec;
}

export function uninstall() {
  const removed = [];
  if (process.platform === 'darwin') { for (const k of ['sync', 'cockpit', 'telegram']) if (macRemove(k)) removed.push(macLabel(k)); }
  else if (process.platform === 'win32') {
    if (run('schtasks', ['/Delete', '/F', '/TN', winTask('sync')]).code === 0) removed.push(winTask('sync'));
    for (const k of ['cockpit', 'telegram']) { try { fs.unlinkSync(winStartup(k)); removed.push(winStartup(k)); } catch { /* yok */ } }
  } else { cronSet([]); removed.push('crontab satırları'); }
  try { fs.unlinkSync(SCHEDULE_FILE); } catch { /* yok */ }
  return removed;
}

export function status() {
  const rec = readJson(SCHEDULE_FILE, null);
  let tasks;
  if (process.platform === 'darwin') tasks = ['sync', 'cockpit', 'telegram'].map(macStatus);
  else if (process.platform === 'win32') tasks = ['sync', 'cockpit', 'telegram'].map(winStatus);
  else tasks = [{ kind: 'cron', installed: run('crontab', ['-l']).out.includes(CRON_MARK) }];
  return { platform: process.platform, record: rec, tasks, lastSync: readJson(path.join(RUNTIME, 'last-sync.json'), null) };
}
