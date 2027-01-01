/* Prova l'app vera in un profilo temporaneo, pilotandola con il protocollo DevTools.
 *   node tools/e2e.js [file.csv progetti ore [progetti-attivi ore-attive]]
 * APP_BIN=… prova l'app pacchettizzata; PORT=… cambia la porta; SHOTS=… cartella degli screenshot. */
'use strict';
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 9345);
const SHOTS = process.env.SHOTS || path.join(ROOT, 'screenshots');
const csv = path.resolve(process.argv[2] || path.join(ROOT, 'test/clockify-esempio.csv'));
const expCount = Number(process.argv[3] || 5), expHours = process.argv[4] || '16,22';
const actCount = Number(process.argv[5] || process.argv[3] || 4), actHours = process.argv[6] || process.argv[4] || '16,21';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tempo-e2e-'));
const file = path.join(profile, 'tempo-dati.json');
const disk = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, fn, ms = 20000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await sleep(50);
  }
  throw new Error(`Tempo scaduto: ${what}${last ? ` (${last.message})` : ''}`);
}

let child;
async function launch() {
  const args = [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];
  child = process.env.APP_BIN ? spawn(process.env.APP_BIN, args, { stdio: 'ignore' })
    : spawn(require('electron'), ['tools/e2e-main.js', ...args], { cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: { ...process.env, DOWNLOADS: profile } });
  return connect();
}

/** Legge il menu nella barra dei menu; con `click` sceglie prima quel comando. */
const tray = (click = '') => new Promise((ok) => { child.once('message', ok); child.send(click); });

async function connect() {
  const page = await until('avvio', async () =>
    (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page' && t.url.endsWith('index.html')), 45000);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  const wait = new Map(), errors = [];
  let id = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
    wait.get(m.id)?.(m);
  };
  const send = (method, params = {}) => new Promise((ok) => { wait.set(++id, ok); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception.description);
    return result.result.value;
  };
  await send('Runtime.enable'); await send('Log.enable'); await send('DOM.enable');
  const app = {
    errors, js, send,
    text: (sel) => js(`document.querySelector(${JSON.stringify(sel)})?.innerText || ''`),
    click: (text, scope = 'body') => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].find((b) => b.innerText.trim() === ${JSON.stringify(text)}); if (!b) throw new Error('manca ' + ${JSON.stringify(text)}); b.click(); return true; })()`),
    fill: (sel, v) => js(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); })()`),
    // Tasti veri, come da tastiera.
    type: async (keys) => {
      for (const k of keys) {
        const p = { key: k, text: k, code: `Digit${k}`, windowsVirtualKeyCode: k.charCodeAt(0) };
        await send('Input.dispatchKeyEvent', { type: 'keyDown', ...p });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
      }
    },
    upload: async (sel, f) => {
      const { result: { root } } = await send('DOM.getDocument');
      const { result: { nodeId } } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
      await send('DOM.setFileInputFiles', { nodeId, files: [f] });
    },
    shot: async (name, scheme) => {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      const { result } = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, `${name}-${scheme}.png`), Buffer.from(result.data, 'base64'));
    },
    quit: async () => {
      const gone = new Promise((r) => child.once('exit', r));
      send('Browser.close');
      await gone;
    }
  };
  await until('interfaccia', () => app.text('#nav'));
  return app;
}

