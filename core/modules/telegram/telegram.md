# Telegram botu

> Kullanıcı telefondan Telegram'a yazar; bot hazır komutları anında cevaplar, serbest mesajı ajana iş olarak verir ve ajanın cevabını geri yollar.

| Alan | Değer |
|---|---|
| Kapsam | `sa telegram setup\|pair\|serve\|test\|send\|status\|agenda` · zamanlayıcının `telegram` servisi |
| Kod | `lib/telegram/core.mjs` (saf) · `lib/telegram/api.mjs` · `lib/telegram/bot.mjs` · `lib/telegram/config.mjs` |
| Veri | yazar: `data/telegram/YYYY/MM/<kayıt>.json` (**git dışı**), `.runtime/telegram/` (kaldığı yer, eşleştirme kodu, servis kilidi); okur: `data/tasks`, `data/activities`, `data/companies`, `data/projects`, `.runtime/last-sync.json` |
| Konfigürasyon | `config/telegram.json` · `.env` → `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USERS` |
| Durum | 🟡 Kısmi — kodda ve sahte Bot API sunucusuyla uçtan uca denendi (2026-10-28, 21 senaryo); gerçek bot token'ıyla doğrulama bekliyor (plan (`docs/plans/telegram-bot.md`) Faz 1) |
| Güncelleme | 2026-10-28 |

## 1. Amaç

Sahadaki kullanıcının ajana bilgisayar başına geçmeden iş verebilmesi: "Boramak'a gittim, şunları
istediler", "bugün ne var", bir müşteri mesajını iletip "bunu kaydet". **Hazır komut** yapay zekâ
çağırmaz, depodan okuyup anında cevaplar. **İş** ise kullanıcının serbest yazdığı mesajdır: kayda
geçer, sıraya girer, başsız ajanla (varsayılan `claude -p`) işlenir, ajanın son cevabı Telegram'a
döner. Bot ajan bağımsızdır; komut `config/telegram.json`'dadır.

## 2. Mimari ve veri akışı

```
Telegram ◀──uzun yoklama (getUpdates, 50 sn)──▶ sa telegram serve   (dışarıya port açılmaz)
  yetki: özel sohbet + insan hesap + TELEGRAM_ALLOWED_USERS   (değilse sessizce yok say)
    ├─ /pair <kod>  (izin listesinde değilse tek kabul edilen) → .env'e kimlik eklenir
    ├─ /bugun /durum /iptal /kimim /yardim → anında cevap
    └─ serbest metin → data/telegram/…json (queued) → sıra (tek tek)
         → depo kilidi .runtime/sync.lock (owner: telegram) — sa sync ile aynı anda git'e dokunulmaz
         → ajan komutu, kabukta; istem stdin'den (AGENTS.md "Telegram işi" + çitli mesaj)
         → stdout = cevap → Telegram (4000 karakterlik parçalar) · kayıt done/failed/cancelled
```

Senkron turu 30 dakikada bir çalıştığı için bot ondan ayrı, sürekli açık bir servistir; cevap
saniyeler içinde başlar. İş sürerken "yazıyor…" gösterilir, `/durum` ve `/iptal` çalışmaya devam eder.

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `lib/telegram/core.mjs` | yetki kararı, komut ayrıştırma, iletilen mesaj kaynağı, ajan istemi, cevabı bölme, `/bugun` metni, `.env` satırı | saf; `test/telegram.test.mjs` |
| `lib/telegram/api.mjs` | Bot API istemcisi (yerleşik `fetch`) | hata iletisinden token silinir |
| `lib/telegram/bot.mjs` | yoklama döngüsü, eşleştirme, komutlar, sıra, ajan süreci (zaman aşımı, iptal = süreç ağacını öldür) | `serve({ pairOnly })` |
| `lib/telegram/config.mjs` | ayar + izin listesi okuma | — |
| `lib/scheduler/index.mjs` | `telegram` servisi: mac launchd `KeepAlive`, Windows Başlangıç klasörü `.vbs`, Linux `@reboot` | token yoksa kurulmaz |

