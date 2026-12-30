// What opens over the page: Settings and its pages, the first screen and Open,
// New paper, Help, and the small parts they are made of.  The questions (ask,
// sure, askLine), History and Paper details are in app.js.  Loaded after
// frame.js and before the features, which use:
//
//   settingsPage({ id, title, icon, draw(el) })  a page of Settings; draw is called each time it is shown
//   settingsRow({ page, label, id, text, run })  a line with a button on a page
//   setLine(label, control, why)                 a line of a page, with any control
//   pickOne({ label, choices, value, run })      two to four answers side by side
//   switchBtn(text, on, run)                     on or off
//   emptyState(title, text, [button, run])       what an empty or failed place says
//   askedStrip(key, text, actions)              the strip, as the answer to a key or a button
'use strict';

const DLG_ICONS = {
  voice: '<path d="M2.5 6.2v3.6h2.4L8.2 12.6V3.4L4.9 6.2zM10.7 5.6a3.4 3.4 0 0 1 0 4.8M12.6 3.8a6 6 0 0 1 0 8.4"/>',
  chat: '<path d="M2 3h12v8H7l-3 3v-3H2z"/>',
  look: '<path d="M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.9"/>',
  writing: '<path d="M10.9 2.6l2.5 2.5L5.6 12.9l-3.2.7.7-3.2zM9.2 4.3l2.5 2.5"/>',
  keys: '<rect x="1.5" y="4" width="13" height="8.5" rx="1.5"/><path d="M4 6.7h.01M6.7 6.7h.01M9.3 6.7h.01M12 6.7h.01M5 9.8h6"/>',
  people: '<circle cx="6" cy="5.2" r="2.3"/><path d="M1.8 13c.3-2.5 2-3.9 4.2-3.9s3.9 1.4 4.2 3.9M10.6 3.1a2.2 2.2 0 0 1 0 4.2M11.8 9.4c1.4.5 2.2 1.7 2.4 3.6"/>',
  paper: '<path d="M4 1.8h5.2l3 3v9.4H4zM9 1.8V5h3.2M6 8h4M6 10.6h4"/>',
  new: '<path d="M8.8 1.8H4v12.4h8.2V8M8 5.8h4.8M10.4 3.4v4.8"/>',
  folder: '<path d="M1.75 4.25a1 1 0 0 1 1-1h3.2l1.5 1.5h5.8a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z"/>',
  review: '<path d="M7 14.2H4V1.8h5.2l3 3v1.4M9 1.8V5h3.2M6 7.6h2.6"/><circle cx="10.6" cy="10.6" r="2.4"/><path d="M12.4 12.4l1.8 1.8"/>',
};
const lineSvg = (name) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${DLG_ICONS[name] || name || ''}</g></svg>`;
for (const e of document.querySelectorAll('[data-ic]')) e.innerHTML = lineSvg(e.dataset.ic);

const homely = (path) => (path || '').replace(/^\/(?:home|Users)\/[^/]+(?=\/|$)/, '~');
const postJson = (url, body = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify(body) }).catch(() => null);

// ---------------------------------------------------------- the small parts

function emptyState(title, text, act = null) {
  const d = el('div', 'emptystate');
  d.append(el('b', '', title));
  if (text) d.append(el('p', '', text));
  if (act) { const b = el('button', act[2] || 'primary', act[0]); b.onclick = act[1]; d.append(b); }
  return d;
}

// The strip (static/features/strip.js) as the answer to a key or a button: when
// a message of more weight holds the place, it is said in passing instead.
function askedStrip(key, text, actions) {
  strip(key, text, actions, { rank: 2 });
  if (STRIPS.shown === key) return;
  STRIPS.all.delete(key);
  toast(text, 'error');
}
document.addEventListener('build-state', (e) => { if (e.detail.state === 'running') unstrip('nopdf'); });
let SERVER_MISSED = 0;     // answers in a row that did not come (poll in app.js)
function serverGone() {
  strip('server', 'The program does not answer. Your edits are kept in this window: start it again, then save.', [], { kind: 'critical' });
}
function serverBack() { SERVER_MISSED = 0; unstrip('server'); }
// Answers side by side, one of them chosen: [value, text, title].  The arrows
// go through them; .set(value) shows another answer without running anything.
function pickOne({ label, choices, value, run }) {
  const g = el('span', 'segs');
  g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', label);
  const all = choices.map(([v, text, title]) => {
    const b = el('button', '', text);
    b.type = 'button'; b.setAttribute('role', 'radio'); b.dataset.v = v;
    if (title) b.title = title;
    b.onclick = () => { if (b.getAttribute('aria-checked') !== 'true') { g.set(v); run(v); } };
    return b;
  });
  g.set = (v) => { for (const b of all) { const on = b.dataset.v === String(v); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; } if (!all.some((b) => b.tabIndex === 0)) all[0].tabIndex = 0; };
  g.onkeydown = (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], i = all.indexOf(document.activeElement);
    if (!d || i < 0) return;
    e.preventDefault(); e.stopPropagation();
    const b = all[(i + d + all.length) % all.length];
    b.focus(); b.click();
  };
  g.append(...all);
  g.set(value);
  return g;
}
function switchBtn(text, on, run) {
  const b = el('button', 'switch', text);
  b.type = 'button'; b.dataset.stay = '';
  b.setAttribute('aria-pressed', String(!!on));
  b.onclick = () => { const now = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(now)); run(now); };
  return b;
}
function setLine(label, control, why = '') {
  const row = el('div', 'set'), v = el('span', 'v');
  v.append(...[].concat(control));
  if (why) v.append(el('span', 'why', why));
  row.append(el('span', 'k', label), v);
  return row;
}
// the filled part of a slider
function fillSlider(r) { r.style.setProperty('--at', (100 * (r.value - r.min) / (r.max - r.min)) + '%'); }

// ----------------------------------------------------------------- Settings

const PAGES = { at: 'voice', order: ['voice', 'chat', 'look', 'writing', 'keys', 'people', 'paper'] };
function settingsPage({ id, title, icon, draw }) {
  let s = document.querySelector(`#settings-body [data-page="${id}"]`);
  if (!s) { s = el('section', ''); s.dataset.page = id; s.hidden = true; $('#settings-body').append(s); }
  if (title) s.dataset.title = title;
  if (icon) DLG_ICONS[id] = icon;
  if (draw) s.draw = draw;
  return s;
}
function openSettings(page = PAGES.at) {
  const all = [...document.querySelectorAll('#settings-body > section')].sort((a, b) => PAGES.order.indexOf(a.dataset.page) - PAGES.order.indexOf(b.dataset.page));
  if (!all.some((s) => s.dataset.page === page)) page = 'voice';
  if (PAGES.at !== page && RECORDING) finishRecording();
  PAGES.at = page;
  for (const b of [...$('#settings-nav').querySelectorAll('button')]) b.remove();
  for (const s of all) {
    const on = s.dataset.page === page, b = el('button', '');
    b.innerHTML = lineSvg(s.dataset.page); b.append(s.dataset.title);
    b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    b.onclick = () => { openSettings(s.dataset.page); $('#settings-nav [aria-selected="true"]').focus(); };
    $('#settings-nav').append(b);
    if (!s.querySelector(':scope > h4')) s.prepend(el('h4', '', s.dataset.title));
    s.hidden = !on;
    if (on && s.draw) s.draw(s);
  }
  for (const r of $('#settings').querySelectorAll('input[type=range]')) fillSlider(r);
  closePopovers();
  $('#settings-body').scrollTop = 0;
  const was = $('#settings').hidden;
  $('#settings').hidden = false;
  if (was) (page === 'keys' ? $('#keys-q') : $('#settings-nav [aria-selected="true"]')).focus({ preventScroll: true });
}
function closeSettings() {
  if (RECORDING) finishRecording();
  $('#settings').hidden = true;
  for (const s of document.querySelectorAll('#settings-body > section')) s.hidden = true;
}
function settingsRow({ page, label, id, text, run }) {
  const b = el('button', '', text), row = setLine(label, b);
  b.id = id; b.onclick = run;
  settingsPage({ id: page }).append(row);
  return b;
}
$('#settingsbtn').onclick = () => openSettings();
$('#settings-nav').addEventListener('keydown', (e) => {
  const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const all = [...$('#settings-nav').querySelectorAll('button')], i = all.indexOf(document.activeElement);
  const b = all[(i + d + all.length) % all.length];
  if (b) b.click();
});
$('#settings').addEventListener('input', (e) => { if (e.target.type === 'range') fillSlider(e.target); });
{ const x = xButton('Close Settings', closeSettings, 'Close (Esc)'); x.classList.add('corner'); $('#settings').append(x); }
// a click beside the sheet closes it: everything on it is kept as it is set
document.addEventListener('mousedown', (e) => { if (!$('#settings').hidden && e.target === document.documentElement || (e.target === document.body && !$('#settings').hidden)) closeSettings(); });

