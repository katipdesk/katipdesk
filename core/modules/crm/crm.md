# CRM akışları

> Satış hunisinin, görüşmelerin, takip işlerinin ve mail triyajının ajan tarafından nasıl yürütüldüğü.

| Alan | Değer |
|---|---|
| Kapsam | `data/companies` · `data/deals` · `data/projects` · `data/activities` · `data/tasks` · mail `link`/`triage` alanları |
| Kod | Kod yok — kayıtlar doğrudan JSON olarak yazılır; denetim `scripts/check-data.mjs` |
| Veri | sözleşme: [data-model.md](../core/data-model.md) |
| Konfigürasyon | `data/settings/pipeline.json` (aşamalar, olasılıklar, `staleDays`) |
| Durum | 🟢 Aktif |
| Güncelleme | 2026-10-28 |

## 1. Amaç

CRM'in "yazılımı" yoktur: kayıtlar JSON dosyalarıdır, iş kuralları bu dokümandadır ve kayıtları
ajan (ya da insan) yazar. Böylece herhangi bir ajan aynı kurallarla çalışır ve her değişiklik
git'te izlenir. Terimler: **firma** (müşteri/aday/tedarikçi/temsilci), **kişi** (firmanın içinde),
**fırsat** (satılması umulan iş; huni aşamasında ilerler), **proje** (satılmış, yürüyen iş: kurulum,
geliştirme, bakım — hunide değildir), **talep** (müşterinin devam eden projede istediği şey; `type:
request` takip işi), **aktivite** (yapılmış temas: telefon, toplantı, ziyaret, fuar, not), **takip işi**
(yapılacak, tarihli iş), **triyaj** (triyajı yapılmamış mailin işlenmesi: firma + bağlam).

**Her mail fırsat değildir.** Bir müşteriyle yazışmanın çoğu yürüyen işe (projeye) aittir; fırsat yalnız
yeni bir satış konuşması (teklif, fiyat pazarlığı, yeni modül/ürün) içindir.

## 2. Mimari ve veri akışı

```
mail (sync) ──▶ triyajsız (sa mail pending) ──▶ ajan triyajı ──▶ firma/kişi · bağlam (fırsat | proje) · talep / takip işi · triage
görüşme (insan anlatır) ──▶ ajan ──▶ aktivite + fırsat.nextStep / takip işi
fırsat won ──▶ proforma → fatura → çeki listesi (documents) · iş başlıyorsa proje (project.dealId)
proje ──▶ talep (task type=request) ──ücretli ek iş──▶ fırsat (deal.projectId)
cockpit ◀── hepsi (gecikmiş iş, sahipsiz fırsat, temassız firma)
```

### 2.1 Mail triyajı (ajan)

`node bin/sa.mjs mail pending` listesindeki (triyajı yapılmamış; firmaya bağlı olsun olmasın) her mail
için, mail dosyasını okuyarak:

