// Replace all, the two ends of it:
// - in the paper, what it left as it was: a list in the find bar, by the reason,
//   each place one line that leads there (searched in the files, so that the
//   preamble, comments and listings are in it, which the page does not show);
// - in the LaTeX view, "All files": the search and the replacement go through
//   every file of the paper, as one step of undo.
'use strict';

// -------------------------------------------------------- all files (LaTeX view)

const paperFiles = () => Object.keys(FILES).filter((n) => srcDoc(n));
// the files that the search of the LaTeX view reads: the one shown first says where it starts
function findFiles() {
  const all = paperFiles();
  if (!SRC.on || !$('#find-files').checked || all.length < 2) return [SRC.name];
  return all.includes(SRC.name) ? all : [...all, SRC.name];
}
// (with the line ends of a text box, which are \n)
const findText = (name) => (name === SRC.name ? $('#srcta').value : srcText(name).replace(/\r\n?/g, '\n'));
// the first match in this file from `at` on, or in a file after it
function findAfter(file, at) {
  const files = findFiles(), k = files.indexOf(file);
  return FIND.matches.findIndex((m) => (m.file === file ? m.a >= at : files.indexOf(m.file) > k));
}
// the file of a match, opened under the bar, which keeps the focus and its place
function findOpen(m) {
  if (!m || m.file === SRC.name) return;
  const f = document.activeElement;
  FIND.file = m.file;
  openSourceFile(m.file);
  $('#find-q').placeholder = 'Find in all files';
  if (f && f.closest('#findbar')) f.focus({ preventScroll: true });
}
// Replace all in all files leaves the names of files and the keys of entries of
// the .bib: these would point nowhere.  (Replace, one by one, changes them.)
function withoutNames(edits) {
  const RE = /\\(?:input|include|includeonly|subfile|includegraphics|graphicspath|bibliography(?:style)?|addbibresource|lstinputlisting|usepackage|RequirePackage|documentclass|[A-Za-z]*cite[A-Za-z]*)\*?(?![A-Za-z])\s*(?:\[[^\][]*\]\s*)*\{[^{}]*\}/g, by = {};
  const names = (f) => by[f] || (by[f] = [...findText(f).matchAll(RE)].map((x) => [x.index, x.index + x[0].length]));
  const out = edits.filter((e) => !names(e.file).some(([a, b]) => e.a < b && e.b > a)), k = edits.length - out.length;
  out.said = k ? `${k} left in the names of files, packages and citations: Replace changes one at a time` : '';
  return out;
}
// edits: [{ file, a, b, text }], in several files
function replaceInFiles(edits) {
  const f = document.activeElement, ta = $('#srcta');
  flushSource();
  const seen = [ta.selectionStart, ta.scrollTop], by = {};
  for (const e of edits) (by[e.file] = by[e.file] || []).push({ from: e.a, to: e.b, text: e.text });
  const whole = Object.entries(by).map(([file, list]) => {
    const was = srcText(file), now = withLineEnds(PTEXT.splice(was.replace(/\r\n?/g, '\n'), list), was);
    // (written by hand, as in the LaTeX view: the house rules leave these lines alone)
    const had = new Set(was.split('\n'));
    for (const l of now.split('\n')) if (!had.has(l)) DISK_LINES.add(l);
    return { file, from: 0, to: was.length, text: now };
  });
  applyEdits(whole, null);
  srcLoad(srcText(SRC.name)); paintSource(); drawSourceFiles();
  ta.setSelectionRange(seen[0], seen[0]); ta.scrollTop = seen[1];
  if (f && f.closest('#findbar')) f.focus({ preventScroll: true });
}
$('#find-files').addEventListener('input', () => {
  FIND.did = 0; FIND.acted = true;
  findBarMode(); runFind();
  if ((FIND.matches[FIND.cur] || {}).file === SRC.name) showMatch();
});

// ------------------------------------------------- what was left (in the paper)

