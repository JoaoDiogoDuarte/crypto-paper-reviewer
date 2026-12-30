// What is put in at the cursor reaches the file: never inside the text a
// reference shows, and never half a command from the LaTeX box.
'use strict';
module.exports = ({ eq, has, sleep, onlyChange, untouched }) => ({
  async 'cursor: a click in the gap under a reference puts it beside, and what is inserted there is saved'(env, page) {
    env.write('main.tex', env.read('main.tex').replace('Other papers exist.', 'By Section~\\ref{sec:intro} other papers exist.'));
    await page.waitFor(`!!document.querySelector('#doc .para .chip.ref')`, 8000, 'the reference');
    const was = env.read('main.tex'), inside = `(() => { const n = getSelection().focusNode; return !!(n.nodeType === 1 ? n : n.parentElement).closest('.chip'); })()`;
    const b = JSON.parse(await page.eval(`(() => { const c = document.querySelector('#doc .para .chip.ref'); c.scrollIntoView({ block: 'center' }); const b = c.getBoundingClientRect(); return JSON.stringify([b.left, b.right, b.bottom]); })()`));
    for (let dy = 0; dy < 8; dy++) for (const x of [b[0] + 1, (b[0] + b[1]) / 2 + 1, b[1] - 1]) {
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y: b[2] + dy, button: 'left', clickCount: 1 });
      await sleep(20);
      if (await page.eval(`!getSelection().rangeCount || !document.activeElement.isContentEditable`)) { await page.key('Escape'); continue; }
      eq(await page.eval(inside), false, `not inside, ${dy} px under it`);
    }
    // put inside by any other way: the insertion goes beside it
    await page.eval(`(() => { const c = document.querySelector('#doc .para .chip.ref'); c.closest('[contenteditable=true]').focus(); let t = c; while (t.firstChild) t = t.lastChild; getSelection().collapse(t, t.nodeType === 3 ? t.data.length : 0); })()`);
    eq(await page.eval(inside), true, 'the cursor is inside for this test');
    await page.eval(`insertLatex('\\\\cref{}', 'x')`); await page.eval(`$('#drawer-src').value = '\\\\emph{new}'; $('#drawer-apply').click()`);
    await page.save();
    eq(env.read('main.tex'), was.replace('\\ref{sec:intro}', '\\ref{sec:intro}\\emph{new}'), 'in the file, after the reference');
  },
  async 'LaTeX box: a save with an unfinished command says so and writes nothing of it'(env, page) {
    await page.select('Other papers exist', 'end');
    await page.key('\\', { ctrl: true }); await page.waitFor(`!$('#drawer').hidden`);
    await page.typeKeys('\\textbf{very');
    await page.eval(`$('#drawer-src').value = '\\\\textbf{very'`);
    await page.key('s', { ctrl: true }); await sleep(500);
    untouched(env, 'main.tex');
    has(await page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.innerText).join('|')`), 'Not saved', 'it says so');
    eq(await page.eval(`!$('#drawer').hidden && $('#drawer-src').value`), '\\textbf{very', 'the box is still there');
    await page.eval(`$('#drawer-src').value = '\\\\textbf{very}'`);
    await page.save();
    onlyChange(env, 'main.tex', 'Other papers exist', 'Other papers exist\\textbf{very}');
  },
});
