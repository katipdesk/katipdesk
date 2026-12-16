# Veri modeli — `data/` klasörü

> CRM, mail arşivi ve ticari belgelerin dosya sözleşmesi: her kayıt bir JSON dosyası.

| Alan | Değer |
|---|---|
| Kapsam | `data/**` · `output/documents/**` |
| Kod | `lib/paths.mjs` (yollar) · `lib/store.mjs` (okuma/yazma, numara, slug) |
| Denetim | `node bin/sa.mjs check` → `scripts/check-data.mjs` + `test/*.test.mjs` (`sa test`) |
| Örnek veri | `dev-docs/examples/data/` (`SA_DATA_DIR=dev-docs/examples/data` ile denenir) |
| Durum | 🟢 Aktif |
| Güncelleme | 2026-12-15 |

## 1. Amaç

Depo, firmanın satış/pazarlama belleğidir; veritabanı yerine **git'te sürümlenen JSON
dosyaları** kullanılır. Her ajan (Claude, Codex, Gemini, Cursor…) ve insan aynı dosyaları
araçsız okur/yazar; her değişiklik commit geçmişinde kalır. Kural: **bir kayıt = bir dosya**,
dosya adı kaydın `id`'sidir. Neden SQLite değil: [decisions.md](../../../docs/decisions.md).

## 2. Mimari ve veri akışı

```
mail sunucusu ──IMAP──▶ data/mail/<hesap>/…  ──eşleştirme──▶ link.companyId + (link.dealId | link.projectId)
ajan / insan ─────────▶ data/companies · deals · projects · activities · tasks · products
ajan / CLI ───────────▶ data/documents/<tip>/<no>.json ──render──▶ output/documents/<tip>/<no>.html|pdf
data/** ──build──▶ cockpit/data.js (git dışı) ──▶ cockpit/index.html (canlı)
```

Ortak alan kuralları:

- Tarih `YYYY-MM-DD` **yerel takvim günü** (`lib/store.mjs` → `today()`/`localDay()`; UTC değil — Türkiye'de
  gece 00:00–03:00 arası UTC günü bir gün geridedir, 2026-10-26), zaman damgası ISO-8601 UTC (`2026-10-20T08:15:00Z`).
- Para: `amount` sayı, `currency` ISO-4217 (`EUR`, `USD`, `TRY`). Kur çevrimi yapılmaz;
  toplamlar para birimi başına ayrı gösterilir.
- Ülke: ISO-3166 alfa-2 (`DE`, `TR`).
- Kimlikler küçük harf, `-` ayraçlı (`lib/store.mjs` → `slugify`). Numaralı kayıtlar
  `PREFIX-YYYY-NNNN` (`nextNumber`, sayaç dosyası yok — klasördeki en büyük numara + 1).
- `createdAt` / `updatedAt` her kayıtta; değiştiren `updatedAt`'i tazeler.
- Bilinmeyen alan **silinmez** — okuyan araç tanımadığı alanı korur.

## 3. Bileşenler

