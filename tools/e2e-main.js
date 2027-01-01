/* Avvio per i test: salva i download in DOWNLOADS senza aprire la finestra di sistema. */
'use strict';
const { app, session } = require('electron');
const path = require('node:path');
app.whenReady().then(() => session.defaultSession.on('will-download', (_e, item) => {
  item.setSavePath(path.join(process.env.DOWNLOADS, item.getFilename()));
}));
require('../main.js');
