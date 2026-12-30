// What a reference or a symbol stands for, without leaving the line.
//
// Alt+. shows a card at the reference, citation or symbol at the cursor: the
// statement and where it is used, or the sentence that says what the symbol
// is.  Alt+. again goes there, Alt+Left comes back.  The mouse resting on one
// opens the same card (a setting); typing never does.  Alt+H holds the
// statement being proved at the top of the text while its proof is in view.
//
// Which sentence says what a symbol is: features/symbolcard.py.  How often it
// is used is what Rename would change (usesOf, rename.js).
'use strict';
const CARD = { box: null, mouse: false, go: null, anchor: null, chip: null, title: '', timer: 0, seq: 0, hover: true, known: new Map(), over: null };
const HELD = { on: false, full: false, box: null, at: null, drawn: '', timer: 0, spot: null };
window.heldHeight = 0;

// ------------------------------------------------- the statements of the paper

// { files, name, how, list: [{ file, from, to, open, close, env, title, key, said }], proofs }
// of the texts as they are; made again when one of them changes
function paperMap() {
  const now = Object.entries(FILES).filter(([n]) => srcDoc(n)).map(([n, f]) => [n, f.text || '']), was = paperMap.was;
  const sum = JSON.stringify([(DOC.aux && DOC.aux.labels) || {}, DOC.flags || {}]);
  if (was && was.sum === sum && was.now.length === now.length && was.now.every(([n, t], i) => now[i][0] === n && now[i][1] === t)) return was.map;
  const { files, how } = renameSetting(), name = placeNames(files), th = DOC.theorems || {}, list = [], proofs = [];
  for (const x of name.list) {
    const o = name.of[x.file], e = th[x.env] && o && o.all.find((y) => y.from === x.from);
    if (!e) continue;
    let open = e.open;
    // \begin{restatable}[name]{theorem}{again}
    const t = PTEXT.nameOf(files[x.file], o.m, e);
    if (t) open = t.to;
    if (/^restatable/.test(e.env)) for (let k = 0; k < 2; k++) { const i = PTEXT.skip(o.m, open); if (o.m[i] === '{') open = PTEXT.groupEnd(o.m, i); }
    list.push({ file: x.file, from: e.from, to: e.to, open, close: e.close, env: x.env, title: t ? t.text : '', key: (PTEXT.ownLabel(o.m, e, o.all) || {}).key || '', said: name.statement(x) });
  }
  const map = { files, name, how, list, proofs };
  for (const [file, o] of Object.entries(name.of)) for (const e of o.all) if (/^proof/i.test(e.env)) proofs.push({ file, from: e.from, to: e.to, open: e.open, of: provedBy(map, file, e) });
  paperMap.was = { now, sum, map };
  CARD.known.clear();
  return map;
}
// what a proof proves: the statement it names, else the one before it
function provedBy(map, file, e) {
  const o = map.name.of[file], t = PTEXT.nameOf(map.files[file], o.m, e), i = t ? t.to : PTEXT.skip(o.m, e.open);
  const head = t ? t.text : /of$/i.test(e.env) && o.m[i] === '{' ? map.files[file].slice(i, PTEXT.groupEnd(o.m, i)) : '';
  const named = named_(map, head);
  if (named) return named;
  if (/\\[A-Za-z]*ref\b|\\ref/.test(head)) return null;
  const before = map.list.filter((s) => s.file === file && s.to <= e.from).pop();
  if (!before) return null;
  // (a new section between them: the proof is of something else, and does not say of what)
  const between = o.m.slice(before.to, e.from), heads = [...between.matchAll(/\\(?:sub)*section\*?\s*(?=\{)/g)].pop();
  if (!heads) return before;
  const a = before.to + heads.index + heads[0].length;
  return named_(map, map.files[file].slice(a, PTEXT.groupEnd(o.m, a)));
}
const named_ = (map, text) => { for (const x of text.matchAll(/\{([^{}]*)\}/g)) for (const k of x[1].split(',')) { const s = map.list.find((y) => y.key && (y.key === k.trim() || y.key.endsWith(':' + k.trim()))); if (s) return s; } return null; };
// the proof a place is in: { of, from, to }, also a section called "Proof of Lemma 2"
function proofAt(map, file, a, b = a) {
  const p = map.proofs.filter((x) => x.file === file && x.from <= b && x.to >= a).pop();
  if (p) return p;
  if (map.list.some((s) => s.file === file && s.from <= b && s.to >= a)) return null;
  const o = map.name.of[file], h = o && [...o.m.slice(0, b + 1).matchAll(/\\(?:sub)*section\*?\s*(?=\{)/g)].pop();
  if (!h) return null;
  const i = h.index + h[0].length, text = map.files[file].slice(i, PTEXT.groupEnd(o.m, i)), of = /\bproofs?\b/i.test(text) && named_(map, text);
  return of ? { file, from: h.index, to: map.files[file].length, of } : null;
}
const statementAt = (map, file, off) => map.list.filter((s) => s.file === file && s.from <= off && off <= s.to).pop() || null;

// where a label is referred to: [{ of: the statement proved there, or null, said, file, from }]
function usesOfLabel(map, key, self) {
  const out = [], seen = new Set();
  for (const p of RENAME.find(map.files, { kind: 'label', name: key }, '', map.how)) {
    if (!p.on || p.def || p.kind === 'extra') continue;
    const inside = statementAt(map, p.file, p.from), proof = !inside && proofAt(map, p.file, p.from), of = proof && proof.of;
    if (self && (of === self || inside === self)) continue;        // (its own proof is no use of it)
    const said = of ? of.said : inside ? inside.said : map.name(p.file, p.from), id = (of ? 'p ' : 'x ') + said;
    if (!said || seen.has(id)) continue;
    seen.add(id);
    out.push({ of, said, file: p.file, from: p.from });
  }
  return out;
}

// ------------------------------------------------------------------- the card

const cardLink = (text, run) => { const b = el('button', 'cv-link', text); b.type = 'button'; b.onclick = run; return b; };
// a sentence or a statement as the page shows it
function cardText(src, cls) {
  const d = el('div', cls);
  const clean = src.replace(/\\[^]|%[^\n]*(?:\n[ \t]*)?/g, (m) => (m[0] === '%' ? '' : m)).replace(/\\label\s*\{[^{}]*\}/g, '').replace(/^\s+|\s+$/g, '').replace(/\n[ \t]*\n\s*/g, '\n\n');
  try { renderMathless(clean, d); } catch (e) { d.textContent = clean; }
  for (const n of d.querySelectorAll('[title]')) n.removeAttribute('title');
  for (const n of d.querySelectorAll('[tabindex]')) n.removeAttribute('tabindex');
  return d;
}
function statementHead(s) {
  const h = el('span', 'cv-head ' + statementKind(s.env), s.said), out = [h];
  if (s.title) { const t = cardText(s.title, 'cv-title'); const n = el('span', 'cv-title'); n.append(' (', t, ')'); out.push(n); }
  out.push(el('span', 'cv-title', '. '));
  return out;
}
function statementText(map, s) {
  const d = cardText(map.files[s.file].slice(s.open, s.close), 'cv-body' + (statementKind(s.env) === 'k-res' ? ' it' : ''));
  d.prepend(...statementHead(s));
  return d;
}
// the page a block is on, where the last build says so
const pageOf = (file, off) => { const seg = segOfOffset(file, off), p = seg && seg.el && seg.el.closest('.page'), m = p && !p.classList.contains('stale') && p.querySelector('.pagemark'); return m && /^page \d/.test(m.textContent) ? m.textContent.slice(5) : ''; };
function segOfOffset(file, off) {
  let at = 0, last = null;
  for (const s of (FILES[file] || {}).segs || []) { if (s.removed) continue; if (s.el) last = s; at += s.src.length; if (off < at) return s.el ? s : last; }
  return last;
}
// (KaTeX writes each formula twice)
const cardSaid = (box) => { const c = box.cloneNode(true); for (const x of c.querySelectorAll('.katex-mathml, kbd')) x.remove(); return c.textContent.replace(/\s+/g, ' ').trim(); };
const keyHint = (id) => el('kbd', '', prettyChord((keysOfAct(id)[0]) || ''));

// "Used in the proofs of Theorem 1 and Theorem 2, and in Section 5"
function usedLine(map, key, self) {
  const d = el('span', 'cv-used'), all = usesOfLabel(map, key, self);
  if (!all.length) { d.append(self ? 'Not used anywhere else' : ''); return d; }
  const draw = (most) => {
    const some = all.slice(0, most), proofs = some.filter((u) => u.of), rest = some.filter((u) => !u.of);
    const row = (list) => list.forEach((u, i) => d.append(i ? (i === list.length - 1 && some.length === all.length ? ' and ' : ', ') : '', cardLink(u.said, () => goPlace(map, u.file, u.from, u.said))));
    d.replaceChildren('Used in ');
    if (proofs.length) { d.append(proofs.length > 1 ? 'the proofs of ' : 'the proof of '); row(proofs); }
    if (rest.length) { if (proofs.length) d.append(', and in '); row(rest); }
    if (some.length < all.length) d.append(' and ', cardLink(`${all.length - some.length} more`, () => { draw(99); placeCard(); }));
  };
  draw(3);
  return d;
}

// what a \ref names: { node, go, said }
function labelCard(map, key) {
  const s = map.list.find((x) => x.key === key), part = el('section', 'cv-part');
  if (s) {
    const body = statementText(map, s), meta = el('div', 'cv-meta');
    meta.append(usedLine(map, key, s));
    part.append(body, meta);
    return { node: part, meta, said: s.said, go: () => goLabel(map, key, s) };
  }
  const def = RENAME.find(map.files, { kind: 'label', name: key }, '', map.how).find((p) => p.def && p.on);
  if (!def) {
    const near = nearLabels(key)[0];
    part.append(el('div', 'cv-none', `No label ${key} in this paper.${near ? ` Did you mean ${near}?` : ''}`));
    return { node: part, meta: null, said: '', go: null };
  }
  const o = map.name.of[def.file], t = map.files[def.file], up = o.all.filter((e) => e.from <= def.from && def.from < e.to), said = refText('Cref', key).replace(/\u00a0/g, ' ');
  const maths = up.findLast((e) => PTEXT.MATHS.test(e.env)), float = up.findLast((e) => /figure|table|algorithm|listing/i.test(e.env)), body = el('div', 'cv-body');
  body.append(el('span', 'cv-head', said));
  if (maths) {
    let [a, b] = [maths.open, maths.close];
    if (/^(?:align|gather|eqnarray|flalign|alignat)/.test(maths.env)) for (const x of t.slice(a, b).matchAll(/\\\\(?:\[[^\]]*\])?/g)) { const at = maths.open + x.index; if (at < def.from) a = at + x[0].length; else { b = at; break; } }
    const src = t.slice(a, b).replace(/^\s*\{\d+\}/, '').replace(/\\label\s*\{[^{}]*\}|&|\\(?:nonumber|notag)(?![A-Za-z])|\\tag\*?\{[^{}]*\}/g, ' ').trim(), n = el('div', 'cv-eq');
    typesetInto('\\[' + src + '\\]', n, true);
    body.append(n);
  } else if (float) {
    const c = /\\caption\s*(?:\[[^\]]*\]\s*)?(?=\{)/.exec(o.m.slice(float.open, float.close)), i = c && float.open + c.index + c[0].length;
    if (c) body.append('. ', cardText(t.slice(i + 1, PTEXT.groupEnd(o.m, i) - 1), 'cv-title'));
  } else {
    const h = [...o.m.slice(0, def.from).matchAll(/\\(?:part|chapter|(?:sub){0,2}section|paragraph)\*?\s*(?:\[[^\]]*\]\s*)?(?=\{)/g)].pop(), i = h && h.index + h[0].length, e = h && PTEXT.groupEnd(o.m, i);
    if (h && !o.m.slice(e, def.from).trim()) body.append(' ', cardText(t.slice(i + 1, e - 1), 'cv-title'));
    else body.append(', in ' + (map.name(def.file, def.from) || def.file));
  }
  const meta = el('div', 'cv-meta');
  meta.append(usedLine(map, key, null));
  part.append(body, meta);
  return { node: part, meta, said, go: () => goLabel(map, key, null, def) };
}
function citeCard(map, key) {
  // an entry that stands in the paper itself: \bibitem{key} …
  for (const [file, o] of Object.entries(map.name.of)) for (const x of o.m.matchAll(/\\bibitem\s*(?:\[(?:[^[\]{}]|\{[^{}]*\})*\]\s*)?\{([^{}]*)\}/g)) if (x[1].trim() === key) {
    const at = x.index + x[0].length, end = o.m.slice(at).search(/\\bibitem(?![A-Za-z])|\\end\s*\{/), node = el('section', 'cv-part'), body = cardText(map.files[file].slice(at, end < 0 ? undefined : at + end), 'cv-body cv-cite'), n = (DOC.aux.cites || {})[key], meta = el('div', 'cv-meta', n ? `Reference [${n}]` : 'In the references');
    node.append(body, meta);
    return { node, meta, go: () => goPlace(map, file, x.index, 'Reference') };
  }
  const part = el('section', 'cv-part'), li = document.querySelector(`#doc .refs li[data-key="${CSS.escape(key)}"]`), known = li ? li.textContent.replace(/\s+/g, ' ').trim() : ((DOC.bib || {})[key] || '').replace(/\\[a-zA-Z]+|[{}]/g, '');
  const n = (DOC.aux.cites || {})[key];
  if (!known) { part.append(el('div', 'cv-none', `No entry ${key} in the references of this paper.`)); return { node: part, meta: null, go: null }; }
  const body = el('div', 'cv-body cv-cite', known), meta = el('div', 'cv-meta', n && !known.startsWith('[') ? `Reference [${n}]` : 'In the references');
  part.append(body, meta);
  return { node: part, meta, go: li ? () => { leaveFor(); followKey(key, true); } : null };
}

// ----------------------------------------------------------- going to a place

// the formula box is closed as it is, and Alt+Left opens it again where it can
function leaveFor() { closeCard(false); if (typeof FORMULA_BOX !== 'undefined' && FORMULA_BOX.chip) FORMULA_BOX.leave(); }
async function goPlace(map, file, off, what) {
  leaveFor();
  if (FILES[file]) off = Math.max(0, placeNow(map.files[file], FILES[file].text, off));      // (closing the formula may have changed it)
  const inSource = SRC.on || !segOfOffset(file, off) || off < map.name.of[file].body;
  if (inSource) {
    navPush();
    if (!SRC.on) await toggleSource(true);
    await openSourceFile(file, (FILES[file] ? FILES[file].text : map.files[file]).slice(0, off).split('\n').length, null, off);
    $('#srcta').focus({ preventScroll: true });
    toast(`${what} · ${prettyChord('M-ArrowLeft')} goes back`);
    return;
  }
  const seg = segOfOffset(file, off);
  if (!jumpTo(seg.el, what)) return;
  if (seg.edit && seg.edit.isContentEditable) caretAtSource(file, off);
}
async function goLabel(map, key, s, def) {
  if (SRC.on) { const at = s || def; return goPlace(map, at.file, s ? s.from : def.from, s ? s.said : key); }
  if (s) return goPlace(map, s.file, s.from, s.said);
  leaveFor();
  followKey(key, false);
}

// ------------------------------------------------------- the card of a symbol

// { name: { defs, others } } from the index of the paper
async function meanings(map, names, at) {
  const id = (n) => n + '\n' + (at ? at.file + at.off : ''), ask = names.filter((n) => !CARD.known.has(id(n)));
  if (ask.length) {
    try {
      const r = await fetch('/api/symbol/says', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ texts: paperTexts(), symbols: ask, at }) });
      if (!r.ok) return null;
      for (const [n, s] of Object.entries((await r.json()).symbols)) CARD.known.set(id(n), s);
    } catch (e) { return null; }
  }
  return Object.fromEntries(names.map((n) => [n, CARD.known.get(id(n)) || { defs: [], others: [] }]));
}
const times_ = (n) => (n === 1 ? 'one use' : `${n} uses`);
// field: in LaTeX one goes to the \newcommand of a macro, in the paper to the sentence
function symbolCard(map, what, said, field = false) {
  const part = el('section', 'cv-part cv-symbol'), n = usesOf(map.files, what, map.how, said.others).length, defs = said.defs, meta = el('div', 'cv-meta'), macro = what.kind === 'macro' ? findDefinition(what.name) : null;
  const glyph = () => { const g = el('span', 'cv-sym'), m = RN.mathOnly(what.name); if (m) g.append(m); else { g.className = 'cv-code'; g.textContent = what.name; } return g; };
  const place = (d) => { const page = pageOf(d.file, d.off); return (map.name(d.file, d.off) || d.file) + (page ? `, p. ${page}` : ''); };
  let go = null;
  if (!defs.length) {
    const line = el('div', 'cv-none');
    line.append('No definition found for ', glyph(), ' in this paper.');
    part.append(line);
    if (macro) go = () => { closeCard(false); goToDefinition(what.name); };
    else { const first = usesOf(map.files, what, map.how, said.others)[0]; if (first) { go = () => goPlace(map, first.file, first.from, `The first ${what.name}`); meta.append(cardLink('first in ' + (map.name(first.file, first.from) || first.file), go)); } }
  } else {
    const two = defs.length > 1;
    defs.slice(0, 2).forEach((d, i) => {
      const line = el('div', 'cv-def' + (two ? ' one' : '')), text = cardText(d.quote, 'cv-quote');
      if (!i) line.append(glyph());
      line.append(text);
      if (two) line.append(cardLink(place(d), () => goPlace(map, d.file, d.off, place(d))));
      part.append(line);
    });
    go = () => goPlace(map, defs[0].file, defs[0].off, `${what.name}: ${place(defs[0])}`);
    if (!two) meta.append(cardLink(`${defs[0].sure ? '' : 'perhaps '}defined in ${place(defs[0]).replace(/^(?:Abstract|Preamble|Proof)/, (w) => 'the ' + w.toLowerCase())}`, go));
  }
  meta.append(el('span', '', (defs.length === 1 ? (defs[0].sure ? 'one definition · ' : '') : defs.length ? `${defs.length} possible definitions · ` : '') + times_(n)));
  const toMacro = () => { closeCard(false); goToDefinition(what.name); };
  if (macro) meta.append(cardLink('its macro', toMacro));
  if (macro && field) go = toMacro;
  part.append(meta);
  return { node: part, meta, go };
}

