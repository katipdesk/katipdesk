// Paketle gelen varsayılan ayarlar — core/defaults/settings + lib/paths.mjs resolveSettingsFile
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveSettingsFile, DEFAULTS, DOC_TYPES } from '../lib/paths.mjs';

const read = (name) => JSON.parse(fs.readFileSync(path.join(DEFAULTS, 'settings', name), 'utf8'));

test('resolveSettingsFile: kurulumun dosyası varsa o, yoksa varsayılan', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-defaults-'));
  try {
    assert.equal(resolveSettingsFile('pipeline.json', tmp), path.join(DEFAULTS, 'settings', 'pipeline.json'));
    fs.writeFileSync(path.join(tmp, 'pipeline.json'), '{}');
    assert.equal(resolveSettingsFile('pipeline.json', tmp), path.join(tmp, 'pipeline.json'));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('pipeline varsayılanı: kazanıldı/kaybedildi kapalı aşamalar, olasılıklar 0–100, kişiye özel sahip yok', () => {
  const p = read('pipeline.json');
  const ids = p.stages.map((s) => s.id);
  assert.ok(ids.includes('lead') && ids.includes('won') && ids.includes('lost'));
  assert.equal(new Set(ids).size, ids.length, 'aşama kimlikleri tekil');
  for (const s of p.stages) assert.ok(s.label && s.probability >= 0 && s.probability <= 100, s.id);
  assert.ok(p.stages.filter((s) => s.closed).map((s) => s.id).sort().join() === 'lost,won');
  assert.equal(p.defaultOwner, undefined, 'sahip kurulumun ayarıdır, varsayılanda olmaz');
});

test('belge varsayılanı: her belge tipinin numara öneki var', () => {
  const d = read('documents.json');
  for (const t of Object.keys(DOC_TYPES)) assert.ok(d.prefixes[t], t);
  assert.ok(d.defaults.currency && d.defaults.lang);
});

test('satıcı şablonu: boş künye — gerçek değer taşımaz', () => {
  const s = read('seller.json');
  assert.match(s.name, /doldurun/);
  for (const k of ['taxId', 'phone', 'email', 'website', 'address']) assert.equal(s[k], '', k);
  assert.ok(s.bankAccounts.every((b) => !b.iban));
});
