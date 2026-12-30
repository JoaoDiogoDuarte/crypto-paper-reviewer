// The line before a formula that does not fit on it.
//
// A formula breaks only after a relation or an operator, so a long piece of one
// goes to the next line whole, and the browser stretches the short line it
// leaves behind over the full width, with wide gaps between its words.  CSS
// cannot leave one line of a paragraph as it is, but a line that ends in a line
// break is not stretched: where the browser broke the line anyway, and the gaps
// would be wide, the break is made a real one.  It stands inside the formula's
// chip, which is not text of the paper, and no other line moves for it.
'use strict';
(() => {
  const ROOM = 0.12;                       // of the line, left empty: less is stretched as ever
  const BLOCKS = '.para:not(.seg), .caption';   // (the box of a paragraph has the class too)
  const due = new Set(), seen = new WeakSet();
  let frame = 0;
  const has = (p) => !!p.querySelector('.chip.math:not(.display) .katex-html > .base');
  const formulas = (p) => [...p.querySelectorAll('.chip.math:not(.display)')].filter((c) => c.querySelector('.katex-html > .base'));

  // All paragraphs that are due together: each step reads all of them or writes all
  // of them, so that the page is laid out three times, not three times for each.
  function measure(all) {
    for (const p of all) for (const b of p.querySelectorAll('.lineends')) b.remove();
    const starts = [];
    for (const p of all) {
      if (!p.isConnected || !p.getClientRects().length || getComputedStyle(p).textAlign !== 'justify') continue;
      const boxes = new Map();
      for (const c of formulas(p)) {
        const box = c.closest('.li') || p;
        if (!boxes.has(box)) {
          const st = getComputedStyle(box), b = box.getBoundingClientRect();
          boxes.set(box, { left: b.left + parseFloat(st.paddingLeft) + parseFloat(st.borderLeftWidth), right: b.right - parseFloat(st.paddingRight), top: b.top });
        }
        const { left, right, top } = boxes.get(box);
        for (const base of c.querySelectorAll('.katex-html > .base')) {
          const r = base.getBoundingClientRect();
          // the first piece on a line that is not the first of its paragraph
          if (r.left <= left + 1.5 && r.top >= top + 4) starts.push({ base, left, right });
        }
      }
    }
    for (const s of starts) {
      s.end = document.createElement('span');
      s.end.className = 'lineends';
      s.base.before(s.end);
    }
    // where the words of the line before end, now that they are not stretched
    // (at the start of a line: that one had a break of its own)
    const gone = starts.filter((s) => {
      const at = s.end.getClientRects()[0];
      return !at || at.left <= s.left + 1.5 || s.right - at.left < ROOM * (s.right - s.left);
    });
    for (const s of gone) s.end.remove();
  }
  const now = () => { frame = 0; const all = [...due]; due.clear(); measure(all); };
  function soon(p) {
    due.add(p);
    if (!frame) frame = requestAnimationFrame(now);
  }
  // While someone types, nothing is measured: that would hold up every letter.  The
  // lines above the cursor stay as they are; a break below it, where the words
  // move, goes at once, and the pause after the typing sets them anew.
  const typed = new Set();
  let typing = 0, pause = null;
  // (told before the letter is there: the observer below runs ahead of the input event of a real key)
  $('#doc').addEventListener('beforeinput', (e) => { if (/^(insertText|insertCompositionText|deleteContent)/.test(e.inputType)) typing = performance.now(); }, true);
  $('#doc').addEventListener('input', () => { typing = performance.now(); }, true);
  function later(p) {
    const at = getSelection().focusNode;
    for (const b of p.querySelectorAll('.lineends')) if (!at || !(b.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING)) b.remove();
    typed.add(p);
    clearTimeout(pause);
    pause = setTimeout(() => { for (const x of typed) soon(x); typed.clear(); }, 350);
  }
  // (as wide as when it was measured, a paragraph that comes back into view stays as it is)
  const close = new WeakSet(), widths = new WeakMap(), widthOf = (p) => Math.round(p.getBoundingClientRect().width * 2);
  const sizes = new ResizeObserver((all) => { for (const e of all) { const w = widthOf(e.target); if (widths.get(e.target) !== w) { widths.set(e.target, w); soon(e.target); } } });
  const near = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) { close.add(e.target); sizes.observe(e.target); } else { close.delete(e.target); sizes.unobserve(e.target); } }, { rootMargin: '300px 0px' });
  document.addEventListener('blocks-laid', (e) => { for (const x of e.detail) for (const p of x.querySelectorAll(BLOCKS)) if (seen.has(p) || has(p)) { watch(p); widths.set(p, widthOf(p)); soon(p); } });
  function watch(p) {
    if (seen.has(p) || !has(p)) return;
    seen.add(p); near.observe(p);
  }
  document.addEventListener('paper-drawn', () => {
    for (const p of $('#doc').querySelectorAll(BLOCKS)) {
      if (seen.has(p) || !has(p)) continue;
      watch(p);
      const r = p.getBoundingClientRect();
      if (r.bottom > 0 && r.top < innerHeight) soon(p);        // in view: in this very frame
    }
  });
  // a formula of it drawn anew, or another edit than a letter: before the next frame shows
  new MutationObserver((all) => {
    for (const m of all) {
      const n = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if ([...m.addedNodes, ...m.removedNodes].every((x) => x.nodeType === 1 && x.classList.contains('lineends')) && m.type === 'childList') continue;
      const p = n && n.closest(BLOCKS);
      if (!p || (!seen.has(p) && !has(p))) continue;
      watch(p);
      if (performance.now() - typing < 50) later(p); else soon(p);
    }
  }).observe($('#doc'), { childList: true, subtree: true, characterData: true });
  // A font came: what is near the window is measured with it now, the rest when it
  // comes near (all at once held up the first seconds of a long paper).
  document.fonts.addEventListener('loadingdone', () => { for (const p of $('#doc').querySelectorAll(BLOCKS)) if (seen.has(p)) { widths.delete(p); if (close.has(p)) soon(p); } });
})();
