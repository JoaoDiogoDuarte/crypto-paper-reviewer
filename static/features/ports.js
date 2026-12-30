// One paper, several ports: the browser keeps unsaved words per port, and a
// second program is on another one (features/running.py).
'use strict';

// Open… of a paper that another program has open: this window goes to that
// one, so that the paper's unsaved words stay in one place.
function goToProgram(d) {
  if (!d || !d.port) return false;
  writeDraft();
  forgetDocument();
  DRAFT.last = '';           // (what was left unsaved here waits here, as when the paper changes in one program)
  location.assign(`${location.protocol}//${location.hostname}:${d.port}/`);
  return true;
}

const PORTS = { path: null };
async function sayKept() {
  const path = DOC && !DOC.noPaper ? DOC.path : null;
  if (!path || path === PORTS.path) return;
  PORTS.path = path;
  unstrip('ports');
  const d = await fetch('/api/running/kept').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!d || !DOC || DOC.path !== path || !d.kept.length) return;
  const taken = d.kept.every((x) => x.taken);
  strip('ports', `This paper has words from another window that were not saved. This window cannot show them. ${taken
    ? `Port ${d.kept[0].port}, where they are kept, is in use by another program. When that one has ended, close this window and start the editor on this paper again to get them back.`
    : 'To get them back: save here, close this window and start the editor on this paper again.'}`, [['OK', () => unstrip('ports')]], { rank: 2 });
}
document.addEventListener('paper-drawn', sayKept);
