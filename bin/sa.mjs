#!/usr/bin/env node
// sa — Katip (katipdesk) komut satırı. Ajan bağımsızdır: insan da, herhangi bir AI ajanı da
// aynı komutları çalıştırır. Komut listesi: node bin/sa.mjs help
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, PKG, rel } from '../lib/paths.mjs';
import { loadEnv } from '../lib/env.mjs';

loadEnv(); // .env her komutta yüklenir (SA_CHROME, SA_IMAP_DEBUG de buradan gelebilir)
const argv = process.argv.slice(2);
const flags = {};
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--no-')) flags[a.slice(5)] = false;
  else if (a.startsWith('--')) {
    const k = a.slice(2);
    if (argv[i + 1] && !argv[i + 1].startsWith('--')) flags[k] = argv[++i];
    else flags[k] = true;
  } else pos.push(a);
}
const [cmd, sub, ...rest] = pos;
const out = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));

const HELP = `sa — Katip (katipdesk)

  init <klasör> [--spec <sürüm|arşiv>] [--no-install] [--no-git]
                                 yeni Katip deposu kur (npx katipdesk init firma-adi): çekirdek kurallar, veri klasörleri,
                                 ayar şablonları, bin/sa.mjs kısayolu, npm install, git init + ilk commit
  upgrade [--no-install] [--force]   paketi güncelle (npm update katipdesk) ve pakete ait dosyaları yenile
                                 (core/, AGENTS.md, CLAUDE.md, GEMINI.md, copilot, .env.example, bin/sa.mjs);
                                 data/, config/, local/, docs/ dokunulmaz; sonunda sa check
  sync [--no-git] [--no-mail] [--no-commit] [--no-push] [--no-pdf] [--no-hook]
                                 tam senkron turu (zamanlanmış görevin yaptığı)
  mail fetch [--account <id>]    IMAP'ten yeni mailleri çek
  mail link [--all]              mailleri firma + bağlamla (fırsat/proje) eşleştir; --all otomatik bağları yeniden hesaplar
  mail unmatched [--limit 50]    firması bulunamayan + triyajsız mailler
  mail pending [--limit 50]      triyajı yapılmamış bütün mailler, bağıyla (ajan triyajı için)
  mail backfill --since YYYY-MM-DD [--until YYYY-MM-DD] [--company <id>[,<id>]] [--match <adres|alan>] [--mailbox <yol>[,<yol>]] [--dry-run] [--account <id>]
                                 geçmişe dönük çekim (kaldığı yeri bozmaz); --company firmanın alan adı + kişileri; --dry-run yalnız sayar
  mail route [--dry-run] [--account <id>]   yönlendirme kurallarını (config/mail.json → route) var olan maillere uygula:
                                 sunucuda kuralın klasörüne taşı, yerel kopyayı sil (yeni mailde çekim bunu kendisi yapar)
  mail test [--account <id>]     bağlantıyı dene, kutuları listele
  mail skipped [--account <id>] [--limit 50]   filtrenin elediği mailler (spam/bülten/tehlike; git dışı kayıt)
  mail junk [--account <id>] [--limit 50]      spam klasörü (sunucu, yalnız başlık) + elenen bülten; her öğenin anahtarı
  mail spam <mail-id|anahtar>    spam: gönderen spam listesine, mail sunucuda spam klasörüne, yerel kopya silinir
  mail notspam <anahtar>         spam değil: gönderen izin listesine, mail gelen kutusuna alınıp kaydedilir
  mail attcheck [--fix] [--account <id>]  kayıtlı ekleri bugünkü denetimle tara (makro, OLE paketi, DDE…); --fix yerel kopyayı siler
  doc new <quote|proforma|invoice|packing-list> [--company <id>] [--from <no>] [--deal <id>] [--date YYYY-MM-DD]
  doc render <no|tip/no|dosya> [--no-pdf]   belgeyi HTML(+PDF) üret
  doc render --all [--force] [--no-pdf]     değişen (ya da --force ile tüm) belgeler
  doc list                       belge özeti
  cockpit build                  cockpit/data.js üret
  cockpit serve [--port 4310] [--open]      canlı cockpit sunucusu (http://127.0.0.1:4310)
  telegram setup                 bot token'ını dene (.env → TELEGRAM_BOT_TOKEN), komut listesini kur
  telegram pair [--minutes 10]   eşleştirme kodu üret; bota /pair <kod> yazan hesap izin listesine girer
  telegram serve                 botu çalıştır (zamanlayıcı servisi; elle de çalışır)
  telegram test | status         izinlilere deneme mesajı | durum ve son işler
  telegram send <metin> [--to <kimlik>]     izinli kullanıcılara düz mesaj
  telegram agenda                /bugun metnini burada yazdır (göndermez)
  notes import [--folder Müsteri] [--file <json>] [--skip <firma-id>[,…]] [--dry-run]
                                 Apple Notes'tan içe aktar (yalnız macOS): akıllı klasördeki (#müşteri) notlar → firma, fırsat,
                                 görüşme, iş; tekrar çalıştırılabilir (var olana dokunmaz). --dry-run yalnız sayar
  schedule install [--interval 30] [--no-cockpit] [--no-telegram]   zamanlanmış görevleri kur (mac/win/linux)
  schedule uninstall | status
  vscode install [--cli <yol>] [--if-missing]   çalışma alanı eklentisi (VS Code, Antigravity IDE, Cursor…):
                                 açılışta cockpit ortada, sol panel kapalı, ajan sohbeti sağda
  vscode uninstall [--cli <yol>]
  test                           birim testleri (test/*.test.mjs, node:test — saf modüller: hesap, filtre, eşleştirme, depo)
  check                          doküman + veri denetimi + testler (commit öncesi)
`;

