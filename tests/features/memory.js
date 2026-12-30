// The short leak check: what is opened and closed again leaves no elements and
// no listeners behind.  (The long one, an hour of mixed work, is run by hand.)
'use strict';
module.exports = ({ eq, sleep }) => {
  const count = async (page) => {
    for (let i = 0; i < 3; i++) { await page.send('HeapProfiler.collectGarbage'); await sleep(60); }
    const { metrics } = await page.send('Performance.getMetrics'), of = (name) => metrics.find((m) => m.name === name).value;
    return { nodes: of('Nodes'), listeners: of('JSEventListeners') };
  };
  const steady = async (page, what, js) => {
    const run = (n) => page.eval(`(async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < ${n}; i++) { ${js}; await wait(15); } await wait(150); })()`);
    await run(4); const a = await count(page); await run(12); const b = await count(page);
    // (one time more or less of the thing itself may still be held: a leak is held every time)
    const each = (k) => (b[k] - a[k]) / 12;
    eq(each('nodes') < 8 && each('listeners') < 1, true, `${what}: each time ${each('nodes').toFixed(1)} elements and ${each('listeners').toFixed(2)} listeners stay`);
  };
  return {
    async 'memory: panels, views and the drawer leave nothing behind when closed'(env, page) {
      await page.send('Performance.enable'); await page.send('HeapProfiler.enable');
      const panels = JSON.parse(await page.eval(`JSON.stringify([...document.querySelectorAll('[id^=panel-]')].map((e) => e.id.slice(6)))`));
      eq(panels.length > 6, true, 'the panels: ' + panels.join(' '));
      for (const p of panels) await steady(page, 'panel ' + p, `openPanel('${p}'); await wait(30); closePanel()`);
      await steady(page, 'the LaTeX view', `toggleSource(); await wait(30); toggleSource()`);
      await steady(page, 'the drawer', `insertLatex('\\\\cref{}', 'x'); await wait(20); closeDrawer(false)`);
      await steady(page, 'drawing again', `commit(); render()`);
      await steady(page, 'loading again', `await load(true)`);
    },
    async 'memory: the texts kept for the counts and the checks are few, however long the work'(env, page) {
      await page.eval(`(async () => { const t = paperTexts(), k = Object.keys(t)[0], long = 'Some words of a long paper. '.repeat(3000);
        for (let i = 0; i < 120; i++) { countNow({ ...t, [k]: t[k] + '\\n\\\\ifx a' + i + long }); scanOf(t[k] + i); } })()`);
      const size = await page.eval(`[...CLEANED].reduce((n, [k, [t]]) => n + k.length + t.length, 0)`);
      eq(size > 0 && size < 2.5e6, true, 'letters kept: ' + size);
      eq(await page.eval('cleanedSize'), size, 'counted rightly');
      eq(await page.eval('GUARD.scans.size <= 8 + 2 * Object.keys(FILES).length'), true, 'scans kept');
      await page.eval(`ACTION_DEFS.find((a) => a[0] === 'diff')[4]()`); await page.waitFor('DIFF.on', 8000, 'the changes view');
      await page.eval('leaveDiff()'); eq(await page.eval('DIFF.marks.length'), 0, 'the changes view keeps no blocks');
    },
    async 'memory: a page drawn anew after a build does not keep the one before'(env, page) {
      env.write('main.tex', env.read('main.tex').replace('\\begin{document}', '\\title{A title}\n\\begin{document}\n\\maketitle'));
      await page.waitFor(`!!document.querySelector('#doc h1.doctitle')`, 8000, 'the title');
      await page.eval(`window.oldBlocks = ORDER.filter((s) => s.el).map((s) => new WeakRef(s.el)); 0`);
      await page.eval(`for (const s of ORDER) if (s.el) s.el.append(document.createElement('i')); DOC.aux = { ...DOC.aux, again: 1 }; render()`);
      await page.send('HeapProfiler.enable');
      for (let i = 0; i < 6; i++) { await page.send('HeapProfiler.collectGarbage'); await sleep(80); }
      const [all, left] = JSON.parse(await page.eval(`JSON.stringify([oldBlocks.length, oldBlocks.filter((r) => r.deref() && !r.deref().isConnected).length])`));
      eq(all > 5 && left <= 2, true, `${left} of ${all} blocks of the page before are still held`);
    },
    async 'undo: a new section in a file of its own, undone: its file is gone, is not saved, and comes back with redo'(env, page) {
      const body = env.read('sections/body.tex'), main = env.read('main.tex');
      const files = () => page.eval(`Object.keys(FILES).sort().join()`), before = await files();
      await page.eval(`newSectionFile('', ORDER.find((s) => s.file === 'sections/body.tex' && s.kind === 'para'))`); await sleep(200);
      const after = await files(); eq(after === before, false, 'a new file');
      await page.key('Escape'); await page.eval(`ACTION_DEFS.find((a) => a[0] === 'undo')[4]()`); await sleep(200);
      eq(await files(), before, 'the file went with the undo');
      await page.eval(`ACTION_DEFS.find((a) => a[0] === 'redo')[4]()`); await sleep(200);
      eq(await files(), after, 'redo brings it back');
      await page.eval(`ACTION_DEFS.find((a) => a[0] === 'undo')[4]()`); await sleep(200);
      await page.select('Final words', 'start'); await page.typeKeys('My '); await page.save();
      eq(env.read('sections/body.tex'), body, 'the old file'); eq(env.read('main.tex'), main.replace('Final words', 'My Final words'), 'only what was typed');
      eq(require('fs').readdirSync(env.paper + '/sections').filter((f) => /new-section/.test(f)).join(), '', 'nothing of it on disk');
    },
    async 'commands: one that acts at the cursor says so when there is none, and one of the LaTeX view outside it'(env, page) {
      const got = JSON.parse(await page.eval(`(async () => { const bad = [], said = []; const was = toast; for (const [id, , scope] of ACTION_DEFS.slice()) { if (!AT_CURSOR.has(id) && (scope !== 'source' || id === 'src-delete')) continue;
        getSelection().removeAllRanges(); if (document.activeElement) document.activeElement.blur(); document.querySelectorAll('.toast').forEach((t) => t.remove());
        try { await ACTION_DEFS.find((a) => a[0] === id)[4](); } catch (e) { bad.push(id + ': ' + e.message); } said.push(/Click in the text|LaTeX view/.test(document.body.innerText) ? 1 : id); } return JSON.stringify([bad, said]); })()`));
      eq(got[0].join('; '), '', 'no errors'); eq(got[1].length > 20 && got[1].every((x) => x === 1), true, 'each says it: ' + got[1].filter((x) => x !== 1));
      await page.select('Other papers exist', 'start'); await page.eval(`ACTION_DEFS.find((a) => a[0] === 'lineend')[4]()`);
      eq(await page.eval('!!getSelection().focusNode && getSelection().focusOffset > 0'), true, 'with a cursor it works as before');
    },
  };
};
