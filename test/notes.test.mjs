// Apple Notes içe aktarımı: HTML → blok, not yapısı, tür eşlemesi, plan (firma/fırsat/görüşme/iş), tekrar çalıştırma.
process.env.TZ = 'Europe/Istanbul';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlBlocks, parseNote, mapType, trDate, itemTree, treeText } from '../lib/notes/parse.mjs';
import { planImport, matchCompany, itemTitle, projectLinker } from '../lib/notes/import.mjs';

const BODY = `<div><h1>[Acme Tekstil]</h1></div><div><br></div><div>[Aktiviteler]</div><div><br></div>
<div><b>[26.03.2026 10:30 - Ziyaret]</b></div><ul><li>Kart okuma bildirimi #Acil</li><ul><li>Sadece kart ile kaldırılsın</li></ul><li>Filtre &amp; ikon</li></ul>
<div>[28.02.2026 - Telefon]</div><div>Fiyat konuşuldu</div><ul><li>Teklif gönder</li></ul>
<div>[05.03.2026 - Ziyaret - İptal]</div>
<div>[Notlar]</div><div>Sözleşme Tarihi : 05.04.2022</div><div>[Bakım Anlaşması] : 01.09.2025</div>`;

test('htmlBlocks: satır ve girintili madde', () => {
  const b = htmlBlocks('<div>a</div><ul><li>x</li><ul><li>y<br>z</li></ul></ul><div>&nbsp;b&amp;c</div>');
  assert.deepEqual(b, [{ kind: 'line', text: 'a' }, { kind: 'item', depth: 0, text: 'x' }, { kind: 'item', depth: 1, text: 'y z' }, { kind: 'line', text: 'b&c' }]);
});

test('parseNote: firma, görüşmeler, maddeler, notlar, bakım', () => {
  const p = parseNote({ name: '[Acme Tekstil]', body: BODY });
  assert.equal(p.company, 'Acme Tekstil');
  assert.equal(p.activities.length, 3);
  const [v, c, x] = p.activities;
  assert.deepEqual([v.date, v.time, v.type, v.status], ['2026-03-26', '10:30', 'visit', 'done']);
  assert.equal(v.items.length, 2);
  assert.equal(v.items[0].children[0].text, 'Sadece kart ile kaldırılsın');
  assert.equal(v.items[1].text, 'Filtre & ikon');
  assert.deepEqual([c.date, c.time, c.type, c.lines], ['2026-02-28', null, 'call', ['Fiyat konuşuldu']]);
  assert.equal(x.status, 'cancelled');
  assert.equal(p.maintenance, '2025-09-01');
  assert.match(p.notes, /Sözleşme Tarihi : 05\.04\.2022/);
});

test('mapType, trDate, itemTree/treeText, itemTitle', () => {
  assert.equal(mapType('Kayapa Toplantı').type, 'meeting');
  assert.equal(mapType('Seyahat').type, 'note');
  assert.equal(mapType('Yazışma').type, 'email');
  assert.equal(trDate('7.4.2026'), '2026-04-07');
  assert.equal(trDate('32.13.2026'), null);
  const tree = itemTree([{ text: 'a', depth: 0 }, { text: 'b', depth: 1 }, { text: 'c', depth: 0 }]);
  assert.equal(treeText(tree), '• a\n  – b\n• c');
  assert.deepEqual(itemTitle('Bildirim kapat #Acil'), { title: 'Bildirim kapat', priority: 'high', tags: ['acil'] });
});

test('matchCompany: kimlik, ad, adla başlayan', () => {
  const cs = [{ id: 'boramak', name: 'Boramak Basınçlı Kaplar A.Ş.' }, { id: 'x', name: 'Ormanteks' }];
  assert.equal(matchCompany('Boramak', cs).id, 'boramak');
  assert.equal(matchCompany('ORMANTEKS', cs).id, 'x');
  assert.equal(matchCompany('Bor', cs), null, 'kısa ad başka firmayla eşleşmez');
});

test('projectLinker: başlangıçtan sonra proje, önce kazanılan fırsat', () => {
  const l = projectLinker([{ id: 'PRJ-1', companyId: 'k', status: 'active', startDate: '2026-08-12', dealId: 'DL-2' }]);
  assert.deepEqual(l('k', '2026-09-01'), { projectId: 'PRJ-1' });
  assert.deepEqual(l('k', '2026-07-01'), { dealId: 'DL-2' });
  assert.deepEqual(l('y', '2026-09-01'), {});
});

