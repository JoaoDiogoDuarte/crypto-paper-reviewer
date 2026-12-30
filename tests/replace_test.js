#!/usr/bin/env node
// Tests of static/features/replace.js, without a page.  node tests/replace_test.js
'use strict';
const R = require('../static/features/replace.js');
let bad = 0, n = 0;
const eq = (got, want, what) => { n++; if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); } };
const sym = (raw, q, p) => R.apply(raw, R.symbolEdits(raw, q, p).edits);
for (const [raw, q, p, want] of [
  ['$\\frac{q(q-1)}{2^{n+1}}$', 'q', 'Q', '$\\frac{Q(Q-1)}{2^{n+1}}$'],
  ['\\begin{equation}\\label{eq:q}\n  q \\cdot x \\leq q_1\n\\end{equation}', 'q', 'Q', '\\begin{equation}\\label{eq:q}\n  Q \\cdot x \\leq Q_1\n\\end{equation}'],
  ['$\\mathcal{A} + A + \\mathsf A + \\text{A or } A$', 'A', 'B', '$\\mathcal{A} + B + \\mathsf A + \\text{A or } B$'],
  ['$\\mathcal{A}^{O}$', '\\mathcal{A}', '\\mathcal{B}', '$\\mathcal{B}^{O}$'],
  ['$\\mathcal A$', '\\mathcal{A}', '\\Adv', '$\\Adv$'],
  ['$x^q + \\frac q2$', 'q', 'q_1', '$x^{q_1} + \\frac {q_1}2$'],
  ['$q^2 + q$', 'q', 'q^k', '$q^2 + q$'.replace('q^2', '{q^k}^2').replace(/q\$/, 'q^k$')],
  ['$\\max q x + \\exp$', 'x', 'y', '$\\max q y + \\exp$'],
  ['$q\\Bad x$', '\\Bad', '\\badflag', '$q\\badflag x$'],
  ['$2q x$', 'q', '\\ell', '$2\\ell x$'],
  ['$q{x}$', 'q', '\\ell', '$\\ell{x}$'],
  ['$\\sum\\Bad$', '\\Bad', 'b', '$\\sum b$'],
  ['$x_{1} + x_1 + x_{12}$', 'x_1', 'y', '$y + y + x_{12}$'],
  ['$q % the q of q\n + q$', 'q', 'Q', '$Q % the q of q\n + Q$'],
  ['$2^n-1$', 'n-1', 'm', '$2^n-1$'],
  ['$qx + q$', 'q', 'Q', '$qx + Q$'],
  ['\\begin{align}\n a &= b \\label{eq:a} \\\\\n b &= a \\tag{a}\n\\end{align}', 'a', 'c', '\\begin{align}\n c &= b \\label{eq:a} \\\\\n b &= c \\tag{a}\n\\end{align}'],
  ['$\\operatorname{q}(q)$', 'q', 'Q', '$\\operatorname{q}(Q)$'],
]) eq(sym(raw, q, p), want, `${q} -> ${p} in ${raw}`);
eq(R.symbolEdits('$qx \\mathsf{q}$', 'q', 'Q').left, { font: 1, glued: 1, other: 0 }, 'what stays is counted');

const opts = { maths: (s) => { const [a, b] = R.mathSpan(s); return s.slice(a, b); }, titled: (e) => e === 'lemma' };
const words = (src, q, p, o = {}) => {
  const map = R.sourceMap(src, { ...opts, ...o });
  const edits = [], why = [];
  const re = new RegExp(q, 'g');
  for (let m; (m = re.exec(map.text));) { const e = R.mapEdit(map, m.index, m.index + m[0].length, [], [{ math: false, s: p }], (t) => t); if (e.edit) edits.push(e.edit); else why.push(e.why); }
  return [R.apply(src, edits), map.skipped.length];
};
const table = '\\begin{table}\\centering\n\\caption{Block length}\\label{tab:Block}\n\\begin{tabular}{l|c}\nBlock\nlength & 12 \\% \\\\ \\hline\n\\textbf{Block length} & $Block$ \\\\ % Block length\n\\multicolumn{2}{c}{Block length}\n\\end{tabular}\\end{table}';
eq(words(table, 'Block\\s+length', 'Key size', { hole: [table.indexOf('Block'), table.indexOf('Block') + 12] })[0],
  table.replace('Block\nlength', 'Key size').replace('{Block length} & $', '{Key size} & $').replace('{c}{Block length}', '{c}{Key size}'), 'cells, not the caption, label, comment');
const game = '\\begin{algorithmic}[1]\n\\State query the oracle\n\\If{$x$ is in the oracle}\n\\State \\Return $1$ \\Comment{oracle}\n\\EndIf\n\\end{algorithmic}';
eq(words(game, 'oracle', 'table')[0], game.replace(/oracle/g, 'table'), 'a game');
eq(words('\\begin{lemma}[Bad event]\\label{lem:Bad}', 'Bad', 'Good')[0], '\\begin{lemma}[Good event]\\label{lem:Bad}', 'the name of a lemma');
eq(words('\\foo{Bad} \\ref{Bad}', 'Bad', 'Good'), ['\\foo{Bad} \\ref{Bad}', 1], 'an unknown command is left, and counted');
console.log(`${n - bad}/${n} passed`);
process.exitCode = bad ? 1 : 0;
