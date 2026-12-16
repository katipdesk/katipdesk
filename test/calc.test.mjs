// Belge hesapları — lib/documents/calc.mjs (saf fonksiyonlar). Çalıştır: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineAmount, computeTotals, packingTotals, isOverdue } from '../lib/documents/calc.mjs';

test('lineAmount: adet × fiyat × (1 − iskonto), 2 hane', () => {
  assert.equal(lineAmount({ qty: 3, unitPrice: 10.555, discountPct: 10 }), 28.5);
  assert.equal(lineAmount({ qty: '2', unitPrice: '5' }), 10);
  assert.equal(lineAmount({}), 0);
});

test('computeTotals: ara toplam + masraf → KDV matrahı → KDV → toplam − ödeme = bakiye', () => {
  const t = computeTotals({
    currency: 'EUR', vatRate: 20,
    items: [{ qty: 2, unitPrice: 100 }, { qty: 1, unitPrice: 50, discountPct: 50 }],
    charges: [{ amount: 25 }],
    payments: [{ amount: 100 }, { amount: 50.5 }],
  });
  assert.deepEqual([t.subtotal, t.charges, t.taxBase, t.vat, t.total, t.paid, t.balance, t.qtyTotal, t.currency],
    [225, 25, 250, 50, 300, 150.5, 149.5, 3, 'EUR']);
});

test('computeTotals: boş belge sıfırdır, çökmez', () => {
  const t = computeTotals({});
  assert.equal(t.total, 0); assert.equal(t.balance, 0); assert.equal(t.currency, '');
});

test('packingTotals: koli, net/brüt kg, m³ (cm³ → m³)', () => {
  const t = packingTotals({ packages: [
    { netKg: 10, grossKg: 12, dims: { l: 100, w: 50, h: 40 }, items: [{ qty: 2 }] },
    { netKg: 1.555, grossKg: 2, items: [{ qty: 1 }] },
  ] });
  assert.equal(t.packages, 2); assert.equal(t.netKg, 11.56); assert.equal(t.grossKg, 14);
  assert.equal(t.volumeM3, 0.2); assert.deepEqual(t.volumes, [0.2, 0]); assert.equal(t.qtyTotal, 3);
});

test('isOverdue: yalnız açık bakiyeli, vadesi geçmiş fatura', () => {
  const inv = { type: 'invoice', status: 'issued', dueDate: '2026-10-01', items: [{ qty: 1, unitPrice: 100 }], payments: [] };
  assert.equal(isOverdue(inv, '2026-10-02'), true);
  assert.equal(isOverdue(inv, '2026-10-01'), false, 'vade günü geçmiş sayılmaz');
  assert.equal(isOverdue({ ...inv, payments: [{ amount: 100 }] }, '2026-10-02'), false, 'ödenmiş');
  assert.equal(isOverdue({ ...inv, status: 'paid' }, '2026-12-01'), false);
  assert.equal(isOverdue({ ...inv, status: 'draft' }, '2026-12-01'), false);
  assert.equal(isOverdue({ ...inv, type: 'proforma' }, '2026-12-01'), false);
  assert.equal(isOverdue({ ...inv, dueDate: null }, '2026-12-01'), false);
});
