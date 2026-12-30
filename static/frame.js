// The frame around the paper: the header, the left column, the place of the
// text, the views, and the finder behind Alt+X.  Loaded after app.js
// and before the features, which use:
//
//   strip(text, actions, { kind })   the strip under the header
//   leftTab({ id, title, draw(el) })  a tab of the left column
//   ALIASES[action] = 'other and old names'  what Alt+X also finds it by
//
// The right side is static/features/00-panels.js; Settings, the dialogs and the
// first screen are static/dialogs.js.
'use strict';

// ------------------------------------------------------ the place of the text
//
// The text stands in the middle.  What opens at the right moves it only when
// there is no room beside it, and the left column gives way when the text needs
// its place; Alt+O then shows it over the page.
const FRAME = { x: null, w: null, left: false };
function frameWidths() {
  const W = document.documentElement.clientWidth, body = document.body, size = textSizeNow();
  const em = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--doc-width')) || 36.5;
  const want = body.classList.contains('two') ? Math.max(1100, em * size) : Math.round(em * size);
  const sheet = body.classList.contains('pages') && !body.classList.contains('two') ? 64 : 0;    // the paper around the text, in Pages
  // the PDF takes two fifths of the window, and a panel opened over it the same place
  const pdf = body.classList.contains('pdfside'), side = pdf ? Math.max(360, Math.round(W * 0.4)) : 360;
  const right = (pdf || body.classList.contains('panel')) && W >= 860 ? side : 0;
  const avail = W - right, gap = sheet ? sheet + 12 : body.classList.contains('two') && W >= 700 ? 56 : 24, margin = sheet ? sheet + 12 : W < 700 ? 30 : 48;
  // (in two columns the tools of a block stand at its right)
  const w = Math.max(240, Math.min(want, avail - margin - gap));
  let x = Math.round(((pdf ? avail : W) - w) / 2);
  if (x + w + gap > avail) x = avail - w - gap;
  x = Math.max(margin, x);
  const wants = !$('#sidebar').hidden, most = 330;
  const edge = sheet ? sheet + 10 : 28;
  let room = x - edge;
  if (wants && room < 190 && avail - w - gap - edge >= 206) { x = Math.max(x, 206 + edge); room = x - edge; }
  // Structure writes between the left column and the text, where both have room
  const names = body.classList.contains('details'), tight = names && room - 104 < 190 && avail - x - w - 34 < 90;
  if (names && room - 104 >= 190) room = Math.min(most, room - 104);
  return { x, w, right, side: right || Math.min(side, W - 24), over: room < 180 || tight, left: Math.min(most, room) };
}
function layFrame() {
  const f = frameWidths(), body = document.body, root = document.documentElement.style;
  const narrower = FRAME.w !== null && FRAME.w !== f.w;
  // a narrower or wider text breaks its lines anew: the line in view stays (the title at the very top)
  const at = narrower && DOC && !SRC.on && scrollY > 1 ? viewAnchor() : null;
  root.setProperty('--doc-x', f.x + 'px');
  root.setProperty('--doc-w', f.w + 'px');
  // (what stands beside a block, such as its tools, is painted only inside this)
  root.setProperty('--out-l', Math.max(16, Math.min(64, f.x)) + 'px');
  root.setProperty('--out-r', Math.max(16, Math.min(64, document.documentElement.clientWidth - f.right - f.x - f.w)) + 'px');
  root.setProperty('--right-w', f.side + 'px');
  root.setProperty('--left-w', Math.max(180, f.left) + 'px');
  body.classList.toggle('left-over', f.over);
  body.classList.toggle('right-over', body.classList.contains('panel') && !f.right);
  if (!f.over) body.classList.remove('left-shown');
  if (at) restoreAnchor(at);
  Object.assign(FRAME, f);
}
document.addEventListener('frame-fit', layFrame);
addEventListener('resize', layFrame);
new MutationObserver(layFrame).observe(document.body, { attributes: true, attributeFilter: ['data-cls'] });

// ------------------------------------------------------------- how it is shown

