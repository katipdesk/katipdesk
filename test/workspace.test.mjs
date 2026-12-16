// Kurulum ve güncelleme — lib/workspace.mjs (geçici klasörlerde; npm install ve git kapalı)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slugName, shimSource, listFiles, diffTree, mirrorDir, syncManaged, ensureGitignore, workspacePackageJson,
  initWorkspace, upgradeWorkspace, MANAGED_FILES, SHIM, pkgVersion } from '../lib/workspace.mjs';
import { PKG, isWorkspace } from '../lib/paths.mjs';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'katip-ws-')));
const put = (root, rel, text = 'x') => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const quiet = () => {};

test('slugName: Türkçe klasör adından npm adı', () => {
  assert.equal(slugName('Örnek Tekstil Şirketi'), 'ornek-tekstil-sirketi');
  assert.equal(slugName('ACME_katip 2026'), 'acme-katip-2026');
  assert.equal(slugName('***'), 'katip-deposu');
});

test('workspacePackageJson: katipdesk bağımlılığı — depo böyle tanınır', () => {
  const pj = workspacePackageJson('Firma Katip', '^0.1.0');
  assert.equal(pj.name, 'firma-katip');
  assert.equal(pj.private, true);
  assert.equal(pj.dependencies.katipdesk, '^0.1.0');
  assert.match(shimSource(), /import\('katipdesk\/bin\/sa\.mjs'\)/);
});

test('diffTree / mirrorDir: eklenen, değişen, silinen; keep korunur; boş klasör temizlenir', () => {
  const src = tmp(), dst = tmp();
  try {
    put(src, 'a.md', '1'); put(src, 'alt/b.md', '2');
    put(dst, 'a.md', 'eski'); put(dst, 'eski/c.md'); put(dst, 'VERSION', '0.0.1');
    assert.deepEqual(diffTree(src, dst, { keep: ['VERSION'] }), { added: ['alt/b.md'], changed: ['a.md'], removed: ['eski/c.md'] });
    mirrorDir(src, dst, { keep: ['VERSION'] });
    assert.deepEqual(listFiles(dst), ['VERSION', 'a.md', 'alt/b.md']);
    assert.equal(fs.readFileSync(path.join(dst, 'a.md'), 'utf8'), '1');
    assert.deepEqual(diffTree(src, dst, { keep: ['VERSION'] }), { added: [], changed: [], removed: [] });
  } finally { fs.rmSync(src, { recursive: true }); fs.rmSync(dst, { recursive: true }); }
});

test('ensureGitignore: eksik satırı ekler, kullanıcının satırına dokunmaz, ikinci turda bir şey eklemez', () => {
  const root = tmp(), tpl = path.join(root, 'tpl');
  try {
    fs.writeFileSync(tpl, '# yorum\n.env\nnode_modules/\n');
    fs.writeFileSync(path.join(root, '.gitignore'), 'benim-dosyam\n.env\n');
    assert.deepEqual(ensureGitignore(root, tpl), ['node_modules/']);
    assert.deepEqual(ensureGitignore(root, tpl), []);
    assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^benim-dosyam\n/);
  } finally { fs.rmSync(root, { recursive: true }); }
});

test('initWorkspace: çalışan depo iskeleti — pakete ait dosyalar, şablonlar, veri klasörleri, package.json', () => {
  const base = tmp();
  try {
    const r = initWorkspace('Örnek Firma', { cwd: base, install: false, git: false, log: quiet });
    const root = path.join(base, 'Örnek Firma');
    assert.equal(r.root, root);
    for (const f of [...MANAGED_FILES, SHIM, 'core/AGENTS.core.md', 'core/modules/_TEMPLATE.md', 'core/VERSION',
      '.gitignore', 'README.md', 'local/RULES.md', 'docs/AGENT-LOG.md', 'docs/decisions.md', 'docs/plans/README.md',
      'config/mail.json', 'config/automation.json', 'config/telegram.json', '.vscode/tasks.json',
      'data/settings/seller.json', 'data/companies/.gitkeep', 'data/documents/invoices/.gitkeep', 'output/documents/.gitkeep'])
      assert.ok(fs.existsSync(path.join(root, f)), f);
    assert.ok(!fs.existsSync(path.join(root, 'gitignore')), 'şablon adı kurulumda .gitignore olur');
    assert.equal(fs.readFileSync(path.join(root, 'core/VERSION'), 'utf8').trim(), pkgVersion());
    assert.ok(isWorkspace(root), 'package.json katipdesk bağımlılığı taşır');
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'config/mail.json'), 'utf8')).accounts[0].user, '', 'mail hesabı boş şablon');
    assert.throws(() => initWorkspace('Örnek Firma', { cwd: base, install: false, git: false, log: quiet }), /boş değil/);
  } finally { fs.rmSync(base, { recursive: true }); }
});

test('initWorkspace: paketin içine ve node_modules içine kurmaz', () => {
  assert.throws(() => initWorkspace(path.join(PKG, 'deneme'), { install: false, git: false, log: quiet }), /paketinin|node_modules/); // kurulu pakette ilk kural node_modules
  assert.throws(() => initWorkspace('/tmp/x/node_modules/y', { install: false, git: false, log: quiet }), /node_modules/);
});

test('upgradeWorkspace: pakete ait dosyaları geri getirir, kurulumun dosyalarına dokunmaz; geliştirme deposunda çalışmaz', () => {
  const base = tmp();
  try {
    initWorkspace('firma', { cwd: base, install: false, git: false, log: quiet });
    const root = path.join(base, 'firma');
    fs.writeFileSync(path.join(root, 'core/AGENTS.core.md'), 'bozuldu');
    put(root, 'core/eski-dosya.md');
    fs.writeFileSync(path.join(root, 'local/RULES.md'), 'benim kuralım');
    fs.writeFileSync(path.join(root, 'core/VERSION'), '0.0.9\n');
    const r = upgradeWorkspace({ root, install: false, check: false, log: quiet });
    assert.equal(r.from, '0.0.9');
    assert.equal(r.to, pkgVersion());
    assert.ok(r.changed.includes('core/AGENTS.core.md') && r.removed.includes('core/eski-dosya.md'));
    assert.equal(fs.readFileSync(path.join(root, 'core/AGENTS.core.md'), 'utf8'), fs.readFileSync(path.join(PKG, 'core/AGENTS.core.md'), 'utf8'));
    assert.equal(fs.readFileSync(path.join(root, 'local/RULES.md'), 'utf8'), 'benim kuralım');
    const again = upgradeWorkspace({ root, install: false, check: false, log: quiet });
    assert.deepEqual([again.added, again.changed, again.removed], [[], [], []], 'ikinci tur değişiklik yapmaz');
    assert.throws(() => upgradeWorkspace({ root: PKG, install: false, check: false, log: quiet }), /geliştirme deposunda/);
  } finally { fs.rmSync(base, { recursive: true }); }
});

test('syncManaged: yalnız fark olan dosyayı yazar', () => {
  const root = tmp();
  try {
    const first = syncManaged(root);
    assert.ok(first.added.includes('AGENTS.md') && first.added.includes(SHIM));
    const second = syncManaged(root);
    assert.deepEqual([second.added, second.changed, second.removed], [[], [], []]);
  } finally { fs.rmSync(root, { recursive: true }); }
});