| Klasör | Kayıt | Dosya adı |
|---|---|---|
| `data/settings/seller.json` | Satıcı (bizim firma) künyesi — belgelerin başlığı. Varsayılanı yok; boş şablon `core/defaults/settings/seller.json` | tek dosya |
| `data/settings/documents.json` | Belge numara önekleri, varsayılan dil/para/vergi. Yoksa `core/defaults/settings/documents.json` | tek dosya |
| `data/settings/pipeline.json` | Fırsat aşamaları + varsayılan olasılıklar; isteğe bağlı `defaultOwner` (içe aktarılan kayıtların sahibi). Yoksa `core/defaults/settings/pipeline.json` | tek dosya |
| `data/settings/spam-list.json` | Yerel spam listesi: `block` (spam) / `allow` (spam değil), girdi `{match, at, by}` — [mail-spam.md](../mail/mail-spam.md) | tek dosya |
| `data/companies/` | Firma (müşteri, aday, tedarikçi, temsilci) + kişileri | `<slug>.json` |
| `data/deals/` | Fırsat (satış hunisi) | `DL-YYYY-NNNN.json` |
| `data/projects/` | Devam eden proje (satılmış, yürüyen iş) | `PRJ-YYYY-NNNN.json` |
| `data/activities/YYYY/` | Görüşme, toplantı, ziyaret, fuar, not | `YYYY-MM-DD-<slug>.json` |
| `data/tasks/` | Takip işi (hatırlatma) | `T-YYYY-NNNN.json` |
| `data/products/` | Ürün kartı (GTİP, ağırlık, ölçü) | `<sku>.json` |
| `data/documents/<tip>/` | Teklif · proforma · fatura · çeki listesi | `<no>.json` |
| `data/mail/<hesap>/YYYY/MM/` | Çekilen mail — **git dışı** (içerik depoya girmez, 2026-10-21) | `<YYYYMMDD-HHmm>-<hash>.json` |
| `data/mail/<hesap>/` | Mail kaydı olmayan iki dosya (git dışı): `state.json` (kaldığı yer), `spam.json` (spam klasörü başlık indeksi) — okuyucular `isMailMeta` ile atlar | — |
| `data/telegram/YYYY/MM/` | Telegram botuna gelen iş + ajanın cevabı — **git dışı** (2026-10-28); sözleşme [telegram.md](../telegram/telegram.md) §4 | `<YYYYMMDD-HHmmss>-<update_id>.json` |
| `output/documents/<tip>/` | Belgenin basılı hâli (HTML + PDF) — **commit'lenir**, gönderilen belgenin kanıtı | `<no>.html` · `<no>.pdf` |

### 3.1 Firma — `data/companies/<id>.json`

```json
{
  "id": "acme-textil",
  "name": "ACME Textil GmbH",
  "type": "customer",
  "status": "active",
  "country": "DE", "city": "Hamburg", "address": "Musterstr. 1, 20095 Hamburg",
  "taxId": "DE123456789",
  "website": "https://acme.example",
  "emailDomains": ["acme.example"],
  "contacts": [
    { "name": "Anna Schmidt", "title": "Einkauf", "email": "anna@acme.example", "phone": "+49 40 000000", "primary": true }
  ],
  "tags": ["fuar-2026"],
  "source": "ITMA 2026",
  "owner": "ayse",
  "notes": "Serbest metin.",
  "createdAt": "2026-10-20", "updatedAt": "2026-10-20"
}
```

`type`: `customer` · `prospect` · `supplier` · `partner`. `status`: `active` · `passive`.
`emailDomains` mail eşleştirmesinde kullanılır; genel sağlayıcılar (`gmail.com` vb.)
buraya yazılmaz — o kişiler `contacts[].email` ile eşleşir. `contacts[].title` kişinin ünvanıdır; kaynağı
kişinin kendi mailindeki imzadır (triyaj, [crm.md](../crm/crm.md) §2.1), bilinmiyorsa boş bırakılır.

### 3.2 Fırsat — `data/deals/DL-YYYY-NNNN.json`

```json
{
  "id": "DL-2026-0001",
  "title": "2 adet dokuma makinesi",
  "companyId": "acme-textil",
  "stage": "proposal",
  "amount": 84000, "currency": "EUR",
  "probability": null,
  "expectedClose": "2026-12-15",
  "owner": "ayse",
  "products": ["TX-200"],
  "nextStep": "Teklife geri dönüş için ara", "nextStepDate": "2026-10-27",
  "lostReason": null,
  "history": [ { "date": "2026-10-20", "stage": "proposal", "note": "Teklif gönderildi (Q-2026-0001)" } ],
  "createdAt": "2026-10-01", "updatedAt": "2026-10-20"
}
```

