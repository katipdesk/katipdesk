# Mail eki: derin denetim ve önizleme

> Eki hiçbir zaman çalıştırmadan ya da işletim sisteminin uygulamasıyla açmadan denetler; cockpit'te güvenle gösterir.

| Alan | Değer |
|---|---|
| Kapsam | çekimde ek denetimi (`attachmentDanger` → `officeDanger`) · `sa mail attcheck [--fix]` · cockpit'te **Önizle** (`GET /api/mail/att`, `/api/mail/att/raw`, `/viewer/*`, `/vendor/pdfjs/*`) |
| Kod | `lib/mail/att/zip.mjs` · `cfb.mjs` · `xml.mjs` · `ooxml.mjs` · `xls.mjs` · `cells.mjs` · `inspect.mjs` · `preview.mjs` · `check.mjs` · `lib/cockpit/server.mjs` (uçlar) · `cockpit/index.html` (görüntüleyici) · `cockpit/viewer/` · `cockpit/vendor/pdfjs/` |
| Veri | okur: `data/mail/<hesap>/**/att/**` (git dışı) · `attcheck --fix` yazar: mail kaydındaki `attachments[]` |
| Konfigürasyon | — (sınırlar kodda: `ZIP_LIMITS`, `SHEET_LIMITS`, `DOC_LIMITS`, `TEXT_MAX`, PDF `MAX_PAGES`) |
| Durum | 🟢 Aktif — gerçek arşivle doğrulandı (2026-10-26): `attcheck` 59 ek / 0 tehlike; 43 PDF'in 43'ü çizildi (66 sayfa), 11 xlsx + 3 xls hatasız |
| Güncelleme | 2026-10-26 |

## 1. Amaç

Mail eklerinin asıl riski dosyanın kendisi değil, onu açan programdır: Word/Excel makrosu (VBA),
Excel 4.0 (XLM) makro sayfası, ActiveX, Office belgesine paketlenmiş `.exe` (OLE Package), DDE alanı,
uzaktan şablon, PDF içindeki JavaScript / otomatik eylem / dış program başlatma. Bu bileşen iki iş yapar:

1. **Çekimde derin denetim:** Office ekinin içi bellekte açılır, etkin içerik varsa ek diske hiç yazılmaz.
2. **Güvenli önizleme:** kullanıcı eki Finder'dan Acrobat/Excel/Word ile açmak yerine cockpit'te görür.
   Office ve metin sunucuda kod çalıştırmayan okuyucuyla **tabloya/metne** indirgenir (sayfa yalnız
   `textContent` basar); görsel `<img>`; PDF köksüz sandbox iframe içinde pdf.js ile **piksele** çizilir.

Okuyucular kendi yazdığımız, bağımlılıksız ve **salt okunur** ayrıştırıcılardır: hiçbir akış yorumlanmaz,
formül hesaplanmaz, dış kaynak okunmaz. Ajan için kural değişmez: ajan eki açmaz (AGENTS.md).

## 2. Mimari ve veri akışı

