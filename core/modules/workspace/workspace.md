# Kurulum ve güncelleme (`sa init` · `sa upgrade`)

> Yeni bir işletmeye Git bilmeden Katip deposu kurmak ve paket güncellendiğinde yalnız pakete ait
> dosyaları yenilemek — kurulumun verisine, ayarına ve kurallarına dokunmadan.

| Alan | Değer |
|---|---|
| Kapsam | `sa init <klasör>` (`npx katipdesk init <klasör>`) · `sa upgrade` |
| Kod | `lib/workspace.mjs` · `lib/paths.mjs` (kök çözümü) · `templates/workspace/**` (kurulum şablonları) · `core/defaults/**` |
| Veri | yazar: kurulum deposunun tamamı (init) · pakete ait dosyalar (upgrade) — bkz. §4 |
| Konfigürasyon | — (komut seçenekleri: `--spec`, `--no-install`, `--no-git`, `--force`) |
| Durum | 🟡 Kısmi — geçici depolarla uçtan uca denendi; npm'de yayın bekliyor |
| Güncelleme | 2026-12-15 |

## 1. Amaç

Katip iki parçadır: **kod** npm paketi `katipdesk` olarak gelir, **kurulum deposu** işletmenin özel git
deposudur (veri, ayar, ajan kuralları). `sa init` boş bir klasörden çalışan bir kurulum deposu çıkarır;
kullanıcı klasörü VS Code'da açıp ajana "Kurulumu yap, beni başlat" der, gerisini kurulum sohbeti yürütür.
`sa upgrade` paketi günceller ve pakete ait dosyaları yeni sürümle aynı hâle getirir. Kod kurulum deposunda
değil `node_modules/` altında olduğundan güncellemede merge çakışması olmaz; geri dönüş
`npm install katipdesk@<eski>` + `sa upgrade --no-install`.

## 2. Mimari ve veri akışı

```
npx katipdesk init firma-katip
  → pakete ait dosyalar: core/** (+ core/VERSION), AGENTS.md, CLAUDE.md, GEMINI.md,
    .github/copilot-instructions.md, .env.example, bin/sa.mjs (kısayol)
  → şablonlar (bir kez): templates/workspace/** → README.md, .gitignore, local/RULES.md, docs/**, config/*.json, .vscode/**
  → data/** ve output/** klasörleri (.gitkeep), data/settings/seller.json (boş künye şablonu), package.json
  → npm install  → git init -b main + ilk commit

sa upgrade (kurulum deposunda)
  → npm update katipdesk
  → güncel paketin kendi `sa upgrade --no-install`'ı (yeni kod yeni dosyaları yazar)
      → pakete ait dosyalarda commit'lenmemiş değişiklik varsa dur (--force ezer)
      → core/ aynalanır (eklenen/değişen/silinen), tekil dosyalar yenilenir, .gitignore'a eksik satır eklenir
      → sa check
```

`bin/sa.mjs` kısayolu `katipdesk/bin/sa.mjs`'i içe aktarır; böylece çekirdek kurallardaki
`node bin/sa.mjs …` komutları kurulum deposunda da aynen çalışır. Komut, kurulum deposunu çalışma
dizininden bulur ([data-model.md](../core/data-model.md) §5 "Depo kökü").

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `lib/workspace.mjs` | `initWorkspace`, `upgradeWorkspace`, `syncManaged`, `mirrorDir`, `diffTree`, `ensureGitignore` | saf parçalar `test/workspace.test.mjs`'te |
| `templates/workspace/` | kurulumun bir kez yazılan dosyaları | `gitignore` adıyla durur (npm `.gitignore` adlı dosyayı pakete koymaz), kurulumda `.gitignore` olur |
| `core/defaults/settings/` | pipeline + belge varsayılanı, satıcı şablonu | [data-model.md](../core/data-model.md) §6 |
| `bin/sa.mjs` | `init` / `upgrade` komutları | paketin `katipdesk` bin'i de aynı dosyadır (`npx katipdesk …`) |

## 4. Uçlar ve veri sözleşmesi

**Dosya sahipliği:**

| Dosya | Sahibi | init | upgrade |
|---|---|---|---|
| `core/**`, `core/VERSION` | paket | yazar | aynalar (fazla dosyayı siler) |
| `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`, `.env.example`, `bin/sa.mjs` | paket | yazar | yeniler |
| `.gitignore` | kurulum | şablondan | yalnız eksik zorunlu satırları ekler |
| `local/RULES.md`, `docs/**`, `config/*.json`, `.vscode/**`, `README.md`, `package.json` | kurulum | şablondan | dokunmaz |
| `data/**`, `output/**`, `.env` | kurulum | boş klasörler + `seller.json` şablonu | dokunmaz |

**Komutlar:**

- `sa init <klasör> [--spec <sürüm|arşiv>] [--no-install] [--no-git]` — klasör yoksa ya da boşsa kurar; dolu
  klasöre, `node_modules` içine ve paketin kendi klasörüne kurmaz. `--spec` package.json'daki bağımlılık
  (varsayılan `^<paket sürümü>`; deneme için `file:<arşiv.tgz>`). Çıktı: `{ root, version, spec, files, installed, committed }`.
- `sa upgrade [--no-install] [--force]` — çıktı: `{ from, to, added, changed, removed, gitignore, check }`.
  Geliştirme deposunda çalışmaz.

## 5. Konfigürasyon

_Yok._ Kurulum deposu `package.json`'daki `katipdesk` bağımlılığıyla tanınır.

## 6. Tuzaklar ve alınmış kararlar

- **Yönetilen dosya işareti yerine sahiplik listesi (2026-12-15):** 2026-10-21 taslağındaki
  `<!-- katipdesk:managed -->` işareti ve içerik özeti karşılaştırması bırakıldı. Pakete ait dosyalar sabit bir
  listedir ve elle düzenlenmez; kurulumun kuralı `local/RULES.md`'ye yazılır. Upgrade, pakete ait dosyada
  commit'lenmemiş değişiklik görürse durur — sessizce ezmez.
- **Upgrade iki adımlıdır:** `npm update` sonrası çalışan süreç hâlâ **eski** kodu yüklemiştir; yeni dosyaları
  yeni kodun yazması için güncel paketin `upgrade --no-install`'ı ayrı süreçte çalıştırılır.
- **`.gitignore` npm paketine girmez:** npm bu adı paketten çıkarır; şablon `gitignore` adıyla tutulur.
- **Kısayol (`bin/sa.mjs`) neden:** çekirdek kurallar ve modül dokümanları her yerde `node bin/sa.mjs …` der;
  kurulum deposunda kod `node_modules`'ta olduğu için bu komutlar kısayol olmadan çalışmazdı. `npx sa …` de çalışır.
- **Dal:** kurulum deposu `main` ile açılır; çekirdek kural "tek çalışma dalı" der, adı depoya göre değişir.
