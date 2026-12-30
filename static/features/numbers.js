// The numbers of the paper between two builds.
//
// LaTeX gives the numbers; a build takes time, and may be off (the setting
// "Build the PDF").  Meanwhile they are worked out here from the source
// (papertext.js, count) and, for the citations, by BibTeX alone
// (features/numbers.py).  A number has one of these states:
//   ok     the last build gave it, and the source still says so
//   wait   worked out here; the next build confirms it
//   name   only LaTeX knows: the page shows the label or the key
//   gone   no \label, or no entry in the .bib, of this name
// What the count got wrong for the text that was built is not believed: a
// counter with one wrong number shows names until the next build.
'use strict';
const LIVE = { aux: null, said: '', orig: null, base: null, mine: new Set(), now: null, state: {}, cites: null, asked: '', got: null, trust: false, near: {} };
const paperTexts = () => Object.fromEntries(Object.entries(FILES).map(([n, f]) => [n, f.text || '']));
const CLEANED = new Map();             // what a text was cleaned from -> the result, the last used at the end
let cleanedSize = 0;                   // its letters: each entry holds a whole file, so few are kept
function cleaner() {
  const swallow = [...swallowing()], how = JSON.stringify([DOC.flags, swallow]);
  return (m, dim = []) => {
    if (!/\\(?:if|not|begin\s*\{)|\\@if/.test(m) && !swallow.length) return m;
    // (count() gives the masked text; the last few are kept, now and as built)
    const key = how + m;
    let got = CLEANED.get(key);
    if (got) CLEANED.delete(key);
    else { const d = []; got = [PTEXT.without(m, L.condAt, (c) => condValue(c.name, c), swallow, d), d]; cleanedSize += key.length + got[0].length; }
    CLEANED.set(key, got);
    const room = Math.max(2e6, 8 * Object.values(FILES).reduce((n, f) => n + (f.text || '').length, 0));
    while (cleanedSize > room && CLEANED.size > 1) { const [k, [t]] = CLEANED.entries().next().value; CLEANED.delete(k); cleanedSize -= k.length + t.length; }
    const [text, d] = got;
    dim.push(...d);
    return text;
  };
}
// A paper that the count cannot follow is still shown, with the numbers of its last build.
function countNow(texts, theorems) {
  try { return countThem(texts, theorems); } catch (e) {
    console.error(e);
    if (!countNow.said) { countNow.said = true; toast('The numbers between two builds could not be worked out: those of the last PDF are shown', 'error'); }
    return countThem({ [DOC.main]: '' }, theorems);
  }
}
function countThem(texts, theorems = DOC.theorems || {}) {
  const pre = Object.values(texts).join('\n');
  const cref = DOC.cref || {}, alias = {};
  if (cref.loaded) for (const m of PTEXT.mask(pre).matchAll(/\\crefalias\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g)) alias[m[1].trim()] = m[2].trim();
  return PTEXT.count(texts, DOC.main, DOC.resolve || {}, theorems, {
    alias, appendix: !cref.loaded || cref.appendix !== false,
    cls: DOC.docclass, clean: cleaner(), condAt: L.condAt, styles: DOC.styles || '',
    enumerate: /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\benumerate\b/.test(pre) && !/\{[^}]*\benumitem\b/.test(pre),
  });
}
// counter -> whether the count gave the numbers of the last build; undefined: nothing to go by
function countedRight() {
  const right = {}, { orig, base } = LIVE;
  for (const [k, l] of Object.entries(base.labels)) if (orig[k] && orig[k].v && l.v) right[l.counter] = right[l.counter] !== false && String(orig[k].v) === l.v;
  const heads = (DOC.aux.heads || []).filter((h) => h.num && h.level !== 'part'), mine = base.heads.filter((h) => h.num);
  if (heads.length) right.heads = heads.length === mine.length && heads.every((h, i) => String(h.num).replace(/\.$/, '') === mine[i].num);
  return right;
}
// { key: { v, type, state } } for the labels of a count
function statesIn(now) {
  const { orig, base } = LIVE, right = countedRight(), out = {};
  for (const [k, l] of Object.entries(now.labels)) {
    const was = base.labels[k], had = orig[k] && orig[k].v, type = (orig[k] && orig[k].type && (!was || was.type === l.type) && orig[k].type) || l.type;
    if (had && (!was || (was.v === l.v && was.type === l.type))) out[k] = { v: orig[k].v, type, auto: orig[k].auto, state: 'ok' };
    else if (l.v && right[l.counter] !== false) out[k] = { v: l.v, type, auto: l.auto, state: had && orig[k].v === l.v && was && was.type === l.type ? 'ok' : 'wait' };
    else out[k] = { v: undefined, type, auto: l.auto, state: 'name' };
  }
  return out;
}
// those whose number or kind is not that of the last build
const numbersIn = (now) => Object.fromEntries(Object.entries(statesIn(now)).filter(([k, s]) => { const o = LIVE.orig[k]; return s.state !== 'ok' && (!o || o.v !== s.v || o.type !== s.type); }));

// Before the page is drawn, and after a pause in the typing: true when a number changed
function liveNumbers() {
  const aux = DOC && DOC.aux;
  if (!aux || !aux.labels) return false;
  if (LIVE.aux !== aux) {
    const said = JSON.stringify([DOC.path, aux.labels, aux.cites, aux.heads]);
    LIVE.orig = { ...aux.labels }; LIVE.cites = { ...(aux.cites || {}) }; LIVE.aux = aux; LIVE.set = []; LIVE.shown = '';
    if (said !== LIVE.said) {
      // the texts the build read: the server kept them; else what is on disk
      const was = (DOC.numbers || {}).built || {}, texts = {};
      for (const [n, f] of Object.entries(FILES)) { const t = n in was ? was[n] : typeof f.disk === 'string' ? f.disk : f.text; if (t !== null) texts[n] = t || ''; }
      LIVE.base = countNow(texts); LIVE.texts = texts;
      // (the numbers of the citations stay until BibTeX has been asked again)
      if (LIVE.path !== DOC.path) { LIVE.got = null; LIVE.trust = false; }
      LIVE.path = DOC.path; LIVE.mine.clear(); LIVE.asked = ''; LIVE.checked = false;
    }
    LIVE.said = said;
  }
  const texts = paperTexts(), now = LIVE.now = countNow(texts), states = statesIn(now), was = JSON.stringify([aux.labels, LIVE.state]);
  LIVE.right = countedRight();
  LIVE.state = {};
  for (const k of LIVE.set) if (!states[k]) { if (LIVE.orig[k]) aux.labels[k] = LIVE.orig[k]; else delete aux.labels[k]; }
  LIVE.set = [];
  for (const [k, s] of Object.entries(states)) {
    LIVE.state[k] = s.state;
    const o = LIVE.orig[k];
    if (s.state === 'ok') { if (aux.labels[k] !== o) aux.labels[k] = o; continue; }
    aux.labels[k] = { ...(o || {}), v: s.v, type: s.type, auto: s.auto };
    LIVE.set.push(k);
  }
  // a label that stood in the text that was built, and is in it no more
  for (const k of Object.keys(LIVE.base.labels)) if (!states[k] && LIVE.orig[k]) { aux.labels[k] = { ...LIVE.orig[k], v: undefined }; LIVE.state[k] = 'gone'; LIVE.set.push(k); }
  liveCites(now, texts);
  const changed = was !== JSON.stringify([aux.labels, LIVE.state]);
  if (changed) LIVE.unshown = true;
  return changed;
}

// ----------------------------------------------------------------- citations

const bibNames = (texts) => {
  const all = Object.values(texts).map((t) => PTEXT.mask(t)).join('\n'), out = [];
  for (const m of all.matchAll(/\\bibliography\s*\{([^{}]*)\}/g)) out.push(...m[1].split(',').map((b) => b.trim()).filter(Boolean));
  const style = /\\bibliographystyle\s*\{([^{}]*)\}/.exec(all);
  const bib = /\\usepackage\s*(?:\[([^\]]*)\])?\s*\{[^}]*\bbiblatex\b/.exec(all);
  // (iacrj takes a style of its own, whatever the paper names)
  const fixed = /^iacrj(?!.*\bbiblatex\b)/.test(DOC.docclass || '') ? 'alphaurl' : '';
  return { bibs: out, style: bib ? '' : fixed || (style ? style[1].trim() : ''), inOrder: !!bib && /sorting\s*=\s*none/.test(bib[1] || '') && !/style\s*=\s*\{?\s*(?:alpha|author|apa|mla)/.test(bib[1]) };
};
const citeValue = (e) => e.label || e.n;
// what the count alone can say: a list written by hand, or numbered as cited
function citesBySource(now, names) {
  const own = Object.entries(now.bibitems);
  if (own.length) return Object.fromEntries(own.map(([k, b]) => [k, { n: b.v }]));
  return names.inOrder && !now.cites.includes('*') ? Object.fromEntries(now.cites.map((k, i) => [k, { n: String(i + 1) }])) : null;
}
const sameCites = (got) => { const all = Object.entries(LIVE.cites); return all.every(([k, v]) => got[k] && String(citeValue(got[k])) === String(v)); };
function liveCites(now, texts) {
  const names = bibNames(texts), src = citesBySource(now, names);
  if (src) {
    LIVE.got = { cites: src, missing: Object.keys(now.bibitems).length ? now.cites.filter((k) => k !== '*' && !src[k]) : [] };
    LIVE.trust = sameCites(citesBySource(LIVE.base, bibNames(LIVE.texts)) || {});
    if (Object.keys(now.bibitems).length) { putCites(); return; }
  } else if (LIVE.got && !LIVE.got.asked) LIVE.got = null;
  putCites();
  const ask = JSON.stringify([DOC.path, now.cites, names, extraCites(now)]);
  if (ask === LIVE.asked || !now.cites.length) return;
  LIVE.asked = ask; LIVE.asking = true;
  clearTimeout(liveCites.t);
  liveCites.t = setTimeout(() => askCites(ask, now, names, src), 200);
}
// cited by a macro of the paper: the count does not see them, the build did
const extraCites = () => Object.keys(LIVE.cites || {}).filter((k) => !LIVE.base.cites.includes(k));
async function askCites(ask, now, names, src) {
  const post = async (keys, n) => {
    const r = await fetch('/api/numbers/cites', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ keys, style: n.style, bibs: n.bibs }) });
    return r.ok ? r.json() : { cites: null, missing: [] };
  };
  try {
    const more = extraCites(), got = await post([...now.cites, ...more], names);
    let trust = true;
    if (got.cites && Object.keys(LIVE.cites).length && !LIVE.checked) {
      const was = await post([...LIVE.base.cites, ...more], bibNames(LIVE.texts));
      trust = !!was.cites && sameCites(was.cites);
    }
    if (LIVE.asked !== ask) return;
    LIVE.asking = false;
    LIVE.got = { cites: got.cites || src, missing: got.missing || [], asked: true };
    if (got.cites && !LIVE.checked) { LIVE.trust = trust; LIVE.checked = true; }
    if (putCites()) showNumbers(); else markRefs();
  } catch (e) { if (LIVE.asked === ask) { LIVE.asked = ''; LIVE.asking = false; markRefs(); } }       // (the server is away: asked again)
}
// an entry written in the .bib here and not saved yet
const inOpenBib = (key) => Object.entries({ ...FILES, ...SRC.extra }).some(([n, f]) => /\.bib$/.test(n) && f && f.text !== f.disk && new RegExp('@\\w+\\s*[{(]\\s*' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*,').test(f.text || ''));
function putCites() {
  const got = LIVE.trust && LIVE.got && LIVE.got.cites, out = {};
  if (got) for (const [k, e] of Object.entries(got)) {
    out[k] = citeValue(e);
    if (e.text && !(DOC.bib || {})[k]) (DOC.bib = DOC.bib || {})[k] = e.text;
    if (e.author || e.year) { const info = DOC.aux.citeinfo = DOC.aux.citeinfo || {}; if (!info[k]) info[k] = { author: e.author || '', year: e.year || '' }; }
  } else Object.assign(out, LIVE.cites);
  const was = JSON.stringify(DOC.aux.cites);
  DOC.aux.cites = out;
  return was !== JSON.stringify(out);
}

// ------------------------------------------------------------------- the looks

function numberState(key, cite) {
  if (!LIVE.now) return 'ok';
  if (!cite) return LIVE.state[key] || ((LIVE.orig[key] || {}).v ? 'ok' : labelsInSource().has(key) ? 'name' : 'gone');
  const v = (DOC.aux.cites || {})[key];
  if (v !== undefined && v !== '') return LIVE.cites[key] === v ? 'ok' : 'wait';
  if (inOpenBib(key)) return 'name';
  if (LIVE.got && LIVE.got.missing.includes(key)) return 'gone';
  // the build read it, and found nothing
  return LIVE.base.cites.includes(key) && Object.keys(LIVE.orig).length + Object.keys(LIVE.cites).length ? 'gone' : 'name';
}
function numberSays(key, cite, state) {
  if (state === 'ok') return '';
  if (state === 'wait') return BUILD.state === 'running' ? 'From the source; the build that runs now confirms it' : 'From the source; the next build confirms it';
  if (state === 'name') return `${key}: only LaTeX can tell its number; ${BUILD.state === 'running' ? 'the build that runs now' : 'the next build'} gives it`;
  if (cite) return `${key}: no entry of this name in the .bib`;
  const near = nearLabels(key);
  return `${key}: no \\label of this name in the paper` + (near.length ? `. Near: ${near.join(', ')}` : '');
}
function distance(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
function nearLabels(key) {
  const k = key.toLowerCase(), bare = (s) => s.replace(/^[^:]*:/, '');
  return [...labelsInSource()].filter(Boolean).map((l) => { const m = l.toLowerCase(); return [Math.min(distance(k, m), bare(k) && bare(k) === bare(m) ? 0.5 : 99), l]; })
    .filter(([d]) => d <= Math.max(1, Math.min(4, k.length / 3))).sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, l]) => l);
}
// The numbers of headings, statements, captions and formulas that no build has
// given yet.  Confirmed is one whose label is; without a label, one that stands
// in the same place among as many of its kind as in the text that was built, or
// (some came or went) begins with the same words and has the same number.
const printOf = (x, texts) => [x.counter || x.level, x.env || '', x.v || x.num, (texts[x.file] || '').slice(x.from, x.from + 100).split('\n').slice(0, 2).join('\n')].join('|');
function markNumbers() {
  if (!LIVE.now || DIFF_SHOWN) return;
  headNumbers(); headingNumbers();
  const { now, base } = LIVE, texts = paperTexts(), built = Object.keys(LIVE.orig).length || (DOC.aux.heads || []).length;
  const put = (els, pick) => {
    const rows = pick(now), was = built ? pick(base) : [], as = was.length === rows.length, seen = new Set(was.map((x) => printOf(x, LIVE.texts)));
    const fine = (x, i) => (x.key ? LIVE.state[x.key] === 'ok' : (as && was[i].env === x.env && was[i].v === x.v && was[i].num === x.num) || seen.has(printOf(x, texts)));
    els.forEach((e, i) => e.classList.toggle('waits', els.length === rows.length && !fine(rows[i], i)));
  };
  const on = (sel) => [...document.querySelectorAll('#doc ' + sel)].filter((e) => !inLeftOut(e));
  put(on('.heading > .num'), (c) => c.heads.filter((h) => h.num));
  put(on('.chip.thmhead'), (c) => c.list.filter((x) => (DOC.theorems || {})[x.raw]));
  underNumbers();
  for (const kind of ['figure', 'table']) put(on(`.seg.${kind} .capnum`), (c) => c.list.filter((x) => x.counter === kind && x.env === kind));
  // (a formula of several rows: its first number)
  put(on('.chip.math.display').filter((c) => c.querySelector('.tag') && NUMBERED_ENV.test(c.dataset.src) && !/\\tag\b/.test(c.dataset.src)),
    (c) => c.list.filter((x, i, all) => x.counter === 'equation' && !(i && all[i - 1].counter === 'equation' && all[i - 1].from === x.from && all[i - 1].file === x.file)));
}