```
çekim (fetch.mjs → storeMessage)
  └▶ attachmentDanger(ad, uzantı, tür, içerik)          lib/mail/filter.mjs
       1. çalıştırılabilir içerik türü / ad içinde tehlikeli uzantı / imza ≠ uzantı
       2. officeDanger(uzantı, içerik)                   lib/mail/att/inspect.mjs
            OLE (D0 CF 11 E0) ─▶ cfb.mjs: dizin adları (VBA, Ole10Native, EncryptedPackage)
                                └▶ xls.mjs: BOUNDSHEET türü = makro sayfası (XLM)
            ZIP + Office uzantısı ─▶ zip.mjs ─▶ ooxml.mjs: vbaProject.bin, macrosheets/, activeX/,
                                macroEnabled türü, dış attachedTemplate/oleObject/subDocument/frame,
                                embeddings/*.bin içinde OLE paketi, Word DDE/DDEAUTO alanı, Excel ddeLink
  tehlike → ek kaydedilmez, kayıtta path: null + skipped: "<neden>"

cockpit (yalnız sunucu kipi) — mail çekmecesi → "Önizle"
  GET /api/mail/att?mail=<id>&i=<sıra>   sunucu mail kaydını yeniden okur, yolu kayıttan alır (istemciden değil)
    └▶ preview.mjs: attachmentFile (yalnız data/mail/**/att/**, realpath) → attachmentDanger yeniden
       → txt/csv: metin (UTF-8 / UTF-16 BOM / Windows-1254) · xlsx/xls/csv: {sheets} · docx: {blocks}
       → pdf: {flags} (ön tarama) · png/jpg: {contentType}
  sayfa: #viewer katmanı — tablo/metin textContent ile; görsel <img src=/api/mail/att/raw>
  PDF:   sayfa fetch(/api/mail/att/raw) ──ArrayBuffer──postMessage──▶ <iframe sandbox="allow-scripts"
         src=/viewer/pdf.html>  (köken: null; CSP: betik yalnız viewer/ + vendor/pdfjs/, ağ ve yazı tipi
         yalnız vendor/pdfjs/, worker/form/popup/modal/üst gezinme yok, eval yok)
         └▶ pdf.js (pdf.min.mjs + pdf.worker.min.mjs aynı iş parçacığında) → canvas, görünür olunca

sa mail attcheck [--fix]                                  lib/mail/att/check.mjs
  kayıtlı her eki bugünkü kurallarla yeniden tarar; --fix: yerel kopya silinir, kayda skipped yazılır
```

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `att/zip.mjs` | Salt okunur ZIP (`node:zlib`) | Diske açmaz; giriş ≤ 5000, giriş başına ≤ 32 MB, toplam ≤ 128 MB, oran ≤ 200 (1 MB üstü); şifreli giriş, zip64, çok parçalı reddedilir |
| `att/cfb.mjs` | OLE2 / CFB okuyucu ([MS-CFB]) | Dizin ağacı, FAT/DIFAT, mini akış; her zincir adımı sayılır (döngülü dosya) |
| `att/xml.mjs` | SAX benzeri XML tarayıcı | `<!DOCTYPE` / `<!ENTITY` → red (XXE, billion laughs); yalnız 5 standart varlık + `&#..;` |
| `att/ooxml.mjs` | `ooxmlDanger` · `readXlsx` · `readDocx` | xlsx: paylaşılan dize, stil → tarih, kayıtlı formül değeri, sayfadaki görsel/şekil bildirimi; docx: paragraf + tablo |
| `att/xls.mjs` | `xlsMacroSheets` · `readXls` (BIFF8) | SST + CONTINUE, LABELSST/LABEL/NUMBER/RK/MULRK/FORMULA+STRING/BOOLERR; FILEPASS = şifreli; Excel 5/95 desteklenmez |
| `att/cells.mjs` | Tablo sınırları, tarih biçimi, seri gün → tarih | `SHEET_LIMITS` 20 sayfa × 300 satır × 40 sütun |
| `att/inspect.mjs` | `officeDanger` · `pdfFlags` | PDF işaretleri (`#xx` gizlemesi çözülür) yalnız uyarıdır; çekimde PDF elenmez |
| `att/preview.mjs` | `attachmentFile` · `previewAttachment` · `rawAttachment` · `parseCsv` · `decodeText` | Ham bayt yalnız PDF/PNG/JPEG, tür uzantı + doğrulanmış imzadan (mailin söylediği tür kullanılmaz) |
| `att/check.mjs` | `sa mail attcheck` | — |
| `lib/cockpit/server.mjs` | Önizleme uçları, `viewerCsp`, `staticPublic` | Önizleme uçları her uç gibi `Host` + `Sec-Fetch-Site` denetiminden geçer |
| `cockpit/index.html` | `attRow` · `openViewer` · `sheetView` · `showPdf` | Görüntüleyici `#viewer` çekmeceden ayrı katmandır: SSE ile veri yenilense de kapanmaz; Esc kapatır |
| `cockpit/viewer/pdf.html` · `pdf-viewer.mjs` | Köksüz iframe'deki PDF çizici | En fazla 100 sayfa; `useWasm: false`, `enableXfa: false`, `isImageDecoderSupported: false`; annotation görünümü canvas'a çizilir, etkileşim yok |
| `cockpit/vendor/pdfjs/` | Gömülü pdf.js 6.4.299 | Sürüm, bütünlük özeti ve güncelleme adımı: `VERSION.md` |

## 4. Uçlar ve veri sözleşmesi

| Uç | Döner |
|---|---|
| `GET /api/mail/att?mail=<id>&i=<n>` | `{ ok: true, kind: pdf\|image\|text\|sheets\|doc, filename, size, flags: { warn[], info[] }, … }` — `sheets[]`: `{ name, hidden, rows: (string\|number\|boolean\|null)[][], totalRows, totalCols, truncated }`; `blocks[]`: `{ p }` ya da `{ table: string[][] }`; `text`, `truncated`; hata: `{ ok: false, error }` + 400/403/404/415/422 |
| `GET /api/mail/att/raw?mail=<id>&i=<n>` | Yalnız PDF/PNG/JPEG baytı; `Sec-Fetch-Dest` `empty`/`image` değilse 403 (adres çubuğundan ya da iframe/embed ile açılıp tarayıcının kendi PDF görüntüleyicisine düşmesin). Başlıklar: sabit `Content-Type`, `nosniff`, `Content-Disposition: attachment`, `CSP: default-src 'none'; sandbox`, `CORP: same-origin`, `no-store` |
| `GET /viewer/*` · `/vendor/pdfjs/*` | Statik kod (veri yok); köksüz iframe'den yüklendiği için `Access-Control-Allow-Origin: *` ve `Sec-Fetch-Site` denetimi dışında. `pdf.html` sıkı CSP + `frame-ancestors` yalnız cockpit kökeni |

