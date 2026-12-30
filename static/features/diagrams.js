// Diagrams in the figure window: the tab Protocol (parties as columns, steps
// and messages line by line) and the tab Drawing (a TikZ picture beside its
// source: nodes are dragged, joined and named on the picture LaTeX made).
// What is understood and how it is changed is in diagrams-core.js; here are
// the page, the quick build of one picture (/api/diagram) and the diagrams to
// start from.
//
// Every edit is a new source of the figure (FV.src), a step of the window's
// own Undo; closing the window puts it into the paper, as with games.
'use strict';
{
const { P, T } = Diagrams;
const button = (label, title, fn, cls = '') => {
  const b = el('button', cls, label);
  b.type = 'button'; b.title = title; b.setAttribute('aria-label', title);
  b.onclick = fn;
  return b;
};
const say = (text) => toast(text, 'error');
// the figure's source, changed: the other tabs read it again
function setSource(src) {
  FV.src = src;
  FV.games = parseGames(src);
  FV.tables = L.parseTabulars(src);
  updateGameActions();
}
const splice = (s, a, b, by) => s.slice(0, a) + by + s.slice(b);

// ------------------------------------------------------- the quick build

const QUICK = { want: null, busy: false, timer: null, known: new Map() };
// packages added to the preamble on the page and not yet in the file
function addedPackages() {
  const front = preambleSeg();
  if (!front || front.patched === undefined) return '';
  const had = new Set(front.src.split('\n'));
  return front.patched.split('\n').filter((l) => /^\\(usepackage|usetikzlibrary)/.test(l) && !had.has(l)).join('');
}
// Typeset src (with marks; plain: without) after a short pause; only the last
// one asked for is shown.  done(result, plain)
function quickBuild(req, done, wait = 500) {
  clearTimeout(QUICK.timer);
  QUICK.want = { req, done };
  const had = QUICK.known.get(req.plain);
  if (had) { const w = QUICK.want; QUICK.want = null; w.done(had); return; }
  QUICK.timer = setTimeout(runQuick, wait);
}
async function runQuick() {
  if (QUICK.busy || !QUICK.want) return;
  QUICK.busy = true;
  const { req, done } = QUICK.want, mine = QUICK.want;
  let res;
  try {
    const r = await fetch('/api/diagram', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
      body: JSON.stringify({ src: req.src, plain: req.plain, settings: req.settings, extra: addedPackages() }) });
    res = await r.json();
  } catch (e) { res = { ok: false, errors: [{ line: null, text: 'The editor is not running: start it again' }] }; }
  QUICK.busy = false;
  if (res.old && QUICK.want === mine) { QUICK.timer = setTimeout(runQuick, 200); return; }
  if (res.ok) { QUICK.known.set(req.plain, res); if (QUICK.known.size > 40) QUICK.known.delete(QUICK.known.keys().next().value); }
  if (QUICK.want === mine) { QUICK.want = null; done(res); } else runQuick();
}
function stopQuick() { clearTimeout(QUICK.timer); QUICK.want = null; }
function errorList(into, errors, go) {
  into.textContent = '';
  for (const e of errors || []) {
    const b = el('button', 'dg-error', (e.line ? `Line ${e.line}: ` : e.preamble ? 'Before the picture: ' : '') + e.text);
    b.title = e.tex || '';
    b.type = 'button';
    if (e.line) b.onclick = () => go(e.line); else b.disabled = true;
    into.append(b);
  }
  into.hidden = !into.childNodes.length;
}

// The picture of a figure that holds one diagram and nothing else, from the
// last quick build: the page shows it until the figure is typeset.
function pagePicture(src) {
  const all = [...Diagrams.pictures(src), ...Diagrams.protocols(src)];
  if (all.length !== 1) return null;
  const d = all[0], res = QUICK.known.get(src.slice(d.start, d.end));
  if (!res || !res.png) return null;
  let rest = src.slice(0, d.start) + src.slice(d.end);
  const cap = /\\caption\s*(\[[^\]]*\])?\s*\{/.exec(rest), e = cap ? L.groupEnd(rest, cap.index + cap[0].length - 1) : -1;
  if (cap && e < 0) return null;
  if (cap) rest = rest.slice(0, cap.index) + rest.slice(e);
  rest = rest.replace(/%[^\n]*/g, '').replace(/\\(begin|end)\{(figure\*?|center)\}(\[[^\]]*\])?|\\centering(?![A-Za-z])|\\label\s*\{[^{}]*\}/g, '');
  if (rest.trim()) return null;
  const img = el('img', 'dg-page');
  img.src = res.png; img.alt = 'Diagram'; img.style.width = (res.w / (res.em || 10)).toFixed(2) + 'em';
  return img;
}

// Which diagram of the figure is shown, when it has several
function chooser(list, now, name, pick) {
  if (list.length < 2) return null;
  const s = el('select', 'dg-which');
  s.setAttribute('aria-label', 'Which one');
  list.forEach((d, i) => { const o = el('option', '', name(d, i)); o.value = i; s.append(o); });
  s.value = now;
  s.onchange = () => pick(+s.value);
  return s;
}

// ------------------------------------------------------------ Protocol

// which: the protocol shown; at: the place chosen { k, pos, part }; edit: the
// place being typed in { ta, base, c, … }
const PR = { which: 0, start: -1, at: null, edit: null };
const protocolsNow = () => Diagrams.protocols(FV.src, PR.start);
const protocolNow = () => { const all = protocolsNow(); return all[Math.min(PR.which, all.length - 1)] || null; };
const cellText = (src, x) => src.slice(x.a, x.b);
const isEmpty = (x) => !x || x.b <= x.a;

function showMath(src, into, math) {
  into.textContent = '';
  if (!src.trim()) return;
  if (!math) { renderTokens(L.tokenize(src), into, {}); return; }
  try { katex.render(src.replace(/%[^\n]*(\n|$)/g, ''), into, { throwOnError: false, maxExpand: katexLimit(src), macros: { ...katexMacros(), ...CRYPTOCODE_MACROS, '\\pcbox': '\\boxed{#1}', '\\pcdo': '\\ \\mathbf{do}' } }); }
  catch (e) { into.textContent = src; }
}

function drawProtocol(body) {
  PR.edit = null;
  const all = protocolsNow();
  PR.which = Math.max(0, Math.min(PR.which, all.length - 1));
  const c = all[PR.which], wrap = el('div', 'dg');
  body.append(wrap);
  if (!c) { wrap.append(el('p', 'small', 'No protocol here that can be shown in columns: edit it in the LaTeX tab.')); return; }
  PR.start = c.start;
  const bar = el('div', 'dg-bar');
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Protocol');
  const pick = chooser(all, PR.which, (d, i) => `Protocol ${i + 1}` + (d.title ? ': ' + FV.src.slice(...d.title) : ''), (i) => { PR.which = i; PR.start = -1; PR.at = null; showFigTab('protocol'); });
  if (pick) bar.append(pick);
  const tools = [
    ['+ Step', 'A new step of this party under this line (Enter)', () => newStep()],
    ['+ Message', 'A new message under this line, from this party (Ctrl+Alt+Shift+M)', () => newMessage()],
    ['⇄ Turn', 'Turn the arrow round (Ctrl+Alt+Shift+T)', () => turnArrow()],
    ['↑', 'Move this line up (Alt+Up)', () => moveLine(-1)],
    ['↓', 'Move this line down (Alt+Down)', () => moveLine(1)],
    ['Delete', 'Delete this line (Delete)', () => deleteLineHere()],
    ['Line', 'A line under this row, on or off', () => ruleHere()],
    ['Dotted line', 'A dotted line across under this row, with a text or without', () => phaseHere()],
    ['Frame', 'A frame around this step, on or off', () => frameHere()],
  ];
  for (const [label, title, fn] of tools) bar.append(button(label, title, fn));
  const block = el('select', 'dg-block');
  block.title = 'Put this step in a loop or a condition'; block.setAttribute('aria-label', block.title);
  for (const [v, t] of [['', 'Block…'], ['for', 'for … do'], ['while', 'while … do'], ['if', 'if … then']]) { const o = el('option', '', t); o.value = v; block.append(o); }
  // the arrows only look through the list: Enter, or a choice with the mouse, puts it in
  let looking = false;
  const put = () => { const kind = block.value; block.value = ''; looking = false; if (kind) blockHere(kind); };
  block.onkeydown = (e) => { if (/^Arrow/.test(e.key) && !e.altKey) looking = true; else if (e.key === 'Enter' && block.value) { e.preventDefault(); put(); } };
  block.onmousedown = () => { looking = false; };
  block.onblur = () => { block.value = ''; looking = false; };
  block.onchange = () => { if (!looking) put(); };
  bar.append(block,
    button('+ Party', 'A new party at the right', () => addParty()),
    button('− Party', 'Take out the party of this column, with its steps and messages', () => dropParty()));
  // the buttons leave the place chosen alone
  bar.onmousedown = (e) => { if (e.target.closest('button')) e.preventDefault(); };
  const grid = el('div', 'dg-grid');
  grid.setAttribute('role', 'grid'); grid.setAttribute('aria-label', 'Lines of the protocol');
  const cols = c.used.length ? c.used : [0];
  grid.style.gridTemplateColumns = cols.map((p) => (c.links.includes(p) ? 'minmax(5em, 1.2fr)' : 'minmax(6em, 1fr)')).join(' ');
  c.items.forEach((it, k) => gridRow(grid, c, cols, it, k));
  const foot = el('p', 'small dg-hint');
  const pic = el('div', 'dg-picture');
  const img = el('img'); img.alt = 'The protocol as LaTeX sets it'; img.hidden = true;
  const state = el('div', 'small dg-state'), errs = el('div', 'dg-errors');
  state.setAttribute('role', 'status'); errs.hidden = true;
  pic.append(state, errs, img);
  const both = el('div', 'dg-both');
  both.append(grid, pic);
  wrap.append(bar, foot, both);
  hint(null);
  setProtocolPicture();
  if (PR.at) choose(PR.at.k, PR.at.pos, PR.at.part, false);
}
// A text half typed is no mistake yet: the warning waits for a pause.
let warnTimer = null;
function warnSoon(show, now = false) { clearTimeout(warnTimer); if (now) show(); else warnTimer = setTimeout(show, 900); }
function hint(bad) {
  clearTimeout(warnTimer);
  const p = $('#fv-body .dg-hint');
  if (!p) return;
  p.classList.toggle('bad', !!bad);
  p.textContent = bad || 'Click a cell and type its LaTeX. Enter: a new step under it. Arrows go from cell to cell; Alt+arrows move the line or the cell.';
}