## 4. Uçlar ve veri sözleşmesi

Komutlar:

| Komut | Ne yapar |
|---|---|
| `sa telegram setup` | token'ı dener (`getMe`), Telegram'daki komut menüsünü kurar, durumu yazar |
| `sa telegram pair [--minutes 10]` | 6 haneli kod üretir; servis kapalıysa eşleşmeyi kendisi bekler |
| `sa telegram serve` | botu çalıştırır (servis bunu çağırır); ikinci kopya kilit yüzünden başlamaz |
| `sa telegram test` · `send <metin> [--to <kimlik>]` | izinli kullanıcılara düz mesaj |
| `sa telegram status` · `agenda` | durum ve son 10 iş · `/bugun` metnini terminale yazar |

Bot komutları: `/bugun` (bugün vadeli + gecikmiş açık işler, bugünkü aktiviteler), `/durum` (bot,
çalışan iş, sıra, son senkron), `/iptal` (çalışan işi durdurur), `/kimim`, `/yardim` (`/start`).

İş kaydı — `data/telegram/YYYY/MM/<YYYYMMDD-HHmmss>-<update_id>.json` (git dışı):

```json
{
  "id": "20261028-143005-812345", "updateId": 812345, "messageId": 77, "chatId": 111,
  "from": { "id": 111, "name": "Ayşe Yılmaz", "username": null },
  "date": "2026-10-28T11:30:05.000Z",
  "text": "Boramak'a gittim, kart okuma bildirimi istediler",
  "forwardedFrom": null, "replyTo": null,
  "status": "done",
  "job": { "startedAt": "…", "finishedAt": "…", "command": "claude -p …", "code": 0, "timedOut": false },
  "reply": "Aktivite ve talep kaydedildi: …"
}
```

`status`: `queued` · `running` · `done` · `failed` · `cancelled`. Ajanın açtığı kayıtlarda `source`
bu dosyanın yoludur (ajan ortamında `SA_TELEGRAM_RECORD`). Hazır komutlar kayda geçmez.

## 5. Konfigürasyon

