# Mail arşivi

> Satış maillerini IMAP'ten depoya çeker ve firmaya, kanıt varsa fırsata ya da projeye eşler; ajanın triyaj girdisidir.

| Alan | Değer |
|---|---|
| Kapsam | `data/mail/**` · `sa mail fetch\|backfill\|route\|link\|unmatched\|pending\|skipped\|junk\|spam\|notspam\|attcheck\|test` |
| Kod | `lib/mail/config.mjs` · `lib/mail/fetch.mjs` · `lib/mail/filter.mjs` · `lib/mail/link.mjs` · `lib/mail/spamlist.mjs` · `lib/mail/spam.mjs` · `lib/mail/att/*` ([mail-preview.md](mail-preview.md)) |
| Veri | yazar: `data/mail/<hesap>/**` (**git dışı**), `data/mail/<hesap>/state.json` + `spam.json` (git dışı), `.runtime/mail/<hesap>/skipped.jsonl`, `data/settings/spam-list.json` (**git'te**) · okur: `data/companies`, `data/deals`, `data/projects`, `data/documents` |
| Konfigürasyon | `config/mail.json` (sırsız) · `.env` → `accounts[].passwordEnv` adındaki değişken |
| Durum | 🟢 Aktif — gerçek hesapla (`main`, hosting IMAP/Dovecot) ilk çekim 2026-10-21: 68 mail kaydedildi, 35 elendi; filtre sentetik + gerçek maillerle doğrulandı |
| Güncelleme | 2026-11-24 |

## 1. Amaç

Satış yazışmaları firmanın en değerli satış belleğidir ama mail sunucusunda kalırsa ajanlar
göremez. Bu modül her senkronda yeni mailleri (gelen + giden) çeker, her maili bir JSON
dosyası olarak saklar, ekleri sınır dahilinde kaydeder ve maili deterministik kurallarla
firmaya, **kanıt varsa** fırsata ya da devam eden projeye bağlar. Her mail fırsat değildir: kanıt yoksa
mail yalnız firmaya bağlanır. Triyajı yapılmamış her mail **triyaj** bekler: ajan okur, bağlamı verir
(fırsat / proje / proje talebi / yalnız firma), yeni firma/kişi/fırsat/iş açar ya da yok sayar
([crm.md](../crm/crm.md) §2).

İki sınır (2026-10-21, kullanıcı kararı): **mail içeriği depoya girmez** — `data/mail/**` git
dışıdır, gövde ve ekler yalnız çeken makinede durur; **spam/bülten/tehlikeli mail hiç kaydedilmez** —
sunucunun spam/antivirüs işaretleri ve yerel kara liste diske yazılmadan önce uygulanır.

**Spam klasörü** (2026-10-23, kullanıcı isteği): sunucudaki spam klasörü (`\\Junk`, burada `INBOX.spam`)
cockpit'te görünür — yalnız kimden/konu/tarih/neden, gövde inmez. Elenen spam/kara liste/tehlike mail
sunucuda da spam klasörüne taşınır. Cockpit'te (ya da `sa mail spam|notspam`) tıklanarak
**spam / spam değil** denir; karar sunucunun spam kararının yanında duran **yerel spam listesine**
(`data/settings/spam-list.json`) yazılır ve sonraki maillere de uygulanır.

## 2. Mimari ve veri akışı

```
IMAP kutusu ──(UID > lastUid)──▶ simpleParser ──▶ filter ──ok──▶ data/mail/<hesap>/YYYY/MM/<YYYYMMDD-HHmm>-<id10>.json  (git dışı)
                                                   │             └▶ ekler (tür doğrulamalı): …/MM/att/<id10>/<dosya>
                                                   └─spam/bulk/danger/blocked──▶ .runtime/mail/<hesap>/skipped.jsonl (yalnız kimden/konu/neden)
state.json ◀── kutu başına { uidValidity, lastUid, lastRun }   (git dışı, makineye özel)
link: firma = kişi e-postası → alan adı → zincir · bağlam = konuda no → yazışma zinciri → anahtar kelime (tahmin yok)

Hesap turu (fetchAccount):
  1. spam klasörünü tara (zarf + başlık, artımlı) ──▶ "spam değil" listesindekileri gelen kutusuna taşı
  2. kutuları çek (yukarıdaki akış; 1'de geri alınanlar bu adımda kaydedilir)
  3. skipped.jsonl'de spam/blocked/danger olup yerinde duranları spam klasörüne taşı (movedTo / gone)
  4. spam klasörünü yeniden tara (yalnız yeni uid'ler) ──▶ data/mail/<hesap>/spam.json
```

- **Kimlik:** `id` = `sha1(Message-ID)` ilk 16 hane (Message-ID yoksa tarih+gönderen+konu).
  Dosya yolu tarih + id'den türediği için aynı mail iki kez yazılmaz (Gelen + Gönderilmiş'te
  aynı mail, iki makinede çalışan senkron).
