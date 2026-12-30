// Alt+Enter: what can be done with the block at the cursor.  It turns into a
// theorem, a lemma … or main text, its proof goes to the appendix, its number
// comes and goes, it is deleted.  Alt+Shift+Up and Down move it whole.
//
// A change is planned on the text of the files (papertext.js) as a list of
// edits, so the menu can say what it does before it is done, and applied in one
// step of undo (applyEdits).
'use strict';

// ------------------------------------------------------------ one step of undo

// edits: [{ file, from, to, text }], offsets in the texts as they are now.
// at: where the cursor goes, { file, off } in those texts, or { file, off, now: true } in the new ones.
// (a .bib and the like, kept apart from the paper, may be among them)
function applyEdits(edits, at) {
  const by = {};
  for (const e of edits) (by[e.file] = by[e.file] || []).push(e);
  const beside = Object.keys(by).filter((n) => !FILES[n] && SRC.extra[n]);
  snapshot(beside);
  // (with the focus in a panel the step has no cursor: its undo goes back to at)
  const step = HISTORY.undo[HISTORY.undo.length - 1];
  if (at && !at.now && !SNAP_HOLD && step && !step.caret && !step.place && FILES[at.file]) Object.defineProperty(step, 'place', { value: { file: at.file, off: at.off } });
  for (const n of beside) SRC.extra[n].text = PTEXT.splice(SRC.extra[n].text, by[n]);
  structural(() => {
    for (const [name, list] of Object.entries(by)) {
      const f = FILES[name];
      if (!f) continue;
      f.segs = [{ kind: 'hidden', file: name, src: PTEXT.splice(f.segs ? f.segs.map((s) => (s.removed ? '' : s.src)).join('') : f.text, list) }];
    }
  }, false);
  refreshSidebar();
  if (at && FILES[at.file]) caretAtSource(at.file, at.now ? at.off : PTEXT.moved(by[at.file] || [], at.off));
  markEditedSoon();
}

// ------------------------------------------------- what stands at the cursor

// { file, text, m, all, off, seg, type, … }: type is statement, proof, heading,
// para, or the kind of the block.  The page's texts are up to date after it.
function blockAtCursor() {
  const s = getSelection();
  if (s.rangeCount && spansEditables(s.getRangeAt(0))) s.collapseToStart();
  if (caretSeg() && caretSeg().edit && caretSeg().edit.querySelector && caretSeg().edit.querySelector('.chip.parbreak')) redrawBlocks(false);
  commit();
  const seg = caretSeg();
  if (!seg || !FILES[seg.file] || !FILES[seg.file].segs.includes(seg)) return null;
  const off = paperCaretOffset(seg);
  return whatIsAt(seg.file, off === null ? segStart(seg) : off, seg);
}
function segStart(seg) {
  let at = 0;
  for (const s of FILES[seg.file].segs) { if (s === seg) break; if (!s.removed) at += segSource(s, []).length; }
  return at;
}
const isStatement = (env) => !!(DOC.theorems || {})[env];
function whatIsAt(file, off, seg) {
  const text = FILES[file].text, m = PTEXT.mask(text), all = PTEXT.envs(m);
  const b = { file, text, m, all, off, seg };
  if (seg.kind === 'heading') return Object.assign(b, { type: 'heading', from: segStart(seg) });
  if (seg.kind !== 'para' && seg.kind !== 'quote') return Object.assign(b, { type: seg.kind });
  // (the innermost one; the offsets of its marks count as in it)
  const e = all.filter((x) => (isStatement(x.env) || x.env === 'proof') && x.from <= off && off <= x.to).pop();
  if (!e) {
    const from = segStart(seg), src = segSource(seg, []);
    return Object.assign(b, { type: 'para', from: from + /^\s*/.exec(src)[0].length, to: from + src.trimEnd().length });
  }
  if (e.env === 'proof') return Object.assign(b, { type: 'proof', e, owner: ownerOf(b, e) });
  return Object.assign(b, { type: 'statement', e, name: PTEXT.nameOf(text, m, e), label: PTEXT.ownLabel(m, e, all), proof: proofOf(b, e) });
}
// the proof that follows a statement directly, or says whose it is
function proofOf(b, e) {
  const at = PTEXT.skip(b.m, e.to), next = b.all.find((x) => x.from === at && x.env === 'proof');
  if (next && !namesAnother(b, next, e)) return next;
  const label = PTEXT.ownLabel(b.m, e, b.all);
  return (label && b.all.find((x) => x.env === 'proof' && x.from > e.to && proofNames(b, x) === label.key)) || null;
}
function proofNames(b, p) {
  const n = PTEXT.nameOf(b.text, b.m, p);
  return n ? (/\\[A-Za-z]*ref\*?\s*\{([^{},]*)\}/.exec(n.text) || [])[1] || '' : '';
}
function namesAnother(b, p, e) {
  const k = proofNames(b, p), own = k && PTEXT.ownLabel(b.m, e, b.all);
  return !!k && !(own && own.key === k);
}
function ownerOf(b, p) {
  const st = b.all.filter((x) => isStatement(x.env) && x.to <= p.from), key = proofNames(b, p);
  if (key) return st.find((x) => (PTEXT.ownLabel(b.m, x, b.all) || {}).key === key) || null;
  const last = st.pop();
  return last && !b.m.slice(last.to, p.from).includes('\\begin{proof}') && !/\\(?:sub)*section\b/.test(b.m.slice(last.to, p.from)) ? last : null;
}

// ------------------------------------------------------------------ turn into