function gridRow(grid, c, cols, it, k) {
  if (it.type === 'div') {
    const d = el('div', 'dg-div' + (it.dashed ? ' dashed' : ''));
    d.dataset.k = k; d.dataset.part = 'div'; d.tabIndex = -1;
    d.setAttribute('role', 'gridcell');
    d.setAttribute('aria-label', it.text ? 'Line across, with a text' : 'Line across');
    const t = el('span', 'dg-show');
    if (it.text) showMath(FV.src.slice(...it.text), t, false);
    d.append(t);
    grid.append(d);
    return;
  }
  const r = c.rows[it.row], src = FV.src;
  const under = r.below && /\\h(dash)?line/.test(src.slice(...r.below));
  const covered = new Set();
  cols.forEach((pos, i) => {
    if (covered.has(pos)) return;
    // a message over several columns stands in the first of them
    const x = r.cells.find((q) => q.pos === pos) || r.cells.find((q) => q.msg && q.span > 1 && q.pos < pos && q.pos + q.span > pos && !cols.includes(q.pos));
    const cell = el('div', 'dg-cell');
    cell.dataset.k = k; cell.dataset.pos = x ? x.pos : pos; cell.tabIndex = -1;
    cell.setAttribute('role', 'gridcell');
    if (x && x.span > 1) {
      const n = cols.filter((p) => p >= pos && p < x.pos + x.span);
      n.forEach((p) => covered.add(p));
      cell.style.gridColumn = `${i + 1} / span ${n.length}`;
    }
    if (under) cell.classList.add('ruled');
    if (r.blank) cell.classList.add('spacer');
    if (it.row === c.head) cell.classList.add('head');
    if (x && x.msg) message(cell, x, c);
    else {
      cell.dataset.part = 'step';
      const show = el('span', 'dg-show');
      if (!isEmpty(x)) {
        const t = cellText(src, x), ind = /^(\\(?:pcind|quad|qquad)(?![A-Za-z])\s*)+/.exec(t);
        if (ind) show.style.paddingLeft = ind[0].match(/\\/g).length * 1.2 + 'em';
        if (x.raw) { show.append(el('code', '', t)); cell.title = 'A comment stands inside: edit it in the LaTeX tab'; }
        else showMath(ind ? t.slice(ind[0].length) : t, show, c.cc || c.math);
      }
      cell.setAttribute('aria-label', isEmpty(x) ? 'Empty' : cellText(src, x));
      cell.append(show);
    }
    grid.append(cell);
  });
}
function message(cell, x, c) {
  const m = x.msg, src = FV.src;
  cell.classList.add('dg-msg', m.dir);
  cell.dataset.part = 'top';
  cell.setAttribute('aria-label', `Message ${m.dir === 'left' ? 'to the left' : m.dir === 'right' ? 'to the right' : 'both ways'}: ${m.top ? src.slice(m.top.a, m.top.b) : ''}`);
  for (const part of ['top', 'bottom']) {
    const s = el('span', 'dg-show dg-' + part), t = m[part];
    s.dataset.part = part;
    if (t) showMath(src.slice(t.a, t.b), s, t.math);
    if (part === 'bottom') cell.append(el('span', 'dg-arrow'));
    cell.append(s);
  }
}

// ---- the place chosen, and typing in it

const cellEl = (k, pos, part) => part === 'div' ? $(`#fv-body .dg-div[data-k="${k}"]`)
  : $(`#fv-body .dg-cell[data-k="${k}"][data-pos="${pos}"]`);