- **Kaldığı yer** `state.json` makineye özeldir (git dışı); her makine kendi arşivini çeker.
  `UIDVALIDITY` değişirse kutu baştan taranır, yinelenenler dosya varlığıyla atlanır.
- **Git'e ne girer:** mailden türeyen hiçbir şey girmez. Firma/kişi/fırsat/takip işi kayıtları
  (triyajın ürünü) girer; takip işindeki `source` yolu başka makinede dosyasız kalabilir, normaldir.
- **Filtre sırası** (`lib/mail/filter.mjs`, giden kutusu hariç): sunucu antivirüs başlığı → `danger`;
  sunucunun **kararı** (`X-Spam-Flag: YES`, `X-Spam-Status: Yes`, `X-MailScanner-SpamCheck: spam`) ya da
  konu işareti (`***SPAM***`, `{Spam?}`, `[SPAM]`, `{Disarmed}`) → `spam`; `spam.blockFrom/blockSubjects`
  → `blocked`; `List-Unsubscribe`/`List-Id` → `bulk` (gönderen bilinen kişi ya da firma alan adıysa
  **elenmez**). Ham `X-Spam-Score` yalnız karar başlığı hiç olmayan sunucuda kullanılır (§6).
  Elenen mailin hiçbir parçası diske yazılmaz; `lastUid` yine ilerler. Yerel spam listesi
  (`data/settings/spam-list.json`): `allow` ("spam değil") antivirüsten hemen sonra gelir ve sunucunun
  spam kararını, kara listeyi, bülten filtresini geçersiz kılar — **tehlikeyi değil**; `block` ("spam")
  kara listeyle aynı sırada → `blocked`. Eşleşme tam adres ya da `@alanadi`.
- **Spam klasörü:** elenen spam/kara liste/tehlike sunucuda spam klasörüne taşınır (taşımadan önce
  doğrulanır), spam klasörü gövdesiz indekslenir — ayrıntı [mail-spam.md](mail-spam.md).
- **Ek güvenliği** (kaydedilen mailde): çalıştırılabilir içerik türü, ad içinde herhangi bir yerde
  tehlikeli uzantı (`fatura.exe.pdf`), uzantı ile dosya imzası uyuşmazlığı (`.pdf` ama `%PDF` değil)
  → ek kaydedilmez, kayıtta `skipped: "<neden>"` kalır. **Office içi de denetlenir** (2026-10-26): VBA/XLM
  makro, ActiveX, OLE paketi, DDE, uzaktan şablon ya da açılamayan Office dosyası → kaydedilmez; eski arşiv
  `sa mail attcheck` ile taranır — ayrıntı [mail-preview.md](mail-preview.md). HTML gövde hiç saklanmaz.
  Ekler veri olarak durur; ajan eki **açmaz/çalıştırmaz**, yalnız adını ve türünü okur. Kullanıcı eki
  cockpit'te **Önizle** ile görür — dosya çalıştırılmaz, uygulamada açılmaz ([mail-preview.md](mail-preview.md)).
