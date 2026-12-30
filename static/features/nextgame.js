// The next games: "/next", "/oracle" and "/reduction" on an empty line of a
// game on the page (games.js), the lines that change from one game to the
// next, and the hops side by side (Ctrl+Alt+F in a game).
//
// A group is a game with the oracles that stand with it (a cell of the grid,
// or a game and the "Oracle ..." under it): it is copied and compared as one.
// The shading and the line struck through are drawn on the screen only.
'use strict';

const NEXTGAME = (() => {
  const RED = /^\W*(?:\\text\w*\s*\{)?\s*Reduction/i, ORACLE = /^\W*(?:\\text\w*\s*\{)?\s*Oracle/i;
  const stem = (g) => { const t = gameTitle(g) || ''; return /\d/.test(t) ? t.replace(/\d+/g, '#').replace(/\s+/g, '') : null; };
  const auto = (n) => n <= 3 ? n : 2;                    // four and more: two in a row
  const layoutOf = (src, games) => L.gameLayout(src, games, multicolEnvs());

  // the games as groups of indexes, in the order they are read
  function groupsOf(games, lay) {
    const out = [];
    const add = (cell, together) => {
      cell.forEach((gi, k) => {
        const head = out[out.length - 1], g = games[gi];
        const joins = head && (ORACLE.test(gameTitle(g) || '') || (together && k > 0 && stem(games[head[0]]) && stem(g) !== stem(games[head[0]])));
        if (joins) head.push(gi); else out.push([gi]);
      });
    };
    if (lay.ok && lay.cols > 1) for (const cell of lay.rows.flat()) add(cell, true);
    else add(games.map((g, gi) => gi), false);
    return out;
  }

  // ---- lines wider than their column

  // cryptocode does not break a line, so one too long for its column runs into the
  // next game.  { room, two, scale } in pt (textwidth.js), or null when it is not known.
  const lineWidth = (star) => TEXTWIDTH.of(DOC.docclass, uncommented(), star);
  const ruler = el('span'); ruler.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;left:0;top:0';
  const widths = new Map();
  let again = null;
  function widthOf(l) {
    if (widths.has(l.content)) return widths.get(l.content);
    if (!ruler.isConnected) document.body.append(ruler);
    showGameLine({ kind: 'proc' }, l, ruler);
    const k = ruler.querySelector('.katex'), w = k ? k.getBoundingClientRect().width / parseFloat(getComputedStyle(k).fontSize) : 0;
    ruler.textContent = '';
    if (document.fonts.status === 'loaded') widths.set(l.content, w);
    else { clearTimeout(again); again = setTimeout(() => { if (FV.page) marks(); }, 300); }      // measured before its letters were there
    return w;
  }
  // [[game, line]] too wide with `cols` games beside each other
  function tooWide(src, games, cols) {
    const all = lineWidth(/^\s*\\begin\{figure\*\}/.test(src)), out = [];
    if (all === null) return out;
    const room = all.room * (cols > 1 ? Math.floor((1 - .03 * (cols - 1)) / cols * 100) / 100 : 1);
    games.forEach((g, gi) => {
      const head = src.slice(g.start, g.bodyStart);
      if (g.kind !== 'proc' || /mode\s*=\s*text/.test(head)) return;
      const number = /linenumbering/.test(head) ? 23 : 2;
      for (const li of shownLines(g)) if ((widthOf(g.lines[li]) * 9.35 + number) * all.scale > room + 2) out.push([gi, li]);
    });
    return out;
  }
  // the most games beside each other, up to `cols`, that fit
  function fitting(src, games, cols) {
    for (let c = cols; c > 1; c--) if (!tooWide(src, games, c).length) return c;
    return tooWide(src, games, 1).length ? cols : 1;
  }
  // the games of the figure laid out again, `cols` beside each other
  function arrange(cols, typed = false) {
    const before = { src: figureWithEdits(), at: cursorPlace() };
    let at = before.at;
    if (typed) {
      const { g } = FV.at, li = at.li;
      dropTyped();
      const lines = typedLines(g);
      at = { gi: at.gi, li: lines.filter((k) => k < li).pop() ?? lines[0], caret: 'end' };
    }
    const src = figureWithEdits(), games = parseGames(src), lay = layoutOf(src, games);
    if (!lay.ok) return;
    const list = lay.rows.flat().filter((c) => c.length), rows = [];
    for (let i = 0; i < list.length; i += cols) rows.push(list.slice(i, i + cols));
    pushDraft(before);
    setGameDraft(L.writeGameLayout(src, games, lay, cols, rows), false, at);
    markEdited();
  }

  // ---- what changes from one game to the next

  const keyOf = (g, l) => { const t = gameLineText(g, l); return (l.raw ? l.prefix : t.text).replace(/\s+/g, ''); };
  const shownLines = (g) => g.lines.map((l, li) => li).filter((li) => !hiddenGameLine(g, li) && keyOf(g, g.lines[li]));
  // [{ a: game or null, b: game or null, rows: [[line of a, line of b, same]] }],
  // or null when b is no next game of a (KeyGen, Enc and Dec side by side)
  function compare(games, A, B) {
    const a0 = games[A[0]], b0 = games[B[0]];
    if (!(RED.test(gameTitle(b0) || '') || (stem(a0) && stem(a0) === stem(b0)))) return null;
    const left = A.slice(1), pairs = [[A[0], B[0]]];
    B.slice(1).forEach((gi) => {
      const k = left.findIndex((x) => gameTitle(games[x]) === gameTitle(games[gi]));
      pairs.push([k >= 0 ? left.splice(k, 1)[0] : null, gi]);
    });
    for (const x of left) { const p = pairs.find((q) => q[0] === null); if (p) p[0] = x; }
    let same = 0, lines = 0;
    const out = pairs.map(([x, y]) => {
      const g = x === null ? null : games[x], h = games[y], la = g ? shownLines(g) : [], lb = shownLines(h);
      const rows = PaperChecks.align(la.map((li) => keyOf(g, g.lines[li])), lb.map((li) => keyOf(h, h.lines[li])))
        .map(([i, j, eq]) => { if (eq) same++; return [i < 0 ? -1 : la[i], j < 0 ? -1 : lb[j], eq]; });
      lines += Math.max(la.length, lb.length);
      return { a: x, b: y, rows };
    });
    return same || lines < 3 ? out : null;
  }
  const rowIn = (root, gi, li) => root.querySelector(`.gline[data-game="${gi}"][data-line="${li}"]`);
  // a line that is gone, struck through in the game that has it no more
  function struck(g, l) {
    const row = el('div', 'gline gwas'), show = el('span', 'gshow');
    row.title = 'Removed in this game (shown on the screen only)';
    showGameLine(g, l, show);
    row.append(el('span', 'gno'), el('span'), show);
    return row;
  }
  function clearMarks(root) {
    for (const n of root.querySelectorAll('.gwas')) n.remove();
    for (const n of root.querySelectorAll('.gline.hop')) n.classList.remove('hop');
  }
  function markPair(root, games, pairs, both) {
    for (const { a, b, rows } of pairs) {
      const box = root.querySelector(`.game[data-game="${b}"]`);
      if (!box || a === null) continue;
      let last = box.querySelector('.game-title');
      for (const [i, j, same] of rows) {
        const row = j < 0 ? null : rowIn(root, b, j);
        if (row) { row.classList.toggle('hop', !same); last = row; } else if (i >= 0) { const was = struck(games[a], games[a].lines[i]); last.after(was); last = was; }
        if (both && i >= 0 && !same) { const r = rowIn(root, a, i); if (r) r.classList.add('hop'); }
      }
    }
  }
  // Lines that stand beside each other have one height, so that numbers and
  // arrows go straight across.
  function level(root) {
    const boxes = [...root.querySelectorAll('.game')], rows = boxes.map((b) => [...b.querySelectorAll('.game-title, .gline')]);
    for (const r of rows.flat()) r.style.minHeight = '';
    const top = boxes.map((b) => Math.round(b.getBoundingClientRect().top)), h = rows.map((r) => r.map((n) => n.getBoundingClientRect().height));
    boxes.forEach((b, i) => rows[i].forEach((n, k) => {
      const m = Math.max(...h.filter((x, j) => top[j] === top[i]).map((x) => x[k] || 0));
      if (m > h[i][k] + .4) n.style.minHeight = m + 'px';
    }));
  }
  function shade(root, src, games) {
    clearMarks(root);
    const groups = groupsOf(games, layoutOf(src, games));
    for (let k = 1; k < groups.length; k++) { const p = compare(games, groups[k - 1], groups[k]); if (p) markPair(root, games, p); }
    if (root.isConnected) level(root); else requestAnimationFrame(() => { if (root.isConnected) level(root); });
  }
  const hopsOf = (src, games) => {
    const groups = groupsOf(games, layoutOf(src, games)), out = [];
    for (let k = 1; k < groups.length; k++) { const pairs = compare(games, groups[k - 1], groups[k]); if (pairs) out.push({ A: groups[k - 1], B: groups[k], pairs }); }
    return out;
  };

  // ---- a copy as the next game, an oracle, a reduction

  function freeReduction(src) {
    for (const c of 'BCDEFR') if (!src.includes(`Reduction $\\mathcal{${c}}$`)) return `Reduction $\\mathcal{${c}}$`;
    return 'Reduction $\\mathcal{B}$';
  }
  // the line at the cursor, empty or with the command in it, goes
  function dropTyped() {
    const { g, l, ta } = FV.at, tail = FV.at.tail;
    compClose();
    L.setGameLineText(g.kind, l, '', tail); l.edited = true;
    if (typedLines(g).length > 1) removeGameLines(g, g.lines.indexOf(l), g.lines.indexOf(l));
    FV.at = null; FV.sel = null; FV.lastEditor = null;
    ta.remove();
  }
  // typed: the line at the cursor holds the command, and goes
  function make(what, typed = false) {
    const at = FV.at, before = { src: figureWithEdits(), at: cursorPlace() };
    const gi = at ? FV.games.indexOf(at.g) : FV.games.length - 1;
    if (at && at.l && (typed || !at.ta.value.trim())) dropTyped();
    else leaveGameLine();
    const src = figureWithEdits(), games = parseGames(src), g = games[gi];
    if (!gameSpan(g)) return;
    const made = write(src, games, gi, what);
    pushDraft(before);
    setGameDraft(made.src);
    const now = FV.games[made.gi];
    if (!now) return;
    const name = what === 'oracle' && /\{Enc\}/.exec(now.title || '');
    if (name) editGameLine(now, -1, [name.index + 1, name.index + 4]);
    else if (now.title !== null && now.title === g.title) editGameLine(now, -1, [0, now.title.length]);
    else if (typedLines(now).length) editGameLine(now, typedLines(now)[0], 'end');
    else firstGameLine(now);
    if (FV.page) markEdited();
  }
  function write(src, games, gi, what) {
    const lay = layoutOf(src, games), groups = groupsOf(games, lay), at = groups.findIndex((x) => x.includes(gi)), group = groups[at];
    const titles = games.map((g) => { const h = gameHead(src, g); return h && src.slice(...h); }), end = Math.max(...group.map((k) => games[k].end)), last = games.find((x) => x.end === end);
    const proc = last.kind === 'proc', pad = /[ \t]*$/.exec(src.slice(0, last.start))[0];
    // in a stack of cryptocode, its own space between two procedures
    const open = src.slice(0, last.start), stack = ['pchstack', 'pcvstack'].filter((e) => open.lastIndexOf(`\\begin{${e}}`) > open.lastIndexOf(`\\end{${e}}`))
      .sort((x, y) => open.lastIndexOf(`\\begin{${y}}`) - open.lastIndexOf(`\\begin{${x}}`))[0];
    const sep = stack ? `\n${pad}\\${stack === 'pchstack' ? 'pchspace' : 'pcvspace'}\n${pad}` : proc || last.env === 'algorithmic' ? `\n${pad}\\par\\medskip\n${pad}` : `\n${pad}`;
    const titled = (g, t, to) => (g.titleRange || (gameHead(src, g) && gameHead(src, g)[1] < to) ? src.slice(g.start, gameHead(src, g)[0]) + t + src.slice(gameHead(src, g)[1], to) : src.slice(g.start, to)).replace(/[ \t]*\\label\s*\{[^{}]*\}/g, '');
    let text;
    if (what === 'oracle') {
      const g = games[group[0]];
      text = titled(g, 'Oracle $\\mathsf{Enc}(M)$', g.bodyStart) + (g.kind === 'proc' ? `%\n${pad}}` : `\n${pad}  \\State \n${pad}\\end{${g.env}}`);
    } else {
      const free = what === 'reduction' || RED.test(titles[group[0]] || '') ? freeReduction(src) : null;
      text = group.map((k, i) => titled(games[k], i ? titles[k] : free || nextGameTitle(titles[k] || '', titles), games[k].end)).join(sep);
    }
    const out = src.slice(0, end) + sep + text + src.slice(end);
    const first = games.filter((x) => x.start < end).length, plain = { src: out, gi: first };
    if (what === 'oracle' || !lay.ok || lay.wrapper || stack) return plain;
    // side by side, when the figure is laid out so or had one game only
    const n = groups.length, cells = lay.cols > 1 ? lay.rows.flat().filter((c) => c.length).length : n;
    if (lay.cols === 1 ? n > 1 : cells !== n) return plain;
    const all = parseGames(out), fresh = layoutOf(out, all);
    const keep = lay.cols === auto(n) ? auto(n + 1) : lay.cols;
    const cols = fitting(out, all, keep);
    if (!fresh.ok) return plain;
    const shift = (k) => k >= first ? k + group.length : k, list = groups.map((c) => c.map(shift));
    list.splice(at + 1, 0, group.map((k, i) => first + i));
    const rows = [];
    for (let i = 0; i < list.length; i += cols) rows.push(list.slice(i, i + cols));
    return { src: L.writeGameLayout(out, all, fresh, cols, rows), gi: list.slice(0, at + 1).flat().length };
  }

  // ---- the list for "/" on an empty line of a game

  const ENTRIES = [
    { id: 'next', label: 'Next game', sub: 'a copy of this one, with the next number', hint: '/next', words: ['next', 'game', 'copy', 'hop'] },
    { id: 'oracle', label: 'Oracle', sub: 'an empty one, under this game', hint: '/oracle', words: ['oracle'] },
    { id: 'reduction', label: 'Reduction', sub: 'a copy of this game, named as an adversary', hint: '/reduction', words: ['reduction', 'adversary'] },
  ];
  // how the games stand (for a line too wide for its column)
  const ROWS = [
    { id: 'one', cols: 1, label: 'One under the other', sub: 'the games of this figure', hint: '/one', words: ['one', 'under'] },
    { id: 'two', cols: 2, label: 'Two in a row', sub: 'the games of this figure', hint: '/two', words: ['two', 'row'] },
    { id: 'three', cols: 3, label: 'Three in a row', sub: 'the games of this figure', hint: '/three', words: ['three', 'row'] },
  ];
  const typedWord = () => { const at = FV.at, m = at && at.l && /^\s*(?:\\(?:pcind|t)(?![A-Za-z])(?:\[\d+\])?\s*)*\/([a-z]*)\s*$/i.exec(at.ta.value); return m ? m[1].toLowerCase() : null; };
  function list(fresh) {
    const word = typedWord(), mine = LIST.open && LIST.o.id === 'gameslash';
    const some = FV.games.length > 1 ? [...ENTRIES, ...ROWS] : ENTRIES;
    const rows = word === null ? [] : some.filter((e) => e.words.some((w) => w.startsWith(word)));
    if (!rows.length || (!mine && !fresh)) { if (mine) closeList(); return; }
    compClose();
    const ta = FV.at.ta;
    openList({ id: 'gameslash', rows, active: 0, up: mine ? LIST.o.up : undefined,
      at: () => { if (!ta.isConnected) return null; const r = ta.getBoundingClientRect(); return { x: r.left, y: r.top, h: r.height }; },
      pick(row) { closeList(); if (typedWord() === null) return; if (row.cols) arrange(row.cols, true); else make(row.id, true); } });
  }
  const BODY = $('#fv-body');
  BODY.addEventListener('input', (e) => {
    if (!FV.page || !FV.at || e.target !== FV.at.ta) return;
    list(e.data === '/' || /^delete/.test(e.inputType || ''));
    marks();
  });
  BODY.addEventListener('focusout', () => { if (LIST.open && LIST.o.id === 'gameslash') closeList(); });

  // ---- under the games: the same three by mouse, and the hops

  const bar = el('div', 'nextbar');
  function button(cls, fn) {
    const b = el('button', cls); b.type = 'button';
    b.onmousedown = (e) => e.preventDefault();           // the cursor stays in its line
    b.onclick = fn; bar.append(b); return b;
  }
  const copyB = button('main', () => make('next')), oracleB = button('', () => make('oracle')), redB = button('', () => make('reduction')), hopsB = button('', () => openHops());
  const name = el('span', 'nb-name'), hopKey = el('kbd');
  const wideNote = el('span', 'nb-wide'), wideB = el('button', 'nb-fit'); wideB.type = 'button';
  wideB.onmousedown = (e) => e.preventDefault();
  copyB.append('+ Next game, a copy of ', name, el('kbd', '', '/next'));
  oracleB.append('Oracle'); oracleB.title = 'An empty oracle under this game (/oracle on an empty line)';
  redB.append('Reduction'); redB.title = 'A copy of this game as a reduction (/reduction on an empty line)';
  hopsB.append('Inspect hops', hopKey);
  function marks() {
    if (!FV.page || FV.tab !== 'games') return;
    const src = figureWithEdits(), now = parseGames(src);
    if (now.length !== FV.games.length) return;             // (half typed: as it was)
    const lay = layoutOf(src, now), cols = lay.ok && lay.cols > 1 ? lay.cols : (L.gameColumns(src, now) || [0]).length, wide = cols > 2, host = bar.parentElement;
    if (host) { host.classList.toggle('three', wide); host.classList.toggle('one', cols < 2); }
    shade(BODY, src, FV.games);
    const groups = groupsOf(FV.games, lay), gi = FV.at ? FV.games.indexOf(FV.at.g) : FV.games.length - 1, group = groups.find((x) => x.includes(gi)) || [0];
    if (FV.games[group[0]] && gameTitle(FV.games[group[0]]) !== null) showGameTitle(FV.games[group[0]], name); else name.textContent = 'this one';
    const key = (USER_KEYS.figedit || ACTION_DEFS.find((x) => x[0] === 'figedit')[3] || [])[0];
    hopKey.hidden = !key; hopKey.textContent = key ? prettyKey(key) : '';
    hopsB.hidden = !hopsOf(src, FV.games).length;
    markWide(src, lay);
  }

  // a line too wide for its column: marked, and said under the games
  function markWide(src, lay) {
    for (const n of BODY.querySelectorAll('.gline.toowide')) { n.classList.remove('toowide'); n.removeAttribute('title'); }
    const cols = lay.ok ? lay.cols : 1, bad = tooWide(src, FV.games, cols);
    wideNote.remove(); wideB.remove();
    if (!bad.length) return;
    for (const [gi, li] of bad) { const row = rowIn(BODY, gi, li); if (row) { row.classList.add('toowide'); row.title = 'Too wide for its column in the PDF'; } }
    const fit = cols > 1 ? fitting(src, parseGames(src), cols - 1) : 1, better = cols > 1 && !tooWide(src, FV.games, fit).length;
    wideNote.textContent = `${bad.length === 1 ? 'A line is' : bad.length + ' lines are'} too wide for ${cols > 1 ? 'the column' : 'the page'} in the PDF`;
    bar.append(wideNote);
    if (better) { wideB.replaceChildren(fit === 2 ? 'Two in a row' : 'One under the other', el('kbd', '', fit === 2 ? '/two' : '/one')); wideB.onclick = () => arrange(fit); bar.append(wideB); }
  }

  // ------------------------------------------------------------- the hops

  let card = null;
  // the hops of a figure, one at a time; false when it has none
  function openHops(seg = FV.seg) {
    const page = FV.page && FV.seg === seg, place = page ? FV.page.place().at : null;
    const src = page ? figureWithEdits() : segSource(seg), games = parseGames(src), hops = hopsOf(src, games);
    if (!hops.length || card) return false;
    const from = place && hops.findIndex((h) => h.B.includes(place.gi)), start = place ? (from >= 0 ? from : Math.max(0, hops.findIndex((h) => h.A.includes(place.gi)))) : 0;
    if (page) FV.page.leave();
    let k = -1, line = -1;
    const back = el('div', 'hopback'), box = el('div', 'hopcard'), head = el('div', 'hop-head'), title = el('b'), keys = el('span', 'hop-keys');
    card = back;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'The hops between the games'); box.tabIndex = -1;
    for (const [t, what] of [['← →', 'hop'], ['↑ ↓', 'line'], ['Enter', 'edit the line'], ['Esc', 'back']]) keys.append(el('kbd', '', t), what);
    head.append(title, keys);
    const chips = el('div', 'hop-chips'), count = el('span', 'hop-count'), panes = el('div', 'hop-panes');
    count.setAttribute('aria-live', 'polite');
    const show = (gi) => { const s = el('span'); if (gameTitle(games[gi]) === null) s.textContent = 'game ' + (gi + 1); else showGameTitle(games[gi], s); return s; };
    hops.forEach((h, i) => {
      const c = el('button', 'hop-chip'); c.type = 'button'; c.tabIndex = -1;
      c.append(show(h.A[0]), ' → ', show(h.B[0])); c.onclick = () => go(i); chips.append(c);
      const pane = el('div', 'hop-pane');
      h.lines = [];
      for (const { a, b, rows } of h.pairs) {
        const sides = [a, b].map((gi) => { const d = gi === null ? el('div', 'game') : gameBox(games[gi], gi, null, null); for (const n of d.querySelectorAll('.game-actions')) n.remove(); pane.append(d); return d; });
        const rowsOf = sides.map((d) => new Map([...d.querySelectorAll('.gline')].map((n) => [+n.dataset.line, n])));
        for (const d of sides) for (const n of d.querySelectorAll('.gline')) n.remove();
        for (const [i, j, same] of rows) {
          const l = i < 0 ? el('div', 'gline hop-gap') : rowsOf[0].get(i), r = j >= 0 ? rowsOf[1].get(j) : struck(games[a], games[a].lines[i]);
          if (!l || !r) continue;
          if (!same) for (const n of [l, r]) if (!n.matches('.gwas, .hop-gap')) n.classList.add('hop');
          sides[0].append(l); sides[1].append(r);
          const at = { gi: j >= 0 ? b : a, li: j >= 0 ? j : i, caret: 'end' }, m = h.lines.length;
          h.lines.push({ l, r, same, at });
          for (const n of [l, r]) { n.onclick = () => pickLine(m); n.ondblclick = () => close(at); }
        }
      }
      h.pane = pane; panes.append(pane);
    });
    chips.append(count);
    box.append(head, chips, panes, el('p', 'hop-foot', 'Compared as written, not proved. The shading is on the screen only.'));
    back.append(box); document.body.append(back);
    for (const h of hops) level(h.pane);
    const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
    function pickLine(m) {
      const ls = hops[k].lines;
      for (const x of ls) for (const r of [x.l, x.r]) r.classList.remove('at');
      line = Math.max(0, Math.min(ls.length - 1, m));
      if (ls[line]) { for (const r of [ls[line].l, ls[line].r]) r.classList.add('at'); ls[line].r.scrollIntoView({ block: 'nearest' }); }
    }
    function go(i) {
      k = Math.max(0, Math.min(hops.length - 1, i));
      const h = hops[k];
      hops.forEach((x, j) => { x.pane.classList.toggle('on', j === k); chips.children[j].classList.toggle('on', j === k); });
      title.textContent = `Hop ${k + 1} of ${hops.length}`;
      let changed = 0, removed = 0, added = 0;
      for (const { rows } of h.pairs) for (const [x, y, same] of rows) if (!same) { if (x < 0) added++; else if (y < 0) removed++; else changed++; }
      count.textContent = [changed && n(changed, 'line', 'lines') + ' changed', added && added + ' added', removed && removed + ' removed'].filter(Boolean).join(', ') || 'No line changes';
      const m = h.lines.findIndex((x) => !x.same);
      pickLine(m < 0 ? 0 : m);
    }
    function close(at) {
      back.remove(); card = null;
      if (at || place) FIGPAGE.open(seg, at || place); else FIGPAGE.focus(seg);
    }
    back.addEventListener('mousedown', (e) => { if (e.target === back) { e.preventDefault(); close(); } });
    back.addEventListener('keydown', (e) => {
      const key = keyName(e);
      e.stopPropagation();
      if (/^(Shift|Control|Alt|Meta)$/.test(e.key)) return;
      e.preventDefault();
      if (isHopKey(key)) { back.remove(); card = null; openFigure(seg); }      // pressed again: the window, with layout and LaTeX
      else if (e.ctrlKey || e.altKey || e.metaKey) return;
      else if (e.key === 'ArrowLeft') go(k - 1);
      else if (e.key === 'ArrowRight') go(k + 1);
      else if (e.key === 'ArrowUp') pickLine(line - 1);
      else if (e.key === 'ArrowDown') pickLine(line + 1);
      else if (e.key === 'Enter' && hops[k].lines[line]) close(hops[k].lines[line].at);
      else if (e.key === 'Escape') close();
    });
    go(start);
    box.focus({ preventScroll: true });
    return true;
  }
  const isHopKey = (k) => { const d = ACTION_DEFS.find((x) => x[0] === 'figedit'); return !!d && (USER_KEYS.figedit || d[3] || []).includes(k); };
  // on a figure with the focus (after Esc)
  addEventListener('keydown', (e) => {
    if (FV.page || card || !e.target.classList || !e.target.classList.contains('figfocus') || !isHopKey(keyName(e))) return;
    const seg = segOf(e.target);
    e.preventDefault(); e.stopImmediatePropagation();
    if (!FIGPAGE.can(seg) || !openHops(seg)) openFigure(seg);
  }, true);

  return { bar, lineWidth, marks, shade, make, arrange, tooWide, openHops, groupsOf, hopsOf };
})();
