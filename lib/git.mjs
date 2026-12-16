// Otomatik commit + push yardımcıları. Kural (AGENTS.md → Çalışma akışı):
// yalnız verilen yollar commit'lenir, --force asla kullanılmaz, çakışmada durulur.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './paths.mjs';

export function git(args, { allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  if (r.error) throw new Error(`git bulunamadı: ${r.error.message}`);
  const out = { code: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
  if (out.code !== 0 && !allowFail) throw new Error(`git ${args.join(' ')} → ${out.stderr || out.stdout}`);
  return out;
}

export const currentBranch = () => git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout;
export const hasRemote = () => git(['remote'], { allowFail: true }).stdout.length > 0;

/** Ortada kalmış rebase/merge varsa otomasyon hiçbir şeye dokunmamalı. */
export function repoBusy() {
  return ['rebase-merge', 'rebase-apply', 'MERGE_HEAD'].some((p) => {
    const gp = git(['rev-parse', '--git-path', p], { allowFail: true }).stdout;
    return gp && fs.existsSync(path.resolve(ROOT, gp));
  });
}

export function pull() {
  if (!hasRemote()) return { skipped: 'uzak depo yok' };
  const r = git(['pull', '--rebase', '--autostash', 'origin', currentBranch()], { allowFail: true });
  if (r.code !== 0) {
    git(['rebase', '--abort'], { allowFail: true });
    return { error: r.stderr || r.stdout };
  }
  return { ok: true, out: r.stdout };
}

/** Yalnız `paths` altındaki değişiklikleri commit'ler. Değişiklik yoksa null döner. */
export function commitPaths(paths, message) {
  git(['add', '--all', '--', ...paths]);
  const staged = git(['diff', '--cached', '--name-only', '--', ...paths]).stdout;
  if (!staged) return null;
  git(['commit', '-m', message, '--', ...paths]);
  return staged.split('\n').filter(Boolean);
}

export function push() {
  if (!hasRemote()) return { skipped: 'uzak depo yok' };
  const r = git(['push', 'origin', currentBranch()], { allowFail: true });
  return r.code === 0 ? { ok: true } : { error: r.stderr || r.stdout };
}
