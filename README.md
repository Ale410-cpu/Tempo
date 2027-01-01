# Tempo

App desktop per macOS che misura le ore dedicate a ogni progetto, con importazione da Clockify. I dati restano su questo computer: nessun account, nessuna connessione.

## Uso

```bash
npm install
npm start         # avvio in sviluppo
npm run dist      # crea dist/mac-arm64/Tempo.app
```

- **Registro**: cronometro (continua anche ad app chiusa), voci aggiunte a mano, «Riprendi».
- **Barra dei menu**: mostra il tempo che scorre; da lì si ferma il cronometro o si riavvia l'ultimo, anche a finestra chiusa.
- **Progetti**: ricerca, cliente, colore, stima, archivio.
- **Report**: settimana, mese, anno, periodo a scelta o «Sempre»; esportazione delle voci in CSV.
- **Dati**: importazione, backup e ripristino.

Scorciatoie: ⌘↩ avvia o ferma, ⌘N nuova voce, ⌘I importa, ⌘S backup, ⌘1–4 sezioni.

## Importare da Clockify

Serve l'export dei progetti in CSV, con almeno le colonne `Project` e `Tracked (h)`. Si sceglie da **Importa da Clockify** o si trascina nella finestra.

- Le righe con lo stesso nome e cliente diventano un solo progetto e le ore si sommano.
- Il file contiene solo totali, senza date. Le ore importate contano nel totale di ogni progetto e nel report «Sempre», non in quelli per periodo.
- Reimportando, le ore importate vengono sostituite e le voci registrate in Tempo non cambiano. Le ore registrate in entrambe le app contano due volte.

## Dati

Un solo file: `~/Library/Application Support/tempo/tempo-dati.json`. Se risulta danneggiato, l'app lo mette da parte e lo segnala.

## Test

```bash
npm test          # logica
npm run test:e2e  # app vera, in un profilo temporaneo
```
