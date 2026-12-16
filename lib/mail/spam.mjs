// Elle spam / spam değil işaretleme — cockpit düğmeleri (POST /api/mail/spam) ve `sa mail spam|notspam`.
//
//   spam      → gönderen yerel listeye "block"; mail sunucuda spam klasörüne taşınır; diskteki
//               kopyası (gövde + ekler) silinir — spam hiç saklanmaz kuralı.
//   spam değil → gönderen yerel listeye "allow"; mail spam klasöründeyse gelen kutusuna taşınır,
//               sonra çekilip normal mail olarak kaydedilir ve firmaya eşlenir.
//
// Hedef iki biçimde verilir: kayıtlı mailin id'si (16 hane) ya da spam/bülten öğesinin anahtarı
// "<hesap>:<uid>:<kutu>" (cockpit ve `sa mail junk` gösterir). Ayrıntı: core/modules/mail/mail.md
import fs from 'node:fs';
import path from 'node:path';
import { dirs, rel, isMailMeta } from '../paths.mjs';
import { readJson, listJsonFiles } from '../store.mjs';
import { mailConfig } from './config.mjs';
import { logSkipped, listSkipped, rewriteSkipped } from './filter.mjs';
import { addToSpamList, parseItemKey, readJunkIndex, writeJunkIndex, spamView, mailSig } from './spamlist.mjs';
import { buildClient, resolveJunk, resolveInbox, ownAddresses, locateUid, filterContext, storeMessage, imapError } from './fetch.mjs';

function findStored(id) {
  if (!fs.existsSync(dirs.mail)) return null;
  for (const f of listJsonFiles(dirs.mail, { skip: ['att'] })) {
    if (isMailMeta(f) || !path.basename(f).includes(id.slice(0, 10))) continue;
    try { const m = readJson(f); if (m.id === id || m.id?.startsWith(id)) return { file: f, mail: m }; } catch { /* bozuk dosya */ }
  }
  return null;
}

/** Öğe anahtarından meta veri: spam klasörü indeksi ya da elenenler kaydı. */
function findItem(key) {
  const k = parseItemKey(key);
  if (!k) return null;
  const idx = readJunkIndex(k.account);
  const j = idx?.mailbox === k.mailbox ? (idx.items || []).find((x) => x.uid === k.uid) : null;
  if (j) return { ...k, ...j, mailbox: k.mailbox, inJunk: true };
  const s = listSkipped(k.account, 5000).find((x) => x.uid === k.uid && x.mailbox === k.mailbox);
  return s ? { ...k, ...s, inJunk: false } : null; // bilinmeyen öğe: elle uid ile işlem yapılmaz
}

function resolveRef(ref) {
  const r = String(ref || '').trim();
  if (!r) throw new Error('hedef yok: mail id ya da <hesap>:<uid>:<kutu>');
  if (/^[0-9a-f]{10,16}$/i.test(r)) {
    const s = findStored(r.toLowerCase());
    if (!s) throw new Error(`mail bulunamadı: ${r}`);
    return { kind: 'stored', ...s };
  }
  const it = findItem(r);
  if (!it) throw new Error(`öğe bulunamadı: ${r} — spam klasörü listesi tazelenmiş olabilir (sa mail junk)`);
  return { kind: 'item', item: it };
}

function accountOf(cfg, id) {
  const acc = (cfg.accounts || []).find((a) => a.id === id);
  if (!acc) throw new Error(`hesap config/mail.json içinde yok: ${id}`);
  return acc;
}

async function withClient(acc, fn) {
  const client = buildClient(acc);
  try { await client.connect(); } catch (e) { throw new Error(`${acc.id}: ${imapError(e)}`); }
  try { return await fn(client, await client.list()); }
  finally { await client.logout().catch(() => {}); }
}

/** Kutudaki maili spam klasörüne taşır; dönen: yeni uid (biliniyorsa) ya da null. */
async function moveToJunk(client, box, want, junk) {
  const lock = await client.getMailboxLock(box);
  try {
    const uid = await locateUid(client, want);
    if (!uid) return { notFound: true };
    const r = await client.messageMove(String(uid), junk, { uid: true });
    return { uid: r?.uidMap?.get?.(uid) ?? null };
  } finally { lock.release(); }
}

