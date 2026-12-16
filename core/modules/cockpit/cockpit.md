# Cockpit — canlı satış panosu

> Satış/pazarlama verisini (huni, projeler, firmalar, takip, mail, belgeler, ajan günlüğü) tek sayfada gösteren, veri değişince sayfa yenilenmeden güncellenen yerel pano.

| Alan | Değer |
|---|---|
| Kapsam | `cockpit/index.html` (sayfa) · `cockpit/viewer/` + `cockpit/vendor/pdfjs/` (ek önizleme) · `cockpit/data.js` (üretilen, git dışı) · `node bin/sa.mjs cockpit build` · `node bin/sa.mjs cockpit serve` · `node bin/sa.mjs vscode install` |
| Kod | `lib/cockpit/build.mjs` (veri toplama + türetilmiş göstergeler) · `lib/cockpit/server.mjs` (yerel HTTP + SSE + dosya izleme) · `lib/vscode/` (VS Code çalışma alanı eklentisi + kurucu) |
| Veri | okur: `data/**`, `docs/AGENT-LOG.md`, `docs/plans/README.md`, `.runtime/last-sync.json`, `.runtime/schedule.json`, `.runtime/mail/*/skipped.jsonl`, `config/mail.json`, `output/documents/**`, `git log` · yazar: `cockpit/data.js`; spam düğmeleri üzerinden `lib/mail/spam.mjs` (spam listesi, mail dosyası, IMAP taşıma) |
| Konfigürasyon | `SA_DATA_DIR` · `SA_OUTPUT_DIR` · `SA_ROOT` (bkz. [data-model.md](../core/data-model.md) §5) · sunucu portu `--port` (varsayılan `4310`) |
| Durum | 🟢 Aktif |
| Güncelleme | 2026-12-15 |

## 1. Amaç

Firmanın satış belleği `data/` altında dosya dosya duruyor; cockpit bunu tek bakışta okunur hâle
getirir: açık huni (para birimi başına), bugün yapılacaklar, gecikmiş işler, vadesi geçmiş alacak,
eşleşmeyen mail, süresi dolan teklif, uzun süredir temas edilmeyen firma. Sayfa **salt okunur**dur —
kayıt değiştirmez; düzeltme her zaman ilgili JSON dosyasında yapılır (çekmecede dosya yolu yazar).
**Tek istisna** (2026-10-23, kullanıcı isteği): maillerde **spam / spam değil** düğmeleri — yalnız sunucu
kipinde, `POST /api/mail/spam` ile ([mail-spam.md](../mail/mail-spam.md)). Mail eklerinde **Önizle**
(2026-10-26, salt okunur): dosya çalıştırılmadan tablo/metin/görsel ya da köksüz sandbox iframe'de PDF —
[mail-preview.md](../mail/mail-preview.md).
Pano **canlıdır**: bir ajan ya da zamanlayıcı dosya yazdığında açık sayfa kendini yeniden çizer,
sekme/çekmece/süzgeç/kaydırma yerinde kalır, değişen satır kısa süre sarı vurgulanır.

## 2. Mimari ve veri akışı

```mermaid
flowchart LR
  D[data/** · AGENT-LOG · plans · .runtime/*.json] --> B[build.mjs collect + türetilmiş göstergeler]
  B -->|writeText, içerik aynıysa dokunmaz| J[cockpit/data.js]
  S[server.mjs fs.watch + tarama] -->|300 ms debounce, alt süreçte taze kod| B
  S -->|hash değişti: event data| P1[sayfa http://127.0.0.1:4310]
  J -->|4 sn'de bir script yeniden yüklenir| P2[sayfa file://]
```

- **Hesap build'de yapılır, sayfa yalnız çizer.** Para birimi başına toplamlar (`kpi.pipelineOpen`,
  `pipelineWeighted`, `wonMonth`, `wonQuarter`, `receivable`, `overdueReceivable`), dikkat listeleri
  (`lists.*` — kimlik dizileri), firma başına son temas, fırsat "sahipsiz" işareti, teklif süresi,
  fatura gecikmesi. Belge toplamları `lib/documents/calc.mjs` ile — belge render'ıyla aynı fonksiyon.
