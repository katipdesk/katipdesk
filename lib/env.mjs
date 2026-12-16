// Bağımlılıksız .env yükleyici. Sırlar (mail parolası vb.) yalnız .env'de durur,
// .env git'e girmez. Zaten tanımlı ortam değişkenini ezmez.
import fs from 'node:fs';
import { ENV_FILE } from './paths.mjs';

let loaded = false;
export function loadEnv(file = ENV_FILE) {
  if (loaded) return;
  loaded = true;
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (!(key in process.env)) process.env[key] = val;
  }
}