async function main() {
  let a = await launch();
  await a.shot('vuoto', 'light');

  // Importazione, due volte: i totali non devono cambiare.
  for (let i = 0; i < 2; i++) {
    await a.upload('#csv-file', csv);
    await until('anteprima', () => a.text('#import-summary'));
    const sum = await a.text('#import-summary');
    assert.ok(sum.includes(`${expHours} h`), sum);
    assert.ok(sum.includes(i ? `0 da creare, ${expCount} da aggiornare` : `${expCount} da creare, 0 da aggiornare`), sum);
    if (!i) await a.shot('anteprima', 'light');
    await a.js(`document.querySelector('#import-go').click()`);
    await until('progetti', async () => (await a.text('#project-count')).startsWith(`${actCount} progetti, ${actHours} h`));
    assert.equal(await a.js(`document.querySelectorAll('#projects tbody tr').length`), actCount);
  }
  console.log('importazione e reimportazione: ok');

  // Annullamento e file sbagliato.
  await a.click('Annulla', '#toast');
  await until('annullamento', async () => (await a.text('#project-count')).startsWith(`${actCount} `));
  const bad = path.join(profile, 'sbagliato.csv');
  fs.writeFileSync(bad, 'a,b\n1,2\n');
  await a.upload('#csv-file', bad);
  await until('errore', async () => (await a.text('dialog')).includes('Clockify'));
  await a.click('Chiudi', 'dialog');

  // Progetto con HTML nel nome: deve restare testo. Creato dalla ricerca del cronometro.
  await a.js(`document.querySelector('#timer-project').click()`);
  await a.fill('.pop input', '<b>Prova</b>');
  await a.js(`document.querySelector('.pop input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  await until('progetto scelto', async () => (await a.text('#timer-project')).includes('<b>Prova</b>'));
  assert.equal(await a.js(`document.querySelectorAll('#timer b').length`), 0);
  await a.fill('#timer .desc', 'Ripasso');
  await a.click('Avvia', '#timer');
  await until('avvio cronometro', () => disk().timer);
  const t0 = disk().timer;
  assert.equal(t0.desc, 'Ripasso');
  assert.equal(disk().projects.find((p) => p.id === t0.projectId).name, '<b>Prova</b>');

  // Chiusura e riapertura: il cronometro continua; la descrizione appena scritta non va persa.
  await a.fill('#timer .desc', 'Ripasso finale');
  assert.deepEqual(a.errors, []);
  await a.quit();
  assert.equal(disk().timer.desc, 'Ripasso finale');
  await sleep(1500);
  a = await launch();
  assert.equal(disk().timer.start, t0.start);
  const shown = (await a.text('#clock')).split(':').reduce((s, n) => s * 60 + Number(n), 0);
  assert.ok(Math.abs(shown - (Date.now() - t0.start) / 1000) < 3, `cronometro: ${shown}`);
  await a.click('Ferma', '#timer');
  await until('voce salvata', () => disk().entries.length === 1 && !disk().timer);
  console.log('cronometro e riavvio: ok');

  // Voce manuale a cavallo della mezzanotte, poi modifica, eliminazione e annullamento.
  await a.click('Registro');
  await a.click('Aggiungi voce');
  const day = await a.js(`Core.addDays(Core.dayKey(Date.now()), -1)`), next = await a.js(`Core.dayKey(Date.now())`);
  const inputs = ['date', 'time'].flatMap((t) => [0, 1].map((n) => [t, n]));
  const vals = [day, next, '23:00', '01:30'];
  for (const [i, [t, n]] of inputs.entries()) {
    await a.js(`(() => { const e = document.querySelectorAll('dialog input[type=${t}]')[${n}]; e.value = '${vals[i]}'; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); })()`);
  }
  // Lo spostamento dell'inizio sposta la fine: si reimposta la fine.
  await a.js(`(() => { const e = document.querySelectorAll('dialog input[type=date]')[1]; e.value = '${next}'; e.dispatchEvent(new Event('input')); })()`);
  assert.ok((await a.text('dialog')).includes('2:30:00'), await a.text('dialog'));
  await a.js(`document.querySelector('#entry-project').click()`);
  await a.fill('dialog .pop input', disk().projects[0].name);
  await a.js(`document.querySelector('dialog .pop li').click()`);
  // Data di inizio digitata: la fine si sposta degli stessi giorni, senza passare dagli anni parziali.
  await a.js(`document.querySelectorAll('dialog input[type=date]')[0].focus()`);
  await a.type(await a.js(`navigator.language.startsWith('en-US')`) ? '03102026' : '10032026');
  const typed = await a.js(`[...document.querySelectorAll('dialog input[type=date]')].map((i) => i.value)`);
  assert.deepEqual(typed, ['2026-03-10', '2026-03-11']);
  await a.js(`(() => { const d = document.querySelectorAll('dialog input[type=date]'); d[0].value = '${day}'; d[0].dispatchEvent(new Event('change')); })()`);
  assert.equal(await a.js(`document.querySelectorAll('dialog input[type=date]')[1].value`), next);
  await a.shot('voce', 'light');
  await a.click('Salva', 'dialog');
  await until('voce manuale', () => disk().entries.length === 2);
  assert.equal(disk().entries[1].projectId, disk().projects[0].id);
  await a.js(`document.querySelector('.entry .open').click()`);
  await a.click('Elimina', 'dialog');
  // Serve la conferma: annullando si torna alla modifica e non cambia nulla.
  assert.equal(await a.js(`document.activeElement.innerText`), 'Annulla');
  await a.shot('conferma-voce', 'light');
  await a.click('Annulla', 'dialog:last-of-type');
  await until('ritorno alla modifica', () => a.js(`document.querySelectorAll('dialog').length === 1`));
  assert.equal(disk().entries.length, 2);
  await a.click('Elimina', 'dialog');
  await a.click('Elimina voce', 'dialog');
  await until('eliminazione', () => disk().entries.length === 1);
  await a.click('Annulla', '#toast');
  await until('ripristino voce', () => disk().entries.length === 2);
  console.log('voci: ok');

  // Barra dei menu: con la finestra aperta, con un dialogo aperto, a finestra chiusa.
  if (!process.env.APP_BIN) {
    const entries = () => disk().entries;
    const latest = entries().reduce((x, y) => (y.end > x.end ? y : x));
    let m = await tray();
    assert.equal(m.title, '');
    assert.ok(m.labels[1].startsWith('Avvia «'), m.labels.join());
    await tray('Avvia');
    await until('avvio dalla barra', () => disk().timer);
    assert.deepEqual([disk().timer.desc, disk().timer.projectId], [latest.desc, latest.projectId]);
    await until('tempo nella barra', async () => (await tray()).title === '0:00:02');
    assert.equal(await a.text('#toggle'), 'Ferma');
    await a.click('Aggiungi voce');
    await tray('Ferma');
    await until('arresto dalla barra', () => !disk().timer && entries().length === 3);
    assert.equal(await a.js(`document.querySelectorAll('dialog[open]').length`), 1);
    assert.equal(await a.text('#toggle'), 'Avvia');
    assert.equal((await tray()).title, '');
    await a.click('Annulla', 'dialog');
    assert.deepEqual(a.errors, []);

    a.js('window.close()').catch(() => {});
    await until('finestra chiusa', async () => !(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).some((t) => t.type === 'page'));
    await tray('Avvia');
    await until('avvio a finestra chiusa', () => disk().timer);
    await until('tempo a finestra chiusa', async () => (await tray()).title === '0:00:02');
    await tray('Ferma');
    await until('arresto a finestra chiusa', () => !disk().timer && entries().length === 4);
    await tray('Avvia');
    await until('nuovo avvio', () => disk().timer);
    await tray('Apri Tempo');
    a = await connect();
    await until('cronometro nella finestra riaperta', async () => (await a.text('#toggle')) === 'Ferma');
    await tray('Ferma');
    await until('arresto finale', () => !disk().timer && entries().length === 5);
    // Si tolgono le tre voci di prova.
    for (let n = 4; n >= 2; n--) {
      await a.js(`document.querySelector('.entry .open').click()`);
      await a.click('Elimina', 'dialog');
      await a.click('Elimina voce', 'dialog');
      await until('voce di prova tolta', () => entries().length === n);
      await until('finestre chiuse', () => a.js(`!document.querySelector('dialog')`));
    }
    console.log('barra dei menu: ok');
  }

  // Dati più ricchi per guardare i grafici.
  await a.click('Ferma', '#timer').catch(() => {});
  const s = disk();
  const noon = new Date(); noon.setHours(9, 0, 0, 0);
  for (let i = 1; i < 40; i++) {
    const start = noon.getTime() - i * 864e5;
    s.entries.push({ id: `x${i}`, projectId: s.projects[i % s.projects.length].id, desc: `Argomento ${i}`, start, end: start + (1 + (i * 7) % 5) * 27e5 });
  }
  const bk = path.join(profile, 'backup.json');
  fs.writeFileSync(bk, JSON.stringify(s));
  await a.upload('#json-file', bk);
  await until('ripristino', async () => (await a.text('dialog')).includes('41 voci'));
  await a.click('Sostituisci i dati', 'dialog');
  await until('backup ripristinato', () => disk().entries.length === 41);

  await a.click('Avvia', '#timer');
  await a.shot('registro', 'light'); await a.shot('registro', 'dark');
  await a.click('Progetti', '#nav');
  await a.shot('progetti', 'light'); await a.shot('progetti', 'dark');
  // Eliminazione di un progetto con voci e ore importate: annullata, confermata, ripristinata.
  const before = disk(), victim = before.projects.find((p) => p.imported && !p.archived && before.entries.some((e) => e.projectId === p.id));
  await a.js(`[...document.querySelectorAll('#projects .name')].find((b) => b.innerText.includes(${JSON.stringify(victim.name)})).click()`);
  await a.click('Elimina', 'dialog');
  const ask = await a.text('dialog:last-of-type');
  assert.ok(ask.includes(victim.name) && ask.includes('senza progetto') && ask.includes('andranno perse'), ask);
  await a.shot('conferma-progetto', 'light'); await a.shot('conferma-progetto', 'dark');
  await a.click('Annulla', 'dialog:last-of-type');
  await until('ritorno al progetto', () => a.js(`document.querySelectorAll('dialog').length === 1`));
  assert.equal(disk().projects.length, before.projects.length);
  await a.click('Elimina', 'dialog');
  await a.click('Elimina progetto', 'dialog');
  await until('progetto eliminato', () => disk().projects.length === before.projects.length - 1);
  assert.equal(await a.js(`document.querySelectorAll('dialog[open]').length`), 0);
  await until('finestre chiuse', () => a.js(`!document.querySelector('dialog')`));
  await a.click('Annulla', '#toast');
  await until('progetto ripristinato', () => disk().projects.length === before.projects.length);
  assert.deepEqual(disk().entries, before.entries);
  console.log('eliminazione con conferma: ok');
  await a.click('Report', '#nav');
  for (const r of ['Settimana', 'Mese', 'Anno', 'Periodo', 'Sempre']) await a.click(r, '.seg');
  const expected = await a.js(`(() => { const s = ${JSON.stringify(s)}; return Core.hoursMinutes(s.projects.reduce((t, p) => t + (p.imported?.seconds || 0), 0) + s.entries.reduce((t, e) => t + (e.end - e.start) / 1000, 0)); })()`);
  assert.equal(await a.text('#report-total'), expected);
  await a.click('Periodo', '.seg');
  await a.js(`document.querySelector('input[aria-label="Dal giorno"]').focus()`);
  await a.type(await a.js(`navigator.language.startsWith('en-US')`) ? '03102026' : '10032026');
  assert.deepEqual(await a.js(`[document.activeElement.getAttribute('aria-label'), document.activeElement.value, document.querySelector('input[aria-label="Al giorno"]').value]`), ['Dal giorno', '2026-03-10', next]);
  await a.click('Sempre', '.seg');
  if (!process.env.APP_BIN) {
    const got = (ext) => until(`file ${ext}`, () => { const f = fs.readdirSync(profile).find((n) => /^tempo-(backup-)?\d.*/.test(n) && n.endsWith(ext)); return f && fs.readFileSync(path.join(profile, f), 'utf8'); });
    await a.click('Esporta voci in CSV');
    const rows = require('../renderer/core.js').parseCSV(await got('.csv'));
    assert.equal(rows.length, 42);
    assert.ok(rows.some((r) => r[0] === '<b>Prova</b>' && r[2] === 'Ripasso finale'));
    await a.click('Dati', '#nav');
    await a.click('Salva backup');
    const saved = await got('.json');
    assert.deepEqual(require('../renderer/core.js').parseState(saved), disk());
    console.log('file di backup e CSV: ok');
    await a.click('Report', '#nav');
  }
  await a.shot('report', 'light'); await a.shot('report', 'dark');
  await a.click('Dati', '#nav');
  await a.shot('dati', 'light');
  assert.deepEqual(a.errors, []);
  await a.quit();
  console.log('report e backup: ok');

  // Aggiornamento proposto, saltato, richiesto a mano; in sviluppo l'installazione si ferma con un errore.
  if (!process.env.APP_BIN) {
    process.env.RELEASES = JSON.stringify([{
      tag_name: 'v99.0.0', body: '<b>Novità</b>', published_at: '2027-01-01T10:00:00Z',
      assets: [{ name: `Tempo-99.0.0-${process.arch}.dmg`, size: 12e7, browser_download_url: 'https://github.com/Ale410-cpu/Tempo/releases/download/v99.0.0/x.dmg' }]
    }]);
    a = await launch();
    await until('proposta di aggiornamento', async () => (await a.text('dialog')).includes('Tempo 99.0.0 è disponibile'));
    assert.ok((await a.text('dialog')).includes('<b>Novità</b>'));
    await a.shot('aggiornamento', 'light'); await a.shot('aggiornamento', 'dark');
    await a.click('Salta questa versione', 'dialog');
    await a.quit();
    a = await launch();
    await sleep(3000);
    assert.equal(await a.js(`document.querySelectorAll('dialog').length`), 0);
    await a.click('Dati', '#nav');
    await a.click('Controlla ora');
    await until('proposta richiesta a mano', () => a.text('dialog'));
    await a.click('Installa ora', 'dialog');
    await until('errore di installazione', async () => (await a.text('dialog')).includes('In sviluppo'));
    await a.click('Chiudi', 'dialog');
    assert.deepEqual(a.errors, []);
    await a.quit();
    delete process.env.RELEASES;
    console.log('aggiornamenti: ok');
  }

  // File danneggiato: messo da parte, non sovrascritto.
  fs.writeFileSync(file, '{rotto');
  a = await launch();
  assert.ok((await a.text('#alert')).includes('danneggiato'));
  const kept = fs.readdirSync(profile).find((f) => f.includes('danneggiato'));
  assert.equal(fs.readFileSync(path.join(profile, kept), 'utf8'), '{rotto');
  await a.quit();
  console.log('file danneggiato: ok');
}

main().then(() => console.log('Tutto ok'), (e) => { console.error(e); process.exitCode = 1; })
  .finally(() => { if (child.exitCode === null) child.kill(); fs.rmSync(profile, { recursive: true, force: true }); });
