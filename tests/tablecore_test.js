// The grid of a table and its changes (static/features/tablecore.js), as text.
//   node tests/tablecore_test.js [folder of papers]
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const L = require('../static/latex.js'), T = require('../static/features/tablecore.js');
const R = String.raw;
const BOOK = R`\begin{tabular}{lrc}
  \toprule
  a & b & c \\
  \midrule
  d & e & f \\
  g & h & i \\
  \bottomrule
\end{tabular}`;
let n = 0;
const run = (src, fn) => { const t = L.parseTabulars(src)[0], got = fn(t); return [T.write(src, t), got]; };
// (how many spaces stand between two cells is no matter here)
const spaces = (s) => s.replace(/[ \t]+/g, ' ');
let bad = 0;
function is(name, src, fn, want) {
  const [out] = run(src, fn);
  if (spaces(out) !== spaces(want)) { bad++; console.log(`FAIL ${name}\n--- got\n${out}\n--- want\n${want}`); }
  assert.strictEqual(run(out, () => 0)[0], out, name + ': read again'); n++;
}
const p = (y0, y1, x0, x1) => ({ y0, y1, x0, x1 });

is('merge across', BOOK, (t) => T.merge(t, p(0, 0, 1, 2)), BOOK.replace('b & c', R`\multicolumn{2}{c}{b c}`));
is('merge down', BOOK, (t) => T.merge(t, p(1, 2, 0, 0)), BOOK.replace('d &', R`\multirow{2}{*}{d g} &`).replace('  g &', '   &'));
is('merge down over a line', BOOK, (t) => T.merge(t, p(0, 1, 0, 0)), BOOK.replace('a &', R`\multirow{2}{*}{a d} &`).replace(R`\midrule`, R`\cmidrule(lr){2-3}`).replace('  d &', '   &'));
is('merge a block', BOOK, (t) => T.merge(t, p(1, 2, 1, 2)), BOOK.replace('e & f', R`\multicolumn{2}{c}{\multirow{2}{*}{e f h i}}`).replace('h & i', R`\multicolumn{2}{c}{}`));
is('merge and split', BOOK.replace('h & i', ' & '), (t) => { T.merge(t, p(1, 2, 1, 2)); T.split(t, p(1, 1, 1, 1)); }, BOOK.replace('e & f', 'e f & ').replace('h & i', ' & ').replace('e f &  \\\\', 'e f &  \\\\'));
is('lines at the side of a merged cell', BOOK.replace('lrc', '|l|r|c|'), (t) => T.merge(t, p(0, 0, 0, 1)), BOOK.replace('lrc', '|l|r|c|').replace('a & b', R`\multicolumn{2}{|c|}{a b}`));
is('align a column', BOOK, (t) => T.align(t, p(0, 2, 0, 0), 'c'), BOOK.replace('lrc', 'crc'));
is('align some cells', BOOK, (t) => T.align(t, p(1, 1, 0, 1), 'c'), BOOK.replace('d & e', R`\multicolumn{1}{c}{d} & \multicolumn{1}{c}{e}`));
is('and back', BOOK, (t) => { T.align(t, p(1, 1, 0, 1), 'c'); T.align(t, p(1, 1, 0, 0), 'l'); T.align(t, p(1, 1, 1, 1), 'r'); }, BOOK);
is('a column with a width keeps it', BOOK.replace('lrc', 'p{3cm}rc'), (t) => T.align(t, p(0, 2, 0, 0), 'c'), BOOK.replace('lrc', R`>{\centering\arraybackslash}p{3cm}rc`));
is('move a row', BOOK, (t) => T.moveRows(t, 2, 2, 1), BOOK.replace('d & e & f', 'X').replace('g & h & i', 'd & e & f').replace('X', 'g & h & i'));
is('move the last row, which has no \\\\', '\\begin{tabular}{ll}\na & b \\\\\nc & d\n\\end{tabular}', (t) => T.moveRows(t, 1, 1, 0), '\\begin{tabular}{ll}\nc & d \\\\\na & b\n\\end{tabular}');
is('move a column', BOOK.replace(R`\midrule`, R`\midrule \cmidrule(lr){1-1}`), (t) => T.moveColumns(t, 0, 0, 3), BOOK.replace(R`\midrule`, R`\midrule \cmidrule(lr){3-3}`).replace('lrc', 'rcl').replace('a & b & c', 'b & c & a').replace('d & e & f', 'e & f & d').replace('g & h & i', 'h & i & g'));
is('a comment does not eat the next cell', '\\begin{tabular}{ll}\na % x\n& b \\\\\n\\end{tabular}', (t) => T.moveColumns(t, 0, 0, 2), '\\begin{tabular}{ll}\nb\n& a % x\n \\\\\n\\end{tabular}');
assert.strictEqual(run(BOOK.replace('b & c', R`\multicolumn{2}{c}{x}`), (t) => T.moveColumns(t, 0, 1, 3))[1], 'merged'); n++;
is('a row in a merged cell', BOOK, (t) => { T.merge(t, p(1, 2, 0, 0)); T.insertRow(t, 1); }, BOOK.replace('d &', R`\multirow{3}{*}{d g} &`).replace('  g & h & i', '   &  &  \\\\\n   & h & i'));
is('the first row of a merged cell goes', BOOK, (t) => { T.merge(t, p(1, 2, 0, 0)); T.deleteRow(t, 1); }, BOOK.replace('  d & e & f \\\\\n', '').replace('g &', 'd g &').replace('  d g', '  d g'));
is('rule off, rule on', BOOK, (t) => { T.toggleFull(t, 1, 'booktabs'); T.toggleFull(t, 1, 'booktabs'); }, BOOK);
is('a line under the last row', '\\begin{tabular}{ll}\n  a & b\n\\end{tabular}', (t) => T.toggleFull(t, 1, 'booktabs'), '\\begin{tabular}{ll}\n  a & b \\\\\n\\bottomrule\n\\end{tabular}');
is('part lines, two of them', BOOK, (t) => { T.toggleFull(t, 1); T.togglePart(t, 1, 0, 0); T.togglePart(t, 1, 1, 2); }, BOOK.replace(R`\midrule`, R`\cmidrule(lr){1-1} \cmidrule(lr){2-3}`));
const LINES = R`\begin{tabular}{|l|r|c|}
  \hline
  a & b & c \\
  \hline
  d & e & f \\
  \hline
  g & h & i \\
  \hline
\end{tabular}`;
is('to lines', BOOK, (t) => T.restyle(t, 'lines'), LINES);
is('to booktabs', LINES, (t) => T.restyle(t, 'booktabs'), BOOK);
is('bold on', BOOK, (t) => T.wrap(t, p(0, 0, 0, 1), 'textbf'), BOOK.replace('a & b', R`\textbf{a} & \textbf{b}`));
is('bold off', BOOK, (t) => { T.wrap(t, p(0, 0, 0, 1), 'textbf'); T.wrap(t, p(0, 0, 0, 1), 'textbf'); }, BOOK);
is('grey on and off', BOOK, (t) => { T.shade(t, p(0, 0, 0, 2)); T.shade(t, p(0, 0, 0, 2)); }, BOOK);
is('to the width', BOOK, (t) => T.fit(t, 'tabularx', [0]), BOOK.replace('{tabular}{lrc}', R`{tabularx}{\linewidth}{>{\raggedright\arraybackslash}Xrc}`).replace('\\end{tabular}', '\\end{tabularx}'));
is('and back to the content', BOOK, (t) => { T.fit(t, 'tabularx', [0]); T.fit(t, 'content'); }, BOOK);
assert.deepStrictEqual(T.readCells('a,"b, c"\r\n1,"2 ""x"""\r\n'), [['a', 'b, c'], ['1', '2 "x"']]);
assert.deepStrictEqual(T.readCells('a;b\n1,5;2'), [['a', 'b'], ['1,5', '2']]);
assert.deepStrictEqual(T.readCells('a\tb\n\t2'), [['a', 'b'], ['', '2']]);
assert.strictEqual(T.readCells('First, we show it.\nThen, we use it.'), null);
n += 4;
// \multirow{2}*{x} and [t] are read
const g = T.grid(L.parseTabulars(R`\begin{tabular}{ll} \multirow{2}*{x} & a \\ & b \\ \end{tabular}`)[0]);
assert.strictEqual(g.list[0].h, 2); assert.strictEqual(g.list[2].under, g.list[0]); n++;

