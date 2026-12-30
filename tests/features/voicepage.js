// Tests of Settings, Reading aloud (static/features/voicepage.js): a phrase to
// try, the words of the macros, what is read, and what may leave the computer.
// The voices are stand-ins: nothing sounds and nothing is sent.
'use strict';
const path = require('path');
module.exports = ({ eq, has, hasNot, sleep, visible, fakeSpeech, MAIN }) => {
  const CONFIG = path.join('..', 'state', 'config.json');
  const DEFS = String.raw`\newcommand{\A}{\mathcal{A}}
\newcommand{\Adv}[2]{\mathbf{Adv}^{\mathsf{#1}}(#2)}
\newcommand{\Win}[2]{\mathsf{Win}_{#1}(#2)} % say: the event that #2 wins against #1
`;
  const BODY = String.raw`\section{Body}\label{sec:body}
We bound $\Adv{sw}{\A}$ here. Some use $\Win{F}{\A}$ instead\footnote{Not in the \emph{old} text. Nor in the new.}. Then
\[ x = y + 1. \]
Old work~\cite{knuth} did so. The end is near.
`;
  async function open(env, page) {
    env.write('main.tex', MAIN.replace('\\begin{document}', () => DEFS + '\\begin{document}'));
    env.write('sections/body.tex', BODY);
    await fakeSpeech(page);
    await page.waitFor(`document.querySelector('#doc').textContent.includes('The end is near')`, 8000, 'the text');
    await sleep(200);
  }
  const settings = async (page) => { await page.eval(`openSettings('voice'); 0`); await page.waitFor(visible('#voicephrase'), 3000, 'the page'); };
  const said = (page) => page.eval(`TTS.build(0).map((x) => x.text).join(' ')`);
  const row = (name) => `[...document.querySelectorAll('.saymacro')].find((r) => r.dataset.name === ${JSON.stringify(name)})`;
  const press = async (page, target) => { await page.eval(`(${target}).focus(); 0`); await page.key('Enter'); };
  // an online voice, chosen; what would be sent is kept in __sent and gets no answer
  const online = (page) => page.eval(`(() => { const real = window.fetch; window.__sent = [];
    window.fetch = (u, o) => { u = String(u); if (u.startsWith('/api/tts')) { __sent.push(decodeURIComponent(u)); return new Promise(() => {}); } return real(u, o); };
    $('#voice').append(new Option('Edge: Sonia', 'edge|en-GB-Sonia')); $('#voice').value = 'edge|en-GB-Sonia'; })()`);
  const sent = (page) => page.eval(`__sent.length`);
  const question = (page) => page.waitFor(`!$('#askbox').hidden`, 3000, 'the question');

  return {
    async 'voicepage: a phrase is said as the paper would be, with its macros'(env, page) {
      await open(env, page);
      await settings(page);
      has(await page.eval(`$('#voicesaid').textContent`), 'The advantage is at most q squared over 2 to the n.');
      await page.eval(`$('#voicephrase').focus(); $('#voicephrase').select(); 0`);
      await page.type('Now $\\Adv{sw}{\\A}$ is small.');
      has(await page.eval(`$('#voicesaid').textContent`), 'Now the advantage of A in the game sw is small.');
      await page.key('Enter');
      eq(await page.eval(`__fake.spoken.join('|')`), 'Now the advantage of A in the game sw is small.', 'only the phrase is spoken');
      eq(await page.eval(`$('#voicetry').textContent`), 'Stop');
      await page.eval(`__fake.finish()`);
      eq(await page.eval(`$('#voicetry').textContent`), 'Hear it');
      has(await page.eval(`$('#voiceleaves').textContent`), 'Nothing. The voice runs on this computer.');
      eq(env.read('sections/body.tex'), BODY, 'the paper');
    },

    async 'voicepage: a macro gets words of the author, kept for the paper and not in its files'(env, page) {
      await open(env, page);
      const main = env.read('main.tex');
      await settings(page);
      has(await page.eval(`${row('\\Win')}.textContent`), 'the event that A wins against F');
      has(await page.eval(`${row('\\Win')}.textContent`), 'From “% say:”');
      await press(page, `${row('\\Adv')}.querySelector('button')`);
      const input = `document.querySelector('.saymacro.open input')`;
      eq(await page.eval(`${input}.value`), 'the advantage of #2 in the game #1', 'the change begins with the words of now');
      eq(await page.eval(`document.activeElement === ${input}`), true, 'ready to type');
      await page.type('nothing');
      await page.key('Escape');
      eq(await page.eval(`!$('#settings').hidden && !document.querySelector('.saymacro.open')`), true, 'Esc leaves the line and not Settings');
      has(await said(page), 'the advantage of A in the game sw');
      await press(page, `${row('\\Adv')}.querySelector('button')`);
      await page.type('how well #2 does in #1');
      await page.key('Enter');
      await page.waitFor(`!document.querySelector('.saymacro.open') && ${row('\\Adv')}.textContent.includes('Your words')`, 3000, 'kept');
      has(await page.eval(`${row('\\Adv')}.textContent`), 'how well A does in sw');
      has(await said(page), 'We bound how well A does in sw here.');
      eq(JSON.parse(env.read(CONFIG)).speech.macros['\\Adv'], 'how well #2 does in #1', 'in the settings of the paper');
      eq(env.read('main.tex'), main, 'main.tex'); eq(env.read('sections/body.tex'), BODY, 'body.tex');
      await fakeSpeech(page);                  // the page is loaded again
      has(await said(page), 'We bound how well A does in sw here.', 'still so');
      await settings(page);
      await press(page, `${row('\\Adv')}.querySelector('button')`);
      await page.eval(`[...document.querySelectorAll('.saymacro.open button')].find((b) => /usual/.test(b.textContent)).focus(); 0`);
      await page.key('Enter');
      await page.waitFor(`${row('\\Adv')} && ${row('\\Adv')}.textContent.includes('the advantage of A')`, 3000, 'the usual words');
      eq(JSON.parse(env.read(CONFIG)).speech, undefined, 'nothing is left of it');
    },

    async 'voicepage: equations, citations and footnotes are read or left out as chosen'(env, page) {
      await open(env, page);
      const all = await said(page);
      has(all, 'x equals y plus 1'); has(all, 'with a footnote'); hasNot(all, 'Not in the old text'); has(all, 'cit');
      await settings(page);
      for (const name of ['Displayed equations', 'Citations', 'Footnotes']) {
        await page.eval(`[...document.querySelectorAll('#voicereads .switch')].find((b) => b.textContent === '${name}').focus(); 0`);
        await page.key(' ');
      }
      const now = await said(page);
      hasNot(now, 'x equals y plus 1'); has(now, 'an equation'); hasNot(now, 'cit');
      has(now, 'footnote: Not in the old text, Nor in the new, end of the footnote');
      await fakeSpeech(page);
      eq(await said(page), now, 'kept');
      eq(env.read('sections/body.tex'), BODY, 'the paper');
    },

    async 'voicepage: an online voice gets the text of a paper after a yes, asked once'(env, page) {
      await open(env, page);
      await online(page);
      await page.select('We bound', 'start');
      await page.key('r', { alt: true });
      await question(page);
      has(await page.eval(`$('#askbox').textContent`), 'Send the text of this paper to Microsoft?');
      await page.key('Escape');
      await sleep(200);
      eq(await sent(page), 0, 'nothing is sent on Esc'); eq(await page.eval(`TTS.now()`), null, 'nor read');
      // the server refuses too; a phrase typed in Settings is not the paper's (and online voices are off in tests)
      const ask = (more) => page.eval(`(async () => { const f = document.createElement('iframe'); document.body.append(f); const r = await f.contentWindow.fetch(location.origin + '/api/tts?engine=edge&voice=x&text=hello${more}'); const t = r.status + ' ' + await r.text(); f.remove(); return t; })()`);
      has(await ask(''), '403'); has(await ask('&try=1'), 'online voices are off');
      await page.key('ArrowRight', { alt: true, shift: true }).catch(() => {});
      await page.eval(`TTS.next(); 0`);
      await question(page);
      await page.key('Escape');
      eq(await sent(page), 0, 'the next sentence asks as well');
      await page.select('We bound', 'start');
      await page.key('r', { alt: true });
      await question(page);
      await page.key('Enter');
      await page.waitFor(`__sent.length > 0`, 3000, 'reading');
      has(await page.eval(`__sent[0]`), 'We bound');
      await page.key('s', { alt: true });
      await fakeSpeech(page);
      await online(page);
      await page.key('r', { alt: true });
      await page.waitFor(`__sent.length > 0`, 3000, 'reading at once');
      eq(await page.eval(`$('#askbox').hidden`), true, 'not asked again');
      hasNot(env.read('main.tex'), 'Microsoft');
      // taken back in Settings while it reads: it waits, and asks when it is to go on
      await settings(page);
      has(await page.eval(`$('#voicewhere').textContent`), 'Online: sends the text to Microsoft.');
      await press(page, `$('#voicesend')`);
      await page.waitFor(`$('#voicesend').getAttribute('aria-pressed') === 'false' && !SPEECH.may('Microsoft')`, 3000, 'taken back');
      eq(await page.eval(`TTS.speaking()`), false, 'paused');
      const n = await sent(page);
      await page.key('Escape');
      await page.key('p', { alt: true });
      await sleep(300);
      eq(await sent(page), n, 'nothing more was sent');
    },

    async 'voicepage: an online voice chosen while another reads waits for the answer'(env, page) {
      await open(env, page);
      await page.select('We bound', 'start');
      await page.key('r', { alt: true });
      await page.waitFor(`TTS.speaking()`, 3000, 'reading');
      await online(page);
      await page.eval(`$('#voice').dispatchEvent(new Event('change')); 0`);
      await question(page);
      eq(await sent(page), 0, 'nothing is sent'); eq(await page.eval(`TTS.speaking()`), false, 'it waits');
      await page.key('Enter');
      await page.waitFor(`__sent.length > 0 && TTS.speaking()`, 3000, 'it goes on');
      has(await page.eval(`__sent[0]`), 'We bound', 'with the same sentence');
    },
  };
};