`stage` değerleri ve varsayılan olasılık `data/settings/pipeline.json`'dadır
(`lead` 10 · `qualified` 25 · `proposal` 50 · `negotiation` 75 · `won` 100 · `lost` 0).
`probability: null` → aşamanın varsayılanı kullanılır. Aşama değişince `history`'ye satır eklenir.
İsteğe bağlı: `projectId` — fırsat devam eden bir projenin ek işi/genişlemesiyse (§3.8); `keywords[]` —
konuda geçince maili bu fırsata bağlayan kelimeler ([mail.md](../mail/mail.md) §2 "Eşleştirme").

### 3.3 Aktivite — `data/activities/YYYY/YYYY-MM-DD-<slug>.json`

```json
{
  "id": "2026-10-20-acme-telefon",
  "date": "2026-10-20T09:30:00Z",
  "type": "call",
  "direction": "out",
  "companyId": "acme-textil", "dealId": "DL-2026-0001",
  "contact": "Anna Schmidt",
  "subject": "Teklif takibi",
  "summary": "Teslim süresini sordu; 8 hafta dedik.",
  "createdBy": "claude-opus-5.5",
  "createdAt": "2026-10-20"
}
```

İsteğe bağlı `projectId` (proje toplantısı, şantiye ziyareti).
`type`: `call` · `meeting` · `visit` · `fair` · `note` · `email` (yalnız mail arşivinde
olmayan, elle girilen yazışma için — çekilen mailler aktivite **olarak kopyalanmaz**, zaman
çizelgesi mail kayıtlarını doğrudan okur).

