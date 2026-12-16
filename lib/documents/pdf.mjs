// HTML → PDF: makinede yüklü Chrome / Edge / Chromium'un headless yazdırması.
// npm bağımlılığı yok (puppeteer yerine). Tarayıcı bulunamazsa null döner; HTML yine
// kalır ve tarayıcıdan "Yazdır → PDF" ile basılabilir.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { RUNTIME } from '../paths.mjs';
import { warn } from '../log.mjs';

function candidates() {
  const list = [];
  if (process.env.SA_CHROME) list.push(process.env.SA_CHROME);
  if (process.platform === 'darwin') {
    for (const base of ['/Applications', path.join(process.env.HOME || '', 'Applications')]) {
      list.push(
        `${base}/Google Chrome.app/Contents/MacOS/Google Chrome`,
        `${base}/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`,
        `${base}/Chromium.app/Contents/MacOS/Chromium`,
        `${base}/Brave Browser.app/Contents/MacOS/Brave Browser`,
      );
    }
  } else if (process.platform === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
    for (const r of roots) {
      list.push(
        path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(r, 'Chromium', 'Application', 'chrome.exe'),
      );
    }
  } else {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      const r = spawnSync('which', [name], { encoding: 'utf8' });
      if (r.status === 0 && r.stdout.trim()) list.push(r.stdout.trim());
    }
  }
  return list;
}

let cached;
/** Kullanılabilir tarayıcı yolu ya da null. */
export function findBrowser() {
  if (cached !== undefined) return cached;
  cached = candidates().find((p) => p && fs.existsSync(p)) || null;
  return cached;
}

/**
 * @param {string} htmlFile mutlak yol
 * @param {string} pdfFile  mutlak yol
 * @returns {string|null} oluşan PDF yolu ya da null
 */
export function htmlToPdf(htmlFile, pdfFile) {
  const browser = findBrowser();
  if (!browser) {
    warn('pdf', 'Chrome/Edge/Chromium bulunamadı — yalnız HTML üretildi (SA_CHROME ile yol verilebilir)');
    return null;
  }
  const profile = path.join(RUNTIME, 'chrome-profile');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(path.dirname(pdfFile), { recursive: true });
  const tmp = `${pdfFile}.tmp-${process.pid}`;
  const args = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--hide-scrollbars',
    `--user-data-dir=${profile}`,
    '--no-pdf-header-footer',
    `--print-to-pdf=${tmp}`,
    pathToFileURL(htmlFile).href,
  ];
  const r = spawnSync(browser, args, { encoding: 'utf8', timeout: 60000, windowsHide: true });
  if (!fs.existsSync(tmp) || fs.statSync(tmp).size === 0) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* yok */ }
    warn('pdf', `PDF üretilemedi (${path.basename(htmlFile)}): ${(r.error?.message || r.stderr || '').toString().split('\n').slice(-3).join(' ').trim()}`);
    return null;
  }
  fs.renameSync(tmp, pdfFile);
  return pdfFile;
}
