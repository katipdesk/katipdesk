// Ek denetimi ve önizleme okuyucuları — lib/mail/att/* (sentetik dosyalarla; gerçek ek kullanılmaz)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openZip, ZipError } from '../lib/mail/att/zip.mjs';
import { openCfb } from '../lib/mail/att/cfb.mjs';
import { scanXml } from '../lib/mail/att/xml.mjs';
import { readXlsx, readDocx, ooxmlDanger } from '../lib/mail/att/ooxml.mjs';
import { readXls } from '../lib/mail/att/xls.mjs';
import { officeDanger, pdfFlags } from '../lib/mail/att/inspect.mjs';
import { isDateFormat, serialToDate } from '../lib/mail/att/cells.mjs';
import { attachmentDanger } from '../lib/mail/filter.mjs';
import { makeZip, makeXlsx, makeDocx, P, makeCfb, makeXls } from './fixtures/office.mjs';

const XLSX_CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

test('zip: okur; zip bombası, bozuk dizin, şifreli giriş reddedilir', () => {
  const z = openZip(makeZip({ 'a.txt': 'merhaba', 'b/c.xml': '<x/>' }));
  assert.deepEqual(z.names, ['a.txt', 'b/c.xml']);
  assert.equal(z.text('a.txt'), 'merhaba');
  assert.equal(z.read('yok'), null);
  assert.equal(openZip(makeZip({ 's.txt': 'düz' }, { store: true })).text('s.txt'), 'düz');
  // beyan edilen boyut sınırı aşıyor
  assert.throws(() => openZip(makeZip({ 'big.xml': 'x' }, { fakeSize: { 'big.xml': 200 * 1024 * 1024 } })), /bombası/);
  // yüksek oran: 4 MB sıfır → birkaç KB
  const bomb = openZip(makeZip({ 'z.xml': Buffer.alloc(4 * 1024 * 1024) }));
  assert.throws(() => bomb.read('z.xml'), /oranı/);
  assert.throws(() => openZip(Buffer.from('PK\x03\x04 bozuk')), ZipError);
});

test('xml: DTD / varlık tanımı reddedilir, standart varlıklar çözülür', () => {
  assert.throws(() => scanXml('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>', {}), /DTD/);
  let t = ''; scanXml('<a b="1 &gt; 0"><![CDATA[<ham>]]>x &amp; y &#351;</a>', { text: (s) => { t += s; } });
  assert.equal(t, '<ham>x & y ş');
});

test('xlsx: paylaşılan/satır içi dize, sayı, tarih stili, mantıksal, formül değeri, gizli sayfa', () => {
  const r = readXlsx(makeXlsx());
  assert.equal(r.sheets.length, 2);
  const [s] = r.sheets;
  assert.equal(s.name, 'Fiyatlar');
  assert.deepEqual(s.rows[0].slice(0, 2), ['Ürün', 'Fiyat & KDV'], 'rPh (fonetik) metni alınmaz');
  assert.deepEqual(s.rows[1].slice(0, 4), ['Çelik\r', 1250.5, '2025-12-01', true]);
  assert.deepEqual(s.rows[3], ['satır içi', 2501, 'Ürün', null, '#DIV/0!']);
  assert.equal(r.sheets[1].hidden, true);
  assert.ok(r.flags.some((f) => /Formüller hesaplanmadı/.test(f)));
  assert.ok(r.flags.some((f) => /Gizli sayfa/.test(f)));
  const d = readXlsx(makeXlsx({ 'xl/worksheets/sheet2.xml': '<worksheet><sheetData/><drawing r:id="rId1"/></worksheet>' }));
  assert.ok(d.flags.some((f) => /1 sayfada görsel/.test(f)));
});

