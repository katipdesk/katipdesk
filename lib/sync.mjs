// Senkron turu — zamanlanmış görevin çalıştırdığı tek iş.
// pull → mail çek → eşleştir → belgeleri üret → cockpit verisi → denetim → commit → push → (isteğe bağlı) ajan kancası
// Her adım hatayı kaydeder ve sonraki adıma geçer; yalnız git'in yarım kalmış bir
// rebase/merge'de olması turu tamamen durdurur. Sonuç: .runtime/last-sync.json.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, PKG, RUNTIME } from './paths.mjs';
import { writeJson, readJson, nowIso, ensureDir } from './store.mjs';
import { log, warn, error } from './log.mjs';
import * as git from './git.mjs';
import { automationConfig } from './automation.mjs';

const LOCK = path.join(RUNTIME, 'sync.lock');
const LAST = path.join(RUNTIME, 'last-sync.json');
const STALE_LOCK_MS = 60 * 60 * 1000;

/** Depo kilidi: senkron turu ve Telegram ajan işi git'e aynı anda dokunmasın. `owner` kimin tuttuğunu yazar. */
export function acquireLock(owner = 'sync') {
  ensureDir(RUNTIME);
  if (fs.existsSync(LOCK)) {
    const age = Date.now() - fs.statSync(LOCK).mtimeMs;
    if (age < STALE_LOCK_MS) return false;
    warn('sync', `bayat kilit siliniyor (${Math.round(age / 60000)} dk)`);
    releaseLock();
  }
  try { fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, owner, at: nowIso() }), { flag: 'wx' }); }
  catch (e) { if (e.code === 'EEXIST') return acquireLock(owner); throw e; }
  return true;
}
export const releaseLock = () => { try { fs.unlinkSync(LOCK); } catch { /* yok */ } };
export const lockInfo = () => readJson(LOCK, null);

async function step(report, name, fn) {
  try {
    const r = await fn();
    report.steps[name] = r ?? { ok: true };
  } catch (e) {
    error('sync', `${name}: ${e.message}`);
    report.steps[name] = { error: e.message };
    report.errors.push(`${name}: ${e.message}`);
  }
}

export async function runSync(opts = {}) {
  const cfg = automationConfig().sync;
  const o = { git: true, mail: cfg.mail, documents: cfg.renderDocuments, pdf: cfg.pdf, commit: cfg.commit, push: cfg.push, hook: true,
    ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) };
  if (!acquireLock()) { log('sync', 'başka bir senkron sürüyor — atlandı'); return { skipped: 'kilit' }; }
  const report = { startedAt: nowIso(), finishedAt: null, ok: false, host: process.platform, steps: {}, errors: [] };
  try {
    if (o.git && git.repoBusy()) throw new Error('git deposu yarım bir rebase/merge içinde — elle çözülmeli, senkron durdu');

    if (o.git) await step(report, 'pull', () => {
      const r = git.pull();
      if (r.error) throw new Error(`pull başarısız (çakışma olabilir, rebase geri alındı): ${r.error}`);
      return r;
    });

    if (o.mail) await step(report, 'mail', async () => {
      const { fetchAll } = await import('./mail/fetch.mjs');
      const accounts = await fetchAll();
      for (const a of accounts) if (a.error) report.errors.push(`mail ${a.id}: ${a.error}`);
      return { accounts };
    });

    await step(report, 'link', async () => (await import('./mail/link.mjs')).linkAll());

    if (o.documents) await step(report, 'documents', async () => {
      const { renderAll } = await import('./documents/index.mjs');
      const r = await renderAll({ pdf: o.pdf, onlyChanged: true });
      return { rendered: r.map((x) => x.number) };
    });

    await step(report, 'check', () => {
      const r = spawnSync(process.execPath, [path.join(PKG, 'scripts/check-data.mjs'), '--quiet'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
      return { code: r.status, output: (r.stdout + r.stderr).trim().split('\n').slice(-15) };
    });

    if (o.git && o.commit) await step(report, 'commit', () => {
      const newMail = (report.steps.mail?.accounts || []).reduce((a, x) => a + (x.new || 0), 0);
      const docs = report.steps.documents?.rendered?.length || 0;
      const stamp = new Date().toLocaleString('sv-SE', { hour12: false }).slice(0, 16);
      const files = git.commitPaths(cfg.commitPaths, `otomatik senkron ${stamp} — ${newMail} yeni mail, ${docs} belge`);
      if (!files) return { files: 0 };
      return { files: files.length, sha: git.git(['rev-parse', '--short', 'HEAD']).stdout };
    });

    if (o.git && o.push) await step(report, 'push', () => {
      const r = git.push();
      if (r.error) throw new Error(`push reddedildi (--force kullanılmaz): ${r.error}`);
      return r;
    });

    report.ok = report.errors.length === 0;
  } catch (e) {
    error('sync', e.message);
    report.errors.push(e.message);
  } finally {
    report.finishedAt = nowIso();
    writeJson(LAST, report);
    // cockpit verisi en sonda: last-sync de panoya girsin
    try { (await import('./cockpit/build.mjs')).buildCockpit({ quiet: true }); } catch (e) { warn('sync', `cockpit: ${e.message}`); }
    releaseLock();
  }

  if (o.hook) await runPostSyncHook(report);
  log('sync', report.ok ? 'tamam' : `hatalarla bitti: ${report.errors.join(' | ')}`);
  return report;
}

/** config/automation.json → postSync.command: senkrondan sonra herhangi bir ajan CLI'si (claude, codex, gemini…). */
async function runPostSyncHook(report) {
  const h = automationConfig().postSync;
  if (!h.command) return;
  const newMail = (report.steps.mail?.accounts || []).reduce((a, x) => a + (x.new || 0), 0);
  const unmatched = report.steps.link?.unmatched || 0;
  const pending = report.steps.link?.pending || 0;
  if (h.onlyWhenNewMail && newMail === 0) return;
  log('hook', `çalıştırılıyor: ${h.command}`);
  const r = spawnSync(h.command, { cwd: ROOT, shell: true, encoding: 'utf8', windowsHide: true, timeout: h.timeoutMinutes * 60000, env: { ...process.env, SA_NEW_MAIL: String(newMail), SA_UNMATCHED: String(unmatched), SA_PENDING: String(pending) } });
  const last = readJson(LAST, {});
  last.hook = { command: h.command, code: r.status, at: nowIso(), output: ((r.stdout || '') + (r.stderr || '')).trim().split('\n').slice(-20) };
  writeJson(LAST, last);
  if (r.status !== 0) warn('hook', `çıkış kodu ${r.status}`);
}