- **İki canlılık kipi, tek sayfa:**
  - *Sunucu kipi* (`cockpit serve`): `EventSource('/events')`. Bağlanınca `hello` (hash) gelir; hash
    sayfadakinden farklıysa `/api/data` çekilir. Sonraki her değişiklik `event: data` ile tam veri.
    Gösterge: **canlı (sunucu)**.
  - *Dosya kipi* (`cockpit/index.html` doğrudan açılır): `data.js?t=…` 4 sn'de bir script etiketiyle
    yeniden yüklenir, hash değiştiyse çizilir. `data.js`'yi güncel tutan sunucu ya da zamanlayıcıdır.
    Gösterge: **dosya izleniyor**. Okunamazsa / SSE koparsa **bağlantı koptu**.
- **Değişim tespiti:** her kayıt (`company:`, `deal:`, `project:`, `task:`, `mail:`, `doc:`, `act:`, `kpi:`,
  `stage:` anahtarlarıyla) JSON imzasıyla karşılaştırılır; değişenler `data-k` özniteliği taşıyan
  satır/kartta `flash` sınıfıyla vurgulanır.
- **Hash:** `generatedAt` hariç içeriğin sha1'i (16 hane). İçerik aynıysa `data.js` yeniden yazılmaz,
  dosyadaki `generatedAt` korunur → gereksiz tetikleme ve diff yok.

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `lib/cockpit/calendar.mjs` | `calendarEvents()` takvim olayları (saf; `test/calendar.test.mjs`), `toLocal()` ISO → yerel gün + saat | 2026-10-28 |
| `lib/cockpit/build.mjs` | `collect()` veriyi toplar ve türetir; `buildCockpit({ quiet })` → `{ file, data, hash, changed }`, `cockpit/data.js` yazar | Bozuk JSON listeyi düşürmez → `data.errors[]` (`{file, error}`), Günlük sekmesinde görünür |
| `lib/cockpit/server.mjs` | `serveCockpit({ port = 4310, open = false })` → `{ server, url, close }` | Yalnız `127.0.0.1`; port doluysa açıklayıcı hata fırlatır |
| `cockpit/index.html` | Tek dosya, bağımlılıksız vanilla JS; açık/koyu tema; ≤760 px telefon düzeni | Görsel dil: renk tokenları, Barlow Semi Condensed + IBM Plex yazı tipleri (fontlar Google Fonts; çevrimdışı sistem yazı tipine düşer) |
| `cockpit/data.js` | Üretilen veri: `window.__COCKPIT__ = {...}` | **git dışı** — her makinede yeniden üretilir |
| `cockpit/viewer/` · `cockpit/vendor/pdfjs/` | Ek önizleme: PDF görüntüleyici (köksüz iframe) ve gömülü pdf.js 6.4.299 | [mail-preview.md](../mail/mail-preview.md) §3 · sürüm `cockpit/vendor/pdfjs/VERSION.md` |

