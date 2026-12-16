// Mail ayarı: config/mail.json (sırsız) + .env (parolalar) + data/settings/spam-list.json (yerel spam listesi).
import path from 'node:path';
import { CONFIG } from '../paths.mjs';
import { readJson } from '../store.mjs';
import { loadEnv } from '../env.mjs';
import { SPAM_DEFAULTS } from './filter.mjs';
import { loadSpamList } from './spamlist.mjs';

export function mailConfig() {
  loadEnv();
  const cfg = readJson(path.join(CONFIG, 'mail.json'), { accounts: [] });
  cfg.attachments ??= { save: false };
  cfg.textMaxChars ??= 20000;
  cfg.skipFrom ??= [];
  cfg.freeDomains ??= [];
  cfg.spam = { ...SPAM_DEFAULTS, ...(cfg.spam || {}) };
  cfg.spamList = loadSpamList(); // data/settings/spam-list.json — her çağrıda taze okunur
  return cfg;
}

export const enabledAccounts = (cfg) => (cfg.accounts || []).filter((a) => a.enabled);
