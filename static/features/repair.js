// Edits that would leave half of a pair, the check when the paper is saved,
// and what to do when the PDF cannot be built.  The structure itself is read
// by repair-scan.js.
'use strict';

// ------------------------------------------------------------ after an edit
//
// Every edit takes a snapshot first (an undo step).  Once it is done, the
// files are compared with that snapshot: when the edit took one mark of a pair
// (\iffull, \fi, \end{...}, a brace) and left the other, the mark comes back
// where it was, and the rest of the edit stays.  It is all one undo step.
const GUARD = { was: null, scans: new Map() };
const scanOf = (text) => {           // the texts before and after an edit are asked for again and again
  let r = GUARD.scans.get(text);
  if (!r) { r = STRUCT.scan(text); GUARD.scans.set(text, r); }
  else { GUARD.scans.delete(text); GUARD.scans.set(text, r); }     // the last used at the end
  while (GUARD.scans.size > 8 + 2 * Object.keys(FILES).length) GUARD.scans.delete(GUARD.scans.keys().next().value);
  return r;
};
document.addEventListener('paper-edit', (e) => {
  GUARD.was = { ...e.detail };
  clearTimeout(GUARD.timer);
  GUARD.timer = setTimeout(keepWhole, 0);
});
// The change of all files is one: a block moved to another file takes its marks with it.
function keepWhole() {
  const was = GUARD.was;
  if (!was || DIFF_SHOWN || SRC.on || FV.page) return false;      // (a line of a game half typed; games.js says what is wrong on leaving)
  commit();
  const names = Object.keys(FILES).filter((n) => was[n] !== undefined && was[n] !== FILES[n].text);
  const bad = names.filter((n) => STRUCT.broken(scanOf(was[n]), scanOf(FILES[n].text)).length);
  if (!bad.length) return false;
  if (names.length > 1 && !STRUCT.broken(names.map((n) => was[n]).join('\n'), names.map((n) => FILES[n].text).join('\n')).length) return false;
  const kept = [];
  const caret = captureEditorState(), view = viewAnchor();
  for (const n of bad) {
    const m = STRUCT.mend(was[n], FILES[n].text, false);
    if (!m) continue;
    FILES[n].text = m.text;
    kept.push(...m.edits.map((x) => x.k.fam === 'glue' ? x.k.name : x.k.t));
  }
  if (!kept.length) {
    // nothing to give back, and the braces of a command cross the end of a pair: the edit is undone
    const cross = bad.flatMap((n) => STRUCT.broken(scanOf(was[n]), scanOf(FILES[n].text))).find((k) => k.fam === 'cross' || k.fam === 'item');
    if (!cross) return false;
    for (const n of names) FILES[n].text = was[n];
    const last = HISTORY.undo[HISTORY.undo.length - 1];
    if (last && Object.keys(was).every((n) => last[n] === was[n])) HISTORY.undo.pop();
    render(); restoreEditorState(caret); restoreAnchor(view); markEditedSoon();
    toast(cross.fam === 'item' ? `Undid that edit: ${markWords(cross)}, and the paper would not build` : cross.name ? `Undid that edit: ${cross.name} does not work inside another command, such as \\emph or \\footnote` : 'Undid that edit: its braces would close on the other side of an \\end, \\else or \\fi, and the paper would not build. Do it on each side on its own.', 'error');
    return true;
  }
  render();
  restoreEditorState(caret);
  restoreAnchor(view);
  markEditedSoon();
  toast(`Kept ${[...new Set(kept)].join(', ')}: the paper does not build without ${kept.length > 1 ? 'them' : 'it'}`);
  return true;
}

// ------------------------------------------------------------ words for it

