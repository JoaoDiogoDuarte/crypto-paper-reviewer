// What is wrong with the files of the paper, said in the strip under the header
// until it is settled: a file that reads itself, one that is gone or may not be
// read, one that is locked, a Git merge left open, a file that is no text.
'use strict';

const TROUBLE = { key: {} };
// Said once for each state: closed, it comes back only when something changed.
function trouble(key, state, text, actions, opts) {
  if (TROUBLE.key[key] === state) return;
  TROUBLE.key[key] = state;
  if (state) strip(key, text(), actions(), opts); else unstrip(key);
}
const goToTrouble = (name, line) => async () => { await toggleSource(true); await openSourceFile(name, line); };
const lineOfPlace = (text, i) => text.slice(0, i).split('\n').length;

// An \input that closes a circle (readsItself in app.js left it out of the page)
function sayLoops() {
  const loops = Object.values(FILES).flatMap((f) => (f.segs || []).filter((s) => s.loop && !s.removed)), s = loops[0];
  const of = () => (FILES[s.file].segs || []).find((x) => x.loop && x.src === s.src);
  trouble('loop', loops.map((x) => x.file + ':' + x.src).join('\n'),
    () => `${s.file} reads itself${s.loop === s.file ? '' : ' through ' + s.loop} (${s.src.trim()}, line ${s.line}). LaTeX cannot build that. The page shows the rest.`,
    () => [['Take it out', () => { const x = of(); if (x) structural(() => { x.removed = true; }); }, 'Take this \\input out of the text; Ctrl+Z puts it back'],
      ['Show it', () => { const x = of(); if (x) goToTrouble(x.file, x.line)(); }, 'Go to the line in the LaTeX view']], { rank: 4 });
}
// The signs Git leaves where two versions clash, and files that are no text
function sayOdd() {
  let odd = null;
  for (const [name, f] of Object.entries(FILES)) {
    const t = f.text || '', m = /^<{7}(?: .*)?$[^]*?^={7}\r?$[^]*?^>{7}(?: .*)?$/m.exec(t);
    if (t.includes('\u0000') && (t.match(/\u0000/g).length > 20 || t.startsWith('\ufffdPNG'))) odd = { name, text: `${name} is not a text file in UTF-8 (it may be in UTF-16, or a picture). LaTeX cannot read it, and it is better not to edit it here.` };
    else if (m) odd = { name, line: lineOfPlace(t, m.index), text: `${name} holds a Git merge that was not finished (<<<<<<<, line ${lineOfPlace(t, m.index)}). LaTeX prints both versions and the signs.` };
    else if (/\r(?!\n)/.test(t) && !t.includes('\n')) odd = { name, text: `${name} has the line ends of old Macs, which the page cannot tell apart. Save it with other line ends in a text editor first.` };
    if (odd) break;
  }
  trouble('odd', odd ? odd.text : '', () => odd.text, () => (odd.line ? [['Show it', goToTrouble(odd.name, odd.line), 'Go to the line in the LaTeX view']] : []), { rank: 3 });
}
// An \input in the text that leads to no file, when the paper is opened: a whole
// section may be missing.  (In the preamble the files of LaTeX itself are read too.)
function sayMissing() {
  const away = Object.keys(FILES).flatMap((n) => (FILES[n].segs || []).filter((s) => s.kind === 'input' && !s.removed && !s.input && !s.loop && isMissing(DOC.missing, s)).map((s) => ({ n, s })));
  const first = away[0];
  trouble('missing', away.map(({ n, s }) => n + ':' + s.src).join('\n'),
    () => `${first.n} reads ${inputName(first.s)} (line ${first.s.line}), and there is no such file${away.length > 1 ? `; nor for ${away.length - 1} more` : ''}. What it holds is missing here and in the PDF.`,
    () => [['Show it', goToTrouble(first.n, first.s.line), 'Go to the line in the LaTeX view']], { rank: 3 });
}
// (what the server did not find on disk: a paper brought back from a draft may
// name files that the page has not read, and that are there)
const isMissing = (list, s) => !/[\\#]/.test(inputName(s)) && (list || []).some((a) => a.trim() === inputName(s));
// What is missing now; true when a file the page could not show is there again
function sectionsBack(list = []) {
  const back = Object.values(FILES).some((f) => (f.segs || []).some((s) => s.kind === 'input' && !s.removed && !s.input && !s.loop && isMissing(DOC.missing, s) && !isMissing(list, s)));
  if (!back && String(list) !== String(DOC.missing || [])) { DOC.missing = list; sayMissing(); }
  return back;
}
const inputName = (s) => (/\{([^}]*)\}/.exec(s.src) || ['', s.src.trim()])[1].trim();
document.addEventListener('paper-drawn', () => { sayLoops(); sayOdd(); sayMissing(); });

