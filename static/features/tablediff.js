// What changed in a table, cell by cell, with the row and the column in words.
//
//   tableDiff(old, now)       two \begin{tabular}...\end{tabular}: { cells, more } or null
//     cells: [{ y, x, row, col, was, now }]; row and col are the LaTeX of the
//       first cell of the row and of the heading, '' where there is none; a row
//       that only one of the two has is { y, row, was: null | [cells], now: ... }
//     more: something else differs too (the lines, the columns' alignment)
//     null: no tables, other columns, or too much changed to say it in cells
//   tableDiff.lines(d, box, del, ins)   the cells in words, a line for each
//   tableDiff.block(old, now)           the same for a block with a table in it
//   tableDiff.place(c)        an element that names the place of a cell
'use strict';
window.tableDiff = (() => {
  const inner = (o) => (o ? o.p.inner.trim() : '');
  const all = (row) => row.map(inner).filter((s, i) => s || !i).join('\u0001');
  function read(src) {
    const t = L.parseTabulars(src);
    if (t.length !== 1) return null;
    const g = TableCore.grid(t[0]);
    if (!g.rows.length) return null;
    // the heading: the rows above the first line inside the table
    const line = g.rows.findIndex((ri, y) => y > 0 && /\\(?:midrule|hline)/.test(t[0].rows[ri].lead));
    return { t: t[0], g, head: line > 0 && line < 5 ? line : 1 };
  }
  const uniq = (row) => row.filter((o, x) => o && (!x || row[x - 1] !== o));
  function diff(old, now) {
    const a = read(old), b = read(now);
    if (!a || !b || a.g.n !== b.g.n) return null;
    const name = (g, y) => inner(uniq(g.at[y])[0]);
    const heading = (s, x) => { for (let y = s.head - 1; y >= 0; y--) { const h = inner(TableCore.owner(s.g.at[y][x])); if (h) return h; } return ''; };
    const ops = lcs(a.g.at.map((r, y) => [y, all(r)]), b.g.at.map((r, y) => [y, all(r)]), (p, q) => p[1] === q[1]);
    if (!ops) return null;
    const cells = [];
    let del = [], ins = [];
    const flush = () => {
      // rows that changed stand for each other when they begin alike, or when as many went as came
      const even = del.length === ins.length, left = [...ins];
      for (const y of del) {
        const k = even ? 0 : left.findIndex((z) => name(b.g, z) === name(a.g, y));
        const z = k < 0 ? -1 : left.splice(k, 1)[0];
        if (z < 0) { cells.push({ y, row: name(a.g, y), was: uniq(a.g.at[y]).map(inner), now: null }); continue; }
        for (let x = 0; x < b.g.n; x++) {
          const p = a.g.at[y][x], q = b.g.at[z][x];
          if (x && p === a.g.at[y][x - 1] && q === b.g.at[z][x - 1] || inner(p) === inner(q)) continue;
          cells.push({ y: z, x, row: x ? name(b.g, z) || name(a.g, y) : '', col: z < b.head ? '' : heading(b, x), was: inner(p), now: inner(q) });
        }
      }
      for (const z of left) cells.push({ y: z, row: name(b.g, z), was: null, now: uniq(b.g.at[z]).map(inner) });
      del = []; ins = [];
    };
    for (const [op, p, q] of ops) { if (op === '-') del.push(p[0]); else if (op === '+') ins.push(q[0]); else flush(); }
    flush();
    const rest = (s) => s.t.spec.replace(/\s+/g, '') + s.t.rows.map((r) => r.lead.replace(/\s+/g, '')).join('') + s.g.list.map((o) => o.p.pre + o.p.post).join('');
    const more = rest(a) !== rest(b);
    return cells.length > 12 ? null : { cells, more };
  }
  const put = (src, cls) => { const n = el('span', cls || ''); try { renderTokens(L.tokenize(src), n, {}); } catch (e) { n.textContent = src; } return n; };
  diff.put = put;
  diff.place = (c) => {
    const n = el('span', 'td-place');
    if (c.row) n.append(put(c.row)); else n.append(`Row ${c.y + 1}`);
    if (c.x !== undefined) { n.append(', '); if (c.col) n.append(put(c.col)); else n.append(`column ${c.x + 1}`); }
    n.title = `Row ${c.y + 1}` + (c.x !== undefined ? `, column ${c.x + 1}` : '');
    return n;
  };
  // the table around a place of a text: its source, or null
  diff.around = (text, from, to) => {
    for (const t of L.parseTabulars(text)) if (t.start <= from && to <= L.envEnd(text, t.start, t.env)) return text.slice(t.start, L.envEnd(text, t.start, t.env));
    return null;
  };
  // a line for each cell of a tableDiff that changed, for a card
  diff.lines = (d, box, del, ins) => {
    for (const x of d.cells) {
      const line = el('div'), cells = (v) => v.forEach((s, i) => line.append(i ? ' | ' : '', put(s)));
      if (x.was === null) { line.append('New row: '); cells(x.now); }
      else if (x.now === null) { line.append('Row taken out: '); cells(x.was); }
      else line.append(diff.place(x), ': ', x.was ? put(x.was, del) : 'empty', ' \u2192 ', x.now ? put(x.now, ins) : 'empty');
      box.append(line);
    }
    return box;
  };
  // two sources of a block with one table in it: { cells, more }, where more says
  // that something beside these cells differs, in the table or around it; or null
  diff.block = (old, now) => {
    const d = diff(old, now);
    if (!d || !d.cells.length) return null;
    const around = (s) => { const t = L.parseTabulars(s)[0]; return (s.slice(0, t.start) + '\u0001' + s.slice(L.envEnd(s, t.start, t.env))).replace(/\s+/g, ' '); };
    return { cells: d.cells, more: d.more || around(old) !== around(now) };
  };
  return diff;
})();