function addJunkItem(accountId, junk, x) {
  const idx = readJunkIndex(accountId);
  if (!idx || idx.mailbox !== junk || !x.uid) return; // bir sonraki tarama zaten ekler
  idx.items = [x, ...(idx.items || []).filter((y) => y.uid !== x.uid)];
  writeJunkIndex(accountId, idx);
}
function dropJunkItem(accountId, uid) {
  const idx = readJunkIndex(accountId);
  if (!idx) return;
  const items = (idx.items || []).filter((y) => y.uid !== uid);
  if (items.length !== (idx.items || []).length) writeJunkIndex(accountId, { ...idx, items });
}

// ------------------------------------------------------------------ spam

export async function markSpam(ref, { by = 'cli' } = {}) {
  const t = resolveRef(ref);
  const cfg = mailConfig();
  if (t.kind === 'stored') {
    const m = t.mail;
    if (m.direction === 'out') throw new Error('giden mail spam işaretlenmez');
    const acc = accountOf(cfg, m.account);
    const address = m.from?.address;
    const listed = address ? addToSpamList('block', address, { by }) : false;
    let moved = null, note = '';
    if (cfg.spam.moveToJunk !== false) {
      await withClient(acc, async (client, list) => {
        const junk = resolveJunk(list, cfg);
        if (!junk) { note = 'sunucuda spam klasörü yok — taşınmadı'; return; }
        const r = await moveToJunk(client, m.mailbox, { uid: m.uid, messageId: m.messageId, from: address, subject: m.subject }, junk);
        if (r.notFound) { note = 'sunucuda bulunamadı (silinmiş/taşınmış olabilir)'; return; }
        moved = junk;
        addJunkItem(acc.id, junk, { uid: r.uid, messageId: m.messageId || null, date: m.date, from: address || '', fromName: m.from?.name || '', subject: String(m.subject || '').slice(0, 200), verdict: 'blocked', reason: 'elle spam işaretlendi' });
      });
    }
    logSkipped(acc.id, { date: m.date, mailbox: m.mailbox, uid: m.uid, messageId: m.messageId || null, from: address || '', fromName: m.from?.name || '', subject: String(m.subject || '').slice(0, 200), verdict: 'blocked', reason: 'elle spam işaretlendi', attachments: (m.attachments || []).length, by, ...(moved ? { movedTo: moved, movedAt: new Date().toISOString() } : {}) });
    // Spam diskte kalmaz: kayıt + ekler silinir (asıl mail sunucuda, spam klasöründe)
    const attDir = path.join(path.dirname(t.file), 'att', String(m.id || '').slice(0, 10));
    if (m.id && fs.existsSync(attDir)) fs.rmSync(attDir, { recursive: true, force: true });
    fs.rmSync(t.file, { force: true });
    return { ok: true, action: 'spam', from: address, listed, movedTo: moved, deleted: rel(t.file), message: `${address || 'gönderen'} spam listesine eklendi${moved ? `, mail ${moved} klasörüne taşındı` : ''}${note ? ` (${note})` : ''}` };
  }

  // Elenen (bülten / taşınamamış spam) ya da zaten spam klasöründeki öğe
  const it = t.item;
  const acc = accountOf(cfg, it.account);
  const address = it.from?.address ?? it.from;
  const listed = address ? addToSpamList('block', address, { by }) : false;
  if (it.inJunk) return { ok: true, action: 'spam', from: address, listed, message: `${address} spam listesine eklendi (mail zaten spam klasöründe)` };
  let moved = null, note = '';
  if (cfg.spam.moveToJunk !== false) {
    await withClient(acc, async (client, list) => {
      const junk = resolveJunk(list, cfg);
      if (!junk) { note = 'sunucuda spam klasörü yok — taşınmadı'; return; }
      const r = await moveToJunk(client, it.mailbox, { uid: it.uid, messageId: it.messageId, from: address, subject: it.subject }, junk);
      if (r.notFound) { note = 'sunucuda bulunamadı'; return; }
      moved = junk;
      addJunkItem(acc.id, junk, { uid: r.uid, messageId: it.messageId || null, date: it.date, from: address || '', fromName: it.fromName || '', subject: it.subject || '', verdict: 'blocked', reason: 'elle spam işaretlendi' });
    });
  }
  const sig = mailSig(it);
  rewriteSkipped(acc.id, (e) => (e.uid === it.uid && e.mailbox === it.mailbox) || mailSig(e) === sig
    ? { ...e, verdict: e.verdict === 'bulk' ? 'blocked' : e.verdict, reason: e.verdict === 'bulk' ? 'elle spam işaretlendi' : e.reason, ...(moved ? { movedTo: moved, movedAt: new Date().toISOString() } : {}) } : e);
  return { ok: true, action: 'spam', from: address, listed, movedTo: moved, message: `${address} spam listesine eklendi${moved ? `, mail ${moved} klasörüne taşındı` : ''}${note ? ` (${note})` : ''}` };
}