// Look
{
  const t = pickOne({ label: 'Colours', choices: [['auto', 'As the system'], ['light', 'Light'], ['dark', 'Dark']], value: themeNow(), run: setTheme });
  $('#theme').append(t);
  document.addEventListener('theme', () => t.set(themeNow()));
}

// Writing: what typing does.  The features that change what is typed add to it.
const WRITING = { list: [] };        // { text, get(), set(on) }: switches of "While you type"
function writingSwitch(w) { WRITING.list.push(w); }
settingsPage({ id: 'writing', draw(page) {
  for (const x of page.querySelectorAll('.own')) x.remove();
  const stack = page.querySelector('.stack');
  for (const w of WRITING.list) { const b = switchBtn(w.text, w.get(), w.set); b.classList.add('own'); if (w.why) b.title = w.why; stack.prepend(b); }
  const own = (row) => { row.classList.add('own'); page.append(row); };
  if (DOC && typeof tidyChoice === 'function') {
    own(setLine('When you save', pickOne({ label: 'Tidy the LaTeX when you save', value: tidyChoice(), run: (v) => setTidying(v),
      choices: [['ask', 'Ask me'], ['always', 'Tidy'], ['never', 'As typed']] }), 'Tidying puts a tie before \\cite and \\ref and one space in place of several, only in text you wrote. For this paper.'));
  }
  if (DOC) {
    const s = el('select');
    s.setAttribute('aria-label', 'Language of the spelling check');
    for (const [v, t] of [['en-GB', 'English (British)'], ['en-US', 'English (American)'], ['fr', 'French'], ['de', 'German'], ['es', 'Spanish'], ['pt-PT', 'Portuguese'], ['it', 'Italian']]) s.append(new Option(t, v));
    const now = (DOC.config && DOC.config.spell_lang) || 'en-GB';
    if (![...s.options].some((o) => o.value === now)) s.append(new Option(now, now));
    s.value = now;
    s.onchange = async () => {
      const r = await postJson('/api/paper-config', { spell_lang: s.value });
      if (!r || !r.ok) { toast('The language was not kept', 'error'); s.value = $('#doc').lang; return; }
      DOC.config = { ...DOC.config, spell_lang: s.value }; $('#doc').lang = s.value;
    };
    own(setLine('Spelling', s, 'Words it does not know are underlined. For this paper.'));
  }
} });

