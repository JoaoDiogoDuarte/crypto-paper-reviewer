// What a person sees: every menu and panel, alone and together, at several
// window sizes.  No control may be covered by something else, cut off, or
// outside the window.  A new panel or menu is found by itself.
'use strict';
// run in the page: the controls inside `root` that cannot be seen or clicked
const PROBE = `((root) => {
  const out = [], R = document.querySelector(root);
  if (!R) return [root + ' is missing'];
  for (const d of R.querySelectorAll('details')) d.open = true;
  for (const e of R.querySelectorAll('button, select, input, textarea, a[href]')) {
    if (!e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') continue;
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(), name = (e.id || e.getAttribute('aria-label') || e.textContent || e.title || e.tagName).trim().slice(0, 40);
    if (r.width < 2) continue;
    if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) { out.push(name + ' is outside the window'); continue; }
    for (const x of [.1, .5, .9]) {
      const t = document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2), label = t && t.closest('label');
      if (t && !e.contains(t) && !t.contains(e) && !(label && label.contains(e))) { out.push(name + ' is covered by ' + (t.id || t.className || t.tagName)); break; }
      if (t && t !== e && t.contains(e)) { out.push(name + ' is cut off in ' + (t.id || t.className || t.tagName)); break; }
    }
    if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 2) out.push(name + ' has its words cut off');
  }
  return out;
})`;
module.exports = ({ eq, sleep }) => {
  const tests = {};
  for (const [w, h] of [[1400, 900], [900, 700], [700, 450]]) {
    tests[`layout: nothing covers or cuts off a menu, a panel or the header (${w} by ${h})`] = async (env, page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(150);
      const bad = [];
      const look = async (root, what) => { for (const x of await page.eval(`${PROBE}(${JSON.stringify(root)})`)) bad.push(`${what}: ${x}`); };
      for (const id of [null, ...await page.eval(`[...PANELS.all.keys()]`)]) {
        await page.eval(id ? `openPanel(${JSON.stringify(id)})` : 'closePanel()');
        await sleep(id ? 250 : 50);
        const beside = id ? `with the panel ${id}` : 'without a panel';
        if (id) await look('#panel', `panel ${id}`);
        await look('#bar', `header ${beside}`);
        await look('#sidebar', `left column ${beside}`);
        await look('#sub', `its foot ${beside}`);
        eq(await page.eval(`Math.round($('#chrome').getBoundingClientRect().right) >= document.documentElement.clientWidth - 1`), true, `the header is as wide as the window ${beside}`);
        const menus = await page.eval(`[...document.querySelectorAll('[data-pop]')].filter((b) => b.getClientRects().length && !b.closest('.popover')).map((b) => b.dataset.pop)`);
        for (const m of menus) {
          await page.eval(`closePopovers(); openPopover(document.getElementById(${JSON.stringify(m)}))`);
          await look('#' + m, `menu ${m} ${beside}`);
        }
        await page.eval('closePopovers()');
      }
      eq(bad.join('\n'), '', 'controls that cannot be seen');
    };
  }
  return tests;
};
module.exports.PROBE = PROBE;     // for the dialogs of the features
