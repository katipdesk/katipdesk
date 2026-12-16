// Ek içeriğinin derin denetimi — çekimde (filter.mjs → attachmentDanger) ve `sa mail attcheck`'te.
// Office: makro (VBA), Excel 4.0 (XLM) makro sayfası, ActiveX, OLE paketi, DDE, dış şablon → tehlike.
// PDF: etkin içerik işaretleri yalnız UYARI içindir (önizleme görüntüleyicisi bunları çalıştırmaz).
import { openZip } from './zip.mjs';
import { isCfb, openCfb } from './cfb.mjs';
import { ooxmlDanger } from './ooxml.mjs';
import { xlsMacroSheets } from './xls.mjs';

/** Zip tabanlı Office uzantıları (makro etkin olanlar zaten uzantı listesinde yok, yine de denetlenir). */
export const OOXML_EXT = new Set(['docx', 'xlsx', 'pptx', 'docm', 'xlsm', 'pptm', 'dotx', 'xltx', 'potx', 'dotm', 'xltm', 'xlam', 'ppsx', 'ppsm']);
const isZip = (b) => b && b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** @returns {string|null} kaydetmeme nedeni */
export function officeDanger(ext, buf) {
  if (!Buffer.isBuffer(buf)) return null;
  try {
    if (isCfb(buf)) {
      const c = openCfb(buf);
      const names = c.entries.map((e) => e.name.toLowerCase());
      if (names.some((n) => n === '_vba_project_cur' || n === '_vba_project' || n === 'macros' || n === 'vba')) return 'makro (VBA) içeriyor';
      if (names.some((n) => n.includes('ole10native'))) return 'paketlenmiş gömülü dosya (OLE Package)';
      if (names.includes('encryptedpackage')) return 'şifreli Office belgesi — içi denetlenemiyor';
      if (names.includes('workbook')) {
        const xlm = xlsMacroSheets(buf);
        if (xlm.length) return `Excel 4.0 (XLM) makro sayfası içeriyor (${xlm.slice(0, 3).join(', ')})`;
      }
      return null;
    }
    if (isZip(buf) && OOXML_EXT.has(ext)) return ooxmlDanger(openZip(buf));
  } catch (e) {
    return `Office dosyası denetlenemedi (${String(e.message || e).slice(0, 80)})`;
  }
  return null;
}

// ---- PDF ön taraması ------------------------------------------------------------------------

const PDF_MARKS = [
  [/^(JavaScript|JS)$/, 'JavaScript içeriyor — çalıştırılmaz'],
  [/^(OpenAction|AA)$/, 'Açılışta / olayda otomatik eylem tanımlı — çalıştırılmaz'],
  [/^Launch$/, 'Dış program başlatma komutu — çalıştırılmaz'],
  [/^(EmbeddedFile|EmbeddedFiles|FileAttachment)$/, 'Gömülü dosya içeriyor — çıkarılmaz'],
  [/^XFA$/, 'XFA formu — gösterilmez'],
  [/^RichMedia$/, 'Gömülü medya — gösterilmez'],
  [/^(SubmitForm|ImportData|GoToR|GoToE)$/, 'Dış belgeye / sunucuya eylem — çalıştırılmaz'],
];

/** @returns {{ warn: string[], info: string[] }} */
export function pdfFlags(buf) {
  const s = buf.toString('latin1');
  const found = new Set();
  // PDF adları #xx ile gizlenebilir (/J#61vaScript) — adı çözüp karşılaştır
  const re = /\/([A-Za-z0-9#_.]{1,40})(?=[\s()<>[\]{}/%]|$)/g;
  let m;
  while ((m = re.exec(s))) {
    const name = m[1].includes('#') ? m[1].replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) : m[1];
    for (const [rx, msg] of PDF_MARKS) if (rx.test(name)) found.add(msg);
    if (name === 'Encrypt') found.add('__enc');
    if (name === 'ObjStm') found.add('__objstm');
  }
  const info = [];
  if (found.delete('__enc')) info.push('Şifreli PDF — ön tarama eksik olabilir');
  if (found.delete('__objstm')) info.push('Sıkıştırılmış nesne akışı var — ön tarama yalnız açık nesnelerde');
  return { warn: [...found], info };
}
