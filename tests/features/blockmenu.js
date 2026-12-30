// The block menu on Alt+Enter and moving with Alt+Shift+Up and Down
// (static/features/blockmenu.js): what each does to the .tex files, that
// references and numbers follow, and that one Ctrl+Z takes each back.
'use strict';
const PAPER = String.raw`\documentclass{article}
\usepackage{amsmath,amssymb,amsthm}
\usepackage{cleveref}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}{Lemma}
\theoremstyle{definition}
\newtheorem{definition}{Definition}
\begin{document}
\section{Security}\label{sec:sec}

Opening words, see \cref{lem:count} and Lemma~\ref{lem:count}. % Lemma~\ref{lem:count}

\begin{lemma}[Counter overlap]\label{lem:count}
The counters never meet.
\end{lemma}
\begin{proof}
We count them.

They are few.
\end{proof}

\begin{theorem}\label{thm:main}
All is well.
\end{theorem}

By \cref{thm:main}, we are done.

\section{Other}\label{sec:other}

Closing words.
\end{document}
`;
module.exports = ({ eq, has, hasNot, sleep }) => {
  const rd = (env) => env.read('main.tex');
  async function start(env, page, at, text = PAPER) {
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('Opening words')`, 8000, 'the paper');
    await sleep(150);
    // the numbers of a build
    await page.eval(`(() => { const now = PTEXT.count(paperTexts(), DOC.main, DOC.resolve, DOC.theorems); DOC.aux = { ...DOC.aux, labels: Object.fromEntries(Object.entries(now.labels).map(([k, l]) => [k, { v: l.v, type: l.type }])) }; render(); })()`);
    if (at) await page.select(at, 'end');
  }
  const open = async (page) => { await page.key('Enter', { alt: true }); await page.waitFor(`!!document.querySelector('#typelist.blockmenu:not([hidden])')`, 3000, 'the menu'); };
  const pick = async (page, k) => { await open(page); await page.key(k); await sleep(120); };
  const shown = (page) => page.eval(`$('#doc').innerText.replace(/\\u00a0/g, ' ')`);
  const foot = (page) => page.eval(`$('#typelist .tl-foot').innerText`);
  // saved, compared, taken back with one Ctrl+Z and compared again
  async function gives(env, page, want, back = PAPER) {
    await page.save();
    eq(rd(env), want, 'the file');
    await page.key('z', { ctrl: true });
    await page.save();
    eq(rd(env), back, 'after one Ctrl+Z');
  }
  const swap = (...pairs) => pairs.reduce((t, [a, b]) => { if (!t.includes(a)) throw new Error('test bug: ' + a); return t.replace(a, () => b); }, PAPER);
  const LEMMA = /\\begin\{lemma\}[^]*?\\end\{proof\}/.exec(PAPER)[0], THM = /\\begin\{theorem\}[^]*?\\end\{theorem\}/.exec(PAPER)[0];
  return {
    async 'blockmenu: T makes a lemma a theorem, its label, references and numbers follow'(env, page) {
      await start(env, page, 'never meet.');
      await open(page);
      const f = await foot(page);
      for (const t of ['lem:count becomes thm:count', '2 references will read Theorem 1', 'Theorem 1 becomes Theorem 2 (1 reference)']) has(f, t, 'the foot');
      has(await page.eval(`$('#typelist .tl-head').textContent`), 'Lemma 1 into', 'the head');
      await page.key('t');
      await sleep(150);
      const now = await shown(page);
      has(now, 'Theorem 1 (Counter overlap)', 'the statement'); has(now, 'theorem 1 and Theorem 1', 'the references'); has(now, 'By theorem 2', 'the other theorem');
      await page.key('X');
      await sleep(80);
      has(await shown(page), 'never meet.X', 'the cursor stayed');
      await page.key('Backspace');
      await sleep(1300);
      await page.save();
      eq(rd(env), swap(['\\cref{lem:count} and Lemma~\\ref{lem:count}.', '\\cref{thm:count} and Theorem~\\ref{thm:count}.'],
        ['\\begin{lemma}[Counter overlap]\\label{lem:count}', '\\begin{theorem}[Counter overlap]\\label{thm:count}'], ['\\end{lemma}', '\\end{theorem}']), 'the file');
      for (let i = 0; i < 3 && !(await shown(page)).includes('Lemma 1 (Counter'); i++) await page.key('z', { ctrl: true });
      await page.save();
      eq(rd(env), PAPER, 'undone');
      has(await shown(page), 'By theorem 1', 'the numbers are back');
    },
    async 'blockmenu: a kind the paper does not have gets its definition, and Enter takes the chosen line'(env, page) {
      await start(env, page, 'All is well.');
      await open(page);
      await page.key('ArrowDown'); await page.key('ArrowDown');      // Lemma, Proposition, Corollary
      has(await foot(page), 'Adds \\newtheorem{corollary}[theorem]{Corollary}', 'the foot');
      await page.key('Enter');
      await sleep(120);
      await gives(env, page, swap(['\\newtheorem{theorem}{Theorem}\n', '\\newtheorem{theorem}{Theorem}\n\\newtheorem{corollary}[theorem]{Corollary}\n'],
        [THM, THM.replaceAll('theorem', 'corollary').replace('thm:', 'cor:')], ['By \\cref{thm:main}', 'By \\cref{cor:main}']));
    },
    async 'blockmenu: a paragraph becomes a definition, and M makes it main text again'(env, page) {
      await start(env, page, 'Closing words.');
      await pick(page, 'd');
      has(await page.eval(`document.body.innerText`), 'The paragraph is a definition now', 'said');
      await page.save();
      eq(rd(env), swap(['Closing words.', '\\begin{definition}\nClosing words.\n\\end{definition}']), 'a definition');
      await pick(page, 'm');
      await page.save();
      eq(rd(env), PAPER, 'main text again');
    },
    async 'blockmenu: main text asks when something refers to the statement, and keeps its name'(env, page) {
      await start(env, page, 'never meet.');
      page.dialogAnswer = false;
      await pick(page, 'm'); await sleep(200);
      await page.save();
      eq(rd(env), PAPER, 'No changes nothing');
      page.dialogAnswer = true;
      await page.select('never meet.', 'end');
      await pick(page, 'm'); await sleep(300);
      await gives(env, page, swap(['\\begin{lemma}[Counter overlap]\\label{lem:count}\nThe counters never meet.\n\\end{lemma}\n', '\\textbf{Counter overlap.} \\label{lem:count}\nThe counters never meet.\n\n']));
    },
    async 'blockmenu: A moves the proof to a new appendix and leaves where it is'(env, page) {
      await start(env, page, 'never meet.');
      await pick(page, 'a');
      has(await shown(page), `The proof is in ${await page.eval('DOC.cref.appendix') ? 'appendix' : 'section'} A.`, 'the pointer has its number');
      const proof = /\\begin\{proof\}[^]*?\\end\{proof\}/.exec(PAPER)[0];
      await gives(env, page, swap(['\\end{lemma}\n' + proof, '\\end{lemma}\n\nThe proof is in \\cref{app:proof-count}.'],
        ['Closing words.\n', `Closing words.\n\n\\appendix\n\n\\section{Proof of Lemma~\\ref{lem:count}}\\label{app:proof-count}\n\n${proof}\n`]));
    },
    async 'blockmenu: N takes a number away and gives it back; a statement that is referred to keeps it'(env, page) {
      const text = PAPER.replace('By \\cref{thm:main}, we', 'We').replace('\\label{sec:other}', '');
      await start(env, page, 'never meet.', text);
      await pick(page, 'n');
      await page.save();
      eq(rd(env), text, 'the lemma is referred to');
      await page.select('All is well.', 'end');
      await pick(page, 'n');
      await page.save();
      const starred = text.replace('\\newtheorem{theorem}{Theorem}', (m) => m + '\n\\newtheorem*{theorem*}{Theorem}').replace('\\begin{theorem}', '\\begin{theorem*}').replace('\\end{theorem}', '\\end{theorem*}');
      eq(rd(env), starred, 'no number');
      await pick(page, 'n');
      await page.save();
      eq(rd(env), starred.replace('\\begin{theorem*}', '\\begin{theorem}').replace('\\end{theorem*}', '\\end{theorem}'), 'a number again');
      await page.select('Other', 'end');
      await pick(page, 'n');
      await page.save();
      has(rd(env), '\\section*{Other}', 'the heading');
    },
    async 'blockmenu: Del deletes a statement with its proof, after a question when it is referred to'(env, page) {
      await start(env, page, 'never meet.');
      page.dialogAnswer = true;
      await pick(page, 'Delete'); await sleep(300);
      await gives(env, page, swap([LEMMA + '\n\n', '']));
    },
    async 'blockmenu: Alt+Shift+Down and Up move a lemma with its proof over a theorem, and the numbers follow'(env, page) {
      await start(env, page, 'never meet.');
      await page.key('ArrowDown', { alt: true, shift: true });
      await sleep(150);
      await page.save();
      eq(rd(env), swap([LEMMA + '\n\n' + THM, THM + '\n\n' + LEMMA]), 'below the theorem');
      await page.key('ArrowUp', { alt: true, shift: true });
      await sleep(150);
      await page.save();
      eq(rd(env), PAPER, 'and back');
      // from the theorem: over the lemma and its proof, never between them
      await page.select('All is well.', 'end');
      await page.key('ArrowUp', { alt: true, shift: true });
      await sleep(150);
      await gives(env, page, swap([LEMMA + '\n\n' + THM, THM + '\n\n' + LEMMA]));
    },
    async 'blockmenu: in a proof the paragraph moves, from the first place to the last and back, and the marks stay'(env, page) {
      const proof = (...p) => swap(['We count them.\n\nThey are few.', p.join('\n\n')]);
      const three = proof('We count them.', 'They are \\emph{few}.', 'So it holds.');
      const move = async (key, want, why) => { await page.key(key, { alt: true, shift: true }); await sleep(200); await page.save(); eq(rd(env), want, why); };
      await start(env, page, 'We count', three);
      await open(page);
      has(await page.eval(`$('#typelist').innerText`), 'Paragraph down', 'the menu says what moves');
      await page.key('Escape'); await sleep(100);
      const last = proof('They are \\emph{few}.', 'So it holds.', 'We count them.');
      await move('ArrowDown', proof('They are \\emph{few}.', 'We count them.', 'So it holds.'), 'one down');
      await move('ArrowDown', last, 'to the end');
      await page.typeKeys('X'); await page.save();
      has(rd(env), 'We countX them.', 'the cursor stays in the words');
      await page.key('z', { ctrl: true }); await sleep(200);
      await move('ArrowUp', proof('They are \\emph{few}.', 'We count them.', 'So it holds.'), 'one up');
      await move('ArrowUp', three, 'back in the first place');
      await page.key('z', { ctrl: true }); await sleep(200); await page.save();
      eq(rd(env), proof('They are \\emph{few}.', 'We count them.', 'So it holds.'), 'one undo, one move');
    },
    async 'blockmenu: a statement takes the line about its moved proof with it, and the menu leaves the statement in view'(env, page) {
      await start(env, page, 'never meet.');
      await pick(page, 'a');
      await page.select('never meet.', 'end');
      await page.key('ArrowDown', { alt: true, shift: true });
      await sleep(150);
      await page.save();
      has(rd(env), '\\end{theorem}\n\n\\begin{lemma}[Counter overlap]\\label{lem:count}\nThe counters never meet.\n\\end{lemma}\n\nThe proof is in \\cref{app:proof-count}.', 'the file');
      await open(page);
      const [a, z, top, low, left, right, w] = await page.eval(`(() => { const m = $('#typelist').getBoundingClientRect(), s = document.querySelector('.bm-on').getBoundingClientRect(); return [m.top, m.bottom, s.top, s.bottom, m.left, s.right, innerWidth]; })()`);
      eq(a >= low || z <= top || left >= right || w < 1100, true, 'the menu beside the statement');
      await page.key('Escape');
      // by the mouse: from the + menu
      await page.eval(`addMenu(caretSeg(), caretSeg().el)`);
      await page.click(`js:[...document.querySelectorAll('button')].find((b) => b.textContent === 'Change this block…')`);
      await page.waitFor(`!!document.querySelector('#typelist.blockmenu:not([hidden])')`, 3000, 'the menu by the mouse');
    },
    async 'blockmenu: Alt+Shift+Up on a heading moves its section'(env, page) {
      await start(env, page, 'Other');
      await page.key('ArrowUp', { alt: true, shift: true });
      await sleep(200);
      await page.save();
      const t = rd(env);
      eq(t.indexOf('\\section{Other}') < t.indexOf('\\section{Security}') && t.indexOf('Closing words.') < t.indexOf('\\section{Security}'), true, 'the section is first');
      await page.key('z', { ctrl: true });
      await page.save();
      eq(rd(env), PAPER, 'undone');
    },
    async 'blockmenu: Escape and other letters change nothing'(env, page) {
      await start(env, page, 'never meet.');
      await open(page);
      await page.key('x'); await page.key('q');
      await page.key('Escape');
      eq(await page.eval(`$('#typelist').hidden && !document.querySelector('.bm-on')`), true, 'closed');
      await page.save();
      eq(rd(env), PAPER, 'the file');
    },
  };
};
