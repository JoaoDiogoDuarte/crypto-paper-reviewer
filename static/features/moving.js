// Moving things, where the keys had stopped short: two lists that follow each
// other become one, a statement is passed together with its proof, an author
// goes before another, and what is cut in part is pasted whole.
'use strict';

// ------------------------------------------------------- two lists into one

// Backspace at the start of a list, or Delete at the end of one, where only
// blank lines and comments stand between it and another list of its kind.
const LIST_ENV = /^(?:itemize|enumerate|description)$/;
// whether what stands before the cursor, but for line breaks, is the end of a list
function betweenLists(n) {
  while (n && isBlankNode(n)) n = n.previousSibling;
  return isListEnv(n, 'end');
}
function joinLists(dir) {
  commit();
  const seg = caretSeg(), off = seg && FILES[seg.file] ? paperCaretOffset(seg) : null;
  if (off === null) return false;
  const { text, m, all } = whatIsAt(seg.file, off, seg), LIST = LIST_ENV;
  const mine = all.filter((e) => LIST.test(e.env) && e.open <= off && off <= e.close).pop()
    || (dir > 0 && all.find((e) => LIST.test(e.env) && e.to <= off && !m.slice(e.to, off).trim()));      // the cursor after the list
  if (!mine) return false;
  const [a, z] = dir < 0 ? [all.find((e) => e.env === mine.env && e.to <= mine.from && !m.slice(e.to, mine.from).trim()), mine]
    : [mine, all.find((e) => e.env === mine.env && e.from >= mine.to && !m.slice(mine.to, e.from).trim())];
  if (!a || !z) return false;
  const first = m.slice(z.open, z.close).search(/\\item(?![A-Za-z])/), item = z.open + first;
  if (first < 0) return false;
  // the options of the second list go with its \begin; a comment, or a \setlength before the items, stays
  let open = z.open;
  const opt = /^\s*(?=\[)/.exec(m.slice(open, item));
  if (opt) { const end = L.groupEnd(m, open + opt[0].length); if (end > 0) open = end; }
  const kept = [text.slice(a.to, z.from), text.slice(open, item)].map((x) => x.trim()).filter(Boolean);
  const from = a.open + text.slice(a.open, a.close).trimEnd().length;
  const indent = /[ \t]*$/.exec(text.slice(0, item))[0];
  const put = '\n' + kept.map((x) => indent + x + '\n').join('') + indent;
  const at = dir < 0 ? Math.max(off, item + 5) : Math.min(off, from);
  applyEdits([{ file: seg.file, from, to: item, text: put }], { file: seg.file, off: dir < 0 ? at + put.length - (item - from) : at, now: true });
  toast('The two lists are one now');
  return true;
}

// ------------------------------------------------- a statement and its proof

// The far end of what a paragraph has to pass with `next`: a statement and its
// proof are one thing.  null when next stands alone.
function farEndOf(seg, next, dir) {
  const segs = FILES[seg.file].segs, i = segs.indexOf(seg);
  const [a, z] = unitAt(whatIsAt(seg.file, segStart(seg), seg), segs.indexOf(next));
  return a === z || (i >= a && i <= z) ? null : segs[dir < 0 ? a : z];
}

// ---------------------------------------------------- pasting what was cut in part

// A selection that ends inside a theorem has its \begin and not its \end.  The
// theorem stays where it was, so the mark goes and the words are a paragraph;
// the half of a list gets the mark it lacks.
function wholeEnvs(src) {
  const LIST = LIST_ENV, WORDS = /^(?:proof|abstract|quote|quotation|center)$/;
  for (let n = 0; n < 50; n++) {
    const m = PTEXT.mask(src), open = [];
    let lone = null;
    for (const x of m.matchAll(/\\(begin|end)\s*\{([^{}]*)\}/g)) {
      if (x[1] === 'begin') { open.push(x); continue; }
      const i = open.findLastIndex((o) => o[2] === x[2]);
      if (i < 0) { lone = x; break; }
      if (i < open.length - 1) { lone = open.pop(); break; }
      open.pop();
    }
    lone = lone || open.pop();
    if (!lone) return src;
    const env = lone[2], begins = lone[1] === 'begin', from = lone.index;
    let to = from + lone[0].length;
    if (!LIST.test(env) && !WORDS.test(env) && !isStatement(env)) return src;
    if (LIST.test(env)) {
      // the items of the list itself, not of one inside it
      const lo = begins ? to : 0, inner = PTEXT.envs(m).filter((e) => LIST.test(e.env));
      const item = [...m.slice(lo, begins ? m.length : from).matchAll(/\\item(?![A-Za-z])/g)].map((x) => lo + x.index).find((i) => !inner.some((e) => i > e.from && i < e.to));
      if (item !== undefined) {
        src = begins ? `${src.trimEnd()}\n\\end{${env}}` : `${src.slice(0, item).trimEnd()}\n\\begin{${env}}\n  ${src.slice(item)}`;
        continue;
      }
    }
    if (begins) {
      const name = PTEXT.nameOf(src, m, { open: to, close: m.length });
      if (name) to = name.to;
      const label = /^\s*\\label\s*\{[^{}]*\}/.exec(m.slice(to));
      if (label) to += label[0].length;
    }
    const before = src.slice(0, from).trimEnd(), after = src.slice(to).trimStart();
    src = before && after ? before + '\n\n' + after : before || after;
  }
  return src;
}
// A heading or a caption has no room for a comment or a \label: what a paste left out is said.
function sayLeftOut(src, seg) {
  const notes = src.match(/(?<!\\)%[^\n]*\S/g) || [], keys = [...PTEXT.mask(src).matchAll(/\\label\s*\{([^{}]*)\}/g)].map((x) => x[1]);
  const what = [notes.length ? (notes.length > 1 ? `${notes.length} comments` : 'the comment') : '', keys.length ? `the label${keys.length > 1 ? 's' : ''} ${keys.join(', ')}` : ''].filter(Boolean);
  if (what.length) toast(`Pasted without ${what.join(' and ')}, which cannot stand in ${seg && seg.kind === 'heading' ? 'a heading' : seg && /^(?:figure|table)$/.test(seg.kind) ? 'a caption' : 'this place'}`);
}

// What was cut or copied on the page and is pasted into the LaTeX of a footnote:
// its LaTeX, so that formulas, references, lists and comments stay what they are.
// A figure, a table, a heading and a \label cannot stand there: their words do, and it is said.
$('#drawer-src').addEventListener('paste', (e) => {
  const own = e.clipboardData && e.clipboardData.getData(LATEX_MIME), ta = e.target;
  if (!own || !drawerChip || drawerChip.classList.contains('math') || !/^\\(?:footnote(?:text)?|thanks|marginpar)(?![A-Za-z])/.test(drawerWas)) return;
  e.preventDefault();
  let src = wholeEnvs(own.replace(/\r\n?/g, '\n'));
  const left = [], keys = [], labels = (t) => [...PTEXT.mask(t).matchAll(/[ \t]*\\label\s*\{([^{}]*)\}/g)];
  const FLOAT = /\\begin\s*\{(figure|table|wrapfigure|algorithm)\*?\}[^]*?\\end\s*\{\1\*?\}/;
  for (let m; (m = FLOAT.exec(PTEXT.mask(src)));) {
    const whole = src.slice(m.index, m.index + m[0].length), words = [];
    keys.push(...labels(whole).map((x) => x[1]));
    for (const c of PTEXT.mask(whole).matchAll(/\\caption\s*(?:\[[^\]]*\]\s*)?\{/g)) { const end = L.groupEnd(whole, c.index + c[0].length - 1); if (end > 0) words.push(whole.slice(c.index + c[0].length, end - 1).trim()); }
    left.push(`the ${m[1].replace('wrap', '')}${words.length ? ' (its caption is here)' : ''}`);
    src = src.slice(0, m.index) + words.join(' ') + src.slice(m.index + m[0].length);
  }
  src = src.replace(/\\(?:sub)*(?:section|paragraph)\*?\s*(?=\{)/g, '\\textbf');
  for (const m of labels(src).reverse()) { keys.unshift(m[1]); src = src.slice(0, m.index) + src.slice(m.index + m[0].length); }
  if (keys.length) left.push(`the label${keys.length > 1 ? 's' : ''} ${keys.join(', ')}`);
  src = src.trim();
  // (a comment at its end would take the closing brace with it)
  if (L.endsInComment(src)) src += '\n';
  ta.focus();
  document.execCommand('insertText', false, src);
  if (left.length) toast(`Pasted without ${left.join(' and ')}, which cannot stand in a footnote: Ctrl+Z gives back what was cut`);
});

// ------------------------------------------------------- a click beside a line

// Where the cursor goes for a press just outside the text, beside one of its
// lines: { node, offset }, or null when the press was not there.
function besideLine(e, at) {
  const host = at && hostOf(at.node), on = e.target;
  if (!host || hostOf(on) || !(on === doc || on.contains(doc) || on.matches('.page, .seg'))) return null;
  const b = host.getBoundingClientRect(), dx = Math.max(b.left - e.clientX, e.clientX - b.right);
  if (e.clientY < b.top || e.clientY > b.bottom || dx > 64) return null;
  // at the end of a full line: before the space it is broken at, or the cursor is drawn on the next line
  const n = at.node, o = at.offset;
  return e.clientX > b.right && n.nodeType === 3 && o > 0 && o < n.data.length && /\s/.test(n.data[o - 1]) ? { node: n, offset: o - 1 } : at;
}
function caretBeside(at) {
  const host = at.node.isConnected && hostOf(at.node);
  if (!host) return;
  host.focus({ preventScroll: true });
  getSelection().setBaseAndExtent(at.node, at.offset, at.node, at.offset);
}

// ------------------------------------------------------ the order of the authors

// The author k changes places with the one before or after; what is wrong, or null.
function moveAuthor(k, dir) {
  const front = structuredClone(frontNow()), to = k + dir, IN_LATEX = 'Move this author in the LaTeX view';
  if (!front.authors[to]) return `${plainOfLatex(front.authors[k].name)} is already the ${dir < 0 ? 'first' : 'last'} author`;
  const mine = frontSpots('name', k), theirs = frontSpots('name', to), names = frontAtoms().filter((a) => a.kind === 'name');
  if (!mine.length || mine.length !== theirs.length) return IN_LATEX;
  const acm = /^acmart/.test(DOC.docclass || ''), changes = [];
  // from the author's \author to the last thing said of them, without the space and the comments after it
  const reach = (s) => {
    const m = PTEXT.mask(FILES[s.file].text);
    let [from, end] = s.whole;
    if (acm) {
      const next = names.find((n) => n.file === s.file && n.k === s.k + 1);
      if (next) end = next.whole[0];
      else for (let x; (x = /^\s*\\(?:orcid|email|affiliation|additionalaffiliation|authornote|authornotemark)(?![A-Za-z])\s*(?=[[{]|$|\n|\\)/.exec(m.slice(end)));) {
        end += x[0].trimEnd().length;
        for (let g; (g = /^\s*(?=[[{])/.exec(m.slice(end)));) { const e = L.groupEnd(m, end + g[0].length); if (e < 0) break; end = e; }
      }
    }
    while (from < end && /\s/.test(m[from])) from++;
    while (end > from && /\s/.test(m[end - 1])) end--;
    return { from, to: end, text: FILES[s.file].text.slice(from, end) };
  };
  for (const s of mine) {
    const o = theirs.find((x) => x.group === s.group && x.k === s.k + dir);
    if (!o || !s.whole || !o.whole) return IN_LATEX;
    const a = reach(s), b = reach(o);
    if (a.from < b.to && b.from < a.to) return IN_LATEX;
    // authors of acmart who share the \affiliation of the last of them
    if (acm && /\\affiliation(?![A-Za-z])/.test(a.text) !== /\\affiliation(?![A-Za-z])/.test(b.text)) return 'These authors share an affiliation: move them in the LaTeX view';
    changes.push({ file: s.file, from: a.from, to: a.to, text: b.text }, { file: s.file, from: b.from, to: b.to, text: a.text });
  }
  [front.authors[k], front.authors[to]] = [front.authors[to], front.authors[k]];
  // affiliations that stand with their authors are numbered in the order they come now
  if (!frontAtoms().some((a) => a.kind === 'affil' && a.list) && !/^(?:iacrcc|iacrj|sn-jnl)/.test(DOC.docclass || '')) {
    const was = front.affiliations || [], used = [...new Set(front.authors.flatMap((a) => a.affiliations || []))], order = [...used, ...was.keys()].filter((x, i, l) => l.indexOf(x) === i);
    front.affiliations = order.map((i) => was[i]);
    for (const a of front.authors) a.affiliations = (a.affiliations || []).map((i) => order.indexOf(i));
  }
  putFront(changes, front);
  authorsChanged(`${plainOfLatex(front.authors[to].name)} is author ${to + 1} of ${front.authors.length} now`);
  return null;
}
const authorBox = (k) => doc.querySelector(`.docauthors [data-front="name"][data-k="${k}"]`);
document.addEventListener('keydown', (e) => {
  const input = e.target.closest && e.target.closest('.docauthors .authoredit');
  if (!input) return;
  const key = keyName(e), dir = keysOfAct('moveparaup').includes(key) ? -1 : keysOfAct('moveparadown').includes(key) ? 1 : 0;
  const undo = !!input.moved && input.value === input.moved && keysOfAct('undo').includes(key);
  if (!dir && !undo) return;
  e.preventDefault(); e.stopPropagation();
  if (undo) { input.blur(); ACTION_DEFS.find(([id]) => id === 'undo')[4](); return; }
  const at = input.closest('[data-front]');
  if (!at || at.dataset.front !== 'name') { toast('Click the name of an author to move them'); return; }
  const k = +at.dataset.k, n = frontNow().authors.length;
  input.blur();       // what was typed is kept first
  if (doc.querySelector('.docauthors .authoredit') || frontNow().authors.length !== n) return;
  const wrong = moveAuthor(k, dir);
  if (wrong) toast(wrong); else { render(); markEdited(); }
  // the name stays open, for the next press
  const now = authorBox(wrong ? k : k + dir);
  if (now) now.click();
  const open = doc.querySelector('.docauthors .authoredit');
  if (open) open.moved = open.value;
}, true);

// -------------------------------------------- an \item or \bibitem kept

// After a deletion that kept the start of a list or of the bibliography: what
// follows it needs an \item, and an entry that lost only its beginning its own
// \bibitem.  keep: the marks that stayed; entry: the last \bibitem that went.
const entryIn = (nodes) => nodes.filter((c) => /^\\bibitem(?![A-Za-z])/.test(c.dataset.src || '')).pop() || null;
function itemsBack(keep, entry, r) {
  const flat = (ed) => [...ed.childNodes].flatMap((n) => (n.nodeType === 1 && n.classList.contains('li') ? [...n.childNodes] : [n]));
  const solid = (nodes) => nodes.find((n) => !isBlankNode(n) && (envOf(n) || !(n.nodeType === 1 && n.classList.contains('hidden'))));
  for (const b of keep) {
    const m = b.isConnected && envOf(b), bib = !!m && m[2] === 'thebibliography';
    if (!m || m[1] !== 'begin' || (bib ? !entry : !isListEnv(b, 'begin'))) continue;
    const seg = segOf(b), nodes = flat(seg.edit);
    let next = solid(nodes.slice(nodes.indexOf(b) + 1)), at = next && seg;
    if (!next) {
      const segs = FILES[seg.file].segs;
      at = segs.slice(segs.indexOf(seg) + 1).find((x) => !x.removed && x.kind !== 'gap' && x.kind !== 'hidden' && (x.kind !== 'para' || !x.edit || solid(flat(x.edit))));
      next = at && at.kind === 'para' && at.edit && solid(flat(at.edit));
    }
    if (next && next.nodeType === 1 && next.classList.contains('item')) continue;
    if (!next) at = seg;           // (a figure of its own comes next: the item stands above it)
    const item = bib ? entry.cloneNode(true) : newItemChip();
    // the place of the caret, which the marks below would move
    const here = r && at.edit.contains(r.startContainer) && document.createTextNode('');
    if (here) r.insertNode(here);
    onItems(at.edit, () => {
      if (next) {
        // before the caret, where nothing stands between it and the text
        const all = flat(at.edit), i = all.indexOf(here), k = all.indexOf(next);
        if (here && i >= 0 && i < k && !solid(all.slice(i, k))) here.before(item, document.createTextNode(' ')); else next.before(item);
        if (envOf(next)) item.after(breakChip());
      } else { const n = b.nextSibling; if (n && isBreakChip(n)) n.after(item); else b.after(breakChip(), item); }
      const words = siblingsAfter(item).find((n) => n.nodeType !== 3 || n.data);
      if (words && !isBreakChip(words) && !/^\s/.test(words.textContent)) item.after(document.createTextNode(' '));
    });
    at.touched = true;
    if (here) { r.setStart(here, 0); r.collapse(true); }
    if (bib) entry = null;
  }
}

// ---------------------------------------- a section pasted where none can be

const HEADING_CMD = /\\(?:part|chapter|(?:sub)*section)\*?\s*[[{]/;
// Environments that hold whole sections.
const HOLDS_SECTIONS = /^(?:document|(?:sub)?appendices|multicols\*?|landscape|spacing|onehalfspace|doublespace|singlespace|CJK\*?|otherlanguage\*?)$/;
// LaTeX with a section in it, pasted in a proof, a statement or a list: it goes
// in front of that or behind it; at the start of a heading, in front of it.  False where it can stay.
function pasteBeside(src, seg) {
  if (!HEADING_CMD.test(PTEXT.mask(src))) return false;
  const file = seg.file, whole = () => FILES[file].segs.map((s) => (s.removed ? '' : segSource(s, []))).join('');
  let at, said = '', tidy = false;
  if (seg.kind === 'heading') {
    if (!seg.edit.textContent.trim()) return false;
    // (the words of a heading go into this one, and so does what is pasted behind its first letter)
    const alone = L.headingParts(src.trim());
    if (!caretAtStart(seg.edit) || (alone && !alone.suffix.replace(/^\}|\\label\s*\{[^{}]*\}/g, '').trim())) return false;
    const segs = FILES[file].segs;
    at = segs.slice(0, segs.indexOf(seg)).reduce((n, s) => n + (s.removed ? 0 : segSource(s, []).length), 0);
  } else {
    if (seg.kind !== 'para' && seg.kind !== 'quote') return false;
    // the empty item that Enter made for it is not needed
    const item = itemAt(selRange());
    if (item && itemIsEmpty(item) && !itemTerm(item) && isItem(solidSibling(item.closest('.li'), 'previousSibling')?.firstElementChild)) onItems(seg.edit, () => removeItem(item));
    const off = paperCaretOffset(seg), text = whole(), m = PTEXT.mask(text);
    if (off === null) return false;
    const e = PTEXT.envs(m).find((x) => x.open <= off && off <= x.close && !HOLDS_SECTIONS.test(x.env) && !HEADING_CMD.test(m.slice(x.open, x.close)));
    if (!e) return false;
    const before = m.slice(e.open, off).replace(/^\s*(?:\[[^\]]*\]|\{[^{}]*\})*/, '').replace(/\\(?:label|begin|bibitem)\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}|\\item(?![A-Za-z])(?:\s*\[[^\]]*\])?/g, '');
    const front = !before.trim();
    at = front ? e.from : e.to + /^(?:[ \t]*%[^\n]*)?/.exec(text.slice(e.to))[0].length;
    // (nor the empty line that Enter made at its end)
    tidy = !front && !m.slice(off, e.close).trim() && /\n[ \t]*\n\s*$/.test(m.slice(e.open, off));
    const name = envName(envMark(`\\begin{${e.env}}`));
    said = `Pasted ${front ? 'in front of' : 'behind'} ${/^\\/.test(name) ? 'the ' + e.env : name}: a section cannot be inside it`;
  }
  const text = whole(), a = text.slice(0, at), z = text.slice(at);
  const lead = !a.trim() || /\n[ \t]*\n[ \t]*$/.test(a) ? '' : /\n[ \t]*$/.test(a) ? '\n' : '\n\n';
  const trail = !z.trim() || /^[ \t]*\n[ \t]*\n/.test(z) ? '' : /^[ \t]*\n/.test(z) ? '\n' : '\n\n';
  const body = src.trim();
  structural(() => {
    let n = 0;
    const segs = FILES[file].segs.filter((s) => !s.removed);
    for (const [i, s] of segs.entries()) {
      if (at <= n + s.src.length) {
        const top = s.src.slice(0, at - n), rest = s.src.slice(at - n), next = segs[i + 1];
        s.src = (tidy ? top.replace(/\n[ \t]*\n\s*(\\end\s*\{[^{}]*\}[^\n]*)$/, '\n$1') : top) + lead + body;
        // (a line end at the end of a block counts with the space after it)
        if (!rest && next && next.kind === 'gap') next.src = trail + next.src; else s.src += trail + rest;
        break;
      }
      n += s.src.length;
    }
    return null;
  }, false);
  const now = FILES[file].text, i = now.lastIndexOf(body, at + lead.length);
  caretAtSource(file, i < 0 ? at : i + body.length);
  lastTyping = Date.now();
  if (said) toast(said);
  return true;
}

// ------------------------------------------------------------- the Contents

// A section is not dragged there: who tries is told the keys.
{
  let from = null;
  $('#sb-list').addEventListener('mousedown', (e) => { from = e.button === 0 && !SRC.on && SIDEBAR.tab === 'contents' && e.target.closest('.sb-item:not(.in-contents):not(.again)') ? e.clientY : null; });
  addEventListener('mousemove', (e) => {
    if (from === null || !(e.buttons & 1)) { from = null; return; }
    if (Math.abs(e.clientY - from) < 12) return;
    from = null;
    const said = (id) => keyOfAct(id);
    toast(`To move a section, click it here, then press ${said('moveup')} or ${said('movedown')}`);
  });
}