// ------------------------------------------------------------- open and close

function cardBox() {
  if (CARD.box) return CARD.box;
  const box = CARD.box = el('div', 'cv');
  box.id = 'viewcard'; box.hidden = true; box.setAttribute('role', 'dialog');
  box.addEventListener('mousedown', (e) => { if (!e.target.closest('button')) e.preventDefault(); });
  box.addEventListener('mouseenter', () => clearTimeout(CARD.timer));
  box.addEventListener('mouseleave', () => { if (CARD.mouse) { clearTimeout(CARD.timer); CARD.timer = setTimeout(closeCard, 400); } });
  document.body.append(box);
  return box;
}
function closeCard(back = true) {
  CARD.seq++; clearTimeout(CARD.timer);
  if (!CARD.box || CARD.box.hidden) return;
  const inside = CARD.box.contains(document.activeElement);
  CARD.box.hidden = true; CARD.box.textContent = ''; CARD.go = null; CARD.anchor = null; CARD.over = null;
  if (CARD.chip) { if (CARD.title) CARD.chip.title = CARD.title; CARD.chip = null; }
  if (window.CSS && CSS.highlights) CSS.highlights.delete('card-symbol');
  if (inside && back) { const f = CARD.from; if (f && f.isConnected && /TEXTAREA|INPUT/.test(f.tagName)) f.focus({ preventScroll: true }); else caretBack(); }
}
function caretLine() {
  const s = getSelection();
  if (SRC.on || !s.rangeCount || !$('#doc').contains(s.focusNode)) return null;
  const r = s.getRangeAt(0).cloneRange(); r.collapse(false);
  const b = r.getClientRects()[0] || r.getBoundingClientRect();
  if (b.height) return b;
  const c = chipHere(s);
  if (c) return [...c.getClientRects()].pop() || null;
  // (between two things that are no text: beside the one before, or after)
  const n = r.startContainer, i = r.startOffset;
  for (const x of n.nodeType === 1 ? [n.childNodes[i - 1], n.childNodes[i]] : [n.previousSibling, n.nextSibling]) {
    if (!x) continue;
    const q = document.createRange(); q.selectNode(x);
    const z = [...q.getClientRects()].pop();
    if (z && z.height) return z;
  }
  return null;
}
// under what it is about, or above; the line with the cursor stays free
function placeCard() {
  const box = CARD.box, a = CARD.anchor && CARD.anchor();
  if (!box || box.hidden || !a) return;
  const w = box.offsetWidth, h = box.offsetHeight, top = chromeBottom() + 4, line = caretLine();
  const free = (y) => y >= top && y + h <= innerHeight - 6 && !(line && y < line.bottom && y + h > line.top);
  const under = a.bottom + 8, over = a.top - 8 - h, past = line ? line.bottom + 8 : under;
  const y = [under, over, past].find(free) ?? Math.max(top, Math.min(under, innerHeight - h - 6));
  box.style.left = Math.round(Math.max(8, Math.min(a.left - 12, innerWidth - w - 8))) + 'px';
  box.style.top = Math.round(y) + 'px';
}
function openCard({ parts, go, anchor, chip = null, mouse = false, over = null, pick = null, label }) {
  const seq = CARD.seq; closeCard(); CARD.seq = seq + 1;
  const box = cardBox();
  CARD.from = document.activeElement; CARD.mouse = mouse; CARD.go = go; CARD.anchor = anchor; CARD.over = over;
  if (mouse && chip && chip.title) { CARD.chip = chip; CARD.title = chip.title; chip.removeAttribute('title'); }      // (one of the two is enough)
  box.setAttribute('aria-label', label);
  if (pick) box.append(pick);
  box.append(...parts.map((p) => p.node));
  const last = parts.findLast((p) => p.meta);
  if (go && last) { const k = el('span', 'cv-key'); k.append(keyHint('showthing'), ' go there'); last.meta.append(k); }
  box.hidden = false;
  for (const b of box.querySelectorAll('.cv-body, .cv-quote')) b.classList.toggle('cut', b.scrollHeight > b.clientHeight + 3);
  placeCard();
  if (!mouse) announce(cardSaid(box).slice(0, 300));
}