Sekmeler: **Özet** (KPI kutuları, bugün yapılacaklar + hafta sonuna kadar fırsat adımları, dikkat
listesi, son hareketler) · **Takvim** (2026-10-28: Pazartesi başlayan ay ızgarası, seçili günün listesi,
yaklaşan 14 gün, geride kalan; tür süzgeci — Görüşme · Talep · İş · Fırsat adımı · Belge vadesi · Proje; kesikli
kenar = planlanan görüşme, kırmızı = gecikmiş/sonucu yazılmamış, üstü çizili = bitmiş iş; olaya tıklayınca
kaydın çekmecesi; ay hücresinde görüşme satırı "Ziyaret: Firma" (konu tooltip'te; 2026-10-30, kullanıcı: günde 2-3 ziyaret, firma görünmeli) — ziyaret/toplantı turkuaz, telefon/e-posta pembe (`--remote`) boyalı, ızgara altında renk açıklaması; dar ekranda (≤760 px) nokta yerine yalnız firma adı, en çok 2 satır; adreste `m=YYYY-MM&d=YYYY-MM-DD`) · **Huni** (aşama sütunlu kanban; kırmızı kenar = sonraki adım tarihi geçti,
turuncu = sahipsiz; projenin ek işi olan fırsatın kartında proje adı) · **Projeler** (2026-10-26: satılmış,
yürüyen işler — fırsat değildir, hunide görünmez; durum, müşteri + ortaklar, açık talep, mail sayısı, son
temas; çekmecede künye, açık talepler, açık işler, ek iş fırsatları, kapananlar ve projeye bağlı
mail+aktivite+belge zaman çizelgesi; `kpi.activeProjects`, `kpi.openRequests`) · **Firmalar** (tip/ülke/metin süzgeci; çekmecede künye, kişiler, fırsatlar,
belgeler, açık işler, firmanın (müşteri ya da ortak olduğu) projeleri ve aktivite+mail+belge+fırsat geçmişi
birleşik zaman çizelgesi) · **Takip** (gecikmiş / bugün / bu hafta / sonra + kapananlar; müşteri talebi
"Talep" rozetiyle) · **Mailler** (Klasör: **Gelen kutusu** — eşleşmeyen / bağlı / incelendi / yok sayılan,
yön, hesap; **Bağlam** sütunu: fırsat ya da proje, çekmecede nasıl bulunduğu — konuda no / yazışma zinciri /
anahtar kelime — ya da "yalnız firma"; **Spam** — sunucunun spam klasörü + elenen spam, satırda
"Spam değil"; **Bülten** — elenen bültenler, "Spam" / "Spam değil"; mail çekmecesinde "⚑ Spam"; seçili
klasör adreste `f=spam|bulk`) · **Belgeler** (4 tip; tutar, bakiye, vade/geçerlilik; `output/documents`
altında basılı HTML/PDF varsa link) · **Günlük** (son senkron, zamanlayıcı, veri hataları, açık
planlar, AGENT-LOG, git geçmişi). Genel arama: `/` kısayolu; firma, kişi, fırsat, proje, belge no, iş, mail.
Sekme, Mailler klasörü ve açık çekmece URL'nin `#t=…&f=…&k=…&i=…` kısmında tutulur.

### VS Code çalışma alanı

Depo VS Code'da açılınca düzen: **sol kenar boş, ortada cockpit (dahili tarayıcı), sağda ajan sohbeti**.
Yalnız bu çalışma alanı (ve şablon kopyaları) için geçerlidir; başka klasörlerde hiçbir şey değişmez.

| Parça | Ne yapar |
|---|---|
| `.vscode/settings.json` | `workbench.startupEditor: none` (karşılama sekmesi yok) · `workbench.activityBar.location: top` (Explorer/Search simgeleri sol kenardan kalkar, sol panelin başlığına taşınır) · `workbench.secondarySideBar.defaultVisibility: visible` (sağ panel açık) |
| `.vscode/tasks.json` | **Komutsuz kurulum.** `runOn: folderOpen` görevi `sa vscode install --if-missing --exec ${execPath}` çalıştırır: klasörü açan editör VS Code ise ve eklenti yoksa kurar, varsa dosya kontrolüyle (~0,05 sn) çıkar; başka editörde (Antigravity IDE, Cursor…) hiçbir şey yapmaz. VS Code ilk açılışta "otomatik görevlere izin ver" diye bir kez sorar (`task.allowAutomaticTasks` kullanıcı ayarıdır, çalışma alanından açılamaz). Güvenilmeyen (restricted) çalışma alanında görev çalışmaz |
| `lib/vscode/extension/` | Küçük eklenti `katipdesk.katip-workspace`; `workspaceContains:cockpit/index.html` (npm düzeninde `node_modules/katipdesk/cockpit/index.html`) ile **yalnız bu depoda** etkinleşir: sol paneli kapatır (`workbench.action.closeSidebar`), cockpit'i açar, sağ paneli gösterir (`workbench.action.focusAuxiliaryBar`). Cockpit dahili tarayıcıda (`workbench.action.browser.open`) açılır. **Açılışta yinelenen sekme açılmaz** (0.6.0): VS Code önceki oturumun cockpit sekmesini kendisi geri yükler; eklenti en çok ~3 sn editörlerin gelmesini bekler, etiketi sayfa başlığı (`<title>`, "Satış Cockpit") olan sekme varsa yenisini açmaz, yalnız sunucuyu yoklar/başlatır. Sebep: `reuseUrlFilter` geri yüklenen sekmeyi açılış anında yakalamıyordu (VS Code 1.144, her açılışta ikinci sekme). Komutla açışta `reuseUrlFilter` geçerli. Cockpit **localhost'tan** açılır (`http://127.0.0.1:<config/automation.json → cockpit.port>`): sunucu yanıt vermiyorsa eklenti onu **kendisi başlatır** (0.5.0) — zamanlayıcının kaydettiği Node (`.runtime/schedule.json → node`), yoksa editörün kendi Node'u (`ELECTRON_RUN_AS_NODE`); süreç pencereye bağlıdır, pencere kapanınca durur, çıktısı "Katip" çıktı panelindedir. Zamanlayıcı kuruluysa sunucu zaten çalışır, yalnız yoklanır. Başlatılamazsa `file://` (salt okunur). Dahili tarayıcı yoksa (Antigravity IDE, eski VS Code) eklenti **hiçbir şey yapmaz**, düzen de değişmez. Komutlar: "Katip: Cockpit'i aç", "Katip: Çalışma düzenini uygula" |
| `lib/vscode/install.mjs` | `sa vscode install` → `.runtime/vscode/*.vsix` üretir (bağımlılıksız zip) ve makinedeki **VS Code** kurulumlarına kurar (uygulama klasöründeki `product.json` → `applicationName` `code`/`code-insiders`, CLI + `~/.<dataFolderName>/extensions`). `--exec <editör yolu>` yalnız o editör (VS Code değilse atlanır), `--cli <yol>` / `SA_VSCODE_CLI` elle verilen herhangi bir CLI (deneme için), `--if-missing` aynı sürüm kuruluysa atla. `sa vscode uninstall` kaldırır |

CLI ile kurulan eklentiyi açık pencere yeniden yüklemeden etkinleştirir (2026-10-23 VS Code 1.143 logunda
`_doActivateExtension … startup: false`); **sürüm yükseltmesi** ise pencerenin yeniden yüklenmesini ister.

Eklenti ayarları (Ayarlar → Workspace → "Katip"): `katip.startup.openCockpit`, `katip.startup.hideSideBar`,
`katip.startup.showChat`, `katip.cockpit.startServer` (hepsi `true`), `katip.cockpit.url` (boş = localhost,
sunucu yoksa başlatılır; o da olmazsa `file://…/cockpit/index.html`; elle adres de yazılabilir). Sol panel `Cmd/Ctrl+B` ile, Explorer `Cmd/Ctrl+Shift+E` ile açılır.

## 4. Uçlar ve veri sözleşmesi

Sunucu uçları (`127.0.0.1:<port>`):

| Uç | Döner |
|---|---|
| `GET /` | `cockpit/index.html` |
| `GET /data.js` | üretilen veri dosyası |
| `GET /api/data` | aynı veri, JSON |
| `GET /events` | SSE: bağlanınca `event: hello` `{hash, generatedAt}`; değişince `event: data` (tam veri); 25 sn'de bir `: keepalive` yorumu; `retry: 3000` |
| `GET /output/...` | yalnız `OUTPUT` klasörü içindeki basılı belgeler (sayfadaki `../output/...` linkleri) |
| her uç | `Host` `127.0.0.1:<port>`/`localhost:<port>` değilse ya da istek başka siteden gelen okuma ise (`Sec-Fetch-Site: cross-site\|same-site`, gezinme hariç) → 403 |
| `GET /api/mail/att` · `GET /api/mail/att/raw` | Ek önizlemesi (JSON) ve yalnız PDF/görsel baytı (`Sec-Fetch-Dest` `empty`/`image`) — [mail-preview.md](../mail/mail-preview.md) §4 |
| `GET /viewer/*` · `GET /vendor/pdfjs/*` | Görüntüleyici + pdf.js statik kodu; köksüz iframe'den yüklendiği için `Access-Control-Allow-Origin: *`, `Sec-Fetch-Site` denetimi dışında (veri taşımaz); `pdf.html` sıkı CSP ile |
| `POST /api/mail/spam` | `{action: "spam"\|"notspam", ref}` → `{ok, message}` / `{ok: false, error}`. Tek yazma ucu: `Host` ve `Origin` `127.0.0.1:<port>`/`localhost:<port>` olmalı, `Content-Type: application/json` (değilse 403); işlemler sırayla. Ayrıntı [mail-spam.md](../mail/mail-spam.md) |

`data` nesnesinin üst alanları: `hash`, `generatedAt`, `today`, `weekEnd`, `month`, `quarterStart`,
`staleDays`, `noContactDays`, `seller`, `settings`, `kpi`, `lists`, `stages` (aşama başına
`count`/`totals`), `companies`, `deals`, `activities` (+ `status`, `end`, `location`), `tasks`, `calendar`
(olaylar: `{key, cat, kind, id, what, date, time, end, title, companyId, companyName, projectId, status, late}` —
`kind`+`id` çekmeceyi açar; `kpi.calendarToday`, `kpi.plannedUpcoming`), `products`, `documents`, `mails`
(metin ≤1500 karakter + `truncated`, `file` yolu), `mailAccounts`, `mailConfigured`, `spam` (`items[]`:
`{key, account, mailbox, uid, kind: spam|bulk, where: junk|box, date, from, subject, verdict, reason}` — gövde yok;
`accounts{}`: `{junk, scannedAt, spam, bulk}`), `agentLog`
(ilk 30 satır), `plans` (açık plan indeksi), `gitLog` (son 15), `lastSync`, `schedule`, `errors`.

Okunan `.runtime` dosyaları (senkron ve zamanlayıcı yazar):
`last-sync.json` → `{startedAt, finishedAt, ok, steps:{pull, mail:{accounts:[{id,new,error}]}, link:{matched,unmatched}, documents:{rendered}, commit:{files,sha}, push}, errors:[]}` ·
`schedule.json` → `{installedAt, platform, intervalMinutes, tasks:[{name, kind, detail}]}`. Yoksa `null`.

## 5. Konfigürasyon

- Eşikler `build.mjs` başında: `NO_CONTACT_DAYS = 45` (aktif müşteri/adayda "uzun süredir temas yok"),
  `EXPIRING_DAYS = 7` (teklif geçerliliği), `MAIL_TEXT_MAX = 1500`.
- "Sahipsiz fırsat" eşiği `data/settings/pipeline.json` → `staleDays` (varsayılan 14). Aşama listesi ve
  varsayılan olasılık da oradan; dosya yoksa yerleşik altı aşama kullanılır.
- Sunucu: `--port` (varsayılan 4310), `--open` tarayıcıda açar.

## 6. Tuzaklar ve alınmış kararlar

- **Sayfa paketten, veri depodan (2026-12-15):** sunucu `index.html`, `viewer/` ve `vendor/`'u paketten
  (`COCKPIT_APP` = `PKG/cockpit`), `data.js`'i çalışma deposundan (`ROOT/cockpit`) sunar; geliştirme
  deposunda ikisi aynı klasördür. npm ile kurulan depoda **yalnız sunucu kipi** çalışır: `file://` ile açılan
  sayfa `data.js`'i kendi yanında arar, paketin içinde ise `data.js` yoktur (VS Code eklentisi zaten sunucu
  kipini açar). Gerekirse `sa init` sayfayı depoya kopyalar (plan (`docs/plans/sablon-depo.md`) Faz 6).

