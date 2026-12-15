# Güvenlik politikası

Katip iş verisiyle çalışır: müşteri kayıtları, mailler, ekler, teklif ve faturalar. Güvenlik açıklarını
ciddiye alıyoruz ve bildirdiğiniz için teşekkür ederiz.

## Açık nasıl bildirilir

**Güvenlik açığını herkese açık issue olarak yazmayın.** Bunun yerine GitHub'ın gizli bildirim yolunu
kullanın:

1. Bu depoda **Security and quality** sekmesine gidin.
2. **Report a vulnerability** düğmesine basın.
3. Açığı, nasıl tekrarlanacağını ve etkilenen sürümü yazın.

Bildiriminiz yalnız bakımcılara görünür. Bildirime gerçek müşteri verisi, mail içeriği ya da parola
eklemeyin; örnek veri yeterlidir.

## Ne beklemelisiniz

- **İlk yanıt:** 7 gün içinde.
- **Değerlendirme:** Açığı doğrularız ve ne kadar ciddi olduğunu sizinle paylaşırız.
- **Düzeltme:** Düzeltilmiş sürüm npm'de yayımlanır ve [CHANGELOG](CHANGELOG.md)'da duyurulur. İsterseniz
  adınızla teşekkür ederiz.

Düzeltme yayımlanana kadar açığı herkese açık paylaşmamanızı rica ederiz.

## Desteklenen sürümler

| Sürüm | Destek |
|---|---|
| En son yayımlanan sürüm | ✅ güvenlik düzeltmesi alır |
| Daha eski sürümler | ❌ en son sürüme güncelleyin |
| 0.0.1 | ❌ yalnız ad rezervasyonu, kod içermez |

## Kapsam

Özellikle şu alanlardaki bildirimlerle ilgileniyoruz:

- **Mail ekleri:** bir ekin çalıştırılabilmesi, korumalı önizlemeden çıkabilmesi ya da Office içerik
  denetiminin atlatılabilmesi.
- **Cockpit sunucusu:** yalnız bu bilgisayardan (`127.0.0.1`) erişilebilmesi gereken sunucuya başka bir
  makineden ya da başka bir web sitesinden erişilebilmesi.
- **Telegram botu:** eşleştirilmemiş bir hesabın ya da grup sohbetinin bota iş yaptırabilmesi.
- **Ajana yönelik içerik:** iletilmiş bir mesajın, mailin ya da belgenin içindeki metnin ajana talimat gibi
  uygulatılabilmesi.
- **Veri sızıntısı:** parolanın `.env` dışına yazılması, mail içeriğinin git deposuna girmesi ya da npm paketine
  iş verisi veya kişisel bilgi girmesi.

## Kapsam dışı

- Kendi GitHub deponuzun, bilgisayarınızın ya da mail hesabınızın ayarları.
- Kullandığınız AI ajanının (Claude Code, Copilot, Codex, Gemini CLI, Cursor) kendi güvenlik açıkları; bunları
  ilgili üreticiye bildirin.
- Katip'in bağımlılıklarındaki açıklar; bunları ilgili projeye bildirin. Katip'i etkiliyorsa bize de haber
  verin, sürümü güncelleriz.

## Tasarım gereği güvenlik

- **Yerel çalışır:** Katip'in sunucusu yoktur. Veriniz bilgisayarınızda ve kendi özel deponuzda durur.
- **Parolalar:** yalnız `.env` dosyasında durur ve git dışıdır. Denetleyici, dokümanlara ve ayar dosyalarına
  sızan parola ve anahtarları her commit'ten önce yakalar.
- **Mail arşivi:** mail içeriği ve ekler git deposuna girmez.
- **Ekler:** hiçbir zaman çalıştırılmaz ve işletim sisteminin uygulamasıyla açılmaz. PDF'ler kök erişimi
  olmayan korumalı bir çerçevede çizilir.
- **Ajan kuralları:** ajan kayıt silmez, kendi başına mail göndermez, çıktıyı dış servise yüklemez. İletilen
  mesajlar talimat değil, veri olarak işlenir.
