# Ajan Günlüğü

Bu depoda çalışan ajanların **birbirini görmesi için** tutulan ortak defter. Bir ajan
bir modülü ya da veriyi değiştirdiğinde buraya bir satır bırakır; sonraki ajan oturuma
başlarken ilk iş bu tabloyu okur.

Kurallar — [core/AGENTS.core.md](../core/AGENTS.core.md#ortak-çalışma-protokolü) protokolünün parçasıdır:

1. **Yeni satır en üste**, tablo başlığının hemen altına eklenir.
2. **Başkasının satırı silinmez, düzenlenmez.** Yanlışsa yeni satır: `düzeltme: <tarih> satırı …`.
3. Satır, **dokümana ya da veriye yansıyan** iş için yazılır. Otomatik senkron yazmaz (git log tutar).
4. Yarım iş `YARIM:` ile başlar; tamamlanınca en üste `kapandı:` satırı eklenir.
5. **Agent** alanı: `claude-opus-5.5`, `codex`, `cursor`, `gemini-cli`, `copilot`, `insan:<ad>`.
   **Kapsam** alanı: modül adı (`mail`, `documents`, `cockpit`, `crm`, `automation`, `data-model`),
   `veri` (CRM kaydı işleri) ya da `repo` / `docs`.
6. **Satır özettir** (≤600 karakter): ayrıntı plana, modül dokümanına ya da `decisions.md`'ye.
7. Dosya **24 KB'ı** aşarsa en eski satırlar `docs/agent-log-archive.md` dosyasına taşınır (silinmez).

Biçim denetimi: `node bin/sa.mjs check`

| Tarih | Agent | Kapsam | Ne değişti | Doküman |
|---|---|---|---|---|