// Keys: the list is drawn by drawKeys() in app.js
settingsPage({ id: 'keys', draw() { $('#keys-q').value = ''; KEYS_DRAFT = JSON.parse(JSON.stringify(USER_KEYS)); drawKeys(); } });

// This paper: where it is, and the doors to what belongs to it alone
{
  const page = settingsPage({ id: 'paper' }), about = el('div', 'paperlines');
  page.prepend(about);
  page.draw = () => {
    about.textContent = '';
    for (const row of page.querySelectorAll(':scope > .set')) row.hidden = !DOC;
    if (!DOC) { about.append(emptyState('No paper is open.', 'Its settings stand here once one is.')); return; }
    const go = (text, run, title) => { const b = el('button', '', text); b.title = title || ''; b.onclick = () => { closeSettings(); run(); }; return b; };
    const file = el('span', 'path', homely(DOC.path || DOC.main)); file.title = DOC.path || DOC.main;
    const cls = classLine();
    about.append(setLine('Main file', file),
      setLine('Document class', [el('code', '', cls ? cls[2] : 'not found'), ...(cls && cls[3] !== DOC.main ? [el('span', 'path', 'in ' + cls[3])] : []), go('Convert to another venue…', openPaper, 'Paper details: what a conversion writes, and the conversion')]),
      setLine('PDF', [go('Build it now', () => requestBuild(false), 'Run LaTeX'), go('Build from scratch', () => requestBuild(true), 'Without the files LaTeX left the last time')]));
  };
}

// --------------------------------------------- before another paper is opened

async function leaveEdits() {
  if (!DOC || !editedFiles().length) return true;
  const { choice } = await ask({ title: 'Save your edits first?', text: `${editedFiles().join(', ')} ${editedFiles().length === 1 ? 'has' : 'have'} edits that are not saved.`,
    buttons: ['Save and go on', 'Go on without them', 'Stay here'] });
  if (choice === 'Go on without them') return true;
  if (choice !== 'Save and go on') return false;
  await save();
  return !editedFiles().length;
}

