// Mail yönlendirme kuralları (config/mail.json → route) — satışla ilgisiz ama spam olmayan mailler
// (banka bildirimi, iş başvurusu…) arşive alınmaz, sunucuda kendi klasörüne taşınır (2026-10-28, kullanıcı).
// Saf: test/route.test.mjs sınar. Taşıma fetch.mjs → sweepRouted.
//
// Kural: { name, mailbox, match: [ koşul, … ] } — koşullardan BİRİ tutarsa kural tutar; bir koşulun
// içindeki alanların HEPSİ tutmalı:
//   from: ["@email.qnb.com.tr", …]   gönderen adresinde geçen parça (biri)
//   subject: ["başvuru", …]          konuda kelime sınırıyla geçen kelime/ön ek (biri; Türkçe katlanır)
//   freeMail: true                   gönderen genel sağlayıcıdan (config freeDomains: gmail, hotmail…)

export const fold = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Konuda kelime ya da kelime başı ("başvuru" → "başvurusu" da tutar, "ön başvuru" da). */
const subjectHas = (subject, word) => {
  const w = fold(word).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return !!w && new RegExp(`(^|[^a-z0-9])${w}`).test(fold(subject));
};

export function conditionMatches(c, { from, subject }, freeDomains = new Set()) {
  const addr = String(from || '').toLowerCase();
  if (c.from?.length && !c.from.some((p) => addr.includes(String(p).toLowerCase()))) return false;
  if (c.subject?.length && !c.subject.some((w) => subjectHas(subject, w))) return false;
  if (c.freeMail && !freeDomains.has(addr.split('@')[1] || '')) return false;
  return !!(c.from?.length || c.subject?.length || c.freeMail); // boş koşul hiçbir şeyi tutmaz
}

/** İlk tutan kural ya da null. `mail`: { from: adres, subject }. */
export function routeFor(mail, rules = [], freeDomains = new Set()) {
  for (const r of rules || []) {
    if (!r?.mailbox || !Array.isArray(r.match)) continue;
    if (r.match.some((c) => conditionMatches(c, mail, freeDomains))) return r;
  }
  return null;
}
