// A conversion takes up to a minute, and its window can be closed meanwhile:
// it goes on, says so, and says at the end what it wrote and where.  Opened
// again, the window shows how far it is.
'use strict';

// run: { file, paper, box (its lines in the window), done, seen }
const CONVERTING = { run: null };
const paperBoxOpen = () => !$('#paperbox').hidden;

function conversionBegins(file, box) {
  CONVERTING.run = { file, paper: DOC.paper, box, done: false, seen: true };
  unstrip('converted');
  return CONVERTING.run;
}
// The lines of a conversion that runs, or that ended while the window was closed.
function conversionBox(go) {
  const run = CONVERTING.run;
  if (!run || run.paper !== DOC.paper || (run.done && run.seen)) return el('div');
  if (run.done) { run.seen = true; unstrip('converted'); }
  run.go = go;
  go.disabled = !run.done;
  return run.box;
}
function conversionEnds(run, text, wrote) {
  run.done = true;
  if (run.go) run.go.disabled = false;
  if (paperBoxOpen() && run.box.isConnected) return;
  run.seen = false;
  strip('converted', text, DOC && DOC.paper === run.paper ? [[wrote ? 'Show it' : 'Show why', () => openPaper(), 'The answer of the conversion']] : [], { rank: 2 });
}
// (closed by Esc, its cross or a click beside it)
new MutationObserver(() => {
  const run = CONVERTING.run;
  if (run && !run.done && !paperBoxOpen()) toast(`The conversion goes on: ${run.file}. You are told when it is written`);
}).observe($('#paperbox'), { attributes: true, attributeFilter: ['hidden'] });