// The head of a statement has the number of the count; where nobody can tell
// it, its name alone.
function headNumbers() {
  if (!LIVE.now || DIFF_SHOWN) return;
  const th = DOC.theorems || {}, heads = [...document.querySelectorAll('#doc .chip.thmhead')].filter((c) => !inLeftOut(c));
  const rows = LIVE.now.list.filter((x) => th[x.raw]), fits = rows.length === heads.length && rows.every((x, i) => x.raw === heads[i].dataset.env);
  heads.forEach((c, i) => {
    const t = c.firstChild, own = th[c.dataset.env];
    if (!t || t.nodeType !== 3 || !own || !own.counter) return;
    const tok = L.tokenize(c.dataset.src || '')[0], row = fits && rows[i], key = row ? row.key : tok && tok.label;
    const known = key && ownValue(key, readingOf(c)), sure = LIVE.right[own.counter] !== false;
    // (the page has counted by itself; that stands where nothing speaks against it)
    if (!known && !(row && row.v && sure) && !numberLost(own.counter)) return;
    const v = known || (row && sure ? row.v : ''), want = `${own.name}${v ? ' ' + v : ''}${/\($/.test(t.data) ? ' (' : '. '}`;
    if (t.data !== want) t.data = want;
  });
}
// The numbers of the headings, when one came or went and the page was not drawn
// again (a selection that was deleted).
function headingNumbers() {
  const els = [...document.querySelectorAll('#doc .heading > .num')].filter((e) => !inLeftOut(e)), rows = LIVE.now.heads.filter((h) => h.num);
  if (els.length !== rows.length || els.some((e, i) => HEAD_TAG[rows[i].level] !== e.parentElement.tagName)) return;
  const aux = (DOC.aux.heads || []).filter((h) => h.num), same = aux.length === rows.length && aux.every((h, i) => h.level === rows[i].level);
  const wrong = LIVE.right.heads === false && Object.keys((DOC.numbers || {}).built || {}).length;
  let changed = false;
  els.forEach((e, i) => {
    let v = same ? String(aux[i].num) : wrong ? '' : rows[i].num;
    if (v && !/[.:]$/.test(v) && /^(?:IEEE|ams)/.test(DOC.docclass || '')) v += '.';
    if (e.textContent !== v) { e.textContent = v; changed = true; }
  });
  if (changed) refreshSidebarSoon();
}
const HEAD_TAG = { chapter: 'H2', section: 'H2', subsection: 'H3', subsubsection: 'H4' };
// In the head of a statement only the number has the line, not its name: a range
// painted by the browser, so that the text of the head stays one piece.
function underNumbers() {
  if (!window.Highlight || !CSS.highlights) return;
  const all = [];
  for (const c of document.querySelectorAll('#doc .chip.thmhead.waits')) {
    const t = c.firstChild, m = t && t.nodeType === 3 && /^(\D*?\s)([A-Z\d][\w.-]*\d|\d)(?=\.? ?\(|\. |$)/.exec(t.data);
    if (!m) continue;
    const r = document.createRange();
    r.setStart(t, m[1].length); r.setEnd(t, m[1].length + m[2].length);
    all.push(r);
  }
  CSS.highlights.set('num-waits', new Highlight(...all));
}

// New numbers in the page as it stands: only the marks of the references, the
// list of references and the numbers without a label change, no block is drawn again.
function showNumbers() {
  if (DIFF_SHOWN) return;
  LIVE.unshown = false;
  for (const c of document.querySelectorAll('#doc .chip.ref, #doc .chip.cite')) {
    const tok = L.tokenize(c.dataset.src || '')[0];
    if (!tok || tok.t !== 'cmd') continue;
    const fresh = renderChip(tok, {});
    if (fresh.textContent !== c.textContent && !c.querySelector('*')) { c.textContent = fresh.textContent; c.title = fresh.title; }
  }
  for (const ul of document.querySelectorAll('#doc .chip > .refs')) {
    const c = ul.parentElement, fresh = refList(c.dataset.src);
    if (fresh.innerHTML !== c.innerHTML) c.replaceChildren(...fresh.childNodes);
  }
  numberFloats(); numberEquations(); captionNumbers($('#doc'));
  markRefs();
}
// After a pause in the typing: a label written or taken out, a new citation.
let NUMBERS_OF = null;
function numbersSoon() {
  clearTimeout(numbersSoon.t);
  numbersSoon.t = setTimeout(() => {
    if (!DOC || !DOC.aux || DIFF_SHOWN || !LIVE.now) return;
    const all = Object.values(FILES).map((f) => f.text);
    if (NUMBERS_OF && all.length === NUMBERS_OF.length && all.every((t, i) => t === NUMBERS_OF[i])) return;
    NUMBERS_OF = all;
    if (liveNumbers()) showNumbers(); else markRefs();
  }, 400);
}
document.addEventListener('paper-drawn', () => { NUMBERS_OF = Object.values(FILES).map((f) => f.text); headNumbers();
  // (a block that was not drawn again has the numbers it had)
  setTimeout(() => (LIVE.unshown ? showNumbers() : markRefs()), 0); });

// A build that ends while its writer types: its numbers go in at once, and the
// rest of what it made (figures, warnings) at the next pause (poll).
const TAKEN = { ver: 0 };
async function takeNumbers(ver) {
  if (TAKEN.ver === ver) return;
  TAKEN.ver = ver;
  const got = await (await fetch('/api/numbers')).json();
  if (!DOC || DIFF_SHOWN) return;
  DOC.aux = got.aux; DOC.numbers = got.numbers;
  liveNumbers(); showNumbers();
}

// the headings LaTeX has not numbered yet, by level (app.js, auxHeads)
function sourceHeads() {
  const out = {};
  if (!LIVE.now) return out;
  // The count was wrong for the text the build read: none.  (Without that text
  // the .aux may only be older than what is on disk.)
  const wrong = LIVE.right.heads === false && Object.keys((DOC.numbers || {}).built || {}).length;
  for (const h of LIVE.now.heads) (out[h.level] = out[h.level] || []).push(wrong ? '' : h.num);
  return out;
}
// some number of this counter cannot be told: the page does not count on by itself
const numberLost = (counter) => !!LIVE.now && LIVE.now.list.some((x) => x.counter === counter && !x.v);
// the number of the k-th figure or table, or of the k-th equation
function sourceNumber(counter, k, of) {
  const rows = LIVE.now ? LIVE.now.list.filter((x) => x.counter === counter) : [];
  return LIVE.right && LIVE.right[counter] !== false && (of === undefined || rows.length === of) && rows[k] ? rows[k].v : '';
}

// ---------------------------------------------- a name that is nowhere

// In the drawer of a reference: the names it may have meant.
function offerNear(into) {
  const src = $('#drawer-src').value, m = /^\\([A-Za-z]+)\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^{}]*)\}\s*$/.exec(src);
  if (!m || !DOC || !DOC.aux) return;
  const cite = CITE_CMDS.test(m[1]);
  if (!cite && !/^([cC]?ref|eqref|autoref|pageref|nameref)$/.test(m[1])) return;
  for (const key of m[2].split(',').map((k) => k.trim()).filter(Boolean)) {
    if (numberState(key, cite) !== 'gone' || (cite && LIVE.got && !LIVE.got.missing.includes(key) && !LIVE.base.cites.includes(key))) continue;
    const near = cite ? LIVE.near[key] : nearLabels(key), row = el('div', 'near');
    if (cite && !near) {
      LIVE.near[key] = [];
      fetch('/api/numbers/near', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ key }) })
        .then((r) => r.json()).then((r) => { LIVE.near[key] = r.near || []; if (r.near && r.near.length && !$('#drawer').hidden && $('#drawer-src').value === src) preview(); }).catch(() => { delete LIVE.near[key]; });
    }
    row.append(el('span', '', `${cite ? 'No entry' : 'No label'} “${key}”.` + (near && near.length ? ' Did you mean' : '')));
    for (const n of near || []) {
      const b = el('button', '', n);
      b.type = 'button';
      b.onclick = () => { const ta = $('#drawer-src'); ta.value = src.replace(/\{([^{}]*)\}\s*$/, (_, ks) => '{' + ks.split(',').map((k) => (k.trim() === key ? k.replace(key, () => n) : k)).join(',') + '}'); applyDrawer(false); };
      row.append(b);
    }
    into.append(row);
  }
}

