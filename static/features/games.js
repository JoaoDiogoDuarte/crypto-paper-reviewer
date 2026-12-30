// Games are written on the page: "/game" makes a figure with one game and puts
// the cursor in its first line; a click on a line of a game does the same.
//
// The editor is the one of the figure window (FV in app.js): its body is moved
// into the figure's block while one writes there (FV.page), and goes back
// after.  The page's text follows it (sync), and each step of it is a step of
// the paper's own undo, which remembers the line (place) and opens it again.
'use strict';

const FIGPAGE = FIGURE_PAGE = (() => {
  const BODY = $('#fv-body'), FOOT = $('#fv-foot');      // (found by themselves, also when the page was drawn over them)
  let last = '', was = '', asWas = null, asPlace = null, host = null, busy = false, nth = 0;
  // Where the tools have no room at the right of the line they stand at its left.
  // at the lower end of the window the strip comes into view with its line
  function showFoot() {
    const line = FV.at && FV.at.ta && FV.at.ta.closest('.gline, .gname');
    if (!line || FOOT.hidden || !FOOT.offsetHeight || !BODY.contains(line)) return;
    const over = FOOT.getBoundingClientRect().bottom + 10 - innerHeight, r = line.getBoundingClientRect();
    const top = $('#chrome').getBoundingClientRect().bottom;
    if (over > 0 && r.bottom <= innerHeight && r.top - over > top + 40) scrollBy(0, over);
  }
  function placeFoot() {
    const row = FV.at ? FV.at.ta : FV.edge && gameRowOf(FV.games.indexOf(FV.edge.g), FV.edge.li), game = host && row && row.closest('.game');
    const tools = $('#gf-tools'), show = $('#gf-show');
    let left = 0, width = 0, flip = 0;
    if (game) {
      const h = host.getBoundingClientRect(), r = game.getBoundingClientRect();
      width = r.width;
      left = Math.max(0, r.left - h.left);
      const taken = tools.offsetWidth + 10, room = h.width - left;
      if (room < taken + (FV.at ? 180 : 330)) {
        if (left >= taken) { flip = room; left -= taken; } else left = Math.max(0, h.width - taken - (FV.at ? 180 : 330));
      }
    }
    FOOT.style.marginLeft = left + 'px';
    FOOT.style.minWidth = flip ? '' : width + 'px';
    show.style.flex = flip ? `0 0 ${flip}px` : '';
    FOOT.classList.toggle('flip', !!flip);
    FOOT.classList.toggle('under', !!game);
  }
  BODY.addEventListener('input', () => { if (FV.page) showFoot(); });
  const sizes = new ResizeObserver(() => { placeFoot(); showFoot(); });
  const home = () => { $('#figview > .fv-head').after(BODY, FOOT); };
  const floats = (file) => ORDER.filter((s) => s.file === file && (s.kind === 'figure' || s.kind === 'table'));
  const pictureBox = (seg) => seg.el && seg.el.querySelector(':scope > div:first-child');
  // (the caption of a table may stand above it)
  const atPicture = (seg, ...nodes) => { const box = pictureBox(seg), c = box.firstElementChild; if (c && c.matches('.caption')) c.after(...nodes); else box.prepend(...nodes); };
  const above = (seg) => !!seg.edit && pictureBox(seg).firstElementChild === seg.edit.parentElement;
  const PICTURES = ':scope > img, :scope > .tabular-preview, :scope > .game-preview, :scope > .small';

  const page = {
    get host() { return host; },
    // whether this figure can be written on the page
    can: (seg) => !!seg && (seg.kind === 'figure' || seg.kind === 'table') && !DIFF.on && !DIFF_SHOWN && !SRC.on && !!pictureBox(seg) && !!page.mode(seg),
    // what is written there: 'games', 'cells' (tables.js) or null
    mode(seg) { const src = segSource(seg); return seg.kind === 'figure' && parseGames(src).length ? 'games' : TABLEPAGE.why(src) === null ? 'cells' : null; },

    // at: { gi, li, caret }, or { cell: [table, row, cell], caret } in a table
    open(seg, at) {
      if (FV.page) page.leave();
      if (!page.can(seg)) return false;
      busy = true;
      clearTimeout(typingSnap); typingSnap = null;      // what is typed here is a step of its own
      flushEdits();
      const cells = page.mode(seg) === 'cells';
      Object.assign(FV, { seg, src: segSource(seg), undo: [], redo: [], lastEditor: null, dragIndex: -1, at: null, sel: null, edge: null, latexEdited: false, tab: cells ? 'cells' : 'games' });
      FV.orig = last = was = FV.src;
      FV.games = cells ? [] : parseGames(FV.src);
      FV.tables = cells ? L.parseTabulars(FV.src) : [];
      host = el('div', 'figpage');
      if (cells) host.append(TABLEPAGE.bar, BODY); else host.append(BODY, FOOT, NEXTGAME.bar);
      host.classList.toggle('cells', cells);
      for (const t of ['beforeinput', 'input', 'paste', 'copy', 'cut', 'click', 'dblclick', 'drop']) host.addEventListener(t, (e) => {
        e.stopPropagation();                            // the paper's own keys and edits stay out of it
        if (t === 'input') { lastTyping = Date.now(); markEditedSoon(); }
      });
      atPicture(seg, host);
      seg.el.classList.add('writing');
      seg.el.classList.remove('figfocus');
      FV.page = page;
      nth = floats(seg.file).indexOf(seg);
      if (cells) { showFigTab('cells'); TABLEPAGE.enter(at); busy = false; return true; }
      // an empty last line that the cursor was in shows again
      roomFor(FV.games[at.gi], at.li);
      showFigTab('games');
      const g = FV.games[Math.min(at.gi, FV.games.length - 1)], lines = typedLines(g);
      if (at.li < 0 && g.title !== null) editGameLine(g, -1, at.caret);
      else if (!lines.length) firstGameLine(g);
      else editGameLine(g, lines.includes(at.li) ? at.li : lines[lines.length - 1], at.caret);
      busy = false;
      return true;
    },

    // the strip with the line typeset stands under its game, from the game's left edge
    foot() {
      sizes.disconnect();
      if (host) for (const n of [host, ...BODY.querySelectorAll('.game')]) sizes.observe(n);
      NEXTGAME.marks();
      placeFoot();
      showFoot();
    },

    // the figure's source as it is written now goes into the page's text
    sync() {
      const seg = FV.seg;
      if (!seg || SRC.on || DIFF_SHOWN) return;
      if (FV.tab === 'cells' && asWas === null) TABLEPAGE.read();
      const src = asWas === null ? figureWithEdits() : asWas;
      if (src === last) return;
      last = src;
      seg.figSrc = src;
      seg.parts = L.captionParts(src) || { prefix: src, caption: '', suffix: '' };
      seg.touched = true;
    },
    // a step of undo: the text as it was before the change, and where the cursor was
    step(draft) {
      asWas = draft.src; asPlace = draft.at;
      try { snapshot(); } finally { asWas = asPlace = null; }
    },
    place() {
      const seg = FV.seg;
      return { file: seg.file, n: nth, at: asPlace || (FV.tab === 'cells' ? TABLEPAGE.place() : cursorPlace()) || { gi: 0, li: 0, caret: 'end' } };
    },
    // after an undo: the editor again, where that step was
    back(p) {
      const seg = floats(p.file)[p.n];
      return !!seg && page.open(seg, p.at);
    },
    // the editor goes, the text stays (the page is drawn again)
    off() {
      if (!FV.page) return;
      busy = true;
      compClose();
      if (FV.tab === 'cells') TABLEPAGE.away();
      dropFigureDrawer();
      FV.page = null;
      home();
      BODY.textContent = '';
      FOOT.hidden = true;
      sizes.disconnect();
      FOOT.style.marginLeft = FOOT.style.minWidth = ''; FOOT.classList.remove('under', 'flip'); $('#gf-show').style.flex = '';
      host.remove(); host = null;
      if (FV.seg.el) FV.seg.el.classList.remove('writing');
      Object.assign(FV, { seg: null, at: null, sel: null, edge: null, lastEditor: null, latexEdited: false });
      busy = false;
    },
    // to: 'figure', 'caption' or nothing (the cursor is elsewhere already)
    leave(to) {
      if (!FV.page || busy) return;
      const seg = FV.seg;
      busy = true;
      if (FV.at) {
        const { g, l, ta } = FV.at, lines = typedLines(g);
        // an empty last line was only the place to go on
        const drop = l && !ta.value.trim() && lines.length > 1 && g.lines.indexOf(l) === lines[lines.length - 1];
        leaveGameLine();
        if (drop) removeGameLines(g, g.lines.indexOf(l), g.lines.indexOf(l));
      }
      if (FV.tab === 'cells') TABLEPAGE.tidy();
      page.sync();
      const trouble = gameTrouble(), changed = last !== was, src = last;
      page.off();
      if (changed) draw(seg, src);
      markEdited();
      if (trouble) toast(trouble, 'error');
      if (to === 'figure') focusFigure(seg);
      else if (to === 'caption') toCaption(seg);
    },
    // past the last line, or above the first title
    edge(dir) { if (dir > 0) page.leave('caption'); },
    // the keys of the paper while the cursor is in a game: true when they stop here
    takes(e, k) {
      if (!host || !host.contains(e.target)) return false;
      if (FV.tab === 'cells') return TABLEPAGE.takes(e, k);
      const own = ACTION_DEFS.find(([id, , , keys]) => (USER_KEYS[id] || keys || []).includes(k));
      if (own && GLOBAL_KEYS[k] && /^(undo|redo|save)$/.test(own[0])) return false;
      if (own && own[0] === 'figedit') { const seg = FV.seg; e.preventDefault(); if (!NEXTGAME.openHops(seg)) { page.leave(); openFigure(seg); } return true; }      // the hops; one game: the window
      if (own && own[0] === 'finder') return false;       // the search lies over the game, which stays
      const text = ATCURSOR.ofKey(k);
      if (text && !e.defaultPrevented && !ATCURSOR.OWN_IN_LINE.test(text)) { e.preventDefault(); return ATCURSOR.inFigure(text); }
      if (!GLOBAL_KEYS[k]) return true;
      page.leave('figure');
      return false;
    },
    focus: (seg) => focusFigure(seg),
    toCaption: (seg) => toCaption(seg),
    captionAbove: (seg) => above(seg),
    get busy() { return busy; },
  };

  // the picture of a figure just written: its games as they were, until the build
  function draw(seg, src) {
    const box = pictureBox(seg), live = previewGames(src) || previewTabular(src);
    if (!box) return;
    if (!live) { for (const i of box.querySelectorAll(':scope > img')) i.classList.add('stale'); return; }
    const old = [...box.querySelectorAll(PICTURES)];
    atPicture(seg, live, el('div', 'small stale-note', 'Preview: the typeset picture appears after the build'));
    for (const n of old) n.remove();
  }

  // An empty line of a cryptocode procedure, before its closing brace: the source
  // has no room for it (LaTeX stops at a blank line there), the editor needs it.
  function roomFor(g, li) {
    if (!g || g.kind !== 'proc' || li !== g.lines.length - 1) return;
    const l = g.lines[li], up = g.lines[li - 1];
    if (l.content.trim() && !/^\s*%[ \t]*\n[ \t]*$/.test(l.content)) return;
    if (!up) {
      const m = /^(\s*%[ \t]*\n)([ \t]*)$/.exec(l.content);
      if (m) l.content = `${m[1]}${m[2]}  \n${m[2]}`;
    } else {
      const end = /\n([ \t]*)$/.exec(up.suffix), before = g.lines[li - 2] ? /[ \t]*$/.exec(g.lines[li - 2].suffix)[0] : /[ \t]*$/.exec(gameLineText(g, up).lead)[0];
      if (end && !l.content) { up.suffix = up.suffix.slice(0, end.index + 1) + (before || end[1]); l.content = '\n' + end[1]; }
    }
    l.edited = true;
  }

  // ---- around the figure: Esc stops on it, Enter goes on below

  function focusFigure(seg) {
    if (!seg.el) return;
    seg.el.tabIndex = -1;
    seg.el.classList.add('figfocus');
    seg.el.focus({ preventScroll: true });
    seg.el.addEventListener('blur', () => seg.el.classList.remove('figfocus'), { once: true });
  }
  const lastPlace = (seg) => (page.mode(seg) === 'cells' ? { cell: [Infinity, Infinity, 0] } : { gi: Infinity, li: Infinity, caret: 'end' });
  function toCaption(seg) {
    if (!seg.edit) { below(seg); return; }
    seg.edit.focus({ preventScroll: true });
    const r = document.createRange(); r.selectNodeContents(seg.edit); r.collapse(false);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    seg.edit.scrollIntoView({ block: 'nearest' });
  }
  function below(seg) {
    structural(() => { insertAfter(seg, PLACEHOLDER); return PLACEHOLDER; });
    if (emptyPlaceholder()) freshPara(caretSeg());
  }
  // Ctrl+End in a paper that ends with a game or a table: the end is that figure,
  // and Enter goes on below it
  addEventListener('keydown', (e) => {
    if (e.key !== 'End' || !e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || !e.target.closest || !e.target.closest('#doc') || DIFF.on || DIFF_SHOWN || SRC.on) return;
    const end = ORDER.filter((x) => !x.removed && x.el && x.el.getClientRects().length && !/^(gap|hidden)$/.test(x.kind) && !(x.edit && (isQuiet(x) || onlyRefs(x.edit)))).pop();
    if (!end || !/^(figure|table)$/.test(end.kind)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (FV.page) page.leave();
    focusFigure(end);
    end.el.scrollIntoView({ block: 'nearest' });
  }, true);
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing || !e.target.closest) return;
    const box = e.target.closest('#doc .seg.figure, #doc .seg.table'), seg = box && segOf(box);
    if (!seg || FV.page || DIFF.on || SRC.on) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.target === box) {
      if (e.key === 'Enter') { stop(); below(seg); }
      else if (e.key === 'ArrowDown' || e.key === 'Tab') { stop(); toCaption(seg); }
      else if (e.key === 'ArrowUp') { stop(); page.open(seg, lastPlace(seg)); }
    } else if (seg.edit && e.target === seg.edit && !COMP.open && !LIST.open) {
      if (e.key === 'Enter') { stop(); below(seg); }
      else if (e.key === 'ArrowUp' && !above(seg) && page.can(seg) && firstRow(seg.edit)) { stop(); page.open(seg, lastPlace(seg)); }
      else if (/^(ArrowDown|Tab)$/.test(e.key) && above(seg) && page.can(seg) && (e.key === 'Tab' || lastRow(seg.edit))) { stop(); page.open(seg, { cell: [0, 0, 0] }); }
    }
  }, true);
  function firstRow(edit) {
    const r = selRange();
    if (!r) return false;
    const c = [...r.getClientRects()].pop(), b = edit.getBoundingClientRect();
    return !c || c.top - b.top < 24;
  }

  function lastRow(edit) {
    const r = selRange();
    if (!r) return false;
    const c = [...r.getClientRects()].pop(), b = edit.getBoundingClientRect();
    return !c || b.bottom - c.bottom < 16;
  }

  // ---- the mouse

  doc.addEventListener('click', (e) => {
    const row = e.target.closest('.game-preview .gline, .game-preview .gname');
    if (!row || e.ctrlKey || e.metaKey || !getSelection().isCollapsed) return;
    const seg = segOf(row);
    if (!page.can(seg) || page.mode(seg) !== 'games') return;
    e.stopPropagation(); e.preventDefault();
    const gi = +row.dataset.game, li = row.dataset.line === undefined ? -1 : +row.dataset.line;
    const g = parseGames(segSource(seg))[gi];
    if (!g) return;
    const text = li < 0 ? g.title || '' : g.lines[li] ? gameLineText(g, g.lines[li]).text : '';
    page.open(seg, { gi, li, caret: gameCaretAt(row, e.clientX, e.clientY, text) });
  }, true);
  // On the typeset picture: the game under the mouse, and about the line.
  // (A second click selects a word in the line; Ctrl+Alt+F has the window.)
  doc.addEventListener('click', (e) => {
    const img = e.target.closest('.seg.figure > div:first-child img');
    if (!img || e.ctrlKey || e.metaKey || e.shiftKey || !getSelection().isCollapsed || e.target.closest('.figpage')) return;
    const seg = segOf(img), src = page.can(seg) && page.mode(seg) === 'games' && segSource(seg);
    if (!src) return;
    e.stopPropagation(); e.preventDefault();
    const games = parseGames(src), lay = L.gameLayout(src, games, multicolEnvs()), r = img.getBoundingClientRect();
    const x = Math.min(.999, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(.999, Math.max(0, (e.clientY - r.top) / r.height));
    // the lines one under the other in the column of the mouse
    const cols = lay.ok ? lay.cols : 1, high = (cell) => cell.reduce((n, gi) => n + typedLines(games[gi]).length + 1.5, 0);
    const rows = lay.ok ? lay.rows : games.map((g, gi) => [[gi]]), tall = rows.map((row) => Math.max(...row.map(high)));
    let left = y * tall.reduce((a, b) => a + b, 0), at = { gi: 0, li: Infinity, caret: 'end' };
    for (let k = 0; k < rows.length; k++) {
      if (left >= tall[k] && k < rows.length - 1) { left -= tall[k]; continue; }
      const cell = rows[k][Math.floor(x * cols)].length ? rows[k][Math.floor(x * cols)] : rows[k].find((c) => c.length);
      for (const gi of cell) {
        const lines = typedLines(games[gi]);
        at = { gi, li: lines.length ? lines[Math.max(0, Math.min(lines.length - 1, Math.floor(left - 1.2)))] : 0, caret: 'end' };
        if (left < lines.length + 1.5) break;
        left -= lines.length + 1.5;
      }
      break;
    }
    page.open(seg, at);
  }, true);
  // a click elsewhere, or the cursor put elsewhere, ends the writing
  const inside = (n) => !host || !n || !n.closest || host.contains(n) || !!n.closest('#comp, #typelist, #drawer, #palette, #searchbtn, #banner, #toast');
  // (while the button is down the focus may go to the page under the mouse: nothing moves before it is up)
  let pressing = false;
  document.addEventListener('mousedown', (e) => {
    const was = host;           // (the click may have opened another figure or table by then: that one stays)
    if (FV.page && !inside(e.target)) { pressing = true; addEventListener('mouseup', () => { pressing = false; setTimeout(() => { if (host === was) page.leave(); }, 0); }, { once: true, capture: true }); }
  }, true);
  doc.addEventListener('focusin', (e) => { if (FV.page && !busy && !pressing && !inside(e.target)) setTimeout(() => { if (FV.page && !inside(document.activeElement)) page.leave(); }, 0); });
  document.addEventListener('paper-drawn', () => {
    if (!FV.page || busy || (host && host.isConnected)) return;
    const p = page.place();
    page.off();
    if (!SRC.on) page.back(p);
  });
  return page;
})();

