// F6 and Shift+F6: the keyboard goes round the parts of the window, and finds
// each as it was left: the text, the left column, the PDF, the right side, the
// strip, the header.  What is not shown is passed over.
//
//   goPart(name)     the focus into one part: 'left', 'panel', ...
//
// What is opened from the keyboard takes the focus; what is opened with the
// mouse leaves the cursor in the text.
'use strict';
const PARTS = [
  { name: 'text', says: 'The text' },
  { name: 'left', says: 'The left column', box: '#sidebar', on: () => (SRC.on ? shown($('#srcfiles')) : sidebarOpen()) },
  { name: 'pdf', says: 'The PDF', box: '#pdfside', first: '.pdf-pages' },
  { name: 'panel', says: 'The right side', box: '#panel' },
  { name: 'strip', says: 'The message', box: '#banner', first: '.banner-act' },
  { name: 'header', says: 'The header', box: '#bar', first: '#searchbtn' },
];
{
  // (the LaTeX view has its files where the left column stands)
  const boxOf = (p) => (!p.box ? null : p.name === 'left' && SRC.on ? $('#srcfiles') : $(p.box));
  const isOn = (p) => !p.box || (p.on ? p.on() : !!boxOf(p) && !boxOf(p).hidden && shown(boxOf(p)));
  const usable = (e) => !!e && e.isConnected && !e.disabled && shown(e) && e.checkVisibility();      // (a field in a closed part has a place, and cannot take the focus)
  const partOf = (e) => PARTS.find((p) => boxOf(p) && boxOf(p).contains(e)) || PARTS[0];
  let was = PARTS[0];              // the part that had the keyboard last: what goes away with the focus in it leaves it nowhere
  document.addEventListener('focusin', (e) => {
    const p = was = partOf(e.target);
    // (in the text the cursor is kept by app.js; a field in it, or the formula box, is kept here)
    p.last = p.box || !e.target.isContentEditable ? e.target : null;
  });
  function intoText() {
    if (SRC.on) { $('#srcta').focus({ preventScroll: true }); return; }
    const last = PARTS[0].last;
    if (usable(last) && last.matches('#doc *, #drawer *, #findbar *')) { last.focus({ preventScroll: true }); return; }
    caretBack();
    if ($('#doc').contains(document.activeElement)) return;
    // no cursor yet: the start of the first text in view
    const seg = ORDER.find((s) => s.edit && s.edit.isContentEditable && s.el.isConnected && s.el.getBoundingClientRect().bottom > chromeBottom() + 4);
    if (!seg) return;
    seg.edit.focus({ preventScroll: true });
    const r = document.createRange(); r.selectNodeContents(seg.edit); r.collapse(true);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }
  function into(p) {
    if (!p.box) { intoText(); return; }
    const box = boxOf(p), all = [...box.querySelectorAll(FOCUSABLE)].filter((e) => usable(e) && e.tabIndex >= 0);
    if (p.name === 'left' && !SRC.on) {
      // the line of the section you are in is marked, and the arrows go on from it
      const field = $('#sb-filter');
      if (!field.hidden) {
        field.focus({ preventScroll: true });
        if (SIDEBAR.sel < 0) SIDEBAR.sel = SIDEBAR.items.findIndex((it) => it.row.classList.contains('current'));
        markSidebar();
        return;
      }
    }
    const e = usable(p.last) && box.contains(p.last) ? p.last
      : box.id === 'srcfiles' ? box.querySelector('.srcfile.current') || all[0]
      : (p.first && all.find((x) => x.matches(p.first)))
        || all.find((x) => /^(TEXTAREA|INPUT|SELECT)$/.test(x.tagName)) || all.find((x) => !x.closest('.panel-head, .sb-tabs')) || all[0];
    if (e) e.focus({ preventScroll: true }); else { box.tabIndex = -1; box.focus({ preventScroll: true }); }
    if (e && !e.closest('#bar, #banner')) e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function goPart(name) { const p = PARTS.find((x) => x.name === name); if (p && isOn(p)) { into(p); announce(p.says); } }
  function round(dir) {
    if (topDialog()) return;          // a question keeps the keyboard until it is answered
    closePopovers();
    const a = document.activeElement, n = PARTS.length;
    let at = PARTS.indexOf(a && a !== document.body ? partOf(a) : was);
    do at = (at + dir + n) % n; while (!isOn(PARTS[at]));
    goPart(PARTS[at].name);
  }
  window.goPart = goPart;
  const next = () => round(1), back = () => round(-1);
  for (const f of [next, back]) { f.inField = true; f.inSource = true; }
  ACTION_DEFS.push(['part-next', 'Go to the next part of the window: text, left column, right side, header', 'global', ['F6'], next],
    ['part-prev', 'Go to the previous part of the window', 'global', ['S-F6'], back]);
  applyKeymap();

  // Enter on a word of the header (the keys of a panel: addPanel)
  for (const id of ['reviewbtn', 'chatbtn']) $('#' + id).addEventListener('click', (e) => { if (!e.detail && e.isTrusted && PANELS.shown) goPart('panel'); });

  // the tabs of a side, and Continuous, Pages and PDF: the arrows go along them
  document.addEventListener('keydown', (e) => {
    if (!/^Arrow(Left|Right)$/.test(e.key) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const list = e.target.closest && e.target.closest('.sb-tabs, .panel-tabs, #views');
    if (!list) return;
    const all = [...list.querySelectorAll('button')].filter(usable), i = all.indexOf(e.target);
    e.preventDefault();
    all[(i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length].focus();
  });
}
