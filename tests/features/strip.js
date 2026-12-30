// Tests of static/features/strip.js: the line under the header.
'use strict';
module.exports = ({ eq, has, hasNot, sleep, MAIN, BODY }) => {
  const act = (page, name) => page.click(`js:[...document.querySelectorAll('#banner .banner-act')].find((b) => b.textContent === ${JSON.stringify(name)})`);
  const said = (page) => page.eval(`$('#banner').hidden ? '' : $('#banner .said, #banner').querySelector('.said') ? $('#banner .said').textContent : $('#banner').textContent`);
  return {
    async 'strip: a refused save says what and where, and stays until it is settled'(env, page) {
      await page.select('lives here', 'end');
      await page.type(' for ever');
      await page.eval('lastTyping = Date.now() + 1e6');       // (the poll does not see the change first)
      const theirs = BODY.replace('lives here', 'sleeps there');
      env.write('sections/body.tex', theirs);
      await page.key('s', { ctrl: true });
      await page.waitFor(`STRIPS.shown === 'clash'`, 8000, 'the strip');
      eq(await said(page), 'Not saved: body.tex changed on disk since it was read. Nothing was written.', 'the words');
      eq(await page.eval(`$('#external').hidden`), true, 'no question over the text');
      eq(await page.eval(`$('#doc').contains(document.activeElement)`), true, 'the cursor stays in the text');
      eq(env.read('sections/body.tex'), theirs, 'not written over');
      await page.key('Escape');
      eq(await page.eval(`STRIPS.shown`), 'clash', 'Esc does not close it');
      await page.eval(`banner('Something else'), $('#banner').hidden = true`);
      await page.waitFor(`STRIPS.shown === 'clash' && !$('#banner').hidden`, 2000, 'back after another message');
      await page.waitFor(`/^(Show both and merge|Go to the 1 clash)$/.test($('#banner .banner-act').textContent)`, 3000, 'the button');
      await page.clash();
      await page.key('Escape');
      await page.waitFor(`$('#external').hidden && STRIPS.shown === 'clash'`, 2000, 'Later leaves the strip');
      await page.clash();
      await page.click('#external-overwrite');
      await page.waitFor(`$('#banner').hidden && !SAVING && !editedFiles().length`, 8000, 'settled: the strip goes');
      eq(env.read('sections/body.tex'), BODY.replace('lives here', 'lives here for ever'), 'the version kept');
    },
    async 'strip: with two files, says that the other one is saved'(env, page) {
      await page.select('lives here', 'end'); await page.type(' now');
      await page.select('brown'); await page.type('red');
      await page.eval('lastTyping = Date.now() + 1e6');
      env.write('sections/body.tex', BODY + '% theirs\n');
      await page.key('s', { ctrl: true });
      await page.waitFor(`STRIPS.shown === 'clash'`, 8000, 'the strip');
      has(await said(page), 'The other file is saved.', 'said');
      eq(env.read('main.tex'), MAIN.replace('brown', 'red'), 'and it is');
    },
    async 'strip: the edits after a crash are counted; Keep leaves them unsaved, Drop takes them out'(env, page) {
      const crash = async () => {
        await sleep(3500);
        await page.send('Page.reload');
        await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof STRIPS !== 'undefined' && STRIPS.shown === 'draft'`, 15000, 'the strip');
      };
      await page.select('brown'); await page.type('red');
      await page.select('lazy', null); await page.type('idle');
      await page.select('lives here', 'end'); await page.type(' now');
      await crash();
      eq(/^(2|3) edits from \d\d:\d\d are back\.$/.test(await said(page)), true, 'the words: ' + await said(page));
      await act(page, 'Keep');
      eq(await page.eval(`$('#banner').hidden + ' ' + editedFiles().length`), 'true 2', 'kept, unsaved');
      eq(env.read('main.tex'), MAIN, 'nothing written');
      await crash();
      await act(page, 'Drop');
      eq(await page.eval(`$('#banner').hidden + ' ' + editedFiles().length`), 'true 0', 'dropped');
      await page.key('z', { ctrl: true });
      eq(await page.eval(`editedFiles().length`), 2, 'Ctrl+Z brings them back');
    },
  };
};
