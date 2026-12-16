// Kök çözümü — lib/paths.mjs resolveRoot / findWorkspace / isWorkspace (geçici klasörde gerçek ağaç kurulur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveRoot, findWorkspace, isWorkspace, PKG } from '../lib/paths.mjs';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'katip-paths-')));
const mk = (rel, pkg) => { const d = path.join(tmp, rel); fs.mkdirSync(d, { recursive: true }); if (pkg) fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify(pkg)); return d; };

// kullanıcı deposu: katipdesk'e bağımlı; paket node_modules altında
const user = mk('firma-katip', { name: 'firma-katip', private: true, dependencies: { katipdesk: '^0.1.0' } });
const userDocs = mk('firma-katip/docs/plans');
const pkgInNm = mk('firma-katip/node_modules/katipdesk', { name: 'katipdesk', version: '0.1.0' });
// geliştirme deposu: paketin kendisi
const dev = mk('dev-katip', { name: 'katipdesk', version: '0.1.0' });
const devSub = mk('dev-katip/lib/mail');
// ilgisiz klasörler
const other = mk('baska-proje', { name: 'baska', dependencies: { lodash: '^4' } });
const bare = mk('bos/alt');

test('isWorkspace: katipdesk adı ya da bağımlılığı; node_modules içi sayılmaz', () => {
  assert.equal(isWorkspace(user), true);
  assert.equal(isWorkspace(dev), true);
  assert.equal(isWorkspace(other), false);
  assert.equal(isWorkspace(pkgInNm), false, 'kurulu paket çalışma deposu değildir');
  assert.equal(isWorkspace(bare), false);
  const devDep = mk('devdep', { name: 'x', devDependencies: { katipdesk: '*' } });
  assert.equal(isWorkspace(devDep), true);
});

test('findWorkspace: alt klasörden yukarı doğru ilk Katip deposu', () => {
  assert.equal(findWorkspace(userDocs), user);
  assert.equal(findWorkspace(devSub), dev);
  assert.equal(findWorkspace(pkgInNm), user, 'paketin içinden başlansa da kullanıcı deposu bulunur');
  assert.equal(findWorkspace(bare), null);
});

test('resolveRoot: SA_ROOT her şeyi ezer; göreli değer çalışma dizinine göre çözülür', () => {
  assert.deepEqual(resolveRoot({ env: { SA_ROOT: dev }, cwd: user, pkg: pkgInNm }), { root: dev, source: 'SA_ROOT' });
  assert.deepEqual(resolveRoot({ env: { SA_ROOT: '../dev-katip' }, cwd: user, pkg: pkgInNm }), { root: dev, source: 'SA_ROOT' });
});

test('resolveRoot: npm ile kurulu paket kullanıcı deposunda çalışır', () => {
  assert.deepEqual(resolveRoot({ env: {}, cwd: userDocs, pkg: pkgInNm }), { root: user, source: 'cwd' });
});

test('resolveRoot: depo bulunamazsa geliştirme deposu (eski davranış), kurulu pakette çalışma dizini', () => {
  assert.deepEqual(resolveRoot({ env: {}, cwd: bare, pkg: dev }), { root: dev, source: 'package' });
  assert.deepEqual(resolveRoot({ env: {}, cwd: bare, pkg: pkgInNm }), { root: bare, source: 'none' });
});

test('paket kökü: package.json adı katipdesk; geliştirme deposunda depo sayılır, node_modules içinde sayılmaz', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).name, 'katipdesk');
  assert.equal(isWorkspace(PKG), !PKG.split(path.sep).includes('node_modules'));
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
