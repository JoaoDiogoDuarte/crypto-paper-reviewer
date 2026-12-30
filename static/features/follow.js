// Undo when a co-author's text came in between.  Each step of the undo holds the
// whole text of every file, as it was here.  When the page then follows the disk
// (Get them, a git pull in a terminal), going back to such a step would take the
// words of the co-author out as well, without a word, and the next save would
// write that.  So what came in is put into a step before it is gone back to:
// Ctrl+Z takes back what was typed here, and nothing else.
'use strict';
const FOLLOW = (() => {
  // came: [{ name, was, now }], the files the page has just taken from disk.
  // Only noted here; most steps are never gone back to.
  function mark(came) {
    if (!came.length) return;
    for (const list of [HISTORY.undo, HISTORY.redo, ...(HISTORY.aside ? [HISTORY.aside.undo, HISTORY.aside.redo] : [])])
      for (const step of list) {
        if (!step.late) Object.defineProperty(step, 'late', { value: [], configurable: true });
        step.late.push(...came);
      }
  }
  // Where both changed the same words, those of the co-author stay.
  function into(text, { was, now }) {
    if (text === was || text === now) return now;
    const parts = MERGE.parts(was, text, now), out = MERGE.text(parts, Object.fromEntries(parts.map((p, i) => [i, p.by === 'clash' ? 'theirs' : null])));
    return out === null || MERGE.broken(text, now, out).length ? now : out;
  }
  function step(texts) {
    if (!texts || !texts.late) return texts;
    for (const c of texts.late) if (typeof texts[c.name] === 'string') texts[c.name] = into(texts[c.name], c);
    delete texts.late;
    return texts;
  }
  return { mark, step, into };
})();
