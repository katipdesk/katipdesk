# Katip çalışma deposu

Bu klasör, işletmenin satış belleğidir: müşteriler, fırsatlar, görüşmeler, teklif ve faturalar `data/`
altında düz dosyalar olarak durur. Katip'in kodu npm paketi [`katipdesk`](https://www.npmjs.com/package/katipdesk)
olarak `node_modules/` altına gelir; bu depoda yalnız sizin veriniz, ayarlarınız ve ajan kuralları vardır.

## Başlarken

1. Klasörü VS Code ile açın.
2. Ajan sohbetine şunu yazın: **Kurulumu yap, beni başlat**. Ajan firma bilgilerinizi ve mail hesabınızı
   soru-cevapla alır, bağlantıyı dener, zamanlayıcıyı kurar ve cockpit'i açar.
3. Bu klasörü **özel (private)** bir GitHub deposuna gönderin; yedeğiniz ve geçmişiniz orada durur.
   Ajana "bu depoyu GitHub'a yedekle" demeniz yeter.

## Neler nerede

| Yer | İçerik | Kimin |
|---|---|---|
| `data/` | firma, kişi, fırsat, görüşme, iş, belge kayıtları | sizin |
| `config/`, `.env` | mail hesabı, zamanlayıcı, Telegram ayarı; parolalar yalnız `.env`'de (git dışı) | sizin |
| `local/RULES.md` | bu kurulumun ajan kuralları ve tercihleri | sizin |
| `docs/` | ajan günlüğü, kararlar, planlar | sizin |
| `core/`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `bin/sa.mjs` | Katip'in çekirdek kuralları ve komut kısayolu | paketin — `sa upgrade` yeniler, elle düzenlemeyin |

## Güncelleme

Ajana **Katip'i güncelle** deyin ya da kendiniz çalıştırın:

```bash
npx sa upgrade
```

Güncelleme verinize, ayarlarınıza ve `local/RULES.md`'ye dokunmaz.