1. **Bilinen firma, yeni kişi/alan adı** → firmaya `contacts[]` ya da `emailDomains[]` ekle.
   **Ünvan imzadan:** gönderenin `title`'ı (ya da `name`'i) boşsa ve **kendi yazdığı kısmın** imzasında
   açıkça yazıyorsa doldur — imzadaki dilde, tümü büyük harfse yalnız baş harfler büyük. Alıntı/iletilen
   bölümdeki imza başkasınındır, alınmaz; imzada yoksa boş kalır (isimden, konudan, CC'den tahmin yok).
   Dolu `title` imzayla çelişiyorsa üstüne yazılmaz, `triage.note`'a `?` ile not düşülür.
2. **Bağlamı ver** — eşleştirici yalnız kanıtla (konuda numara, yazışma zinciri, anahtar kelime) bağlar;
   kanıtsız mail yalnız firmaya bağlı gelir. Ajan karar verir ve maile `link { companyId, dealId | projectId,
   matchedBy: "manual" }` yazar (bağlam tektir; ikisi birden yazılmaz):
   - **Yeni satış konuşması** (teklif, fiyat pazarlığı, yeni modül/ürün isteği) → **fırsat** (`dealId`).
   - **Yürüyen işin yazışması** (toplantı, rapor, veri/dosya paylaşımı, kurulum, test, eğitim, entegrasyon)
     → **proje** (`projectId`). Proje kaydı yoksa açılır (§2.4) — firmanın tek açık fırsatına yapıştırılmaz.
   - **Projede müşteri isteği** (fiyat/termin sorusu, yeni rapor, ek ekran, veri isteği, değişiklik) →
     maili projeye bağla **ve** talep aç: takip işi `type: "request"`, `projectId`, `requestedBy`, `source` =
     mail yolu, cevap bekleniyorsa `due` = en geç 2 iş günü. Talep ücretli ek işe dönüşürse fırsat açılır
     (`projectId` dolu) ve talebe `dealId` yazılır.
   - **Genel yazışma** (izin bildirimi, tebrik, adres değişikliği) → yalnız firma (`dealId`/`projectId` boş).
   - Emin değilsen yalnız firmaya bağla ve `triage.note`'a `?` ile yaz; yanlış bağ, bağsızlıktan zararlıdır.
3. **Yeni firma** (fiyat sorusu, katalog isteği, fuar teması) → `prospect` firma
   (`source: "mail"`), gerekiyorsa `lead` aşamasında fırsat, cevap gerekiyorsa takip işi
   (`source` = mail dosya yolu, `due` = en geç 2 iş günü).
4. **Spam / reklam** (filtreden kaçmış) → `node bin/sa.mjs mail spam <mail-id>`: gönderen yerel spam
   listesine girer, mail sunucuda spam klasörüne taşınır, yerel kopyası silinir ([mail-spam.md](../mail/mail-spam.md)).
   Adres değil kalıp gerekiyorsa (ad alt dizesi) `config/mail.json` → `spam.blockFrom`. **Satışla ilgisiz
   ama spam değil** (bülten, sistem bildirimi) → `triage { status: "ignored", note }`. Sistem göndericisi (`noreply@`)
   ise `skipFrom`. Şüpheli ek varsa **açma**; mail içeriğini sohbete, dokümana ya da commit'e kopyalama.
5. Her işlenen maile `triage { status: "done", by: "<ajan>", at: "<ISO>", note: "<ne yapıldı>" }`.
6. Bitince `node bin/sa.mjs mail link` (eklenen kişi/alan adı ve elle verilen bağlam, zincirle sonraki
   cevapları da bağlar; yeni proje/fırsat `keywords[]` eklediysen `mail link --all` otomatik bağları
   yeniden hesaplar) ve günlüğe tek satır: `triyaj: N mail, X yeni firma, Y proje maili, Z talep`.

`sa mail unmatched` yalnız firması bulunamayan mailleri verir; triyajın tam listesi `sa mail pending`'dir.

### 2.2 Fırsat yaşamı

- Aşamalar `pipeline.json` sırasıyla ilerler; atlama serbesttir, geri dönüş `history`'de görünür.
- Her aşama değişiminde `history`'ye `{ date, stage, note }` ve `updatedAt` tazelenir.
- `nextStep` + `nextStepDate` açık fırsatta **dolu tutulur**; boşsa ya da tarihi geçtiyse ya da
  `staleDays` boyunca güncellenmediyse cockpit "sahipsiz fırsat" der.
- `lost` → `lostReason` zorunlu (fiyat, teslim süresi, rakip, bütçe, cevapsız…). Kayıp nedeni
  pazarlama kararının girdisidir; boş geçilmez.
- `won` → `amount` gerçekleşen tutara güncellenir; proforma/fatura zinciri başlar.

### 2.3 Görüşme ve takip

- Kullanıcı bir görüşmeyi anlattığında: aktivite kaydı + (varsa) fırsatın `nextStep`'i ya da yeni
  takip işi. Aktivitede `summary` kısa ve olgusal; söz verilen tarih/miktar mutlaka yazılır.
- Takip işi bitince `status: done` + `doneAt`; vazgeçilirse `cancelled` (silinmez).
- İleri tarihli randevu ("yarın 10:00 BTİ ile toplantı") → aktivite `status: "planned"` (+ `end`, `location`);
  gerçekleşince aynı kayıt `done` + `summary`, olmadıysa `cancelled`. Cockpit **Takvim** sekmesinde görünür.
- Görüşme Telegram'dan da gelebilir (sahadan): aynı kayıtlar açılır, `source` = `data/telegram/…` kaydı;
  cevap kısa düz metin — [core/AGENTS.core.md](../../AGENTS.core.md) "Telegram işi", [telegram.md](../telegram/telegram.md).

### 2.4 Proje yaşamı

- **Ne zaman açılır:** fırsat kazanılıp iş başladığında (`dealId` = o fırsat) ya da depoya kayıtsız giren,
  zaten sürmekte olan bir iş mail triyajında görüldüğünde (`dealId: null`). Numara:
  `nextNumber('data/projects','PRJ')` (§4).
- `companyId` müşteri; projede yazışan diğer firmalar (entegratör, ERP danışmanı, tedarikçi) `partnerIds`'e.
- `keywords[]`: proje/ürün adı gibi ayırt edici kelimeler (ör. `lumosis`) — konuda geçince yeni mail
  projeye kendiliğinden bağlanır. Genel kelime yazılmaz; aynı kelime fırsatta da varsa çakışma kuralı
  [mail.md](../mail/mail.md) §2 "Eşleştirme".
- `status`: `planned` → `active` → (`on-hold`) → `done` · vazgeçilirse `cancelled` (silinmez). Kapanan
  projeye anahtar kelimeyle mail bağlanmaz; destek/bakım sürüyorsa proje `active` kalır.
- Projenin ek işi/genişlemesi için açılan fırsata `projectId` yazılır; o fırsatın kendi yazışması fırsata
  bağlanır, projeye değil.

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `data/settings/pipeline.json` | aşama listesi, varsayılan olasılık, `staleDays` | — |
| `scripts/check-data.mjs` | kimlik/dosya adı, sözlük değerleri, kırık referans denetimi | — |
| `lib/mail/link.mjs` | otomatik eşleştirme (triyajdan önce) | [mail.md](../mail/mail.md) |

## 4. Uçlar ve veri sözleşmesi

Kayıt biçimleri: [data-model.md](../core/data-model.md) §3.1–3.4, proje §3.8. Numara almak için:
`node -e "import('./lib/store.mjs').then(s=>console.log(s.nextNumber('data/deals','DL')))"`
(takip işi için `data/tasks`, `T`; proje için `data/projects`, `PRJ`).

## 5. Konfigürasyon

`pipeline.json` → `stages[]` (`id`, `label`, `probability`, `closed`), `staleDays` (varsayılan 14).

## 6. Tuzaklar ve alınmış kararlar

- **Belirti:** aynı firma iki kez açılmış (`acme` ve `acme-textil`). **Sebep:** triyajda arama
  yapılmadan yeni firma açıldı. **Çözüm:** yeni firma açmadan önce ad, alan adı ve kişi e-postası
  `data/companies` içinde aranır (`grep -ril "<alan adı>" data/companies`). Yinelenen bulunursa
  biri `passive` yapılır, `notes`'a "yerine bkz. <id>" yazılır, bağlar taşınır.
- **Karar:** CRM için komut/arayüz yazılmadı — ajan JSON'u doğrudan yazar; kural bu dokümanda,
  doğrulama `check-data`'da. Komut eklemek her ajanın aynı şeyi yapmasını sağlamaz, kural sağlar.
- **Karar:** olasılık fırsat bazında elle verilebilir (`probability`), boşsa aşama varsayılanı.
- **Belirti (2026-10-26, kullanıcı):** "her şey fırsat demek değil" — Lumosis MES projesinin rapor, toplantı,
  veri dosyası ve ekipman talebi mailleri teklif fırsatı DL-2026-0001'in geçmişinde görünüyordu. **Sebep:**
  depoda yürüyen iş kavramı yoktu; eşleştirici ve ilk triyaj her müşteri mailini tek açık fırsata bağladı.
  **Çözüm:** proje kaydı + talep (`task.type: request`), triyajda bağlam kararı (§2.1 adım 2), eşleştiricide
  tahmin yok. Reddedilen: talebi ayrı kayıt türü yapmak (yaşamı takip işiyle aynı, Takip sekmesinde görünmesi
  gerekiyor); her talebi fırsat yapmak (huniyi şişirir, kapsam içi isteğin satış olasılığı yoktur).

- **Karar (2026-10-27, kullanıcı):** kişi ünvanı mail imzasından triyajda ajan tarafından doldurulur (§2.1 adım 1);
  ayrıştırıcı kod yazılmadı. **Sebep:** imza biçimleri serbest (yıldızlı, simgeli, iki dilli, tümü büyük harf);
  ajan triyajda maili zaten okuyor. **Tuzak:** imzalar kopyalanır — gerçek veride bir kişinin imzasındaki adres
  başka çalışanınkiydi, bir mailin sonundaki imza ise alıntılanan başka kişiye aitti; bu yüzden yalnız
  gönderenin kendi yazdığı kısım kanıttır. İlk geriye dönük doldurma: bir müşteride 18 kişiden 7 ünvan, 2 ad.

## 7. Doğrulama

`node bin/sa.mjs check` yeşil; cockpit'te kayıt görünür (sunucu açıksa anında).

## 8. Açık işler

- [ ] Mevcut müşteri listesinin içe aktarımı — `docs/plans/devreye-alma.md` Faz 3
