// config/telegram.json (sırsız, git'te) + .env (TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USERS).
import path from 'node:path';
import { CONFIG, RUNTIME } from '../paths.mjs';
import { readJson } from '../store.mjs';
import { parseAllowed } from './core.mjs';

export const TG_RUNTIME = path.join(RUNTIME, 'telegram'); // git dışı: kaldığı yer, eşleştirme kodu, servis kilidi

export function telegramConfig() {
  const c = readJson(path.join(CONFIG, 'telegram.json'), {});
  return {
    enabled: c.enabled ?? false,
    agent: { command: null, timeoutMinutes: 15, ...(c.agent || {}) },
    ack: c.ack ?? true,
  };
}

export const hasToken = () => !!process.env.TELEGRAM_BOT_TOKEN;
export const allowedUsers = () => parseAllowed(process.env.TELEGRAM_ALLOWED_USERS);
