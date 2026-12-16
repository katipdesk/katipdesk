// Cockpit yerel sunucusu — bağımlılıksız, yalnız 127.0.0.1.
// data/**, docs/AGENT-LOG.md, docs/plans, .runtime/last-sync.json ve lib/** izlenir; değişince
// (300 ms debounce) buildCockpit alt süreçte taze kodla çalışır, hash değiştiyse SSE ile sayfaya tam veri gider.
// Sayfa yenilenmez. Tek yazma ucu: POST /api/mail/spam (spam / spam değil düğmeleri).
// Ek önizleme (salt okunur): GET /api/mail/att (JSON) · /api/mail/att/raw (PDF/görsel baytı) ·
// /viewer/* + /vendor/pdfjs/* (köksüz sandbox iframe'deki pdf.js) — core/modules/mail/mail-preview.md
// Ayrıntı: core/modules/cockpit/cockpit.md
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT, PKG, DATA, RUNTIME, COCKPIT_APP, OUTPUT } from '../paths.mjs';
import { buildCockpit, DATA_FILE } from './build.mjs';
import { previewAttachment, rawAttachment, PreviewError } from '../mail/att/preview.mjs';

const INDEX = path.join(COCKPIT_APP, 'index.html'); // sayfa paketten; data.js çalışma deposunda üretilir
const KEEPALIVE_MS = 25000;
const DEBOUNCE_MS = 300;
const POLL_MS = 5000;
const MAX_BODY = 4096;

const hostOk = (req, port) => [`127.0.0.1:${port}`, `localhost:${port}`].includes(String(req.headers.host || ''));
/**
 * Başka bir web sitesi pano verisini okuyamasın: tarayıcı başka siteden gelen alt isteğe (script, fetch)
 * Sec-Fetch-Site: cross-site|same-site koyar — <script src="http://127.0.0.1:4310/data.js"> ile veri
 * okunabiliyordu. Sayfaya gezinme (navigate) serbesttir; okuyamaz, yalnız açar.
 */
function crossSiteRead(req) {
  const site = String(req.headers['sec-fetch-site'] || '');
  return (site === 'cross-site' || site === 'same-site') && req.headers['sec-fetch-mode'] !== 'navigate';
}

