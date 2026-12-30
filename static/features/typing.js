// Writing a paper by typing: "# " makes a heading, "/" opens a list of blocks,
// "Theorem. ", "Proof. ", \section{…}, \begin{…}, "TODO: ", $$ and **bold**
// become what they say.
//
// A mark works at the start of an empty paragraph only (bold and TODO: also
// in a sentence).  What was typed is in the text before it changes, so the
// first Ctrl+Z, or Backspace right after, gives back exactly that.
//
//   addSlash({ id, label, words, hint, named, inside, when, first, run, foot, key })
//
// adds an entry to the "/" list (docs/development.md, "Typing").  foot(row) is drawn
// under the list while the entry is the chosen one, and key(e, row) gets its keys.
'use strict';
const TYPING = { slash: [], fired: null, list: null };
function addSlash(entry, before) {
  const i = before ? TYPING.slash.findIndex((x) => x.id === before) : -1;
  if (i < 0) TYPING.slash.push(entry); else TYPING.slash.splice(i, 0, entry);
}

// ------------------------------------------------------ what is typed so far

const holeAt = (n) => { const e = n && (n.nodeType === 1 ? n : n.parentElement); return e && e.closest('.hole'); };

// The run of text before the caret, back to what cannot be in a sentence: a
// paragraph break, a displayed formula, an \item, the start or end of an
// environment.  A formula or a reference in it counts as one character.
function typedRun(max = 400) {
  const s = getSelection();
  if (!s.rangeCount || !s.isCollapsed) return null;
  let t = s.focusNode, off = s.focusOffset;
  if (t.nodeType === 1) {
    const p = t.childNodes[off - 1];
    if (!p || p.nodeType !== 3) return null;
    t = p; off = p.data.length;
  }
  if (off > max || t.parentElement.closest('.chip') || !hostOf(t)) return null;
  const nodes = [[t, off]];
  let text = t.data.slice(0, off), p = t.previousSibling, breaks = 0;
  for (; p && text.length <= max; p = p.previousSibling) {
    if (p.nodeType === 3) { if (p.data) { text = p.data + text; nodes.unshift([p, p.data.length]); } continue; }
    if (p.nodeType !== 1 || p.tagName === 'BR') continue;
    if (p.classList.contains('parbreak') || p.classList.contains('item') || p.classList.contains('display') || envOf(p)) break;
    if (/^\\label\b/.test(p.dataset.src || '')) { nodes.unshift([p, 0]); continue; }
    if (isBreakChip(p)) { text = '\n' + text; nodes.unshift([p, 1]); breaks++; continue; }
    text = '\uFFFC' + text; nodes.unshift([p, 1]);
  }
  if (p && text.length > max) return null;
  return { text: text.replace(/\u00a0/g, ' '), nodes, before: p, t, off, breaks };
}
// where the character `i` of a run stands
function runPoint(run, i) {
  for (const [n, len] of run.nodes) {
    if (n.nodeType === 3 && i <= len && len) return [n, i];
    if (n.nodeType !== 3 && len && i === 0) return [n.parentNode, [...n.parentNode.childNodes].indexOf(n)];
    i -= len;
  }
  return [run.t, run.off];
}
// Whether nothing of the paragraph follows the caret.
function nothingAfter(t, off) {
  if (t.data.slice(off).trim()) return false;
  for (let n = t.nextSibling; n; n = n.nextSibling) {
    if (isBlankNode(n)) continue;
    return n.nodeType === 1 && (n.classList.contains('parbreak') || !!envOf(n) || n.classList.contains('item'));
  }
  return true;
}
// The caret at the end of an otherwise empty paragraph (or line after a list
// or a displayed formula): the run, with `line`, what is typed on it, and
// `from`, where that starts in the run.
// In a list item (inItem): the text of an item that holds nothing else.
function typedLine(max, inItem = false) {
  const run = typedRun(max);
  if (!run || !nothingAfter(run.t, run.off)) return null;
  const b = run.before;
  run.item = !!b && b.classList.contains('item');
  if (run.item ? !inItem : run.t.parentNode !== hostOf(run.t)) return null;
  if (b && !run.item && !b.classList.contains('parbreak') && !run.text.startsWith('\n') && !(envOf(b) && envOf(b)[1] === 'begin')) return null;
  run.from = run.text.length - run.text.replace(run.item ? /^\s+/ : /^\n+/, '').length;
  run.line = run.text.slice(run.from);
  if (run.line.includes('\n')) return null;
  run.host = hostOf(run.t);
  run.seg = segOf(run.host);
  return run.seg && (run.seg.kind === 'para' || run.seg.kind === 'quote') && run.seg.edit === run.host ? run : null;
}
const runRange = (run, a, b) => { const r = document.createRange(); r.setStart(...runPoint(run, a)); r.setEnd(...runPoint(run, b)); return r; };
// the LaTeX of a piece of the line
const lineSource = (run, a, b = run.line.length) => serIn(run.seg, runRange(run, run.from + a, run.from + b).cloneContents()).trim();

