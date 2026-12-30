// A table as a grid, and what one does to a part of it: merge and split, lines,
// alignment, moving rows and columns, the width, and cells read from CSV.  Works on
// what parseTabulars (latex.js) reads, without a page; a cell, a line or a
// column that is not part of a change keeps its source.
//
// A part is { y0, y1, x0, x1 }: rows and columns counted from 0, both ends in it.
// Rows are counted without those that hold nothing but a line.
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const L = node ? require('../latex.js') : root.LatexDoc;

  const COMMENT = /(^|[^\\])%[^\n]*$/;
  const safe = (s) => (COMMENT.test(s) ? s + '\n' : s);       // a comment ends its line: not what follows
  const group = (s, i) => L.groupEnd(s, i);

  // ---- the grid

  // { n, rows: [index in t.rows], at: [y][x] -> cell }; a cell { y, x, w, h, ri, ci, c, p, under }.
  // Cells under a \multirow are in the source, empty; `under` is the cell that covers them.
  function grid(t) {
    const rows = t.rows.map((r, i) => i).filter((i) => !t.rows[i].empty), n = L.tabularCols(t), list = [];
    const at = rows.map((ri, y) => {
      const line = new Array(n).fill(null);
      let x = 0;
      t.rows[ri].cells.forEach((c, ci) => {
        const p = L.cellParts(c.content), o = { y, x, w: p.span, h: p.down, ri, ci, c, p, under: null };
        list.push(o);
        for (let k = 0; k < o.w; k++) line[x + k] = o;
        x += o.w;
      });
      return line;
    });
    for (const o of list) {
      if (o.h < 2 || o.under) { if (o.under) o.h = 1; continue; }
      const own = [];
      let ok = o.y + o.h <= rows.length;
      for (let y = o.y + 1; ok && y < o.y + o.h; y++) for (let x = o.x; ok && x < o.x + o.w; x++) {
        const c = at[y][x];
        ok = !!c && !c.under && !c.p.inner.trim() && c.h === 1 && c.x >= o.x && c.x + c.w <= o.x + o.w;
        own.push(c);
      }
      if (!ok) { o.h = 1; continue; }
      for (const c of own) c.under = o;
    }
    return { n, rows, at, list };
  }
  const owner = (o) => (o && o.under) || o;
  // the part made larger until no merged cell lies half in it; raw: columns or rows
  // taken by themselves, without the merged cells that reach out of them
  function whole(g, part) {
    let { y0, y1, x0, x1 } = part;
    [y0, y1] = [Math.max(0, Math.min(y0, y1)), Math.min(g.rows.length - 1, Math.max(y0, y1))];
    [x0, x1] = [Math.max(0, Math.min(x0, x1)), Math.min(g.n - 1, Math.max(x0, x1))];
    if (part.raw) return { y0, y1, x0, x1, raw: true };
    for (let more = true; more;) {
      more = false;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const o = owner(g.at[y][x]);
        if (!o) continue;
        if (o.y < y0) { y0 = o.y; more = true; }
        if (o.x < x0) { x0 = o.x; more = true; }
        if (o.y + o.h - 1 > y1) { y1 = o.y + o.h - 1; more = true; }
        if (o.x + o.w - 1 > x1) { x1 = o.x + o.w - 1; more = true; }
      }
    }
    return { y0, y1, x0, x1 };
  }
  const inPart = (g, r) => g.list.filter((o) => !o.under && o.y >= r.y0 && o.y + o.h - 1 <= r.y1 && o.x >= r.x0 && o.x + o.w - 1 <= r.x1);
  // the row gets all its cells
  function fill(t, ri) {
    const n = L.tabularCols(t), cells = t.rows[ri].cells;
    let have = cells.reduce((k, c) => k + L.cellParts(c.content).span, 0);
    for (; have < n; have++) {
      const last = cells[cells.length - 1];
      cells.push({ lead: ' ', content: '', trail: (last && last.trail) || ' ' });
      if (last && !/\n/.test(last.trail)) last.trail = ' ';
    }
  }
  const spaced = (c, k) => { if (!/\s/.test(c.lead) && k) c.lead = ' '; if (!c.trail) c.trail = ' '; };

  // ---- what is around the text of a cell

  function around(p) {
    const color = (/\\cellcolor\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}/.exec(p.pre) || [''])[0];
    let spec = null, m = /\\multicolumn\s*\{[^}]*\}\s*(?=\{)/.exec(p.pre);
    if (m) { const i = m.index + m[0].length; spec = p.pre.slice(i + 1, group(p.pre, i) - 1); }
    m = /\\multirow\s*((?:\[[^\]]*\])?)\s*\{[^}]*\}((?:\s*\[[^\]]*\])?\s*(?:\*|\{[^{}]*\})(?:\s*\[[^\]]*\])?)/.exec(p.pre);
    return { color, spec, row: m ? [m[1], m[2].trim()] : null };
  }
  function compose(w, h, a, text) {
    let s = h > 1 ? `\\multirow${a.row ? a.row[0] : ''}{${h}}${a.row ? a.row[1] : '{*}'}{${safe(text)}}` : text;
    if (a.color) s = a.color + (/^[A-Za-z]/.test(s) && /[A-Za-z]$/.test(a.color) ? ' ' : '') + s;
    return w > 1 || a.spec !== null ? `\\multicolumn{${w}}{${a.spec === null ? 'c' : a.spec}}{${safe(s)}}` : s;
  }
  const specOf = (t) => { const s = L.parseColSpec(t.spec); return s && s.cols.length === L.tabularCols(t) ? s : null; };
  const setSpec = (t, s) => { const now = L.colSpecSrc(s); if (now === t.spec) return false; t.spec = now; t.specEdited = true; return true; };
  // the columns x to x+w-1 as \multicolumn gives them: the lines at their sides stay
  function sides(t, x, w, letter) {
    const s = specOf(t);
    if (!s) return letter;
    const next = s.cols[x + w];
    return (x ? '' : s.cols[0].sep) + letter + (next ? next.sep : s.tail);
  }
  const PLAIN = /^\s*[lcr]\s*$/;
  // l, c, r, or null for a column that is neither
  function letterOf(spec) {
    const s = L.parseColSpec(spec);
    if (!s || s.cols.length !== 1) return null;
    return letterOfCol(s.cols[0]);
  }
  function letterOfCol(col) {
    if (/^[lcr]/.test(col.type)) return col.type[0];
    if (/\\centering/.test(col.mods)) return 'c';
    if (/\\raggedleft/.test(col.mods)) return 'r';
    return /^[pmbXJL]/.test(col.type) ? 'l' : col.type[0] === 'S' ? 'c' : null;
  }
  // a column set anew: one with a width keeps it
  function setLetter(col, k) {
    if (/^[pmbX]/.test(col.type)) {
      const mods = col.mods.replace(/>\{\s*\\(?:centering|raggedright|raggedleft)\s*(?:\\arraybackslash)?\s*\}/g, '');
      col.mods = `>{\\${{ l: 'raggedright', c: 'centering', r: 'raggedleft' }[k]}\\arraybackslash}` + mods;
    } else col.type = k;
  }
  const alignOf = (t, o) => {
    const a = around(o.p);
    if (a.spec !== null) return letterOf(a.spec);
    const s = specOf(t);
    return s ? letterOfCol(s.cols[o.x]) : null;
  };

  // Set left, centred or right.  Whole columns: in {ll}; a cell that is set by itself
  // already, and a part of a column: with \multicolumn{1}.
  function align(t, part, k, one = false) {
    const g = grid(t), s = specOf(t), r = whole(g, part), list = inPart(g, r);
    let done = false;
    const cell = (o) => {
      const a = around(o.p);
      if (a.spec !== null) {
        const q = L.parseColSpec(a.spec);
        if (!q || q.cols.length !== 1 || letterOfCol(q.cols[0]) === k) return;
        setLetter(q.cols[0], k);
        a.spec = L.colSpecSrc(q);
      } else if (alignOf(t, o) === k) return;
      else a.spec = sides(t, o.x, o.w, k);
      // as its column has it: no \multicolumn needed
      if (o.w === 1 && s && PLAIN.test(s.cols[o.x].type) && letterOfCol(s.cols[o.x]) === k && a.spec === sides(t, o.x, 1, k)) a.spec = null;
      o.c.content = compose(o.w, o.h, a, o.p.inner);
      done = true;
    };
    if ((one && around(list[0].p).spec === null) || (r.y0 === 0 && r.y1 === g.rows.length - 1 && !(one && list.length === 1))) {
      if (!s) return false;
      for (let x = r.x0; x <= r.x1; x++) if (letterOfCol(s.cols[x]) !== k) { setLetter(s.cols[x], k); done = true; }
      if (done) setSpec(t, s);
      if (!one) for (const o of list) if (around(o.p).spec !== null) cell(o);
      return done;
    }
    const full = list.filter((o) => o.p.inner.trim());
    for (const o of full.length ? full : list) cell(o);
    return done;
  }

  // ---- merge and split

  function merge(t, part) {
    let g = grid(t);
    const r = whole(g, { ...part, raw: false });
    for (let y = r.y0; y <= r.y1; y++) fill(t, g.rows[y]);
    g = grid(t);
    const list = inPart(g, r);
    if (list.length < 2) return false;
    const w = r.x1 - r.x0 + 1, h = r.y1 - r.y0 + 1, a = around(list[0].p);
    const text = list.map((o) => safe(o.p.inner)).filter((x) => x.trim()).join(' ').trimEnd();
    a.spec = w > 1 ? sides(t, r.x0, w, 'c') : a.spec;
    if (h === 1) a.row = null;
    for (let y = r.y0; y <= r.y1; y++) {
      const cells = t.rows[g.rows[y]].cells, k0 = g.at[y][r.x0].ci, k1 = g.at[y][r.x1].ci;
      const c = { lead: cells[k0].lead, trail: cells[k1].trail,
        content: y === r.y0 ? compose(w, h, a, text) : w > 1 ? `\\multicolumn{${w}}{${a.spec}}{}` : '' };
      cells.splice(k0, k1 - k0 + 1, c);
      if (c.content) spaced(c, k0);
    }
    // a line between the rows would go through the text: it stays beside it
    for (let y = r.y0 + 1; y <= r.y1; y++) {
      const row = t.rows[g.rows[y]];
      const m = FULL.exec(bare(row.lead));
      if (!m) continue;
      const parts = [[0, r.x0 - 1], [r.x1 + 1, g.n - 1]].filter(([x, z]) => x <= z);
      setFull(t, y, null);
      for (const [x, z] of parts) addPart(t, y, x, z, m[1] === 'hline');
    }
    return true;
  }
  function split(t, part) {
    const g = grid(t), list = inPart(g, whole(g, part)).filter((o) => o.w > 1 || o.h > 1);
    if (!list.length) return false;
    // from the right, so that the places in the row stay valid
    for (const top of list.sort((a, b) => b.x - a.x)) for (let y = top.y + top.h - 1; y >= top.y; y--) {
      const cells = t.rows[g.rows[y]].cells, own = g.list.filter((o) => o.y === y && owner(o) === top);
      const k = cells.indexOf(own[0].c), a = around(own[0].p), first = cells[k], last = cells[cells.indexOf(own[own.length - 1].c)];
      const text = y === top.y ? compose(1, 1, { ...a, spec: null, row: null }, top.p.inner) : '';
      const out = Array.from({ length: top.w }, (_, i) => ({ lead: i ? ' ' : first.lead, content: i ? '' : text, trail: i === top.w - 1 ? last.trail : ' ' }));
      cells.splice(k, own.length, ...out);
    }
    return true;
  }

  // ---- rows and columns

  function insertRow(t, y) {              // under row y; -1: above the first
    const g = grid(t);
    if (y < 0) {
      L.insertRow(t, g.rows[0]);
      const a = t.rows[g.rows[0]], b = t.rows[g.rows[0] + 1];
      [a.cells, b.cells] = [b.cells, a.cells];
      const c = takeColor(a);
      b.lead += c;
      return;
    }
    L.insertRow(t, g.rows[y]);
    const ri = g.rows[y] + 1;
    for (const o of g.list.filter((q) => !q.under && q.h > 1 && q.y <= y && q.y + q.h - 1 > y).sort((a, b) => b.x - a.x)) {
      o.c.content = compose(o.w, o.h + 1, around(o.p), o.p.inner);
      if (o.w > 1) t.rows[ri].cells.splice(o.x, o.w, { lead: o.x ? ' ' : '', content: `\\multicolumn{${o.w}}{${around(o.p).spec}}{}`, trail: ' ' });
    }
  }
  function deleteRow(t, y) {
    const g = grid(t);
    if (g.rows.length < 2) return false;
    for (const o of g.list.filter((q) => !q.under && q.h > 1 && q.y <= y && q.y + q.h - 1 >= y)) {
      const a = around(o.p), text = compose(o.w, o.h - 1, a, o.p.inner);
      if (o.y < y) o.c.content = text;
      else {
        const below = g.list.filter((q) => q.under === o && q.y === y + 1);
        if (below.length === 1 || o.w === 1) below[0].c.content = text; else { below[0].c.content = compose(1, 1, { ...a, spec: null, row: null }, o.p.inner); }
      }
    }
    return L.deleteRow(t, g.rows[y]);
  }
  const insertColumn = (t, x) => { for (const ri of grid(t).rows) fill(t, ri); L.insertColumn(t, x); };

  // Does a merged cell lie across the edge before row (or column) `i`, or half in it?
  const cutsRow = (g, y) => g.list.some((o) => !o.under && o.h > 1 && o.y < y && o.y + o.h > y);
  const cutsCol = (g, x) => g.list.some((o) => o.w > 1 && o.x < x && o.x + o.w > x);
  const order = (n, a, b, to) => {        // a..b goes before `to`
    const all = Array.from({ length: n }, (_, i) => i), take = all.slice(a, b + 1), rest = all.filter((i) => i < a || i > b);
    rest.splice(to > b ? to - take.length : to, 0, ...take);
    return rest;
  };
  // the colour of a row, at the end of what stands before its first cell
  function takeColor(row) {
    const m = /\\rowcolor\s*(?:\[[^\]]*\]|\{[^{}]*\}|\s)+$/.exec(row.lead);
    if (m) row.lead = row.lead.slice(0, m.index);
    return m ? m[0] : '';
  }
  // the comment behind a row, on its line (it is read as the start of the next row): it goes with the row
  function takeNote(t, ri) {
    const row = t.rows[ri], next = t.rows[ri + 1], m = row.sep && !row.sep.includes('\n') && next && /^[ \t]*%[^\n]*\n/.exec(next.lead);
    if (!m) return '';
    next.lead = next.lead.slice(m[0].length);
    const gap = /[ \t]*$/.exec(row.sep)[0];
    row.sep = row.sep.slice(0, row.sep.length - gap.length) + '\n';
    return gap + m[0];
  }
  function putNote(t, ri, note) {
    if (!note) return;
    const row = t.rows[ri];
    if (row.sep) { row.sep = row.sep.replace(/[ \t]*\n?([ \t]*)$/, (_, x) => note + x); return; }
    const c = row.cells[row.cells.length - 1];
    c.trail = c.trail.replace(/[ \t]*\n?([ \t]*)$/, (_, x) => note.replace(/^(?=%)/, ' ') + x);
  }
  // 'merged' when a merged cell is in the way, false when nothing moves.  The lines
  // between rows, and beside columns, stay where they are.
  function moveRows(t, y0, y1, to) {
    const g = grid(t), n = g.rows.length;
    if (to < 0 || to > n || (to >= y0 && to <= y1 + 1)) return false;
    if ([y0, y1 + 1, to].some((y) => cutsRow(g, y))) return 'merged';
    const cells = g.rows.map((ri) => t.rows[ri].cells), end = t.rows[g.rows[n - 1]], bareEnd = !end.sep && end.cells[end.cells.length - 1], colors = g.rows.map((ri) => takeColor(t.rows[ri])), notes = g.rows.map((ri) => takeNote(t, ri));
    const now = order(n, y0, y1, to);
    now.forEach((from, y) => { t.rows[g.rows[y]].cells = cells[from]; t.rows[g.rows[y]].lead += colors[from]; });
    if (bareEnd) {          // the last row has no \\: what ends it stays there
      const now = end.cells[end.cells.length - 1];
      if (now !== bareEnd) { const x = bareEnd.trail; bareEnd.trail = safe(bareEnd.content) === bareEnd.content ? ' ' : '\n'; now.trail = x || now.trail; }
    }
    now.forEach((from, y) => putNote(t, g.rows[y], notes[from]));
    return true;
  }
  function moveColumns(t, x0, x1, to) {
    const s = specOf(t);
    if (!s) return 'spec';
    let g = grid(t);
    if (to < 0 || to > g.n || (to >= x0 && to <= x1 + 1)) return false;
    if ([x0, x1 + 1, to].some((x) => cutsCol(g, x))) return 'merged';
    for (const ri of g.rows) fill(t, ri);
    g = grid(t);
    const perm = order(g.n, x0, x1, to), now = perm.map((_, i) => perm.indexOf(i));      // now[old] = new
    g.rows.forEach((ri, y) => {
      const cells = t.rows[ri].cells, seen = [];
      for (const x of perm) { const c = g.at[y][x].c; if (!seen.includes(c)) seen.push(c); }
      const texts = seen.map((c) => c.content);
      cells.forEach((c, k) => {
        if (c.content === texts[k]) return;
        const was = c.content;
        c.content = texts[k];
        if (c.content && !was) spaced(c, k);
        if (COMMENT.test(c.content) && !/^[ \t]*\n/.test(c.trail)) c.trail = '\n' + c.trail;
      });
    });
    for (const ri of t.rows.keys()) t.rows[ri].lead = t.rows[ri].lead.replace(PART, (all, a, p, q, b) => {
      const to2 = []; for (let x = +p; x <= +q; x++) if (now[x - 1] !== undefined) to2.push(now[x - 1] + 1);
      const lo = Math.min(...to2), hi = Math.max(...to2);
      return to2.length && hi - lo === to2.length - 1 ? `${a}${lo}-${hi}${b}` : all;
    });
    const set = s.cols.map(({ mods, type }) => ({ mods, type }));
    perm.forEach((from, i) => Object.assign(s.cols[i], set[from]));
    setSpec(t, s);
    return true;
  }

  // ---- lines

  const RULE = /%[^\n]*(?:\n|$)|\\(?:toprule|midrule|bottomrule|botrule|hline|cmidrule|cline)(?![A-Za-z])\s*(?:\[[^\]]*\])?\s*(?:\([^)]*\))?\s*(?:\{[^}]*\})?\s*/g;
  const PART = /(\\(?:cmidrule|cline)\s*(?:\([^)]*\))?\s*\{)(\d+)-(\d+)(\})/g;
  const FULL = /\\(toprule|midrule|bottomrule|botrule|hline)(?![A-Za-z])/;
  const bare = (lead) => lead.replace(/%[^\n]*/g, '');
  const strip = (lead, which) => lead.replace(RULE, (m) => (m[0] === '%' || !which.test(m) ? m : ''));
  // the lines at edge y (0: over the first row): { full, parts: [[x0, x1]] }
  function linesAt(t, y, g = grid(t)) {
    const r = t.rows[y < g.rows.length ? g.rows[y] : g.rows[g.rows.length - 1] + 1];
    const lead = r ? bare(r.lead) : '';
    return { full: (FULL.exec(lead) || [])[1] || null, parts: [...lead.matchAll(PART)].map((m) => [m[2] - 1, m[3] - 1]) };
  }
  function edgeRow(t, y) {
    const g = grid(t);
    if (y < g.rows.length) return [t.rows[g.rows[y]], g.rows[y]];
    const last = g.rows[g.rows.length - 1];
    if (!t.rows[last + 1]) {
      const cells = t.rows[last].cells, end = cells[cells.length - 1], tail = /\n[ \t]*$/.exec(end.trail);
      t.rows[last].sep = ' \\\\' + (tail ? tail[0] : '\n');
      if (tail) end.trail = COMMENT.test(end.content) ? '\n' : '';
      t.rows.push({ lead: '', cells: [], empty: true, sep: '', rawRest: '' });
    }
    return [t.rows[last + 1], last + 1];
  }
  function put(t, y, rule, after) {
    const [r, ri] = edgeRow(t, y), ws = /^\s*/.exec(r.lead)[0];
    const nl = /\n([ \t]*)$/.exec(ws) || /\n([ \t]*)$/.exec(ri ? t.rows[ri - 1].sep : '');
    // after the last row comes \end, which stands less far in
    const like = r.empty && nl && ri ? /\n([ \t]*)$/.exec(ri > 1 ? t.rows[ri - 2].sep : '') : null;
    if (after && r.lead.trim()) {
      const at = r.lead.trimEnd().length;
      r.lead = r.lead.slice(0, at) + ' ' + rule + r.lead.slice(at);
    } else if (like && like[1].length > nl[1].length && !r.lead.trim() && !ws) {
      const prev = t.rows[ri - 1];
      prev.sep = prev.sep.slice(0, nl.index + 1) + like[1];
      r.lead = rule + '\n' + nl[1];
    } else r.lead = ws + rule + (nl ? '\n' + nl[1] : ' ') + r.lead.slice(ws.length);
  }
  // lines taken off; under the last row, \end then stands where it stood
  function takeOff(t, ri, which) {
    const r = t.rows[ri], end = /\n[ \t]*$/.exec(r.lead), had = r.lead.trim();
    r.lead = strip(r.lead, which);
    if (r.empty && had && !r.lead.trim() && end && ri && /\n[ \t]*$/.test(t.rows[ri - 1].sep)) { r.lead = ''; t.rows[ri - 1].sep = t.rows[ri - 1].sep.replace(/\n[ \t]*$/, end[0]); }
  }
  function setFull(t, y, name) {
    takeOff(t, edgeRow(t, y)[1], FULL);
    if (name) put(t, y, '\\' + name);
  }
  function addPart(t, y, x0, x1, plain) { put(t, y, plain ? `\\cline{${x0 + 1}-${x1 + 1}}` : `\\cmidrule(lr){${x0 + 1}-${x1 + 1}}`, true); }
  function dropPart(t, y, x0, x1) {
    const [r] = edgeRow(t, y);
    let out = '', at = 0;
    for (const m of r.lead.matchAll(RULE)) {
      const q = m[0][0] !== '%' && /\{(\d+)-(\d+)\}/.exec(m[0]);
      if (!q || q[1] - 1 > x1 || q[2] - 1 < x0) continue;
      out += r.lead.slice(at, m.index);
      at = m.index + m[0].length;
      // on the line of another one: the line ends after that
      const end = /\n[ \t]*$/.exec(m[0]);
      if (end && /\S[ \t]*$/.test(out)) out = out.trimEnd() + end[0];
    }
    r.lead = out + r.lead.slice(at);
  }
  // 'booktabs', 'lines' or null: how this table draws its lines
  function styleOf(t) {
    const all = t.rows.map((r) => bare(r.lead)).join('\n');
    return /\\(toprule|midrule|bottomrule|botrule|cmidrule)/.test(all) ? 'booktabs' : /\\(hline|cline)/.test(all) || /\|/.test(t.spec) ? 'lines' : null;
  }
  const nameAt = (g, y, style) => (style === 'lines' ? 'hline' : y === 0 ? 'toprule' : y === g.rows.length ? 'bottomrule' : 'midrule');
  // a line over the whole width at edge y, on or off
  function toggleFull(t, y, style) { setFull(t, y, linesAt(t, y).full ? null : nameAt(grid(t), y, style)); return true; }
  function togglePart(t, y, x0, x1, style) {
    const on = linesAt(t, y).parts.some(([a, b]) => a === x0 && b === x1);
    dropPart(t, y, x0, x1);
    if (!on) addPart(t, y, x0, x1, style === 'lines');
    return true;
  }
  const headRows = (g) => Math.max(1, ...g.at[0].map((o) => (owner(o) ? owner(o).h : 1)));
  // the whole table with the lines of booktabs, with a line everywhere, or with none
  function restyle(t, style) {
    const g = grid(t), n = g.rows.length, had = [];
    for (let y = 0; y <= n; y++) had.push(linesAt(t, y, g));
    const inner = had.slice(1, n).filter((x) => x.full).length;
    for (const ri of t.rows.keys()) takeOff(t, ri, /./);
    const s = specOf(t);
    for (let y = 0; y <= n; y++) {
      if (style === 'booktabs') {
        const keep = inner && inner < n - 1 ? had[y].full : y === headRows(g);
        if (y === 0 || y === n || keep) setFull(t, y, nameAt(g, y, style));
        if (had[y].parts.length && inner < n - 1) for (const [a, b] of had[y].parts) addPart(t, y, a, b, false);
      } else if (style === 'lines') {
        if (y === n || !cutsRow(g, y)) { setFull(t, y, 'hline'); continue; }
        for (let x = 0; x < g.n;) {          // not through a merged cell
          let z = x;
          const cut = (k) => { const o = owner(g.at[y][k]); return !!o && o.y < y; };
          while (z < g.n && cut(z) === cut(x)) z++;
          if (!cut(x)) addPart(t, y, x, z - 1, true);
          x = z;
        }
      }
    }
    if (s) {
      const bar = (sep) => (style === 'lines' ? (/\|/.test(sep) ? sep : '|') : sep.replace(/\|/g, ''));
      for (const c of s.cols) c.sep = bar(c.sep);
      s.tail = bar(s.tail);
      setSpec(t, s);
      sidesAgain(t);
    }
    return true;
  }
  // the lines beside merged cells follow those of their columns
  function sidesAgain(t) {
    for (const o of grid(t).list) {
      const a = around(o.p), k = a.spec !== null && letterOf(a.spec);
      if (!k || !/^[\s|lcr]*(@\{[^{}]*\})?[\s|lcr]*(@\{[^{}]*\})?[\s|]*$/.test(a.spec)) continue;
      const want = sides(t, o.x, o.w, k);
      if (want === a.spec) continue;
      a.spec = want;
      o.c.content = compose(o.w, o.p.down, a, o.p.inner);
    }
  }
  // a line down the table at both sides of the columns, on or off
  function toggleBeside(t, x0, x1) {
    const s = specOf(t);
    if (!s) return false;
    const get = (x) => (x < s.cols.length ? s.cols[x].sep : s.tail), set = (x, v) => { if (x < s.cols.length) s.cols[x].sep = v; else s.tail = v; };
    const on = [x0, x1 + 1].every((x) => /\|/.test(get(x)));
    for (const x of [x0, x1 + 1]) set(x, on ? get(x).replace(/\|/g, '') : /\|/.test(get(x)) ? get(x) : get(x) + '|');
    if (!setSpec(t, s)) return false;
    sidesAgain(t);
    return true;
  }

  // ---- bold, italic, a grey ground, empty

  const isIn = (text, cmd) => { const s = text.trim(), m = new RegExp(`^\\\\${cmd}\\s*(?=\\{)`).exec(s); return m && group(s, m[0].length) === s.length ? s.slice(m[0].length + 1, -1) : null; };
  function wrap(t, part, cmd) {
    const g = grid(t), list = inPart(g, whole(g, part)).filter((o) => o.p.inner.trim());
    if (!list.length) return false;
    const off = list.every((o) => isIn(o.p.inner, cmd) !== null);
    for (const o of list) {
      const was = isIn(o.p.inner, cmd);
      if (off || was === null) o.c.content = o.p.pre + (off ? was : `\\${cmd}{${safe(o.p.inner)}}`) + o.p.post;
    }
    return true;
  }
  const GREY = '\\cellcolor[gray]{.9}';
  function shade(t, part) {
    const g = grid(t), list = inPart(g, whole(g, part)), off = list.every((o) => around(o.p).color);
    for (const o of list) {
      const a = around(o.p);
      if (!off && a.color) continue;
      a.color = off ? '' : GREY;
      const under = o.h > 1 ? g.list.filter((q) => q.under === o) : [];
      o.c.content = compose(o.w, o.h, a, o.p.inner);
      for (const q of under) q.c.content = compose(q.w, 1, { ...around(q.p), color: a.color }, '');
    }
    return true;
  }
  function clear(t, part) {
    const g = grid(t), list = inPart(g, whole(g, part)).filter((o) => o.p.inner);
    for (const o of list) o.c.content = o.p.pre + o.p.post;
    return list.length > 0;
  }

  // ---- the width

  // 'tabularx': the columns `xs` break their lines and fill the line; 'p': they get a
  // width (a share of the line); 'content': every column as wide as what is in it
  function fit(t, how, xs, share) {
    const s = specOf(t);
    if (!s) return false;
    if (how === 'content') {
      for (const c of s.cols) if (/^[pmbX]/.test(c.type)) { c.type = letterOfCol(c) || 'l'; c.mods = c.mods.replace(/>\{\s*\\(?:centering|raggedright|raggedleft)\s*(?:\\arraybackslash)?\s*\}/g, ''); }
      t.newEnv = t.env !== 'tabular' ? { env: 'tabular', width: '' } : null;
    } else {
      for (const x of xs) {
        const k = letterOfCol(s.cols[x]) || 'l';
        s.cols[x].type = how === 'p' ? `p{${share}\\linewidth}` : 'X';
        setLetter(s.cols[x], k);
      }
      if (how === 'tabularx' && t.env !== 'tabularx') t.newEnv = { env: 'tabularx', width: '\\linewidth' };
    }
    return setSpec(t, s) || !!t.newEnv;
  }
  // the source with this table as it is now
  function write(src, t) {
    const end = `\\end{${t.env}}`;
    let head = src.slice(t.start, t.specRange[0]);
    if (t.newEnv) head = `\\begin{${t.newEnv.env}}${t.newEnv.width ? `{${t.newEnv.width}}` : ''}${(/\[[^\]]*\]/.exec(head) || [''])[0]}{`;
    return src.slice(0, t.start) + head + t.spec + src.slice(t.specRange[1], t.bodyStart) + L.tabularBody(t) +
      (t.newEnv ? `\\end{${t.newEnv.env}}` : end) + src.slice(t.bodyEnd + end.length);
  }

  // ---- cells in and out

  // Values between separators, a line per row; quotes keep a separator or a line
  // break in a value, and "" is a quote.  null when a quote is left open.
  function parseSeparated(text, sep) {
    const rows = [[]];
    let v = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) { if (ch !== '"') v += ch; else if (text[i + 1] === '"') { v += '"'; i++; } else quoted = false; continue; }
      if (ch === '"' && !v.trim() && (sep !== '\t' || /^"(?:[^"]|"")*"(?=\t|\n|$)/.test(text.slice(i)))) { v = ''; quoted = true; }
      else if (ch === sep) { rows[rows.length - 1].push(v); v = ''; }
      else if (ch === '\n') { rows[rows.length - 1].push(v); v = ''; rows.push([]); }
      else v += ch;
    }
    if (quoted) return null;
    rows[rows.length - 1].push(v);
    while (rows.length > 1 && rows[rows.length - 1].every((x) => !x.trim())) rows.pop();
    const n = Math.max(...rows.map((r) => r.length));
    return rows.map((r) => [...r.map((x) => x.replace(/\s*\n\s*/g, ' ').trim()), ...new Array(n - r.length).fill('')]);
  }
  // The rows in a text, or null when it is no table.  sure: it is a file of values.
  function readCells(text, sure = false) {
    text = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (!text.trim()) return null;
    // (an empty line between lines with tabs is no row: one of a spreadsheet has its tabs)
    if (text.includes('\t')) return parseSeparated(sure || text.includes('"') ? text : text.replace(/\n(?: *\n)+/g, '\n'), '\t');
    for (const sep of [';', ',']) {
      const rows = parseSeparated(text, sep);
      if (!rows || rows[0].length < 2) continue;
      const lens = text.includes('"') ? null : text.split('\n').filter((l) => l.trim()).map((l) => l.split(sep).length);
      if (lens && lens.some((n) => n !== lens[0])) { if (!sure) continue; if (sep === ';') continue; }
      if (!sure && (rows.length < 2 || rows.some((r) => r.some((v) => v.length > 40 || /[.!?]$/.test(v))))) continue;
      return rows;
    }
    return sure ? text.split('\n').map((l) => [l.trim()]) : null;
  }
  const separated = (rows) => rows.map((r) => r.map((v) => (/[\t\n]|^"/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join('\t')).join('\n');

  const api = { grid, owner, whole, inPart, fill, around, alignOf, specOf, align, merge, split, insertRow, deleteRow, insertColumn, moveRows, moveColumns,
    linesAt, styleOf, toggleFull, togglePart, toggleBeside, restyle, wrap, isIn, shade, clear, fit, write, readCells, separated, letterOfCol };
  if (node) module.exports = api;
  else root.TableCore = api;
})(typeof window !== 'undefined' ? window : this);
