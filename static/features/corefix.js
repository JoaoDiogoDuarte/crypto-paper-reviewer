// cryptobib arrives while the author writes (features/corefix.py): a word when
// it is there, and a button to try again when it could not be fetched.
'use strict';
{
  let asked = null;      // the paper whose fetch is watched
  const ask = (again) => fetch('/api/cryptobib', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
    body: JSON.stringify({ again: !!again }) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  async function watch(again) {
    const path = asked = DOC.path;
    let running = false;
    for (;; again = false) {
      const s = await ask(again);
      if (asked !== path || !DOC || DOC.path !== path) return;
      if (!s || (s.state !== 'running' && !running && !again)) return;
      if (s.state === 'running') running = true;
      else if (s.state === 'done') { toast(s.message || 'cryptobib is here: Cite finds its entries now.', s.message ? 'error' : 'ok'); return; }
      else if (s.state === 'failed') {
        banner('cryptobib could not be fetched: ' + s.message + ' The paper builds without it.', [['Try again', () => { $('#banner').hidden = true; watch(true); }]]);
        return;
      } else return;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  document.addEventListener('paper-drawn', () => { if (typeof DOC !== 'undefined' && DOC && DOC.path && DOC.path !== asked && !DOC.referee) watch(false); });
}

// ---- replacing (static/features/replace.js reads the LaTeX; app.js finds)
//
// A place is a piece of the page with a source of its own: { map, put(src), last? }
// or { map, why } when it is searched and not changed here.
const LEFT_WHY = {
  font: 'inside \\mathcal, \\mathsf, \\text or the like, where it is another symbol',
  glued: 'beside another letter or digit, as in qx',
  more: 'in a longer formula: write the new text as $…$ to change the symbol in it',
  display: 'a displayed formula: open it to replace all of it',
  other: 'where LaTeX would read the change differently: edit it by hand',
  empty: 'a symbol, which an empty formula cannot replace',
  braces: 'as it was, since the new text has a brace without its partner',
  listing: 'in a code listing: edit it there',
  authors: 'in the authors: click them to edit',
};
const placeMap = (src, lit, hole) => REPL.sourceMap(src, { maths: lit ? chipMath : null, hole, titled: (env) => env === 'proof' || L.THM_ENVS.has(env) });
const plainMap = (text) => ({ text: text.replace(/\s/g, ' '), formulas: [], skipped: [] });
const hasWords = (map) => /[^\s\u0000]/.test(map.text);
function chipPlace(c, lit) {
  const cl = c.classList;
  if (['hidden', 'math', 'cite', 'ref', 'linebreak', 'char', 'toc', 'listing', 'blank', 'parbreak', 'nl', 'tie'].some((k) => cl.contains(k)) || !c.dataset.src) return null;
  const map = placeMap(c.dataset.src, lit);
  return hasWords(map) ? { map, put: (src) => { c.dataset.src = src; } } : null;
}
// A figure or a table without its caption, which is edited in place; a listing.
function segPlace(seg, lit) {
  const inner = seg.el.firstElementChild;
  if (seg.kind === 'code' && seg.edit) return [{ map: plainMap(seg.edit.value || ''), why: 'listing' }, inner];
  if ((seg.kind !== 'figure' && seg.kind !== 'table') || !inner) return [null];
  const src = segSource(seg), cap = L.captionParts(src);
  const map = placeMap(src, lit, cap && [cap.prefix.length, cap.prefix.length + cap.caption.length]);
  if (!hasWords(map) && !map.skipped.length) return [null];
  const put = (now) => {
    flushEdits();
    if (seg.touched) { seg.figSrc = now; seg.parts = L.captionParts(now) || { prefix: now, caption: '', suffix: '' }; } else seg.src = now;
  };
  const shown = inner.firstElementChild;
  return [{ map, put }, shown && !shown.classList.contains('caption') ? shown : inner];
}
function frontPlaces(lit) {
  const out = [], h1 = $('#doc > h1.doctitle'), title = documentTitle(), box = $('#doc > .docauthors');
  if (h1 && title && !h1.classList.contains('editing')) out.push([{ map: placeMap(title.src, lit), last: true, put: (src) => setTitle(title.src, src) }, h1]);
  if (box && !box.querySelector('input')) out.push([{ map: plainMap(box.innerText), why: 'authors' }, box]);
  return out;
}

const newParts = (m) => (findLiteral() ? findParts($('#find-r').value).map((p, i) => (i || p.math || $('#find-q').value.includes('$') ? p : { ...p, s: inItsCase(m[0], $('#find-q').value, p.s) })) : [{ math: false, s: replacement(m) }]);
const wantedMaths = () => (findLiteral() ? findParts($('#find-q').value).filter((p) => p.math).map((p) => p.s) : []);
const asLatex = (t) => L.typeset(L.encodeText(t));
// What the change of match i is: { place, edit, n }, { range, parts, n } or { why }.
function planOf(i) {
  const at = FIND.at[i], range = FIND.matches[i], put = newParts(FIND.hits[i]), want = wantedMaths();
  if (at) {
    if (at.place.why) return { why: at.place.why };
    const got = REPL.mapEdit(at.place.map, at.a, at.b, want, put, asLatex);
    return got.why ? got : { place: at.place, ...got };
  }
  const chips = [...range.cloneContents().querySelectorAll('.chip.math')];
  if (!chips.length && !put.some((p) => p.math)) return { range, parts: put, n: 1 };
  const got = REPL.mathsOf(want, chips.map((c) => c.dataset.src), put);
  return got.why ? got : { range, ...got };
}
// Changes them, last first (so that the places before stay where they are);
// gives the end of the last one changed in the text.
function applyPlans(plans) {
  let end = null;
  const places = new Map();
  for (const p of [...plans].reverse()) {
    if (p.place) { places.set(p.place, [...(places.get(p.place) || []), p.edit]); continue; }
    const frag = document.createDocumentFragment();
    for (const x of p.parts) frag.append(x.math ? mathChip(x.s, /^\s*(?:\$\$|\\\[|\\begin)/.test(x.s)) : document.createTextNode(x.s));
    const last = frag.lastChild;
    p.range.deleteContents();
    if (last) p.range.insertNode(frag);
    if (!end) { end = document.createRange(); if (last) end.setStartAfter(last); else end.setStart(p.range.startContainer, p.range.startOffset); }
  }
  if (!places.size) { markEditedSoon(); return end; }
  // the pieces are drawn again from the new source
  const view = viewAnchor(), held = SNAP_HOLD;
  const all = [...places].sort(([a], [b]) => !!a.last - !!b.last);
  SNAP_HOLD = true;
  try {
    for (const [place, edits] of all) if (!place.last) place.put(REPL.apply(place.map.src, edits));
    commit();
    for (const [place, edits] of all) if (place.last) place.put(REPL.apply(place.map.src, edits));
  } finally { SNAP_HOLD = held; }
  render();
  restoreAnchor(view);
  markEdited();
  return null;
}