function choose(k, pos, part = 'step', focus = true) {
  for (const q of document.querySelectorAll('#fv-body .dg-on')) q.classList.remove('dg-on');
  const c = protocolNow();
  if (!c || !c.items.length) { PR.at = null; return null; }
  k = Math.max(0, Math.min(k, c.items.length - 1));
  let box;
  if (c.items[k].type === 'div') { part = 'div'; box = cellEl(k, 0, 'div'); }
  else {
    box = cellEl(k, pos, part) || $(`#fv-body .dg-cell[data-k="${k}"]`);
    if (box) pos = +box.dataset.pos;
    part = box && box.classList.contains('dg-msg') ? (part === 'bottom' ? 'bottom' : 'top') : 'step';
  }
  if (!box) return null;
  PR.at = { k, pos, part };
  box.classList.add('dg-on');
  if (focus) { box.focus({ preventScroll: true }); box.scrollIntoView({ block: 'nearest' }); }
  return box;
}
// The text of a place: { text, math, set(text) -> source | null }
function placeText(c, base, { k, pos, part }) {
  const it = c.items[k];
  if (part === 'div') return it.text ? { text: base.slice(...it.text), math: false, set: (t) => P.setDivider(base, c, k, t) } : null;
  const x = P.cellAt(c, it.row, pos);
  if (part === 'step') {
    if (x && x.raw) { say('A comment stands inside this cell: edit it in the LaTeX tab'); return null; }
    const math = c.cc || c.math;
    return { text: isEmpty(x) ? '' : cellText(base, x), math, set: (t) => P.setCell(base, c, it.row, pos, math ? t : dollars(t)) };
  }
  const m = x.msg, t = m[part], math = t ? t.math : true;
  return { text: t ? base.slice(t.a, t.b) : '', math, set: (v) => P.setText(base, c, it.row, pos, part, math ? v : dollars(v)) };
}
// x \gets y_1 typed as text without its dollars gets them
const dollars = (t) => (t.includes('$') || !/[\\_^]/.test(t.replace(/\\(text\w*|emph|&|%|#|_)(?![A-Za-z])/g, '')) || /\\(begin|item)/.test(t) ? t : `$${t.trim()}$`);

function editPlace(caret = 'end') {
  if (PR.edit || !PR.at) return;
  const at = { ...PR.at }, c = protocolNow(), base = FV.src;
  const p = placeText(c, base, at);
  if (!p) return;
  const box = cellEl(at.k, at.pos, at.part), show = at.part === 'top' || at.part === 'bottom' ? box.querySelector('.dg-' + at.part) : box.querySelector('.dg-show');
  const ta = el('textarea', 'dg-ta');
  ta.rows = 1; ta.spellcheck = false; ta.autocomplete = 'off'; ta.dataset.comp = '1';
  ta.setAttribute('aria-label', at.part === 'top' ? 'Text over the arrow' : at.part === 'bottom' ? 'Text under the arrow' : at.part === 'div' ? 'Text of the line' : 'LaTeX of this step');
  ta.placeholder = at.part === 'top' ? 'over the arrow' : at.part === 'bottom' ? 'under the arrow' : '';
  ta.value = p.text;
  show.hidden = true;
  show.after(ta);
  box.classList.add('editing');
  PR.edit = { ta, p, at, base, good: true, show };
  growGameText(ta);
  ta.focus({ preventScroll: true });
  if (caret === 'all') ta.select(); else ta.setSelectionRange(ta.value.length, ta.value.length);
  box.scrollIntoView({ block: 'nearest' });
  // a letter straight after \pcdo or \pcthen would make another command of it
  ta.addEventListener('beforeinput', (e) => {
    if (/^[a-z]/i.test(e.data || '') && ta.selectionStart === ta.selectionEnd && /\\pc(do|then)$/.test(ta.value.slice(0, ta.selectionStart))) ta.setRangeText(' ', ta.selectionStart, ta.selectionStart, 'end');
  });
  ta.addEventListener('input', (e) => { typed(); compUpdate(e.inputType === 'insertText'); });
}
function typed() {
  const { ta, p, base } = PR.edit;
  growGameText(ta);
  const bad = L.gameTextProblem(p.math ? 'proc' : 'title', p.math ? ta.value : dollars(ta.value));
  if (bad) warnSoon(() => { if (PR.edit && PR.edit.ta === ta) hint(bad); }); else hint(null);
  PR.edit.good = !bad;
  // a brace left open would take the rest of the protocol with it
  if (bad && /[{}$]/.test(bad)) return;
  const text = withLineEnds(ta.value, p.text), next = text === p.text ? base : p.set(text);
  if (next === null) { hint(Diagrams.why); return; }
  gameCheckpoint(ta);
  setSource(next);
  setProtocolPicture();
}
// Leave the field; false when what is in it cannot be kept.  force: the
// window closes, the last text that was whole stays.
function leaveEdit(force = false) {
  const e = PR.edit;
  if (!e) return true;
  if (!e.good && !force) { hint(L.gameTextProblem(e.p.math ? 'proc' : 'title', e.p.math ? e.ta.value : dollars(e.ta.value)) || Diagrams.why); e.ta.focus(); say('Not finished: ' + $('#fv-body .dg-hint').textContent); return false; }
  PR.edit = null;
  FV.lastEditor = null;
  compClose();
  const from = PR.at;
  if (!force || FV.tab === 'protocol') { e.ta.remove(); e.show.hidden = false; }
  PR.at = from;
  return true;
}
function redraw(at, edit) {
  if (at) PR.at = { pos: PR.at ? PR.at.pos : 0, part: 'step', ...at };
  showFigTab('protocol');
  if (PR.at && choose(PR.at.k, PR.at.pos, PR.at.part) && edit) editPlace(edit === true ? 'end' : edit);
}
// An edit of the lines.  change(src, protocol, place) -> source | null;
// then(protocol, place) -> the place chosen after it; edit: type there.
function act(change, then = null, edit = false) {
  if (!leaveEdit()) return false;
  const c = protocolNow();
  if (!c) return false;
  if (!PR.at) choose(c.items.length - 1, c.parties[0]);
  const at = PR.at, was = FV.src;
  Diagrams.why = '';
  const next = change(was, c, at);
  if (next === null || next === undefined) { say(Diagrams.why || 'That cannot be done here'); choose(at.k, at.pos, at.part); return false; }
  if (next === was) { choose(at.k, at.pos, at.part); return false; }
  gameCheckpoint();
  setSource(next);
  redraw(then ? then(protocolNow(), at) : at, edit);
  if (PR.edit) FV.lastEditor = PR.edit.ta;      // the line and what is typed in it are one step of Undo
  return true;
}
const party = (c, pos) => (c.parties.includes(pos) ? pos : c.parties.reduce((a, b) => (Math.abs(b - pos) < Math.abs(a - pos) ? b : a), c.parties[0] || 0));
// the row a new line goes under: that of a line across is the row above it
const rowOf = (c, k) => (c.items[k].type === 'div' ? c.items[k].row - 1 : c.items[k].row);
const itemOf = (c, r) => c.items.findIndex((it) => it.type === 'row' && it.row === r);
function newStep() {
  let r = 0, pos = 0;
  act((s, c, a) => { r = rowOf(c, a.k); pos = party(c, a.pos); return P.addStep(s, c, r, pos, ''); },
    (c) => ({ k: itemOf(c, r + 1), pos }), 'all');
  if (PR.edit) PR.edit.fresh = true;
}
function newMessage() {
  let r = 0, pos = 0;
  act((s, c, a) => {
    r = rowOf(c, a.k);
    const me = party(c, a.pos), i = c.parties.indexOf(me);
    // from this party to the next one, from the last one to the one before
    const link = c.links.includes(a.pos) ? a.pos : c.links.find((p) => p > me) !== undefined ? c.links.find((p) => p > me) : c.links[c.links.length - 1];
    const x = P.cellAt(c, c.items[a.k].row, a.pos);
    const dir = c.links.includes(a.pos) && x && x.msg ? (x.msg.dir === 'left' ? 'right' : 'left') : i === c.parties.length - 1 && i > 0 ? 'left' : 'right';
    pos = link === undefined ? 0 : link;
    return P.addMessage(s, c, r, pos, dir);
  }, (c) => { const k = itemOf(c, r + 1), m = c.rows[r + 1].cells.find((x) => x.msg); return { k, pos: m ? m.pos : pos, part: 'top' }; }, true);
}
function ruleHere() { act((s, c, a) => P.rule(s, c, rowOf(c, a.k))); }
function phaseHere() { act((s, c, a) => P.divider(s, c, rowOf(c, a.k), 'Phase'), (c, a) => ({ k: a.k + 1, part: 'div' }), 'all'); }
function frameHere() { act((s, c, a) => (c.items[a.k].type === 'div' ? null : P.frame(s, c, c.items[a.k].row, a.pos))); }
function blockHere(kind) { act((s, c, a) => { const r = rowOf(c, a.k); return P.block(s, c, r, r, party(c, a.pos), kind); }, (c, a) => ({ k: a.k, pos: party(c, a.pos), part: 'step' }), true); }
function turnArrow() { act((s, c, a) => P.turn(s, c, c.items[a.k].row, a.pos)); }
function moveLine(dir) { act((s, c, a) => P.move(s, c, a.k, dir), (c, a) => ({ ...a, k: a.k + dir })); }
function moveCell(dir) {
  act((s, c, a) => P.shift(s, c, c.items[a.k].row, a.pos, dir),
    (c, a) => { const list = c.links.includes(a.pos) ? c.links : c.parties; return { ...a, pos: list[list.indexOf(a.pos) + dir] }; });
}
// The step or message goes; its line goes with it when nothing else is on it.
function deleteLineHere() {
  act((s, c, a) => {
    const it = c.items[a.k];
    if (it.type === 'row') {
      const x = P.cellAt(c, it.row, a.pos), others = c.rows[it.row].cells.some((q) => q !== x && !isEmpty(q));
      if (others) return isEmpty(x) ? s : P.setCell(s, c, it.row, a.pos, '');
      if (c.items.length < 2) { Diagrams.why = 'A protocol keeps one line'; return null; }
    }
    return P.remove(s, c, a.k);
  }, (c, a) => ({ ...a, k: Math.min(a.k, c.items.length - 1) }));
}
function addParty() {
  act((s, c) => P.addParty(s, c, c.cc ? '\\textbf{Party}' : c.math ? '\\text{Party}' : '\\textbf{Party}'),
    (c) => ({ k: itemOf(c, c.head), pos: c.parties[c.parties.length - 1] }), 'all');
}
function dropParty() {
  act((s, c, a) => P.removeParty(s, c, c.parties.indexOf(party(c, a.pos))), (c, a) => ({ ...a, pos: c.parties[0] }));
}

function step(dk, dx) {
  const c = protocolNow(), at = PR.at;
  if (!c) return;
  if (!at) { choose(0, c.parties[0]); return; }
  if (dk) {
    // from the text over an arrow to the one under it, then to the next line
    if (at.part === 'top' && dk > 0) { choose(at.k, at.pos, 'bottom'); return; }
    if (at.part === 'bottom' && dk < 0) { choose(at.k, at.pos, 'top'); return; }
    const k = at.k + dk;
    if (k >= 0 && k < c.items.length) choose(k, at.pos, dk < 0 ? 'bottom' : 'top');
    return;
  }
  const row = [...document.querySelectorAll(`#fv-body .dg-cell[data-k="${at.k}"]`)], i = row.findIndex((q) => +q.dataset.pos === at.pos);
  if (row[i + dx]) choose(at.k, +row[i + dx].dataset.pos);
}

// the commands with a key work while a cell or the source is typed in, too
addEventListener('keydown', (e) => {
  if (e.isComposing || !e.target.dataset || !e.target.dataset.comp || !(inTab('protocol') || inTab('drawing'))) return;
  const k = keyName(e), d = ACTION_DEFS.find(([id, , , keys]) => id.startsWith('diagram-') && (USER_KEYS[id] || keys).includes(k));
  if (d) { e.preventDefault(); e.stopImmediatePropagation(); d[4](); }
}, true);
const inTab = (id) => FV.tab === id && !$('#figview').hidden;
addEventListener('keydown', (e) => {
  if (!inTab('protocol') || e.isComposing || e.ctrlKey || e.metaKey) return;
  const cell = e.target.closest && e.target.closest('#fv-body .dg-cell, #fv-body .dg-div');
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  const ed = PR.edit;
  if (ed && e.target === ed.ta) {
    if (COMP.open) {
      if (e.key === 'Enter') compClose();
      else if (/^(ArrowUp|ArrowDown|Tab|Escape)$/.test(e.key)) return;
    }
    // a line begun and not wanted
    if (e.key === 'Escape' && ed.fresh && !ed.ta.value.trim()) { stop(); leaveEdit(); undoGame(); if (PR.at) choose(PR.at.k - 1, PR.at.pos); return; }
    if (e.key === 'Escape') { stop(); if (!ed.good) { ed.good = true; } if (leaveEdit()) redraw(); return; }
    if (e.key === 'Enter' && !e.altKey && !e.shiftKey) { stop(); if (ed.at.part === 'step') newStep(); else if (leaveEdit()) redraw(); return; }
    if (e.key === 'Tab') { stop(); if (leaveEdit()) { redraw(); if (ed.at.part === 'top' && !e.shiftKey) choose(ed.at.k, ed.at.pos, 'bottom'); else if (ed.at.part === 'bottom' && e.shiftKey) choose(ed.at.k, ed.at.pos, 'top'); else step(0, e.shiftKey ? -1 : 1); editPlace(); } return; }
    if (e.altKey && /^Arrow/.test(e.key)) { stop(); if (/Up|Down/.test(e.key)) moveLine(e.key === 'ArrowUp' ? -1 : 1); else moveCell(e.key === 'ArrowLeft' ? -1 : 1); return; }
    if (/^Arrow(Up|Down)$/.test(e.key) && !e.altKey && !e.shiftKey && !ed.ta.value.includes('\n')) { stop(); if (leaveEdit()) { redraw(); step(e.key === 'ArrowUp' ? -1 : 1, 0); editPlace(); } }
    return;
  }
  if (e.target === $('#fv-body') && /^(Arrow\w+|Enter)$/.test(e.key) && !e.altKey) { stop(); const c = protocolNow(); if (c) choose(PR.at ? PR.at.k : 0, PR.at ? PR.at.pos : c.parties[0], PR.at ? PR.at.part : 'step'); return; }
  if (!cell) return;
  if (e.altKey && /^Arrow/.test(e.key)) { stop(); if (/Up|Down/.test(e.key)) moveLine(e.key === 'ArrowUp' ? -1 : 1); else moveCell(e.key === 'ArrowLeft' ? -1 : 1); return; }
  if (e.altKey) return;
  if (/^Arrow/.test(e.key)) { stop(); step({ ArrowUp: -1, ArrowDown: 1 }[e.key] || 0, { ArrowLeft: -1, ArrowRight: 1 }[e.key] || 0); return; }
  if (e.key === 'Enter' || e.key === 'F2') { stop(); editPlace(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { stop(); deleteLineHere(); return; }
  if (e.key.length === 1) { e.stopImmediatePropagation(); editPlace(); }     // typing goes into the cell
}, true);
$('#fv-body').addEventListener('mousedown', (e) => {
  if (!inTab('protocol') || e.button) return;
  const box = e.target.closest('.dg-cell, .dg-div');
  if (!box) return;
  if (PR.edit && e.target === PR.edit.ta) return;
  e.preventDefault();
  const part = e.target.closest('[data-part]');
  const k = +box.dataset.k, pos = +(box.dataset.pos || 0);
  let want = part ? part.dataset.part : 'step';
  // under the arrow: its lower half
  if (box.classList.contains('dg-msg')) { const r = box.querySelector('.dg-arrow').getBoundingClientRect(); want = e.clientY > r.bottom ? 'bottom' : 'top'; }
  if (PR.edit) { if (!leaveEdit()) return; redraw(); }
  choose(k, pos, want);
  editPlace();
});

function setProtocolPicture() {
  const c = protocolNow(), state = $('#fv-body .dg-state'), img = $('#fv-body .dg-picture img');
  if (!c || !state) return;
  const plain = FV.src.slice(c.start, c.end), from = c.start;
  // the last picture stays until the new one is there
  if (img.hidden && PR.shown && PR.shown.start === from) { img.src = PR.shown.png; img.style.width = PR.shown.width; img.hidden = false; }
  state.textContent = 'Typesetting…';
  quickBuild({ src: plain, plain, settings: Diagrams.settings(FV.src, c.start) }, (res) => {
    if (!img.isConnected) return;
    if (res.png) { img.src = res.png; img.hidden = false; img.style.width = res.w * 1.5 + 'px'; PR.shown = { start: from, png: res.png, width: img.style.width }; }
    img.classList.toggle('stale', !res.ok);
    state.textContent = res.ok ? 'As LaTeX sets it' : res.errors.length ? 'LaTeX stopped at an error' : 'No picture';
    const row = (line) => {       // the item the error's line belongs to
      const at = from + plain.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0), end = from + plain.split('\n').slice(0, line).join('\n').length;
      const d = protocolNow();
      return d ? d.items.findIndex((it) => { const [a, b] = it.type === 'div' ? [it.a, it.b] : [d.rows[it.row].core[0], d.rows[it.row].end]; return b >= at && a <= end; }) : -1;
    };
    for (const q of document.querySelectorAll('#fv-body .dg-bad')) q.classList.remove('dg-bad');
    for (const e of res.errors || []) if (e.line) for (const q of document.querySelectorAll(`#fv-body [data-k="${row(e.line)}"]`)) q.classList.add('dg-bad');
    errorList($('#fv-body .dg-errors'), res.errors, (line) => { const k = row(line); if (k >= 0 && leaveEdit()) { redraw(); choose(k, PR.at ? PR.at.pos : 0); } });
  });
}

addFigTab({
  id: 'protocol', label: 'Protocol',
  has: (src) => Diagrams.protocols(src, PR.start).length > 0,
  first: (src) => { PR.which = 0; PR.start = -1; PR.at = null; PR.shown = null; return Diagrams.protocols(src).some((c) => c.messages); },
  draw: (body) => { drawProtocol(body); if (!PR.at) requestAnimationFrame(() => { if (inTab('protocol') && !PR.edit && !$('#fv-body').contains(document.activeElement)) $('#fv-body').focus({ preventScroll: true }); }); },
  leave: () => { leaveEdit(true); stopQuick(); },
  preview: pagePicture,
});

// ------------------------------------------------------------- Drawing

// which: the picture shown; base: where it starts; len: its length now; geo:
// where its nodes are, from the last build; sel: { node } or { edge }
const DR = { which: 0, start: 0, len: 0, pic: null, geo: null, scale: 1, sel: null, joining: null, drag: null };
const drawingNow = () => Diagrams.pictures(FV.src).find((p) => p.start === DR.start) || null;
const NOTES = {
  tikzcd: 'A commutative diagram is a grid of cells: edit it in the source, and the picture follows.',
  other: 'This kind of picture is edited in its source; the picture follows.',
};

function drawDrawing(body) {
  const all = Diagrams.pictures(FV.src);
  DR.which = Math.max(0, Math.min(DR.which, all.length - 1));
  const p = all[DR.which], wrap = el('div', 'dg');
  body.append(wrap);
  DR.drag = null; DR.joining = null;
  if (!p) { wrap.append(el('p', 'small', 'No picture here.')); return; }
  DR.start = p.start; DR.len = p.end - p.start; DR.pic = p;
  const bar = el('div', 'dg-bar');
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Drawing');
  const pick = chooser(all, DR.which, (d, i) => `Picture ${i + 1}`, (i) => { DR.which = i; DR.sel = null; DR.geo = null; showFigTab('drawing'); });
  if (pick) bar.append(pick);
  if (p.env === 'tikzpicture') {
    bar.append(
      button('+ Node', 'A new node beside the one chosen, drawn like it (N in the picture; or double-click an empty place)', () => addNode()),
      button('Connect', 'A line from the node chosen to the next one you click (C in the picture)', () => joinFrom(), 'dg-join'),
      button('⇄ Turn', 'Turn the chosen line round (Ctrl+Alt+Shift+T)', () => turnLine(), 'dg-turn'),
      button('Delete', 'Delete the node or line chosen (Delete)', () => deleteChosen(), 'dg-del'));
    const f = el('label', 'dg-label');
    const inp = el('input'); inp.type = 'text'; inp.spellcheck = false; inp.dataset.comp = '1'; inp.disabled = true;
    inp.setAttribute('aria-label', 'Label of the node or line chosen');
    inp.addEventListener('input', () => labelTyped(inp));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); FV.lastEditor = null; focusChosen(); } });
    inp.addEventListener('blur', () => { FV.lastEditor = null; });
    f.append('Label', inp);
    bar.append(f);
  }
  const note = el('p', 'small dg-hint');
  const both = el('div', 'dg-both dg-drawing');
  const left = el('div', 'dg-stage');
  const canvas = el('div', 'dg-canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'group'); canvas.setAttribute('aria-label', 'The picture. Tab goes from node to node, arrows move the node.');
  const img = el('img'); img.alt = 'The picture as LaTeX draws it'; img.hidden = true; img.draggable = false;
  const lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); lines.classList.add('dg-lines');
  canvas.append(img, lines);
  const state = el('div', 'small dg-state'); state.setAttribute('role', 'status');
  left.append(state, canvas);
  const right = el('div', 'dg-source');
  const code = el('div', 'dg-code'), nums = el('div', 'dg-nums'), ta = el('textarea', 'dg-src');
  nums.setAttribute('aria-hidden', 'true');
  ta.value = FV.src.slice(p.start, p.end); ta.spellcheck = false; ta.wrap = 'off'; ta.dataset.comp = '1';
  ta.setAttribute('aria-label', 'LaTeX of the picture');
  ta.addEventListener('scroll', () => { nums.scrollTop = ta.scrollTop; });
  ta.addEventListener('input', (e) => { sourceTyped(ta); compUpdate(e.inputType === 'insertText'); });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !COMP.open) { e.preventDefault(); e.stopPropagation(); canvas.focus(); } });
  code.append(nums, ta);
  const errs = el('div', 'dg-errors'); errs.hidden = true;
  right.append(errs, code);
  both.append(left, right);
  wrap.append(bar, note, both);
  canvas.addEventListener('dblclick', (e) => {
    const on = document.elementFromPoint(e.clientX, e.clientY) || e.target;      // drawn again between the clicks, perhaps
    if (on.closest('.dg-node, .dg-edge')) { const f = $('#fv-body .dg-label input'); if (!f.disabled) { f.focus(); f.select(); } return; }
    const at = placeOf(e);
    if (at && DR.pic.env === 'tikzpicture') addNode(at);
  });
  canvas.addEventListener('mousedown', (e) => { if (e.target === canvas || e.target === img) { if (DR.joining !== null) stopJoin(); select(null); canvas.focus({ preventScroll: true }); } });
  number();
  drawingNote();
  if (DR.geo) showGeometry();
  build(0);
}

