// Küçük XML tarayıcı (SAX benzeri) — OOXML parçaları için. DTD / varlık tanımı (<!DOCTYPE, <!ENTITY)
// içeren belge REDDEDİLİR (XXE, "billion laughs"); yalnız 5 standart varlık ve &#..; çözülür.
// Ad alanı öneki atılır: <x:sheetData> → "sheetData". Hiçbir dış kaynak okunmaz.
export class XmlError extends Error {}

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export function decodeXml(s) {
  if (!s || s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return ENT[e] ?? m;
  });
}
/** OOXML dizelerindeki _xHHHH_ kaçışı (ör. _x000D_). */
export const decodeOoxml = (s) => s.replace(/_x([0-9a-f]{4})_/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

const local = (n) => { const i = n.indexOf(':'); return i < 0 ? n : n.slice(i + 1); };

function attrs(s) {
  const out = {};
  if (!s) return out;
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(s))) out[local(m[1])] = decodeXml(m[3] ?? m[4] ?? '');
  return out;
}

/**
 * Belgeyi baştan sona tarar. handlers: open(name, attrs, selfClosing), close(name), text(str).
 * @param {string} xml
 */
export function scanXml(xml, { open, close, text } = {}) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new XmlError('DTD içeren XML reddedildi');
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) { if (text) text(decodeXml(xml.slice(i))); break; }
    if (lt > i && text) text(decodeXml(xml.slice(i, lt)));
    if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    if (xml.startsWith('<![CDATA[', lt)) { const e = xml.indexOf(']]>', lt + 9); if (text) text(xml.slice(lt + 9, e < 0 ? n : e)); i = e < 0 ? n : e + 3; continue; }
    if (xml.startsWith('<?', lt)) { const e = xml.indexOf('?>', lt + 2); i = e < 0 ? n : e + 2; continue; }
    if (xml.startsWith('<!', lt)) throw new XmlError('beklenmeyen XML bildirimi');
    // Etiket sonu: tırnak içindeki ">" atlanır
    let j = lt + 1, q = null;
    for (; j < n; j++) {
      const c = xml[j];
      if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
    }
    const body = xml.slice(lt + 1, j);
    i = j + 1;
    if (body[0] === '/') { if (close) close(local(body.slice(1).trim())); continue; }
    const self = body.endsWith('/');
    const inner = self ? body.slice(0, -1) : body;
    const sp = inner.search(/\s/);
    const name = local(sp < 0 ? inner : inner.slice(0, sp));
    if (open) open(name, attrs(sp < 0 ? '' : inner.slice(sp)), self);
    if (self && close) close(name);
  }
}