async function main() {
  switch (cmd) {
    case 'init': {
      const { initWorkspace } = await import('../lib/workspace.mjs');
      const r = initWorkspace(sub, { spec: flags.spec, install: flags.install !== false, git: flags.git !== false });
      out(r);
      out(`\nSonraki adım: klasörü VS Code ile açın ve ajana "Kurulumu yap, beni başlat" yazın.`);
      return;
    }
    case 'upgrade': {
      const { upgradeWorkspace } = await import('../lib/workspace.mjs');
      const r = upgradeWorkspace({ install: flags.install !== false, force: !!flags.force, from: flags.from && flags.from !== true ? String(flags.from) : undefined });
      if (r.delegated) { process.exitCode = r.status ?? 1; return; }
      out(r);
      if (!r.check.ok) process.exitCode = 1;
      return;
    }
    case 'sync': {
      const { runSync } = await import('../lib/sync.mjs');
      const r = await runSync({ git: flags.git, mail: flags.mail, commit: flags.commit, push: flags.push, pdf: flags.pdf, hook: flags.hook });
      process.exitCode = r.ok || r.skipped ? 0 : 1;
      return;
    }
    case 'mail': {
      if (sub === 'fetch') return out(await (await import('../lib/mail/fetch.mjs')).fetchAll({ only: flags.account }));
      if (sub === 'link') return out((await import('../lib/mail/link.mjs')).linkAll({ all: !!flags.all }));
      if (sub === 'unmatched' || sub === 'pending') {
        const lk = await import('../lib/mail/link.mjs');
        const list = (sub === 'pending' ? lk.pendingMails : lk.unmatchedMails)(Number(flags.limit) || 50);
        return out(list.map((m) => ({ ...m, file: rel(m.file) })));
      }
      if (sub === 'test') return out(await (await import('../lib/mail/fetch.mjs')).testAccount(flags.account));
      if (sub === 'route') {
        const { acquireLock, releaseLock } = await import('../lib/sync.mjs');
        if (!flags['dry-run'] && !acquireLock('mail-route')) throw new Error('senkron sürüyor — biraz sonra tekrar deneyin');
        try { return out(await (await import('../lib/mail/fetch.mjs')).routeExisting({ dryRun: !!flags['dry-run'], only: flags.account })); }
        finally { if (!flags['dry-run']) releaseLock(); }
      }
      if (sub === 'backfill') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(flags.since || '')) throw new Error('--since YYYY-MM-DD gerekli');
        const { backfillAccount } = await import('../lib/mail/fetch.mjs');
        const { mailConfig, enabledAccounts } = await import('../lib/mail/config.mjs');
        const { readJson } = await import('../lib/store.mjs');
        const { dirs } = await import('../lib/paths.mjs');
        const match = String(flags.match && flags.match !== true ? flags.match : '').split(',').filter(Boolean);
        for (const id of String(flags.company && flags.company !== true ? flags.company : '').split(',').filter(Boolean)) {
          const c = readJson(path.join(dirs.companies, `${id}.json`));
          match.push(...(c.emailDomains || []), ...(c.contacts || []).map((p) => p.email).filter((e) => e && !(c.emailDomains || []).some((d) => e.toLowerCase().endsWith('@' + d))));
        }
        const cfg = mailConfig();
        const accs = enabledAccounts(cfg).filter((a) => !flags.account || a.id === flags.account);
        const res = [];
        const boxes = flags.mailbox && flags.mailbox !== true ? String(flags.mailbox).split(',').map((p) => ({ path: p })) : null; // yön gönderenden çıkar
        for (const acc0 of accs) { const acc = boxes ? { ...acc0, mailboxes: boxes } : acc0; res.push(await backfillAccount(acc, { since: flags.since, until: flags.until || null, match: [...new Set(match.map((m) => m.toLowerCase()))], dryRun: !!flags['dry-run'] }, cfg)); }
        if (!flags['dry-run']) res.push({ link: (await import('../lib/mail/link.mjs')).linkAll() });
        return out(res);
      }
      if (sub === 'junk') return out((await import('../lib/mail/spam.mjs')).junkList(flags.account, Number(flags.limit) || 50));
      if (sub === 'spam' || sub === 'notspam') {
        const sp = await import('../lib/mail/spam.mjs');
        return out(await (sub === 'spam' ? sp.markSpam : sp.markNotSpam)(rest[0], { by: flags.by || 'cli' }));
      }
      if (sub === 'attcheck') return out((await import('../lib/mail/att/check.mjs')).checkAttachments({ fix: !!flags.fix, account: flags.account || null }));
      if (sub === 'skipped') {
        const { mailConfig } = await import('../lib/mail/config.mjs');
        const { listSkipped } = await import('../lib/mail/filter.mjs');
        const ids = (mailConfig().accounts || []).map((a) => a.id).filter((id) => !flags.account || id === flags.account);
        return out(ids.flatMap((id) => listSkipped(id, Number(flags.limit) || 50).map((e) => ({ account: id, ...e }))));
      }
      break;
    }
    case 'doc': {
      const d = await import('../lib/documents/index.mjs');
      if (sub === 'new') return out(fix(await d.newDocument(rest[0], { company: flags.company, from: flags.from, deal: flags.deal, date: flags.date })));
      if (sub === 'render' && flags.all) return out((await d.renderAll({ pdf: flags.pdf !== false, onlyChanged: !flags.force })).map(fix));
      if (sub === 'render' && rest[0]) return out(fix(await d.renderDocument(rest[0], { pdf: flags.pdf !== false })));
      if (sub === 'list') return out(d.listDocuments().map(fix));
      break;
    }
    case 'cockpit': {
      if (sub === 'build') { const r = (await import('../lib/cockpit/build.mjs')).buildCockpit(); return out({ file: rel(r.file), hash: r.hash, changed: r.changed }); }
      if (sub === 'serve') return (await import('../lib/cockpit/server.mjs')).serveCockpit({ port: Number(flags.port) || undefined, open: !!flags.open });
      break;
    }
    case 'telegram': {
      const t = await import('../lib/telegram/bot.mjs');
      if (sub === 'setup') return out(await t.setup());
      if (sub === 'serve') { await t.serve(); return; }
      if (sub === 'status') return out(t.status());
      if (sub === 'agenda') return out(t.agendaText());
      if (sub === 'test') return out(await t.sendToAllowed('Katip bağlantı testi ✅ — /yardim', { to: flags.to }));
      if (sub === 'send') { if (!rest.length) break; return out(await t.sendToAllowed(rest.join(' '), { to: flags.to })); }
      if (sub === 'pair') {
        const minutes = Number(flags.minutes) || 10;
        const p = t.createPairing(minutes);
        const me = (await t.setup()).bot;
        console.log(`Telegram'da ${me} botuna şunu yaz (${minutes} dk geçerli):\n\n  /pair ${p.code}\n`);
        if (t.serveRunning()) { console.log('Bot servisi çalışıyor; eşleşince bot sana cevap verecek.'); return; }
        console.log('Bot servisi kapalı; eşleşme burada bekleniyor…');
        const r = await t.serve({ pairOnly: true, untilMs: p.expiresAt });
        if (!r.paired) { console.log('Süre doldu, eşleşme olmadı.'); process.exitCode = 1; return; }
        return out({ paired: r.paired.id, name: [r.paired.first_name, r.paired.last_name].filter(Boolean).join(' ') });
      }
      break;
    }
    case 'notes': {
      if (sub !== 'import') break;
      const notes = flags.file ? JSON.parse(fs.readFileSync(flags.file, 'utf8')) : (await import('../lib/notes/read.mjs')).readNotes(flags.folder && flags.folder !== true ? flags.folder : 'Müsteri');
      return out((await import('../lib/notes/import.mjs')).importNotes(Array.isArray(notes) ? notes : notes.notes, { dryRun: !!flags['dry-run'], owner: flags.owner && flags.owner !== true ? String(flags.owner) : undefined, skip: String(flags.skip && flags.skip !== true ? flags.skip : '').split(',').filter(Boolean) }));
    }
    case 'schedule': {
      const s = await import('../lib/scheduler/index.mjs');
      if (sub === 'install') return out(s.install({ interval: flags.interval, cockpit: flags.cockpit, telegram: flags.telegram }));
      if (sub === 'uninstall') return out({ removed: s.uninstall() });
      if (sub === 'status') return out(s.status());
      break;
    }
    case 'vscode': {
      const v = await import('../lib/vscode/install.mjs');
      if (sub === 'install') {
        const r = v.install({ cli: flags.cli, exec: flags.exec, ifMissing: !!flags['if-missing'] });
        if (r.results.some((x) => x.status === 'hata')) process.exitCode = 1;
        return out(r);
      }
      if (sub === 'uninstall') return out(v.uninstall({ cli: flags.cli, exec: flags.exec }));
      break;
    }
    case 'test': { process.exitCode = runTests(); return; }
    case 'check': {
      let code = 0;
      for (const script of ['scripts/check-docs.mjs', 'scripts/check-data.mjs']) {
        const r = spawnSync(process.execPath, [path.join(PKG, script)], { stdio: 'inherit' });
        code ||= r.status;
      }
      code ||= runTests();
      process.exitCode = code;
      return;
    }
  }
  out(HELP);
  if (cmd && cmd !== 'help') process.exitCode = 2;
}