- **Belirti (2026-10-30):** takvimde aynı görüşme iki kez görünüyor — biri saatli görüşme, biri saatsiz
  "Fırsat adımı". **Sebep:** görüşme kaydı (`status: planned`) açılırken fırsatın `nextStep/nextStepDate`'i de
  aynı güne yazılıyor (crm akışı ikisini birlikte ister); takvim ikisinden ayrı olay üretiyordu. **Çözüm:**
  `calendarEvents()` aynı fırsata (`dealId`) aynı yerel günde iptal edilmemiş bir görüşme varsa fırsat adımını
  çizmez; Huni ve Özet'teki sonraki adım değişmez. Reddedilen: ajanın `nextStepDate`'i boş bırakması — huni
  kartı ve gecikme uyarısı o alana bakar, kuralı her kayıtta hatırlamak gerekirdi.

- **Belirti:** sayfa her senkronda baştan yükleniyor, açık çekmece kapanıyor. **Sebep:** tam sayfa
  yenileme. **Çözüm:** veri script/SSE ile alınır, yalnız `#view` ve çekmece yeniden çizilir; odak,
  seçim, pencere/çekmece/kanban kaydırması çizimden önce kaydedilip sonra geri yüklenir.
- **Belirti:** `file://` ile açılan sayfa `fetch('data.json')` yapamıyor. **Sebep:** tarayıcılar
  `file://` altında fetch/XHR'ı engeller. **Çözüm:** veri JS dosyası (`data.js`) olarak yazılır ve
  `<script>` etiketiyle yeniden yüklenir — `file://` altında da çalışır.