const TURN = [['theorem', 'T'], ['lemma', 'L'], ['proposition', 'P'], ['corollary', 'C'], ['definition', 'D'], ['remark', 'R']];
const ABBR = { theorem: 'Thm.', lemma: 'Lem.', proposition: 'Prop.', corollary: 'Cor.', definition: 'Def.', remark: 'Rem.', claim: 'Clm.', example: 'Ex.' };
const plainEnv = (env) => env.replace(/\*$/, '');
const nameOfEnv = (env) => statements().get(env) || statements().get(plainEnv(env)) || upFirst(plainEnv(env));
// The environment the paper has for a kind: its own name for it (thm, lem), or the usual one.
function envFor(kind) {
  const all = DOC.theorems || {};
  if (all[kind]) return kind;
  return Object.keys(all).find((k) => !k.endsWith('*') && (all[k].name || '').toLowerCase() === kind) || kind;
}
// The label a statement gets when it is another kind: lem:x is thm:x where the
// paper names its lemmas so; anything else stays.
function labelAs(key, was, now) {
  const at = key.indexOf(':');
  if (at < 0) return key;
  const head = key.slice(0, at), heads = {};
  for (const l of countNow(paperTexts()).list) if (l.key.includes(':') && l.key !== key) {
    const h = heads[plainEnv(l.env)] = heads[plainEnv(l.env)] || {}, p = l.key.split(':')[0];
    h[p] = (h[p] || 0) + 1;
  }
  const usual = (env) => { const h = heads[plainEnv(env)]; return h && Object.keys(h).sort((a, b) => h[b] - h[a])[0]; };
  const kind = (env) => nameOfEnv(env).toLowerCase();
  const own = usual(was) || LABEL_PREFIX[kind(was)];
  if (head !== own && head !== LABEL_PREFIX[kind(was)]) return key;
  const to = usual(now) || LABEL_PREFIX[kind(now)];
  if (!to || to === head) return key;
  const taken = labelKeys(), base = to + key.slice(at);
  let free = base;
  for (let k = 2; taken.has(free); k++) free = base + '-' + k;
  return free;
}
// a label's new name wherever it stands (not in comments and verbatim parts)
function labelEdits(from, to) {
  const out = [];
  for (const [file, f] of Object.entries(FILES)) for (const p of PTEXT.labelPlaces(f.text || '', from)) if (!p.off) out.push({ file, from: p.from, to: p.to, text: to, def: p.def });
  return out;
}
// "Lemma~\ref{x}" is "Theorem~\ref{x}" after; what is said in the plural is left and counted
function wordEdits(key, was, now) {
  const a = nameOfEnv(was), z = nameOfEnv(now), out = [];
  let left = 0;
  if (a === z) return { edits: out, left };
  const pairs = [[a, z], [a.toLowerCase(), z.toLowerCase()], [a.toUpperCase(), z.toUpperCase()]];
  const x = ABBR[a.toLowerCase()], y = ABBR[z.toLowerCase()];
  if (x) pairs.push([x, y || z], [x.toLowerCase(), (y || z).toLowerCase()]);
  for (const [file, f] of Object.entries(FILES)) {
    const text = f.text || '', m = PTEXT.mask(text);
    for (const p of PTEXT.labelPlaces(text, key, m)) {
      if (p.def || p.off || !/^\\(?:ref|hyperref)\b/.test(text.slice(p.cmd))) continue;
      const before = m.slice(Math.max(0, p.cmd - 60), p.cmd);
      const w = /([A-Za-z]+\.?)(?:~|\\ |\\,|\s)*\(?$/.exec(before);
      const pair = w && pairs.find(([o]) => o === w[1]);
      if (pair) { const at = p.cmd - before.length + w.index; out.push({ file, from: at, to: at + w[1].length, text: pair[1] }); }
      else if (new RegExp('\\b' + escRe(a) + 's\\b', 'i').test(before)) left++;
    }
  }
  return { edits: out, left };
}
// the lines the preamble needs for an environment
function defineEdits(env, star = false) {
  const need = !star && defineStatement(env);
  if (!star && !need) return [];
  const texts = paperTexts(), files = [DOC.main, ...Object.keys(texts).filter((n) => n !== DOC.main)];
  let line = star ? starLine(env) : need[0], after = star ? new RegExp('\\\\(?:sp)?newtheorem\\s*\\{' + escRe(env) + '\\}') : need[1];
  for (const re of [after, /\\(?:sp)?newtheorem|\\declaretheorem/]) for (const file of files) {
    const m = PTEXT.mask(texts[file]);
    const all = [...m.matchAll(new RegExp('^[^\\n]*(?:' + re.source + ')[^\\n]*$', 'gm'))];
    if (!all.length) continue;
    const x = all[all.length - 1];
    return [{ file, from: x.index + x[0].length, to: x.index + x[0].length, text: '\n' + line, line }];
  }
  const at = PTEXT.mask(texts[DOC.main]).indexOf('\\begin{document}');
  if (at < 0) return [];
  if (/\\newtheorem\*/.test(line) && !paperLoads('amsthm') && !paperLoads('ntheorem') && !/^(?:amsart|acmart|iacr\w*|lipics.*)$/.test(paperClass())) line = '\\usepackage{amsthm}\n' + line;
  return [{ file: DOC.main, from: at, to: at, text: line + '\n\n', line }];
}
const starLine = (env) => (/^(?:llncs|svjour3?)$/.test(paperClass())
  ? `\\spnewtheorem*{${env}*}{${nameOfEnv(env)}}{\\bfseries}{\\itshape}` : `\\newtheorem*{${env}*}{${nameOfEnv(env)}}`);
const starDefined = (env) => isStatement(env + '*') || new RegExp('\\\\(?:sp)?newtheorem\\*\\s*\\{' + escRe(env) + '\\*\\}').test(paperText());

const refsTo = (key) => (key ? Object.values(FILES).reduce((n, f) => n + PTEXT.labelPlaces(f.text || '', key).filter((p) => !p.def && !p.off).length, 0) : 0);
const times = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// The plan of a change: { edits, at, said, ask, no, th }
function planTurn(b, env) {
  const at = { file: b.file, off: b.off };
  if (b.type === 'para') {
    // beside an \else or a \fi: only the words of this version
    const part = versionPart(b);
    if (part) { if (part.from >= part.to) return { no: 'Put the cursor in the words of one version' }; b = { ...b, from: part.from, to: part.to }; }
    const src = b.text.slice(b.from, b.to);
    if (!src || brokenBalance('', src)) return { no: 'This paragraph starts or ends something: put the cursor in it, or select it in the LaTeX view' };
    const inside = b.all.find((e) => e.from < b.from && e.to > b.to && e.env !== 'document');
    if (inside) return { no: `Not inside ${inside.env === 'abstract' ? 'the abstract' : inside.env}` };
    return { edits: [{ file: b.file, from: b.from, to: b.from, text: `\\begin{${env}}\n`, after: false }, { file: b.file, from: b.to, to: b.to, text: `\n\\end{${env}}`, after: true }, ...defineEdits(env)], at, env };
  }
  const e = b.e, was = e.env;
  const put = (from, len) => ({ file: b.file, from: b.text.indexOf(was, from), to: b.text.indexOf(was, from) + len, text: env });
  const edits = [put(e.from + 6, was.length), put(e.close + 4, was.length), ...defineEdits(env)];
  const key = b.label && b.label.key, next = key ? labelAs(key, was, env) : key;
  let left = 0;
  if (key) {
    const w = wordEdits(key, was, env);
    edits.push(...w.edits); left = w.left;
    if (next !== key) edits.push(...labelEdits(key, next));
  }
  return { edits, at, env, key, next, left };
}
function planText(b) {
  const e = b.e, key = b.label && b.label.key, n = refsTo(key), edits = [];
  let to = b.name ? b.name.to : e.open;
  // \begin{lemma}[Name]\label{x}: the name stays as bold words, the label only while something refers to it
  const lab = b.label;
  if (lab && PTEXT.skip(b.m, to) === lab.from) { if (!n) to = lab.to; }
  else if (lab && !n) edits.push({ file: b.file, from: lab.from, to: lab.to, text: '' });
  const name = b.name && b.name.text.replace(/^\{([^]*)\}$/, '$1').trim();
  const start = to + /^\s*/.exec(b.m.slice(to, e.close))[0].length;
  const comment = b.text.slice(to, start).trim();       // (a comment after \begin{…} stays)
  // (a displayed formula that the text ran into stays in its paragraph)
  const SHOWN = '(?:equation|align|gather|multline|flalign|alignat|eqnarray|displaymath)\\*?\\}';
  const into = (t) => new RegExp('^\\s*(?:\\\\\\[|\\$\\$|\\\\begin\\{' + SHOWN + ')').test(t), outOf = (t) => new RegExp('(?:\\\\\\]|\\$\\$|\\\\end\\{' + SHOWN + ')\\s*$').test(t);
  const gap = (t) => (into(t) ? (/^[ \t]*\n/.test(t) ? '' : '\n') : /^[ \t]*\n[ \t]*\n|^\s*\\end\{/.test(t) || !t.trim() ? '' : t.startsWith('\n') ? '\n' : '\n\n');
  const lead = b.m.slice(0, e.from), before = !lead.trim() || /\n[ \t]*\n[ \t]*$/.test(lead) || (outOf(lead) && /\n[ \t]*$/.test(lead)) ? '' : /\n[ \t]*$/.test(lead) ? '\n' : '\n\n';
  edits.push({ file: b.file, from: e.from, to: comment ? to : start, text: before + (name ? `\\textbf{${name}.} ` : '') });
  let close = e.close;
  while (/\s/.test(b.text[close - 1]) && close > start) close--;
  const stop = b.m.slice(b.text.lastIndexOf('\n', close - 1) + 1, close) !== b.text.slice(b.text.lastIndexOf('\n', close - 1) + 1, close);   // it ends in a comment
  edits.push({ file: b.file, from: close, to: e.to, text: (stop ? '\n' : '') + gap(b.text.slice(e.to)) });
  return { edits, at: { file: b.file, off: Math.max(b.off, start) }, text: true, ask: n ? `${times(n, 'place refers', 'places refer')} to it (${key}) and will show the number of the section instead.` : '' };
}
// the number of a statement or a heading, on or off
function planNumber(b) {
  const at = { file: b.file, off: b.off };
  if (b.type === 'heading') {
    const src = b.text.slice(b.from), x = /^(\s*\\(?:chapter|(?:sub)*section|paragraph))(\*?)/.exec(src);
    if (!x) return null;
    const keys = [...segSource(b.seg, []).matchAll(/\\label\s*\{([^{}]*)\}/g)].map((k) => k[1].trim());
    const n = x[2] ? 0 : keys.reduce((k, y) => k + refsTo(y), 0);
    return { on: !!x[2], no: n ? `${times(n, 'place refers', 'places refer')} to it, so it keeps its number` : '', at,
      edits: [{ file: b.file, from: b.from + x[1].length, to: b.from + x[0].length, text: x[2] ? '' : '*' }] };
  }
  const was = b.e.env, star = was.endsWith('*'), env = star ? was.slice(0, -1) : was + '*', key = b.label && b.label.key, n = star ? 0 : refsTo(key);
  const th = (DOC.theorems || {})[was];
  if (!star && th && !th.counter) return null;           // a kind that never has a number
  const put = (from) => ({ file: b.file, from: b.text.indexOf(was, from), to: b.text.indexOf(was, from) + was.length, text: env });
  return { on: star, no: n ? `${times(n, 'place refers', 'places refer')} to it, so it keeps its number` : '', at, env,
    edits: [put(b.e.from + 6), put(b.e.close + 4), ...(star ? defineEdits(env) : starDefined(was) ? [] : defineEdits(was, true))] };
}

// ------------------------------------------------------ proof to the appendix

function appendixPlace() {
  const texts = paperTexts(), END = /\\(?:bibliography(?:style)?|printbibliography|begin\{thebibliography\}|end\{document\}|backmatter)(?![A-Za-z])/;
  const last = (file, to) => { let k = to; while (k > 0 && /\s/.test(texts[file][k - 1])) k--; return { file, off: k }; };
  const names = [DOC.main, ...Object.keys(texts).filter((n) => n !== DOC.main)];
  for (const file of names) {
    const m = PTEXT.mask(texts[file]), e = PTEXT.envs(m).filter((x) => x.env === 'appendices').pop();
    if (e) return last(file, e.close);
    const a = /\\appendix(?![A-Za-z])/.exec(m);
    if (!a || (file === DOC.main && a.index < m.indexOf('\\begin{document}'))) continue;
    const rest = END.exec(m.slice(a.index));
    return { ...last(file, rest ? a.index + rest.index : texts[file].length), start: a.index };
  }
  const end = PTEXT.mask(texts[DOC.main]).lastIndexOf('\\end{document}');
  return end < 0 ? null : { ...last(DOC.main, end), fresh: true };
}
// whether the block is read after the \appendix
function inAppendix(b, to) {
  if (to.start === undefined) return false;
  if (to.file === b.file) return b.off > to.start;
  const at = ORDER.findIndex((s) => s.file === to.file && !s.removed && /\\appendix(?![A-Za-z])/.test(PTEXT.mask(segSource(s, []))));
  return at >= 0 && ORDER.indexOf(b.seg) > at;
}
// The \if… that are open at a place, from the outside in: { t: '\\iffull', alt:
// after its \else }.  Also those round the \input that reads the file.
function ifsAt(file, off, seen = []) {
  const m = PTEXT.mask(paperTexts()[file] || '').replace(/\\newif\s*\\if[A-Za-z@]+/g, (x) => ' '.repeat(x.length)), open = [];
  const from = file === DOC.main ? Math.max(0, m.indexOf('\\begin{document}')) : 0;
  for (const x of m.slice(from, off).matchAll(COND_TOKEN)) {
    if (x[0] === '\\fi') open.pop();
    else if (x[0] === '\\else') { if (open.length) open[open.length - 1].alt = true; } else open.push({ t: x[0], alt: false });
  }
  if (file === DOC.main || seen.includes(file)) return open;
  for (const n of Object.keys(FILES)) {
    if (n === file || seen.includes(n)) continue;
    for (const x of PTEXT.mask(FILES[n].text || '').matchAll(/\\(?:input|include|subfile)\s*\{([^{}]*)\}/g)) if (resolveInput(x[1].trim()) === file) return [...ifsAt(n, x.index, [...seen, file]), ...open];
  }
  return open;
}
const isSwitch = (t) => Object.values(FILES).some((f) => new RegExp('\\\\newif\\s*\\' + t + '(?![A-Za-z@])').test(PTEXT.mask(f.text || '')));
const versionOf = (ifs) => ifs.map((x) => `${x.alt ? 'without' : 'with'} ${x.t}`).join(', ');

// A figure or table goes to the end of the appendix; the references to it stay right.
function planFloat(b) {
  if (b.type !== 'figure' && b.type !== 'table') return null;
  const to = appendixPlace(), it = `This ${b.type}`;
  if (!to) return null;
  if (inAppendix(b, to)) return { no: `${it} is in the appendix` };
  let from = segStart(b.seg);
  const end = from + b.text.slice(from, from + segSource(b.seg, []).length).trimEnd().length;
  // (the comment right above it is about it)
  for (let m; (m = /(?:^|\n)([ \t]*%[^\n]*\n)$/.exec(b.text.slice(0, from)));) from -= m[1].length;
  const src = b.text.slice(from, end);
  // (moved out of an \iffull it would be in every version)
  if (condTokens(b.text.slice(0, from)).lone.length) return { no: `${it} is between an \\if… and its \\fi, so it stays` };
  // of the blank lines round it one stays, where there was one
  const before = b.text.slice(0, from), after = b.text.slice(end), blank = /\n[ \t]*\n\s*$/.test(before);
  let cut = !blank && /^[ \t]*\n[ \t]*\n/.test(after) ? [from - /\s*$/.exec(before)[0].length, end] : [from, end + /^\s*/.exec(after)[0].length];
  const key = to.fresh && newLabel(`app:${b.type}s`), n = [...b.m.slice(from, end).matchAll(/\\label\s*\{([^{}]*)\}/g)].reduce((k, x) => k + refsTo(x[1].trim()), 0);
  const put = `${to.fresh ? `\n\n\\appendix\n\n\\section{Further ${b.type}s}\\label{${key}}` : ''}\n\n${src}${/^[ \t]*\n/.test(FILES[to.file].text.slice(to.off)) ? '' : '\n'}`;
  // (the last thing before the place it goes to)
  const last = to.file === b.file && to.off === end;
  if (last) cut = [from - /\s*$/.exec(before)[0].length, end];
  return {
    edits: last ? [{ file: b.file, from: cut[0], to: end, text: put }] : [{ file: b.file, from: cut[0], to: cut[1], text: '' }, { file: to.file, from: to.off, to: to.off, after: true, text: put }],
    mine: key ? [key] : [], fresh: !!to.fresh, at: { file: b.file, off: cut[0] },
    ask: '', says: n ? `${times(n, 'reference')} to it will follow.` : 'Nothing in the text refers to it.',
    done: `The ${b.type} is in the appendix${to.fresh ? ', which is new' : ''}. Ctrl+Z brings it back`,
  };
}
function newLabel(base) {
  const taken = labelKeys();
  let key = base;
  for (let k = 2; taken.has(key); k++) key = base + '-' + k;
  return key;
}
function planAppendix(b) {
  const p = b.type === 'proof' ? b.e : b.proof, e = b.type === 'proof' ? b.owner : b.e;
  if (!p) return null;
  const to = appendixPlace();
  if (!to) return null;
  if (to.file === b.file && to.start !== undefined && p.from > to.start) return { no: 'This proof is in the appendix' };
  // Out of an \iffull it takes the \iffull along: it is printed in the versions that had it.
  const ifs = ifsAt(b.file, p.from), there = ifsAt(to.file, to.off), same = (x, y) => y && x.t === y.t && x.alt === y.alt;
  let k = 0;
  while (k < ifs.length && same(ifs[k], there[k])) k++;
  const round = ifs.slice(k), only = there.slice(k);
  if (condTokens(b.text.slice(p.from, p.to)).lone.length) return { no: 'This proof begins in one version and ends in another, so it stays' };
  if (round.some((x) => !isSwitch(x.t))) return { no: 'This proof is between an \\if… and its \\fi, so it stays' };
  const says = [round.length && `Like here, it is printed there only in the version ${versionOf(round)}.`, only.length && `The appendix is only in the version ${versionOf(only)}: in the others the proof is missing.`].filter(Boolean).join(' ');
  const edits = [], mine = [];
  let title = 'Omitted proof', slug = 'proof';
  const env = e && e.env, own = e && PTEXT.ownLabel(b.m, e, b.all), name = e && PTEXT.nameOf(b.text, b.m, e);
  if (e && (own || !env.endsWith('*'))) {
    let key = own && own.key;
    if (!key) {
      const head = LABEL_PREFIX[nameOfEnv(env).toLowerCase()] || plainEnv(env);
      key = newLabel(head + ':' + slugify(plainOfLatex(name ? name.text : b.text.slice(e.open, e.close)).split(/\s+/).slice(0, 4).join(' ')));
      const at = name ? name.to : e.open;
      edits.push({ file: b.file, from: at, to: at, text: `\\label{${key}}`, after: true });
      mine.push(key);
    }
    title = `Proof of ${nameOfEnv(env)}~\\ref{${key}}`;
    slug = 'proof-' + key.replace(/^[A-Za-z]+:/, '');
  } else if (e) title = `Proof of the ${nameOfEnv(env).toLowerCase()}${name ? ' (' + name.text + ')' : ''}`;
  else { const n = PTEXT.nameOf(b.text, b.m, p); if (n) title = n.text; }
  const key = newLabel('app:' + slug);
  mine.push(key);
  const said = !DOC.cref || DOC.cref.loaded !== false ? `\\cref{${key}}` : `Appendix~\\ref{${key}}`;
  const before = b.text.slice(0, p.from), after = b.text.slice(p.to);
  edits.push({ file: b.file, from: p.from, to: p.to,
    text: (/\n[ \t]*\n[ \t]*$/.test(before) ? '' : /\n[ \t]*$/.test(before) ? '\n' : '\n\n') + `The proof is in ${said}.` + (/^[ \t]*(\n[ \t]*\n|\n?$)/.test(after) ? '' : /^[ \t]*\n/.test(after) ? '\n' : '\n\n') });
  edits.push({ file: to.file, from: to.off, to: to.off, after: true,
    text: `${to.fresh ? '\n\n\\appendix' : ''}\n\n${round.map((x) => x.t + (x.alt ? '\\else' : '') + '\n').join('')}\\section{${title}}\\label{${key}}\n\n${b.text.slice(p.from, p.to)}${'\n\\fi'.repeat(round.length)}${/^[ \t]*\n/.test(FILES[to.file].text.slice(to.off)) ? '' : '\n'}` });
  return { edits, mine, key, fresh: !!to.fresh, at: { file: b.file, off: b.type === 'proof' ? p.to : b.off }, says: says && 'Leaves “The proof is in Appendix …” here. ' + says,
    done: `The proof is in the appendix${to.fresh ? ', which is new' : ''}. ${says ? says + ' ' : ''}Ctrl+Z brings it back` };
}

// --------------------------------------------------------------------- delete

function planDelete(b) {
  if (b.type !== 'statement' && b.type !== 'proof') return null;
  const direct = b.proof && b.proof.from === PTEXT.skip(b.m, b.e.to) ? b.proof : null, from = b.e.from;
  let to = (direct || b.e).to;
  const keys = [...b.m.slice(from, to).matchAll(/\\label\s*\{([^{}]*)\}/g)].map((x) => x[1].trim());
  let n = 0;
  for (const [file, f] of Object.entries(FILES)) for (const k of keys) n += PTEXT.labelPlaces(f.text || '', k).filter((p) => !p.def && !p.off && (file !== b.file || p.from < from || p.from > to)).length;
  while (/\s/.test(b.text[to] || '')) to++;
  return { edits: [{ file: b.file, from, to, text: '' }], proof: !!direct, at: { file: b.file, off: from },
    ask: n ? `${times(n, 'reference')} to it will have no number, in the PDF ??. Undo brings it back.` : '' };
}

// -------------------------------------------------------- what a plan changes

// In words, for the foot of the menu: how many places read differently, and
// which other statements get another number.
function whatChanges(b, plan) {
  if (plan.no) return [plan.no];
  const out = [], texts = paperTexts(), by = {};
  if (plan.text) return [plan.ask || 'The words stay' + (b.name ? ', with its name in bold' : '') + '.'];
  for (const e of plan.edits) (by[e.file] = by[e.file] || []).push(e);
  for (const [n, list] of Object.entries(by)) texts[n] = PTEXT.splice(texts[n], list);
  const th = { ...(DOC.theorems || {}) }, base = plan.env && plainEnv(plan.env);
  if (plan.env && !th[plan.env]) th[plan.env] = plan.env.endsWith('*') ? { name: nameOfEnv(base), counter: null } : theoremLike(plan);
  const was = countNow(paperTexts()), now = countNow(texts, th);
  const shown = numbersIn(was), aux = LIVE.orig || {};
  // the page's own number where the count is not the paper's (IEEE's I, II)
  const right = (row) => row.v && (!row.key || !aux[row.key] || String((shown[row.key] || aux[row.key]).v) === row.v);
  if (plan.key) {
    const row = now.list.find((x) => x.key === plan.next), n = refsTo(plan.key);
    if (plan.next !== plan.key) out.push(`${plan.key} becomes ${plan.next}.`);
    if (n) out.push(`${times(n, 'reference')} will read ${nameOfEnv((row && row.type) || plan.env)}${row && right(was.list.find((x) => x.key === plan.key) || row) ? ' ' + row.v : ''}.`);
    if (plan.left) out.push(`${times(plan.left, 'place')} says “${nameOfEnv(b.e.env)}s” in words: look there.`);
  }
  if (was.list.length === now.list.length) {
    const other = was.list.map((x, i) => [x, now.list[i]]).filter(([x, y]) => x.v && y.v && x.v !== y.v && (!plan.key || x.key !== plan.key) && x.env === y.env && right(x));
    for (const [x, y] of other.slice(0, 2)) { const n = was.refs[x.key] || 0; out.push(`${nameOfEnv(x.env)} ${x.v} becomes ${nameOfEnv(y.env)} ${y.v}${n ? ` (${times(n, 'reference')})` : ''}.`); }
    if (other.length > 2) out.push(`${times(other.length - 2, 'other', 'others')} too.`);
  }
  const line = plan.edits.find((e) => e.line);
  if (line) out.push(`Adds ${line.line.split('\n').pop()} to ${line.file.replace(/^.*\//, '')}.`);
  return out;
}
const theoremLike = (plan) => { const l = plan.edits.find((e) => e.line); return { name: nameOfEnv(plan.env), counter: l && /\[theorem\]/.test(l.line) ? 'theorem' : plan.env, ...uprightAfter(l ? FILES[l.file].text.slice(0, l.from) : '') }; };

// ------------------------------------------------------------------- the menu

const KIND_SAID = { figure: 'figure', table: 'table', code: 'listing', para: 'paragraph', quote: 'quotation', heading: 'heading', proof: 'proof' };
function titleOf(b) {
  if (b.type !== 'statement') return upFirst(KIND_SAID[b.type] || 'block');
  const row = countNow(paperTexts()).list.find((x) => x.file === b.file && x.from === b.e.from);
  const v = (b.label && labelValue(b.label.key)) || (row && row.v);
  return nameOfEnv(b.e.env) + (v && !b.e.env.endsWith('*') ? ' ' + v : '');
}
function blockMenu() {
  if (LIST.open) { closeList(); return; }
  const b = blockAtCursor();
  if (!b) { toast('Put the cursor in the text first', 'error'); return; }
  if (DIFF_SHOWN) { toast('Leave the changes view first'); return; }
  const rows = [], title = titleOf(b);
  const row = (id, label, hint, make, cls = '') => rows.push({ id, label, hint, make, cls });
  if (b.type === 'statement' || b.type === 'para') {
    const now = b.type === 'statement' ? nameOfEnv(b.e.env) : '', had = new Set([now]);
    for (const [kind, k] of TURN) {
      const env = envFor(kind), name = nameOfEnv(env);
      if (had.has(name)) continue;
      had.add(name);
      row(env, name, k, () => planTurn(b, env));
    }
    // the other kinds of statement this paper uses (a figure or an equation has a number too, and is none)
    const used = new Set(countNow(paperTexts()).list.map((x) => plainEnv(x.env)));
    for (const env of used) if (statements().has(env) && !had.has(nameOfEnv(env)) && rows.length < 9) { had.add(nameOfEnv(env)); row(env, nameOfEnv(env), '', () => planTurn(b, env)); }
    if (b.type === 'statement') row('text', 'Main text', 'M', () => planText(b));
  }
  const second = rows.length;
  const app = (b.type === 'statement' || b.type === 'proof') && planAppendix(b);
  if (app) row('appendix', 'Proof to the appendix', 'A', () => app);
  const float = planFloat(b);
  if (float) row('appendix', 'To the appendix', 'A', () => float);
  const num = (b.type === 'statement' || b.type === 'heading') && planNumber(b);
  if (num) row('number', num.on ? 'Give it a number' : 'No number', 'N', () => num);
  if (b.type in KIND_SAID || b.type === 'statement') for (const [id, dir, key] of [['up', -1, '↑'], ['down', 1, '↓']]) row(id, movesParagraph(b, dir) ? `Paragraph ${id}` : `Move ${id}`, 'Alt+Shift+' + key, null);
  const del = planDelete(b);
  row('delete', del && del.proof ? 'Delete it and its proof' : !del && runsIn(b.seg) ? 'Delete the heading' : 'Delete', 'Del', () => del, 'tl-danger');
  if (second && rows[second]) rows[second].cls += ' tl-rule';

  const segs = FILES[b.file].segs, on = [b.seg.el];
  if (b.e) { let at = 0; for (const s of segs) { const to = at + s.src.length; if (s.el && to > b.e.from && at < b.e.to && s.kind !== 'gap') on.push(s.el); at = to; } }
  const lit = [...new Set(on)].filter(Boolean);
  revealChanged(lit[0].getBoundingClientRect(), b.seg);        // (the cursor may be out of sight)
  lit.forEach((x) => x.classList.add('bm-on'));
  let side = '';
  const run = (r) => { closeList(); runRow(b, r, title); };
  openList({
    id: 'blockmenu', cls: 'blockmenu', rows, foot: ' ', head: second ? `${title} into…` : title,
    place: (box) => {
      const r = lit[0].getBoundingClientRect(), z = lit[lit.length - 1].getBoundingClientRect(), foot = box.querySelector('.tl-foot');
      const top = Math.max(r.top, chromeBottom()), low = Math.min(z.bottom, innerHeight - 40);
      // (the side is chosen once, with room for a long foot, so it does not jump from line to line)
      if (!side) {
        const h = box.offsetHeight - (foot.hidden ? 0 : foot.offsetHeight) + 100;
        side = low + 10 + h < innerHeight ? 'below' : r.top - 10 - h > chromeBottom() ? 'above' : r.right + 30 + box.offsetWidth < innerWidth ? 'beside' : 'low';
      }
      const left = side === 'beside' ? r.right + 26 : side === 'low' ? r.right - box.offsetWidth : r.left;
      box.style.left = Math.max(8, Math.min(left, innerWidth - box.offsetWidth - 8)) + 'px';
      box.style.top = (side === 'below' ? low + 10 : side === 'above' ? r.top - 10 - box.offsetHeight
        : Math.max(chromeBottom() + 4, Math.min(side === 'low' ? innerHeight : top, innerHeight - box.offsetHeight - 8))) + 'px';
    },
    mark: (r, box) => {
      const f = box.querySelector('.tl-foot'), plan = r && r.make && r.make();
      f.textContent = '';
      const said = !r ? [] : r.id === 'delete' ? [del && del.ask ? del.ask : 'Ctrl+Z brings it back.'] : r.id === 'appendix' ? [plan.no || `${plan.says || 'Leaves “The proof is in Appendix …” here.'}${plan.fresh ? ' The paper gets an appendix.' : ''}`]
        : !plan ? [movesParagraph(b, r.id === 'up' ? -1 : 1) ? '' : /statement|proof/.test(b.type) && proofPair(b) ? 'The statement and its proof go together.' : b.type === 'heading' ? 'The section goes with its heading.' : ''] : whatChanges(b, plan);
      for (const t of said.filter(Boolean)) f.append(el('div', '', t));
      f.hidden = !f.childNodes.length;
      LIST.o.place(box);
    },
    closed: () => lit.forEach((x) => x.classList.remove('bm-on')),
    key: (e) => {
      if (e.ctrlKey || e.metaKey || /^(Arrow|Enter|Tab|Escape|Shift|Control|Alt|Meta)/.test(e.key)) {
        const by = e.altKey && e.shiftKey && !e.ctrlKey && { ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (by) { closeList(); moveBlock(by); return true; }
        if (e.altKey && e.key === 'Enter') { closeList(); return true; }
        return false;
      }
      const r = rows.find((x) => (e.key === 'Delete' ? x.id === 'delete' : x.hint.toLowerCase() === e.key.toLowerCase()));
      if (r && !e.altKey) run(r);
      return true;                  // (no other letter gets into the text while the menu is open)
    },
    pick: (r) => run(r),
  });
}
const proofPair = (b) => (b.type === 'statement' ? b.proof && b.proof.from === PTEXT.skip(b.m, b.e.to) : b.owner && b.e.from === PTEXT.skip(b.m, b.owner.to));
async function runRow(b, r, title) {
  const it = b.type === 'statement' ? title : 'The ' + title.toLowerCase();
  if (r.id === 'up' || r.id === 'down') { moveBlock(r.id === 'up' ? -1 : 1); return; }
  const plan = r.make();
  if (r.id === 'delete' && !plan) { if (!deleteRunIn(b.seg, true)) deleteBlock(b.seg); return; }
  if (!plan || plan.no) { toast(plan ? plan.no : 'That cannot be done here', 'error'); return; }
  if (plan.ask) {
    const texts = JSON.stringify(paperTexts());
    if (!await sure(r.id === 'delete' ? `Delete ${it.replace(/^The/, 'the')}?` : `Make ${title} main text?`, plan.ask, r.id === 'delete' ? 'Delete it' : 'Main text', { danger: r.id === 'delete' })) return;
    commit();
    if (JSON.stringify(paperTexts()) !== texts) { toast('The text has changed meanwhile: try again', 'error'); return; }
  }
  const said = r.id === 'delete' ? [] : whatChanges(b, plan);
  if (plan.env && !(DOC.theorems || {})[plan.env]) {
    DOC.theorems = DOC.theorems || {};
    DOC.theorems[plan.env] = plan.env.endsWith('*') ? { name: nameOfEnv(plan.env), counter: null } : theoremLike(plan);
  }
  // a label under its new name keeps the number it had, until it is counted again
  if (plan.key && plan.next !== plan.key) renamedLabel(plan.key, plan.next);
  for (const k of plan.mine || []) LIVE.mine.add(k);
  applyEdits(plan.edits, plan.at);
  toast(r.id === 'delete' ? `Deleted ${it.replace(/^The/, 'the')}${plan.proof ? ' and its proof' : ''}: Ctrl+Z restores it` : plan.done
    || (r.id === 'number' ? `${it} ${plan.on ? 'has a number again' : 'has no number now'}` : [`${it} is ${r.id === 'text' ? 'main text' : r.label.replace(/^/, /^[AEIOU]/.test(r.label) ? 'an ' : 'a ').toLowerCase()} now.`, ...(plan.text ? [] : said.slice(0, 2))].join(' ')), 'ok');
}
function renamedLabel(from, to) {
  const l = DOC.aux && DOC.aux.labels;
  if (l && l[from]) l[to] = l[from];
  if (LIVE.orig && LIVE.orig[from]) LIVE.orig[to] = LIVE.orig[from];
  if (LIVE.base && LIVE.base.labels[from]) LIVE.base.labels[to] = LIVE.base.labels[from];
}

// ------------------------------------------------------------------- moving

// The blocks that go together with the one at i: all of an environment, and a
// statement with the proof that follows it.  [first, last] in the list of blocks.
function unitAt(b, i, segs = FILES[b.file].segs) {
  const at = [];
  let n = 0;
  for (const s of segs) { at.push([n, n += s.removed ? 0 : s.src.length]); }
  let lo = i, hi = i;
  const lead = () => at[lo][0] + /^\s*/.exec(segs[lo].src)[0].length;
  for (let again = true; again;) {
    again = false;
    const reach = (from, to) => {
      while (at[lo][0] > from && lo > 0) { lo--; again = true; }
      while (at[hi][1] < to && hi < segs.length - 1) { hi++; again = true; }
    };
    for (const e of b.all) {
      if (e.env === 'document') continue;
      const starts = e.from >= at[lo][0] && e.from < at[hi][1], ends = e.to > at[lo][0] && e.to <= at[hi][1];
      if (starts !== ends) reach(e.from, e.to);
    }
    for (const e of b.all) {
      if (!isStatement(e.env)) continue;
      const next = PTEXT.skip(b.m, e.to), p = b.all.find((x) => x.env === 'proof' && x.from === next) || pointerAt(b, next);
      if (p && (e.to === at[lo][0] + segs.slice(lo, hi + 1).map((s) => s.src).join('').trimEnd().length && e.from >= at[lo][0] || p.from === lead())) reach(e.from, p.to);
    }
  }
  return [lo, hi];
}
// "The proof is in Appendix A.", as planAppendix leaves it, goes with its statement
function pointerAt(b, from) {
  const x = /^The proof is in (?:\\[cC]ref|Appendix~\\ref)\{[^{}]*\}\.(?=\s*(?:\n[ \t]*\n|$|\\end\{))/.exec(b.m.slice(from, from + 300));
  return x && { from, to: from + x[0].length };
}
// The first and the last paragraph of a proof or a statement share their block
// with its \begin or \end: there the texts change places and the marks stay.
// null when the move is not one of these.
function swapInside(b, dir) {
  if (!b.e || b.seg.kind !== 'para') return null;
  const spans = [];
  let at = 0;
  for (const s of FILES[b.file].segs) {
    const from = at;
    at += s.removed ? 0 : s.src.length;
    if (!s.removed && s.kind !== 'gap' && at > b.e.from && from < b.e.to) spans.push({ s, from, to: at });
  }
  const i = spans.findIndex((x) => x.s === b.seg), other = spans[i + dir];
  if (i < 0 || !other || other.s.kind !== 'para') return null;
  const edge = (x) => x === spans[0] || x === spans[spans.length - 1];
  if (!edge(spans[i]) && !edge(other)) return null;
  const title = PTEXT.nameOf(b.text, b.m, b.e), label = PTEXT.ownLabel(b.m, b.e, b.all);
  let open = PTEXT.skip(b.m, title ? title.to : b.e.open);
  if (label && label.from === open) open = PTEXT.skip(b.m, label.to);
  const body = (x) => {
    let from = Math.max(x.from, open), to = Math.min(x.to, b.e.close);
    from += /^\s*/.exec(b.text.slice(from, to))[0].length;
    to = from + b.text.slice(from, to).trimEnd().length;
    return { from, to, text: b.text.slice(from, to) };
  };
  const me = body(spans[i]), it = body(other), whole = (t) => t && !brokenBalance('', t) && !/(^|[^\\])%[^\n]*$/.test(t);
  if (!whole(me.text) || !whole(it.text)) return null;
  const rel = Math.max(0, Math.min(b.off - me.from, me.text.length));
  return { edits: [{ file: b.file, from: me.from, to: me.to, text: it.text }, { file: b.file, from: it.from, to: it.to, text: me.text }],
    at: { file: b.file, now: true, off: (dir < 0 ? it.from : it.to - me.text.length) + rel } };
}
// The \iffull, \else and \fi of a source that lack a partner in it: [from, to] each.
function loneVersions(src) {
  const open = [], lone = [], m = PTEXT.mask(src).replace(/\\newif\s*\\if[A-Za-z@]+/g, (x) => ' '.repeat(x.length));
  for (const x of m.matchAll(COND_TOKEN)) {
    const k = [x.index, x.index + x[0].length], top = open[open.length - 1];
    if (x[0] === '\\fi') { if (top) open.pop(); else lone.push(k); }
    else if (x[0] === '\\else') { if (top) top.push(k); else lone.push(k); }
    else open.push([k]);
  }
  return [...lone, ...open.flat()].sort((a, b) => a[0] - b[0]);
}
// The words of a block between such marks, in order: { from, to } in the file.
function versionParts(b, seg) {
  const base = segStart(seg), src = segSource(seg, []), out = [];
  let at = 0;
  for (const [from, to] of [...loneVersions(src), [src.length, src.length]]) {
    const t = src.slice(at, from), lead = /^\s*/.exec(t)[0].length;
    out.push({ from: base + at + lead, to: base + at + Math.max(lead, t.trimEnd().length), end: base + from });
    at = to;
  }
  return out;
}
// the part the cursor is in, or null where the paragraph has no such marks
function versionPart(b) {
  const parts = versionParts(b, b.seg);
  return parts.length > 1 ? parts.find((p) => b.off <= p.end) || parts[parts.length - 1] : null;
}
// A paragraph beside an \iffull, \else or \fi changes places with the next one
// of its own version: the words move, the marks stay.  null when it is not that.
function swapVersion(b, dir) {
  const near = b.type === 'para' && b.seg.kind === 'para' && blockBeside(b.seg, dir), segs = FILES[b.file].segs;
  if (!near || near.kind !== 'para') return null;
  const mine = versionParts(b, b.seg), theirs = versionParts(b, near);
  if (mine.length < 2 && (theirs.length < 2 || overVersions(segs, segs.indexOf(near), dir) >= 0)) return null;
  const me = mine.length > 1 ? versionPart(b) : mine[0], it = theirs[dir < 0 ? theirs.length - 1 : 0];
  if (me.end !== mine[dir < 0 ? 0 : mine.length - 1].end) return null;
  const said = (x) => b.text.slice(x.from, x.to), whole = (t) => t && !brokenBalance('', t) && !/(^|[^\\])%[^\n]*$/.test(t);
  if (!whole(said(me)) || !whole(said(it))) return null;
  const len = me.to - me.from, rel = Math.max(0, Math.min(b.off - me.from, len));
  return { edits: [{ file: b.file, from: me.from, to: me.to, text: said(it) }, { file: b.file, from: it.from, to: it.to, text: said(me) }],
    at: { file: b.file, now: true, off: (dir < 0 ? it.from : it.to - len) + rel } };
}
// whether it is only the paragraph at the cursor that moves, inside its proof or statement
function movesParagraph(b, dir) {
  if (!b.e) return false;
  const [lo, hi] = unitAt(b, FILES[b.file].segs.indexOf(b.seg));
  return !!swapInside(b, dir) || (lo === hi && !brokenBalance('', segSource(b.seg, [])) && segStart(b.seg) > b.e.from);
}
function moveBlock(dir) {
  const r = selRange();
  if (itemAt(r)) { moveParagraph(dir); return; }
  const b = blockAtCursor();
  if (!b) { toast('Put the cursor in the text first', 'error'); return; }
  if (b.type === 'heading') { moveSection(b.seg, dir); return; }
  const segs = FILES[b.file].segs, solid = (s) => s && s.kind !== 'gap' && !s.removed;
  const i = segs.indexOf(b.seg), [lo, hi] = unitAt(b, i), apart = swapVersion(b, dir);
  if (apart) { applyEdits(apart.edits, apart.at); return; }
  if (lo === hi && b.type === 'para') { moveParagraph(dir); return; }
  const inside = swapInside(b, dir);
  if (inside) { applyEdits(inside.edits, inside.at); return; }
  // a paragraph in the middle of a long statement or proof moves inside it
  const alone = !brokenBalance('', segSource(b.seg, []));
  if (alone && lo === hi && b.type !== 'statement' && !['figure', 'table', 'code'].includes(b.seg.kind)) { moveParagraph(dir); return; }
  let j = dir < 0 ? lo - 1 : hi + 1;
  while (segs[j] && !solid(segs[j])) j += dir;
  const what = b.type === 'statement' ? 'statement' : KIND_SAID[b.type] || 'block';
  const wall = () => toast(`This ${what} cannot go further ${dir < 0 ? 'up' : 'down'} in ${b.file.replace(/^.*\//, '')}`);
  if (!segs[j] || !BLOCK_NAMES[segs[j].kind] || segs[j] === preambleSeg()) { wall(); return; }
  let [a, z] = unitAt(b, j);
  const over = halfOfVersions(segs.slice(lo, hi + 1)) ? -1 : overVersions(segs, dir < 0 ? z : a, dir);
  if (over < 0) { toast(`This ${what} cannot go further ${dir < 0 ? 'up' : 'down'}: it would leave its \\iffull, \\else or \\fi. The LaTeX view can move it`); return; }
  a = Math.min(a, over); z = Math.max(z, over);
  if (Math.max(a, lo) <= Math.min(z, hi) || fixedIn([...segs.slice(a, z + 1), ...segs.slice(lo, hi + 1)])) { wall(); return; }
  const mine = segs[i], at = captureEditorState() || { file: b.file, offset: 0 };
  const past = (k) => { k++; while (segs[k] && segs[k].kind === 'gap') k++; return k; };
  const first = segs[lo], head = segs[j].kind === 'heading', past1 = head && headingTitle(segs[j]);
  structural(() => {
    if (dir < 0) swapChunks(segs, a, lo, past(hi)); else swapChunks(segs, lo, a, past(z));
    // (the text under a heading may stand on its next line: a statement gets a blank one)
    if (head) for (const g of [segs[segs.indexOf(first) - 1], segs[segs.indexOf(segs.find((x) => x === first)) + (hi - lo) + 1]]) if (g && g.kind === 'gap' && !/\n[ \t]*\n/.test(g.src)) g.src = '\n\n';
    at.index = segs.filter((x) => !x.removed).indexOf(mine);
    at.src = mine.src;
  });
  const now = FILES[at.file].segs, same = (x) => x && x.src.trim() === at.src.trim();
  if (!same(now[at.index])) at.index = now.findIndex(same);
  restoreEditorState(at);
  const seg = now[at.index];
  if (seg && seg.el) revealChanged(seg.el.getBoundingClientRect(), seg);
  if (head) saidOverHeading(past1, dir);
  refreshSidebar();
}

// ------------------------------------------------------------------- the keys
{
  const add = (after, def) => ACTION_DEFS.splice(ACTION_DEFS.findIndex((a) => a[0] === after) + 1, 0, def);
  add('delblock', ['blockmenu', 'Change the block at the cursor: into a theorem, a lemma, main text…; proof, figure or table to the appendix; number on or off', 'text', ['M-Enter'], () => blockMenu()]);
  for (const [id, dir, way] of [['moveparaup', -1, 'up'], ['moveparadown', 1, 'down']]) {
    const d = ACTION_DEFS.find((a) => a[0] === id);
    d[1] = `Move what the cursor is in ${way}: a paragraph, a list item, a statement with its proof, a figure, a section`;
    d[4] = () => moveBlock(dir);
    SHORT[id] = `Move the block or section ${way}`;
  }
  SHORT.blockmenu = 'Turn the block into…';
  ALIASES.blockmenu = 'block menu convert change theorem lemma proposition corollary definition remark main text claim proof appendix number unnumbered star';
  ALIASES.moveparaup = 'theorem proof statement figure heading paragraph'; ALIASES.moveparadown = ALIASES.moveparaup;
  ADD_MENU.push(['Change this block…', (seg) => { if (caretSeg() !== seg) caretInBlock(seg, false); setTimeout(blockMenu, 0); }]);
  applyKeymap();
}