test('docx: paragraf ve tablo metni; etkin içerik yok sayılmaz → ooxmlDanger', () => {
  const body = P('Teklif') + '<w:p/>' + P('Sayın &amp; Bay') + '<w:tbl><w:tr><w:tc>' + P('Kalem') + '</w:tc><w:tc>' + P('Fiyat') + '</w:tc></w:tr><w:tr><w:tc>' + P('Vana') + '</w:tc><w:tc>' + P('12') + '</w:tc></w:tr></w:tbl>';
  const d = readDocx(makeDocx(body));
  assert.deepEqual(d.blocks, [{ p: 'Teklif' }, { p: 'Sayın & Bay' }, { table: [['Kalem', 'Fiyat'], ['Vana', '12']] }]);
  assert.equal(ooxmlDanger(openZip(makeDocx(body))), null);
});

test('ooxmlDanger: VBA, XLM, ActiveX, makro türü, dış şablon, DDE (bölünmüş), ddeLink', () => {
  const z = (buf) => ooxmlDanger(openZip(buf));
  assert.match(z(makeXlsx({ 'xl/vbaProject.bin': 'x' })), /VBA/);
  assert.match(z(makeXlsx({ 'xl/macrosheets/sheet1.xml': '<x/>' })), /XLM/);
  assert.match(z(makeDocx(P('a'), { 'word/activeX/activeX1.xml': '<x/>' })), /ActiveX/);
  assert.match(z(makeDocx(P('a'), { '[Content_Types].xml': '<Types><Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>' })), /makro etkin/);
  const tpl = '<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="http://kotu.example/t.dotm" TargetMode="External"/></Relationships>';
  assert.match(z(makeDocx(P('a'), { 'word/_rels/settings.xml.rels': tpl })), /attachedTemplate/);
  const link = '<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://firma.example" TargetMode="External"/></Relationships>';
  assert.equal(z(makeDocx(P('a'), { 'word/_rels/document.xml.rels': link })), null, 'dış köprü serbest');
  const dde = '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> DD</w:instrText></w:r><w:r><w:instrText>EAUTO c:\\\\windows\\\\cmd.exe</w:instrText></w:r></w:p>';
  assert.match(z(makeDocx(dde)), /DDE/, 'parçalara bölünmüş "DD"+"EAUTO" de yakalanır');
  const dde2 = '<w:p><w:r><w:instrText xml:space="preserve"> DDEAUTO c:\\\\windows\\\\cmd.exe "/k calc"</w:instrText></w:r></w:p>';
  assert.match(z(makeDocx(dde2)), /DDE/);
  assert.match(z(makeDocx('<w:p><w:fldSimple w:instr=" DDE excel x"/></w:p>')), /DDE/);
  assert.match(z(makeXlsx({ 'xl/externalLinks/externalLink1.xml': '<externalLink><ddeLink ddeService="cmd" ddeTopic="/c calc"/></externalLink>' })), /DDE/);
  const pkg = makeCfb([{ name: '\u0001Ole10Native', data: Buffer.alloc(100) }]);
  assert.match(z(makeDocx(P('a'), { 'word/embeddings/oleObject1.bin': pkg })), /OLE Package/);
});

test('cfb: dizin ağacı, mini akış ve büyük akış okunur', () => {
  const small = Buffer.from('küçük akış'), large = Buffer.alloc(9000, 7);
  const c = openCfb(makeCfb([{ name: 'Depo' }, { name: 'Kucuk', data: small, parent: 'Depo' }, { name: 'Buyuk', data: large }]));
  assert.deepEqual(c.entries.map((e) => e.path).sort(), ['Buyuk', 'Depo', 'Depo/Kucuk']);
  assert.ok(c.read(c.find('Kucuk')).equals(small));
  assert.ok(c.read('Buyuk').equals(large));
});

