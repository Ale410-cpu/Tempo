'use strict';
(async function () {
  const C = window.Core;
  const $ = (sel) => document.querySelector(sel);

  let state = C.emptyState();
  let canSave = false;
  let view = 'log';
  let draft = { projectId: null, desc: '' };   // cronometro non ancora avviato
  let daysShown = 14;
  const plist = { q: '', sort: 'hours', dir: -1, archived: false };
  const report = { range: null, from: '', to: '' };

  /* ---------- Utilità ---------- */

  /** Crea un elemento. I testi passano sempre da textContent, mai da HTML. */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') Object.assign(el.style, v);
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
    return el;
  }
  const svg = (tag, attrs, ...kids) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.append(...kids);
    return el;
  };
  const project = (id) => state.projects.find((p) => p.id === id) || null;
  const label = C.label;
  const dot = (p) => h('span', { className: 'dot', style: { background: p ? p.color : 'var(--line)' } });
  const today = () => C.dayKey(Date.now());
  const fmtDay = (key, opts) => new Date(C.fromKey(key)).toLocaleDateString('it-IT', opts);
  const plural = (n, one, many) => `${n.toLocaleString('it-IT')} ${n === 1 ? one : many}`;
  // Digitando l'anno, Chromium passa per valori come 0002: non sono ancora date da usare.
  const validDay = (key) => /^(19|2[01])\d\d-\d\d-\d\d$/.test(key);
  const MAX_DAY = '2199-12-31';
  const byName = (a, b) => label(a).localeCompare(label(b), 'it');

  function download(name, text, type) {
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  function tip(el, text) {
    el.addEventListener('pointermove', (e) => {
      const t = $('#tip');
      t.textContent = text;
      t.hidden = false;
      t.style.left = `${Math.min(e.clientX + 12, innerWidth - t.offsetWidth - 8)}px`;
      t.style.top = `${Math.max(8, e.clientY - t.offsetHeight - 10)}px`;
    });
    el.addEventListener('pointerleave', () => { $('#tip').hidden = true; });
  }

  /* ---------- Salvataggio ---------- */

  function alertBar(text) { $('#alert').textContent = text; $('#alert').hidden = !text; }

  async function save() {
    clearTimeout(descTimer);
    if (!canSave) return;
    const r = await window.disk.write(JSON.stringify(state));
    alertBar(r.ok ? '' : `Salvataggio non riuscito: ${r.message}. Non chiudere l’app prima di aver salvato un backup.`);
  }

  /** Ogni modifica passa da qui: applica, salva, ridisegna. Con `undo` offre l'annullamento. */
  function commit(change, undo) {
    const before = undo ? JSON.stringify(state) : null;
    hideToast();
    change();
    save();
    render();
    if (undo) toast(undo, () => commit(() => { state = C.parseState(before); }));
  }

  let toastTimer;
  function hideToast() { clearTimeout(toastTimer); $('#toast').hidden = true; }
  function toast(text, undo) {
    hideToast();
    $('#toast').replaceChildren(h('span', {}, text), undo ? h('button', { onclick: undo }, 'Annulla') : '');
    $('#toast').hidden = false;
    toastTimer = setTimeout(hideToast, undo ? 12000 : 5000);
  }

  let descTimer;
  window.addEventListener('beforeunload', () => { if (canSave) window.disk.writeNow(JSON.stringify(state)); });

  /* ---------- Finestre di dialogo ---------- */

  function dialog(title, build, cls = '') {
    const d = h('dialog', { className: cls, 'aria-label': title });
    const close = () => d.close();
    d.append(build(close));
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
    return d;
  }

  /** Chiede conferma prima di eliminare. Il focus parte da «Annulla», così un Invio di troppo non cancella nulla. */
  const confirmDelete = (title, lines, action, onConfirm) => dialog(title, (close) => h('form', {
    onsubmit: (e) => { e.preventDefault(); close(); onConfirm(); }
  }, h('h2', {}, title), lines.filter(Boolean).map((t) => h('p', { className: 'wrap' }, t)),
  h('div', { className: 'foot' }, h('span', { className: 'grow' }),
    h('button', { type: 'button', className: 'btn', onclick: close }, 'Annulla'), h('button', { className: 'btn live' }, action))));

  /* ---------- Scelta del progetto ---------- */

  function picker(value, onPick, id) {
    const btn = h('button', { type: 'button', className: 'btn pick', id, 'aria-haspopup': 'listbox', onclick: open });
    paint();
    function paint() { btn.replaceChildren(dot(project(value)), h('span', { className: 'clip' }, value ? label(project(value)) : 'Progetto')); }

    function open() {
      const recent = new Map(state.entries.map((e) => [e.projectId, e.start]));
      const all = state.projects.filter((p) => !p.archived || p.id === value)
        .sort((a, b) => (recent.get(b.id) || 0) - (recent.get(a.id) || 0) || byName(a, b));
      let items = [], sel = 0;
      const input = h('input', { className: 'field', placeholder: 'Cerca o crea un progetto', 'aria-label': 'Cerca un progetto', oninput: list, onkeydown: keys });
      const ul = h('ul', { role: 'listbox' });
      const pop = h('div', { className: 'pop', popover: 'auto' }, input, ul);
      // Dentro un <dialog> modale il resto della pagina è inerte: il menu va messo lì.
      (btn.closest('dialog') || document.body).append(pop);
      pop.addEventListener('toggle', (e) => { if (e.newState === 'closed') pop.remove(); });
      pop.showPopover();
      const r = btn.getBoundingClientRect();
      list();
      pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 300))}px`;
      pop.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - pop.offsetHeight - 8))}px`;
      input.focus();

      function list() {
        const q = C.tidy(input.value).toLowerCase();
        items = all.filter((p) => label(p).toLowerCase().includes(q)).map((p) => ({ p }));
        if (!q) items.unshift({ p: null });
        else if (!state.projects.some((p) => p.name.toLowerCase() === q)) items.push({ create: C.tidy(input.value) });
        sel = 0;
        draw();
      }
      function draw() {
        ul.replaceChildren(...items.map((it, i) => h('li', { role: 'option', 'aria-selected': String(i === sel), onclick: () => choose(it) },
          it.create ? `Crea «${it.create}»` : [dot(it.p), h('span', { className: 'clip' }, label(it.p))])));
        ul.children[sel]?.scrollIntoView({ block: 'nearest' });
      }
      function keys(e) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (items.length) sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          draw();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (items[sel]) choose(items[sel]);
        }
      }
      function choose(it) {
        if (it.create) {
          const p = newProject(it.create);
          commit(() => state.projects.push(p));
          it = { p };
        }
        value = it.p ? it.p.id : null;
        pop.hidePopover();
        paint();
        onPick(value);
        (btn.isConnected ? btn : document.getElementById(id))?.focus(); // il pulsante può essere stato ridisegnato
      }
    }
    return btn;
  }

  const newProject = (name, client = '') => ({
    id: C.uid(), name, client, color: C.COLORS[state.projects.length % C.COLORS.length],
    estimate: null, note: '', archived: false, imported: null
  });

  /* ---------- Cronometro ---------- */

  function stopTimer() {
    commit(() => C.stopTimer(state, Date.now()));
    draft = { projectId: null, desc: '' };
    renderTimer();
  }

  function toggleTimer() {
    if (state.timer) stopTimer();
    else commit(() => C.startTimer(state, draft, Date.now()));
  }

  function renderTimer() {
    const t = state.timer, cur = t || draft;
    if (!project(cur.projectId)) cur.projectId = null;
    const box = $('#timer');
    const typing = document.activeElement?.classList.contains('desc');
    box.className = t ? 'on' : '';
    box.replaceChildren(
      h('input', {
        className: 'desc', value: cur.desc, placeholder: 'A cosa stai lavorando?', 'aria-label': 'Descrizione',
        oninput: (e) => { cur.desc = e.target.value; if (t) { clearTimeout(descTimer); descTimer = setTimeout(save, 400); } },
        onkeydown: (e) => { if (e.key === 'Enter' && !state.timer) toggleTimer(); }
      }),
      picker(cur.projectId, (id) => { if (t) commit(() => { t.projectId = id; }); else { draft.projectId = id; renderTimer(); } }, 'timer-project'),
      t ? h('button', { className: 'btn ghost num', title: 'Correggi l’ora di inizio', onclick: editStart }, `dalle ${C.timeKey(t.start)}`) : '',
      h('span', { className: 'clock num', id: 'clock' }, '0:00:00'),
      h('button', { className: `btn main ${t ? 'live' : 'primary'}`, id: 'toggle', onclick: toggleTimer }, t ? 'Ferma' : 'Avvia')
    );
    if (typing) { const i = $('#timer .desc'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
    tick();
  }

  function editStart() {
    const t = state.timer;
    dialog('Ora di inizio', (close) => {
      const date = h('input', { type: 'date', max: MAX_DAY, className: 'field', required: true, value: C.dayKey(t.start) });
      const time = h('input', { type: 'time', className: 'field', required: true, value: C.timeKey(t.start) });
      const err = h('p', { className: 'error', hidden: true });
      return h('form', {
        onsubmit: (e) => {
          e.preventDefault();
          const start = new Date(`${date.value}T${time.value}`).getTime();
          if (!validDay(date.value) || !(start <= Date.now())) { err.textContent = validDay(date.value) ? 'L’inizio non può essere nel futuro.' : 'Controlla la data.'; err.hidden = false; return; }
          if (state.timer === t) commit(() => { t.start = start; });
          close();
        }
      }, h('h2', {}, 'Ora di inizio'), h('div', { className: 'two' }, h('label', { className: 'lab' }, 'Giorno', date), h('label', { className: 'lab' }, 'Ora', time)),
      err, h('div', { className: 'foot' }, h('span', { className: 'grow' }), h('button', { type: 'button', className: 'btn', onclick: close }, 'Annulla'), h('button', { className: 'btn primary' }, 'Salva')));
    });
  }

  function tick() {
    const t = state.timer;
    const c = $('#clock');
    if (c) c.textContent = C.clock(t ? (Date.now() - t.start) / 1000 : 0);
    document.title = t ? `${c.textContent} – ${t.desc.trim() || label(project(t.projectId))}` : 'Tempo';
    const box = $('#now-totals');
    if (box) {
      const all = t && Date.now() > t.start ? [...state.entries, { projectId: t.projectId, start: t.start, end: Date.now() }] : state.entries;
      const d = today();
      box.children[0].firstChild.textContent = C.clock(C.summarize(all, d, d).total);
      box.children[1].firstChild.textContent = C.clock(C.summarize(all, C.weekStart(d), d).total);
    }
  }
  setInterval(tick, 1000);

  /* ---------- Registro ---------- */

  function entryDialog(entry) {
    const e0 = entry || { projectId: draft.projectId, desc: '', start: Date.now() - 3600e3, end: Date.now() };
    let projectId = e0.projectId;
    const inp = (type, value) => h('input', { type, value, max: type === 'date' ? MAX_DAY : null, className: 'field', required: true, oninput: length });
    const desc = h('input', { className: 'field', value: e0.desc });
    const sd = inp('date', C.dayKey(e0.start)), st = inp('time', C.timeKey(e0.start));
    const ed = inp('date', C.dayKey(e0.end)), et = inp('time', C.timeKey(e0.end));
    const len = h('p', { className: 'muted num' });
    let prev = sd.value;
    // Spostando il giorno di inizio si sposta anche quello di fine.
    sd.addEventListener('change', () => {
      if (!validDay(sd.value)) return;
      if (validDay(ed.value)) ed.value = C.addDays(ed.value, Math.round((C.fromKey(sd.value) - C.fromKey(prev)) / 864e5));
      prev = sd.value;
      length();
    });
    // I campi hanno la precisione del minuto: se non cambiano, si tengono i secondi originali.
    const read = (d, t, old) => (d.value === C.dayKey(old) && t.value === C.timeKey(old) ? old : new Date(`${d.value}T${t.value}`).getTime());
    const times = () => [read(sd, st, e0.start), read(ed, et, e0.end)];
    function length() {
      const [a, b] = times();
      const ok = validDay(sd.value) && validDay(ed.value) && b > a;
      len.className = ok ? 'muted num' : 'error';
      len.textContent = ok ? `Durata ${C.clock((b - a) / 1000)}` : 'La fine deve essere dopo l’inizio.';
      return ok;
    }
    length();
    const title = entry ? 'Modifica voce' : 'Nuova voce';
    dialog(title, (close) => h('form', {
      onsubmit: (ev) => {
        ev.preventDefault();
        if (!length()) return;
        const [start, end] = times();
        commit(() => {
          const data = { projectId, desc: desc.value.trim(), start, end };
          if (entry) Object.assign(state.entries.find((x) => x.id === entry.id) || {}, data);
          else state.entries.push({ id: C.uid(), ...data });
        });
        close();
      }
    },
    h('h2', {}, title),
    h('label', { className: 'lab' }, 'Descrizione', desc),
    h('div', { className: 'lab' }, picker(projectId, (id) => { projectId = id; }, 'entry-project')),
    h('div', { className: 'two' }, h('label', { className: 'lab' }, 'Inizio', sd), h('label', { className: 'lab' }, 'Ora di inizio', st),
      h('label', { className: 'lab' }, 'Fine', ed), h('label', { className: 'lab' }, 'Ora di fine', et)),
    len,
    h('div', { className: 'foot' },
      entry && h('button', { type: 'button', className: 'btn danger', onclick: () => askRemoveEntry(entry, close) }, 'Elimina'),
      h('span', { className: 'grow' }),
      h('button', { type: 'button', className: 'btn', onclick: close }, 'Annulla'),
      h('button', { className: 'btn primary' }, 'Salva'))));
  }

  const askRemoveEntry = (entry, done) => confirmDelete('Eliminare questa voce?', [
    `${entry.desc || 'Senza descrizione'} · ${label(project(entry.projectId))}`,
    `${fmtDay(C.dayKey(entry.start), { day: 'numeric', month: 'long', year: 'numeric' })}, durata ${C.clock((entry.end - entry.start) / 1000)}.`
  ], 'Elimina voce', () => { done(); removeEntry(entry); });

  const removeEntry = (entry) => commit(() => { state.entries = state.entries.filter((x) => x.id !== entry.id); }, 'Voce eliminata');

  function dayName(key) {
    if (key === today()) return 'Oggi';
    if (key === C.addDays(today(), -1)) return 'Ieri';
    return fmtDay(key, { weekday: 'long', day: 'numeric', month: 'long', year: key.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric' });
  }

  function viewLog() {
    const days = new Map();
    for (const e of [...state.entries].sort((a, b) => b.start - a.start)) {
      const k = C.dayKey(e.start);
      if (!days.has(k)) days.set(k, []);
      days.get(k).push(e);
    }
    const byDay = C.summarize(state.entries).byDay; // diviso a mezzanotte, come i totali in alto e i report
    const row = (e) => {
      const p = project(e.projectId);
      const extra = Math.round((C.fromKey(C.dayKey(e.end)) - C.fromKey(C.dayKey(e.start))) / 864e5);
      return h('div', { className: 'entry' },
        h('button', { className: 'open', title: 'Modifica', onclick: () => entryDialog(e) },
          h('span', { className: `what clip ${e.desc ? '' : 'muted'}` }, e.desc || 'Senza descrizione'),
          h('span', { className: 'who' }, dot(p), h('span', { className: 'clip' }, label(p))),
          h('span', { className: 'when muted num' }, `${C.timeKey(e.start)}–${C.timeKey(e.end)}${extra ? ` +${extra}g` : ''}`),
          h('span', { className: 'len num' }, C.clock((e.end - e.start) / 1000))),
        h('button', { className: 'btn ghost', onclick: () => commit(() => C.startTimer(state, e, Date.now())) }, 'Riprendi'));
    };
    const total = (sec, text) => h('div', {}, h('b', { className: 'num' }, C.clock(sec)), h('span', { className: 'muted' }, text));
    return [
      h('div', { className: 'head' }, h('h1', { className: 'grow' }, 'Registro'), h('button', { className: 'btn', onclick: () => entryDialog() }, 'Aggiungi voce')),
      h('div', { className: 'totals', id: 'now-totals' }, total(0, 'oggi'), total(0, 'questa settimana')),
      !days.size && h('div', { className: 'panel empty' },
        h('h2', {}, 'Nessuna voce registrata'),
        h('p', {}, state.projects.length ? 'Scegli un progetto in alto e avvia il cronometro, oppure aggiungi una voce a mano.' : 'Avvia il cronometro qui sopra, oppure parti dai progetti che hai già in Clockify.'),
        !state.projects.length && h('button', { className: 'btn primary', onclick: pickCSV }, 'Importa da Clockify')),
      ...[...days].slice(0, daysShown).map(([k, list]) => h('section', { className: 'day' },
        h('header', {}, h('span', {}, dayName(k)), h('span', { className: 'num' }, C.clock(byDay.get(k)))),
        h('div', { className: 'panel' }, list.map(row)))),
      days.size > daysShown && h('button', { className: 'btn', onclick: () => { daysShown += 30; render(); } }, 'Mostra giorni precedenti')
    ];
  }

  /* ---------- Progetti ---------- */

  function projectHours() {
    const own = C.summarize(state.entries).byProject;
    return (p) => {
      const app = own.get(p.id) || 0, old = p.imported ? p.imported.seconds : 0;
      return { app, old, all: app + old };
    };
  }

  function bars(x, max, name) {
    const b = h('div', { className: 'bars' },
      x.old > 0 && h('i', { className: 'old', style: { width: `${x.old / max * 100}%` } }),
      x.app > 0 && h('i', { style: { width: `${x.app / max * 100}%` } }));
    tip(b, `${name}\n${C.hours(x.app)} registrate${x.old ? `\n${C.hours(x.old)} importate` : ''}`);
    return b;
  }
  const legend = () => h('div', { className: 'legend' },
    h('span', {}, h('i', { style: { background: 'var(--bar-2)' } }), 'Importate da Clockify'),
    h('span', {}, h('i', { style: { background: 'var(--bar)' } }), 'Registrate in Tempo'));

  function viewProjects() {
    const hrs = projectHours();
    const body = h('tbody'), count = h('p', { className: 'muted num', id: 'project-count' });
    const ths = h('tr');
    const archived = state.projects.filter((p) => p.archived).length;
    if (!archived) plist.archived = false;
    function draw() {
      const q = plist.q.trim().toLowerCase();
      const list = state.projects.filter((p) => p.archived === plist.archived && label(p).toLowerCase().includes(q))
        .map((p) => ({ p, x: hrs(p) }))
        .sort((a, b) => plist.dir * (plist.sort === 'hours' ? a.x.all - b.x.all : byName(a.p, b.p)) || byName(a.p, b.p));
      const max = Math.max(1, ...list.map((i) => i.x.all));
      const th = (key, text, cls) => h('th', { className: cls, 'aria-sort': plist.sort === key ? (plist.dir > 0 ? 'ascending' : 'descending') : 'none' },
        h('button', { onclick: () => { plist.dir = plist.sort === key ? -plist.dir : key === 'hours' ? -1 : 1; plist.sort = key; draw(); } },
          text + (plist.sort === key ? (plist.dir > 0 ? ' ↑' : ' ↓') : '')));
      ths.replaceChildren(th('name', 'Progetto'), h('th', { className: 'barcell' }, legend()), th('hours', 'Ore', 'r'), h('th', { className: 'r' }, 'Stima'));
      body.replaceChildren(...list.map(({ p, x }) => h('tr', { className: 'link', onclick: () => projectDialog(p) },
        h('td', {}, h('div', { className: 'row' }, dot(p), h('button', { className: 'name' }, label(p)))),
        h('td', { className: 'barcell' }, bars(x, max, label(p))),
        h('td', { className: 'r num' }, C.hours(x.all)),
        h('td', { className: `r num ${p.estimate && x.all > p.estimate ? 'over' : 'muted'}` },
          p.estimate ? `${Math.round(x.all / p.estimate * 100)}% di ${C.hours(p.estimate)}` : '–'))));
      if (!list.length) body.replaceChildren(h('tr', {}, h('td', { colSpan: 4, className: 'muted' }, 'Nessun progetto trovato.')));
      count.textContent = `${plural(list.length, 'progetto', 'progetti')}, ${C.hours(list.reduce((s, i) => s + i.x.all, 0))} in totale`;
    }
    draw();
    return [
      h('div', { className: 'head' }, h('h1', { className: 'grow' }, 'Progetti'),
        h('button', { className: 'btn', onclick: pickCSV }, 'Importa da Clockify'), h('button', { className: 'btn primary', onclick: () => projectDialog() }, 'Nuovo progetto')),
      !state.projects.length ? h('div', { className: 'panel empty' }, h('h2', {}, 'Ancora nessun progetto'),
        h('p', {}, 'Importa l’export dei progetti di Clockify, oppure trascina il file CSV in questa finestra.')) : [
        h('div', { className: 'head' },
          h('input', { type: 'search', className: 'field', style: { width: '260px' }, placeholder: 'Cerca', 'aria-label': 'Cerca un progetto', value: plist.q, oninput: (e) => { plist.q = e.target.value; draw(); } }),
          h('span', { className: 'grow' }, count),
          archived > 0 && seg([[false, 'Attivi'], [true, `Archiviati (${archived})`]], plist.archived, (v) => { plist.archived = v; render(); })),
        h('div', { className: 'panel' }, h('table', { id: 'projects' }, h('thead', {}, ths), body))]
    ].flat();
  }

  const seg = (opts, cur, onPick) => h('div', { className: 'seg' }, opts.map(([v, text]) =>
    h('button', { 'aria-pressed': String(v === cur), onclick: () => onPick(v) }, text)));

  function projectDialog(p) {
    const base = p || newProject('');
    let color = base.color;
    const title = p ? 'Modifica progetto' : 'Nuovo progetto';
    const name = h('input', { className: 'field', value: base.name, required: true });
    const client = h('input', { className: 'field', value: base.client });
    const est = h('input', { className: 'field', value: base.estimate ? String(+(base.estimate / 3600).toFixed(2)).replace('.', ',') : '', placeholder: 'Nessuna', inputMode: 'decimal' });
    const note = h('textarea', { className: 'field', value: base.note });
    const err = h('p', { className: 'error', hidden: true });
    const fail = (t) => { err.textContent = t; err.hidden = false; };
    const swatches = h('div', { className: 'colors', role: 'group', 'aria-label': 'Colore' });
    const paint = () => swatches.replaceChildren(...C.COLORS.map((c, i) => h('button', {
      type: 'button', 'aria-label': `Colore ${i + 1}`, 'aria-pressed': String(c === color), style: { background: c }, onclick: () => { color = c; paint(); }
    })));
    paint();
    dialog(title, (close) => h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const n = C.tidy(name.value), c = C.tidy(client.value), estimate = C.parseHours(est.value);
        if (!n) return fail('Scrivi il nome del progetto.');
        if (Number.isNaN(estimate)) return fail('La stima va scritta in ore, per esempio 40 oppure 12,5.');
        if (state.projects.some((x) => x.id !== base.id && C.keyOf(x.name, x.client) === C.keyOf(n, c))) return fail('Esiste già un progetto con questo nome e cliente.');
        commit(() => {
          const data = { name: n, client: c, estimate: estimate || null, note: note.value.trim(), color };
          if (p) Object.assign(project(p.id) || {}, data); else state.projects.push({ ...base, ...data });
        });
        close();
      }
    },
    h('h2', {}, title),
    h('div', { className: 'two' }, h('label', { className: 'lab' }, 'Nome', name), h('label', { className: 'lab' }, 'Cliente', client)),
    h('label', { className: 'lab' }, 'Stima in ore', est), swatches, h('label', { className: 'lab' }, 'Note', note),
    p && p.imported && h('p', { className: 'note' }, `${C.hours(p.imported.seconds)} importate da «${p.imported.source}» il ${new Date(p.imported.at).toLocaleDateString('it-IT')}.`),
    err,
    h('div', { className: 'foot' },
      p && h('button', { type: 'button', className: 'btn danger', onclick: () => askRemoveProject(p, close) }, 'Elimina'),
      p && h('button', { type: 'button', className: 'btn', onclick: () => { close(); commit(() => { project(p.id).archived = !p.archived; }, p.archived ? 'Progetto ripristinato' : 'Progetto archiviato'); } }, p.archived ? 'Ripristina' : 'Archivia'),
      h('span', { className: 'grow' }),
      h('button', { type: 'button', className: 'btn', onclick: close }, 'Annulla'),
      h('button', { className: 'btn primary' }, 'Salva'))));
  }

  function askRemoveProject(p, done) {
    const n = state.entries.filter((e) => e.projectId === p.id).length;
    confirmDelete('Eliminare questo progetto?', [
      label(p),
      n > 0 && `${plural(n, 'voce resterà', 'voci resteranno')} nel registro senza progetto.`,
      p.imported && `Le ore importate da Clockify (${C.hours(p.imported.seconds)}) andranno perse.`
    ], 'Elimina progetto', () => { done(); removeProject(p); });
  }

  function removeProject(p) {
    const n = state.entries.filter((e) => e.projectId === p.id).length;
    commit(() => {
      state.projects = state.projects.filter((x) => x.id !== p.id);
      for (const e of state.entries) if (e.projectId === p.id) e.projectId = null;
      if (state.timer && state.timer.projectId === p.id) state.timer.projectId = null;
    }, `«${p.name}» eliminato${n ? `; ${plural(n, 'voce resta', 'voci restano')} senza progetto` : ''}`);
  }

  /* ---------- Report ---------- */

  function rangeDates() {
    const d = today();
    switch (report.range) {
      case 'week': return [C.weekStart(d), C.addDays(C.weekStart(d), 6)];
      case 'month': { const [y, m] = d.split('-').map(Number); return [`${d.slice(0, 7)}-01`, C.dayKey(new Date(y, m, 0).getTime())]; }
      case 'year': return [`${d.slice(0, 4)}-01-01`, `${d.slice(0, 4)}-12-31`];
      case 'custom': return [report.from, report.to];
      default: {
        const starts = state.entries.map((e) => e.start), ends = state.entries.map((e) => e.end);
        return starts.length ? [C.dayKey(starts.reduce((a, b) => Math.min(a, b))), C.dayKey(ends.reduce((a, b) => Math.max(a, b)))] : [d, d];
      }
    }
  }

  function chart(byDay, from, to) {
    const { unit, bars: data } = C.buckets(byDay, from, to);
    const W = 920, H = 210, L = 40, B = 24, T = 10;
    const top = Math.max(...data.map((d) => d.seconds)) / 3600;
    const step = [0.25, 0.5, 1, 2, 3, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => top / s <= 4) || Math.ceil(top / 4);
    const max = Math.max(step, Math.ceil(top / step) * step);
    const y = (v) => T + (H - B - T) * (1 - v / max);
    const el = svg('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Ore nel tempo' });
    for (let v = 0; v <= max + 1e-9; v += step) {
      const t = svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' });
      t.textContent = `${v.toLocaleString('it-IT')} h`;
      el.append(svg('line', { class: 'grid', x1: L, x2: W, y1: y(v), y2: y(v) }), t);
    }
    const slot = (W - L) / data.length, w = Math.min(36, Math.max(2, slot - Math.max(2, slot * 0.25)));
    const every = Math.ceil(data.length / 14);
    const fmt = unit === 'month' ? { month: 'short', year: data.length > 12 ? '2-digit' : undefined } : unit === 'day' && data.length <= 7 ? { weekday: 'short', day: 'numeric' } : { day: 'numeric', month: 'short' };
    data.forEach((d, i) => {
      const x = L + slot * i + (slot - w) / 2, yy = y(d.seconds / 3600), base = y(0), r = Math.min(4, w / 2, base - yy);
      const g = svg('g', {}, svg('rect', { class: 'hit', x: L + slot * i, y: 0, width: slot, height: H }));
      if (d.seconds) g.append(svg('path', { class: 'bar', d: `M${x},${base}V${yy + r}q0,${-r} ${r},${-r}H${x + w - r}q${r},0 ${r},${r}V${base}Z` }));
      if (i % every === 0) {
        const t = svg('text', { x: x + w / 2, y: H - 6, 'text-anchor': 'middle' });
        t.textContent = fmtDay(d.key, fmt);
        g.append(t);
      }
      const when = unit === 'month' ? fmtDay(d.key, { month: 'long', year: 'numeric' }) : (unit === 'week' ? 'Settimana dal ' : '') + fmtDay(d.key, { day: 'numeric', month: 'long' });
      tip(g, `${when}\n${C.hours(d.seconds)}`);
      el.append(g);
    });
    return el;
  }

  function viewReport() {
    const importedTotal = state.projects.reduce((s, p) => s + (p.imported ? p.imported.seconds : 0), 0);
    if (!report.range) report.range = state.entries.length ? 'week' : 'all';
    const all = report.range === 'all';
    const out = h('div', { className: 'view' });
    const exportBtn = h('button', { className: 'btn', onclick: () => exportCSV(...rangeDates()) }, 'Esporta voci in CSV');
    const setRange = (r) => {
      if (r === 'custom') [report.from, report.to] = rangeDates();
      report.range = r;
      render();
    };
    // Si ridisegna solo il contenuto: il campo in cui si sta scrivendo deve restare al suo posto.
    const date = (key, text) => h('input', {
      type: 'date', max: MAX_DAY, className: 'field date', value: report[key], 'aria-label': text,
      onchange: (e) => {
        if (!validDay(e.target.value)) return;
        report[key] = e.target.value;
        if (report.from > report.to) {
          const other = key === 'from' ? 'to' : 'from';
          report[other] = e.target.value;
          inputs[other].value = e.target.value;
        }
        draw();
      }
    });
    const inputs = { from: date('from', 'Dal giorno'), to: date('to', 'Al giorno') };
    const draw = () => {
      exportBtn.disabled = !C.summarize(state.entries, ...rangeDates()).total;
      out.replaceChildren(...reportBody(all, importedTotal));
    };
    draw();
    return [
      h('div', { className: 'head' }, h('h1', { className: 'grow' }, 'Report'), exportBtn),
      h('div', { className: 'head' },
        seg([['week', 'Settimana'], ['month', 'Mese'], ['year', 'Anno'], ['all', 'Sempre'], ['custom', 'Periodo']], report.range, setRange),
        report.range === 'custom' && [inputs.from, h('span', { className: 'muted' }, '–'), inputs.to]),
      out
    ];
  }

  function reportBody(all, importedTotal) {
    const [from, to] = rangeDates();
    const sum = C.summarize(state.entries, from, to);
    const list = [...state.projects, null].map((p) => {
      const app = sum.byProject.get(p ? p.id : null) || 0, old = all && p && p.imported ? p.imported.seconds : 0;
      return { p, x: { app, old, all: app + old } };
    }).filter((i) => i.x.all > 0).sort((a, b) => b.x.all - a.x.all);
    const total = list.reduce((s, i) => s + i.x.all, 0);
    const max = Math.max(1, ...list.map((i) => i.x.all));
    return [
      h('div', { className: 'totals' }, h('div', {}, h('b', { className: 'num', id: 'report-total' }, C.hoursMinutes(total)),
        h('span', { className: 'muted' }, all ? 'in totale' : `dal ${fmtDay(from, { day: 'numeric', month: 'long' })} al ${fmtDay(to, { day: 'numeric', month: 'long', year: 'numeric' })}`))),
      importedTotal > 0 && h('p', { className: 'note' }, all
        ? `Comprende ${C.hours(importedTotal)} importate da Clockify. Il file riporta solo i totali, senza date: per questo non compaiono nel grafico nel tempo.`
        : `Le ${C.hours(importedTotal)} importate da Clockify non hanno una data: le trovi in «Sempre».`),
      sum.total > 0 && h('section', { className: 'panel pad' }, h('h2', {}, all && importedTotal ? 'Ore registrate in Tempo' : 'Ore nel tempo'), chart(sum.byDay, from, to)),
      list.length ? h('div', { className: 'panel' }, h('table', { id: 'report' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Progetto'), h('th', { className: 'barcell' }, all && importedTotal ? legend() : ''), h('th', { className: 'r' }, 'Ore'), h('th', { className: 'r' }, 'Quota'))),
        h('tbody', {}, list.map(({ p, x }) => h('tr', {},
          h('td', {}, h('div', { className: 'row' }, dot(p), label(p))), h('td', { className: 'barcell' }, bars(x, max, label(p))),
          h('td', { className: 'r num' }, C.hours(x.all)),
          h('td', { className: 'r num muted' }, (x.all / total).toLocaleString('it-IT', { style: 'percent', maximumFractionDigits: 1 })))))))
        : h('div', { className: 'panel empty' }, h('h2', {}, 'Nessuna ora in questo periodo'), h('p', {}, 'Scegli un altro periodo, oppure registra una voce con il cronometro.'))
    ].filter(Boolean);
  }

  function exportCSV(from, to) {
    const rows = state.entries.filter((e) => C.summarize([e], from, to).total > 0).sort((a, b) => a.start - b.start).map((e) => {
      const p = project(e.projectId);
      return [p ? p.name : '', p ? p.client : '', e.desc, C.dayKey(e.start), C.timeKey(e.start), C.dayKey(e.end), C.timeKey(e.end), ((e.end - e.start) / 36e5).toFixed(2)];
    });
    download(`tempo-${from}-${to}.csv`, C.toCSV([['Progetto', 'Cliente', 'Descrizione', 'Data inizio', 'Ora inizio', 'Data fine', 'Ora fine', 'Durata (h)'], ...rows]), 'text/csv');
  }

  /* ---------- Importazione e backup ---------- */

  const pickCSV = () => $('#csv-file').click();
  const backup = () => download(`tempo-backup-${today()}.json`, JSON.stringify(state, null, 2), 'application/json');
  const problem = (title, text) => dialog(title, (close) => h('form', { onsubmit: (e) => { e.preventDefault(); close(); } },
    h('h2', {}, title), h('p', {}, text), h('div', { className: 'foot' }, h('span', { className: 'grow' }), h('button', { className: 'btn primary' }, 'Chiudi'))));

  async function importFile(file) {
    let data;
    try { data = C.readClockify(await file.text()); } catch (err) { return problem('Importazione non riuscita', err.message); }
    if (!data.projects.length) return problem('Importazione non riuscita', 'Il file non contiene progetti leggibili.');
    const items = data.projects.map((it) => ({ it, match: C.findMatch(state, it.key), on: true })).sort((a, b) => b.it.seconds - a.it.seconds);
    const merged = items.filter((i) => i.it.rows > 1);
    const info = h('p', { id: 'import-summary', className: 'num' });
    const go = h('button', { className: 'btn primary', id: 'import-go' });
    const draw = () => {
      const on = items.filter((i) => i.on), upd = on.filter((i) => i.match).length;
      info.textContent = `${plural(data.rows, 'riga letta', 'righe lette')}. Selezionati ${plural(on.length, 'progetto', 'progetti')} per ${C.hours(on.reduce((s, i) => s + i.it.seconds, 0))}: ${on.length - upd} da creare, ${upd} da aggiornare.`;
      go.textContent = `Importa ${plural(on.length, 'progetto', 'progetti')}`;
      go.disabled = !on.length;
    };
    draw();
    dialog('Importa da Clockify', (close) => h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const on = items.filter((i) => i.on).map((i) => i.it);
        view = 'projects';
        commit(() => C.applyImport(state, on, file.name, Date.now()), `${plural(on.length, 'progetto importato', 'progetti importati')}`);
        close();
      }
    },
    h('h2', {}, `Importa «${file.name}»`), info,
    merged.length > 0 && h('p', { className: 'note' }, `Righe ripetute unite in un solo progetto, sommando le ore: ${merged.map((i) => `${i.it.name} (${i.it.rows} righe)`).join(', ')}.`),
    items.some((i) => i.match) && h('p', { className: 'note' }, 'Nei progetti già presenti le ore importate in precedenza vengono sostituite. Le voci registrate in Tempo non cambiano.'),
    data.skipped.length > 0 && h('p', { className: 'error' }, `${plural(data.skipped.length, 'riga ignorata', 'righe ignorate')}: ${data.skipped.slice(0, 5).map((s) => `riga ${s.row}, ${s.why}`).join('; ')}${data.skipped.length > 5 ? '…' : '.'}`),
    h('div', { className: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Progetto'), h('th', {}, ''), h('th', { className: 'r' }, 'Ore'))),
      h('tbody', {}, items.map((i) => h('tr', {},
        h('td', {}, h('label', { className: 'row' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { i.on = e.target.checked; draw(); } }), label(i.it))),
        h('td', { className: 'muted' }, i.match ? `aggiorna${i.match.name !== i.it.name ? ` «${i.match.name}»` : ''}` : 'nuovo'),
        h('td', { className: 'r num' }, C.hours(i.it.seconds))))))),
    h('div', { className: 'foot' }, h('span', { className: 'grow' }), h('button', { type: 'button', className: 'btn', onclick: close }, 'Annulla'), go)), 'wide');
  }

  async function restoreFile(file) {
    let next;
    try { next = C.parseState(await file.text()); } catch (err) {
      return problem('Ripristino non riuscito', err instanceof SyntaxError ? 'Il file non è un backup di Tempo.' : err.message);
    }
    dialog('Ripristina backup', (close) => h('form', {
      onsubmit: (e) => { e.preventDefault(); commit(() => { state = next; }, 'Backup ripristinato'); close(); }
    }, h('h2', {}, 'Ripristina backup'),
    h('p', {}, `Il backup contiene ${plural(next.projects.length, 'progetto', 'progetti')} e ${plural(next.entries.length, 'voce', 'voci')}. Sostituirà i dati attuali: ${plural(state.projects.length, 'progetto', 'progetti')} e ${plural(state.entries.length, 'voce', 'voci')}.`),
    h('div', { className: 'foot' }, h('span', { className: 'grow' }), h('button', { type: 'button', className: 'btn', onclick: close }, 'Annulla'), h('button', { className: 'btn primary' }, 'Sostituisci i dati'))));
  }

  /* ---------- Aggiornamenti ---------- */

  const appVersion = await window.updates.version();
  // Preferenze di questo computer: restano fuori dai dati e dai backup.
  const autoUpdate = () => localStorage.getItem('aggiornamenti') !== 'no';
  let onProgress = () => {};
  window.updates.onProgress((done, total) => onProgress(done, total));

  async function checkUpdates(manual) {
    if (!manual && !autoUpdate()) return;
    const r = await window.updates.check();
    if (r.status === 'available') {
      if (!manual && localStorage.getItem('versione-saltata') === r.version) return;
      // Mai sopra un'altra finestra di dialogo: si riprova poco dopo.
      if ($('dialog[open]')) { if (!manual) setTimeout(checkUpdates, 60e3); return; }
      updateDialog(r);
    } else if (manual) {
      toast(r.status === 'none' ? `Hai già l’ultima versione (${appVersion}).` : `Controllo non riuscito. ${r.message}`);
    }
  }

  function updateDialog(r) {
    const mb = (n) => `${(n / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 0 })} MB`;
    let busy = false;
    const d = dialog('Aggiornamento disponibile', (close) => {
      const form = h('form', { onsubmit: (e) => { e.preventDefault(); install(); } });
      const foot = (...kids) => h('div', { className: 'foot' }, kids);
      const title = h('h2', {}, `Tempo ${r.version} è disponibile`);
      const button = (text, onclick) => h('button', { type: 'button', className: 'btn', onclick }, text);
      form.append(title,
        h('p', { className: 'muted' }, `Hai la versione ${appVersion}. Pubblicata il ${new Date(r.date).toLocaleDateString('it-IT')}, ${mb(r.size)}.`),
        r.notes.trim() ? h('div', { className: 'note wrap notes' }, r.notes.trim()) : '',
        h('p', {}, 'Tempo si chiuderà e si riaprirà da solo. I dati e il cronometro in corso non cambiano.'),
        foot(button('Salta questa versione', () => { localStorage.setItem('versione-saltata', r.version); close(); }),
          h('span', { className: 'grow' }), button('Più tardi', close), h('button', { className: 'btn primary' }, 'Installa ora')));

      async function install() {
        busy = true;
        const bar = h('progress', { max: 1, value: 0, 'aria-label': 'Scaricamento' });
        const text = h('p', { className: 'muted num' }, 'Scaricamento…');
        onProgress = (done, total) => {
          bar.value = done / total;
          text.textContent = done < total ? `${mb(done)} di ${mb(total)}` : 'Verifica del file…';
        };
        form.replaceChildren(title, bar, text, foot(h('span', { className: 'grow' }), button('Annulla', close)));
        const res = await window.updates.install();
        busy = false;
        if (res.ok) { text.textContent = 'Riavvio…'; return; }
        if (res.cancelled) return;
        form.replaceChildren(h('h2', {}, 'Aggiornamento non riuscito'), h('p', { className: 'wrap' }, res.message),
          foot(button('Apri la release su GitHub', () => window.updates.openPage()), h('span', { className: 'grow' }), button('Chiudi', close)));
      }
      return form;
    });
    d.addEventListener('close', () => { if (busy) window.updates.cancel(); });
  }

  function viewData() {
    const block = (title, text, ...btns) => h('section', { className: 'panel pad', style: { display: 'grid', gap: '10px' } },
      h('h2', {}, title), h('p', { className: 'muted', style: { maxWidth: '68ch' } }, text), h('div', { className: 'row' }, btns));
    return [
      h('h1', {}, 'Dati'),
      block('Importa da Clockify', 'Usa l’export dei progetti in CSV. Le righe con lo stesso nome e cliente diventano un solo progetto. Puoi reimportare un file aggiornato: le ore importate vengono sostituite, non sommate.',
        h('button', { className: 'btn primary', onclick: pickCSV }, 'Scegli il file CSV')),
      block('Backup', 'Un file JSON con progetti, voci e cronometro. Ripristinarlo sostituisce tutti i dati attuali.',
        h('button', { className: 'btn', onclick: backup }, 'Salva backup'), h('button', { className: 'btn', onclick: () => $('#json-file').click() }, 'Ripristina backup')),
      block('Dove sono i dati', 'Tutto resta su questo computer, in un solo file. Nessun account: l’app si collega a Internet solo per cercare e scaricare gli aggiornamenti.',
        h('button', { className: 'btn', onclick: () => window.disk.showFolder() }, 'Apri la cartella dei dati')),
      block('Aggiornamenti', `Hai la versione ${appVersion}. Le nuove versioni vengono cercate su GitHub e installate solo se lo confermi.`,
        h('button', { className: 'btn', onclick: () => checkUpdates(true) }, 'Controlla ora'),
        h('label', { className: 'row' }, h('input', { type: 'checkbox', id: 'auto-update', checked: autoUpdate(), onchange: (e) => localStorage.setItem('aggiornamenti', e.target.checked ? 'si' : 'no') }), 'Controlla da solo'))
    ];
  }

  for (const [id, fn] of [['#csv-file', importFile], ['#json-file', restoreFile]]) {
    $(id).addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) fn(f); });
  }
  const hasFiles = (e) => canSave && !$('dialog[open]') && e.dataTransfer?.types.includes('Files');
  window.addEventListener('dragover', (e) => { e.preventDefault(); $('#drop').hidden = !hasFiles(e); });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('#drop').hidden = true; });
  window.addEventListener('drop', (e) => { e.preventDefault(); $('#drop').hidden = true; if (hasFiles(e) && e.dataTransfer.files[0]) importFile(e.dataTransfer.files[0]); });

  /* ---------- Disegno ---------- */

  const views = { log: ['Registro', viewLog], projects: ['Progetti', viewProjects], report: ['Report', viewReport], data: ['Dati', viewData] };
  function go(v) { view = v; render(); $('#main').scrollTop = 0; }
  function render() {
    $('#tip').hidden = true;
    $('#nav').replaceChildren(...Object.entries(views).map(([k, [text]]) => h('button', { 'aria-current': k === view ? 'page' : null, onclick: () => go(k) }, text)));
    const top = $('#main').scrollTop;
    $('#main').replaceChildren(h('div', { className: 'view' }, views[view][1]().flat()));
    $('#main').scrollTop = top;
    renderTimer();
  }

  // Dalla barra dei menu. Funziona anche con una finestra di dialogo aperta, che resta com'è.
  window.trayCommand = (name) => {
    if (!canSave) return;
    const last = C.lastEntry(state);
    if (name === 'stop' && state.timer) stopTimer();
    if (name === 'resume' && !state.timer && last) commit(() => C.startTimer(state, last, Date.now()));
  };

  window.menuCommand = (name) => {
    if (!canSave || $('dialog[open]')) return;
    if (name.startsWith('view:')) return go(name.slice(5));
    ({ toggle: toggleTimer, 'new-entry': () => entryDialog(), import: pickCSV, backup })[name]?.();
  };

  /* ---------- Avvio ---------- */

  const loaded = await window.disk.read();
  if (loaded.status === 'error') {
    // Non si parte da vuoto: il primo salvataggio cancellerebbe i dati esistenti.
    $('#timer').hidden = true;
    $('#main').replaceChildren(h('div', { className: 'panel empty' }, h('h2', {}, 'Impossibile leggere i dati'),
      h('p', {}, `${loaded.message} Il file non è stato modificato.`), h('button', { className: 'btn', onclick: () => window.disk.showFolder() }, 'Apri la cartella dei dati')));
    return;
  }
  if (loaded.status === 'ok') state = loaded.state;
  canSave = true;
  render();
  if (loaded.status === 'corrupt') alertBar(`Il file dei dati era danneggiato. Ne è stata conservata una copia in ${loaded.kept}. Puoi ripristinare un backup da Dati.`);
  setTimeout(checkUpdates, 1500);
  setInterval(checkUpdates, 6 * 3600e3); // l'app resta aperta nella barra dei menu anche per giorni
})();