// ------------------------------------------------- what is at the cursor, shown

const keysOfRef = (src) => { const g = [...src.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]); return [...new Set((/range/.test(src) ? g : g.slice(-1)).flatMap((k) => k.split(',')).map((k) => k.trim()).filter(Boolean))]; };
function openKeys_(map, src, cite, anchor, more = {}) {
  const parts = keysOfRef(src).slice(0, 3).map((k) => (cite ? citeCard(map, k) : labelCard(map, k)));
  if (!parts.length) return;
  openCard({ parts, go: (parts.find((p) => p.go) || {}).go || null, anchor, label: 'What it refers to', ...more });
  CARD.box.classList.toggle('several', parts.length > 1);
}
async function openSymbols(map, choices, at, anchor, more = {}) {
  const seq = ++CARD.seq, all = await meanings(map, choices.map((c) => c.name).slice(0, 14), at);
  if (seq !== CARD.seq) return;
  if (!all) { if (!more.mouse) toast('The program behind the page does not answer', 'error'); return; }
  const list = choices.slice(0, 14);
  if (more.mouse && !all[list[0].name].defs.length) return;           // (nothing to say: the mouse is not told so at every letter)
  let on = Math.max(0, list.findIndex((c) => all[c.name].defs.length));
  const draw = (focus) => {
    let pick = null;
    if (list.length > 1) {
      pick = el('div', 'pills cv-pick'); pick.setAttribute('role', 'tablist'); pick.setAttribute('aria-label', 'Symbols of this formula');
      list.forEach((c, i) => { const b = el('button'), m = RN.mathOnly(c.name); b.type = 'button'; b.append(m || c.name); b.setAttribute('role', 'tab'); b.setAttribute('aria-label', c.name); b.setAttribute('aria-selected', String(i === on)); b.setAttribute('aria-pressed', String(i === on)); b.tabIndex = i === on ? 0 : -1; b.onclick = () => { on = i; draw(true); }; pick.append(b); });
      pick.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d || e.altKey) return; e.preventDefault(); e.stopPropagation(); on = (on + d + list.length) % list.length; draw(true); };
    }
    const from = CARD.from, card = symbolCard(map, list[on], all[list[on].name], more.field);
    openCard({ parts: [card], go: card.go, anchor, pick, label: 'What the symbol stands for', ...more });
    if (focus) { CARD.from = from; CARD.box.querySelector('.cv-pick [tabindex="0"]').focus({ preventScroll: true }); }
    CARD.box.classList.remove('several');
    if (more.lit && window.CSS && CSS.highlights) CSS.highlights.set('card-symbol', new Highlight(more.lit));
  };
  draw(false);
}
const nothingToShow = () => toast(`Nothing to show here: put the cursor at a reference or a symbol. ${prettyChord(keysOfAct('holdstatement')[0] || '')} holds the statement being proved.`);

