// IMAP'ten mail çekme. Her mail data/mail/<hesap>/YYYY/MM/<YYYYMMDD-HHmm>-<id>.json olur.
// data/mail/** GİT DIŞIDIR (.gitignore): mail içeriği ve ekler yalnız çeken makinede durur,
// depoya hiçbir mail içeriği gitmez (karar 2026-10-21, docs/decisions.md). Kaldığı yer
// state.json da makineye özeldir; her makine kendi kopyasını çeker.
// Diske yazmadan önce filter.mjs çalışır: spam / bülten / tehlikeli mail hiç kaydedilmez.
// Spam klasörü (\\Junk): her turda yalnız başlıkları indekslenir (data/mail/<hesap>/spam.json);
// elenen spam/blocked/danger sunucuda oraya taşınır, "spam değil" listesindekiler geri alınır.
import fs from 'node:fs';
import path from 'node:path';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { dirs, rel } from '../paths.mjs';
import { readJson, writeJson, ensureDir, exists, shortHash, nowIso } from '../store.mjs';
import { log, warn } from '../log.mjs';
import { mailConfig, enabledAccounts } from './config.mjs';
import { classifyMail, attachmentDanger, logSkipped, listSkipped, rewriteSkipped, headerLinesFromRaw } from './filter.mjs';
import { listMatch, readJunkIndex, writeJunkIndex } from './spamlist.mjs';
import { routeFor } from './route.mjs';

const addr = (a) => (a?.value || []).map((v) => ({ name: v.name || '', address: (v.address || '').toLowerCase() }));
/** imapflow "Command failed" der; sunucunun asıl cevabı responseText'tedir. */
export const imapError = (e) => (e?.authenticationFailed ? 'giriş reddedildi (kullanıcı/parola ya da uygulama şifresi): ' : '') + (e?.responseText || e?.message || String(e));
const safeName = (s) => String(s || 'ek').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120);

export function mailPath(account, date, id) {
  const d = new Date(date);
  const iso = Number.isNaN(d.getTime()) ? '1970-01-01T00:00:00Z' : d.toISOString();
  const stamp = iso.slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  return path.join(dirs.mail, account, iso.slice(0, 4), iso.slice(5, 7), `${stamp}-${id.slice(0, 10)}.json`);
}

export function buildClient(acc) {
  const pass = process.env[acc.passwordEnv || ''];
  if (!pass) throw new Error(`${acc.id}: parola yok — .env içinde ${acc.passwordEnv} tanımlı değil`);
  const client = new ImapFlow({
    host: acc.host, port: acc.port ?? 993, secure: acc.secure ?? true,
    auth: { user: acc.user, pass },
    logger: process.env.SA_IMAP_DEBUG ? undefined : false,
    socketTimeout: 120000,
  });
  // Dinleyicisiz 'error' olayı süreci çökertir (ör. zaman aşımı) — yakala, işlem kendi hatasıyla düşsün.
  client.on('error', (e) => warn('mail', `${acc.id}: bağlantı hatası — ${e.message}`));
  return client;
}

async function resolveMailboxes(client, acc, list, skip = null) {
  const out = [];
  for (const mb of acc.mailboxes || [{ path: 'INBOX', direction: 'in' }]) {
    let p = mb.path;
    if (!p && mb.specialUse) p = list.find((x) => x.specialUse === mb.specialUse)?.path || (mb.specialUse === '\\Inbox' ? 'INBOX' : null);
    if (!p) { warn('mail', `${acc.id}: ${mb.specialUse || '?'} kutusu bulunamadı — config/mail.json'a path yazın`); continue; }
    if (p === skip) { warn('mail', `${acc.id}: ${p} spam klasörü — mailboxes listesinden atlandı (spam klasörü yalnız başlık olarak taranır)`); continue; }
    out.push({ ...mb, path: p });
  }
  return out;
}

