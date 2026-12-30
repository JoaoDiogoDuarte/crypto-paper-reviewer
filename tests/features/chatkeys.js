// Keys that arrive while a proposal is on its way (static/features/proposals.js).
// The order is forced: an answer of the server is held until the test lets it
// go, so these do not depend on how busy the machine is.  The agent is the fake one.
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

The other end.

The end.
\end{document}
`;

module.exports = ({ eq, sleep, mainSrc }) => {
  async function start(env, page) {
    fs.writeFileSync(path.join(env.paper, 'main.tex'), PAPER);
    await env.stopServer(); await env.startServer();
    await page.send('Page.reload'); await sleep(300);
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined' && AUXVER > 0`);
    await page.key('c', { alt: true });
    await page.waitFor(`!!document.querySelector('.chat-off .primary')`);
    await page.key('Enter');
    await page.waitFor(`!!document.querySelector('.chat-foot textarea') && document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
    // hold('/merge') keeps the answers to /api/chat/merge back until free('/merge')
    await page.eval(`(() => {
      const was = window.fetch, gates = {};
      window.held = (p) => !!(gates[p] && gates[p].n);
      window.hold = (p) => { const g = gates[p] = { n: 0 }; g.open = new Promise((r) => { g.go = r; }); };
      window.free = (p) => { gates[p].go(); delete gates[p]; };
      window.fetch = async (url, o) => {
        const r = await was(url, o), g = Object.entries(gates).find(([p]) => String(url).startsWith('/api/chat' + p));
        if (g) { g[1].n++; await g[1].open; }
        return r;
      };
    })()`);
  }
  const idle = async (page) => { await page.waitFor(`CHAT.state === 'idle' && !!CHAT.id && !CHAT.busy`, 20000, 'the answer to end'); await sleep(120); };
  async function say(page, ...lines) {
    await page.click('.chat-foot textarea');
    await page.type(lines.join('\n'));
    await page.key('Enter');
    await page.waitFor(`CHAT.state === 'running' || CHAT.items.size > 0`);
    await idle(page);
  }
  const held = (page, what) => page.waitFor(`held(${JSON.stringify(what)})`, 6000, what + ' to be asked');
  const release = async (page, what) => { await page.eval(`free(${JSON.stringify(what)})`); await sleep(120); };

  return {
    'chat keys: what is typed in the paper while a proposal is accepted stays, and the cursor with it': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /query is fresh/query is new/');
      // the line was edited since: the server has to merge
      await page.select('Every query', 'start'); await page.typeKeys('Now ');
      await page.eval(`hold('/merge'); hold('/settle')`);
      await page.click('.chat-yes');
      await held(page, '/merge');
      await page.select('The other', 'start'); await page.typeKeys('One ');
      await release(page, '/merge');
      await held(page, '/settle');
      await page.typeKeys('two ');
      await release(page, '/settle');
      await idle(page);
      await page.typeKeys('raa ');          // (r and a are keys of the card)
      const merged = (await mainSrc(page)).includes('query is new');
      const want = PAPER.replace('Every', 'Now Every').replace('The other', 'One two raa The other');
      eq(await mainSrc(page), merged ? want.replace('is fresh', 'is new') : want, 'every word');
      await page.save(); eq(env.read('main.tex'), await mainSrc(page), 'on disk');
    },

    'chat keys: accepted, and written on at another place before the server has answered': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /query is fresh/query is new/', 'REPLACE main.tex /thank nobody/thank everybody/');
      await page.eval(`hold('/settle')`);
      await page.click('.chat-yes');
      await held(page, '/settle');
      await page.select('The other', 'start'); await page.typeKeys('One ');
      await release(page, '/settle'); await idle(page);
      await page.typeKeys('raa ');
      eq(await mainSrc(page), PAPER.replace('is fresh', 'is new').replace('The other', 'One raa The other'), 'every word');
      eq(await page.eval(`CHAT.changes.length`), 1, 'the other proposal is not decided by a letter');
      // the same for a rejected one
      await page.eval(`hold('/settle')`);
      await page.click('.chat-no');
      await held(page, '/settle');
      await page.select('The end', 'start'); await page.typeKeys('So ');
      await release(page, '/settle'); await idle(page);
      await page.typeKeys('ends ');
      eq(await mainSrc(page), PAPER.replace('is fresh', 'is new').replace('The other', 'One raa The other').replace('The end', 'So ends The end'), 'and after Reject');
    },

    'chat keys: a message begun while a proposal is accepted is written on': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /query is fresh/query is new/', 'REPLACE main.tex /thank nobody/thank everybody/');
      await page.eval(`hold('/settle')`);
      await page.click('.chat-yes');
      await held(page, '/settle');
      await page.click('.chat-foot textarea'); await page.typeKeys('And ');
      await release(page, '/settle'); await idle(page);
      await page.typeKeys('are');
      eq(await page.eval(`document.querySelector('.chat-foot textarea').value + CHAT.changes.length`), 'And are1', 'the message, and nothing decided');
    },

    'chat keys: words written in a proposal while it is accepted go in with it': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /query is fresh/query is new/', 'REPLACE main.tex /thank nobody/thank everybody/');
      // the first has to be merged by the server, the second goes in from the page
      await page.select('The adversary', 'start'); await page.typeKeys('Now ');
      await page.select('Every query', 'start'); await page.typeKeys('So ');
      await page.eval(`document.activeElement.blur()`); await sleep(120);
      await page.eval(`hold('/merge'); void CHAT.accept(CHAT.changes.map((c) => c.id))`);
      await held(page, '/merge');
      await page.eval(`(() => { const p = [...document.querySelectorAll('#doc .prop')].find((x) => x.innerText.includes('everybody')); p.focus(); const s = getSelection(); s.selectAllChildren(p.querySelector('.prop-ins')); s.collapseToEnd(); })()`);
      await page.typeKeys(' here');
      await release(page, '/merge'); await idle(page);
      const src = await mainSrc(page);
      eq(src.includes('thank everybody here.'), true, 'the words of the author: ' + src);
    },

    'chat keys: a key right after the cursor went into a block under a proposal': async (env, page) => {
      await start(env, page);
      await say(page, 'REPLACE main.tex /query is fresh/query is new/');
      // the browser tells of the new selection later than the key arrives
      await page.eval(`window.late = (e) => e.stopImmediatePropagation(); window.addEventListener('selectionchange', late, true)`);
      await page.select('Every query', 'start');
      await page.typeKeys('But ');
      await page.eval(`window.removeEventListener('selectionchange', late, true)`);
      eq(await mainSrc(page), PAPER.replace('Every', 'But Every'), 'the word is there');
    },

    'chat keys: a message sent while the copy is built: the card has its check after the answer': async (env, page) => {
      await start(env, page);
      await page.eval(`(() => { const was = window.fetch; let n = 0; window.fetch = (url, o) => {
        if (!String(url).startsWith('/api/chat/check')) return was(url, o);
        if (n++) return Promise.resolve(new Response(JSON.stringify({ ok: true, pages: 1, before: 1 })));
        return new Promise((r) => { window.stopped = () => r(new Response(JSON.stringify({ ok: null, ended: true }))); });
      }; })()`);
      await say(page, 'REPLACE main.tex /query is fresh/query is new/');
      await page.click('.chat-foot textarea'); await page.type('LOOK main.tex'); await page.key('Enter');
      await page.waitFor(`CHAT.state === 'running'`);
      await page.eval(`stopped()`);
      await idle(page);
      await page.waitFor(`(document.querySelector('.chat-checks') || { innerText: '' }).innerText.includes('Builds')`, 6000, 'the check again');
    },

    'chat keys: a button of the card pressed while the check of the copy arrives': async (env, page) => {
      await start(env, page);
      await page.eval(`hold('/check')`);
      await say(page, 'REPLACE main.tex /query is fresh/query is new/');
      await held(page, '/check');
      const at = await page.eval(`(() => { const r = $('.chat-yes').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      const mouse = (type) => page.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
      await mouse('mousePressed');
      await release(page, '/check');
      await mouse('mouseReleased');
      await idle(page);
      eq(await mainSrc(page), PAPER.replace('is fresh', 'is new'), 'the click counts');
    },
  };
};