// reasons, in the order they are listed
const LEFT_HEADS = {
  more: 'In a longer formula: write the new text as $…$ to change the symbol there',
  display: 'Displayed formulas: open one to replace all of it',
  other: 'In LaTeX that is changed by hand',
  empty: 'Symbols, which an empty formula cannot replace',
  braces: 'The new text has a brace without its partner',
  glued: 'Beside another letter or digit: one word, or two symbols',
  defs: 'In the preamble',
  authors: 'In the authors',
  verbatim: 'In listings and verbatim text',
  comment: 'In comments',
  out: 'Not in this version of the paper',
  font: 'In another font, where it is another symbol',
};
const KEPT = { query: null, groups: [], open: new Map(), n: 0, at: null, texts: '' };

// What is asked now, kept for later: the fields may change.
// symbol: the symbol searched for; re: the words; puts: what was written instead
function leftQuery() {
  if (SRC.on || DIFF.on || !$('#find-q').value) return null;
  const lit = findLiteral(), parts = lit ? findParts($('#find-q').value) : [], put = $('#find-r').value, maths = parts.filter((p) => p.math);
  if (maths.length) {
    const one = parts.length === 1 && parts[0].s.trim(), puts = findParts(put), fresh = puts.length === 1 && puts[0].math ? puts[0].s.trim() : '';
    if (!one || one[0] === '=' || !REPL.balanced(one)) return { page: true };
    return { symbol: normMath(one), puts: fresh ? [fresh] : [], more: !fresh };
  }
  const re = findRegex(), dots = $('#find-re').checked;
  // (^ and $ mean the ends of a block of the page, not of a line of a file)
  if (!re || (dots && /(^|[^\\[])[\^$]/.test($('#find-q').value))) return null;
  return { re, puts: [...new Set(FIND.hits.map(replacement))].filter(Boolean).slice(0, 200).map(asLatex) };
}

// in the text that was put there, which may hold what was searched for
function inNewText(puts, t, from, find) {
  return puts.some((p) => { for (let k = p.search(find); k >= 0;) { if (from >= k && t.startsWith(p, from - k)) return true; const n = p.slice(k + 1).search(find); k = n < 0 ? -1 : k + 1 + n; } return false; });
}
// The symbol where the page has no formula of its own to search: the lines of
// a \procedure, a formula inside the drawing of a game.  Found as Rename does.
function restOf(q) {
  if (!q || !q.symbol || q.more) return [];
  commit();
  const { files, how } = renameSetting(), at = new RegExp(escRe(q.symbol));
  return RENAME.find(files, { kind: 'symbol', name: q.symbol }, q.puts[0], how).filter((p) => p.on && !p.stuck && !LEFT_HEADS[p.kind] && p.kind !== 'extra' && !inNewText(q.puts, files[p.file], p.from, at));
}
function replaceRest(q) {
  const edits = restOf(q), held = SNAP_HOLD, view = viewAnchor();
  if (!edits.length) return 0;
  SNAP_HOLD = true;       // (one step of undo with what was replaced before)
  try { applyEdits(edits, null); } finally { SNAP_HOLD = held; }
  restoreAnchor(view);
  return edits.length;
}

// [{ file, from, to, why }], and how many stand in names and in formulas
function placesLeft(q) {
  const { files, how } = renameSetting(), out = [], count = { names: 0, formulas: 0 };
  const flat = (t) => t.replace(/[\s~\u00a0]/g, ' ');
  if (q.symbol) {
    const at = new RegExp(escRe(q.symbol));
    for (const p of RENAME.find(files, { kind: 'symbol', name: q.symbol }, '', how)) {
      if (inNewText(q.puts, files[p.file], p.from, at)) continue;
      // (a letter of a word, as in \mathsf{Func}, is no symbol)
      if (p.kind === 'font' && /^[A-Za-z]$/.test(q.symbol) && (/[A-Za-z]/.test(files[p.file][p.from - 1]) || /[A-Za-z]/.test(files[p.file][p.to]))) continue;
      const why = p.why === 'named' ? 'other' : LEFT_HEADS[p.kind] ? p.kind : q.more ? 'more' : 'other';
      out.push({ file: p.file, from: p.from, to: p.to, why });
    }
    return { out, count };
  }
  const once = new RegExp(q.re.source, q.re.flags.replace('g', ''));
  q = { ...q, puts: q.puts.map(flat) };
  const NAMES = /\\(?:begin|end|label|[A-Za-z]*ref(?:range)?|cite[A-Za-z]*|nocite|input|include|includeonly|usepackage|RequirePackage|documentclass|bibliography(?:style)?|includegraphics|graphicspath|hspace|vspace|setlength|addtolength|setcounter|addtocounter|color|definecolor|pagestyle|thispagestyle|theoremstyle|theoremref|hypersetup|url)\*?(?![A-Za-z])\s*(?:\[[^\][]*\]\s*)*(?:\{[^{}]*\}){1,2}|\\newtheorem\*?\s*\{[^{}]*\}|\blabel\s*=\s*\{?[^\s{},\]]+|\\[A-Za-z@]+/g;
  for (const [file, text] of Object.entries(files)) {
    const t = flat(text), hits = [];
    q.re.lastIndex = 0;
    for (let x; (x = q.re.exec(t)) && hits.length < 5000;) {
      if (!x[0].length) { q.re.lastIndex++; continue; }
      const from = x.index, to = from + x[0].length;
      if (!/\n\s*\n/.test(text.slice(from, to)) && !inNewText(q.puts, t, from, once)) hits.push([from, to]);
    }
    if (!hits.length) continue;
    const m = PTEXT.mask(text), [notes] = RENAME.hidden(text, m), live = how.left(m), begin = m.search(/\\begin\s*\{document\}/), pre = how.preFiles.has(file) ? m.length : begin;
    const ranges = (re, group = 0) => [...m.matchAll(re)].map((x) => { const a = x.index + x[0].length - (x[group] || '').length; return [a, a + x[group].length]; });
    const names = ranges(NAMES), formulas = RENAME.maths(m, how.own), authors = [];
    const words = [];
    for (const x of m.matchAll(/\\(author|text[a-z]*|mbox|hbox|fbox|intertext|shortintertext|procedure[A-Za-z]*|pseudocode[A-Za-z]*)\*?\s*(?:\[[^\][]*\]\s*)*(?=\{)/g)) {
      const a = x.index + x[0].length, e = PTEXT.groupEnd(m, a);
      if (e > 0) (x[1] === 'author' ? authors : words).push([a, e]);
    }
    const within = (list, a) => list.some(([x, y]) => a >= x && a < y);
    for (const [from, to] of hits) {
      const gone = [...m.slice(from, to)].findIndex((c, i) => c === ' ' && !/\s/.test(text[from + i]) && text[from + i] !== '~');
      let why = '';
      if (gone >= 0) why = /\S/.test(notes.slice(from, to)) ? 'comment' : 'verbatim';
      else if (within(names, from)) { count.names++; continue; }
      else if (within(authors, from)) why = 'authors';
      else if (live[from] === ' ' && m[from] !== ' ') why = 'out';
      else if (from < pre) why = 'defs';
      else if (within(formulas, from) && !within(words, from)) { count.formulas++; continue; } else why = 'other';
      out.push({ file, from, to, why });
    }
  }
  return { out, count };
}

function dropLeft() {
  KEPT.query = null; KEPT.groups = [];
  $('#find-left').hidden = true; $('#find-left').textContent = '';
}
// Draws the list, and gives the words for the message ('' when nothing was left)
function showLeft(q) {
  dropLeft();
  if (!q) return '';
  KEPT.query = q; KEPT.open.clear(); KEPT.at = null;
  const n = findLeft();
  if (!n && !KEPT.rest) { dropLeft(); return ''; }
  KEPT.n = n;
  drawLeft();
  return n ? `${n} place${n === 1 ? '' : 's'} left as ${n === 1 ? 'it was' : 'they were'}, listed in the bar` : KEPT.rest;
}
function findLeft() {
  const q = KEPT.query, by = new Map();
  let places, count = { names: 0, formulas: 0 };
  if (q.page) places = FIND.matches.map((range, i) => ({ range, why: planOf(i).why, ctx: FIND.ctx[i] })).filter((p) => p.why);
  else {
    commit();
    ({ out: places, count } = placesLeft(q));
    const files = paperTexts();
    KEPT.name = placeNames(files); KEPT.files = files;
  }
  for (const why of Object.keys(LEFT_HEADS)) { const list = places.filter((p) => (LEFT_HEADS[p.why] ? p.why : p.why === 'listing' ? 'verbatim' : 'other') === why); if (list.length) by.set(why, list); }
  KEPT.groups = [...by].map(([why, list]) => ({ why, list }));
  const rest = [];
  if (count.names) rest.push(`${count.names} in labels, citations and commands (${prettyChord('F2')} renames a label or a macro)`);
  if (count.formulas) rest.push(`${count.formulas} in formulas (a $…$ in the search finds them)`);
  KEPT.rest = rest.length ? 'Not looked at: ' + rest.join('; ') : '';
  return places.length;
}
function drawLeft() {
  const box = $('#find-left'), rows = [], focus = box.contains(document.activeElement), top = box.scrollTop;
  const total = KEPT.groups.reduce((k, g) => k + g.list.length, 0);
  $('#find-list').hidden = true;
  for (const g of KEPT.groups) {
    const open = KEPT.open.has(g.why) ? KEPT.open.get(g.why) : total <= 8 || (g.why !== 'font' && g.list.length <= 4);
    const head = el('div', 'left-head'), k = el('span', 'left-n', String(g.list.length));
    head.append(k, LEFT_HEADS[g.why]);
    head.setAttribute('role', 'treeitem'); head.setAttribute('aria-level', '1'); head.setAttribute('aria-expanded', String(open));
    head.group = g; head.dataset.at = g.why; rows.push(head);
    if (!open) continue;
    g.list.slice(0, 200).forEach((p, i) => {
      const row = el('div', 'left-row'), where = el('span', 'left-where'), what = el('span', 'left-text');
      row.setAttribute('role', 'treeitem'); row.setAttribute('aria-level', '2');
      if (p.range) what.append(p.ctx[0], el('mark', '', p.ctx[1]), p.ctx[2]);
      else {
        const t = KEPT.files[p.file];
        where.textContent = KEPT.name(p.file, p.from); where.title = `${p.file}, line ${t.slice(0, p.from).split('\n').length}`;
        what.append(t.slice(0, p.from).split('\n').pop().trimStart().replace(/^[^]*(?=[^]{34}$)/, '…'), el('mark', '', t.slice(p.from, p.to)), t.slice(p.to, p.to + 90).split('\n')[0]);
      }
      row.append(where, what);
      row.place = p; row.dataset.at = g.why + ' ' + i; rows.push(row);
    });
  }
  const list = el('div', 'left-list');
  list.setAttribute('role', 'tree'); list.setAttribute('aria-label', 'Left as they were');
  list.append(...rows);
  box.replaceChildren(...(rows.length ? [el('div', 'left-title', total === 1 ? 'One place left as it was' : `${total} places left as they were`), list] : []), ...(KEPT.rest ? [el('div', 'left-rest', KEPT.rest)] : []));
  box.hidden = false;
  rows.forEach((r) => { r.tabIndex = -1; });
  const at = rows.find((r) => r.dataset.at === KEPT.at) || rows[0];
  if (at) { at.tabIndex = 0; if (focus) at.focus({ preventScroll: true }); }
  box.scrollTop = top;
}
// To the place, with the cursor there; the list stays, to come back to with Ctrl+H
async function goLeft(row) {
  const p = row.place, i = row.parentElement ? [...row.parentElement.children].indexOf(row) : 0;
  KEPT.at = row.dataset.at;
  if (p.range) {
    navPush();
    const host = hostOf(p.range.startContainer);
    if (host) { host.focus({ preventScroll: true }); const s = getSelection(); s.removeAllRanges(); s.addRange(p.range.cloneRange()); }
    revealRange(p.range, false);
    return;
  }
  // (the text may have changed since)
  if (againLeft()) { const now = $('#find-left').querySelectorAll('.left-list > *')[i]; if (!now || !now.place) return; return goLeft(now); }
  let at = 0, seg = null;
  if (!SRC.on) for (const s of FILES[p.file].segs || []) { const n = segSource(s).length; if (p.from < at + n) { seg = s.edit ? s : null; break; } at += n; }
  if (SRC.on || !seg || /^(?:defs|comment|authors)$/.test(p.why)) {
    if (!SRC.on) await toggleSource(true);
    if (SRC.name !== p.file) await openSourceFile(p.file);
    const ta = $('#srcta');
    ta.focus({ preventScroll: true }); ta.setSelectionRange(p.from, p.to); srcReveal(p.from);
    return;
  }
  navPush();
  caretAtSource(p.file, p.from);
}
// Found again after a change of the paper; true if the list is another now.
// After an undo there would be more of them than were left: the list goes.
function againLeft() {
  if (!KEPT.query || KEPT.query.page) return false;
  const was = JSON.stringify(KEPT.groups.map((g) => g.list)), n = findLeft();
  if (n > KEPT.n || (!n && !KEPT.rest)) { dropLeft(); return was !== '[]'; }
  KEPT.n = n;
  const now = JSON.stringify(KEPT.groups.map((g) => g.list));
  drawLeft();
  return was !== now;
}
{
  const box = $('#find-left');
  let timer = 0;
  const later = () => { if (!KEPT.query) return; clearTimeout(timer); timer = setTimeout(() => { if (KEPT.query && !$('#findbar').hidden) againLeft(); }, 500); };
  document.addEventListener('paper-drawn', later);
  $('#doc').addEventListener('input', later);
  const rows = () => [...box.querySelectorAll('[role=treeitem]')];
  const to = (r) => { if (!r) return; for (const x of rows()) x.tabIndex = x === r ? 0 : -1; KEPT.at = r.dataset.at; r.focus({ preventScroll: true }); r.scrollIntoView({ block: 'nearest' }); };
  const fold = (r, open) => { KEPT.open.set(r.group.why, open); KEPT.at = r.dataset.at; drawLeft(); };
  const take = (r) => { if (r.group) fold(r, r.getAttribute('aria-expanded') !== 'true'); else goLeft(r); };
  box.addEventListener('mousedown', (e) => { const r = e.target.closest('[role=treeitem]'); if (r) { e.preventDefault(); to(r); take(r); } });
  box.addEventListener('keydown', (e) => {
    const r = e.target.closest('[role=treeitem]'), all = rows(), i = all.indexOf(r);
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape') { done(); $('#find-r').focus({ preventScroll: true }); return; }
    if (keyName(e) === 'C-z' && FIND.did) { done(); $('#find-r').focus({ preventScroll: true }); $('#find-r').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); return; }
    if (!r || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowDown') { done(); to(all[i + 1]); } else if (e.key === 'ArrowUp') { done(); if (i) to(all[i - 1]); else $('#find-r').focus({ preventScroll: true }); }
    else if (e.key === 'Home') { done(); to(all[0]); } else if (e.key === 'End') { done(); to(all[all.length - 1]); }
    else if (e.key === 'ArrowRight' && r.group) { done(); fold(r, true); } else if (e.key === 'ArrowLeft') { done(); if (r.group) fold(r, false); else to(all.slice(0, i).findLast((x) => x.group)); }
    else if (e.key === 'Enter' || e.key === ' ') { done(); take(r); }
  });
  // from the fields, the arrow goes into the list
  for (const id of ['#find-q', '#find-r']) $(id).addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' || e.ctrlKey || e.altKey || e.metaKey || $('#find-left').hidden || !rows().length) return;
    e.preventDefault(); e.stopImmediatePropagation(); to(rows().find((x) => x.tabIndex === 0) || rows()[0]);
  }, true);
}