// 'continuous' or 'pages'; the PDF is a view of its own
function setView(view, say = true) {
  const at = DOC && !SRC.on ? viewAnchor() : null;
  if (typeof PDFVIEW !== 'undefined') PDFVIEW.set(false);
  document.body.classList.toggle('pages', view === 'pages');
  document.documentElement.classList.toggle('desk', view === 'pages');
  $('#view-pages').setAttribute('aria-checked', String(view === 'pages'));
  $('#view-continuous').setAttribute('aria-checked', String(view !== 'pages'));
  layFrame();
  if (at) restoreAnchor(at);
  try { localStorage.setItem('view', view); } catch (e) { /* storage unavailable */ }
  if (say) toast(view === 'pages' ? 'Pages: the sheets end where the pages of the last PDF end' : 'Continuous: one long page');
}
$('#view-continuous').onclick = () => { if (SRC.on) toggleSource(false); setView('continuous', false); };
$('#view-pages').onclick = () => { if (SRC.on) toggleSource(false); setView('pages', false); };
let firstView = 'continuous';
try { firstView = localStorage.getItem('view') || firstView; } catch (e) { /* storage unavailable */ }
setView(firstView, false);

// After an edit, a page and those after it end only about where they are
// drawn, until the next PDF is there.
let staleTimer = 0;
function pagesStale() {
  const s = caretSeg(), box = s && s.el && s.el.closest('.page');
  for (let p = box; p && !p.classList.contains('stale'); p = p.nextElementSibling) p.classList.add('stale');
}
$('#doc').addEventListener('input', () => { clearTimeout(staleTimer); staleTimer = setTimeout(pagesStale, 400); });
document.addEventListener('build-state', (e) => { if (!['error', 'running', 'ask', 'unbuilt', 'old'].includes(e.detail.state)) for (const p of document.querySelectorAll('.page.stale')) p.classList.remove('stale'); });

function setTints(on) {
  document.body.classList.toggle('no-tint', !on);
  $('#tintbtn').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem('tints', on ? '1' : '0'); } catch (e) { /* storage unavailable */ }
}
$('#tintbtn').onclick = () => setTints(document.body.classList.contains('no-tint'));
try { setTints(localStorage.getItem('tints') !== '0'); } catch (e) { setTints(true); }