/** Hesabın spam klasörü: config spam.junkMailbox ya da sunucunun \\Junk özel kutusu. */
export function resolveJunk(list, cfg) {
  if (cfg.spam?.junkMailbox) return list.some((x) => x.path === cfg.spam.junkMailbox) ? cfg.spam.junkMailbox : null;
  return list.find((x) => x.specialUse === '\\Junk')?.path || null;
}
export const resolveInbox = (list) => list.find((x) => x.specialUse === '\\Inbox')?.path || 'INBOX';
export const ownAddresses = (acc) => new Set([acc.user, ...(acc.addresses || [])].filter(Boolean).map((s) => s.toLowerCase()));
const isoDate = (d) => { const t = d ? new Date(d) : null; return t && !Number.isNaN(t.getTime()) ? t.toISOString().replace(/\.\d{3}Z$/, 'Z') : null; };
const sameText = (a, b) => String(a || '').replace(/\s+/g, ' ').trim().toLowerCase() === String(b || '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Kutudaki uid'nin beklenen mail olduğunu doğrular (Message-ID, yoksa gönderen + konu). Değilse Message-ID ile arar. */
export async function locateUid(client, want) {
  if (want.uid) {
    const msg = await client.fetchOne(String(want.uid), { envelope: true }, { uid: true }).catch(() => null);
    const env = msg?.envelope;
    if (env) {
      const ok = want.messageId ? env.messageId === want.messageId
        : sameText(env.from?.[0]?.address, want.from) && sameText((env.subject || '').slice(0, 200), want.subject);
      if (ok) return msg.uid;
    }
  }
  if (want.messageId) {
    const found = await client.search({ header: { 'message-id': want.messageId } }, { uid: true }).catch(() => null);
    if (found?.length) return found[found.length - 1];
  }
  // Message-ID yoksa (bazı bildirim mailleri): gönderen + gün aralığında ara, konusu aynı olanı al (tek ise).
  if (!want.messageId && want.from && want.date && want.subject != null) {
    const d = new Date(want.date);
    if (!Number.isNaN(d.getTime())) {
      const day = 86400000;
      const uids = await client.search({ from: want.from, since: new Date(d.getTime() - day), before: new Date(d.getTime() + 2 * day) }, { uid: true }).catch(() => null);
      if (uids?.length) {
        const hits = [];
        for await (const m of client.fetch(uids.join(','), { uid: true, envelope: true }, { uid: true })) {
          if (sameText(m.envelope?.from?.[0]?.address, want.from) && sameText((m.envelope?.subject || '').slice(0, 200), want.subject)) hits.push(m.uid);
        }
        if (hits.length === 1) return hits[0];
      }
    }
  }
  return null;
}

/**
 * Spam klasörünü tarar (yalnız zarf + başlık; gövde inmez) ve "spam değil" listesindeki
 * gönderenleri gelen kutusuna geri taşır. Artımlı: önceki indeksteki uid'ler yeniden çekilmez.
 */
export async function scanJunk(client, acc, cfg, junk, inbox, { rescue = true } = {}) {
  const prev = readJunkIndex(acc.id);
  const lock = await client.getMailboxLock(junk);
  const rescued = [];
  let items, uidValidity;
  try {
    uidValidity = String(client.mailbox.uidValidity);
    const old = prev && prev.mailbox === junk && prev.uidValidity === uidValidity ? new Map((prev.items || []).map((x) => [x.uid, x])) : new Map();
    let uids = (await client.search(acc.since ? { since: new Date(acc.since) } : { all: true }, { uid: true })) || [];
    uids = uids.sort((a, b) => a - b).slice(-(cfg.spam.scanJunk ?? 300));
    const need = uids.filter((u) => !old.has(u));
    const fresh = new Map();
    // Neden: sunucunun başlıkları + kalıplar + spam listesi ("spam değil" listesi hariç — o zaten geri alınır)
    const reasonCfg = { ...cfg, spamList: { block: cfg.spamList?.block || [], allow: [] } };
    if (need.length) {
      for await (const msg of client.fetch(need.join(','), { uid: true, envelope: true, headers: true }, { uid: true })) {
        const env = msg.envelope || {};
        const f = env.from?.[0] || {};
        const from = { name: f.name || '', address: (f.address || '').toLowerCase() };
        const v = classifyMail({ headerLines: headerLinesFromRaw(msg.headers) }, { from, subject: env.subject, cfg: reasonCfg, isKnownSender: false });
        fresh.set(msg.uid, {
          uid: msg.uid, messageId: env.messageId || null, date: isoDate(env.date), from: from.address, fromName: from.name,
          subject: String(env.subject || '').slice(0, 200), verdict: v.verdict === 'ok' ? 'spam' : v.verdict,
          reason: v.verdict === 'ok' || v.verdict === 'bulk' ? 'sunucunun spam klasöründe' : v.reason,
        });
      }
    }
    items = uids.map((u) => old.get(u) || fresh.get(u)).filter(Boolean);
    if (rescue && cfg.spam.moveToJunk !== false) {
      for (const x of items) {
        if (x.verdict === 'danger' || !listMatch(cfg.spamList?.allow, x.from)) continue;
        try { await client.messageMove(String(x.uid), inbox, { uid: true }); rescued.push(x); }
        catch (e) { warn('mail', `${acc.id}: ${x.from} spam klasöründen geri alınamadı — ${imapError(e)}`); }
      }
      if (rescued.length) items = items.filter((x) => !rescued.includes(x));
    }
  } finally { lock.release(); }
  items.reverse(); // yeni → eski
  writeJunkIndex(acc.id, { mailbox: junk, uidValidity, scannedAt: nowIso(), items });
  return { items: items.length, rescued: rescued.length };
}

const TO_JUNK = new Set(['spam', 'blocked', 'danger']);

/** Elenen ama sunucuda hâlâ yerinde duran spam/blocked/danger mailleri spam klasörüne taşır. */
export async function sweepToJunk(client, acc, junk) {
  const pending = listSkipped(acc.id, 5000).filter((e) => TO_JUNK.has(e.verdict) && !e.movedTo && !e.gone && e.uid && e.mailbox && e.mailbox !== junk);
  return moveSkipped(client, acc, pending, () => junk);
}

/** Yönlendirme kuralına takılan (verdict: routed) mailleri kuralın klasörüne taşır; klasör yoksa açar. */
export async function sweepRouted(client, acc, list) {
  const pending = listSkipped(acc.id, 5000).filter((e) => e.verdict === 'routed' && e.routeTo && !e.movedTo && !e.gone && (e.uid || e.messageId || (e.from && e.date)) && e.mailbox && e.mailbox !== e.routeTo);
  if (!pending.length) return { moved: 0, gone: 0 };
  const have = new Set((list || await client.list()).map((x) => x.path));
  for (const box of new Set(pending.map((e) => e.routeTo))) {
    if (have.has(box)) continue;
    try { await client.mailboxCreate(box); have.add(box); log('mail', `${acc.id}: ${box} klasörü açıldı`); }
    catch (e) { warn('mail', `${acc.id}: ${box} klasörü açılamadı — ${imapError(e)}`); }
  }
  return moveSkipped(client, acc, pending.filter((e) => have.has(e.routeTo)), (e) => e.routeTo);
}

/** Elenen kayıtlardaki mailleri sunucuda hedef klasöre taşır, kaydı movedTo/gone ile işaretler. */
async function moveSkipped(client, acc, pending, targetOf) {
  if (!pending.length) return { moved: 0, gone: 0 };
  const done = new Map(); // "kutu|uid|tarih" → { movedTo } | { gone }
  const byBox = new Map();
  for (const e of pending) byBox.set(e.mailbox, [...(byBox.get(e.mailbox) || []), e]);
  for (const [box, list] of byBox) {
    let lock;
    try { lock = await client.getMailboxLock(box); } catch (e) { warn('mail', `${acc.id}/${box}: açılamadı — ${imapError(e)}`); continue; }
    try {
      for (const e of list) {
        const uid = await locateUid(client, e);
        const k = `${e.mailbox}|${e.uid}|${e.date}`;
        if (!uid) { done.set(k, { gone: true }); continue; }
        const to = targetOf(e);
        try { await client.messageMove(String(uid), to, { uid: true }); done.set(k, { movedTo: to, movedAt: nowIso() }); }
        catch (err) { warn('mail', `${acc.id}/${box}: uid ${uid} ${to} klasörüne taşınamadı — ${imapError(err)}`); }
      }
    } finally { lock.release(); }
  }
  rewriteSkipped(acc.id, (e) => { const d = done.get(`${e.mailbox}|${e.uid}|${e.date}`); return d && !e.movedTo && !e.gone ? { ...e, ...d } : e; });
  const vals = [...done.values()];
  return { moved: vals.filter((v) => v.movedTo).length, gone: vals.filter((v) => v.gone).length };
}

/** Gönderen bilinen bir kişi ya da firma alan adı mı (bülten filtresinin istisnası). */
function knownSender(from, ctx) {
  if (!ctx?.index || !from?.address) return false;
  const a = from.address.toLowerCase();
  if (ctx.index.byEmail.has(a)) return true;
  const dom = a.split('@')[1];
  return !!dom && !ctx.freeDomains.has(dom) && ctx.index.byDomain.has(dom);
}

/** Tek maili ayrıştırır, filtreden geçirir, diske yazar. Dışa açık: test için. */
export async function storeMessage(acc, mb, uid, source, cfg, ownAddrs, ctx = {}) {
  const parsed = await simpleParser(source, { skipImageLinks: true, skipHtmlToText: false });
  const from = addr(parsed.from)[0] || { name: '', address: '' };
  if ((cfg.skipFrom || []).some((p) => from.address.includes(p.toLowerCase()))) return { skipped: 'skipFrom' };
  const date = (parsed.date || new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');

  // Spam / tehlike / bülten: yazmadan ele. Giden kutusu (kendi gönderdiklerimiz) filtrelenmez.
  const direction0 = mb.direction || (ownAddrs.has(from.address) ? 'out' : 'in');
  // Yönlendirme (banka, başvuru…): arşive alınmaz, turun sonunda sunucuda kuralın klasörüne taşınır.
  const rt = direction0 !== 'out' ? routeFor({ from: from.address, subject: parsed.subject }, cfg.route, ctx.freeDomains || new Set((cfg.freeDomains || []).map((d) => d.toLowerCase()))) : null;
  if (rt) {
    logSkipped(acc.id, { date, mailbox: mb.path, uid, messageId: parsed.messageId || null, from: from.address, fromName: from.name, subject: (parsed.subject || '').slice(0, 200), verdict: 'routed', reason: rt.name, routeTo: rt.mailbox, attachments: (parsed.attachments || []).length });
    return { skipped: 'routed', reason: rt.name };
  }
  if (direction0 !== 'out') {
    const v = classifyMail(parsed, { from, subject: parsed.subject, cfg, isKnownSender: knownSender(from, ctx) });
    if (v.verdict !== 'ok') {
      logSkipped(acc.id, { date, mailbox: mb.path, uid, messageId: parsed.messageId || null, from: from.address, fromName: from.name, subject: (parsed.subject || '').slice(0, 200), verdict: v.verdict, reason: v.reason, attachments: (parsed.attachments || []).length });
      return { skipped: v.verdict, reason: v.reason };
    }
  }
  const messageId = parsed.messageId || null;
  const id = shortHash(messageId || `${date}|${from.address}|${parsed.subject}`, 16);
  const file = mailPath(acc.id, date, id);
  if (exists(file)) return { duplicate: true, file };

  let text = (parsed.text || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const truncated = text.length > cfg.textMaxChars;
  if (truncated) text = text.slice(0, cfg.textMaxChars);

  const direction = mb.direction || (ownAddrs.has(from.address) ? 'out' : 'in');
  const attCfg = cfg.attachments || {};
  const attachments = [];
  for (const a of parsed.attachments || []) {
    if (a.related || (a.contentDisposition === 'inline' && /^image\//.test(a.contentType))) continue; // imza görselleri
    const name = safeName(a.filename);
    const ext = path.extname(name).slice(1).toLowerCase();
    const rec = { filename: name, size: a.size, contentType: a.contentType, path: null };
    const danger = attachmentDanger(name, ext, a.contentType, a.content);
    if (danger) rec.skipped = danger; // önce güvenlik: kayıt kapalı olsa da kayda "neden" düşsün
    else if (!attCfg.save) rec.skipped = 'kayıt kapalı';
    else if (a.size > (attCfg.maxBytes ?? 0)) rec.skipped = 'boyut sınırı';
    else if (attCfg.extensions && !attCfg.extensions.includes(ext)) rec.skipped = 'uzantı listede yok';
    else {
      const attFile = path.join(path.dirname(file), 'att', id.slice(0, 10), name);
      ensureDir(path.dirname(attFile));
      fs.writeFileSync(attFile, a.content);
      rec.path = rel(attFile);
    }
    attachments.push(rec);
  }

  writeJson(file, {
    id, messageId, account: acc.id, mailbox: mb.path, uid, direction, date,
    from, to: addr(parsed.to), cc: addr(parsed.cc),
    subject: parsed.subject || '',
    snippet: text.slice(0, 160).replace(/\s+/g, ' '),
    text, truncated,
    attachments,
    inReplyTo: parsed.inReplyTo || null,
    references: [].concat(parsed.references || []).slice(-10),
    link: null,
    triage: null,
    fetchedAt: nowIso(),
  });
  return { file };
}

async function fetchMailbox(client, acc, mb, state, cfg, ownAddrs, ctx) {
  const lock = await client.getMailboxLock(mb.path);
  let added = 0;
  const skipped = {};
  try {
    const st = state.mailboxes[mb.path] || {};
    const uidValidity = String(client.mailbox.uidValidity);
    if (st.uidValidity && st.uidValidity !== uidValidity) {
      warn('mail', `${acc.id}/${mb.path}: UIDVALIDITY değişti — kutu baştan taranacak (yinelenenler atlanır)`);
      st.lastUid = 0;
    }
    st.uidValidity = uidValidity;
    const lastUid = st.lastUid || 0;
    let uids;
    if (lastUid > 0) uids = await client.search({ uid: `${lastUid + 1}:*` }, { uid: true });
    else uids = await client.search(acc.since ? { since: new Date(acc.since) } : { all: true }, { uid: true });
    uids = (uids || []).filter((u) => u > lastUid).sort((a, b) => a - b);
    const max = acc.maxPerRun ?? 300;
    const batch = uids.slice(0, max);
    if (uids.length > max) log('mail', `${acc.id}/${mb.path}: ${uids.length} yeni mailin ${max} tanesi alınıyor, kalanı sonraki turda`);
    for (const uid of batch) {
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (msg?.source) {
        // Tek bir bozuk mail (ayrıştırma hatası) kutuyu kilitlemesin: logla, "parseError" say, ilerle.
        // Bağlantı hatası ise (soket/zaman aşımı) yukarı fırlasın — kaldığı yerden devam eder.
        try {
          const r = await storeMessage(acc, mb, uid, msg.source, cfg, ownAddrs, ctx);
          if (r.file && !r.duplicate) added++;
          else if (r.skipped) skipped[r.skipped] = (skipped[r.skipped] || 0) + 1;
        } catch (e) {
          if (!client.usable) throw e;
          warn('mail', `${acc.id}/${mb.path}: uid ${uid} kaydedilemedi, atlandı — ${e.message}`);
          logSkipped(acc.id, { date: nowIso(), mailbox: mb.path, uid, messageId: null, from: '', fromName: '', subject: '', verdict: 'parseError', reason: e.message.slice(0, 200), attachments: 0 });
          skipped.parseError = (skipped.parseError || 0) + 1;
        }
      }
      st.lastUid = uid; // her mailden sonra ilerle — yarıda kesilirse kaldığı yerden devam
    }
    st.lastRun = nowIso();
    state.mailboxes[mb.path] = st;
  } finally {
    lock.release();
  }
  return { added, skipped };
}

const fmtSkipped = (s) => Object.entries(s).map(([k, v]) => `${k} ${v}`).join(', ');

/** Bir hesabı çeker. Dönen: { id, new, skipped: { spam, bulk, danger, blocked, skipFrom }, junk?: { items, rescued, moved }, error? } */
export async function fetchAccount(acc, cfg = mailConfig(), ctx = null) {
  const stateFile = path.join(dirs.mail, acc.id, 'state.json');
  const state = readJson(stateFile, { mailboxes: {} });
  state.mailboxes ??= {};
  const ownAddrs = ownAddresses(acc);
  ctx ??= await filterContext(cfg);
  const client = buildClient(acc);
  let total = 0;
  const skipped = {};
  let junkInfo;
  let routed = 0;
  try {
    await client.connect();
    const list = await client.list();
    const junk = resolveJunk(list, cfg);
    const inbox = resolveInbox(list);
    if (!junk) warn('mail', `${acc.id}: spam klasörü (\\Junk) bulunamadı — spam sunucuda taşınmaz; config/mail.json → spam.junkMailbox`);
    // 1) spam klasörü: "spam değil" listesindekileri gelen kutusuna geri al (aşağıdaki çekim onları kaydeder)
    if (junk) junkInfo = await scanJunk(client, acc, cfg, junk, inbox);
    for (const mb of await resolveMailboxes(client, acc, list, junk)) {
      const r = await fetchMailbox(client, acc, mb, state, cfg, ownAddrs, ctx);
      total += r.added;
      for (const [k, v] of Object.entries(r.skipped)) skipped[k] = (skipped[k] || 0) + v;
      writeJson(stateFile, state);
      log('mail', `${acc.id}/${mb.path}: ${r.added} yeni mail${Object.keys(r.skipped).length ? `, elendi: ${fmtSkipped(r.skipped)}` : ''}`);
    }
    // 2) elenen spam/blocked/danger → sunucuda spam klasörüne; 3) indeksi tazele (yalnız yeni uid'ler çekilir)
    if (junk) {
      const sw = cfg.spam.moveToJunk !== false ? await sweepToJunk(client, acc, junk) : { moved: 0, gone: 0 };
      const after = await scanJunk(client, acc, cfg, junk, inbox, { rescue: false });
      junkInfo = { mailbox: junk, items: after.items, rescued: junkInfo?.rescued || 0, moved: sw.moved };
      if (sw.moved || junkInfo.rescued) log('mail', `${acc.id}/${junk}: ${sw.moved} mail spam klasörüne taşındı, ${junkInfo.rescued} geri alındı`);
    }
    // 4) yönlendirme kuralları (banka, başvuru…) → kendi klasörleri
    const rt = await sweepRouted(client, acc, list);
    if (rt.moved) { routed = rt.moved; log('mail', `${acc.id}: ${rt.moved} mail yönlendirme klasörlerine taşındı`); }
  } finally {
    writeJson(stateFile, state);
    await client.logout().catch(() => {});
  }
  return { id: acc.id, new: total, skipped, ...(junkInfo ? { junk: junkInfo } : {}), ...(routed ? { routed } : {}) };
}

/** Bülten filtresinin istisnası için bilinen kişi/alan adı indeksi (firma kayıtlarından). */
export async function filterContext(cfg) {
  const { buildIndex } = await import('./link.mjs');
  let index = null;
  try { index = buildIndex(); } catch (e) { warn('mail', `firma indeksi okunamadı, bülten istisnası devre dışı: ${e.message}`); }
  return { index, freeDomains: new Set((cfg.freeDomains || []).map((d) => d.toLowerCase())) };
}

/** Hesabın parolası bu makinenin .env'inde var mı. Yoksa hesap başka bir kullanıcınındır: atlanır, hata değildir. */
export const hasPassword = (acc) => !!process.env[acc.passwordEnv || ''];

/**
 * Etkin bütün hesaplar; bir hesabın hatası diğerlerini durdurmaz.
 * Aynı depoyu paylaşan iki kişinin hesapları ayrı olabilir: config/mail.json ortaktır (git'te), parola
 * makineye özeldir (.env). Parolası bu makinede olmayan hesap sessizce atlanır (`notHere`); `--account`
 * ile açıkça istenirse hata verir.
 */
export async function fetchAll({ only } = {}) {
  const cfg = mailConfig();
  const accounts = enabledAccounts(cfg).filter((a) => !only || a.id === only);
  if (!accounts.length) { log('mail', 'etkin mail hesabı yok (config/mail.json → enabled)'); return []; }
  const ctx = await filterContext(cfg);
  const results = [];
  for (const acc of accounts) {
    if (!only && !hasPassword(acc)) { results.push({ id: acc.id, new: 0, skipped: {}, notHere: `${acc.passwordEnv} bu makinenin .env dosyasında yok — başka kullanıcının hesabı, atlandı` }); continue; }
    try { results.push(await fetchAccount(acc, cfg, ctx)); }
    catch (e) { const m = imapError(e); warn('mail', `${acc.id}: ${m}`); results.push({ id: acc.id, new: 0, error: m }); }
  }
  return results;
}

/** IMAP arama ölçütü: tarih aralığı + (varsa) adreslerden/alan adlarından biri gönderen, alıcı ya da bilgi. */
export function backfillQuery({ since, until, match = [] }) {
  const q = {};
  if (since) q.since = new Date(since);
  if (until) q.before = new Date(until);
  const ors = match.flatMap((m) => [{ from: m }, { to: m }, { cc: m }]);
  if (ors.length === 1) Object.assign(q, ors[0]);
  else if (ors.length) q.or = ors;
  if (!Object.keys(q).length) q.all = true;
  return q;
}

/**
 * Geçmişe dönük çekim: `lastUid`'e (kaldığı yer) dokunmaz, yalnız verilen tarih aralığında ve (verildiyse)
 * firmanın alan adı/kişileriyle yazışılmış mailleri kaydeder. Zaten kayıtlı mail indirilmeden atlanır
 * (zarf → dosya adı). `dryRun`: hiçbir şey yazmaz, kutu ve ay başına sayar.
 */
export async function backfillAccount(acc, { since, until, match = [], dryRun = false, limit = 2000 } = {}, cfg = mailConfig()) {
  const ownAddrs = ownAddresses(acc);
  const ctx = dryRun ? null : await filterContext(cfg);
  const client = buildClient(acc);
  const out = { id: acc.id, since, until: until || null, match, dryRun, mailboxes: [] };
  try {
    await client.connect();
    const list = await client.list();
    const junk = resolveJunk(list, cfg);
    for (const mb of await resolveMailboxes(client, acc, list, junk)) {
      const lock = await client.getMailboxLock(mb.path);
      const r = { path: mb.path, found: 0, stored: 0, already: 0, skipped: {}, byMonth: {} };
      try {
        const uids = ((await client.search(backfillQuery({ since, until, match }), { uid: true })) || []).sort((a, b) => a - b).slice(-limit);
        r.found = uids.length;
        if (uids.length) {
          const envs = [];
          for await (const m of client.fetch(uids.join(','), { uid: true, envelope: true }, { uid: true })) envs.push(m);
          for (const m of envs) {
            const env = m.envelope || {};
            const date = isoDate(env.date) || nowIso();
            r.byMonth[date.slice(0, 7)] = (r.byMonth[date.slice(0, 7)] || 0) + 1;
            const f = env.from?.[0]?.address?.toLowerCase() || '';
            const id = shortHash(env.messageId || `${date}|${f}|${env.subject}`, 16);
            if (exists(mailPath(acc.id, date, id))) { r.already++; continue; }
            if (dryRun) continue;
            const msg = await client.fetchOne(String(m.uid), { source: true }, { uid: true });
            if (!msg?.source) continue;
            try {
              const s = await storeMessage(acc, mb, m.uid, msg.source, cfg, ownAddrs, ctx);
              if (s.file && !s.duplicate) r.stored++;
              else if (s.duplicate) r.already++;
              else if (s.skipped) r.skipped[s.skipped] = (r.skipped[s.skipped] || 0) + 1;
            } catch (e) {
              if (!client.usable) throw e;
              warn('mail', `${acc.id}/${mb.path}: uid ${m.uid} kaydedilemedi — ${e.message}`);
              r.skipped.parseError = (r.skipped.parseError || 0) + 1;
            }
          }
        }
      } finally { lock.release(); }
      log('mail', `${acc.id}/${mb.path} geçmiş: ${r.found} bulundu, ${r.already} zaten vardı, ${dryRun ? 'deneme — yazılmadı' : `${r.stored} kaydedildi`}`);
      out.mailboxes.push(r);
    }
  } finally { await client.logout().catch(() => {}); }
  return out;
}

/**
 * Yönlendirme kurallarını geriye dönük uygular: arşivde duran ya da daha önce elenmiş (taşınmamış) ve kurala uyan
 * mailler sunucuda kuralın klasörüne taşınır, yerel kopyası (ve ekleri) silinir. `dryRun`: yalnız sayar.
 */
export async function routeExisting({ dryRun = false, only } = {}) {
  const cfg = mailConfig();
  const free = new Set((cfg.freeDomains || []).map((d) => d.toLowerCase()));
  const res = [];
  for (const acc of enabledAccounts(cfg).filter((a) => !only || a.id === only)) {
    const r = { id: acc.id, stored: {}, skippedLog: {}, moved: 0, gone: 0 };
    const add = (bag, k) => { bag[k] = (bag[k] || 0) + 1; };
    const dir = path.join(dirs.mail, acc.id);
    const { loadAll } = await import('../store.mjs');
    const { isMailMeta } = await import('../paths.mjs');
    for (const m of exists(dir) ? loadAll(dir, { skip: ['att', 'attachments'] }).items : []) {
      if (isMailMeta(m.__file) || m.direction === 'out') continue;
      const rule = routeFor({ from: m.from?.address, subject: m.subject }, cfg.route, free);
      if (!rule) continue;
      add(r.stored, rule.name);
      if (dryRun) continue;
      logSkipped(acc.id, { date: m.date, mailbox: m.mailbox, uid: m.uid, messageId: m.messageId || null, from: m.from?.address || '', fromName: m.from?.name || '', subject: String(m.subject || '').slice(0, 200), verdict: 'routed', reason: rule.name, routeTo: rule.mailbox, attachments: (m.attachments || []).length });
      const attDir = path.join(path.dirname(m.__file), 'att', String(m.id || '').slice(0, 10));
      if (m.id && fs.existsSync(attDir)) fs.rmSync(attDir, { recursive: true, force: true });
      fs.rmSync(m.__file, { force: true });
    }
    // daha önce bülten/spam diye elenmiş olanlar: Gelen kutusunda duranlar ve spam klasörüne taşınmış olanlar
    // (spam klasöründe uid değişir → Message-ID ile bulunur)
    const fromJunk = (e) => e.movedTo && !e.gone && e.verdict !== 'routed';
    for (const e of listSkipped(acc.id, 5000)) {
      if (e.verdict === 'routed' || e.gone || (e.movedTo && !fromJunk(e))) continue;
      const rule = routeFor({ from: e.from, subject: e.subject }, cfg.route, free);
      if (rule) add(r.skippedLog, rule.name);
    }
    if (!dryRun) {
      rewriteSkipped(acc.id, (e) => {
        if (e.verdict === 'routed' || e.gone || (e.movedTo && !fromJunk(e))) return e;
        const rule = routeFor({ from: e.from, subject: e.subject }, cfg.route, free);
        if (!rule) return e;
        const { movedTo, movedAt, ...rest } = e;
        return { ...rest, verdictWas: e.verdict, verdict: 'routed', reason: rule.name, routeTo: rule.mailbox,
          ...(movedTo ? { mailbox: movedTo, uid: null, wasIn: e.mailbox } : {}) };
      });
      const client = buildClient(acc);
      try { await client.connect(); Object.assign(r, await sweepRouted(client, acc)); }
      finally { await client.logout().catch(() => {}); }
    }
    res.push(r);
  }
  return res;
}

/** Bağlantı testi: kutuları listeler, hiçbir şey yazmaz. */
export async function testAccount(id) {
  const cfg = mailConfig();
  const acc = (cfg.accounts || []).find((a) => a.id === id) || enabledAccounts(cfg)[0];
  if (!acc) throw new Error('config/mail.json içinde hesap yok');
  const client = buildClient(acc);
  try { await client.connect(); } catch (e) { throw new Error(`${acc.id}: ${imapError(e)}`); }
  try {
    const list = await client.list();
    return { id: acc.id, mailboxes: list.map((m) => ({ path: m.path, specialUse: m.specialUse || '' })) };
  } finally { await client.logout().catch(() => {}); }
}
