// Tests of static/features/changed.js: what a suggestion of the assistant
// changes, on its card in Review, and the marks at its words in the paper.
'use strict';
const path = require('path');
const FAKE = [process.execPath, path.join(__dirname, '..', 'fake_agent.js')];
process.env.PE_CHAT_AGENTS = JSON.stringify({ claude: FAKE, agy: FAKE });   // never the real tools

module.exports = ({ eq, has, sleep }) => {
  const PAPER = `\\documentclass{article}
\\begin{document}
\\section{Start}
The harvest happens in autumn. We study $x^2 + y^2$ here.

Suppose it is not. Then we eat it.

\\begin{table}
\\caption{Costs.}
\\begin{tabular}{lr}
\\hline
Step & Time \\\\
\\hline
Plant & 10 \\\\
Water & 30 \\\\
\\end{tabular}
\\end{table}

The end.
\\end{document}
`;
  async function suggest(env, page, ...lines) {
    env.write('main.tex', PAPER);
    await page.waitFor(`ORDER.some((s) => s.src.includes('The harvest'))`, 9000, 'the paper');
    await page.key('c', { alt: true });
    await page.waitFor(`!!document.querySelector('.chat-off .primary')`);
    await page.key('Enter');
    await page.waitFor(`!!document.querySelector('.chat-foot textarea')`);
    await page.click('.chat-foot textarea');
    await page.type(lines.join('\n'));
    await page.key('Enter');
    await page.waitFor(`CHAT.state === 'idle' && !CHAT.busy && CHAT.changes.length === ${lines.length}`, 20000, 'the suggestions');
    await page.eval(`openPanel('review')`);
    await page.waitFor(`document.querySelectorAll('#panel-review .rv-proposal').length === ${lines.length}`, 5000, 'they are listed');
  }
  const pick = async (page, n) => { await page.click(`js:document.querySelectorAll('#panel-review .rv-proposal')[${n}]`); await sleep(120); };
  const words = (page) => page.eval(`[...(CSS.highlights.get('rv-ai') || [])].map((r) => r.toString().trim()).join('|')`);
  // what is under each frame of the layer
  const framed = (page) => page.eval(`[...document.querySelectorAll('.rv-marks > div:not([hidden])')].map((b) => {
    const q = b.getBoundingClientRect(), near = (e) => { const r = e.getBoundingClientRect(); return Math.abs(r.left - q.left - 0) < 8 && Math.abs(r.top - q.top) < 8 && Math.abs(r.width - q.width) < 12; };
    if (b.matches('.rv-in')) return 'in';
    const e = [...document.querySelectorAll('#doc td, #doc .chip.math')].find(near); return e ? e.dataset.src || e.textContent : '?'; }).join('|')`);
  const card = (page) => page.eval(`(() => { const c = document.querySelector('#panel-review .rv-proposal.co-card').cloneNode(true); c.querySelectorAll('annotation, .katex-mathml').forEach((e) => e.remove());
    return [...c.querySelectorAll('.chg-row')].map((r) => r.querySelector('.chg-k').textContent + ': ' + [...r.querySelectorAll('.d-del, .d-ins')].map((e) => (e.matches('.d-del') ? '-' : '+') + e.textContent.trim()).join(' ')).join('; ') || c.querySelector('.chat-cells').textContent; })()`);

  return {
    async 'changed: a formula inside the words of a chosen comment is framed too, until the panel closes'(env, page) {
      env.write('main.tex', PAPER);
      await page.waitFor(`ORDER.some((s) => s.src.includes('The harvest'))`, 9000, 'the paper');
      const block = 'The harvest happens in autumn. We study $x^2 + y^2$ here.', quote = 'study $x^2 + y^2$ here';
      env.write('comments.jsonl', JSON.stringify({ id: 'c1', t: '2026-12-01T10:00:00Z', by: 'Mina', do: 'comment', text: 'Why?', at: { file: 'main.tex', kind: 'para', quote, from: block.indexOf(quote), before: '', after: '', block } }) + '\n');
      await page.waitFor(`CO.threads.length === 1`, 9000, 'the comment');
      await page.eval(`openPanel('review')`);
      await page.waitFor(`!!document.querySelector('#panel-review [data-k="c1"]')`, 5000);
      eq(await framed(page), '', 'nothing before it is chosen');
      await page.click(`js:document.querySelector('#panel-review [data-k="c1"]')`); await sleep(150);
      eq(await framed(page), '$x^2 + y^2$', 'the formula');
      eq(await page.eval(`[...CSS.highlights.get('co-now')].length`), 1, 'the words as ever');
      await page.eval(`closePanel()`); await sleep(150);
      eq(await framed(page), '', 'closed');
      eq(env.read('main.tex'), PAPER, 'the file is as it was');
    },

    async 'changed: a suggestion chosen in Review has its words marked in the paper and its card says what goes and what comes; nothing of it gets into the text'(env, page) {
      await suggest(env, page, 'REPLACE main.tex /in autumn/in late autumn/', 'REPLACE main.tex /Suppose it is not./Assume that it is not./', 'REPLACE main.tex /Water & 30/Water & 35/');
      eq(await page.eval(`[...document.querySelectorAll('#panel-review .rv-proposal')].map((r) => r.textContent).some((t) => t.includes('does not show'))`), false);
      has(await page.eval(`$('#panel-review').innerText`), 'Suppose \u2192 Assume that', 'the list says it in short');
      const html = await page.eval(`$('#doc').innerHTML`);
      await pick(page, 0);
      eq(await card(page), 'Added: +late', 'one word comes in');
      eq(await framed(page), 'in', 'and its place is marked');
      await pick(page, 1);
      eq(await card(page), 'Before: -Suppose; After: +Assume that', 'before and after');
      eq(await words(page), 'Suppose', 'the words that go are marked');
      eq(await framed(page), '', 'and the last mark is gone');
      await page.key('ArrowDown'); await sleep(150);
      eq(await card(page), 'Water, Time: 30 \u2192 35', 'the cell');
      eq(await framed(page), '30', 'the cell itself is framed');
      eq(await words(page), '');
      eq(await page.eval(`$('#doc').innerHTML`) === html, true, 'the page itself is as it was');
      eq(await page.eval(`(() => { const r = document.createRange(); r.selectNodeContents($('#doc')); return /rv-(box|in|marks)/.test(new XMLSerializer().serializeToString(r.cloneContents())); })()`), false, 'and a copy of it has no mark');
      eq(await page.eval(`editedFiles().length`), 0, 'nothing is edited');
      await page.eval(`closePanel()`); await sleep(150);
      eq(await framed(page) + await words(page), '', 'closed: no marks');
      eq(env.read('main.tex'), PAPER, 'the file is as it was');
    },

    async 'changed: a new paragraph, a sentence that goes, a line of a game and the preamble: each is said as what it is, and a long one is folded'(env, page) {
      const long = 'Turnips grow slowly and nobody minds. '.repeat(30).trim();
      await suggest(env, page, 'REPLACE main.tex ~The end.~' + long + '\\n\\nThe end.~', 'REPLACE main.tex / Then we eat it.//', 'REPLACE main.tex ~\\documentclass{article}~\\documentclass[11pt]{article}~');
      const all = [];
      for (let k = 0; k < 3; k++) { await pick(page, k); all.push(await page.eval(`$('#panel-review .rv-proposal.co-card').innerText.replace(/\\s+/g, ' ')`)); if (await page.eval(`!!$('#panel-review .chg-more')`)) all.push('folded'); }
      const said = all.join('\n');
      has(said, 'Added Turnips grow', 'a new paragraph'); has(said, 'folded', 'the long one');
      has(said, 'Removed', 'a sentence that goes'); has(said, 'Then we eat it.');
      has(said, '[11pt]', 'the preamble as LaTeX'); has(said, 'The page does not show this LaTeX', 'which has no place in the page');
      // a line of a game, by the rows the page would show
      eq(await page.eval(`(() => { const g = (x) => '\\\\begin{algorithmic}\\n\\\\State $a$\\n\\\\State $x = ' + x + '$\\n\\\\end{algorithmic}', r = CHANGED.games(g(5), g(6));
        r.body.querySelectorAll('.katex-mathml').forEach((e) => e.remove()); return JSON.stringify(r.lines) + ' ' + [...r.body.querySelectorAll('.chg-row')].map((e) => e.textContent.replace(/\\s+/g, '')).join(' '); })()`), '[[0,2]] Beforex=5 Afterx=6', 'only the line');
    },

    async 'changed: a formula is framed and shown typeset before and after, and LaTeX is at hand; Accept puts it in and Ctrl+Z takes it back'(env, page) {
      await suggest(env, page, 'REPLACE main.tex ~x^2 + y^2~x^2 + y^3~');
      await pick(page, 0);
      eq(await framed(page), '$x^2 + y^2$', 'the formula');
      eq(await card(page), 'Before: -y2; After: +y3', 'the sign that changed');
      eq(await page.eval(`document.querySelectorAll('#panel-review .chg .katex').length`), 2, 'typeset');
      has(await page.eval(`$('#panel-review .chg-says').textContent`), 'Reject leaves the paper as it is', 'what the buttons do');
      await page.click(`js:$('#panel-review [data-k="raw"]')`); await sleep(150);
      has(await page.eval(`$('#panel-review .chat-diff.raw').textContent`), 'We study $x^2', 'the LaTeX');
      await page.click(`js:$('#panel-review [data-k="yes"]')`);
      await page.waitFor(`CHAT.changes.length === 0 && FILES['main.tex'].text !== undefined && ORDER.some((s) => segSource(s, []).includes('y^3'))`, 8000, 'accepted');
      await sleep(200);
      eq(await framed(page) + await words(page), '', 'no mark is left');
      eq(env.read('main.tex'), PAPER, 'the file is as it was');
      await page.eval(`document.activeElement.blur()`);
      await page.key('z', { ctrl: true });
      await page.waitFor(`ORDER.some((s) => segSource(s, []).includes('y^2')) && editedFiles().length === 0`, 6000, 'taken back');
    },
  };
};
