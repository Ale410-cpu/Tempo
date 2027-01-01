# Tempo

App desktop per macOS che misura le ore dedicate a ogni progetto, con importazione da Clockify. I dati restano su questo computer, senza account. L'app si collega a Internet solo per gli aggiornamenti.

## Uso

```bash
npm install
npm start         # avvio in sviluppo
npm run dist      # crea i DMG in dist/ (Apple Silicon e Intel)
```

- **Registro**: cronometro (continua anche ad app chiusa), voci aggiunte a mano, «Riprendi».
- **Barra dei menu**: mostra il tempo che scorre; da lì si ferma il cronometro o si riavvia l'ultimo, anche a finestra chiusa.
- **Progetti**: ricerca, cliente, colore, stima, archivio.
- **Report**: settimana, mese, anno, periodo a scelta o «Sempre»; esportazione delle voci in CSV.
- **Dati**: importazione, backup, ripristino e aggiornamenti.

Scorciatoie: ⌘↩ avvia o ferma, ⌘N nuova voce, ⌘I importa, ⌘S backup, ⌘1–4 sezioni.

## Importare da Clockify

Serve l'export dei progetti in CSV, con almeno le colonne `Project` e `Tracked (h)`. Si sceglie da **Importa da Clockify** o si trascina nella finestra.

- Le righe con lo stesso nome e cliente diventano un solo progetto e le ore si sommano.
- Il file contiene solo totali, senza date. Le ore importate contano nel totale di ogni progetto e nel report «Sempre», non in quelli per periodo.
- Reimportando, le ore importate vengono sostituite e le voci registrate in Tempo non cambiano. Le ore registrate in entrambe le app contano due volte.

## Dati

Un solo file: `~/Library/Application Support/tempo/tempo-dati.json`. Se risulta danneggiato, l'app lo mette da parte e lo segnala.

## Aggiornamenti

All'avvio e ogni sei ore Tempo cerca una versione più recente fra le release di `Ale410-cpu/Tempo`. Se la trova, mostra le note e chiede se installarla, rimandarla o saltarla. Il file scaricato viene verificato con l'impronta SHA-256 di GitHub; poi l'app si sostituisce e si riapre. Se la sostituzione non riesce, resta la versione precedente. Il controllo automatico si disattiva da **Dati**.

Per pubblicare una versione:

1. aumentare `version` in `package.json`;
2. `npm run dist`;
3. creare la release con il tag `v<versione>` e allegare i due DMG, senza rinominarli:

```bash
gh release create v1.1.0 dist/Tempo-1.1.0-arm64.dmg dist/Tempo-1.1.0-x64.dmg --notes "Novità…"
```

Le release devono essere in un repository pubblico, perché l'app le legge senza credenziali. Le bozze sono ignorate, le pre-release no.

## Test

```bash
npm test          # logica
npm run test:e2e  # app vera, in un profilo temporaneo
```