- **Yön:** kutu ayarındaki `direction`; yoksa gönderen hesabın kendi adresiyse `out`.
- **Eşleştirme** (`lib/mail/link.mjs`, 2026-10-26). *Firma:* karşı taraf adresi (gelende gönderen + cc,
  gidende alıcı + cc) kişi e-postasında → firma alan adında (genel sağlayıcı hariç) → bulunamazsa
  yazışma zincirindeki atanın firması (`matchedBy: thread`). *Bağlam* (fırsat **ya da** proje, tektir)
  yalnız kanıtla, sırayla (`contextBy`): `ref` — konuda `DL-…`, `PRJ-…` ya da belge no (belgenin fırsatı,
  fırsatı yoksa projesi); `thread` — `inReplyTo`/`references` bağlı bir maile gidiyor (en yakın ata önce);
  `keyword` — konuda, firmanın açık projelerinden (müşteri ya da `partnerIds`) ve açık fırsatlarından
  **tam olarak birinin** `keywords[]`'ü kelime sınırıyla geçiyor (Türkçe katlanır: LUMOSİS = Lumosis).
  Proje + o projeye ait (`projectId`) tek fırsat birlikte eşleşirse fırsat seçilir; başka çoklu eşleşmede
  bağlam boş kalır. `linkAll` mailleri tarih sırasıyla işler, zinciri aynı turda kurar; `--all` otomatik
  bağları yeniden hesaplar, artık eşleşmeyenin eski bağını siler, `manual` bağa dokunmaz.

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `lib/mail/config.mjs` | `config/mail.json` + `.env` yükleme | — |
| `lib/mail/fetch.mjs` | IMAP bağlantısı, kutu çözümü (`specialUse`), artımlı çekim, ek kaydı, `testAccount` | `maxPerRun` ile tur başına sınır; her mailden sonra `lastUid` ilerler; `storeMessage` test için dışa açık |
| `lib/mail/filter.mjs` | `classifyMail` (spam/bulk/danger/blocked), `attachmentDanger` (tür/imza/uzantı), `logSkipped`/`listSkipped` | ayar: `config/mail.json` → `spam`; kayıt `.runtime/mail/<hesap>/skipped.jsonl` (1 MB'da `.1`'e döner) |
| `lib/mail/link.mjs` | `buildIndex` · `matchMail` · `linkAll` · `unmatchedMails` | `matchedBy: "manual"` olan bağa hiçbir zaman dokunmaz |
| `lib/mail/spamlist.mjs` · `lib/mail/spam.mjs` | yerel spam listesi, spam klasörü görünümü, spam / spam değil işlemleri | [mail-spam.md](mail-spam.md) §3 |
| `lib/mail/att/*` | Office içi denetim (zip, OLE, xlsx/xls/docx okuyucu), PDF ön taraması, ek önizleme, `attcheck` | [mail-preview.md](mail-preview.md) §3 |

## 4. Uçlar ve veri sözleşmesi

Mail kaydı:

```json
{
  "id": "b2c3d4e5f6071829", "messageId": "<…>", "account": "main", "mailbox": "INBOX", "uid": 102,
  "direction": "in", "date": "2026-10-20T06:15:00Z",
  "from": { "name": "Omar Hassan", "address": "omar@nileweaving.example" },
  "to": [ { "name": "", "address": "sales@…" } ], "cc": [],
  "subject": "Discount request — final", "snippet": "…", "text": "…", "truncated": false,
  "attachments": [ { "filename": "LC-draft.pdf", "size": 84211, "contentType": "application/pdf", "path": "data/mail/main/2026/10/att/b2c3d4e5f6/LC-draft.pdf" } ],
  "inReplyTo": null, "references": [],
  "link": { "companyId": "nile-weaving", "dealId": "DL-2026-0002", "projectId": null, "matchedBy": "domain", "contextBy": "ref" },
  "triage": null,
  "fetchedAt": "2026-10-20T06:30:00Z"
}
```

- `link.matchedBy` (firma nasıl bulundu): `contact` · `domain` · `document-ref` · `thread` · `manual` (ajan/insan bağladı).
- `link.dealId` / `link.projectId`: bağlam — en fazla biri dolu; ikisi de boşsa mail yalnız firmaya bağlıdır.
  `link.contextBy` (bağlam nasıl bulundu): `ref` · `thread` · `keyword` · `null`. Elle bağda yazılmaz.
- `triage`: `null` (bekliyor) · `{ status: "done"|"ignored", by, at, note }`.
- Ekte `path: null` + `skipped: "<neden>"` → kaydedilmedi (boyut, uzantı, kayıt kapalı, güvenlik — nedenler [mail-preview.md](mail-preview.md) §4).