function number(errors = null) {
  const nums = $('#fv-body .dg-nums'), ta = $('#fv-body textarea.dg-src');
  if (!nums) return;
  if (errors) DR.errors = errors;
  const n = ta.value.split('\n').length, bad = new Set((DR.errors || []).map((e) => e.line));
  const on = chosenLines();
  nums.textContent = '';
  for (let i = 1; i <= n; i++) nums.append(el('div', (bad.has(i) ? 'bad ' : '') + (on && i >= on[0] && i <= on[1] ? 'on' : ''), String(i)));
  nums.scrollTop = ta.scrollTop;
}
const lineAt = (offset) => FV.src.slice(DR.start, offset).split('\n').length;
function chosen() {
  if (!DR.sel || !DR.pic) return null;
  return DR.sel.node !== undefined ? DR.pic.nodes[DR.sel.node] : DR.pic.edges[DR.sel.edge];
}
function chosenLines() { const x = chosen(); return x ? [lineAt(x.st.a), lineAt(x.st.b)] : null; }
function drawingNote(bad = null) {
  const p = DR.pic, note = $('#fv-body .dg-hint'), x = chosen();
  if (!note) return;
  clearTimeout(warnTimer);
  note.classList.toggle('bad', !!bad);
  let t = bad;
  if (!t && !p) t = 'The picture has no end: its \\begin and \\end do not match.';
  if (!t && p.env !== 'tikzpicture') t = NOTES[p.env] || NOTES.other;
  if (!t && DR.joining !== null) t = 'Click the node the line goes to (Tab and Enter from the keyboard), or press Esc.';
  if (!t && x && DR.sel.node !== undefined) t = T.stuck(x) ? `${nodeName(x)}. ${T.stuck(x)}.` : `${nodeName(x)}: drag it, or move it with the arrows. Enter: its label.`;
  if (!t && x) t = `Line from ${x.from} to ${x.to}. Enter: its label.`;
  if (!t && !p.nodes.length) t = 'No node here can be moved on the picture (it is drawn with fixed lines, loops or macros): edit its source.';
  if (!t) t = 'Drag a node to move it, double-click it for its label.' + (p.other ? ` ${p.other === 1 ? 'One part' : p.other + ' parts'} of this picture (fixed lines, loops, macros) can only be edited in the source.` : '');
  note.textContent = t;
}
const nodeName = (n) => 'Node ' + (n.name || (n.label ? FV.src.slice(...n.label) : '') || 'without a name');

