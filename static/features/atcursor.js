// Commands asked for where they cannot act at the cursor: in a line of a game, in
// a cell of a table, in a formula, in the LaTeX view, or with no cursor in the
// text. Each does what it can there, or says in one sentence why not. The keys
// (the handler of keys in app.js, FIGPAGE and TABLEPAGE) and the search
// (frame.js) both ask here, so a command does the same either way.
const ATCURSOR = (() => {
  const defOf = (id) => ACTION_DEFS.find((d) => d[0] === id);
  const nameOf = (id) => (defOf(id) ? shortName(id, defOf(id)[1]) : 'This command');
  // the text command that a key stands for
  const ofKey = (k) => (ACTION_DEFS.find((d) => d[2] === 'text' && (USER_KEYS[d[0]] || d[3] || []).includes(k)) || [])[0];
  // what is meant for the whole figure or table when the cursor is in it
  const OF_FIGURE = /^(addblock|delblock|blockmenu|moveup|movedown|moveparaup|moveparadown|revertblock|figedit)$/;
  // what a cell of a table takes as the text does
  const IN_CELL = /^(bold|emph|italic|mono|math|cite|ref|spellfix|spelllist|linestart|lineend|selstart|selend|delback|deltospace)$/;
  // these change the looks or act on the formula itself: it stays open
  const WITH_FORMULA = /^(save|find|theme.*|colourblind|text(smaller|bigger|reset)|chat-add|diagram.*|showthing|src-definition)$/;

  // what a line of a game does with these keys itself (gameKey), or the browser
  const OWN_IN_LINE = /^(deleteline|duplicate|cut|copyline|linestart|lineend|selstart|selend|delback|deltospace|expand)$/;
  // keys that a page with no cursor in it leaves to the browser
  const BROWSERS = /^(linestart|lineend|selstart|selend|expand)$/;
  // a command of the line, chosen in the search: as if its key were pressed
  function pressed(ta, id) {
    if (id === 'deltospace') { const a = ta.selectionStart, from = ta.value.slice(0, a).search(/\S*\s*$/); srcReplace(ta, from, ta.selectionEnd, ''); return; }
    const m = /^(C-)?(M-)?(S-)?(.+)$/.exec(keysOfAct('src-' + id.replace('copyline', 'copy'))[0] || '');
    if (m) ta.dispatchEvent(new KeyboardEvent('keydown', { key: m[4], ctrlKey: !!m[1], altKey: !!m[2], shiftKey: !!m[3], bubbles: true, cancelable: true }));
  }

  // the cursor on a figure: in its caption, or on the figure itself
  function toFigure(seg) {
    const at = seg.edit || seg.el;
    if (!at) return;
    if (seg.edit) seg.edit.focus({ preventScroll: true });
    const r = document.createRange(); r.selectNodeContents(at); r.collapse(!seg.edit);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }

  // A text command while the cursor is in a game or a table on the page. False:
  // it runs in the cell as it would in the text.
  function inFigure(id) {
    const seg = FV.seg, cells = FV.tab === 'cells';
    if (cells && IN_CELL.test(id)) return false;
    if (OF_FIGURE.test(id)) {
      FIGPAGE.leave('figure');
      if (id === 'figedit') { openFigure(seg); return true; }
      toFigure(seg);
      defOf(id)[4]();
      return true;
    }
    if (!cells && FV.at && OWN_IN_LINE.test(id) && id !== 'expand') { pressed(FV.at.ta, id); return true; }
    toast(id === 'math' && !cells ? 'In a line of a game, type $ for a formula' : `${nameOf(id)}: for the text of the paper, not for ${cells ? 'a cell of a table' : 'a line of a game'}`);
    return true;
  }

  // A text command while the LaTeX is shown
  function inLatex(id) {
    const ta = $('#srcta');
    if (/^(cite|ref)$/.test(id) && !ta.readOnly) {
      const name = id === 'cite' ? 'cite' : !DOC.cref || DOC.cref.loaded !== false ? 'cref' : 'ref', at = ta.selectionStart + name.length + 2;
      ta.focus({ preventScroll: true });
      srcReplace(ta, ta.selectionStart, ta.selectionEnd, `\\${name}{}`);
      ta.setSelectionRange(at, at);
      compUpdate(true);          // the list of keys, as when it is typed
      return;
    }
    toast(`${nameOf(id)}: only in the paper. ${keyOfAct('source')} goes back to it`);
  }

  function latexKey(e, k) {
    const id = ofKey(k);
    if (!id || e.defaultPrevented || SOURCE_KEYS[k] || GLOBAL_KEYS[k] || id === 'expand') return false;
    e.preventDefault();
    inLatex(id);
    return true;
  }

  // whether there is a place in the text for a command
  function hasPlace() {
    const a = document.activeElement, n = getSelection().focusNode;
    return !!(n && hostOf(n)) || !!(a && a.closest && a.closest('#doc .seg textarea, #doc .seg input'));
  }
  const nowhere = () => toast('Put the cursor in the text first', 'error');

  // A key of a text command pressed where no text is written. True: dealt with.
  function key(e, k) {
    const id = ofKey(k), t = e.target;
    if (!id || e.defaultPrevented || !DOC || !ORDER.length || SRC.on || DIFF.on || topDialog() || document.body.classList.contains('referee')) return false;
    if (BROWSERS.test(id) || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || !(t === document.body || t.closest('#doc'))) return false;
    e.preventDefault();
    const box = t.closest('#doc .seg.figure, #doc .seg.table'), seg = box === t && segOf(box);
    if (seg && OF_FIGURE.test(id)) { toFigure(seg); defOf(id)[4](); } else nowhere();
    return true;
  }

  // A formula or footnote is being written: what is written is kept and the box
  // closes before the command. False: it could not be kept, and that is said.
  function formulaKept(id, run) {
    if ($('#drawer').hidden || !drawerChip || !$('#figview').hidden || run.inField || run.cancels || WITH_FORMULA.test(id)) return true;
    if (/^(cite|ref)$/.test(id) && drawerChip.classList.contains(id)) return true;      // (another pick for this one)
    if ($('#drawer-src').value.trim() || !drawerFresh) applyDrawer(false); else closeDrawer(false);
    return !drawerChip;
  }

  // A command chosen in the search, which has given the cursor back already
  function run(id, fn) {
    const d = defOf(id), text = d && d[2] === 'text', a = document.activeElement;
    if (a && a.matches('#doc input, #doc .titleedit')) a.blur();        // the title or a name being written: it is kept
    if (SRC.on) { if (text) inLatex(id); else fn(); return; }
    if (!formulaKept(id, fn)) return;
    // another pick for the reference or citation that is open: there is no cursor in the text, the box is the place
    if (/^(cite|ref)$/.test(id) && !$('#drawer').hidden && drawerChip && drawerChip.classList.contains(id)) { fn(); return; }
    if (FV.page) {
      if (text) { if (inFigure(id)) return; } else if (!/^(undo|redo|save|theme.*|colourblind)$/.test(id)) FIGPAGE.leave('figure');
    } else if (text && !DIFF.on && !document.body.classList.contains('referee') && !hasPlace()) {
      const seg = segOf(document.activeElement);
      if (!seg || !OF_FIGURE.test(id)) { nowhere(); return; }
      toFigure(seg);
    }
    fn();
  }
  return { run, key, latexKey, inFigure, ofKey, IN_CELL, OWN_IN_LINE };
})();
