// Mail yönlendirme kuralları: banka bildirimi ve iş başvurusu ayrı klasöre, satış maili yerinde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeFor, conditionMatches } from '../lib/mail/route.mjs';

const rules = [
  { name: 'banka', mailbox: 'INBOX.Banka', match: [{ from: ['@email.qnb.com.tr', '@enpara.com'] }, { from: ['@parasut.com'], subject: ['banka işlemi'] }] },
  { name: 'basvuru', mailbox: 'INBOX.Başvurular', match: [{ subject: ['başvuru', 'staj', 'özgeçmiş', 'cv'], freeMail: true }] },
];
const free = new Set(['gmail.com', 'hotmail.com']);
const r = (from, subject) => routeFor({ from, subject }, rules, free)?.name || null;

test('banka: gönderen alan adı; Paraşüt yalnız banka işlemi konusu', () => {
  assert.equal(r('bildirim@email.qnb.com.tr', "QNB - hesabınızın günlük hareketleri"), 'banka');
  assert.equal(r('info@enpara.com', 'Enpara Şirketim hesap hareketleri'), 'banka');
  assert.equal(r('no-reply@parasut.com', '{Disarmed} 3 adet banka işlemi Paraşüt\'e aktarıldı'), 'banka');
  assert.equal(r('no-reply@parasut.com', 'Yeni faturanız hazır'), null, 'Paraşüt faturası taşınmaz');
});

test('başvuru: konu + kişisel adres; kurum adresinden başvuru taşınmaz', () => {
  assert.equal(r('aday@gmail.com', 'Yazılım Mühendisi Başvurusu - Portfolyo'), 'basvuru');
  assert.equal(r('aday@gmail.com', 'Uzun Dönem Bilgisayar Mühendisliği Stajı Başvurusu'), 'basvuru');
  assert.equal(r('aday@hotmail.com', 'CV ektedir'), 'basvuru');
  assert.equal(r('aday@gmail.com', 'BAŞVURU'), 'basvuru', 'Türkçe büyük harf katlanır');
  assert.equal(r('destek@teknopark.com.tr', 'Proje başvurusu hk.'), null);
  assert.equal(r('ali@gmail.com', 'Fiyat teklifi'), null);
  assert.equal(r('ali@gmail.com', 'Revcv dosyası'), null, 'kelime başı değil');
});

test('boş ya da bozuk kural hiçbir şeyi tutmaz', () => {
  assert.equal(conditionMatches({}, { from: 'x@y.z', subject: 's' }), false);
  assert.equal(routeFor({ from: 'x@email.qnb.com.tr', subject: '' }, [{ name: 'k', match: [{ from: ['qnb'] }] }]), null, 'mailbox yok');
  assert.equal(routeFor({ from: 'x', subject: '' }, null), null);
});

test('storeMessage: kurala uyan mail arşive yazılmaz, taşınmak üzere kayda düşer; diğeri yazılır', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-route-'));
  process.env.SA_DATA_DIR = path.join(tmp, 'data');
  process.env.SA_RUNTIME_DIR = path.join(tmp, '.runtime');
  const { storeMessage } = await import('../lib/mail/fetch.mjs');
  const { listSkipped } = await import('../lib/mail/filter.mjs');
  const { SPAM_DEFAULTS } = await import('../lib/mail/filter.mjs');
  const cfg = { route: rules, freeDomains: ['gmail.com'], textMaxChars: 1000, attachments: { save: false }, spam: SPAM_DEFAULTS, spamList: { block: [], allow: [] }, skipFrom: [] };
  const raw = (from, subject, id) => Buffer.from(`From: ${from}\r\nTo: biz@firma.example\r\nSubject: ${subject}\r\nMessage-ID: <${id}@x>\r\nDate: Wed, 28 Oct 2026 10:00:00 +0300\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nmetin\r\n`);
  const acc = { id: 'test' };
  const mb = { path: 'INBOX', direction: 'in' };
  const a = await storeMessage(acc, mb, 11, raw('bildirim@email.qnb.com.tr', 'QNB hesap hareketleri', 'a1'), cfg, new Set(), {});
  assert.deepEqual([a.skipped, a.reason], ['routed', 'banka']);
  const e = listSkipped('test', 10)[0];
  assert.deepEqual([e.verdict, e.routeTo, e.uid, e.mailbox], ['routed', 'INBOX.Banka', 11, 'INBOX']);
  const b = await storeMessage(acc, mb, 12, raw('ali@firma.example', 'Teklif', 'b1'), cfg, new Set(), {});
  assert.ok(b.file && fs.existsSync(b.file));
  fs.rmSync(tmp, { recursive: true, force: true });
});
