// The next games (static/features/nextgame.js): /next, /oracle, /reduction,
// the shaded lines, the hops, and a click on the typeset picture.
'use strict';
const { execFileSync } = require('child_process');

const paper = (pre, body = '') => String.raw`\documentclass{article}
\usepackage{amsmath}
${pre}\begin{document}
\section{Introduction}\label{sec:intro}

First words.

${body}Last words.
\end{document}
`;
const CC = '\\usepackage[operators,sets,adversary]{cryptocode}\n';
const game = (n, ...lines) => `\\procedure[linenumbering]{$\\mathsf{G}_${n}$}{%\n    ${lines.join(' \\\\\n    ')}\n  }`;
const mini = (w, ...games) => '\\noindent\n' + games.map((g) => `\\begin{minipage}[t]{${w}\\linewidth}\\vspace{0pt}\n${g}\n\\end{minipage}`).join('\\hfill\n');
module.exports = ({ eq, has, hasNot, sleep }) => {
  async function load(env, page, text) {
    env.write('main.tex', text);
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('First words')`, 8000, 'the paper');
    await sleep(150);
  }
  async function start(env, page, pre) {
    await load(env, page, paper(pre));
    await page.select('First words.', 'end');
    await page.key('Enter');
  }
  async function type(page, text) {
    for (const c of text) await page.key(c === '\n' ? 'Enter' : c === '\t' ? 'Tab' : c);
    await sleep(60);
  }
  const between = (env) => /First words\.([^]*)Last words/.exec(env.read('main.tex'))[1].trim();
  const now = (page) => page.eval(`FV.page && FV.at ? gameTitle(FV.at.g) + ' | ' + FV.at.ta.value + ' | ' + FV.at.ta.value.slice(FV.at.ta.selectionStart, FV.at.ta.selectionEnd) : null`);
  const wipe = async (page) => { await page.key('Home'); await page.key('End', { shift: true }); };
  const json = async (page, x) => JSON.stringify(await page.eval(x));
  // the rows of the games: what is shaded, and what is struck through
  const shaded = (page, root) => json(page, `[...document.querySelectorAll('${root} .game')].map((g) => [...g.querySelectorAll('.gline')].map((r) => r.matches('.gwas') ? '-' : r.matches('.hop') ? '*' : '.').join(''))`);
  function builds(env) {
    const job = 'pe-next-' + process.pid;
    let out;
    const tex = require('path').join(require('path').dirname(env.paper), 'tex'); require('fs').mkdirSync(tex, { recursive: true });      // (the shared /tmp changes while TeX reads it)
    try { out = String(execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-output-directory=' + tex, '-jobname=' + job, 'main.tex'], { cwd: env.paper, timeout: 60000, stdio: 'pipe' })); }
    catch (e) { throw new Error('LaTeX: ' + (/^![^]{0,200}/m.exec(String(e.stdout)) || [e.message])[0]); }
    hasNot(out, 'Overfull', 'nothing runs out of the column');
    return execFileSync('pdftotext', ['-layout', `${tex}/${job}.pdf`, '-'], { encoding: 'utf8' });
  }
  return {
    async 'nextgame: three games without the mouse, shaded where they change, level, one undo each, and it builds'(env, page) {
      await start(env, page, CC);
      await type(page, '/game\nK \\sample \\bin^n\nb \\gets \\adv(K)\nreturn b\n/next\n');
      eq(await now(page), '$\\mathsf{G}_1$ | K \\sample \\bin^n | ', 'the copy, in its first line');
      eq(await shaded(page, '.figpage'), '["...","..."]', 'a copy changes nothing');
      await wipe(page); await type(page, '\\rho \\sample \\bin^n');
      eq(await shaded(page, '.figpage'), '["...","*.."]', 'shaded while it is typed');
      await page.key('ArrowDown'); await page.key('ArrowDown');
      await type(page, '\n/next\n');
      eq(await now(page), '$\\mathsf{G}_2$ | \\rho \\sample \\bin^n | ', 'the third');
      const off = `(() => { const r = (n) => n.getBoundingClientRect().left; return Math.round(Math.abs(r(document.querySelector('#gf-show')) - r(FV.at.ta.closest('.game')))); })()`;
      eq(await page.eval(off), 0, 'the line typeset stands under the third game');
      await wipe(page); await page.key('Backspace'); await page.key('Backspace'); await sleep(60);
      eq(await shaded(page, '.figpage'), '["...","*..","-.."]', 'the line gone is struck through');
      const tops = JSON.parse(await json(page, `[...document.querySelectorAll('.figpage .game')].map((g) => [...g.querySelectorAll('.gname, .gline, .gline:not(.gwas) .gno')].map((r) => Math.round(r.getBoundingClientRect().top * 4) / 4))`));
      eq(JSON.stringify(tops[1]), JSON.stringify(tops[0]), 'names, lines and numbers level');
      eq(JSON.stringify(tops[2].filter((x) => !tops[0].includes(x))), '[]', 'also beside a line that is gone');
      await page.key('z', { ctrl: true }); await sleep(80); await page.key('z', { ctrl: true }); await sleep(80); await page.key('z', { ctrl: true }); await sleep(80);
      eq(await now(page), '$\\mathsf{G}_1$ | /next | ', 'undone: what was typed');
      await page.key('Z', { ctrl: true, shift: true }); await page.key('Z', { ctrl: true, shift: true }); await page.key('Z', { ctrl: true, shift: true }); await sleep(80);
      await page.key('Escape'); await page.key('ArrowDown'); await type(page, 'Three games.');
      await page.save();
      eq(between(env), `\\begin{figure}[t]\n  ${mini('.31', game(0, 'K \\sample \\bin^n', 'b \\gets \\adv(K)', '\\pcreturn b'),
        game(1, '\\rho \\sample \\bin^n', 'b \\gets \\adv(K)', '\\pcreturn b'), game(2, 'b \\gets \\adv(K)', '\\pcreturn b'))}\n  \\caption{Three games.}\n  \\label{fig:games}\n\\end{figure}`, 'the source');
      has(builds(env), 'Three games.', 'the PDF');
    },
    async 'nextgame: an oracle goes with its game into the next one; a reduction is a copy; four stand two in a row'(env, page) {
      await start(env, page, '\\usepackage{algpseudocodex}\n');
      await type(page, '/game\nx \\gets 1\nreturn $x$\n/oracle\n');
      eq(await now(page), 'Oracle $\\mathsf{Enc}(M)$ | Oracle $\\mathsf{Enc}(M)$ | Enc', 'its name is chosen');
      await type(page, 'Dec\nreturn $M$\n/next\n');
      eq(await now(page), '$\\mathsf{G}_1$ | $x \\gets 1$ | ', 'the next game');
      eq(await page.eval(`Math.round(Math.abs(document.querySelector('#gf-show').getBoundingClientRect().left - FV.at.ta.closest('.game').getBoundingClientRect().left))`), 0, 'the line typeset under it');
      eq(await json(page, `FV.games.map(gameTitle)`), JSON.stringify(['$\\mathsf{G}_0$', 'Oracle $\\mathsf{Dec}(M)$', '$\\mathsf{G}_1$', 'Oracle $\\mathsf{Dec}(M)$']), 'with its oracle');
      await type(page, '\n/reduction\n');
      eq(await now(page), 'Reduction $\\mathcal{B}$ | $x \\gets 1$ | ', 'the reduction');
      await type(page, '\n/next\n');
      eq(await now(page), 'Reduction $\\mathcal{C}$ | $x \\gets 1$ | ', 'another');
      eq(await page.eval(`getComputedStyle(document.querySelector('.figpage .games-cells')).gridTemplateColumns.split(' ').length`), 2, 'two in a row');
      await page.key('Escape'); await page.save();
      builds(env);
    },
    async 'nextgame: Ctrl+Alt+F shows the hops; arrows, Enter and Esc, and nothing jumps'(env, page) {
      const text = paper(CC, `\\begin{figure}[t]\n  ${mini('.31', game(0, 'a \\gets 1', 'b \\gets 2', 'c'), game(1, 'a \\gets 3', 'b \\gets 2', 'c'), game(2, 'a \\gets 3', 'c'))}\n  \\caption{Hops.}\n\\end{figure}\n\n`);
      await load(env, page, text);
      eq(await shaded(page, '.game-preview'), '["...","*..",".-."]', 'shaded in the paper');
      await page.click(`js:document.querySelectorAll('.game-preview .game')[2].querySelectorAll('.gline .gtext')[0]`); await sleep(80);
      await page.key('f', { ctrl: true, alt: true }); await sleep(80);
      const at = () => json(page, `[document.querySelector('.hop-head b').textContent, document.querySelector('.hop-count').textContent, document.querySelector('.hopcard').getBoundingClientRect().height, document.querySelector('.hop-pane.on .gline.at').getBoundingClientRect().left]`);
      const [t, c, h, x] = JSON.parse(await at());
      eq(t + ', ' + c, 'Hop 2 of 2, 1 removed', 'the hop of this game');
      await page.key('ArrowLeft');
      const two = JSON.parse(await at());
      eq(two.slice(0, 2).join(', '), 'Hop 1 of 2, 1 line changed', 'the hop before');
      eq(JSON.stringify(two.slice(2)), JSON.stringify([h, x]), 'nothing jumps');
      await page.key('ArrowDown'); await page.key('Enter'); await sleep(80);
      eq(await now(page), '$\\mathsf{G}_1$ | b \\gets 2 | ', 'Enter edits the line');
      await page.key('f', { ctrl: true, alt: true }); await page.key('Escape'); await sleep(80);
      eq(await now(page), '$\\mathsf{G}_1$ | b \\gets 2 | ', 'Esc goes back to it');
      await page.key('Escape'); await page.save();
      eq(env.read('main.tex'), text, 'nothing changed');
    },
    async 'nextgame: algorithms that are no games of one row are not shaded, and a pchstack stays one'(env, page) {
      const alg = (t, l) => `\\procedure{$\\mathsf{${t}}$}{ ${l} \\\\ x \\gets y \\\\ z \\gets y }`;
      await load(env, page, paper(CC, `\\begin{figure}[t]\n  \\begin{pchstack}\n  ${alg('Enc', 'a')}\n  \\pchspace\n  ${alg('G_0', 'b')}\n  \\end{pchstack}\n  \\caption{Two.}\n\\end{figure}\n\n`));
      await page.select('Two.', 'end'); await page.key('ArrowUp'); await sleep(80);
      eq(await shaded(page, '.figpage'), '["...","..."]', 'not shaded');
      await type(page, '\n/next\n'); await wipe(page); await type(page, 'c');
      await page.key('Escape'); await page.save();
      has(env.read('main.tex'), `${alg('G_0', 'b')}\n  \\pchspace\n  ${alg('G_1', 'c')}\n  \\end{pchstack}`, 'after its game, with the space of cryptocode');
      builds(env);
    },
    async 'nextgame: a click on the typeset picture opens the game there'(env, page) {
      const text = paper(CC, `\\begin{figure}[t]\n  ${mini('.48', game(0, 'a', 'b', 'c'), game(1, 'a', 'b', 'd'))}\n  \\caption{Built.}\n\\end{figure}\n\n`);
      await load(env, page, text);
      await page.eval(`requestBuild(false)`).catch(() => {});
      await page.waitFor(`document.querySelector('#doc .seg.figure img')`, 60000, 'the picture');
      await sleep(200);
      const r = JSON.parse(await json(page, `(() => { const i = document.querySelector('#doc .seg.figure img'); i.scrollIntoView({ block: 'center' }); const r = i.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`));
      await page.eval(`(() => { const i = document.querySelector('#doc .seg.figure img'); i.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: ${r[0] + r[2] * .6}, clientY: ${r[1] + r[3] * .95} })); })()`);
      await sleep(100);
      eq(await now(page), '$\\mathsf{G}_1$ | d | ', 'the game and the line under the mouse');
      await page.key('Escape'); await page.save();
      eq(env.read('main.tex'), text, 'nothing changed');
    },

    async 'nextgame: a line too wide for its column is said under the games, and /two puts them two in a row'(env, page) {
      const text = paper(CC, `\\begin{figure}\n${mini('.31', game(0, 'K \\gets 1', 'b \\gets 2'), game(1, 'K \\gets 1', 'b \\gets 2'), game(2, 'K \\gets 1', 'b \\gets 2'))}\n\\caption{Three.}\n\\end{figure}\n\n`);
      await load(env, page, text);
      await page.eval(`FIGPAGE.open(ORDER.find((s) => s.kind === 'figure'), { gi: 2, li: 1, caret: 'end' })`);
      eq(await page.eval(`!!document.querySelector('.nb-wide')`), false, 'short lines fit');
      await type(page, ' + (m_0, m_1, st, m_2, m_3)');
      await page.waitFor(`!!document.querySelector('.nb-wide') && document.querySelectorAll('.gline.toowide').length === 1`, 3000, 'the note');
      await page.key('Enter');
      await type(page, '/two\n');
      await page.save();
      eq(env.read('main.tex').split('{.48\\linewidth}').length, 5, 'two in a row');
      hasNot(env.read('main.tex'), '/two', 'the command');
      eq(await page.eval(`!!document.querySelector('.nb-wide')`), false, 'and it fits');
    },
    async 'nextgame: the width with geometry and with two columns is known too'(env, page) {
      const games = `\\begin{figure}\n${mini('.48', game(0, 'K \\gets 1', 'b \\gets 2'), game(1, 'K \\gets 1', 'c \\gets \\mathsf{Enc}(K, m_0, m_1, st, m_2)'))}\n\\caption{Two.}\n\\end{figure}\n\n`;
      const said = async (opts, pre) => {
        await load(env, page, paper(`${CC}\n${pre}`, games).replace(/\\documentclass(\[[^\]]*\])?/, `\\documentclass[${opts}]`));
        await page.eval(`FIGPAGE.open(ORDER.find((s) => s.kind === 'figure'), { gi: 1, li: 1, caret: 'end' })`);
        await sleep(400);
        return page.eval(`!!document.querySelector('.nb-wide')`);
      };
      eq(await said('11pt', '\\usepackage[margin=1in]{geometry}'), false, 'wide text');
      eq(await said('11pt', '\\usepackage[margin=2.2in]{geometry}'), true, 'narrow text');
      eq(await said('twocolumn', '\\usepackage[margin=1in]{geometry}'), true, 'a column');
      eq(await said('twocolumn', ''), true, 'a column of the class');
    },
    async 'nextgame: at the lower end of the window the typeset line is seen under its game'(env, page) {
      const fill = Array.from({ length: 14 }, (_, i) => `Paragraph ${i} of the text before the game.\n\n`).join('');
      await load(env, page, paper(CC, `${fill}\\begin{figure}\n${mini('.48', game(0, 'K \\gets 1', 'b \\gets 2', 'c \\gets 3'))}\n\\caption{One.}\n\\end{figure}\n\n${fill}`));
      await page.eval(`(() => { const s = ORDER.find((s) => s.kind === 'figure'); scrollBy(0, s.el.getBoundingClientRect().top - innerHeight + 90); FIGPAGE.open(s, { gi: 0, li: 0, caret: 'end' }); })()`);
      await type(page, ' + x');
      await sleep(150);
      eq(await page.eval(`(() => { const f = document.querySelector('#fv-foot').getBoundingClientRect(), l = document.querySelector('.gsrc').getBoundingClientRect(); return f.height > 0 && f.bottom <= innerHeight && l.top > 60; })()`), true, 'the strip and the line are both seen');
      const y = await page.eval('scrollY');
      await type(page, ' + y');
      eq(await page.eval('scrollY'), y, 'and the page stands still from then on');
    },
    async 'nextgame: a command half typed is not shown in red under the game'(env, page) {
      await load(env, page, paper(CC, `\\begin{figure}\n${mini('.48', game(0, 'K \\gets 1', 'b'))}\n\\caption{One.}\n\\end{figure}\n\n`));
      await page.eval(`FIGPAGE.open(ORDER.find((s) => s.kind === 'figure'), { gi: 0, li: 1, caret: 'end' })`);
      const strip = () => page.eval(`(() => { const s = document.querySelector('#gf-show'); return [!!s.querySelector('.katex-error, [style*="color:#cc0000"], [style*="color: rgb(204, 0, 0)"]'), !!s.querySelector('.katex')].join(); })()`);
      for (const c of ' \\sam') { await page.key(c); eq(await strip(), 'false,true', 'after ' + c); }
      await type(page, 'ple x^');
      eq(await strip(), 'false,true', 'an exponent to come');
      await type(page, '2 \\nosuch y');
      eq(await strip(), 'true,true', 'an unknown command is said once it is finished');
    },
    async 'nextgame: beside three games every tool of the figure can be pressed'(env, page) {
      await load(env, page, paper(CC, `\\begin{figure}\n${mini('.31', game(0, 'K \\gets 1', 'b', 'c', 'd', 'e', 'f'), game(1, 'K \\gets 1', 'b', 'c', 'd', 'e', 'f'), game(2, 'K \\gets 1', 'b', 'c', 'd', 'e', 'f'))}\n\\caption{Three.}\n\\end{figure}\n\n`));
      const r = JSON.parse(await page.eval(`(() => { const r = document.querySelector('.game-preview.three .gline').getBoundingClientRect(); return JSON.stringify([r.left + 20, r.top + 5]); })()`));
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r[0], y: r[1] });
      await sleep(400);
      eq(await page.eval(`[...document.querySelectorAll('.seg.figure > .tools button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && !b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }).map((b) => b.title || b.textContent).join('; ')`), '', 'none is covered');
    },
    async 'nextgame: a brace still open in a line does not stop the page'(env, page) {
      await load(env, page, paper(CC, `\\begin{figure}\n${game(0, 'a', 'b^{', 'c')}\n\\caption{One.}\n\\end{figure}\n\n`));
      eq(await json(page, `parseGames(ORDER.find((s) => s.kind === 'figure').src).map((g) => g.lines.length)`), '[3]', 'its lines');
      eq(await page.eval(`parseGames('\\\\procedure{G}{a{').length`), 0, 'no end at all');
    },
  };
};