// Renamed by another program: its text is there under a name that was not there
// before.  TROUBLE.moved: { name: the new one, or '' }, asked for once.
async function findMoved(gone) {
  const was = TROUBLE.moved || {};
  TROUBLE.moved = {};
  for (const [n, why] of Object.entries(gone)) {
    const f = FILES[n];
    if (why || !f || !f.base) continue;
    if (n in was) { TROUBLE.moved[n] = was[n]; continue; }
    const there = DOC.disk_files || [];
    const r = await fetch(`/api/moved?name=${encodeURIComponent(n)}&hash=${f.base}`).then((x) => x.json()).catch(() => null);
    if (r) TROUBLE.moved[n] = r.to && !there.includes(r.to) ? r.to : '';
    if (r && !TROUBLE.moved[n] && n !== DOC.main) { const x = await movedLike(n); if (x) TROUBLE.like = { ...TROUBLE.like, [n]: x.to }; else if (TROUBLE.like) delete TROUBLE.like[n]; }
  }
}
// Renamed and changed: the new file with most of its text, as a question.
const movedLike = (n) => fetch('/api/moved-like', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
  body: JSON.stringify({ name: n, text: FILES[n].disk || '', there: DOC.disk_files || [] }) }).then((r) => (r.ok ? r.json() : null)).then((x) => (x && x.to ? x : null)).catch(() => null);
// Yes: the paper reads that file.  What was typed here goes in beside what was
// changed there; where both changed the same words, the next save asks.
async function useLikely(n) {
  flushSource();
  commit();
  const x = FILES[n] && await movedLike(n);
  if (!x || !FILES[n] || FILES[x.to] || !inputSegOf(n)) { toast('That file is no longer there, or changed too much', 'error'); return; }
  const f = FILES[n], was = f.disk, typed = f.text !== was;
  const text = typed ? MERGE.text(MERGE.parts(was, f.text, x.text)) : x.text;
  const both = text === null || (typed && MERGE.broken(f.text, x.text, text).length > 0);
  structural(() => { DOC.resolve = { ...DOC.resolve, [inputArgOf(x.to)]: x.to, [x.to]: x.to }; renameNewFile(n, x.to); }, false);
  if (!both) { FILES[x.to] = { text, disk: x.text, base: x.hash }; render(); markEdited(); writeDraft(); }
  delete TROUBLE.like[n];
  unstrip('unread'); TROUBLE.key.unread = ''; TROUBLE.refused = [];
  toast(`The paper reads ${x.to} now: save to keep that`, 'ok');
}
// The \input follows; edits made here stay edits, of the file under its new name.
async function useNewNames(names) {
  // (renamed once more since it was asked: the name it has now)
  const old = TROUBLE.moved;
  TROUBLE.moved = {};
  await findMoved(Object.fromEntries(names.map((n) => [n, ''])));
  TROUBLE.moved = { ...old, ...TROUBLE.moved };
  if (names.some((n) => !TROUBLE.moved[n])) { toast('That file is no longer there', 'error'); return; }
  flushSource();
  commit();
  const moved = TROUBLE.moved, done = names.filter((n) => moved[n] && FILES[n] && !FILES[moved[n]] && inputSegOf(n));
  structural(() => { for (const n of done) { DOC.resolve = { ...DOC.resolve, [inputArgOf(moved[n])]: moved[n], [moved[n]]: moved[n] }; renameNewFile(n, moved[n]); } }, false);
  unstrip('unread'); TROUBLE.key.unread = ''; TROUBLE.refused = [];
  toast('The paper reads it under its new name: save to keep that', 'ok');
}