**Planlanan görüşme** (2026-10-28, takvim planı (`docs/plans/takvim.md`)): isteğe bağlı `status` —
`done` (varsayılan, alan yoksa yapılmış görüşme) · `planned` (ileri tarihli randevu/toplantı) · `cancelled`.
Görüşme olunca **aynı kayıt** `done` yapılır ve `summary` yazılır; yeni kayıt açılmaz. İsteğe bağlı `end`
(bitiş, ISO tarih-saat, `date`'ten sonra) ve `location` ("Online", "Fabrika"). `date` yalnız gün
(`YYYY-MM-DD`) ise takvimde tüm gün görünür; saatli ise yerel saate çevrilir. Tarihi geçmiş `planned`
denetimde uyarıdır. Ayrı takvim kaydı (`data/calendar/`) yoktur — takvim bu kayıtlardan türetilir.

**İçe aktarma izi** (2026-10-28): Apple Notes'tan gelen firma, fırsat, aktivite ve takip işinde `notesKey`
(tekrar çalıştırmada aynı kaydı tanır; elle değiştirilmez), aktivitede `source: "apple-notes"`, firmada
`tags: ["notes:<klasör>"]` — [notes.md](../notes/notes.md) §4.

### 3.4 Takip işi — `data/tasks/T-YYYY-NNNN.json`

```json
{
  "id": "T-2026-0001",
  "title": "ACME'ye revize teklif gönder",
  "due": "2026-10-24",
  "status": "open",
  "priority": "high",
  "companyId": "acme-textil", "dealId": "DL-2026-0001",
  "owner": "ayse",
  "source": "data/mail/main/2026/10/20261020-0815-ab12cd34ef.json",
  "doneAt": null,
  "createdAt": "2026-10-20", "updatedAt": "2026-10-20"
}
```

`status`: `open` · `done` · `cancelled`. `priority`: `low` · `normal` · `high`.
`source`: işi doğuran kayıt (mail, aktivite) — isteğe bağlı.
`type` (isteğe bağlı, 2026-10-26): `todo` (varsayılan — bizim yapacağımız iş) · `request` (**talep** — müşterinin
devam eden projede istediği şey: fiyat/termin sorusu, yeni rapor, ek ekran, veri). Talepte `projectId` dolu
olur, `requestedBy` (kişi adı ya da e-postası) yazılabilir; talep ücretli ek işe dönüşürse fırsat açılır ve
talebe `dealId` yazılır. `projectId` her işte isteğe bağlıdır.

### 3.5 Ürün — `data/products/<sku>.json`

```json
{
  "sku": "TX-200",
  "name": "TX-200 Dokuma Makinesi",
  "description": "Rapier weaving machine, 190 cm",
  "hsCode": "8446.30",
  "unit": "pcs",
  "unitPrice": 42000, "currency": "EUR",
  "netWeightKg": 3200, "grossWeightKg": 3550,
  "dimensionsCm": { "l": 420, "w": 210, "h": 190 },
  "origin": "TR",
  "packageType": "wooden crate",
  "active": true
}
```

`packageType` isteğe bağlıdır; çeki listesi önerisinde koli tipi olarak kullanılır (yoksa `package`).

### 3.6 Ticari belge — `data/documents/<tip>/<no>.json`

Tipler ve klasörleri (`lib/paths.mjs` → `DOC_TYPES`): `quote` → `quotes/` ·
`proforma` → `proformas/` · `invoice` → `invoices/` · `packing-list` → `packing-lists/`.
Numara öneki `data/settings/documents.json`'dadır (`Q`, `PI`, `INV`, `PL`).

```json
{
  "number": "INV-2026-0001",
  "type": "invoice",
  "date": "2026-10-20",
  "lang": "en",
  "status": "issued",
  "companyId": "acme-textil",
  "dealId": "DL-2026-0001",
  "refs": { "quote": "Q-2026-0001", "proforma": "PI-2026-0001", "customerOrder": "PO-7781" },
  "buyer": { "name": "ACME Textil GmbH", "address": "Musterstr. 1, 20095 Hamburg", "country": "DE", "taxId": "DE123456789" },
  "consignee": null,
  "currency": "EUR",
  "incoterm": "FCA", "incotermPlace": "Bursa",
  "paymentTerms": "30% advance, 70% before shipment",
  "dueDate": "2026-11-19",
  "validUntil": null,
  "deliveryTime": "8 weeks",
  "transport": { "mode": "road", "from": "Bursa, TR", "to": "Hamburg, DE" },
  "items": [
    { "sku": "TX-200", "description": "TX-200 Rapier weaving machine", "hsCode": "8446.30", "qty": 2, "unit": "pcs", "unitPrice": 42000, "discountPct": 0 }
  ],
  "charges": [ { "label": "Freight", "amount": 1800 } ],
  "vatRate": 0,
  "notes": "Exempt from VAT — export delivery.",
  "payments": [ { "date": "2026-10-22", "amount": 25740, "note": "advance" } ],
  "createdAt": "2026-10-20", "updatedAt": "2026-10-20"
}
```

- `buyer` yazılmazsa render sırasında `companyId`'nin firmasından doldurulur; yazıldıysa
  **anlık görüntüdür** — firma kaydı sonradan değişse de kesilmiş belge değişmez.
- `status`: `draft` · `issued` · `sent` · `accepted` (teklif/proforma) · `paid` (fatura) ·
  `cancelled`. Kesilmiş (`issued` ve sonrası) belgenin kalemleri **değiştirilmez** — düzeltme
  yeni belge (iptal + yeni numara) ile yapılır.
- Hesap: satır = `qty × unitPrice × (1 − discountPct/100)`; ara toplam + `charges` →
  KDV matrahı; `vatRate` (%) → toplam. Ödenen = `payments` toplamı; açık bakiye = toplam − ödenen.
- `quote` ek alanı: `validUntil`. `invoice` ek alanı: `dueDate`. İsteğe bağlı `projectId`: fırsatı olmayan proje belgesi (hakediş faturası).

Çeki listesi (`packing-list`) kalem yerine koli taşır:

```json
{
  "number": "PL-2026-0001",
  "type": "packing-list",
  "date": "2026-10-20",
  "lang": "en",
  "status": "issued",
  "companyId": "acme-textil",
  "refs": { "invoice": "INV-2026-0001" },
  "buyer": null, "consignee": null,
  "transport": { "mode": "road", "from": "Bursa, TR", "to": "Hamburg, DE", "vehicle": "34 ABC 123" },
  "marks": "ACME / HAMBURG / 1-2",
  "packages": [
    { "no": "1", "type": "wooden crate", "items": [ { "sku": "TX-200", "description": "TX-200 Rapier weaving machine", "qty": 1, "unit": "pcs" } ],
      "netKg": 3200, "grossKg": 3550, "dims": { "l": 430, "w": 220, "h": 200 } }
  ],
  "notes": ""
}
```

Toplamlar (koli sayısı, net/brüt kg, hacim m³ = `l×w×h/1e6`) render sırasında hesaplanır.

### 3.7 Mail — `data/mail/<hesap>/YYYY/MM/<YYYYMMDD-HHmm>-<hash>.json`

`data/mail/**` git dışıdır (`.gitignore`): mail gövdesi, ekler ve `state.json` yalnız çeken makinede
durur; `check-data` ve cockpit yerel kopyayı okur. Ayrıntı: [mail.md](../mail/mail.md). Özet alanlar: `id`, `messageId`, `account`, `mailbox`,
`direction` (`in`/`out`), `date`, `from{name,address}`, `to[]`, `cc[]`, `subject`, `text`,
`snippet`, `attachments[]`, `inReplyTo`, `references[]`, `link{companyId,dealId,projectId,matchedBy,contextBy}`, `triage{status,by,at,note}`.

### 3.8 Proje — `data/projects/PRJ-YYYY-NNNN.json`

Satılmış ve yürüyen iş (kurulum, geliştirme, bakım). **Fırsat değildir**: hunide görünmez, olasılığı ve
tutarı yoktur. Projeye ait yazışma, toplantı ve talepler `projectId` ile bağlanır.

```json
{
  "id": "PRJ-2026-0001",
  "title": "Lumosis MES",
  "companyId": "acme-textil",
  "partnerIds": ["kaya-lojistik"],
  "status": "active",
  "dealId": null,
  "startDate": "2026-09-01", "endDate": null,
  "owner": "ayse",
  "keywords": ["lumosis"],
  "notes": "Serbest metin.",
  "createdAt": "2026-10-26", "updatedAt": "2026-10-26"
}
```

`status`: `planned` · `active` · `on-hold` · `done` · `cancelled` (son ikisi kapalı — anahtar kelimeyle mail
bağlanmaz). `companyId` müşteridir; `partnerIds` projede yer alan diğer firmalar (entegratör, tedarikçi) —
onların mailleri de projeye bağlanabilir. `dealId`: projeyi doğuran fırsat (varsa). `keywords[]`: konuda
kelime sınırıyla geçince maili projeye bağlar; ayırt edici olmalı (ürün/proje adı), genel kelime ("rapor",
"toplantı") yazılmaz.

## 4. Uçlar ve veri sözleşmesi

Ağ ucu yok; sözleşme dosya biçimidir (yukarıda). Komut satırı: `README.md`.

## 5. Konfigürasyon

**Depo kökü (`lib/paths.mjs`):** iki kök vardır. `PKG` kodun yeridir (bin/, lib/, scripts/, test/, cockpit
sayfası) ve dosyanın kendi konumundan gelir. `ROOT` çalışma deposudur (data/, output/, config/, .env,
.runtime/, git) ve sırayla şöyle bulunur: `SA_ROOT` ortam değişkeni → çalışma dizininden yukarı doğru
`package.json`'ı `katipdesk` adını taşıyan ya da `katipdesk`'e bağımlı ilk klasör (`node_modules` içi
sayılmaz) → bulunamazsa geliştirme deposunun kendisi (kod `node_modules`'ta ise çalışma dizini). Çözülen
kök `SA_ROOT` olarak ortama yazılır; alt süreçler aynı depoyu görür. Geliştirme deposunda `PKG = ROOT`.

`SA_DATA_DIR` (varsayılan `data`), `SA_OUTPUT_DIR` (varsayılan `output`) — ikisi de depo
köküne (`ROOT`) göreli. Demo/test: `SA_DATA_DIR=dev-docs/examples/data SA_OUTPUT_DIR=.runtime/demo-output`.
`SA_CONFIG_DIR` (varsayılan `config`) — test için başka `mail.json`/`automation.json` klasörü.

## 6. Tuzaklar ve alınmış kararlar

- **Varsayılan ayarlar (2026-12-15):** `pipeline.json` ve `documents.json` kurulumda yoksa paketle gelen
  `core/defaults/settings/` okunur (`lib/paths.mjs` → `settingsFile`). Kopyalamak yerine düşme seçildi:
  kullanıcı dosyayı yazmadıkça yeni sürümün varsayılanı kendiliğinden geçerli olur; yazınca tamamen onunki
  geçerlidir (alan bazında birleştirme yok — sürprizsiz). `seller.json`'a düşülmez: künyenin anlamlı varsayılanı
  yoktur, paketteki dosya `sa init`'in kopyalayacağı boş şablondur; eksikse `check-data` uyarır.

- **Kök çözümü (2026-12-15):** `ROOT` eskiden `lib/paths.mjs`'in konumundan türetiliyordu; npm ile kurulan
  pakette bu `node_modules/katipdesk` olurdu ve veri paketin içinde aranırdı. **Çözüm:** kod (`PKG`) ve
  çalışma deposu (`ROOT`) ayrıldı, depo çalışma dizininden bulunur. Pakete ait dosyalar (betikler, testler,
  cockpit sayfası, VS Code eklentisi) `PKG`'den, veri ve ayar `ROOT`'tan okunur. İşaret olarak ayrı bir
  dosya yerine `package.json` seçildi: kullanıcı deposunda paketi bağımlılık olarak zaten taşır, geliştirme
  deposunda adı `katipdesk`'tir. Doğrulama: `test/paths.test.mjs` + `npm pack` arşivi geçici kullanıcı
  deposuna kurulup `cockpit build/serve`, `check-data`, `doc list` alt klasörden çalıştırıldı.

- **Belirti:** iki ajan aynı anda numara alırsa çakışır. **Sebep:** sayaç dosyası yok,
  numara klasörden türetilir. **Çözüm:** dosyayı yazdıktan sonra commit; çakışan numara
  git'te aynı yol olarak görünür ve merge'de yakalanır. Ayrı sayaç dosyası **reddedildi** —
  her belge iki dosyaya dokunur ve sayaç dosyası sürekli çakışır.
- **Belirti:** kesilmiş faturanın tutarı sonradan değişmiş. **Sebep:** `buyer`/kalem firma ya
  da ürün kartından canlı okunuyordu. **Çözüm:** belge oluşturulurken anlık görüntü yazılır;
  render yalnız boş alanı doldurur.
- Mail aktiviteye kopyalanmaz (çift kayıt olur); zaman çizelgesi iki kaynağı birleştirir.
- **Karar (2026-10-26): proje ayrı kayıttır, talep ayrı kayıt değildir.** Fırsat "satılması umulan iş", proje
  "satılmış, yürüyen iş"; ikisini tek kayıtta (`deal.stage: won` + proje alanları) tutmak reddedildi — kazanılmış
  fırsat kapanır ve huniden çıkar, proje ise aylarca yazışma ve talep toplar; ayrıca bir proje birden fazla ek iş
  fırsatı doğurabilir (`deal.projectId`). Talep (`task.type: request`) ise takip işiyle aynı yaşamı (açık →
  bitti/iptal, vade, sorumlu, kaynak mail) sürdüğü için ayrı klasör açılmadı. Gerekçe: [crm.md](../crm/crm.md) §6.

## 7. Doğrulama

`node bin/sa.mjs check` — JSON geçerliliği, zorunlu alanlar, kırık `companyId`/`dealId`/`projectId`
referansları, yinelenen numara.

## 8. Açık işler

- [ ] SQLite sorgu indeksi — plan (`docs/plans/sqlite-sorgu-indeksi.md`)
