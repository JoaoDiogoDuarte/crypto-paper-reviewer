// Tables are written on the page: "/table" makes one, of a size chosen on a grid of
// squares, and puts the cursor in its first cell; a click on a cell of a table opens it.
// The cells are those of the figure window (cellField, cellKey in app.js), shown as the
// table looks; FIGPAGE (games.js) moves them into the page and keeps the undo.  What is
// done to the grid is in tablecore.js; here are the bar, the selection, the handles and
// what is pasted.  A cell nobody edits keeps its source.
'use strict';

const TABLEPAGE = (() => {
  const T = TableCore;
  const BODY = $('#fv-body');
  let cell = [0, 0, 0];                 // where the cursor is or was: table, row, cell
  const picks = (sel) => BODY.querySelector(sel);
  // the field of a cell; for one under a merged cell, the field of that
  const field = ([t, r, c]) => {
    const td = BODY.querySelector(`td[data-t="${t}"][data-r="${r}"][data-c="${c}"]`);
    if (td || !FV.tables[t]) return td;
    const o = T.owner(T.grid(FV.tables[t]).list.find((x) => x.ri === r && x.ci === c));
    return o ? BODY.querySelector(`td[data-t="${t}"][data-r="${o.ri}"][data-c="${o.ci}"]`) : null;
  };
  const table = () => FV.tables[cell[0]];

  // ---- which tables

  // Why a figure or table is not written on the page: null when it is.
  const OTHER = { longtable: 'longtable', longtblr: 'tabularray', tblr: 'tabularray', talltblr: 'tabularray', NiceTabular: 'nicematrix', 'NiceTabular*': 'nicematrix', tabu: 'tabu', longtabu: 'tabu', tabulary: 'tabulary', supertabular: 'supertabular', xltabular: 'xltabular' };
  function why(src) {
    const code = src.replace(/(^|[^\\])%[^\n]*/g, '$1');
    if ([...FIG_TABS.values()].some((t) => t.first(src))) return 'This is a drawing';
    if (/\\begin\{(tikzpicture|lstlisting|verbatim|minted|algorithmic)\}/.test(code)) return 'This is no table of cells';
    const list = L.parseTabulars(src);
    if (!list.length) {
      const m = /\\begin\{([A-Za-z]+\*?)\}/g;
      for (let x; (x = m.exec(code));) if (Object.hasOwn(OTHER, x[1])) return `This table is written with ${OTHER[x[1]]}, whose rows cannot be edited here`;
      const file = /\\(?:input|include|subimport\s*\{[^}]*\}|import\s*\{[^}]*\}|subfile)\s*\{([^}]*)\}/.exec(code);
      if (file) return `The rows of this table are in the file ${file[1]}`;
      if (/\\begin\{array\}/.test(code)) return 'This table is written as a formula (array)';
      return /\\includegraphics/.test(code) ? 'This table is a picture' : 'No rows and columns were found in this table';
    }
    // images side by side, set with a tabular
    if (/\\includegraphics/.test(code)) return 'The cells hold pictures';
    if (list.some((t) => L.tabularBody(t) !== src.slice(t.bodyStart, t.bodyEnd) || !t.rows.some((r) => !r.empty))) return 'The rows of this table could not be read exactly';
    return null;
  }

  // ---- drawn as the table looks, with a field in each cell

  const CSS_OF = { l: 'left', c: 'center', r: 'right' };
  // how a cell is set: by its \\multicolumn, else by its column
  function alignCss(t, p, col) {
    const own = T.around(p).spec, s = own !== null && L.parseColSpec(own);
    return CSS_OF[s && s.cols.length === 1 ? T.letterOfCol(s.cols[0]) : col ? T.letterOfCol(col) : 'l'] || 'left';
  }
  // A table as LaTeX sets it: merged cells, alignment, lines.  make(cell) gives the <td>.
  function paint(t, make) {
    const g = T.grid(t), spec = T.specOf(t), loose = spec || L.parseColSpec(t.spec), tbl = el('table', 'tabular-render');
    if (t.env !== 'tabular' && !t.newEnv || t.newEnv && t.newEnv.env !== 'tabular') tbl.classList.add('full');
    const bar = (sep) => /\|/.test(sep || '');
    g.rows.forEach((ri, y) => {
      const tr = el('tr'), over = T.linesAt(t, y, g), under = y === g.rows.length - 1 ? T.linesAt(t, y + 1, g) : null;
      if (over.full) tr.classList.add('rule-above');
      if (under && under.full) tr.classList.add('rule-below');
      if (/\\rowcolor(?![A-Za-z])/.test(t.rows[ri].lead)) tr.classList.add('shaded');
      for (const o of g.list) {
        if (o.y !== y || o.under) continue;
        const td = make(o);
        if (o.w > 1) td.colSpan = o.w;
        if (o.h > 1) { td.rowSpan = o.h; td.classList.add('tall'); }
        td.dataset.c = o.ci;
        const col = loose && loose.cols[o.x], a = T.around(o.p), own = a.spec !== null ? L.parseColSpec(a.spec) : null;
        td.style.textAlign = alignCss(t, o.p, col);
        if (a.color) td.classList.add('shaded');
        if (/^[pmbX]/.test(col ? col.type : '')) td.classList.add('wraps');
        const [left, right] = own && own.cols.length ? [own.cols[0].sep, own.tail] : [loose && !o.x ? loose.cols[0].sep : '', loose ? (loose.cols[o.x + o.w] ? loose.cols[o.x + o.w].sep : loose.tail) : ''];
        if (bar(left)) td.classList.add('line-left');
        if (bar(right)) td.classList.add('line-right');
        const part = (list, cls) => {
          const p = list.find(([a0, b0]) => a0 <= o.x && b0 >= o.x + o.w - 1);
          if (p) { td.classList.add(cls); if (p[0] === o.x) td.classList.add('part-l'); if (p[1] === o.x + o.w - 1) td.classList.add('part-r'); }
        };
        part(over.parts, 'part-above');
        if (under) part(under.parts, 'part-below');
        tr.append(td);
      }
      tbl.append(tr);
    });
    return tbl;
  }
  function draw(body) {
    FV.tables.forEach((t, ti) => {
      const box = el('div', 'tabular-preview'), s = T.specOf(t);
      const tbl = paint(t, (o) => {
        const [td] = cellField(t, ti, o.ri, o.ci, o.x, s && s.cols);
        td.was = cellLatex(td); td.setAttribute('role', 'textbox'); td.setAttribute('aria-label', `Row ${o.y + 1}, column ${o.x + 1}`);
        return td;
      });
      box.append(tbl); body.append(box);
      grips(box, tbl, ti);
    });
    body.append(note);
    tellWidth();
    paintSel();
  }
  // What the cells say now, also where a change came by another way than a key
  // (a formula, a reference).  A cell not changed is not written again.
  function read() {
    for (const td of BODY.querySelectorAll('td[data-t]')) {
      const now = cellLatex(td);
      if (now === td.was || (drawerChip && drawerFresh && td.contains(drawerChip))) continue;      // (a new formula still being written)
      td.was = now;
      const at = cellAt(td), c = FV.tables[at[0]].rows[at[1]].cells[at[2]], p = L.cellParts(c.content), src = p.pre + cellSays(now, td.letters) + p.post;
      if (c.content !== src) setCell(c, src, at[2]);
    }
  }

  // ---- the cursor

  function enter(at) {
    let [t, r, c] = at && at.cell || [0, 0, 0];
    t = Math.min(t, FV.tables.length - 1);
    const rows = FV.tables[t].rows.map((x, i) => i).filter((i) => !FV.tables[t].rows[i].empty);
    if (!rows.includes(r)) r = r === Infinity ? rows[rows.length - 1] : rows.find((i) => i >= r) ?? rows[rows.length - 1];
    c = Math.min(c, FV.tables[t].rows[r].cells.length - 1);
    const td = field([t, r, c]);
    if (!td) return;
    td.focus({ preventScroll: true });
    if (at && typeof at.caret === 'number') {
      const w = document.createTreeWalker(td, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('.chip') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      let left = at.caret, n, last = null;
      while ((n = w.nextNode())) { last = n; if (left <= n.data.length) break; left -= n.data.length; }
      if (last) getSelection().collapse(last, Math.min(left, last.data.length)); else getSelection().collapse(td, td.childNodes.length);
    } else { getSelection().selectAllChildren(td); getSelection().collapseToEnd(); }
    td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function place() {
    const td = field(cell), s = getSelection();
    let caret = null;
    if (td && s.rangeCount && td.contains(s.focusNode)) {
      caret = 0;
      const w = document.createTreeWalker(td, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('.chip') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      for (let n; (n = w.nextNode());) { if (n === s.focusNode) { caret += s.focusOffset; break; } caret += n.data.length; }
    }
    return { cell: cell.slice(), caret };
  }

  // ---- the bar

  const bar = el('div', 'tablebar');
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'This table');
  bar.onmousedown = (e) => { if (!e.target.closest('input, select')) e.preventDefault(); };       // (beside a button, or on one that is greyed: the cursor stays too)
  function button(text, title, fn, cls) {
    const b = el('button', cls || '', text); b.type = 'button'; b.title = title;
    b.onmousedown = (e) => e.preventDefault();            // the cursor stays in its cell
    b.onclick = fn; bar.append(b); return b;
  }
  function icon(name, d) {
    const NS = 'http://www.w3.org/2000/svg', v = document.createElementNS(NS, 'svg'), q = document.createElementNS(NS, 'path');
    v.setAttribute('viewBox', '0 0 16 16'); v.setAttribute('aria-hidden', 'true'); q.setAttribute('d', d);
    v.append(q); v.dataset.icon = name;
    return v;
  }
  function iconButton(name, d, title, fn, cls = '') {
    const b = button('', title, fn, 'tb-icon ' + cls);
    b.append(icon(name, d)); b.setAttribute('aria-label', title.replace(/ \(.*/, '')); b.dataset.do = name;
    return b;
  }
  button('+ row', 'A row under this one (Tab in the last cell, Enter in the last row)', () => addRows(1));
  button('+ column', 'A column at the right of this one', () => addColumns(1));
  const aligns = [['l', 'Left', 'M2 3h12M2 6.5h7M2 10h12M2 13.5h7'], ['c', 'Centred', 'M2 3h12M4.5 6.5h7M2 10h12M4.5 13.5h7'], ['r', 'Right', 'M2 3h12M7 6.5h7M2 10h12M7 13.5h7']]
    .map(([k, name, d]) => [k, iconButton('align-' + k, d, name, () => align(k), k === 'l' ? 'gap' : '')]);
  const boldB = iconButton('bold', 'M4.5 2.5h4a2.6 2.6 0 0 1 0 5.2h-4zM4.5 7.7h4.7a2.9 2.9 0 0 1 0 5.8H4.5z', 'Bold (Ctrl+B)', () => letters('textbf'), 'gap');
  const italicB = iconButton('italic', 'M6.5 2.5h6M3.5 13.5h6M9.8 2.5 6.2 13.5', 'Italic (Ctrl+I)', () => letters('emph'));
  const mergeB = iconButton('merge', 'M1.5 3h13v10h-13zM4 8h3.2M12 8H8.8M5.6 6.2 7.4 8 5.6 9.8M10.4 6.2 8.6 8l1.8 1.8', 'Merge the selected cells into one', () => merge(), 'gap');
  const splitB = iconButton('split', 'M1.5 3h13v10h-13zM8 3v10M6.3 8H3.6M9.7 8h2.7M4.9 6.6 3.5 8l1.4 1.4M11.1 6.6 12.5 8l-1.4 1.4', 'Split this merged cell', () => split());
  const linesB = button('Lines', 'Lines above, below and beside the cells', () => linesMenu(), 'gap');
  const moreB = button('More', 'The width, a CSV file, a grey ground, selecting', () => moreMenu());
  const delB = button('Delete', 'This row, this column or the table', () => remove());
  for (const b of [linesB, moreB, delB]) b.setAttribute('aria-haspopup', 'listbox');
  const tip = el('span', 'tb-tip'); bar.append(tip);

  // ---- the selection

  // Cells from an anchor to a head, by their place in the grid: { t, y0, x0, y1, x1 }.
  // The cursor stays in the cell it was in; null: only that cell.
  let sel = null;
  const placeOf = ([t, r, c]) => T.grid(FV.tables[t]).list.find((o) => o.ri === r && o.ci === c) || null;
  const here = () => T.owner(placeOf(cell));
  function region(g = T.grid(table())) {
    if (sel && sel.t === cell[0]) return T.whole(g, sel);
    const o = here();
    return o ? T.whole(g, { y0: o.y, y1: o.y, x0: o.x, x1: o.x }) : { y0: 0, y1: 0, x0: 0, x1: 0 };
  }
  const many = () => { if (!sel || sel.t !== cell[0] || !table()) return false; const r = region(); return r.y1 > r.y0 || r.x1 > r.x0 ? !!r.raw || T.inPart(T.grid(table()), r).length > 1 : false; };
  function select(next) { sel = next; paintSel(); mark(); }
  function paintSel() {
    const on = many(), r = on && region(), ti = cell[0], list = on ? new Set(T.inPart(T.grid(table()), r)) : null;
    for (const td of BODY.querySelectorAll('td.insel')) if (!on) td.classList.remove('insel');
    if (on) {
      const keys = new Set([...list].map((o) => `${o.ri},${o.ci}`));
      for (const td of BODY.querySelectorAll('td[data-t]')) td.classList.toggle('insel', +td.dataset.t === ti && keys.has(`${td.dataset.r},${td.dataset.c}`));
    }
    BODY.classList.toggle('has-sel', on);
    const g = table() && FV.tab === 'cells' ? T.grid(table()) : null;
    for (const b of BODY.querySelectorAll('.grip')) {
      const i = +b.dataset.i, mine = +b.dataset.t === ti && on;
      b.classList.toggle('on', mine && (b.dataset.way === 'col' ? r.y0 === 0 && r.y1 === g.rows.length - 1 && i >= r.x0 && i <= r.x1 : r.x0 === 0 && r.x1 === g.n - 1 && i >= r.y0 && i <= r.y1));
    }
  }
  // the cell at a place of the grid, as [table, row, cell]
  function at(t, y, x) {
    const g = T.grid(FV.tables[t]), line = g.at[Math.max(0, Math.min(y, g.rows.length - 1))], o = T.owner(line[Math.max(0, Math.min(x, g.n - 1))] || line.filter(Boolean).pop());
    return [t, o.ri, o.ci];
  }
  function goTo(t, y, x, caret = 'all') {
    const td = field(at(t, y, x));
    if (!td) return;
    td.focus({ preventScroll: true });
    const r = document.createRange(); r.selectNodeContents(td);
    if (caret !== 'all') r.collapse(caret === 'start');
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function selectAll() { const g = T.grid(table()), o = here(); select({ t: cell[0], y0: 0, x0: 0, y1: g.rows.length - 1, x1: g.n - 1, from: o && [o.y, o.x] }); calm(); }
  // no text selected in the cell beside a selection of cells
  const calm = (td = field(cell)) => {
    const s = getSelection();
    if (!many() || !td || !td.isConnected || (s.isCollapsed && td.contains(s.focusNode))) return;
    if (document.activeElement !== td) td.focus({ preventScroll: true });
    s.selectAllChildren(td); s.collapseToEnd();
  };

  // ---- a change of the grid

  // One step of undo.  change(table) gives false when nothing changes, or what is in the way;
  // keep: the part selected after it, seat: [row, column] of the cursor.
  const TROUBLE = { merged: 'A merged cell lies across these: split it first', spec: () => `The columns are given as {${table().spec}}: change them in the LaTeX` };
  function act(change, { ti = cell[0], seat, keep = null, load } = {}) {
    read();
    const t = FV.tables[ti], o = ti === cell[0] ? here() : null, before = figureWithEdits(), was = { rows: structuredClone(t.rows), spec: t.spec, specEdited: t.specEdited, newEnv: t.newEnv };
    const done = change(t);
    if (done !== true && done !== undefined) {
      Object.assign(t, was);
      const say = typeof done === 'string' && (TROUBLE[done] || done);
      if (say) toast(typeof say === 'function' ? say() : say);
      return false;
    }
    const now = t.rows, spec = [t.spec, t.specEdited, t.newEnv];
    Object.assign(t, was);                            // (the step takes the table as it was)
    pushDraft({ src: before, at: null });
    t.rows = now; [t.spec, t.specEdited, t.newEnv] = spec;
    if (load) addPackages(load);
    FV.lastEditor = null;
    const [y, x] = seat || (o ? [o.y, o.x] : [0, 0]);
    cell = at(ti, y, x);
    sel = keep ? { t: ti, ...keep } : null;
    showFigTab('cells');
    goTo(ti, y, x, 'end');
    markEditedSoon();
    return true;
  }
  // the packages a table needs, in the preamble: part of the step
  function addPackages(names) {
    const front = preambleSeg(), need = names.filter((n) => !paperLoads(n));
    if (!need.length) return;
    if (!front) { toast(`Put ${need.map((n) => `\\usepackage{${n}}`).join(' ')} into the preamble: it was not found`, 'error'); return; }
    for (const n of need) {
      const src = front.patched !== undefined ? front.patched : front.src, line = `\\usepackage{${n}}`;
      const all = [...src.matchAll(/^[^%\n]*\\usepackage[^\n]*$/gm)].filter((m) => !/\\begin\{document\}/.test(m[0])), last = all[all.length - 1];
      front.patched = last ? src.slice(0, last.index + last[0].length) + '\n' + line + src.slice(last.index + last[0].length) : src.replace('\\begin{document}', () => line + '\n\\begin{document}');
    }
    front.touched = true;
    toast(`Added ${need.map((n) => `\\usepackage{${n}}`).join(' ')} to ${DOC.main}`);
  }

  // ---- what the bar and the keys do, for the selection or the cell of the cursor

  const lineStyle = () => T.styleOf(table()) || (paperLoads('booktabs') || !/\\hline/.test(uncommented()) ? 'booktabs' : 'lines');
  const forLines = (style) => (style === 'booktabs' ? ['booktabs'] : []);
  const size = (r) => [r.y1 - r.y0 + 1, r.x1 - r.x0 + 1];
  const wholeCols = (r) => r.y0 === 0 && r.y1 === T.grid(table()).rows.length - 1, wholeRows = (r) => r.x0 === 0 && r.x1 === T.grid(table()).n - 1;
  // side 1: under or right of the selection, -1: over or left of it
  function addRows(side) {
    const r = region(), n = many() ? size(r)[0] : 1, o = here(), y = side > 0 ? r.y1 : r.y0 - 1;
    act((t) => { for (let k = 0; k < n; k++) T.insertRow(t, y); }, { seat: [y + 1, o ? o.x : 0] });
  }
  function addColumns(side) {
    const r = region(), n = many() ? size(r)[1] : 1, o = here(), x = side > 0 ? r.x1 + 1 : r.x0;
    act((t) => { for (let k = 0; k < n; k++) T.insertColumn(t, x); }, { seat: [o ? o.y : 0, x] });
  }
  function align(k) { const r = region(), one = !many(); act((t) => (T.specOf(t) || !one ? T.align(t, r, k, one) : 'spec'), { keep: one ? null : r }); }
  function letters(cmd) {
    const td = field(cell), s = getSelection();
    if (!many() && td && s.rangeCount && td.contains(s.anchorNode) && (!s.isCollapsed && s.toString() !== td.textContent || !td.textContent.trim())) {
      ACTION_DEFS.find((x) => x[0] === (cmd === 'textbf' ? 'bold' : 'emph'))[4]();
      return;
    }
    const r = region(), keep = many() ? r : null;
    act((t) => T.wrap(t, r, cmd), { keep });
  }
  function merge() {
    if (!many()) { toast('Select two cells or more: drag over them, or Shift and the arrows'); return; }
    const r = region();
    act((t) => T.merge(t, r), { seat: [r.y0, r.x0], load: r.y1 > r.y0 ? ['multirow'] : null });
  }
  function split() {
    const r = region();
    act((t) => T.split(t, r), { seat: [r.y0, r.x0], keep: r });
  }
  function clearCells() { const r = region(); act((t) => T.clear(t, r), { keep: r }); }
  function shade() { const r = region(), keep = many() ? r : null; act((t) => T.shade(t, r), { keep, load: ['colortbl'] }); }
  function moveBy(way, d) {
    const r = region(), o = here(), rows = way === 'row', to = rows ? (d < 0 ? r.y0 - 1 : r.y1 + 2) : (d < 0 ? r.x0 - 1 : r.x1 + 2);
    moveTo(way, r, to, many() ? r : null, o);
  }
  function moveTo(way, r, to, keep, o = here()) {
    const rows = way === 'row', [a, b] = rows ? [r.y0, r.y1] : [r.x0, r.x1], by = (to > b ? to - 1 - b : to - a);
    const part = keep && (rows ? { ...keep, y0: keep.y0 + by, y1: keep.y1 + by } : { ...keep, x0: keep.x0 + by, x1: keep.x1 + by });
    act((t) => (rows ? T.moveRows(t, a, b, to) : T.moveColumns(t, a, b, to)), { keep: part, seat: o && (rows ? [o.y + by, o.x] : [o.y, o.x + by]) });
  }
  function deleteRow() {
    const r = region(), o = here();
    if (T.grid(table()).rows.length === size(r)[0]) { toast('A table keeps at least one row'); return; }
    act((t) => { for (let y = r.y1; y >= r.y0; y--) if (!T.deleteRow(t, y)) return false; }, { seat: [r.y0, o ? o.x : 0] });
  }
  function deleteColumn() {
    const r = region(), o = here();
    if (!T.specOf(table())) { toast(TROUBLE.spec()); return; }
    if (T.grid(table()).n === size(r)[1]) { toast('A table keeps at least one column'); return; }
    act((t) => { for (let x = r.x1; x >= r.x0; x--) if (!L.deleteColumn(t, x)) return false; }, { seat: [o ? o.y : 0, Math.max(0, r.x0 - (r.x1 === T.grid(table()).n - 1 ? 1 : 0))] });
  }
  function deleteTable() {
    const seg = FV.seg;
    FIGPAGE.leave();
    structural(() => removeSeg(seg));
    toast('Deleted the table: Ctrl+Z restores it');
  }

  // ---- the menus of the bar

  function menu(b, rows, id = 'tablemenu') {
    openList({ id, cls: 'tablemenu', rows, active: 0,
      at: () => { if (!b.isConnected) return null; const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, h: r.height }; },
      key: (e) => { if (e.key.length === 1 || e.key === 'Backspace') closeList(); return false; },
      pick(row) { closeList(); row.fn(); } });
  }
  function remove() {
    const [h, w] = size(region());
    menu(delB, [{ label: h > 1 ? `These ${h} rows` : 'This row', fn: deleteRow, hint: 'Ctrl+D' }, { label: w > 1 ? `These ${w} columns` : 'This column', fn: deleteColumn }, { label: 'The whole table', fn: deleteTable }], 'tabledel');
  }
  function linesMenu() {
    const t = table(), g = T.grid(t), r = region(g), keep = many() ? r : null, style = lineStyle(), load = forLines(style), s = T.specOf(t);
    const over = T.linesAt(t, r.y0, g), under = T.linesAt(t, r.y1 + 1, g), tick = (on) => (on ? '✓' : '');
    const part = under.parts.some(([a, b]) => a === r.x0 && b === r.x1), sep = (x) => (x < g.n ? s.cols[x].sep : s.tail);
    const wide = r.x0 === 0 && r.x1 === g.n - 1, name = r.x0 === r.x1 ? 'this column' : `columns ${r.x0 + 1} to ${r.x1 + 1}`;
    menu(linesB, [
      { label: 'Line above', hint: tick(over.full), fn: () => act((x) => T.toggleFull(x, r.y0, style), { keep, load }) },
      { label: 'Line below', hint: tick(under.full), fn: () => act((x) => T.toggleFull(x, r.y1 + 1, style), { keep, load }) },
      ...(wide ? [] : [{ label: `Line below, under ${name} only`, hint: tick(part), fn: () => act((x) => T.togglePart(x, r.y1 + 1, r.x0, r.x1, style), { keep, load }) }]),
      ...(s ? [{ label: 'Lines down both sides', hint: tick(/\|/.test(sep(r.x0)) && /\|/.test(sep(r.x1 + 1))), fn: () => act((x) => T.toggleBeside(x, r.x0, r.x1), { keep }) }] : []),
      { label: 'Whole table: as in books', cls: 'tl-part', sub: 'above, under the head, below (booktabs)', fn: () => act((x) => T.restyle(x, 'booktabs'), { keep, load: ['booktabs'] }) },
      { label: 'Whole table: a line round every cell', fn: () => act((x) => T.restyle(x, 'lines'), { keep }) },
      { label: 'Whole table: no lines', fn: () => act((x) => T.restyle(x, 'none'), { keep }) },
    ]);
  }
  function moreMenu() {
    const g = T.grid(table()), r = region(g), o = here(), s = T.specOf(table()), fits = s && s.cols.some((c) => /^[pmbX]/.test(c.type));
    menu(moreB, [
      ...(s ? [fits ? { label: 'Columns as wide as their text', fn: () => act((t) => T.fit(t, 'content')) } : { label: 'As wide as the text, long cells wrap', fn: fitWidth }] : []),
      { label: 'Grey ground', fn: shade },
      { label: 'Row above', cls: 'tl-part', fn: () => addRows(-1) },
      { label: 'Column to the left', fn: () => addColumns(-1) },
      { label: 'Select this row', cls: 'tl-part', fn: () => { select({ t: cell[0], y0: r.y0, y1: r.y1, x0: 0, x1: g.n - 1, raw: true, from: [o.y, o.x] }); backToCell(); } },
      { label: 'Select this column', fn: () => { select({ t: cell[0], y0: 0, y1: g.rows.length - 1, x0: r.x0, x1: r.x1, raw: true, from: [o.y, o.x] }); backToCell(); } },
      { label: 'Select the whole table', hint: 'Ctrl+A', fn: () => { selectAll(); backToCell(); } },
      { label: 'From a CSV file…', sub: 'fills the cells from the cursor on', cls: 'tl-part', fn: () => file.click() },
    ]);
  }
  const backToCell = () => { const td = field(cell); if (td && document.activeElement !== td) { td.focus({ preventScroll: true }); getSelection().selectAllChildren(td); getSelection().collapseToEnd(); } };

  function mark() {
    if (!FV.page || FV.tab !== 'cells' || !table() || !table().rows[cell[1]]) return;
    const t = table(), g = T.grid(t), list = T.inPart(g, region(g)), first = list[0];
    if (!first) { mergeB.disabled = splitB.disabled = true; return; }
    for (const [k, b] of aligns) {
      const on = list.every((o) => T.alignOf(t, o) === k);
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.disabled = !T.specOf(t);
    }
    for (const [b, cmds] of [[boldB, ['textbf']], [italicB, ['emph', 'textit']]]) {
      const full = list.filter((o) => o.p.inner.trim()), on = full.length > 0 && full.every((o) => cmds.some((c) => T.isIn(o.p.inner, c) !== null));
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    }
    mergeB.disabled = list.length < 2;
    splitB.disabled = !list.some((o) => o.w > 1 || o.h > 1);
    const key = (USER_KEYS.figedit || ACTION_DEFS.find((x) => x[0] === 'figedit')[3] || [])[0];
    tip.textContent = key ? `${prettyKey(key)}: this bar` : '';
  }
  // the arrows go along the bar; Esc and the arrow down go back to the cell
  bar.addEventListener('keydown', (e) => {
    if (LIST.open || e.ctrlKey || e.altKey || e.metaKey) return;
    const all = [...bar.querySelectorAll('button:not(:disabled)')], i = all.indexOf(e.target);
    const to = { ArrowLeft: all[(i + all.length - 1) % all.length], ArrowRight: all[(i + 1) % all.length], Home: all[0], End: all[all.length - 1] }[e.key];
    if (to) { e.preventDefault(); e.stopPropagation(); to.focus(); }
    else if (/^(Escape|ArrowDown|Tab)$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); enter({ cell }); }
  });

  // ---- keys and focus in the cells

  BODY.addEventListener('focusin', (e) => {
    const td = e.target.closest('td[data-t]');
    if (!FV.page || FV.tab !== 'cells' || !td) return;
    const at = cellAt(td);
    if (at.join() !== cell.join()) FV.lastEditor = null;       // the next typing is a step of its own
    cell = at;
    if (sel && sel.t !== at[0]) { sel = null; paintSel(); }
    mark();
  });
  BODY.addEventListener('input', () => { if (FV.page && FV.tab === 'cells') { clearTimeout(tellSoon); tellSoon = setTimeout(tellWidth, 400); } });
  // is the caret in the first (dir -1) or last line of its cell, or at its very start or end?
  function onEdge(td, dir) {
    const r = selRange(), all = document.createRange(); all.selectNodeContents(td);
    const box = all.getBoundingClientRect(), c = r && [...r.getClientRects()].pop();
    return box.height < 36 || !c || (dir < 0 ? c.top - box.top < 14 : box.bottom - c.bottom < 14);
  }
  function atEnd(td, dir) {
    const s = getSelection();
    if (!s.rangeCount || !td.contains(s.focusNode)) return true;
    const r = document.createRange(); r.selectNodeContents(td);
    if (dir < 0) r.setEnd(s.focusNode, s.focusOffset); else r.setStart(s.focusNode, s.focusOffset);
    return !r.toString().replace(/\u200b/g, '').trim() && !r.cloneContents().querySelector('.chip');
  }
  const ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  BODY.addEventListener('keydown', (e) => {
    const td = FV.page && FV.tab === 'cells' && e.target.closest('td[data-t]');
    if (!td || e.isComposing) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (LIST.open) { if (/^(Enter|Tab|Escape|Arrow\w+)$/.test(e.key)) e.stopImmediatePropagation(); return; }
    if (sourceKeyAction(keyName(e)) === 'deleteline') { stop(); deleteRow(); return; }
    const arrow = ARROWS[e.key], ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a' && !USER_KEYS.linestart) { stop(); selectAll(); return; }
    if (arrow && e.altKey && !ctrl && !e.shiftKey) { stop(); moveBy(arrow[0] ? 'row' : 'col', arrow[0] + arrow[1]); return; }
    if (ctrl || e.altKey) return;
    const o = here(), t = cell[0], g = T.grid(table());
    if (!o) return;
    const several = many();
    if (arrow && e.shiftKey) {
      if (!several && (arrow[0] ? !onEdge(td, arrow[0]) : !atEnd(td, arrow[1]))) return;      // the text first
      stop();
      const [ay, ax] = several && sel.from ? sel.from : [o.y, o.x], r = region(g), fy = ay, fx = ax;
      let hy = several ? (r.y0 < fy ? r.y0 : r.y1) : (arrow[0] > 0 ? o.y + o.h - 1 : o.y), hx = several ? (r.x0 < fx ? r.x0 : r.x1) : (arrow[1] > 0 ? o.x + o.w - 1 : o.x);
      hy = Math.max(0, Math.min(g.rows.length - 1, hy + arrow[0])); hx = Math.max(0, Math.min(g.n - 1, hx + arrow[1]));
      select({ t, y0: fy, x0: fx, y1: hy, x1: hx, from: [fy, fx] });
      calm();
      return;
    }
    if (several) {
      if (/^(Backspace|Delete)$/.test(e.key)) { stop(); clearCells(); return; }
      if (e.key === 'Escape') { stop(); select(null); return; }
      if (!/^(Shift|Control|Alt|Meta|CapsLock)$/.test(e.key)) select(null);
      if (arrow) { stop(); return; }
    }
    const last = t === FV.tables.length - 1, end = last && o.y + o.h >= g.rows.length, all = fvFields();
    const down = () => (o.y + o.h < g.rows.length ? goTo(t, o.y + o.h, o.x) : last ? null : goTo(t + 1, 0, o.x));
    if (e.key === 'Escape') { stop(); FIGPAGE.leave('figure'); }
    else if (e.key === 'Tab' && e.shiftKey && td === all[0]) { stop(); toBar(); }
    else if (e.key === 'Tab' && !e.shiftKey && td === all[all.length - 1]) { stop(); addEnd(t, 0); }
    else if (e.key === 'Enter') { stop(); if (e.shiftKey) { if (o.y) goTo(t, o.y - 1, o.x); } else if (o.y + o.h >= g.rows.length) addEnd(t, o.x); else down(); }
    else if (e.key === 'ArrowDown' && onEdge(td, 1)) { stop(); if (end) FIGPAGE.leave(FIGPAGE.captionAbove(FV.seg) ? 'figure' : 'caption'); else down(); }
    else if (e.key === 'ArrowUp' && onEdge(td, -1)) {
      stop();
      if (o.y) goTo(t, o.y - 1, o.x);
      else if (t) goTo(t - 1, Infinity, o.x);
      else if (FIGPAGE.captionAbove(FV.seg)) FIGPAGE.leave('caption');
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && getSelection().isCollapsed && atEnd(td, arrow[1])) {
      const next = all[all.indexOf(td) + arrow[1]];
      stop();
      if (next) { const p = placeOf(cellAt(next)); goTo(cellAt(next)[0], p.y, p.x, arrow[1] > 0 ? 'start' : 'end'); }
    }
  }, true);
  function addEnd(t, x) {
    const y = T.grid(FV.tables[t]).rows.length - 1;
    act((q) => T.insertRow(q, y), { ti: t, seat: [y + 1, x] });
    const g = T.grid(FV.tables[t]); FV.tables[t].rows[g.rows[y + 1]].typedOn = true;
  }
  const toBar = () => bar.querySelector('button').focus();
  // the paper's own keys while the cursor is in a cell or in the bar: true when they stop here
  function takes(e, k) {
    const own = ACTION_DEFS.find(([id, , , keys]) => (USER_KEYS[id] || keys || []).includes(k));
    if (own && GLOBAL_KEYS[k] && /^(undo|redo|save)$/.test(own[0])) return false;
    if (own && own[0] === 'finder') return false;       // the search lies over the table, which stays
    if (own && own[0] === 'figedit') {        // the bar; pressed again there: the window
      const seg = FV.seg;
      e.preventDefault();
      if (bar.contains(e.target)) { FIGPAGE.leave(); openFigure(seg); } else toBar();
      return true;
    }
    if (own && /^(bold|emph|italic)$/.test(own[0]) && many()) { e.preventDefault(); letters({ bold: 'textbf', emph: 'emph', italic: 'textit' }[own[0]]); return true; }
    if (own && own[2] === 'text') { if (!bar.contains(e.target) && ATCURSOR.IN_CELL.test(own[0])) return false; e.preventDefault(); return bar.contains(e.target) || ATCURSOR.inFigure(own[0]); }
    if (!GLOBAL_KEYS[k]) return true;
    FIGPAGE.leave('figure');
    return false;
  }
  // a row that Enter or Tab made at the end, with nothing in it, was only the place to go on
  function tidy() {
    read();
    for (const t of FV.tables) for (let k = t.rows.length - 1; k > 0; k--) {
      const r = t.rows[k];
      if (r.empty) continue;
      if (!r.typedOn || r.cells.some((c) => c.content.trim())) break;
      L.deleteRow(t, k);
    }
  }
  // the formula box of a cell goes with the cells, with what is in it
  function away() {
    if (LIST.open && /^table(del|menu)$/.test(LIST.o.id)) closeList();
    sel = null; clearTimeout(tellSoon); sizes.disconnect(); BODY.classList.remove('has-sel');
    if (drawerChip && BODY.contains(drawerChip)) closeDrawer(true);
  }

  // ---- cells in and out

  const CELLS_MIME = 'application/x-paper-editor-cells';
  const cellSource = (v) => { const d = el('div'); d.append(...pastedNodes(v)); keepLettersOf(''); return oneParagraph(ser(d)); };
  // the text of a cell for another program: formulas as LaTeX
  function plainOf(src) {
    const d = el('div');
    renderTokens(L.tokenize(src), d, {});
    for (const c of d.querySelectorAll('.chip')) if (d.contains(c)) c.replaceWith(c.dataset.src || c.textContent);
    return d.textContent.replace(/\u200b/g, '').replace(/\u00a0/g, ' ').trim();
  }
  // the cells of the first table of a web page, or null
  function fromHtml(html) {
    if (!/<table/i.test(html)) return null;
    const tbl = new DOMParser().parseFromString(html, 'text/html').querySelector('table'), out = [];
    if (!tbl) return null;
    [...tbl.rows].slice(0, 2000).forEach((tr, y) => {
      let x = 0;
      const row = out[y] = out[y] || [];
      for (const td of [...tr.cells].slice(0, 200)) {
        while (row[x] !== undefined) x++;
        for (const br of td.querySelectorAll('br')) br.replaceWith(' ');
        const text = cleanPasted(td.textContent).replace(/\s+/g, ' ').trim();
        for (let dy = 0; dy < Math.min(td.rowSpan || 1, tbl.rows.length - y); dy++) for (let dx = 0; dx < Math.min(td.colSpan, 200); dx++) (out[y + dy] = out[y + dy] || [])[x + dx] = dy || dx ? '' : text;
      }
    });
    const n = Math.max(0, ...out.map((r) => r.length));
    const rows = out.map((r) => Array.from({ length: n }, (_, i) => r[i] || '')).filter((r) => r.some(Boolean));
    return rows.length && n ? rows : null;
  }
  // [[value]] and whether the values are LaTeX already
  function cellsOf(data) {
    const own = data.getData(CELLS_MIME);
    if (own) { try { const v = JSON.parse(own); if (Array.isArray(v) && v.length && v.every((r) => Array.isArray(r) && r.every((x) => typeof x === 'string'))) return [v, true]; } catch (e) { /* the plain text then */ } }
    if (data.getData(LATEX_MIME)) return null;
    if (/\t/.test(data.getData('text/plain')) && proseForCell(data)) return null;      // static/features/trouble.js
    const rows = fromHtml(data.getData('text/html')) || T.readCells(cleanPasted(data.getData('text/plain')));
    return rows && (rows.length > 1 || rows[0].length > 1) ? [rows, false] : null;
  }
  // the values from the cursor on (or from the corner of the selection); the table grows
  function fillFrom(rows, latex) {
    const r = region(), n = Math.max(...rows.map((x) => x.length));
    act((t) => {
      while (L.tabularCols(t) < r.x0 + n) T.insertColumn(t, L.tabularCols(t));
      while (T.grid(t).rows.length < r.y0 + rows.length) T.insertRow(t, T.grid(t).rows.length - 1);
      for (let y = 0; y < rows.length; y++) T.fill(t, T.grid(t).rows[r.y0 + y]);
      const g = T.grid(t);
      rows.forEach((row, y) => row.forEach((v, x) => {
        const o = g.at[r.y0 + y][r.x0 + x];
        if (!o || o.under || o.x !== r.x0 + x) return;
        setCell(o.c, o.p.pre + (latex ? v : cellSource(v)) + o.p.post, o.ci);
      }));
    }, { seat: [r.y0, r.x0], keep: { y0: r.y0, x0: r.x0, y1: r.y0 + rows.length - 1, x1: r.x0 + n - 1 } });
  }
  BODY.addEventListener('paste', (e) => {
    if (!FV.page || FV.tab !== 'cells' || !e.target.closest || !e.target.closest('td[data-t]')) return;
    const got = cellsOf(e.clipboardData), stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (got) { stop(); fillFrom(...got); return; }
    if (!many()) return;                            // text into the cell: cellPaste
    // one value for all the cells selected
    const text = cleanPasted(e.clipboardData.getData('text/plain')).replace(/\s+/g, ' ').trim(), r = region();
    stop();
    const src = (e.clipboardData.getData(LATEX_MIME) || cellSource(text)).trim();
    if (src) act((t) => { const g = T.grid(t); for (const o of T.inPart(g, r)) setCell(o.c, o.p.pre + oneParagraph(src) + o.p.post, o.ci); }, { keep: r });
  }, true);
  for (const type of ['copy', 'cut']) BODY.addEventListener(type, (e) => {
    if (!FV.page || FV.tab !== 'cells' || !many()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    read();
    const g = T.grid(table()), r = region(g), rows = [];
    for (let y = r.y0; y <= r.y1; y++) rows.push(Array.from({ length: r.x1 - r.x0 + 1 }, (_, i) => { const o = g.at[y][r.x0 + i]; return o && !o.under && o.x === r.x0 + i ? o.p.inner.trim() : ''; }));
    const plain = rows.map((row) => row.map(plainOf)), tbl = el('table');
    for (const row of plain) { const tr = el('tr'); for (const v of row) tr.append(el('td', '', v)); tbl.append(tr); }
    e.clipboardData.setData('text/plain', T.separated(plain));
    e.clipboardData.setData('text/html', tbl.outerHTML);
    e.clipboardData.setData(CELLS_MIME, JSON.stringify(rows));
    if (type === 'cut') clearCells(); else toast(`Copied ${rows.length} × ${rows[0].length} cells`);
  }, true);
  const file = el('input'); file.type = 'file'; file.accept = '.csv,.tsv,.txt,text/csv'; file.id = 'tablecsv'; file.hidden = true;
  document.body.append(file);
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    const text = f.size > 2e6 ? null : await f.text();
    file.value = '';
    const rows = text === null ? null : T.readCells(text, true);
    if (!FV.page || FV.tab !== 'cells') return;
    if (!rows) { toast(text === null ? `${f.name} is too large for a table (over 2 MB)` : `No rows were found in ${f.name}`, 'error'); return; }
    if (rows.length > 300 || rows[0].length > 40) { toast(`${f.name} has ${rows.length} rows and ${rows[0].length} columns: too many for a table in a paper`, 'error'); return; }
    fillFrom(rows, false);
  });

  // Rows of values pasted on an empty line of the text: a table is offered.
  doc.addEventListener('paste', (e) => {
    if (FV.page || !e.clipboardData || e.clipboardData.files.length || /^(TEXTAREA|INPUT)$/.test(e.target.tagName) || !emptyHere()) return;
    const data = e.clipboardData, own = data.getData(CELLS_MIME);
    if (!own && (data.getData(LATEX_MIME) || /<table/i.test(data.getData('text/html')))) return;      // (a table of a web page becomes one already)
    const got = cellsOf(data);
    if (!got || got[0].length < 2 || got[0].length > 300 || got[0][0].length < 2 || got[0][0].length > 40) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const keep = new DataTransfer(), [rows, latex] = got;
    keep.setData('text/plain', data.getData('text/plain'));
    const r = selRange().cloneRange(), host = hostOf(r.startContainer);
    openList({ id: 'tablepaste', rows: [{ label: 'A table', hint: `${rows.length} × ${rows[0].length}` }, { label: 'The text as it is' }], active: 0,
      at: () => { if (!host.isConnected) return null; const q = r.getClientRects()[0] || host.getBoundingClientRect(); return { x: q.left, y: q.top, h: Math.min(q.height, 30) }; },
      key: (k) => { if (k.key.length === 1 || k.key === 'Backspace') closeList(); return false; },
      pick(row) {
        closeList();
        if (row.hint) insertTable(() => {}, { rows: rows.length, cols: rows[0].length, data: rows.map((x) => x.map((v) => (latex ? v : cellSource(v)))) });
        else pasteFrom(keep);
      } });
  }, true);
  function emptyHere() {
    const r = selRange(), host = r && r.collapsed && hostOf(r.startContainer), seg = host && segOf(host);
    if (!seg || seg.kind !== 'para' || seg.edit !== host) return false;
    const blank = (n) => !n || (n.nodeType === 3 ? !n.data.trim() : n.tagName === 'BR'), broken = (n) => !n || (n.classList && n.classList.contains('parbreak'));
    let n = r.startContainer;
    if (n === host) n = host.childNodes[r.startOffset] || host.lastChild;
    if (!n) return true;
    if (!blank(n)) return false;
    let a = n.previousSibling, b = n.nextSibling;
    while (a && blank(a)) a = a.previousSibling;
    while (b && blank(b)) b = b.nextSibling;
    return broken(a) && broken(b);
  }

  // ---- how wide it is

  // The text at 10 pt in the letters of LaTeX (those of KaTeX): one pixel is one point.
  const ruler = el('div', 'tb-ruler'), widths = new Map();
  let ready = false, tellSoon = null;
  function measure(src) {
    if (!src.trim()) return 0;
    if (widths.has(src)) return widths.get(src);
    if (!ruler.isConnected) document.body.append(ruler);
    ruler.textContent = '';
    renderTokens(L.tokenize(src), ruler, {});
    const w = ruler.getBoundingClientRect().width;
    ruler.textContent = '';
    if (ready) widths.set(src, w);
    return w;
  }
  const UNIT = { cm: 28.45, mm: 2.845, in: 72.27, pt: 1, em: 10, ex: 4.3, pc: 12 };
  // { room, cols: [natural width of each column], total } in pt, or null when it is not known
  function widthsOf(t) {
    const src = FV.src, head = src.slice(0, t.start), s = T.specOf(t), col = NEXTGAME.lineWidth(/^\s*\\begin\{(table|figure)\*\}/.test(src));
    if (!s || col === null || (t.env === 'tabular*' && !t.newEnv) || /\\(resizebox|scalebox|adjustbox|begin\{(adjustbox|sideways\w*|minipage|subtable|subfigure|landscape|wrap\w+|threeparttable)\})/.test(head) || /\\begin\{sideways/.test(head)) return null;
    const { room, two } = col;
    const small = [...head.matchAll(/\\(small|footnotesize|scriptsize|tiny)(?![A-Za-z])/g)].pop(), scale = col.scale * (small ? { small: .9, footnotesize: .8, scriptsize: .7, tiny: .5 }[small[1]] : 1);
    const gap = /\\setlength\s*\{?\\tabcolsep\}?\s*\{([\d.]+)(pt|em|mm)\}/.exec(head), sep = gap ? gap[1] * UNIT[gap[2]] : 6;
    const g = T.grid(t), cols = s.cols.map((c) => {
      if (/^X/.test(c.type)) return 0;
      const m = /^[pmb]\{\s*([\d.]*)\s*(\\(?:linewidth|textwidth|columnwidth|hsize)|[a-z]{2})\s*\}/.exec(c.type);
      return m ? (m[1] === '' ? 1 : +m[1]) * (m[2][0] === '\\' ? room : UNIT[m[2]] || 0) : null;
    }), fixed = cols.map((c) => c !== null);
    const text = cols.map(() => 0);
    for (const o of g.list) if (o.w === 1) text[o.x] = Math.max(text[o.x], measure(o.p.inner) * scale);
    text.forEach((w, x) => { if (!fixed[x]) cols[x] = w; });
    for (const o of g.list) if (o.w > 1 && !o.under) {
      const own = cols.slice(o.x, o.x + o.w), more = measure(o.p.inner) * scale - own.reduce((a, b) => a + b, 0) - 2 * sep * (o.w - 1), free = own.map((_, i) => o.x + i).filter((x) => !fixed[x]);
      if (more > 0 && free.length) cols[free[free.length - 1]] += more;
    }
    const ends = (/@\{\s*\}/.test(s.cols[0].sep) ? 0 : sep) + (/@\{\s*\}/.test(s.tail) ? 0 : sep);
    return { room, two, cols, text, sep, total: cols.reduce((a, b) => a + b, 0) + 2 * sep * (cols.length - 1) + ends };
  }
  const note = el('div', 'tb-note'); note.hidden = true; note.setAttribute('role', 'status');
  const noteText = el('span'), fitB = el('button', '', 'Fit it: long cells wrap'), starB = el('button', '', 'Across both columns');
  for (const [b, fn] of [[fitB, () => fitWidth()], [starB, () => across()]]) { b.type = 'button'; b.onmousedown = (e) => e.preventDefault(); b.onclick = fn; }
  note.append(noteText, fitB, starB);
  function tellWidth() {
    if (!FV.page || FV.tab !== 'cells') return;
    if (!ready) {
      document.fonts.load('10px KaTeX_Main').then(() => { ready = true; tellWidth(); }, () => {});
      note.hidden = true;
      return;
    }
    let bad = null;
    FV.tables.forEach((t, i) => { const w = widthsOf(t); if (w && w.total > w.room + 4 && (!bad || w.total - w.room > bad.by)) bad = { i, by: w.total - w.room, two: w.two }; });
    note.hidden = !bad;
    if (!bad) return;
    note.dataset.t = bad.i;
    noteText.textContent = `This table is about ${Math.max(1, Math.round(bad.by / 28.45 * 2) / 2)} cm wider than ${bad.two && !/^\s*\\begin\{(table|figure)\*\}/.test(FV.src) ? 'its column' : 'the text'}`;
    const s = T.specOf(FV.tables[bad.i]);
    fitB.hidden = s.cols.some((c) => /^X/.test(c.type));
    starB.hidden = !(bad.two && /^\s*\\begin\{table\}/.test(FV.src));
  }
  // The columns with the longest text get what the others leave of the line: with
  // tabularx, or with p{} in a paper that sets its tables so.
  function fitWidth() {
    const ti = !note.hidden ? +note.dataset.t : cell[0], t = FV.tables[ti], s = T.specOf(t), w = widthsOf(t), r = region();
    const p = !paperLoads('tabularx') && /\\begin\{tabular\}(?:\[[^\]]*\])?\{[^}\n]*\bp\{/.test(uncommented());
    let xs;
    if (many() && ti === cell[0] && wholeCols(r) && !wholeRows(r)) xs = Array.from({ length: size(r)[1] }, (_, i) => r.x0 + i);
    else {
      const text = w ? w.text : s.cols.map((_, x) => Math.max(...T.grid(t).list.filter((o) => o.x === x && o.w === 1).map((o) => o.p.inner.length), 0));
      const order = text.map((_, x) => x).sort((a, b) => text[b] - text[a]);
      xs = [order[0]];
      const left = () => (w ? (w.room - 2 * w.sep * s.cols.length - w.cols.reduce((a, b, x) => a + (xs.includes(x) ? 0 : b), 0)) / xs.length : Infinity);
      while (left() < 50 && xs.length < order.length) xs.push(order[xs.length]);
    }
    const free = w ? (w.room - 2 * w.sep * s.cols.length - w.cols.reduce((a, b, x) => a + (xs.includes(x) ? 0 : b), 0)) / xs.length / w.room : .8 / s.cols.length;
    act((x) => T.fit(x, p ? 'p' : 'tabularx', xs, String(Math.max(.05, Math.floor(free * 100) / 100)).replace(/^0/, '')), { ti, load: p ? null : ['tabularx'] });
  }
  // a table over both columns of the page
  function across() {
    const before = figureWithEdits(), was = cell.slice();
    pushDraft({ src: before, at: null });
    FV.src = before.replace(/^(\s*)\\begin\{table\}/, '$1\\begin{table*}').replace(/\\end\{table\}(\s*)$/, '\\end{table*}$1');
    FV.tables = L.parseTabulars(FV.src);
    showFigTab('cells'); enter({ cell: was }); markEditedSoon();
  }

  // ---- the handles, and the + between rows and columns

  const drop = el('div', 'tb-drop'), plus = el('button', 'tb-plus', '+');
  plus.type = 'button'; plus.tabIndex = -1;
  const sizes = new ResizeObserver(() => { for (const b of BODY.querySelectorAll('.tabular-preview')) if (b.lay) b.lay(); });
  // the places of the edges of rows and columns in the box, in px
  function edges(box, tbl, ti) {
    const g = T.grid(FV.tables[ti]), o0 = box.getBoundingClientRect(), dx = box.scrollLeft - o0.left, dy = box.scrollTop - o0.top;
    const X = new Array(g.n + 1), Y = [...tbl.rows].map((r) => r.getBoundingClientRect().top + dy), b = tbl.getBoundingClientRect();
    Y.push(b.bottom + dy);
    for (const td of tbl.querySelectorAll('td[data-t]')) {
      const o = g.list.find((q) => q.ri === +td.dataset.r && q.ci === +td.dataset.c), q = td.getBoundingClientRect();
      if (o) { X[o.x] = q.left + dx; X[o.x + o.w] = q.right + dx; }
    }
    X[0] = b.left + dx; X[g.n] = b.right + dx;
    for (let i = 1; i < g.n; i++) if (X[i] === undefined) { let j = i; while (X[j] === undefined) j++; X[i] = X[i - 1] + (X[j] - X[i - 1]) / (j - i + 1); }
    return { X, Y };
  }
  function grips(box, tbl, ti) {
    const g = T.grid(FV.tables[ti]), list = [];
    const grip = (way, i) => {
      const b = el('button', `grip ${way}`); b.type = 'button'; b.tabIndex = -1; b.contentEditable = 'false';
      Object.assign(b.dataset, { way, i, t: ti });
      b.title = way === 'col' ? `Column ${i + 1}: click to select it, drag to move it (Alt+← →)` : `Row ${i + 1}: click to select it, drag to move it (Alt+↑ ↓)`;
      b.setAttribute('aria-label', `Select ${way === 'col' ? 'column' : 'row'} ${i + 1}`);
      b.onmousedown = (e) => { if (e.button === 0) grab(e, box, way, i, ti); };
      box.append(b); list.push(b);
    };
    for (let x = 0; x < g.n; x++) grip('col', x);
    for (let y = 0; y < g.rows.length; y++) grip('row', y);
    box.lay = () => {
      if (!box.isConnected || !FV.tables[ti]) return;
      const { X, Y } = edges(box, tbl, ti);
      for (const b of list) {
        const i = +b.dataset.i;
        if (b.dataset.way === 'col') Object.assign(b.style, { left: X[i] + 1 + 'px', width: Math.max(4, X[i + 1] - X[i] - 2) + 'px', top: Y[0] - 11 + 'px' });
        else Object.assign(b.style, { top: Y[i] + 1 + 'px', height: Math.max(4, Y[i + 1] - Y[i] - 2) + 'px', left: X[0] - 12 + 'px' });
      }
    };
    // (a column can grow at the cost of another, the table as wide as before)
    for (const n of [tbl, box, ...tbl.querySelectorAll('td')]) sizes.observe(n);
    box.addEventListener('mousemove', (e) => showPlus(e, box, tbl, ti));
    box.addEventListener('mouseleave', () => { plus.remove(); });
  }
  // the + at the edge between two rows or columns, by their handles, and at the far sides
  function showPlus(e, box, tbl, ti) {
    if (e.buttons || e.target === plus) return;
    const { X, Y } = edges(box, tbl, ti), o = box.getBoundingClientRect(), x = e.clientX - o.left + box.scrollLeft, y = e.clientY - o.top + box.scrollTop;
    const n = X.length - 1, m = Y.length - 1, near = (list, v) => list.findIndex((q) => Math.abs(q - v) < 6);
    let way = null, i, px, py;
    if (x > X[n] + 1 && y > Y[0] && y < Y[m]) { way = 'col'; i = n; px = X[n] + 10; py = y; }
    else if (y > Y[m] + 1 && x > X[0] && x < X[n]) { way = 'row'; i = m; px = x; py = Y[m] + 9; }
    else if (y < Y[0] && (i = near(X, x)) >= 0) { way = 'col'; px = X[i]; py = Y[0] - 6; }
    else if (x < X[0] && (i = near(Y, y)) >= 0) { way = 'row'; px = X[0] - 7; py = Y[i]; }
    if (!way) { plus.remove(); return; }
    if (plus.parentNode !== box) box.append(plus);
    Object.assign(plus.style, { left: px + 'px', top: py + 'px' });
    plus.title = way === 'col' ? 'A column here' : 'A row here';
    plus.setAttribute('aria-label', plus.title);
    plus.onmousedown = (d) => d.preventDefault();
    plus.onclick = () => { plus.remove(); act((t) => (way === 'col' ? T.insertColumn(t, i) : T.insertRow(t, i - 1)), { ti, seat: way === 'col' ? [0, i] : [i, 0] }); };
  }
  // press on a handle: the row or column is selected; dragged, it moves
  function grab(e, box, way, i, ti) {
    e.preventDefault(); e.stopPropagation();
    const cols = way === 'col', g = T.grid(FV.tables[ti]), full = cols ? { y0: 0, y1: g.rows.length - 1, raw: true } : { x0: 0, x1: g.n - 1, raw: true };
    const r0 = many() && cell[0] === ti ? region() : null, inSel = r0 && (cols ? wholeCols(r0) && i >= r0.x0 && i <= r0.x1 : wholeRows(r0) && i >= r0.y0 && i <= r0.y1);
    if (e.shiftKey && r0 && (cols ? wholeCols(r0) : wholeRows(r0))) {
      const from = sel.from || [r0.y0, r0.x0];
      select({ t: ti, ...full, ...(cols ? { x0: Math.min(from[1], i), x1: Math.max(from[1], i) } : { y0: Math.min(from[0], i), y1: Math.max(from[0], i) }), from });
      return;
    }
    if (!inSel) {
      goTo(ti, cols ? 0 : i, cols ? i : 0, 'end');
      select({ t: ti, ...full, ...(cols ? { x0: i, x1: i } : { y0: i, y1: i }), from: cols ? [0, i] : [i, 0] });
      // (a table of one row or one column has nothing else to show)
    }
    const r = region(), tbl = box.querySelector('table'), start = cols ? e.clientX : e.clientY;
    let to = null;
    const move = (m) => {
      const o = box.getBoundingClientRect(), { X, Y } = edges(box, tbl, ti), list = cols ? X : Y, v = cols ? m.clientX - o.left + box.scrollLeft : m.clientY - o.top + box.scrollTop;
      if (to === null && Math.abs((cols ? m.clientX : m.clientY) - start) < 5) return;
      to = list.reduce((a, q, k) => (Math.abs(q - v) < Math.abs(list[a] - v) ? k : a), 0);
      box.append(drop);
      drop.className = 'tb-drop ' + way;
      Object.assign(drop.style, cols ? { left: X[to] - 1 + 'px', top: Y[0] + 'px', height: Y[Y.length - 1] - Y[0] + 'px', width: '' } : { top: Y[to] - 1 + 'px', left: X[0] + 'px', width: X[X.length - 1] - X[0] + 'px', height: '' });
    };
    const up = () => {
      removeEventListener('mousemove', move, true); drop.remove();
      if (to !== null && (cols ? to < r.x0 || to > r.x1 + 1 : to < r.y0 || to > r.y1 + 1)) moveTo(way, r, to, r);
    };
    addEventListener('mousemove', move, true);
    addEventListener('mouseup', up, { once: true, capture: true });
  }

  // ---- the mouse

  // drag over cells, or Shift+click: they are selected
  BODY.addEventListener('mousedown', (e) => {
    const td = FV.page && FV.tab === 'cells' && e.button === 0 && e.target.closest && e.target.closest('td[data-t]');
    if (!td) return;
    const on = cellAt(td), p = placeOf(on);
    if (!p) return;
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && on[0] === cell[0] && td !== field(cell)) {
      const [y, x] = many() && sel.from ? sel.from : [here().y, here().x];
      e.preventDefault();
      select({ t: on[0], y0: y, x0: x, y1: p.y, x1: p.x, from: [y, x] }); calm();
      return;
    }
    if (sel) select(null);
    const move = (m) => {
      const q = document.elementFromPoint(m.clientX, m.clientY), over = q && q.closest('#fv-body td[data-t]');
      if (!(m.buttons & 1)) { up(); return; }
      if (!over || +over.dataset.t !== on[0] || (over === td && !many())) { if (many()) m.preventDefault(); return; }
      m.preventDefault();
      BODY.classList.add('dragging');
      const h = placeOf(cellAt(over));
      select(over === td ? null : { t: on[0], y0: p.y, x0: p.x, y1: h.y, x1: h.x, from: [p.y, p.x] });
      calm(td);
    };
    const up = () => { calm(td); setTimeout(() => calm(td), 0); BODY.classList.remove('dragging'); removeEventListener('mousemove', move, true); removeEventListener('mouseup', up, true); };
    addEventListener('mousemove', move, true); addEventListener('mouseup', up, true);
  }, true);

  const CELLS = '.seg.table > div:first-child, .seg.figure > div:first-child';
  doc.addEventListener('click', (e) => {
    const hit = e.target.closest('.tabular-preview td, .seg.table > div:first-child > img, .seg.figure > div:first-child > img, .seg.table > div:first-child > .small');
    if (!hit || !hit.closest(CELLS) || hit.closest('.figpage') || e.ctrlKey || e.metaKey || e.shiftKey || !getSelection().isCollapsed || DIFF.on || SRC.on) return;
    const seg = segOf(hit);
    if (!seg || (seg.kind !== 'table' && seg.kind !== 'figure')) return;
    if (!FIGPAGE.can(seg)) {
      if (seg.kind === 'table') toast(`${why(segSource(seg)) || 'This table cannot be edited here now'}. A double-click opens its LaTeX`);
      return;
    }
    if (FIGPAGE.mode(seg) !== 'cells') return;
    e.stopPropagation(); e.preventDefault();
    const img = hit.tagName !== 'TD', r = (img ? hit : hit.closest('table')).getBoundingClientRect(), y0 = hit.getBoundingClientRect().top;
    const x = Math.min(.999, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(.999, Math.max(0, (e.clientY - r.top) / r.height));
    let at = null;
    if (!img) {
      const box = hit.closest('.tabular-preview'), tr = hit.parentElement, t = [...box.querySelectorAll('table')].indexOf(hit.closest('table'));
      const rows = T.grid(L.parseTabulars(segSource(seg))[t]).rows;
      const p = document.caretRangeFromPoint(e.clientX, e.clientY);
      at = { cell: [t, rows[tr.rowIndex], +hit.dataset.c || 0], caret: p && p.startContainer.nodeType === 3 && hit.contains(p.startContainer) && !p.startContainer.parentElement.closest('.chip') ? offsetIn(hit, p) : null };
    }
    if (!FIGPAGE.open(seg, at)) return;
    let td = field(cell);
    if (img) {        // the cell that is in the same place of the table
      const tables = [...BODY.querySelectorAll('table')], box = tables[0].getBoundingClientRect(), last = tables[tables.length - 1].getBoundingClientRect();
      const px = box.left + x * box.width, py = box.top + y * (last.bottom - box.top), near = (q) => Math.max(q.top - py, py - q.bottom, 0) * 1000 + Math.max(q.left - px, px - q.right, 0);
      td = [...BODY.querySelectorAll('td[data-t]')].sort((a, b) => near(a.getBoundingClientRect()) - near(b.getBoundingClientRect()))[0];
      enter({ cell: cellAt(td) });
    }
    // the cell stays under the mouse: the bar moves what is above it
    if (td) scrollBy(0, img ? td.getBoundingClientRect().top + td.offsetHeight / 2 - e.clientY : td.getBoundingClientRect().top - y0);
  }, true);
  function offsetIn(td, r) {
    let n = 0;
    const w = document.createTreeWalker(td, NodeFilter.SHOW_TEXT, (x) => (x.parentElement.closest('.chip') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    for (let x; (x = w.nextNode());) { if (x === r.startContainer) return n + r.startOffset; n += x.data.length; }
    return null;
  }

  // ------------------------------------------------------------ "/table"

  // Over the table or under it: as in the last table of the paper, else as the class wants it.
  function captionFirst() {
    for (const s of [...ORDER].reverse()) {
      if (s.kind !== 'table' || s.removed) continue;
      const c = L.captionParts(s.src);
      if (c && L.parseTabulars(s.src).length) return captionAbove(c.prefix);
    }
    return /^(llncs|lncs|svjour|sn-jnl|lipics|iacr|acmart|IEEEtran|elsarticle|cas-|amsart)/.test(DOC.docclass || '');
  }
  // rows x cols, booktabs lines, the first row the head; data: the source of the cells
  function source({ rows = 3, cols = 2, data = null } = {}) {
    const cap = `  \\caption{}\n  \\label{${freeLabel('tab:table')}}\n`, above = captionFirst();
    const line = (y) => '    ' + Array.from({ length: cols }, (_, x) => (data && data[y] && data[y][x]) || '').join(' & ').replace(/^ /, '') + ' \\\\\n';
    // columns of numbers stand at the right
    const spec = Array.from({ length: cols }, (_, x) => { const v = data ? data.slice(1).map((r) => r[x] || '').filter(Boolean) : []; return v.length && v.every((s) => /^\$?[-+\u2212]?[\d.,\s]+(\\?%)?\$?$/.test(s)) ? 'r' : 'l'; }).join('');
    const body = Array.from({ length: rows }, (_, y) => line(y) + (y === 0 && rows > 1 ? '    \\midrule\n' : '')).join('');
    return `\\begin{table}[t]\n  \\centering\n${above ? cap : ''}  \\begin{tabular}{${spec}}\n    \\toprule\n${body}    \\bottomrule\n  \\end{tabular}\n${above ? '' : cap}\\end{table}`;
  }
  let next = null;
  const loadBooktabs = () => {
    const line = '\\usepackage{booktabs}', done = intoPreamble(line, /\\usepackage/);
    toast(done ? `Added ${line} to ${DOC.main}` : `Put ${line} into the preamble: it was not found`, done ? undefined : 'error');
  };
  const needs = () => !paperLoads('booktabs');
  const find = (src) => { const label = /\\label\{[^}]*\}/.exec(src)[0]; return ORDER.find((s) => s.kind === 'table' && s.src.includes(label)); };
  const openNew = () => { const seg = next; next = null; if (!seg) return; FIGPAGE.open(seg, { cell: [0, 0, 0] }); const r = seg.el.getBoundingClientRect(); if (r.height < innerHeight / 2) revealChanged(r, seg); };      // (made at the foot of the window: all of it comes into view)
  // from the + menu: put(src) puts the block where it goes
  function make(put, size) {
    const src = source(size);
    structural(() => { if (needs()) loadBooktabs(); put(src); return null; });
    next = find(src); openNew();
  }
  // at the cursor, on an empty line; clear() takes away what was typed for it
  function insertTable(clear, size) {
    fire(() => {
      clear();
      if (needs()) structuralHere(loadBooktabs);
      const src = source(size);
      if (!putBlock(src)) return false;
      next = find(src);
    });
    openNew();
  }

  // The grid of squares for the size: the mouse, or the arrows; Enter takes it.
  const MOST = { rows: 8, cols: 8 }, pick = { rows: 3, cols: 2 };
  const picker = el('div', 'tb-size'), squares = el('div', 'tb-squares'), sizeText = el('div', 'tb-size-text');
  sizeText.setAttribute('role', 'status');
  for (let y = 1; y <= MOST.rows; y++) for (let x = 1; x <= MOST.cols; x++) { const s = el('span', 'tb-sq'); s.dataset.y = y; s.dataset.x = x; squares.append(s); }
  picker.append(squares, sizeText);
  let onPick = null;
  function setSize(rows, cols) {
    cols = Math.max(2, cols);                   // (LaTeX tells an empty row of one column from no row by nothing)
    Object.assign(pick, { rows, cols });
    for (const s of squares.children) s.classList.toggle('on', +s.dataset.y <= rows && +s.dataset.x <= cols);
    sizeText.textContent = `${rows} × ${cols}: ${rows} row${rows > 1 ? 's' : ''}, ${cols} column${cols > 1 ? 's' : ''}`;
  }
  squares.addEventListener('mousemove', (e) => { const s = e.target.closest('.tb-sq'); if (s) setSize(+s.dataset.y, +s.dataset.x); });
  squares.addEventListener('mousedown', (e) => { const s = e.target.closest('.tb-sq'); if (!s) return; e.preventDefault(); e.stopPropagation(); setSize(+s.dataset.y, +s.dataset.x); onPick(); });
  // the arrows change the size; up and down only when the list has nothing else to choose
  function sizeKey(e, all) {
    const d = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && ARROWS[e.key];
    if (!d || (d[0] && !all)) return false;
    setSize(Math.max(1, Math.min(MOST.rows, pick.rows + d[0])), Math.max(1, Math.min(MOST.cols, pick.cols + d[1])));
    return true;
  }
  function ask(anchor, put) {
    const r = anchor.getBoundingClientRect(), x = r.left, y = r.top + scrollY, h = r.height;
    setSize(3, 2);
    onPick = () => { closeList(); make(put, { ...pick }); };
    openList({ id: 'tablesize', cls: 'tablesize', rows: [], foot: picker, at: () => ({ x, y: y - scrollY, h }),
      key: (e) => { if (e.key === 'Enter') { onPick(); return true; } if (e.key.length === 1 || e.key === 'Tab') closeList(); return sizeKey(e, true); } });
  }
  const SIZE = /^(\d{1,2})(?:\s*[x×*,]\s*(\d{0,2}))?$/;
  let typedSize = '';
  document.addEventListener('DOMContentLoaded', () => addSlash({ id: 'table', label: 'Table', words: ['tabular', 'booktabs', 'rows'], named: true,
    foot(row) {
      const m = SIZE.exec(row.name || '');
      if (!picker.isConnected && !m) setSize(3, 2);
      if (m && typedSize !== row.name) setSize(Math.max(1, Math.min(60, +m[1])), Math.max(1, Math.min(20, +(m[2] || pick.cols))));
      typedSize = row.name || '';
      onPick = () => pickSlash(row);
      return picker;
    },
    key: (e) => sizeKey(e, LIST.rows.length === 1),
    first(row, run) { insertTable(() => clearLine(run), { ...pick }); return true; }, run() {} }, 'equation'));

  return { bar, why, draw, paint, alignCss, read, enter, place, takes, tidy, away, source, ask };
})();
