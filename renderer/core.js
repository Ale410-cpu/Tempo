/* Logica pura, senza DOM: usata dall'interfaccia, dal processo principale e dai test. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = 1;
  const COLORS = ['#2a78d6', '#1b9e77', '#d95f3b', '#8a63d2', '#c99412', '#d14d8b',
    '#2f9fb3', '#6c8f2e', '#b0562a', '#5468c9', '#a8479f', '#64748b'];

  const uid = () => globalThis.crypto.randomUUID();
  const emptyState = () => ({ version: VERSION, projects: [], entries: [], timer: null });

  /* ---------- Lettura e controllo dei dati salvati ---------- */

  const str = (v) => (typeof v === 'string' ? v : '');
  const num = (v) => typeof v === 'number' && Number.isFinite(v);

  function parseState(text) {
    const raw = JSON.parse(text);
    if (!raw || !num(raw.version) || !Array.isArray(raw.projects) || !Array.isArray(raw.entries)) {
      throw new Error('Il file non contiene dati di Tempo.');
    }
    if (raw.version > VERSION) {
      throw Object.assign(new Error('I dati sono stati creati da una versione più recente di Tempo.'), { code: 'NEWER' });
    }
    const ids = new Set();
    const projects = raw.projects.map((p, i) => {
      if (!p || !str(p.id) || !str(p.name) || ids.has(p.id)) throw new Error('Il file contiene un progetto non valido.');
      ids.add(p.id);
      const imp = p.imported;
      return {
        id: p.id,
        name: p.name,
        client: str(p.client),
        color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : COLORS[i % COLORS.length],
        estimate: num(p.estimate) && p.estimate > 0 ? p.estimate : null,
        note: str(p.note),
        archived: p.archived === true,
        imported: imp && num(imp.seconds)
          ? { seconds: imp.seconds, at: num(imp.at) ? imp.at : 0, source: str(imp.source), key: str(imp.key) }
          : null
      };
    });
    const ref = (id) => (ids.has(id) ? id : null);
    const entryIds = new Set();
    const entries = raw.entries.map((e) => {
      if (!e || !str(e.id) || entryIds.has(e.id) || !num(e.start) || !num(e.end) || e.end <= e.start) {
        throw new Error('Il file contiene una voce non valida.');
      }
      entryIds.add(e.id);
      return { id: e.id, projectId: ref(e.projectId), desc: str(e.desc), start: e.start, end: e.end };
    });
    const t = raw.timer;
    const timer = t && num(t.start) ? { projectId: ref(t.projectId), desc: str(t.desc), start: t.start } : null;
    return { version: VERSION, projects, entries, timer };
  }

  /* ---------- CSV ---------- */

  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, '');
    const head = text.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
    const count = (c) => head.split(c).length;
    const sep = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a));
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') cell += c;
        else if (text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (quoted) throw new Error('Il CSV è incompleto: manca la chiusura di un campo tra virgolette.');
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim() !== ''));
  }

  /** "13.71", "13,71", "1,234.5" oppure "13:42:36" → secondi. Vuoto → null, non valido → NaN. */
  function parseHours(raw) {
    let s = str(raw).trim();
    if (!s) return null;
    const hms = s.match(/^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/);
    if (hms) return hms[1] * 3600 + hms[2] * 60 + Number(hms[3] || 0);
    const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.');
    if (comma > dot) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
    return /^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * 3600) : NaN;
  }

  const label = (p) => (p ? p.name + (p.client ? ` · ${p.client}` : '') : 'Senza progetto');
  const tidy = (s) => str(s).normalize('NFC').trim().replace(/\s+/g, ' ');
  const keyOf = (name, client) => JSON.stringify([tidy(name).toLowerCase(), tidy(client).toLowerCase()]);

  /** Legge un "Project export" di Clockify e unisce le righe con stesso nome e cliente. */
  function readClockify(text) {
    const rows = parseCSV(text);
    if (!rows.length) throw new Error('Il file è vuoto.');
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = (name) => head.indexOf(name);
    const c = {
      name: col('project'), client: col('client'), status: col('status'),
      tracked: head.findIndex((h) => /^tracked\b/.test(h)),
      estimate: head.findIndex((h) => /^estimated\b/.test(h)), note: col('note')
    };
    if (c.name < 0 || c.tracked < 0) {
      throw new Error('Non è un export dei progetti di Clockify: mancano le colonne «Project» e «Tracked (h)».');
    }
    const groups = new Map();
    const skipped = [];
    rows.slice(1).forEach((r, i) => {
      const get = (k) => (c[k] < 0 ? '' : tidy(r[c[k]]));
      const name = get('name');
      const seconds = parseHours(get('tracked'));
      const estimate = parseHours(get('estimate'));
      if (!name) return skipped.push({ row: i + 2, why: 'nome del progetto mancante' });
      if (Number.isNaN(seconds)) return skipped.push({ row: i + 2, why: `ore non leggibili («${get('tracked')}»)` });
      const key = keyOf(name, get('client'));
      const g = groups.get(key) || {
        key, name, client: get('client'), seconds: 0, estimate: null, notes: new Set(), archived: true, rows: 0
      };
      g.rows++;
      g.seconds += seconds || 0;
      if (estimate) g.estimate = (g.estimate || 0) + estimate;
      if (get('note')) g.notes.add(get('note'));
      if (!/^archived$/i.test(get('status'))) g.archived = false;
      groups.set(key, g);
    });
    const projects = [...groups.values()].map(({ notes, ...g }) => ({ ...g, note: [...notes].join('\n') }));
    return { rows: rows.length - 1, projects, skipped };
  }

  /** Il progetto già importato con quella chiave, anche se rinominato; altrimenti per nome. */
  function findMatch(state, key) {
    return state.projects.find((p) => p.imported && p.imported.key === key)
      || state.projects.find((p) => !(p.imported && p.imported.key) && keyOf(p.name, p.client) === key) || null;
  }

  /** Le ore importate vengono sostituite, non sommate: reimportare non le raddoppia. */
  function applyImport(state, items, source, now) {
    for (const it of items) {
      let p = findMatch(state, it.key);
      if (!p) {
        p = {
          id: uid(), name: it.name, client: it.client, color: COLORS[state.projects.length % COLORS.length],
          estimate: null, note: '', archived: it.archived, imported: null
        };
        state.projects.push(p);
      }
      if (it.estimate) p.estimate = it.estimate;
      if (it.note) p.note = it.note;
      p.imported = { seconds: it.seconds, at: now, source, key: it.key };
    }
  }

  /* ---------- Cronometro ---------- */

  function stopTimer(state, now) {
    const t = state.timer;
    if (!t) return null;
    const entry = { id: uid(), projectId: t.projectId, desc: t.desc.trim(), start: t.start, end: Math.max(now, t.start + 1000) };
    state.entries.push(entry);
    state.timer = null;
    return entry;
  }

  function startTimer(state, { projectId = null, desc = '' }, now) {
    stopTimer(state, now);
    state.timer = { projectId, desc, start: now };
  }

  /** La voce terminata più di recente: quella da riprendere. Le voci a mano non sono in ordine. */
  const lastEntry = (state) => state.entries.reduce((a, b) => (a && a.end >= b.end ? a : b), null);

  /* ---------- Date e riepiloghi (sempre ora locale) ---------- */

  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const timeKey = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fromKey = (key, days = 0) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d + days).getTime(); };
  const addDays = (key, n) => dayKey(fromKey(key, n));
  const weekStart = (key) => addDays(key, -((new Date(fromKey(key)).getDay() + 6) % 7));

  /** Divide un intervallo a ogni mezzanotte locale. */
  function splitByDay(start, end) {
    const out = [];
    while (start < end) {
      const key = dayKey(start);
      const stop = Math.min(end, fromKey(key, 1));
      out.push({ day: key, seconds: (stop - start) / 1000 });
      start = stop;
    }
    return out;
  }

  /** Totali tra due giorni inclusi; senza estremi, su tutto il registro. */
  function summarize(entries, from, to) {
    const byProject = new Map(), byDay = new Map();
    let total = 0;
    for (const e of entries) {
      for (const s of splitByDay(e.start, e.end)) {
        if ((from && s.day < from) || (to && s.day > to)) continue;
        total += s.seconds;
        byProject.set(e.projectId, (byProject.get(e.projectId) || 0) + s.seconds);
        byDay.set(s.day, (byDay.get(s.day) || 0) + s.seconds);
      }
    }
    return { total, byProject, byDay };
  }

  /** Barre del grafico: giorni, settimane o mesi secondo l'ampiezza del periodo. */
  function buckets(byDay, from, to) {
    const span = Math.round((fromKey(to) - fromKey(from)) / 864e5) + 1;
    const unit = span <= 31 ? 'day' : span <= 182 ? 'week' : 'month';
    const start = (d) => (unit === 'day' ? d : unit === 'week' ? weekStart(d) : `${d.slice(0, 7)}-01`);
    const next = (d) => {
      if (unit !== 'month') return addDays(d, unit === 'day' ? 1 : 7);
      const [y, m] = d.split('-').map(Number);
      return dayKey(new Date(y, m, 1).getTime());
    };
    const map = new Map();
    for (let d = start(from); d <= to; d = next(d)) map.set(d, 0);
    for (const [d, s] of byDay) if (map.has(start(d))) map.set(start(d), map.get(start(d)) + s);
    return { unit, bars: [...map].map(([key, seconds]) => ({ key, seconds })) };
  }

  /* ---------- Formati ---------- */

  const clock = (sec) => { const s = Math.max(0, Math.floor(sec)); return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; };
  const hours = (sec) => `${(sec / 3600).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' })} h`;
  /** Ore e minuti, arrotondati al minuto: «1.234 h 05 min». */
  const hoursMinutes = (sec) => { const m = Math.round(sec / 60); return `${Math.floor(m / 60).toLocaleString('it-IT', { useGrouping: 'always' })} h ${pad(m % 60)} min`; };

  function toCSV(rows) {
    const cell = (v) => {
      let s = String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // evita che un foglio di calcolo la esegua come formula
      return `"${s.replace(/"/g, '""')}"`;
    };
    return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  return {
    COLORS, uid, emptyState, parseState, parseCSV, parseHours, tidy, keyOf, readClockify, findMatch, applyImport,
    label, startTimer, stopTimer, lastEntry, dayKey, timeKey, fromKey, addDays, weekStart, splitByDay, summarize, buckets, clock, hours, hoursMinutes, toCSV
  };
});
