# AGENTS.md — Katip (katipdesk)

Bu depoda çalışan bütün AI ajanlarının (Claude Code, Codex, Cursor, Gemini CLI, Copilot, …) giriş
noktası. Kurallar iki katmandır — nginx'teki `include` gibi; **ikisini de bu sırayla oku**:

1. **[core/AGENTS.core.md](core/AGENTS.core.md)** — çekirdek: bellek ve git kuralları, ortak çalışma
   protokolü, satış iş akışları, modül indeksi. Katip paketiyle gelir; kurulumda elle düzenlenmez.
2. **[local/RULES.md](local/RULES.md)** — bu kurulumun kuralları, tercihleri ve gerçek örnekleri.
   Çekirdeğe ekler; çakışmada bu geçerlidir — sır, geçmişi yeniden yazmama ve buluta yayın yok kuralları
   hariç.

**Şimdi yap:** ikisini okuduktan sonra çekirdekteki "Ortak çalışma protokolü" → oturum başı adımını
uygula (`git pull` + `docs/AGENT-LOG.md` + `git log`).

**Buraya kural yazma.** Bu dosya yalnız içe alma listesidir. Her kurulum için geçerli kural
`core/AGENTS.core.md`'ye (yalnız geliştirme deposunda), bu kuruluma ait kural `local/RULES.md`'ye,
modül bilgisi `docs/**`'a.