- **Belirti:** veri aynıyken `data.js` her build'de değişiyor, izleyici kendini tetikliyor. **Sebep:**
  `generatedAt`. **Çözüm:** hash `generatedAt` hariç içerikten; hash aynıysa dosyaya dokunulmaz.
- **Belirti:** Linux'ta `fs.watch(recursive)` desteklenmeyebilir; yeni oluşan klasör kaçabilir.
  **Çözüm:** izlemenin yanında imza taraması (mtime+boyut) her zaman çalışır: watch kurulamadıysa 5 sn,
  kurulduysa 15 sn aralıkla.
- **Belirti:** `.runtime/` altındaki log/kilit dosyaları sürekli build tetikliyor. **Çözüm:** `.runtime`
  izleyicisi yalnız `last-sync.json` ve `schedule.json` adlarına tepki verir.
- Sunucu yalnız `127.0.0.1`'e bağlanır: pano mail metni ve müşteri verisi taşır, ağa açılmaz.
- Buluta yayın yok (AGENTS.md): cockpit Artifact'a ya da dış servise gönderilmez, yerel dosyadır.
- **Karar (kullanıcı, 2026-10-23): salt okunur sayfaya tek yazma ucu** — spam / spam değil. Sunucu
  kipinde çalışır (dosya kipinde tarayıcı yazamaz; düğme sunucu adresini ve `sa mail spam|notspam`
  komutunu gösterir). Bu yüzden VS Code eklentisi sunucu açıksa onu açar. Başka yazma (huni sürükleme vb.)
  bu kararın parçası değildir. Koruma: yalnız `127.0.0.1`, `Host`/`Origin` denetimi (DNS rebinding,
  başka site), JSON gövde zorunlu (basit form isteği ön kontrole takılır).
  **Güncelleme (kullanıcı, 2026-10-23):** dosya kipinde düğmeler çalışsın diye `file://` sayfaya gizli
  anahtarla CORS açmak yerine eklenti cockpit'i her zaman localhost'tan açar ve sunucuyu gerekirse
  başlatır — yeni saldırı yüzeyi yok, canlı (SSE) güncelleme de gelir. Reddedilen: anahtar + `Origin: null`
  CORS (korumalı iframe'ler de `null` taşır; anahtar dosyası bir sırrın daha yönetimi demek).
- **Belirti:** sunucu açıkken herhangi bir web sitesi `<script src="http://127.0.0.1:4310/data.js">` ile
  pano verisini (mail metinleri, firmalar) okuyabiliyordu; DNS rebinding ile de. **Sebep:** GET uçlarında
  köken denetimi yoktu. **Çözüm:** her uçta `Host` denetimi + başka siteden gelen okuma isteğine
  (`Sec-Fetch-Site`) 403; sayfaya gezinme serbest (2026-10-23).
- **Belirti:** "açılışta belirli bir sayfayı aç / sol paneli kapalı başlat" ayarı yok. **Sebep:** VS Code
  `startupEditor` yalnız sabit seçenekler alır, birincil yan panelin açılış görünürlüğü için ayar yoktur;
  `tasks.json` `runOn: folderOpen` yalnız kabuk komutu çalıştırır, editör komutu çalıştıramaz.
  **Çözüm:** `workspaceContains` ile yalnız bu depoda etkinleşen yerel eklenti (2026-10-23, VS Code 1.143).
  Editörler çalışma alanındaki eklentiyi kendiliğinden yüklemez; kurulumu `folderOpen` görevi yapar
  (komutsuz). Reddedilen alternatif: Marketplace/Open VSX'e yayın + `.vscode/extensions.json` önerisi —
  tek tıkla kurulur ama dış servise yayın gerektirir (kullanıcı kararı yok).
- **Belirti:** Antigravity IDE'de cockpit açılmadı ("sunucu yanıt vermiyor" uyarısı; sunucu `curl` ile
  200 dönerken). **Sebep:** VS Code 1.107 tabanlı, dahili tarayıcı yok; Simple Browser `file://` yükleyemez,
  `:4310` denemesi de orada başarısız oldu (kök sebep incelenmedi ⚠). **Karar (kullanıcı, 2026-10-23):**
  şimdilik **yalnız VS Code** — kurucu başka editöre kurmaz, eklenti dahili tarayıcı yoksa sessiz kalır.
  Ayrı uygulama **Antigravity 2.x** (`Antigravity.app`, ajan yöneticisi) VS Code çatalı değildir.
