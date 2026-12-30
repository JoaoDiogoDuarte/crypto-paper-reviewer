// Words that must not get lost: unsaved ones in a file that another program
// renames, and a co-author's when an earlier version is brought back.
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, sleep }) => {
  const words = async (env, page) => { await page.select('Detail text', 'end'); await page.typeKeys(' of mine'); await page.eval(`lastTyping = 0; RESUME.lastInput = 0; 1`); };
  const main = (env, from, to) => env.write('main.tex', env.read('main.tex').replace(from, to));
  const button = (page, t) => page.eval(`[...document.querySelectorAll('#banner button')].find((b) => b.textContent === ${JSON.stringify(t)}).click()`);
  return {
    async 'kept words: a section renamed by another program takes the unsaved words along'(env, page) {
      await words(env, page);
      const was = env.read('sections/body.tex');
      env.write('sections/part.tex', was.replace('Body text', 'Her body text'));
      fs.unlinkSync(path.join(env.paper, 'sections/body.tex'));
      main(env, 'sections/body', 'sections/part');
      await page.waitFor(`$('#doc').innerText.includes('Her body text')`, 15000, 'the new file');
      has(await page.eval(`$('#doc').innerText`), 'Detail text of mine', 'my words are in it');
      await page.save();
      eq(env.read('sections/part.tex'), was.replace('Body text', 'Her body text').replace('Detail text', 'Detail text of mine'), 'saved there, with hers');
      eq(fs.existsSync(path.join(env.paper, 'sections/body.tex')), false, 'the old name does not come back');
    },
    async 'kept words: a section the paper stops reading keeps the unsaved words, and Write the file writes them'(env, page) {
      await words(env, page);
      const was = env.read('sections/body.tex');
      fs.unlinkSync(path.join(env.paper, 'sections/body.tex'));
      main(env, /\\input\{sections\/body(\.tex)?\}/, '');
      await page.waitFor(`/does not read/.test($('#banner').innerText)`, 15000, 'it says so');
      await button(page, 'Write the file');
      for (let i = 0; i < 40 && !fs.existsSync(path.join(env.paper, 'sections/body.tex')); i++) await sleep(200);
      eq(env.read('sections/body.tex'), was.replace('Detail text', 'Detail text of mine'), 'on disk');
    },
    async 'kept words: a section put into the main file by another program: Ctrl+S writes the unsaved words, and a draft keeps them'(env, page) {
      await words(env, page);
      const was = env.read('sections/body.tex'), mine = was.replace('Detail text', 'Detail text of mine');
      fs.unlinkSync(path.join(env.paper, 'sections/body.tex'));
      main(env, /\\input\{sections\/body(\.tex)?\}/, was.replace('Detail text lives', 'Their detail lives'));
      await page.waitFor(`/does not read/.test($('#banner').innerText)`, 15000, 'it says so');
      await page.eval(`writeDraft()`); await page.send('Page.reload'); await sleep(1500);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && /does not read/.test($('#banner').innerText)`, 15000, 'also after a reload');
      await page.key('s', { ctrl: true });
      for (let i = 0; i < 40 && !fs.existsSync(path.join(env.paper, 'sections/body.tex')); i++) await sleep(200);
      eq(env.read('sections/body.tex'), mine, 'on disk');
      await page.waitFor(`$('#banner').hidden && !editedFiles().length`, 6000, 'settled');
    },
    async 'kept words: the strip goes when the edits are taken back, and comes again with them'(env, page) {
      await words(env, page);
      const was = env.read('sections/body.tex');
      fs.unlinkSync(path.join(env.paper, 'sections/body.tex'));
      main(env, /\\input\{sections\/body(\.tex)?\}/, '');
      const said = `!$('#banner').hidden && /does not read/.test($('#banner').innerText)`;
      await page.waitFor(said, 15000, 'it says so');
      await page.select('Other papers exist', 'end');
      for (let i = 0; i < 12 && await page.eval(`FILES['sections/body.tex'].text !== FILES['sections/body.tex'].disk`); i++) { await page.key('z', { ctrl: true }); await sleep(100); }
      eq(await page.eval(`FILES['sections/body.tex'].text`), was, 'taken back');
      await page.waitFor(`!(${said})`, 3000, 'nothing is unsaved: no strip');
      for (let i = 0; i < 12 && await page.eval(`FILES['sections/body.tex'].text === FILES['sections/body.tex'].disk`); i++) { await page.key('y', { ctrl: true }); await sleep(100); }
      await page.waitFor(said, 3000, 'the edits are there again, and the strip');
      await page.key('s', { ctrl: true });
      for (let i = 0; i < 40 && !fs.existsSync(path.join(env.paper, 'sections/body.tex')); i++) await sleep(200);
      has(env.read('sections/body.tex'), 'Detail text of mine', 'Ctrl+S writes them');
      await page.waitFor(`!(${said})`, 6000, 'and the strip goes');
    },
    async 'kept words: a macro named toString comes from another program: the words are there after a reload'(env, page) {
      await words(env, page);
      main(env, '\\begin{document}', () => '\\newcommand{\\toString}{leek}\n\\newtheorem{constructor}{Claim}\n\\begin{document}');
      await page.waitFor(`FILES['main.tex'].text.includes('toString')`, 15000, 'the macro has come');
      await page.eval(`writeDraft()`); await page.send('Page.reload'); await sleep(1500);
      await page.waitFor(`typeof ORDER !== 'undefined' && $('#doc').innerText.includes('Detail text of mine')`, 15000, 'the words on the page');
      has(await page.eval(`$('#banner').innerText`), 'back', 'and it says so');
    },
    async 'kept words: Keep mine writes a file that was deleted, also when nothing reads it'(env, page) {
      await words(env, page);
      const was = env.read('sections/body.tex');
      fs.unlinkSync(path.join(env.paper, 'sections/body.tex'));
      await page.eval(`commit(); FILES['main.tex'].text = FILES['main.tex'].disk = FILES['main.tex'].text.replace(/\\\\input\\{sections\\/body(\\.tex)?\\}/, ''); render(); PENDING_EXTERNAL = [['sections/body.tex', null]]; overwriteExternal()`);
      for (let i = 0; i < 40 && !fs.existsSync(path.join(env.paper, 'sections/body.tex')); i++) await sleep(200);
      eq(env.read('sections/body.tex'), was.replace('Detail text', 'Detail text of mine'), 'on disk');
    },
    async 'kept words: Bring back in History leaves what a co-author changed since'(env, page) {
      const first = env.read('main.tex');
      await page.select('Other papers exist', 'end'); await page.typeKeys(' indeed'); await page.save();
      const hers = env.read('main.tex').replace('A second paragraph', 'Her second paragraph');
      await page.eval(`lastTyping = 0; RESUME.lastInput = 0; 1`);
      env.write('main.tex', hers);
      await page.waitFor(`$('#doc').innerText.includes('Her second paragraph')`, 12000, 'her line');
      await page.click('#historybtn');
      await page.waitFor(`document.querySelectorAll('#history-list .hist-item').length === 1 && [...document.querySelectorAll('#history-detail button')].some((b) => b.textContent === 'Bring back the text before it')`, 6000, 'the save');
      await page.eval(`[...document.querySelectorAll('#history-detail button')].find((b) => b.textContent === 'Bring back the text before it').click()`);
      await page.waitFor(`/before that save/.test($('#banner').innerText)`, 6000, 'back');
      has(await page.eval(`$('#banner').innerText`), 'What was changed outside the editor since then stays', 'it says so');
      await page.save();
      eq(env.read('main.tex'), first.replace('A second paragraph', 'Her second paragraph'), 'my change is out, hers is there');
    },
  };
};
