// Spam / toplu posta / tehlikeli içerik filtresi. Çekim sırasında, mail diske yazılmadan ÖNCE
// çalışır: elenen mail hiçbir yere kaydedilmez (gövde yok, ek yok). Yalnız kısa bir satır
// .runtime/mail/<hesap>/skipped.jsonl dosyasına (git dışı) düşer — "ne elendi" görülebilsin diye.
//
// Karar sırası (ilk eşleşen kazanır):
//   1. danger  — sunucu antivirüs/tarayıcı başlığı "infected / virus / dangerous" diyor
//   1b. ok     — gönderen yerel listede "spam değil" (data/settings/spam-list.json → allow);
//                sunucunun spam kararını, kara listeyi ve bülten filtresini geçersiz kılar, tehlikeyi değil
//   2. spam    — sunucunun KARARI (X-Spam-Flag: YES, X-Spam-Status: Yes, X-MailScanner-SpamCheck: spam)
//                ya da konu işareti (***SPAM***, {Spam?}, [SPAM]). {Disarmed} spam DEĞİLDİR (MailScanner
//                yalnız HTML'i etkisizleştirdiğini söyler); gövde zaten düz metin saklanır. Ham puan (X-Spam-Score)
//                yalnız karar başlığı hiç yoksa kullanılır: birimi sunucuya göre değişir (cPanel/Exim
//                puanı 10 katı yazar: 55 = 5.5), karar varken puana bakmak gerçek maili eler.
//   3. blocked — yerel liste "spam" (spam-list.json → block) ya da config/mail.json →
//                spam.blockFrom / spam.blockSubjects (alt dize kalıpları)
//   4. bulk    — List-Unsubscribe / List-Id — bülten; bilinen kişi/firma alan adından geliyorsa ELENMEZ
//                (müşterinin kampanya maili de olabilir). "Precedence: bulk" kullanılmaz: otomatik
//                cevaplar (izin, auto-reply) ve bazı servis mailleri de onu taşır.
//   5. ok
// spam / blocked / danger elenen mail sunucuda spam klasörüne taşınır (fetch.mjs, spam.moveToJunk).
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME } from '../paths.mjs';
import { ensureDir, nowIso } from '../store.mjs';
import { listMatch } from './spamlist.mjs';
import { officeDanger } from './att/inspect.mjs';

export const SPAM_DEFAULTS = {
  useServerFlags: true,
  scoreThreshold: 5,
  subjectMarkers: ['***SPAM***', '{Spam?}', '[SPAM]'], // {Disarmed} yok: spam kararı değil, "HTML etkisizleştirildi" bilgisi (2026-10-26)
  skipBulk: true,
  blockFrom: [],
  blockSubjects: [],
  moveToJunk: true, // spam/blocked/danger → sunucuda spam klasörüne (\\Junk) taşı
  junkMailbox: null, // boş = sunucunun \\Junk kutusu; elle: "INBOX.spam"
  scanJunk: 300, // spam klasöründe indekslenen en yeni mail sayısı (yalnız başlık)
};

/** mailparser headerLines → aynı başlığın bütün değerleri (ham satırdan, ad kısmı atılmış). */
function headerValues(parsed, name) {
  const key = name.toLowerCase();
  const out = [];
  for (const h of parsed.headerLines || []) {
    if (h.key !== key) continue;
    const i = h.line.indexOf(':');
    out.push((i >= 0 ? h.line.slice(i + 1) : h.line).replace(/\r?\n\s+/g, ' ').trim());
  }
  return out;
}
const hasHeader = (parsed, name) => headerValues(parsed, name).length > 0;
const headerText = (parsed, prefix) =>
  (parsed.headerLines || []).filter((h) => h.key.startsWith(prefix.toLowerCase())).map((h) => h.line).join('\n');