// The tints lie behind the text, in boxes of their own: nothing of the text
// moves or changes for them.  They are measured when a block comes near the
// window or changes its height, never at a letter.
const TINTS = { due: new Set(), frame: 0, size: new WeakMap(), close: new WeakSet() };
const tintSize = (p) => { const r = p.getBoundingClientRect(); return Math.round(r.width * 2) + ' ' + Math.round(r.height * 2); };
// (it only reads, and gives what writes: with many blocks at once the page is laid out once)
function measureTint(p) {
  const box = p.parentElement, seg = box && box.seg;
  if (!seg || !p.getClientRects().length) return null;       // (hidden behind the LaTeX view: its tints stay for the way back)
  const old = [...box.querySelectorAll(':scope > .tint')], base = box.getBoundingClientRect(), want = [];
  const heads = [...p.querySelectorAll('.thmhead')], ends = [...p.querySelectorAll('.chip.envend')].filter((c) => L.THM_ENVS.has(c.dataset.env));
  // where the statement ends: the last line of what stands before its \end
  const lower = (end) => {
    // a displayed formula last: its own ink, not the room under it
    let n = end.previousSibling;
    while (n && (n.nodeType === 3 ? !n.data.trim() : n.nodeType !== 1 || !n.getClientRects().length || !(n.textContent || '').trim())) n = n.previousSibling;
    const shown = n && n.nodeType === 1 && n.matches('.chip.math.display') && n.querySelector('.katex-html, .katex');
    if (shown) return shown.getBoundingClientRect().bottom + 2;
    const r = document.createRange(); r.setStart(p, 0); r.setEndBefore(end); const all = r.getClientRects(); let b = 0; for (const x of all) if (x.width) b = Math.max(b, x.bottom);
    return b || pTop.bottom; };      // (never drawn yet: it has no lines, and most statements end their block)
  const pTop = p.getBoundingClientRect();
  // a statement that began in a block above
  const before = !heads.length || (ends[0] && ends[0].compareDocumentPosition(heads[0]) & 4);
  if (before) {
    let kind = '';
    for (let e = box.previousElementSibling || (box.closest('.page') && box.closest('.page').previousElementSibling && box.closest('.page').previousElementSibling.lastElementChild), n = 0; e && n < 40; e = e.previousElementSibling, n++) {
      const h = e.querySelectorAll ? [...e.querySelectorAll('.thmhead')].pop() : null;
      if (h) { kind = h.className.includes('k-def') ? 'k-def' : h.className.includes('k-note') ? 'k-note' : 'k-res'; break; }
    }
    if (kind) want.push({ kind, top: pTop.top, bottom: ends[0] ? lower(ends[0]) : pTop.bottom, above: true, on: !ends[0] });
  }
  for (const h of heads) {
    const end = ends.find((e) => h.compareDocumentPosition(e) & 4), r = h.getClientRects()[0];
    if (!r) continue;
    const kind = h.classList.contains('k-def') ? 'k-def' : h.classList.contains('k-note') ? 'k-note' : 'k-res';
    want.push({ kind, top: r.top - 3, bottom: end ? lower(end) + 3 : pTop.bottom, on: !end });
  }
  // where its text ends.  A block off the screen has an estimated height, and
  // the end of its box says nothing; its lines are where they will be.
  const text = document.createRange(); text.selectNodeContents(p);
  let last = 0; for (const x of text.getClientRects()) if (x.width) last = Math.max(last, x.bottom);
  last = Math.max(last, ...want.filter((w) => !w.on).map((w) => w.bottom - 3)) || pTop.bottom;
  const near = (x) => (Math.abs(x) < 24 ? x : 0), room = near(pTop.bottom - last), under = near(base.bottom - pTop.bottom);
  for (const w of want) if (w.on) w.bottom = last + room;      // it goes on in the next block
  const list = want.filter((w) => w.kind !== 'k-note' && w.bottom > w.top);
  // (the room between two paragraphs of a statement, .para.thm in frame.css)
  const goes = box.nextElementSibling && box.nextElementSibling.querySelector(':scope > .para.thm');
  TINTS.size.set(p, tintSize(p));
  return () => { list.forEach((w, i) => {
    const t = old[i] || el('div', 'tint');
    t.className = 'tint ' + w.kind + (w.above ? ' from-above' : '') + (w.on ? ' goes-on' : '');
    t.style.top = Math.round(w.top - base.top - (w.above ? 0 : 8)) + 'px';
    // held by both ends where it goes to the end of its block: it then has the
    // right size in the very frame in which the block gets its real height
    const foot = w.bottom + (w.on ? (goes ? 27 : 14) : 8), whole = last - w.bottom < 48;
    t.style.height = whole ? 'auto' : Math.round(foot - w.top + (w.above ? 0 : 8)) + 'px';
    t.style.bottom = whole ? Math.round(under + room + last - foot) + 'px' : 'auto';
    if (!t.isConnected) box.append(t);
  });
  for (const t of old.slice(list.length)) t.remove(); };
}
function tintSoon(p) {
  TINTS.due.add(p);
  if (!TINTS.frame) TINTS.frame = requestAnimationFrame(() => { TINTS.frame = 0; const all = [...TINTS.due]; TINTS.due.clear(); for (const put of all.map(measureTint)) if (put) put(); });
}
// (of the size it had when it was measured, a block that comes back into view keeps its colours)
const tintSizes = new ResizeObserver((all) => { for (const e of all) if (TINTS.size.get(e.target) !== tintSize(e.target)) tintSoon(e.target); });
document.addEventListener('blocks-laid', (e) => { for (const x of e.detail) for (const p of x.querySelectorAll(':scope > .para.thm')) tintSoon(p); });
const tintNear = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) { TINTS.close.add(e.target); tintSizes.observe(e.target); } else { TINTS.close.delete(e.target); tintSizes.unobserve(e.target); } }, { rootMargin: '900px 0px' });
const TINTED = new WeakSet();
function watchTints() {
  const fresh = [];
  for (const s of ORDER) {
    const p = s.edit;
    if (p && p.classList && p.classList.contains('thm') && !TINTED.has(p)) { TINTED.add(p); tintNear.observe(p); fresh.push(p); }
  }
  // those in view get theirs in this very frame: the observer tells a few frames later, and the colours went out for a moment
  for (const p of fresh) { const r = p.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight) tintSoon(p); }
}
document.addEventListener('paper-drawn', watchTints);
// (those away from the window when they come near)
document.fonts.ready.then(() => { for (const p of document.querySelectorAll('#doc .para.thm')) { TINTS.size.delete(p); if (TINTS.close.has(p)) tintSoon(p); } });

// the tools of a block come with the mouse, and go when the hands are on the keys
$('#doc').addEventListener('beforeinput', () => { if (!FRAME.typing) { FRAME.typing = true; document.body.classList.add('typing'); } }, { passive: true });
addEventListener('mousemove', (e) => { if (FRAME.typing && (e.movementX || e.movementY)) { FRAME.typing = false; document.body.classList.remove('typing'); } }, { passive: true });

// ------------------------------------------------------------------ the header