- Headless Chrome ile sunucu kipinde ekran görüntüsü alınamaz (açık SSE bağlantısı sayfayı "yükleniyor"
  tutar); görsel kontrol `file://` kipinde yapılır.
  **Güncelleme (2026-10-26):** bu yalnız `--screenshot` bayrağı için geçerli. DevTools protokolüyle
  (`--remote-debugging-port`, `Page.captureScreenshot`) sunucu kipinde de alınır; ek önizleme böyle doğrulandı.
  Aynı adrese açık kalan sekmelerin her biri bir SSE bağlantısı tutar; Chrome adres başına 6 bağlantı
  açtığı için 6+ sekmede yeni sekme yüklenmez — denemeler arasında sekmeleri kapat.
- **Tuzak (2026-10-26):** `SA_DATA_DIR` ile açılan cockpit (build ya da serve) **ortak** `cockpit/data.js`'i
  yazar; ilk yüklemede sayfa önce bu dosyayı gösterir, test verisi ancak SSE ile gelir. Gerçek veriyle başka
  bir sunucu da çalışıyorsa ikisi dosyayı sırayla ezer. Denemeden sonra `node bin/sa.mjs cockpit build`;
  tarayıcı denemesinde `data.js` isteği engellenir (`Network.setBlockedURLs`).
