'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const U = require('../updater.js');

const asset = (v, arch) => ({ name: `Tempo-${v}-${arch}.dmg`, size: 1, browser_download_url: `https://github.com/${U.REPO}/releases/download/v${v}/Tempo-${v}-${arch}.dmg` });
const rel = (tag, v, extra) => ({ tag_name: tag, assets: [asset(v, 'arm64'), asset(v, 'x64')], ...extra });
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tempo-test-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('versioni confrontate come numeri, con qualsiasi prefisso', () => {
  assert.ok(U.compareVersions('v1.10.0', '1.9.9') > 0);
  assert.equal(U.compareVersions('v.0.8.1', '0.8.1'), 0);
});

test('pickRelease: la più alta fra le successive, con il file giusto', () => {
  const list = [rel('v1.1.0', '1.1.0'), rel('v.1.10.0', '1.10.0'), rel('v1.9.0', '1.9.0'), rel('v2.0.0', '2.0.0', { draft: true }), rel('v3.0.0', '3.0.0', { assets: [] }), { tag_name: 'prova' }];
  const r = U.pickRelease(list, '1.0.0', 'x64');
  assert.deepEqual([r.version, r.asset.name], ['1.10.0', 'Tempo-1.10.0-x64.dmg']);
  assert.equal(U.pickRelease([rel('v1.0.0', '1.0.0'), rel('v0.9.0', '0.9.0')], '1.0.0', 'arm64'), null);
  const elsewhere = { ...asset('2.0.0', 'arm64'), browser_download_url: 'https://example.com/x.dmg' };
  assert.equal(U.pickRelease([rel('v2.0.0', '2.0.0', { assets: [elsewhere] })], '1.0.0', 'arm64').asset, null);
});

test('check: repository privato e file mancante danno un errore chiaro', async () => {
  const check = (body, status = 200) => U.check({ fetch: async () => new Response(body, { status }), current: '1.0.0', arch: 'arm64' });
  await assert.rejects(check('{}', 404), /non è pubblico/);
  await assert.rejects(check(JSON.stringify([rel('v2.0.0', '2.0.0', { assets: [] })])), /non ha un file/);
  assert.equal(await check('[]'), null);
});

test('download: accetta solo il file con impronta e dimensione dichiarate', async (t) => {
  const file = path.join(tmp(t), 'a');
  const digest = `sha256:${crypto.createHash('sha256').update('ciao').digest('hex')}`;
  const get = (body, a) => U.download({ fetch: async () => new Response(body), asset: { size: 4, digest, ...a }, file });
  await get('ciao');
  assert.equal(fs.readFileSync(file, 'utf8'), 'ciao');
  await assert.rejects(get('miao'), /non corrisponde/);
  await assert.rejects(get('ciao!'), /non corrisponde/);
  await assert.rejects(get('cia'), /non corrisponde/);
  await assert.rejects(get('ciao', { digest: null }), /impronta/);
});

test('installedApp: rifiuta sviluppo, immagini disco e copie isolate da macOS', () => {
  assert.throws(() => U.installedApp('/x/Electron.app/Contents/MacOS/Electron', false), /sviluppo/);
  assert.throws(() => U.installedApp('/Volumes/Tempo/Tempo.app/Contents/MacOS/Tempo', true), /Applicazioni/);
  assert.throws(() => U.installedApp('/private/var/AppTranslocation/x/d/Tempo.app/Contents/MacOS/Tempo', true), /Applicazioni/);
});

test('swap: sostituisce l’app e, se la nuova manca, conserva la precedente', { skip: process.platform !== 'darwin' }, async (t) => {
  for (const ok of [true, false]) {
    const root = tmp(t), app = path.join(root, 'Con spazi', 'Tempo.app'), dir = path.join(root, 'dir'), staged = path.join(dir, 'Tempo.app');
    fs.mkdirSync(app, { recursive: true }); fs.writeFileSync(path.join(app, 'v'), 'vecchia');
    fs.mkdirSync(dir);
    if (ok) { fs.mkdirSync(staged); fs.writeFileSync(path.join(staged, 'v'), 'nuova'); }
    const p = U.swap({ pid: 999999, staged, app, dir, open: '/usr/bin/true' });
    await new Promise((r) => p.once('exit', r));
    assert.equal(fs.readFileSync(path.join(app, 'v'), 'utf8'), ok ? 'nuova' : 'vecchia');
    assert.deepEqual(fs.readdirSync(path.dirname(app)), ['Tempo.app']);
    assert.ok(!fs.existsSync(dir));
  }
});