// the section you are in: of the cursor while it is in view, else of what is
// at the top
function sectionHere() {
  if (!DOC || SRC.on) return null;
  const seg = caretSeg(), heads = ORDER.filter((s) => s.kind === 'heading' && s.el && s.el.isConnected && s.edit);
  if (seg && seg.el && seg.el.isConnected) {
    const r = seg.el.getBoundingClientRect();
    if (r.bottom > chromeBottom() && r.top < innerHeight) {
      const i = ORDER.indexOf(seg);
      for (let k = i; k >= 0; k--) if (ORDER[k].kind === 'heading' && ORDER[k].edit) return ORDER[k];
      return null;
    }
  }
  let lo = 0, hi = heads.length - 1, at = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (heads[m].el.getBoundingClientRect().top <= chromeBottom() + 80) { at = heads[m]; lo = m + 1; } else hi = m - 1; }
  return at;
}
function showHere() {
  const s = sectionHere();
  const num = s ? ((s.el.querySelector('.num') || {}).textContent || '').replace(/\.$/, '') : '';
  const text = SRC.on ? SRC.name || '' : s ? `${num} ${s.edit.textContent.trim()}`.trim() : '';
  if ($('#here').textContent !== text) { $('#here').textContent = text; $('#here').title = text; }
}
let hereTimer = 0;
const hereSoon = () => { clearTimeout(hereTimer); hereTimer = setTimeout(showHere, 250); };
addEventListener('scroll', hereSoon, { passive: true });
document.addEventListener('selectionchange', hereSoon);
document.addEventListener('paper-drawn', () => { hereSoon(); showPeople(); $('#title').title = $('#title').textContent; });

// a word pressed with the mouse leaves the cursor in the text
$('#bar').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
$('#reviewbtn').onclick = () => toggleGroup('review');
$('#chatbtn').onclick = () => togglePanel('chat');
function showSides() {
  if (typeof PANELS === 'undefined') return;     // (the features load after this file)
  const g = PANELS.shown ? panelGroup(PANELS.shown) : '';
  $('#reviewbtn').setAttribute('aria-pressed', String(g === 'review'));
  $('#chatbtn').setAttribute('aria-pressed', String(PANELS.shown === 'chat'));
}
document.addEventListener('frame-fit', showSides);
document.addEventListener('panel-badge', () => { const n = groupCount('review'); $('#reviewcount').textContent = n ? (n > 99 ? '99+' : n) : ''; });
new MutationObserver(() => { hereSoon(); }).observe($('#sourcebtn'), { attributes: true, attributeFilter: ['aria-pressed'] });

// the co-authors, each once
const peopleOf = () => (typeof personsHere === 'undefined' ? [] : personsHere().filter((p) => p.counts).map((p) => p.name));       // static/features/persons.js
function showPeople() {
  const all = peopleOf(), b = $('#people');
  b.hidden = all.length < 2;
  b.replaceChildren(...all.slice(0, 3).map((n, i) => { const a = el('span', 'av a' + (i + 1), [...n][0].toUpperCase()); a.setAttribute('aria-hidden', 'true'); return a; }));
  b.title = `${all.join(', ')}: what they last did, what changed since you last read, comments`;
  b.setAttribute('aria-label', 'Co-authors: ' + all.join(', '));
}

// the keys beside the entries of the § menu are those of the keymap
new MutationObserver(() => {
  for (const b of document.querySelectorAll('#mainmenu [data-act]')) { const a = ACTION_DEFS.find((d) => d[0] === b.dataset.act); if (a) b.querySelector('kbd').textContent = keysOfAction(a[0], a[3]); }
}).observe($('#mainmenu'), { attributes: true, attributeFilter: ['hidden'] });

// ... and the one in the search field, with which it may grow
document.addEventListener('keymap', () => {
  const a = ACTION_DEFS.find((d) => d[0] === 'finder'), k = $('#searchbtn kbd');
  if (!a) return;
  k.textContent = keysOfAction(a[0], a[3]);
  k.hidden = !k.textContent; k.classList.toggle('longkey', k.textContent.length > 7);
  $('#searchbtn').title = 'Search the paper, or find any command by its name. ' + k.textContent;
});

// ------------------------------------------------------------- the left column

