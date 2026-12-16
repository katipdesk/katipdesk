# Sürüm notları

Katip'teki önemli değişiklikler bu dosyada yer alır. Biçim [Keep a Changelog](https://keepachangelog.com/tr-TR/1.1.0/)
düzenini, sürüm numaraları [Anlamsal Sürümleme](https://semver.org/lang/tr/) kurallarını izler.

Sürümler npm'de [`katipdesk`](https://www.npmjs.com/package/katipdesk) paketi olarak yayımlanır. Yeni sürümden
haber almak için bu depoda **Watch → Custom → Releases** seçin.

## [Yayımlanmamış]

### Değişti

- README: git'in ajana karşı güvenlik katmanı olduğu (her değişiklik commit, geçmiş yeniden yazılmaz, silinen
  geri gelir) açıkça anlatıldı.
- Kaynak kod artık [github.com/katipdesk/katipdesk](https://github.com/katipdesk/katipdesk) deposunda da duruyor: her
  sürümde npm paketinin içeriği birebir aktarılır.

## [0.1.0-alpha.0] — 2026-12-15

İlk kurulabilir **ön sürüm**; npm'de `next` etiketiyle yayımlanır (`npx katipdesk@next init firma-adi`).
Aşağıdakiler bir işletmede günlük kullanımda. Kurulum ve güncelleme komutları bu sürümle ilk kez gerçek bir
`npm install` üzerinden denenecek; sorun çıkarsa [Issues](https://github.com/katipdesk/katipdesk/issues).

### Eklenenler

- **Kurulum ve güncelleme:** `npx katipdesk init firma-adi` yeni bir Katip deposu kurar (çekirdek kurallar, veri
  klasörleri, ayar şablonları, git); `npx sa upgrade` paketi günceller ve yalnız Katip'in çekirdek dosyalarını
  yeniler — verinize, ayarlarınıza ve `local/RULES.md`'ye dokunmaz.
- **Mail arşivi:** IMAP'ten gelen ve giden mailleri ve ekleri çeker; firmaya, fırsata ve projeye bağlar; spam
  ve bültenleri ayıklar. Mail içeriği ve ekler yalnız mailleri çeken bilgisayarda kalır.
- **Güvenli ek önizleme:** Office dosyaları salt okunur tabloya ya da metne çevrilir, PDF'ler korumalı alanda
  gösterilir. Ek hiçbir zaman çalıştırılmaz; makro, ActiveX, OLE ve DDE içeren Office ekleri kaydedilmez.
- **Dosya tabanlı CRM:** firma, kişi, fırsat (satış hunisi), proje, görüşme, takip işi ve talep, ürün kartı.
  Her kayıt bir JSON dosyasıdır ve git tarihçesinde tutulur.
- **Ticari belgeler:** teklif → proforma → ihracat faturası → çeki listesi zinciri; Türkçe ve İngilizce A4
  HTML + PDF.
- **Cockpit:** tarayıcıda açılan canlı satış panosu ve takvim; veri değişince sayfa kendiliğinden güncellenir.
- **Zamanlayıcı:** düzenli senkron turu (mail, eşleştirme, belge, denetim, commit, push) ve cockpit sunucusu;
  macOS, Windows ve Linux için.
- **Telegram botu:** telefondan ajana iş yazma, günlük gündem; yalnız eşleştirilmiş hesap.
- **Apple Notes içe aktarımı (macOS):** etiketli müşteri notlarından firma, fırsat, görüşme ve iş.
- **Ajan kuralları:** Claude Code, GitHub Copilot, Codex, Gemini CLI ve Cursor aynı kuralları okur. Çekirdek
  kurallar paketle gelir, kurulumun kendi kuralları ayrı dosyada durur ve güncellemede ezilmez.
- **Yayın kapısı:** paket yayımlanmadan önce içeriği taranır; iş verisi ya da kişisel bilgi pakete giremez.

### Değişenler

- Lisans MIT'ten [FSL-1.1-MIT](LICENSE)'e geçti. Kullanmak, değiştirmek ve kendi işinizde çalıştırmak
  serbest; Katip'i rakip ticari ürün ya da hizmet olarak sunmak yasak. Her sürüm iki yıl sonra kendiliğinden
  MIT olur. 0.0.1 kendi lisansında (MIT) kalır.

## [0.0.1] — 2026-10-21

### Eklenenler

- npm'de paket adı rezervasyonu. Çalışan kod içermez.

[Yayımlanmamış]: https://github.com/katipdesk/katipdesk
[0.1.0-alpha.0]: https://www.npmjs.com/package/katipdesk/v/0.1.0-alpha.0
[0.0.1]: https://www.npmjs.com/package/katipdesk/v/0.0.1
