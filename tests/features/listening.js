// Tests of static/features/listening.js: the player, the words at the foot and
// the page that follows the sentence.  The voice is a stand-in: nothing sounds.
'use strict';
module.exports = ({ eq, has, sleep, visible, fakeSpeech }) => {
  const N = 40;
  const long = `\\section{Body}\\label{sec:body}\n` + Array.from({ length: N }, (_, i) =>
    `Paragraph ${i + 1} says that the adversary asks its queries one after the other. It then waits for the answer number ${i + 1} of the oracle, which is a string of $n$ bits. Nothing else happens in it.\n`).join('\n');
  async function open(env, page, h = 800, w = 1400, text = long) {
    env.write('sections/body.tex', text);
    await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await fakeSpeech(page);
    await page.waitFor(`document.querySelector('#doc').textContent.includes('Paragraph ${N}')`, 8000, 'the long paper');
    await sleep(300);
  }
  const at = (page) => page.eval(`(() => { const n = TTS.now(); if (!n) return null; const r = n.range.getClientRects()[0], foot = $('#said').getBoundingClientRect(), p = $('#player').getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, all: n.range.getBoundingClientRect().bottom, from: p.bottom, foot: foot.top, footH: foot.height, bars: $('#ttsmark').children.length, words: $('#said .said-words').textContent, text: n.text, y: scrollY, away: LISTEN.away }; })()`);
  const wheel = (page, dy) => page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 700, y: 400, deltaX: 0, deltaY: dy });
  const shown = (a, what) => {
    eq(a.top >= a.from && a.bottom <= a.from + (a.foot - a.from) * 0.62 && a.all <= a.foot, true, `${what}: in view, in the upper part (${JSON.stringify(a)})`);
    eq(a.bars > 0, true, `${what}: marked`);
    eq(a.words.replace(/\s/g, ''), a.text.replace(/\s/g, ''), `${what}: its words at the foot`);
  };
  return {
    async 'listening: the sentence stays in view through twenty paragraphs, its words at the foot, and the header does not move'(env, page) {
      await open(env, page);
      const header = `JSON.stringify([...document.querySelectorAll('#bar > *, #words-row > button, #play')].map((e) => Math.round(e.getBoundingClientRect().left)))`;
      const before = await page.eval(header);
      await page.select('Paragraph 1 says', 'start');
      await page.key('r', { alt: true });
      await sleep(400);
      eq(await page.eval(header), before, 'nothing in the header moved');
      const first = await at(page);
      eq(first.footH, 72, 'the height of the foot');
      let moves = 0, y = first.y;
      for (let i = 0; i < 45; i++) {
        await page.eval(`__fake.finish()`);
// a smooth scroll starts late on a loaded machine: it has two seconds to arrive, and then has to stay
        for (let t = 0; t < 14; t++) { const a = await at(page); if (a.top >= a.from && a.bottom <= a.from + (a.foot - a.from) * 0.62) break; await sleep(150); }
        await page.waitFor(`(() => { const a = scrollY; return new Promise((r) => setTimeout(() => r(scrollY === a), 100)); })()`, 3000, 'the page to stand still');
        const a = await at(page);
        shown(a, 'sentence ' + (i + 2));
        if (a.y !== y) moves++;
        y = a.y;
      }
      eq(moves > 2 && moves < 20, true, `the page moves now and then, not with each sentence (${moves})`);
      await page.key('s', { alt: true });
      eq(await page.eval(visible('#said')), false, 'the foot goes with Stop');
      eq(await page.eval(header), before, 'nor on Stop');
    },

    async 'listening: a caret far off is brought into view when Read is pressed, with its sentence marked'(env, page) {
      await open(env, page);
      await page.select('Paragraph 30 says', 'start');
      await page.eval(`scrollTo(0, 0)`);
      await sleep(200);
      await page.key('r', { alt: true });
      await sleep(900);
      const a = await at(page);
      has(a.text, 'Paragraph 30', 'from the cursor');
      shown(a, 'far off');
    },

    async 'listening: a game that was never built is marked and brought into view when it is announced'(env, page) {
      const game = `\\begin{figure}\n\\centering\n\\procedure{$\\mathsf{G}_0$}{b \\sample \\{0,1\\} \\\\ \\pcreturn b}\n\\caption{A game.}\n\\end{figure}\n\n`;
      await open(env, page, 800, 1400, long.replace('Paragraph 20 says', () => 'Before the game.\n\n' + game + 'Paragraph 20 says'));
      await page.waitFor(`document.querySelector('.game-preview')`, 8000, 'the game');
      await sleep(300);
      await page.select('Before the game', 'start');
      await page.key('r', { alt: true });
      await sleep(400);
      for (let i = 0; i < 4 && !/^Figure/.test((await at(page)).text); i++) { await page.eval(`__fake.finish()`); await sleep(400); }
      await sleep(900);
      const a = await at(page);
      has(a.text, 'Figure 1', 'the game is announced');
      eq(a.bars > 0, true, 'marked');
      eq(await page.eval(`(() => { const g = document.querySelector('.game-preview').getBoundingClientRect(), n = TTS.now().range.getBoundingClientRect(); return n.height > 20 && Math.abs(n.top - g.top) < 4 && g.top > 0 && g.bottom < innerHeight; })()`), true, 'the game itself, in view');
    },

    async 'listening: the mark ends with the column where a formula breaks over two lines'(env, page) {
      await open(env, page, 800, 1400, long.replace('Paragraph 2 says that', () => 'Paragraph 2 says $a_1 + b_1 + c_1 + d_1 + e_1 + f_1 + g_1 + h_1 + a_2 + b_2 + c_2 + d_2 + e_2 + f_2 + g_2 + h_2 + a_3 + b_3 + c_3 + d_3 + e_3 \\le q$ and that'));
      await page.waitFor(`[...document.querySelectorAll('#doc .math')].some((m) => m.getClientRects().length > 1)`, 8000, 'a formula over two lines');
      await page.select('Paragraph 2 says', 'start');
      await page.key('r', { alt: true });
      await sleep(900);
      const m = await page.eval(`(() => { const p = TTS.now().seg.edit.getBoundingClientRect(), b = [...$('#ttsmark').children].map((x) => x.getBoundingClientRect()); return { n: b.length, over: Math.max(...b.map((x) => x.right)) - p.right, first: b[0].right - p.right }; })()`);
      eq(m.n >= 3 && m.over < 4 && m.first > -40, true, 'each line of the text is marked, none beyond the column ' + JSON.stringify(m));
    },

    async 'listening: no style rule makes the browser go through the whole paper when a label changes'(env, page) {
      const bad = await page.eval(`(() => { const out = []; const walk = (o) => { for (const r of o.cssRules) { if (r.selectorText) { for (const s of r.selectorText.split(/,(?![^(]*\\))/)) if (/^\\s*(html|body|:root)[^ ]*:has\\((?!\\s*>)/.test(s) && /[ >]\\*\\s*$/.test(s)) out.push(s.trim()); } else if (r.cssRules) walk(r); } }; for (const x of document.styleSheets) walk(x); return out.join(' | '); })()`);
      eq(bad, '', 'see Typing in docs/development.md');
    },

    async 'listening: who scrolls away stays there while it reads on, and one button leads back'(env, page) {
      await open(env, page);
      await page.select('Paragraph 2 says', 'start');
      await page.key('r', { alt: true });
      await sleep(400);
      for (let i = 0; i < 8; i++) { await wheel(page, 300); await sleep(30); }
      await sleep(500);
      const y = await page.eval('scrollY');
      for (let i = 0; i < 4; i++) { await page.eval(`__fake.finish()`); await sleep(450); }
      eq(await page.eval('scrollY'), y, 'the page stays where the author is');
      eq(await page.eval(visible('.said-back')), true, 'the way back is offered');
      await page.click('.said-back');
      await sleep(1000);
      shown(await at(page), 'back');
      eq(await page.eval(visible('.said-back')), false, 'and no longer offered');
      await page.eval(`__fake.finish()`);
      await sleep(900);
      shown(await at(page), 'it follows again');
      // away again: the next sentence, asked for with a key, comes into view
      for (let i = 0; i < 8; i++) { await wheel(page, 300); await sleep(30); }
      await sleep(500);
      await page.key('ArrowRight', { alt: true, shift: true });
      await sleep(1000);
      shown(await at(page), 'after Alt+Shift+Right');
    },

    async 'listening: the page keeps still while a word is typed elsewhere in view'(env, page) {
      await open(env, page);
      await page.select('Paragraph 1 says', 'start');
      await page.key('r', { alt: true });
      await sleep(400);
      await page.select('Paragraph 2 says', 'end');
      const y = await page.eval('scrollY');
      for (const c of ' in short words') {
        await page.key(c);
        await page.eval(`TTS.speaking() && __fake.finish()`);
        eq(await page.eval('scrollY'), y, 'no move under the hands');
      }
      has(await page.pageText(), 'Paragraph 2 says in short words', 'every letter arrived');
    },

    async 'listening: sentence before and after on both pairs of keys; pause names its key; Read pauses'(env, page) {
      await open(env, page);
      await page.select('Paragraph 5 says', 'start');
      await page.key('r', { alt: true });
      const text = () => page.eval(`TTS.now() && TTS.now().text`);
      const one = await text();
      await page.key('ArrowRight', { alt: true, shift: true });
      const two = await text();
      has(two, 'It then waits for the answer number 5', 'the next');
      await page.key('ArrowRight', { alt: true, ctrl: true });
      has(await text(), 'Nothing else', 'the one after');
      await page.key('ArrowLeft', { alt: true, ctrl: true });
      eq(await text(), two, 'back');
      await page.key('ArrowLeft', { alt: true, shift: true });
      eq(await text(), one, 'and back');
      await page.key('p', { alt: true });
      has(await page.eval(`$('#said .said-head').textContent`), 'Paused· Alt+P goes on', 'what the key does');
      eq(await page.eval(`getComputedStyle(document.querySelector('#pause .i-go')).display !== 'none' && getComputedStyle(document.querySelector('#pause .i-pause')).display === 'none'`), true, 'a triangle while paused');
      await page.key('p', { alt: true });
      eq(await page.eval(`TTS.speaking()`), true, 'on');
      await page.click('#play');
      eq(await page.eval(`TTS.now().paused`), true, 'Read pauses while it reads');
      await page.click('#stop');
      eq(await page.eval(`TTS.now()`), null, 'stopped');
      eq(await page.eval(`dirtyBlocks().length`).catch(() => 0), 0, 'nothing edited');
    },

    async 'listening: faster and slower in the player, and Voice opens its page'(env, page) {
      await open(env, page);
      await page.select('Paragraph 5 says', 'start');
      await page.click('#play');
      const box = `JSON.stringify([...document.querySelectorAll('#player button')].map((e) => Math.round(e.getBoundingClientRect().left)))`;
      const before = await page.eval(box);
      await page.click('#ttsfaster');
      await page.click('#ttsfaster');
      eq(await page.eval(`$('#ttsrate').textContent + ' ' + $('#rateval').textContent + ' ' + localStorage.getItem('rate')`), '1.2× 1.2× 1.2', 'faster, and kept');
      eq(await page.eval(`Math.abs(__fake.cur.rate - 1.2) < 0.001`), true, 'the voice reads faster');
      await page.click('#ttsslower');
      eq(await page.eval(`$('#ttsrate').textContent`), '1.1×', 'slower');
      await page.key('p', { alt: true });
      eq(await page.eval(box), before, 'no button moved');
      await page.click('#ttsopts');
      await page.waitFor(`!$('#settings').hidden && $('#voice').getClientRects().length > 0`, 3000, 'the page of the voice');
    },

    async 'listening: a slow voice says so after a moment, a fast one does not'(env, page) {
      await open(env, page);
      await page.eval(`(() => { const real = window.fetch; window.__wait = 1500; window.fetch = (u, o) => String(u).startsWith('/api/tts') ? new Promise((r) => setTimeout(() => r(new Response('{}', { status: 500 })), __wait)) : real(u, o);
        $('#voice').append(new Option('Slow', 'test|slow')); $('#voice').value = 'test|slow'; })()`);
      await page.select('Paragraph 5 says', 'start');
      await page.key('r', { alt: true });
      eq(await page.eval(`$('#tts-state').textContent`), 'Reading', 'not at once');
      await sleep(600);
      eq(await page.eval(`$('#tts-state').textContent`), 'Loading the voice…', 'after a moment');
      eq(await page.eval(`$('#tts-state').scrollWidth <= $('#tts-state').clientWidth`), true, 'not cut off');
      await page.key('s', { alt: true });
    },

    async 'listening: the player and the foot at 900 px, beside a panel and with the left column'(env, page) {
      await open(env, page, 700, 900);
      await page.select('Paragraph 5 says', 'start');
      await page.key('r', { alt: true });
      await sleep(300);
      for (const panel of ['', 'chat']) {
        if (panel) { await page.eval(`openPanel('chat')`); await sleep(500); }
        const out = await page.eval(`[...document.querySelectorAll('#player button, #said p')].filter((e) => { const r = e.getBoundingClientRect(); const o = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return r.width && (r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || !(o && (e.contains(o) || o.contains(e)))); }).map((e) => e.id || e.className)`);
        eq(out.length, 0, `${panel || 'alone'}: covered or outside: ${out}`);
      }
    },

    async 'listening: with the caret in a caption it reads the caption, above or below its figure'(env, page) {
      await open(env, page, 800, 1400, long + '\n\\begin{table}\n\\caption{The sizes of all keys. Smaller is better.}\n\\begin{tabular}{ll}a & b\\\\ c & d\\end{tabular}\n\\end{table}\n\n\\begin{figure}\n\\begin{tabular}{l}x\\end{tabular}\n\\caption{The way of the messages. It is short.}\n\\end{figure}\n');
      await page.select('Paragraph 3 says', 'start');
      for (const [mark, want] of [['The sizes', 'The sizes of all keys.'], ['Smaller', 'Smaller is better.'], ['The way of', 'The way of the messages.'], ['It is short', 'It is short.']]) {
        await page.select(mark, 'end');
        await page.key('r', { alt: true });
        await page.waitFor(`!!TTS.now()`, 3000, 'reading');
        eq(await page.eval(`TTS.now().text`), want, 'from the caption');
        await page.key('s', { alt: true });
      }
    },
    async 'listening: no voice that sends the text away is taken without a choice, and a late list changes nothing'(env, page) {
      await open(env, page);
      const got = await page.eval(`(async () => { const real = window.fetch; window.__sent = [];
        let list = [{ engine: 'edge', voice: 'en-X', label: 'Edge: X' }];
        window.fetch = (u, o) => { u = String(u); if (u.startsWith('/api/tts')) __sent.push(u); return u.startsWith('/api/voices') ? Promise.resolve(new Response(JSON.stringify(list))) : real(u, o); };
        localStorage.removeItem('voice');
        await TTS.loadServerVoices(); const online = $('#voice').value;
        list = [...list, { engine: 'piper', voice: 'p', label: 'Piper' }];
        await TTS.loadServerVoices(); return { online, own: $('#voice').value }; })()`);
      eq(got.online, '', 'only online voices: none is taken');
      eq(got.own, 'piper|p', 'one on this computer is');
      await page.eval(`$('#voice').value = ''; 0`);
      await page.select('Paragraph 5 says', 'start');
      await page.key('r', { alt: true });
      await page.waitFor(`/none is installed on this computer/.test($('#banner').textContent)`, 2000, 'the question');
      eq(await page.eval(`TTS.now()`), null, 'nothing is read');
      eq(await page.eval(`__sent.length`), 0, 'nothing was sent');
      // a browser with online voices only: none of them either, and how to get one of this computer
      eq(await page.eval(`(async () => { window.__fetch = window.fetch; window.fetch = (u, o) => (String(u).startsWith('/api/voices') ? Promise.resolve(new Response('[]')) : __fetch(u, o)); __fake.voices = [{ name: 'Google UK English', lang: 'en-GB', localService: false }]; await TTS.loadServerVoices(); return $('#voice').value; })()`), '', 'nor one of the browser that is online');
      await page.eval(`openSettings('voice')`);
      await page.waitFor(`/No voice is installed on this computer[^]*get_voices.py/.test((document.querySelector('[data-page="voice"] .emptystate:not([hidden])') || {}).textContent)`, 3000, 'how to install one');
      await page.key('Escape');
      await page.eval(`window.fetch = __fetch; 0`);
      await page.select('Paragraph 5 says', 'start');
      // a voice of the browser reads, and the list comes again
      await page.eval(`(() => { __fake.voices = [{ name: 'Fake', lang: 'en-US' }]; TTS.fillVoices(); $('#voice').value = 'browser|Fake'; window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } }; })()`);
      await page.key('r', { alt: true });
      await page.eval(`TTS.loadServerVoices()`);
      eq(await page.eval(`$('#voice').value`), 'browser|Fake', 'the voice that reads stays');
      await page.eval(`__fake.finish()`);
      eq(await page.eval(`__sent.length`), 0, 'and still nothing was sent');
    },

    async 'listening: a sentence with \\% \\& \\# is marked, and so is one between comments'(env, page) {
      env.write('sections/body.tex', '\\section{Body}\\label{sec:body}\nFirst one. It holds 50\\% of the keys, R\\&D and item \\#3 of the list. % a remark\nThen comes % another\nthe last one.\n');
      await fakeSpeech(page);
      await page.waitFor(`document.querySelector('#doc').textContent.includes('the last one')`, 8000, 'the text');
      await page.select('First one', 'start');
      await page.key('r', { alt: true });
      for (const want of ['First one.', 'It holds 50% of the keys, R&D and item #3 of the list.', 'Then comes the last one.']) {
        await sleep(150);
        eq((await page.eval(`TTS.now().text`)).replace(/\s+/g, ' '), want, 'said');
        eq(await page.eval(`$('#ttsmark').children.length > 0`), true, 'marked: ' + want);
        await page.eval(`__fake.finish()`);
      }
    },

    // ---- revising while listening
    async 'listening: the first letter pauses, Alt+P goes on from the start of the changed sentence, and no word is lost'(env, page) {
      const S = ['Alpha one is here.', 'Beta two is here.', 'Gamma three is here.', 'Delta four is here.', 'Epsilon five is here.'];
      env.write('sections/body.tex', `\\section{Body}\\label{sec:body}\n${S.slice(0, 3).join(' ')}\n\n${S.slice(3).join(' ')}\n`);
      await fakeSpeech(page);
      await page.waitFor(`document.querySelector('#doc').textContent.includes('Epsilon')`, 8000, 'the text');
      const now = () => page.eval(`(TTS.now() || { text: '' }).text.trim()`);
      const go = () => page.eval(`$('#said .said-go').textContent`);
      await page.select('Alpha', 'start');
      await page.key('r', { alt: true });
      await page.eval(`__fake.finish(); __fake.finish()`);
      eq(await now(), S[2], 'the third is read');
      // the sentence before is repaired
      await page.select('two is', 'start');
      await page.type('q');
      eq(await page.eval(`TTS.speaking()`), false, 'paused at the first letter');
      await page.type('uite ');
      await sleep(300);
      eq(await now(), 'Beta quite two is here.', 'the changed sentence is marked');
      has(await go(), 'goes on from the changed sentence', 'the foot says so');
      const n = await page.eval(`__fake.spoken.length`);
      await page.key('p', { alt: true });
      for (let i = 0; i < 3; i++) await page.eval(`__fake.finish()`);
      eq((await page.eval(`__fake.spoken`)).slice(n).map((x) => x.trim()).join('|'), ['Beta quite two is here.', S[2], S[3], S[4]].join('|'), 'read from there on');
      // a sentence deleted before the one that is read, then a new paragraph in the middle, at once followed by Alt+P
      await page.select('Delta four is here. ');
      await page.key('Backspace');
      await sleep(250);
      eq(await now(), S[4], 'what is left of the paragraph');
      await page.select('five is', 'start');
      await page.key('Enter');
      const m = await page.eval(`__fake.spoken.length`);
      await page.key('p', { alt: true });
      await page.eval(`__fake.finish()`);
      eq((await page.eval(`__fake.spoken`)).slice(m).map((x) => x.trim()).join('|').replace(/[.\s]*\|[.\s]*/, ' '), 'Epsilon five is here.', 'both halves of the split sentence');
      await page.key('z', { ctrl: true });
      eq(await page.eval(`TTS.speaking()`), false, 'an undo pauses too');
      await page.key('z', { ctrl: true });
      await sleep(250);
      eq(await now(), S[3], 'the sentence that came back is next');
      await page.save();
      eq(env.read('sections/body.tex'), `\\section{Body}\\label{sec:body}\n${S[0]} Beta quite two is here. ${S[2]}\n\n${S.slice(3).join(' ')}\n`, 'the file');
    },

    async 'listening: a change far away does not move the reader back'(env, page) {
      await open(env, page);
      await page.select('Paragraph 9 says', 'start');
      await page.key('r', { alt: true });
      const was = await page.eval(`TTS.now().text`);
      await page.select('Paragraph 2 says', 'start');
      await page.type('Now ');
      await sleep(300);
      eq(await page.eval(`TTS.now().text + TTS.now().paused`), was + 'true', 'paused where it was');
      await page.key('p', { alt: true });
      eq(await page.eval(`TTS.now().text`), was, 'and goes on there');
      await page.save();
      eq(await page.eval(`TTS.speaking()`), true, 'a save does not pause');
      await page.key('e', { ctrl: true, alt: true });
      await page.waitFor(`SRC.on`, 3000, 'the LaTeX view');
      eq(await page.eval(`TTS.speaking()`), true, 'nor does the LaTeX view');
      await page.eval(`$('#srcta').focus()`);
      await page.type('%');
      eq(await page.eval(`TTS.speaking()`), false, 'a letter typed there does');
    },

    async 'listening: Alt+T leaves a hole after the sentence being read, Enter goes on, one undo takes it away'(env, page) {
      const src = '\\section{Body}\\label{sec:body}\nAlpha one is here. \\emph{Beta two is here.} Gamma three\nis here.\nDelta four is here.\n\nLast words.\n';
      env.write('sections/body.tex', src);
      await fakeSpeech(page);
      await page.waitFor(`document.querySelector('#doc').textContent.includes('Last words')`, 8000, 'the text');
      await page.select('Alpha', 'start');
      await page.key('r', { alt: true });
      await page.eval(`__fake.finish()`);
      await page.key('t', { alt: true });
      eq(await page.eval(`TTS.speaking()`), false, 'the voice waits');
      has(await page.eval(`$('#said .said-go').textContent`), 'Enter ends the note', 'the foot says how it ends');
      await page.type('check this');
      await page.key('Enter');
      eq(await page.eval(`TTS.speaking()`), true, 'and goes on');
      await page.eval(`__fake.finish()`);
      eq((await page.eval(`TTS.now().text`)).trim().replace(/\s+/g, ' '), 'Gamma three is here.', 'the hole is not read');
      await page.key('t', { alt: true });
      await page.type('and this');
      await page.key('Enter');
      await page.eval(`__fake.finish(); __fake.finish()`);
      await page.key('t', { alt: true });
      await page.type('last');
      await page.key('s', { alt: true });
      await page.save();
      eq(env.read('sections/body.tex'), '\\section{Body}\\label{sec:body}\nAlpha one is here. \\emph{Beta two is here.} % TODO: check this\nGamma three\nis here. % TODO: and this\nDelta four is here.\n\nLast words. % TODO: last\n', 'the file');
      for (let i = 0; i < 9 && await page.eval(`!!document.querySelector('#doc .hole')`); i++) await page.key('z', { ctrl: true });
      await page.save();
      eq(env.read('sections/body.tex'), src, 'undone');
    },

    async 'listening: Alt+T with a formula box open keeps the formula and puts the note in the text'(env, page) {
      env.write('sections/body.tex', '\\section{Body}\\label{sec:body}\nWe see that $a+b$ holds here. Last words.\n');
      await fakeSpeech(page);
      await page.waitFor(`document.querySelector('#doc').textContent.includes('Last words')`, 8000, 'the text');
      await page.select('We see', 'start');
      await page.key('r', { alt: true });
      await page.click(`js:[...document.querySelectorAll('#doc .math')].find((m) => /a\\+b/.test(m.dataset.src))`);
      await page.waitFor(`!$('#drawer').hidden`, 3000, 'the formula box');
      await page.key('End');
      await page.key('+'); await page.key('c');
      eq(await page.eval(`TTS.speaking()`), false, 'typing in the box pauses');
      await page.key('p', { alt: true });
      eq(await page.eval(`TTS.speaking() && $('#drawer').hidden`), true, 'Alt+P in the box goes on');
      has(await page.eval(`TTS.now().text`), 'plus c', 'with the formula as typed');
      await page.click(`js:[...document.querySelectorAll('#doc .math')].find((m) => /a\\+b/.test(m.dataset.src))`);
      await page.waitFor(`!$('#drawer').hidden`, 3000, 'the formula box again');
      await page.key('t', { alt: true });
      for (const c of 'check') await page.key(c);
      await page.key('Enter');
      await page.key('s', { alt: true });
      await page.save();
      eq(env.read('sections/body.tex'), '\\section{Body}\\label{sec:body}\nWe see that $a+b+c$ holds here. % TODO: check\nLast words.\n', 'the file');
    },

    async 'listening: at 900 px with a panel open the whole player is in the window'(env, page) {
      await open(env, page, 700, 900);
      await page.select('Paragraph 1 says', 'start');
      await page.key('r', { alt: true });
      for (const p of ['chat', 'checks']) {
        await page.eval(`openPanel('${p}'); 0`);
        await sleep(400);
        const b = await page.eval(`(() => { const p = $('#player').getBoundingClientRect(), q = $('#panel').getBoundingClientRect(), h = document.elementFromPoint(p.left + 16, p.top + p.height / 2); return { left: p.left, right: p.right, panel: q.left, top: p.top, prev: !!(h && h.closest('#tts-prev')) }; })()`);
        eq(b.left >= 0 && b.right <= 900 && b.prev, true, p + ': ' + JSON.stringify(b));
      }
    },

    async 'listening: while a heading is read, Alt+T puts the hole in the paragraph after it; without reading, at the cursor'(env, page) {
      await fakeSpeech(page);
      await page.select('Details', 'start');
      await page.key('r', { alt: true });
      await page.key('t', { alt: true });
      has(await page.eval(`$('#toast') ? $('#toast').textContent : document.body.textContent`), 'after the heading', 'says where');
      eq(await page.eval(`!!document.querySelector('#doc h1 .hole, #doc h2 .hole, #doc .heading .hole')`), false, 'not in the heading');
      eq(await page.eval(`document.querySelectorAll('#doc .hole').length`), 1, 'one hole');
      await page.key('s', { alt: true });
      await page.select('lazy dog', 'end');
      await page.key('t', { alt: true });
      await page.type('why');
      await page.save();
      has(env.read('main.tex'), 'lazy dog % TODO: why\n.', 'at the cursor');
    },

    async 'listening: while the name of a theorem is read, a comment is on the statement and a hole begins it'(env, page) {
      env.write('sections/body.tex', '\\section{Body}\\label{sec:body}\nBefore it.\n\n\\begin{lemma}[Switching]\\label{lem:sw}\nThe bound holds. It is tight.\n\\end{lemma}\n');
      await fakeSpeech(page);
      await page.waitFor(`document.querySelector('#doc').textContent.includes('It is tight')`, 8000, 'the text');
      await page.select('Before it', 'start');
      await page.key('r', { alt: true });
      await page.eval(`__fake.finish()`);
      has(await page.eval(`TTS.now().text`), 'Switching', 'the name is read');
      await page.key('c', { ctrl: true, alt: true, shift: true });
      eq(await page.eval(`String(CO.writing.at.quote) + CO.writing.at.block.includes('The bound holds')`), 'undefinedtrue', 'on the statement');
      await page.key('Escape');
      await page.key('p', { alt: true });
      await page.key('t', { alt: true });
      await page.type('name');
      await page.save();
      const t = env.read('sections/body.tex');
      eq(/\\label\{lem:sw\}\s*% TODO: name\nThe bound holds\. It is tight\.\n\\end\{lemma\}\n$/.test(t), true, 'the file: ' + t);
    },

    async 'listening: a comment and Alt+A take the sentence being read, or what the author selected since'(env, page) {
      await open(env, page);
      await page.select('Paragraph 5 says', 'start');
      await page.key('r', { alt: true });
      await page.eval(`__fake.finish()`);
      const said = 'It then waits for the answer number 5 of the oracle, which is a string of $n$ bits.';
      await page.key('c', { ctrl: true, alt: true, shift: true });
      eq(await page.eval(`TTS.speaking()`), false, 'the voice waits');
      eq(await page.eval(`CO.writing.at.quote`), said, 'the comment is on the sentence');
      await page.key('Escape');
      await page.key('p', { alt: true });
      await page.key('a', { alt: true });
      eq(await page.eval(`CHAT.context.map((c) => c.text).join('|')`), said, 'the chat has the sentence');
      eq(await page.eval(`TTS.speaking()`), false, 'and the voice waits');
      await page.key('p', { alt: true });
      await page.select('Paragraph 6 says');
      await page.key('a', { alt: true });
      eq(await page.eval(`CHAT.context[1].text`), 'Paragraph 6 says', 'a selection made since goes first');
      eq(env.read('sections/body.tex'), long, 'the paper is as it was');
    },
  };
};
