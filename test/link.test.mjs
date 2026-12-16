// Mail → firma + bağlam (fırsat/proje) eşleştirme — lib/mail/link.mjs matchMail (indeks verilir, dosya okunmaz)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchMail, hasKeyword, fold } from '../lib/mail/link.mjs';

const idx = {
  byEmail: new Map([['anna@acme.example', 'acme'], ['mert@gmail.com', 'kaya'], ['selin@bora.example', 'bora'], ['emre@delta.example', 'delta']]),
  byDomain: new Map([['acme.example', 'acme'], ['nile.example', 'nile'], ['bora.example', 'bora']]),
  docDeal: new Map([['PI-2026-0001', { dealId: 'DL-2026-0001', projectId: null, companyId: 'acme' }], ['Q-2026-0002', { dealId: null, projectId: null, companyId: 'nile' }], ['INV-2026-0007', { dealId: null, projectId: 'PRJ-2026-0001', companyId: 'bora' }]]),
  contexts: [
    { kind: 'project', id: 'PRJ-2026-0001', companies: new Set(['bora', 'delta']), keywords: ['Lumosis', 'MES'] },
    { kind: 'deal', id: 'DL-2026-0009', projectId: 'PRJ-2026-0001', companies: new Set(['bora']), keywords: ['sipariş takip'] },
    { kind: 'deal', id: 'DL-2026-0002', projectId: null, companies: new Set(['nile']), keywords: ['loom'] },
    { kind: 'deal', id: 'DL-2026-0003', projectId: null, companies: new Set(['nile']), keywords: ['spare parts'] },
  ],
  dealIds: new Set(['DL-2026-0001', 'DL-2026-0002', 'DL-2026-0003', 'DL-2026-0009']),
  projectIds: new Set(['PRJ-2026-0001']),
  thread: new Map(),
};
const free = new Set(['gmail.com']);
const inMail = (address, subject = 'Merhaba', extra = {}) => ({ direction: 'in', from: { address }, to: [], cc: [], subject, ...extra });

test('kişi e-postası önce, sonra alan adı; genel sağlayıcı alan adıyla eşleşmez', () => {
  assert.deepEqual(matchMail(inMail('anna@acme.example'), idx, free), { companyId: 'acme', dealId: null, projectId: null, matchedBy: 'contact', contextBy: null });
  assert.equal(matchMail(inMail('x@acme.example'), idx, free).matchedBy, 'domain');
  assert.equal(matchMail(inMail('mert@gmail.com'), idx, free).companyId, 'kaya');
  assert.equal(matchMail(inMail('biri@gmail.com'), idx, free), null, 'gmail alan adı eşleşmez');
  assert.equal(matchMail(inMail('x@bilinmeyen.example'), idx, free), null);
});

test('tahmin yok: firmanın tek açık fırsatı olsa da kanıtsız mail yalnız firmaya bağlanır', () => {
  const l = matchMail(inMail('anna@acme.example', 'Toplantı notları'), idx, free);
  assert.equal(l.dealId, null);
  assert.equal(l.projectId, null);
  assert.equal(l.contextBy, null);
});

test('konuda numara: fırsat, proje, belge (belgenin fırsatı ya da projesi)', () => {
  assert.deepEqual(matchMail(inMail('x@nile.example', 'Re: dl-2026-0003 teslimat'), idx, free), { companyId: 'nile', dealId: 'DL-2026-0003', projectId: null, matchedBy: 'domain', contextBy: 'ref' });
  assert.equal(matchMail(inMail('selin@bora.example', 'PRJ-2026-0001 haftalık'), idx, free).projectId, 'PRJ-2026-0001');
  const byDoc = matchMail(inMail('x@bilinmeyen.example', 'Payment for PI-2026-0001'), idx, free);
  assert.deepEqual(byDoc, { companyId: 'acme', dealId: 'DL-2026-0001', projectId: null, matchedBy: 'document-ref', contextBy: 'ref' }, 'belge no bilinmeyen gönderende firmayı da verir');
  assert.equal(matchMail(inMail('selin@bora.example', 'INV-2026-0007 ödeme'), idx, free).projectId, 'PRJ-2026-0001', 'proje faturası');
  assert.equal(matchMail(inMail('x@bilinmeyen.example', 'INV-2026-9999'), idx, free), null, 'bilinmeyen belge no');
});