// Files the server cannot read now: { name: why }, '' for one that is gone.
// `refused`: a save was held back just now for it.
// That stays said while their edits are in the page, also when the \input is gone
// too: the server does not name them then, until the page has read the paper again.
function sayUnread(unread, refused = false) {
  if (refused) TROUBLE.refused = Object.keys(unread);
  else {
    const waits = (n) => { const f = DOC && DOC.files[n] && FILES[n]; return !!f && f.base !== null && f.text !== f.disk; };
    TROUBLE.refused = (TROUBLE.refused || []).filter(waits);
    unread = { ...Object.fromEntries(TROUBLE.refused.map((n) => [n, ''])), ...unread };
  }
  const names = Object.keys(unread), away = names.filter((n) => !unread[n]), to = (n) => (TROUBLE.moved || {})[n];
  const moved = away.filter(to), gone = away.filter((n) => !to(n)), follow = moved.filter((n) => n !== DOC.main);
  const like = (n) => (TROUBLE.like || {})[n], maybe = gone.filter(like);
  const state = names.map((n) => n + ':' + unread[n] + (to(n) ? '>' + to(n) : like(n) ? '?' + like(n) : '')).join('\n');
  if (refused) delete TROUBLE.key.unread;
  trouble('unread', state, () => [refused ? 'Not saved: ' : '',
    ...moved.flatMap((n) => [fileWord(n), ' was renamed to ', fileWord(to(n)), ' by another program. ']),
    ...(gone.length ? [...listed(gone.map(fileWord)), ` ${gone.length === 1 ? 'is' : 'are'} no longer in the folder of the paper (deleted, renamed or moved).`]
      : moved.length ? [] : [...listed(names.map(fileWord)), ` cannot be read: ${unread[names[0]]}.`]), `${moved.length && !gone.length ? '' : ' '}The text is still in this window.`,
    ...maybe.flatMap((n) => [' ', fileWord(like(n)), ` is new and has most of ${maybe.length > 1 ? `the text of ${n.split('/').pop()}` : 'its text'}: was it renamed?`])],
  () => [...(follow.length ? [['Use the new name', () => useNewNames(follow), 'Let the paper read the file under its new name; your edits come along']] : []),
    ...maybe.map((n) => [maybe.length > 1 ? `Yes, ${like(n).split('/').pop()}` : 'Yes, read that one', () => useLikely(n), `Let the paper read ${like(n)} in place of ${n}; your edits come along`]),
    ...(away.length ? [['Write it again', () => writeAgain(away), 'Write the text of this window to a file of that name']] : [])], { kind: 'critical' });
}
// The sections on the page whose file is gone, from the \input arguments that
// lead nowhere now.  (Never one that was not written yet.)
function goneSections(missing = []) {
  const names = missing.map((a) => (DOC.resolve || {})[a]).filter((n) => n && FILES[n] && FILES[n].base !== null);
  if (!names.length) return {};
  const reach = reachableFiles();
  return Object.fromEntries(names.filter((n) => reach.has(n)).map((n) => [n, '']));
}
async function writeAgain(names) {
  for (const n of names) { const f = fileOf(n); if (f) { f.base = null; f.disk = null; } }
  unstrip('unread'); TROUBLE.key.unread = '';
  await save();
}

// A file somebody made read-only is written only when the author says so.
const UNLOCKED = new Set();
function sayLocked(names) {
  strip('locked', ['Not saved: ', ...listed(names.map(fileWord)), ` ${names.length === 1 ? 'is' : 'are'} read-only. Somebody may have locked ${names.length === 1 ? 'it' : 'them'} on purpose.`],
    [['Save all the same', () => { names.forEach((n) => UNLOCKED.add(n)); unstrip('locked'); save(); }, 'Write to it now; it stays read-only for others']], { kind: 'critical' });
}