test('xls: SST (CONTINUE ile bölünmüş UTF-16), sayı, tarih, RK, formül dizesi, mantıksal', () => {
  const wb = { sheets: [{ name: 'Liste', cells: [[0, 0, 'Müşteri'], [0, 1, 'Şişe ğıöüç'], [1, 0, 1250.75], [1, 1, 45992, { date: true }], [2, 0, { rk: 42 }], [2, 1, { formulaStr: 'toplam' }], [3, 0, { bool: true }]] }] };
  const r = readXls(makeXls(wb));
  assert.equal(r.sheets[0].name, 'Liste');
  assert.deepEqual(r.sheets[0].rows, [['Müşteri', 'Şişe ğıöüç'], [1250.75, '2025-12-01'], [42, 'toplam'], [true, null]]);
  assert.ok(r.flags.some((f) => /Formüller/.test(f)));
  // SST'yi ikinci dizenin karakterleri ortasında böl (UTF-16, devam bayrağı 1)
  const sstStart = 8 + 3 + 'Müşteri'.length * 2; // sayılar + 1. dize (UTF-16)
  const split = readXls(makeXls({ ...wb, splitSst: { at: sstStart + 3 + 6, high: true } }));
  assert.equal(split.sheets[0].rows[0][1], 'Şişe ğıöüç');
});

test('officeDanger: xls makro (VBA, XLM), OLE paketi, şifreli paket; temiz xls geçer', () => {
  const sheets = [{ name: 'S1', cells: [[0, 0, 'a']] }];
  assert.equal(officeDanger('xls', makeXls({ sheets })), null);
  assert.match(officeDanger('xls', makeXls({ sheets }, [{ name: '_VBA_PROJECT_CUR' }, { name: 'VBA', parent: '_VBA_PROJECT_CUR' }])), /VBA/);
  assert.match(officeDanger('xls', makeXls({ sheets: [...sheets, { name: 'Auto_Open', kind: 1, hidden: true, cells: [] }] })), /XLM.*Auto_Open/);
  assert.match(officeDanger('doc', makeCfb([{ name: 'WordDocument', data: Buffer.alloc(10) }, { name: 'ObjectPool' }, { name: '\u0001Ole10Native', data: Buffer.alloc(10), parent: 'ObjectPool' }])), /OLE Package/);
  assert.match(officeDanger('xlsx', makeCfb([{ name: 'EncryptedPackage', data: Buffer.alloc(10) }])), /şifreli/);
  assert.match(officeDanger('xlsx', Buffer.from('PK\x03\x04 bozuk')), /denetlenemedi/);
});

test('attachmentDanger çekimde Office içini de denetler', () => {
  assert.equal(attachmentDanger('liste.xlsx', 'xlsx', XLSX_CT, makeXlsx()), null);
  assert.match(attachmentDanger('liste.xlsx', 'xlsx', XLSX_CT, makeXlsx({ 'xl/vbaProject.bin': 'x' })), /VBA/);
  assert.match(attachmentDanger('liste.xlsx', 'xlsx', XLSX_CT, Buffer.from('PK\x03\x04..')), /denetlenemedi/);
});

test('pdfFlags: etkin içerik işaretleri (#xx gizlemesi dahil); temiz PDF uyarısız', () => {
  assert.deepEqual(pdfFlags(Buffer.from('%PDF-1.7\n1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj')).warn, []);
  const w = pdfFlags(Buffer.from('%PDF-1.7 <</OpenAction 5 0 R /Names <</J#61vaScript 6 0 R>> /EmbeddedFiles 7 0 R>> /Launch /ObjStm')).warn;
  assert.ok(w.some((x) => /JavaScript/.test(x)) && w.some((x) => /otomatik eylem/.test(x)) && w.some((x) => /Gömülü dosya/.test(x)) && w.some((x) => /program başlatma/.test(x)));
  assert.ok(pdfFlags(Buffer.from('%PDF /ObjStm')).info.some((x) => /nesne akışı/.test(x)));
});

test('tarih biçimi ve seri gün', () => {
  assert.equal(isDateFormat(14), true);
  assert.equal(isDateFormat(164, 'dd\\.mm\\.yyyy'), true);
  assert.equal(isDateFormat(165, '#,##0.00 "TL"'), false);
  assert.equal(isDateFormat(166, '[$-41F]#,##0'), false);
  assert.equal(isDateFormat(167, '[h]:mm'), true);
  assert.equal(serialToDate(45992), '2025-12-01');
  assert.equal(serialToDate(45992.5), '2025-12-01 12:00');
  assert.equal(serialToDate(0.25), '06:00');
  assert.equal(serialToDate(1, true), '1904-01-02');
});
