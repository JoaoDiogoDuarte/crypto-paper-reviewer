// Every command can be reached from where one is, and says what it did: keys
// from inside a game, a formula, the find bar and the LaTeX view, and the
// commands of the search (static/app.js, static/frame.js).
'use strict';
module.exports = ({ eq, has, sleep }) => {
  const PAPER = `\\documentclass{article}
\\usepackage{algpseudocode}
\\begin{document}
\\section{Start}
The harvest happens in autumn. We study $a + b$ here.

\\begin{figure}
\\begin{algorithmic}
\\State $x \\gets 5$
\\State $y \\gets 6$
\\end{algorithmic}
\\caption{A game.}
\\end{figure}

The end.
\\end{document}
`;
  const start = async (env, page) => { env.write('main.tex', PAPER); await page.waitFor(`ORDER.some((s) => s.src.includes('The harvest'))`, 9000, 'the paper'); await sleep(200); };
  const key = async (page, k, shift = false) => { await page.key(k, { ctrl: true, alt: true, shift }); await sleep(250); };
  const toasts = (page) => page.eval(`$('#toasts').innerText`);
  const ask = async (page, words) => { await page.key('x', { alt: true }); await page.waitFor(`!$('#palette').hidden`); await page.type(words); await page.waitFor(`!PAL.busy && $('#pal-q').value === ${JSON.stringify(words)}`); await sleep(80); const first = await page.eval(`$('#pal-list .pal-item.active .main').textContent`); await page.key('Enter'); await sleep(300); return first; };
  const inGame = async (page) => { await page.click(`js:document.querySelector('#doc .seg.figure .gline .gshow')`); await page.waitFor(`!!FV.page && document.activeElement.className.includes('gsrc')`, 4000, 'in the game'); };
  const source = async (page) => { await page.eval(`toggleSource(true)`); await page.waitFor(`SRC.on && !!$('#srcta').value`); await page.click('#srcta'); await sleep(100); };

  return {
    async 'reach: the search names each command by what it does, also those of one group'(env, page) {
      await start(env, page);
      const name = (id) => page.eval(`(() => { const d = ACTION_DEFS.find((d) => d[0] === '${id}'); return shortName(d[0], d[1]); })()`);
      eq(await name('chat-accept'), 'Accept the suggestion shown', 'it accepts one');
      eq(await name('chat-reject'), 'Reject the suggestion shown', 'it rejects one');
      eq(await name('diagram-step'), 'Protocol: new step under this line', 'a step of a protocol');
      eq(await page.eval(`(() => { const all = ACTION_DEFS.filter((d) => d[2] === 'global').map((d) => shortName(d[0], d[1])); return all.filter((n, i) => all.indexOf(n) !== i).join(); })()`), '', 'no two have one name');
      await page.key('x', { alt: true }); await page.waitFor(`!$('#palette').hidden`); await page.type('protocol new'); await sleep(400);
      has(await page.eval(`$('#pal-list').innerText`), 'Protocol: new step under this line', 'in the list');
    },

    async 'reach: a key of a command works at its first press from a line of a game, from a formula and from the find bar, and what was typed stays'(env, page) {
      await start(env, page);
      await inGame(page);
      await page.key('End'); await page.typeKeys(' z');
      await key(page, 'i');
      eq(await page.eval(`document.body.classList.contains('details')`), true, 'the structure, from the game');
      eq(await page.eval(`ORDER.some((s) => segSource(s, []).includes('5$ z'))`), true, 'what was typed is in the game');
      await page.click(`js:document.querySelector('#doc .seg.para .chip.math')`);
      await page.waitFor(`document.activeElement.id === 'drawer-src'`, 4000, 'the formula');
      await page.key('End'); await page.typeKeys('+c');
      await key(page, 'k');
      eq(await page.eval(`document.documentElement.dataset.cb + ' ' + document.activeElement.id`), '1 drawer-src', 'the colours change and the formula stays open');
      await key(page, 'i');
      eq(await page.eval(`document.body.classList.contains('details')`), false, 'the structure, from the formula');
      eq(await page.eval(`ORDER.some((s) => segSource(s, []).replace(/\\s/g, '').includes('$a+b+c$'))`), true, 'the formula is kept');
      await page.key('f', { ctrl: true }); await sleep(150);
      await key(page, 'i');
      eq(await page.eval(`document.body.classList.contains('details')`), true, 'and from the find bar');
    },

    async 'reach: in the LaTeX view a command of the paper says that it is one, the text size is that of the LaTeX, and after the search one writes on where one was'(env, page) {
      await start(env, page);
      await source(page);
      await key(page, 'w');
      eq(await page.eval(`document.body.classList.contains('two')`), false, 'the columns are not changed out of sight');
      has(await toasts(page), 'only in the paper', 'and it is said');
      const size = () => page.eval(`getComputedStyle($('#srcta')).fontSize + ' ' + getComputedStyle($('#srchl')).fontSize + ' ' + $('#textsize').textContent`);
      await key(page, '=');
      eq(await size(), '15px 15px 100%', 'the LaTeX is larger, the paper as it was');
      await key(page, '0');
      eq(await size(), '13.5px 13.5px 100%');
      await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf('The end.'); t.setSelectionRange(i, i); })()`);
      await ask(page, 'colour-blind');
      await page.typeKeys('Q');
      has(await page.eval(`$('#srcta').value`), 'QThe end.', 'typed where the cursor was');
      await page.key('z', { ctrl: true }); await sleep(100);
      await key(page, 'v');
      await page.waitFor(`!SRC.on && DIFF.on`, 5000, 'what changed is shown in the paper');
    },

    async 'reach: dark gives dark, LaTeX the LaTeX, the left column goes, and the switches say what they did'(env, page) {
      await start(env, page);
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
      eq(await ask(page, 'dark'), 'Dark colours');
      eq(await page.eval('themeNow()'), 'dark');
      await page.eval(`setTheme('auto')`);
      await key(page, 'g');
      eq(await page.eval('themeNow()'), 'dark', 'on a light screen the first press is seen');
      await ask(page, 'colour-blind'); has(await toasts(page), 'Colour-blind palette on');
      await ask(page, 'tints'); has(await toasts(page), 'Tints of results off');
      await page.eval(`toggleSidebar(true, false)`); await sleep(200);
      eq(await ask(page, 'left column'), 'Show or hide the left column');
      eq(await page.eval('sidebarOpen()'), false, 'hidden from the search');
      // wider, until there is no room: a step that says so did make the lines longer
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(300);
      let last = '';
      for (let k = 0; k < 14 && !last.includes('as long as'); k++) {
        const was = await page.eval(`$('#doc').clientWidth`);
        await page.eval(`$('#toasts').textContent = ''; ACTION_DEFS.find((d) => d[0] === 'wider')[4]()`); await sleep(120);
        last = await toasts(page);
        if (last.includes('Lines of')) eq(await page.eval(`$('#doc').clientWidth`) - was > 8, true, 'longer by more than nothing: ' + last);
      }
      has(last, 'as long as they can be', 'and at the end it is said');
      eq(await ask(page, 'latex'), 'LaTeX');
      await page.waitFor('SRC.on', 4000, 'the LaTeX');
    },

    async 'reach: with sheets of paper the names of the structure stand beside the sheet or in its margin, not across its edge'(env, page) {
      await start(env, page);
      await page.eval(`document.body.classList.contains('pages') || setView('pages'); setDetails(true)`);
      await page.waitFor(`!!document.querySelector('#doc .page') && !!document.querySelector('#structure .st-name')`, 6000, 'sheets and names');
      for (const width of [1000, 1280, 1700]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(500);
        eq(await page.eval(`(() => { const q = document.querySelector('#doc .page').getBoundingClientRect(); return [...document.querySelectorAll('#structure button')].map((e) => [e.getBoundingClientRect(), e.textContent])
          .filter(([r]) => r.width && [q.left, q.right].some((x) => r.left < x - 1 && r.right > x + 1)).map((x) => x[1]).join(); })()`), '', 'at ' + width);
      }
    },
  };
};
