// Tests of static/features/focus.js: F6, and the ring that shows where the keyboard is.
'use strict';
module.exports = ({ eq, has, sleep }) => {
  const where = (page) => page.eval(`(() => { const a = document.activeElement; for (const [s, n] of [['#sidebar', 'left'], ['#pdfside', 'pdf'], ['#panel', 'panel'], ['#banner', 'strip'], ['#bar', 'header'], ['#doc, #srcta', 'text']]) if (a.closest(s)) return n; return a.id || a.tagName; })()`);
  const go = async (page, back) => { await page.key('F6', back ? { shift: true } : {}); await sleep(40); return where(page); };
  const size = async (page, w, h = 800) => { await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(150); };
  // the ring of what has the focus: 2 px, and inside everything that clips it
  const ring = `(() => { const a = document.activeElement, r = a.getBoundingClientRect(), s = getComputedStyle(a), o = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth), n = a.id || a.className || a.tagName;
    if (s.outlineStyle === 'none' || parseFloat(s.outlineWidth) < 2) return n + ': no ring';
    const b = { left: r.left - o, right: r.right + o, top: r.top - o, bottom: r.bottom + o };
    if (b.left < -1 || b.right > innerWidth + 1 || b.top < -1 || b.bottom > innerHeight + 1) return n + ': out of the window';
    for (let p = a.parentElement; p && p !== document.body; p = p.parentElement) { if (getComputedStyle(p).overflow === 'visible') continue; const q = p.getBoundingClientRect(); if (b.left < q.left - 1 || b.right > q.right + 1 || b.top < q.top - 1 || b.bottom > q.bottom + 1) return n + ': cut by ' + (p.id || p.className); }
    return ''; })()`;
  return {
    async 'F6: round the parts and back, each as it was left, the cursor where it was'(env, page) {
      await size(page, 1400);
      await page.select('lazy dog', 'end');
      await page.eval(`toggleSidebar(true, false), openPanel('checks')`);
      eq(await go(page), 'left', 'the left column');
      await page.key('ArrowDown');
      eq(await go(page), 'panel', 'the right side');
      await page.key('Tab');
      const at = await page.eval(`document.activeElement.className + document.activeElement.textContent`);
      eq(await go(page), 'header', 'the header');
      eq(await go(page), 'text', 'the text again');
      await page.type(' indeed');
      has(await page.pageText(), 'lazy dog indeed', 'typing goes on at the cursor');
      eq(await go(page, true), 'header', 'back: the header');
      eq(await go(page, true), 'panel', 'back: the right side');
      eq(await page.eval(`document.activeElement.className + document.activeElement.textContent`), at, 'at the control that was left');
      eq(await go(page, true), 'left', 'back: the left column');
      eq(await go(page, true), 'text', 'and the text');
      await page.eval(`strip('t', 'A line', [['Do it', () => {}]])`);
      eq(await go(page, true), 'header'); eq(await go(page, true), 'strip', 'the strip has its turn');
      await page.eval(`unstrip('t'), closePanel(), toggleSidebar(false)`);
      await page.waitFor(`document.activeElement === document.body`, 3000, 'the focus is nowhere');
      eq(await go(page, true), 'text', 'from where the message was');
      eq(await go(page), 'header', 'what is not shown is passed over');
    },
    async 'F6: from the field of the chat, in the LaTeX view, and not out of a question'(env, page) {
      await page.select('brown');
      await page.key('c', { alt: true });
      await sleep(400);
      eq(await where(page), 'panel', 'Alt+C goes into the chat');
      eq(await go(page), 'header', 'out of its field');
      await page.eval(`toggleSource(true)`);
      await page.waitFor(`SRC.on && document.activeElement.id === 'srcta'`, 4000, 'the LaTeX');
      const a = await page.eval(`$('#srcta').setSelectionRange(12, 12), 12`);
      eq(await go(page, true), 'header', 'the header');
      eq(await go(page), 'text', 'the LaTeX again');
      eq(await page.eval(`$('#srcta').selectionStart`), a, 'its cursor');
      await page.eval(`toggleSource(false)`);
      await page.eval(`$('#help').click()`);
      await page.waitFor(`!$('#helpbox').hidden && $('#helpbox').contains(document.activeElement)`, 3000, 'Help');
      await page.key('F6');
      eq(await page.eval(`$('#helpbox').contains(document.activeElement)`), true, 'the dialog keeps the keyboard');
    },
    async 'panels opened from the keyboard take the focus, with the mouse the cursor stays; Esc gives it back'(env, page) {
      await page.select('lazy dog', 'end');
      await page.click('#reviewbtn');
      eq(await where(page), 'text', 'a click leaves the cursor in the text');
      await page.click('#reviewbtn');
      await page.eval(`GLOBAL_KEYS['C-M-X']()`);
      await page.waitFor(`$('#panel').contains(document.activeElement)`, 2000, 'its keys go into it');
      await page.key('Escape');
      eq(await where(page), 'text', 'Esc goes back');
      await page.type('!');
      has(await page.pageText(), 'lazy dog!', 'to the same place');
    },
    async 'the ring of the keyboard is 2 px and never cut, on every control, at three widths'(env, page) {
      const bad = new Set();
      for (const w of [1400, 1100, 900]) {
        await size(page, w);
        for (const panel of ['checks', 'chat', 'coauthors']) {
          await page.eval(`toggleSidebar(true, false), openPanel('${panel}'), strip('t', 'A line', [['Do it', () => {}]]), goPart('header')`);
          await sleep(200);
          await page.eval(`$('#menubtn').focus()`);
          for (const part of ['header', 'strip', 'left', 'panel']) {
            await page.eval(`goPart('${part}')`);
            const first = await page.eval(`(() => { window.__in = [...PARTS.find((p) => p.name === '${part}').box ? $(PARTS.find((p) => p.name === '${part}').box).querySelectorAll(FOCUSABLE) : []].filter((e) => shown(e) && !e.disabled && e.tabIndex >= 0); return __in.length; })()`);
            await page.key('F16');          // (the keyboard was used last: focus-visible)
            for (let i = 0; i < Math.min(first, 40); i++) { const r = await page.eval(`(__in[${i}].isConnected && shown(__in[${i}]) ? (__in[${i}].focus(), ${ring}) : '')`); if (r) bad.add(`${w} ${part} ${r}`); }
          }
        }
      }
      eq([...bad].join('; '), '', 'rings');
    },
    async 'narrow windows: nothing of the header, the left column or the strip sticks out, and the page is no wider than the window'(env, page) {
      const probe = `(() => { const W = document.documentElement.clientWidth, o = []; if (document.documentElement.scrollWidth > W) o.push('page ' + document.documentElement.scrollWidth);
        const all = [...document.querySelectorAll('#bar button, .sb-tabs button, #banner button, .panel-head button')].map((e) => [e, e.getBoundingClientRect()]).filter((x) => x[1].width > 2);
        for (const [e, r] of all) if (r.left < -1 || r.right > W + 1) o.push('out ' + (e.id || e.textContent));
        all.forEach(([a, r], i) => { for (const [b, q] of all.slice(i + 1)) if (!a.contains(b) && Math.min(r.right, q.right) - Math.max(r.left, q.left) > 2 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 2) o.push((a.id || a.textContent) + ' over ' + (b.id || b.textContent)); });
        return o.join('; '); })()`;
      await page.eval(`toggleSidebar(true, false), strip('t', 'PDF not built: body.tex line 4, a command is not defined.', [['Show', () => {}], ['Show the LaTeX', () => {}], ['What to do', () => {}]])`);
      for (const w of [1400, 1100, 900, 700, 520]) for (const js of ['closePanel()', `openPanel('checks')`, `closePanel(), setView('pages', false)`]) {
        await size(page, w, 700);
        await page.eval(js + ';0'); await sleep(120);
        eq(await page.eval(probe), '', `${w} ${js}`);
        await page.eval(`setView('continuous', false)`);
      }
    },
    async 'left column: History says when it could not be read, and Try again reads it'(env, page) {
      await page.eval(`window.__fetch = fetch, window.fetch = (u, o) => (String(u).startsWith('/api/history') ? Promise.resolve(new Response('{"error":"x"}', { status: 500 })) : __fetch(u, o)), showLeftTab('history')`);
      await page.waitFor(`/could not be read/.test($('#sb-pane').textContent)`, 4000, 'said');
      await page.eval(`window.fetch = __fetch, 0`);
      await page.click(`js:[...document.querySelectorAll('#sb-pane button')].find((b) => b.textContent === 'Try again')`);
      await page.waitFor(`/You have not saved in this program yet/.test($('#sb-pane').textContent)`, 4000, 'read');
      await page.eval(`showLeftTab('contents'), 0`);
    },
  };
};
