// Ek önizleme — lib/mail/att/preview.mjs (geçici veri klasöründe; gerçek arşiv kullanılmaz)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeXlsx, makeDocx, P } from './fixtures/office.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-preview-'));
process.env.SA_DATA_DIR = tmp; // paths.mjs içe aktarılmadan önce
const { previewAttachment, rawAttachment, attachmentFile, parseCsv, decodeText, previewKind } = await import('../lib/mail/att/preview.mjs');
const { ROOT } = await import('../lib/paths.mjs');

const attDir = path.join(tmp, 'mail', 'main', '2026', '10', 'att', 'abc123');
const put = (name, buf) => { fs.writeFileSync(path.join(attDir, name), buf); return { filename: name, contentType: 'application/octet-stream', path: path.relative(ROOT, path.join(attDir, name)) }; };
before(() => { fs.mkdirSync(attDir, { recursive: true }); fs.writeFileSync(path.join(tmp, 'mail', 'main', 'state.json'), '{}'); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('csv: ayraç seçimi, tırnaklı alan, satır sonu türleri; formül düz metin kalır', () => {
  const r = parseCsv('Ürün;Fiyat;Not\r\n"Vana; 2""";12,5;=HYPERLINK("x")\nBoru;;\n');
  assert.equal(r.delimiter, ';');
  assert.deepEqual(r.rows, [['Ürün', 'Fiyat', 'Not'], ['Vana; 2"', '12,5', '=HYPERLINK("x")'], ['Boru', null, null]]);
  assert.equal(parseCsv('a,b\n1,2').delimiter, ',');
  assert.equal(parseCsv('a\tb\tc\n1\t2\t3').delimiter, 'sekme');
});

test('metin kodlaması: UTF-8, BOM, Windows-1254', () => {
  assert.equal(decodeText(Buffer.from('şğı', 'utf8')).encoding, 'UTF-8');
  assert.equal(decodeText(Buffer.from([0xef, 0xbb, 0xbf, 0x61])).text, 'a');
  const w = decodeText(Buffer.from([0xde, 0xf0, 0xfd, 0x20, 0x41])); // Windows-1254: Ş ğ ı
  assert.equal(w.encoding, 'Windows-1254');
  assert.equal(w.text, 'Şğı A');
});

test('ek yolu yalnız mail arşivinin att/ klasörü içinde çözülür', () => {
  const ok = put('liste.csv', Buffer.from('a;b'));
  assert.ok(attachmentFile(ok.path).endsWith('liste.csv'));
  assert.throws(() => attachmentFile(path.relative(ROOT, path.join(tmp, 'mail', 'main', 'state.json'))), /dışında/);
  assert.throws(() => attachmentFile(ok.path + '/../../../../../../../../../../etc/hosts'), /dışında|ENOENT|ENOTDIR/);
  assert.throws(() => attachmentFile('package.json'), /dışında/);
  // sembolik bağ arşiv dışını gösteriyorsa
  const link = path.join(attDir, 'baglanti.txt');
  try { fs.symlinkSync(path.join(ROOT, 'package.json'), link); } catch { return; } // Windows'ta izin yoksa atla
  assert.throws(() => attachmentFile(path.relative(ROOT, link)), /dışında/);
});

test('previewAttachment: tür yönlendirmesi, makrolu dosya ve desteklenmeyen tür reddi', () => {
  assert.equal(previewKind('Teklif.PDF'), 'pdf');
  assert.equal(previewKind('eski.doc'), null);
  const csv = previewAttachment(put('fiyat.csv', Buffer.from('Ürün;Fiyat\nVana;12', 'utf8')));
  assert.equal(csv.kind, 'sheets');
  assert.deepEqual(csv.sheets[0].rows, [['Ürün', 'Fiyat'], ['Vana', '12']]);
  const x = previewAttachment(put('liste.xlsx', makeXlsx()));
  assert.equal(x.sheets[0].rows[0][0], 'Ürün');
  const d = previewAttachment(put('teklif.docx', makeDocx(P('Merhaba'))));
  assert.deepEqual(d.blocks, [{ p: 'Merhaba' }]);
  assert.throws(() => previewAttachment(put('makro.xlsx', makeXlsx({ 'xl/vbaProject.bin': 'x' }))), (e) => e.code === 422 && /VBA/.test(e.message));
  assert.throws(() => previewAttachment(put('eski.doc', Buffer.from('x'))), (e) => e.code === 415);
  assert.throws(() => previewAttachment({ filename: 'x.pdf', path: null }), (e) => e.code === 404);
  const pdf = previewAttachment(put('belge.pdf', Buffer.from('%PDF-1.7 /OpenAction 3 0 R')));
  assert.equal(pdf.kind, 'pdf');
  assert.equal(pdf.flags.warn.length, 1);
});

test('rawAttachment: yalnız PDF/görsel, sabit tür; kılık değiştirmiş dosya reddedilir', () => {
  const r = rawAttachment(put('resim.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0])));
  assert.equal(r.contentType, 'image/png');
  assert.throws(() => rawAttachment(put('sahte.png', Buffer.from('MZ\x90\x00'))), (e) => e.code === 422);
  assert.throws(() => rawAttachment(put('not.txt', Buffer.from('a'))), (e) => e.code === 415);
});