// The source of the picture was changed by an edit on the picture.
function changeDrawing(next, sel = undefined, keep = null) {
  if (next === null || next === undefined) { say(Diagrams.why || 'That cannot be done here'); return false; }
  if (next === FV.src) return false;
  gameCheckpoint(keep);
  const was = DR.pic;
  setSource(next);
  readDrawing(was);
  if (sel !== undefined) DR.sel = sel;
  const ta = $('#fv-body textarea.dg-src');
  if (ta && document.activeElement !== ta) { const top = ta.scrollTop; ta.value = FV.src.slice(DR.start, DR.start + DR.len); ta.scrollTop = top; }
  DR.errors = [];
  showGeometry(); number(); drawingNote();
  build(150);
  return true;
}
// read the picture again; the places known stay with their nodes
function readDrawing(was) {
  const now = drawingNow();
  DR.pic = now;
  if (!now) return;
  DR.len = now.end - now.start;
  if (!DR.geo || !was) return;
  const at = {};
  for (const [k, v] of Object.entries(DR.geo.at)) if (/^peB/.test(k)) at[k] = v;
  const same = (list, mine, key) => list.forEach((n, i) => {
    const old = key(n) ? mine.find((m) => key(m) === key(n)) : list.length === mine.length ? mine[i] : null;
    const v = old && DR.geo.at[(n.label !== undefined && n.st && !n.op ? 'peN' : 'peE') + old.i];
    if (v) at[(n.op ? 'peE' : 'peN') + i] = v;
  });
  same(now.nodes, was.nodes, (n) => n.name);
  same(now.edges, was.edges, (e) => `${e.from} ${e.op} ${e.to}`);
  DR.geo = { ...DR.geo, at };
}
function sourceTyped(ta) {
  gameCheckpoint(ta);
  // a pause ends the step that one Undo takes back
  clearTimeout(DR.pause);
  DR.pause = setTimeout(() => { if (FV.lastEditor === ta) FV.lastEditor = null; }, 1200);
  const was = DR.pic, len = DR.len;
  const now = withLineEnds(ta.value, FV.src.slice(DR.start, DR.start + len));
  setSource(splice(FV.src, DR.start, DR.start + len, now));
  DR.len = now.length;
  readDrawing(was);
  DR.len = now.length;
  const x = DR.sel;
  if (x && (!DR.pic || !(x.node !== undefined ? DR.pic.nodes[x.node] : DR.pic.edges[x.edge]))) DR.sel = null;
  DR.errors = [];
  showGeometry(); number(); drawingNote();
  build(600);
}

function build(wait) {
  const p = DR.pic, state = $('#fv-body .dg-state');
  if (!state) return;
  if (!p) { state.textContent = ''; stopQuick(); return; }
  const plain = FV.src.slice(p.start, p.end), start = DR.start;
  state.textContent = 'Typesetting…';
  quickBuild({ src: T.probed(FV.src, p), plain, settings: Diagrams.settings(FV.src, p.start) }, (res) => {
    const img = $('#fv-body .dg-canvas img');
    if (!img || start !== DR.start) return;
    state.textContent = res.ok ? '' : res.errors.length ? 'LaTeX stopped at an error: the picture may be incomplete' : 'No picture';
    // while a node is held, the picture under it stays as it is
    const show = () => {
    if (res.ok || !DR.geo) {
      if (res.png) { DR.geo = { at: res.at || {}, box: res.box, w: res.w, h: res.h, png: res.png }; }
    }
    showGeometry();
    };
    if (DR.drag) DR.drag.late = show; else show();
    number(res.errors || []);
    errorList($('#fv-body .dg-errors'), res.errors, (line) => goToLine(line));
  }, wait);
}
function goToLine(line) {
  const ta = $('#fv-body textarea.dg-src'), rows = ta.value.split('\n');
  const a = rows.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
  ta.focus(); ta.setSelectionRange(a, a + (rows[line - 1] || '').length);
  ta.scrollTop = Math.max(0, (line - 4) * parseFloat(getComputedStyle(ta).lineHeight));
}

// ---- the picture and what can be taken hold of on it