const LEFT = { tabs: {} };
function leftTab({ id, title, draw }) {
  LEFT.tabs[id] = draw;
  if (document.getElementById('sb-tab-' + id)) return;
  const b = el('button', '', title);
  b.id = 'sb-tab-' + id; b.dataset.tab = id; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', 'false');
  b.onclick = () => showLeftTab(id);
  document.querySelector('.sb-tabs').append(b);
}
function showLeftTab(id) {
  SIDEBAR.tab = id; SIDEBAR.sel = -1;
  if (!sidebarOpen()) toggleSidebar(true, false); else refreshSidebar();
}
// a line of a pane: what it is, and faded what more there is to say
function paneRow(title, more, run) {
  const r = el('div', 'row-item');
  r.tabIndex = 0; r.setAttribute('role', 'button');
  r.append(el('b', '', title));
  if (more) { const s = el('span', '', more); s.title = more; r.append(s); }
  r.onclick = run;
  r.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } };
  return r;
}
const paneActs = (...all) => { const d = el('div', 'sb-acts'); for (const [text, run, title] of all) { const b = el('button', '', text); if (title) b.title = title; b.onclick = run; d.append(b); } return d; };
leftTab({ id: 'files', title: 'Files', async draw(box) {
  let names = Object.keys(FILES);
  try { names = [...new Set([...names, ...(await (await fetch('/api/srcfiles')).json()).map((f) => f.name)])]; } catch (e) { /* the files of the paper are enough */ }
  if (SIDEBAR.tab !== 'files') return;
  const edited = new Set(editedFiles());
  box.replaceChildren(...names.map((n) => {
    const r = paneRow(n.split('/').pop(), [n.includes('/') ? n.slice(0, n.lastIndexOf('/')) : n === DOC.main ? 'main file' : '', edited.has(n) ? 'edited' : ''].filter(Boolean).join(' · '),
      async () => { if (!SRC.on) await toggleSource(true); await openSourceFile(n); });
    r.title = `${n}: open its LaTeX`;
    return r;
  }), paneActs(['Add, rename, images…', () => openFiles(), 'New section files, images, rename and delete (Ctrl+Alt+N)']));
} });
leftTab({ id: 'history', title: 'History', async draw(box) {
  let list = null, commits = [];
  try { const r = await fetch('/api/history'); if (r.ok) list = await r.json(); } catch (e) { /* said below */ }
  if (list && !list.length) try { commits = await (await fetch('/api/commits')).json(); } catch (e) { /* then they are not named */ }
  if (SIDEBAR.tab !== 'history') return;
  if (!Array.isArray(list)) {
    box.replaceChildren(el('p', 'sb-empty', 'The history could not be read. The saves in it are not lost by this.'), paneActs(['Try again', () => refreshSidebar(), 'Read the history once more']));
    return;
  }
  const when = (t) => { const d = new Date(t * 1000), time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? 'Today ' + time : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + time; };
  box.replaceChildren(...(list.length ? list.slice(0, 200).map((b) => paneRow(when(b.t), b.files.map((f) => f.name).join(', '), async () => { await openHistory(); const same = HIST.list.find((x) => x.batch === b.batch); if (same) showHistory(same); }))
      : [el('p', 'sb-empty', 'You have not saved in this program yet. Each save is kept here, with the text it replaced.' + (commits.length ? ' The Git commits of the paper are under Show what changed.' : ''))]));
} });
document.addEventListener('paper-drawn', () => { if (!SIDEBAR.all.length) refreshSidebar(); });   // the first drawing: at once
document.addEventListener('paper-saved', () => { if (LEFT.tabs[SIDEBAR.tab]) refreshSidebarSoon(); });

// ---------------------------------------------------- Alt+X: any command

