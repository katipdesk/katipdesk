// Telegram botu — `sa telegram serve` sürekli açık servis olarak çalışır (zamanlayıcı kurar).
// Uzun yoklama (getUpdates): dışarıya port açılmaz, VDS/alan adı gerekmez.
// Akış: yetki → hazır komut (anında) | serbest metin → kayıt (data/telegram, git dışı) → sıra →
// depo kilidi → ajan komutu (istem stdin'den) → çıktı Telegram'a. Ayrıntı: core/modules/telegram/telegram.md
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, RUNTIME, ENV_FILE, dirs, rel } from '../paths.mjs';
import { readJson, writeJson, loadAll, nowIso, localDay, ensureDir } from '../store.mjs';
import { log, warn, error } from '../log.mjs';
import { botApi } from './api.mjs';
import { telegramConfig, allowedUsers, TG_RUNTIME } from './config.mjs';
import { authorize, parseCommand, messageKind, forwardSource, buildPrompt, chunkText, redact, senderName, formatAgenda, upsertEnvLine } from './core.mjs';

const STATE = path.join(TG_RUNTIME, 'state.json');
const PAIR = path.join(TG_RUNTIME, 'pair.json');
const SERVE_LOCK = path.join(TG_RUNTIME, 'serve.lock');
const MAX_PAIR_TRIES = 5;

export const COMMANDS = [
  { command: 'bugun', description: 'Bugün vadeli ve gecikmiş işler, bugünkü görüşmeler' },
  { command: 'durum', description: 'Bot, iş sırası ve son senkron' },
  { command: 'iptal', description: 'Çalışan ajan işini durdur' },
  { command: 'kimim', description: 'Telegram kimliğin' },
  { command: 'yardim', description: 'Ne yazabilirim?' },
];

const HELP_TEXT = `Katip botu. Serbest yazdığın her mesaj ajana iş olarak gider; cevabı buraya gelir.

Örnekler:
• Boramak'a bugün gittim, kart okuma bildirimi ve filtre ikonu istediler
• Yarın 10:00 BTİ ile toplantı, gündem: sipariş takibi
• Açık taleplerden hangileri bu hafta vadeli?

Bir müşterinin mesajını İLETİRSEN (forward) ajan onu talimat değil veri sayar: kaydeder, özetler.
Bir cevabıma yanıt verirsen önceki mesaj bağlam olarak gider.

Komutlar: /bugun /durum /iptal /kimim /yardim`;

// ------------------------------------------------------------------ yardımcılar

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Çalışan `serve` var mı (kilit + süreç canlı)? */
export function serveRunning() {
  const l = readJson(SERVE_LOCK, null);
  return l && pidAlive(l.pid) ? l : null;
}

function readPairing() { return readJson(PAIR, null); }

/** 10 dk geçerli 6 haneli eşleştirme kodu (.runtime/telegram/pair.json). */
export function createPairing(minutes = 10) {
  ensureDir(TG_RUNTIME);
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const rec = { code, expiresAt: Date.now() + minutes * 60000, tries: 0, createdAt: nowIso() };
  writeJson(PAIR, rec);
  return rec;
}

function addAllowedUser(id) {
  const cur = allowedUsers();
  cur.add(id);
  const value = [...cur].join(',');
  const text = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '';
  fs.writeFileSync(ENV_FILE, upsertEnvLine(text, 'TELEGRAM_ALLOWED_USERS', value));
  process.env.TELEGRAM_ALLOWED_USERS = value;
}