/** Yazma ucu yalnız bu sayfadan çağrılabilsin: Host (DNS rebinding) + Origin (başka site) + JSON (ön kontrol). */
function sameOrigin(req, port) {
  const ok = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (!hostOk(req, port)) return false;
  const o = req.headers.origin;
  if (o && !ok.has(o.replace(/^http:\/\//, ''))) return false;
  return /^application\/json\b/i.test(String(req.headers['content-type'] || ''));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', (c) => { buf += c; if (buf.length > MAX_BODY) { reject(new Error('istek çok büyük')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(buf || '{}')); } catch { reject(new Error('JSON okunamadı')); } });
    req.on('error', reject);
  });
}

// İşlemler sırayla: aynı anda iki IMAP taşıması / liste yazımı olmasın.
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.md': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8', '.pdf': 'application/pdf', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

// ---- ek önizleme -------------------------------------------------------------------------
const VIEWER_DIR = path.join(COCKPIT_APP, 'viewer');
const VENDOR_DIR = path.join(COCKPIT_APP, 'vendor', 'pdfjs');
/** pdf.js görüntüleyicisinin CSP'si: betik yalnız viewer/ + vendor/pdfjs/, ağ ve yazı tipi yalnız pdf.js'in kendi klasörü; eval yok ('unsafe-eval' verilmez). */
const viewerCsp = (origin) => [
  "default-src 'none'", `script-src ${origin}/viewer/ ${origin}/vendor/pdfjs/`, `connect-src ${origin}/vendor/pdfjs/`,
  'img-src blob: data:', `font-src ${origin}/vendor/pdfjs/ blob: data:`, "style-src 'unsafe-inline'", "worker-src 'none'", "frame-src 'none'",
  "form-action 'none'", "base-uri 'none'", `frame-ancestors ${origin}`, 'sandbox allow-scripts',
].join('; ');
/** Görüntüleyici ve pdf.js dosyaları (kod, veri yok). Köksüz iframe'den gelen istek "cross-site" görünür → CORS *. */
function staticPublic(p) {
  for (const [prefix, dir] of [['/viewer/', VIEWER_DIR], ['/vendor/pdfjs/', VENDOR_DIR]]) {
    if (!p.startsWith(prefix)) continue;
    const f = path.resolve(dir, '.' + p.slice(prefix.length - 1));
    return f.startsWith(dir + path.sep) ? f : null;
  }
  return null;
}
/** ?mail=<id>&i=<sıra> → mail kaydındaki ek (yol istemciden alınmaz; kayıt dosyası yeniden okunur). */
function findAttachment(data, url) {
  const id = url.searchParams.get('mail') || '';
  const i = Number(url.searchParams.get('i'));
  if (!/^[\w-]{1,64}$/.test(id) || !Number.isInteger(i) || i < 0) throw new PreviewError('mail ve i gerekli', 400);
  const m = (data.mails || []).find((x) => x.id === id);
  if (!m) throw new PreviewError('mail bulunamadı', 404);
  const rec = JSON.parse(fs.readFileSync(path.resolve(ROOT, m.file), 'utf8'));
  const a = (rec.attachments || [])[i];
  if (!a) throw new PreviewError('ek bulunamadı', 404);
  return a;
}
const SAFE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer' };

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
      : ['xdg-open', [url]];
  try { spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch { /* tarayıcı açılamazsa adres zaten basıldı */ }
}

/** İzlenecek hedefler: [yol, özyinelemeli mi]. */
function watchTargets() {
  return [
    [DATA, true],
    [path.join(ROOT, 'docs/plans'), true],
    [path.join(ROOT, 'docs/AGENT-LOG.md'), false],
    [RUNTIME, false], // last-sync.json / schedule.json (dosya yeniden yaratılınca da yakalanır)
    [path.join(OUTPUT, 'documents'), true], // basılı belge linkleri
    [path.join(PKG, 'lib'), true], // kod değişince de yeniden üret (buildFresh taze kodu yükler)
  ];
}

/**
 * Pano verisini ayrı bir node sürecinde üretir. Sunucu günlerce açık kalır; build.mjs bu süreçte
 * yüklenseydi sonradan eklenen alanlar (ör. 2026-10-26 `projects`) yeniden başlatılana dek gelmezdi —
 * Projeler sekmesi boş göründü. Ortam (SA_DATA_DIR dahil) alt sürece aynen geçer.
 */
function buildFresh() {
  const src = `import(${JSON.stringify(pathToFileURL(path.join(PKG, 'lib/cockpit/build.mjs')).href)})`
    + `.then((m) => { const r = m.buildCockpit({ quiet: true }); process.stdout.write(JSON.stringify({ hash: r.hash, data: r.data })); })`
    + `.catch((e) => { process.stderr.write(String(e?.stack || e)); process.exit(1); });`;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', src], { cwd: ROOT, env: process.env, windowsHide: true });
    const out = [], err = [];
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => err.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(Buffer.concat(err).toString().trim().split('\n')[0] || `çıkış kodu ${code}`));
      try { resolve(JSON.parse(Buffer.concat(out).toString())); } catch (e) { reject(new Error(`çıktı okunamadı: ${e.message}`)); }
    });
  });
}

/** Hedeflerin değişiklik imzası — fs.watch'ın desteklenmediği yerde tarama yedeği. */
function scanSignature() {
  let sig = '';
  const walk = (p, deep) => {
    let st; try { st = fs.statSync(p); } catch { return; }
    if (!st.isDirectory()) { sig += `${p}:${st.mtimeMs}:${st.size};`; return; }
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const f = path.join(p, e.name);
      if (e.isDirectory()) { if (deep) walk(f, deep); } else walk(f, false);
    }
  };
  for (const [p, deep] of watchTargets()) walk(p, deep);
  return sig;
}

