# Katip — işletmenin satış belleği, bir klasörde

Katip, küçük bir işletmenin satış ve pazarlama işlerini (**mailler, müşteriler, fırsatlar, teklifler,
faturalar, görüşmeler**) tek bir klasörde düz dosyalar olarak toplar. Bu klasörü, VS Code'da zaten
kullandığınız **AI ajanıyla sohbet ederek** yönetirsiniz. Klasör sizin özel git deponuzdur: her değişiklik
tarihçeye girer, yedeklenir, yanlışlıkla silinen her şey geri gelir.

> **Durum: erken sürüm (0.x).** Katip bir işletmede günlük olarak kullanılıyor; kurulum ve güncelleme
> komutları yeni. Ön sürümler npm'de `next` etiketiyle yayımlanır. Kaynak kod, sürüm notları ve geri bildirim:
> [github.com/katipdesk/katipdesk](https://github.com/katipdesk/katipdesk).

## Kimin için

- İhracat ya da B2B satış yapan, 1–10 kişilik satış ekibi olan işletmeler.
- Müşteri bilgisi mail kutusunda, Excel'de ve kafalarda dağınık duran herkes.
- "CRM yazılımı aldık, kimse veri girmedi" diyenler: Katip'te veriyi **ajan girer**, siz anlatırsınız.

**Ne değildir:** Bulut servisi değildir; her şey sizin bilgisayarınızda ve sizin deponuzda durur.
Muhasebe programı değildir. Yasal e-Fatura/e-Arşiv kesmez; ihracatta kullanılan ticari fatura ve proforma
üretir, yasal fatura numarasını entegratörünüzden alıp belgeye işler.

## Nasıl çalışır

```
mail kutusu ──(düzenli aralıkla, spam elenir)──▶ yerel mail arşivi (yalnız sizin bilgisayarınızda)
                                                        │
siz: "ACME ile görüştük, 8 hafta teslim dedik" ──▶ ajan ─┼─▶ firma · kişi · fırsat · görüşme · takip işi
siz: "ACME'ye 2 makine için teklif hazırla"    ──▶ ajan ─┼─▶ teklif → proforma → fatura → A4 PDF
                                                        │
                                                        ├─▶ cockpit: tarayıcıda canlı satış panosu
                                                        └─▶ git commit + push ──▶ sizin özel GitHub deponuz
```

1. **Zamanlayıcı** arka planda çalışır: yeni mailleri çeker, bilinen firmalara bağlar, değişen belgeleri
   PDF'e basar ve değişiklikleri sizin deponuza gönderir. Mail içeriği ve ekler depoya gitmez,
   bilgisayarınızda kalır.
2. **Cockpit'e** bakarsınız: açık fırsatlar, bugünün işleri, gecikenler, vadesi geçen alacaklar, cevap
   bekleyen mailler, takvim.
3. **Ajanla konuşursunuz**: görüşmeyi anlatır, teklif ister, "bu mailleri tara" dersiniz. Ajan dosyaları
   yazar, cockpit sayfa yenilemeden güncellenir.

Hangi ajanı kullandığınız fark etmez: Claude Code, GitHub Copilot, Codex, Gemini CLI ve Cursor aynı
kuralları okur. Kurallar deponuzda yazılıdır: çekirdek kurallar paketle gelir, sizin tercihleriniz ayrı bir
dosyada durur ve güncellemede ezilmez.

## Sohbetle kullanım

Komut ezberlemeniz gerekmez. Ajana düz Türkçe yazarsınız:

| Siz yazarsınız | Ajan yapar |
|---|---|
| "Kurulumu yap, beni başlat" | Firma bilgilerinizi ve mail hesabınızı soru-cevapla alır, bağlantıyı test eder, zamanlayıcıyı kurar |
| "Eşleşmeyen mailleri tara" | Yeni müşteri adayı, kişi, fırsat ve takip işi açar; reklam ve bültenleri ayıklar |
| "Bugün ACME'nin satın almacısıyla görüştük, %5 indirim istedi, Cuma dönecekler" | Görüşmeyi kaydeder, fırsatın sonraki adımını Cuma'ya koyar, takip işi açar |
| "ACME'ye 2 adet TX-200 için EUR teklif hazırla, FCA, 8 hafta" | Teklifi ürün kartından doldurur, A4 PDF üretir |
| "Q-2026-0003 kabul edildi, proforma kes" | Tekliften proforma türetir, numara verir, PDF basar, fırsatı kazanıldı yapar |
| "Bu haftayı özetle" | Satış hunisi, biten işler, gelen talepler, geciken alacaklar |

Telefondan da çalışır: Telegram botuna "bugün ACME'ye gittim, şunları istediler" yazarsınız, ajan kaydı
açar ve cevabı Telegram'a gönderir.

## Yetenekler

| Yetenek | Durum |
|---|---|
| **Mail arşivi:** IMAP'ten gelen/giden mail ve ekleri çekme, firmaya/fırsata/projeye bağlama, spam ve bülten ayıklama, ekleri güvenli önizleme (ek hiçbir zaman çalıştırılmaz) | 🟢 kullanımda |
| **Dosya tabanlı CRM:** firma, kişi, fırsat (huni), proje, görüşme, takip işi ve talep, ürün kartı | 🟢 kullanımda |
| **Ticari belgeler:** teklif → proforma → ihracat faturası → çeki listesi; A4 HTML + PDF, Türkçe/İngilizce | 🟢 kullanımda |
| **Cockpit:** canlı pano ve takvim; veri değişince sayfa kendiliğinden güncellenir | 🟢 kullanımda |
| **Zamanlayıcı:** macOS, Windows, Linux için düzenli senkron | 🟡 macOS'ta kullanımda, Windows denenmedi |
| **Telegram botu:** telefondan ajana iş, günlük gündem | 🟡 gerçek botla doğrulanıyor |
| **Apple Notes içe aktarımı:** etiketli müşteri notlarından firma, fırsat ve görüşme | 🟢 macOS |

## Verileriniz ve gizlilik

- **Git, ajana karşı güvenlik katmanıdır.** Ajanın yaptığı her değişiklik git'e commit olarak kaydedilir: kim,
  ne zaman, neyi değiştirdi, hepsi tarihçede görünür. Ajan geçmişi yeniden yazamaz (`--force` push, `amend`,
  `reset --hard` kurallarda yasaktır), kayıt silmez; yanlış bir düzenleme ya da yapay zekânın sildiği bir dosya
  tek komutla eski hâline döner. Ajan her işin sonunda ne yaptığını `docs/AGENT-LOG.md` günlüğüne de yazar.
- Verileriniz **sizin** bilgisayarınızda ve **sizin** özel deponuzda durur. Katip'in sunucusu yoktur.
- Mail içeriği ve ekleri depoya bile gitmez, yalnız mailleri çeken bilgisayarda kalır.
- Parolalar yalnız `.env` dosyasında durur; bu dosya hiçbir zaman commit'lenmez.
- Ajan kayıt silmez, kesilmiş faturanın kalemini değiştirmez, kendi başına mail göndermez ve hiçbir çıktıyı
  dış servise yüklemez. Bunlar ajan kurallarında yazılıdır; her commit'ten önce denetleyici kontrol eder.

## Kurulum

Gerekenler: [Node.js](https://nodejs.org) 18.17 veya üstü, [git](https://git-scm.com),
[VS Code](https://code.visualstudio.com) ve bir AI ajan eklentisi. PDF için bilgisayarda Chrome ya da Edge
olması yeter.

```bash
npx katipdesk init firma-adi        # ön sürümü denemek için: npx katipdesk@next init firma-adi
```

Bu komut `firma-adi` klasöründe yeni bir Katip deposu kurar: ajan kuralları, veri klasörleri, ayar
şablonları ve git deposu. Ardından klasörü VS Code ile açıp ajana **Kurulumu yap, beni başlat** yazarsınız;
ajan firma bilgilerinizi ve mail hesabınızı soru-cevapla alır, bağlantıyı dener, zamanlayıcıyı kurar.
Git bilgisi gerekmez. Klasörü kendi **özel (private)** GitHub deponuza göndermeniz önerilir.

## Güncelleme

Ajana **Katip'i güncelle** deyin ya da klasörde çalıştırın:

```bash
npx sa upgrade
```

Paket güncellenir ve Katip'in çekirdek kuralları yenilenir. Verinize, ayarlarınıza ve kendi kurallarınıza
(`local/RULES.md`) dokunulmaz. Değişiklikler: [CHANGELOG](CHANGELOG.md).

## Yol haritası

- Giden mail: ajan taslağı yazar, siz onaylarsınız, sistem gönderir
- Müşteri araştırması: web'den firma künyesi, kaynaklarıyla
- Ürün kataloğu ve müşteriye özel fiyat listesi
- Google ve şirket takvimiyle eşitleme
- Microsoft 365 / Gmail için OAuth2
- Kur çevrimi (TCMB) ve e-Fatura entegratör bağlantısı

## Geri bildirim

Soru, hata bildirimi ve öneriler için [GitHub Issues](https://github.com/katipdesk/katipdesk/issues) bölümünü kullanın.
GitHub'daki kod, her sürümde npm paketinden birebir aktarılır; geliştirme ayrı bir depoda yürüdüğü için pull
request'leri doğrudan birleştiremiyoruz — düzeltme önerinizi issue olarak açın. Lütfen issue'lara gerçek
müşteri adı, mail içeriği ya da parola yazmayın. Güvenlik açıklarını herkese açık yazmayın:
[güvenlik politikası](https://github.com/katipdesk/katipdesk/blob/main/SECURITY.md).

## Lisans

Katip [FSL-1.1-MIT](LICENSE) lisansıyla dağıtılır (Functional Source License, MIT geleceği):

- Kullanmak, değiştirmek ve kendi işinizde çalıştırmak **serbesttir**. Katip'i müşterilerinize kurup
  danışmanlık vermek de serbesttir.
- Katip'in yerine geçen ya da aynı işi gören **ticari bir ürün veya hizmet** olarak sunmak yasaktır.
- Her sürüm, yayın tarihinden **iki yıl sonra** kendiliğinden MIT lisansına geçer.

Bağlayıcı olan, [LICENSE](LICENSE) dosyasındaki metindir.

---

### English

**Katip** is a local-first sales desk for small B2B and export businesses. Mail, customers, deals, quotes,
invoices and meetings live as plain files in your own private git repository, and you manage them by talking
to the AI coding agent you already use (Claude Code, Copilot, Codex, Gemini CLI, Cursor). It has no server
and no cloud: mail content stays on your machine. Git is the safety net against the AI: every change the
agent makes is a commit, history is never rewritten, and anything the agent deletes can be restored. The interface and documents are currently Turkish-first,
and documents can be issued in English. Install with `npx katipdesk init my-desk`, update with
`npx sa upgrade`. License: [FSL-1.1-MIT](LICENSE). Each release becomes MIT after two years.