// The environments open at the caret, outermost first (a proof is several
// blocks, so those before this one in its file are read too).
function openEnvs() {
  const seg = segOf(editableAt(selRange()) || document.body);
  if (!seg || !seg.edit) return [];
  const r = document.createRange();
  r.selectNodeContents(seg.edit);
  r.setEnd(selRange().startContainer, selRange().startOffset);
  const segs = FILES[seg.file].segs, open = [];
  const src = segs.slice(0, segs.indexOf(seg)).filter((s) => !s.removed).map((s) => (s.touched ? segSource(s) : s.src)).join('') + serIn(seg, r.cloneContents());
  for (const m of src.replace(/(^|[^\\])%.*$/gm, '$1').matchAll(/\\(begin|end)\s*\{([^}]*)\}/g)) {
    if (m[1] === 'begin') { if (m[2] !== 'document') open.push(m[2]); } else if (open[open.length - 1] === m[2]) open.pop();
  }
  return open;
}

// ------------------------------------------------------------ one trigger

// Type a character into the text, then change it: one step of undo gives back
// the text with that character.
function fireWith(char, change) {
  if (char) document.execCommand('insertText', false, char);
  return fire(change);
}
function fire(change) {
  snapshot();
  const depth = HISTORY.undo.length, held = SNAP_HOLD;
  let done;
  SNAP_HOLD = true;
  try { done = change(); } finally { SNAP_HOLD = held; }
  clearTimeout(typingSnap); typingSnap = null;      // what is typed next is a step of its own
  TYPING.fired = done === false ? null : { depth };
  if (done === false) {        // it could not be made: what was typed is back
    commit();
    const last = HISTORY.undo[HISTORY.undo.length - 1];
    if (last && Object.keys(last).some((n) => FILES[n] && FILES[n].text !== last[n])) undo();
  }
  markEditedSoon();
  return true;
}
// Take away what was typed on the line (from its character `a` on).
function clearLine(run, a = 0) {
  const r = runRange(run, run.from + a, run.text.length), t = runPoint(run, run.from + a);
  r.deleteContents();
  const s = getSelection();
  s.collapse(r.startContainer, r.startOffset);
  if (a) return;
  // an empty line again, that shows
  const line = emptyLine();
  const at = selRange();
  if (t[0].nodeType === 3 && t[0].isConnected && !t[0].data) t[0].after(...line); else at.insertNode(line[1]), line[1].before(line[0]);
  while (line[1].nextSibling && line[1].nextSibling.tagName === 'BR') line[1].nextSibling.remove();
  caretTo(line[0], 0);
}
// The example text just selected goes: an empty place with the caret in it.
function emptyPlaceholder() {
  const s = getSelection();
  if (!s.rangeCount || s.isCollapsed || s.toString() !== PLACEHOLDER) return false;
  const t = s.getRangeAt(0).startContainer;
  if (t.nodeType !== 3) return false;
  const at = t.data.indexOf(PLACEHOLDER);
  t.deleteData(at, PLACEHOLDER.length);
  if (!t.data.slice(at).trim() && nothingAfter(t, at) && !isBreakChip(t.nextSibling)) {
    const br = document.createElement('br');
    br.dataset.src = '';
    t.after(br);
  }
  caretTo(t, at);
  TYPE_INTO = t.data ? null : t;
  return true;
}
// Source for the empty line at the caret, drawn as what it says; the caret
// goes where PLACEHOLDER stands in it.
function putBlock(src) {
  const r = selRange(), t = r.startContainer, nodes = [];
  let p = t.nodeType === 3 ? t.previousSibling : t.childNodes[r.startOffset - 1], broke = false;
  while (p && isBlankNode(p)) { broke = broke || isBreakChip(p); p = p.previousSibling; }
  if (p && !p.classList) nodes.push(chip('parbreak', '\n\n', ''));
  else if (p && envOf(p) && envOf(p)[1] === 'begin') { if (!broke) nodes.push(breakChip()); }
  else if (p && !p.classList.contains('parbreak')) nodes.push(chip('parbreak', '\n\n', ''));
  let n = t.nodeType === 3 ? t.nextSibling : t.childNodes[r.startOffset], after = false;
  while (n && isBlankNode(n)) { after = after || isBreakChip(n); n = n.nextSibling; }
  nodes.push(chip('src', src, src));
  if (n && !after && !(n.nodeType === 1 && n.classList.contains('parbreak'))) nodes.push(breakChip());
  if (!insertNodes(nodes)) return false;
  structural(() => (src.includes(PLACEHOLDER) ? PLACEHOLDER : null), false);
  emptyPlaceholder();
  return true;
}

// --------------------------------------------------------------- headings

