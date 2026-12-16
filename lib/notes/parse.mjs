// Apple Notes müşteri notu ayrıştırıcı (saf — test/notes.test.mjs). Biçim (kullanıcının notları):
//   [Firma]                       ← başlık (köşeli parantez isteğe bağlı)
//   [Aktiviteler]
//   [26.03.2026 10:30 - Ziyaret]  ← aktivite başlığı (saat isteğe bağlı), altında checklist maddeleri (girinti = alt madde)
//   [Notlar]
//   Sözleşme Tarihi : 05.04.2022 · [Bakım Anlaşması] : 01.09.2025 · kişi satırları …
// Checklist maddesinin işaretli olup olmadığı Notes otomasyonunda yoktur (HTML'de iz yok) — bilinmez.

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m]).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const clean = (s) => decode(s).replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim();

/** HTML gövdeyi sıralı bloklara çevirir: { kind: 'line', text } | { kind: 'item', depth, text }. */
export function htmlBlocks(html) {
  const out = [];
  let depth = 0;
  let buf = '';
  let item = null; // açık <li>
  const flush = () => {
    const t = clean(buf);
    buf = '';
    if (item) { if (t) item.text = item.text ? `${item.text} ${t}` : t; return; }
    if (t) out.push({ kind: 'line', text: t });
  };
  for (const tok of String(html || '').split(/(<[^>]+>)/)) {
    if (!tok) continue;
    if (tok[0] !== '<') { buf += tok; continue; }
    const tag = tok.match(/^<\/?([a-z0-9]+)/i)?.[1]?.toLowerCase();
    const close = tok[1] === '/';
    if (tag === 'ul' || tag === 'ol') { flush(); if (item && !close) { out.push(item); item = null; } depth += close ? -1 : 1; if (depth < 0) depth = 0; continue; }
    if (tag === 'li') {
      if (!close) { flush(); if (item) out.push(item); item = { kind: 'item', depth: Math.max(0, depth - 1), text: '' }; }
      else { flush(); if (item) out.push(item); item = null; }
      continue;
    }
    if (tag === 'br') { if (item) buf += ' '; else flush(); continue; }
    if (['div', 'p', 'h1', 'h2', 'h3', 'h4', 'tr', 'table'].includes(tag)) { if (!item) flush(); else buf += ' '; continue; }
    // satır içi etiketler (b, i, span, a, font…) yok sayılır
  }
  flush();
  if (item) out.push(item);
  return out.filter((b) => b.kind === 'line' || b.text);
}

const HEADER = /^\[(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2})[:.](\d{2}))?\s*-\s*([^\]]+)\]\s*(.*)$/;
const pad = (n) => String(n).padStart(2, '0');
/** 'GG.AA.YYYY' → 'YYYY-AA-GG' (geçersizse null). */
export function trDate(s) {
  const m = String(s || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** Notes'taki tür yazısı → aktivite { type, status, subjectHint }. */
export function mapType(raw) {
  const t = String(raw || '').trim();
  const f = t.toLocaleLowerCase('tr');
  const cancelled = /iptal/.test(f);
  if (/^ziyaret/.test(f)) return { type: 'visit', status: cancelled ? 'cancelled' : 'done', subjectHint: null };
  if (/^telefon/.test(f)) return { type: 'call', status: cancelled ? 'cancelled' : 'done', subjectHint: null };
  if (/^(yazışma|e-?posta|mail)/.test(f)) return { type: 'email', status: 'done', subjectHint: null };
  if (/^online/.test(f)) return { type: 'meeting', status: cancelled ? 'cancelled' : 'done', subjectHint: 'Online', location: 'Online' };
  if (/toplant|görüşme|sunum|demo/.test(f)) return { type: 'meeting', status: cancelled ? 'cancelled' : 'done', subjectHint: t };
  if (/fuar/.test(f)) return { type: 'fair', status: 'done', subjectHint: t };
  return { type: 'note', status: 'done', subjectHint: t };
}

/** Düz madde listesini girintiye göre ağaca çevirir: [{ text, children }]. */
export function itemTree(items) {
  const roots = [];
  const stack = [];
  for (const it of items) {
    const node = { text: it.text, depth: it.depth, children: [] };
    while (stack.length && stack[stack.length - 1].depth >= node.depth) stack.pop();
    (stack.length ? stack[stack.length - 1].children : roots).push(node);
    stack.push(node);
  }
  const strip = (n) => ({ text: n.text, children: n.children.map(strip) });
  return roots.map(strip);
}

/** Ağacı düz metne: "• madde" / "  – alt madde". */
export function treeText(tree, level = 0) {
  const lines = (t, l) => t.flatMap((n) => [`${'  '.repeat(l)}${l ? '–' : '•'} ${n.text}`, ...lines(n.children, l + 1)]);
  return lines(tree, level).join('\n');
}

/**
 * Bir notu yapıya çevirir.
 * Dönüş: { name, activities: [{ date, time, rawType, type, status, location, extra, items (ağaç), lines }], notes (metin), maintenance (YYYY-AA-GG|null), header }
 */
export function parseNote({ name, body }) {
  const blocks = htmlBlocks(body);
  const title = String(name || blocks[0]?.text || '').trim();
  const company = title.replace(/^\[(.*)\]$/, '$1').trim();
  const acts = [];
  const notesLines = [];
  let section = 'head';
  let cur = null;
  let curItems = [];
  const close = () => { if (cur) { cur.items = itemTree(curItems); acts.push(cur); } cur = null; curItems = []; };
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const text = b.text;
    if (i === 0 && b.kind === 'line' && (text === title || text.replace(/^\[(.*)\]$/, '$1') === company)) continue;
    if (b.kind === 'line' && /^#\S+$/.test(text)) continue; // etiket satırı
    if (b.kind === 'line' && /^\[aktiviteler\]$/i.test(text)) { close(); section = 'acts'; continue; }
    if (b.kind === 'line' && /^\[notlar\]$/i.test(text)) { close(); section = 'notes'; continue; }
    const h = b.kind === 'line' ? text.match(HEADER) : null;
    if (h) {
      close();
      const date = trDate(`${h[1]}.${h[2]}.${h[3]}`);
      const m = mapType(h[6]);
      cur = { date, time: h[4] ? `${pad(h[4])}:${h[5]}` : null, rawType: h[6].trim(), ...m, extra: h[7] || '', lines: [] };
      section = 'acts';
      continue;
    }
    if (cur && section === 'acts') { if (b.kind === 'item') curItems.push(b); else cur.lines.push(text); continue; }
    notesLines.push(b.kind === 'item' ? `${'  '.repeat(b.depth)}• ${text}` : text);
  }
  close();
  const notes = notesLines.join('\n').trim();
  const mm = notes.match(/\[?Bakım Anlaşması\]?\s*:?\s*(\d{1,2}\.\d{1,2}\.\d{4})/i);
  return { name: title, company, activities: acts.filter((a) => a.date), notes, maintenance: mm ? trDate(mm[1]) : null };
}
