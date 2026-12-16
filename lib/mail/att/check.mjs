// `sa mail attcheck [--fix] [--account <id>]` — kaydedilmiş ekleri bugünkü denetimle yeniden tarar.
// Denetim kuralları sonradan sıkılaştığında (ör. 2026-10-26 makro elemesi) eski arşivde kalan
// tehlikeli ekleri bulur. --fix: yerel kopya silinir, kayıtta path: null + skipped kalır;
// sunucudaki asıl mail ve eki DURUR (yeniden çekilirse yine elenir).
import fs from 'node:fs';
import path from 'node:path';
import { dirs, rel, isMailMeta } from '../../paths.mjs';
import { listJsonFiles, readJson, writeJson, nowIso } from '../../store.mjs';
import { attachmentDanger } from '../filter.mjs';
import { attachmentFile } from './preview.mjs';

export function checkAttachments({ fix = false, account = null } = {}) {
  const found = [];
  let scanned = 0;
  if (!fs.existsSync(dirs.mail)) return { scanned, found, fixed: 0 };
  for (const acc of fs.readdirSync(dirs.mail, { withFileTypes: true })) {
    if (!acc.isDirectory() || acc.name.startsWith('.') || (account && acc.name !== account)) continue;
    for (const file of listJsonFiles(path.join(dirs.mail, acc.name), { skip: ['att', 'attachments'] })) {
      if (isMailMeta(file)) continue;
      let m; try { m = readJson(file); } catch { continue; }
      let changed = false;
      (m.attachments || []).forEach((a, i) => {
        if (!a.path) return;
        scanned++;
        let reason = null, abs = null;
        try {
          abs = attachmentFile(a.path);
          const ext = path.extname(a.filename || '').slice(1).toLowerCase();
          reason = attachmentDanger(a.filename, ext, a.contentType, fs.readFileSync(abs));
        } catch (e) { reason = null; if (e.code !== 'ENOENT') found.push({ mail: rel(file), index: i, filename: a.filename, reason: `okunamadı: ${e.message}`, fixed: false }); return; }
        if (!reason) return;
        const item = { mail: rel(file), index: i, filename: a.filename, reason, fixed: false };
        if (fix) {
          try { fs.unlinkSync(abs); } catch (e) { if (e.code !== 'ENOENT') throw e; }
          m.attachments[i] = { ...a, path: null, skipped: `${reason} (attcheck ${nowIso().slice(0, 10)})` };
          item.fixed = changed = true;
        }
        found.push(item);
      });
      if (changed) writeJson(file, m);
    }
  }
  return { scanned, found, fixed: found.filter((f) => f.fixed).length };
}
