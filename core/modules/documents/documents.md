# Ticari belgeler (teklif · proforma · ticari fatura · çeki listesi)

> İhracat satışının belgelerini JSON kaydından basılı A4 HTML + PDF'e çevirir; belge zincirini (teklif → proforma → fatura → çeki listesi) kopyalayarak kurar.

| Alan | Değer |
|---|---|
| Kapsam | `data/documents/<tip>/` → `output/documents/<tip>/` · `node bin/sa.mjs doc …` |
| Kod | `lib/documents/index.mjs` (API) · `render.mjs` (HTML) · `labels.mjs` (en/tr) · `pdf.mjs` (Chrome/Edge) · `calc.mjs` (hesap) |
| Veri | okur: `data/documents/**`, `data/settings/{seller,documents}.json`, `data/companies/`, `data/deals/`, `data/products/` · yazar: `data/documents/**` (yalnız `newDocument`), `output/documents/**` |
| Konfigürasyon | `data/settings/documents.json` (önek, varsayılanlar, altlık) · `data/settings/seller.json` (künye, logo, banka) · `SA_CHROME` (tarayıcı yolu, isteğe bağlı) |
| Durum | 🟢 Aktif |
| Güncelleme | 2026-10-20 |

## 1. Amaç

Satışın dört belgesini üretir: **fiyat teklifi** (`quote`), **proforma fatura** (`proforma`),
**ticari fatura / commercial invoice** (`invoice`) ve **çeki listesi / packing list**
(`packing-list`). Kayıt JSON'dur (sözleşme: [data-model.md §3.6](../core/data-model.md));
çıktı tek dosyalık, harici kaynak kullanmayan, yazdırılabilir A4 HTML ve aynı HTML'den
basılmış PDF'tir. Gönderilen belgenin kanıtı olduğu için `output/documents/**` commit'lenir.

> ⚠ **Yasal fatura değildir.** Türkiye'de vergi açısından geçerli fatura **e-Fatura /
> e-Arşiv / e-İhracat faturası** olarak GİB'e bağlı özel entegratörde (ya da GİB portalında)
> kesilir. Bu araçla üretilen `invoice`, ihracatta alıcıya ve gümrük/nakliye/banka işlemlerine
> eşlik eden **ticari fatura (commercial invoice)** ve proforma niteliğindedir. Resmi e-faturanın
> numarası belgeye `refs.eInvoice` olarak yazılabilir (referanslar bölümünde görünür); tutarlar
> iki belgede birebir aynı tutulmalıdır.

## 2. Mimari ve veri akışı

```
newDocument(tip, {from|company|deal}) ──▶ data/documents/<klasör>/<NO>.json  (status: draft)
             ajan/insan düzenler (kalem, şart, koli) ──▶ status: issued / sent / paid …
renderDocument / renderAll ──▶ render.mjs (labels + calc) ──▶ output/documents/<klasör>/<NO>.html
                                                     └─ pdf.mjs (headless Chrome/Edge) ──▶ <NO>.pdf
```

- **Belge zinciri:** `from` verilince kaynağın firması, fırsatı, alıcı/teslim alan anlık
  görüntüsü, para birimi, ticari şartları, kalemleri ve masrafları kopyalanır; `refs`'e
  kaynağın numarası yazılır (`quote` → `proforma` → `invoice` → `packing-list`).
- **Fatura → çeki listesi:** her kalem için `data/products/<sku>.json` kartının ağırlık ve
  ölçüsünden koli önerilir — tam sayı ve ≤50 adet ise **her adet ayrı koli** (net/brüt/ölçü
  karttan), değilse tek satır (ağırlık × miktar, ölçü boş). Öneri taslaktır; gerçek
  ambalaja göre elle düzenlenir. Marka/işaret `ALICI / VARIŞ / 1-n` biçiminde önerilir.