Komutlar: `sa mail fetch [--account id]` · `sa mail link [--all]` · `sa mail unmatched [--limit n]` ·
`sa mail pending [--limit n]` (triyajı yapılmamış bütün mailler, bağıyla — ajan triyajı) ·
`sa mail skipped [--account id] [--limit n]` (filtrenin elediği mailler: tarih, kimden, konu, neden) ·
`sa mail test [--account id]` (kutuları listeler, yazmaz) ·
`sa mail route [--dry-run]` (yönlendirme kurallarını geriye dönük uygular: arşivdeki ve daha önce elenmiş — spam klasörüne
taşınmış olanlar dahil — kurala uyan mailleri sunucuda kuralın klasörüne taşır, yerel kopyayı ve ekleri siler; senkron
kilidiyle çalışır) ·
`sa mail backfill --since YYYY-MM-DD [--until YYYY-MM-DD] [--company id[,id]] [--match adres|alan] [--mailbox yol[,yol]] [--dry-run]`
(2026-10-28: **geçmişe dönük çekim** — `lastUid`'e dokunmaz; tarih aralığında ve verildiyse firmanın alan adı + kişi
adresleriyle gönderen/alıcı/bilgi olarak yazışılmış mailler; kayıtlı mail zarfından tanınıp indirilmeden atlanır; filtre
normal çekimle aynı; `--mailbox` yapılandırma dışı kutu (Arşiv) — yön gönderenden; `--dry-run` kutu ve ay başına sayar,
yazmaz; bitince `mail link`) · `sa mail attcheck [--fix]` (kayıtlı ekleri yeniden denetler, [mail-preview.md](mail-preview.md) §4). `fetch` sonucu: `{ id, new, skipped: { spam, bulk, danger, blocked, skipFrom, parseError }, junk: { mailbox, items, rescued, moved } }`;
parolası bu makinede olmayan hesap `{ id, new: 0, notHere: "…" }` döner (hata değildir, aşağıda §5).

Spam komutları `sa mail junk|spam|notspam` ve `data/settings/spam-list.json` biçimi: [mail-spam.md](mail-spam.md) §4.

## 5. Konfigürasyon

`config/mail.json`:

| Anahtar | Anlam |
|---|---|
| `accounts[].id` | klasör adı (`data/mail/<id>`) — sonradan değiştirilmez |
| `accounts[].enabled` | `false` → senkron atlar |
| `host`, `port`, `secure`, `user` | IMAP sunucusu (Gmail: `imap.gmail.com` 993; Yandex: `imap.yandex.com`; hosting: panelden) |
| `passwordEnv` | `.env`'deki değişkenin **adı** (değer asla buraya yazılmaz) |
| `addresses` | hesabın kendi adresleri (yön tespiti) |
| `mailboxes[]` | `{ "specialUse": "\\Inbox" \| "\\Sent", "direction" }` ya da `{ "path": "INBOX.Sent" }` |
| `since` | ilk çekimde ne kadar geriye gidilir |
| `maxPerRun` | tur başına en fazla mail (ilk çekimi birkaç tura böler) |
| `attachments.save/maxBytes/extensions` | ek kaydı (varsayılan 5 MB, belge/görsel uzantıları) |
| `textMaxChars` | gövde kırpma (varsayılan 20 000) |
| `skipFrom` | hiç saklanmayacak sistem göndericileri (adres alt dizesi; `skipped.jsonl`'e de düşmez) |
| `route[]` | **Yönlendirme** (2026-10-28): `{ name, mailbox, match: [koşul…] }` — satışla ilgisiz, spam olmayan gelen mail (banka bildirimi, iş başvurusu) arşive alınmaz, `skipped.jsonl`'e `verdict: "routed"`, `routeTo` ile düşer, turun sonunda sunucuda `mailbox`'a taşınır (yoksa açılır). Koşullardan biri tutarsa kural tutar; koşulun alanlarının hepsi tutmalı: `from[]` (adres parçası), `subject[]` (konuda kelime başı, Türkçe katlanır), `freeMail: true` (gönderen `freeDomains`'te). Spam/bülten denetiminden **önce** uygulanır; giden mail yönlendirilmez. Kurallar `lib/mail/route.mjs` (saf). Var olan maillere `sa mail route` |
| `spam.useServerFlags` | sunucunun spam/antivirüs başlıklarına ve konu işaretlerine güven (varsayılan `true`) |
| `spam.scoreThreshold` | ham `X-Spam-Score` eşiği — **yalnız** `X-Spam-Status/Flag` başlığı olmayan sunucuda (varsayılan 5; `0` kapalı) |
| `spam.subjectMarkers` | konu başında/içinde sunucu işareti: `***SPAM***`, `{Spam?}`, `[SPAM]` (`{Disarmed}` **değil** — §6, 2026-10-26) |
| `spam.skipBulk` | `List-Unsubscribe`/`List-Id` olan maili ele (bilinen kişi/firma hariç) |
| `spam.blockFrom` | yerel kara liste — gönderen adı **ya da** adresinde alt dize (`"| reviews"`, `"@spamci.example"`) |
| `spam.blockSubjects` | yerel kara liste — konuda alt dize |
| `spam.moveToJunk` | `true` (varsayılan): elenen spam/blocked/danger sunucuda spam klasörüne, "spam değil" listesindekiler spam klasöründen gelen kutusuna taşınır. `false`: sunucuda hiçbir taşıma yapılmaz (spam klasörü yine taranır) |
| `spam.junkMailbox` | spam klasörünün yolu; boş = sunucunun `\\Junk` özel kutusu |
| `spam.scanJunk` | spam klasöründe indekslenen en yeni mail sayısı (varsayılan 300) |
| `freeDomains` | alan adıyla eşleştirmede yok sayılan genel sağlayıcılar |

`.env` değişken adı kuralı: `MAIL_<HESAP-ID BÜYÜK HARF>_PASSWORD` (`passwordEnv` serbesttir, kural
okunabilirlik içindir). Sağlayıcı sunucu adları/portları (IMAP · SMTP · POP3) ve parola türü
(uygulama şifresi / OAuth2) tablo olarak [`.env.example`](../../../.env.example) içinde yorum satırıdır;
tek kaynak odur, burada tekrarlanmaz. `.env` her `sa` komutunda yüklenir (`bin/sa.mjs` → `loadEnv`),
`SA_CHROME` ve `SA_IMAP_DEBUG` de oradan gelebilir; `SA_DATA_DIR`/`SA_CONFIG_DIR` ise modül yüklenirken
okunduğu için `.env`'den **gelmez**, komut satırında verilir.

Gmail: hesapta 2 adımlı doğrulama + **uygulama şifresi**. Microsoft 365/Outlook: OAuth2 gerekir —
plan (`docs/plans/mail-oauth.md`).

**Aynı depoyu paylaşan birden fazla kişi / makine.** `config/mail.json` ortaktır ve herkesin hesabını
listeler; parola makineye özeldir (`.env`). Senkron, parolası bu makinede olmayan hesabı **sessizce
atlar** (`notHere`), hata saymaz — böylece A'nın makinesi yalnız A'nın kutusunu, B'ninki yalnız
B'ninkini çeker. Mail arşivi makine yerel olduğu için her makinenin cockpit'i kendi çektiği kutuları
gösterir; triyajın ürünü (firma, kişi, iş) ve `spam-list.json` git üzerinden paylaşılır. `--account <id>`
ile açıkça istenen hesapta parola yoksa hata verilir.

## 6. Tuzaklar ve alınmış kararlar

- **Belirti (2026-11-24):** sunucunun işaretlemediği soğuk satış/oltalama mailleri ve sistem bildirimleri triyaj
  kuyruğunu dolduruyordu (50 bekleyenin 11'i spam, 21'i bildirim/bülten); iş başvurusu konuda "başvuru/cv" geçmediği
  için arşive girdi. **Çözüm:** `spam.blockFrom` görünen ad kalıpları (kendi alan adımızı ya da bilinen markayı taklit
  eden "cPanel on …", "One Drive", "IT Administrator…"), `spam.blockSubjects` (hesap doğrulama, PCB tedarik
  kalıpları), `skipFrom` sistem göndericileri, başvuru kuralına meslek/pozisyon kelimeleri (yalnız kişisel adresle).
  **Tuzak:** kendi adresimizi taklit eden oltalama mailine `sa mail spam` gönderen adresini kara listeye yazar —
  kendi adresimiz listeye girer; bu durumda liste satırı silinir, kalıp `blockFrom`'a (görünen ad) yazılır.
  Reddedilen: bildirimler için yeni sunucu klasörü (`route`) — kullanıcı istemedi, `skipFrom` mail kutuda kalır.

- **Belirti:** mail aktivite listesinde iki kez görünüyor. **Sebep:** çekilen maili aktivite olarak
  kopyalamak. **Çözüm:** mail aktiviteye kopyalanmaz; zaman çizelgesi iki kaynağı birleştirir.
- **Belirti:** `gmail.com`'dan yazan her kişi aynı firmaya bağlanıyor. **Sebep:** alan adı eşleşmesi.
  **Çözüm:** `freeDomains` alan adı eşleşmesinden çıkarılır; bu kişiler `contacts[].email` ile eşleşir.
- **Belirti:** ilk çekim yarıda kesilince sonraki tur baştan başlıyor. **Çözüm:** `lastUid` her
  mailden sonra ilerler ve `state.json` her kutudan sonra yazılır.
- **Belirti (2026-10-28):** `since` tarihini geri almak eski mailleri getirmiyor. **Sebep:** çekim `lastUid`'ten
  ileri gider; `since` yalnız ilk çekimde (kaldığı yer boşken) kullanılır. **Çözüm:** `sa mail backfill` — ayrı arama,
  kaldığı yeri bozmaz, firma süzgeciyle yalnız gereken yazışmayı alır (tüm kutuyu yıllar geriye çekmek arşivi ve
  triyaj yükünü şişirirdi). İlk kullanım: bir müşterinin 2026-06…09 arası 76 maili.
- **Karar (kullanıcı, 2026-10-28):** iş başvuruları ve banka hesap hareketi mailleri satış arşivine girmez, sunucuda
  ayrı iki klasöre (`INBOX.Başvurular`, `INBOX.Banka`) taşınır — Katip yalnız Gelen + Gönderilmiş'i okuduğu için orada
  bir daha görünmez, mail sunucuda/telefonda durur. Başvuru kuralı **konu + kişisel adres** ister: kurum adresinden
  gelen "proje başvurusu" (Teknopark, TÜBİTAK) taşınmasın. Paraşüt yalnız "banka işlemi" konusuyla (faturaları kalır).
  Reddedilen: cPanel süzgeci (kullanıcının panelde kurması gerekirdi, kural depoda görünmezdi), `skipFrom` (mail
  sunucuda Gelen kutusunda kalırdı). İlk uygulama: 31 banka + 7 başvuru taşındı; spam klasörüne düşmüş 13 Paraşüt
  bildirimi orada artık yoktu (`gone`).
- **Belirti:** Message-ID'siz mail (bazı bildirimler) spam klasörüne taşınınca bulunamıyordu (uid değişir).
  **Çözüm:** `locateUid` son çare gönderen + ±1 gün + aynı konu (tek eşleşme) ile arar.
- **Karar:** HTML gövde saklanmaz (yalnız düz metin; `mailparser` HTML'den metin üretir) — depo
  boyutu ve okunabilirlik. Orijinal mail sunucuda kalır.
- **Belirti:** sunucu girişi reddedince yalnız "Command failed" görünüyordu; zaman aşımında süreç çöküyordu.
  **Sebep:** `imapflow` asıl cevabı `responseText`'te taşır ve dinleyicisiz `error` olayı süreci düşürür.
  **Çözüm:** `imapError()` sunucu cevabını gösterir; istemciye `error` dinleyicisi bağlanır (2026-10-20).
- **Karar:** eşleştirme yapay zekâ kullanmaz; belirsiz durum triyaja bırakılır (yanlış bağ, bağsızlıktan zararlı).
- **Belirti (2026-10-26, kullanıcı):** "mailler otomatik fırsata bağlanmış ama hatalı" — bir müşterinin 24 mailinin
  24'ü teklif fırsatı DL-2026-0001'e bağlıydı; çoğu sürmekte olan bir MES projesinin yazışmasıydı.
  **Sebep:** son kural "firmanın tek açık fırsatı varsa ona bağla"; depoda proje kavramı yoktu, firma ile her
  yazışma o tek fırsata düşüyordu. **Çözüm:** proje kaydı (`data/projects/`, [data-model.md](../core/data-model.md)
  §3.8) ve kanıt sırası numara → yazışma zinciri → anahtar kelime; kanıtsız mail yalnız firmaya bağlanır,
  bağlamı triyajda verilir (`sa mail pending`). Reddedilen: "firmanın tek açık bağlamı (fırsat + proje = 1)
  varsa bağla" — aynı hata: model eksikken (proje açılmamışken) sessizce yanlış yere bağlar.
- **Karar:** POP3 desteklenmez (2026-10-21). POP3 yalnız gelen kutusunu verir, Gönderilmiş'i göremez,
  UID ile kaldığı yerden devam ve kutu seçimi yoktur, istemci ayarına göre sunucudan siler. Her
  sağlayıcıda IMAP var; `.env.example` POP3 adreslerini yalnız "neden kullanılmıyor" notuyla listeler.
- **Karar (kullanıcı, 2026-10-21): mail içeriği depoya girmez.** `data/mail/**` git dışına alındı
  (`.gitignore`); gövde, ekler ve `state.json` yalnız çeken makinede. Gerekçe: mail kişisel veri ve
  olası zararlı içerik taşır; depo GitHub'da ve şablon olarak paylaşılacak; git geçmişinden silmek
  geri alınamaz derecede zordur. Bedel: "başka makine kaldığı yerden devam eder" özelliği kalktı —
  her makine kendi arşivini çeker, triyaj işareti (`triage`) de yereldir; triyajın ürünü (firma,
  kişi, iş) zaten commit'lenir. Reddedilen: yalnız meta veriyi commit'lemek (konu/gönderen de kişisel
  veri; iki dosya biçimi bakım yükü). Depo geneli kaydı [decisions.md](../../../docs/decisions.md).
- **Karar (kullanıcı, 2026-10-21): spam hiç kaydedilmez.** Sunucunun işaretlediği mail (başlık ya da
  konu etiketi) ve yerel kara liste diske yazılmadan elenir; `triage: ignored` ile saklamak reddedildi
  (zararlı içerik diske inmesin, ajan okumasın). Bülten (`List-Unsubscribe`) de elenir ama bilinen
  kişi/firma istisnadır — müşterinin kampanya maili kaybolmasın. `{Disarmed}` (MailScanner tehlikeli
  HTML'i etkisizleştirdi) kullanıcı isteğiyle spam sayılır; gerçek bir müşteri maili bu etiketi alırsa
  `subjectMarkers`'tan çıkarılır. Yanlış elenen mail sunucuda durur: göndereni firmaya kişi olarak
  ekle (bülten istisnası) ya da kara listeden çıkar; yeniden çekmek için `state.json`'da o kutunun
  `lastUid`'ini geri al (yinelenenler dosya varlığıyla atlanır).
- **Belirti:** ilk gerçek çekimde gerçek muhataplar (puan 0.9) "X-Spam-Score 9 ≥ 5" diye elendi.
  **Sebep:** cPanel/Exim `X-Spam-Score`'u 10 katı tam sayı yazar (`55` = 5.5), kararı `X-Spam-Status:
  Yes/No` taşır. **Çözüm:** karar başlığı varsa yalnız ona bakılır; ham puan karar başlığı olmayan
  sunucuya kalır. Ayrıca `Precedence: bulk` bülten kuralından çıkarıldı — izin otomatik cevabı ve
  Gravatar gibi servis mailleri de taşıyor (2026-10-21). Yanlış elenenler `lastUid` sıfırlanıp
  yeniden tarandı; mevcut dosyalar atlandı.
- **Düzeltme (2026-10-26): `{Disarmed}` artık spam işareti değil.** Gerçek hesapta elenen 84 mailin 20'si
  bu etiketle gitti (Paraşüt, Fullstory, Netgsm, banka bildirimleri) ve 2026-10-23'ten beri sunucuda spam
  klasörüne de taşınıyordu. MailScanner bu etiketi "HTML'deki tehlikeli parçayı etkisizleştirdim" anlamında
  koyar, spam kararı değildir; gövde zaten düz metin saklanır, ekler ayrıca doğrulanır. Varsayılandan ve
  `config/mail.json`'dan çıkarıldı. Daha önce bu etiketle spam klasörüne taşınmış mailler orada durur;
  cockpit Spam klasöründe görünür, "Spam değil" ile geri alınır.
- **Belirti (2026-10-26, kod incelemesi):** ayrıştırılamayan tek bir mail kutuyu kilitlerdi — istisna kutu
  seviyesine fırlıyor, `lastUid` ilerlemiyor, aynı uid her turda yeniden patlıyor ve sonraki kutular (Sent)
  hiç çekilmiyordu. **Çözüm:** mesaj başına try/catch; bağlantı sağlamsa (`client.usable`) mail
  `parseError` olarak `skipped.jsonl`'e düşer ve `lastUid` ilerler; bağlantı koptuysa istisna yukarı çıkar,
  kaldığı yerden devam eder.
- **Belirti (2026-10-26):** `skipped.jsonl` 1 MB'ta `.1`'e döndürülünce oradaki "taşınmayı bekleyen" spam
  kayıtları `sweepToJunk` tarafından bir daha görülmüyordu. **Çözüm:** `listSkipped`/`rewriteSkipped` aktif
  dosya + `.1` üzerinde çalışır.
- **Belirti:** `.env`'e yazılan `SA_CHROME` `sa doc render`'da etkisizdi. **Sebep:** `.env` yalnız mail
  ayarı okunurken yükleniyordu. **Çözüm:** `bin/sa.mjs` başında `loadEnv()` (2026-10-21).

- **Karar (kullanıcı, 2026-10-23): spam klasörü görünür, sunucuda da taşınır, kendi listemiz olur** —
  gerekçe, reddedilenler ve tuzaklar [mail-spam.md](mail-spam.md) §6.
- **Karar (kullanıcı, 2026-10-26): Office ekinin içi çekimde denetlenir; denetlenemeyen kaydedilmez** —
  gerekçe, reddedilen kütüphaneler ve tuzaklar [mail-preview.md](mail-preview.md) §6.

## 7. Doğrulama

```bash
node bin/sa.mjs mail test            # bağlantı + kutu listesi
node bin/sa.mjs mail fetch           # yeni mailler; data/mail/<hesap>/… oluşmalı
node bin/sa.mjs mail link && node bin/sa.mjs mail unmatched && node bin/sa.mjs mail pending
node bin/sa.mjs mail skipped --limit 20   # filtre ne eledi, neden
SA_DATA_DIR=dev-docs/examples/data node bin/sa.mjs mail unmatched   # örnek: 1 eşleşmeyen mail
SA_IMAP_DEBUG=1 node bin/sa.mjs mail test                          # IMAP konuşmasını loglar
```

Gerçek hesap olmadan deneme (2026-10-20'de böyle doğrulandı): geçici bir klasöre `npm i hoodiecrow-imap`
ile test IMAP sunucusu (kullanıcı `testuser`, parola `testpass`), `SA_CONFIG_DIR=<klasör>/config`
(`secure: false`, port 1143) ve `SA_DATA_DIR=<örnek veri kopyası>`. Doğrulanan: tur başına sınır +
kaldığı yerden devam, `\\Sent` kutusunun bulunması ve `out` yönü, PDF ek kaydı, kişi ve belge
numarasıyla (`PI-…` → fırsat) eşleşme, yinelenen çekimin atlanması.

Filtre (2026-10-21) IMAP'siz, sentetik ham maillerle `storeMessage` üzerinden doğrulandı: `X-Spam-Flag`,
`***SPAM***`, `{Disarmed}`, `X-MailScanner-SpamCheck: spam` → elendi; `not spam` → kaydedildi; bülten
bilinmeyen gönderenden elendi, bilinen kişiden kaydedildi; `"Claire | Reviews"` `blockFrom` ile elendi;
antivirüs başlığı → `danger`; giden kutusu filtrelenmedi; ekler: gerçek PDF/XLSX/TXT kaydedildi,
`MZ` imzalı `.pdf`, `teklif.pdf.exe`, `zararli.exe.pdf`, `application/x-msdownload` atlandı.
Gerçek hesap (2026-10-21): kurumsal hosting sunucusu (`:993`, Dovecot); `mail test` kutuları listeledi (`INBOX`,
`INBOX.Sent`, `INBOX.spam` = `\\Junk`). İlk çekim `since: 2026-10-01`: 63 gelen + 5 giden kaydedildi,
17 spam (`X-Spam-Flag: YES` ve `{Disarmed}`) + 18 bülten (`List-Unsubscribe`) elendi; `git status` temiz.
Konusu `***SPAM***` olan mailler gelen kutusunda olsa da yazılmadı.

Spam klasörü ve düğmeler: [mail-spam.md](mail-spam.md) §7. Ek denetimi ve önizleme: [mail-preview.md](mail-preview.md) §7.

## 8. Açık işler

- [x] Gerçek hesapla ilk çekim (2026-10-21) — `docs/plans/devreye-alma.md` Faz 2
- [x] `{Disarmed}` `subjectMarkers`'tan çıkarıldı (2026-10-26, §6); daha önce taşınan 20 mail sunucunun spam
      klasöründe, cockpit'ten "Spam değil" ile geri alınır
- [x] Banka bildirimleri: `route` → `INBOX.Banka` (2026-10-28)
- [x] GitHub/Apple/Google Play/Zoom/Fullstory sistem bildirimleri `skipFrom`'a alındı (2026-11-24); npm bildirimi görülürse aynı yol
- [ ] 5 MB ek sınırı birkaç gerçek Excel/PDF'i atladı (`boyut sınırı`); `attachments.maxBytes` yükseltilsin mi?
- [ ] OAuth2 — `docs/plans/mail-oauth.md`
- [ ] Konu dizisi (thread) gruplaması `references` üzerinden — cockpit'te ? (eşleştirme zinciri 2026-10-26'dan beri kullanıyor)