const ROOM = 28;       // white space around the picture in the canvas, in px (diagrams.css): a node can be dragged there
const BORDER = 2;      // of the page around the picture, in pt (PreviewBorder)
// pt of the picture -> px in the canvas, and back
const px = (x, y) => { const g = DR.geo; return [(x - g.box[0] + BORDER) * DR.scale + ROOM, (g.box[3] - y + BORDER) * DR.scale + ROOM]; };
function placeOf(e) {
  const g = DR.geo;
  if (!g || !g.box) return null;
  const r = $('#fv-body .dg-canvas img').getBoundingClientRect();
  return [(e.clientX - r.left) / DR.scale + g.box[0] - BORDER, g.box[3] + BORDER - (e.clientY - r.top) / DR.scale];
}
function rectOf(i) {
  const a = DR.geo.at['peN' + i];
  if (!a || !a.center) return null;
  const xs = Object.values(a).map((q) => q[0]), ys = Object.values(a).map((q) => q[1]);
  return { x: a.center[0], y: a.center[1], x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}
function showGeometry() {
  const canvas = $('#fv-body .dg-canvas'), g = DR.geo;
  if (!canvas) return;
  const img = canvas.querySelector('img'), had = canvas.contains(document.activeElement) && document.activeElement !== canvas;
  for (const n of canvas.querySelectorAll('.dg-node, .dg-edge')) n.remove();
  canvas.querySelector('.dg-lines').textContent = '';
  chosenTools();
  if (!g) return;
  const room = canvas.parentElement.clientWidth - 2 - 2 * ROOM;
  DR.scale = Math.min(2, Math.max(0.6, room / g.w));
  if (img.src !== g.png) img.src = g.png;
  img.hidden = false;
  img.style.width = g.w * DR.scale + 'px'; img.style.height = g.h * DR.scale + 'px';
  if (!g.box || !DR.pic || DR.pic.env !== 'tikzpicture') return;
  // the page is the picture with its border; if not (trim, overlay), its places are not known
  if (Math.abs(g.box[2] - g.box[0] + 2 * BORDER - g.w) > 2 || Math.abs(g.box[3] - g.box[1] + 2 * BORDER - g.h) > 2) return;
  for (const n of DR.pic.nodes) {
    const r = rectOf(n.i);
    if (!r) continue;
    const b = el('button', 'dg-node'), [x0, y0] = px(r.x0, r.y1), [x1, y1] = px(r.x1, r.y0);
    const w = Math.max(16, x1 - x0), h = Math.max(16, y1 - y0);
    b.type = 'button'; b.dataset.i = n.i;
    b.style.cssText = `left:${(x0 + x1 - w) / 2}px;top:${(y0 + y1 - h) / 2}px;width:${w}px;height:${h}px`;
    b.setAttribute('aria-label', nodeName(n));
    if (T.stuck(n)) b.classList.add('stuck');
    if (DR.sel && DR.sel.node === n.i) b.classList.add('on');
    b.addEventListener('pointerdown', (e) => startDrag(e, n.i, b));
    b.addEventListener('focus', () => { if (DR.joining === null && !(DR.sel && DR.sel.node === n.i)) select({ node: n.i }); });
    canvas.append(b);
  }
  for (const e of DR.pic.edges) {
    const a = DR.geo.at['peE' + e.i];
    if (!a || !a.center) continue;
    const [x, y] = px(...a.center), b = el('button', 'dg-edge');
    b.type = 'button'; b.dataset.i = e.i;
    b.style.left = x + 'px'; b.style.top = y + 'px';
    b.setAttribute('aria-label', `Line from ${e.from} to ${e.to}`);
    if (DR.sel && DR.sel.edge === e.i) b.classList.add('on');
    b.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ev.stopPropagation(); if (DR.joining === null) select({ edge: e.i }, true); });
    b.addEventListener('focus', () => { if (DR.joining === null && !(DR.sel && DR.sel.edge === e.i)) select({ edge: e.i }); });
    canvas.append(b);
  }
  if (had) focusChosen();
}
const chosenEl = () => !DR.sel ? null : DR.sel.node !== undefined ? $(`#fv-body .dg-node[data-i="${DR.sel.node}"]`) : $(`#fv-body .dg-edge[data-i="${DR.sel.edge}"]`);
function focusChosen() { const b = chosenEl() || $('#fv-body .dg-canvas'); if (b) b.focus({ preventScroll: true }); }
function select(sel, focus = false) {
  DR.sel = sel;
  for (const b of document.querySelectorAll('#fv-body .dg-node, #fv-body .dg-edge')) b.classList.remove('on');
  const b = chosenEl();
  if (b) { b.classList.add('on'); if (focus) b.focus({ preventScroll: true }); }
  chosenTools(); number(); drawingNote();
  // its line in the source comes into view
  const on = chosenLines(), ta = $('#fv-body textarea.dg-src');
  if (on && ta && document.activeElement !== ta) {
    const h = parseFloat(getComputedStyle(ta).lineHeight), y = (on[0] - 1) * h;
    if (y < ta.scrollTop || y > ta.scrollTop + ta.clientHeight - 2 * h) ta.scrollTop = Math.max(0, y - 2 * h);
  }
}
function chosenTools() {
  const f = $('#fv-body .dg-label input'), x = chosen();
  if (!f) return;
  const node = x && DR.sel.node !== undefined, edge = x && !node;
  const label = node ? x.label : edge ? (x.labels.find((l) => l.label) || {}).label : null;
  const src = label ? FV.src.slice(...label) : '', note = hasNote(src);     // (a comment cannot stand in one line)
  f.disabled = !x || node && !x.label || note;
  f.title = note ? 'A comment stands inside this label: edit it in the source' : '';
  if (document.activeElement !== f) f.value = src.replace(/\s+/g, ' ');
  $('#fv-body .dg-join').disabled = !node;
  $('#fv-body .dg-turn').disabled = !edge;
  $('#fv-body .dg-del').disabled = !x;
}
function labelTyped(f) {
  const x = chosen();
  if (!x) return;
  const bad = L.gameTextProblem('title', dollars(f.value));
  if (bad) { warnSoon(() => { if (document.activeElement === f) drawingNote(bad); }); return; }
  drawingNote();
  const at = DR.sel.node !== undefined ? x.label : (x.labels.find((l) => l.label) || {}).label;
  // (the box shows the outer spaces too: only a label over several lines keeps its lines)
  const text = at && /\n/.test(FV.src.slice(...at)) ? intoSource(FV.src.slice(...at), f.value) : f.value;
  const next = DR.sel.node !== undefined ? T.setLabel(FV.src, x, text) : T.setEdgeLabel(FV.src, x, text);
  if (next === null) { drawingNote(Diagrams.why); return; }
  changeDrawing(next, undefined, f);
}

// pt on the page -> along the axes of the node's coordinates
function toAxes(n, dx, dy) {
  const at = DR.geo.at, k = 'peB' + (n.st.scope >= 0 ? n.st.scope : 'T');
  const get = (s) => at[k + s] && at[k + s].center;
  const o = get('o'), solve = (p, q) => {
    if (!o || !p || !q) return null;
    const [a, c, b, d] = [p[0] - o[0], p[1] - o[1], q[0] - o[0], q[1] - o[1]], det = a * d - b * c;
    return Math.abs(det) < 1e-6 ? null : [(dx * d - b * dy) / det, (a * dy - c * dx) / det];
  };
  const u = solve(get('x'), get('y')), c = solve(get('c'), get('d'));
  if (!u || !c) return { u: dx / T.PT.cm, v: dy / T.PT.cm, cx: dx / T.PT.cm, cy: dy / T.PT.cm, px: dx, py: dy };
  return { u: u[0], v: u[1], cx: c[0], cy: c[1], px: dx, py: dy };
}
function startDrag(e, i, b) {
  if (e.button) return;
  e.preventDefault();
  if (DR.joining !== null) { finishJoin(i); return; }
  select({ node: i }, true);
  const n = DR.pic.nodes[i];
  if (T.stuck(n)) return;
  const x0 = e.clientX, y0 = e.clientY, rect = rectOf(i);
  DR.drag = { i, dx: 0, dy: 0 };
  b.setPointerCapture(e.pointerId);
  const move = (m) => {
    let dx = (m.clientX - x0) / DR.scale, dy = -(m.clientY - y0) / DR.scale;
    if (Math.hypot(dx, dy) * DR.scale < 3 && !DR.drag.on) return;
    DR.drag.on = true;
    b.parentElement.style.overflow = 'hidden';     // no scrollbar comes and goes
    // in line with another node: it holds there
    const guides = [];
    if (!m.altKey) for (const [ax, d] of [['x', dx], ['y', dy]]) {
      let best = null;
      for (const q of DR.pic.nodes) { const r = q.i !== i && rectOf(q.i); if (r && Math.abs(r[ax] - rect[ax] - d) * DR.scale < 6 && (best === null || Math.abs(r[ax] - rect[ax] - d) < Math.abs(best - rect[ax] - d))) best = r[ax]; }
      if (best !== null) { if (ax === 'x') dx = best - rect.x; else dy = best - rect.y; guides.push([ax, best]); }
    }
    DR.drag.dx = dx; DR.drag.dy = dy;
    b.style.transform = `translate(${dx * DR.scale}px, ${-dy * DR.scale}px)`;
    dragLines(n, rect, dx, dy, guides);
  };
  const up = (m) => {
    b.removeEventListener('pointermove', move); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up);
    const d = DR.drag;
    DR.drag = null;
    b.parentElement.style.overflow = '';
    if (d && d.late) d.late();
    // a click without a move draws nothing again: a second click must find the same node
    if (!d || !d.on) return;
    if (m.type === 'pointercancel') { showGeometry(); return; }
    moveNode(i, d.dx, d.dy, m.altKey);
  };
  b.addEventListener('pointermove', move); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
}
function dragLines(n, r, dx, dy, guides) {
  const svg = $('#fv-body .dg-lines');
  svg.textContent = '';
  const add = (x1, y1, x2, y2, cls) => {
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    for (const [k, v] of Object.entries({ x1, y1, x2, y2, class: cls })) l.setAttribute(k, v);
    svg.append(l);
  };
  for (const e of DR.pic.edges) if (n.name && (e.from === n.name || e.to === n.name)) {
    const q = DR.pic.nodes.find((m) => m.name === (e.from === n.name ? e.to : e.from)), o = q && rectOf(q.i);
    if (o) add(...px(r.x + dx, r.y + dy), ...px(o.x, o.y), 'edge');
  }
  const g = DR.geo;
  for (const [ax, v] of guides) if (ax === 'x') add(...px(v, g.box[3] + 200), ...px(v, g.box[1] - 200), 'guide'); else add(...px(g.box[0] - 400, v), ...px(g.box[2] + 400, v), 'guide');
}
function moveNode(i, dx, dy, free = false) {
  const n = DR.pic.nodes[i];
  const next = T.move(FV.src, DR.pic, n, toAxes(n, dx, dy), free);
  if (next === FV.src) { showGeometry(); focusChosen(); return; }      // less than a step
  const a = DR.geo.at['peN' + i];
  if (next && a) DR.geo = { ...DR.geo, at: { ...DR.geo.at, ['peN' + i]: Object.fromEntries(Object.entries(a).map(([k, q]) => [k, [q[0] + dx, q[1] + dy]])) } };
  if (changeDrawing(next)) focusChosen(); else showGeometry();
}
// by the keyboard: one step of the author's numbers
function nudge(ax, ay, far) {
  const n = chosen();
  if (!n || DR.sel.node === undefined || !DR.geo) return;
  if (T.stuck(n)) { say(T.stuck(n)); return; }
  const unit = n.place.type === 'at' ? n.place.x.unit : '', at = DR.geo.at, k = 'peB' + (n.st.scope >= 0 ? n.st.scope : 'T');
  const by = (n.place.type === 'rel' ? 0.1 : T.step(FV.src, DR.pic, unit)) * (far ? 5 : 1);
  const vec = (s) => (at[k + 'o'] && at[k + s] ? [at[k + s].center[0] - at[k + 'o'].center[0], at[k + s].center[1] - at[k + 'o'].center[1]] : null);
  let dx, dy;
  if (n.place.type === 'rel') { dx = ax * by * T.PT.cm; dy = ay * by * T.PT.cm; }
  else {
    const f = unit ? T.PT[unit] / T.PT.cm : 1, v = ax ? vec(unit ? 'c' : 'x') : vec(unit ? 'd' : 'y');
    if (!v) return;
    dx = v[0] * by * f * (ax || ay); dy = v[1] * by * f * (ax || ay);
  }
  moveNode(DR.sel.node, dx, dy);
}

