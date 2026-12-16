# Mail — spam klasörü ve yerel spam listesi

> Sunucunun spam klasörünü cockpit'te gösterir, spam / spam değil kararını sunucuya (klasör taşıma) ve yerel listeye yazar.

| Alan | Değer |
|---|---|
| Kapsam | `sa mail junk\|spam\|notspam` · cockpit Mailler → Klasör: Spam / Bülten · `POST /api/mail/spam` |
| Kod | `lib/mail/spamlist.mjs` · `lib/mail/spam.mjs` · `lib/mail/fetch.mjs` (`scanJunk`, `sweepToJunk`, `locateUid`) · `lib/mail/filter.mjs` (liste kuralları) |
| Veri | yazar: `data/settings/spam-list.json` (**git'te**), `data/mail/<hesap>/spam.json` (git dışı), `.runtime/mail/<hesap>/skipped.jsonl` · siler: "spam" denen kayıtlı mailin dosyası + ekleri |
| Konfigürasyon | `config/mail.json` → `spam.moveToJunk`, `spam.junkMailbox`, `spam.scanJunk` ([mail.md](mail.md) §5) |
| Durum | 🟢 Aktif — test IMAP sunucusu + gerçek hesapla doğrulandı (2026-10-23) |
| Güncelleme | 2026-10-23 |

Ana doküman: [mail.md](mail.md).

## 1. Amaç

Sunucu bazı spam'leri doğrudan spam klasörüne koyar, bazılarını işaretleyip gelen kutusunda bırakır;
filtremiz ayrıca kara listedekileri ve bültenleri eler. Bu bileşen (kullanıcı isteği, 2026-10-23):
spam klasörünü ve elenen bültenleri cockpit'te **gövdesiz** listeler; satırdaki düğmeyle "spam" ya da
"spam değil" denir. Karar iki yere yazılır: sunucuda mail ilgili klasöre taşınır, gönderen sunucunun
kararının yanında duran **yerel spam listesine** girer ve sonraki maillere de uygulanır.

## 2. Mimari ve veri akışı

```
hesap turu (sa sync / sa mail fetch):
  1. spam klasörü taranır (zarf + başlık, artımlı) ─▶ "spam değil" listesindekiler gelen kutusuna taşınır
  2. kutular çekilir (1'de geri alınanlar burada kaydedilir; listedeki "spam" gönderen → blocked)
  3. skipped.jsonl'de spam/blocked/danger olup yerinde duranlar spam klasörüne taşınır (movedTo / gone)
  4. spam klasörü yeniden taranır (yalnız yeni uid'ler) ─▶ data/mail/<hesap>/spam.json

cockpit düğmesi ─POST /api/mail/spam─▶ markSpam / markNotSpam ─▶ IMAP taşıma + liste + dosya ─▶ izleyici ─SSE─▶ sayfa
```

- **Spam klasörü** (`spam.moveToJunk`, varsayılan açık): `spam`/`blocked`/`danger` elenen mail sunucuda
  spam klasörüne taşınır; taşımadan önce uid'deki mailin **aynı mail olduğu doğrulanır** (Message-ID,
  yoksa gönderen + konu; uymazsa Message-ID ile aranır), bulunamazsa kayda `gone: true` düşer ve
  hiçbir şey taşınmaz. Bülten (`bulk`) taşınmaz, gelen kutusunda kalır. Spam klasörü gövdesiz taranır
  (`data/mail/<hesap>/spam.json`: uid, Message-ID, tarih, kimden, konu, neden; en yeni `spam.scanJunk`
  kadar, `since`'ten beri). Spam klasörü `mailboxes` listesine yazılsa da çekilmez.
- **Filtre sırası:** `allow` ("spam değil") antivirüsten hemen sonra gelir ve sunucunun spam kararını,
  kara listeyi, bülten filtresini geçersiz kılar — **tehlikeyi değil**; `block` ("spam") kara listeyle
  aynı sırada → `blocked`. Eşleşme tam adres ya da `@alanadi`.
- **Spam görünümü** (`spamView`): spam klasörü indeksi + sunucuda taşınamamış spam kayıtları (spam
  klasörü yok / taşıma kapalı) + elenen bülten; diskte kayıtlı mailler (Message-ID ya da
  tarih+gönderen+konu) ve `gone` kayıtlar listelenmez. Cockpit en fazla 300'er öğe gösterir.

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `lib/mail/spamlist.mjs` | yerel spam listesi (`loadSpamList`, `listMatch`, `addToSpamList`), spam klasörü indeksi, `spamView` (spam klasörü + taşınamamış spam + elenen bülten, kayıtlı maillerle tekrarsız) | IMAP'siz; cockpit build ve CLI okur |
| `lib/mail/spam.mjs` | `markSpam` · `markNotSpam` · `junkList` — cockpit düğmeleri (`POST /api/mail/spam`) ve CLI | hedef: kayıtlı mail id'si ya da öğe anahtarı `<hesap>:<uid>:<kutu>` |
| `lib/mail/fetch.mjs` (ek) | `scanJunk` · `sweepToJunk` · `locateUid` · `resolveJunk` | taşıma öncesi doğrulama `locateUid`'dedir |

## 4. Uçlar ve veri sözleşmesi

Spam komutları (cockpit Mailler → Klasör: Spam / Bülten düğmeleriyle aynı işi yapar):

| Komut | Ne yapar |
|---|---|
| `sa mail junk [--account id] [--limit n]` | spam klasörü + taşınamamış spam + elenen bülten; her öğenin `key`'i (`main:4310:INBOX.spam`) |
| `sa mail spam <mail-id\|key>` | gönderen `block` listesine; mail sunucuda spam klasörüne; kayıtlı mailse dosyası **ve ekleri silinir** (spam saklanmaz); `skipped.jsonl`'e `blocked` satırı |
| `sa mail notspam <key>` | gönderen `allow` listesine; spam klasöründeyse gelen kutusuna taşınır, çekilip kaydedilir, `mail link` çalışır. `danger` (antivirüs) öğesi reddedilir |

`data/settings/spam-list.json` (git'te; senkron commit'ler, her makine aynı listeyi kullanır):

```json
{ "$comment": "…", "block": [ { "match": "spamci@ornek.example", "at": "2026-10-23T12:00:00Z", "by": "cockpit" } ],
  "allow": [ { "match": "@musteri.example", "at": "…", "by": "insan:ayse" } ] }
```

`skipped.jsonl` satırına eklenen alanlar: `messageId`, `movedTo` + `movedAt` (sunucuda taşındı), `gone`
(sunucuda bulunamadı), `by` (elle işaretleyen).

Cockpit ucu `POST /api/mail/spam` `{ action: "spam"|"notspam", ref }` → `{ ok, message, … }` ya da
`{ ok: false, error }` — [cockpit.md](../cockpit/cockpit.md) §4.

## 5. Konfigürasyon

`config/mail.json` → `spam.moveToJunk` / `spam.junkMailbox` / `spam.scanJunk` — tablo [mail.md](mail.md) §5.
Liste `data/settings/spam-list.json`; elle de düzenlenebilir (`@alanadi` girdisi tüm alan adını kapsar).

## 6. Tuzaklar ve alınmış kararlar

- **Karar (kullanıcı, 2026-10-23): spam klasörü görünür, sunucuda da taşınır, kendi listemiz olur.**
  Spam'i yerelde saklamama kararı korunur: spam klasörü yalnız **başlıktan** indekslenir (gövde/ek
  inmez); ajan ve cockpit gönderen, konu ve nedeni görür. "Spam" denen kayıtlı mailin yerel kopyası
  silinir (asıl mail sunucuda, spam klasöründe). Liste `config/mail.json` yerine `data/settings/`
  altında: cockpit tıklaması ajansız olur, senkron yalnız `data/` ve `output/`'u commit'ler — config'e
  yazılsaydı değişiklik commit'siz kalırdı; JSON yeniden yazımı da elle biçimlenmiş `mail.json`'u
  bozardı. `blockFrom/blockSubjects` alt dize kalıpları olarak config'te kalır. Reddedilen: bülteni de
  spam klasörüne taşımak (müşteri kampanyası olabilir; kullanıcı yalnız spam işaretlileri istedi) ·
  "spam değil"in antivirüs kararını geçmesi (zararlı içerik diske inerdi). Bedel: sunucuda taşıma
  geri alınabilir ama otomatiktir — `{Disarmed}` işaretli zararsız mailler (Paraşüt banka bildirimi)
  de spam klasörüne gider; cockpit'te "Spam değil" ile gönderen izin listesine alınır.