- **Fırsattan teklif:** `deal` verilip kaynak belge yoksa para birimi fırsattan, kalemler
  fırsatın `products` listesindeki ürün kartlarından (1'er adet, kart fiyatı) gelir.
- **Firma:** `company` verilirse alıcı anlık görüntüsü o firmadan alınır (kaynağınkini ezer).
  Belgede `buyer` boşsa render sırasında firma kaydından doldurulur.

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `lib/documents/index.mjs` | API: `newDocument`, `renderDocument`, `renderAll`, `listDocuments`, `resolveDocRef`, `loadDocument` | bin/sa.mjs ve cockpit yalnız bunu import eder |
| `lib/documents/render.mjs` | Belge → HTML (satıcı başlığı, alıcı/teslim alan, referans + şart tabloları, kalem/koli tablosu, toplamlar, ödemeler, banka, notlar, beyan, imza) | Bütün kullanıcı verisi `esc()` ile kaçırılır; logo data URI olarak gömülür |
| `lib/documents/labels.mjs` | `en` / `tr` etiketleri, sayı/tarih yereli | Belgedeki `lang` seçer; bilinmeyen dil → `en` |
| `lib/documents/pdf.mjs` | `findBrowser()`, `htmlToPdf()` | `SA_CHROME` → mac/Windows/Linux bilinen yollar; profil `.runtime/chrome-profile` |
| `lib/documents/calc.mjs` | `computeTotals`, `packingTotals`, `lineAmount`, `isOverdue` | Hesap kuralının tek kaynağı (cockpit de kullanır) |

Belge içeriği tipe göre:

- **Teklif / proforma / fatura:** No · Açıklama (SKU) · GTİP/HS · Miktar · Birim · Birim fiyat ·
  İsk.% (yalnız indirim varsa) · Tutar; ara toplam, masraflar (navlun, sigorta…), KDV matrahı,
  KDV, genel toplam; teslim şekli (Incoterms® 2020 + yer), ödeme şekli, teslim süresi, teklifte
  geçerlilik, faturada vade; banka hesapları (belgenin para birimindeki hesap önce).
- **Ticari fatura ek olarak:** alınan ödemeler + kalan bakiye, menşe ülke (`doc.origin` yoksa
  satıcının ülkesi) ve doğruluk beyanı.
- **Çeki listesi:** Koli No · Ambalaj · İçerik · Miktar · Net kg · Brüt kg · Ölçü (cm) · m³;
  toplam koli, net/brüt ağırlık, hacim; marka ve işaretler; taşıma bilgisi + menşe.
- `draft` belgede büyük **TASLAK / DRAFT** filigranı ve başlık rozeti, `cancelled`'da **İPTAL /
  CANCELLED** basılır. Sayfa altlığı: satıcı kısa adı · belge adı + no · sayfa x / y.

## 4. Uçlar ve veri sözleşmesi

```js
import { newDocument, renderDocument, renderAll, listDocuments } from './lib/documents/index.mjs';

newDocument(type, { company, from, deal, date })   // → { number, file }   (status: draft)
renderDocument(ref, { pdf = true, force = false }) // → { number, html, pdf|null, changed }
renderAll({ pdf = true, onlyChanged = true })      // → [{ number, html, pdf, changed } | { number, error }]
listDocuments()                                    // → [{ type, number, date, status, companyId, dealId,
                                                   //      currency, total, balance, dueDate, packages,
                                                   //      grossKg, file, html, pdf }]
```

`ref` biçimleri: dosya yolu · `invoices/INV-2026-0001` · `invoice/INV-2026-0001` · `INV-2026-0001`.
Numara `PREFIX-YYYY-NNNN`, yıl belge tarihinden; önek `documents.json → prefixes`.
Varsayılanlar `documents.json → defaults`: `lang`, `currency`, `vatRate`, `quoteValidDays`
(teklif `validUntil`), `invoiceDueDays` (fatura `dueDate`).

## 5. Konfigürasyon

- `data/settings/seller.json` — `name`, `shortName` (altlıkta), `address`, `country`, `taxOffice`,
  `taxId`, `phone`, `email`, `website`, `logo` (`data/settings/`'e göreli yol; png/jpg/svg/webp),
  `bankAccounts[]` (`currency`, `bank`, `branch`, `iban`, `swift`), `signatory{name,title}`.
- `data/settings/documents.json` — `prefixes`, `defaults`, `footer` (her sayfanın sonuna serbest metin).
- `SA_CHROME` — PDF için tarayıcı yolu (bulunamayan kurulumda). Tarayıcı yoksa yalnız HTML
  üretilir; tarayıcıdan "Yazdır → PDF olarak kaydet" aynı sonucu verir (sayfa A4, kenar boşlukları CSS'te).

## 6. Tuzaklar ve alınmış kararlar

- **Yasal fatura bu araçla kesilmez.** **Belirti:** muhasebe "bu faturanın e-fatura karşılığı
  yok" der. **Sebep:** Türkiye'de vergi faturası GİB'e bağlı e-Fatura/e-Arşiv/e-İhracat olarak
  entegratörde kesilir; buradaki belge ihracat ticari faturası/proformadır. **Çözüm:** resmi
  fatura entegratörde kesilir, numarası `refs.eInvoice`'a yazılır, tutarlar eşit tutulur.
  Entegratör API'sine bağlanmak ayrı karardır (kapsam dışı).
- **Her senkronda yeni PDF commit'i.** **Belirti:** içerik aynıyken PDF'ler her tur değişir.
  **Sebep:** Chrome PDF'e oluşturma zamanı yazar, bayt bayt aynı olmaz. **Çözüm:** PDF yalnız
  HTML içeriği değiştiyse ya da PDF yoksa üretilir (`force` hariç); HTML aynıysa yalnız
  mtime tazelenir ki `renderAll` bir daha denemesin.
- **Kesilmiş belge sonradan değişti.** **Sebep:** alıcı firma kaydından canlı okunuyordu.
  **Çözüm:** `newDocument` alıcıyı anlık görüntü olarak yazar; render yalnız `buyer` boşsa
  firmaya bakar. `issued` sonrası kalem değişmez — iptal + yeni numara.
- **PDF kütüphanesi (puppeteer/pdfkit) reddedildi:** puppeteer ~170 MB Chromium indirir,
  pdfkit ikinci bir yerleşim motoru demek (HTML ile PDF ayrışır). Makinedeki Chrome/Edge
  Windows ve Mac'te zaten var; yoksa HTML yeterli.
- **Sayfa altlığı CSS `@page` kenar kutusuyla** basılır (Chrome 131+). Daha eski tarayıcıda
  altlık görünmez, belge yine tamdır.
- **Para birimi çevrimi yok.** Belge tek para birimindedir; kur farkı belgede gösterilmez.

## 7. Doğrulama

```bash
SA_DATA_DIR=dev-docs/examples/data SA_OUTPUT_DIR=.runtime/demo-output \
  node --input-type=module -e "const m=await import('./lib/documents/index.mjs'); console.log(m.renderAll({onlyChanged:false}))"
```

Beklenen: 7 örnek belgenin hepsi `.runtime/demo-output/documents/**` altında HTML + PDF
(~110–135 KB); ikinci `renderAll()` (onlyChanged) boş dizi döner. PDF'in ilk sayfasında
başlık, alıcı, şartlar, kalem tablosu ve toplam görünür; taslakta filigran vardır.
Son doğrulama: 2026-10-20, Chrome (macOS) — 7/7 belge, en + tr.

## 8. Açık işler

- [ ] Tutarın yazıyla gösterimi (amount in words) — bazı bankalar/akreditifler ister.
- [ ] Çok sayfalı uzun kalem listesinde sayfa başına ara toplam (gerekirse).
- [ ] e-Fatura entegratörü bağlantısı — ayrı karar, şu an kapsam dışı.
- [ ] Windows'ta Edge ile PDF üretimi henüz denenmedi ⚠ doğrulanmadı (claude-opus-5.5, 2026-10-20).