İframe ↔ sayfa mesajları: iframe → `{type: ready|status|page|pageError|error|close}`; sayfa → `{type: 'pdf', data: ArrayBuffer}`
(bir kez). Sayfa yalnız kendi iframe'inin (`e.source`) mesajını kabul eder ve içeriğini sayfaya basmaz.

`sa mail attcheck [--fix] [--account <id>]` → `{ scanned, found: [{ mail, index, filename, reason, fixed }], fixed }`.
`--fix` ekin yerel kopyasını siler ve kaydı `{ …, path: null, skipped: "<neden> (attcheck YYYY-MM-DD)" }` yapar;
sunucudaki asıl mail durur. Varsayılan yalnız raporlar.

Çekimde yeni `skipped` nedenleri: `makro (VBA) içeriyor` · `Excel 4.0 (XLM) makro sayfası içeriyor (…)` ·
`ActiveX denetimi içeriyor` · `makro etkin belge türü` · `paketlenmiş gömülü dosya (OLE Package)` ·
`gömülü nesnede makro` · `dış attachedTemplate|oleObject|subDocument|frame bağlantısı` · `DDE alanı` ·
`DDE bağlantısı` · `şifreli Office belgesi — içi denetlenemiyor` · `Office dosyası denetlenemedi (…)`.

Önizlenen türler: `pdf`, `png`, `jpg`/`jpeg`, `txt`, `csv`, `xlsx`, `xls`, `docx`. `doc` (eski Word) önizlenmez.

## 5. Konfigürasyon

_Yok._ Denetim kapatılamaz; sınırlar kod sabitidir (yükseltmek bilinçli bir kod değişikliğidir).
Önizleme yalnız sunucu kipinde (`sa cockpit serve`, VS Code eklentisi bunu açar); `file://` kipinde düğme
sunucu adresini gösterir.

## 6. Tuzaklar ve alınmış kararlar

- **Karar (kullanıcı, 2026-10-26): ek hiçbir zaman işletim sisteminin uygulamasıyla açılmaz.** Önizleme ya
  sunucunun çıkardığı metin/tablodur ya da tarayıcıda pikseldir. "İndir" / "Finder'da göster" düğmesi yoktur.
- **Karar (kullanıcı, 2026-10-26): Office içi çekimde denetlenir, açılamayan Office dosyası kaydedilmez.**
  Denetlenemeyen dosya güvenli sayılamaz; parolalı ek antivirüsten kaçmanın bilinen yoludur. Bedel: gerçekten
  bozuk bir müşteri dosyası arşive inmez — mail sunucuda durur, gönderenden yenisi istenir.
- **Karar (kullanıcı, 2026-10-26): PDF için gömülü pdf.js** (depo geneli kayıt [decisions.md](../../../docs/decisions.md)).
  6.x'te `eval` yolu yoktur; PDF JavaScript'ini çalıştıran `pdf.sandbox` ve form/annotation katmanı (`web/`)
  alınmadı. **Reddedilen:** tarayıcının kendi PDF görüntüleyicisi (sandbox iframe'de çalışmaz, script
  denetimi bizde değil), sunucuda `pdftoppm`/`mutool` (C ayrıştırıcı, CVE geçmişi, işletim sistemi başına
  kurulum), headless Chrome ile resme çevirme, Dangerzone (Docker gerektirir).
- **Karar: iki kat izolasyon.** pdf.js'te bir açık çıksa bile kod kökensiz (`null`) iframe'de kalır: cockpit
  DOM'una, çerezlere, `localStorage`'a, `/api/*`'ye (CSP `connect-src` + kökensiz istek) ulaşamaz, worker
  açamaz, popup/modal/form/üst sayfa gezinmesi yapamaz, `eval` çalışmaz. 2026-10-26'da Chrome'da iframe
  içinden 17 deneme yapıldı, hepsi engellendi (§7). Chrome bu iframe'i ayrı süreçte çalıştırır.
- **Karar: PDF baytı iframe'e `postMessage` ile verilir**, iframe ağdan PDF çekemez. Ham uç ayrıca
  `Sec-Fetch-Dest` denetler; tarayıcının kendi görüntüleyicisi devreye giremez.
