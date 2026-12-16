// Depo yardımcıları — lib/store.mjs (slug, numara, yerel gün, atomik yazma) + lib/mail/spamlist.mjs liste eşleşmesi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slugify, nextNumber, localDay, writeJson, readJson, listJsonFiles } from '../lib/store.mjs';
import { listMatch, parseItemKey, itemKey, mailSig } from '../lib/mail/spamlist.mjs';

test('slugify: Türkçe harfler, boşluk, uzunluk, boş girdi', () => {
  assert.equal(slugify('ACME Textil GmbH'), 'acme-textil-gmbh');
  assert.equal(slugify('Şişli Çelik İşleri — Ğüneş'), 'sisli-celik-isleri-gunes');
  assert.equal(slugify('  --x--  '), 'x');
  assert.equal(slugify(''), 'kayit');
  assert.equal(slugify('a'.repeat(100), 10), 'aaaaaaaaaa');
});

test('nextNumber: klasördeki en büyük numara + 1, yıl ayrı sayaç, sayaç dosyası yok', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-num-'));
  assert.equal(nextNumber(dir, 'PI', 2026), 'PI-2026-0001');
  for (const f of ['PI-2026-0003.json', 'PI-2026-0010.json', 'PI-2025-0099.json', 'Q-2026-0500.json', 'PI-2026-0002.html']) fs.writeFileSync(path.join(dir, f), '{}');
  assert.equal(nextNumber(dir, 'PI', 2026), 'PI-2026-0011');
  assert.equal(nextNumber(dir, 'PI', 2025), 'PI-2025-0100');
  assert.equal(nextNumber(dir, 'Q', 2026), 'Q-2026-0501');
  assert.equal(nextNumber(path.join(dir, 'yok'), 'INV', 2026), 'INV-2026-0001');
});

test('localDay: makinenin takvim günü (UTC değil)', () => {
  assert.equal(localDay(new Date(2026, 0, 5, 1, 30)), '2026-01-05');
  assert.equal(localDay(new Date(2026, 11, 31, 23, 59)), '2026-12-31');
  assert.match(localDay(), /^\d{4}-\d{2}-\d{2}$/);
});

test('writeJson: değişmeyen içerik dosyaya dokunmaz; listJsonFiles sıralı ve att atlar', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-json-'));
  const f = path.join(dir, 'b', 'x.json');
  assert.equal(writeJson(f, { a: 1 }), true);
  assert.equal(writeJson(f, { a: 1 }), false);
  assert.equal(writeJson(f, { a: 2 }), true);
  assert.deepEqual(readJson(f), { a: 2 });
  fs.mkdirSync(path.join(dir, 'att')); fs.writeFileSync(path.join(dir, 'att', 'z.json'), '{}'); fs.writeFileSync(path.join(dir, 'a.json'), '{}');
  assert.deepEqual(listJsonFiles(dir, { skip: ['att'] }).map((p) => path.relative(dir, p)), ['a.json', path.join('b', 'x.json')]);
  assert.deepEqual(readJson(path.join(dir, 'yok.json'), { d: 1 }), { d: 1 });
});

test('spam listesi: tam adres ya da @alanadi, büyük/küçük harf duyarsız; öğe anahtarı', () => {
  const L = [{ match: 'spam@x.example' }, '@kotu.example'];
  assert.deepEqual(listMatch(L, 'SPAM@x.example'), { match: 'spam@x.example' });
  assert.deepEqual(listMatch(L, 'biri@kotu.example'), { match: '@kotu.example' });
  assert.equal(listMatch(L, 'biri@x.example'), null);
  assert.equal(listMatch(L, ''), null);
  assert.deepEqual(parseItemKey(itemKey('main', 42, 'INBOX.spam')), { account: 'main', uid: 42, mailbox: 'INBOX.spam' });
  assert.equal(parseItemKey('bozuk'), null);
  assert.equal(mailSig({ date: '2026-10-26T03:07:00Z', from: { address: 'A@b.c' }, subject: 'Hi' }), mailSig({ date: '2026-10-26T03:07:59Z', from: 'a@b.c', subject: 'hi' }));
});
