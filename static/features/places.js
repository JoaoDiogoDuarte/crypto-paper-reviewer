// A list (checks, Submission, a card, a search) keeps the offsets of what it
// found.  The text may have changed since: before a list goes to a place, the
// place is looked for in the text as it is now.
'use strict';

// The offset in `now` of what stands at `at` in `then`, or -1 when it is gone
function placeNow(then, now, at) {
  if (then === now || typeof then !== 'string' || typeof now !== 'string') return at;
  const many = Math.min(then.length, now.length);
  let top = 0, tail = 0;
  while (top < many && then[top] === now[top]) top++;
  while (tail < many - top && then[then.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const a = then.lastIndexOf('\n', at - 1) + 1, z = then.indexOf('\n', at), end = z < 0 ? then.length : z;
  if (end < top) return at;
  if (a > then.length - tail) return at + now.length - then.length;
  // between two changes, or in one: the same line, nearest to where it was
  const line = then.slice(a, end), lead = then.slice(0, a).split('\n').length, all = [];
  now.split('\n').reduce((i, l, k) => { if (l === line) all.push([Math.abs(k + 1 - lead), i]); return i + l.length + 1; }, 0);
  if (!line.trim() || !all.length) return -1;
  all.sort((x, y) => x[0] - y[0]);
  return all[0][1] + at - a;
}

// The .bib files that the LaTeX view holds, without edits, as they are on disk
// now: another program may have written them.  names: which of them to look at.
async function besideNow(names) {
  for (const n of names) {
    const x = !FILES[n] && SRC.extra[n], was = x && x.disk;
    if (!x || x.truncated || x.text !== x.disk || SAVING) continue;
    const r = await fetch('/api/srcfile?name=' + encodeURIComponent(n)).catch(() => null), d = r && r.ok ? await r.json() : null;
    if (!d || d.truncated || d.text === was || SRC.extra[n] !== x || x.text !== was || x.disk !== was || SAVING) continue;
    takeDisk({ [n]: { text: d.text, disk: d.text, base: d.hash } });
    if (SRC.on && SRC.name === n) {
      const ta = $('#srcta'), at = Math.max(0, placeNow(was, d.text, ta.selectionStart)), top = ta.scrollTop;
      srcLoad(d.text); paintSource(); ta.setSelectionRange(at, at); ta.scrollTop = top;
    }
  }
}