const LEVEL_NAMES = ['section', 'subsection', 'subsubsection'];
function makeHeading(level, title, star = '') {
  const inside = openEnvs();
  if (inside.length) { toast(`A heading cannot go inside ${envName(envMark(`\\begin{${inside[inside.length - 1]}}`))}: Enter on an empty last line leaves it`, 'error'); return false; }
  headingAtCaret(level + star, title || undefined);
  emptyPlaceholder();
  return true;
}
// "#" at the start of a heading makes it one level lower, Backspace one higher.
function changeLevel(seg, dir) {
  const h = L.headingParts(segSource(seg)), at = h ? LEVEL_NAMES.indexOf(h.level) : -1;
  if (at < 0) return false;
  if (dir > 0 && at === LEVEL_NAMES.length - 1) { toast('This is the lowest level of heading'); return true; }
  if (dir < 0 && at === 0) return headingToText(seg, h);
  const file = seg.file, i = FILES[file].segs.indexOf(seg);
  structural(() => { seg.src = seg.src.replace(/\\(?:sub)*section(?![A-Za-z])/, '\\' + LEVEL_NAMES[at + dir]); });
  caretInBlock(FILES[file].segs[i], false);
  if (dir < 0) toast(`Now a ${LEVEL_NAMES[at + dir]}: Ctrl+Z gives back the ${LEVEL_NAMES[at]}`);
  return true;
}
// Ctrl+Alt+1 in the heading of a subsection makes it a section: true if it did.
function raiseHeading(seg, level) {
  const h = L.headingParts(segSource(seg)), at = h ? LEVEL_NAMES.indexOf(h.level) : -1, to = LEVEL_NAMES.indexOf(level);
  if (to < 0 || at <= to) return false;
  return changeLevel(seg, to - at);
}
function headingToText(seg, h) {
  if (!h.title.trim()) return false;
  if (labelWarning(seg)) { toast('Other places refer to this heading, so it stays one: Ctrl+Alt+X deletes it all the same'); return true; }
  const file = seg.file, segs = FILES[file].segs, i = segs.indexOf(seg);
  const keys = [...seg.src.matchAll(/\\label\{([^{}]*)\}/g)].map((m) => m[1]);
  structural(() => {
    seg.src = h.title.trim();
    const gap = segs[i + 1];
    if (gap && gap.kind === 'gap' && !/\n[ \t]*\n/.test(gap.src)) gap.src = '\n\n';
  });
  caretInBlock(FILES[file].segs[i], false);
  toast(`The heading is text now${keys.length ? `, without its label ${keys.join(', ')}` : ''}: Ctrl+Z gives it back`);
  return true;
}

// ------------------------------------------- theorems, proofs, other blocks

// The kinds of statement a paper has: its own names, then the usual ones.
const USUAL = { theorem: 'Theorem', lemma: 'Lemma', definition: 'Definition', corollary: 'Corollary', proposition: 'Proposition',
  claim: 'Claim', remark: 'Remark', example: 'Example', assumption: 'Assumption', conjecture: 'Conjecture' };
const UPRIGHT = new Set(['definition', 'remark', 'example', 'assumption']);
function statements() {
  const all = new Map();
  for (const [env, name] of Object.entries(USUAL)) all.set(env, name);
  for (const [env, t] of Object.entries(DOC.theorems || {})) all.set(env, t.name || upFirst(env));
  return all;
}
const paperText = () => Object.values(FILES).map((f) => (f.text || '').replace(/(^|[^\\])%.*$/gm, '$1')).join('\n');
const CLASS_HAS = { llncs: /./, iacrj: /./, iacrcc: /./, iacrtrans: /./, 'lipics-v2021': /./, svjour: /./, svjour3: /./,
  acmart: /^(theorem|lemma|corollary|proposition|definition|example|conjecture)$/ };