/** test/*.test.mjs → node --test (Node 18/20'de glob yok; dosyalar burada listelenir). Özet tek satır, hata varsa tam çıktı. */
function runTests() {
  const dir = path.join(PKG, 'test');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => path.join(dir, f)) : [];
  if (!files.length) { console.log('test: dosya yok (test/*.test.mjs)'); return 0; }
  const r = spawnSync(process.execPath, ['--test', ...files], { cwd: PKG, encoding: 'utf8', windowsHide: true });
  const txt = (r.stdout || '') + (r.stderr || '');
  const n = (k) => Number(txt.match(new RegExp(`^(?:#|ℹ) ${k} (\\d+)`, 'm'))?.[1] || 0);
  if (r.status !== 0) process.stdout.write(txt);
  console.log(`test: ${n('pass')} geçti, ${n('fail')} kaldı (${files.length} dosya)`);
  return r.status || 0;
}

/** Mutlak yolları depo-göreli gösterir. */
function fix(o) {
  if (!o || typeof o !== 'object') return o;
  const r = { ...o };
  for (const k of ['file', 'html', 'pdf']) if (typeof r[k] === 'string' && path.isAbsolute(r[k])) r[k] = rel(r[k]);
  return r;
}

main().catch((e) => { console.error(`hata: ${e.message}`); process.exitCode = 1; });
