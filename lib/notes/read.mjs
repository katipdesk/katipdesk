// Apple Notes okuyucu — yalnız macOS (JXA, osascript). Salt okunur: Notes'a hiçbir şey yazmaz.
// Etiketler (#müşteri) Notes otomasyonunda görünmez; etiketli notlar bir **akıllı klasör** üzerinden okunur
// (Notes → Yeni Akıllı Klasör → Etiketler). Klasör adı `--folder` (varsayılan "Müsteri").
import { spawnSync } from 'node:child_process';

const JXA = `
function run(argv) {
  const name = argv[0];
  const Notes = Application('Notes');
  const f = Notes.folders().find((x) => { try { return x.name() === name; } catch (e) { return false; } });
  if (!f) return JSON.stringify({ error: 'klasör yok: ' + name, folders: Notes.folders().map((x) => { try { return x.name(); } catch (e) { return '?'; } }) });
  const seen = {}; const out = [];
  for (let i = 0; i < f.notes.length; i++) {
    const n = f.notes[i];
    const id = n.id(); if (seen[id]) continue; seen[id] = 1; // akıllı klasör aynı notu iki kez verebilir
    let folder = ''; try { folder = n.container().name(); } catch (e) {}
    out.push({ id: id, name: n.name(), folder: folder, modified: n.modificationDate().toISOString(), created: n.creationDate().toISOString(), body: n.body() });
  }
  return JSON.stringify({ notes: out });
}`;

/** Akıllı klasördeki notlar: [{ id, name, folder (asıl klasör), modified, created, body (HTML) }]. */
export function readNotes(folder = 'Müsteri') {
  if (process.platform !== 'darwin') throw new Error('Apple Notes yalnız macOS\'ta okunur');
  const r = spawnSync('osascript', ['-l', 'JavaScript', '-e', JXA, folder], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 15 * 60000 });
  if (r.status !== 0) throw new Error(`osascript: ${(r.stderr || '').trim() || r.status} — Notes için Otomasyon izni gerekebilir (Sistem Ayarları → Gizlilik → Otomasyon)`);
  const j = JSON.parse(r.stdout);
  if (j.error) throw new Error(`${j.error}. Mevcut klasörler: ${(j.folders || []).join(', ')}`);
  return j.notes;
}
