// Takvim olayları — depodaki kayıtların tarihlerinden türetilir (ayrı olay kaydı yok, plan: docs/plans/takvim.md).
// Saf: build.mjs'in işlenmiş listelerini alır, sıralı olay dizisi döner. test/calendar.test.mjs sınar.
import { localDay } from '../store.mjs';

const pad = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' → tüm gün; ISO tarih-saat → yerel gün + 'SS:DD' (UTC günü değil). */
export function toLocal(s) {
  if (!s) return null;
  const str = String(s);
  if (str.length <= 10) return /^\d{4}-\d{2}-\d{2}$/.test(str) ? { date: str, time: null } : null;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return /^\d{4}-\d{2}-\d{2}/.test(str) ? { date: str.slice(0, 10), time: null } : null;
  return { date: localDay(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

/**
 * Olay: { key, cat, kind, id, what, date, time, end, title, companyId, companyName, projectId, status, late, type? }
 *   cat  — süzgeç/renk: gorusme · is · talep · firsat · belge · proje
 *   kind — çekmece türü (act · task · deal · doc · project), id — kaydın kimliği
 */
export function calendarEvents({ activities = [], tasks = [], deals = [], documents = [], projects = [], today }) {
  const ev = [];
  const push = (e) => { if (e.date) ev.push(e); };
  const base = (x) => ({ companyId: x.companyId || null, companyName: x.companyName || null, projectId: x.projectId || null });

  const dealDays = new Set(); // aynı gün aynı fırsata görüşme varsa fırsat adımı ayrıca çizilmez (çift olay)
  for (const a of activities) {
    const at = toLocal(a.date);
    if (!at) continue;
    const status = a.status || 'done';
    if (a.dealId && status !== 'cancelled') dealDays.add(`${a.dealId}|${at.date}`);
    const end = toLocal(a.end);
    push({
      key: `act:${a.id}`, cat: 'gorusme', kind: 'act', id: a.id, what: 'date', ...at,
      end: end && end.date === at.date ? end.time : null, title: a.subject || '', type: a.type || 'note', location: a.location || null,
      ...base(a), status, late: status === 'planned' && at.date < today,
    });
  }
  for (const t of tasks) {
    if (!t.due || t.status === 'cancelled') continue;
    const at = toLocal(t.due);
    if (!at) continue;
    push({ key: `task:${t.id}`, cat: t.type === 'request' ? 'talep' : 'is', kind: 'task', id: t.id, what: 'due', date: at.date, time: null, end: null,
      title: t.title, ...base(t), status: t.status, late: t.status === 'open' && at.date < today, priority: t.priority || 'normal' });
  }
  for (const d of deals) {
    if (d.closed || !d.nextStepDate) continue;
    const at = toLocal(d.nextStepDate);
    if (!at || dealDays.has(`${d.id}|${at.date}`)) continue;
    push({ key: `deal:${d.id}:next`, cat: 'firsat', kind: 'deal', id: d.id, what: 'nextStep', date: at.date, time: null, end: null,
      title: d.nextStep || d.title, dealTitle: d.title, ...base(d), status: 'open', late: at.date < today });
  }
  for (const d of documents) {
    if (d.type === 'quote' && d.validUntil && ['issued', 'sent'].includes(d.status)) {
      const at = toLocal(d.validUntil);
      if (at) push({ key: `doc:${d.number}:valid`, cat: 'belge', kind: 'doc', id: d.number, what: 'validUntil', date: at.date, time: null, end: null,
        title: `${d.number} geçerlilik sonu`, ...base(d), status: d.status, late: at.date < today });
    }
    if (d.type === 'invoice' && d.dueDate && !['paid', 'cancelled', 'draft'].includes(d.status)) {
      const at = toLocal(d.dueDate);
      if (at) push({ key: `doc:${d.number}:due`, cat: 'belge', kind: 'doc', id: d.number, what: 'dueDate', date: at.date, time: null, end: null,
        title: `${d.number} ödeme vadesi`, ...base(d), status: d.status, late: !!d.overdue });
    }
  }
  for (const p of projects) {
    if (p.status === 'cancelled') continue;
    for (const [what, label] of [['startDate', 'başlangıç'], ['endDate', 'bitiş']]) {
      const at = toLocal(p[what]);
      if (at) push({ key: `project:${p.id}:${what}`, cat: 'proje', kind: 'project', id: p.id, what, date: at.date, time: null, end: null,
        title: `${p.title} — ${label}`, ...base(p), projectId: p.id, status: p.status, late: false });
    }
  }
  // gün → saatli olaylar saat sırasıyla önce, tüm gün olanlar sonra; aynı anda türe göre
  const CAT = ['gorusme', 'talep', 'is', 'firsat', 'belge', 'proje'];
  return ev.sort((a, b) => a.date.localeCompare(b.date) || (a.time ? 0 : 1) - (b.time ? 0 : 1) || String(a.time).localeCompare(String(b.time)) || CAT.indexOf(a.cat) - CAT.indexOf(b.cat) || a.key.localeCompare(b.key));
}
