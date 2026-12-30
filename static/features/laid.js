// The paper is laid out ahead of the reader.
//
// The browser lays out only the blocks near the window (content-visibility in
// style.css), which keeps typing quick in a long paper.  A fast scroll ran ahead
// of that and showed an empty page.  So, while nothing else happens, the blocks
// are laid out a few at a time, the nearest first, and their colours and lines
// measured; and while the paper scrolls, the pages laid out stay drawn.  A letter
// typed ends that.  (What a block is told here holds for good: to change it
// back and forth costs a new style for all that is in the block; for a page it
// costs nothing.)
'use strict';
(() => {
  const QUIET = 700, STEP = 12;            // ms without a key, a click or a scroll; ms of work at a time
  const root = document.documentElement;
  let busy = 0, timer = 0, scrolling = 0, running = false;
  const fresh = (page) => [...page.children].filter((b) => b.classList.contains('seg') && !b.classList.contains('laid'));
  const all = () => document.body.classList.contains('two') || document.body.classList.contains('diffing');
  const soon = (ms = QUIET) => { clearTimeout(timer); timer = setTimeout(next, ms); };

  function next() {
    if (running || all() || document.hidden) return;
    const wait = QUIET - (performance.now() - busy);
    if (wait > 0) return soon(wait);
    // the page nearest to the window that has a block not laid out yet
    let page = null, far = Infinity;
    for (const p of document.querySelectorAll('#doc > .page')) {
      if (p.classList.contains('known') && !fresh(p).length) continue;
      const r = p.getBoundingClientRect(), d = r.top > innerHeight ? r.top - innerHeight : Math.max(0, -r.bottom);
      if (d < far) { far = d; page = p; }
    }
    if (!page) return;
    running = true;
    requestIdleCallback(() => {
      page.classList.add('laying');
      const t0 = performance.now(), some = [];
      for (const b of fresh(page)) {
        some.push(b);
        b.classList.add('laid');
        if (b.getBoundingClientRect() && performance.now() - t0 > STEP) break;
      }
      if (!fresh(page).length) page.classList.add('known');
      document.dispatchEvent(new CustomEvent('blocks-laid', { detail: some }));
      // (a frame later the browser knows the height of the page, and keeps it)
      requestAnimationFrame(() => requestAnimationFrame(() => {
        page.classList.remove('laying');
        running = false; soon(0);
      }));
    }, { timeout: 500 });
  }
  const still = () => { clearTimeout(scrolling); scrolling = 0; root.classList.remove('scrolling'); };
  addEventListener('scroll', () => {
    busy = performance.now();
    if (!scrolling) root.classList.add('scrolling');
    clearTimeout(scrolling); scrolling = setTimeout(still, 1500);
    soon();
  }, { passive: true });
  for (const t of ['keydown', 'pointerdown', 'beforeinput']) addEventListener(t, () => { busy = performance.now(); soon(); }, { capture: true, passive: true });
  addEventListener('beforeinput', () => { if (scrolling) still(); }, { capture: true, passive: true });
  document.addEventListener('paper-drawn', () => soon());
  document.addEventListener('visibilitychange', () => soon());
})();
