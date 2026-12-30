// The strip under the header: what has to be known until it is settled.  Three
// things use it: a save that was refused, edits that came back after a crash,
// and a PDF that was not built.
//
//   strip(key, text, actions, { kind, rank })   text: a string, or strings and elements
//   unstrip(key)                                it is settled
//
// Unlike a message of banner(), a strip comes back when a passing message that
// covered it has gone.  Closing it (its x, Esc) is an answer: it stays away.  One
// with kind 'critical' stands before every other, and Esc does not close it.
'use strict';
const STRIPS = { all: new Map(), shown: '' };
function strip(key, text, actions = [], { kind = '', rank = 1 } = {}) {
  STRIPS.all.delete(key);
  STRIPS.all.set(key, { key, text, actions, kind, rank: kind === 'critical' ? 9 : rank });
  const b = $('#banner'), now = STRIPS.all.get(STRIPS.shown);
  // a message that waits for an answer is not taken away for a lesser one
  if (!b.hidden && kind !== 'critical' && key !== STRIPS.shown && (now ? now.rank > rank : b.querySelector('.banner-act'))) return;
  drawStrip(key);
}
function unstrip(key) {
  if (!STRIPS.all.delete(key)) return;
  if (STRIPS.shown === key && !$('#banner').hidden) $('#banner').hidden = true;
}
function drawStrip(key) {
  const s = STRIPS.all.get(key), b = $('#banner');
  banner('', s.actions);                    // (empties STRIPS.shown)
  clearTimeout(banner.t);
  const said = el('span', 'said'), icon = el('span', 'strip-icon');
  icon.innerHTML = lineIcon('<path d="M8 2.2l6.2 11H1.8z"/><path d="M8 6.5v3.2M8 11.5v.1"/>');
  said.append(...[s.text].flat());
  if (s.kind || s.rank === 1) b.prepend(icon, said); else b.prepend(said);
  b.classList.toggle('critical', s.kind === 'critical');
  STRIPS.shown = key;
}
new MutationObserver(() => {
  if (!$('#banner').hidden) return;
  if (STRIPS.shown) { STRIPS.all.delete(STRIPS.shown); STRIPS.shown = ''; }
  const next = [...STRIPS.all.values()].sort((a, b) => b.rank - a.rank)[0];
  if (next) drawStrip(next.key);
}).observe($('#banner'), { attributes: true, attributeFilter: ['hidden'] });

const fileWord = (name) => { const b = el('b', '', name.split('/').pop()); b.title = name; return b; };
const listed = (all) => all.flatMap((x, i) => (i ? [i === all.length - 1 ? ' and ' : ', ', x] : [x]));

// ------------------------------------------------ a file changed on disk

