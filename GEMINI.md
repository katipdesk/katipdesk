# GEMINI.md — işaretçi

Bu depoda ajan kurallarının girişi **[AGENTS.md](AGENTS.md)** dosyasıdır. Kurallar iki
katmandır; ikisini de sırayla oku: [core/AGENTS.core.md](core/AGENTS.core.md) (çekirdek) ve
[local/RULES.md](local/RULES.md) (bu kurulumun kuralları — çakışmada geçerli olan).

**Şimdi yap:** çekirdekteki "Ortak çalışma protokolü" → oturum başı adımını
(`git pull` + `docs/AGENT-LOG.md` + `git log`) uygula.

Gemini'nin kendi belleğine (`save_memory`, `~/.gemini`) bu projeye ait bilgi yazma.

**Buraya kural yazma** — yazılan kuralı diğer ajanlar görmez ve dosyalar sürüklenir;
kural `core/` ya da `local/` içine.
