// Rename (F2): a symbol, a macro with its definition, or a label, in all files
// of the paper.  The right side lists every place before anything changes, by
// what it stands in; a group or a place is left out with Space.  The change is
// one step of the undo.  What is found, and what is never ticked by itself (a
// comment, \verb, q in \mathcal{q} or beside another letter), is renamecore.js.
'use strict';
const RN = { what: null, to: '', places: [], on: new Map(), group: new Map(), open: new Set(), others: [], at: null, choices: [], beside: null, texts: '', here: null, follow: new Set() };

// ------------------------------------------------------- what is at the cursor

function renameSetting() {
  // (a file that the paper no longer reads is not of the paper)
  const files = Object.fromEntries(Object.entries(paperTexts()).filter(([n]) => srcDoc(n))), main = files[DOC.main] || '', b = main.search(/\\begin\s*\{document\}/), pre = new Set();
  const into = (text) => { for (const x of PTEXT.mask(text).matchAll(/\\(?:input|include)\s*\{([^{}]*)\}/g)) { const f = [(DOC.resolve || {})[x[1].trim()], x[1].trim(), x[1].trim() + '.tex'].find((k) => k && files[k] !== undefined); if (f && !pre.has(f)) { pre.add(f); into(files[f]); } } };
  if (b > 0) into(main.slice(0, b));
  const swallow = [...swallowing()];
  return { files, how: RENAME.setting(files, { main: DOC.main, theorems: DOC.theorems || {}, macros: Object.keys(DOC.macros || {}), preFiles: pre,
    left: (m) => PTEXT.without(m, L.condAt, (c) => condValue(c.name, c), swallow),
    dead: (m) => PTEXT.without(m, L.condAt, (c) => (c.name === 'iffalse' ? false : c.name === 'iftrue' ? true : null), swallow) }) };
}
// { what, choices, at }: what F2 renames here, or what it may be
function renameTarget() {
  const box = typeof FORMULA_BOX !== 'undefined' && FORMULA_BOX.chip, ta = $('#drawer-src');
  if (SRC.on) {
    const t = $('#srcta');
    flushSource(); commit();
    const { how } = renameSetting(), what = RENAME.at(t.value, t.selectionStart, how);
    return { what, choices: [], at: null };
  }
  const { how } = renameSetting(), as = (name) => ({ kind: how.own.has(name) ? 'macro' : 'symbol', name });
  const ofFormula = (src) => RENAME.symbolsOf(src).map((s) => as(s.name));
  if (box) {
    const v = ta.value, what = RENAME.at('$' + v + '$', ta.selectionStart + 1, how) || RENAME.at('$' + v + '$', ta.selectionStart, how), choices = ofFormula('$' + v + '$'), c = box;
    // (closing the box draws the formula anew: the cursor goes to a mark after it)
    const mark = document.createTextNode(''), host = hostOf(c);
    c.after(mark);
    FORMULA_BOX.leave();
    if (host && mark.isConnected) { const sel = getSelection(); host.focus({ preventScroll: true }); sel.collapse(mark, 0); }
    const p = host && mark.isConnected ? placeOfChip(mark.parentElement) : null;
    return { what: what || choices[0] || null, choices, at: p };
  }
  const s = getSelection(), seg = caretSeg();
  if (!s.rangeCount || !seg || !FILES[seg.file] || !seg.edit || !$('#doc').contains(s.focusNode)) return { what: null, choices: [], at: null };
  if (seg.edit.tagName === 'TEXTAREA') {
    const off = paperCaretOffset(seg);
    commit();
    return { what: off === null ? null : RENAME.at(FILES[seg.file].text, off, how), choices: [], at: off === null ? null : { file: seg.file, off } };
  }
  const off = paperCaretOffset(seg), at = off === null ? null : { file: seg.file, off };
  commit();
  const chip = chipHere(s);
  if (chip) {
    const src = chip.dataset.src || '';
    if (chip.classList.contains('math')) { const choices = ofFormula(src); if (choices.length) return { what: choices[0], choices, at }; }
    const one = RENAME.at(src, Math.max(0, src.indexOf('{')) + 1, how) || RENAME.at(src, 1, how);
    if (one) {
      const keys = one.kind === 'label' ? [...src.matchAll(/\{([^{}]*)\}/g)].flatMap((m) => m[1].split(',')).map((k) => k.trim()).filter((k) => labelKeys().has(k)).map((name) => ({ kind: 'label', name })) : [];
      return { what: one, choices: keys.length > 1 ? keys : [], at };
    }
  }
  // the words of a statement, a heading, a figure: its own label
  const key = ownKeyAt(seg, off);
  return { what: key ? { kind: 'label', name: key } : null, choices: [], at };
}
const placeOfChip = (c) => { const seg = segOf(c); if (!seg || !FILES[seg.file]) return null; const s = getSelection(), off = s.rangeCount && seg.edit && seg.edit.contains(s.focusNode) ? paperCaretOffset(seg) : null; return { file: seg.file, off: off === null ? segStart(seg) : off }; };
// the formula, reference or command that is selected or touches the cursor
function chipHere(s) {
  const r = s.getRangeAt(0), is = (n) => n && n.nodeType === 1 && n.classList.contains('chip') && n.dataset.src && !/\b(?:hidden|nl|envmark)\b/.test(n.className) ? n : null;
  const inside = (r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement).closest('#doc .chip');
  if (is(inside)) return inside;
  if (!s.isCollapsed) { const all = [...(hostOf(r.startContainer) || document.createElement('i')).querySelectorAll('.chip')].filter((c) => s.containsNode(c, true) && is(c)); if (all.length) return all[0]; }
  const n = r.startContainer, i = r.startOffset;
  if (n.nodeType === 1) return is(n.childNodes[i - 1]) || is(n.childNodes[i]);
  const empty = (x) => x && x.nodeType === 3 && !x.data.replace(/\u200b/g, ''), beside = (dir) => { let x = n[dir]; while (empty(x)) x = x[dir]; return is(x); };
  return (i === 0 || !n.data.slice(0, i).replace(/\u200b/g, '') ? beside('previousSibling') : null) || (!n.data.slice(i).replace(/\u200b/g, '') ? beside('nextSibling') : null);
}
function ownKeyAt(seg, off) {
  if (off === null) return '';
  const b = whatIsAt(seg.file, off, seg);
  if (b.e) { const l = PTEXT.ownLabel(b.m, b.e, b.all); return l ? l.key : ''; }
  if (/^(heading|figure|table)$/.test(b.type)) { const m = /\\label\s*\{([^{}]*)\}/.exec(PTEXT.mask(seg.src)); return m ? m[1].trim() : ''; }
  return '';
}