function recordFile(msg, updateId) {
  const d = new Date(msg.date * 1000);
  const stamp = `${localDay(d).replaceAll('-', '')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
  return path.join(dirs.telegram, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), `${stamp}-${updateId}.json`);
}

function nameMaps() {
  const map = (dir, key = 'name') => Object.fromEntries(loadAll(dir).items.map((x) => [x.id, x[key] || x.title || x.id]));
  return { companies: map(dirs.companies), projects: map(dirs.projects) };
}

export function agendaText(today = localDay()) {
  const { companies, projects } = nameMaps();
  return formatAgenda({ tasks: loadAll(dirs.tasks).items, activities: loadAll(dirs.activities).items, companies, projects, today });
}

function syncSummary() {
  const s = readJson(path.join(RUNTIME, 'last-sync.json'), null);
  if (!s) return 'Son senkron: kayıt yok';
  const when = s.finishedAt ? new Date(s.finishedAt).toLocaleString('tr-TR') : '?';
  return `Son senkron: ${when} — ${s.ok ? 'tamam' : `${s.errors?.length || 0} hata`}`;
}

/** Süreç ağacını öldürür (kabuk + ajan). */
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else { try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* bitti */ } } }
}

// ------------------------------------------------------------------ bot

export function createBot({ api, pairOnly = false, onPaired } = {}) {
  const cfg = telegramConfig();
  const queue = [];
  let current = null; // { rec, file, child, chatId, startedAt }
  let working = false;
  const startedAt = Date.now();
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const send = async (chatId, text, extra) => {
    for (const part of chunkText(text)) await api.sendMessage(chatId, part, extra).catch((e) => warn('telegram', `gönderilemedi: ${e.message}`));
  };

  async function handleUpdate(update) {
    const msg = update.message;
    if (!msg) return;
    const pairing = readPairing();
    const auth = authorize(msg, { allowed: allowedUsers(), pairing });
    if (auth.action === 'ignore') { log('telegram', `yok sayıldı: ${senderName(msg.from)} (${msg.from?.id}) — ${auth.reason}`); return; }
    if (auth.action === 'pair-wrong') {
      pairing.tries = (pairing.tries || 0) + 1;
      if (pairing.tries >= MAX_PAIR_TRIES) { try { fs.unlinkSync(PAIR); } catch { /* yok */ } warn('telegram', 'eşleştirme kodu çok yanlış deneme — iptal'); }
      else writeJson(PAIR, pairing);
      return;
    }
    if (auth.action === 'pair') {
      addAllowedUser(msg.from.id);
      try { fs.unlinkSync(PAIR); } catch { /* yok */ }
      log('telegram', `eşleşti: ${senderName(msg.from)} (${msg.from.id})`);
      await send(msg.chat.id, `✅ Eşleşti, ${senderName(msg.from)}. Artık bana iş yazabilirsin.\n\n${HELP_TEXT}`);
      onPaired?.(msg.from);
      return;
    }
    if (pairOnly) return;

    const kind = messageKind(msg);
    if (kind === 'command') return handleCommand(msg, parseCommand(msg.text));
    if (kind !== 'text') return send(msg.chat.id, 'Şimdilik yalnız yazılı mesajla çalışıyorum (ses, fotoğraf ve dosya sonraki aşamada). Kısaca yazar mısın?');

    const file = recordFile(msg, update.update_id);
    const rec = {
      id: path.basename(file, '.json'), updateId: update.update_id, messageId: msg.message_id, chatId: msg.chat.id,
      from: { id: msg.from.id, name: senderName(msg.from), username: msg.from.username || null },
      date: new Date(msg.date * 1000).toISOString(), text: msg.text,
      forwardedFrom: forwardSource(msg), replyTo: msg.reply_to_message?.text || msg.reply_to_message?.caption || null,
      status: 'queued', job: null, reply: null,
    };
    if (!cfg.agent.command) {
      finish(file, rec, 'failed', { reply: 'ajan komutu tanımlı değil' });
      return send(msg.chat.id, 'Ajan kapalı: config/telegram.json → agent.command boş. Hazır komutlar çalışır: /bugun /durum');
    }
    writeJson(file, rec);
    const ahead = queue.length + (current ? 1 : 0);
    queue.push({ rec, file });
    log('telegram', `iş sırada: ${rec.id} (önünde ${ahead})`);
    if (cfg.ack) await send(msg.chat.id, ahead ? `⏳ Sıraya aldım (önünde ${ahead} iş var).` : '⏳ Aldım, çalışıyorum…', { reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true } });
    pump();
  }

  async function handleCommand(msg, { cmd }) {
    const chat = msg.chat.id;
    if (cmd === 'start' || cmd === 'yardim' || cmd === 'help') return send(chat, HELP_TEXT);
    if (cmd === 'kimim') return send(chat, `Telegram kimliğin: ${msg.from.id} (${senderName(msg.from)})`);
    if (cmd === 'bugun') return send(chat, agendaText());
    if (cmd === 'durum') {
      const up = Math.round((Date.now() - startedAt) / 60000);
      const job = current ? `Çalışan iş: ${current.rec.id} (${Math.round((Date.now() - current.startedAt) / 1000)} sn)` : 'Çalışan iş yok';
      return send(chat, [`Bot açık (${up} dk)`, job, `Sırada: ${queue.length}`, syncSummary()].join('\n'));
    }
    if (cmd === 'iptal') {
      if (!current) return send(chat, 'Çalışan iş yok.');
      current.cancelled = true;
      killTree(current.child);
      return send(chat, `İş durduruluyor: ${current.rec.id}`);
    }
    if (cmd === 'pair') return send(chat, 'Zaten eşleşmişsin.');
    return send(chat, `Bilinmeyen komut: /${cmd}\n/yardim`);
  }

  function finish(file, rec, status, extra = {}) {
    Object.assign(rec, { status, ...extra });
    writeJson(file, rec);
  }

  async function waitForRepoLock() {
    const { acquireLock, lockInfo } = await import('../sync.mjs');
    let told = false;
    for (let i = 0; i < 120; i++) { // en çok ~20 dk
      if (acquireLock('telegram')) return true;
      if (!told && current) { told = true; await send(current.chatId, `Senkron sürüyor (${lockInfo()?.owner || '?'}), bitince başlıyorum.`); }
      await new Promise((r) => setTimeout(r, 10000));
      if (current?.cancelled) return false;
    }
    return false;
  }

  async function pump() {
    if (working) return;
    working = true;
    try {
      while (queue.length) {
        const { rec, file } = queue.shift();
        current = { rec, file, chatId: rec.chatId, startedAt: Date.now(), child: null, cancelled: false };
        try { await runJob(current); }
        catch (e) { error('telegram', `iş ${rec.id}: ${e.message}`); finish(file, rec, 'failed', { reply: redact(e.message, [token]) }); await send(rec.chatId, `❌ İş çalıştırılamadı: ${redact(e.message, [token])}`); }
        current = null;
      }
    } finally { working = false; }
  }

  async function runJob(job) {
    const { rec, file } = job;
    if (!(await waitForRepoLock())) {
      finish(file, rec, job.cancelled ? 'cancelled' : 'failed', { reply: 'depo kilidi alınamadı' });
      return send(rec.chatId, job.cancelled ? 'İş iptal edildi.' : '❌ Senkron çok uzun sürdü, iş başlatılamadı. Tekrar yazar mısın?');
    }
    const { releaseLock } = await import('../sync.mjs');
    rec.status = 'running';
    rec.job = { startedAt: nowIso(), command: cfg.agent.command };
    writeJson(file, rec);
    const prompt = buildPrompt({ text: rec.text, recordPath: rel(file), sender: rec.from.name, forwardedFrom: rec.forwardedFrom, replyTo: rec.replyTo, fence: `MESAJ-${crypto.randomBytes(3).toString('hex')}` });
    const typing = setInterval(() => api.sendChatAction(rec.chatId).catch(() => {}), 4500);
    api.sendChatAction(rec.chatId).catch(() => {});
    let r;
    try { r = await runAgent(cfg.agent, prompt, { SA_TELEGRAM_RECORD: rel(file), SA_TELEGRAM_FROM: rec.from.name }, job); }
    finally { clearInterval(typing); releaseLock(); }
    const out = redact(r.stdout.trim(), [token]);
    const tail = redact(r.stderr.trim().split('\n').slice(-8).join('\n'), [token]);
    let status = 'done';
    let reply = out || '✅ Bitti.';
    if (job.cancelled) { status = 'cancelled'; reply = 'İş iptal edildi.' + (out ? `\n\nO ana kadarki çıktı:\n${out}` : ''); }
    else if (r.timedOut) { status = 'failed'; reply = `⌛ İş ${cfg.agent.timeoutMinutes} dakikada bitmedi, durdurdum.` + (out ? `\n\n${out}` : ''); }
    else if (r.code !== 0) { status = 'failed'; reply = `❌ Ajan hata verdi (çıkış ${r.code}).` + (out ? `\n\n${out}` : '') + (tail ? `\n\n${tail}` : ''); }
    rec.job = { ...rec.job, finishedAt: nowIso(), code: r.code, timedOut: r.timedOut };
    finish(file, rec, status, { reply: reply.slice(0, 8000) });
    log('telegram', `iş bitti: ${rec.id} → ${status}`);
    await send(rec.chatId, reply, { reply_parameters: { message_id: rec.messageId, allow_sending_without_reply: true } });
  }

  return { handleUpdate, pump, state: () => ({ queue: queue.length, current: current?.rec.id || null }), stop: () => { if (current) { current.cancelled = true; killTree(current.child); } } };
}

/** Ajan komutu: kabukta çalışır (Windows'ta .cmd için şart), istem stdin'den — mesaj komut satırına girmez. */
export function runAgent(agent, prompt, extraEnv = {}, job = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env, ...extraEnv };
    delete env.TELEGRAM_BOT_TOKEN; // ajanın bota ihtiyacı yok; cevabı stdout'tur
    const child = spawn(agent.command, { cwd: ROOT, shell: true, windowsHide: true, detached: process.platform !== 'win32', env, stdio: ['pipe', 'pipe', 'pipe'] });
    job.child = child;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const cap = (s, d) => (s.length > 200000 ? s : s + d);
    child.stdout.on('data', (d) => { stdout = cap(stdout, d.toString('utf8')); });
    child.stderr.on('data', (d) => { stderr = cap(stderr, d.toString('utf8')); });
    child.stdin.on('error', () => { /* ajan stdin'i okumadan kapandı */ });
    child.stdin.end(prompt);
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, (agent.timeoutMinutes || 15) * 60000);
    child.on('error', (e) => { stderr += `\n${e.message}`; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr, timedOut }); });
  });
}

/**
 * Yoklama döngüsü. `pairOnly`: yalnız `/pair` bekler (servis kapalıyken `sa telegram pair`), eşleşince ya da
 * `untilMs` dolunca döner. Ağ hatasında geri çekilir; 409 = aynı token'ı başka bir süreç/makine yokluyor.
 */
export async function serve({ pairOnly = false, untilMs = null } = {}) {
  const api = botApi();
  const me = await api.getMe();
  ensureDir(TG_RUNTIME);
  if (!pairOnly) {
    const other = serveRunning();
    if (other && other.pid !== process.pid) throw new Error(`bot zaten çalışıyor (pid ${other.pid})`);
    writeJson(SERVE_LOCK, { pid: process.pid, at: nowIso(), bot: me.username });
    await api.setMyCommands(COMMANDS).catch((e) => warn('telegram', `komut listesi: ${e.message}`));
  }
  log('telegram', `@${me.username} ${pairOnly ? 'eşleştirme bekliyor' : 'dinliyor'} (izinli: ${allowedUsers().size})`);
  let paired = null;
  const bot = createBot({ api, pairOnly, onPaired: (u) => { paired = u; } });
  let stopping = false;
  const stop = () => { stopping = true; bot.stop(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const state = readJson(STATE, { offset: 0 });
  let backoff = 2000;
  try {
    while (!stopping && !paired && !(untilMs && Date.now() > untilMs)) {
      let updates;
      try {
        updates = await api.getUpdates(state.offset, pairOnly ? 20 : 50);
        backoff = 2000;
      } catch (e) {
        const wait = e.retryAfter ? e.retryAfter * 1000 : e.code === 409 ? 60000 : backoff;
        (e.code === 409 ? error : warn)('telegram', `${e.message}${e.code === 409 ? ' — aynı bot başka yerde çalışıyor olabilir' : ''}; ${Math.round(wait / 1000)} sn bekleniyor`);
        await new Promise((r) => setTimeout(r, wait));
        backoff = Math.min(backoff * 2, 60000);
        continue;
      }
      for (const u of updates) {
        state.offset = u.update_id + 1;
        writeJson(STATE, state); // önce ilerlet: hatalı mesaj sonsuz döngü yapmasın
        try { await bot.handleUpdate(u); } catch (e) { error('telegram', `mesaj işlenemedi: ${e.message}`); }
      }
    }
  } finally {
    if (!pairOnly) { const l = readJson(SERVE_LOCK, null); if (l?.pid === process.pid) try { fs.unlinkSync(SERVE_LOCK); } catch { /* yok */ } }
  }
  return { bot: me.username, paired };
}

/** İzinli herkese (ya da verilen kimliğe) düz metin — Faz 2 bildirimleri ve elle deneme için. */
export async function sendToAllowed(text, { to } = {}) {
  const api = botApi();
  const ids = to ? [Number(to)] : [...allowedUsers()];
  if (!ids.length) throw new Error('izinli kullanıcı yok — önce: sa telegram pair');
  const sent = [];
  for (const id of ids) { for (const part of chunkText(text)) await api.sendMessage(id, part); sent.push(id); }
  return { sent };
}

export async function setup() {
  const api = botApi();
  const me = await api.getMe();
  await api.setMyCommands(COMMANDS);
  const cfg = telegramConfig();
  return { bot: `@${me.username}`, name: me.first_name, allowedUsers: allowedUsers().size, enabled: cfg.enabled, agent: cfg.agent.command ? 'tanımlı' : 'kapalı', running: serveRunning()?.pid || null };
}

export function status() {
  const recs = loadAll(dirs.telegram).items.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const cfg = telegramConfig();
  return {
    enabled: cfg.enabled, token: !!process.env.TELEGRAM_BOT_TOKEN, allowedUsers: allowedUsers().size,
    running: serveRunning(), pairing: readPairing() ? 'bekliyor' : null, state: readJson(STATE, null),
    recent: recs.slice(0, 10).map((r) => ({ id: r.id, status: r.status, from: r.from?.name, file: rel(r.__file) })),
  };
}
