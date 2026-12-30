// Converted copies, a conversion whose window is closed, a .bib that is gone, a
// network that hangs, and a file that was renamed and changed.
// (features/copies.py, features/moved.py; static/features/copies.js, converting.js)
'use strict';
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
module.exports = ({ eq, has, hasNot, sleep }) => {
  const paper = (body, end = '') => '\\documentclass{article}\n\\title{Turnips}\n\\author{Ann}\n\\begin{document}\n\\maketitle\n\n' + body + '\n' + end + '\\end{document}\n';
  const open = async (env, page, files) => {
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    await page.eval(`(() => { window.before = true; })()`);
    await page.send('Page.reload');
    await page.waitFor(`!window.before && document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof AUXVER !== 'undefined' && AUXVER > 0`, 15000, 'the page');
  };
  const text = (page) => page.eval(`document.querySelector('#doc').textContent`);
  const said = (page) => page.eval(`$('#banner').hidden ? '' : $('#banner').textContent`);
  const says = (page, re, ms = 12000) => page.waitFor(`!$('#banner').hidden && ${re}.test($('#banner').textContent)`, ms, 'the strip ' + re).catch(async (e) => { throw new Error(e.message + '; it says: ' + await said(page)); });
  const press = (page, word) => page.click(`js:[...document.querySelectorAll('#banner button')].find((b) => b.textContent.trim() === ${JSON.stringify(word)})`);
  const saved = async (page) => { await page.key('s', { ctrl: true }); await page.waitFor(`!SAVING && editedFiles().length === 0`, 15000, 'the save'); };
  const convertTo = async (page, venue) => {
    await page.key('p', { ctrl: true, alt: true });
    await page.waitFor(`!!document.querySelector('#md-body .target')`, 8000, 'the paper dialog');
    await page.eval(`(() => { const s = document.querySelector('#md-body .target'); s.focus(); s.value = '${venue}'; s.dispatchEvent(new Event('change')); })()`);
    await sleep(200);
    await page.click(`js:[...document.querySelectorAll('#md-body .convert button')].find((b) => /Convert/.test(b.textContent))`);
  };
  const realBuild = async (env) => { await env.stopServer(); fs.writeFileSync(path.join(env.state, 'config.json'), '{}'); await env.startServer(); };
  return {
    async 'copies: a conversion goes on when its window is closed, says so, and says what it wrote'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.') });
      await convertTo(page, 'llncs');
      await page.waitFor(`/Converting/.test(document.querySelector('#md-body .convert').textContent)`, 5000, 'it runs');
      await page.key('Escape');
      await page.waitFor(`$('#paperbox').hidden`, 3000, 'closed');
      await page.waitFor(`/goes on: converted.llncs.main-llncs.tex/.test(document.body.textContent)`, 3000, 'it goes on, and where');
      await says(page, '/converted.llncs.main-llncs.tex is written/', 90000);
      eq(fs.existsSync(path.join(env.paper, 'converted/llncs/main-llncs.tex')), true, 'the file');
      await press(page, 'Show it');
      await page.waitFor(`!$('#paperbox').hidden && /Open it in the editor/.test($('#md-body').textContent)`, 5000, 'the answer is in the window');
      has(await page.eval(`$('#md-body').textContent`), 'The same content as the paper', 'all of it');
    },
    async 'copies: a converted copy says what it is, and the paper says what is only in the copy'(env, page) {
      await open(env, page, { 'main.tex': paper('First words.\n\n\\input{sections/a}\n\nLast words.'), 'sections/a.tex': 'Words of a.\n' });
      await convertTo(page, 'ieee');
      await page.waitFor(`/Open it in the editor/.test($('#md-body').textContent)`, 90000, 'converted');
      await page.click(`js:[...document.querySelectorAll('#md-body button')].find((b) => /Open it in/.test(b.textContent))`);
      await says(page, '/This is an IEEEtran copy, main-ieee.tex, made from main.tex. What you type here stays in the copy; only its section file is shared/');
      await page.select('Last words', 'end'); await page.typeKeys(' about parsnips');
      await page.select('Words of a', 'end'); await page.typeKeys(' and beets');
      await saved(page);
      has(env.read('converted/ieee/main-ieee.tex'), 'Last words about parsnips.', 'in the copy');
      await press(page, 'Open the paper');
      await says(page, '/The copy main-ieee.tex has edits that this paper does not have: “about parsnips/');
      hasNot(await said(page), 'beets', 'what is in both is not named');
      await press(page, 'Show them');
      await page.waitFor(`!$('#askbox').hidden && /about parsnips/.test($('#ask-text').textContent)`, 4000, 'the list');
      await page.key('Escape');
      // before it is written over
      page.dialogAnswer = false;
      page.dialogs.length = 0;
      await convertTo(page, 'ieee');
      for (let i = 0; i < 100 && !page.dialogs.length; i++) await sleep(200);
      if (!/Somebody wrote in it since it was made.*about parsnips/.test(page.dialogs.join())) throw new Error('the question names them: ' + page.dialogs.join());
      page.dialogAnswer = true;
      await sleep(400);
      has(env.read('converted/ieee/main-ieee.tex'), 'about parsnips', 'nothing replaced');
      await page.key('Escape');
      // typed in the paper too: nothing left to say
      await page.waitFor(`$('#paperbox').hidden`, 4000, 'closed');
      await page.select('Last words', 'end'); await page.typeKeys(' about parsnips'); await saved(page);
      eq(await page.eval(`fetch('/api/copies').then((r) => r.json()).then((d) => d.edited.length)`), 0, 'both have them');
    },
    async 'copies: the .bib is gone and the paper is built: the foot says so'(env, page) {
      await realBuild(env);
      await open(env, page, { 'main.tex': paper('First words~\\cite{ann}.', '\\bibliographystyle{plain}\n\\bibliography{refs}\n'), 'refs.bib': '@misc{ann, author = {Ann Lee}, title = {Turnips}, year = {2020}}\n' });
      await page.select('First words', 'end'); await page.typeKeys(' here'); await saved(page);
      await page.waitFor(`BUILD.state === 'ok'`, 60000, 'the first build');
      fs.unlinkSync(path.join(env.paper, 'refs.bib'));
      await page.select('First words here', 'end'); await page.typeKeys(' too'); await saved(page);
      await page.waitFor(`BUILD.state === 'error' && BUILD.built && /refs.bib is not in the folder: the citations are those of an earlier build/.test(BUILD.message)`, 60000, 'said').catch(async (e) => { throw new Error(e.message + ': ' + await page.eval(`JSON.stringify(BUILD)`)); });
      has(await page.eval(`$('#build').textContent`), 'PDF built, but refs.bib is not in the folder', 'the foot');
      env.write('refs.bib', '@misc{ann, author = {Ann Lee}, title = {Turnips}, year = {2020}}\n');
      await page.select('First words here too', 'end'); await page.typeKeys(' now'); await saved(page);
      await page.waitFor(`BUILD.state === 'ok'`, 60000, 'nothing said once it is back');
    },
    async 'copies: a network that hangs can be stopped, and the last answer does not stand above it'(env, page) {
      const git = (...a) => execFileSync('git', a, { cwd: env.paper, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
      const remote = path.join(env.dir, 'remote.git');
      git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Ann'); git('config', 'user.email', 'a@example.org'); git('config', 'commit.gpgsign', 'false');
      git('add', '-A'); git('commit', '-qm', 'First'); git('init', '-q', '--bare', '-b', 'main', remote);
      git('remote', 'add', 'origin', remote); git('push', '-qu', 'origin', 'main');
      git('remote', 'set-url', 'origin', 'http://127.0.0.1:1/x.git');
      const panel = () => page.eval(`$('#panel-coauthors .co-body').innerText`);
      const k = (key) => `js:[...document.querySelectorAll('#panel-coauthors [data-k]')].find((x) => x.dataset.k === '${key}')`;
      await page.command('send');
      await page.waitFor(`!!document.querySelector('#panel-coauthors [data-k="fetch"]')`, 12000, 'the panel');
      await page.click(k('fetch'));
      await page.waitFor(`/No connection/.test($('#panel-coauthors .co-body').innerText) && !CO.sent.busy`, 15000, 'no connection');
      git('config', 'protocol.ext.allow', 'always'); git('remote', 'set-url', 'origin', 'ext::sleep 97');
      await page.click(k('fetch'));
      await page.waitFor(`/Looking/.test($('#panel-coauthors .co-body').innerText)`, 5000, 'looking');
      await sleep(700);
      hasNot(await panel(), 'No connection', 'the old answer is gone');
      const t = Date.now();
      await page.click(k('stop'));
      await page.waitFor(`!CO.sent.busy`, 5000, 'stopped');
      if (Date.now() - t > 5000) throw new Error('too slow');
      await page.waitFor(`/Stopped. Nothing was changed/.test(document.body.textContent)`, 3000, 'said');
      hasNot(await panel(), 'No connection', 'nothing stale');
      git('remote', 'set-url', 'origin', remote);
      await page.click(k('fetch'));
      await page.waitFor(`/sent nothing new/.test(document.body.textContent)`, 9000, 'it can look again');
    },
    async 'copies: a section renamed and changed by another program is asked about, and both edits are kept'(env, page) {
      const a = 'The first sentence of this section is about turnips and beets.\n\nThe second one says how they are grown in a garden.\n';
      const main = paper('Top.\n\n\\input{sections/a}\n\nEnd.');
      await open(env, page, { 'main.tex': main, 'sections/a.tex': a, 'sections/old.tex': a });
      await page.select('in a garden', 'end'); await page.typeKeys(' of mine');
      fs.unlinkSync(path.join(env.paper, 'sections/a.tex'));
      env.write('sections/b.tex', a.replace('turnips', 'red turnips'));
      await says(page, '/a.tex is no longer in the folder.*b.tex is new and has most of its text: was it renamed/');
      hasNot(await said(page), 'was renamed to', 'not said as a fact');
      eq(env.read('main.tex'), main, 'nothing written');
      await press(page, 'Yes, read that one');
      await page.waitFor(`$('#banner').hidden`, 4000, 'settled');
      has(await text(page), 'about red turnips', 'theirs'); has(await text(page), 'in a garden of mine', 'mine');
      await saved(page); await sleep(4500);
      eq(env.read('main.tex'), main.replace('sections/a', 'sections/b'), 'the line follows');
      eq(env.read('sections/b.tex'), a.replace('turnips', 'red turnips').replace('a garden', 'a garden of mine'), 'both edits');
      eq(fs.existsSync(path.join(env.paper, 'sections/a.tex')), false, 'no second file');
      eq(await said(page), '', 'nothing left to say');
      await page.key('z', { ctrl: true }); await page.key('z', { ctrl: true });
      await sleep(2500);
      has(await text(page), 'The first sentence of this section', 'an undo keeps the section');
      eq(env.read('sections/b.tex'), a.replace('turnips', 'red turnips').replace('a garden', 'a garden of mine'), 'and the file');
    },
  };
};