// ----------------------------------------------- the first screen, and Open
//
// One list and three doors: a new paper, a folder, a PDF to review.  Over a
// paper it is a dialog; when the program starts without one it is the page.
let OPEN_PROJECT = null;
const OPEN = { asked: 0 };
const agoText = (t) => { const d = Date.now() / 1000 - t; return !t ? '' : d < 3600 ? Math.max(1, Math.round(d / 60)) + ' min ago' : d < 86400 ? Math.round(d / 3600) + ' h ago' : d < 172800 ? 'yesterday' : d < 86400 * 30 ? Math.round(d / 86400) + ' days ago' : new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
const dayName = (d) => { const n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return n === 0 ? 'Today' : n === 1 ? 'Yesterday' : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }); };
function showStart() {
  document.body.classList.toggle('no-paper', !DOC);
  document.body.classList.add('starting');
  if (!DOC) document.title = 'Crypto Paper Reviewer';
  return chooseProjectDirectory(true);
}
async function chooseProjectDirectory(start = false) {
  // (its key on the first screen, which is this list already: the folder is asked for)
  if (!start && !DOC && !$('#openbox').hidden && $('#openbox').classList.contains('start')) { if (!OPEN.busy && !$('#open-system').disabled) $('#open-system').click(); return; }
  $('#openbox').classList.toggle('start', start || !DOC);
  $('#openbox').hidden = false;
  $('#open-mainrow').hidden = true;
  $('#open-typed').hidden = true;
  // the list of the last time is of another moment: its numbers and its
  // Delete would act on other papers than those that come
  $('#open-recent').textContent = '';
  // the first paper that is not open already: Enter goes to the one before
  // this (on the first screen, the last paper, which is loaded behind it)
  await showRecent($('#openbox').classList.contains('start') ? 0 : 1);
}
function closeOpen() {
  if (!DOC) return;                      // nothing is behind it
  OPEN_PROJECT = null;
  $('#openbox').hidden = true;
}
new MutationObserver(() => { if ($('#openbox').hidden) document.body.classList.remove('starting'); }).observe($('#openbox'), { attributes: true, attributeFilter: ['hidden'] });
// The recent papers, with the focus on the one at index `at`.  Each one but
// the paper open now has a × that takes it off the list (Delete does the same
// on the focused one); its files stay where they are.
async function showRecent(at) {
  const asked = ++OPEN.asked;
  let recent = await fetch('/api/recent', { headers: { 'X-Token': TOKEN } }).then((r) => r.json()).catch(() => []);
  if (asked !== OPEN.asked) return;       // asked again since
  if (!Array.isArray(recent)) recent = [];
  const list = $('#open-recent'), start = $('#openbox').classList.contains('start');
  list.textContent = '';
  for (const [i, p] of recent.entries()) {
    const row = el('div', 'open-row');
    row.setAttribute('role', 'listitem');
    const b = el('button', 'open-paper' + (p.current && !start ? ' current' : ''));
    const name = p.title || (p.pdf ? p.pdf : p.path).split('/').pop();
    b.append(el('span', 'open-paper-no', i < 9 ? String(i + 1) : ''), el('span', 'open-paper-title', name), el('span', 'open-paper-where', '\u200e' + (p.pdf ? 'Review of ' : '') + homely(p.pdf || p.path + '/' + p.main)),
      el('span', 'open-paper-when', p.current && !start ? 'open now' : agoText(p.t)));
    b.title = `${name}\n${p.pdf || p.path + '/' + p.main}`;
    b.onclick = () => { if (p.current) { $('#openbox').hidden = true; return; } openProject(p.path, p.main); };
    row.append(b);
    if (p.current && !start) row.append(el('span', 'open-forget-none'));
    else {
      const x = xButton('Take ' + name + ' off the recent papers', () => forgetRecent(p, i), 'Take it off this list (Delete). Its files stay.');
      x.classList.add('open-forget');
      x.tabIndex = -1;
      row.append(x);
    }
    list.append(row);
  }
  $('#open-recent-wrap').hidden = $('#open-hint').hidden = !recent.length;
  $('#openbox').classList.toggle('none-yet', !recent.length);
  const papers = list.querySelectorAll('.open-paper');
  const focus = papers[Math.min(at, papers.length - 1)] || $('#open-new');
  if (focus) focus.focus({ preventScroll: true });
}
async function forgetRecent(p, i) {
  const r = await postJson('/api/recent/forget', { path: p.path, main: p.main });
  if (!r || !r.ok) {
    const err = r ? (await r.json().catch(() => ({}))).error : '';
    toast('Could not take it off the list' + (err ? ': ' + err : ''), 'error');
    return;
  }
  await showRecent(i);
}
$('#open-recent').addEventListener('keydown', (e) => {
  const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!d) return;
  const all = [...document.querySelectorAll('#open-recent .open-paper')], i = all.indexOf(document.activeElement);
  if (i < 0 || !all[i + d]) return;
  e.preventDefault(); all[i + d].focus();
});
// The documents of a folder: one opens at once, several are offered, by title
// and file name, the one opened last (or the likeliest) first
const DOC_KINDS = { slides: 'slides', letter: 'a letter', copy: 'a converted copy' };
function documentWords(d) {
  const name = el('span', 'doc-file', [d.main, DOC_KINDS[d.kind] || d.class].filter(Boolean).join(', '));
  return d.title ? [el('b', 'doc-title', d.title), name] : [name];
}
function offerMains(dir, docs) {
  docs = docs.map((d) => (typeof d === 'string' ? { main: d } : d));
  const mains = docs.map((d) => d.main), select = $('#open-main');
  select.textContent = '';
  for (const m of mains) select.append(new Option(m, m));
  OPEN_PROJECT = { path: dir, mains };
  if (mains.length === 1) { openSelectedProject(); return; }
  const row = $('#open-mains');
  row.textContent = '';
  for (const d of docs) {
    const b = el('button', 'doc-choice');
    b.append(...documentWords(d));
    b.title = 'Open ' + dir + '/' + d.main;
    // (behind the question of the start one of them is open already)
    b.onclick = () => { if (DOC && $('#openbox').classList.contains('choosing') && DOC.main === d.main) { closeOpen(); return; } select.value = d.main; openSelectedProject(); };
    row.append(b);
  }
  $('#open-mainsay').textContent = `${dir.split('/').pop()} has ${mains.length} documents. Which one?`;
  $('#open-mainrow').hidden = false;
  row.querySelector('button').focus();
}
$('#open-mains').addEventListener('keydown', (e) => {
  const to = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[e.key], next = to && document.activeElement[to];
  if (to) e.preventDefault();
  if (next) next.focus();
});
// Started with a folder that has several documents: the question alone, over
// the first of them, which is open; Esc stays there.
function chooseDocument() {
  const docs = (DOC.documents || []).filter((d) => !d.main.includes('/'));
  if (docs.length < 2) return;
  $('#openbox').classList.remove('start');
  $('#openbox').classList.add('choosing');
  $('#openbox').hidden = false;
  offerMains(DOC.path.slice(0, -DOC.main.length - 1), docs);
}
new MutationObserver(() => { if ($('#openbox').hidden) $('#openbox').classList.remove('choosing'); }).observe($('#openbox'), { attributes: true, attributeFilter: ['hidden'] });
// The documents of the folder of the open paper, with the open one
function documentsHere() {
  const docs = DOC.documents || [];
  return docs.some((d) => d.main === DOC.main) || !docs.length ? docs : [{ main: DOC.main, title: '', kind: '', class: paperClass() }, ...docs];
}
// the file that is open, beside the title, with a menu to the others
function showDocuments() {
  const docs = documentsHere(), b = $('#docsbtn'), menu = $('#docsmenu');
  b.hidden = docs.length < 2;
  if (!menu.hidden) closePopovers();
  menu.replaceChildren(...docs.map((d) => {
    const x = el('button', 'doc-choice'), here = d.main === DOC.main;
    x.append(...documentWords(d));
    x.setAttribute('role', 'menuitemradio'); x.setAttribute('aria-checked', String(here));
    if (here) x.append(el('span', 'doc-here', 'open now'));
    x.title = here ? '' : 'Go to ' + d.main;
    x.disabled = here;
    x.onclick = () => openCopy(d.main);
    return x;
  }));
  b.firstElementChild.textContent = DOC.main.split('/').pop();
  b.title = `${DOC.main} is open. This folder has ${docs.length} documents: go to another`;
  b.setAttribute('aria-label', `Document ${DOC.main}, one of ${docs.length}`);
}
async function openProject(path, main) {
  OPEN_PROJECT = { path, mains: [main] };
  const select = $('#open-main');
  select.textContent = '';
  select.append(new Option(main, main));
  await openSelectedProject();
}
ACTION_DEFS.push(['document', 'Go to another document of this folder', 'global', [], () => {
  if (!DOC || documentsHere().length < 2) { toast('This folder has one document. Open… goes to another paper'); return; }
  if ($('#docsbtn').getClientRects().length) openPopover($('#docsmenu')); else { revealControl($('#mainsel')); $('#mainsel').focus(); }
}]);
ALIASES.document = 'main file switch slides letter copy';
// the system's folder dialog: { path, mains }, null when it was closed, and
// false when this computer has none
async function pickDirectory(title) {
  const r = await postJson('/api/pick-directory', { title });
  if (!r || (!r.ok && r.status !== 204)) return false;
  return r.status === 204 ? null : r.json();
}
const NO_MAIN = 'has no main LaTeX file, one with \\documentclass and \\begin{document}.';
$('#open-system').onclick = async () => {
  const b = $('#open-system');
  b.disabled = true;
  const picked = await pickDirectory('Open a paper folder');
  b.disabled = false;
  if (picked === false) { $('#open-typed').hidden = false; $('#open-folder').focus(); return; }
  if (!picked) { b.focus(); return; }
  if (!picked.mains.length) { toast(`${picked.path.split('/').pop()} ${NO_MAIN}`, 'error'); b.focus(); return; }
  offerMains(picked.path, picked.documents || picked.mains);
};
$('#open-folder-go').onclick = async () => {
  const typed = $('#open-folder').value.trim(), say = $('#open-folder-say');
  if (!typed) { $('#open-folder').focus(); return; }
  const d = await fetch('/api/browse?path=' + encodeURIComponent(typed), { headers: { 'X-Token': TOKEN } }).then((r) => r.json()).catch(() => null);
  const same = d && d.path && homely(d.path).replace(/\/+$/, '') === homely(typed).replace(/\/+$/, '');
  if (!same) { say.textContent = `There is no folder ${typed}.`; $('#open-folder').focus(); return; }
  if (!(d.mains || []).length) { say.textContent = `${typed} ${NO_MAIN}`; $('#open-folder').focus(); return; }
  offerMains(d.path, d.documents || d.mains);
};
$('#open-folder').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); $('#open-folder-go').click(); } });
$('#open-example-go').onclick = async () => {
  const r = await postJson('/api/example'), d = r ? await r.json().catch(() => ({})) : {};
  if (!r || !r.ok) { toast(d.error || 'The example could not be opened', 'error'); return; }
  openProject(d.path, d.main);
};
async function openSelectedProject() {
  if (!OPEN_PROJECT || OPEN.busy) return;
  const at = OPEN_PROJECT, main = $('#open-main').value, asked = OPEN.asked;
  if (!await leaveEdits()) return;
  OPEN.busy = true;
  $('#openbox').classList.add('busy');
  try {
    const r = await postJson('/api/open-project', { path: at.path, main });
    if (!r || !r.ok) { toast(`${main} could not be opened: ${r ? (await r.json().catch(() => ({}))).error || r.status : 'the program did not answer'}`, 'error'); return; }
    OPEN_PROJECT = null;
    if (goToProgram(await r.json())) return;
    forgetDocument();
    await load(false);
    AUXVER = DOC.auxver;
    // (asked for again while the paper was loading: it stays, with the list of now)
    if (OPEN.asked === asked) $('#openbox').hidden = true; else { $('#openbox').classList.remove('start'); await showRecent(1); }
  } finally { OPEN.busy = false; $('#openbox').classList.remove('busy'); }
}
$('#openbtn').onclick = () => { closePopovers(); chooseProjectDirectory(); };
$('#open-confirm').onclick = openSelectedProject;
$('#open-cancel').onclick = closeOpen;