/** @returns {{ verdict: 'ok'|'danger'|'spam'|'blocked'|'bulk', reason: string }} */
export function classifyMail(parsed, { from, subject, cfg, isKnownSender }) {
  const sp = { ...SPAM_DEFAULTS, ...(cfg.spam || {}) };
  const list = cfg.spamList || { block: [], allow: [] };
  const subj = String(subject || '');
  const lowFrom = `${from?.name || ''} <${from?.address || ''}>`.toLowerCase();

  // 1. tehlike — sunucunun antivirüs / içerik tarayıcısı
  if (sp.useServerFlags) {
    const scan = [headerText(parsed, 'x-mailscanner'), headerText(parsed, 'x-virus'), headerText(parsed, 'x-amavis'), headerText(parsed, 'x-quarantine')].join('\n');
    if (/\b(infected|virus found|dangerous|malware|quarantined)\b/i.test(scan) && !/not infected|no virus|clean/i.test(scan))
      return { verdict: 'danger', reason: 'sunucu antivirüs başlığı' };
  }

  // 1b. yerel "spam değil" listesi
  const allowed = listMatch(list.allow, from?.address);
  if (allowed) return { verdict: 'ok', reason: `spam değil listesi "${allowed.match}"` };

  // 2. spam — sunucunun kararı; karar başlığı varsa ham puana bakılmaz
  if (sp.useServerFlags) {
    const flag = headerValues(parsed, 'x-spam-flag');
    const status = headerValues(parsed, 'x-spam-status');
    const msCheck = headerValues(parsed, 'x-mailscanner-spamcheck');
    if (flag.some((v) => /^yes\b/i.test(v))) return { verdict: 'spam', reason: 'X-Spam-Flag: YES' };
    if (status.some((v) => /^yes\b/i.test(v))) return { verdict: 'spam', reason: 'X-Spam-Status: Yes' };
    if (msCheck.some((v) => /\bspam\b/i.test(v) && !/not spam/i.test(v))) return { verdict: 'spam', reason: 'X-MailScanner-SpamCheck' };
    const decided = flag.length || status.length || msCheck.length;
    if (!decided && sp.scoreThreshold > 0) {
      for (const v of headerValues(parsed, 'x-spam-score')) {
        const n = parseFloat(v);
        if (Number.isFinite(n) && n >= sp.scoreThreshold) return { verdict: 'spam', reason: `X-Spam-Score ${n} ≥ ${sp.scoreThreshold} (karar başlığı yok)` };
      }
      // MailScanner puanı: puan başına bir "s" harfi
      for (const v of headerValues(parsed, 'x-mailscanner-spamscore'))
        if ((v.match(/s/gi) || []).length >= sp.scoreThreshold) return { verdict: 'spam', reason: `X-MailScanner-SpamScore ${v.length} (karar başlığı yok)` };
    }
  }
  // 2b. spam — konu işareti (sunucu konuya yazar; {Disarmed} = MailScanner tehlikeli HTML'i etkisizleştirdi)
  for (const m of sp.subjectMarkers || []) {
    if (m && subj.toLowerCase().includes(String(m).toLowerCase())) return { verdict: 'spam', reason: `konu işareti ${m}` };
  }

  // 3. yerel kara liste
  const blocked = listMatch(list.block, from?.address);
  if (blocked) return { verdict: 'blocked', reason: `spam listesi "${blocked.match}"` };
  for (const p of sp.blockFrom || []) if (p && lowFrom.includes(String(p).toLowerCase())) return { verdict: 'blocked', reason: `blockFrom "${p}"` };
  for (const p of sp.blockSubjects || []) if (p && subj.toLowerCase().includes(String(p).toLowerCase())) return { verdict: 'blocked', reason: `blockSubjects "${p}"` };

  // 4. toplu posta / bülten — bilinen gönderen hariç
  if (sp.skipBulk && !isKnownSender) {
    if (hasHeader(parsed, 'list-unsubscribe')) return { verdict: 'bulk', reason: 'List-Unsubscribe başlığı' };
    if (hasHeader(parsed, 'list-id')) return { verdict: 'bulk', reason: 'List-Id başlığı' };
  }

  return { verdict: 'ok', reason: '' };
}

// ---- ekler: dosya türü doğrulaması ------------------------------------------------------