test('anahtar kelime: tek aday bağlanır; proje + o projenin fırsatı → fırsat; ilgisiz çoklu → boş', () => {
  const p = matchMail(inMail('selin@bora.example', 'LUMOSİS Ekipman İhtiyaçları'), idx, free);
  assert.deepEqual([p.projectId, p.dealId, p.contextBy], ['PRJ-2026-0001', null, 'keyword']);
  assert.equal(matchMail(inMail('emre@delta.example', 'Lumosis entegrasyon testi'), idx, free).projectId, 'PRJ-2026-0001', 'proje ortağı da eşleşir');
  const d = matchMail(inMail('selin@bora.example', 'Lumosis - Satış ve Sipariş Takip Modülü'), idx, free);
  assert.deepEqual([d.dealId, d.projectId], ['DL-2026-0009', null], 'daha özel olan fırsat');
  assert.equal(matchMail(inMail('x@nile.example', 'loom and spare parts'), idx, free).dealId, null, 'iki ilgisiz fırsat → seçilmez');
  assert.equal(matchMail(inMail('x@nile.example', 'loom offer'), idx, free).dealId, 'DL-2026-0002');
  assert.equal(matchMail(inMail('anna@acme.example', 'Lumosis'), idx, free).projectId, null, 'başka firmanın projesi');
  assert.equal(matchMail(inMail('selin@bora.example', 'Mesai listesi'), idx, free).projectId, null, '"mes" kelime içinde eşleşmez');
});

test('yazışma zinciri: cevap atasının bağlamını ve gerekirse firmasını alır; numara zincirden önce gelir', () => {
  const thread = new Map([['<a@x>', { companyId: 'bora', dealId: null, projectId: 'PRJ-2026-0001' }], ['<b@x>', { companyId: 'bora', dealId: 'DL-2026-0009', projectId: null }]]);
  const t = { ...idx, thread };
  const r = matchMail(inMail('selin@bora.example', 'RE: Toplantı', { inReplyTo: '<a@x>' }), t, free);
  assert.deepEqual([r.projectId, r.contextBy], ['PRJ-2026-0001', 'thread']);
  const ext = matchMail(inMail('yeni@bilinmeyen.example', 'RE: Toplantı', { references: ['<b@x>'] }), t, free);
  assert.deepEqual([ext.companyId, ext.matchedBy, ext.dealId], ['bora', 'thread', 'DL-2026-0009'], 'bilinmeyen gönderen zincirden firma alır');
  assert.equal(matchMail(inMail('selin@bora.example', 'RE: PRJ-2026-0001', { inReplyTo: '<b@x>' }), t, free).contextBy, 'ref');
});

test('giden mailde karşı taraf alıcı/cc adresleridir', () => {
  const out = { direction: 'out', from: { address: 'satis@biz.example' }, to: [{ address: 'anna@acme.example' }], cc: [], subject: 'Teklif' };
  assert.equal(matchMail(out, idx, free).companyId, 'acme');
  const ccOnly = { ...out, to: [{ address: 'biri@gmail.com' }], cc: [{ address: 'y@nile.example' }] };
  assert.equal(matchMail(ccOnly, idx, free).companyId, 'nile');
});

test('katlama ve kelime sınırı', () => {
  assert.equal(fold('LUMOSIS Şükran'), 'lumosis sukran');
  assert.ok(hasKeyword(fold('FW: ORNEKSAN - LUMOSİS_MES PROJESİ'), 'mes'), 'alt çizgi ayraçtır');
  assert.ok(hasKeyword(fold('satış  ve sipariş takip'), 'Sipariş Takip'));
  assert.ok(!hasKeyword(fold('mesaj'), 'mes'));
});

test('backfillQuery: tarih aralığı + adres süzgeci (gönderen, alıcı, bilgi)', async () => {
  const { backfillQuery } = await import('../lib/mail/fetch.mjs');
  const q = backfillQuery({ since: '2026-06-01', until: '2026-10-01', match: ['acme.example', 'x@y.z'] });
  assert.equal(q.since.toISOString().slice(0, 10), '2026-06-01');
  assert.equal(q.before.toISOString().slice(0, 10), '2026-10-01');
  assert.deepEqual(q.or, [{ from: 'acme.example' }, { to: 'acme.example' }, { cc: 'acme.example' }, { from: 'x@y.z' }, { to: 'x@y.z' }, { cc: 'x@y.z' }]);
  assert.deepEqual(Object.keys(backfillQuery({ since: '2026-06-01', match: [] })), ['since']);
  assert.deepEqual(backfillQuery({}), { all: true });
});
