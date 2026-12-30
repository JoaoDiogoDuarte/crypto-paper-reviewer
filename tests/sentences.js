#!/usr/bin/env node
// One sentence per line (house_rules.one_sentence_per_line): where the
// splitter breaks a line and where it must not, and that it changes nothing
// but spaces.  Run: node tests/sentences.js
'use strict';
const assert = require('node:assert/strict');
const L = require('../static/latex.js');

const split = (text, original) => L.tidy(text, original, { one_sentence_per_line: true });
let failed = 0, passed = 0;
function check(what, got, want) {
  try { assert.equal(got, want); passed++; } catch (e) {
    failed++;
    console.log(`FAIL ${what}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
  }
}

// [input, output]: a line that changes
const SPLIT = [
  ['One. Two.', 'One.\nTwo.'],
  ['One! Two? Three.', 'One!\nTwo?\nThree.'],
  ['Let $x$ be fixed. Then $y$ follows.', 'Let $x$ be fixed.\nThen $y$ follows.'],
  ['as in~\\cite{a}. Then', 'as in~\\cite{a}.\nThen'],
  ['Done.\'\' Then', 'Done.\'\'\nThen'],
  ['(see the lemma.) Then', '(see the lemma.)\nThen'],
  ['\\emph{One. Two.} Three.', '\\emph{One.\nTwo.}\nThree.'],
  ['It holds. \\Cref{thm:a} shows it.', 'It holds.\n\\Cref{thm:a} shows it.'],
  ['It holds. \\emph{This} is it.', 'It holds.\n\\emph{This} is it.'],
  ['so on\\dots. Then', 'so on\\dots.\nThen'],
  ['wait.... Then', 'wait....\nThen'],
  ['It is PKE. Then', 'It is PKE.\nThen'],
  ['A X\\@. Then', 'A X\\@.\nThen'],
  ['One.  Two.', 'One.\nTwo.'],
  ['  \\item One. Two.', '  \\item One.\n  Two.'],
  ['One. ``Two.\'\'', 'One.\n``Two.\'\''],
  ['One. (Two.)', 'One.\n(Two.)'],
  ['{\\raggedright One. Two.}', '{\\raggedright One.\nTwo.}'],
  ['\\begin{itemize}\n\\item One. Two.\n\\end{itemize}', '\\begin{itemize}\n\\item One.\nTwo.\n\\end{itemize}'],
  ['Its id. The', 'Its id.\nThe'],
  ['A. B. One. Two.', 'A. B. One.\nTwo.'],
  ['\\begin{lemma}A. B.\\end{lemma}', '\\begin{lemma}A.\nB.\\end{lemma}'],
];

// lines that stay as they are
const KEEP = [
  '$x. Y$ and $a. B$',
  '\\(x. Y\\)',
  'e.g. Smith', 'e.g.\\ Smith', 'e.g. \\cite{a}', 'eg. Smith', 'e. g. Smith', 'E.g. Smith',
  'i.e. The', 'ie. The', 'i. e. The',
  'cf. Lemma 1', 'c.f. Lemma 1', 'Cf. Lemma 1',
  'and so on, etc. The', 'e.t.c. The', 'ect. The',
  'Bellare et al. Show', 'Bellare et. al. Show', 'Bellare et.al. Show', 'Bellare etal. Show',
  'A vs. B', 'A v.s. B', 'resp. The', 'viz. The', 'N.B. The', 'n.b. The', 'ca. The', 'approx. The',
  'ibid. The', 'op. cit. The', 'loc. cit. The',
  'w.r.t. The', 'wrt. The', 'w.l.o.g. We', 'wlog. We', 'w.h.p. The', 'whp. The', 'i.i.d. Samples', 'iid. Samples', 'u.a.r. The',
  'Fig.~\\ref{f}', 'Fig. \\ref{f}', 'Fig. 3', 'see Fig. A', 'Sec. A', 'Sect. B', 'Eq. A', 'Thm. A', 'Def. A', 'Lem. A',
  'Prop. A', 'Cor. A', 'App. A', 'Ch. A', 'Tab. A', 'Alg. A', 'Hyb. A', 'Exp. A',
  'No. A', 'Vol. A', 'pp. A', 'Proc. A', 'Conf. A', 'Univ. A', 'Dept. A', 'Tech. Rep. A',
  'Dr. Smith', 'Prof. Smith', 'Mr. Smith', 'Mrs. Smith', 'Ms. Smith', 'St. Andrews', 'Jr. And',
  'Jan. The', 'Sept. The', 'Dec. The', 'a.k.a. The', 'aka. The',
  'J. Smith', 'D. J. Bernstein', '(J. Smith)',
  '3.2 Then', 'v1.0 Then', 'ePrint 2024/123. then',
  'wait... Then', 'wait.. Then', 'and \\dots Then', 'and … Then',
  'One.~Two', 'One.\\ Two',
  'One. two', 'One. $x$ is', 'One. 3 is',
  '% A comment. With two.',
  'text % A comment. With two.',
  '\\verb|a. B|', '\\url{a. B}', '\\texttt{a. B}', '\\footnote{One. Two.}',
  '\\begin{tabular}{l}A. B\\end{tabular}',
  '\\begin{tikzpicture}A. B\\end{tikzpicture}',
  '\\[ x. Y \\]',
  '\\begin{equation}x. Y\\end{equation}',
];

for (const [input, want] of SPLIT) check(`split ${JSON.stringify(input)}`, split(input), want);
for (const input of KEEP) check(`keep ${JSON.stringify(input)}`, split(input), input);

// only the changed lines: an untouched line keeps two sentences
check('untouched line', split('Old one. Old two.\nNew one. New two.', 'Old one. Old two.\nNew.'),
  'Old one. Old two.\nNew one.\nNew two.');
check('every line untouched', split('Aa. Bb.\nCc. Dd.', 'Aa. Bb.\nCc. Dd.'), 'Aa. Bb.\nCc. Dd.');
check('a moved line is not changed', split('Cc. Dd.\nAa. Bb.', 'Aa. Bb.\nCc. Dd.'), 'Cc. Dd.\nAa. Bb.');
check('a new block has every line changed', split('One. Two.'), 'One.\nTwo.');
check('a line copied stays as its original', split('Aa. Bb.\nAa. Bb.', 'Aa. Bb.'), 'Aa. Bb.\nAa. Bb.');
// only the sentences that were written, and those they stand between
check('one sentence of a long line', split('Aa a. Bb x. Cc c. Dd d.', 'Aa a. Bb b. Cc c. Dd d.'), 'Aa a.\nBb x.\nCc c. Dd d.');
check('a sentence added at the end', split('Aa a. Bb b. Cc c.', 'Aa a. Bb b.'), 'Aa a. Bb b.\nCc c.');
check('a sentence taken out', split('Aa a. Cc c.', 'Aa a. Bb b. Cc c.'), 'Aa a. Cc c.');
check('sentences over several lines', split('Aa a\na. Bb x\nb. Cc c.', 'Aa a\na. Bb b\nb. Cc c.'), 'Aa a\na.\nBb x\nb. Cc c.');
check('joined again by the author', split('Aa a. Bb b.', 'Aa a.\nBb b.'), 'Aa a. Bb b.');

// the other rules, on what was written since the text on disk
const tidy = (text, original) => L.tidy(text, original, { tie_before: ['cite', 'ref'] });
check('a tie', tidy('in \\cite{A} x', 'by \\cite{A} x'), 'in~\\cite{A} x');
check('a tie of before', tidy('in \\cite{A} y', 'in \\cite{A} x'), 'in \\cite{A} y');
check('a tie taken out by the author', tidy('in \\cite{A} y', 'in~\\cite{A} x'), 'in \\cite{A} y');
check('two spaces', tidy('a  c', 'a b c'), 'a c');
check('two spaces of before', tidy('a  b d', 'a  b c'), 'a  b d');
check('literal text', tidy('\\verb|a  b| $x  = y$ \\verb|in \\cite{A}| % in \\cite{A}  b', undefined), '\\verb|a  b| $x  = y$ \\verb|in \\cite{A}| % in \\cite{A}  b');
check('the alignment of a formula', tidy('\\begin{align}\n q   &= y\n\\end{align}\na  c', '\\begin{align}\n x   &= y\n\\end{align}\na b c'), '\\begin{align}\n q   &= y\n\\end{align}\na c');
// what changedSpans finds rebuilds the text: everything outside the spans stands in the old text, in order
{
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const word = () => ['a', 'b', 'c', '\n', '. ', ' ', 'long'][rnd(7)];
  for (let k = 0; k < 3000; k++) {
    const old = Array.from({ length: rnd(30) }, word), now = old.slice();
    for (let j = rnd(4); j > 0; j--) now.splice(rnd(now.length + 1), rnd(3), ...Array.from({ length: rnd(3) }, word));
    const o = old.join(''), t = now.join('');
    let at = 0, from = 0, ok = true;
    for (const s of [...L.changedSpans(o, t), { from: t.length, to: t.length }]) {
      const same = t.slice(from, s.from), i = o.indexOf(same, at);
      if (i < 0 || s.from < from) ok = false;
      at = Math.max(at, i) + same.length; from = s.to;
    }
    if (!ok || (o === t) !== !L.changedSpans(o, t).length) { check(`changedSpans ${JSON.stringify([o, t])}`, false, true); break; }
  }
  passed++;
}
// abbreviations of the paper's own
check('house_rules.abbreviations', L.tidy('Constr. A', undefined, { one_sentence_per_line: true, abbreviations: ['Constr.'] }), 'Constr. A');

// misspelt forms: named, never changed
const bad = (text, original) => L.misspeltAbbreviations(text, original).join('; ');
check('misspelt c.f.', bad('see c.f. Lemma 1 and eg. that'), 'c.f. (cf.); eg. (e.g.)');
check('misspelt et. al.', bad('Bellare et. al. show'), 'et. al. (et al.)');
check('misspelt bare e.g', bad('e.g, the case'), 'e.g (e.g.)');
check('correct forms', bad('e.g. and i.e. and cf. and etc. and et al. and w.r.t. and Ex. and Conf.'), '');
check('misspelt in maths', bad('$c.f. x$ and \\verb|eg.|'), '');
check('misspelt on an untouched line', bad('c.f. A\nnew', 'c.f. A'), '');
check('the warning', L.houseWarnings('see c.f. Lemma. Then', { one_sentence_per_line: true }).join(),
  'check c.f. (cf.)');
check('the rule on', L.tidy('One. Two.', undefined, { one_sentence_per_line: true }), 'One.\nTwo.');
check('the rule off', L.tidy('One. Two.', undefined, { one_sentence_per_line: false }), 'One. Two.');

// the splitter changes spaces only: a fuzz over sentence pieces
const PIECES = ['One.', 'two', 'Three!', 'e.g.', 'J.', '$x. Y$', '\\cite{a}.', 'et al.', '~', '\\emph{A. B.}', '...',
  'Fig.', '(C.)', '``D.\'\'', '\\dots.', 'c.f.', '\\Cref{x}', '%c. D', '\\verb|a. B|', '{E. F.}', 'G?', '\\item', 'Mr.'];
let seed = 7;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
for (let k = 0; k < 3000; k++) {
  const n = 2 + rnd(8);
  const parts = [];
  for (let j = 0; j < n; j++) parts.push(PIECES[rnd(PIECES.length)]);
  let text = parts.join([' ', '  ', ' '][rnd(3)]);
  if (text.includes('%')) text += '\nAfter. Line.';
  const out = split(text);
  const squash = (t) => t.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/[ \t]+/g, ' ');
  if (squash(out) !== squash(text) || /\n[ \t]*\n/.test(out) && !/\n[ \t]*\n/.test(text)) {
    check(`fuzz ${JSON.stringify(text)}`, out, '(only spaces changed)');
    break;
  }
  // a comment never swallows text: no split may land inside a comment
  for (const line of out.split('\n')) {
    const c = line.indexOf('%');
    if (c >= 0 && !text.includes(line.slice(c))) { check(`fuzz comment ${JSON.stringify(text)}`, out, text); break; }
  }
  passed++;
}

console.log(`sentences: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