// a displayed formula ends its line: the cursor after it stands on the next one
function displayBefore(s) {
  const r = s.getRangeAt(0), n = r.startContainer;
  if (n.nodeType === 3 && n.data.slice(0, r.startOffset).trim()) return null;
  let x = n.nodeType === 3 ? n.previousSibling : n.childNodes[r.startOffset - 1];
  while (x && (x.nodeType === 3 ? !x.data.replace(/\u200b/g, '').trim() : x.nodeType === 1 && x.classList.contains('nl'))) x = x.previousSibling;
  return x && x.nodeType === 1 && x.matches('.chip.display[data-src]') ? x : null;
}
function showThing() {
  if (CARD.box && !CARD.box.hidden && !CARD.mouse) { if (CARD.go) CARD.go(); return; }
  closeCard();
  const ta = SRC.on ? $('#srcta') : drawerChip ? $('#drawer-src') : null;
  if (ta) return showInField(ta);
  const s = getSelection(), seg = caretSeg();
  if (!s.rangeCount || !seg || !FILES[seg.file] || !$('#doc').contains(s.focusNode)) return nothingToShow();
  const here = chipHere(s) || displayBefore(s), off = seg.edit ? paperCaretOffset(seg) : null;
  commit();
  const map = paperMap(), as = (n) => ({ kind: map.how.own.has(n) ? 'macro' : 'symbol', name: n }), chip = here && here.isConnected ? here : chipHere(s), at = { file: seg.file, off: off === null ? segStart(seg) : off };
  if (chip) {
    const src = chip.dataset.src || '', where = () => { const r = [...chip.getClientRects()].pop(); return chip.isConnected && r; };
    if (chip.classList.contains('cite')) return openKeys_(map, src, true, where);
    if (chip.classList.contains('ref')) return openKeys_(map, src, false, where);
    if (chip.classList.contains('math')) { const list = RENAME.symbolsOf(src).map((x) => as(x.name)); if (list.length) return openSymbols(map, list, at, where); }
    if (!chip.classList.contains('envmark')) { const one = RENAME.at(src, 1, map.how); if (one && one.kind === 'macro') return openSymbols(map, [one], at, where); }
  }
  // in the words of a statement, a heading, a figure: where it is used
  const b = off === null ? null : statementAt(map, seg.file, off), key = b ? b.key : ownKeyAt(seg, off), line = () => caretLine() || seg.el.getBoundingClientRect();
  if (b || key) {
    const part = el('section', 'cv-part'), meta = el('div', 'cv-meta'), head = el('div', 'cv-body'), name = b ? b.said : refText('Cref', key);
    head.append(el('span', 'cv-head ' + (b ? statementKind(b.env) : ''), name));
    if (key) meta.append(usedLine(map, key, b)); else meta.append('It has no label, so nothing refers to it');
    if (key && !meta.textContent) meta.append('Not used anywhere else');
    part.append(head, meta);
    return openCard({ parts: [{ node: part }], go: null, anchor: line, label: 'Where it is used' });
  }
  nothingToShow();
}
// in the LaTeX view and in the formula box
function showInField(ta) {
  const source = ta.id === 'srcta', at = ta.selectionStart;
  if (source) flushSource();
  const map = paperMap(), v = ta.value, bare = !source && !/^\s*(?:\$|\\\(|\\\[|\\begin)/.test(v), text = bare ? `$${v}$` : v, i = bare ? at + 1 : at, command = commandAt(v, at);
  const p = textAreaPoint(ta, at), line = new DOMRect(p.x - ta.scrollLeft, p.top - ta.scrollTop, 1, p.h), anchor = () => (source ? line : (typeof FORMULA_BOX !== 'undefined' && FORMULA_BOX.chip ? $('#drawer') : ta).getBoundingClientRect());
  const row = v.lastIndexOf('\n', at - 1) + 1, end = v.indexOf('\n', at);
  for (const c of v.slice(row, end < 0 ? v.length : end).matchAll(/\\[A-Za-z]*cite[A-Za-z]*\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g)) if (row + c.index <= at && at <= row + c.index + c[0].length) return openKeys_(map, c[0], true, anchor);
  const what = RENAME.at(text, i, map.how) || (bare ? RENAME.at(text, Math.max(1, i - 1), map.how) : null);
  if (what && what.kind === 'label') return openKeys_(map, `\\ref{${what.name}}`, false, anchor);
  // a command of LaTeX, or one that stands for no symbol
  if (command && (!what || (what.kind === 'symbol' && what.name === command && !RN.mathOnly(command)))) return goToDefinition(command);
  if (!what) return command === null ? goToDefinition(null) : nothingToShow();
  const file = source ? SRC.name : (segOf(drawerChip) || {}).file;
  openSymbols(map, [what], file && FILES[file] ? { file, off: source ? at : segStart(segOf(drawerChip)) } : null, anchor, { field: true });
}

addEventListener('keydown', (e) => {
  const box = CARD.box;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
  clearTimeout(CARD.timer);
  if (!box || box.hidden) { CARD.seq++; return; }
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); }, inside = box.contains(document.activeElement);
  const mine = keysOfAct('showthing').includes(keyName(e)) || keysOfAct('src-definition').includes(keyName(e));
  if (mine && !CARD.mouse) { stop(); if (CARD.go) CARD.go(); return; }
  if (e.key === 'Escape' && !CARD.mouse) { stop(); closeCard(); return; }
  if (e.key === 'Tab' && !CARD.mouse && !e.ctrlKey && !e.altKey) {
    const all = [...box.querySelectorAll('button:not([tabindex="-1"])')], i = all.indexOf(document.activeElement), next = all[inside ? i + (e.shiftKey ? -1 : 1) : 0];
    if (next) { stop(); next.focus({ preventScroll: true }); return; }
    if (inside) { stop(); closeCard(); return; }
  }
  if (inside && /^(?:Enter| |ArrowLeft|ArrowRight)$/.test(e.key) && !e.altKey && !e.ctrlKey) return;
  closeCard();
}, true);
addEventListener('beforeinput', () => closeCard(false), true);       // (what comes without a key: a paste, an input method)
addEventListener('mousedown', (e) => { if (!(e.target.closest && e.target.closest('#viewcard'))) closeCard(false); }, true);
addEventListener('scroll', (e) => { if (CARD.box && !CARD.box.hidden && !CARD.box.contains(e.target)) { const a = CARD.anchor && CARD.anchor(); if (!a || CARD.mouse || e.target !== document || a.bottom < chromeBottom() || a.top > innerHeight) closeCard(); else placeCard(); } }, { capture: true, passive: true });
addEventListener('resize', () => closeCard());
document.addEventListener('paper-drawn', () => closeCard(false));

