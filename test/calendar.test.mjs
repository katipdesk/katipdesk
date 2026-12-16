// Takvim olayları: yerel gün çevirisi, türler, gecikme, sıralama.
process.env.TZ = 'Europe/Istanbul'; // UTC+3, yaz saati yok — sonuç makineden bağımsız olsun
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toLocal, calendarEvents } from '../lib/cockpit/calendar.mjs';

test('toLocal: tarih tüm gün, UTC saat yerel güne çevrilir', () => {
  assert.deepEqual(toLocal('2026-10-28'), { date: '2026-10-28', time: null });
  assert.deepEqual(toLocal('2026-10-28T07:30:00Z'), { date: '2026-10-28', time: '10:30' });
  assert.deepEqual(toLocal('2026-10-27T22:15:00Z'), { date: '2026-10-28', time: '01:15' }, 'UTC günü geride kalmaz');
  assert.equal(toLocal(''), null);
  assert.equal(toLocal('yarın'), null);
});

const today = '2026-10-28';
const ev = calendarEvents({
  today,
  activities: [
    { id: 'a1', date: '2026-10-29T07:00:00Z', end: '2026-10-29T08:30:00Z', type: 'meeting', subject: 'Delta toplantı', status: 'planned', companyId: 'delta', companyName: 'Delta' },
    { id: 'a2', date: '2026-10-20T09:00:00Z', type: 'visit', subject: 'Ziyaret', companyId: 'k', companyName: 'Boramak' },
    { id: 'a3', date: '2026-10-25', type: 'call', subject: 'Unutulan', status: 'planned' },
    { id: 'a4', date: '2026-10-30T07:30:00Z', type: 'meeting', subject: 'İlk görüşme', status: 'planned', dealId: 'DL-3' },
    { id: 'a5', date: '2026-10-31', type: 'call', subject: 'İptal', status: 'cancelled', dealId: 'DL-4' },
  ],
  tasks: [
    { id: 'T-1', title: 'Fiyat ver', due: '2026-10-27', status: 'open', type: 'request', projectId: 'PRJ-1' },
    { id: 'T-2', title: 'Teklif', due: '2026-10-29', status: 'open', type: 'todo' },
    { id: 'T-3', title: 'İptal', due: '2026-10-29', status: 'cancelled' },
    { id: 'T-4', title: 'Vadesiz', status: 'open' },
  ],
  deals: [
    { id: 'DL-1', title: 'Fırsat', nextStep: 'Ara', nextStepDate: '2026-10-29', closed: false },
    { id: 'DL-2', title: 'Kapandı', nextStep: 'x', nextStepDate: '2026-10-29', closed: true },
    { id: 'DL-3', title: 'Görüşmeli', nextStep: 'İlk görüşme', nextStepDate: '2026-10-30', closed: false },
    { id: 'DL-4', title: 'İptalli', nextStep: 'Ara', nextStepDate: '2026-10-31', closed: false },
  ],
  documents: [
    { number: 'Q-1', type: 'quote', status: 'sent', validUntil: '2026-11-02' },
    { number: 'Q-2', type: 'quote', status: 'accepted', validUntil: '2026-11-02' },
    { number: 'INV-1', type: 'invoice', status: 'issued', dueDate: '2026-10-20', overdue: true },
    { number: 'INV-2', type: 'invoice', status: 'paid', dueDate: '2026-10-20' },
  ],
  projects: [{ id: 'PRJ-1', title: 'MES', startDate: '2026-09-01', endDate: null, status: 'active' }],
});
const byKey = Object.fromEntries(ev.map((e) => [e.key, e]));

test('calendarEvents: hangi kayıtlar girer', () => {
  assert.deepEqual(Object.keys(byKey).sort(), ['act:a1', 'act:a2', 'act:a3', 'act:a4', 'act:a5', 'deal:DL-1:next', 'deal:DL-4:next', 'doc:INV-1:due', 'doc:Q-1:valid', 'project:PRJ-1:startDate', 'task:T-1', 'task:T-2'].sort());
});

test('calendarEvents: aynı gün aynı fırsata görüşme varsa fırsat adımı çizilmez (iptal edilmiş görüşme saymaz)', () => {
  assert.equal(byKey['deal:DL-3:next'], undefined);
  assert.ok(byKey['deal:DL-4:next']);
});

test('calendarEvents: tür, saat, bitiş, gecikme', () => {
  assert.deepEqual([byKey['act:a1'].date, byKey['act:a1'].time, byKey['act:a1'].end, byKey['act:a1'].status], ['2026-10-29', '10:00', '11:30', 'planned']);
  assert.equal(byKey['act:a2'].status, 'done', 'status yoksa yapılmış görüşme');
  assert.equal(byKey['act:a3'].late, true, 'tarihi geçmiş planlanan');
  assert.equal(byKey['act:a1'].late, false);
  assert.equal(byKey['task:T-1'].cat, 'talep');
  assert.equal(byKey['task:T-1'].late, true);
  assert.equal(byKey['task:T-2'].cat, 'is');
  assert.equal(byKey['doc:INV-1:due'].late, true);
  assert.equal(byKey['deal:DL-1:next'].title, 'Ara');
});

test('calendarEvents: gün içinde saatli önce, sonra tür sırası', () => {
  const day = ev.filter((e) => e.date === '2026-10-29').map((e) => e.key);
  assert.deepEqual(day, ['act:a1', 'task:T-2', 'deal:DL-1:next']);
  assert.ok(ev.every((e, i) => !i || ev[i - 1].date <= e.date), 'tarih sıralı');
});
