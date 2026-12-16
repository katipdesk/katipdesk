// Telegram Bot API istemcisi — bağımlılıksız (Node ≥18 yerleşik fetch).
// Token yalnız .env → TELEGRAM_BOT_TOKEN; hata iletilerinden silinir.
// TELEGRAM_API_BASE yalnız test içindir (sahte sunucu).
import { redact } from './core.mjs';

export class TelegramError extends Error {
  constructor(message, { code, retryAfter } = {}) { super(message); this.code = code; this.retryAfter = retryAfter; }
}

export function botApi({ token = process.env.TELEGRAM_BOT_TOKEN, base = process.env.TELEGRAM_API_BASE || 'https://api.telegram.org' } = {}) {
  if (!token) throw new TelegramError('TELEGRAM_BOT_TOKEN yok — .env dosyasına yazın (BotFather → /newbot)');
  const hide = (s) => redact(s, [token]);

  async function call(method, params = {}, { timeoutMs = 30000 } = {}) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(`${base}/bot${token}/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params), signal: ac.signal,
      });
    } catch (e) {
      const why = e.name === 'AbortError' ? 'zaman aşımı' : (e.cause?.code || e.message);
      throw new TelegramError(hide(`${method}: bağlantı hatası (${why})`), { code: 'NETWORK' });
    } finally { clearTimeout(timer); }
    const j = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
    if (!j.ok) throw new TelegramError(hide(`${method}: ${j.description || res.status}`), { code: j.error_code ?? res.status, retryAfter: j.parameters?.retry_after });
    return j.result;
  }

  return {
    call,
    getMe: () => call('getMe'),
    /** Uzun yoklama: Telegram en çok `timeout` sn bekletir; yalnız düz mesajlar istenir. */
    getUpdates: (offset, timeout = 50) => call('getUpdates', { offset, timeout, allowed_updates: ['message'] }, { timeoutMs: (timeout + 15) * 1000 }),
    sendMessage: (chatId, text, extra = {}) => call('sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true }, ...extra }),
    sendChatAction: (chatId, action = 'typing') => call('sendChatAction', { chat_id: chatId, action }),
    setMyCommands: (commands) => call('setMyCommands', { commands }),
  };
}