- **Belirti:** ilk taşıma turunda 6 eski kayıt `gone: true` oldu. **Sebep:** o mailler sunucuda artık
  yoktu (silinmiş/elle taşınmış); eski kayıtlarda Message-ID olmadığı için gönderen + konu ile
  doğrulandı, uid'de başka mail yoktu. **Çözüm:** doğrulamasız taşıma yapılmaz; `gone` kayıt spam
  görünümünde de gösterilmez (2026-10-23).
- **Karar:** cockpit'in tek yazma ucu budur; yalnız `127.0.0.1`, `Host` ve `Origin` kendi adresi olmalı,
  gövde `application/json` (başka sitenin gönderdiği basit form isteği ön kontrole takılır). İşlemler
  sırayla çalışır. Dosya kipinde (`file://`) sayfa yazamaz; düğme sunucu adresini ve CLI komutunu gösterir.

## 7. Doğrulama

Spam klasörü (2026-10-23): önce `hoodiecrow-imap` (MOVE + UIDPLUS eklentileri, `Junk` = `\\Junk`) ile —
ilk tur: `X-Spam-Flag` ve `blockFrom` maili Junk'a taşındı, bülten INBOX'ta kaldı, Junk'taki 4 mail
gövdesiz indekslendi (antivirüs başlıklı olan `danger`); `notspam` Junk → INBOX taşıyıp kaydetti,
`danger` öğesi reddedildi; `spam` kayıtlı maili taşıyıp dosyasını sildi, bülteni taşıdı; ikinci tur:
izin listesindeki gönderenin Junk'a düşen yeni maili geri alınıp kaydedildi, kara listedeki gönderenin
yeni maili Junk'a gitti; üçüncü tur hiçbir şey taşımadı. Cockpit ucu: `text/plain`, yabancı `Origin`,
yabancı `Host` → 403; geçerli istek mail kaydetti, SSE veri yayımladı. Gerçek hesap: 22 mail (`{Disarmed}`
17, `X-Spam-Flag` 5) `INBOX.spam`'a taşındı, 6 eski kayıt sunucuda yoktu (`gone`).

```bash
node bin/sa.mjs mail junk --limit 5          # spam klasörü + bülten, anahtarlarıyla
node bin/sa.mjs mail notspam main:<uid>:INBOX.spam
```

## 8. Açık işler

- [ ] Gmail'de (`[Gmail]/Spam`) denenmedi; `\\Junk` özel kutusu ve MOVE beklenir.
- [ ] Spam klasöründeki bir maili gövdesiyle önizleme yok (bilinçli: zararlı içerik diske inmesin) — gerekirse sunucunun web postası.