function statementDefined(env, text) {
  const cls = paperClass();
  return new RegExp(`\\\\(?:sp)?newtheorem\\*?\\s*\\{${env}\\}|\\\\declaretheorem\\s*(?:\\[[^\\]]*\\])?\\s*\\{${env}\\}|\\\\begin\\{${env}\\}`).test(text) ||
    !!(CLASS_HAS[cls] && CLASS_HAS[cls].test(env) && (DOC.theorems || {})[env]);
}
// A line of the preamble, after the last one that matches `after` (before
// \begin{document} when none does).  Part of a structural change.
function intoPreamble(line, after) {
  const front = (FILES[DOC.main].segs || []).filter((s) => s.kind === 'hidden');
  for (const s of [...front].reverse()) {
    const all = [...s.src.matchAll(new RegExp('^[^%\\n]*(?:' + after.source + ')[^\\n]*$', 'gm'))].filter((m) => !/\\begin\{document\}/.test(m[0]));
    if (!all.length) continue;
    const m = all[all.length - 1], at = m.index + m[0].length;
    s.src = s.src.slice(0, at) + '\n' + line + s.src.slice(at);
    return true;
  }
  const s = front.find((x) => x.src.includes('\\begin{document}'));
  if (!s) return false;
  s.src = s.src.replace(/\n*\\begin\{document\}/, () => '\n\n' + line + '\n\n\\begin{document}');
  return true;
}
// A statement whose kind the paper does not define yet gets its \newtheorem.
function defineStatement(env) {
  const text = paperText();
  if (env === 'proof') {
    if (/\\begin\{proof\}|amsthm|ntheorem|\\newenvironment\s*\{proof\}/.test(text) || Object.keys(CLASS_HAS).some((c) => text.includes('{' + c + '}'))) return null;
    return ['\\usepackage{amsthm}', /\\usepackage/];
  }
  if (statementDefined(env, text)) return null;
  const shared = env !== 'theorem' && /\\newtheorem\s*\{theorem\}/.test(text) ? '[theorem]' : '';
  const line = `\\newtheorem{${env}}${shared}{${statements().get(env) || upFirst(env)}}`;
  // upright after the definitions, italic after the theorems, as amsthm sets what follows
  return UPRIGHT.has(env) && /\\newtheorem\s*\{definition\}/.test(text) ? [line, /\\newtheorem\s*\{definition\}/] : [line, /\\newtheorem\s*\{theorem\}/];
}
// { upright: true } when a \newtheorem written after `text` is set upright, as
// the one before it is (they stand under the same \theoremstyle).
function uprightAfter(text) {
  const last = [...text.matchAll(/^[^%\n]*\\(?:sp)?newtheorem\*?\s*\{([^{}]*)\}/gm)].pop();
  return last && ((DOC.theorems || {})[last[1]] || {}).upright ? { upright: true } : {};
}
function makeStatement(env, name = '') {
  const need = defineStatement(env);
  if (name.includes(']')) name = '{' + name + '}';
  if (need) {
    if (!DOC.theorems) DOC.theorems = {};
    if (env !== 'proof' && !DOC.theorems[env]) DOC.theorems[env] = { name: USUAL[env] || upFirst(env), counter: /\[theorem\]/.test(need[0]) ? 'theorem' : env,
      ...uprightAfter((new RegExp('^[^]*' + need[1].source).exec(paperText()) || [''])[0]) };
    structuralHere(() => intoPreamble(...need));
    toast(`Added ${need[0]} to ${DOC.main}`);
  }
  return putBlock(`\\begin{${env}}${name ? '[' + name + ']' : ''}\n${PLACEHOLDER}\n\\end{${env}}`);
}
// A change to other blocks, made with the caret on an empty line: the line is
// held by the example text while the page is drawn again.
function structuralHere(change) {
  const r = selRange();
  r.insertNode(document.createTextNode(PLACEHOLDER));
  structural(() => { change(); return PLACEHOLDER; }, false);
  emptyPlaceholder();
}
const MATHS_ENV = /^(equation|align|gather|multline|displaymath|flalign|eqnarray)\*?$/;
// \begin{…} typed out: true when it is one this knows
function beginEnv(env) {
  if (/^(itemize|enumerate|description)$/.test(env)) return putBlock(`\\begin{${env}}\n  \\item ${PLACEHOLDER}\n\\end{${env}}`);
  if (MATHS_ENV.test(env)) {
    const c = mathChip(`\\begin{${env}}\n  \n\\end{${env}}`, true);
    if (!insertNodes(displayNodes(c))) return false;
    openDrawer(c, null, 'New displayed equation', true);
    return true;
  }
  if (env === 'proof' || statements().has(env)) return makeStatement(env);
  if (/^(quote|quotation|center|abstract)$/.test(env)) return putBlock(`\\begin{${env}}\n${PLACEHOLDER}\n\\end{${env}}`);
  return false;
}
const knownEnv = (env) => /^(itemize|enumerate|description|proof|quote|quotation|center|abstract)$/.test(env) || MATHS_ENV.test(env) || statements().has(env);
// [Name] typed first in a statement is its name, as LaTeX reads it
function nameStatement(run) {
  const c = run.before, name = lineSource(run, 1, run.line.length - 1);
  if (!name) return false;
  clearLine(run);
  c.dataset.src = c.dataset.src.replace(/\s*$/, '') + '[' + (name.includes(']') ? '{' + name + '}' : name) + ']';
  structuralHere(() => {});
  return true;
}

// ------------------------------------------------------------ bold, holes