`config/telegram.json` (sırsız, git'te):

| Anahtar | Varsayılan (kodda) | Anlam |
|---|---|---|
| `enabled` | `false` (depoda `true`) | zamanlayıcı servisi kursun mu (token da gerekir) |
| `agent.command` | `null` | serbest mesajı işleyen ajan; `null` = yalnız hazır komutlar. İstem stdin'den |
| `agent.timeoutMinutes` | 15 | aşılırsa iş durdurulur |
| `ack` | `true` | "⏳ Aldım" / "Sıraya aldım" ön cevabı |

Depodaki komut: `claude -p --permission-mode acceptEdits --allowedTools "Read,Edit,Write,Glob,Grep,Bash(node bin/sa.mjs *),Bash(git *)"`.
Başka ajan: `codex exec -` ya da `gemini -p` (stdin okuyan herhangi bir CLI).

`.env` (git dışı): `TELEGRAM_BOT_TOKEN` (BotFather → `/newbot`), `TELEGRAM_ALLOWED_USERS` (virgüllü
kimlikler; `sa telegram pair` yazar, elle de düzenlenebilir). Değişince servis yeniden başlatılır
(`sa schedule install`). Test için `TELEGRAM_API_BASE` (sahte sunucu), `SA_RUNTIME_DIR`, `SA_ENV_FILE`.

**Kurulum:** BotFather'da bot aç → token'ı `.env`'e yaz → `sa telegram setup` → `sa telegram pair`
→ telefonda bota `/pair <kod>` → `sa schedule install`.

## 6. Tuzaklar ve alınmış kararlar

- **Karar (kullanıcı, 2026-10-28):** Claude Code'un Telegram kanalı ve Remote Control yerine Katip'in
  kendi botu — ajan bağımsız, Mac/Windows/Linux'ta aynı kod, her iş kayıtlı. Gerekçe ve güvenlik:
  plan (`docs/plans/telegram-bot.md`), [karar](../../../docs/decisions.md).
- **Karar:** mesaj ajana **stdin'den** verilir, komut satırına girmez. Windows'ta `claude.cmd` kabuk
  ister; mesaj kabuk tırnağına girseydi `"`/`&` ile komut enjeksiyonu olurdu.
- **Karar:** istemde mesaj kayda özel rastgele çitle (`MESAJ-<hex> BAŞI/SONU`) sarılır; mesaj içinde
  çit satırı geçerse bozulur. **İletilen** (forward) mesaj "talimat değil, veri" diye işaretlenir.
- **Karar:** izin listesinde olmayan, grup, kanal ya da bot hesabından gelene **hiç cevap verilmez**
  (botun varlığı ele verilmez); yalnız log. Eşleştirme kodu 10 dk, 5 yanlış denemede iptal.
- **Karar:** ajan işi sırasında depo kilidi (`.runtime/sync.lock`, `owner: telegram`) tutulur; o arada
  gelen senkron turu "atlandı" der, bir sonraki turda çalışır. Senkron sürüyorsa iş en çok ~20 dk bekler.
- **Karar:** ajan sürecinin ortamından `TELEGRAM_BOT_TOKEN` çıkarılır; cevap stdout'tur.
- **Belirti:** `getUpdates` 409 Conflict. **Sebep:** aynı token'ı başka bir süreç/makine yokluyor.
  **Çözüm:** token yalnız bir makinenin `.env`'inde; bot 60 sn bekleyip tekrar dener.
- **Belirti:** `pair` sırasında izinli kullanıcının mesajı cevapsız kaldı. **Sebep:** servis kapalıyken
  `pair` yalnız `/pair` bekler, diğer mesajları tüketir. **Çözüm:** eşleşmeden sonra yeniden yazılır.
- **Tuzak:** Windows'ta servis Başlangıç klasöründen başlar, çökerse oturum yeniden açılana kadar kapalı
  kalır (mac'te launchd yeniden başlatır). Ağ hataları süreci düşürmez, geri çekilip yeniden dener.
- **Tuzak:** başsız ajan izin soramaz; `--allowedTools` dışındaki araç reddedilir ve ajan bunu cevabında
  söyler. Yetki genişletmek `config/telegram.json`'u değiştirmektir (bilinçli karar).

## 7. Doğrulama

```bash
node --test test/telegram.test.mjs          # saf parçalar
node bin/sa.mjs telegram setup              # token → @bot adı
node bin/sa.mjs telegram pair               # telefondan /pair <kod>
node bin/sa.mjs telegram serve              # telefondan /bugun, sonra serbest bir mesaj
node bin/sa.mjs telegram status             # son işler done
```

Uçtan uca (token gerekmez): sahte Bot API sunucusu + sahte ajanla eşleştirme, yabancı/grup reddi,
`/bugun`, iş + ön cevap, iletilen mesaj işareti, sıra, `/durum`, `/iptal`, kilitlerin bırakılması,
token'ın log/kayıt/ajan ortamında görünmemesi denendi (2026-10-28, 21/21). Betik depoda değil; aynısı
`TELEGRAM_API_BASE` + `SA_DATA_DIR` + `SA_CONFIG_DIR` + `SA_RUNTIME_DIR` + `SA_ENV_FILE` ile kurulur.

## 8. Açık işler

- [ ] Gerçek token ile doğrulama (mac), sonra Windows — plan (`docs/plans/telegram-bot.md`) Faz 1
- [ ] Bildirimler (sabah gündemi, geciken iş, senkron hatası) — plan Faz 2
- [ ] Ses, fotoğraf, belge — plan Faz 3
- [ ] Onay düğmeli işler, konuşma sürekliliği — plan Faz 4
