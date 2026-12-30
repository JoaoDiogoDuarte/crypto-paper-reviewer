// Tests of the dialogs: where the keyboard focus and the cursor are after
// one closes, and what Files says of a file the preamble reads.
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, hasNot, sleep, untouched }) => {
  const focus = (page) => page.eval(`(document.activeElement.closest('.dlg') || {}).id || (document.activeElement.closest('#doc') ? 'text' : document.activeElement.tagName)`);
  return {
    async 'dialogs: each takes the focus, and Esc gives the cursor back where it was in the text'(env, page) {
      for (const [open, id] of [['openPaper()', 'paperbox'], ['openFiles()', 'filesbox'], ['openHelp()', 'helpbox'], ['openHistory()', 'historybox'], [`openSettings('look')`, 'settings']]) {
        await page.select('Body text', 'end');
        await page.eval(open + '; 0');
        await page.waitFor(`!$('#${id}').hidden && $('#${id}').contains(document.activeElement)`, 5000, 'the focus in ' + id);
        await page.key('Escape');
        await page.waitFor(`$('#${id}').hidden`, 3000, id + ' closed');
        await sleep(60);
        eq(await focus(page), 'text', 'the focus after ' + id);
        await page.type('+');
      }
      has(await page.eval(`commit(), FILES['sections/body.tex'].text`), 'Body text+++++ with', 'typing goes on at the same place');
      untouched(env, 'main.tex', 'sections/body.tex');
    },
    async 'dialogs: opened from the menu, and with the page drawn again meanwhile, Esc still gives the cursor back'(env, page) {
      await page.select('Body text', 'end');
      await page.click('#menubtn'); await page.click('#help');
      await page.waitFor(`$('#helpbox').contains(document.activeElement)`, 3000, 'Help');
      await page.key('Escape'); await sleep(80);
      eq(await focus(page), 'text', 'after Help from the menu'); await page.type('+');
      await page.click('#menubtn'); await page.click('#settingsbtn');
      await page.eval(`openSettings('look')`);
      await page.click('#cols'); await sleep(200); await page.click('#cols'); await sleep(200);
      eq(await page.eval(`document.activeElement.id`), 'cols', 'the switch keeps the keyboard');
      await page.key('Tab'); await page.eval(`openSettings('people')`); await sleep(300);
      eq(await page.eval(`document.querySelectorAll('.toast').length`), 0, 'the switch shows its state: nothing is said in passing');
      await page.key('Escape'); await sleep(80);
      eq(await focus(page), 'text', 'after two columns and back'); await page.type('+');
      has(await page.eval(`commit(), FILES['sections/body.tex'].text`), 'Body text++ with', 'at the same place');
      untouched(env, 'main.tex', 'sections/body.tex');
    },
    async 'dialogs: Esc leaves New paper also over the first screen; the venue chosen stays while it matches'(env, page) {
      await page.eval(`showStart(), window.DOCWAS = DOC, DOC = null, $('#openbox').hidden = false, openNewPaper(); 0`);
      await page.waitFor(`!$('#newbox').hidden && NEW.venues.length > 0`, 5000, 'New paper');
      await page.eval(`$('#new-venue').value = 'llncs', showVenue(), $('#new-venue-q').focus()`);
      await page.typeKeys('euro');
      await page.key('Enter');
      eq(await page.eval(`$('#new-venue').value`), 'llncs', 'LNCS has Eurocrypt, and was chosen');
      await page.key('Escape'); await sleep(80);
      eq(await page.eval(`[$('#newbox').hidden, $('#openbox').hidden].join()`), 'true,false', 'back on the first screen');
      eq(await page.eval(`document.activeElement.id`), 'open-new', 'the keyboard is on the first screen');
      await page.eval(`DOC = DOCWAS, $('#openbox').hidden = true, 0`);
    },
    async 'dialogs: the cursor keeps its place when a build gives the references their numbers'(env, page) {
      await page.select('and more', 'end');
      const at = await page.eval(`(() => {
        const s = captureEditorState(), seg = FILES[s.file].segs[s.index], c = outerChips(seg.edit)[0];
        c.textContent = 'a formula drawn with many more letters';
        getSelection().removeAllRanges();
        restoreEditorState(s);
        const r = getSelection().getRangeAt(0).cloneRange(); r.setStart(seg.edit, 0);
        return r.toString().slice(-8);
      })()`);
      eq(at, 'and more', 'before the cursor');
    },
    async 'dialogs: Files says that the preamble reads a file, and does not offer the trash for it'(env, page) {
      env.write('macros.tex', '\\newcommand{\\foo}{x}\n');
      env.write('stray.tex', 'Stray.\n');
      env.write('main.tex', env.read('main.tex').replace('\\begin{document}', () => '\\input{macros}\n\\begin{document}'));
      await page.eval('load(true)');
      await page.eval('openFiles(); 0');
      const row = (n) => page.eval(`[...document.querySelectorAll('#files-list .file-row')].filter((r) => r.firstChild.textContent === '${n}').map((r) => r.textContent).join('|')`);
      await page.waitFor(`/stray/.test($('#files-list').textContent) && /macros/.test($('#files-list').textContent)`, 4000, 'the files');
      has(await row('macros.tex'), 'preamble'); hasNot(await row('macros.tex'), 'trash');
      has(await row('stray.tex'), 'not in the paper'); has(await row('stray.tex'), 'trash');
    },
    async 'dialogs: the question about a changed file put off with Esc stays said in the strip until it is settled'(env, page) {
      const strip = () => page.eval(`$('#banner').hidden ? '' : $('#banner').textContent`);
      await page.select('Body text', 'end');
      await page.type(' mine');
      await page.eval(`lastTyping = 0`);
      const theirs = env.read('sections/body.tex').replace('Body text', () => 'Their text');
      env.write('sections/body.tex', theirs);
      await page.waitFor(`/changed on disk/.test($('#banner').textContent) && !$('#banner').hidden`, 8000, 'the strip');
      hasNot(await strip(), 'Not saved');
      await page.save();
      await page.waitFor(`/^Not saved: /.test(($('#banner .said') || {}).textContent)`, 8000, 'the refused save');
      has(await strip(), 'Nothing was written.');
      eq(env.read('sections/body.tex'), theirs, 'nothing was written');
      await page.click('#banner .banner-act');
      await page.waitFor(`!$('#external').hidden`, 3000, 'both versions');
      await page.key('Escape');
      await page.waitFor(`$('#external').hidden`, 3000, 'put off');
      await sleep(100);
      has(await strip(), 'Not saved: ', 'still said');
      eq(await page.eval(`document.querySelectorAll('#banner').length + ' ' + STRIPS.all.size`), '1 1', 'said once');
      await page.click('#banner .banner-act');
      await page.eval(`$('#external-reload').click()`);
      await page.waitFor(`$('#external').hidden && $('#banner').hidden`, 5000, 'settled');
    },
    async 'dialogs: the strip says that the program does not answer, and takes it back'(env, page) {
      await page.select('Body text', 'end');
      await page.type(' kept');
      await env.stopServer();
      await page.waitFor(`!$('#banner').hidden && /does not answer/.test($('#banner').textContent)`, 15000, 'the strip');
      await env.startServer();
      await page.waitFor(`$('#banner').hidden`, 8000, 'the strip gone');
      has(await page.pageText(), 'Body text kept', 'the edit');
    },
    async 'dialogs: no PDF, no voice and nothing to look at are said, with the way on'(env, page) {
      const strip = () => page.eval(`$('#banner').hidden ? '' : $('#banner').textContent`);
      await page.eval(`BUILD.state = 'unbuilt'; const was = window.fetch; window.fetch = (u, o) => u === '/pdf' ? Promise.resolve(new Response('', { status: 404 })) : was(u, o); openPdf().then(() => { window.fetch = was; }); 0`);
      await page.waitFor(`!$('#banner').hidden`, 3000, 'the strip');
      has(await strip(), 'No PDF yet.'); has(await strip(), 'Build now');
      await page.eval(`unstrip('nopdf')`);
      await page.eval(`$('#voice').replaceChildren(new Option('no voices', '')); TTS.play(); 0`);
      has(await strip(), 'Reading aloud needs a voice, and none is installed.');
      await page.click('#banner .banner-act');
      await page.waitFor(`!$('#settings').hidden && !!document.querySelector('[data-page="voice"] .emptystate')`, 3000, 'how to install one');
      eq(await strip(), '', 'the strip has done its work');
      await page.key('Escape');
      await page.eval(`openPanel('checks'); 0`);
      await page.waitFor(`/The checks last ran at \\d\\d:\\d\\d|[Nn]one serious|\\d serious/.test($('#panel').textContent)`, 8000, 'the checks');
    },
  };
};