// The other names a command is found by: the words of the buttons it had, and
// what an author may call it.
const ALIASES = {
  suggesting: 'track changes tracked suggestion mode propose',
  save: 'write store', undo: 'back take back', redo: 'again', find: 'search text', replace: 'search and replace change all',
  read: 'read play listen speak voice tts read aloud', readpause: 'pause resume', readstop: 'silence', ttsopts: 'settings reading aloud speed voice', math: 'formula inline math dollar', display: 'equation displayed math align',
  cite: 'citation bibliography reference paper cryptobib', ref: 'cross-reference cref label theorem', latex: 'insert command tex', section: 'heading title', subsection: 'heading', paragraph: 'heading para',
  itemize: 'bullets list', enumerate: 'numbers list', mono: 'code texttt', footnote: 'note', bold: 'strong textbf', emph: 'italic emphasis',
  sidebar: 'contents toc outline panel navigation results files history', menu: 'hamburger main menu', open: 'open paper folder project', newpaper: 'create start new', details: 'structure environments labels show',
  source: 'show the source latex tex code raw view', history: 'versions earlier saves restore', files: 'section files images rename', reload: 'refresh disk', build: 'compile latex pdf rebuild make', cleanbuild: 'compile from scratch aux',
  buildlog: 'latex log errors', pdf: 'show pdf view output', paper: 'paper details metadata title authors abstract convert venue class anonymous anonymise anonymize export', pdftab: 'print export download save as pdf', keys: 'shortcuts keyboard bindings', help: 'guide manual how', report: 'bug problem',
  theme: 'dark light night mode colours look', cols: 'columns two one layout', textsmaller: 'zoom out font size', textbigger: 'zoom in font size', textreset: 'zoom font size', narrower: 'width line length', wider: 'width line length',
  diff: 'changes compare what changed show diff', colourblind: 'color blind palette', splitsection: 'divide section', combine: 'join headings', latexindent: 'format tidy source', 'panel-checks': 'findings problems lint', 'panel-coauthors': 'comments suggestions co-authors',
  'panel-repair': 'build errors latex error', 'panel-submit': 'submit anonymous anonymise anonymize blind archive arxiv eprint page pages limit count export', 'panel-versions': 'short full version iffull', 'panel-chat': 'chat assistant ai claude ask',
};
const keysOfAction = (id, defaults) => (USER_KEYS[id] || defaults).slice(0, 1).map(prettyChord).join('');
// 0: its name starts so; 1: a word of the name does; 2: a word of its other names
// or of what it says after them; 3: letters somewhere.  "the", "at"… do not count.
const plainName = (s) => s.toLowerCase().replace(/\b(the|a|an|of|or|and|at|it|its|to|in|this)\b/g, ' ').replace(/\s+/g, ' ').trim();
function rankOf(words, label, hay) {
  const starts = (text) => words.every((w) => (' ' + text.replace(/[^\p{L}\p{N}\\]+/gu, ' ')).includes(' ' + w));
  const name = plainName(label.split(/[:(]/)[0]);
  return name.startsWith(words.join(' ')) || label.toLowerCase() === words.join(' ') ? 0 : starts(name) ? 1 : starts(plainName(hay)) ? 2 : 3;
}
// The names in the list are short; the long ones, with what they explain, are
// found too, and stand in Keys.
const SHORT = {
  read: 'Read aloud', 'panel-chat': 'AI chat',
  mcnext: 'Mark the next occurrence', mcprev: 'Mark the previous occurrence', mcunnext: 'Drop the last cursor', mcunprev: 'Drop the first cursor', mcall: 'Mark every occurrence in the paper',
  mcdwim: 'Mark every occurrence', mclines: 'A cursor on each line', mcnumbers: 'Insert 0, 1, 2, … at the cursors', mcsrclines: 'A cursor on each LaTeX line',
  sidebar: 'Show or hide the left column', files: 'Section files and images', buildlog: 'The log of the last build', theme: 'Light or dark: the next one', diff: 'Show what changed', pairs: 'Close brackets as you type',
  additem: 'New list item', delitem: 'Delete the list item', section: 'Section heading', subsection: 'Subsection heading', paragraph: 'Paragraph heading', addblock: 'Add a block below', delblock: 'Delete the block',
  moveparaup: 'Move the paragraph up', moveparadown: 'Move the paragraph down', moveup: 'Move the section or figure up', movedown: 'Move the section or figure down', splitsection: 'Split the section or subsection here', combine: 'Merge with the section before', combinenext: 'Merge with the section after',
  revertblock: 'Take the block back to the last save', figedit: 'Open the figure or table', spellfix: 'Correct the misspelled word', spelllist: 'Suggestions for the misspelled word', copylatex: 'Copy as LaTeX', yank: 'Paste an earlier copy',
  latexindent: 'Indent the file with latexindent', srcwrap: 'Wrap long lines in the source', srcpreview: 'Preview only', source: 'LaTeX', details: 'Show the structure', external: 'Open in your own editor', findsource: 'Find in the source of every file',
  addimage: 'Add an image', tofile: 'Move the section into its own file', paper: 'Convert to another venue', comment: 'Comment on the selection', suggesting: 'Suggest changes instead of editing', 'chat-add': 'Add the selection to the chat',
  'checks-prev': 'Previous finding', 'checks-next': 'Next finding', 'checks-games': 'Compare two games', versionfull: 'In the full version only', versionshort: 'In the short version only', versionboth: 'In both versions', versionnext: 'Switch to the other version', versionhide: 'Hide what this version leaves out', versionbuild: 'Build every version', 'folder-trust': 'What a build may run',
  cancel: 'Cancel', settings: 'Settings', tidying: 'Tidying on save', finder: 'Search', 'panel-repair': 'Build errors', splitfiles: 'One file per section',
};
// (these are many commands each: what tells them apart comes after the colon)
const shortName = (id, label) => SHORT[id] || (/^(Protocol|Drawing|EasyCrypt|Settings): /.test(label) && label.split(/ \(|…/)[0]) || label.replace(/^(Source|PDF|Chat): (.)/, (_, a, c) => c.toUpperCase()).split(/ \(|: | …|…/)[0];
const FIRST = ['cite', 'ref', 'display', 'section', 'find', 'build', 'diff', 'keys'];     // before anything is typed
// one of its other names, whole: before what has the word only in its explanation
const byAlias = (id, words, rank) => (rank === 2 && words.every((w) => (ALIASES[id] || '').split(' ').includes(w)) ? 1.5 : rank);
function findCommands(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), out = [];
  for (const [id, label, scope, defaults, fn] of ACTION_DEFS) {
    if (id === 'finder' || (scope === 'source') !== SRC.on && scope !== 'global' && !(SRC.on && /^(cite|ref)$/.test(id))) continue;
    if (scope === 'referee' && !document.body.classList.contains('referee')) continue;
    if (!words.length && !FIRST.includes(id)) continue;
    const review = document.body.classList.contains('referee') ? REF.command(id, scope, fn) : undefined;
    if (review === null) continue;
    const name = shortName(id, label), hay = `${name} ${label} ${ALIASES[id] || ''} ${id}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    out.push({ kind: 'command', id, label: name, rank: !words.length ? FIRST.indexOf(id) : [label, name].some((s) => s.toLowerCase() === q.toLowerCase().trim()) ? -1 : q.trim().toLowerCase() === id ? -.5 : byAlias(id, words, rankOf(words, name, hay)), key: keysOfAction(id, defaults), run: review || (() => ATCURSOR.run(id, fn.search || fn)) });
  }
  return [...out, ...findAdds(words)].sort((a, b) => a.rank - b.rank);
}
// "theorem" also offers to write one, below the block where the cursor stood
function findAdds(words) {
  const at = !SRC.on && !DIFF.on && PAL.savedRange && $('#doc').contains(PAL.savedRange.startContainer) ? segOf(editableAt(PAL.savedRange) || document.body) : null;
  if (!words.length || !at || !at.file) return [];
  const all = [...theoremEnvs().map(([env, name]) => [name, env]), ['Proof', 'proof'], ['Table', '']];
  return all.filter(([name, env]) => words.every((w) => ` add new ${name} ${env}`.toLowerCase().includes(' ' + w)) && !words.every((w) => 'add new'.includes(w)))
    .map(([name, env]) => ({ kind: 'command', id: 'add-' + (env || 'table'), key: '', rank: words[0] === name.toLowerCase() ? 0 : 1,
      label: `Add ${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name.charAt(0).toLowerCase() + name.slice(1)} below`, run: () => ATCURSOR.run('add', () => addBelow(at, env)) }));
}
function findPlaces(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || SRC.on) return [];
  return [...paperItems('contents'), ...paperItems('results')].filter((it) => words.every((w) => `${it.num} ${it.text} ${it.key || ''}`.toLowerCase().includes(w)))
    .map((it) => ({ kind: 'place', label: `${it.num} ${it.text}`.trim(), rank: rankOf(words, it.text, `${it.num} ${it.text} ${it.key || ''}`.toLowerCase()) - .5, item: it })).sort((a, b) => a.rank - b.rank);
}
// at most eight, the paper and the commands each under their name, the group
// with the best match first; letters in the middle of a word count only when
// nothing starts so
function findAll(q) {
  const good = (list) => { const sure = list.filter((x) => x.rank < 3 - (x.kind === 'place' ? .5 : 0)); return sure.length ? sure : list; };
  let places = findPlaces(q), commands = findCommands(q);
  const sure = [...places, ...commands].some((x) => x.rank < 2);
  if (sure) { places = places.filter((x) => x.rank < 2.5); commands = commands.filter((x) => x.rank < 3); } else { places = good(places); commands = good(commands); }
  if (!q.trim()) return commands.slice(0, 8);
  const text = { kind: 'text', label: `Find “${q.trim()}” in the text`, q: q.trim() };
  const first = !commands.length || (places.length && places[0].rank < commands[0].rank);
  const p = [...places.slice(0, Math.max(3, 7 - commands.length)), text], c = commands.slice(0, 8 - p.length);
  return first && places.length ? [...p, ...c] : [...c, ...p];
}
// The list opens from the field of the header, and the typing happens there:
// the field of the list lies on it, at its left edge.
function openFinder() {
  MC.hold = mcActive();    // (its commands for several cursors need them)
  openPalette({
    title: '', placeholder: 'Search, or any command', anywhere: true, delay: 0,
    search: async (q) => findAll(q),
    empty: 'Nothing by that name.',
    view: (it) => { const d = el('span', '', it.label); return { main: d.innerHTML, group: it.kind === 'command' ? 'Commands' : 'In the paper', badges: it.key ? [{ text: it.key }] : [] }; },
    pick: (it) => {
      closePalette();
      if (it.kind === 'place') goSidebar(it.item);
      else if (it.kind === 'text') { openFind(false); $('#find-q').value = it.q; runFind(true); stepFind(1); }
      else setTimeout(() => it.run(), 0);
    },
  });
  const r = $('#searchbtn').getBoundingClientRect(), box = $('#palette'), w = Math.min(460, innerWidth - 16);
  box.classList.add('at-search');
  box.style.width = w + 'px';
  box.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
}
new MutationObserver(() => { const p = $('#palette'); if (p.hidden && p.classList.contains('at-search')) { p.classList.remove('at-search'); p.style.width = p.style.left = ''; } }).observe($('#palette'), { attributes: true, attributeFilter: ['hidden'] });
$('#searchbtn').onclick = openFinder;
$('#searchbtn').onmousedown = (e) => e.preventDefault();      // (the cursor stays where it is written, to come back to)
$('#diffbtn').onclick = () => ACTIONS.diff();
$('#historybtn').onclick = openHistory;
$('#navback').onclick = navBack;
$('#navfwd').onclick = navForward;
new MutationObserver(() => $('#diffbtn').setAttribute('aria-pressed', String(document.body.classList.contains('diffing')))).observe(document.body, { attributes: true, attributeFilter: ['class'] });
ACTION_DEFS.push(['finder', 'Find any command, section or result', 'global', ['M-x'], () => ($('#palette').hidden ? openFinder() : closePalette())],
  ['views', 'Continuous or Pages', 'global', ['C-M-L'], () => { if (!document.body.classList.contains('referee')) setView(document.body.classList.contains('pages') ? 'continuous' : 'pages'); }],
  ['settings', 'Settings: reading aloud, look, this paper', 'global', [], () => openSettings()],
  ['tints', 'Tints of results and definitions, on or off', 'global', [], () => { $('#tintbtn').click(); toast(document.body.classList.contains('no-tint') ? 'Tints of results off' : 'Tints of results on'); }]);
// a press on a line does not take the focus first: the field would go, and the
// list move away under the mouse
$('#sidebar').addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
$('#sb-filter').addEventListener('focus', () => $('#sidebar').classList.add('filtering'));
$('#sb-filter').addEventListener('blur', () => $('#sidebar').classList.toggle('filtering', !!$('#sb-filter').value));
// (asked for by its name, the left column is shown or hidden; its key goes to the filter first)
ACTION_DEFS.find((d) => d[0] === 'sidebar')[4].search = () => toggleSidebar();
// What only the paper shows is not changed out of sight, behind the LaTeX
for (const d of ACTION_DEFS) if (['views', 'cols', 'details', 'tints', 'narrower', 'wider'].includes(d[0])) {
  const run = d[4];
  d[4] = () => (SRC.on ? toast(`${{ views: 'Continuous and Pages', cols: 'Columns', details: 'The structure', tints: 'Tints' }[d[0]] || 'The width of the paper'}: only in the paper. ${keysOfAct('source').slice(0, 1).map(prettyChord).join('') || 'LaTeX'} goes back to it`) : run());
}
ALIASES['theme-dark'] = 'night mode black'; ALIASES['theme-light'] = 'day mode white'; ALIASES['theme-auto'] = 'automatic';
ALIASES.views = 'seamless sheets page layout one long view'; ALIASES.settings = 'preferences options configure'; ALIASES.tints = 'colours theorem background';
applyKeymap();
setTimeout(layFrame, 0);
// Alt+X also works while a field has the focus: the drawer, the find bar
for (const [id, , , , fn] of ACTION_DEFS) if (id === 'finder') { fn.inField = true; fn.inSource = true; }
// While the LaTeX is open none of the three views is; afterwards the one before
function showViews() {
  const pdf = document.body.classList.contains('pdfside'), pages = document.body.classList.contains('pages'), src = document.body.classList.contains('sourcemode');
  const now = src ? '' : pdf ? 'pdf' : pages ? 'pages' : 'continuous';
  for (const v of ['continuous', 'pages', 'pdf']) if ($('#view-' + v).getAttribute('aria-checked') !== String(v === now)) $('#view-' + v).setAttribute('aria-checked', String(v === now));
}
new MutationObserver(showViews).observe(document.body, { attributes: true, attributeFilter: ['class'] });
// The line numbers were measured before the letters of the LaTeX view were there
document.fonts.addEventListener('loadingdone', () => { if (SRC.on) { sizeGutter(); $('#srcta').dispatchEvent(new Event('scroll')); } });