// ------------------------------------------------------------------ spam değil

export async function markNotSpam(ref, { by = 'cli' } = {}) {
  const t = resolveRef(ref);
  if (t.kind === 'stored') return { ok: true, action: 'notspam', message: 'mail zaten gelen kutusunda ve kayıtlı' };
  const it = t.item;
  if (it.verdict === 'danger') throw new Error('sunucu antivirüsü bu maili tehlikeli buldu — spam değil olarak işaretlenmez; sunucunun web postasında inceleyin');
  let cfg = mailConfig();
  const acc = accountOf(cfg, it.account);
  const address = it.from?.address ?? it.from;
  const listed = address ? addToSpamList('allow', address, { by }) : false;
  cfg = mailConfig(); // "spam değil" listesi filtreye girsin
  const ctx = await filterContext(cfg);
  let result = null, note = '';
  await withClient(acc, async (client, list) => {
    const junk = resolveJunk(list, cfg);
    const inbox = resolveInbox(list);
    let box = it.mailbox, uid = null;
    let want = { uid: it.uid, messageId: it.messageId, from: address, subject: it.subject };
    if (junk && it.mailbox === junk) {
      if (cfg.spam.moveToJunk === false) { note = 'spam.moveToJunk kapalı — sunucuda taşınmadı, sonraki taramada listede kalır'; return; }
      const lock = await client.getMailboxLock(junk);
      try {
        const found = await locateUid(client, want);
        if (!found) { note = 'spam klasöründe bulunamadı'; return; }
        const r = await client.messageMove(String(found), inbox, { uid: true });
        uid = r?.uidMap?.get?.(found) ?? null;
      } finally { lock.release(); }
      dropJunkItem(acc.id, it.uid);
      box = inbox;
      want = { messageId: it.messageId }; // spam klasöründeki uid gelen kutusunda geçersiz
    }
    const lock = await client.getMailboxLock(box);
    try {
      uid ??= await locateUid(client, want);
      if (!uid) { note = `${box} içinde bulunamadı — sonraki senkron çeker`; return; }
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!msg?.source) { note = 'mail içeriği alınamadı — sonraki senkron çeker'; return; }
      const mb = (acc.mailboxes || []).find((x) => x.path === box) || { path: box, direction: 'in' };
      result = await storeMessage(acc, { ...mb, path: box, direction: mb.direction || 'in' }, uid, msg.source, cfg, ownAddresses(acc), ctx);
    } finally { lock.release(); }
  });
  if (result?.file) { const { linkAll } = await import('./link.mjs'); linkAll(); }
  const saved = result?.file ? rel(result.file) : null;
  if (result?.skipped) note = `yine elendi (${result.skipped}: ${result.reason})`;
  return { ok: true, action: 'notspam', from: address, listed, saved, message: `${address} spam değil listesine eklendi${saved ? ', mail gelen kutusuna alındı ve kaydedildi' : ''}${note ? ` (${note})` : ''}` };
}

/** `sa mail junk` — spam klasörü + elenen bülten (cockpit'in Spam/Bülten görünümüyle aynı). */
export function junkList(accountId, limit = 50) {
  const cfg = mailConfig();
  const ids = (cfg.accounts || []).map((a) => a.id).filter((id) => !accountId || id === accountId);
  return ids.map((id) => { const v = spamView(id, undefined, { limit }); return { account: id, junk: v.junk, scannedAt: v.scannedAt, spam: v.spam.map(brief), bulk: v.bulk.map(brief) }; });
}
const brief = (x) => ({ key: x.key, date: x.date, from: x.from.address, subject: x.subject, reason: x.reason });
