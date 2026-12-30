// Two windows, two papers: the program has one paper open, so a window that
// still shows the one before writes nothing into the files of the new one.
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, sleep, untouched }) => ({
  async 'two papers: a window that shows the paper before never writes into the other one'(env, page) {
    const other = path.join(path.dirname(env.paper), 'radish-' + path.basename(env.paper));
    const text = '\\documentclass{article}\n\\title{Radish Proofs}\n\\begin{document}\n\\maketitle\n\\section{Radishes}\nRadishes are red.\n\\end{document}\n';
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'main.tex'), text);
    const open = (p, dir) => p.eval(`fetch('/api/open-project', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: ${JSON.stringify(JSON.stringify({ path: dir, main: 'main.tex' }))} }).then((r) => r.status)`);
    const theirs = () => fs.readFileSync(path.join(other, 'main.tex'), 'utf8');
    const second = await env.openPage({ cdp: page.cdp });
    await page.select('Other papers exist', 'end');
    await page.typeKeys(' indeed');
    eq(await open(second, other), 200, 'the other paper is open');
    // at once, before this window has heard of it
    await page.key('s', { ctrl: true });
    await page.waitFor(`/Another paper was opened/.test($('#banner').innerText)`, 8000, 'it says so');
    eq(theirs(), text, 'the other paper is as it was');
    untouched(env, 'main.tex');
    // later, whatever is tried
    await page.eval(`lastTyping = 0; RESUME.lastInput = 0`);
    await sleep(5000);
    has(await page.eval(`$('#doc').innerText`), 'Other papers exist indeed', 'still its own text');
    eq(await page.eval(`/Radish/.test($('#doc').innerText)`), false, 'nothing of the other paper');
    eq(await page.eval(`fetch('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ name: 'sections/new.tex', base: null, text: 'x', create: true }) }).then((r) => r.status)`), 410, 'a new file is refused');
    eq(fs.readdirSync(other).includes('sections'), false, 'no file of this paper in the folder of the other');
    // and back: the edit is still there and is saved in its own paper
    await page.eval(`[...document.querySelectorAll('#banner button')].find((b) => b.textContent === 'Open this paper again').click()`);
    await page.waitFor(`$('#banner').hidden`, 8000, 'the strip has gone');
    await page.save();
    has(env.read('main.tex'), 'Other papers exist indeed', 'saved in its own file');
    eq(theirs(), text, 'the other paper is still as it was');
  },
});