function addNode(at = null) {
  if (!DR.pic) return;
  const from = DR.sel && DR.sel.node !== undefined ? DR.pic.nodes[DR.sel.node] : [...DR.pic.nodes].reverse().find((n) => !n.inPath && n.kind === 'node');
  const r = from && DR.geo && rectOf(from.i);
  let d = { u: 2, v: 0, cx: 2, cy: 0, px: 57, py: 0 }, to = null;
  if (r) {
    if (at) to = [at[0] - r.x, at[1] - r.y];
    else {        // beside it, where nothing stands yet
      const far = Math.max(1.6 * (r.x1 - r.x0), 1.6 * (r.y1 - r.y0), 2 * T.PT.cm);
      const free = ([x, y]) => DR.pic.nodes.every((n) => { const q = rectOf(n.i); return !q || Math.hypot(q.x - r.x - x, q.y - r.y - y) > far * 0.6; });
      to = [[far, 0], [0, -far], [-far, 0], [0, far], [far, -far], [2 * far, 0]].find(free) || [far, far];
    }
    d = toAxes(from, ...to);
  }
  const out = T.addNode(FV.src, DR.pic, from || null, d, 'New');
  if (!out) { say(Diagrams.why); return; }
  if (!changeDrawing(out.src)) return;
  const n = DR.pic.nodes.find((q) => q.name === out.name);
  if (n) {
    if (r && to) DR.geo.at['peN' + n.i] = { center: [r.x + to[0], r.y + to[1]], west: [r.x + to[0] - 12, r.y + to[1]], east: [r.x + to[0] + 12, r.y + to[1]] };
    showGeometry(); select({ node: n.i });
    const f = $('#fv-body .dg-label input');
    f.focus(); f.select();
    FV.lastEditor = f;      // the node and its label are one step of Undo
  }
}
function joinFrom() {
  if (!DR.sel || DR.sel.node === undefined) { say('Choose the node the line starts from first'); return; }
  DR.joining = DR.sel.node;
  $('#fv-body .dg-canvas').classList.add('joining');
  drawingNote(); focusChosen();
}
function stopJoin() { DR.joining = null; $('#fv-body .dg-canvas').classList.remove('joining'); drawingNote(); }
function finishJoin(i) {
  const a = DR.pic.nodes[DR.joining], b = DR.pic.nodes[i];
  stopJoin();
  if (a === b) { say('A line needs two nodes'); return; }
  const same = a.name && b.name && DR.pic.edges.find((q) => q.from === a.name && q.to === b.name);
  if (same) { say('A line goes from the one node to the other already'); select({ edge: same.i }, true); return; }
  const had = DR.pic.edges.length;
  if (!changeDrawing(T.connect(FV.src, DR.pic, a, b))) return;
  const names = [DR.pic.nodes[a.i], DR.pic.nodes[b.i]].map((n) => n && n.name);
  const e = [...DR.pic.edges].reverse().find((q) => q.from === names[0] && q.to === names[1]);
  if (e && DR.pic.edges.length > had) {
    const [p, q] = [rectOf(a.i), rectOf(b.i)];
    if (p && q) DR.geo.at['peE' + e.i] = { center: [(p.x + q.x) / 2, (p.y + q.y) / 2] };
    showGeometry(); select({ edge: e.i }, true);
  }
}
function turnLine() {
  const e = chosen();
  if (!e || DR.sel.edge === undefined) { say('Choose a line first'); return; }
  const at = DR.geo && DR.geo.at['peE' + e.i];
  if (changeDrawing(T.turnEdge(FV.src, DR.pic, e))) { if (at) DR.geo.at['peE' + e.i] = at; showGeometry(); focusChosen(); }
}
function deleteChosen() {
  const x = chosen();
  if (!x) return;
  const next = DR.sel.node !== undefined ? T.removeNode(FV.src, DR.pic, x) : T.removeEdge(FV.src, DR.pic, x);
  if (changeDrawing(next, null)) $('#fv-body .dg-canvas').focus({ preventScroll: true });
}
addEventListener('keydown', (e) => {
  if (!inTab('drawing') || e.isComposing || e.ctrlKey || e.metaKey) return;
  const canvas = e.target.closest && e.target.closest('#fv-body .dg-canvas');
  if (!canvas) return;
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  const node = e.target.closest('.dg-node');
  if (DR.joining !== null) {
    if (e.key === 'Escape') { stop(); stopJoin(); } else if ((e.key === 'Enter' || e.key === ' ') && node) { stop(); finishJoin(+node.dataset.i); }
    return;
  }
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (arrow && !e.altKey) { stop(); if (DR.sel && DR.sel.node !== undefined) nudge(...arrow, e.shiftKey); return; }
  if (e.altKey) return;
  if (e.key === 'Enter' || e.key === 'F2') { stop(); const f = $('#fv-body .dg-label input'); if (f && !f.disabled) { f.focus(); f.select(); } }
  else if (e.key === 'Delete' || e.key === 'Backspace') { stop(); deleteChosen(); }
  else if (/^n$/i.test(e.key)) { stop(); addNode(); }
  else if (/^c$/i.test(e.key)) { stop(); joinFrom(); }
}, true);
addEventListener('resize', () => { if (inTab('drawing')) showGeometry(); });

addFigTab({
  id: 'drawing', label: 'Drawing',
  has: (src) => Diagrams.pictures(src).length > 0,
  first: (src) => { DR.which = 0; DR.sel = null; DR.geo = null; DR.errors = []; return Diagrams.pictures(src).length > 0 && !parseGames(src).length && !L.parseTabulars(src).length; },
  draw: (body) => { drawDrawing(body); requestAnimationFrame(() => { const c = $('#fv-body .dg-canvas'); if (inTab('drawing') && c && !$('#fv-body').contains(document.activeElement)) c.focus({ preventScroll: true }); }); },
  leave: () => { stopQuick(); clearTimeout(DR.pause); FV.lastEditor = null; compClose(); },
  preview: () => null,       // (pagePicture, above, knows both kinds)
});

// ------------------------------------------- a diagram outside a figure
//
// A protocol or picture typed in the text shows as its picture; the formula
// editor that opens on it has a button that opens it in the window.

const fromText = button('Diagram', 'Edit it as a diagram, in the figure window', () => {
  const chip = drawerChip;
  if (!chip || !isDiagram($('#drawer-src').value)) return;
  if ($('#drawer-src').value !== chip.dataset.src) { applyDrawer(false); toast('Applied: open it again to go on'); return; }
  closeDrawer(true);
  openChip(chip);
});
fromText.id = 'drawer-diagram'; fromText.hidden = true;
$('#drawer-apply').before(fromText);
const isDiagram = (src) => Diagrams.pictures(src).length > 0 || Diagrams.protocols(src).some((c) => c.messages);
new MutationObserver(() => {
  const on = !$('#drawer').hidden && !!drawerChip && !!drawerChip.closest('#doc') && isDiagram(drawerChip.dataset.src || '');
  if (fromText.hidden === on) fromText.hidden = !on;
}).observe($('#drawer'), { attributes: true, attributeFilter: ['hidden'] });
document.addEventListener('focusin', (e) => { if (e.target.id === 'drawer-src') fromText.hidden = !(drawerChip && drawerChip.closest('#doc') && isDiagram(drawerChip.dataset.src || '')); });
function openChip(chip) {
  let now = chip, src = chip.dataset.src;
  openFigure({ kind: 'figure', src, el: el('div'), put(next) {
    if (!now.isConnected) now = [...document.querySelectorAll('#doc .chip')].find((c) => c.dataset.src === src) || now;
    if (!now.isConnected) { banner('This diagram is no longer in the paper. Copy your changes from the LaTeX tab.'); return false; }
    const seg = segOf(now), centred = now.classList.contains('snippet-center'), place = [...document.querySelectorAll('#doc .chip')].indexOf(now);
    openDrawer(now, seg);
    $('#drawer-src').value = next;
    applyDrawer(false);
    if (drawerChip) { closeDrawer(false); return false; }
    src = next;
    now = [...document.querySelectorAll('#doc .chip')][place] || now;
    if (centred) now.classList.add('snippet-center');      // it stays where it was
    // the picture just seen in the window, until the page has its own
    const d = [...Diagrams.pictures(next), ...Diagrams.protocols(next)], res = d.length === 1 && QUICK.known.get(next.slice(d[0].start, d[0].end));
    if (res && res.png && now.classList.contains('snippet') && !now.classList.contains('drawn') && !next.replace(next.slice(d[0].start, d[0].end), '').trim()) {
      const img = el('img', 'dg-page');
      img.src = res.png; img.alt = next; img.draggable = false; img.style.width = (res.w / (res.em || 10)).toFixed(2) + 'em';
      now.textContent = ''; now.append(img);
    }
    this.src = next;
    return true;
  } });
  $('#fv-title').textContent = 'Diagram';
}

// ------------------------------------------------- diagrams to start from

