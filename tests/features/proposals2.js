// Tests of deciding on what the assistant suggests while one writes
// (static/features/proposals.js), of a Save that always says what it did, and
// of a server that answers when it trips.  The agent is the fake one.
'use strict';
const path = require('path'), fs = require('fs');
const FAKE = [process.execPath, path.join(__dirname, '..', 'fake_agent.js')];
process.env.PE_CHAT_AGENTS = JSON.stringify({ claude: FAKE, agy: FAKE });

const PAPER = String.raw`\documentclass{article}
\begin{document}
\section{Model}
Every query is fresh.

The adversary is efficient.

We thank nobody.

The end is near.

A last word.
\end{document}
`;
const FOUR = ['REPLACE main.tex /query is fresh/query is new/', 'REPLACE main.tex /is efficient/is very efficient/', 'REPLACE main.tex /thank nobody/thank everybody/', 'REPLACE main.tex /end is near/end is here/'];
const PARTS = PAPER.replace('We thank nobody.\n', '\\input{sections/body}\n');
const BODY = 'The scheme has three parts.\n\nIt is short and it is fast.\n\nNobody has broken it.\n';

module.exports = ({ eq, has, hasNot, sleep, mainSrc }) => {
  async function start(env, page, files = { 'main.tex': PAPER }) {
    for (const [n, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(env.paper, n)), { recursive: true }); fs.writeFileSync(path.join(env.paper, n), t); }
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
  const letters = async (page, text, gap = 25) => { for (const ch of text) { await page.key(ch); await sleep(gap); } };
  const waiting = (page) => page.eval('CHAT.changes.length');
  const toasts = (page) => page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.innerText).join(' | ')`);
  const told = (page) => page.eval(`[...document.querySelectorAll('.toast, #banner')].filter((t) => t.getClientRects().length).map((t) => t.innerText).join(' | ')`);

  return {
    'proposals: Ctrl+Enter leaves the cursor in the text: what is typed on goes there and decides nothing': async (env, page) => {
      await start(env, page);
      await say(page, ...FOUR);
      await page.click('.chat-edit');
      await letters(page, ' today');
      await page.key('Enter', { ctrl: true });
      await letters(page, ' and really rare area');
      await free(page);
      eq(await waiting(page), 3, 'the others wait');
      eq(await mainSrc(page), PAPER.replace('is fresh.', 'is new. today and really rare area'), 'the words');
      await page.save();
      eq(env.read('main.tex'), PAPER.replace('is fresh.', 'is new. today and really rare area'), 'the file');
    },
    'proposals: accepting the only suggestion with Ctrl+Enter swallows no letter': async (env, page) => {
      await start(env, page);
      await say(page, FOUR[0]);
      await page.click('.chat-edit');
      await letters(page, ' It');
      await page.key('Enter', { ctrl: true });
      await letters(page, ' is so', 5);
      await free(page);
      eq(await mainSrc(page), PAPER.replace('is fresh.', 'is new. It is so'), 'the words');
    },
    'proposals: after Accept with the mouse letters decide nothing, and the cursor is back in the text': async (env, page) => {
      await start(env, page);
      await say(page, ...FOUR);
      await page.click('.chat-edit');
      await letters(page, ' today');
      await page.click('.chat-yes'); await free(page);
      await letters(page, ' rare area');
      await free(page);
      eq(await waiting(page), 3, 'the others wait');
      eq(await mainSrc(page), PAPER.replace('is fresh.', 'is new. today rare area'), 'typed where the cursor was');
      // from the message box there is no place in the text: the letters say what to do
      await page.click('.chat-foot textarea');
      await page.click('.chat-yes'); await free(page);
      const n = await waiting(page), src = await mainSrc(page);
      eq(n, 2, 'one more');
      await letters(page, 'area'); await free(page);
      eq(await waiting(page), n, 'still nothing decided'); eq(await mainSrc(page), src, 'nor written');
      has(await toasts(page), 'Tab', 'said how');
    },
    'proposals: Reject with the mouse puts the cursor back in the text; Ctrl+Z after Ctrl+Enter puts it back in the suggestion': async (env, page) => {
      await start(env, page);
      await say(page, ...FOUR);
      await page.click('.chat-edit'); await page.click('.chat-no'); await free(page);
      await letters(page, ' rare'); await free(page);
      eq(await waiting(page), 3, 'one rejected');
      const src = PAPER.replace('is fresh.', 'is fresh. rare');
      eq(await mainSrc(page), src, 'typed where the words stood');
      await page.key('PageDown', { alt: true }); await page.key('PageUp', { alt: true });
      await page.key('e'); await letters(page, ' x');
      const key = await page.eval(`(() => { const b = document.activeElement.closest('.prop').cloneNode(true); b.querySelectorAll('.prop-del').forEach((n) => n.remove()); return b.textContent; })()`);
      await page.key('Enter', { ctrl: true }); await free(page);
      const after = await mainSrc(page);
      await page.key('z', { ctrl: true }); await free(page);
      eq(await mainSrc(page), src, 'taken back');
      await letters(page, 'yz');
      eq(await page.eval(`(() => { const b = document.activeElement.closest('.prop').cloneNode(true); b.querySelectorAll('.prop-del').forEach((n) => n.remove()); return b.textContent; })()`), key + 'yz', 'written on in the suggestion');
      eq(await waiting(page), 3, 'nothing decided');
      await page.key('z', { ctrl: true });
      await page.key('Enter', { ctrl: true }); await free(page);
      eq(await mainSrc(page), after, 'accepted again');
    },
    'proposals: A, E and R work on a card reached on purpose: with Tab, a click on it, Esc or the arrows': async (env, page) => {
      await start(env, page);
      await say(page, ...FOUR);
      await page.click('.chat-foot textarea'); await page.click('.chat-yes'); await free(page);
      await page.key('Tab'); await page.key('a'); await free(page);
      eq(await waiting(page), 2, 'Tab, then A'); 
      await page.key('r'); await free(page);
      eq(await waiting(page), 1, 'and on with R');
      await page.key('e'); await letters(page, ' x'); await page.key('Escape');
      await page.key('a'); await free(page);
      eq(await waiting(page), 0, 'Esc out of the text, then A');
      await page.key('z', { ctrl: true }); await free(page);
      eq(await waiting(page), 1, 'taken back');
      await page.click('.chat-foot textarea'); await page.click('.chat-count');
      await page.key('r'); await free(page);
      eq(await waiting(page), 0, 'a click on the card, then R');
    },

    'proposals: my words in a suggestion are kept when the next answer changes the same line': async (env, page) => {
      await start(env, page);
      await say(page, FOUR[0]);
      await page.click('.chat-edit'); await letters(page, ' With care.', 10); await sleep(200);
      await say(page, 'REPLACE main.tex /Every query/Each query/');
      const now = await page.eval(`document.querySelector('#doc .prop').closest('.prop-text').innerText`);
      has(now, 'With care.', 'mine'); has(now, 'Each', 'the answer');
      has(await page.eval(`document.querySelector('.chat-change').innerText`), 'Your words', 'said');
      await page.click('.chat-yes'); await free(page);
      eq(await mainSrc(page), PAPER.replace('Every query is fresh.', 'Each query is new. With care.'), 'accepted with both');
    },
    'proposals: my words that do not fit the next answer are shown, also after a reload, and can be put in': async (env, page) => {
      await start(env, page);
      await say(page, FOUR[0]);
      await page.click('.chat-edit');
      await page.key('Backspace'); for (let i = 0; i < 3; i++) await page.key('Backspace');
      await letters(page, 'mine.', 10); await sleep(200);
      await say(page, 'REPLACE main.tex /query is new/query is odd/');
      has(await page.eval(`document.querySelector('.chat-lost').innerText`), 'Every query is mine.', 'my words');
      await page.send('Page.reload'); await sleep(400);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined' && AUXVER > 0`);
      if (await page.eval(`PANELS.shown !== 'chat'`)) await page.key('c', { alt: true });
      await page.waitFor(`CHAT.changes && CHAT.changes.length === 1 && !!document.querySelector('.chat-lost')`, 15000);
      await page.click('.chat-lost [data-do="lost-use"]'); await sleep(200);
      eq(await page.eval(`!!document.querySelector('.chat-lost')`), false, 'gone from there');
      await page.click('.chat-yes'); await free(page);
      eq(await mainSrc(page), PAPER.replace('is fresh.', 'is mine.'), 'my words went in');
      eq(await page.eval(`!!document.querySelector('.chat-lost')`), false, 'nothing left over');
    },

    'proposals: my words stay to be read when the assistant takes its suggestion away': async (env, page) => {
      await start(env, page);
      await say(page, FOUR[0]);
      await page.click('.chat-edit'); await letters(page, ' Mine.', 10); await sleep(200);
      await say(page, 'REPLACE main.tex /query is new/query is fresh/');
      eq(await waiting(page), 0, 'no suggestion is left');
      has(await page.eval(`document.querySelector('.chat-lost').innerText`), 'Every query is new. Mine.', 'my words');
      eq(await page.eval(`!!document.querySelector('[data-do="lost-use"]')`), false, 'nowhere to put them');
      await page.click('[data-do="lost-drop"]');
      eq(await page.eval(`!!document.querySelector('.chat-lost')`), false, 'dropped');
      eq(await mainSrc(page), PAPER, 'the paper is untouched');
    },

    'save: a section whose file and \\input are gone from the disk: Ctrl+S says so, and it stays said': async (env, page) => {
      await start(env, page, { 'main.tex': PARTS, 'sections/body.tex': BODY });
      const f = path.join(env.paper, 'sections/body.tex');
      await page.select('The scheme has three', 'end'); await letters(page, ' Yes.');
      fs.writeFileSync(path.join(env.paper, 'main.tex'), PARTS.replace('\\input{sections/body}\n', '')); fs.unlinkSync(f);
      for (let i = 0; i < 3; i++) {
        await letters(page, ' Yes.');
        await page.key('s', { ctrl: true }); await sleep(2600);
        const t = await told(page);
        has(t, 'body.tex', 'press ' + i); if (fs.existsSync(f)) break;
      }
      const words = await page.eval(`Object.values(FILES).some((f) => f.text.includes('three Yes. Yes.'))`);
      eq(words, true, 'the words are there');
    },

    'server: a request it trips over is answered with a sentence, and the chat does not say that it is not running': async (env, page) => {
      await start(env, page);
      await say(page, FOUR[0]);
      // (a copy that its tool shut is opened again: tests/features/leftovers.js)
      const id = await page.eval('CHAT.id'), folder = path.join(env.state, 'chat', id);
      fs.chmodSync(folder, 0);
      try {
        const r = await page.eval(`fetch('/api/chat/send', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ chat: CHAT.id, agent: 'claude', text: 'SAY hello' }) }).then(async (r) => r.status + ' ' + (await r.json()).error, (e) => 'dropped ' + e.message)`);
        has(r, '500 '); has(r, 'Permission denied', 'the reason');
        await page.click('.chat-foot textarea'); await page.type('SAY hello'); await page.key('Enter'); await sleep(900);
        hasNot(await told(page), 'not running');
      } finally { fs.chmodSync(folder, 0o755); }
      const g = await page.eval(`fetch('/api/srcfile?name=a%00.tex').then(async (r) => r.status + ' ' + JSON.stringify(await r.json()), (e) => 'dropped ' + e.message)`);
      hasNot(g, 'dropped'); has(g, 'error');
    },

    'proposals: a file that got another name while a suggestion waited for it: the suggestion goes along': async (env, page) => {
      await start(env, page, { 'main.tex': PARTS, 'sections/body.tex': BODY });
      const ren = async () => {
        fs.renameSync(path.join(env.paper, 'sections/body.tex'), path.join(env.paper, 'sections/scheme.tex'));
        fs.writeFileSync(path.join(env.paper, 'main.tex'), PARTS.replace('sections/body', 'sections/scheme'));
        await page.waitFor(`!!FILES['sections/scheme.tex'] && !!FILES['sections/scheme.tex'].segs`, 15000, 'the new name');
      };
      await say(page, 'REPLACE sections/body.tex /three parts/four parts/', 'REPLACE sections/body.tex /broken it/broken it yet/');
      await ren(); await free(page);
      await page.click('.chat-foot textarea'); await page.click('.chat-yes'); await free(page);
      eq(await page.eval(`FILES['sections/scheme.tex'].text`), BODY.replace('three parts', 'four parts'), 'accepted under the new name');
      await say(page, 'SAY fine');
      hasNot(await page.eval(`document.querySelector('.chat-log').innerText`), 'edited since');
      eq(await waiting(page), 1, 'the other one is still offered');
      await page.click('.chat-yes'); await free(page);
      await page.save();
      eq(env.read('sections/scheme.tex'), BODY.replace('three parts', 'four parts').replace('broken it', 'broken it yet'), 'the file');
      eq(fs.existsSync(path.join(env.paper, 'sections/body.tex')), false, 'the old name does not come back');
    },
  };
};
