// Yayın kapısı içerik taraması — scripts/check-package.mjs markers + scanText (dosya/npm okunmaz)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markers, scanText, fold, tagProblem } from '../scripts/check-package.mjs';

const data = {
  companies: [
    { id: 'boramak', name: 'Boramak Basınçlı Kaplar A.Ş.', taxId: '1234567890', emailDomains: ['boramak.example'],
      contacts: [{ name: 'Selin Ormanlı', email: 'selin@boramak.example', phone: '+90 555 111 22 33' }, { name: 'Mert' }] },
    { id: 'guncel', name: 'Güncel Tekstil' },
  ],
  projects: [{ title: 'Lumosis MES', keywords: ['Lumosis', 'MES'] }],
  seller: { name: 'FIRMA ADI — data/settings/seller.json dosyasını doldurun', shortName: 'Firma', bankAccounts: [{ iban: 'TR12 0001 0002 0003 0004 0005 06' }] },
  mail: { accounts: [{ user: 'ayse@orneksan.example' }, { user: 'satis@gmail.com' }] },
  owners: ['selinay'],
};
const list = markers(data);
const hit = (text) => scanText(text, list).map((h) => h.kind);

test('firma: ayırt edici kelime, kimlik ve alan adı yakalanır; Türkçe harf ve büyük/küçük fark etmez', () => {
  assert.ok(hit("bugün BORAMAK'a gittim").length);
  assert.ok(hit('BORAMAK BASINÇLI KAPLAR').length);
  assert.ok(hit('mail: x@boramak.example').length);
});

test('genel kelime ve doldurulmamış şablon değeri işaret sayılmaz', () => {
  assert.deepEqual(hit('Veriyi güncel tutmak için tekstil makinesi'), [], '"güncel" firma kimliği ama genel kelime');
  assert.deepEqual(hit('const seller = readJson(settings); // dosyasını doldurun'), [], 'seller.json yer tutucusu');
});

test('kişi: ad-soyad birlikte yakalanır, tek başına ad yakalanmaz', () => {
  assert.ok(hit('İlgili: Selin Ormanlı').includes('kişi'));
  assert.deepEqual(hit('Mert ve Selin geldi'), []);
});

test('numara: vergi no, telefon ve IBAN boşluk/ayraçtan bağımsız yakalanır', () => {
  assert.ok(hit('vkn 1234567890').includes('firma vergi no'));
  assert.ok(hit('tel: 905551112233').includes('kişi telefonu'));
  assert.ok(hit('TR120001000200030004000506').includes('IBAN'));
});

test('proje, kendi alan adı, mail kullanıcı adı ve kayıt sahibi yakalanır; ücretsiz posta alan adı yakalanmaz', () => {
  assert.ok(hit('LUMOSİS entegrasyonu').length);
  assert.ok(hit("Orneksan'ın gerçek verisi").includes('mail alan adı'));
  assert.ok(hit("owner: 'selinay'").includes('kayıt sahibi (owner)'));
  assert.deepEqual(hit('biri@gmail.com'), []);
});

test('kelime sınırı: işaret başka kelimenin içinde eşleşmez; bulgu satır numarası taşır', () => {
  assert.deepEqual(hit('boramakina'), []);
  assert.deepEqual(scanText('a\nb\nBoramak', list).map((h) => h.line), [3]);
  assert.equal(fold('Şükran ÇİĞDEM'), 'sukran cigdem');
});

test('etiket kapısı: ön sürüm latest olarak yayınlanmaz; son sürüm ve yayın dışı komutlar serbest', () => {
  assert.match(tagProblem({ version: '0.1.0-alpha.0', command: 'publish', tag: 'latest' }), /--tag next/);
  assert.match(tagProblem({ version: '0.1.0-alpha.0', command: 'publish', tag: undefined }), /--tag next/);
  assert.equal(tagProblem({ version: '0.1.0-alpha.0', command: 'publish', tag: 'next' }), null);
  assert.equal(tagProblem({ version: '0.1.0', command: 'publish', tag: 'latest' }), null);
  assert.equal(tagProblem({ version: '0.1.0-alpha.0', command: 'pack', tag: 'latest' }), null);
});