const START = [
  ['Two-party protocol', 'Steps of two parties and the messages between them (cryptocode)', ['cryptocode'], 'protocol', String.raw`  \pseudocode{%
    \textbf{Alice} \< \< \textbf{Bob} \\[][\hline]
    x \gets \mathbb{Z}_q \< \< \\
    X \gets g^x \< \< \\
    \< \sendmessageright*{X} \< \\
    \< \< y \gets \mathbb{Z}_q \\
    \< \< Y \gets g^y \\
    \< \sendmessageleft*{Y} \< \\
    k \gets Y^x \< \< k \gets X^y
  }`],
  ['Two-party protocol in a table', 'The same as a tabular, without cryptocode', ['amsmath', 'amssymb'], 'protocol', String.raw`  \begin{tabular}{lcl}
    \textbf{Alice} & & \textbf{Bob} \\ \hline
    $x \gets \mathbb{Z}_q$ & & \\
    & $\xrightarrow{\makebox[2cm]{$g^x$}}$ & \\
    & & $y \gets \mathbb{Z}_q$ \\
    & $\xleftarrow{\makebox[2cm]{$g^y$}}$ & \\
    $k \gets (g^y)^x$ & & $k \gets (g^x)^y$ \\
  \end{tabular}`],
  ['Commutative diagram', 'A square of maps (tikz-cd)', ['tikz-cd'], 'diagram', String.raw`  \begin{tikzcd}
    A \arrow[r, "f"] \arrow[d, "\alpha"'] & B \arrow[d, "\beta"] \\
    C \arrow[r, "g"'] & D
  \end{tikzcd}`],
  ['Game hops', 'A row of games with the bound of each hop', ['tikz'], 'hops', String.raw`  \begin{tikzpicture}[game/.style={draw, rounded corners, minimum width=1.2cm, minimum height=.8cm}]
    \node[game] (g0) at (0,0) {$G_0$};
    \node[game] (g1) at (3,0) {$G_1$};
    \node[game] (g2) at (6,0) {$G_2$};
    \draw[->] (g0) -- node[above] {$\epsilon_{\mathrm{prf}}$} (g1);
    \draw[->] (g1) -- node[above] {$q^2/2^n$} (g2);
  \end{tikzpicture}`],
  ['Tree', 'A binary tree with labelled leaves, as a hash tree', ['tikz'], 'tree', String.raw`  \begin{tikzpicture}[every node/.style={draw, minimum size=.7cm}]
    \node (r) at (0,0) {$h$};
    \node (a) at (-2,-1.5) {$h_0$};
    \node (b) at (2,-1.5) {$h_1$};
    \node (a0) at (-3,-3) {$m_0$};
    \node (a1) at (-1,-3) {$m_1$};
    \node (b0) at (1,-3) {$m_2$};
    \node (b1) at (3,-3) {$m_3$};
    \draw[->] (a) -- (r);
    \draw[->] (b) -- (r);
    \draw[->] (a0) -- (a);
    \draw[->] (a1) -- (a);
    \draw[->] (b0) -- (b);
    \draw[->] (b1) -- (b);
  \end{tikzpicture}`],
  ['Sponge', 'Absorbing two blocks and squeezing one', ['tikz'], 'sponge', String.raw`  \begin{tikzpicture}[
      perm/.style={draw, minimum width=1cm, minimum height=2.5cm},
      xor/.style={draw, circle, inner sep=0pt, minimum size=.4cm}]
    \node (r) at (-1.5,.75) {$0^r$};
    \node (c) at (-1.5,-.75) {$0^c$};
    \node[xor] (x1) at (0,.75) {$+$};
    \node[perm] (p1) at (1.5,0) {$\pi$};
    \node[xor] (x2) at (3,.75) {$+$};
    \node[perm] (p2) at (4.5,0) {$\pi$};
    \node (m1) at (0,2) {$m_1$};
    \node (m2) at (3,2) {$m_2$};
    \node (z) at (6.5,.75) {$z$};
    \node (e) at (6.5,-.75) {};
    \draw[->] (m1) -- (x1);
    \draw[->] (m2) -- (x2);
    \draw[->] (r) -- (x1);
    \draw[->] (x1) -- (x1 -| p1.west);
    \draw[->] (c) -- (c -| p1.west);
    \draw[->] (x2 -| p1.east) -- (x2);
    \draw[->] (x2) -- (x2 -| p2.west);
    \draw[->] (c -| p1.east) -- (c -| p2.west);
    \draw[->] (z -| p2.east) -- (z);
    \draw[->] (e -| p2.east) -- (e.west);
  \end{tikzpicture}`],
  ['Feistel network', 'One round: the halves, the round function and the swap', ['tikz'], 'feistel', String.raw`  \begin{tikzpicture}[
      xor/.style={draw, circle, inner sep=0pt, minimum size=.4cm},
      f/.style={draw, minimum size=.8cm}]
    \node (l0) at (0,0) {$L_{i}$};
    \node (r0) at (4,0) {$R_{i}$};
    \node[xor] (x) at (0,-1.5) {$+$};
    \node[f] (f) at (2,-1.5) {$F$};
    \node (k) at (2,-.25) {$k_i$};
    \node (l1) at (0,-4) {$L_{i+1}$};
    \node (r1) at (4,-4) {$R_{i+1}$};
    \draw[->] (l0) -- (x);
    \draw[->] (k) -- (f);
    \draw[->] (f) -- (x);
    \draw[->] (r0 |- f) -- (f);
    \draw (r0) -- (4,-2.25);
    \draw[->] (4,-2.25) -- (l1);
    \draw (x) -- (0,-2.25);
    \draw[->] (0,-2.25) -- (r1);
  \end{tikzpicture}`],
];
async function missingPackages(names) {
  const extra = addedPackages();
  const r = await fetch('/api/diagram-packages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ names }) }).catch(() => null);
  const res = r && r.ok ? await r.json() : { missing: [] };
  return res.missing.filter((n) => !extra.includes(`{${n}}`));
}
async function insertDiagram(t, target) {
  const [, , packages, key, src] = t;
  const lack = await missingPackages(packages);
  const label = freeLabel('fig:' + key);
  let at = null;
  structural(() => { insertAfter(target, `\\begin{figure}[t]\n  \\centering\n${src}\n  \\caption{${PLACEHOLDER}}\n  \\label{${label}}\n\\end{figure}`); });
  // (cryptocode's options, as its manual loads it for a paper on proofs)
  for (const p of lack) if (!await offerPackage(p, `This diagram needs the ${p} package`)) break;
  at = ORDER.find((s) => s.kind === 'figure' && s.src.includes(`\\label{${label}}`));
  if (at) openFigure(at);
}
function newDiagram(seg = null) {
  const target = seg || caretSeg() || ORDER.filter((s) => s.el && s.kind !== 'hidden').pop();
  if (!target) return;
  openPalette({
    title: 'New diagram', placeholder: 'Protocol, commutative diagram, game hops, tree, sponge, Feistel', anywhere: true, delay: 0,
    empty: 'No diagram of that name.',
    search: async (q) => START.filter((t) => q.toLowerCase().split(/\s+/).every((w) => (t[0] + ' ' + t[1]).toLowerCase().includes(w))).map((t) => ({ t })),
view: (it) => ({ main: it.t[0], sub: it.t[1] }),
    pick: (it) => { closePalette(); insertDiagram(it.t, target); },
  });
}
ADD_MENU.push(['Diagram…', newDiagram]);

// Every tool of the two tabs is a command too, found by its name.
const need = (tab, fn) => () => {
  if (inTab(tab)) fn();
  else say(tab === 'protocol' ? 'Open a protocol first: double-click its figure' : 'Open a drawing first: double-click its figure');
};
const tool = (id, name, tab, fn, keys = []) => ACTION_DEFS.push(['diagram-' + id, (tab === 'protocol' ? 'Protocol: ' : 'Drawing: ') + name, 'global', keys, need(tab, fn)]);
ACTION_DEFS.push(['diagram', 'New diagram after this block (protocol, game hops, tree, …)', 'global', ['C-M-D'], () => { if ($('#figview').hidden) newDiagram(); }]);
ACTION_DEFS.push(['diagram-open', 'Edit the diagram at the cursor, or the one open in the formula editor', 'global', [], () => {
  if (!fromText.hidden) { fromText.click(); return; }
  const s = caretSeg();
  if (s && s.kind === 'figure' && isDiagram(s.src)) openFigure(s); else say('Put the cursor in the caption of a figure with a diagram, or click the diagram');
}]);
tool('step', 'new step under this line', 'protocol', newStep);
tool('message', 'new message under this line', 'protocol', newMessage, ['C-M-M']);
ACTION_DEFS.push(['diagram-turn', 'Protocol or drawing: turn the arrow round', 'global', ['C-M-T'], () => { if (inTab('drawing')) turnLine(); else need('protocol', turnArrow)(); }]);
tool('up', 'move this line up', 'protocol', () => moveLine(-1));
tool('down', 'move this line down', 'protocol', () => moveLine(1));
tool('delete', 'delete this step, message or line', 'protocol', deleteLineHere);
tool('rule', 'line under this row, on or off', 'protocol', ruleHere);
tool('phase', 'dotted line across, with a text', 'protocol', phaseHere);
tool('frame', 'frame around this step, on or off', 'protocol', frameHere);
for (const [kind, name] of [['for', 'for … do'], ['while', 'while … do'], ['if', 'if … then']]) tool(kind, `put this step in a block “${name}”`, 'protocol', () => blockHere(kind));
tool('party', 'new party at the right', 'protocol', addParty);
tool('noparty', 'take out this party', 'protocol', dropParty);
tool('node', 'new node', 'drawing', () => addNode());
tool('connect', 'line from this node to another', 'drawing', joinFrom);
tool('label', 'label of this node or line', 'drawing', () => { const f = $('#fv-body .dg-label input'); if (f && !f.disabled) { f.focus(); f.select(); } else say('Choose a node or a line first'); });
tool('remove', 'delete this node or line', 'drawing', deleteChosen);
applyKeymap();
}