/** Çalıştırılabilir / betik — uzantısı ne olursa olsun bu içerik türleri kaydedilmez. */
const EXEC_TYPES = /^(application\/(x-msdownload|x-msdos-program|x-dosexec|vnd\.microsoft\.portable-executable|x-executable|x-sh|x-shellscript|x-bat|x-msi|x-ms-shortcut|x-ms-installer|java-archive|x-java-archive|javascript|ecmascript|hta|x-vbs|vnd\.ms-htmlhelp|x-iso9660-image|x-apple-diskimage)|text\/(javascript|vbscript|x-sh))$/i;
/** Ad içinde (son uzantı olmasa bile) geçen tehlikeli uzantı: "fatura.exe.pdf", "teklif.pdf.scr". */
const EXEC_EXT = /\.(exe|scr|pif|com|bat|cmd|msi|msp|js|jse|vbs|vbe|wsf|wsh|hta|ps1|psm1|lnk|jar|reg|cpl|dll|iso|img|vhd|dmg|app|sh)(\.|$)/i;
/** Uzantı → beklenen sihirli bayt(lar). Eşleşmezse ek "kılık değiştirmiş" sayılır. */
const MAGIC = {
  pdf: [[0x25, 0x50, 0x44, 0x46]],                       // %PDF
  png: [[0x89, 0x50, 0x4e, 0x47]],                       // .PNG
  jpg: [[0xff, 0xd8, 0xff]], jpeg: [[0xff, 0xd8, 0xff]],
  gif: [[0x47, 0x49, 0x46, 0x38]],
  docx: [[0x50, 0x4b, 0x03, 0x04]], xlsx: [[0x50, 0x4b, 0x03, 0x04]], pptx: [[0x50, 0x4b, 0x03, 0x04]], zip: [[0x50, 0x4b, 0x03, 0x04]],
  doc: [[0xd0, 0xcf, 0x11, 0xe0]], xls: [[0xd0, 0xcf, 0x11, 0xe0]], ppt: [[0xd0, 0xcf, 0x11, 0xe0]],
};

/** @returns {string|null} atlama nedeni; null = güvenli görünüyor. Office eklerinde içerik de açılıp denetlenir (bellekte). */
export function attachmentDanger(name, ext, contentType, content) {
  if (EXEC_TYPES.test(String(contentType || ''))) return `tehlikeli içerik türü (${contentType})`;
  if (EXEC_EXT.test(String(name || ''))) return 'çalıştırılabilir uzantı';
  const sigs = MAGIC[ext];
  if (sigs && content && content.length >= 4 && !sigs.some((s) => s.every((b, i) => content[i] === b))) return `dosya imzası .${ext} ile uyuşmuyor`;
  // Office içi: makro (VBA / XLM), ActiveX, OLE paketi, DDE, dış şablon — att/inspect.mjs
  return officeDanger(ext, content);
}

// ---- elenenlerin kaydı (git dışı) -----------------------------------------------------

export const skippedLogPath = (accountId) => path.join(RUNTIME, 'mail', accountId, 'skipped.jsonl');
const ROTATE_BYTES = 1024 * 1024;

export function logSkipped(accountId, entry) {
  try {
    const file = skippedLogPath(accountId);
    ensureDir(path.dirname(file));
    if (fs.existsSync(file) && fs.statSync(file).size > ROTATE_BYTES) fs.renameSync(file, `${file}.1`);
    fs.appendFileSync(file, JSON.stringify({ at: nowIso(), ...entry }) + '\n');
  } catch { /* kayıt tutulamazsa çekim durmaz */ }
}

/** Aktif dosya + döndürülmüş `.1` (eski → yeni sırada): taşınmayı bekleyen kayıt döndürmeyle kaybolmasın. */
const skippedFiles = (accountId) => [`${skippedLogPath(accountId)}.1`, skippedLogPath(accountId)].filter((f) => fs.existsSync(f));

/** Son elenenler, yeni → eski. */
export function listSkipped(accountId, limit = 50) {
  const lines = skippedFiles(accountId).flatMap((f) => fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean));
  return lines.reverse().slice(0, limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/** Kayıtları yerinde günceller (taşındı / bulunamadı işareti). fn(entry) → yeni entry ya da aynısı. */
export function rewriteSkipped(accountId, fn) {
  let n = 0;
  for (const file of skippedFiles(accountId)) {
    let k = 0;
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => {
      let e; try { e = JSON.parse(l); } catch { return l; }
      const next = fn(e);
      if (next && next !== e) { k++; return JSON.stringify(next); }
      return l;
    });
    if (k) { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, lines.join('\n') + '\n'); fs.renameSync(tmp, file); n += k; }
  }
  return n;
}

/** IMAP'ten gelen ham başlık bloğu → mailparser'ın headerLines biçimi ({ key, line }); classifyMail için. */
export function headerLinesFromRaw(buf) {
  const out = [];
  for (const raw of String(buf || '').replace(/\r\n/g, '\n').split('\n')) {
    if (/^[ \t]/.test(raw) && out.length) { out[out.length - 1].line += '\n' + raw; continue; }
    const i = raw.indexOf(':');
    if (i > 0) out.push({ key: raw.slice(0, i).trim().toLowerCase(), line: raw });
  }
  return out;
}