// name -> its hash on disk, for the files whose edits here wait for a decision
const CLASHES = new Map();
const clashesLeft = () => {
  for (const [n, hash] of CLASHES) { const f = fileOf(n); if (!f || f.text === f.disk || f.base === hash) CLASHES.delete(n); }
  return [...CLASHES];
};
// `refused`: a save was held back just now, and wrote `wrote` other files
function clash(changed, refused, wrote = 0) {
  for (const [n, hash] of changed) { CLASHES.set(n, hash); IGNORED_EXTERNAL[n] = hash; }
  const left = clashesLeft(), one = left.length === 1, names = listed(left.map(([n]) => fileWord(n)));
  if (!left.length) { unstrip('clash'); return; }
  const words = (who) => (refused
    ? ['Not saved: ', ...(who ? [who, ' changed ', ...names, '. '] : [...names, ` changed on disk since ${one ? 'it was' : 'they were'} read. `]), wrote ? `The other ${wrote === 1 ? 'file is' : wrote + ' files are'} saved.` : 'Nothing was written.']
    : [...(who ? [who, ' changed ', ...names] : [...names, ' changed on disk']), `, and you have unsaved edits in ${one ? 'it' : 'them'}. Your edits are still here.`]);
  const open = () => showExternal(clashesLeft(), refused);
  const ask = ['Show both and merge', open, 'See both sets of changes and choose; nothing is written before you do'];
  const draw = (who, acts) => strip('clash', words(who), acts, { kind: refused ? 'critical' : '', rank: 5 });
  draw('', [ask]);
  clash.turn = (clash.turn || 0) + 1;
  const turn = clash.turn;
  const all = left.map(([n]) => n);
  Promise.all([countClashes(all), CO.changer(all)]).then(([n, who]) => {
    // the clash is settled in the page (settle.js); without one the question shows what goes together
    if ((n || who) && turn === clash.turn && STRIPS.all.has('clash') && clashesLeft().length) draw(who, !n ? [ask]
      : [[`Go to the ${n === 1 ? '1 clash' : n + ' clashes'}`, () => CO.settleGo('disk', { refused }), 'Your version and the other of each sentence that both changed; nothing is written before you choose'], ['Other ways', open, 'Keep all of yours, take the files on disk, or see everything that changed']]);
  }).catch(() => { /* the question itself says what is wrong */ });
}
// the places where both changed the same words
async function countClashes(names) {
  const r = await fetch('/api/mergeview/texts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
    body: JSON.stringify({ files: names.map((n) => ({ name: n, base: fileOf(n).base, base_text: fileOf(n).disk })) }) });
  if (!r.ok) return 0;
  const d = await r.json();
  return names.reduce((sum, n) => { const f = d.files[n]; return sum + (!f || f.gone || f.base === null || !fileOf(n) ? 0 : MERGE.sentences(MERGE.parts(f.base, fileOf(n).text, f.disk)).filter((p) => p.by === 'clash').length); }, 0);
}
// settled in the question, by a save, or by an undo: the strip goes
function clashSettled() { if (CLASHES.size && !clashesLeft().length) unstrip('clash'); }
new MutationObserver(() => {
  if (!$('#external').hidden) return;
  setTimeout(clashSettled, 0);
}).observe($('#external'), { attributes: true, attributeFilter: ['hidden'] });
document.addEventListener('paper-saved', () => { clashSettled(); if (!editedFiles().length) unstrip('draft'); });
document.addEventListener('paper-drawn', clashSettled);

// --------------------------------------------- edits back after a crash

// how many places differ between two texts, paragraph by paragraph
function countEdits(was, now) {
  const rows = (s) => s.match(/[^\n]*\n|[^\n]+$/g) || [];
  let n = 0, end = -1;
  for (const h of STRUCT.changes(was, now, rows, 4000)) { if (end < 0 || /\n[ \t]*\n/.test('\n' + was.slice(end, h.a))) n++; end = h.a2; }
  return n;
}
const clock = (t) => { const d = new Date(t), today = d.toDateString() === new Date().toDateString();
  return (today ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }) + ', ') + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };
const editsFrom = (n, t) => `${n} edit${n === 1 ? '' : 's'} from ${clock(t)} ${n === 1 ? 'is' : 'are'}`;

// ------------------------------------------------- the PDF was not built

function buildStrip(b) {
  const place = b.file ? [fileWord(b.file), b.line ? ` line ${b.line}, ` : ', '] : [];
  const acts = [];
  if (b.file) acts.push(['Show', () => showBuildError(), `Go to line ${b.line || 1} of ${b.file}`]);
  if (b.file) acts.push(['Show the LaTeX', () => showBuildError(true), 'Open the LaTeX at that line']);
  const fix = b.fix && FILES[b.fix.file] && fixText(b.fix);
  if (fix) acts.push(['Fix', () => previewTexts(b.fix.label, { [b.fix.file]: fix }, b.fix.label, 'Changed.'), `${b.fix.label}: you see the change first`]);
  acts.push(['What to do', () => openPanel('repair'), 'What is wrong, what changed since the last PDF, and ways to mend it']);
  strip('build', [b.built ? 'PDF built, but ' : 'PDF not built: ', ...place, b.message + '.'], acts, { rank: 1 });
}
document.addEventListener('build-state', (e) => { if (!['error', 'running'].includes(e.detail.state)) unstrip('build'); });