// --------------------------------------------------- when the PDF is built

const BUILDS = { ask: false };
try { BUILDS.ask = localStorage.getItem('buildwhen') === 'ask'; } catch (e) { /* storage unavailable */ }
const tellBuilds = () => fetch('/api/numbers/when', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ ask: BUILDS.ask }) }).catch(() => null);
function setBuilds(ask) {
  BUILDS.ask = ask;
  try { localStorage.setItem('buildwhen', ask ? 'ask' : 'save'); } catch (e) { /* storage unavailable */ }
  tellBuilds();
  if (BUILDS.row) BUILDS.row.set(ask ? 'ask' : 'save');
  document.dispatchEvent(new Event('build-when'));
  if ($('#settings').hidden) toast(ask ? `The PDF is built only when you ask (${keyOfAct('build')})` : 'The PDF is built after each save');
}
if (BUILDS.ask) tellBuilds();
{
  BUILDS.row = pickOne({ label: 'Build the PDF', choices: [['save', 'After each save'], ['ask', 'Only when I ask']], value: BUILDS.ask ? 'ask' : 'save', run: (v) => setBuilds(v === 'ask') });
  const why = el('span', 'why', 'Numbers and citations are worked out from the text meanwhile. Those with a dotted line wait for a build.');
  const row = setLine('Build the PDF', BUILDS.row);
  row.querySelector('.v').append(why);
  settingsPage({ id: 'writing' }).append(row);
}
// The key builds what is on the page: with the builds off, a save comes first.
async function buildNow(clean = false) {
  // what is built is what is seen: the edits are saved first
  flushSource();
  const edited = () => editedFiles().length + extraEdited().length;
  if (edited()) {
    await applyAndSave();
    if (edited() || (!BUILDS.ask && !clean)) return;      // not saved; or saved, which builds
  }
  await requestBuild(clean);
}
// the message after a save
function savedSays(files) {
  if (!BUILDS.ask) { setBuild({ state: 'running', message: 'saved; rebuilding PDF' }); return `Saved ${files}; rebuilding the PDF`; }
  if (!['unbuilt', 'ask', 'running'].includes(BUILD.state)) setBuild({ state: 'old', message: 'out of date' });
  return `Saved ${files}`;
}
document.addEventListener('build-state', (e) => { document.body.classList.toggle('building', e.detail.state === 'running'); document.body.classList.toggle('pdf-old', e.detail.state === 'old'); markRefs(); });