// ------------------------------------------------------- the mouse, at rest

// the symbol of a formula under the pointer: { name, range }, or null
function symbolUnder(chip, x, y) {
  const all = RN.leaves(chip), same = (n) => n.parentElement.className.replace(/\s*mtight/, '');
  let best = null;
  for (const c of RENAME.symbolsOf(chip.dataset.src || '')) {
    const one = RN.mathOnly(c.name), want = one ? RN.leaves(one) : [];
    if (!want.length) continue;
    for (const r of RN.runs(all, want)) {
      if (![...r.getClientRects()].some((b) => x >= b.left - 1 && x <= b.right + 1 && y >= b.top && y <= b.bottom)) continue;
      if (want.length === 1 && same(r.startContainer) !== same(want[0])) continue;
      if (!best || want.length > best.n) best = { name: c.name, range: r, n: want.length };
    }
  }
  return best;
}
function rested(target, x, y) {
  const chip = outerChip(target);
  if (!chip || !chip.isConnected || SRC.on || drawerChip || !$('#doc').contains(chip) || document.querySelector('.popover:not([hidden]), #menu:not([hidden])') || !getSelection().isCollapsed) return;
  const file = (segOf(chip) || {}).file;
  if (!file || !FILES[file]) return;
  const near = () => chip.isConnected && ([...chip.getClientRects()].find((r) => y >= r.top - 2 && y <= r.bottom + 2) || chip.getBoundingClientRect());
  if (chip.classList.contains('cite') || chip.classList.contains('ref')) return openKeys_(paperMap(), chip.dataset.src || '', chip.classList.contains('cite'), near, { mouse: true, chip, over: near });
  if (!chip.classList.contains('math')) return;
  const hit = symbolUnder(chip, x, y);
  if (!hit) return;
  const map = paperMap(), kind = map.how.own.has(hit.name) ? 'macro' : 'symbol', at = () => (chip.isConnected ? hit.range.getBoundingClientRect() : null);
  openSymbols(map, [{ kind, name: hit.name }], { file, off: segStart(segOf(chip)) }, at, { mouse: true, chip, over: at, lit: hit.range });
}
document.addEventListener('mousemove', (e) => {
  if (!CARD.hover || (!e.movementX && !e.movementY)) return;
  if (CARD.box && !CARD.box.hidden) {
    if (!CARD.mouse) return;
    const r = CARD.over && CARD.over();
    if (CARD.box.contains(e.target) || (r && e.clientX >= r.left - 3 && e.clientX <= r.right + 3 && e.clientY >= r.top - 3 && e.clientY <= r.bottom + 10)) { clearTimeout(CARD.timer); CARD.timer = 0; return; }
    if (!CARD.timer) CARD.timer = setTimeout(() => { CARD.timer = 0; closeCard(); }, 400);
    return;
  }
  clearTimeout(CARD.timer); CARD.timer = 0; CARD.seq++;
  if (e.buttons || !e.target.closest || !e.target.closest('#doc .chip')) return;
  const { target, clientX, clientY } = e;
  CARD.timer = setTimeout(() => { CARD.timer = 0; rested(target, clientX, clientY); }, 400);
}, { passive: true });
function setCards(on) { CARD.hover = on; if (!on) closeCard(); try { localStorage.setItem('cards', on ? '1' : '0'); } catch (e) { /* storage unavailable */ } }
try { CARD.hover = localStorage.getItem('cards') !== '0'; } catch (e) { /* storage unavailable */ }

