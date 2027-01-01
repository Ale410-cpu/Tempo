/* Aggiornamenti dalle release pubbliche di GitHub: ricerca, scaricamento, verifica e sostituzione dell'app.
 * L'app ha una firma ad hoc, che l'autoUpdater di Electron non accetta: la sostituzione avviene qui. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

const REPO = 'Ale410-cpu/Tempo';
const BUNDLE_ID = 'com.tempo.ore';

/** «v1.2.3», «v.1.2.3» o «1.2.3» → [1, 2, 3]; null se non c'è una versione. */
function parseVersion(text) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(text || '');
  return m && m.slice(1).map(Number);
}
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

const pickAsset = (release, arch) => (release.assets || []).find((a) =>
  a.name.endsWith(`-${arch}.dmg`) && a.browser_download_url.startsWith(`https://github.com/${REPO}/releases/download/`));

/** La release più alta fra quelle successive a `current`, preferendo quelle con un file per questo Mac. */
function pickRelease(releases, current, arch) {
  const newer = releases
    .filter((r) => !r.draft && parseVersion(r.tag_name) && compareVersions(r.tag_name, current) > 0)
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name))
    .map((r) => ({
      version: parseVersion(r.tag_name).join('.'),
      notes: r.body || '',
      date: r.published_at,
      page: `https://github.com/${REPO}/releases/tag/${encodeURIComponent(r.tag_name)}`,
      asset: pickAsset(r, arch) || null
    }));
  return newer.find((r) => r.asset) || newer[0] || null;
}

async function check({ fetch, current, arch }) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Tempo' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15000)
  });
  if (res.status === 404) throw new Error('Il repository delle release non è pubblico.');
  if (!res.ok) throw new Error(`GitHub ha risposto con il codice ${res.status}.`);
  const found = pickRelease(await res.json(), current, arch);
  if (found && !found.asset) throw new Error(`La versione ${found.version} non ha un file per questo Mac.`);
  return found;
}

/** Scarica il file e ne verifica dimensione e impronta SHA-256, quelle dichiarate da GitHub. */
async function download({ fetch, asset, file, signal, onProgress }) {
  const expected = /^sha256:([0-9a-f]{64})$/.exec(asset.digest || '');
  if (!expected) throw new Error('La release non riporta l’impronta del file: impossibile verificarlo.');
  const res = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'Tempo' }, signal });
  if (!res.ok) throw new Error(`Scaricamento non riuscito: codice ${res.status}.`);
  const hash = crypto.createHash('sha256');
  const out = await fs.promises.open(file, 'w');
  let done = 0;
  try {
    for await (const chunk of res.body) {
      signal?.throwIfAborted();
      done += chunk.length;
      if (done > asset.size) break;
      hash.update(chunk);
      await out.writeFile(chunk);
      onProgress?.(done, asset.size);
    }
  } finally {
    await out.close();
  }
  if (done !== asset.size || hash.digest('hex') !== expected[1]) throw new Error('Il file scaricato non corrisponde a quello della release.');
}

/** Copia l'app fuori dal DMG e controlla che sia davvero Tempo, nella versione attesa e integra. */
async function unpack({ file, dir, version }) {
  const mount = path.join(dir, 'dmg'), staged = path.join(dir, 'Tempo.app');
  fs.mkdirSync(mount);
  await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, file]);
  try {
    await run('/usr/bin/ditto', [path.join(mount, 'Tempo.app'), staged]);
  } finally {
    await run('/usr/bin/hdiutil', ['detach', '-force', mount]).catch(() => {});
  }
  const info = async (key) => (await run('/usr/bin/plutil', ['-extract', key, 'raw', path.join(staged, 'Contents/Info.plist')])).stdout.trim();
  if (await info('CFBundleIdentifier') !== BUNDLE_ID || await info('CFBundleShortVersionString') !== version) {
    throw new Error('Il file scaricato non contiene la versione attesa di Tempo.');
  }
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged]);
  return staged;
}

/** L'app da sostituire, o un errore se da qui non si può. */
function installedApp(exe, packaged) {
  const app = /^(.+?\.app)\//.exec(exe)?.[1];
  if (!packaged || !app) throw new Error('In sviluppo l’aggiornamento non si può installare.');
  if (app.includes('/AppTranslocation/') || app.startsWith('/Volumes/')) throw new Error('Sposta Tempo nella cartella Applicazioni, riaprilo e riprova.');
  try {
    fs.accessSync(path.dirname(app), fs.constants.W_OK);
  } catch {
    throw new Error(`Non hai i permessi per modificare ${path.dirname(app)}.`);
  }
  return app;
}

// Attende che Tempo si chiuda, poi scambia le due app. Se qualcosa va storto, resta quella di prima.
const SWAP = `
PID="$1"; STAGED="$2"; APP="$3"; DIR="$4"; OPEN="$5"
NEW="$APP.nuova-$$"; OLD="$APP.precedente-$$"
i=0
while kill -0 "$PID" 2>/dev/null; do
  i=$((i + 1))
  if [ $i -gt 150 ]; then rm -rf "$DIR"; exit 1; fi
  sleep 0.2
done
if /usr/bin/ditto "$STAGED" "$NEW" && mv "$APP" "$OLD"; then
  if mv "$NEW" "$APP"; then rm -rf "$OLD"; else mv "$OLD" "$APP"; fi
fi
rm -rf "$NEW" "$DIR"
"$OPEN" "$APP"
`;
function swap({ pid, staged, app, dir, open = '/usr/bin/open' }) {
  return spawn('/bin/sh', ['-c', SWAP, 'tempo-aggiornamento', String(pid), staged, app, dir, open], { detached: true, stdio: 'ignore', cwd: '/' });
}

/** Prepara tutto e avvia lo scambio: al ritorno, chi chiama deve chiudere l'app. */
async function install({ fetch, release, exe, packaged, temp, pid, signal, onProgress }) {
  const app = installedApp(exe, packaged);
  const dir = fs.mkdtempSync(path.join(temp, 'tempo-aggiornamento-'));
  try {
    const file = path.join(dir, 'Tempo.dmg');
    await download({ fetch, asset: release.asset, file, signal, onProgress });
    const staged = await unpack({ file, dir, version: release.version });
    signal?.throwIfAborted();
    swap({ pid, staged, app, dir }).unref();
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

module.exports = { REPO, compareVersions, pickRelease, check, download, unpack, installedApp, swap, install };