const COLOR = R`\begin{tabular}{ll}
\toprule
\rowcolor{gray!20} a & b \\
\midrule
c & d \\
\botrule
\end{tabular}`;
is('the colour of a row goes with it', COLOR, (t) => T.moveRows(t, 0, 0, 2), COLOR.replace(R`\rowcolor{gray!20} a & b`, 'c & d').replace('\nc & d \\\\\n\\bot', '\n\\rowcolor{gray!20} a & b \\\\\n\\bot'));
is('and is deleted with it', COLOR, (t) => T.deleteRow(t, 0), COLOR.replace('\\rowcolor{gray!20} a & b \\\\\n\\midrule\n', ''));
assert.strictEqual(L.parseTabulars(COLOR)[0].rows.filter((r) => !r.empty).length, 2, 'a line is no row'); n++;

// tables of real papers: read and written, and changed and changed back, they are the same
let tables = 0, moved = 0;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tex$/.test(e.name) ? [path.join(d, e.name)] : []));
for (const f of walk(process.argv[2] || path.join(__dirname, 'fixtures'))) {
  const src = fs.readFileSync(f, 'latin1');
  for (const t0 of L.parseTabulars(src)) {
    const one = src.slice(t0.start, t0.bodyEnd) + `\\end{${t0.env}}`, t = L.parseTabulars(one)[0];
    if (!t || !t.rows.some((r) => !r.empty)) continue;
    tables++;
    assert.strictEqual(T.write(one, t), one, f);
    const g0 = T.grid(t), last = g0.rows.length;
    if (last > 1 && t.rows[g0.rows[last - 1]].sep) {
      const r = T.moveRows(t, 0, 0, last);
      if (r === true) { T.moveRows(t, last - 1, last - 1, 0); assert.strictEqual(T.write(one, t), one, f + ': a row down and up'); moved++; }
    }
  }
}
if (bad) process.exit(1);
console.log(`tablecore: ${n} cases passed; ${tables} tables read and written, ${moved} with a row moved and back`);