const lineOf = (text, at) => text.slice(0, at).split('\n').length;
const MARK_WORDS = {
  'cond open': (k) => `${k.t} has no \\fi`, 'cond close': () => 'a \\fi has no \\if… before it', 'cond else': (k) => `${k.t} stands outside an \\if… \\fi`,
  'brace open': () => 'a { is never closed', 'brace close': () => 'a } closes nothing',
  'env open': (k) => `${k.t} has no \\end{${k.name}}`, 'env close': (k) => `${k.t} has no \\begin{${k.name}}`,
  'group open': (k) => `${k.t} is never closed`, 'group close': (k) => `${k.t} closes nothing`,
  'left open': () => 'a \\left has no \\right', 'left close': () => 'a \\right has no \\left',
  'dollar open': () => 'a formula begins with a $ and does not end', 'math open': (k) => `a formula begins with ${k.t} and does not end`, 'math close': (k) => `${k.t} ends no formula`,
};
function markWords(k) {
  if (k.fam === 'blank') return k.side ? 'there is an empty line inside the { } of a command, or its } is missing' : 'there is an empty line inside a formula';
  if (k.fam === 'cross') return k.name ? `${k.name} stands inside another command, where it does not work` : 'the braces { } of a command go over the end of another pair';
  if (k.fam === 'glue') return `${k.name} and the word after it have become one command, ${k.t}`;
  if (k.fam === 'item') return /without/.test(k.t) ? 'a list has no \\item' : /text/.test(k.t) ? 'a list has text before its first \\item' : 'an \\item stands outside a list';
  return (MARK_WORDS[`${k.fam} ${k.side}`] || (() => `${k.t} has no partner`))(k);
}

// ------------------------------------------------------------ going there, and changing the files

function goToText(name, at) {
  const f = FILES[name];
  if (!f) return;
  const seg = SRC.on ? null : segAtOffset(name, at) || segAtOffset(name, at + 2);
  if (seg && seg.el && seg.el.isConnected && seg.el.offsetHeight) {
    navPush();
    seg.el.scrollIntoView({ block: 'center', behavior: SMOOTH() });
    seg.el.classList.add('boxflash');
    setTimeout(() => seg.el.classList.remove('boxflash'), 4000);
    return;
  }
  const line = lineOf(f.text, at);
  (async () => { if (!SRC.on) await toggleSource(true); await openSourceFile(name, line); })();
}
// New texts for some files, as one undo step; nothing is written before a save.
function applyTexts(texts, said) {
  if (DIFF.on && leaveDiff()) return;
  snapshot();
  clearTimeout(GUARD.timer); GUARD.was = null;      // (this change is meant as it is)
  const cur = Object.fromEntries(Object.entries(FILES).map(([n, f]) => [n, f.text]));
  const change = textChange(cur, { ...cur, ...texts });
  for (const [n, t] of Object.entries(texts)) if (FILES[n]) FILES[n].text = t;
  const view = viewAnchor();
  render();
  restoreAnchor(view);
  if (SRC.on) syncSourceText(); else caretAtChange(change);
  markEdited();
  toast(`${said} Ctrl+Z takes it back, Ctrl+S saves it.`, 'ok');
}

// The change is shown first: what goes and what comes, by file.
const REPAIR_BOX = el('div', '');
REPAIR_BOX.id = 'repairbox'; REPAIR_BOX.hidden = true;
REPAIR_BOX.setAttribute('role', 'dialog'); REPAIR_BOX.setAttribute('aria-modal', 'true'); REPAIR_BOX.setAttribute('aria-labelledby', 'repair-title');
document.body.append(REPAIR_BOX);
function previewTexts(title, texts, label, said, note = '') {
  const back = document.activeElement, sel = captureEditorState();
  commit();
  const names = Object.keys(texts).filter((n) => FILES[n] && FILES[n].text !== texts[n]);
  if (!names.length) { toast('Nothing to change: the text is like that already'); return; }
  const from = Object.fromEntries(names.map((n) => [n, FILES[n].text]));
  const h = el('b', '', title); h.id = 'repair-title';
  const body = el('div', 'repair-diffs');
  for (const n of names) {
    const pre = el('pre', 'hist-diff', '');
    lineDiff(from[n], texts[n], pre);
    body.append(el('div', 'repair-file', n), pre);
  }
  body.tabIndex = 0;
  const close = () => {
    REPAIR_BOX.hidden = true;
    if (back && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
    if (sel && back && back.isContentEditable) restoreEditorState(sel);
  };
  const yes = el('button', 'primary', label), no = el('button', '', 'Cancel');
  yes.onclick = () => {
    commit();
    if (names.some((n) => !FILES[n] || FILES[n].text !== from[n])) { close(); toast('The text changed meanwhile: look at it again', 'error'); return; }
    close();
    applyTexts(texts, said);
    $('#banner').hidden = true;
    if (PANELS.shown === 'repair') openPanel('repair');
  };
  no.onclick = close;
  const acts = el('div', 'external-actions'); acts.append(yes, no);
  REPAIR_BOX.replaceChildren(h, ...(note ? [el('p', 'small', note)] : []), body, acts);
  REPAIR_BOX.hidden = false;
  yes.focus();
  REPAIR_BOX.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') {              // stays in the dialog
      const all = [body, yes, no], i = all.indexOf(document.activeElement);
      e.preventDefault(); all[(i + (e.shiftKey ? 2 : 1)) % 3].focus();
    }
    e.stopPropagation();
  };
}

