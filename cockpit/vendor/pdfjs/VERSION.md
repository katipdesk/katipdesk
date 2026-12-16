# pdf.js (gömülü)

| | |
|---|---|
| Paket | `pdfjs-dist` **6.4.299** (Mozilla, Apache-2.0 — `LICENSE`; yazı tipleri `standard_fonts/LICENSE_*`) |
| Kaynak | `npm pack pdfjs-dist@6.4.299` — bütünlük `sha512-AVl138zALtfaAPvADulE0PZThbYzCBS79nL4pOSL/6Sm/4AH5A21BD9VHt97OlCuzJuCpmeZtAtkinisF4Vb1g==` (npm kaydıyla eşleşti, 2026-10-26) |
| Alınan | `build/pdf.min.mjs`, `build/pdf.worker.min.mjs`, `cmaps/`, `standard_fonts/` — değiştirilmeden |
| Alınmayan | `pdf.sandbox*` (PDF JavaScript'ini çalıştıran modül), `web/` (tam görüntüleyici, annotation/form katmanı), `wasm/`, `iccs/` |
| Kullanan | `cockpit/viewer/pdf-viewer.mjs` — köksüz sandbox iframe; ayrıntı `docs/modules/mail/mail-preview.md` |

Güncelleme: aynı komutla yeni sürümü indir, `npm view pdfjs-dist@<sürüm> dist.integrity` ile karşılaştır,
yukarıdaki dört parçayı değiştir, bu tabloyu ve `mail-preview.md` §6'yı güncelle, PDF önizlemeyi elle dene.
