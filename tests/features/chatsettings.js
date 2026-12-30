// Tests of the page "AI chat" in Settings (static/features/chat.js), with the
// fake agent: each switch is pressed, and what the agent can then do is looked at.
'use strict';
const path = require('path'), fs = require('fs');
const { spawnSync } = require('child_process');
const FAKE = [process.execPath, path.join(__dirname, '..', 'fake_agent.js')];
process.env.PE_CHAT_AGENTS = JSON.stringify({ claude: FAKE, agy: FAKE });   // never the real tools
const BWRAP = spawnSync('bwrap', ['--ro-bind', '/', '/', '--unshare-all', 'true']).status === 0;

module.exports = ({ eq, has, hasNot, sleep, untouched }) => {
  const PAGE = '#settings-body [data-page="chat"]';
  async function turnOn(page) {
    await page.key('c', { alt: true });
    await page.waitFor(`!!document.querySelector('.chat-off .primary')`);
    await page.key('Enter');
    await page.waitFor(`!!document.querySelector('.chat-foot textarea') && document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
  }
  async function say(page, ...lines) {
    await page.click('.chat-foot textarea');
    await page.type(lines.join('\n'));
    const n = await page.eval('CHAT.items.size');
    await page.key('Enter');
    await page.waitFor(`CHAT.items.size > ${n} && CHAT.state === 'idle' && !CHAT.busy`, 20000, 'the answer to end');
    await sleep(150);
  }
  const answer = (page) => page.eval(`[...document.querySelectorAll('.chat-text')].pop().innerText`);
  const kept = (env) => JSON.parse(fs.readFileSync(path.join(env.dir, 'config', 'paper-editor', 'chat.json'), 'utf8')).may;
  async function open(page) {
    await page.eval(`openSettings('chat')`);
    await page.waitFor(`!!document.querySelector('${PAGE} #selbar-on')`);
  }
  // with the keyboard: the switch has the focus, Space presses it
  async function press(page, sel, want) {
    await page.eval(`document.querySelector('${PAGE} ${sel}').focus()`);
    await page.key(' ');
    await page.waitFor(`document.querySelector('${PAGE} ${sel}').getAttribute('aria-pressed') === '${want}'`);
    await sleep(150);
  }
  const close = async (page) => { await page.key('Escape'); await page.waitFor(`$('#settings').hidden`); };

  return {
    async 'chat settings: with changes off the copy is read-only and the agent is told; on again it proposes'(env, page) {
      await turnOn(page);
      await open(page);
      await press(page, '[data-may=propose]', false);
      eq(JSON.stringify(kept(env)), '{"propose":false}', 'kept for the user');
      await close(page);
      has(await page.eval(`document.querySelector('.chat-log').innerText`), 'suggesting changes is off', 'the panel says it');
      await say(page, ...(BWRAP ? ['TOUCH main.tex'] : []), 'CONTEXT');
      has(await answer(page), 'change nothing', 'the agent is told');
      if (BWRAP) has(await answer(page), 'main.tex: EROFS', 'and cannot write');
      eq(await page.eval('CHAT.changes.length'), 0, 'nothing is proposed');
      await open(page);
      await press(page, '[data-may=propose]', true);
      await close(page);
      await say(page, 'REPLACE main.tex /quick brown/slow brown/');
      eq(await page.eval('CHAT.changes.length'), 1, 'a proposal');
      untouched(env, 'main.tex');
    },

    async 'chat settings: with changes off Antigravity may not edit'(env, page) {
      await turnOn(page);
      await open(page);
      await press(page, '[data-may=propose]', false);
      await page.click(`${PAGE} [role=radio][data-v=agy]`);
      await sleep(200);
      await close(page);
      await say(page, 'REPLACE main.tex /quick brown/slow brown/', 'SAY done');
      eq(await page.eval('CHAT.changes.length'), 0, 'refused');
      untouched(env, 'main.tex');
    },

    async 'chat settings: without the build of the copy the card has no word on it; switched on, it builds'(env, page) {
      await turnOn(page);
      await open(page);
      await press(page, '[data-may=build]', false);
      await close(page);
      await say(page, 'REPLACE main.tex /quick brown/slow brown/');
      await page.waitFor(`!!document.querySelector('.chat-checks')`);
      const checks = await page.eval(`document.querySelector('.chat-checks').innerText`);
      hasNot(checks, 'uild', 'no build');
      has(checks, 'Changes only', 'the lines are still said');
      await open(page);
      await press(page, '[data-may=build]', true);
      await close(page);
      if (BWRAP) await page.waitFor(`/uild/.test(document.querySelector('.chat-checks').innerText)`, 20000, 'the build');
    },

    async 'chat settings: passages go along only when they are switched on'(env, page) {
      await turnOn(page);
      await open(page);
      await press(page, '[data-may=along]', false);
      await close(page);
      await page.select('quick brown', 'start');
      await page.key('a', { alt: true });
      await page.waitFor('CHAT.context.length === 1');
      await sleep(900);
      eq(await page.eval('CHAT.ui.with.hidden'), true, 'none offered');
      await open(page);
      await press(page, '[data-may=along]', true);
      await close(page);
      await page.waitFor('!CHAT.ui.with.hidden', 5000, 'offered again');
    },

    async 'chat settings: the web is off until it is switched on'(env, page) {
      await turnOn(page);
      await say(page, 'ARGS');
      has(await answer(page), 'WebSearch', 'the tool is denied');
      await open(page);
      await press(page, '[data-may=web]', true);
      await close(page);
      await say(page, 'ARGS');
      if (BWRAP) hasNot(await answer(page), 'WebSearch', 'no longer denied');
    },

    async 'chat settings: the bar at a selection can be switched off, and stays off after a reload'(env, page) {
      const select = async () => { await page.eval(`(() => { const p = ORDER.find((x) => x.edit && x.edit.textContent.includes('quick brown')).edit, r = document.createRange(); r.selectNodeContents(p); getSelection().removeAllRanges(); getSelection().addRange(r); document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); })()`); await sleep(400); };
      await select();
      eq(await page.eval(`$('#selbar').hidden`), false, 'it shows');
      await open(page);
      await press(page, '#selbar-on', false);
      await close(page);
      await select();
      eq(await page.eval(`$('#selbar').hidden`), true, 'off');
      await page.send('Page.reload');
      await sleep(300);
      await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof CHAT !== 'undefined' && !!CHAT.selbar`);
      await select();
      eq(await page.eval(`$('#selbar').hidden`), true, 'still off');
      await open(page);
      await press(page, '#selbar-on', true);
      await close(page);
      await select();
      eq(await page.eval(`$('#selbar').hidden`), false, 'on again');
    },
  };
};
