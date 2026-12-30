// Writing a paper by typing (static/features/typing.js): what each mark makes in
// the .tex file, that Ctrl+Z and Backspace give back what was typed, and that
// ordinary text stays as it is.
'use strict';
const fs = require('fs');
const path = require('path');

const PAPER = String.raw`\documentclass{article}
\usepackage{amsmath,amssymb,amsthm}
\usepackage{cleveref}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}[theorem]{Lemma}
\theoremstyle{definition}
\newtheorem{definition}[theorem]{Definition}
\newcommand{\Adv}{\mathsf{Adv}}
\begin{document}
\section{Introduction}\label{sec:intro}

First words.

Last words, after \cref{sec:intro}.
\end{document}
`;
module.exports = ({ eq, has, hasNot, sleep }) => {
  // the paper above, with the cursor on an empty line after "First words."
  async function start(env, page, text = PAPER) {
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('First words')`, 8000, 'the paper');
    await sleep(150);
    await page.select('First words.', 'end');
    await page.key('Enter');
  }
  // typed key by key, Enter as \n
  async function type(page, text) {
    for (const c of text) await page.key(c === '\n' ? 'Enter' : c === '\b' ? 'Backspace' : c);
    await sleep(60);
  }
  const between = (env) => /First words\.([^]*)Last words/.exec(env.read('main.tex'))[1].trim();
  async function gives(env, page, typed, want, what) {
    await start(env, page);
    await type(page, typed);
    await page.save();
    eq(between(env), want, what || typed);
  }
  // a paper with a small .bib, a theorem with a label and a lemma without one
  function citing(env, page, change = (t) => t) {
      const list = `(document.querySelector('#typelist') && !$('#typelist').hidden ? $('#typelist').innerText : '')`;
      const found = (t) => page.waitFor(`${list}.includes(${JSON.stringify(t)})`, 8000, 'the list with ' + t);
      const bib = PAPER.replace('Last words', '\\begin{theorem}\\label{thm:main}\nAll is well.\n\\end{theorem}\n\n\\begin{lemma}\nSome more.\n\\end{lemma}\n\nLast words').replace('\\end{document}', '\\bibliography{refs}\n\\end{document}');
      env.write('refs.bib', '@inproceedings{EC:BelRog06,\n  title = {Triple Encryption and Game-Playing Proofs},\n  author = {Mihir Bellare and Phillip Rogaway},\n  year = {2006}\n}\n@article{JC:Shamir79,\n  title = {How to share a secret},\n  author = {Adi Shamir},\n  year = {1979}\n}\n');
      const text = () => /First words\.([^]*?)\n\n\\begin\{theorem\}/.exec(env.read('main.tex'))[1].trim();
      const go = () => start(env, page, change(bib));
    return { list, found, text, go };
  }
  const made = {
    '# ## ###: headings, and the text goes on under them': [
      ['# Security\nWe prove it.', '\\section{Security}\n\nWe prove it.'],
      ['## Games\nText', '\\subsection{Games}\n\nText'],
      ['### Details', '\\subsubsection{Details}'],
    ],
    '\\section{…} and the like typed out': [
      ['\\section{Security}\nText', '\\section{Security}\n\nText'],
      ['\\subsection*{Notes}', '\\subsection*{Notes}'],
      ['\\section{An \\emph{easy} case}', '\\section{An \\emph{easy} case}'],
    ],
    'Theorem. Lemma. Definition. Proof.: statements, left with Enter on an empty line': [
      ['Theorem. All is well.\n\nAfter it.', '\\begin{theorem}\nAll is well.\n\\end{theorem}\n\nAfter it.'],
      ['Definition. A set.\n\nProof. Clear.', '\\begin{definition}\nA set.\n\\end{definition}\n\n\\begin{proof}\nClear.\n\\end{proof}'],
      ['Lemma.\nOne line.', '\\begin{lemma}\nOne line.\n\\end{lemma}'],
    ],
    '\\begin{…}: statements with a name, lists, proofs': [
      ['\\begin{theorem}[IND-CPA]Text.', '\\begin{theorem}[IND-CPA]\nText.\n\\end{theorem}'],
      ['\\begin{itemize}one\ntwo', '\\begin{itemize}\n  \\item one\n  \\item two\n\\end{itemize}'],
      ['\\begin{proof}Clear.', '\\begin{proof}\nClear.\n\\end{proof}'],
    ],
    'a list left with Enter lands after it': [
      ['- one\n- two\n\nAfter.', '\\begin{itemize}\n  \\item one\n  \\item two\n\\end{itemize}\nAfter.'],
      ['1. one\ntwo\n\nAfter.', null],
    ],
    '**bold**, in a sentence and in a list': [
      ['We call it **bad** here.', 'We call it \\textbf{bad} here.'],
      ['**Setup.** We fix it.', '\\textbf{Setup.} We fix it.'],
      ['- a **b** c', '\\begin{itemize}\n  \\item a \\textbf{b} c\n\\end{itemize}'],
    ],
    'TODO: a hole to the end of the paragraph': [
      ['TODO: prove it & more\nNext.', '% TODO: prove it & more\n\nNext.'],
      ['So far. TODO: say why', 'So far. % TODO: say why'],
      ['Proof. TODO: as Lemma 2\n\nNext.', '\\begin{proof}\n% TODO: as Lemma 2\n\\end{proof}\n\nNext.'],
    ],
    '/: the list, by name': [
      ['/theorem IND-CPA security\nText.', '\\begin{theorem}[IND-CPA security]\nText.\n\\end{theorem}'],
      ['/sec Security proof\nText.', '\\section{Security proof}\n\nText.'],
      ['/lem\nText.', '\\begin{lemma}\nText.\n\\end{lemma}'],
      ['/list\none', '\\begin{itemize}\n  \\item one\n\\end{itemize}'],
      ['/numb\none', '\\begin{enumerate}\n  \\item one\n\\end{enumerate}'],
      ['/proof of the theorem\nClear.', '\\begin{proof}[of the theorem]\nClear.\n\\end{proof}'],
    ],
  };
  const plain = ['Theorem 1 shows it.', 'Theorem. ', 'By the Fundamental Theorem. So', '2 ** n ** 3', '2**n**m', 'a/b and/or c', '/usr is a folder', '#1 of them', 'A # B', 'see TODO list', 'costs 5 or 10', '** not bold **', '#hash', '[Name] first', 'Note. We say so.'];
  const tests = {};
  for (const [name, cases] of Object.entries(made)) {
    tests['typing: ' + name] = async (env, page) => {
      for (const [typed, want] of cases) {
        if (want !== null) await gives(env, page, typed, want);
        else {
          await start(env, page); await type(page, typed); await page.save();
          eq(/\\end\{(itemize|enumerate)\}\s*After\./.test(between(env)), true, typed + ' => ' + between(env));
        }
      }
    };
  }
  Object.assign(tests, {
    async 'typing: ordinary text that only looks like a mark stays'(env, page) {
      for (const t of plain.filter((x) => x !== 'Theorem. ')) {
        await start(env, page);
        await type(page, t);
        await page.save();
        const back = between(env).replace(/\\#/g, '#').replace(/\{\}/g, '');
        eq(back, t, t);
      }
    },
    async 'typing: the first Ctrl+Z, or Backspace, gives back exactly what was typed; then it stays text'(env, page) {
      for (const [typed, shown] of [['# ', '# '], ['## ', '## '], ['Theorem. ', 'Theorem. '], ['Proof. ', 'Proof. '], ['- ', '- '], ['/theorem A name\n', '/theorem A name'], ['\\section{One}', '\\section{One}'],
        ['\\begin{lemma}', '\\begin{lemma}'], ['We say **so**', 'We say **so**'], ['TODO: ', 'TODO: ']]) {
        for (const back of ['z', 'Backspace']) {
          await start(env, page);
          await type(page, typed);
          await page.key(back, back === 'z' ? { ctrl: true } : {});
          await sleep(120);
          await type(page, 'on');
          const line = await page.eval(`hostOf(getSelection().focusNode).textContent.replace(/\\u00a0/g, ' ').trim()`);
          eq(line.slice(-(shown.length + 2)), shown + 'on', `${typed} then ${back}`);
        }
      }
    },
    async 'typing: # at the start of a heading makes it lower, Backspace higher, then text, then joins'(env, page) {
      await start(env, page);
      await type(page, '# Games');
      await page.key('Home');
      await type(page, '##'); await page.save();
      eq(between(env), '\\subsubsection{Games}', 'two lower');
      await type(page, '\b\b'); await page.save();
      eq(between(env), '\\section{Games}', 'and back');
      await type(page, '\b'); await page.save();
      eq(between(env), 'Games', 'text');
      await type(page, '\b'); await page.save();
      has(env.read('main.tex'), 'First words.\nGames', 'joined');
      for (let i = 0; i < 6; i++) { await page.key('z', { ctrl: true }); await sleep(80); }
      await page.save();
      eq(between(env), '\\section{Games}', 'undone step by step');
    },
    async 'typing: a heading other places refer to stays a heading'(env, page) {
      await start(env, page);
      await page.select('Introduction', 'start');
      await type(page, '\b'); await sleep(80);
      await page.save();
      has(env.read('main.tex'), '\\section{Introduction}\\label{sec:intro}', 'it stays');
    },
    async 'typing: / filters, says what the name will be, closes when nothing matches, and Escape leaves the text'(env, page) {
      await start(env, page);
      await type(page, '/');
      const rows = `[...document.querySelectorAll('#typelist:not([hidden]) .tl-label')].map((x) => x.textContent).join('|')`;
      has(await page.eval(rows), 'Section|Subsection|Subsubsection|Theorem|Lemma|Proof', 'all of it');
      await type(page, 'the');
      eq(await page.eval(rows), 'Theorem', 'filtered');
      await type(page, 'orem A name');
      eq(await page.eval(rows), 'Theorem: A name', 'the name');
      await page.key('Escape');
      eq(await page.eval(rows), '', 'closed');
      await type(page, 's.');
      await page.save();
      eq(between(env), '/theorem A names.', 'the text stays');
      await start(env, page);
      await type(page, '/x'); eq(await page.eval(rows), '', 'nothing matches');
      await type(page, '\b'); has(await page.eval(rows), 'Section', 'open again');
      await page.key('ArrowDown'); await type(page, '\nDown');
      await page.save();
      eq(between(env), '\\subsection{Down}', 'an arrow, then Enter');
    },
    async 'typing: in a proof, / offers what may stand there, and a heading is refused'(env, page) {
      await start(env, page);
      await type(page, 'Proof. Text.\n/');
      const rows = await page.eval(`[...document.querySelectorAll('#typelist .tl-label')].map((x) => x.textContent).join('|')`);
      eq(rows, 'Claim|Case|Equation|List|Numbered list|Citation|Reference|Something to do later', 'in a proof');
      await type(page, 'case one\nFirst.\n/case two\nSecond.\n# No');
      await page.save();
      eq(between(env), '\\begin{proof}\nText.\n\n\\emph{Case 1: one.} First.\n\n\\emph{Case 2: two.} Second.\n\n\\# No\n\\end{proof}', 'cases');
    },
    async 'typing: a kind of statement the paper lacks is defined once, and one undo takes both back'(env, page) {
      await start(env, page);
      await type(page, 'Remark. Note this.\n\nClaim. It holds.');
      await page.save();
      eq(between(env), '\\begin{remark}\nNote this.\n\\end{remark}\n\n\\begin{claim}\nIt holds.\n\\end{claim}', 'the text');
      has(env.read('main.tex'), '\\newtheorem{theorem}{Theorem}\n\\newtheorem{claim}[theorem]{Claim}\n', 'with the theorems');
      has(env.read('main.tex'), '\\newtheorem{definition}[theorem]{Definition}\n\\newtheorem{remark}[theorem]{Remark}\n', 'upright, with the definitions');
      await start(env, page);
      await type(page, 'Remark. '); await page.key('z', { ctrl: true }); await sleep(100);
      await page.save();
      hasNot(env.read('main.tex'), '{remark}', 'undone');
    },
    async 'typing: an empty heading, statement or hole keeps the cursor through a save and a build'(env, page) {
      for (const [typed, want] of [['# ', '\\section{on}'], ['Theorem. ', '\\begin{theorem}\non\n\\end{theorem}'], ['Proof. ', '\\begin{proof}\non\n\\end{proof}'], ['TODO: ', '% TODO: on'], ['- ', '\\begin{itemize}\n  \\item on\n\\end{itemize}']]) {
        await start(env, page);
        await type(page, typed);
        await page.save();
        await page.eval('redraw()');
        await sleep(100);
        await type(page, 'on');
        await page.save();
        eq(between(env), want, typed);
      }
    },
    async 'typing: $$ on an empty line is a displayed equation'(env, page) {
      await start(env, page);
      await type(page, '$$');
      await page.waitFor(`!$('#drawer').hidden`, 3000, 'the formula');
      await page.type('x = 1');
      await page.key('Enter', { ctrl: true });
      await type(page, 'So.');
      await page.save();
      has(between(env), '\\[\n  x = 1\n\\]\nSo.', 'written');
    },
    async 'typing: dead keys (²  î  ã) are ^2, ^i and ~a in maths, and letters in text'(env, page) {
      const put = (t) => page.send('Input.insertText', { text: t });
      await start(env, page);
      await type(page, 'Isto não é $');
      for (const c of ['2', '²', ' + q', 'î', ' + x', 'n̂', '\\text{', 'n', 'ã', 'o']) await put(c);
      eq(await page.eval(`$('#drawer-src').value`), '2^2 + q^i + x^n\\text{não', 'in the formula');
      await page.eval(`$('#drawer-src').value += '}'`);
      await page.key('Enter');
      await page.save();
      eq(between(env), 'Isto não é $2^2 + q^i + x^n\\text{não}$', 'in the file');
      await page.eval('toggleSource(true)');
      const at = async (after, t) => { await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf(${JSON.stringify(after)}) + ${after.length}; t.focus(); t.setSelectionRange(i, i); })()`); await put(t); };
      await at('$2^2', 'ã');
      await at('Isto', 'â');
      eq(await page.eval(`$('#srcta').value.split('\\n').find((l) => l.includes('Isto'))`), 'Istoâ não é $2^2~a + q^i + x^n\\text{não}$', 'in the source view');
    },
    async 'typing: dead keys in the lines of a game, of both kinds'(env, page) {
      const line = async (lines, li, want) => {
        const src = env.read('main.tex');
        env.write('main.tex', src.replace('\\end{document}', () => ['', '\\begin{figure}', ...lines, '\\caption{The games.}\\label{fig:games}', '\\end{figure}', '\\end{document}'].join('\n')));
        await page.eval('load(true)');
        await page.waitFor(`ORDER.some((s) => s.src.includes('fig:games'))`, 8000, 'the figure');
        await page.eval(`openFigure(ORDER.find((s) => s.src.includes('fig:games')))`);
        await page.waitFor(`document.querySelector('#fv-body .gline')`, 4000, 'the games');
        await page.eval(`(() => { const g = FV.games[0]; editGameLine(g, g.lines.findIndex((l) => gameLineText(g, l).text.includes('x'))); const t = FV.at.ta; t.setSelectionRange(t.value.indexOf('x') + 1, t.value.indexOf('x') + 1); })()`);
        await page.send('Input.insertText', { text: '\u00b2' });
        await page.eval(`(() => { const t = FV.at.ta; t.setSelectionRange(t.value.length, t.value.length); })()`);
        await page.send('Input.insertText', { text: 'ã' });
        eq(await page.eval('FV.at.ta.value.trim()'), want, lines[0]);
        await page.eval(`$('#figview').hidden = true`);
        env.write('main.tex', src);
      };
      await line(['\\begin{algorithmic}[1]', '\\State $x$ n', '\\end{algorithmic}'], 1, '$x^2$ nã');
      await page.eval('location.reload()'); await sleep(500);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 2`, 8000, 'the paper');
      await line(['\\procedure{Game}{%', '  x \\sample S \\\\', '  y', '}'], 1, 'x^2 \\sample S~a');
    },
    async 'typing: AltGr characters are never shortcuts'(env, page) {
      await start(env, page);
      await type(page, 'Text');
      const press = (key, code, alt) => page.eval(`(() => { const e = new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, code: '${code}', ctrlKey: true, altKey: true, modifierAltGraph: ${alt}, bubbles: true, cancelable: true }); document.activeElement.dispatchEvent(e); return [e.defaultPrevented, e.ctrlKey]; })()`);
      for (const [k, c] of [['{', 'Digit7'], ['[', 'Digit8'], [']', 'Digit9'], ['@', 'Digit2'], ['€', 'KeyE']]) {
        eq(JSON.stringify(await press(k, c, true)).replace('true', 'false'), '[false,false]', 'AltGr ' + k);
        eq((await press(k, c, false))[1], false, 'as Ctrl+Alt ' + k);
      }
      const heads = () => page.eval(`ORDER.filter((s) => s.kind === 'heading').length`), had = await heads();
      await press('2', 'Digit2', true);
      eq(await heads(), had, 'AltGr+2 makes no heading');
      eq((await press('2', 'Digit2', false))[1], true, 'Ctrl+Alt+2 is a shortcut');
    },
    async 'typing: $ opens a formula in the line; $, Enter and Tab at its end close it'(env, page) {
      for (const [keys, want] of [
        ['Let $q$ be prime.', 'Let $q$ be prime.'],
        ['Let $x_1 + 2^{n}$, so', 'Let $x_1 + 2^{n}$, so'],
        ['If $1 - p\n then', 'If $1 - p$ then'],
        ['If $\\text{if $ and} x$ then', 'If $\\text{if $ and} x$ then'],
        ['It costs \\$5 now', 'It costs \\$5 now'],
        ['It costs 5$ or 6.50$, no more', 'It costs 5\\$ or 6.50\\$, no more'],
        ['It is 3$\\times$ as fast', 'It is 3$\\times$ as fast'],
        ['It costs $5 or $6.50 each', 'It costs \\$5 or \\$6.50 each'],
        ['No $\bdollar', 'No dollar'],
      ]) {
        await start(env, page);
        await type(page, keys);
        await page.save();
        eq(between(env), want, keys);
      }
      await start(env, page);
      await type(page, 'Let $\\frac{');
      eq(await page.eval(`$('#drawer-src').value`), '\\frac{}', 'the brace closes');
      await type(page, 'a}{b');
      await page.key('Tab');
      await type(page, ' hold.');
      await page.save();
      eq(between(env), 'Let $\\frac{a}{b}$ hold.', 'Tab at the end');
    },
    async 'typing: Esc takes a new formula away and leaves an old one as it was; one undo takes a formula back'(env, page) {
      await start(env, page);
      await type(page, 'Let $q');
      await page.key('Escape');
      await type(page, 'us $n$');
      await page.key('ArrowLeft');
      await page.key('m', { ctrl: true });
      await type(page, '+1');
      await page.key('Escape');
      await page.save();
      eq(between(env), 'Let us $n$', 'Esc');
      await start(env, page);
      await type(page, 'Let $n$');
      await page.key('z', { ctrl: true });
      await page.save();
      eq(between(env), 'Let', 'undone');
    },
    async 'typing: $$ splits the sentence with a displayed equation; $ off is a dollar sign; a paste opens nothing'(env, page) {
      await start(env, page);
      await type(page, 'We have $$x = 1$$ so it holds.');
      await page.save();
      eq(between(env), 'We have\n\\[\n  x = 1\n\\]\nso it holds.', 'split');
      await start(env, page);
      await page.eval('setDollarMaths(false)');
      await type(page, 'It costs $5.');
      await page.eval('setDollarMaths(true)');
      await page.save();
      eq(between(env), 'It costs \\$5.', 'off');
      await start(env, page);
      await page.eval(`(() => { const d = new DataTransfer(); d.setData('text/plain', 'It costs $5 today'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
      eq(await page.eval(`$('#drawer').hidden`), true, 'pasted');
      await page.save();
      eq(between(env), 'It costs \\$5 today', 'pasted text');
    },
    async 'typing: a block that shows no text, as \\medskip, is kept when the cursor comes back to it'(env, page) {
      const text = PAPER.replace('Last words', '\\medskip\n\nLast words');
      await start(env, page, text);
      await page.eval(`(() => { const x = ORDER.find((o) => o.edit && ser(o.edit).trim() === '\\\\medskip'); if (!x) throw new Error('no block with the space'); const e = x.edit; e.focus(); getSelection().collapse(e, 0); restoreEditorState(captureEditorState()); flushEdits(); commit(); })()`);
      await page.save();
      has(env.read('main.tex'), '\\medskip\n\nLast words', 'the space');
    },
    async 'typing: an item whose text begins on the line after \\item keeps that line, typed before a word and before a formula'(env, page) {
      const list = '\\begin{itemize}\n\t\\item\noraclex runs.\n\t\\item\n$x$ is odd.\n\\end{itemize}';
      await start(env, page, PAPER.replace('Last words', list + '\n\nLast words'));
      await page.select('oraclex', 'start');
      await page.typeKeys('new ');
      await page.save();
      has(env.read('main.tex'), '\t\\item\nnew oraclex runs.\n', 'before a word');
      await page.select(' is odd', 'start');
      await page.key('Home');
      await page.typeKeys('now ');
      await page.save();
      has(env.read('main.tex'), list.replace('oraclex', 'new oraclex').replace('$x$', 'now $x$'), 'before a formula');
    },
    async 'typing: the $ switch stands on the page Writing of Settings, and is kept'(env, page) {
      await start(env, page);
      const b = `[...document.querySelectorAll('#settings button')].find((x) => /starts a formula/.test(x.textContent + (x.getAttribute('aria-label') || '')))`;
      await page.eval(`openSettings('writing')`);
      eq(await page.eval('DOLLAR.on'), true, 'on at first');
      await page.click('js:' + b);
      eq(await page.eval('DOLLAR.on + localStorage.getItem("dollar-maths")'), 'false0', 'off and kept');
      eq(await page.eval(`(${b}).getAttribute('aria-pressed') || (${b}).getAttribute('aria-checked')`), 'false', 'the switch says so');
      await page.click('js:' + b);
      eq(await page.eval('DOLLAR.on'), true, 'on again');
    },
    async 'typing: under a formula that ends a statement the caret shows, also after deleting; Enter twice goes on after it'(env, page) {
      await start(env, page);
      await type(page, 'Theorem. We have $$x = 1\n');
      const shows = async (when) => { const c = await page.eval(`(() => { const d = document.querySelector('#doc .chip.display').getBoundingClientRect(), n = TYPE_INTO && TYPE_INTO.nextSibling; return !!n && n.tagName === 'BR' && n.getBoundingClientRect().top >= d.bottom - 1 && [...document.querySelectorAll('#doc .chip.display + .chip.nl')].every((x) => !x.offsetWidth); })()`); eq(c, true, when); };
      await shows('after the formula');
      await type(page, 'so\b\b');
      await shows('emptied again');
      await type(page, '\n\nAfter it.');
      await page.save();
      eq(between(env), '\\begin{theorem}\nWe have\n\\[\n  x = 1\n\\]\n\\end{theorem}\n\nAfter it.', 'after it');
    },
    async 'typing: [@ lists what is found, at the cursor, and Enter cites it'(env, page) {
      const { list, found, text, go } = citing(env, page);
      await go();
      await type(page, 'We follow [@bellare game');
      await found('Game-Playing');
      const box = await page.eval(`(() => { const b = $('#typelist').getBoundingClientRect(), r = getSelection().getRangeAt(0).getBoundingClientRect(); return [b.left <= r.left, Math.min(Math.abs(b.top - r.bottom), Math.abs(b.bottom - r.top))]; })()`);
      if (!box[0] || box[1] > 20) throw new Error('the list is not at the cursor: ' + box);
      await type(page, '\n here.');
      await page.save();
      eq(text(), 'We follow~\\cite{EC:BelRog06} here.', '[@ and Enter');
    },
    async 'typing: \\cite{ takes several keys, and Backspace gives back what was typed'(env, page) {
      const { list, found, text, go } = citing(env, page);
      // several, and Backspace gives back what was typed
      await go();
      await type(page, 'See \\cite{bellare');
      await found('EC:BelRog06');
      await page.key('Enter', { ctrl: true });
      await type(page, 'share');
      await found('JC:Shamir79');
      await type(page, '\n');
      eq(await page.eval(`[...document.querySelectorAll('#doc .chip.cite')].pop().dataset.src`), '\\cite{EC:BelRog06,JC:Shamir79}', 'two keys');
      await page.key('Backspace');
      has(await page.eval(`document.querySelector('#doc').textContent`), 'See \\cite{EC:BelRog06, share', 'as it was typed');
    },
    async 'typing: a citation taken before the answer is there, by a fast typist'(env, page) {
      const { list, found, text, go } = citing(env, page);
      // Enter before the answer is there, and typing goes on
      await go();
      await page.eval(`window.realFetch = fetch; window.fetch = async (u, ...a) => { if (String(u).includes('citefind')) await new Promise((r) => setTimeout(r, 400)); return realFetch(u, ...a); }`);
      await type(page, 'By [@shamir\n it holds');
      await page.waitFor(`document.querySelector('#doc .chip.cite[data-src*=Shamir]')`, 5000, 'the citation');
      await type(page, ' too.');
      await page.eval('window.fetch = realFetch');
      await page.save();
      eq(text(), 'By~\\cite{JC:Shamir79} it holds too.', 'a fast typist');
    },
    async 'typing: [@KEY] written out is a citation; Escape and other brackets stay text'(env, page) {
      const { list, found, text, go } = citing(env, page);
      // written out, and nothing found, and Escape
      await go();
      await type(page, 'A [@JC:Shamir79');
      await found('How to share');
      await type(page, '] b [@nobody1');
      await found('Nothing in your .bib.');
      await page.key('Escape');
      eq(await page.eval(list), '', 'closed');
      await type(page, ' x] and [1] c@d.org');
      eq(await page.eval(list), '', 'it stays closed');
      await page.save();
      eq(text(), 'A~\\cite{JC:Shamir79} b [@nobody1 x] and [1] c@d.org', 'as typed');
    },
    async 'typing: the web is asked for a citation only at Tab'(env, page) {
      const { list, found, text, go } = citing(env, page);
      // the web is asked at Tab only
      await go();
      await page.eval(`window.realFetch = fetch; window.asked = []; window.fetch = async (u, o) => { const p = String(u); if (/online|bibadd/.test(p)) asked.push(p + (o ? o.body : '')); if (p.includes('online')) return new Response(JSON.stringify([{ source: 'arxiv', id: '1', key: 'X:New24', title: 'A new thing', authors: 'Ann', venue: 'arXiv', year: '2024', have: null }])); if (p.includes('bibadd')) return new Response('{}'); return realFetch(u, o); }`);
      await type(page, 'As in [@new thing');
      await found('Nothing in your .bib.');
      eq(await page.eval('asked.length'), 0, 'nothing sent');
      await page.key('Tab');
      await found('A new thing');
      await type(page, '\n.');
      await page.waitFor(`document.querySelector('#doc .chip.cite[data-src*=New24]')`, 5000, 'the new citation');
      eq(await page.eval('asked.length'), 2, 'asked and added');
      await page.eval('window.fetch = realFetch');
    },
    async 'typing: \\cref{ refers, and gives a label to what has none'(env, page) {
      const { list, found, text, go } = citing(env, page);
      // references; one without a label gets it, and one undo takes both back
      await go();
      await type(page, 'By \\cref{main');
      await found('thm:main');
      await type(page, '\n and \\cref{some more');
      await found('gets a label');
      await type(page, '\n.');
      await page.save();
      eq(text(), 'By \\cref{thm:main} and \\cref{lem:some-more}.', 'two references');
      has(env.read('main.tex'), '\\begin{lemma}\\label{lem:some-more}', 'the label');
      await page.key('Backspace');
      await page.key('z', { ctrl: true });      // (the Backspace, then what was typed before it, then the reference)
      await page.key('z', { ctrl: true });
      await page.key('z', { ctrl: true });
      await page.save();
      hasNot(env.read('main.tex'), 'lem:some-more', 'undone');
    },
    async 'typing: \\cref{ in a paper without cleveref writes the name and \\ref'(env, page) {
      const { found, text, go } = citing(env, page, (t) => t.replace('\\usepackage{cleveref}\n', '').replace('\\cref{sec', 'Section~\\ref{sec'));
      await go();
      await type(page, 'By \\cref{main');
      await found('thm:main');
      await type(page, '\n.');
      await page.save();
      eq(text(), 'By Theorem~\\ref{thm:main}.', 'without cleveref');
    },
    async 'typing: while cryptobib is read, the list shows the paper\'s own entries and says so; then all of them'(env, page) {
      const { found, text, go } = citing(env, page);
      await go();
      await page.eval(`window.realFetch = fetch; window.asks = 0; window.fetch = async (u, ...a) => { const r = await realFetch(u, ...a); if (!String(u).includes('citefind') || String(u).endsWith('q=')) return r;
        const d = await r.json(); return new Response(JSON.stringify({ ...d, crypto: true, reading: asks++ ? '' : 'index', hits: asks > 1 ? [...d.hits, { key: 'C:Other', title: 'Bellare again', authors: 'B', year: '2001' }] : d.hits })); }`);
      await type(page, 'See [@bellare');
      await found('Bellare again');
      await type(page, '\n.');
      await page.eval('window.fetch = realFetch');
      await page.save();
      eq(text(), 'See~\\cite{EC:BelRog06}.', 'the first entry');
    },
    async 'typing: a section typed in a section file gets a file of its own'(env, page) {
      env.write('main.tex', PAPER.replace('First words.', '\\input{sections/one}'));
      env.write('sections/one.tex', '\\section{One}\n\nFirst words.\n');
      await page.eval('load(true)');
      await page.waitFor(`document.querySelector('#doc').textContent.includes('First words')`, 8000, 'the paper');
      await page.select('First words.', 'end');
      await type(page, '\n# Security\nText here.\n## Part\nMore.');
      await page.save();
      eq(env.read('sections/one.tex'), '\\section{One}\n\nFirst words.\n', 'the first file');
      const f = fs.readdirSync(path.join(env.paper, 'sections')).filter((n) => /secur/.test(n));
      eq(f.length, 1, 'a new file: ' + fs.readdirSync(path.join(env.paper, 'sections')).join());
      eq(env.read('sections/' + f[0]).trim(), '\\section{Security}\n\nText here.\n\n\\subsection{Part}\n\nMore.', 'its text');
    },
    async 'typing: a hole is shown, stays in the file as a comment, and Backspace at its start opens it'(env, page) {
      await start(env, page, PAPER.replace('First words.', 'First words.\n\nOne % TODO: two $x$\nthree.'));
      eq(await page.eval(`$('#doc .hole').textContent`), ' two $x$', 'shown');
      await page.select('two', 'end');
      await type(page, ' $y$');
      await page.save();
      has(env.read('main.tex'), 'One % TODO: two $y$ $x$\nthree.', 'typed in it');
    },
    // ------------------------------------------- commands, macros, lines
    async 'typing: the list in a formula completes a command, and Enter on a complete one applies the formula'(env, page) {
      await start(env, page);
      const open = `(document.querySelector('#typelist') && !$('#typelist').hidden)`;
      await type(page, 'Let $\\va');
      eq(await page.eval(open), true, 'open');
      const over = await page.eval(`(() => { const a = $('#typelist').getBoundingClientRect(), f = $('#drawer .fx-foot').getBoundingClientRect(); return a.bottom <= f.top || a.top >= f.bottom; })()`);
      eq(over, true, 'the keys of the box are not covered');
      await type(page, 'rep');
      await page.key('Enter');
      eq(await page.eval(`$('#drawer-src').value`), '\\varepsilon', 'taken');
      await type(page, ' \\le');
      eq(await page.eval(open), true, 'open at \\le');
      await page.key('Enter');
      eq(await page.eval(`$('#drawer').hidden`), true, 'applied');
      await type(page, ' and $\\fra');
      await page.key('Tab');
      await type(page, '1');
      await page.key('Tab');
      await type(page, '2');
      await page.key('Tab');
      await type(page, ' and $\\Ad');
      await page.key('Tab');
      await type(page, '$.');
      await page.save();
      eq(between(env), 'Let $\\varepsilon \\le$ and $\\frac{1}{2}$ and $\\Adv$.');
    },
    async 'typing: a command nobody defines is marked, and defined on Enter with its arguments; one Ctrl+Z takes both back'(env, page) {
      await start(env, page);
      await type(page, 'So $\\Win{cpa}{F');
      const def = `!$('#drawer .fx-def').hidden`;
      eq(await page.eval(def), false, 'not while typing');
      eq(await page.eval(`document.querySelectorAll('#drawer .fx-wave').length`), 1, 'marked');
      await type(page, '}');
      await page.key('Enter');
      eq(await page.eval(def), true, 'the box');
      eq(await page.eval(`$('.fx-def-line').value`), '\\newcommand{\\Win}[2]{}', 'two arguments');
      await type(page, '\\mathbf{W}^{#1}_{#2');
      await page.key('Enter');
      eq(await page.eval(`$('#drawer').hidden`), true, 'closed');
      eq(await page.eval(`document.querySelectorAll('#doc .katex-error, #doc [style*="#cc0000"]').length`), 0, 'nothing red');
      await type(page, ' holds, and $\\Win{a}{b}$.');
      await page.save();
      eq(between(env), 'So $\\Win{cpa}{F}$ holds, and $\\Win{a}{b}$.');
      has(env.read('main.tex'), '\\newcommand{\\Adv}{\\mathsf{Adv}}\n\\newcommand{\\Win}[2]{\\mathbf{W}^{#1}_{#2}}\n\\begin{document}', 'after the notation');
      // undone: the macro goes with the formula, and is asked for again
      for (let i = 0; i < 12 && env.read('main.tex').includes('\\Win'); i++) { await page.key('z', { ctrl: true }); await page.save(); if (!env.read('main.tex').includes('newcommand{\\Win')) break; }
      hasNot(env.read('main.tex'), '\\Win', 'both gone');
    },
    async 'typing: Esc leaves a new command undefined, and the .tex keeps it as typed'(env, page) {
      await start(env, page);
      await type(page, 'So $\\Win$');
      eq(await page.eval(`!$('#drawer .fx-def').hidden`), true, 'the box, on $');
      await page.key('Escape');
      await type(page, ' holds.');
      await page.save();
      eq(between(env), 'So $\\Win$ holds.');
      hasNot(env.read('main.tex'), 'newcommand{\\Win}', 'no definition');
    },
    async 'typing: a new macro goes to the file of notation that the preamble reads'(env, page) {
      env.write('macros.tex', '% notation\n\\newcommand{\\Enc}{%\n  \\mathsf{Enc}}\n\\def\\foo{x}\n\n% end\n');
      await start(env, page, PAPER.replace('\\newcommand{\\Adv}{\\mathsf{Adv}}', '\\input{macros}'));
      await type(page, 'So $\\Win$\\mathsf{Win}\nholds.');
      await sleep(100);
      await page.save();
      eq(env.read('macros.tex'), '% notation\n\\newcommand{\\Enc}{%\n  \\mathsf{Enc}}\n\\def\\foo{x}\n\\newcommand{\\Win}{\\mathsf{Win}}\n\n% end\n');
      hasNot(env.read('main.tex'), 'newcommand', 'main.tex');
    },
    async 'typing: Shift+Enter writes the lines of an equation, aligned at the first relation and without numbers'(env, page) {
      await start(env, page);
      await type(page, 'Then $$\\Pr[A = 1] = a');
      await page.key('Enter', { shift: true });
      await type(page, '\\le b \\\\\n= c');
      has(await page.eval(`$('#drawer .fx-note').textContent`), '3 lines, saved as align*', 'the note');
      await page.key('ArrowUp', { alt: true });
      await page.key('Enter');
      await type(page, 'as said.');
      await page.save();
      eq(between(env), 'Then\n\\begin{align*}\n  \\Pr[A = 1] &= a \\\\\n  &= c \\\\\n  &\\le b\n\\end{align*}\nas said.');
    },
    async 'typing: Alt+Enter then N numbers an equation and takes the number away, not from one that is cited'(env, page) {
      const eqn = '\\[\n  a = b\n\\]';
      await start(env, page, PAPER.replace('Last words', eqn + '\n\n\\begin{equation}\\label{eq:x}\n  c = d\n\\end{equation}\n\nBy \\eqref{eq:x}, last words'));
      const n = (i) => page.eval(`openDrawer(document.querySelectorAll('#doc .chip.math.display')[${i}])`);
      const flip = async () => { await page.key('Enter', { alt: true }); await type(page, 'n'); };
      await n(0); await flip(); await page.key('Enter');
      await page.save();
      has(env.read('main.tex'), '\\begin{equation}\n  a = b\n\\end{equation}', 'numbered');
      await n(0); await flip(); await page.key('Enter');
      await n(1); await flip();
      has(await page.eval(`$('#drawer .fx-note').textContent`), 'keeps its number', 'said');
      await page.key('Enter');
      await page.save();
      has(env.read('main.tex'), eqn, 'as it was');
      has(env.read('main.tex'), '\\begin{equation}\\label{eq:x}\n  c = d\n\\end{equation}', 'the cited one');
    },
    async 'typing: an equation that was only opened, or whose lines were aligned by hand, keeps its layout'(env, page) {
      const by = '\\begin{align*}\n   a  &= b\\\\\n      &\\quad + c = d \\\\[2pt]\n   e\n\\end{align*}';
      await start(env, page, PAPER.replace('Last words', by + '\n\nLast words'));
      await page.eval(`openDrawer(document.querySelector('#doc .chip.math.display'))`);
      await page.key('Enter');
      await page.save();
      has(env.read('main.tex'), by, 'only opened');
      await page.eval(`openDrawer(document.querySelector('#doc .chip.math.display'))`);
      await type(page, 'f');
      await page.key('Enter');
      await page.save();
      has(env.read('main.tex'), by.replace('   e\n', '   ef\n'), 'a letter more');
    },
    async 'typing: an equation of several lines gets amsmath in a paper without it, and one number when it is referred to'(env, page) {
      await start(env, page, PAPER.replace('\\usepackage{amsmath,amssymb,amsthm}\n', '\\usepackage{amsthm}\n'));
      await type(page, '$$a = b');
      await page.key('Enter', { shift: true });
      await type(page, '= c$$See [@');
      await page.key('Escape');
      await page.save();
      has(env.read('main.tex'), '\\usepackage{amsmath}', 'the package');
      const put = await page.eval(`collectLabels().filter((l) => l.type === 'equation').map((l) => l.put('eq:k'))[0]`);
      has(put, '\\begin{equation}\\label{eq:k}\n  \\begin{aligned}\n    a &= b \\\\\n    &= c\n  \\end{aligned}\n\\end{equation}', 'one number');
    },
    async 'typing: "Theorem (Name). " takes the words in brackets as its title, and one Ctrl+Z gives them back'(env, page) {
      await start(env, page);
      await type(page, 'Theorem (Security of $F$). Let it be so.');
      await page.save();
      has(between(env), '\\begin{theorem}[Security of $F$]', 'the title');
      has(between(env), '\nLet it be so.\n\\end{theorem}', 'its text');
      await start(env, page);
      await type(page, 'Definition (A long name, longer than the forty letters of a mark). ');
      await page.key('z', { ctrl: true });
      await page.save();
      eq(between(env), 'Definition (A long name, longer than the forty letters of a mark).', 'taken back');
      for (const line of ['Theorem (see Section 2). ', 'Theorem 1 (Name). It', 'Claims (they say). It', 'Theorem (a) or (b). It', 'See Theorem (Name). It']) {
        await start(env, page);
        await type(page, line);
        await page.save();
        if (line[8] === '(' && !line.includes('(a)')) has(between(env), '[see Section 2]', line);
        else hasNot(env.read('main.tex').split('First words')[1], '\\begin', line);
      }
    },
    async 'typing: an empty abstract, a section that says "Write here." and the thanks are written with the keys alone'(env, page) {
      env.write('main.tex', String.raw`\documentclass{article}
\begin{document}
\title{A Title}
\author{Ann}
\maketitle
\begin{abstract}

\end{abstract}

\section{Introduction}

Write here.

\section{Conclusion}

Write here.

\section*{Thanks}
% Funding.

\begin{thebibliography}{9}
\bibitem{a} A book.
\end{thebibliography}
\end{document}
`);
      await page.eval('load(true)');
      await page.waitFor(`document.querySelector('#doc').textContent.includes('Conclusion')`, 8000, 'the paper');
      await sleep(150);
      await page.select('Write here.', 'end');
      await page.key('Home', { ctrl: true });
      await type(page, 'We count.');
      await page.key('ArrowUp');
      await type(page, ' Twice.');
      await page.key('ArrowDown'); await page.key('ArrowDown');
      await type(page, '$x$ is old.');
      await page.key('ArrowDown'); await page.key('ArrowDown');
      await type(page, 'It ends.');
      await page.key('ArrowDown'); await page.key('End'); await page.key('Enter');
      await type(page, 'We thank Bo.');
      await page.save();
      const got = env.read('main.tex');
      has(got, '\\maketitle\n\\begin{abstract}\nWe count. Twice.\n\n\\end{abstract}', 'the abstract');
      has(got, '\\section{Introduction}\n\n$x$ is old.\n', 'the first section');
      has(got, '\\section{Conclusion}\n\nIt ends.\n', 'the last section');
      has(got, '\\section*{Thanks}\n\nWe thank Bo.', 'the thanks');
    },
    async 'typing: Enter out of a statement at the end of a section leaves no example text in the file'(env, page) {
      const text = PAPER.replace('Last words', '\\section{Next}\n\nWrite here.\n\nLast words');
      await start(env, page, text);
      await type(page, 'Theorem. It holds.\n\n');
      await page.select('Last words', 'start');
      await page.key('ArrowUp');
      await type(page, 'We go on.');
      await page.save();
      has(env.read('main.tex').replace(/\n{3,}/g, '\n\n'), '\\begin{theorem}\nIt holds.\n\\end{theorem}\n\n\\section{Next}\n\nWe go on.\n\nLast words', 'nothing left');
      await start(env, page, text);
      await type(page, 'Theorem. It holds.\n\nSo it is.');
      await page.save();
      has(env.read('main.tex'), '\\end{theorem}\n\nSo it is.\n\n\\section{Next}\n\nWrite here.', 'written there');
    },
    async 'typing: Ctrl+Home and Ctrl+End go to the start and the end of the text, and the arrows never lose the cursor in the references'(env, page) {
      env.write('main.bbl', '\\begin{thebibliography}{1}\n\\bibitem{a} A book.\n\\end{thebibliography}\n');
      await start(env, page, PAPER.replace('\\end{document}', '\n\\bibliographystyle{alpha}\n\\bibliography{refs}\n\n\\end{document}'));
      await page.key('End', { ctrl: true });
      for (let i = 0; i < 3; i++) await page.key('ArrowDown');
      await type(page, 'Z');
      await page.key('Home', { ctrl: true });
      await type(page, 'A');
      await page.save();
      has(env.read('main.tex'), 'AFirst words.', 'the start');
      has(env.read('main.tex'), '\\cref{sec:intro}.Z', 'the end');
    },
    async 'typing: a formula begun while the paper is fetched again after a build keeps its letters'(env, page) {
      await start(env, page);
      await type(page, 'Take ');
      await page.eval(`window.realFetch = fetch; window.DOCS = 0; window.fetch = async (u, ...x) => { const r = await realFetch(u, ...x); if (u === '/api/doc') { DOCS++; await new Promise((f) => setTimeout(f, 1500)); } return r; }`);
      await page.eval('AUXVER = -1; lastTyping = 0; RESUME.lastInput = 0');
      await page.waitFor('DOCS > 0', 9000, 'the paper to be fetched');
      await type(page, '$a+b');
      await sleep(1900);
      await type(page, '+c$ now.');
      await page.eval('lastTyping = 0; RESUME.lastInput = 0');
      await page.waitFor('DOCS > 1', 9000, 'fetched again later');
      await page.eval('window.fetch = realFetch');
      await sleep(1700);
      await page.save();
      eq(between(env), 'Take $a+b+c$ now.', 'every letter');
    },
    async 'typing: a half-written exponent leaves the picture of the formula as it was'(env, page) {
      await start(env, page);
      await type(page, '$$a = 2');
      for (const more of ['^', 'n + \\frac{x}{2^']) {
        await type(page, more);
        eq(await page.eval(`!!$('#drawer-preview .bad') || !$('#drawer-preview .katex-html')`), false, 'no source shown after ' + more);
        has(await page.eval(`$('#drawer .fx-note').textContent`), 'not finished', 'said');
      }
    },
    async 'typing: an equation box that grows at the foot of the window stays in it'(env, page) {
      await start(env, page, PAPER.replace('First words.', 'Some words.\n\n'.repeat(25) + 'First words.'));
      await page.eval(`scrollBy(0, document.activeElement.getBoundingClientRect().bottom - innerHeight + 10)`);
      await type(page, '$$a = b');
      for (let i = 0; i < 6; i++) { await page.key('Enter', { shift: true }); await type(page, '\\frac{a}{b}'); }
      const [low, high] = await page.eval(`[$('#drawer').getBoundingClientRect().bottom, innerHeight]`);
      eq(low <= high, true, `the foot of the box at ${low} of ${high}`);
    },
  });
  return tests;
};