// ---------------------------------------------------------------- New paper
//
// A title and a venue.  The folder follows the title until it is written by
// hand; Enter makes the paper and the cursor stands in its introduction.
const NEW = { named: false, venues: [], at: -1, from: null };
const folderName = (title) => title.normalize('NFKD').replace(/\\[A-Za-z]+/g, ' ').replace(/[^A-Za-z0-9]+/g, ' ').trim().toLowerCase().split(' ').filter(Boolean).slice(0, 6).join('-').slice(0, 60).replace(/-+$/, '') || 'new-paper';
async function openNewPaper() {
  const over = !$('#openbox').hidden;
  NEW.from = over;                         // Cancel goes back to where one came from
  if (over && DOC) $('#openbox').hidden = true;
  if (!$('#settings').hidden) closeSettings();
  NEW.named = false;
  $('#new-more').hidden = true;
  $('#new-name').value = '';
  $('#new-status').textContent = '';
  $('#new-create').disabled = false;
  showNew(true);
  newWhere();
  $('#new-ptitle').focus();
  const v = await fetch('/api/venues').then((r) => r.json()).catch(() => null);
  if (!v) { newSay('The list of venues could not be read. Close this and try again.', true); return; }
  NEW.venues = v.venues;
  const sel = $('#new-venue');
  let was = sel.value;
  try { was = was || localStorage.getItem('new-venue'); } catch (e) { /* storage unavailable */ }
  sel.textContent = '';
  for (const x of v.venues) sel.append(new Option(x.label, x.id));
  sel.value = v.venues.some((x) => x.id === was) ? was : 'llncs';
  showVenue();
  if (typeof venueNote === 'function') venueNote(sel.closest('.new-row'), sel.value, true);
  if (!$('#new-parent').value) $('#new-parent').value = homely(v.parent);
  newWhere();
}
const newSay = (text, bad = false) => { $('#new-status').textContent = text; $('#new-status').classList.toggle('bad', bad); };
function newWhere() {
  if (!NEW.named) $('#new-name').value = $('#new-ptitle').value.trim() ? folderName($('#new-ptitle').value) : '';
  const p = $('#new-parent').value.trim().replace(/\/+$/, ''), n = $('#new-name').value.trim() || 'new-paper';
  const w = $('#new-where'), cb = (document.querySelector('input[name=new-cb]:checked') || {}).value;
  w.textContent = '';
  if (!p) return;
  const path = el('span', 'path', p + '/' + n);
  path.title = p + '/' + n;
  w.append('Folder: ', path, cb === 'none' ? '' : ', with cryptobib');
  if ($('#new-more').hidden) { const b = el('button', 'quiet', 'Change…'); b.type = 'button'; b.id = 'new-change'; b.onclick = () => { $('#new-more').hidden = false; newWhere(); $('#new-parent').focus(); }; w.append(' ', b); }
}
$('#new-ptitle').addEventListener('input', newWhere);
for (const f of ['#new-parent', '#new-name']) $(f).addEventListener('input', () => newSay(''));      // what was wrong is being changed
$('#new-name').addEventListener('input', () => { NEW.named = !!$('#new-name').value.trim(); newWhere(); });
$('#new-parent').addEventListener('input', newWhere);
$('#new-more').addEventListener('change', newWhere);
$('#new-pick').onclick = async () => {
  const picked = await pickDirectory('The folder to make the paper in');
  if (picked === false) { newSay('This computer has no window to choose a folder with. Type its place.'); $('#new-parent').focus(); }
  if (picked) { $('#new-parent').value = homely(picked.path); newWhere(); }
};
// the venue: a field that filters a list; the <select> beside it holds the answer
{
  const q = $('#new-venue-q'), list = $('#new-venue-list'), sel = $('#new-venue');
  const label = () => (sel.selectedOptions[0] || {}).text || '';
  let typed = false;
  const close = () => { list.hidden = true; typed = false; q.setAttribute('aria-expanded', 'false'); q.value = label(); q.removeAttribute('aria-activedescendant'); };
  const choose = (id) => { sel.value = id; close(); sel.dispatchEvent(new Event('change', { bubbles: true })); };
  const mark = (i) => {
    const all = [...list.querySelectorAll('.row-item')];
    NEW.at = Math.max(0, Math.min(all.length - 1, i));
    all.forEach((r, k) => r.setAttribute('aria-selected', String(k === NEW.at)));
    if (all[NEW.at]) { all[NEW.at].scrollIntoView({ block: 'nearest' }); q.setAttribute('aria-activedescendant', all[NEW.at].id); }
  };
  const draw = (words) => {
    const w = words.toLowerCase().split(/\s+/).filter(Boolean), hits = NEW.venues.filter((v) => w.every((x) => (v.label + ' ' + v.id).toLowerCase().includes(x)));
    list.replaceChildren(...hits.map((v) => {
      const r = el('span', 'row-item'), [, name, of] = /^(.*?)\s*(\([^()]*(?:\([^()]*\)[^()]*)*\))?$/.exec(v.label) || [0, v.label, ''];
      r.id = 'venue-' + v.id; r.setAttribute('role', 'option');
      r.append(el('span', '', name), el('span', 'more', (of || '').slice(1, -1)));
      r.onmousedown = (e) => { e.preventDefault(); choose(v.id); };
      return r;
    }));
    if (!hits.length) list.append(el('span', 'state', 'No class for that venue here. “Plain article” can be converted later.'));
    list.hidden = false; q.setAttribute('aria-expanded', 'true');
    mark(Math.max(0, hits.findIndex((v) => v.id === sel.value)));      // what is chosen stays chosen while it matches
  };
  window.showVenue = () => { if (list.hidden) q.value = label(); };
  sel.addEventListener('change', () => { if (list.hidden) q.value = label(); });
  q.onfocus = () => q.select();
  q.onclick = () => { if (list.hidden) { draw(''); q.select(); } };
  q.oninput = () => { typed = true; draw(q.value); };
  // Tab, or a click elsewhere: what was typed is taken as Enter takes it
  q.onblur = () => { const r = typed && q.value.trim() && !list.hidden && list.querySelector('[aria-selected="true"]'); if (r) choose(r.id.slice(6)); else close(); };
  q.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) draw(''); else mark(NEW.at + (e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'Enter' && !list.hidden) { e.preventDefault(); e.stopPropagation(); const r = list.querySelector('[aria-selected="true"]'); if (r) choose(r.id.slice(6)); }
    else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
  };
}
function showNew(on) { $('#newbox').hidden = !on; $('#openbox').classList.toggle('covered', on); }     // (what is covered cannot take the focus: both in one step)
$('#newbox').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || !e.target.matches('input')) return;
  e.preventDefault();
  if (!$('#new-create').disabled) $('#new-create').click();
});
$('#new-cancel').onclick = () => {
  showNew(false);
  if (NEW.from && DOC && $('#openbox').hidden) chooseProjectDirectory();
  if (!$('#openbox').hidden) $('#open-new').focus();
};
$('#open-new').onclick = openNewPaper;
$('#newpaperbtn').onclick = () => { closePopovers(); openNewPaper(); };
$('#new-create').onclick = async () => {
  if (!await leaveEdits()) return;
  const cryptobib = (document.querySelector('input[name=new-cb]:checked') || {}).value || 'none', venue = $('#new-venue').value, name = $('#new-name').value.trim() || folderName($('#new-ptitle').value);
  $('#new-create').disabled = true;
  newSay('Making the paper…');
  const r = await postJson('/api/new-project', { parent: $('#new-parent').value.trim(), name, venue, anonymous: $('#new-anon').checked, cryptobib,
    metadata: { title: $('#new-ptitle').value.trim(), abstract: '', keywords: [], authors: [] } });
  const d = r ? await r.json().catch(() => ({})) : { error: 'the program did not answer' };
  $('#new-create').disabled = false;
  if (!r || !r.ok) {
    const taken = /already exists and is not empty/.test(d.error || '');
    $('#new-more').hidden = false;
    if (taken) { $('#new-name').value = name.replace(/-(\d+)$/, '') + '-' + (+(/-(\d+)$/.exec(name) || [0, 1])[1] + 1); NEW.named = true; }
    newWhere();
    newSay(taken ? `The folder ${name} is there already, with files in it. Press Enter to use ${$('#new-name').value} instead.` : `Not made: ${d.error || r.status}`, true);
    $(taken || /folder name/.test(d.error || '') ? '#new-name' : '#new-parent').focus();
    $('#newbox').scrollTop = $('#newbox').scrollHeight;      // the reason, and the buttons under it
    return;
  }
  try { localStorage.setItem('new-venue', venue); } catch (e) { /* storage unavailable */ }
  forgetDocument();
  await load(false);
  AUXVER = DOC.auxver;
  showNew(false);
  $('#openbox').hidden = true;
  $('#new-ptitle').value = '';
  $('#new-parent').value = '';
  setTimeout(() => focusPlaceholder(PLACEHOLDER), 0);   // writing starts in the introduction
  toast('Made ' + homely(d.path), 'ok');
  if (d.warnings && d.warnings.length) banner(d.warnings.join(' '));
};