- **Belirti (2026-10-27):** Projeler sekmesi sunucu kipinde boştu, `file://` kipinde doluydu. **Sebep:** sunucu
  2026-10-26 20:41'de açılmıştı; `projects` alanını ekleyen build.mjs ondan sonra geldi, sunucu eski modülü
  bellekte tutuyordu (sayfa `index.html`'i her istekte diskten okuduğu için yeni sekme vardı, verisi yoktu).
  **Karar:** yeniden üretim `buildFresh` ile ayrı node sürecinde, her seferinde taze kodla; `lib/**` de izlenir,
  kod değişince veri yeniden üretilir. Yalnız ilk üretim ve `server.mjs`'in kendisi süreç içindedir —
  server.mjs/ek önizleme kodu değişirse sunucu yine yeniden başlatılmalı. Reddedilen: sunucunun kendini
  yeniden başlatması — launchd `keepAlive`, VS Code eklentisi ve cron `@reboot` aynı portu açar, çakışır.
- **Karar (kullanıcı, 2026-10-26): ek önizleme** — salt okunur yeni uçlar; ek hiçbir zaman indirilmez ya da
  uygulamada açılmaz. Gerekçe, izolasyon ve reddedilenler [mail-preview.md](../mail/mail-preview.md) §6.

- **Tuzak (2026-10-28):** başsız Chrome `--window-size=390,…` ile telefon ekran görüntüsü yanıltır — pencere
  ~500 px'in altına inmez, görüntü kırpılır ve sayfa "sağdan taşıyor" gibi görünür. Ölçüm ve görüntü
  390 px genişliğinde bir `<iframe>` içinde alınır (`documentElement.scrollWidth` = 390 → taşma yok).
  §8'deki "Mailler sağdan taşıyor" maddesi bu yüzden yanlış teşhis olabilir ⚠ doğrulanmadı (claude-opus-5.5, 2026-10-28).

## 7. Doğrulama

```bash
SA_DATA_DIR=dev-docs/examples/data node bin/sa.mjs cockpit build      # örnek veriyle data.js
SA_DATA_DIR=dev-docs/examples/data node bin/sa.mjs cockpit serve --port 4399
curl -s http://127.0.0.1:4399/api/data | head -c 200
curl -sN http://127.0.0.1:4399/events     # başka terminalde bir data/ dosyasını değiştir → event: data
```

Beklenen: örnek veride 5 firma, 6 fırsat, 1 gecikmiş iş, 1 eşleşmeyen mail, 1 vadesi geçmiş fatura,
1 süresi dolmak üzere teklif. Bozuk bir JSON eklendiğinde build düşmez, Günlük → Veri hataları'nda
görünür. Gerçek `data/` boşken build hatasız çalışır ve boş durum mesajları görünür
(ör. "Mail hesabı tanımlı değil — config/mail.json"). 2026-10-20'de üçü de doğrulandı.
Projeler (2026-10-26, gerçek veri, başsız Chrome `file://` ekran görüntüsü): Projeler sekmesinde PRJ-2026-0001
(5 açık talep), proje çekmecesinde talepler + ek iş fırsatı + 26 maillik zaman çizelgesi; Mailler'de Bağlam
sütunu; DL-2026-0001 çekmecesinde yalnız 2 fırsat maili ve "Proje: <proje> (ek iş)".

Takvim (2026-10-28, örnek veri + 2 planlanan görüşme, başsız Chrome `file://`): 1440 px'te ay ızgarası + gün listesi
+ yaklaşan + geride kalan (8: gecikmiş iş, geçen teklif/fatura vadesi, sonucu yazılmamış görüşme); 390 px'lik iframe'de
taşma yok, gün hücresinde noktalar. Gerçek veride: bir müşterinin 5 talebi vade günlerinde.
Takvim hücre satırı (2026-10-30, gerçek veri, başsız Chrome `file://`): 1440 px'te "Ziyaret: <firma>", "Telefon: <firma>" pembe; 390 px'te hücrede firma adı, uzun adlar 2 satır.

## 8. Açık işler

- [ ] Huni kartını sürükleyerek aşama değiştirme yok (bilinçli: sayfa salt okunur; yazma ajan/CLI işi — tek istisna spam düğmeleri).
- [ ] ≤760 px genişlikte Mailler sekmesinde süzgeç satırı ve tablo sağdan taşıyor (2026-10-23 ekran görüntüsünde, spam değişikliğinden önce de vardı); kök sebep incelenmedi.
- [ ] `SA_DATA_DIR` ile çalışan cockpit ortak `cockpit/data.js`'i ezer (§6) — veri klasörüne göre ayrı dosya düşünülebilir.
- [ ] Kur çevrimi yok — toplamlar para birimi başına ayrı gösterilir ([data-model.md](../core/data-model.md) §2).
- [ ] Çok büyük mail arşivinde (`data.js` > birkaç MB) sayfa ağırlaşır; Mailler sekmesi ilk 300 satırı
  çizer ama veri tamamı gömülür — SQLite sorgu indeksi gelince sunucu kipine sayfalama eklenebilir.