// ------------------------------------------------------------------- "/game"

// What a paper without them gets: cryptocode's options as its manual loads it
// for a paper on proofs.
const GAME_PACKAGES = {
  proc: { name: 'cryptocode', sub: 'made for cryptography: a line is maths, without $' },
  algorithmic: { name: 'algpseudocodex', sub: 'for algorithms: words, and maths between $' },
};
const OPTION_MACROS = { sample: '\\xleftarrow{\\$}', concat: '\\|', bin: '\\{0,1\\}', adv: '\\mathcal{A}', bdv: '\\mathcal{B}', NN: '\\mathbb{N}', ZZ: '\\mathbb{Z}' };

const uncommented = () => Object.values(FILES).map((f) => (f.text || '').replace(/(^|[^\\])%[^\n]*/g, '$1')).join('\n');
// How this paper writes its games: 'gameenv', 'algorithmic', 'proc', or null
// when it loads nothing for them.
function gameStyle() {
  const text = uncommented();
  const packages = new Set([...text.matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((x) => x.trim())));
  const has = { gameenv: /\\(?:re)?(?:newenvironment|NewDocumentEnvironment)\*?\s*\{gameenv\}/.test(text), proc: packages.has('cryptocode'),
    algorithmic: ['algpseudocodex', 'algpseudocode', 'algorithmicx'].some((p) => packages.has(p)) };
  // as in the last game of the paper
  for (const s of [...ORDER].reverse()) {
    if (s.kind !== 'figure') continue;
    const g = parseGames(s.src).pop(), kind = g && gameKind(g);
    if (kind && has[kind]) return kind;
  }
  return ['gameenv', 'proc', 'algorithmic'].find((k) => has[k]) || null;
}
// The line for the preamble, and what it goes after.
function gamePackageLine(kind) {
  if (kind !== 'proc') return ['\\usepackage{algpseudocodex}', /\\usepackage/];
  const text = uncommented(), defines = (names) => new RegExp(`\\\\(?:newcommand|DeclareMathOperator|DeclarePairedDelimiter|NewDocumentCommand|newcommandx)\\*?\\s*\\{?\\\\(?:${names})(?![A-Za-z])`).test(text);
  const options = ['operators', 'sets', 'adversary'].filter((o) => o !== 'operators' || !defines('argmax|argmin|pindist|sindist|cindist'));
  // cryptocode leaves a command alone that is defined before it: where the
  // paper has one of the same name, the package goes to the end
  const own = defines('sample|floor|ceil|Angle|abs|norm|concat|emptystring|adversary|[abcdemprs]dv|NN|ZZ|CC|QQ|RR|PP|FF|GG|set|sequence|bin|t(?:floor|ceil|Angle|abs|norm)');
  return [`\\usepackage[${options.join(',')}]{cryptocode}`, own ? /(?!)/ : /\\usepackage/];
}
function firstGameSource(kind) {
  const labels = uncommented();
  let label = 'fig:games';
  for (let k = 2; labels.includes(`{${label}}`); k++) label = 'fig:games-' + k;
  const title = '$\\mathsf{G}_0$';
  const game = { gameenv: `\\begin{gameenv}{${title}}\n    \\State \n  \\end{gameenv}`,
    algorithmic: `\\textbf{${title}}\n  \\begin{algorithmic}[1]\n    \\State \n  \\end{algorithmic}`,
    proc: `\\procedure[linenumbering]{${title}}{%\n  }` }[kind];
  return { label, src: `\\begin{figure}[t]\n  ${kind === 'proc' ? '\\centering\n  ' : ''}${game}\n  \\caption{}\n  \\label{${label}}\n\\end{figure}` };
}
function makeGame(kind, load) {
  if (load) {
    const [line, after] = gamePackageLine(kind);
    if (!DOC.macros) DOC.macros = {};
    if (kind === 'proc') for (const [n, v] of Object.entries(OPTION_MACROS)) if (DOC.macros['\\' + n] === undefined) DOC.macros['\\' + n] = v;
    let done = false;
    structuralHere(() => { done = intoPreamble(line, after); });
    toast(done ? `Added ${line} to ${DOC.main}` : `Put ${line} into the preamble: it was not found`, done ? undefined : 'error');
  }
  const { label, src } = firstGameSource(kind);
  if (!putBlock(src)) return false;
  const seg = ORDER.find((s) => s.kind === 'figure' && s.src.includes(`\\label{${label}}`));
  if (!seg) return false;
  GAME_NEXT = seg;
}
// the figure just made is opened after the step that made it
let GAME_NEXT = null;
const openNewGame = () => { const seg = GAME_NEXT; GAME_NEXT = null; if (seg) FIGPAGE.open(seg, { gi: 0, li: 0, caret: 'end' }); };
function askGamePackage(run) {
  const mark = runRange(run, run.from, run.from + 1);
  const rows = ['proc', 'algorithmic'].map((kind) => ({ kind, label: GAME_PACKAGES[kind].name, sub: GAME_PACKAGES[kind].sub }));
  openList({ id: 'gamepkg', cls: 'gamepkg', rows, active: 0, foot: el('span', '', `This paper has no package for games yet. Choose one: it is added to ${DOC.main}, and you are not asked again.`),
    at: () => { if (!mark.startContainer.isConnected) return null; const r = mark.getBoundingClientRect(); return { x: r.left, y: r.top, h: r.height }; },
    key: (e) => { if (e.key.length === 1 || e.key === 'Backspace') closeList(); return false; },
    pick(row) {
      closeList();
      const now = typedLine(200);
      if (!now) return;
      fire(() => { clearLine(now); return makeGame(row.kind, true); });
      openNewGame();
    } });
}
// the same from the + of a block; a paper without a package for games is asked as after "/game"
ADD_MENU.push(['Game', (seg) => {
  const kind = gameStyle();
  if (!kind) { structural(() => { insertAfter(seg, PLACEHOLDER); return PLACEHOLDER; }); document.execCommand('insertText', false, '/game'); return; }
  const { label, src } = firstGameSource(kind);
  structural(() => { insertAfter(seg, src); });
  const made = ORDER.find((s) => s.kind === 'figure' && s.src.includes(`\\label{${label}}`));
  if (made) FIGPAGE.open(made, { gi: 0, li: 0, caret: 'end' });
}]);
// (typing.js, which has the list, is loaded after this file)
document.addEventListener('DOMContentLoaded', () => addSlash({ id: 'game', label: 'Game', words: ['pseudocode', 'algorithm', 'oracle', 'experiment'], hint: 'G₀',
  first(row, run) {
    const kind = gameStyle();
    if (!kind) { askGamePackage(run); return true; }
    fire(() => { clearLine(run); return makeGame(kind); });
    openNewGame();
    return true;
  }, run() {} }, 'equation'));