// ------------------------------------------------------------ the last sound state
//
// SOUND: for each file, the last text whose marks were all paired (as far as
// this reader can tell: what it never understood in a file does not count).
const SOUND = new Map();
let GOOD = null;            // { at, files }: the last version that built
async function readGood() {
  try { const g = await (await fetch('/api/repair/good')).json(); GOOD = g.files ? g : null; } catch (e) { /* the server restarts */ }
  return GOOD;
}
function rememberSound() {
  for (const [n, f] of Object.entries(FILES)) {
    const text = f.disk;
    if (typeof text !== 'string') continue;
    const built = GOOD && GOOD.files[n];
    if (SOUND.has(n) ? !STRUCT.broken(scanOf(SOUND.get(n)), scanOf(text)).length : typeof built !== 'string' || !STRUCT.broken(scanOf(built), scanOf(text)).length) SOUND.set(n, text);
    else if (!SOUND.has(n)) SOUND.set(n, built);
  }
}
document.addEventListener('paper-drawn', () => { if (GOOD !== null || rememberSound.asked) rememberSound(); else { rememberSound.asked = true; readGood().then(rememberSound); } });

// The files whose marks do not pair up, with what is wrong and what mends it.
function brokenFiles() {
  const out = [];
  for (const [n, f] of Object.entries(FILES)) {
    const was = SOUND.get(n);
    if (was === undefined || was === f.text) continue;
    const bad = STRUCT.broken(scanOf(was), scanOf(f.text));
    if (bad.length) out.push({ name: n, was, bad, mend: STRUCT.mend(was, f.text) });
  }
  // a pair may begin in one file and end in another
  if (out.length > 1 && !STRUCT.broken(out.map((x) => x.was).join('\n'), out.map((x) => FILES[x.name].text).join('\n')).length) return [];
  return out;
}
// Broken already when the paper was opened: the newest save that was whole.
async function soundFromHistory(name) {
  const now = scanOf(FILES[name].text).lone.length;
  let list = [];
  try { list = await (await fetch('/api/history')).json(); } catch (e) { return null; }
  const ids = (Array.isArray(list) ? list : []).flatMap((b) => b.files).filter((f) => f.name === name).flatMap((f) => [f.after, f.before]);
  for (const id of [...new Set(ids)].slice(0, 60)) {
    let text;
    try { text = await historyText(id); } catch (e) { continue; }
    if (text && STRUCT.scan(text).lone.length < now && STRUCT.broken(text, FILES[name].text).length) return text;
  }
  return null;
}

// ------------------------------------------------------------ the edit that broke it

// Take back one edit (from `prev` to `next`) in the text as it is now; null
// when later edits touch the same words.
function withoutEdit(prev, next, now) {
  const own = STRUCT.changes(prev, next), later = STRUCT.changes(next, now);
  if (!own.length) return null;
  const a = own[0], z = own[own.length - 1];        // one piece, from the first change to the last
  if (later.some((h) => h.a < z.b2 && h.a2 > a.b)) return null;
  const move = (x, end) => x + later.filter((h) => (end ? h.a2 <= x && h.a < x : h.a2 <= x)).reduce((d, h) => d + (h.b2 - h.b) - (h.a2 - h.a), 0);
  return now.slice(0, move(a.b, false)) + prev.slice(a.a, z.a2) + now.slice(move(z.b2, true));
}
function brokenBy(x) {
  const steps = [...HISTORY.undo.map((t) => t[x.name]).filter((t) => t !== undefined), FILES[x.name].text];
  for (let i = steps.length - 1; i > 0; i--) {
    if (STRUCT.broken(scanOf(x.was), scanOf(steps[i - 1])).length) continue;
    const only = withoutEdit(steps[i - 1], steps[i], steps[steps.length - 1]);
    const fine = only !== null && !STRUCT.broken(scanOf(x.was), STRUCT.scan(only)).length;
    return { text: fine ? only : steps[i - 1], whole: !fine };
  }
  return null;
}

