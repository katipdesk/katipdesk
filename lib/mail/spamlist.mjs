// Yerel spam listesi + spam klasörü görünümü (IMAP'siz, saf okuma/yazma).
//
//   data/settings/spam-list.json   — bizim listemiz (git'te, senkron commit'ler): "block" = spam,
//                                    "allow" = spam değil. Cockpit'teki düğmeler ve `sa mail spam|notspam` yazar.
//   data/mail/<hesap>/spam.json    — sunucudaki spam klasörünün (\Junk) başlık indeksi (git dışı).
//                                    Yalnız kimden/konu/tarih/neden; gövde ve ek hiç inmez.
//   .runtime/mail/<hesap>/skipped.jsonl — filtrenin elediği mailler (filter.mjs).
//
// Spam klasörü görünümü üçünü birleştirir. Ayrıntı: core/modules/mail/mail.md
import path from 'node:path';
import { dirs } from '../paths.mjs';
import { readJson, writeJson, nowIso } from '../store.mjs';
import { listSkipped } from './filter.mjs';

export const SPAM_LIST_FILE = path.join(dirs.settings, 'spam-list.json');
const LIST_COMMENT = 'Yerel spam listesi. block = spam (sunucuda spam klasörüne taşınır, kaydedilmez), allow = spam değil (sunucunun spam kararını ve bülten filtresini geçersiz kılar; tehlike/antivirüs kararını geçmez). match: tam adres ya da "@alanadi.com". Cockpit Mailler → Spam düğmeleri ve `sa mail spam|notspam` yazar; elle de eklenebilir. Ayrıntı: core/modules/mail/mail.md';

export function loadSpamList() {
  const l = readJson(SPAM_LIST_FILE, null) || {};
  return { block: Array.isArray(l.block) ? l.block : [], allow: Array.isArray(l.allow) ? l.allow : [] };
}

const norm = (s) => String(s || '').trim().toLowerCase();

/** Gönderen adresi listedeki bir girdiyle eşleşiyor mu: tam adres ya da "@alanadi". */
export function listMatch(entries, address) {
  const a = norm(address);
  if (!a) return null;
  const dom = a.includes('@') ? a.slice(a.indexOf('@')) : null;
  for (const e of entries || []) {
    const m = norm(typeof e === 'string' ? e : e?.match);
    if (!m) continue;
    if (m === a || (m.startsWith('@') && m === dom)) return typeof e === 'string' ? { match: m } : e;
  }
  return null;
}

/** Adresi listeye ekler, diğer listeden çıkarır. Dönen: değişti mi. */
export function addToSpamList(kind, address, { by = 'cockpit', note } = {}) {
  if (!['block', 'allow'].includes(kind)) throw new Error(`liste türü geçersiz: ${kind}`);
  const a = norm(address);
  if (!a || !a.includes('@')) throw new Error(`adres geçersiz: ${address}`);
  const l = loadSpamList();
  const other = kind === 'block' ? 'allow' : 'block';
  const before = JSON.stringify(l);
  l[other] = l[other].filter((e) => norm(e?.match ?? e) !== a);
  if (!l[kind].some((e) => norm(e?.match ?? e) === a)) l[kind].push({ match: a, at: nowIso(), by, ...(note ? { note } : {}) });
  if (JSON.stringify(l) === before) return false;
  l.block.sort((x, y) => norm(x.match).localeCompare(norm(y.match)));
  l.allow.sort((x, y) => norm(x.match).localeCompare(norm(y.match)));
  writeJson(SPAM_LIST_FILE, { $comment: LIST_COMMENT, block: l.block, allow: l.allow });
  return true;
}

// ---- spam klasörü indeksi -----------------------------------------------------------------

export const junkIndexPath = (accountId) => path.join(dirs.mail, accountId, 'spam.json');
export const readJunkIndex = (accountId) => readJson(junkIndexPath(accountId), null);
export const writeJunkIndex = (accountId, idx) => writeJson(junkIndexPath(accountId), idx);

/** Kaynaklar arası aynı maili tanımak için: Message-ID, yoksa tarih+gönderen+konu. */
export const mailSig = (x) => `${String(x.date || '').slice(0, 16)}|${norm(x.from?.address ?? x.from)}|${norm(x.subject).slice(0, 120)}`;

/** Spam/bülten öğesinin kimliği: <hesap>:<uid>:<kutu> (kutu adı ':' içerebilir, sona konur). */
export const itemKey = (account, uid, mailbox) => `${account}:${uid}:${mailbox}`;
export function parseItemKey(key) {
  const m = /^([^:]+):(\d+):(.+)$/.exec(String(key || ''));
  return m ? { account: m[1], uid: Number(m[2]), mailbox: m[3] } : null;
}

const SPAM_VERDICTS = new Set(['spam', 'blocked', 'danger']);

/**
 * Bir hesabın spam klasörü + elenen bülten görünümü.
 * @param stored  { ids:Set<messageId>, sigs:Set<mailSig> } — diskte kayıtlı mailler (bunlar listelenmez)
 * @returns {{ junk: string|null, scannedAt: string|null, spam: object[], bulk: object[] }}
 */
export function spamView(accountId, stored = { ids: new Set(), sigs: new Set() }, { limit = 300 } = {}) {
  const idx = readJunkIndex(accountId);
  const seenIds = new Set(stored.ids);
  const seenSigs = new Set(stored.sigs);
  const seen = (x) => (x.messageId && seenIds.has(x.messageId)) || seenSigs.has(mailSig(x));
  const mark = (x) => { if (x.messageId) seenIds.add(x.messageId); seenSigs.add(mailSig(x)); };
  const item = (x, kind, where) => ({
    key: itemKey(accountId, x.uid, x.mailbox), account: accountId, mailbox: x.mailbox, uid: x.uid, kind, where,
    messageId: x.messageId || null, date: x.date || null,
    from: { name: x.fromName || x.from?.name || '', address: x.from?.address ?? x.from ?? '' },
    subject: x.subject || '(konu yok)', verdict: x.verdict || null, reason: x.reason || null,
  });

  const spam = [];
  for (const x of idx?.items || []) { if (seen(x)) continue; mark(x); spam.push(item({ ...x, mailbox: idx.mailbox }, 'spam', 'junk')); }
  const skipped = listSkipped(accountId, 2000);
  // Sunucuda taşınamamış (spam klasörü yok / taşıma kapalı / bulunamadı) spam kayıtları
  for (const x of skipped) {
    if (!SPAM_VERDICTS.has(x.verdict) || x.movedTo || x.gone || seen(x)) continue;
    mark(x); spam.push(item(x, 'spam', 'box'));
  }
  const bulk = [];
  for (const x of skipped) {
    if (x.verdict !== 'bulk' || x.movedTo || x.gone || seen(x)) continue;
    mark(x); bulk.push(item(x, 'bulk', 'box'));
  }
  const byDate = (a, b) => String(b.date).localeCompare(String(a.date));
  return { junk: idx?.mailbox || null, scannedAt: idx?.scannedAt || null, spam: spam.sort(byDate).slice(0, limit), bulk: bulk.sort(byDate).slice(0, limit) };
}
