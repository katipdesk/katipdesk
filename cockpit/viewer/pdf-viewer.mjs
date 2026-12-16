// PDF önizleme — köksüz sandbox iframe içinde (bkz. pdf.html). Yalnız sayfaları canvas'a çizer:
// PDF JavaScript'i (pdf.sandbox modülü yüklenmez), form/annotation katmanı, bağlantılar, XFA, gömülü
// dosyalar yok. pdf.js 6'da eval yolu yoktur. Worker açılmaz (CSP worker-src 'none'): pdf.worker
// modülü bu sayfada yüklenince kendini globalThis.pdfjsWorker olarak kaydeder, pdf.js aynı iş
// parçacığında çalışır.
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import '../vendor/pdfjs/pdf.worker.min.mjs';

const MAX_PAGES = 100;
const VENDOR = new URL('../vendor/pdfjs/', import.meta.url).href;
const $msg = document.getElementById('msg');
const $pages = document.getElementById('pages');
const post = (m) => { try { window.parent.postMessage(m, '*'); } catch { /* ebeveyn yok */ } };
const say = (t, err = false) => { $msg.textContent = t; $msg.className = err ? 'err' : ''; };

let started = false;
window.addEventListener('message', (e) => {
  if (e.source !== window.parent || started) return;
  const d = e.data;
  if (!d || d.type !== 'pdf' || !(d.data instanceof ArrayBuffer)) return;
  started = true;
  show(new Uint8Array(d.data)).catch((err) => {
    const pw = err?.name === 'PasswordException';
    const text = pw ? 'Parolalı PDF — önizlenemez.' : `PDF açılamadı: ${String(err?.message || err).slice(0, 200)}`;
    say(text, true);
    post({ type: 'error', message: text });
  });
});

async function show(data) {
  const doc = await pdfjs.getDocument({
    data,
    cMapUrl: VENDOR + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: VENDOR + 'standard_fonts/',
    useWasm: false,                 // wasm yok (CSP'de wasm-unsafe-eval yok)
    enableXfa: false,
    isImageDecoderSupported: false, // görseller pdf.js'in kendi (JS) çözücüsüyle
    stopAtErrors: false,
    verbosity: 0,
  }).promise;
  const n = Math.min(doc.numPages, MAX_PAGES);
  say(doc.numPages > MAX_PAGES ? `${doc.numPages} sayfa — ilk ${MAX_PAGES} sayfa gösteriliyor` : `${doc.numPages} sayfa`);
  post({ type: 'status', pages: doc.numPages, shown: n });

  const width = () => Math.max(200, Math.min(document.documentElement.clientWidth - 16, 1100));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const slots = [];
  for (let i = 1; i <= n; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: width() / base.width });
    const c = document.createElement('canvas');
    c.className = 'page';
    c.style.width = `${Math.floor(vp.width)}px`; c.style.height = `${Math.floor(vp.height)}px`;
    c.setAttribute('aria-label', `Sayfa ${i}`);
    $pages.append(c);
    slots.push({ page, vp, c, done: false });
  }
  // Görünür olunca çiz (uzun belgede bellek ve süre)
  let queue = Promise.resolve();
  const draw = (s) => {
    if (s.done) return; s.done = true;
    queue = queue.then(async () => {
      const v = s.page.getViewport({ scale: (s.vp.scale) * dpr });
      s.c.width = Math.floor(v.width); s.c.height = Math.floor(v.height);
      await s.page.render({ canvasContext: s.c.getContext('2d'), viewport: v, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise;
      post({ type: 'page', page: s.page.pageNumber });
    }).catch((err) => post({ type: 'pageError', message: String(err?.message || err).slice(0, 200) }));
  };
  const io = new IntersectionObserver((ents) => { for (const en of ents) if (en.isIntersecting) { const s = slots.find((x) => x.c === en.target); if (s) draw(s); } }, { rootMargin: '600px 0px' });
  slots.forEach((s) => io.observe(s.c));
}

window.addEventListener('keydown', (e) => { if (e.key === 'Escape') post({ type: 'close' }); });
post({ type: 'ready' });