// A saved paper without its \documentclass (deleted in the LaTeX view, or the
// main file emptied): LaTeX stops at once.
const HAS_CLASS = /^[^%\n]*\\document(?:class|style)(?![A-Za-z])/m;
function sayNoClass() {
  const main = !DOC.referee && FILES[DOC.main];
  const bad = main && main.text === main.disk && !main.text.includes('\u0000') && !Object.values(FILES).some((f) => HAS_CLASS.test(f.text || ''));
  const was = bad && HISTORY.undo.map((t) => t[DOC.main]).filter((t) => typeof t === 'string' && HAS_CLASS.test(t)).pop();
  trouble('class', bad ? 'no:' + !!was : '', () => `${DOC.main} ${main.text.trim() ? 'has no \\documentclass' : 'is empty'}: LaTeX cannot build the paper.`,
    () => (was ? [['Put it back', () => previewTexts(`${DOC.main} as it was before`, { [DOC.main]: was }, 'Put it back', 'It is back: save to write it.'), 'See the last text that had a \\documentclass, then take it back']]
      : [['Show it', goToTrouble(DOC.main, 1), 'Open it in the LaTeX view']]), { rank: 4 });
}
// A talk: the page shows papers, not slides.
const TALK = /^(?:beamer|ctexbeamer|powerdot|prosper)$/;
function sayTalk() {
  const talk = !DOC.referee && TALK.test(paperClass());
  trouble('talk', talk ? 'yes' : '', () => 'This is a talk. Slides are not shown here as slides, and most of their words cannot be edited on this page. Edit them in the LaTeX view.',
    () => [['Open the LaTeX view', () => { unstrip('talk'); return goToSlides(); }, 'Go to the first slide in the LaTeX view']], { rank: 2 });
}
function goToSlides() {
  for (const [name, f] of Object.entries(FILES)) {
    const m = /^[^%\n]*(?:\\begin\s*\{(?:frame|slide)\}|\\frame(?![A-Za-z]))/m.exec(f.text || '');
    if (m) return goToTrouble(name, lineOfPlace(f.text, m.index))();
  }
  return goToTrouble(DOC.main, 1)();
}
document.addEventListener('paper-drawn', sayTalk);
document.addEventListener('paper-drawn', sayNoClass);
document.addEventListener('paper-saved', sayNoClass);

// What a paste brings of a whole document: its text, and the definitions of
// its own commands that the text uses.  The title and the rest of its preamble
// belong to the other paper.
function textOfDocument(src) {
  const m = /^([^]*?)\\begin\{document\}([^]*?)(?:\\end\{document\}|$)/.exec(src);
  if (!m) return src;
  const defs = {};
  const find = (text) => {
    for (const [name] of text.matchAll(/\\[A-Za-z]+/g)) {
      if (defs[name]) continue;
      const d = new RegExp('\\\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|DeclareMathOperator)(\\*?)\\s*(?:\\{\\' + name + '\\}|\\' + name + '(?![A-Za-z]))\\s*(?:\\[[^\\]]*\\]\\s*)*(?=\\{)|\\\\def\\s*\\' + name + '(?![A-Za-z])[#\\d]*(?=\\{)').exec(m[1]);
      const open = d && d.index + d[0].length, end = d ? L.groupEnd(m[1], open) : -1;
      if (end < 0) continue;
      const body = m[1].slice(open + 1, end - 1);
      defs[name] = { def: m[1].slice(d.index, end), body: /MathOperator/.test(d[0]) ? `\\operatorname${d[1] || ''}{${body}}` : body };
      find(body);
    }
  };
  const body = withoutTitle(m[2]).trim();
  find(body);
  addMacroDefs(JSON.stringify(Object.fromEntries(Object.entries(defs).reverse())));
  toast('Pasted the text of a whole document, without its title and preamble');
  return body;
}
function withoutTitle(src) {
  let out = src.replace(/\\(?:maketitle|tableofcontents)(?![A-Za-z])[ \t]*\n?/g, '');
  for (const re = /\\(?:title|author|date|institute|thanks|titlerunning|authorrunning)\s*(?:\[[^\]]*\]\s*)?(?=\{)/; ;) {
    const m = re.exec(out), end = m ? L.groupEnd(out, m.index + m[0].length) : -1;
    if (end < 0) return out;
    out = out.slice(0, m.index) + out.slice(end).replace(/^[ \t]*\n/, '');
  }
}
const WHOLE_DOCUMENT = /\\documentclass(?![A-Za-z])|\\begin\s*\{document\}/;

