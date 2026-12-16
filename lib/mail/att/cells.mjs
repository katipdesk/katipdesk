// Tablo önizlemesinin ortak parçaları: sınırlar, tarih biçimi tespiti, Excel seri günü → tarih.
export const SHEET_LIMITS = { maxSheets: 20, maxRows: 300, maxCols: 40 };

/** Excel'in yerleşik tarih/saat biçim kimlikleri. */
const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

export function isDateFormat(id, code) {
  if (BUILTIN_DATE.has(Number(id))) return true;
  if (!code) return false;
  const s = String(code)
    .replace(/"[^"]*"/g, '')            // tırnaklı metin
    .replace(/\\./g, '')                // kaçışlı karakter
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '') // [Red], [$-41F], [$TL] — [h] [mm] [ss] kalır
    .split(';')[0];
  return /[dmyhs]/i.test(s) && !/^general$/i.test(s.trim());
}

const DAY = 86400000;
/** 1900 sisteminde 1899-12-30 tabanı (Excel'in 1900 artık yıl hatası 60'tan sonrasını doğru verir). */
export function serialToDate(n, date1904 = false) {
  if (!Number.isFinite(n) || n < 0 || n > 2958465) return n;
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const ms = Math.round((base + n * DAY) / 1000) * 1000;
  const d = new Date(ms).toISOString();
  const day = d.slice(0, 10), time = d.slice(11, 16);
  if (n < 1) return time;
  return Math.abs(n - Math.round(n)) < 1e-9 ? day : `${day} ${time}`;
}