// ------------------------------------------------------------ after a save
document.addEventListener('paper-saved', () => {
  if (Object.values(FILES).some((f) => f.text !== f.disk && f.base !== null && f.disk !== null)) return;   // it did not go through
  const list = brokenFiles();
  if (!list.length) {
    if (soundBanner.on && !$('#banner').hidden && $('#banner').textContent.startsWith(SAVED_BROKEN)) $('#banner').hidden = true;
    soundBanner.on = false;
    rememberSound();
  } else soundBanner(list);
});
const SAVED_BROKEN = 'Saved, but the PDF may not build: ';
function soundBanner(list) {
  soundBanner.on = true;
  const x = list[0], k = x.bad[0], more = list.reduce((n, y) => n + y.bad.length, 0) - 1;
  const acts = [];
  if (list.every((y) => y.mend)) acts.push(['Put it back', () => putBack(list), 'See the smallest change that pairs the marks again, then apply it']);
  acts.push(['Show me', () => goToText(x.name, k.at), 'Go to the place']);
  const edit = brokenBy(x);
  if (edit) acts.push(['Undo that edit', () => undoEdit(x, edit), 'See the text without the edit that broke it']);
  banner(`${SAVED_BROKEN}${markWords(k)} (${x.name}, line ${lineOf(FILES[x.name].text, k.at)})${more ? `, and ${more} more` : ''}.`, acts);
}
function mendWords(list) {
  const edits = list.flatMap((x) => x.mend.edits), names = (e) => [...new Set(e.map((y) => (y.k.fam === 'glue' ? 'a space' : y.k.fam === 'blank' ? 'the empty line' : y.k.t)))].join(', ');
  const back = edits.filter((e) => e.back), out = edits.filter((e) => !e.back);
  return [back.length ? `Put back ${names(back)}` : '', out.length ? `${back.length ? 'take' : 'Take'} out ${names(out)}` : ''].filter(Boolean).join(' and ');
}
function putBack(list) {
  const said = mendWords(list);
  previewTexts(said, Object.fromEntries(list.map((x) => [x.name, x.mend.text])), said, 'Done: the marks pair up again.');
}
function undoEdit(x, edit) {
  previewTexts('Undo the edit that broke it', { [x.name]: edit.text }, 'Undo it', 'That edit is undone.',
    edit.whole ? 'Later edits touch the same words, so they go too.' : 'Later edits stay.');
}

// ------------------------------------------------------------ the panel: a build that failed