// ------------------------------------------------------------------ the names

// "Lemma 2", "Proof of Lemma 2", "Table 1", "Section 4.1": where a place is
function placeNames(files) {
  const c = countNow(files), th = DOC.theorems || {}, of = {}, from = {};
  for (const [f, t] of Object.entries(files)) {
    const m = PTEXT.mask(t);
    of[f] = { m, all: PTEXT.envs(m), body: m.search(/\\begin\s*\{document\}/) };
    for (const x of m.matchAll(/\\(?:input|include|subfile)\s*\{([^{}]*)\}/g)) { const a = x[1].trim(), g = [(DOC.resolve || {})[a], a, a + '.tex'].find((k) => k && files[k] !== undefined); if (g && !from[g]) from[g] = { file: f, off: x.index }; }
  }
  const right = LIVE.base && LIVE.orig ? countedRight() : {};
  // (a number that the last build showed to be miscounted is not given)
  const statement = (x) => { const l = x.label && (DOC.aux.labels || {})[x.label], v = l ? l.v : right[x.counter] === false ? '' : x.v; return `${(th[x.env] || {}).name || upFirst(x.env)}${v ? ' ' + v : ''}`; };
  for (const x of c.list) if (of[x.file] && th[x.env]) { const o = of[x.file], e = o.all.find((y) => y.from === x.from), k = e && PTEXT.ownLabel(o.m, e, o.all); if (k) x.label = k.key; }
  const name = (file, off, deep = 0) => {
    const o = of[file];
    if (!o || deep > 9) return '';
    if (off < o.body) return 'Preamble';
    const e = o.all.filter((x) => off >= x.from && off < x.to && (th[x.env] || x.env === 'proof' || x.env === 'abstract' || /^restatable|figure|table|algorithm\*?$/.test(x.env))).pop();
    if (e) {
      const own = c.list.find((x) => x.file === file && x.from === e.from);
      if (own) return statement(own);
      if (e.env === 'abstract') return 'Abstract';
      if (e.env === 'proof') { const p = c.list.filter((x) => x.file === file && x.from < e.from && th[x.env]).pop(); return p ? 'Proof of ' + statement(p) : 'Proof'; }
      const f = c.list.find((x) => x.file === file && x.from > e.from && x.from < e.to && x.counter === x.env);
      if (f) return `${upFirst(f.env)} ${f.v}`;
      if (!th[e.env]) return upFirst(e.env.replace(/\*$/, ''));
    }
    const h = c.heads.filter((x) => x.file === file && x.from <= off).pop();
    if (h) return h.num ? `${h.level === 'chapter' ? 'Chapter' : /^[A-Z]/.test(h.num) ? 'Appendix' : 'Section'} ${h.num}` : 'Section';
    return from[file] ? name(from[file].file, from[file].off, deep + 1) : 'Front';
  };
  return Object.assign(name, { list: c.list, of, statement });
}

// --------------------------------------------------------------- the places