// A field of one line (a formula, the title): a picture and a whole document do
// not go in, and the lines of a PDF are joined as in the text.
document.addEventListener('paste', (e) => {
  const field = e.target, d = e.clipboardData;
  if (!d || !field.matches || !field.matches('#drawer-src, .titleedit')) return;
  const title = field.matches('.titleedit'), what = title ? 'the title' : 'a formula', t = d.getData('text/plain');
  const no = d.files.length && !t ? `A picture cannot go into ${what}: put the cursor in the text and paste it there` : WHOLE_DOCUMENT.test(t) ? `A whole LaTeX document cannot go into ${what}` : '';
  if (no) { e.preventDefault(); e.stopImmediatePropagation(); toast(no, 'error'); return; }
  if (!title || !/\n/.test(t.trim())) return;
  e.preventDefault(); e.stopImmediatePropagation();
  document.execCommand('insertText', false, joinLines(cleanPasted(t).split('\n')));
}, true);

// A save that was refused or did not get through, until one does.
const saveFailed = (text) => strip('failed', text, [['Save again', () => save(), 'Try once more to write the files']], { kind: 'critical' });

// Formulas (or other pieces) at which LaTeX never came to an end.
function sayEndless() {
  const bad = [...document.querySelectorAll('#doc [data-snip]')].map((c) => ({ c, err: ((DOC.snips || {})[c.dataset.snip] || {}).err || '' })).filter((x) => /^LaTeX did not finish/.test(x.err));
  const why = bad.length ? (/^LaTeX did not finish: (.*)$/.exec(bad[0].err) || [])[1] : '';
  trouble('endless', bad.length ? bad.length + why : '',
    () => `LaTeX could not finish ${bad.length === 1 ? 'a formula' : bad.length + ' formulas'} and was stopped${why ? ': ' + why : ''}. The page shows the LaTeX there.`,
    () => [['Show it', () => { const c = document.querySelector(`#doc [data-snip="${CSS.escape(bad[0].c.dataset.snip)}"]`); if (c) c.scrollIntoView({ block: 'center' }); }, 'Go to the first one']], { rank: 2 });
}
document.addEventListener('paper-drawn', sayEndless);

// A save that gets no answer for a while says so (the program hangs).
let SAVE_SLOW = 0;
function saveWaits(on) {
  clearTimeout(SAVE_SLOW);
  if (on) SAVE_SLOW = setTimeout(() => strip('slow', 'The program has not answered the save yet. Your edits are still here; the save goes on when it answers.', [], { rank: 5 }), 4000);
  else unstrip('slow');
}

// Paragraphs pasted into a cell of a table are text, not rows: they go into that
// cell, on one line.  '' when it may be cells: from a spreadsheet or a web page
// (which bring a table along), or as many tabs in every line.
function proseForCell(data) {
  const t = cleanPasted(data.getData('text/plain')).replace(/\r\n?/g, '\n').trim();
  if (!/\n[ \t]*\n/.test(t) || /<table/i.test(data.getData('text/html'))) return '';
  const tabs = t.split('\n').filter((l) => l.trim()).map((l) => l.split('\t').length - 1);
  return tabs[0] && tabs.every((n) => n === tabs[0]) ? '' : t.replace(/\s+/g, ' ');
}
