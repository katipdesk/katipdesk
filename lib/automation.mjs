import path from 'node:path';
import { CONFIG } from './paths.mjs';
import { readJson } from './store.mjs';

export function automationConfig() {
  const c = readJson(path.join(CONFIG, 'automation.json'), {});
  return {
    sync: { intervalMinutes: 30, mail: true, renderDocuments: true, pdf: true, commit: true, push: true, commitPaths: ['data', 'output'], ...(c.sync || {}) },
    cockpit: { autostart: true, port: 4310, ...(c.cockpit || {}) },
    postSync: { command: null, onlyWhenNewMail: true, timeoutMinutes: 15, ...(c.postSync || {}) },
  };
}
