// Tests of static/features/00-panels.js.  A file here exports a function that
// takes the helpers of tests/e2e.js and returns its tests, by name.
'use strict';
module.exports = ({ eq, has, sleep }) => ({
  async 'panel: tabs, a key, a badge, Escape gives the cursor back'(env, page) {
    await page.eval(`(() => { window.__drawn = []; for (const id of ['one', 'two']) addPanel({ id, title: id.toUpperCase(), group: 'test', keys: id === 'one' ? ['C-M-F9'] : [], open: (e) => { __drawn.push(id); e.innerHTML = '<input>'; } }); })()`);
    await page.select('lazy dog', 'end');
    await page.eval(`GLOBAL_KEYS['C-M-F9']()`);
    eq(await page.eval(`PANELS.shown + ' ' + !$('#panel').hidden`), 'one true', 'opened by its action');
    await page.click('js:PANELS.all.get("two").tab');
    eq(await page.eval(`PANELS.shown + ' ' + $('#panel-one').hidden + ' ' + __drawn.join()`), 'two true one,two', 'the other tab');
    await page.eval(`setPanelBadge('two', 3)`);
    eq(await page.eval(`PANELS.all.get('two').tab.innerText.replace(/\\s+/g, ' ').trim()`), 'TWO 3', 'the badge');
    await page.eval(`$('#panel-two input').focus()`);
    await page.key('Escape');
    await sleep(50);
    eq(await page.eval(`$('#panel').hidden && !!caretSeg()`), true, 'closed, the cursor in the text');
  },
  async 'menu: every entry has its words, in one column, and a low window can scroll to the last one'(env, page) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 420, deviceScaleFactor: 1, mobile: false });
    await sleep(100);
    await page.click('#menubtn');
    const entries = `[...document.querySelectorAll('#mainmenu > button, #featuremenu button')].filter((b) => b.getClientRects().length)`;
    eq(await page.eval(`${entries}.filter((b) => !b.firstChild || b.firstChild.nodeType !== 3 || !b.firstChild.data.trim()).map((b) => b.id).join()`), '', 'entries without words');
    eq(await page.eval(`new Set(${entries}.map((b) => { const r = document.createRange(); r.selectNodeContents(b.firstChild); return Math.round(r.getBoundingClientRect().left); })).size`), 1, 'the words are in one column');
    eq(await page.eval(`$('#mainmenu').getBoundingClientRect().bottom <= innerHeight`), true, 'the menu ends in the window');
    await page.key('ArrowUp');       // from the top: the last entry
    eq(await page.eval(`(() => { const b = $('#mainmenu .menu-at'), r = b.getBoundingClientRect(), m = $('#mainmenu').getBoundingClientRect(); return b.id + ' ' + (r.top >= m.top && r.bottom <= m.bottom + 1); })()`), 'help true', 'the last entry is in view');
    await page.key('Escape');
  },
  async 'pages: a sheet for each page, the same lines as Continuous, and "about here" after an edit'(env, page) {
    await page.waitFor(`document.querySelectorAll('#doc > .page').length >= 1`, 5000, 'the pages');
    const lines = () => page.eval(`JSON.stringify([...document.querySelectorAll('#doc .para')].slice(0, 6).map((p) => [Math.round(p.clientWidth), Math.round(p.clientHeight)]))`);
    const before = await lines();
    // a second page, as a longer paper has
    await page.eval(`(() => { const a = document.querySelector('#doc > .page'), b = a.cloneNode(false); b.dataset.page = 2; a.after(b); })()`);
    await page.click('#view-pages');
    eq(await lines(), before, 'no line is broken anew');
    eq(await page.eval(`(() => { const [a, b] = [...document.querySelectorAll('#doc > .page')].map((p) => p.getBoundingClientRect()); return Math.round(b.top - a.bottom); })()`), 22, 'the desk between two sheets');
    eq(await page.eval(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`), true, 'nothing sticks out');
    await page.select('lazy dog', 'end');
    await page.typeKeys('gy');
    await page.waitFor(`document.querySelector('#doc > .page').classList.contains('stale')`, 3000, 'the page marked as edited');
    has(await page.eval(`getComputedStyle(document.querySelector('#doc > .page'), '::after').content`), 'about here', 'its end is only about right');
    await page.click('#view-continuous');
    eq(await page.eval(`document.body.classList.contains('pages')`), false, 'back');
  },
});