- **Karar:** kendi okuyucularımız; SheetJS (npm sürümü bayat, CVE-2023-30533 / CVE-2024-22363), ExcelJS
  (bu iş için ağır), LibreOffice dönüştürme (makro güvenliği aşılan CVE-2023-2255; kurulum ağır) reddedildi.
  Okuyucular yalnız gereken kayıtları okur, gerisini atlar; bilinmeyen kayıt hata değildir.
- **Tuzak:** Word bir alanın talimat parçalarını (`instrText`) **aralıksız** birleştirir; saldırgan
  `DD` + `EAUTO` diye böler. Denetim parçaları boşluksuz birleştirir, alan sınırına (`fldChar`) boşluk koyar.
- **Tuzak:** "sayfalar boş" görünen xlsx'te içerik çoğu zaman hücrede değil, sayfaya yerleştirilmiş
  görsel/şekildedir (gerçek arşivde 1 dosya); okuyucu bunu bildirir, görseli göstermez.
- **Tuzak:** pdf.js'in standart yazı tipleri `@font-face` ile `vendor/pdfjs/standard_fonts/`'tan yüklenir;
  CSP `font-src` bu klasörü içermezse sessizce sistem yazı tipine düşer. `font-src` yalnız o klasör + `blob:`/`data:`.
- **Tuzak:** önizleme ucunda yanıt başlığı, önizleme hesaplanmadan yazılınca reddedilen dosyada (makro)
  ikinci başlık yazımı sunucuyu düşürüyordu (2026-10-26, uçtan uca denemede). Gövde önce hesaplanır; genel
  hata yakalayıcı başlık gönderilmişse bağlantıyı keser.
- **Karar:** PDF çekimde elenmez; `/JavaScript`, `/OpenAction`, `/Launch`, `/EmbeddedFile` vb. iş PDF'lerinde
  de (form, otomatik yazdırma) bulunur. Koruma, önizlemenin bunları hiç çalıştırmamasıdır; rozet bilgi verir.

## 7. Doğrulama

```bash
node bin/sa.mjs test                 # test/attachments.test.mjs + test/preview.test.mjs (sentetik dosyalar)
node bin/sa.mjs mail attcheck        # gerçek arşiv: yalnız rapor
```

Testler gerçek ek kullanmaz: `test/fixtures/office.mjs` zip (xlsx/docx), OLE/CFB (mini akış dahil) ve
BIFF8 çalışma kitabını sıfırdan üretir.

**Uçtan uca (2026-10-26, Chrome 155.0.8059.85 headless + DevTools protokolü):** geçici `SA_DATA_DIR`'de sentetik mail
(2 PDF — biri `/OpenAction` + JavaScript, xlsx, xls, docx, csv içinde `<script>`, Windows-1254 txt, png,
makrolu xlsx, kaydedilmemiş exe), `cockpit serve --port 4399`. Hepsi açıldı; makrolu xlsx "güvenlik: makro
(VBA)" ile reddedildi; exe'de düğme yok; JavaScript'li PDF'te uyarı rozeti, script çalışmadı; csv'deki
`<script>` metin olarak göründü; 1280 px koyu ve 390 px açık temada düzen doğru. İframe içinden: `origin`
`null`; `parent.document`, `document.cookie`, `localStorage`, `top.location` → SecurityError; `/api/data`,
ham ek, `POST /api/mail/spam`, dış site, görsel beacon → CSP; Worker → CSP; `eval`/`new Function` →
EvalError; `window.open`, `alert`, form gönderme → sandbox. Uçlar: ham PDF `Sec-Fetch-Dest: document` → 403,
xlsx ham → 415, `Sec-Fetch-Site: cross-site` / yabancı `Host` → 403, `/viewer/` ve `/vendor/pdfjs/` altından
yol dışına çıkma (`%2e%2e`, `%2f`, `%5c`) → 404.

**Gerçek arşiv (içerik okunmadan, ekran görüntüsü alınmadan; yalnız sonuç sayıları):** `attcheck` 59 ek
tarandı, 0 tehlike, 0 okunamayan; okuyucular 11 xlsx + 3 xls'in hepsini hatasız açtı (en büyüğü 20 sayfa,
38 ms); 43 PDF'in 43'ü görüntüleyicide çizildi (toplam 66 sayfa, en uzunu 12), 0 hata, 0 CSP ihlali.

Elle: `node bin/sa.mjs cockpit serve --open` → Mailler → ekli bir mail → **Önizle**.

## 8. Açık işler

- [ ] pptx / ppt: uzantı listesinde yok; PowerPoint makrosu `ppt`'de akış adından görünmez (gelirse ayrı bakılır)
- [ ] JPEG 2000 görselli PDF: wasm kapalı olduğu için o görsel çizilmeyebilir (gerçek arşivde rastlanmadı)
- [ ] docx içindeki görseller ve xlsx'teki şekiller gösterilmez (yalnız bildirilir)
