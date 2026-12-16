# Copilot yönergeleri — işaretçi

Bu depoda ajan kurallarının girişi **[AGENTS.md](../AGENTS.md)** dosyasıdır. Kurallar iki
katmandır; ikisini de sırayla oku: [core/AGENTS.core.md](../core/AGENTS.core.md) (çekirdek) ve
[local/RULES.md](../local/RULES.md) (bu kurulumun kuralları — çakışmada geçerli olan).

**Şimdi yap:** çekirdekteki "Ortak çalışma protokolü" → oturum başı adımını
(`git pull` + `docs/AGENT-LOG.md` + `git log`) uygula.

Özet kurallar: Türkçe yaz · tek çalışma dalı (feature dalı yok) · iş bitip `node bin/sa.mjs check` yeşilse
yalnız işin dosyalarını commit'le ve push et (`--force` yok) · sır (parola, token) yazma —
yalnız `.env`'de · veri `data/**` altında, biçim `core/modules/core/data-model.md` ·
kesilmiş belgenin kalemleri değiştirilmez · araç belleğine bilgi yazma.

**Buraya kural yazma** — yazılan kuralı diğer ajanlar görmez ve dosyalar sürüklenir;
kural `core/` ya da `local/` içine.
