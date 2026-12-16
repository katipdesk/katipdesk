<!--
  MODÜL DOKÜMANTASYON ŞABLONU — Katip (katipdesk)
  Kullanım: bu dosyayı core/modules/<modül>/<modül>.md olarak kopyala ve doldur.

  Kurallar (tamamı: core/AGENTS.core.md → "Ortak çalışma protokolü"):
  - Yeni doküman ekledin ya da güncelledin → core/AGENTS.core.md modül indeksine satır
    ekle (alt doküman ise ana modül dokümanından linkle), docs/AGENT-LOG.md'ye
    bir satır bırak, `node bin/sa.mjs check` çalıştır.
  - Bölüm başlıkları SİLİNMEZ. Bilgi yoksa gövdeye `_Yok._` yaz.
    Henüz incelenmediyse `_Analiz bekleniyor._` yaz.
  - Künye tablosu ve 1 / 3 / 6 numaralı bölümler ZORUNLUDUR.
  - Her içerik değişikliğinde künyedeki "Güncelleme" tarihini tazele.
  - Bölme kuralı: bu dosya ~200 satırı aşarsa VEYA tek bir alt bileşenin
    anlatımı ~40 satırı geçerse, o bileşeni aynı klasörde
    `<modül>-<bileşen>.md` olarak ayır; burada 1-2 cümlelik özet + link kalsın.
  - Tahmin yazma. Kodda doğrulanmamış bilgiyi "?" ile işaretle. Başkasının
    yazdığından şüpheleniyorsan silme; satır sonuna
    "⚠ doğrulanmadı (<agent>, <tarih>)" bırak.
  - Sır yazma. Parola, uygulama şifresi, token dokümana girmez — yalnızca
    ortam değişkeninin adı ve hangi dosyada durduğu yazılır.
-->

# <ModülAdı>

> Tek cümlelik amaç — bu modül kime, hangi işi yapıyor.

| Alan | Değer |
|---|---|
| Kapsam | `data/<klasör>` · ilgili komut (`node bin/sa.mjs …`) |
| Kod | `lib/<modül>/…` |
| Veri | okuduğu / yazdığı `data/**` klasörleri — yoksa `—` |
| Konfigürasyon | `config/<dosya>.json` · `.env` anahtar adları — yoksa `—` |
| Durum | 🟢 Aktif / 🟡 Kısmi / 🔴 Beklemede / ⚪ Kullanım dışı |
| Güncelleme | YYYY-AA-GG |

## 1. Amaç

Ne problemi çözüyor, hangi iş akışını taşıyor. 3–6 cümle. Alan terimleri
(fırsat, proforma, çeki listesi…) burada tanımlanır.

## 2. Mimari ve veri akışı

Girdi → işlem → çıktı zinciri. Karmaşıksa ```mermaid flowchart.

## 3. Bileşenler

| Dosya | Görev | Detay |
|---|---|---|
| `lib/x/y.mjs` | … | — |

## 4. Uçlar ve veri sözleşmesi

Komutlar, dosya biçimleri, HTTP uçları (varsa).

## 5. Konfigürasyon

`config/*.json` anahtarları, `.env` değişken adları, varsayılanlar.

## 6. Tuzaklar ve alınmış kararlar

Bir daha aynı hataya düşmemek için. Her madde: **belirti → sebep → çözüm.**

## 7. Doğrulama

Hangi komut koşturulur, ne görülmeli.

## 8. Açık işler

- [ ] Bilinen eksik / bekleyen iş
