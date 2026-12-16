# Apple Notes içe aktarımı

> Kullanıcının Apple Notes'ta tuttuğu müşteri notlarını (ziyaretler, o gün yapılan işler, talepler) depoya — firma, fırsat, görüşme, iş — aktarır.

| Alan | Değer |
|---|---|
| Kapsam | `sa notes import [--folder Müsteri] [--file <json>] [--skip <firma-id>,…] [--owner <kişi>] [--dry-run]` |
| Kod | `lib/notes/parse.mjs` (saf ayrıştırıcı) · `lib/notes/import.mjs` (eşleme + plan + yazma) · `lib/notes/read.mjs` (JXA okuyucu) |
| Veri | yazar: `data/companies`, `data/deals`, `data/activities`, `data/tasks` (her kayıtta `notesKey`); okur: `data/projects` (bağlam) |
| Konfigürasyon | — (akıllı klasör adı `--folder`, varsayılan `Müsteri`) |
| Durum | 🟢 Aktif — gerçek notlarla bir kez çalıştırıldı (2026-10-28): 26 not, 2'si atlandı |
| Güncelleme | 2026-12-15 |

## 1. Amaç

Depo tek kaynak olunca (takvim planı (`docs/plans/takvim.md`), "B seçeneği") kullanıcının Notes'taki geçmişi
kaybolmasın. Yalnız **`#müşteri` etiketli** notlar alınır (kullanıcı, 2026-10-28). Notun durduğu klasör
(Müşteriler, Fırsatlar, Kaybedilen, Partner…) kullanıcının sınıflamasıdır ve korunur. Komut tekrar
çalıştırılabilir: kullanıcı bir süre Notes'a yazmaya devam ederse yeni görüşme ve maddeler eklenir, var olan
kayda dokunulmaz.

## 2. Mimari ve veri akışı

```
Notes akıllı klasörü "Müsteri" (Etiket: müşteri) ──osascript JXA, salt okunur──▶ [{id, name, folder, body (HTML)}]
  → parseNote: [Firma] · [Aktiviteler] · [GG.AA.YYYY SS:DD - Tür] + checklist · [Notlar] · [Bakım Anlaşması]
  → planImport: firma eşle/aç · klasöre göre fırsat · görüşme · madde → iş   (notesKey ile tekrar yok)
  → writeJson (data/**) → sa check → commit (senkron ya da ajan)
```

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `lib/notes/parse.mjs` | `htmlBlocks`, `parseNote`, `mapType`, `trDate`, `itemTree`, `treeText` | saf; `test/notes.test.mjs` |
| `lib/notes/import.mjs` | `planImport` (saf), `importNotes`, `matchCompany`, `itemTitle`, `projectLinker` | eşleme tablosu aşağıda |
| `lib/notes/read.mjs` | `readNotes(folder)` — `osascript -l JavaScript` | yalnız macOS; Notes'a yazmaz |

## 4. Uçlar ve veri sözleşmesi

Eşleme (kullanıcı kararları 2026-10-28):

| Notes | Depo |
|---|---|
| Klasör **Müşteriler** | firma `type: customer` |
| **Partner** | `type: partner` |
| **Fırsatlar** | `type: prospect` + açık fırsat `stage: lead`, başlık "<Firma> – fırsat (Notes)", konu/tutar `?` |
| **Kaybedilen** | `type: prospect` + fırsat `stage: lost`, `lostReason: "? — …"` |
| diğer klasör | `type: prospect` |
| klasör adı | firma `tags: ["notes:<klasör>"]`, `source: "Apple Notes / <klasör>"` |
| `[Notlar]` metni | firma `notes` ("Apple Notes [Notlar]:" ile) |
| `[GG.AA.YYYY SS:DD - Tür]` | aktivite: Ziyaret → `visit`, Telefon → `call`, Yazışma → `email`, Online → `meeting` + `location`, "…Toplantı/Sunum" → `meeting`, "… - İptal" → `status: cancelled`, diğer (Seyahat, Proje Başlangıcı…) → `note` + başlık konu. Saatli → `+03:00`'ten UTC; saatsiz → `YYYY-MM-DD` (tüm gün). `summary` = açıklama satırları + maddeler |
| checklist maddesi | takip işi: müşteride `type: request`, diğerinde `todo`; **`status: done`**, `due: null`, `createdAt` = görüşme günü, `source` = aktivite dosyası, `#Acil` → `priority: high` (başlıktan çıkar) |
| `[Bakım Anlaşması] : GG.AA.YYYY` | iş açılmaz — bakım takibi istenmiyor (kullanıcı, 2026-10-28); satır `[Notlar]` metniyle firma notunda kalır |
| bağlam | firmanın tek açık projesi varsa: proje başlangıcından sonraki görüşme → `projectId`, öncesi → projeyi doğuran fırsat (`project.dealId`); Fırsatlar/Kaybedilen'de o fırsat |