const placeKey = (p) => `${p.file}\n${p.from}`;
const ticked = (p) => !p.stuck && (RN.on.has(placeKey(p)) ? RN.on.get(placeKey(p)) : RN.group.has(p.group) ? RN.group.get(p.group) : p.on);
// the other meaning a place belongs to, or -1
const otherOf = (p, others) => (/^(?:titles|statements|display|text|games|table)$/.test(p.kind) ? others.findIndex((x) => x.spans.some((s) => s.file === p.file && p.from >= s.from && p.from < s.to)) : -1);
// how many places Rename changes if nobody says otherwise: the card of a symbol gives this number (inview.js)
const usesOf = (files, what, how, others = []) => RENAME.find(files, what, '', how).filter((p) => p.on && !p.stuck && p.kind !== 'extra' && otherOf(p, others) < 0);
function renamePlaces() {
  const { files, how } = RN.set = renameSetting(), texts = JSON.stringify(files);
  if (texts !== RN.texts) { RN.on.clear(); RN.texts = texts; RN.name = placeNames(files); }
  if (RN.what && RN.what.kind === 'macro' && RN.beside) how.extra = Object.fromEntries(Object.entries(RN.beside).map(([n, f]) => [n, SRC.extra[n] ? SRC.extra[n].text : f.text]));
  RN.places = RN.what ? RENAME.find(files, RN.what, RENAME.bad(RN.what, RN.to, how) ? '' : RN.to, how) : [];
  for (const p of RN.places) {
    const o = otherOf(p, RN.others);
    if (o >= 0) { p.group = 'other' + o; p.on = false; } else p.group = p.kind === 'table' ? `table ${p.file} ${p.table}` : p.kind;
  }
}
function groupsOf() {
  const ORDER_OF = Object.keys(RENAME.KINDS);
  const all = new Map();
  for (const p of RN.places) { if (!all.has(p.group)) all.set(p.group, { id: p.group, kind: p.group.startsWith('other') ? 'other meaning' : p.kind, places: [] }); all.get(p.group).places.push(p); }
  const rank = (g) => (g.kind === 'other meaning' ? ORDER_OF.indexOf('out') - 0.5 : ORDER_OF.indexOf(g.kind));
  const out = [...all.values()].sort((a, b) => rank(a) - rank(b));
  for (const g of out) {
    const p = g.places[0], feet = [...new Set(g.places.map((x) => x.foot).filter(Boolean))].slice(0, 3).join(', ');
    g.title = g.kind === 'other meaning' ? sectionName(p) : g.kind === 'table' ? RN.name(p.file, p.from) || 'Table' : g.kind === 'defs' ? (RN.what.kind === 'macro' ? 'Its definition, and the preamble' : 'Macros of the preamble') : RENAME.KINDS[g.kind];
    g.note = g.kind === 'other meaning' ? `perhaps another ${plainSymbol(RN.what.name)}: “${shortQuote(RN.others[+g.id.slice(5)].quote)}”`
      : g.kind === 'named' ? `a symbol of its own: ${feet}` : g.kind === 'glued' ? 'one word, or two symbols' : g.kind === 'font' ? 'another symbol' : g.kind === 'prefix' ? feet + ', which the new name does not begin with' : g.kind === 'extra' ? 'not part of this paper, or its references' : '';
  }
  return out;
}
const sectionName = (p) => { const s = RN.name(p.file, RN.others[+p.group.slice(5)].spans[0].from + 1); return s || 'Another section'; };
const plainSymbol = (n) => n;
const shortQuote = (q) => { const t = q.replace(/\$([^$]*)\$/g, (_, m) => m).replace(/\\(?:label|cite|c?ref|(?:sub)*section\*?)\{[^{}]*\}/g, '').trim(); return t.length > 70 ? t.slice(0, 68).replace(/\s\S*$/, '') + ' …' : t; };

// ------------------------------------------------------------------ the panel

