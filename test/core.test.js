'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../renderer/core.js');

const fixture = fs.readFileSync(path.join(__dirname, 'clockify-esempio.csv'), 'utf8');
const at = (...a) => new Date(...a).getTime();

test('legge l’export, unisce i doppioni e segnala le righe non valide', () => {
  const r = C.readClockify(fixture);
  assert.equal(r.rows, 8);
  assert.deepEqual(r.projects.map((p) => [p.name, p.client, p.seconds, p.rows]), [
    ['Storia', '', Math.round(13.71 * 3600), 3],
    ['Storia dell’arte', '', 0, 1],
    ['Sito, "nuovo"', 'Rossi', 5400, 1],
    ['Sito, "nuovo"', 'Bianchi', 3600, 1],
    ['Vecchio', '', 36, 1]
  ]);
  assert.equal(r.projects[2].estimate, 36000);
  assert.equal(r.projects[2].note, 'riga uno riga due');
  assert.equal(r.projects[0].estimate, null);
  assert.equal(r.projects[4].archived, true);
  assert.deepEqual(r.skipped.map((s) => s.row), [9]);
});

test('BOM, CRLF, punto e virgola e decimali con la virgola', () => {
  const r = C.readClockify('\uFEFFTracked (h);Project\r\n1,50;A\r\n');
  assert.deepEqual([r.projects[0].name, r.projects[0].seconds], ['A', 5400]);
});

test('rifiuta file diversi', () => {
  assert.throws(() => C.readClockify('a,b\n1,2'), /Clockify/);
  assert.throws(() => C.readClockify(''), /vuoto/);
  assert.throws(() => C.readClockify('Project,Tracked (h)\n"A,1'), /incompleto/);
});

test('formati delle ore', () => {
  assert.equal(C.parseHours('1,234.50'), 4444200);
  assert.equal(C.parseHours('1.234,50'), 4444200);
  assert.equal(C.parseHours('1:30:15'), 5415);
  assert.equal(C.parseHours(''), null);
  assert.ok(Number.isNaN(C.parseHours('-3')));
});

test('reimportare sostituisce le ore, anche dopo una rinomina, e non tocca le voci', () => {
  const s = C.emptyState();
  const { projects } = C.readClockify(fixture);
  C.applyImport(s, projects, 'a.csv', 1);
  s.projects[0].name = 'Storia moderna';
  s.entries.push({ id: 'e', projectId: s.projects[0].id, desc: '', start: 0, end: 1000 });
  C.applyImport(s, projects, 'a.csv', 2);
  assert.equal(s.projects.length, 5);
  assert.equal(s.projects[0].name, 'Storia moderna');
  assert.equal(s.projects[0].imported.seconds, Math.round(13.71 * 3600));
  assert.equal(s.entries.length, 1);
});

test('un solo cronometro alla volta; l’orologio indietro non crea voci negative', () => {
  const s = C.emptyState();
  C.startTimer(s, { desc: 'a' }, 10000);
  C.startTimer(s, { desc: 'b' }, 20000);
  assert.deepEqual([s.entries.length, s.entries[0].end, s.timer.desc], [1, 20000, 'b']);
  C.stopTimer(s, 5000);
  assert.equal(s.entries[1].end, 21000);
  assert.equal(s.timer, null);
});

test('le voci a cavallo della mezzanotte si dividono tra i giorni', () => {
  const e = [{ projectId: 'p', start: at(2027, 0, 1, 23, 0), end: at(2027, 0, 2, 2, 0) }];
  assert.equal(C.summarize(e, '2027-01-01', '2027-01-01').total, 3600);
  assert.equal(C.summarize(e, '2027-01-02', '2027-01-02').total, 7200);
  assert.equal(C.summarize(e).total, 10800);
});

test('settimane dal lunedì e raggruppamento del grafico', () => {
  assert.equal(C.weekStart('2027-01-03'), '2026-12-28');
  const d = new Map([['2027-01-31', 60]]);
  assert.equal(C.buckets(d, '2027-01-01', '2027-01-31').bars.length, 31);
  assert.equal(C.buckets(d, '2027-01-01', '2027-04-30').unit, 'week');
  const y = C.buckets(d, '2027-01-01', '2027-12-31');
  assert.deepEqual([y.unit, y.bars.length, y.bars[0].seconds], ['month', 12, 60]);
});

test('i dati salvati si rileggono uguali; quelli non validi vengono rifiutati', () => {
  const s = C.emptyState();
  C.applyImport(s, C.readClockify(fixture).projects, 'a.csv', 1);
  C.startTimer(s, { projectId: s.projects[0].id, desc: 'x' }, 1000);
  assert.deepEqual(C.parseState(JSON.stringify(s)), s);
  assert.throws(() => C.parseState('{"projects":[]}'));
  assert.throws(() => C.parseState('{"version":9,"projects":[],"entries":[]}'), { code: 'NEWER' });
});

test('CSV esportato: virgolette e formule neutralizzate', () => {
  assert.equal(C.toCSV([['a"b', '=1+1']]), '\uFEFF"a""b","\'=1+1"\r\n');
});

test('hoursMinutes: ore e minuti arrotondati al minuto', () => {
  assert.equal(C.hoursMinutes(0), '0 h 00 min');
  assert.equal(C.hoursMinutes(5400), '1 h 30 min');
  assert.equal(C.hoursMinutes(3599), '1 h 00 min');
  assert.equal(C.hoursMinutes(1234 * 3600 + 300), '1.234 h 05 min');
});

test('lastEntry: la voce finita per ultima, non l’ultima inserita', () => {
  const s = C.emptyState();
  assert.equal(C.lastEntry(s), null);
  s.entries.push({ id: 'a', end: 300 }, { id: 'b', end: 500 }, { id: 'c', end: 100 });
  assert.equal(C.lastEntry(s).id, 'b');
});
