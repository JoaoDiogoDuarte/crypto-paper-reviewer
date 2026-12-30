// Tests of static/features/emptypaper.js: a paper with nothing in it yet.
'use strict';
module.exports = ({ eq, untouched }) => {
  const EMPTY = '\\documentclass{article}\n\\begin{document}\n\n\\end{document}\n';
  const empty = async (env, page, text = EMPTY) => {
    env.write('main.tex', text);
    await page.send('Page.reload');
    await page.waitFor(`!!document.getElementById('startline')`, 15000, 'the line that says where to begin');
  };
  const saved = async (env, page, want) => {
    await page.key('s', { ctrl: true });
    await page.waitFor(`!SAVING && editedFiles().length === 0`, 15000, 'the save');
    eq(env.read('main.tex'), want, 'the file');
  };
  return {
    async 'empty paper: a click on the line starts the first paragraph; Ctrl+Z takes it back'(env, page) {
      await empty(env, page);
      eq(env.read('main.tex'), EMPTY, 'nothing is written by looking');
      await page.click('#startline');
      await page.type('Counter mode is old.');
      eq(await page.eval(`!!document.getElementById('startline')`), false, 'the line goes');
      await saved(env, page, '\\documentclass{article}\n\\begin{document}\n\nCounter mode is old.\n\n\\end{document}\n');
      for (let i = 0; i < 12 && !(await page.eval(`!!document.getElementById('startline')`)); i++) await page.key('z', { ctrl: true });
      eq(await page.eval(`FILES['main.tex'].text`), EMPTY, 'taken back');
    },
    async 'empty paper: with a title, an abstract and a bibliography the line stands between them'(env, page) {
      const at = (body) => '\\documentclass{article}\n\\title{A Title}\n\\begin{document}\n\\maketitle\n\n' + body + '\\end{document}\n';
      await empty(env, page, at(''));
      await page.click('#startline'); await page.type('First words.');
      await saved(env, page, at('First words.\n\n'));
      const abs = '\\begin{abstract}\nWe show it.\n\\end{abstract}\n\n', bib = '\\bibliographystyle{plain}\n\\bibliography{refs}\n';
      await empty(env, page, at(abs + bib));
      eq(await page.eval(`!!(document.getElementById('startline').previousElementSibling.innerText || '').includes('We show it')`), true, 'below the abstract');
      await page.click('#startline'); await page.type('First words.');
      await saved(env, page, at(abs + 'First words.\n\n' + bib));
    },
    async 'empty paper: typing begins it, with the first letter; also when \\end{document} follows at once'(env, page) {
      await empty(env, page, '\\documentclass{article}\n\\begin{document}\n\\end{document}\n');
      for (const c of 'Hello') await page.key(c);
      await page.waitFor(`document.querySelector('#doc').innerText.includes('Hello')`, 4000, 'the word');
      await page.key('s', { ctrl: true });
      await page.waitFor(`!SAVING && editedFiles().length === 0`, 15000, 'the save');
      eq(/\\begin\{document\}\s+Hello\s+\\end\{document\}\n$/.test(env.read('main.tex')), true, env.read('main.tex'));
    },
    async 'tints: coming up a long paper, each stands behind its own statement in every frame'(env, page) {
      let body = '';
      for (let i = 0; i < 40; i++) body += `\\section{Part ${i}}\nWords ${'and more words '.repeat(5 + (i * 37) % 90)}.\n\n\\begin{lemma}\nLemma words ${'so it holds for all $n$ '.repeat(3 + (i * 13) % 40)}.\n\\end{lemma}\n\n`;
      env.write('main.tex', '\\documentclass{article}\n\\newtheorem{lemma}{Lemma}\n\\begin{document}\n' + body + '\\end{document}\n');
      await page.send('Page.reload');
      await page.waitFor(`typeof ORDER !== 'undefined' && document.querySelectorAll('.para.thm').length === 40`, 15000, 'the lemmas');
      const seen = await page.eval(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms)), ch = new MessageChannel(); let seen = 0, wrong = 0;
        scrollTo(0, document.documentElement.scrollHeight); await wait(700);
        ch.port1.onmessage = () => { for (const t of document.querySelectorAll('.tint')) { const r = t.getBoundingClientRect(), q = t.parentElement.querySelector('.para.thm').getBoundingClientRect();
          if (r.bottom < 60 || r.top > innerHeight) continue; seen++; if (Math.abs(r.top - q.top) > 40 || Math.abs(r.bottom - q.bottom) > 40) wrong++; } };
        for (let y = scrollY; y > 0; y -= 700) { scrollTo(0, y); await new Promise((r) => requestAnimationFrame(() => { ch.port2.postMessage(0); r(); })); }
        await wait(200); return { seen, wrong }; })()`);
      eq(seen.seen > 15, true, 'tints seen: ' + seen.seen); eq(seen.wrong, 0, 'behind other lines');
    },
  };
};