const baseCtx = () => ({ today: '2026-10-28', year: 2026, companies: [], deals: [], activities: [], tasks: [], nextTask: 1, nextDeal: 1, linkFor: () => ({}) });
const note = (folder, extra = {}) => ({ id: 'x-coredata://N1', name: '[Acme Tekstil]', folder, created: '2026-01-01T00:00:00Z', modified: '2026-04-01T00:00:00Z', body: BODY, ...extra });

test('planImport: Müşteriler → müşteri, maddeler bitti iş, bakım satırı iş açmaz', () => {
  const p = planImport([note('Müşteriler')], baseCtx());
  assert.equal(p.companies[0].record.type, 'customer');
  assert.deepEqual(p.companies[0].record.tags, ['notes:Müşteriler']);
  assert.equal(p.deals.length, 0);
  assert.equal(p.activities.length, 3);
  assert.equal(p.activities[0].record.date, '2026-03-26T07:30:00Z', 'saat +03:00 → UTC');
  assert.equal(p.activities[1].record.date, '2026-02-28', 'saatsiz → tüm gün');
  const items = p.tasks.filter((t) => t.record.status === 'done');
  assert.equal(items.length, 3);
  assert.ok(items.every((t) => t.record.due === null && t.record.type === 'request'));
  assert.equal(items[0].record.priority, 'high');
  assert.match(items[0].record.notes, /Sadece kart ile kaldırılsın/);
  assert.equal(p.tasks.length, 3, 'yalnız maddeler; bakım hatırlatması yok');
  assert.match(p.companies[0].record.notes, /Bakım Anlaşması/, 'bakım satırı firma notunda kalır');
});

test('planImport: kayıt sahibi ctx.owner\'dan gelir, yoksa boş — koda kişi adı gömülmez', () => {
  const withOwner = planImport([note('Fırsatlar')], { ...baseCtx(), owner: 'ayse' });
  assert.equal(withOwner.companies[0].record.owner, 'ayse');
  assert.equal(withOwner.deals[0].record.owner, 'ayse');
  const none = planImport([note('Fırsatlar')], baseCtx());
  assert.equal(none.companies[0].record.owner, null);
});

test('planImport: Kaybedilen → aday + kaybedilen fırsat; görüşmeler fırsata bağlı', () => {
  const p = planImport([note('Kaybedilen')], baseCtx());
  assert.equal(p.companies[0].record.type, 'prospect');
  const d = p.deals[0].record;
  assert.equal(d.stage, 'lost');
  assert.match(d.lostReason, /^\?/);
  assert.ok(p.activities.every((a) => a.record.dealId === d.id));
  assert.ok(p.tasks.filter((t) => t.record.status === 'done').every((t) => t.record.type === 'todo'));
});

test('planImport: ikinci tur kopya üretmez; aynı günün elle açılmış kaydı zenginleşir', () => {
  const ctx = baseCtx();
  const first = planImport([note('Müşteriler')], ctx);
  const ctx2 = { ...baseCtx(), companies: first.companies.map((x) => x.record), activities: first.activities.map((x) => x.record), tasks: first.tasks.map((x) => x.record) };
  const second = planImport([note('Müşteriler')], ctx2);
  assert.deepEqual([second.companies.length, second.activities.length, second.tasks.length], [0, 0, 0]);
  const ctx3 = { ...baseCtx(), companies: [{ id: 'acme-tekstil', name: 'Acme Tekstil', type: 'customer', tags: [] }], activities: [{ id: 'elle', date: '2026-03-26T08:00:00Z', companyId: 'acme-tekstil', summary: 'Elle yazılan' }] };
  const third = planImport([note('Müşteriler')], ctx3);
  const upd = third.activities.find((a) => a.action === 'update').record;
  assert.equal(upd.id, 'elle');
  assert.match(upd.summary, /Elle yazılan[\s\S]*Apple Notes:[\s\S]*Kart okuma/);
});

test('planImport: --skip ile atlanan not', () => {
  const p = planImport([note('Müşteriler')], { ...baseCtx(), skip: new Set(['acme-tekstil']) });
  assert.deepEqual([p.companies.length, p.skipped.notes], [0, 1]);
});

test('planImport: kullanıcının iş ortağı yaptığı firmaya Kaybedilen klasöründen fırsat açılmaz', () => {
  const p = planImport([note('Kaybedilen')], { ...baseCtx(), companies: [{ id: 'acme-tekstil', name: 'Acme Tekstil', type: 'partner', tags: ['notes:Kaybedilen'] }] });
  assert.equal(p.deals.length, 0);
  assert.ok(p.activities.every((a) => a.record.dealId === null));
});