export async function serveCockpit({ port = 4310, open = false } = {}) {
  let current = buildCockpit({ quiet: true });
  const clients = new Set();

  const send = (res, event, payload) => res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  const broadcast = () => { for (const res of clients) send(res, 'data', current.data); };

  // Yeniden üretim alt süreçte (taze kodla); aynı anda tek üretim, arada gelen değişiklik bir tur daha ister.
  let timer = null, building = false, again = false;
  const rebuild = async () => {
    if (building) { again = true; return; }
    building = true;
    try {
      const next = await buildFresh();
      if (next.hash !== current.hash) {
        current = next;
        console.log(`cockpit: veri değişti (hash ${next.hash}) → ${clients.size} istemci`);
        broadcast();
      }
    } catch (e) { console.error(`cockpit: build hatası — ${e.message}`); }
    building = false;
    if (again) { again = false; schedule(); }
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(rebuild, DEBOUNCE_MS); };

  // ---- izleme: fs.watch (recursive), olmazsa tarama
  const watchers = [];
  let needPoll = false;
  for (const [p, deep] of watchTargets()) {
    if (!fs.existsSync(p)) { needPoll = true; continue; }
    try {
      const w = fs.watch(p, { recursive: deep }, (_ev, name) => {
        if (p === RUNTIME && name && !/^(last-sync|schedule)\.json$/.test(String(name))) return; // log/kilit gürültüsü
        schedule();
      });
      w.on('error', () => { needPoll = true; });
      watchers.push(w);
    } catch { needPoll = true; }
  }
  // Tarama yedeği her zaman çalışır (seyrek): yeni oluşan klasörler ve watch'ın kaçırdıkları için.
  let sig = scanSignature();
  const poller = setInterval(() => { const s = scanSignature(); if (s !== sig) { sig = s; schedule(); } }, needPoll ? POLL_MS : POLL_MS * 3);

  // ---- HTTP
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = decodeURIComponent(url.pathname);
    try {
      // Görüntüleyici + pdf.js: herkese açık statik kod (veri yok); köksüz sandbox iframe'den yüklenir.
      const pub = (req.method === 'GET' || req.method === 'HEAD') && hostOk(req, port) ? staticPublic(p) : null;
      if (pub) {
        const origin = `http://${req.headers.host}`;
        const extra = { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
        if (pub.endsWith('.html')) Object.assign(extra, { 'Content-Security-Policy': viewerCsp(origin), 'Referrer-Policy': 'no-referrer' });
        return file(res, pub, extra);
      }
      // DNS rebinding (yabancı Host) ve başka siteden okuma her uçta reddedilir.
      if (!hostOk(req, port) || crossSiteRead(req)) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('yalnız yerel cockpit'); }
      if (p === '/' || p === '/index.html') return file(res, INDEX);
      if (p === '/data.js') return file(res, DATA_FILE);
      if (p === '/api/data') {
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(current.data));
      }
      if (p === '/api/mail/spam' && req.method === 'POST') {
        if (!sameOrigin(req, port)) { res.writeHead(403, { 'Content-Type': MIME['.json'] }); return res.end(JSON.stringify({ ok: false, error: 'yalnız cockpit sayfasından' })); }
        const reply = (code, obj) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
        readBody(req).then((b) => {
          if (!['spam', 'notspam'].includes(b.action) || typeof b.ref !== 'string') return reply(400, { ok: false, error: 'action (spam|notspam) ve ref gerekli' });
          return serial(async () => {
            const sp = await import('../mail/spam.mjs');
            const r = await (b.action === 'spam' ? sp.markSpam : sp.markNotSpam)(b.ref, { by: 'cockpit' });
            console.log(`cockpit: mail ${b.action} ${b.ref} → ${r.message}`);
            schedule(); // izleyici kaçırırsa da veri tazelensin
            reply(200, r);
          }).catch((e) => reply(500, { ok: false, error: e.message }));
        }).catch((e) => reply(400, { ok: false, error: e.message }));
        return;
      }
      if (p === '/api/mail/att' || p === '/api/mail/att/raw') {
        const fail = (e) => {
          const code = e instanceof PreviewError ? e.code : 422;
          if (!(e instanceof PreviewError)) console.log(`cockpit: ek önizlenemedi — ${e.message}`);
          if (res.headersSent) { res.destroy(); return; }
          res.writeHead(code, { 'Content-Type': MIME['.json'], ...SAFE_HEADERS });
          res.end(JSON.stringify({ ok: false, error: e instanceof PreviewError ? e.message : `okunamadı: ${e.message}` }));
        };
        if (req.method !== 'GET') { res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('yalnız GET'); }
        try {
          const a = findAttachment(current.data, url);
          if (p === '/api/mail/att') {
            const body = JSON.stringify({ ok: true, ...previewAttachment(a) }); // önce hesapla: hata başlıktan önce çıksın
            res.writeHead(200, { 'Content-Type': MIME['.json'], ...SAFE_HEADERS });
            return res.end(body);
          }
          // Ham bayt yalnız sayfanın fetch / <img> isteğine: adres çubuğundan ya da iframe/embed ile açılıp
          // tarayıcının kendi PDF görüntüleyicisine düşmesin.
          const dest = String(req.headers['sec-fetch-dest'] || '');
          if (dest && dest !== 'empty' && dest !== 'image') throw new PreviewError('ham ek yalnız önizleme sayfasından alınır', 403);
          const { buf, contentType } = rawAttachment(a);
          res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': buf.length, 'Content-Disposition': 'attachment; filename="ek"', 'Content-Security-Policy': "default-src 'none'; sandbox", ...SAFE_HEADERS });
          return res.end(buf);
        } catch (e) { return fail(e); }
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('yalnız GET'); }
      if (p === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write('retry: 3000\n\n');
        send(res, 'hello', { hash: current.hash, generatedAt: current.data.generatedAt });
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      // Belge linkleri sayfada cockpit/'e göreli (../output/...) yazılır; sayfa / altında
      // sunulduğundan /output/... olarak gelir = depo köküne göre yol. Yalnız OUTPUT içi sunulur.
      const f = path.resolve(ROOT, '.' + p);
      if (f.startsWith(OUTPUT + path.sep)) return file(res, f);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('bulunamadı');
    } catch (e) {
      if (res.headersSent) { res.destroy(); return; } // yarım yanıt: bağlantıyı kes, süreç düşmesin
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(e.message);
    }
  });

  function file(res, f, extra = {}) {
    fs.readFile(f, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('bulunamadı'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store', ...extra });
      res.end(buf);
    });
  }

  const keepalive = setInterval(() => { for (const res of clients) res.write(`: keepalive ${Date.now()}\n\n`); }, KEEPALIVE_MS);

  await new Promise((resolve, reject) => {
    server.once('error', (e) => {
      if (e.code === 'EADDRINUSE') reject(new Error(`Port ${port} kullanımda — cockpit zaten çalışıyor olabilir (http://127.0.0.1:${port}/) ya da --port ile başka port seçin.`));
      else reject(e);
    });
    server.listen(port, '127.0.0.1', resolve);
  }).catch((e) => { clearInterval(keepalive); clearInterval(poller); watchers.forEach((w) => w.close()); throw e; });

  const url = `http://127.0.0.1:${port}/`;
  console.log(`cockpit: ${url} (veri: ${path.relative(ROOT, DATA) || '.'}, izleme: ${watchers.length} hedef${needPoll ? ' + tarama' : ''})`);
  if (open) openBrowser(url);

  const close = () => new Promise((r) => {
    clearInterval(keepalive); clearInterval(poller); clearTimeout(timer);
    watchers.forEach((w) => w.close());
    for (const res of clients) res.end();
    server.close(() => r());
  });
  return { server, url, close };
}