`notesKey` (her kayıtta): firma `note:<Notes id>`, fırsat `…:deal`, görüşme `…:<gün saat tür>`, iş
`…#<sıra>:<metin başı>`. Var olan anahtar yeniden yazılmaz. Aynı firmanın aynı
gününde Notes'tan gelmemiş **tek** kayıt varsa yeni kayıt açılmaz, onun özetine "Apple Notes:" eklenir.

Firma eşleşmesi: kimlik = adın slug'ı, ya da firma adı aynı, ya da (≥4 harf) firma adı bu adla başlıyor.

## 5. Konfigürasyon

`--folder`: etiketin akıllı klasörü (Notes → Dosya → Yeni Akıllı Klasör → Etiketler: müşteri).
`--file`: daha önce dökülmüş JSON (`[{id, name, folder, modified, created, body}]`) — deneme/test.
`--skip`: firma kimlikleri (ad slug'ı) — müşteri olmayan etiketli notlar.
`--owner`: açılan firma/fırsat/işin `owner`'ı; verilmezse `data/settings/pipeline.json` → `defaultOwner`, o da yoksa boş.

## 6. Tuzaklar ve alınmış kararlar

- **Belirti:** içe aktarılan her kayıtta `owner` koda gömülü bir kişi adıydı; paket başka kurulumda aynı adı
  yazardı ve yayın kapısı adı kişisel bilgi olarak yakaladı. **Çözüm (2026-12-15):** sahip ayardan gelir
  (`defaultOwner`, `--owner`); kod kişi adı bilmez (plan (`docs/plans/sablon-depo.md`) Faz 2).
- **Belirti:** `#müşteri` geçen not bulunamadı (`whose body contains` 0). **Sebep:** Notes etiketleri
  `body()` HTML'ine de `plaintext()`'e de yazmaz; yalnız kendi veritabanında tutar (NoteStore.sqlite —
  okumak Tam Disk Erişimi ister, reddedildi). **Çözüm:** akıllı klasör; otomasyonda normal klasör gibi görünür
  (aynı notu iki kez verebilir → kimlikle tekilleştirilir).
- **Tuzak:** checklist maddesinin **işaretli olup olmadığı** ve **girintisi** `body()`'de yoktur (düz `<ul><li>`).
  **Karar (kullanıcı):** bütün maddeler `done` aktarılır, kullanıcı sürenleri yeniden açar. Girinti
  okunamadığı için alt maddeler de ayrı iş olur (ağaç kodu girintili HTML gelirse çalışır).
- **Karar:** iş `due: null` — 400 bitmiş işin vadesi takvimi doldururdu; maddenin doğduğu gün `createdAt`'tedir.
- **Karar (2026-10-28):** firma kullanıcı tarafından aday dışına (iş ortağı/müşteri) alındıysa Fırsatlar/Kaybedilen
  klasöründen fırsat açılmaz — not Notes'ta eski klasöründe kalsa da yeniden içe aktarma sınıflamayı bozmaz.
  İlk düzeltme: 2 firma iş ortağı (içe aktarmanın açtığı kullanılmamış 2 kaybedilen fırsat silindi), 2 açık fırsat
  kaybedilen, 2 iş ortağı müşteri (işleri `request`).
- **Karar:** var olan kayda dokunulmaz — kullanıcı içe aktarmadan sonra işi açar/kapatır, fırsatı ilerletir;
  ikinci tur bunu ezmemeli.
- **Tuzak:** etiketli notların hepsi müşteri değildir (2026-10-28: kendi firmamızın notu, kişisel bir not) →
  `--skip`.
- **Tuzak:** eski bir JXA otomasyonu (depo dışı launchd görevi) Notes'tan Apple Takvim'e yazmaya
  devam eder; depo da dış takvime yazmaya başlayınca (takvim (`docs/plans/takvim.md`) Faz 3) kapatılmalı.

## 7. Doğrulama

```bash
node --test test/notes.test.mjs
node bin/sa.mjs notes import --dry-run          # sayılar + firma/fırsat önizlemesi, yazmaz
node bin/sa.mjs notes import --skip <id>,<id>
node bin/sa.mjs notes import --dry-run          # ikinci tur: hepsi "skipped"
node bin/sa.mjs check
```

2026-10-28 gerçek veri: 26 not (Müşteriler 8, Fırsatlar 6, Kaybedilen 8, Partner 3, Notes 1), 2 atlandı →
23 yeni firma + 1 güncellenen, 14 fırsat (5 açık, 9 kaybedilen), 144 görüşme + 1 zenginleşen, 391 iş
(389 bitti, 2 bakım açık). İkinci tur 0 kayıt. Aynı gün kullanıcı bakım takibini istemedi: 2 bakım işi silindi
(kullanılmamış, aynı gün açılmış), içe aktarıcı artık bakım işi açmaz.

## 8. Açık işler

- [ ] Atlanan 2 not için kullanıcı kararı
- [ ] Eski Notes otomasyonunun kapatılması — takvim (`docs/plans/takvim.md`) Faz 3'ten sonra
- [ ] Notes'u kalıcı giriş kanalı olarak tutmak istenirse `sa notes import` senkron turuna bağlanabilir (macOS)
