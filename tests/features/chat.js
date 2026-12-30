// Tests of the chat (static/features/chat.js, features/chat.py) with a fake
// agent (tests/fake_agent.js), which does what the message says.
'use strict';
const path = require('path'), fs = require('fs'), os = require('os');
const { spawnSync } = require('child_process');
const FAKE = [process.execPath, path.join(__dirname, '..', 'fake_agent.js')];
process.env.PE_CHAT_AGENTS = JSON.stringify({ claude: FAKE, agy: FAKE });   // never the real tools: a call costs money
const BWRAP = spawnSync('bwrap', ['--ro-bind', '/', '/', '--unshare-all', 'true']).status === 0;

module.exports = ({ eq, has, hasNot, sleep, onlyChange, untouched, visible, mainSrc, MAIN, BODY, BIB }) => {
  async function turnOn(page) {
    await page.key('c', { alt: true });
    await page.waitFor(`!!document.querySelector('.chat-off .primary')`);
    await page.key('Enter');           // the button has the focus
    await page.waitFor(`!!document.querySelector('.chat-foot textarea') && document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
  }
  async function idle(page) { await page.waitFor(`CHAT.state === 'idle' && !!CHAT.id && !CHAT.busy`, 20000, 'the answer to end'); await sleep(150); }
  async function say(page, ...lines) {
    await page.click('.chat-foot textarea');
    await page.type(lines.join('\n'));
    await page.key('Enter');
    await page.waitFor(`CHAT.state === 'running' || CHAT.items.size > 0`);
    await idle(page);
  }
  async function openAgain(page) {
    await page.send('Page.reload'); await sleep(300);
    await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined'`);
    if (await page.eval(`PANELS.shown !== 'chat'`)) await page.key('c', { alt: true });
    await page.waitFor(`!!document.querySelector('.chat-foot textarea') && CHAT.state === 'idle' && !!document.querySelector('.chat-text')`);
  }
  const answer = (page) => page.eval(`[...document.querySelectorAll('.chat-text')].pop().innerText`);
  const cards = (page) => page.eval(`CHAT.changes.map((c) => c.file + ', line ' + c.line + ' ' + [...document.querySelectorAll('#doc .prop')].find((n) => n.dataset.key.startsWith(c.file + '\\0' + c.old)).innerText.trim()).join(' | ')`);
  const decide = async (page, sel) => { await page.click(sel); await page.waitFor('!CHAT.busy'); await sleep(60); };
  const option = (page, i, value) => page.eval(`(() => { const s = document.querySelectorAll('.chat-pick select')[${i}]; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change')); return s.value; })()`);

  return {
    async 'chat: an answer names statements as they are printed, not by label or file and line'(env, page) {
      await turnOn(page);
      await page.eval(`(() => { DOC.aux.labels['sec:body'] = { type: 'section', v: '2' }; DOC.aux.labels['thm:main'] = { type: 'theorem', v: '4.1' }; })()`);
      await say(page, 'SAY See thm:main and Theorem `thm:main`, \\cref{sec:body}, note:this, and sections/body.tex:5 too. $\\frac{a}$ is $\\bogus$.');
      const got = (await answer(page)).replace(/\u00a0/g, ' ');
      has(got, 'See Theorem 4.1 and Theorem 4.1, Section 2, note:this, and \u201cDetails\u201d too.', 'as printed');
      has(await page.eval(`[...document.querySelectorAll('.chat-text .chat-place')].pop().title`), 'line 5 of sections/body.tex', 'the place is in the tooltip');
      eq(await page.eval(`document.querySelectorAll('.chat-text .bad, .chat-text [style*="#cc0000"]').length`), 0, 'nothing red');
    },

    async 'chat: a long answer ends with its beginning in sight'(env, page) {
      await turnOn(page);
      await say(page, 'SAY First words.' + '\\n\\nA paragraph of the answer that goes on for a line or two, so that it fills the panel.'.repeat(30));
      const at = await page.eval(`(() => { const l = document.querySelector('.chat-log').getBoundingClientRect(), p = document.querySelector('.chat-text p').getBoundingClientRect(); return p.top >= l.top && p.bottom <= l.bottom; })()`);
      eq(at, true, 'the first line can be read');
      eq(await page.eval(`document.querySelector('.chat-down').hidden`), false, 'and a button goes to the end');
    },

    async 'chat: a message not sent yet is there after a reload, with what was added to it; a sent one is not'(env, page) {
      await turnOn(page);
      await page.select('brown fox'); await page.key('a', { alt: true });
      await page.click('.chat-foot textarea'); await page.type('Is this too long?');
      const again = async () => {
        await page.send('Page.reload'); await sleep(300);
        await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined'`);
        if (await page.eval(`PANELS.shown !== 'chat'`)) await page.key('c', { alt: true });
        await page.waitFor(`!!document.querySelector('.chat-foot textarea')`);
      };
      await again();
      eq(await page.eval(`document.querySelector('.chat-foot textarea').value + ' | ' + CHAT.context.map((c) => c.text).join()`), 'Is this too long? | brown fox', 'both kept');
      await page.click('.chat-foot textarea'); await page.key('Enter');
      await idle(page);
      await again();
      eq(await page.eval(`document.querySelector('.chat-foot textarea').value + CHAT.context.length`), '0', 'sent, so gone');
    },

    async 'chat: off until it is turned on for the paper, with a sentence on where the text goes'(env, page) {
      await page.key('c', { alt: true });
      await page.waitFor(`!!document.querySelector('.chat-off')`);
      const text = await page.eval(`document.querySelector('.chat-off').innerText`);
      has(text, 'goes to Anthropic (Claude) or Google (Antigravity)', 'where the text goes');
      const refused = await page.eval(`fetch('/api/chat/send', { method: 'POST', headers: { 'X-Token': TOKEN }, body: JSON.stringify({ agent: 'claude', text: 'x' }) }).then((r) => r.json()).then((d) => d.error)`);
      has(refused, 'off for this paper', 'the server refuses');
      eq(await page.eval(`fetch('/api/chat/send', { method: 'POST', body: '{}' }).then((r) => r.status)`), 403, 'no token');
      eq(fs.existsSync(path.join(env.state, 'chat')), false, 'nothing was copied');
      await page.key('Enter');
      await page.waitFor(`!!document.querySelector('.chat-foot textarea')`);
      eq(await page.eval(`document.activeElement === document.querySelector('.chat-foot textarea')`), true, 'ready to write');
      await page.key('Escape');
      eq(await page.eval(`$('#panel').hidden`), true, 'Esc closes');
      untouched(env, 'main.tex');
    },

    async 'chat: the answer is Markdown with formulas, never HTML; it is there after a reload, and the agent resumes'(env, page) {
      await turnOn(page);
      await say(page, 'SAY **Bold** and $x^2$ in main.tex:7\\n\\n- one\\n- two\\n\\n$$\\sum i$$\\n\\n<img src=x onerror=alert(1)> [bad](javascript:alert(1)) [there](file:///paper/main.tex#L7)');
      const look = () => page.eval(`(() => { const t = document.querySelector('.chat-text'); return [t.querySelectorAll('strong').length, t.querySelectorAll('li').length, t.querySelectorAll('.katex').length, t.querySelectorAll('img, a').length, t.innerText.includes('<img src=x')].join(); })()`);
      eq(await look(), '1,2,2,0,true', 'strong, items, formulas, no element from the text');
      eq(page.dialogs.length, 0, 'no script ran');
      eq(await page.eval(`[...document.querySelectorAll('.chat-text .chat-place')].map((b) => b.title).join()`), 'Go to line 7 of main.tex,Go to line 7 of main.tex', 'places');
      await page.click('.chat-text .chat-place');
      eq(await page.eval(`document.querySelector('#doc .seg.boxflash').innerText.includes('quick brown fox')`), true, 'the place opens');
      await page.send('Page.reload');
      await sleep(300);
      await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined' && AUXVER > 0`);
      await page.key('c', { alt: true });
      await page.waitFor(`!!document.querySelector('.chat-text')`);
      eq(await look(), '1,2,2,0,true', 'the same after a reload');
      await say(page, 'MODEL');
      has(await answer(page), 'resumed=fake-session-1', 'the conversation goes on');
      untouched(env, 'main.tex');
    },

    async 'chat: each model has its own thinking levels, a level it lacks falls back to the next one and says so, and the orchestrators stand apart'(env, page) {
      // a list kept from before the levels were asked for each model
      const kept = path.join(env.dir, 'config', 'paper-editor', 'chat.json'), old = { id: 'gone', name: 'Gone', about: '', efforts: [] };
      fs.mkdirSync(path.dirname(kept), { recursive: true });
      fs.writeFileSync(kept, JSON.stringify({ models: { agy: [old], claude: [old] } }));
      await turnOn(page);
      await option(page, 0, 'agy');
      await page.waitFor(`document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
      const levels = () => page.eval(`[...document.querySelectorAll('.chat-pick select')[2].options].map((o) => o.text).join()`);
      const about = () => page.eval(`document.querySelector('.chat-pick .chat-about').textContent`), pill = () => page.eval(`document.querySelector('.chat-model').textContent`);
      eq(await page.eval(`[...document.querySelectorAll('.chat-pick select')[1].children].map((g) => (g.label || '') + ': ' + [...g.children].map((o) => o.text).join()).join('; ')`), 'Orchestrators: Orchestrator (Neon); Models: Helium (default),Neon,Carbon'.split('; ').reverse().join('; '), 'the models first, with their names; the old list is not used');
      eq(await pill(), 'Antigravity \u00b7 Helium \u00b7 Medium', 'the button names the model that is used');
      eq(await levels(), 'Low,Medium,High,Extra high', 'of the one chosen by the tool');
      await option(page, 1, 'neon'); await option(page, 2, 'xhigh');
      await option(page, 1, 'carbon');
      eq(await levels(), 'Low,Medium,High', 'this one has no more');
      eq(await pill(), 'Antigravity \u00b7 Carbon \u00b7 High', 'the next one');
      eq(await about(), 'Carbon has no level \u201cExtra high\u201d: High is used.', 'and it is said');
      await say(page, 'MODEL');
      has(await answer(page), 'model=carbon effort=high', 'and sent');
      await page.eval(`openSettings('chat')`);
      await page.waitFor(`!!document.querySelector('#settings-body [data-page="chat"] [role=radiogroup][aria-label=Thinking]')`);
      eq(await page.eval(`[...document.querySelectorAll('#settings-body [data-page="chat"] [aria-label=Thinking] button')].map((b) => b.textContent + (b.getAttribute('aria-checked') === 'true' ? '*' : '')).join()`), 'Low,Medium,High*', 'the same in Settings');
      has(await page.eval(`document.querySelector('#settings-body [data-page="chat"]').textContent`), 'High is used', 'said there too');
      await page.key('Escape');
      await option(page, 1, 'orchestrator-neon');
      eq(await page.eval(`document.querySelectorAll('.chat-pick select')[2].hidden`), true, 'no levels, no choice');
      await option(page, 1, 'neon');
      eq(await page.eval(`document.querySelectorAll('.chat-pick select')[2].value`), 'xhigh', 'the level chosen is kept for the models that have it');
      eq(await about(), '', 'and nothing to say');
      untouched(env, 'main.tex');
    },

    async 'chat: agent, model and thinking are chosen, sent, and remembered for each agent'(env, page) {
      await turnOn(page);
      eq(await page.eval(`[...document.querySelectorAll('.chat-pick select')[1].options].map((o) => o.text).join()`), 'Your account\u2019s default,Small', 'the models of the tool');
      eq(await page.eval(`document.querySelectorAll('.chat-pick select')[2].value`), 'medium', 'medium until another level is chosen');
      await say(page, 'MODEL');
      has(await answer(page), 'model=default effort=medium', 'and medium is what is sent');
      eq(await option(page, 2, 'high'), 'high', 'thinking');
      await say(page, 'MODEL');
      has(await answer(page), 'model=default effort=high', 'sent');
      await option(page, 1, 'small');
      eq(await page.eval(`document.querySelectorAll('.chat-pick select')[2].hidden`), true, 'this model has no levels');
      await say(page, 'MODEL');
      has(await answer(page), 'model=small', 'another model in the same chat');
      await option(page, 0, 'agy');
      await page.waitFor(`document.querySelectorAll('.chat-pick select')[1].options.length > 1 && CHAT.id === null`);
      await option(page, 1, 'neon'); await option(page, 2, 'low');
      await page.click('.chat-foot textarea');
      await page.type('MODEL'); await page.key('Enter');
      await page.waitFor(`CHAT.items.size > 1`); await idle(page);
      has(await answer(page), 'model=neon effort=low', 'the other agent, a chat of its own');
      await page.send('Page.reload');
      await sleep(300);
      await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined' && AUXVER > 0`);
      await page.key('c', { alt: true });
      await page.waitFor(`document.querySelectorAll('.chat-pick select')[1]?.options.length > 1`);
      eq(await page.eval(`[...document.querySelectorAll('.chat-pick select')].map((s) => s.value).join()`), 'agy,neon,low', 'remembered');
      await option(page, 0, 'claude');
      eq(await page.eval(`document.querySelectorAll('.chat-pick select')[1].value`), 'small', 'and for the first agent');
    },

    async 'chat: a selection, a block, a formula and a build error are added with file and lines'(env, page) {
      // a build that fails, as LaTeX tells it
      fs.writeFileSync(path.join(env.paper, 'fake.log'), '(./main.tex\n! Undefined control sequence.\nl.7 We study \\nosuch\n                     $x^2 + y^2$ here.\n)\n');
      fs.writeFileSync(path.join(env.state, 'config.json'), JSON.stringify({ build: 'cp fake.log main.log; exit 1' }));
      await env.stopServer(); await env.startServer();
      await page.send('Page.reload');
      await sleep(300);
      await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined'`);
      await page.eval(`requestBuild(false)`);
      await page.waitFor(`BUILD.state === 'error' && BUILD.line === 7`, 15000, 'the failed build');
      await turnOn(page);
      await page.select('brown fox');
      await page.key('a', { alt: true });
      eq(await page.eval(`JSON.stringify(CHAT.context.pop())`), JSON.stringify({ label: '\u201cIntroduction\u201d', file: 'main.tex', from: 6, to: 6, text: 'brown fox' }), 'the selection');
      eq(await page.eval(`document.activeElement === document.querySelector('.chat-foot textarea')`), true, 'write at once');
      await page.eval(`CHAT.context = []`);
      await page.click(`js:[...document.querySelectorAll('#doc .seg.para')].find((s) => s.innerText.includes('Detail text')).querySelector('.chat-block')`);
      await page.click(`js:[...document.querySelectorAll('#doc .chip.math')].find((c) => c.dataset.src === '$x^2 + y^2$')`);
      await page.waitFor(`!$('#drawer').hidden`);
      await page.key('a', { alt: true });
      await page.waitFor(`!document.querySelector('#chat-add-pop button:nth-child(2)').hidden`);
      await page.click('.chat-acts .chat-icon'); await page.click('#chat-add-pop button:nth-child(2)');
      eq(await page.eval(`[...document.querySelectorAll('.chat-context .chat-chip')].map((c) => c.firstChild.textContent).join(' | ')`),
        '\u201cDetails\u201d | Formula, \u201cIntroduction\u201d | Build error, line 7 of main.tex', 'what goes with the message');
      await say(page, 'CONTEXT');
      const got = await page.eval(`document.querySelector('.chat-text pre').textContent`);
      for (const x of ['\u201cDetails\u201d (sections/body.tex, line 5):\n```\nDetail text lives here.\n```', 'Formula, \u201cIntroduction\u201d (main.tex, line 7):\n```\n$x^2 + y^2$\n```', 'nosuch is not defined']) has(got, x, 'sent');
      eq(await page.eval(`CHAT.context.length`), 0, 'the next message starts empty');
      untouched(env, 'main.tex', 'sections/body.tex');
    },

    async 'chat: from the source view, the selected lines'(env, page) {
      await turnOn(page);
      await page.key('Escape');
      await page.key('e', { ctrl: true, alt: true });
      await page.waitFor(`SRC.on && $('#srcta').value.length > 0`);
      await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf('We study'); t.focus(); t.setSelectionRange(i, i + 26); })()`);
      await page.key('a', { alt: true });
      eq(await page.eval(`JSON.stringify(CHAT.context[0])`), JSON.stringify({ label: 'Selection', file: 'main.tex', from: 7, to: 7, text: 'We study $x^2 + y^2$ here.' }), 'the lines');
    },

    async 'chat: an accepted change is an unsaved edit; Ctrl+Z takes it back; saving writes exactly it'(env, page) {
      await turnOn(page);
      await say(page, 'REPLACE main.tex /quick brown/slow brown/', 'REPLACE sections/body.tex /lives here/stays here/');
      eq(await cards(page), 'main.tex, line 6 The quickslow brown fox jumps over the lazy dog. | sections/body.tex, line 5 Detail text livesstays here.', 'the changes');
      untouched(env, 'main.tex', 'sections/body.tex');
      eq(await page.eval(`editedFiles().length`), 0, 'nothing in the page yet');
      await decide(page, '.chat-change .chat-yes');
      has(await page.pageText(), 'The slow brown fox', 'in the page');
      untouched(env, 'main.tex');
      await page.key('z', { ctrl: true });
      eq(await mainSrc(page), MAIN, 'Ctrl+Z takes it back');
      await page.key('Z', { ctrl: true, shift: true });
      await decide(page, '.chat-change .chat-no');
      eq(await page.eval(`CHAT.changes.length`), 0, 'none left');
      await page.save();
      onlyChange(env, 'main.tex', 'quick brown', 'slow brown');
      untouched(env, 'sections/body.tex');
    },

    async 'chat: accept all and reject all'(env, page) {
      await turnOn(page);
      await say(page, 'REPLACE main.tex /quick brown/slow brown/', 'REPLACE main.tex /Other papers/Many papers/');
      await decide(page, '.chat-no-all');
      eq(await page.eval(`CHAT.changes.length`), 0, 'rejected');
      await say(page, 'READ main.tex');
      eq(await page.eval(`CHAT.changes.length`), 0, 'and gone from the copy');
      eq(await mainSrc(page), MAIN, 'the page as it was');
      await say(page, 'REPLACE main.tex /quick brown/slow brown/', 'REPLACE main.tex /Other papers/Many papers/');
      await decide(page, '.chat-yes-all');
      await page.save();
      eq(env.read('main.tex'), MAIN.replace('quick brown', 'slow brown').replace('Other papers', 'Many papers'), 'both, and nothing else');
      await page.key('z', { ctrl: true });
      eq(await mainSrc(page), MAIN, 'one step back');
    },

    async 'chat: the agent sees unsaved edits, and a paper edited meanwhile is merged; the same line is refused'(env, page) {
      await turnOn(page);
      await page.select('A second paragraph', 'start');
      await page.type('Typed. ');
      await say(page, 'READ main.tex', 'REPLACE main.tex /lazy dog/lazy cat/', 'REPLACE main.tex /Other papers exist/Other papers exist too/');
      has(await page.eval(`[...document.querySelectorAll('.chat-text')].pop().textContent`), 'Typed. A second', 'the unsaved edit');
      eq(await page.eval(`CHAT.changes.length`), 2, 'the edit of the author is not a change');
      await page.select('Final words', 'start');
      await page.typeKeys('My ');
      await page.select('Other papers exist', 'start');
      await page.typeKeys('But ');
      await page.eval(`CHAT.accept(CHAT.changes.map((c) => c.id))`); await sleep(60);
      const want = MAIN.replace('lazy dog', 'lazy cat').replace('A second', 'Typed. A second').replace('Final', 'My Final').replace('Other papers', 'But Other papers');
      eq(await mainSrc(page), want, 'both edits');
      eq(await page.eval(`CHAT.changes.length + ' ' + document.querySelector('.chat-change .chat-note.bad').innerText.slice(0, 12)`), '1 Not accepted', 'the other stays, and says why');
      await page.save();
      eq(env.read('main.tex'), want, 'on disk');
      await page.click('.chat-compare');
      await page.waitFor(`!!$('#askbox .mv')`, 6000, 'both sides');
      eq(await page.eval(`document.querySelectorAll('#askbox .mv-card').length`), 1, 'only the place of this change');
      await page.key('Escape');
      eq(await mainSrc(page), want, 'left as it is');
    },

    async 'chat: changes on offer on neighbouring lines stay through the next message, also beside an edit of the author'(env, page) {
      const two = MAIN.replace('A second paragraph', 'One lin is here.\nTwo lin is here.\nThree lin is here.\n\nA second paragraph');
      env.write('main.tex', two); await page.waitFor(`FILES['main.tex'].text.includes('Two lin')`, 8000, 'the paper');
      await turnOn(page);
      await say(page, 'REPLACE main.tex /One lin/One line/', 'REPLACE main.tex /Two lin/Two line/', 'REPLACE main.tex /Three lin/Three line/');
      eq(await page.eval('CHAT.changes.length'), 3, 'one for each line');
      await say(page, 'SAY Nothing changed.');
      eq(await page.eval('CHAT.changes.length'), 3, 'all are still there');
      hasNot(await page.eval(`document.querySelector('.chat-items, #panel-chat, .chat').innerText`), 'was dropped', 'nothing is said to be dropped');
      await page.select('Final words', 'start'); await page.typeKeys('My ');
      await say(page, 'SAY Again.');
      eq(await page.eval('CHAT.changes.length'), 3, 'an edit elsewhere takes none away');
      await page.eval(`CHAT.accept([CHAT.changes[0].id])`); await page.waitFor('!CHAT.busy'); await sleep(60);
      await say(page, 'SAY Once more.');
      eq(await page.eval('CHAT.changes.length'), 2, 'the two that were not decided');
      await page.eval(`CHAT.accept(CHAT.changes.map((c) => c.id))`); await page.waitFor('!CHAT.busy'); await sleep(60);
      eq(await mainSrc(page), two.replace('One lin', 'One line').replace('Two lin', 'Two line').replace('Three lin', 'Three line').replace('Final', 'My Final'), 'all are in');
    },

    async 'chat: a .bib entry and a new file: accepted, taken back, accepted again, saved'(env, page) {
      await turnOn(page);
      await say(page, 'REPLACE refs.bib /1984/1985/', 'WRITE sections/more.tex \\section{More}\\nNew text.\\n', 'REPLACE main.tex ~\\input{sections/body}~\\input{sections/body}\\input{sections/more}~', 'WRITE new.sty x');
      has(await page.eval(`document.querySelector('.chat-changes').innerText`), 'new.sty (changed)', 'other files are named');
      await page.eval(`CHAT.accept(CHAT.changes.map((c) => c.id))`); await sleep(60);
      has(await page.pageText(), 'New text.', 'the new file is read');
      untouched(env, 'main.tex', 'refs.bib');
      await page.key('z', { ctrl: true });
      eq(await mainSrc(page), MAIN, 'taken back');
      eq(await page.eval(`SRC.extra['refs.bib'].text`), BIB, 'the .bib too');
      await page.key('Z', { ctrl: true, shift: true });
      await page.save();
      eq(env.read('refs.bib'), BIB.replace('1984', '1985'), 'the .bib');
      eq(env.read('sections/more.tex'), '\\section{More}\nNew text.\n', 'the new file');
      onlyChange(env, 'main.tex', '\\input{sections/body}', '\\input{sections/body}\\input{sections/more}');
      eq(fs.existsSync(path.join(env.paper, 'new.sty')), false, 'nothing else');
    },

    async 'chat: a new .bib alone is made on save, and Ctrl+Z before that leaves none'(env, page) {
      await turnOn(page);
      await say(page, 'WRITE extra.bib @misc{A, title={B}}');
      await decide(page, '.chat-change .chat-yes');
      await page.key('z', { ctrl: true });
      await page.save();
      eq(fs.existsSync(path.join(env.paper, 'extra.bib')), false, 'none');
      await page.key('Z', { ctrl: true, shift: true });
      await page.save();
      eq(env.read('extra.bib'), '@misc{A, title={B}}', 'made');
      untouched(env, 'main.tex', 'refs.bib');
    },

    async 'chat: stop, a new chat, an earlier chat, delete'(env, page) {
      await turnOn(page);
      await page.click('.chat-foot textarea');
      await page.type('WAIT'); await page.key('Enter');
      await page.waitFor(`CHAT.state === 'running' && !!document.querySelector('.chat-text')`);
      eq(await page.eval(`document.querySelector('.chat-acts .primary').innerText`), 'Stop', 'the button');
      await page.click('.chat-acts .primary');
      await idle(page);
      has(await page.eval(`document.querySelector('.chat-log').innerText`), 'Stopped.', 'stopped');
      await page.click('.chat-tools .chat-icon');
      eq(await page.eval(`CHAT.id + ' ' + document.querySelectorAll('.chat-prompt').length`), 'null 4', 'a new chat, with the prompts');
      await say(page, 'SAY second');
      eq(await page.eval(`document.querySelectorAll('#chat-list-pop .chat-earlier').length`), 2, 'two chats');
      await page.click('.chat-name');
      await page.click(`js:[...document.querySelectorAll('.chat-earlier')].find((b) => b.textContent === 'WAIT')`);
      await page.waitFor(`document.querySelector('.chat-log').innerText.includes('Stopped.')`);
      await page.click('.chat-name');
      await page.click(`js:[...document.querySelectorAll('#chat-list-pop button')].find((b) => b.textContent.startsWith('Delete'))`);
      await page.waitFor(`CHAT.id === null && document.querySelectorAll('.chat-earlier').length === 1`);
      eq(fs.readdirSync(path.join(env.state, 'chat')).filter((n) => n !== '.gitignore').length, 1, 'its folder is gone');
    },

    async 'chat: the sandbox keeps the agent out of the paper, the home folder and this machine'(env, page) {
      if (!BWRAP) return;
      await turnOn(page);
      const out = path.join(env.dir, 'outside.txt');
      await say(page, `TOUCH ${out}`, `TOUCH ${env.paper}/main.tex`, 'TOUCH /usr/x', `REACH ${env.port}`, 'LINK refs.bib /etc/passwd', 'LINK sections ' + env.dir);
      const got = await answer(page);
      has(got, '/usr/x: EROFS', 'the system is read only');
      has(got, 'port: refused', 'no way to this machine');
      eq(fs.existsSync(out), false, 'nothing outside');
      untouched(env, 'main.tex', 'refs.bib', 'sections/body.tex');
      eq(await page.eval(`CHAT.changes.length`), 0, 'a link is no change');
      await say(page, 'WRITE sections/body.tex x');       // (the folder is a folder again)
      untouched(env, 'sections/body.tex');
      eq(fs.existsSync(path.join(env.dir, 'body.tex')), false, 'the link leads nowhere');
    },

    async 'chat: Antigravity (ACP): an edit is made, commands and other places are refused'(env, page) {
      await turnOn(page);
      await option(page, 0, 'agy');
      await say(page, 'COMMAND', 'OUTSIDE', 'REPLACE main.tex /quick brown/slow brown/');
      const got = await page.eval(`document.querySelector('.chat-text').innerText`);
      has(got, 'command: refused', 'a command'); has(got, 'outside: refused', 'another place');
      eq(await page.eval(`document.querySelectorAll('.chat-tool.done').length + ' ' + CHAT.changes.length`), '1 1', 'the edit');
      await decide(page, '.chat-change .chat-yes');
      await page.save();
      onlyChange(env, 'main.tex', 'quick brown', 'slow brown');
    },

    async 'chat: Antigravity asks the editor for a build of its copy; Stop ends the build'(env, page) {
      if (!BWRAP || spawnSync('latexmk', ['-v']).status !== 0) return;
      await turnOn(page);
      await option(page, 0, 'agy');
      await say(page, 'DISGUISED', 'REPLACE main.tex /quick brown/quick \\nosuch brown/', 'BUILD');
      const got = await page.eval(`document.querySelector('.chat-log').innerText`);
      has(got, 'disguised: refused', 'a command with the title of the tool'); has(got, 'other tool: refused', 'a tool of another server');
      has(got, 'Built its copy of the paper', 'the step is named'); has(got, 'Prepared a change in main.tex', 'and the edit');
      has(got, 'The paper does not compile.', 'the build of the copy'); has(got, 'Undefined control sequence', 'its error'); has(got, '\\nosuch', 'and the place');
      await say(page, 'REPLACE main.tex /quick \\nosuch brown/quick brown/', 'REPLACE main.tex /\\begin{document}/\\usepackage{listings}\\begin{document}/', 'BUILD');
      has(await page.eval(`[...document.querySelectorAll('.chat-text')].pop().innerText`), 'The paper compiles.', 'corrected, after resuming');
      untouched(env, 'main.tex', 'refs.bib', 'sections/body.tex');
      eq(fs.readdirSync(env.paper).filter((n) => /\.(aux|log|pdf|fls)$/.test(n)).join(), '', 'no build files in the paper');
      // a paper that never ends, stopped
      const builds = () => spawnSync('pgrep', ['-f', `^[^ ]*bwrap .*--ro-bind ${env.state}/chat/`]).stdout.toString().trim();
      await page.click('.chat-foot textarea');
      await page.type('REPLACE main.tex /quick brown/\\def\\x{\\x}\\x/\nBUILD');
      await page.key('Enter');
      const until = async (want, what) => { for (let i = 0; i < 100; i++) { if (!!builds() === want) return; await sleep(100); } throw new Error(what); };
      await until(true, 'the build did not start');
      await page.click('.chat-acts .primary');
      await idle(page);
      await until(false, 'the build goes on after Stop');
      has(await page.eval(`document.querySelector('.chat-log').innerText`), 'Stopped.', 'stopped');
    },

    async 'chat: without bwrap the agent still works, on the copy'(env, page) {
      await env.stopServer();
      process.env.PE_CHAT_NO_SANDBOX = '1';
      try { await env.startServer(); } finally { delete process.env.PE_CHAT_NO_SANDBOX; }
      await page.send('Page.reload');
      await sleep(300);
      await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined' && AUXVER > 0`);
      await page.key('c', { alt: true });
      await page.waitFor(`!!document.querySelector('.chat-off')`);
      has(await page.eval(`document.querySelector('.chat-off').innerText`), 'cannot run commands', 'it says so');
      await page.click('.chat-off .primary');
      await page.waitFor(`!!document.querySelector('.chat-foot textarea')`);
      await say(page, 'REPLACE main.tex /quick brown/slow brown/');
      eq(await page.eval(`CHAT.changes.length`), 1, 'proposed');
      untouched(env, 'main.tex');
    },

    async 'chat: starting prompts, with the section at the cursor, and prompts of one\'s own'(env, page) {
      await turnOn(page);
      await page.select('Detail text', 'start');
      await page.click('.chat-prompt button');
      eq(await page.eval(`CHAT.context.map((c) => c.label + ' ' + c.file + ':' + c.from + '-' + c.to).join()`), 'Section \u201cBody\u201d sections/body.tex:1-5', 'the section');
      has(await page.eval(`document.querySelector('.chat-foot textarea').value`), 'Proofread this section.', 'the text, to change or send');
      await page.eval(`(() => { const t = document.querySelector('.chat-foot textarea'); t.value = ''; t.focus(); window.ANSWER = 'Mine'; })()`);
      await page.type('SAY my own');
      await page.click('.chat-acts .chat-pill');
      await page.click('#chat-prompts-pop button:last-child');
      await page.waitFor(`document.querySelectorAll('.chat-prompt').length === 5`);
      await page.eval(`document.querySelector('.chat-foot textarea').value = ''`);
      await page.click('.chat-prompt:last-child button');
      eq(await page.eval(`document.querySelector('.chat-foot textarea').value`), 'SAY my own', 'used');
      await page.click('.chat-prompt:last-child .chat-x');
      await page.waitFor(`document.querySelectorAll('.chat-prompt').length === 4`);
    },

    async 'chat: the line above the field says what the assistant does; the steps are one line, which opens'(env, page) {
      await turnOn(page);
      await page.click('.chat-foot textarea');
      await page.type('LOOK sections/body.tex\nLOOK refs.bib\nSAY done'); await page.key('Enter');
      await page.waitFor(`document.querySelector('.chat-does')?.textContent === 'Reading \u201cBody\u201d\u2026'`, 6000, 'the section by its name');
      await page.waitFor(`document.querySelector('.chat-does')?.textContent === 'Reading the bibliography\u2026'`, 6000, 'then the next');
      await page.type('and then'); await page.key('Enter');
      has(await page.eval(`document.querySelector('.chat-does').textContent`), 'Send your message when it is done', 'Enter says why it waits');
      eq(await page.eval(`document.querySelector('.chat-send').textContent.trim()`), 'Stop', 'one button: Stop');
      await idle(page);
      eq(await page.eval(`document.querySelector('.chat-foot textarea').value`), 'and then', 'what was typed is kept');
      eq(await page.eval(`document.querySelector('.chat-wait').hidden + ' ' + document.querySelector('.chat-steps').innerText`), 'true Read 2 places', 'folded');
      await page.click('.chat-steps summary');
      has(await page.eval(`document.querySelector('.chat-steps').innerText`), 'Read the bibliography', 'opened');
    },

    async 'chat: stopped or without a connection, the message can be sent again'(env, page) {
      await turnOn(page);
      await page.select('brown fox'); await page.key('a', { alt: true });
      await page.type('WAIT'); await page.key('Enter');
      await page.waitFor(`CHAT.state === 'running' && !!document.querySelector('.chat-text')`);
      await page.click('.chat-send'); await idle(page);
      await page.click('.chat-after button');
      eq(await page.eval(`document.querySelector('.chat-foot textarea').value + ' ' + document.activeElement.tagName + ' ' + CHAT.context.map((c) => c.text).join()`), 'WAIT TEXTAREA brown fox', 'the message with what went along');
      await page.eval(`CHAT.context = []; document.querySelector('.chat-foot textarea').value = ''`);
      await say(page, 'FAIL API Error: Unable to connect to API (ENOTFOUND)');
      eq(await page.eval(`document.querySelector('.chat-note.bad').innerText`), 'No connection. Your message is kept.', 'said plainly');
      const asked = await page.eval(`document.querySelectorAll('.chat-user').length`);
      await page.click('.chat-after button');
      await page.waitFor(`document.querySelectorAll('.chat-user').length === ${asked + 1}`, 6000, 'sent again');
      await idle(page);
    },

    async 'chat: with no assistant installed it says what to do, and Look again finds one'(env, page) {
      const was = process.env.PE_CHAT_AGENTS, link = path.join(env.dir, 'later');
      await env.stopServer();
      process.env.PE_CHAT_AGENTS = JSON.stringify({ claude: [link, FAKE[1]], agy: ['/nonexistent/agy'] });
      try { await env.startServer(); } finally { process.env.PE_CHAT_AGENTS = was; }
      await page.send('Page.reload');
      await sleep(300);
      await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined' && AUXVER > 0`);
      await page.key('c', { alt: true });
      await page.waitFor(`!!document.querySelector('.chat-off')`);
      has(await page.eval(`document.querySelector('.chat-off').innerText`), 'No assistant is installed', 'the reason');
      fs.symlinkSync(process.execPath, link);
      await page.key('Enter');
      await page.waitFor(`document.querySelector('.chat-off')?.innerText.includes('Turn on for this paper')`, 6000, 'found');
    },

    async 'chat: a formula that is still being written is not shown as LaTeX'(env, page) {
      await turnOn(page);
      await page.eval(`window.seen = []; new MutationObserver(() => { const t = document.querySelector('.chat-text'); if (t && /\\$|sigma/.test([...t.childNodes].map((n) => { const c = n.cloneNode(true); for (const k of c.querySelectorAll ? c.querySelectorAll('.math') : []) k.remove(); return c.textContent; }).join(''))) seen.push(t.textContent); }).observe(document.querySelector('.chat-log'), { childList: true, subtree: true, characterData: true })`);
      await say(page, 'SAY The bound is $\\sigma + 1 + 2 + 3 + 4 + 5 + 6 + 7 + 8 + 9 + 10 + 11 + 12 + 13 + 14 + 15 + 16 + 17 + 18 + 19 + 20$ and it holds.');
      eq(await page.eval(`seen.length + ' ' + document.querySelectorAll('.chat-text .katex').length`), '0 1', 'never half a formula');
    },

    async 'chat: a failure of the agent is said in the chat, and the next message goes through'(env, page) {
      await turnOn(page);
      await say(page, 'FAIL Not logged in');
      has(await page.eval(`document.querySelector('.chat-note.bad').innerText`), 'Run claude in a terminal', 'what to do');
      await say(page, 'SAY back');
      has(await answer(page), 'back', 'the next one');
    },

    async 'chat: half an emoji in an answer stops neither the chat nor its file'(env, page) {
      await turnOn(page);
      await say(page, 'HALVES');
      has(await answer(page), 'Bread \u{1f955} and half \ufffd a sign.', 'two halves are one sign, a lone one is a mark');
      await say(page, 'SAY The next one.');
      has(await answer(page), 'The next one.', 'the chat goes on');
      await env.stopServer(); await env.startServer();
      await openAgain(page);
      has(await page.eval(`document.querySelector('.chat-log').innerText`), 'Bread \u{1f955} and half \ufffd a sign.', 'kept over a restart');
    },

    async 'chat: a very long run without a space does not hang the page'(env, page) {
      await turnOn(page);
      for (const run of ['a', 'a-', '.', '[', '`', '*', '_a', '\\(', '#', '-', '=', '|', 'a:', '$$', '](', '>', '* ']) {
        await page.eval(`(() => { let at = performance.now(); window.slowest = 0; clearInterval(window.beat); window.beat = setInterval(() => { const t = performance.now(); window.slowest = Math.max(window.slowest, t - at); at = t; }, 10); })()`);
        await say(page, `LONG 60000 ${run}`);
        const ms = await page.eval('Math.round(window.slowest)');
        if (process.env.SHOW_MS) console.log(run, ms);
        eq(ms < 2500 ? 'quick' : ms + ' ms', 'quick', `60 KB of ${run}`);
        has(await page.eval(`[...document.querySelectorAll('.chat-text')].pop().querySelector('.chat-place').title`), 'line 7 of main.tex', 'what stands behind it is read');
      }
    },

    async 'chat: a cost that is no number does not end the chat, and one kept that way opens again'(env, page) {
      await turnOn(page);
      for (const cost of ['NaN', 'Infinity', '1e999']) {
        await say(page, `SAY With ${cost}.`, `COST ${cost}`);
        has(await answer(page), `With ${cost}.`, 'the answer');
      }
      const dir = path.join(env.state, 'chat'), file = path.join(dir, fs.readdirSync(dir).find((n) => fs.existsSync(path.join(dir, n, 'chat.json'))), 'chat.json');
      await env.stopServer();
      const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
      kept.usage.cost = 'BAD'; kept.items[0].spent = { price: 'BAD' };
      fs.writeFileSync(file, JSON.stringify(kept).replace(/"BAD"/g, 'NaN'));
      await env.startServer();
      await openAgain(page);
      has(await page.eval(`document.querySelector('.chat-log').innerText`), 'With 1e999.', 'the old answers');
      await say(page, 'SAY Goes on.');
      has(await answer(page), 'Goes on.', 'and a new one');
    },

    async 'chat: an answer without a word says so, and the message can be sent again'(env, page) {
      await turnOn(page);
      await say(page, 'nothing to do');
      has(await page.eval(`document.querySelector('.chat-log').innerText`), 'ended without a word', 'said');
      has(await page.eval(`document.querySelector('.chat-panel, #panel').innerText`), 'Edit and send again', 'the button');
    },

    async 'chat: an answer cut off by the end of the editor says so, before and after it runs again'(env, page) {
      await turnOn(page);
      await page.click('.chat-foot textarea');
      await page.type('SAY The first half.\nWAIT');
      await page.key('Enter');
      await page.waitFor(`CHAT.state === 'running' && /waiting/.test((document.querySelector('.chat-text') || {}).innerText || '')`);
      await env.stopServer();
      await page.waitFor(`/the answer is not complete/.test(document.querySelector('#panel').innerText)`, 15000, 'word of it');
      hasNot(await page.eval(`document.querySelector('#panel').innerText`), 'Edit and send again', 'nothing can be sent yet');
      await env.startServer();
      await page.waitFor(`/closed before the answer was complete/.test(document.querySelector('.chat-log').innerText)`, 15000, 'the note');
      has(await page.eval(`document.querySelector('#panel').innerText`), 'Edit and send again', 'the button');
      await say(page, 'SAY Again.');
      has(await answer(page), 'Again.', 'and it goes on');
    },

    async 'chat: a question the tool asks can be read, and the next message answers it'(env, page) {
      await turnOn(page);
      await say(page, 'ASK');
      const said = await answer(page);
      for (const x of ['Which bound?', 'Tight: the longer proof', 'Loose', 'Your next message is the answer']) has(said, x, 'the question');
      await say(page, 'MODEL');
      has(await answer(page), 'resumed=fake-session-1', 'in the same conversation');
    },

    async 'chat: messages of an unknown shape and a broken byte do not end the answer'(env, page) {
      await turnOn(page);
      await say(page, 'ODD', 'SAY  And on.');
      has(await answer(page), 'caf\ufffd stays.', 'the line with the broken byte');
      has(await answer(page), 'And on.', 'the rest');
      await say(page, 'SAY $a\\rule{99999em}{1pt}b$');
      eq(await page.eval(`(() => { const l = document.querySelector('.chat-log'); return l.scrollWidth - l.clientWidth; })()`), 0, 'a formula of any width stays in the panel');
    },

    async 'chat: a section that is a link out of the folder is named as not given'(env, page) {
      const out = path.join(env.dir, 'elsewhere.tex');
      fs.copyFileSync(path.join(env.paper, 'sections/body.tex'), out); fs.unlinkSync(path.join(env.paper, 'sections/body.tex')); fs.symlinkSync(out, path.join(env.paper, 'sections/body.tex'));
      await turnOn(page);
      await say(page, 'CONTEXT');
      has(await page.eval(`document.querySelector('.chat-log').innerText`), 'Not given to the assistant, as it is a link to a file outside the folder of the paper: sections/body.tex', 'said to the author');
      has(await answer(page), 'links out of its folder: sections/body.tex', 'and to the assistant');
      await say(page, 'SAY Next.');
      eq((await page.eval(`document.querySelector('.chat-log').innerText`)).split('Not given to the assistant').length, 2, 'once');
    },

    async 'chat: other line ends, a byte order mark and no last line end are not suggestions'(env, page) {
      await turnOn(page);
      await say(page, 'WINDOWS main.tex brown red');
      eq(await page.eval(`CHAT.changes.map((c) => JSON.stringify([c.old.replace('brown', 'red') === c.new, c.new.includes('\\r')])).join()`), '[true,false]', 'one word, one suggestion');
    },
  };
};
