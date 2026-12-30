// Tests of what the assistant proposes (static/features/proposals.js): the
// words stand once, in the page, where the author can write in them; the card
// has the reason, the checks and the buttons.  The agent is the fake one.
'use strict';
const path = require('path'), fs = require('fs');
const { spawnSync } = require('child_process');
const FAKE = [process.execPath, path.join(__dirname, '..', 'fake_agent.js')];
process.env.PE_CHAT_AGENTS = JSON.stringify({ claude: FAKE, agy: FAKE });
const BUILDS = spawnSync('bwrap', ['--ro-bind', '/', '/', '--unshare-all', 'true']).status === 0 && spawnSync('latexmk', ['-v']).status === 0;

const PAPER = String.raw`\documentclass{article}
\usepackage{amsthm,amsmath}
\newtheorem{lemma}{Lemma}
\begin{document}
\section{Model}
Every query is fresh.
The adversary is efficient.

\begin{lemma}[Counter overlap]\label{lem:over}
The counters overlap with probability at most $\sigma^2/2^n$.
\end{lemma}
\begin{proof}
The ranges of two queries overlap rarely.
\end{proof}

We thank nobody.

\begin{itemize}
\item First point.
\item Second point.
\end{itemize}

\begin{align}
a &= b \\
c &= d
\end{align}

\begin{figure}
\centering
\fbox{box}
\caption{A small box.}
\end{figure}

The end.
\end{document}
`;

const ROWS = ['128 & 32 & 1184', '192 & 48 & 1216', '256 & 64 & 1632'];
const THANKS = 'We thank nobody.';
const TABLE = PAPER.replace('The end.\n', () => String.raw`\begin{table}
\centering
\caption{The sizes.}
\begin{tabular}{rrr}
Level & Key & Ciphertext \\
\hline
${ROWS.join(' \\\\\n')} \\
\end{tabular}
\end{table}

The end.
`);