// What changed since the last version that built: one entry for each stretch
// of paragraphs, with the text to go back to.
function changesSinceGood() {
  const out = [];
  if (!GOOD) return out;
  const rows = (s) => s.match(/[^\n]*\n|[^\n]+$/g) || [];
  for (const [name, was] of Object.entries(GOOD.files)) {
    const f = FILES[name];
    if (!f || typeof f.text !== 'string' || f.text === was) continue;
    let last = null;
    for (const h of STRUCT.changes(was, f.text, rows, 4000)) {
      if (last && !/\n[ \t]*\n/.test('\n' + was.slice(last.a2, h.a))) { last.a2 = h.a2; last.b2 = h.b2; continue; }
      last = { name, was, ...h };
      out.push(last);
    }
  }
  return out;
}
const withoutChange = (c) => { const t = FILES[c.name].text; return t.slice(0, c.b) + c.was.slice(c.a, c.a2) + t.slice(c.b2); };
// what changed in it: the words that went and came, with a few around them
function changeWords(c) {
  const now = FILES[c.name].text.slice(c.b, c.b2), was = c.was.slice(c.a, c.a2);
  const cut = (s, n = 70) => { s = s.replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const p = el('p', '');
  if (!now.trim() || !was.trim()) { p.append(el('b', '', was.trim() ? 'Deleted ' : 'Added '), cut((was.trim() ? was : now).trim())); return p; }
  const list = STRUCT.changes(was, now);
  p.append(el('b', '', 'Changed '));
  let at = list.length ? Math.max(0, list[0].b - 30) : 0;
  if (at) { at = now.indexOf(' ', at) + 1 || at; if (at > list[0].b) at = list[0].b; p.append('…'); }
  for (const h of list.slice(0, 3)) {
    const between = now.slice(at, h.b).replace(/\s+/g, ' ');
    p.append(between.length > 60 ? between.slice(0, 28) + ' … ' + between.slice(-28) : between);
    if (h.a2 > h.a) p.append(el('del', '', cut(was.slice(h.a, h.a2), 50)));
    if (h.b2 > h.b) p.append(el('ins', '', cut(now.slice(h.b, h.b2), 50)));
    at = h.b2;
  }
  p.append(cut(now.slice(at), 30));
  return p;
}
// the likely cause first: the change the error is in, then the nearest one before it
function byLikelihood(list, line) {
  const score = (c) => {
    if (BUILD.file && c.name !== BUILD.file) return 1e6;
    if (!line) return 0;
    const a = lineOf(FILES[c.name].text, c.b), b = lineOf(FILES[c.name].text, Math.max(c.b, c.b2 - 1));
    return a <= line && line <= b ? 0 : b < line ? line - b : 1e5 + a - line;
  };
  return list.map((c) => ({ ...c, score: score(c) })).sort((x, y) => x.score - y.score);
}
const when = (t) => { const d = new Date(t * 1000), today = d.toDateString() === new Date().toDateString(); return (today ? '' : d.toLocaleDateString() + ' ') + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };

function button(label, fn, title, cls = '') { const b = el('button', cls, label); if (title) b.title = title; b.onclick = fn; return b; }
async function drawBuildPanel(box) {
  const draw = drawBuildPanel.n = (drawBuildPanel.n || 0) + 1;
  await readGood();
  if (SRC.on) flushSource();
  commit();
  const failed = BUILD.state === 'error', list = brokenFiles();
  // broken before the editor saw it: the history may have it whole
  if (failed && !list.length && BUILD.file && FILES[BUILD.file] && /missing|closed|without|match|outside|too many|ends too early/.test(BUILD.message)) {
    const was = await soundFromHistory(BUILD.file);
    const m = was && STRUCT.mend(was, FILES[BUILD.file].text);
    if (m) list.push({ name: BUILD.file, was, bad: STRUCT.broken(was, FILES[BUILD.file].text), mend: m });
  }
  if (draw !== drawBuildPanel.n) return;        // asked for again meanwhile
  const out = [], row = (...b) => { const d = el('div', 'repair-acts'); d.append(...b.filter(Boolean)); return d; };
  const state = el('p', 'repair-state' + (failed ? ' error' : ''), failed ? 'The PDF was not built.' : BUILD.state === 'running' ? 'Building the PDF…' : BUILD.state === 'ok' ? 'The PDF is built.' : BUILD.state === 'unbuilt' ? 'No PDF yet.' : 'Not built since the program was started.');
  out.push(state);
  if (failed) {
    out.push(el('p', 'repair-what', BUILD.message[0].toUpperCase() + BUILD.message.slice(1) + '.'));
    const fix = BUILD.fix && FILES[BUILD.fix.file] && fixText(BUILD.fix);
    out.push(row(BUILD.file && button(`Show it: ${BUILD.file}, line ${buildErrorLine()}`, () => goBuildError(), 'Go to the block, which has a red mark in the margin'),
      fix && button(BUILD.fix.label, () => previewTexts(BUILD.fix.label, { [BUILD.fix.file]: fix }, BUILD.fix.label, 'Changed.'), 'See the change first', 'primary')));
    if (BUILD.made) out.push(el('p', 'small', `LaTeX stopped in ${BUILD.made}, a file that LaTeX or BibTeX writes. The editor has set it aside and built again, and the error came back, so its cause is in the paper or in the .bib.`));
  }
  if (list.length) {
    const title = el('h4', '', 'What does not pair up');
    out.push(title);
    for (const x of list) for (const k of x.bad.slice(0, 5)) if (!(BUILD.file === x.name && lineOf(FILES[x.name].text, k.at) === buildErrorLine())) out.push(row(button(`${markWords(k)} (${x.name}, line ${lineOf(FILES[x.name].text, k.at)})`, () => goToText(x.name, k.at), 'Go there', 'repair-link')));
    if (out[out.length - 1] === title) out.pop();     // (said above)
    const ready = list.filter((x) => x.mend), edit = brokenBy(list[0]);
    out.push(row(ready.length && button(mendWords(ready), () => putBack(ready), 'See the change first', 'primary'), edit && button('Undo that edit', () => undoEdit(list[0], edit), 'See the text without the edit that broke it')));
  }
  if (failed) {
    const all = byLikelihood(changesSinceGood(), BUILD.file ? buildErrorLine() : 0);
    if (!GOOD) out.push(el('p', 'small', 'The editor has not seen this paper build yet, so it cannot tell what changed since.'));
    else if (!all.length) out.push(el('p', 'small', `The text is as it was at ${when(GOOD.at)}, when the PDF was built last. The cause is in a .bib, a class, a package or an image.`));
    else {
      out.push(el('h4', '', `Changed since it built last (${when(GOOD.at)})`));
      all.slice(0, 12).forEach((c, i) => {
        const d = el('div', 'repair-change'), p = changeWords(c);
        if (!i && all.length > 1 && c.score < 1e5) d.append(el('div', 'repair-likely', 'Most likely the cause'));
        p.append(el('span', 'small', ` (${c.name}, line ${lineOf(FILES[c.name].text, c.b)})`));
        d.append(p, row(button('Show', () => goToText(c.name, Math.min(c.b, FILES[c.name].text.length - 1)), 'Go there'),
          button('Go back', () => previewTexts('Go back on this change', { [c.name]: withoutChange(c) }, 'Go back', 'That place is as it was when the paper built.'), 'See this place as it was when the paper built, then put it back')));
        out.push(d);
      });
      if (all.length > 12) out.push(el('p', 'small', `And ${all.length - 12} more.`));
      const old = Object.fromEntries([...new Set(all.map((c) => c.name))].map((n) => [n, GOOD.files[n]]));
      out.push(row(button('Go back to the last version that built', () => previewTexts(`Go back to the version of ${when(GOOD.at)}`, old, 'Go back', 'The text is the last version that built.',
        `This takes back ${all.length === 1 ? 'the change' : `all ${all.length} changes`} since then, and nothing else.`), 'See what it takes back first')));
    }
    if (BUILD.tex) out.push(el('p', 'small repair-tex', 'LaTeX says: ' + BUILD.tex));
  }
  out.push(row(button('Read the LaTeX log', () => window.open('/log', '_blank')), button(failed ? 'Build again' : 'Build now', () => $('#rebuildbtn').click())));
  const focused = box.contains(document.activeElement);
  box.replaceChildren(...out);
  if (focused) (box.querySelector('button') || box).focus();
}
// the correction the server proposes, if the words are still there
function fixText(fix) {
  const text = FILES[fix.file].text, rows = text.split('\n');
  const near = rows.map((r, i) => (r.split(fix.from).length === 2 ? i : -1)).filter((i) => i >= 0).sort((a, b) => Math.abs(a + 1 - fix.line) - Math.abs(b + 1 - fix.line))[0];
  if (near === undefined) return null;
  rows[near] = rows[near].replace(fix.from, () => fix.to);
  return rows.join('\n');
}
addPanel({ id: 'repair', title: 'Build', group: 'review', menu: 'Build errors', icon: '<path d="M8 2.2l6.2 11H1.8z"/><path d="M8 6.5v3.2M8 11.5v.1"/>', keys: ['C-M-X'], open: drawBuildPanel });
document.addEventListener('build-state', (e) => {
  const now = `${e.detail.state} ${e.detail.at}`;
  if (now === drawBuildPanel.told) return;       // (told again with every poll: the panel keeps the focus)
  drawBuildPanel.told = now;
  setPanelBadge('repair', e.detail.state === 'error' ? '!' : 0);
  if (PANELS.shown === 'repair') drawBuildPanel($('#panel-repair'));
  if (e.detail.state === 'ok') readGood().then(rememberSound);
});
