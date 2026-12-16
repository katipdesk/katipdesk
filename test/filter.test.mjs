// Spam / bülten / tehlike filtresi — lib/mail/filter.mjs (classifyMail saf; ekler; ham başlık ayrıştırma)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyMail, attachmentDanger, headerLinesFromRaw, SPAM_DEFAULTS } from '../lib/mail/filter.mjs';

const hdr = (...lines) => ({ headerLines: headerLinesFromRaw(lines.join('\r\n')) });
const cfg = (over = {}, list = {}) => ({ spam: { ...SPAM_DEFAULTS, ...over }, spamList: { block: [], allow: [], ...list } });
const from = { name: 'Ali Veli', address: 'ali@firma.example' };
const run = (parsed, o = {}) => classifyMail(parsed, { from, subject: 'Teklif', cfg: cfg(), isKnownSender: false, ...o }).verdict;

test('temiz mail → ok', () => { assert.equal(run(hdr('Subject: x')), 'ok'); });

test('sunucu kararı: X-Spam-Flag / X-Spam-Status / MailScanner', () => {
  assert.equal(run(hdr('X-Spam-Flag: YES')), 'spam');
  assert.equal(run(hdr('X-Spam-Status: Yes, score=7.1')), 'spam');
  assert.equal(run(hdr('X-Spam-Status: No, score=0.9')), 'ok');
  assert.equal(run(hdr('X-MailScanner-SpamCheck: spam, SpamAssassin')), 'spam');
  assert.equal(run(hdr('X-MailScanner-SpamCheck: not spam')), 'ok');
});

test('ham puan yalnız karar başlığı yokken; cPanel 10× puanı karar varken yok sayılır', () => {
  assert.equal(run(hdr('X-Spam-Score: 55')), 'spam', 'karar başlığı yok → ham puan');
  assert.equal(run(hdr('X-Spam-Status: No', 'X-Spam-Score: 55')), 'ok', 'karar No → puana bakılmaz');
  assert.equal(run(hdr('X-Spam-Score: 4.9')), 'ok');
  assert.equal(classifyMail(hdr('X-Spam-Score: 55'), { from, subject: '', cfg: cfg({ scoreThreshold: 0 }), isKnownSender: false }).verdict, 'ok', 'eşik 0 = kapalı');
});

test('konu işaretleri: ***SPAM*** evet, {Disarmed} hayır (2026-10-26)', () => {
  assert.equal(run(hdr(), { subject: '***SPAM*** Kazandınız' }), 'spam');
  assert.equal(run(hdr(), { subject: '{Spam?} x' }), 'spam');
  assert.equal(run(hdr(), { subject: '{Disarmed} Ekstre bildirimi' }), 'ok');
});

test('tehlike: antivirüs başlığı; "spam değil" listesi tehlikeyi geçemez', () => {
  assert.equal(run(hdr('X-MailScanner: Found to be infected')), 'danger');
  assert.equal(run(hdr('X-Virus-Scanned: clean, not infected')), 'ok');
  const c = cfg({}, { allow: [{ match: 'ali@firma.example' }] });
  assert.equal(classifyMail(hdr('X-MailScanner: Found to be infected'), { from, subject: '', cfg: c, isKnownSender: false }).verdict, 'danger');
});

test('yerel liste: allow sunucu kararını ve bülteni geçer, block ve blockFrom/blockSubjects eler', () => {
  const allow = cfg({}, { allow: [{ match: '@firma.example' }] });
  assert.equal(classifyMail(hdr('X-Spam-Flag: YES', 'List-Unsubscribe: <x>'), { from, subject: '', cfg: allow, isKnownSender: false }).verdict, 'ok');
  const block = cfg({}, { block: ['ali@firma.example'] });
  assert.equal(classifyMail(hdr(), { from, subject: '', cfg: block, isKnownSender: false }).verdict, 'blocked');
  assert.equal(classifyMail(hdr(), { from: { name: 'Claire | Reviews', address: 'c@x.example' }, subject: '', cfg: cfg({ blockFrom: ['| reviews'] }), isKnownSender: false }).verdict, 'blocked');
  assert.equal(classifyMail(hdr(), { from, subject: 'Free spins today', cfg: cfg({ blockSubjects: ['free spins'] }), isKnownSender: false }).verdict, 'blocked');
});

test('bülten: List-Unsubscribe/List-Id bilinmeyen gönderende elenir, bilinen gönderende kalır; Precedence: bulk tek başına yetmez', () => {
  assert.equal(run(hdr('List-Unsubscribe: <mailto:u@x>')), 'bulk');
  assert.equal(run(hdr('List-Id: <haber.x>')), 'bulk');
  assert.equal(run(hdr('List-Unsubscribe: <mailto:u@x>'), { isKnownSender: true }), 'ok');
  assert.equal(run(hdr('Precedence: bulk')), 'ok');
  assert.equal(classifyMail(hdr('List-Id: <x>'), { from, subject: '', cfg: cfg({ skipBulk: false }), isKnownSender: false }).verdict, 'ok');
});

test('useServerFlags: false → sunucu başlıkları yok sayılır', () => {
  assert.equal(classifyMail(hdr('X-Spam-Flag: YES'), { from, subject: '', cfg: cfg({ useServerFlags: false }), isKnownSender: false }).verdict, 'ok');
});

test('headerLinesFromRaw: katlanmış satır birleşir, anahtar küçük harf', () => {
  const h = headerLinesFromRaw('Subject: a\r\n b\r\nX-Spam-Status: Yes,\r\n\tscore=9\r\n');
  assert.deepEqual(h.map((x) => x.key), ['subject', 'x-spam-status']);
  assert.match(h[1].line, /score=9/);
});

test('attachmentDanger: içerik türü, gizli uzantı, sihirli bayt', () => {
  const pdf = Buffer.from('%PDF-1.7 ...'); const exe = Buffer.from('MZ\x90\x00....');
  assert.equal(attachmentDanger('teklif.pdf', 'pdf', 'application/pdf', pdf), null);
  assert.match(attachmentDanger('teklif.pdf', 'pdf', 'application/pdf', exe), /imzası/);
  assert.match(attachmentDanger('fatura.exe', 'exe', 'application/octet-stream', exe), /uzantı/);
  assert.match(attachmentDanger('fatura.pdf.exe', 'exe', 'application/pdf', pdf), /uzantı/);
  assert.match(attachmentDanger('zararli.exe.pdf', 'pdf', 'application/pdf', pdf), /uzantı/);
  assert.match(attachmentDanger('x.bin', 'bin', 'application/x-msdownload', exe), /içerik türü/);
  // 2026-10-26: Office içi de denetlenir; açılamayan (denetlenemeyen) xlsx kaydedilmez — test/attachments.test.mjs
  assert.match(attachmentDanger('liste.xlsx', 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Buffer.from('PK\x03\x04..')), /denetlenemedi/);
  assert.equal(attachmentDanger('not.txt', 'txt', 'text/plain', Buffer.from('merhaba')), null, 'imzası tanımsız tür serbest');
});
