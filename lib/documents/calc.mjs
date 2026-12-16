// Belge hesapları — tek kaynak. Render, cockpit ve denetleyici aynı fonksiyonu kullanır.
// Kurallar: core/modules/core/data-model.md §3.6.
import { localDay } from '../store.mjs';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function lineAmount(it) {
  const qty = Number(it.qty) || 0;
  const price = Number(it.unitPrice) || 0;
  const disc = Number(it.discountPct) || 0;
  return round2(qty * price * (1 - disc / 100));
}

/** Teklif / proforma / fatura toplamları. */
export function computeTotals(doc) {
  const items = doc.items || [];
  const lines = items.map(lineAmount);
  const subtotal = round2(lines.reduce((a, b) => a + b, 0));
  const charges = round2((doc.charges || []).reduce((a, c) => a + (Number(c.amount) || 0), 0));
  const taxBase = round2(subtotal + charges);
  const vatRate = Number(doc.vatRate) || 0;
  const vat = round2(taxBase * vatRate / 100);
  const total = round2(taxBase + vat);
  const paid = round2((doc.payments || []).reduce((a, p) => a + (Number(p.amount) || 0), 0));
  const balance = round2(total - paid);
  const qtyTotal = items.reduce((a, it) => a + (Number(it.qty) || 0), 0);
  return { lines, subtotal, charges, taxBase, vatRate, vat, total, paid, balance, qtyTotal, currency: doc.currency || '' };
}

/** Çeki listesi toplamları (koli, net/brüt kg, m³). */
export function packingTotals(doc) {
  const pk = doc.packages || [];
  const volumeOf = (p) => (p.dims ? (Number(p.dims.l) || 0) * (Number(p.dims.w) || 0) * (Number(p.dims.h) || 0) / 1e6 : 0);
  return {
    packages: pk.length,
    netKg: round2(pk.reduce((a, p) => a + (Number(p.netKg) || 0), 0)),
    grossKg: round2(pk.reduce((a, p) => a + (Number(p.grossKg) || 0), 0)),
    volumeM3: Math.round(pk.reduce((a, p) => a + volumeOf(p), 0) * 1000) / 1000,
    volumes: pk.map((p) => Math.round(volumeOf(p) * 1000) / 1000),
    qtyTotal: pk.reduce((a, p) => a + (p.items || []).reduce((b, it) => b + (Number(it.qty) || 0), 0), 0),
  };
}

/** Faturanın vadesi geçmiş açık bakiyesi var mı? */
export function isOverdue(doc, todayStr = localDay()) {
  if (doc.type !== 'invoice' || ['paid', 'cancelled', 'draft'].includes(doc.status)) return false;
  if (!doc.dueDate || doc.dueDate >= todayStr) return false;
  return computeTotals(doc).balance > 0.005;
}