module.exports = ({ eq, has, hasNot, sleep, mainSrc }) => {
  async function start(env, page, paper = PAPER) {
    fs.writeFileSync(path.join(env.paper, 'main.tex'), paper);
    await env.stopServer(); await env.startServer();
    await page.send('Page.reload'); await sleep(300);
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined' && AUXVER > 0`);
    await page.key('c', { alt: true });
    await page.waitFor(`!!document.querySelector('.chat-off .primary')`);
    await page.key('Enter');
    await page.waitFor(`!!document.querySelector('.chat-foot textarea') && document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
  }
  const free = async (page) => { await page.waitFor(`CHAT.state === 'idle' && !!CHAT.id && !CHAT.busy`, 20000, 'the answer to end'); await sleep(120); };
  async function say(page, ...lines) {
    await page.click('.chat-foot textarea');
    await page.type(lines.join('\n'));
    await page.key('Enter');
    await page.waitFor(`CHAT.state === 'running' || CHAT.items.size > 0`);
    await free(page);
  }
  const press = async (page, sel) => { await page.click(sel); await free(page); };
  const prop = (page, i = 0) => page.eval(`(document.querySelectorAll('#doc .prop')[${i}] || { innerText: '' }).innerText`);

  return {
    'proposals: the words stand once, in the page; the card has no copy; the paper is untouched': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /query is fresh/query is new and fresh/', 'SAY - main.tex:6: *new* says that none repeats.');
      eq(await prop(page), 'Every query is new and fresh.', 'in the page');
      eq(await page.eval(`document.querySelector('.prop-ins').innerText.trim()`), 'new and', 'marked');
      eq(await page.eval(`[...document.querySelectorAll('#doc .para')].filter((p) => p.getClientRects().length && p.innerText.includes('Every query')).length`), 1, 'once');
      const card = await page.eval(`document.querySelector('.chat-change').innerText`);
      has(card, 'Suggestion'); has(card, '1 of 1'); has(card, 'new says that none repeats.', 'the reason'); has(card, 'Changes only line 6'); hasNot(card, 'Every query', 'not twice');
      eq(await page.eval(`editedFiles().length + ' ' + HISTORY.undo.length`), '0 0', 'no edit');
      await page.save(); eq(env.read('main.tex'), PAPER, 'the file');
      eq(await prop(page), 'Every query is new and fresh.', 'still on offer after a save');
      await page.key('c', { alt: true });
      await page.waitFor(`!document.querySelector('#doc .prop')`);
      await page.waitFor(`[...document.querySelectorAll('#doc .para')].some((p) => p.textContent.includes('Every query') && p.getClientRects().length > 0)`, 6000, 'the paper as it is without the panel');
      await page.key('c', { alt: true });
      await page.waitFor(`!!document.querySelector('#doc .prop')`);
    },

    ...Object.fromEntries([
      ['takes the paragraph before a list too', 'REPLACE main.tex /thank nobody/thank everybody/', (p) => p.replace('thank nobody', 'thank everybody'), 'accepted'],
      ['leaves a lemma, and says that something is left', 'REPLACE main.tex /probability at most/probability below/', (p) => p, '1 accepted, 1 left']].map(([what, second, then, said]) =>
      ['proposals: Accept every suggestion that changes prose only ' + what, async (env, page) => {
        const paper = PAPER.replace('We thank nobody.\n\n\\begin{itemize}', () => 'We thank nobody.\n\\begin{itemize}');
        await start(env, page, paper);
        await say(page, 'REPLACE main.tex /query is fresh/query is new/', second);
        await page.key('x', { alt: true }); await page.waitFor(`!$('#palette').hidden`); await page.type('prose only'); await sleep(300); await page.key('Enter'); await sleep(200); await free(page);
        eq(await mainSrc(page), then(paper.replace('query is fresh', 'query is new')), 'the paper');
        has(await page.eval(`$('#toasts').innerText`), said, 'what is said');
      }])),

    'proposals: written in before it is accepted, in the page; its own undo; accept is one step': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /query is fresh/query is new/');
      await page.click('.chat-edit');
      await page.type(' And random.');
      eq(await prop(page), 'Every query is freshnew. And random.', 'typed in the page');
      eq(await mainSrc(page), PAPER, 'not in the paper');
      has(await page.eval(`document.querySelector('.chat-checks').innerText`), 'With your words', 'the checks say so');
      await page.key('z', { ctrl: true });
      hasNot(await prop(page), 'random', 'Ctrl+Z in the proposal');
      eq(await mainSrc(page), PAPER, 'and nothing else');
      await page.key('Z', { ctrl: true, shift: true });
      has(await prop(page), 'And random', 'again');
      await page.key('Enter', { ctrl: true });
      await free(page);
      const want = PAPER.replace('query is fresh.', 'query is new. And random.');
      eq(await mainSrc(page), want, 'accepted with the words of the author');
      eq(env.read('main.tex'), PAPER, 'the file');
      await page.key('z', { ctrl: true });
      eq(await mainSrc(page), PAPER, 'one step back');
      await page.key('Z', { ctrl: true, shift: true });
      await page.save();
      eq(env.read('main.tex'), want, 'saved');
      eq(await page.eval(`CHAT.changes.length`), 0, 'settled');
    },

    'proposals: twenty thousand new lines are shown and accepted, once also when Accept all is pressed twice': async (env, page) => {
      await start(env, page);
      await say(page, 'MANY main.tex 20000');
      await page.waitFor(`!!document.querySelector('.chat-change')`, 20000, 'the card');
      has(await page.eval(`(document.querySelector('.chat-change') || {}).innerText || ''`), 'Accept', 'the card');
      await press(page, '.chat-yes');
      has(await mainSrc(page), 'New line 19999.\n', 'accepted');
      await say(page, 'REPLACE main.tex /query is fresh/query is new/', 'REPLACE main.tex /thank nobody/thank everybody/');
      await page.waitFor(`!CHAT.busy && !!document.querySelector('.chat-yes-all')`, 20000, 'Accept all');
      const said = await page.eval(`(async () => { const b = document.querySelector('.chat-yes-all'), seen = []; const o = new MutationObserver(() => seen.push(document.body.innerText.match(/\\d+ suggestions? accepted/g))); o.observe(document.body, { subtree: true, childList: true, characterData: true }); b.click(); while (CHAT.busy) await new Promise((r) => setTimeout(r, 5)); b.click(); await new Promise((r) => setTimeout(r, 400)); o.disconnect(); return seen.flat().filter(Boolean).join(); })()`);
      hasNot(said, '0 suggestions', 'the second press says nothing');
      has(await mainSrc(page), 'query is new', 'accepted');
    },

    'proposals: hundreds of small changes come in a few seconds': async (env, page) => {
      const N = 400, paras = Array.from({ length: N * 2 }, (_, i) => `Paragraph ${i} says that ${i % 2 ? 'alpha' : 'gamma'} number ${i * 7} is here.`);
      await start(env, page, '\\documentclass{article}\n\\begin{document}\n' + paras.join('\n\n') + '\n\\end{document}\n');
      const t = Date.now();
      await say(page, 'REPLACE main.tex /alpha/beta/');
      await page.waitFor(`CHAT.changes.length > 0 && document.querySelectorAll('#doc .prop').length > 0`, 60000, 'the suggestions');
      eq(await page.eval('CHAT.changes.length'), N, 'each for itself');
      const ms = Date.now() - t;
      eq(ms < 15000 ? 'soon' : ms + ' ms', 'soon', 'shown');
    },

    'proposals: the rest of the block is the paper, and can be written in': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /adversary is efficient/adversary runs in polynomial time/');
      const at = await page.eval(`(() => { const w = document.createTreeWalker($('.prop-text'), 4); let n; while ((n = w.nextNode()) && !n.data.includes('fresh')); const r = document.createRange(); r.setStart(n, n.data.indexOf('fresh')); r.setEnd(n, n.data.indexOf('fresh') + 1); const b = r.getBoundingClientRect(); return [b.left, b.top + b.height / 2]; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at[0] + 1, y: at[1], button: 'left', clickCount: 1 });
      await sleep(80);
      eq(await page.eval(`document.querySelectorAll('#doc .prop').length`), 0, 'the block as it is');
      await page.type('very ');
      eq(await mainSrc(page), PAPER.replace('is fresh', 'is very fresh'), 'typed at the place clicked');
      await page.click('.chat-foot textarea');
      await page.waitFor(`!!document.querySelector('#doc .prop')`);
      has(await prop(page), 'polynomial', 'the proposal is back');
      await press(page, '.chat-yes');
      eq(await mainSrc(page), PAPER.replace('is fresh', 'is very fresh').replace('adversary is efficient', 'adversary runs in polynomial time'), 'both');
    },

    'proposals: the abstract and a paragraph that leads into a list are accepted with the other prose': async (env, page) => {
      const paper = PAPER.replace('\\section{Model}', () => '\\begin{abstract}\nWe prove a bound.\n\\end{abstract}\n\\section{Model}').replace('We thank nobody.\n\n', 'We thank nobody.\n');
      await start(env, page, paper);
      await say(page, 'REPLACE main.tex /a bound/a tight bound/', 'REPLACE main.tex /thank nobody/thank everybody/');
      eq(await page.eval(`document.querySelector('.chat-yes-all').innerText`), 'Accept all', 'both are prose');
      await press(page, '.chat-yes-all');
      eq(await mainSrc(page), paper.replace('a bound', 'a tight bound').replace('thank nobody', 'thank everybody'), 'both in');
    },

    'proposals: next, previous, and only prose is accepted together': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /is fresh/is new/', 'REPLACE main.tex /overlap rarely/seldom overlap/', 'REPLACE main.tex /thank nobody/thank everybody/', 'REPLACE main.tex /The end./The very end./');
      const n = () => page.eval(`document.querySelector('.chat-count').innerText + ' ' + document.querySelector('.prop.cur').innerText`);
      has(await n(), '1 of 4');
      await page.key('PageDown', { alt: true });
      has(await n(), '2 of 4 '); has(await n(), 'seldom', 'the next one is marked');
      await page.key('PageUp', { alt: true }); await page.key('PageUp', { alt: true });
      has(await n(), '4 of 4 The very end.', 'round');
      eq(await page.eval(`(() => { const r = document.querySelector('.prop.cur').getBoundingClientRect(); return r.top > chromeBottom() && r.bottom < innerHeight; })()`), true, 'in view');
      eq(await page.eval(`document.querySelector('.chat-yes-all').innerText`), 'Accept 1, 3 and 4', 'not the proof');
      await press(page, '.chat-yes-all');
      const want = PAPER.replace('is fresh', 'is new').replace('thank nobody', 'thank everybody').replace('The end.', 'The very end.');
      eq(await mainSrc(page), want, 'three');
      has(await n(), '1 of 1', 'the proof is left');
      await page.key('r');
      await free(page);
      eq(await page.eval(`CHAT.changes.length`), 0, 'R rejects');
      await page.key('z', { ctrl: true }); await free(page);
      eq(await page.eval(`CHAT.changes.length`), 1, 'the rejected one is back');
      eq(await mainSrc(page), want, 'the paper as it was');
      await page.key('z', { ctrl: true }); await free(page);
      eq(await mainSrc(page), PAPER, 'one step back');
    },

    'proposals: a new paragraph, an item, a caption, a title and a formula are shown in the page': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /{Model}/{The model}/', 'REPLACE main.tex ~\\item Second~\\item Between.\\n\\item Second~', 'REPLACE main.tex /small box/large box/', 'REPLACE main.tex /c &= d/c &= e/', 'REPLACE main.tex /The end./The end.\\n\\nOr not./');
      eq(await page.eval(`CHAT.changes.length + ' ' + document.querySelectorAll('#doc .prop').length`), '5 5', 'all of them');
      eq(await page.eval(`[...document.querySelectorAll('#doc .prop')].every((p) => p.getClientRects().length > 0)`), true, 'seen');
      eq(await page.eval(`[...document.querySelectorAll('#doc .prop')].map((p) => p.isContentEditable).join()`), 'true,true,false,true,true', 'a formula of several lines is written in as LaTeX');
      eq(await mainSrc(page), PAPER, 'the paper as it was');
      const ids = await page.eval(`CHAT.changes.length`);
      for (let i = 0; i < ids; i++) await press(page, '.chat-yes');
      const want = PAPER.replace('{Model}', '{The model}').replace('\\item Second', '\\item Between.\n\\item Second').replace('small box', 'large box').replace('c &= d', 'c &= e').replace('The end.', 'The end.\n\nOr not.');
      eq(await mainSrc(page), want, 'accepted one by one');
      await page.save();
      eq(env.read('main.tex'), want, 'saved');
    },

    'proposals: what the page cannot show is LaTeX in the card, and is edited there': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /amsthm,amsmath/amsthm,amsmath,amssymb/');
      eq(await page.eval(`document.querySelectorAll('#doc .prop').length`), 0, 'not in the page');
      has(await page.eval(`document.querySelector('.chat-change .chg-raw').innerText`), 'amssymb', 'as LaTeX');
      await page.click('.chat-edit');
      eq(await page.eval(`document.activeElement.className`), 'chat-write', 'the field');
      await page.eval(`(() => { const t = document.activeElement; t.setSelectionRange(0, t.value.length); })()`);
      await page.type('\\usepackage{amsthm,amsmath,bm');
      await page.key('Enter', { ctrl: true }); await sleep(80);
      eq(await mainSrc(page), PAPER, 'a brace without its partner is refused');
      await page.type('}\n');
      await page.key('Enter', { ctrl: true });
      await free(page);
      eq(await mainSrc(page), PAPER.replace('amsthm,amsmath', 'amsthm,amsmath,bm'), 'as written');
    },

    'proposals: the copy is built, and the card says how that went': async (env, page) => {
      if (!BUILDS) return;
      const checks = async (what) => { await page.waitFor(`!document.querySelector('.chat-check.wait') && !!document.querySelector('.chat-check')`, 60000, 'the build'); return page.eval(`document.querySelector('.chat-checks').innerText`); };
      await start(env, page);
      await say(page, 'REPLACE main.tex /is fresh/is new/');
      has(await checks(), 'Builds; no new ??');
      has(await checks(), '1 page');
      await press(page, '.chat-no');
      await say(page, 'REPLACE main.tex /is fresh/is new by~\\ref{lem:none}/');
      has(await checks(), 'Builds, with a new ??: lem:none');
      await press(page, '.chat-no');
      await say(page, 'REPLACE main.tex /is fresh/is \\nosuch new/');
      has(await checks(), 'Does not build: Undefined control sequence');
      eq(env.read('main.tex'), PAPER, 'the file');
    },

    'proposals: rows put in another order are one proposal, and accepting it doubles none': async (env, page) => {
      await start(env, page, TABLE);
      await say(page, `REPLACE main.tex ~${ROWS[0]}~first~`, `REPLACE main.tex ~${ROWS[2]}~${ROWS[0]}~`, `REPLACE main.tex ~first~${ROWS[2]}~`);
      eq(await page.eval(`CHAT.changes.length`), 1, 'one proposal');
      const card = await page.eval(`document.querySelector('.chat-change').innerText.replace(/\\s+/g, ' ')`);
      has(card, 'The same rows in another order: 256, 192, 128', 'in words'); has(card, 'Table 1', 'named'); hasNot(card, '&', 'no LaTeX');
      await page.eval(`window.scrollTo(0, 0)`);
      await page.key('PageDown', { alt: true });
eq(await page.eval(`(() => { const r = document.querySelector('#doc .prop-at').getBoundingClientRect(); return document.querySelector('#doc .prop-at').innerText.includes('The sizes.') && r.top >= chromeBottom() && r.bottom <= innerHeight; })()`), true, 'the table is in view and marked');
      await press(page, '.chat-yes');
      await page.save();
      eq(env.read('main.tex'), TABLE.replace(ROWS[0], 'first').replace(ROWS[2], ROWS[0]).replace('first', ROWS[2]), 'saved: each row once');
    },

    'proposals: a paragraph moved far is accepted, rejected and undone whole': async (env, page) => {
      await start(env, page);
      const want = PAPER.replace(THANKS, '').replace('The end.', 'The end.\n\n' + THANKS);
      await say(page, `REPLACE main.tex ~${THANKS}~~`, `REPLACE main.tex ~The end.~The end.\\n\\n${THANKS}~`);
      eq(await page.eval(`CHAT.changes.length`), 2, 'taken out here, put in there');
      has(await page.eval(`document.querySelector('.chat-change').innerText`), 'Belongs with suggestion 2: accepted or rejected together', 'said on the card');
      await press(page, '.chat-yes');
      eq(await mainSrc(page), want, 'both');
      eq(await page.eval(`CHAT.changes.length`), 0, 'both decided');
      await page.key('z', { ctrl: true }); await free(page);
      eq(await mainSrc(page), PAPER, 'one step back');
      eq(await page.eval(`CHAT.changes.length`), 2, 'both on offer again');
      await press(page, '.chat-no');
      eq(await page.eval(`CHAT.changes.length`), 0, 'rejected whole');
    },

    'proposals: one half of a move that clashes with the paper keeps the other out': async (env, page) => {
      await start(env, page);
      await say(page, `REPLACE main.tex ~${THANKS}~~`, `REPLACE main.tex ~The end.~The end.\\n\\n${THANKS}~`);
      await page.eval(`(() => { const t = FILES['main.tex'].text, a = t.indexOf('thank'); applyEdits([{ file: 'main.tex', from: a, to: a + 5, text: 'really thank' }]); })()`);
      await sleep(200);
      await page.key('PageDown', { alt: true });       // (the half that would fit by itself)
      has(await page.eval(`document.querySelector('.chat-count').innerText`), '2 of 2');
      await press(page, '.chat-yes');
      eq(await mainSrc(page), PAPER.replace('We thank', 'We really thank'), 'nothing went in');
      eq(await page.eval(`CHAT.changes.length`), 2, 'both still on offer');
    },

    'proposals: Ctrl+Z brings an accepted and a rejected proposal back, with the words of the author': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /query is fresh/query is new/', 'REPLACE main.tex /thank nobody/thank everybody/');
      await page.click('.chat-edit'); await page.type(' Indeed.');
      await page.key('Enter', { ctrl: true }); await free(page);
      const mine = await mainSrc(page);
      has(mine, 'new. Indeed.');
      await page.key('z', { ctrl: true }); await free(page);
      eq(await mainSrc(page), PAPER, 'the words are back');
      eq(await page.eval(`CHAT.changes.length`), 2, 'on offer again');
      has(await prop(page), 'new. Indeed.', 'in the words of the author');
      await page.key('Z', { ctrl: true, shift: true }); await free(page);
      eq(await mainSrc(page), mine, 'again');
      eq(await page.eval(`CHAT.changes.length`), 1, 'and decided again');
      await press(page, '.chat-no');
      eq(await page.eval(`CHAT.changes.length`), 0, 'rejected');
      await page.key('z', { ctrl: true }); await free(page);
      eq(await page.eval(`CHAT.changes.map((c) => c.new).join()`), 'We thank everybody.\n', 'the rejected one is back');
      eq(await mainSrc(page), mine, 'no edit of the paper taken back');
      await page.key('Z', { ctrl: true, shift: true }); await free(page);
      eq(await page.eval(`CHAT.changes.length`), 0, 'rejected again');
      await say(page, 'CONTEXT');
      has(await page.eval(`document.querySelector('.chat-items').innerText`), 'the author rejected these changes', 'the assistant is told');
      await say(page, 'CONTEXT');
      eq(await page.eval(`[...CHAT.items.values()].pop().text.includes('the author rejected')`), false, 'once');
    },

    'proposals: Ctrl+End stays in the proposal': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /thank nobody/thank everybody/');
      await page.click('.chat-edit');
      await page.key('Home', { ctrl: true }); await page.type('Now ');
      await page.key('End', { ctrl: true }); await page.type(' Truly.');
      eq(await prop(page), 'Now We thank nobodyeverybody. Truly.', 'both in the proposal');
      eq(await mainSrc(page), PAPER, 'nothing in the paper');
    },

    'proposals: numbered by their place in the paper, not by the name of the file': async (env, page) => {
      fs.writeFileSync(path.join(env.paper, 'a-last.tex'), 'The appendix speaks.\n');
      await start(env, page, PAPER.replace('The end.', 'The end.\n\n\\input{a-last}'));
      await say(page, 'REPLACE a-last.tex /speaks/is short/', 'REPLACE main.tex /thank nobody/thank everybody/', 'REPLACE main.tex /amsthm,amsmath/amsthm,amsmath,bm/');
      eq(await page.eval(`CHAT.changes.map((c) => c.file + ':' + c.line).join()`), 'main.tex:2,main.tex:16,a-last.tex:1', 'preamble, text, appendix');
    },

    'proposals: after an answer the card shows what is new, and says so': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /is fresh/is new/', 'REPLACE main.tex /The end./The very end./');
      eq(await page.eval(`document.querySelectorAll('.chat-new').length`), 0, 'all are new: nothing to tell apart');
      await say(page, 'REPLACE main.tex /thank nobody/thank everybody/');
      has(await page.eval(`document.querySelector('.chat-card').innerText.replace(/\\s+/g, ' ')`), 'Suggestion 2 of 3 New', 'the new one');
      await page.key('PageDown', { alt: true });
      eq(await page.eval(`document.querySelectorAll('.chat-new').length`), 0, 'an older one');
    },

    'proposals: a cell of a table is told with its row and column': async (env, page) => {
      await start(env, page, TABLE);
      await say(page, 'REPLACE main.tex /1216/1217/');
      has(await page.eval(`document.querySelector('.chat-cells').innerText.replace(/\\s+/g, ' ')`), '192, Ciphertext: 1216 \u2192 1217');
      await page.click('.chat-raw');
      has(await page.eval(`document.querySelector('.chat-diff').innerText`), '&', 'the LaTeX on request');
    },

    'chat: a command is told in words, a table that was sent by its caption, and no space stands before a new full stop': async (env, page) => {
      await start(env, page, TABLE);
      await page.click('.chat-foot textarea');
      await page.type('Look at @table'); await page.key('Enter');
      await page.type('\nRUN grep -rn "game" . | head\nREPLACE main.tex ~nobody.~nobody. Or do we?~\nREPLACE main.tex ~ is fresh~. It is fresh~');
      await page.key('Enter');
      await page.waitFor(`CHAT.state === 'running' || CHAT.items.size > 0`); await free(page);
      const log = await page.eval(`document.querySelector('.chat-items').innerText`);
      hasNot(log, '\\begin', 'no LaTeX of the table'); has(log, 'The sizes.', 'its caption');
      eq(await page.eval(`[...document.querySelectorAll('.chat-items .chat-tool[data-id]')].map((x) => x.textContent)[0]`), 'Looked through the files', 'the command in words');
      eq(await page.eval(`getComputedStyle([...document.querySelectorAll('#doc .prop-ins')].find((x) => x.textContent.startsWith('.'))).marginLeft`), '0px', 'no space');
    },
  };
};
