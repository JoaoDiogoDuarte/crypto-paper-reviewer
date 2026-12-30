// Tests of the ways from the paper to the chat (static/features/chatadd.js):
// the bar at a selection, results by name with @, files, and the passages that
// go along.  The agent is the fake one (tests/fake_agent.js).
'use strict';
const path = require('path'), fs = require('fs');
const FAKE = [process.execPath, path.join(__dirname, '..', 'fake_agent.js')];
process.env.PE_CHAT_AGENTS = JSON.stringify({ claude: FAKE, agy: FAKE });

const PAPER = String.raw`\documentclass{article}
\usepackage{amsthm}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}[theorem]{Lemma}
\begin{document}
\section{Model}
Every query is fresh.

\begin{lemma}[Counter overlap]\label{lem:over}
The counters overlap with probability at most $\sigma^2/2^n$.
\end{lemma}
\begin{proof}
The ranges of two queries overlap rarely.

Summing over all blocks gives the bound.
\end{proof}

\begin{theorem}\label{thm:main}
The scheme is secure.
\end{theorem}
\begin{proof}
It follows from Lemma~\ref{lem:over}.
\end{proof}

\section{Discussion}
Nothing else is claimed.
\end{document}
`;

module.exports = ({ eq, has, hasNot, sleep }) => {
  async function start(env, page, on = true) {
    fs.writeFileSync(path.join(env.paper, 'main.tex'), PAPER);
    await env.stopServer(); await env.startServer();
    await page.send('Page.reload'); await sleep(300);
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined' && AUXVER > 0`);
    if (!on) return;
    await page.key('c', { alt: true });
    await page.waitFor(`!!document.querySelector('.chat-off .primary')`);
    await page.key('Enter');
    await page.waitFor(`!!document.querySelector('.chat-foot textarea') && document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
  }
  const field = '.chat-foot textarea';
  const idle = async (page) => { await page.waitFor(`CHAT.state === 'idle' && !!CHAT.id && !CHAT.busy`, 20000, 'the answer to end'); await sleep(100); };
  const chips = (page) => page.eval(`[...document.querySelectorAll('.chat-context .chat-chip')].map((c) => c.firstChild.textContent).join(' | ')`);
  const give = (page, how, files) => page.eval(`(() => { const dt = new DataTransfer(); for (const [n, b] of ${JSON.stringify(files)}) dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], n));
    const at = ${how === 'paste' ? `document.querySelector('${field}')` : `document.querySelector('.chat-log')`};
    if (${how === 'paste'}) at.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    else { at.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })); at.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); } })()`);
  const b64 = (s) => Buffer.from(s).toString('base64');
  const bar = `!document.querySelector('#selbar').hidden`;

  return {
    async 'chat: a selection shows a bar; Alt+A or its button adds the words, and the question is asked without the mouse'(env, page) {
      await start(env, page);
      await page.key('Escape');
      await page.select('ranges of two queries', 'start');
      eq(await page.eval(bar), false, 'no bar without a selection');
      for (let i = 0; i < 6; i++) await page.key('ArrowRight', { shift: true });
      await page.eval(`window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift' }))`);
      await page.waitFor(bar, 3000, 'the bar after a selection with the keys');
      const words = await page.eval(`getSelection().toString()`);
      await page.key('a', { alt: true });
      await page.waitFor(`CHAT.context.length === 1`);
      eq(await page.eval(bar), false, 'the bar has gone');
      eq(await chips(page), 'Lemma 1, proof', 'named after the proof it is in');
      eq(await page.eval(`CHAT.context[0].text`), words, 'the words');
      await page.type('SAY It is fine.'); await page.key('Enter');
      await idle(page);
      eq(await page.eval(`document.querySelector('.chat-quote').innerText.replace(/\\s+/g, ' ')`), 'Lemma 1, proof ' + words, 'the words stand under the question');
      // with the mouse
      await page.select('Nothing else');
      await page.eval(`document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))`);
      await page.waitFor(bar);
      await page.click('#selbar [data-act="chat-add"]');
      eq(await chips(page), '\u201cDiscussion\u201d', 'the button does the same');
      eq(fs.readFileSync(path.join(env.paper, 'main.tex'), 'utf8'), PAPER, 'the paper is as it was');
    },

    async 'chat: the bar comments on the selection, and typing puts it away'(env, page) {
      await start(env, page, false);
      await page.select('Every query');
      await page.eval(`document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))`);
      await page.waitFor(bar, 3000, 'the bar');
      await page.type('Each');
      eq(await page.eval(bar), false, 'typing replaces the words');
      has(await page.pageText(), 'Each is fresh', 'replaced');
      await page.select('fresh');
      await page.eval(`document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))`);
      await page.waitFor(bar);
      await page.click('#selbar [data-act="comment"]');
      await page.waitFor(`document.activeElement.dataset.k === 'write new' && !!document.activeElement.closest('#margin, #panel')`, 5000, 'a comment to write, beside the text or in the panel');
    },

    async 'chat: with the cursor in a lemma, Alt+A adds the whole lemma; with the chat off it waits until it is on'(env, page) {
      await start(env, page, false);
      await page.select('counters overlap', 'start');
      await page.key('a', { alt: true });
      await page.waitFor(`!!document.querySelector('.chat-off .primary')`);
      await page.click('.chat-off .primary');
      await page.waitFor(`!!document.querySelector('${field}')`);
      eq(await chips(page), 'Lemma 1', 'the lemma');
      has(await page.eval(`CHAT.context[0].text`), '\\end{lemma}', 'whole');
    },

    async 'chat: @ lists results and sections by name; the arrows and Enter choose, Esc closes only the list'(env, page) {
      await start(env, page);
      await page.click(field);
      await page.type('Compare @');
      eq(await page.eval(`[...document.querySelectorAll('.chat-pickname')].map((x) => x.textContent).join()`), 'Model,Lemma 1,Theorem 2,Discussion', 'in the order of the paper');
      await page.type('over');
      eq(await page.eval(`document.querySelector('.chat-pickbox').innerText.replace(/\\s+/g, ' ').trim()`), 'Lemma 1 Counter overlap', 'found by its title');
      await page.key('Enter');
      eq(await chips(page), 'Lemma 1', 'chosen');
      eq(await page.eval(`document.querySelector('${field}').value + '|' + (document.activeElement.tagName)`), 'Compare Lemma 1|TEXTAREA', 'the message goes on');
      await page.type(' with @'); await page.key('ArrowDown'); await page.key('ArrowDown'); await page.key('Tab');
      eq(await chips(page), 'Lemma 1 | Theorem 2', 'two results');
      await page.type(' and @');
      await page.key('Escape');
      eq(await page.eval(`!document.querySelector('.chat-pickbox') + ' ' + PANELS.shown + ' ' + document.querySelector('${field}').value`), 'true chat Compare Lemma 1 with Theorem 2 and @', 'only the list has closed');
      await page.key('Enter');
      await page.waitFor(`document.querySelectorAll('.chat-user').length === 1`, 5000, 'Enter sends then');
      await idle(page);
    },

    async 'chat: files dropped or pasted go with the message; the assistant can read them and they are never a proposed change'(env, page) {
      await start(env, page);
      await give(page, 'drop', [['notes.tex', b64('The bound of the old version.')], ['../../bad name?.txt', b64('second')]]);
      await page.waitFor(`CHAT.context.length === 2 && CHAT.context.every((c) => c.upload)`);
      eq(await chips(page), 'notes.tex | bad name_.txt', 'two chips');
      await give(page, 'paste', [['image.png', Buffer.from('89504e470d0a1a0a00', 'hex').toString('base64')]]);
      await page.waitFor(`CHAT.context.length === 3 && !!CHAT.context[2].upload`);
      has(await chips(page), 'Pasted picture.png', 'a pasted picture');
      const up = path.join(env.state, 'chat', 'uploads');
      eq(fs.readdirSync(up).length, 3, 'three wait');
      await page.click('.chat-context .chat-chip:nth-child(2) .chat-x');
      for (let i = 0; i < 40 && fs.readdirSync(up).length > 2; i++) await sleep(50);
      eq(fs.readdirSync(up).length, 2, 'the one taken out is deleted');
      await give(page, 'drop', [['program.bin', Buffer.from([1, 0, 2, 255]).toString('base64')]]);
      await page.waitFor(`document.querySelector('#toasts').textContent.includes('cannot read program.bin')`, 5000, 'said why not');
      eq(await page.eval(`CHAT.context.length`), 2, 'not added');
      await page.click(field);
      await page.type('CONTEXT\nREAD .attached/notes.tex'); await page.key('Enter');
      await idle(page);
      const said = await page.eval(`document.querySelector('.chat-items').textContent`);
      has(said, 'The author attached a file (text): `.attached/notes.tex`', 'named in the message'); has(said, 'The bound of the old version.', 'read');
      eq(await page.eval(`CHAT.changes.length + ' ' + CHAT.others.length`), '0 0', 'no change proposed');
      eq(fs.readdirSync(up).length, 0, 'none waits');
      eq(fs.readdirSync(env.paper).includes('notes.tex') || fs.existsSync(path.join(env.paper, '.attached')), false, 'nothing in the paper');
      // the next message still has the file in the copy
      await page.click(field); await page.type('READ .attached/notes.tex'); await page.key('Enter');
      await page.waitFor(`document.querySelectorAll('.chat-user').length === 2`); await idle(page);
      eq(await page.eval(`[...document.querySelectorAll('.chat-text')].pop().textContent.trim()`), 'The bound of the old version.', 'it stays for the chat');
    },

    async 'chat: the passages that go along are shown before sending, and each can be left out'(env, page) {
      await start(env, page);
      await page.select('It follows from', 'start');
      await page.key('a', { alt: true });
      await page.waitFor(`document.querySelector('.chat-with') && !document.querySelector('.chat-with').hidden`, 5000, 'what goes along');
      has(await page.eval(`document.querySelector('.chat-with').textContent`), 'passages of the paper', 'said');
      await page.click('.chat-with');
      const rows = await page.eval(`[...document.querySelectorAll('.chat-withrow span:first-of-type')].map((x) => x.textContent).join(' | ')`);
      has(rows, 'lem:over', 'the lemma that the proof uses');
      await page.eval(`[...document.querySelectorAll('.chat-withrow')].find((r) => r.textContent.includes('lem:over')).querySelector('input').focus()`);
      await page.key(' ');
      await page.key('Escape');
      eq(await page.eval(`document.activeElement === document.querySelector('${field}')`), true, 'back in the message');
      await page.type('CONTEXT'); await sleep(900); await page.key('Enter');
      await idle(page);
      const said = await page.eval(`document.querySelector('.chat-text').textContent`);
      hasNot(said, 'The counters overlap with probability', 'left out'); has(said, 'Discussion', 'the list of sections went');
      has(await page.eval(`document.querySelector('.chat-turn .chat-steps').textContent`), 'Sent with', 'the chat keeps what went');
      // words that point at nothing go alone
      await page.type('Thank you'); await sleep(900);
      eq(await page.eval(`document.querySelector('.chat-with').hidden`), true, 'nothing goes with a thank you');
    },
  };
};
