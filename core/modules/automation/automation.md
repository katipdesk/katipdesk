# Otomasyon — senkron turu ve zamanlanmış görev

> Depoyu kendi kendine güncel tutan iş: mail çeker, eşler, belge üretir, denetler, commit'ler ve push eder.

| Alan | Değer |
|---|---|
| Kapsam | `sa sync` · `sa schedule install\|uninstall\|status` |
| Kod | `lib/sync.mjs` · `lib/scheduler/index.mjs` · `lib/git.mjs` · `lib/automation.mjs` |
| Veri | yazar: `.runtime/last-sync.json`, `.runtime/schedule.json`, `.runtime/logs/` (hepsi git dışı); commit'ler: `sync.commitPaths` |
| Konfigürasyon | `config/automation.json` |
| Durum | 🟡 Kısmi — macOS'ta kuruldu ve launchd içinden tur (pull + push) başarılı (2026-10-20); Windows ve Linux denenmedi |
| Güncelleme | 2026-10-28 |

## 1. Amaç

Kullanıcı hiçbir şey yapmadan depo güncel kalmalı: yeni mailler gelsin, belgeler basılsın,
cockpit tazelensin, her şey commit'lenip uzak depoya gitsin. Tur deterministiktir — yapay zekâ
çağırmaz; isteğe bağlı kancayla herhangi bir ajan CLI'si tetiklenebilir.

## 2. Mimari ve veri akışı

```
zamanlayıcı (launchd / schtasks / cron) ─▶ node bin/sa.mjs sync
  kilit (.runtime/sync.lock, 60 dk sonra bayat)
  → git yarım rebase/merge içindeyse DUR
  → git pull --rebase --autostash (çakışırsa rebase geri alınır, tur devam eder ama push edilmez)
  → mail fetch (etkin hesaplar) → mail link → doc renderAll (değişenler) → check-data
  → git commit (yalnız commitPaths) → git push (reddedilirse hata, --force yok)
  → .runtime/last-sync.json → cockpit build → postSync kancası (isteğe bağlı)
```

Zamanlanmış görevler:

| Sistem | Senkron | Cockpit sunucusu |
|---|---|---|
| macOS | `~/Library/LaunchAgents/com.katipdesk-<hash>.sync.plist` — `StartInterval`, `RunAtLoad` | `….cockpit.plist` — `KeepAlive` (çökerse yeniden başlar) |
| Windows | Görev Zamanlayıcı `katipdesk-<hash>-sync` — `/SC MINUTE`, `.runtime/sync-hidden.vbs` ile pencere açmadan | Başlangıç klasörüne `katipdesk-<hash>-cockpit.vbs` (yönetici gerektirmez) + kurulumda hemen başlatılır |
| Linux | crontab satırı (`# katipdesk-<hash>` işaretli) | `@reboot` satırı |

Üçüncü servis **Telegram botu** (`sa telegram serve`, [telegram.md](../telegram/telegram.md)): cockpit
ile aynı biçimde kurulur (mac `….telegram.plist` KeepAlive, Windows Başlangıç klasöründe
`katipdesk-<hash>-telegram.vbs`, Linux `@reboot`); yalnız `config/telegram.json` → `enabled` ve `.env`'de
`TELEGRAM_BOT_TOKEN` varsa (`--no-telegram` ile atlanır). Bot ajan işi çalıştırırken depo kilidini
(`.runtime/sync.lock`, `owner: telegram`) tutar; o sırada gelen senkron turu atlanır.

`<hash>` depo yolundan türer → aynı makinede iki klon çakışmaz. Görevler kurulum anındaki
`node` yolunu kullanır; Node sürümü/yolu değişirse (nvm) `sa schedule install` yeniden çalıştırılır.

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `lib/sync.mjs` | `runSync(opts)` — adımlar, kilit, rapor, kanca | her adım hatayı kaydedip devam eder |
| `lib/git.mjs` | `pull`, `commitPaths`, `push`, `repoBusy` | yalnız verilen yollar commit'lenir |
| `lib/scheduler/index.mjs` | `install`, `uninstall`, `status` (platforma göre) | — |
| `lib/automation.mjs` | ayar okuma + varsayılanlar | — |

