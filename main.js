'use strict';
const { app, BrowserWindow, ipcMain, shell, Menu, Tray, dialog, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const Core = require('./renderer/core.js');
const Updater = require('./updater.js');
const { version } = require('./package.json');

let win = null;
let tray = null;
let current = Core.emptyState(); // copia dell'ultimo stato letto o salvato, per la barra dei menu
const dataFile = () => path.join(app.getPath('userData'), 'tempo-dati.json');

/* ---------- Dati su disco (unica fonte di verità) ---------- */

function readData() {
  const file = dataFile();
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return err.code === 'ENOENT' ? { status: 'missing' } : { status: 'error', message: err.message };
  }
  try {
    return { status: 'ok', state: Core.parseState(text) };
  } catch (err) {
    if (err.code === 'NEWER') return { status: 'error', message: err.message };
    // File illeggibile: lo si mette da parte, mai sovrascritto.
    const kept = file.replace(/\.json$/, `.danneggiato-${Date.now()}.json`);
    try {
      fs.renameSync(file, kept);
    } catch (e) {
      return { status: 'error', message: e.message };
    }
    return { status: 'corrupt', kept };
  }
}

function writeData(text) {
  const file = dataFile();
  const tmp = `${file}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, text, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

function setCurrent(state) {
  current = state;
  updateTray();
}

ipcMain.handle('data:read', () => {
  const r = readData();
  setCurrent(r.state || Core.emptyState());
  return r;
});
// Lo stato mostrato segue la finestra anche se il salvataggio non riesce: l'errore lo segnala lei.
ipcMain.handle('data:write', (_e, text) => { setCurrent(JSON.parse(text)); return writeData(text); });
ipcMain.on('data:write-sync', (e, text) => { setCurrent(JSON.parse(text)); e.returnValue = writeData(text); });
ipcMain.handle('data:folder', () => shell.openPath(app.getPath('userData')));

/* ---------- Aggiornamenti ---------- */

let release = null;    // l'ultima trovata: la finestra può solo chiedere di installare questa
let installing = null; // AbortController dell'installazione in corso
const fetchUrl = (...args) => net.fetch(...args);

ipcMain.handle('update:version', () => version);
ipcMain.handle('update:check', async () => {
  if (installing) return { status: 'error', message: 'Un aggiornamento è già in corso.' };
  try {
    release = await Updater.check({ fetch: fetchUrl, current: version, arch: process.arch });
  } catch (err) {
    const offline = /^net::|timeout/i.test(err.message);
    return { status: 'error', message: offline ? 'GitHub non è raggiungibile. Controlla la connessione.' : err.message };
  }
  if (!release) return { status: 'none' };
  const { version: latest, notes, date, asset } = release;
  return { status: 'available', version: latest, notes, date, size: asset.size };
});
ipcMain.handle('update:install', async (e) => {
  if (!release || installing) return { ok: false, message: 'Nessun aggiornamento da installare.' };
  const ctl = installing = new AbortController();
  const page = e.sender;
  const abort = () => ctl.abort();
  page.once('destroyed', abort); // finestra chiusa: niente riavvii a sorpresa
  try {
    await Updater.install({
      fetch: fetchUrl, release, exe: app.getPath('exe'), packaged: app.isPackaged, temp: app.getPath('temp'), pid: process.pid,
      signal: ctl.signal, onProgress: (done, total) => { if (!page.isDestroyed()) page.send('update:progress', done, total); }
    });
    // Non app.exit(): chiudendosi, la finestra salva le ultime modifiche.
    setImmediate(() => app.quit());
    return { ok: true };
  } catch (err) {
    installing = null;
    return { ok: false, cancelled: ctl.signal.aborted, message: err.message };
  } finally {
    if (!page.isDestroyed()) page.off('destroyed', abort);
  }
});
ipcMain.on('update:cancel', () => installing?.abort());
ipcMain.handle('update:page', () => shell.openExternal(release ? release.page : `https://github.com/${Updater.REPO}/releases`));

/* ---------- Finestra e menu ---------- */

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 820,
    minHeight: 560,
    title: 'Tempo',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// "true" = gesto utente: senza, il selettore di file verrebbe bloccato.
const command = (name) => () => {
  if (win) win.webContents.executeJavaScript(`window.menuCommand(${JSON.stringify(name)})`, true).catch(() => {});
  else createWindow();
};

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Avvia o ferma il cronometro', accelerator: 'CmdOrCtrl+Return', click: command('toggle') },
        { label: 'Nuova voce…', accelerator: 'CmdOrCtrl+N', click: command('new-entry') },
        { type: 'separator' },
        { label: 'Importa CSV di Clockify…', accelerator: 'CmdOrCtrl+I', click: command('import') },
        { label: 'Salva backup…', accelerator: 'CmdOrCtrl+S', click: command('backup') },
        { type: 'separator' },
        { role: process.platform === 'darwin' ? 'close' : 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'Vista',
      submenu: [
        { label: 'Registro', accelerator: 'CmdOrCtrl+1', click: command('view:log') },
        { label: 'Progetti', accelerator: 'CmdOrCtrl+2', click: command('view:projects') },
        { label: 'Report', accelerator: 'CmdOrCtrl+3', click: command('view:report') },
        { label: 'Dati', accelerator: 'CmdOrCtrl+4', click: command('view:data') },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { role: 'togglefullscreen' }, { role: 'toggleDevTools' }
      ]
    },
    { role: 'windowMenu' }
  ]));
}