// ------------------------------------------------- the statement being proved

// the block the reading is at: of the cursor while it is in view, else in the middle
function readingAt() {
  const seg = caretSeg(), top = chromeBottom(), seen = (s) => { const r = s.el.getBoundingClientRect(); return r.height && r.bottom > top && r.top < innerHeight; };
  if (seg && seg.el && seg.el.isConnected && FILES[seg.file] && seen(seg)) {
    const line = caretLine();
    if (!line || (line.bottom > top - (window.heldHeight || 0) && line.top < innerHeight)) return seg;
  }
  const all = ORDER.filter((s) => s.el && s.el.isConnected && !s.removed && s.kind !== 'gap' && s.kind !== 'hidden'), mid = top + (innerHeight - top) / 3;
  let lo = 0, hi = all.length - 1, at = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (all[m].el.getBoundingClientRect().top <= mid) { at = all[m]; lo = m + 1; } else hi = m - 1; }
  return at;
}
function proofHere() {
  const seg = readingAt();
  if (!seg || !FILES[seg.file] || !FILES[seg.file].segs) return null;
  const map = paperMap(), from = segFrom(seg);
  if (!map.name.of[seg.file]) return null;
  const p = proofAt(map, seg.file, from, from + Math.max(0, seg.src.trimEnd().length - 1));
  return p && { map, proof: p, of: p.of };
}
const segFrom = (seg) => { let at = 0; for (const s of FILES[seg.file].segs) { if (s === seg) break; at += s.src.length; } return at; };
// where the statement itself is on the screen
function boundsOf(s) {
  let at = 0, top = Infinity, bottom = -Infinity;
  for (const seg of FILES[s.file].segs) { const to = at + seg.src.length; if (seg.el && seg.kind !== 'gap' && to > s.from && at < s.to) { const r = seg.el.getBoundingClientRect(); if (r.height) { top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); } } at = to; }
  return top === Infinity ? null : { top, bottom };
}
function heldBox() {
  if (HELD.box) return HELD.box;
  const box = HELD.box = el('section', 'held');
  box.id = 'held'; box.hidden = true; box.setAttribute('aria-label', 'The statement being proved');
  box.addEventListener('mousedown', (e) => e.preventDefault());
  document.body.append(box);
  return box;
}
function hideHeld() {
  if (HELD.box) HELD.box.hidden = true;
  if (window.heldHeight) { window.heldHeight = 0; document.documentElement.style.removeProperty('--held-height'); }
}
function drawHeld() {
  HELD.timer = 0;
  const here = HELD.on && !SRC.on && DOC && !document.body.classList.contains('referee') && !DIFF_SHOWN ? proofHere() : null;
  if (!here || !here.of) return hideHeld();
  const s = here.of, bars = $('#chrome').getBoundingClientRect().bottom, find = $('#findbar'), top = !find.hidden ? Math.max(bars, find.getBoundingClientRect().bottom) : bars, own = boundsOf(s);
  if (own && own.top >= top - 2 && own.bottom <= innerHeight) return hideHeld();        // it is there to be read
  const box = heldBox(), text = here.map.files[s.file].slice(s.from, s.to), sum = JSON.stringify([s.said, text, HELD.full, s.file, s.from]);
  const page = $('#doc').getBoundingClientRect(), cs = getComputedStyle($('#doc')), left = page.left + parseFloat(cs.paddingLeft), wide = page.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  box.hidden = false;
  box.style.left = Math.max(4, left - 18) + 'px'; box.style.width = Math.min(innerWidth - 8, wide + 36) + 'px'; box.style.top = top + 6 + 'px';
  box.style.fontSize = cs.fontSize;
  if (HELD.drawn !== sum || HELD.width !== box.style.width) {
    HELD.drawn = sum; HELD.width = box.style.width;
    const head = el('div', 'held-top'), body = statementText(here.map, s), more = cardLink('', () => holdStatement()), pg = pageOf(s.file, s.from);
    head.append(el('span', '', 'Being proved' + (pg ? `, page ${pg}` : '')), el('span', 'held-gap'), cardLink('Go there', () => goPlace(here.map, s.file, s.from, s.said)), more);
    box.className = 'held ' + statementKind(s.env) + (HELD.full ? ' full' : '');
    box.replaceChildren(head, body);
    HELD.cut = body.scrollHeight > body.clientHeight + 3;
    body.classList.toggle('cut', HELD.cut && !HELD.full);
    more.append(HELD.cut && !HELD.full ? 'Show all ' : 'Close ', keyHint('holdstatement'));
  }
  const h = box.offsetHeight + 6, line = caretLine();
  // the line with the cursor is never under it
  if (line && line.bottom > top && line.top < top + h + 2) { if (HELD.clear) { HELD.clear = false; setHeldHeight(h); window.scrollBy(0, line.top - (top + h + 12)); return; } return hideHeld(); }
  HELD.clear = false;
  setHeldHeight(h);
}
function setHeldHeight(h) { if (window.heldHeight !== h) { window.heldHeight = h; document.documentElement.style.setProperty('--held-height', h + 'px'); } }
const heldSoon = () => { if (HELD.on && !HELD.timer) HELD.timer = setTimeout(() => requestAnimationFrame(drawHeld), 40); };