## 4. Uçlar ve veri sözleşmesi

`sa sync [--no-git] [--no-mail] [--no-commit] [--no-push] [--no-pdf] [--no-hook]` — çıkış kodu
hata varsa 1. `.runtime/last-sync.json`:
`{ startedAt, finishedAt, ok, host, steps: { pull, mail: { accounts: [{ id, new, skipped: { spam, bulk, danger, blocked }, error? }] }, link: { matched, unmatched, scanned }, documents: { rendered: [] }, check, commit: { files, sha }, push }, errors: [], hook? }`.

`sa schedule status` → kurulum kaydı + görevlerin sistemdeki durumu + son senkron.

## 5. Konfigürasyon

`config/automation.json`:

| Anahtar | Varsayılan | Anlam |
|---|---|---|
| `sync.intervalMinutes` | 30 | senkron sıklığı (değişince `schedule install` yeniden) |
| `sync.mail` / `renderDocuments` / `pdf` / `commit` / `push` | `true` | adımları aç/kapa |
| `sync.commitPaths` | `["data", "output"]` | otomatik commit'in dokunabileceği yollar |
| `cockpit.autostart` / `port` | `true` / 4310 | oturum açılınca cockpit sunucusu |
| `postSync.command` | `null` | senkron sonrası çalıştırılacak kabuk komutu |
| `postSync.onlyWhenNewMail` | `true` | yalnız yeni mail geldiyse |
| `postSync.timeoutMinutes` | 15 | kanca zaman aşımı |

Kanca örnekleri (ortam: `SA_NEW_MAIL`, `SA_UNMATCHED` (firması bulunamayan), `SA_PENDING` (triyajsız, 2026-10-26); çalışma dizini depo kökü):

```text
claude -p "AGENTS.md'yi oku ve CRM akışları §2.1 mail triyajını uygula" --permission-mode acceptEdits
codex exec "AGENTS.md'yi oku ve core/modules/crm/crm.md §2.1 mail triyajını uygula"
gemini -p "AGENTS.md'yi oku ve core/modules/crm/crm.md §2.1 mail triyajını uygula" --yolo
```

Kanca kapalıdır çünkü ajanın başsız çalışması maliyet ve yetki kararıdır; kullanıcı açar.

## 6. Tuzaklar ve alınmış kararlar

- **Belirti:** iki makinede kurulu senkron push'ta birbirini reddediyor. **Sebep:** iki tarafın
  da yeni commit'i var. **Çözüm:** her tur önce `pull --rebase`; reddedilen push bir sonraki turda
  düzelir. Veri dosyaları kayıt başına ayrı olduğu için gerçek çakışma nadirdir; olursa tur rebase'i
  geri alır, `last-sync.json`'a hata yazar, cockpit'te kırmızı görünür — insan çözer.
- **Belirti:** zamanlanmış görevde `git push` kimlik soruyor/asılı kalıyor. **Sebep:** kimlik
  bilgisi etkileşimli oturumda. **Çözüm:** HTTPS + işletim sistemi kimlik yöneticisi (macOS
  Anahtar Zinciri, Windows Git Credential Manager) — bir kez elle `git push` yapılınca görev de kullanır.
- **Karar:** otomatik commit yalnız `commitPaths` — ajanın yarım kod/doküman işi otomatik commit'e girmez.
- **Karar:** Windows'ta cockpit için `ONLOGON` görevi yerine Başlangıç klasörü (yönetici izni gerekmez).
- **Karar:** macOS'ta depo `~/Documents` ya da `~/Desktop` altındaysa launchd erişimi gizlilik
  iznine takılabilir (TCC) — depo `~/Repos` gibi korumasız bir yerde tutulur.

## 7. Doğrulama

```bash
node bin/sa.mjs sync --no-push        # tur; .runtime/last-sync.json ok:true
node bin/sa.mjs schedule install && node bin/sa.mjs schedule status
tail -f .runtime/logs/$(date +%F).log
```

## 8. Açık işler

- [ ] Windows'ta kurulum + bir günlük gözlem — `docs/plans/devreye-alma.md` Faz 5