// --------------------------------------------------------------------- Help
//
// What an author wants to do, and what to type or press for it.  The keys are
// those of the keymap; a line stands only when the program can do it.
const HELP = [
  ['Write', [
    ['Start a section', '`# ` or `## ` on an empty line', () => typeof addSlash === 'function'],
    ['Add a theorem, a proof, a game, a table, a figure', '`/` on an empty line, then its name', () => typeof addSlash === 'function'],
    ['A section, a subsection', '@section@ @subsection@', () => typeof addSlash !== 'function'],
    ['A formula in the text', '`$` to begin and to end it, or @math@', () => typeof DOLLAR !== 'undefined'],
    ['A formula in the text', '@math@', () => typeof DOLLAR === 'undefined'],
    ['A displayed equation', '@display@'],
    ['Change a formula, a reference, a game', 'Click it'],
    ['Cite a paper: by author, title or year', '@cite@'],
    ['Refer to a theorem, a figure, a section', '@ref@'],
    ['Bold, emphasis', '@bold@ @emph@'],
    ['Any other LaTeX', '@latex@, or the whole source with @source@'],
    ['A figure from a picture', 'Drop or paste the picture into the text'],
  ]],
  ['Find your way', [
    ['Any command, section or theorem', '@finder@, then a few letters of it'],
    ['Go to what a reference points at, and back', '`Ctrl` + click, then `Alt+←`'],
    ['Find and replace, in formulas too', '@find@'],
    ['Contents, results, files, history', '@sidebar@'],
  ]],
  ['Revise', [
    ['Hear the paper from the cursor on', '@read@, and @readpause@ to pause'],
    ['Go through comments, checks and errors', '`F8`'],
    ['Ask the assistant about what is selected', '@chat-add@'],
    ['See what changed', '@diff@'],
    ['Bring an earlier text back', '@history@'],
  ]],
  ['Finish', [
    ['Save: writes the files you changed and builds the PDF', '@save@'],
    ['Convert the paper to another venue', '@paper@'],
    ['Check the paper and make the archive to submit', '@panel-submit@'],
  ]],
];
function openHelp() {
  const box = $('#help-body'), key = (id) => { const a = ACTION_DEFS.find((d) => d[0] === id); return a ? (USER_KEYS[id] || a[3]).slice(0, 1).map(prettyChord).join('') : ''; };
  box.textContent = '';
  box.append(el('p', 'why', 'Click in the text and type. The page is the paper: what you change is changed in your .tex files when you save, and nothing else in them is touched.'));
  for (const [title, rows] of HELP) {
    const list = el('dl', 'helplist');
    for (const [what, how, when] of rows) {
      if (when && !when()) continue;
      const dd = el('dd', '');
      let some = false;
      for (const part of how.split(/(@[\w-]+@|`[^`]+`)/)) {
        if (/^@/.test(part)) { const k = key(part.slice(1, -1)); if (k) { some = true; dd.append(el('kbd', '', k)); } else dd.append('Alt+X'); }
        else if (/^`/.test(part)) dd.append(el('kbd', '', part.slice(1, -1).trim()));
        else dd.append(part);
      }
      list.append(el('dt', '', what), dd);
    }
    box.append(el('h4', '', title), list);
  }
  const acts = el('div', 'external-actions'), keys = el('button', '', 'All keys, and changing them'), report = el('button', '', 'Report a problem…');
  keys.onclick = () => { $('#helpbox').hidden = true; openKeys(); };
  report.onclick = () => { $('#helpbox').hidden = true; const a = ACTION_DEFS.find((d) => d[0] === 'report'); if (a) a[4](); };
  acts.append(keys, report);
  box.append(acts);
  closePopovers();
  $('#helpbox').hidden = false;
  box.scrollTop = 0;
}

// The page behind a question is dimmed and waits.
{
  const shade = el('div', ''), box = $('#askbox');
  shade.id = 'askshade'; shade.hidden = true;
  box.before(shade);
  new MutationObserver(() => { shade.hidden = box.hidden; }).observe(box, { attributes: true, attributeFilter: ['hidden'] });
}
ACTION_DEFS.push(...[['chat', 'AI chat'], ['look', 'Look: colours, text size'], ['writing', 'Writing'], ['people', 'Co-authors'], ['paper', 'This paper']]
  .map(([id, name]) => ['settings-' + id, 'Settings: ' + name, 'global', [], () => openSettings(id)]));
applyKeymap();
