/* Avvio per i test: salva i download in DOWNLOADS senza aprire la finestra di sistema
 * e permette di leggere e cliccare il menu nella barra dei menu, che DevTools non vede. */
'use strict';
const { app, session, Tray, net } = require('electron');
const path = require('node:path');
// Niente rete nei test: le release sono quelle in RELEASES.
net.fetch = async () => new Response(process.env.RELEASES || '[]');
app.whenReady().then(() => session.defaultSession.on('will-download', (_e, item) => {
  item.setSavePath(path.join(process.env.DOWNLOADS, item.getFilename()));
}));
const tray = { title: '', menu: null };
const { setTitle, setContextMenu } = Tray.prototype;
Tray.prototype.setTitle = function (t, o) { tray.title = t; return setTitle.call(this, t, o); };
Tray.prototype.setContextMenu = function (m) { tray.menu = m; return setContextMenu.call(this, m); };
process.on('message', (click) => {
  if (click) tray.menu.items.find((i) => i.enabled && i.label.startsWith(click)).click();
  process.send({ title: tray.title, labels: tray.menu.items.map((i) => i.label).filter(Boolean) });
});
require('../main.js');