const BOLD_RE = /(?:^|[\s([“"‘—–\-])(\*\*([\p{L}\p{N}\uFFFC](?:[^*\n]*[\p{L}\p{N}\uFFFC.,:;!?)])?)\*)$/u;
function makeBold(run, m) {
  const end = run.text.length, start = end - m[1].length - 1;
  const inner = runRange(run, start + 2, end - 2).cloneContents();
  const r = runRange(run, start, end);
  r.deleteContents();
  const b = el('strong');
  b.dataset.prefix = '\\textbf{';
  b.append(inner);
  r.insertNode(b);
  getSelection().selectAllChildren(b);
  getSelection().collapseToEnd();
  LEAVE_FMT = b;                // what is typed next is not bold
}
function makeHole(run) {
  const end = run.text.length, r = runRange(run, end - 6, end);
  r.deleteContents();
  const h = holeOf('% TODO: ');
  r.insertNode(h);
  if (h.nextSibling && h.nextSibling.nodeType === 3 && !h.nextSibling.data) h.nextSibling.remove();
  while (h.nextSibling && h.nextSibling.tagName === 'BR') h.nextSibling.remove();
  caretTo(h.firstChild, 1);
}
// Enter in a hole ends it: the text goes on in a new paragraph.
function leaveHole(h) {
  setCaretAfter(h);
  insertBreak();
}
// Backspace at the start of a hole: its words are text again.
function openHole(h) {
  snapshot();
  const t = document.createTextNode(h.textContent.trimStart());
  h.replaceWith(t);
  caretTo(t, 0);
  if (!t.data && nothingAfter(t, 0)) { const l = emptyLine(); t.replaceWith(...l); caretTo(l[0], 0); }
  markEditedSoon();
}

// ------------------------------------------------------------ the keys

const plainKey = (e) => (!e.ctrlKey && !e.altKey && !e.metaKey) || (e.key.length === 1 && e.getModifierState('AltGraph'));
const MARKS = new Set([' ', 'Enter', '$', '}', ']', '*', '#', 'Backspace']);
function typedKey(e) {
  const k = e.key;
  const s = getSelection();
  // the example text of a new block is not a selection to wrap or to make a formula of
  if (!s.isCollapsed) {
    // Enter in a paragraph with nothing written yet makes no second one
    if (k === 'Enter' && !e.shiftKey && s.toString() === PLACEHOLDER && hostOf(s.anchorNode) && hostOf(s.anchorNode).textContent.trim() === PLACEHOLDER) return true;
    if ((k === '$' || WRAP_PAIRS[k]) && s.toString() === PLACEHOLDER) emptyPlaceholder();
    else return false;
  }
  const hole = holeAt(s.focusNode);
  if (hole) return keyInHole(e, hole);
  if (k === ' ') return onSpace();
  const heading = (k === '#' || k === 'Backspace') && segOf(e.target);
  if (heading && heading.kind === 'heading' && caretAtStart(heading.edit)) return (k === '#' || !!heading.edit.textContent.trim()) && changeLevel(heading, k === '#' ? 1 : -1);
  if (k === 'Enter') {
    const statement = !e.shiftKey && statementHere();
    return !!statement && fire(statement);
  }
  if (k === '*') {
    const run = typedRun(), m = run && run.text.endsWith('*') && BOLD_RE.exec(run.text);
    if (!m || run.t.parentElement.closest('strong, code')) return false;
    return fireWith('*', () => makeBold(typedRun(), m));
  }
  if (k === '$') {
    const run = typedLine(10);
    return !!run && run.line === '$' && fireWith('$', () => { clearLine(typedLine(10)); FORMULA_BOX.display(); });
  }
  if (k === ']') {
    const run = typedLine();
    if (!run || !/^\[[^\]]+$/.test(run.line) || !run.before || !envOf(run.before) || !statements().has(envOf(run.before)[2]) || /\]\s*$/.test(run.before.dataset.src)) return false;
    return fireWith(']', () => nameStatement(typedLine()));
  }
  if (k === '}') {
    const run = typedLine();
    if (!run || run.line[0] !== '\\') return false;
    let m = /^\\((?:sub){0,2}section|paragraph)(\*?)\{([^]*)$/.exec(run.line);
    if (m && m[3].trim() && !unbalanced(m[3])) {
      const at = run.line.length - m[3].length;
      return fireWith('}', () => {
        const now = typedLine(), title = lineSource(now, at, now.line.length - 1);
        clearLine(now);
        return makeHeading(m[1], title, m[2]);
      });
    }
    m = /^\\begin\{([A-Za-z]+\*?)$/.exec(run.line);
    if (m && knownEnv(m[1])) return fireWith('}', () => { clearLine(typedLine()); return beginEnv(m[1]); });
  }
  return false;
}
const unbalanced = (s) => { let d = 0; for (const c of s.replace(/\\[^]/g, '')) { if (c === '{') d++; else if (c === '}') d--; } return d > 0; };
// "Theorem." and the like: the environment it names
function statementTyped(line) {
  if (line === 'Proof.') return 'proof';
  if (!/^\p{Lu}[\p{L} ]*\.$/u.test(line)) return null;
  const name = line.slice(0, -1);
  for (const [env, n] of statements()) if (n === name && !/\*$/.test(env)) return env;
  return null;
}
// "Theorem (Counter mode).": the environment, and where its title stands in the line
function titledStatement(line) {
  const m = /^(\p{Lu}[\p{L} ]*?) ?\((.*\S.*)\)\.$/u.exec(line), env = m && statementTyped(m[1] + '.');
  if (!env || unbalanced(m[2]) || /[()]/.test(m[2].replace(/\([^()]*\)/g, ''))) return null;
  return { env, from: line.length - 2 - m[2].length, to: line.length - 2 };
}
function statementHere() {
  const run = typedLine(40), env = run && statementTyped(run.line);
  if (env) return () => { clearLine(typedLine(40)); return makeStatement(env); };
  const long = typedLine(200), t = long && titledStatement(long.line);
  return t ? () => {
    const now = typedLine(200), name = lineSource(now, t.from, t.to);
    clearLine(now);
    return makeStatement(t.env, name);
  } : null;
}
function onSpace() {
  const s = getSelection(), t = s.focusNode, off = s.focusOffset;
  if (t.nodeType !== 3 || !off) return false;
  // the marks of a line are short, so a space in a sentence ends here
  const last = t.data[off - 1];
  if (last === ':') {
    if (!/(^|\s)TODO:$/.test(t.data.slice(Math.max(0, off - 6), off)) || !nothingAfter(t, off)) return false;
    const seg = segOf(hostOf(t));
    if (!seg || (seg.kind !== 'para' && seg.kind !== 'quote') || !t.parentElement.matches('.para, .li')) return false;
    return fireWith(' ', () => makeHole(typedRun(1e6)));
  }
  if (off > 40 && !(last === '.' && t.data[off - 2] === ')' && off < 200) || !'#.-*•)'.includes(last)) return false;
  // "- " or "2. " typed by habit in a new item, which has its mark already
  const item = itemAt(selRange());
  if (item && /^\s*(?:[-*•]|\d+[.)])$/.test(t.data.slice(0, off)) && t.parentNode === item.parentNode && solidSibling(item, 'nextSibling') === t && nothingAfter(t, off))
    return fireWith(' ', () => { t.data = ' '; caretToItemStart(item); });
  const run = typedLine(40);
  if (/^(?:[-*•]|1[.)])$/.test(t.data.slice(0, off))) {
    document.execCommand('insertText', false, ' ');
    if (fire(() => listFromMark(true))) return true;
    return true;               // (the space is typed)
  }
  const statement = last === '.' && statementHere();
  if (statement) return fireWith(' ', statement);
  if (!run) return false;
  const level = /^#{1,3}$/.test(run.line) && LEVEL_NAMES[run.line.length - 1];
  if (level) return fireWith(' ', () => { clearLine(typedLine(40)); return makeHeading(level); });
  return false;
}
function keyInHole(e, hole) {
  if (e.key === 'Enter') { if (!LISTEN.endHole(hole)) leaveHole(hole); return true; }
  if (e.key === 'Backspace') {
    const r = document.createRange();
    r.selectNodeContents(hole);
    r.setEnd(getSelection().focusNode, getSelection().focusOffset);
    if (r.toString().trim()) return false;
    openHole(hole);
    return true;
  }
  if (e.key === ' ') return false;
  document.execCommand('insertText', false, e.key);      // a formula or a command in it stays as typed
  return true;
}
// "Write here." of a new section, reached with the arrows or a click: the
// first letter takes its place, as it does when the words are selected.
function selectExample(host) {
  const s = getSelection();
  if (!s.isCollapsed || !host.isContentEditable || host.textContent.length > 40 || host.textContent.trim() !== PLACEHOLDER) return;
  const seg = segOf(host), t = [...host.childNodes].find((n) => n.nodeType === 3 && n.data.trim() === PLACEHOLDER);
  if (!seg || seg.kind !== 'para' || !seg.src.includes(PLACEHOLDER) || !t) return;
  const at = t.data.indexOf(PLACEHOLDER);
  s.setBaseAndExtent(t, at, t, at + PLACEHOLDER.length);
}
// (before the keys of the other files, "$" among them)
addEventListener('keydown', (e) => {
  if (e.key.length === 1 && plainKey(e) && !e.isComposing && !e.defaultPrevented && e.target.isContentEditable && doc.contains(e.target) && !quietDoc()) selectExample(e.target);
}, true);
// Ctrl+Home and Ctrl+End: the start and the end of the paper's text (the
// browser knows only the block with the caret)
doc.addEventListener('keydown', (e) => {
  if (!/^(Home|End)$/.test(e.key) || !e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || e.defaultPrevented || !e.target.isContentEditable || quietDoc()) return;
  const all = ORDER.filter((x) => !x.removed && x.kind === 'para' && x.edit && x.edit.isContentEditable && !isQuiet(x) && !onlyRefs(x.edit) && x.edit.getClientRects().length && [...x.edit.childNodes].some((n) => (n.nodeType === 3 ? n.data.trim() : !n.matches('br, .chip.hidden, .chip.nl'))));
  const to = e.key === 'Home' ? all[0] : all[all.length - 1];
  if (!to) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const s = getSelection();
  to.edit.focus({ preventScroll: true });
  s.selectAllChildren(to.edit);
  if (e.key === 'Home') { s.collapseToStart(); const at = textStart(s.focusNode, s.focusOffset); if (at) s.collapse(...at); } else { s.collapseToEnd(); settleCaret(); }
  scrollToRect(caretRect(s) || to.edit.getBoundingClientRect());
}, true);
const quietDoc = () => (typeof mcActive === 'function' && mcActive()) || DIFF_SHOWN;
doc.addEventListener('keydown', (e) => {
  const fired = TYPING.fired;
  if (fired && !/^(Shift|Control|Alt|AltGraph|Meta|CapsLock)$/.test(e.key)) {
    TYPING.fired = null;
    if (e.key === 'Backspace' && plainKey(e) && !e.shiftKey && HISTORY.undo.length === fired.depth && getSelection().isCollapsed) {
      e.preventDefault(); e.stopImmediatePropagation();
      undo();
      return;
    }
  }
  if (!MARKS.has(e.key) && !WRAP_PAIRS[e.key]) return;
  if (!plainKey(e) || e.isComposing || e.defaultPrevented || !e.target.isContentEditable || quietDoc()) return;
  if (typedKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
doc.addEventListener('mousedown', () => { TYPING.fired = null; }, true);
// a hole is one line of plain text
doc.addEventListener('paste', (e) => {
  if (!holeAt(getSelection().focusNode) || !e.clipboardData) return;
  e.preventDefault(); e.stopImmediatePropagation();
  document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' ').trim());
}, true);

// ------------------------------------------------------- a list at the caret
//
//   openList({ x, y, h, rows, active, foot, pick(row), mark(row) })
//
// draws rows { label, sub, hint, head } under a place of the window; the keys go to it
// while it is open (the caret stays in the text).

const LIST = { open: false, rows: [], active: 0, o: null };
function listBox() {
  let b = $('#typelist');
  if (!b) {
    b = el('div'); b.id = 'typelist'; b.hidden = true;
    b.setAttribute('role', 'listbox'); b.setAttribute('aria-label', 'What to put here');
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const r = e.target.closest('.tl-row');
      if (r) { LIST.active = +r.dataset.i; LIST.o.pick(LIST.rows[LIST.active], e); }
    });
    document.body.append(b);
  }
  return b;
}
function openList(o) {
  const b = listBox();
  Object.assign(LIST, { open: true, rows: o.rows, o, active: Math.min(o.active || 0, Math.max(0, o.rows.length - 1)) });
  b.textContent = ''; b.className = o.cls || '';
  if (o.head) b.append(el('div', 'tl-head', o.head));
  const rows = el('div', 'tl-rows');
  o.rows.forEach((it, i) => {
    const row = el('div', 'tl-row' + (it.cls ? ' ' + it.cls : ''));
    row.dataset.i = i; row.id = 'tl-' + i;
    row.setAttribute('role', 'option');
    const text = el('span', 'tl-text');
    text.append(el('span', 'tl-label', it.label));
    if (it.sub) text.append(el('span', 'tl-sub', it.sub));
    row.append(text);
    if (it.hint) row.append(el('span', 'tl-hint', it.hint));
    rows.append(row);
  });
  b.append(rows);
  if (o.foot) { const f = el('div', 'tl-foot'); f.append(...[].concat(o.foot)); b.append(f); }
  b.hidden = false;
  placeList();
  markList();
}
function placeList() {
  const b = listBox(), o = LIST.o;
  if (o.place) { o.place(b); return; }
  const at = typeof o.at === 'function' ? o.at() : o;
  if (!at) return;
  b.style.left = Math.max(8, Math.min(at.x, innerWidth - b.offsetWidth - 8)) + 'px';
  const below = at.y + at.h + 6, h = b.offsetHeight;
  // (once it is above the line it stays there while it is open)
  if (o.up === undefined) o.up = below + h > innerHeight - 8 && at.y - h - 6 > 0;
  b.style.top = (o.up ? at.y - h - 6 : below) + 'px';
}
function markList() {
  const b = listBox();
  b.querySelectorAll('.tl-row').forEach((r, i) => {
    r.classList.toggle('active', i === LIST.active);
    r.setAttribute('aria-selected', String(i === LIST.active));
    if (i === LIST.active) r.scrollIntoView({ block: 'nearest' });
  });
  if (LIST.o && LIST.o.mark) LIST.o.mark(LIST.rows[LIST.active], b);      // (what it would do, in the foot)
}
function closeList() {
  if (!LIST.open) return;
  const o = LIST.o;
  LIST.open = false; LIST.o = null; LIST.rows = [];
  listBox().hidden = true;
  if (o && o.closed) o.closed();
}
addEventListener('scroll', () => { if (LIST.open) placeList(); }, { passive: true });
addEventListener('resize', () => { if (LIST.open) placeList(); });
document.addEventListener('mousedown', (e) => { if (LIST.open && !(e.target.closest && e.target.closest('#typelist'))) endSlash(); }, true);
addEventListener('keydown', (e) => {
  if (!LIST.open || e.isComposing) return;
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  const n = LIST.rows.length;
  if (LIST.o.key && LIST.o.key(e) === true) { stop(); return; }
  if (!LIST.open) return;
  if (e.ctrlKey || e.altKey || e.metaKey) { if (!/^(Control|Alt|Meta|AltGraph)$/.test(e.key) && !e.getModifierState('AltGraph')) endSlash(); return; }
  if (e.key === 'Escape') { stop(); endSlash(); }
  else if (n && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { stop(); LIST.active = (LIST.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; markList(); }
  else if (n && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) { stop(); LIST.o.pick(LIST.rows[LIST.active], e); }
  else if (/^(ArrowLeft|ArrowRight|Home|End|PageUp|PageDown|Enter|Tab)$/.test(e.key)) endSlash();
}, true);

// ------------------------------------------------------------- the "/" list

const paint = (name, r) => { if (window.CSS && CSS.highlights) { if (r) CSS.highlights.set(name, new Highlight(r)); else CSS.highlights.delete(name); } };
function endSlash() { closeList(); paint('typed-mark', null); }
// The entries for what is typed: "/the" or "/theorem IND-CPA security".
function slashRows(line, inside, item) {
  const typed = line.slice(1), m = /^(\S*)(?:\s+([^]*))?$/.exec(typed);
  const word = m[1].toLowerCase(), all = typed.toLowerCase().trimEnd(), named = m[2] !== undefined;
  if (named && !word) return [];
  const rows = [];
  for (const it of TYPING.slash) {
    if ((inside && !it.inside) || (item && !it.item)) continue;
    if (it.when && !it.when()) continue;
    const names = [it.label, ...(it.words || [])].map((w) => w.toLowerCase());
    const whole = names.some((n) => n.startsWith(all)), first = names.some((n) => n.split(' ')[0].startsWith(word));
    if (named ? !(whole || (first && it.named)) : !(first || whole)) continue;
    const name = named && !whole ? m[2].trim() : '';
    rows.push({ it, name, rank: names.includes(word) ? 0 : names[0].startsWith(word) ? 1 : 2,
      label: name ? `${it.label}: ${name.replace(/\uFFFC/g, '…')}` : it.label, hint: name ? '' : it.hint });
  }
  return rows.sort((a, b) => a.rank - b.rank);
}
function drawSlash() {
  const run = typedLine(200, true);
  if (!run || run.line[0] !== '/' || quietDoc()) { endSlash(); return; }
  if (!LIST.open || LIST.o.id !== 'slash') TYPING.inside = openEnvs().some((e) => e === 'proof' || (DOC.theorems || {})[e]);
  const rows = slashRows(run.line, TYPING.inside, run.item);
  if (!rows.length) { endSlash(); return; }
  const was = LIST.open && LIST.rows[LIST.active], keep = was ? rows.findIndex((r) => r.it === was.it) : 0;
  const mark = runRange(run, run.from, run.from + 1), up = LIST.open ? LIST.o.up : undefined;
  paint('typed-mark', runRange(run, run.from, run.text.length));
  openList({ id: 'slash', up, rows, active: run.line.length > 2 && keep > 0 && rows[0].rank < rows[keep].rank ? 0 : Math.max(0, keep),
    at: () => { if (!mark.startContainer.isConnected) return null; const r = mark.getBoundingClientRect(); return { x: r.left, y: r.top, h: r.height }; },
    mark(row, box) {
      const foot = row && row.it.foot ? row.it.foot(row) : null, old = box.querySelector('.tl-own');
      if (old && old !== foot) old.remove();
      if (foot && foot !== old) { foot.classList.add('tl-own'); box.append(foot); }
      if (foot !== old) placeList();
    },
    key: (e) => { const row = LIST.rows[LIST.active]; return !!row && !!row.it.key && row.it.key(e, row) === true; },
    pick: pickSlash });
}
function pickSlash(row) {
  const run = typedLine(200, true);
  endSlash();
  if (!run) return;
  // an entry may ask something first, and then goes on itself
  if (row.it.first && row.it.first(row, run)) return;
  const at = run.line.search(/\s/), name = row.name && at > 0 ? lineSource(run, at) : '';
  fire(() => { clearLine(run); return row.it.run(name); });
}
doc.addEventListener('input', (e) => {
  if (LIST.open && LIST.o.id === 'slash') { drawSlash(); return; }
  if (e.data !== '/' && !/^delete/.test(e.inputType || '')) return;
  const t = getSelection().focusNode;
  if (t && t.nodeType === 3 && t.data.trimStart()[0] === '/' && !holeAt(t)) drawSlash();
});
document.addEventListener('selectionchange', () => {
  if (!LIST.open || LIST.o.id !== 'slash') return;
  const t = getSelection().focusNode;
  if (!t || t.nodeType !== 3 || !t.isConnected || !doc.contains(t)) endSlash();
});

const headingEntry = (level) => (name) => {
  if (!makeHeading(level, name)) return false;
  const seg = name && caretSeg();
  if (seg && seg.kind === 'heading') underHeading(seg);     // its title is written: on to the text
};
addSlash({ id: 'section', label: 'Section', words: ['heading'], hint: '#', named: true, run: headingEntry('section') });
addSlash({ id: 'subsection', label: 'Subsection', words: ['heading'], hint: '##', named: true, run: headingEntry('subsection') });
addSlash({ id: 'subsubsection', label: 'Subsubsection', words: ['heading'], hint: '###', named: true, run: headingEntry('subsubsection') });
for (const [env, name] of Object.entries(USUAL)) addSlash({ id: env, label: name, words: ['statement'], hint: name + '.', named: true, inside: env === 'claim', run: (n) => makeStatement(env, n) });
addSlash({ id: 'proof', label: 'Proof', hint: 'Proof.', named: true, run: (n) => makeStatement('proof', n) }, 'definition');
addSlash({ id: 'case', label: 'Case', inside: true, named: true, when: () => openEnvs().length > 0, run: (n) => {
  const seg = caretSeg(), segs = FILES[seg.file].segs, src = segs.slice(0, segs.indexOf(seg) + 1).map((s) => segSource(s)).join(''), from = src.lastIndexOf('\\begin{proof}');
  const k = (src.slice(from < 0 ? 0 : from).match(/\\emph\{Case \d+/g) || []).length + 1;
  return putBlock(`\\emph{Case ${k}${n ? ': ' + n : ''}.} ${PLACEHOLDER}`);
} });
addSlash({ id: 'equation', label: 'Equation', words: ['displayed', 'formula', 'maths'], hint: '$$', inside: true, item: true, run: () => { insertMath(true); } });
addSlash({ id: 'list', label: 'List', words: ['bulleted list', 'itemize', 'points'], hint: '-', inside: true, run: () => beginEnv('itemize') });
addSlash({ id: 'numbered', label: 'Numbered list', words: ['enumerate', 'list, numbered'], hint: '1.', inside: true, run: () => beginEnv('enumerate') });
addSlash({ id: 'quote', label: 'Quotation', words: ['quote'], run: () => beginEnv('quote') });
addSlash({ id: 'figure', label: 'Figure from an image', words: ['image', 'picture'], run: () => { const s = caretSeg(); pickImages(s); } });
addSlash({ id: 'cite', label: 'Citation', words: ['cite', 'reference'], hint: '[@', inside: true, item: true, run: () => { citePalette(); } });
addSlash({ id: 'ref', label: 'Reference', words: ['refer', 'cref', 'label'], hint: '\\cref{', inside: true, item: true, run: () => { refPalette(); } });
addSlash({ id: 'todo', label: 'Something to do later', words: ['todo', 'hole', 'later'], hint: 'TODO:', named: true, inside: true, item: true, run: (n) => {
  const h = holeOf('% TODO: ' + n);
  selRange().insertNode(h);
  caretTo(h.firstChild, h.firstChild.data.length);
} });
// (the statements a paper names itself, when it is read)
document.addEventListener('paper-drawn', () => {
  for (const [env, t] of Object.entries((typeof DOC !== 'undefined' && DOC && DOC.theorems) || {})) {
    if (USUAL[env] || /\*$/.test(env) || TYPING.slash.some((x) => x.id === env)) continue;
    const name = t.name || upFirst(env);
    if (/[\\{}$]/.test(name)) continue;
    addSlash({ id: env, label: name, words: [env, 'statement'], hint: name + '.', named: true, inside: true, when: () => !!(DOC.theorems || {})[env], run: (n) => makeStatement(env, n) }, 'case');
  }
});