// Alt+H: hold it; all of it, if it is long; let it go
function holdStatement() {
  if (SRC.on) { toast('The statement is held in the paper, not in the LaTeX view'); return; }
  commit();
  if (HELD.on) {
    const seen = HELD.box && !HELD.box.hidden;
    if (seen && HELD.cut && !HELD.full) { HELD.full = true; HELD.clear = true; drawHeld(); return; }
    HELD.on = HELD.full = false; HELD.drawn = ''; hideHeld();
    if (!seen) toast('Statements are no longer held');
    return;
  }
  const here = proofHere();
  if (!here) { toast('Put the cursor in a proof: this holds what it proves in view'); return; }
  if (!here.of) { toast('This proof does not say what it proves: write \\begin{proof}[Proof of \\cref{…}]', 'error'); return; }
  HELD.on = true; HELD.clear = true; HELD.drawn = '';
  drawHeld();
  if (!HELD.box || HELD.box.hidden) toast(`${here.of.said} stays in view while you are in its proof`);
  else announce(cardSaid(HELD.box).slice(0, 400));
}
addEventListener('scroll', heldSoon, { passive: true });
addEventListener('resize', () => { HELD.drawn = ''; heldSoon(); });
document.addEventListener('selectionchange', heldSoon);
for (const ev of ['paper-drawn', 'frame-fit']) document.addEventListener(ev, heldSoon);
$('#doc').addEventListener('input', heldSoon);
new MutationObserver(heldSoon).observe($('#findbar'), { attributes: true, attributeFilter: ['hidden'] });
new MutationObserver(heldSoon).observe(document.body, { attributes: true, attributeFilter: ['class'] });

