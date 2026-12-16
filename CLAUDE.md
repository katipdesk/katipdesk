# CLAUDE.md — işaretçi

Bu depoda ajan kurallarının girişi **[AGENTS.md](AGENTS.md)** dosyasıdır; kurallar iki katmandır
ve Claude Code ikisini aşağıdaki içe alma satırlarıyla kendiliğinden yükler (Codex, Cursor, Gemini CLI,
Copilot aynı iki dosyayı AGENTS.md üzerinden okur):

@core/AGENTS.core.md
@local/RULES.md

**Şimdi yap:** çekirdekteki "Ortak çalışma protokolü" → oturum başı adımını (`git pull` +
`docs/AGENT-LOG.md` + `git log`) uygula.

En kritik iki kural, yanlışlıkla atlanmasın diye burada da: **bu depo otomatik commit +
push yapar** — iş birimi bitip `node bin/sa.mjs check` yeşilse onay beklemeden yalnız işin
dosyalarını commit'le ve push et (`--force` asla); **hiçbir bilgiyi araç belleğine yazma**.

**Buraya kural yazma.** Buraya yazılan kuralı diğer ajanlar görmez ve dosyalar
sürüklenir. Genel kural → `core/AGENTS.core.md`, bu kuruluma ait kural → `local/RULES.md`,
modül bilgisi ve komut → `docs/**`.

### Claude Code'a özel notlar

- `~/.claude` altındaki proje memory'sine **hiçbir şey yazma** (auto memory dahil); bilgi
  `core/AGENTS.core.md` → "Bellek nerede tutulur" tablosundaki yere gider. Orada birikmiş bir bilgi
  görürsen depoya taşı, memory'den sil.
- Artifact'a ya da başka bir dış servise yayın yok (kullanıcı açıkça istemedikçe) — cockpit yereldir.
- `.claude/settings.local.json` git dışıdır (makineye özel izinler).