/* ---------- Barra dei menu ---------- */

/** Finché la finestra esiste i dati li modifica solo lei; da chiusa, ci pensa il processo principale. */
function trayCommand(name) {
  if (win) {
    win.webContents.executeJavaScript(`window.trayCommand(${JSON.stringify(name)})`).catch(() => {});
    return;
  }
  const state = structuredClone(current);
  const last = Core.lastEntry(state);
  if (name === 'stop' && state.timer) Core.stopTimer(state, Date.now());
  else if (name === 'resume' && !state.timer && last) Core.startTimer(state, last, Date.now());
  else return;
  const r = writeData(JSON.stringify(state));
  if (r.ok) setCurrent(state);
  else dialog.showErrorBox('Salvataggio non riuscito', r.message);
}

function trayLabel({ desc, projectId }) {
  const name = Core.label(current.projects.find((p) => p.id === projectId));
  const text = Core.tidy(desc) ? `${Core.tidy(desc)} – ${name}` : name;
  const chars = [...text];
  return (chars.length > 50 ? `${chars.slice(0, 49).join('')}…` : text).replace(/&/g, '&&'); // nei menu «&» va raddoppiata
}

function tickTray() {
  const t = current.timer;
  tray.setTitle(t ? Core.clock((Date.now() - t.start) / 1000) : '', { fontType: 'monospacedDigit' });
}

function updateTray() {
  if (!tray) return;
  const t = current.timer, last = Core.lastEntry(current);
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(t ? [
      { label: trayLabel(t), enabled: false },
      { label: 'Ferma', click: () => trayCommand('stop') }
    ] : last ? [
      { label: 'Ultimo timer', enabled: false },
      { label: `Avvia «${trayLabel(last)}»`, click: () => trayCommand('resume') }
    ] : [{ label: 'Nessun timer da riprendere', enabled: false }]),
    { type: 'separator' },
    { label: 'Apri Tempo', click: showWindow },
    { label: 'Esci da Tempo', click: () => app.quit() }
  ]));
  tickTray();
}

function createTray() {
  tray = new Tray(path.join(__dirname, 'renderer', 'trayTemplate.png'));
  tray.setToolTip('Tempo');
  updateTray();
  setInterval(tickTray, 1000);
}

// Una sola istanza: due processi si sovrascriverebbero i dati a vicenda.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    buildMenu();
    createTray();
    createWindow();
    app.on('activate', () => { if (!win) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
