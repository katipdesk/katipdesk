// Çalışma logu: .runtime/logs/<gün>.log (git dışı) + konsol.
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME } from './paths.mjs';

const LOG_DIR = path.join(RUNTIME, 'logs');
export function log(scope, msg, level = 'info') {
  const ts = new Date().toISOString();
  const line = `${ts} [${level}] ${scope}: ${msg}`;
  (level === 'error' ? console.error : console.log)(line);
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, `${ts.slice(0, 10)}.log`), line + '\n');
  } catch { /* log yazılamazsa iş durmaz */ }
}
export const warn = (s, m) => log(s, m, 'warn');
export const error = (s, m) => log(s, m, 'error');
