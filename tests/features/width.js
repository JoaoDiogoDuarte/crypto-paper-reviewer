// Tests of the length of the lines (Settings, Look; Wider and Narrower paper) and of the text size.
'use strict';
module.exports = ({ eq, has, sleep }) => {
  const width = (page) => page.eval(`$('#doc').clientWidth`);
  const act = async (page, name) => { await page.eval(`ACTION_DEFS.find((a) => a[0] === '${name}')[4]()`); await sleep(120); };
  const size = async (page, w) => { await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(150); };
  const said = (page) => page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.textContent).join('|')`);
  return {
    async 'width: Wider, Narrower, the slider and the text size change the page at once'(env, page) {
      await size(page, 1600);
      const first = await width(page);
      await act(page, 'wider');
      const more = await width(page);
      eq(more > first, true, 'wider at once');
      await act(page, 'narrower');
      eq(await width(page), first, 'and back');
      await page.eval(`(() => { const w = $('#docwidth'); w.value = 50; w.dispatchEvent(new Event('input')); })()`);
      await sleep(120);
      eq(await width(page) > more, true, 'the slider');
      await page.eval(`(() => { const w = $('#docwidth'); w.value = 36.5; w.dispatchEvent(new Event('input')); })()`);
      await page.eval(`$('#textbigger').click()`);
      await sleep(120);
      eq(await width(page) > first, true, 'larger letters, as many on a line');
    },
    async 'width: where the window has no room for longer lines it says so, and Narrower then works at the first press'(env, page) {
      await size(page, 900);
      for (let i = 0; i < 12; i++) await act(page, 'wider');
      has(await said(page), 'as long as they can be here', 'said');
      const full = await width(page);
      await act(page, 'narrower');
      eq(await width(page) < full, true, 'narrower at once');
    },
  };
};