{
  const from = el('input', 'rn-from'), to = el('input', 'rn-to'), says = el('div', 'rn-says'), pick = el('div', 'pills rn-pick'), list = el('div', 'rn-list'), go = el('button', 'primary', 'Rename'), foot = el('span', 'rn-foot'), look = el('span', 'rn-look');
  from.setAttribute('aria-label', 'What to rename: a symbol, a macro or a label'); to.setAttribute('aria-label', 'The new name');
  for (const f of [from, to]) { f.spellcheck = false; f.autocomplete = 'off'; f.setAttribute('autocapitalize', 'off'); }
  from.placeholder = '\\sigma'; to.placeholder = 'new name';
  says.setAttribute('role', 'status');
  list.setAttribute('role', 'tree'); list.setAttribute('aria-label', 'The places'); list.setAttribute('aria-multiselectable', 'true');
  go.append(' ', el('kbd', '', prettyChord('C-Enter')));
  const line = el('div', 'rn-line'); line.append(from, el('span', 'rn-arrow', '→'), to);

  const typesetName = (name, kind) => { const s = el('span', kind === 'label' ? 'rn-code' : 'rn-math', kind === 'label' ? name : ''); if (kind !== 'label') { const c = mathOnly(name); if (c) s.append(c); else { s.className = 'rn-code'; s.textContent = name; } } return s; };
  // a formula as the page shows it, or null where it cannot be
  function mathOnly(src) {
    const n = el('span');
    try { typesetInto('$' + src + '$', n, false); } catch (e) { return null; }
    return n.querySelector('.katex-error, [style*="#cc0000"], [style*="rgb(204, 0, 0)"]') || n.classList.contains('bad') || !n.textContent.trim() ? null : n;
  }
  const size = () => { from.style.width = Math.min(18, Math.max(3, (from.value || from.placeholder).length + 1)) + 'ch'; };

  function told() {
    const w = RN.what, how = RN.set.how;
    if (!w) return ['', from.value.trim() ? `Nothing in the paper is called ${from.value.trim()}` : 'Put the cursor on a symbol, a macro or a reference and press F2, or write its name here.'];
    if (w.kind === 'macro' && !definedHere(w.name)) return ['stop', `${w.name} is defined in a .sty file, which is not changed here. Its uses alone would be left without a definition.`];
    if (!RN.places.length) return ['stop', `${w.name} is not in the paper`];
    if (!RN.to.trim()) return ['', ''];
    const bad = RENAME.bad(w, RN.to, how), t = RN.to.trim();
    if (bad) return ['stop', bad];
    if (w.kind === 'label') return t === w.name ? ['stop', 'This is its name'] : labelKeys().has(t) ? ['stop', `${t} is already a label`] : ['', ''];
    if (w.kind === 'macro') {
      const n = RENAME.bare(t);
      if (n === w.name) return ['stop', 'This is its name'];
      if (how.own.has(n)) return ['stop', `${n} is already a macro of the paper`];
      return commandKnown(n.slice(1)) ? ['stop', `${n} is already a command of LaTeX`] : ['', ''];
    }
    if (t === w.name) return ['stop', 'This is its name'];
    const used = /^(?:[A-Za-z]|\\[A-Za-z]+|\\[A-Za-z]+\{(?:[A-Za-z]|\\[A-Za-z]+)\})(?:_.+)?$/.test(t) ? RENAME.find(RN.set.files, { kind: how.own.has(t) ? 'macro' : 'symbol', name: t }, '', how).filter((p) => p.on && p.kind !== 'defs' && !(RN.places.some((q) => q.file === p.file && q.from <= p.from && p.to <= q.to))) : [];
    const none = unknownCommands(t)[0];
    if (none) return ['warn', `\\${none.n} is not defined yet: LaTeX stops at it until it is.`];
    if (used.length) return ['warn', `${plainSymbol(t)} already stands for something: ${used.length === 1 ? 'one place' : used.length + ' places'}, ${used.length === 1 ? 'in' : 'first in'} ${RN.name(used[0].file, used[0].from)}`];
    return ['', ''];
  }
  const definedHere = (name) => { if (RN.set.how.conditions.has(name)) return true; const re = new RegExp('\\\\(?:(?:re|provide)?newcommandx?|providecommand|DeclareRobustCommand|DeclareMathOperator|DeclarePairedDelimiter[A-Za-z]*|(?:re)?newrobustcmd|(?:New|Renew|Provide|Declare)DocumentCommand|[gex]?def|let|create[a-z]+command)\\*?\\s*\\{?\\s*\\' + name + '(?![A-Za-z@])'); return Object.values(RN.set.files).some((t) => re.test(PTEXT.mask(t))); };

  // one line of a place: where it is, and the formula or the words around it
  function lineOf(p) {
    const row = el('div', 'rn-place'), t = p.kind === 'extra' ? RN.set.how.extra[p.file] : RN.set.files[p.file];
    row.setAttribute('role', 'treeitem'); row.setAttribute('aria-level', '2'); row.setAttribute('aria-checked', String(ticked(p))); row.tabIndex = -1; row.place = p;
    if (p.stuck) row.setAttribute('aria-disabled', 'true');
    const box = el('span', 'rn-box'), where = el('span', 'rn-where', p.kind === 'extra' ? p.file : RN.name(p.file, p.from)), what = el('span', 'rn-text');
    box.setAttribute('aria-hidden', 'true');
    where.title = `${p.file}, line ${t.slice(0, p.from).split('\n').length}`;
    let shown = null;
    if (p.maths && !/^(?:comment|verbatim)$/.test(p.kind)) {
      let [a, b] = p.maths;
      // the row of a displayed formula
      for (const x of t.slice(a, b).matchAll(/\\\\(?:\[[^\]]*\])?/g)) { const at = p.maths[0] + x.index; if (at < p.from) a = at + x[0].length; else { b = at; break; } }
      const src = t.slice(a, b).replace(/\\label\{[^{}]*\}|&|\\(?:nonumber|notag)(?![A-Za-z])|\\tag\*?\{[^{}]*\}/g, ' ').trim();
      if (src.length < 200 && REPL.balanced(src)) shown = mathOnly(src);
    }
    if (shown) {
      const words = (s) => s.replace(/%[^\n]*/g, ' ').replace(/\\(?:label|begin|end)\s*\{[^{}]*\}/g, ' ').replace(/\\[A-Za-z]+\*?|[{}$~\\]/g, ' ').replace(/\s+/g, ' ');
      const before = words(t.slice(Math.max(0, p.maths[0] - 60), p.maths[0]).split(/\n\s*\n|\$[^$]*\$|\$/).pop()).slice(-22).replace(/^\S*\s/, '');
      // (a long formula has the line for itself, and starts near the symbol)
      if (shown.textContent.length < 40) what.append(before);
      what.append(shown);
      row.formula = { shown, nth: RN.places.filter((q) => q.file === p.file && q.maths && q.maths[0] === p.maths[0] && q.from < p.from && q.from >= a0(t, p)).length };
    } else {
      const s = t.slice(0, p.from).split('\n').pop().replace(/^[^]*(?=[^]{9}$)/, '…'), e = t.slice(p.to, p.to + 40).split('\n')[0], code = el('span', 'rn-code');
      code.append(s, el('mark', '', t.slice(p.from, p.to)), e);
      what.append(code);
    }
    row.append(box, where, what);
    return row;
  }
  // where the row of a displayed formula begins that a place is in
  const a0 = (t, p) => { let a = p.maths[0]; for (const x of t.slice(...p.maths).matchAll(/\\\\(?:\[[^\]]*\])?/g)) if (p.maths[0] + x.index < p.from) a = p.maths[0] + x.index + x[0].length; return a; };
  // the symbol that a line is about, marked in its formula and in sight
  function markLines() {
    if (!(window.CSS && CSS.highlights)) return;
    const w = RN.what, one = w && w.kind !== 'label' && mathOnly(w.name), glyphs = one ? leaves(one) : [], out = [];
    if (glyphs.length) for (const row of list.querySelectorAll('.rn-place')) {
      if (!row.formula) continue;
      const hits = runs(leaves(row.formula.shown).filter((x) => x), glyphs), h = hits[row.formula.nth] || hits[0];
      if (!h) continue;
      out.push(h);
      const box = row.querySelector('.rn-text'), at = h.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (at.right > b.right - 12) { box.scrollLeft = at.left - b.left - b.width / 2; box.classList.add('cut'); }
    }
    CSS.highlights.set('rename-line', new Highlight(...out));
  }
  const MANY = 200;
  function draw() {
    const was = list.contains(document.activeElement) ? document.activeElement.dataset.at : null, top = list.parentElement ? list.parentElement.scrollTop : 0;
    const [state, text] = told(), groups = groupsOf(), n = RN.places.filter(ticked).length, w = RN.what;
    says.textContent = text; says.dataset.state = state; says.hidden = !text;
    if (w && RN.what !== RN.opened) { RN.opened = RN.what; RN.open = new Set(RN.places.length <= 12 ? groups.filter((g) => g.places.some(ticked)).map((g) => g.id) : []); }
    look.replaceChildren(); look.hidden = true;
    if (w && w.kind !== 'label' && w.kind !== 'macro' && RN.to.trim() && state !== 'stop') { const a = mathOnly(w.name), b = mathOnly(RN.to); if (a && b) { look.append(a, ' becomes ', b); look.hidden = false; } }
    pick.hidden = RN.choices.length < 2;
    pick.replaceChildren(...RN.choices.slice(0, 14).map((c) => { const b = el('button'); b.type = 'button'; b.append(typesetName(c.name, c.kind)); b.title = c.name; b.setAttribute('aria-label', c.name); b.setAttribute('aria-pressed', String(!!w && c.name === w.name)); b.onclick = () => { take(c); to.focus(); }; return b; }));
    const rows = [];
    for (const g of groups) {
      const head = el('div', 'rn-group'), on = g.places.filter(ticked).length, free = g.places.filter((p) => !p.stuck).length, open = RN.open.has(g.id);
      head.setAttribute('role', 'treeitem'); head.setAttribute('aria-level', '1'); head.setAttribute('aria-expanded', String(open)); head.setAttribute('aria-checked', on === 0 ? 'false' : on === free ? 'true' : 'mixed'); head.tabIndex = -1; head.group = g; head.dataset.at = 'g ' + g.id;
      if (!free) head.setAttribute('aria-disabled', 'true');
      const sw = el('span', 'rn-switch'), name = el('span', 'rn-name', g.title), count = el('span', 'rn-count', on && on < g.places.length ? `${on} of ${g.places.length}` : String(g.places.length));
      sw.setAttribute('aria-hidden', 'true');
      if (g.note) name.append(el('span', 'rn-note', g.note));
      head.append(sw, name, count, el('span', 'rn-open'));
      const card = el('div', 'rn-card'); card.setAttribute('role', 'none'); card.append(head);
      if (open) {
        const all = RN.open.has('all ' + g.id) ? g.places : g.places.slice(0, MANY);
        const inner = el('div', 'rn-places'); inner.setAttribute('role', 'group');
        all.forEach((p) => { const r = lineOf(p); r.dataset.at = placeKey(p); inner.append(r); });
        if (all.length < g.places.length) { const m = el('div', 'rn-place rn-more', `Show the other ${g.places.length - all.length}`); m.setAttribute('role', 'treeitem'); m.setAttribute('aria-level', '2'); m.tabIndex = -1; m.dataset.at = 'more ' + g.id; m.more = g; inner.append(m); }
        card.append(inner);
      }
      rows.push(card);
    }
    list.replaceChildren(...rows);
    const items = [...list.querySelectorAll('[role=treeitem]')], at = items.find((x) => x.dataset.at === (was || RN.here)) || items[0];
    if (at) at.tabIndex = 0;
    if (was && at) at.focus({ preventScroll: true });
    if (list.parentElement) list.parentElement.scrollTop = top;
    go.firstChild.data = n ? `Rename ${n}` : 'Rename';
    go.disabled = !n || !RN.to.trim() || state === 'stop';
    const files = new Set(RN.places.filter(ticked).map((p) => p.file)).size, left = RN.places.length - n;
    foot.textContent = n ? `${left ? `${left} left out, ` : ''}${files > 1 ? files + ' files, ' : ''}one undo` : '';
    markLines(); markPlaces();
  }

  // What is ticked, marked in the page: the symbols, else the references
  function markPlaces() {
    if (!(window.CSS && CSS.highlights)) return;
    if (PANELS.shown !== 'rename' || !RN.what || SRC.on) { CSS.highlights.delete('rename-place'); CSS.highlights.delete('rename-now'); return; }
    const w = RN.what, ranges = [], add = (n) => { const r = document.createRange(); r.selectNodeContents(n); ranges.push(r); };
    if (w.kind === 'label') { for (const c of document.querySelectorAll('#doc .chip.ref')) if ((c.dataset.src || '').split(/[{},[\]]/).some((k) => k.trim() === w.name)) add(c); } else {
      const one = mathOnly(w.name), glyphs = one ? leaves(one) : [], word = w.kind === 'macro' || glyphs.length !== 1;
      const has = new RegExp(RENAME.isWord(w.name) ? w.name.replace('\\', '\\\\') + '(?![A-Za-z@])' : w.name.slice(0, 1).replace(/[^A-Za-z]/g, '\\$&'));
      let n = 0;
      for (const c of document.querySelectorAll('#doc .chip.math')) {
        const src = c.dataset.src || '';
        if (!has.test(src) || inLeftOut(c) || n > 4000) continue;
        const k = w.kind === 'macro' ? 1 : REPL.symbolEdits(src.slice(...REPL.mathSpan(src)), w.name, 'x').edits.length;
        if (!k) continue;
        n++;
        const hit = word ? [] : leaves(c).filter((x) => x.data === glyphs[0].data && x.parentElement.className.replace(/\s*mtight/, '') === glyphs[0].parentElement.className);
        if (hit.length) hit.forEach(add); else if (glyphs.length > 1) { const hits = runs(leaves(c), glyphs); if (hits.length) ranges.push(...hits); else add(c.querySelector('.katex-html') || c); } else add(c.querySelector('.katex-html') || c);
      }
    }
    CSS.highlights.set('rename-place', new Highlight(...ranges));
  }
  const leaves = (n) => { const out = [], w = document.createTreeWalker(n.querySelector('.katex-html') || n, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (w.currentNode.data.replace(/\u200b/g, '').trim()) out.push(w.currentNode); return out; };
  // a macro that shows as several letters: the same letters one after the other
  function runs(all, want) {
    const out = [];
    for (let i = 0; i + want.length <= all.length; i++) if (want.every((x, k) => all[i + k].data === x.data)) { const r = document.createRange(); r.setStart(all[i], 0); r.setEnd(all[i + want.length - 1], all[i + want.length - 1].data.length); out.push(r); i += want.length - 1; }
    return out;
  }

  // ---------------------------------------------------------------- its keys

  const itemsOf = () => [...list.querySelectorAll('[role=treeitem]')];
  function focusOn(x) { if (!x) return; for (const y of itemsOf()) y.tabIndex = y === x ? 0 : -1; RN.here = x.dataset.at; x.focus({ preventScroll: true }); x.scrollIntoView({ block: 'nearest' }); }
  function toggle(x) {
    if (x.getAttribute('aria-disabled') === 'true') return;
    if (x.group) { const on = !x.group.places.every((p) => p.stuck || ticked(p)); for (const p of x.group.places) RN.on.delete(placeKey(p)); RN.group.set(x.group.id, on); } else if (x.place) RN.on.set(placeKey(x.place), !ticked(x.place));
    draw();
  }
  function unfold(x, open) { if (open === undefined) open = !RN.open.has(x.group.id); if (open) RN.open.add(x.group.id); else RN.open.delete(x.group.id); RN.here = x.dataset.at; draw(); }
  list.addEventListener('keydown', (e) => {
    const x = e.target.closest('[role=treeitem]'), all = itemsOf(), i = all.indexOf(x);
    if (!x || e.altKey || e.metaKey || e.ctrlKey) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'ArrowDown') { done(); focusOn(all[i + 1]); } else if (e.key === 'ArrowUp') { done(); if (i) focusOn(all[i - 1]); else to.focus(); }
    else if (e.key === 'Home') { done(); focusOn(all[0]); } else if (e.key === 'End') { done(); focusOn(all[all.length - 1]); }
    else if (e.key === ' ') { done(); if (!x.more) toggle(x); }
    else if (e.key === 'ArrowRight' && x.group) { done(); if (RN.open.has(x.group.id)) focusOn(all[i + 1]); else unfold(x, true); }
    else if (e.key === 'ArrowLeft') { done(); if (x.group) unfold(x, false); else focusOn(all.slice(0, i).findLast((y) => y.group)); }
    else if (e.key === 'Enter') { done(); if (x.group) unfold(x); else if (x.more) more(x); else show(x); }
  });
  const more = (x) => { RN.open.add('all ' + x.more.id); draw(); };
  list.addEventListener('mousedown', (e) => { if (e.target.closest('[role=treeitem]')) e.preventDefault(); });
  list.addEventListener('click', (e) => {
    const x = e.target.closest('[role=treeitem]');
    if (!x) return;
    focusOn(x);
    if (x.more) more(x); else if (e.target.closest('.rn-switch, .rn-box')) toggle(x); else if (x.group) unfold(x); else show(x);
  });
  // The place in the page, the focus stays in the list
  async function show(x) {
    const p = x.place, back = document.activeElement;
    if (p.kind === 'extra') { toast(`${p.file} is not part of the page: open it from Files`); return; }
    const seg = !SRC.on && segOfPlace(p);
    if (SRC.on || !seg || p.kind === 'defs' || p.kind === 'comment' || p.kind === 'verbatim') {
      if (!SRC.on) await toggleSource(true);
      if (SRC.name !== p.file) await openSourceFile(p.file);
      const ta = $('#srcta');
      ta.setSelectionRange(p.from, p.to);
      const line = ta.value.slice(0, p.from).split('\n').length;
      ta.scrollTop = Math.max(0, srcLineTop(line) - ta.clientHeight / 3);
      back.focus({ preventScroll: true });
      return;
    }
    caretAtSource(p.file, p.from);
    const now = [...list.querySelectorAll('[role=treeitem]')].find((y) => y.dataset.at === x.dataset.at);
    if (now) now.focus({ preventScroll: true });
    const r = getSelection().rangeCount && getSelection().getRangeAt(0), c = r && chipHere(getSelection());
    if (window.CSS && CSS.highlights && c) { const q = document.createRange(); q.selectNode(c); CSS.highlights.set('rename-now', new Highlight(q)); }
  }
  const segOfPlace = (p) => { let at = 0; for (const s of FILES[p.file].segs || []) { const n = segSource(s).length; if (p.from < at + n) return s.edit ? s : null; at += n; } return null; };

  // -------------------------------------------------------------- the renaming

  async function take(what, given = true) {
    RN.what = what; RN.others = []; RN.group.clear(); RN.on.clear(); RN.opened = null; RN.here = null;
    if (given && what) { from.value = what.name; size(); }
    renamePlaces(); draw();
    if (!what) return;
    if (what.kind === 'macro') await filesBeside(); else if (what.kind === 'symbol') await askMeaning(what);
    if (RN.what === what) { renamePlaces(); draw(); }
  }
  async function askMeaning(what) {
    try {
      const r = await fetch('/api/rename/meaning', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ texts: paperTexts(), symbol: what.name }) });
      if (r.ok && RN.what === what) RN.others = (await r.json()).others || [];
    } catch (e) { /* the server is away: nothing is known of other meanings */ }
  }
  // the .bib files, and .tex files of the folder that are not in the paper
  async function filesBeside() {
    if (RN.beside && RN.besideOf === DOC.path) return;
    const out = {};
    try {
      const names = (await (await fetch('/api/srcfiles')).json()).filter((f) => !f.doc && !FILES[f.name]).map((f) => f.name).slice(0, 40);
      await Promise.all(names.map(async (n) => { const r = await fetch('/api/srcfile?name=' + encodeURIComponent(n)); const d = r.ok && await r.json(); if (d && !d.truncated) out[n] = { text: d.text, base: d.hash }; }));
    } catch (e) { return; }
    RN.beside = out; RN.besideOf = DOC.path;
  }
  function nameIt(name) {
    name = name.trim();
    if (!name) return null;
    const { how } = RN.set || (RN.set = renameSetting());
    return labelKeys().has(name) ? { kind: 'label', name } : how.own.has(RENAME.bare(name)) && name.length > 1 ? { kind: 'macro', name: RENAME.bare(name) } : REPL.balanced(name) && /^(?:[A-Za-z0-9]|\\[A-Za-z])/.test(name) && !/\s/.test(name) ? { kind: 'symbol', name } : null;
  }
  from.addEventListener('input', () => { size(); clearTimeout(from.t); from.t = setTimeout(() => take(nameIt(from.value), false), 200); });
  to.addEventListener('input', () => { RN.to = to.value; clearTimeout(to.t); to.t = setTimeout(() => { renamePlaces(); draw(); }, 80); });
  for (const f of [from, to]) f.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); if (f === from) to.focus(); else focusOn(itemsOf()[0]); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); focusOn(itemsOf().find((x) => x.tabIndex === 0) || itemsOf()[0]); }
  });
  async function rename() {
    clearTimeout(to.t); RN.to = to.value;
    commit();
    const old = RN.texts;
    renamePlaces();
    if (RN.texts !== old && RN.places.length) { draw(); toast('The text has changed: look at the list again'); return; }
    draw();
    if (go.disabled) return;
    const w = RN.what, next = w.kind === 'macro' ? RENAME.bare(RN.to.trim()) : RN.to.trim(), edits = RN.places.filter(ticked), left = RN.places.length - edits.length;
    for (const n of new Set(edits.map((e) => e.file))) if (!FILES[n] && !SRC.extra[n]) SRC.extra[n] = { text: RN.beside[n].text, disk: RN.beside[n].text, base: RN.beside[n].base };
    if (w.kind === 'label') renamedLabel(w.name, next);
    if (w.kind === 'macro') for (const k of ['macros', 'optmacros']) if (DOC[k] && DOC[k][w.name] !== undefined) DOC[k][next] = DOC[k][w.name];
    if (edits.some((e) => e.kind === 'defs')) for (const f of new Set(edits.map((e) => e.file))) if (FILES[f]) for (const d of PTEXT.definitions(PTEXT.mask(FILES[f].text))) if (!d.env) RN.follow.add(d.name);
    const seen = SRC.on ? [$('#srcta').selectionStart, $('#srcta').scrollTop] : null;
    applyEdits(edits, SRC.on ? null : RN.at);
    if (seen) { srcLoad(srcText(SRC.name)); paintSource(); SRC.undoBase = HISTORY.undo.length; $('#srcta').setSelectionRange(seen[0], seen[0]); $('#srcta').scrollTop = seen[1]; }
    RN.beside = null;
    const files = new Set(edits.map((e) => e.file)).size;
    closePanel();
    toast(`${w.name} is ${next} now: ${edits.length === 1 ? 'one place' : edits.length + ' places'}${files > 1 ? ` in ${files} files` : ''}${left ? `, ${left} left as ${left === 1 ? 'it was' : 'they were'}` : ''}. ${prettyChord('C-z')} takes it back`, 'ok');
  }
  go.onclick = rename;
  Object.assign(RN, { mathOnly, leaves, runs });      // (for the card of a symbol, inview.js)

  addPanel({ id: 'rename', title: 'Rename', menu: 'Rename a symbol, macro or label', keys: ['F2'], run: () => renameThis(renameTarget()), icon: '<path d="M3 13h10M4 10.5 10.5 4l2 2L6 12.5H4z"/>',
    open(box) {
      if (!box.firstChild) {
        const top = el('div', 'rn-top'), scroll = el('div', 'panel-scroll'), bottom = el('div', 'panel-foot');
        top.append(line, pick, says, look); scroll.append(top, list); bottom.append(go, foot);
        box.append(scroll, bottom);
        box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); e.stopPropagation(); rename(); } });
      }
      const t = RN.next || renameTarget();
      RN.next = null;
      RN.at = t.at; RN.choices = t.choices; RN.to = to.value = ''; RN.beside = null;
      from.value = ''; size();
      RN.set = renameSetting();
      take(t.what);
    },
    close() { markPlaces(); } });
  // F2 again, on another symbol: that one
  const def = ACTION_DEFS.find(([id]) => id === 'panel-rename');
  def[1] = 'Rename the symbol, macro or label at the cursor, in all files: the places are listed first';
  def[4] = () => { if ($('#panel').contains(document.activeElement) && PANELS.shown === 'rename') { to.focus(); to.select(); return; } renameThis(renameTarget()); };
  def[4].inField = def[4].inSource = true;
  applyKeymap();
  window.renameThis = (t) => { RN.next = t; openPanel('rename'); (t.what ? to : from).focus(); };
  document.addEventListener('paper-drawn', () => { if (PANELS.shown === 'rename' && RN.what) setTimeout(() => { if (PANELS.shown === 'rename') { renamePlaces(); draw(); } }, 0); });
  if (typeof ALIASES !== 'undefined') { ALIASES['panel-rename'] = 'refactor replace symbol notation letter label macro everywhere'; SHORT['panel-rename'] = 'Rename a symbol, macro or label'; }
}

// The page shows the macros as the text defines them now: after a renaming in
// their bodies, and after its undo.  Called before the page is drawn.
function macrosFollow() {
  if (!RN.follow.size) return;
  for (const f of Object.values(FILES)) for (const d of PTEXT.definitions(PTEXT.mask(f.text || ''))) {
    const k = '\\' + d.name;
    if (!d.env && RN.follow.has(d.name) && DOC.macros && typeof DOC.macros[k] === 'string' && DOC.macros[k] !== d.body) { DOC.macros[k] = d.body; KATEX_CACHE.clear(); }
  }
}