// -------------------------------------------------------------- the commands

{
  const i = ACTION_DEFS.findIndex((a) => a[0] === 'blockmenu') + 1;
  ACTION_DEFS.splice(i, 0,
    ['showthing', 'Show what the reference, citation or symbol at the cursor stands for, and where it is used; pressed again: go there', 'text', ['M-.'], () => showThing()],
    ['holdstatement', 'Hold the statement being proved in view: on, all of it if it is long, off', 'global', ['M-h'], () => holdStatement()]);
  SHORT.showthing = 'Show what this stands for'; SHORT.holdstatement = 'Hold the statement being proved';
  ALIASES.showthing = 'card peek definition symbol notation lemma theorem reference used in uses where meaning';
  ALIASES.holdstatement = 'pin keep theorem lemma statement in view proof sticky';
  applyKeymap();
  writingSwitch({ text: 'Cards under the mouse', why: `Resting on a reference or a symbol shows what it stands for. ${prettyChord('M-.')} shows it at the cursor either way.`, get: () => CARD.hover, set: setCards });
}

// ArrowUp into a line under the header or the held statement: Chrome brings it
// into sight only in part, so the page goes on until the whole line is seen.
document.addEventListener('keydown', (e) => {
  if (!/^(?:ArrowUp|ArrowLeft|Home|PageUp)$/.test(e.key) || e.altKey || e.metaKey || SRC.on || !$('#doc').contains(e.target)) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const b = caretLine(), top = chromeBottom();
    if (b && b.top < top + 4 && b.bottom > top - 60) scrollBy({ top: b.top - top - 8, behavior: 'instant' });
  }));
});
