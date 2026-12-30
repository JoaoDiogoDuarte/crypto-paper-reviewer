// Settings, Reading aloud: the voice and where it sends the text, a phrase to
// try, how the macros of this paper are said, what is read and what is not.
//
//   SPEECH.reads('equations' | 'citations' | 'footnotes')   whether they are read
//   SPEECH.macros()       { '\\Adv': 'the advantage of #2 in the game #1' }: the author's words for this paper
//   SPEECH.may(to)        whether the text of this paper may go to `to` ("Microsoft")
//   SPEECH.ask(to, go)    asks, once per paper; go() runs on a yes
'use strict';
const SPEECH = { all: false, open: '', asking: false };
{
  // ------------------------------------------------------------ what is read

  const PARTS = [['equations', 'Displayed equations', true], ['citations', 'Citations', true], ['footnotes', 'Footnotes', false]];
  const stored = (k) => { try { return localStorage.getItem('read-' + k); } catch (e) { return null; } };
  SPEECH.reads = (what) => { const s = stored(what); return s === null ? PARTS.find((p) => p[0] === what)[2] : s === '1'; };
  SPEECH.macros = () => {
    const m = ((DOC && DOC.config && DOC.config.speech) || {}).macros;
    return m && typeof m === 'object' ? Object.fromEntries(Object.entries(m).filter(([k, v]) => /^\\[A-Za-z@]+$/.test(k) && typeof v === 'string' && v.trim())) : {};
  };

  // ------------------------------------------------------------ an online voice

  SPEECH.may = (to) => ((DOC && DOC.online_voices) || []).includes(to);
  async function allow(to, yes) {
    const r = await postJson('/api/speech-online', { to, allow: yes }), a = r && r.ok ? await r.json() : null;
    if (a) DOC.online_voices = a.online; else toast('The answer could not be kept', 'error');
    return !!a;
  }
  SPEECH.ask = async (to, go) => {
    if (SPEECH.asking) return;
    SPEECH.asking = true;
    const send = 'Send and read', other = 'Choose another voice';
    try {
      const { choice } = await ask({ title: `Send the text of this paper to ${to}?`, buttons: [send, other, 'Cancel'],
        text: `The chosen voice is online: each sentence is sent to ${to} as it is read. This is asked once for each paper.` });
      if (choice === other) { openSettings('voice'); $('#voice').focus(); }
      if (choice !== send || !(await allow(to, true))) return;
    } finally { SPEECH.asking = false; }
    if (!$('#settings').hidden) draw();
    if (go) go();
  };

  function voiceNote() {
    const v = $('#voice').value, none = ![...$('#voice').options].some((o) => o.value), to = voiceSendsTo(v);
    const w = $('#voicewhere');
    w.textContent = none ? '' : !v ? 'Choose a voice.' + ([...$('#voice').options].every((o) => voiceSendsTo(o.value)) ? ' Those found here are online: they get the text that is read.' : '') : to ? `Online: sends the text to ${to}.` : 'On this computer: nothing is sent.';
    w.classList.toggle('attention', !!to);
    $('#voicetry').disabled = !v;
    said();
    leaves(v, to);
    let e = document.querySelector('[data-page="voice"] .emptystate');
    const here = [...$('#voice').options].some((o) => o.value && !voiceSendsTo(o.value)), need = !here;
    if (e && e.dataset.none !== String(none)) { e.remove(); e = null; }
    if (need && !e) {
      e = emptyState(none ? 'Reading aloud needs a voice.' : 'No voice is installed on this computer.', (none ? 'None is installed.' : 'Those in the list are online.') + ' This command, run once in the folder of the program, fetches natural voices that work without a network (about 700 MB). Then start the program again.');
      const c = el('code', '', '.venv/bin/python get_voices.py'), b = el('button', '', 'Copy the command');
      b.onclick = () => navigator.clipboard.writeText(c.textContent).then(() => toast('Copied', 'ok'), () => toast('Select it and copy it by hand', 'error'));
      e.dataset.none = String(none);
      e.append(c, b);
      document.querySelector('[data-page="voice"] h4').after(e);
    } else if (e) e.hidden = !need;
  }
  function leaves(v, to) {
    const box = $('#voiceleaves');
    box.replaceChildren();
    if (to) {
      const b = switchBtn(`Send the text of this paper to ${to}`, SPEECH.may(to), async (on) => {
        if (!on) TTS.hold();
        await allow(to, on);
        voiceNote();
        $('#voicesend').focus();
      });
      b.id = 'voicesend';
      box.append(b);
    }
    box.append(el('span', 'why', !v ? 'Nothing, until you choose an online voice and say yes for this paper.'
      : to ? `While it reads: the sentence, and the next two so that there is no gap. ${SPEECH.may(to) ? 'Switched off, this paper is not read with this voice.' : 'Nothing is sent before you say yes; you are asked once for each paper.'}`
        : 'Nothing. The voice runs on this computer.'));
  }

  // ------------------------------------------------------------ a phrase to try

  const TRY = { audio: null, browser: false, run: 0 };
  // as the page would show it, and so as the reader says it
  function spokenPhrase() {
    const s = el('span');
    try { renderTokens(L.tokenize($('#voicephrase').value), s, {}); } catch (e) { return $('#voicephrase').value.trim(); }
    return SAY.tidy(speechMap(s).text);
  }
  function said() {
    const to = voiceSendsTo($('#voice').value), t = spokenPhrase();
    $('#voicesaid').textContent = (t ? `Said: ${t}` : 'Write a phrase, with formulas and your macros.') + (to && t ? ` (Hear it sends this phrase to ${to}.)` : '');
  }
  function quiet() {
    TRY.run++;
    if (TRY.audio) TRY.audio.pause();
    if (TRY.browser) speechSynthesis.cancel();
    TRY.audio = null; TRY.browser = false;
    $('#voicetry').textContent = 'Hear it';
  }
  function hear() {
    if (TRY.audio || TRY.browser) { quiet(); return; }
    const [engine, name] = $('#voice').value.split(/\|(.*)/s), text = spokenPhrase(), rate = parseFloat($('#rate').value) || 1;
    if (!engine || !text) return;
    TTS.hold();
    const run = ++TRY.run, over = () => { if (run === TRY.run) quiet(); }, b = $('#voicetry');
    if (engine === 'browser') {
      const u = new SpeechSynthesisUtterance(text);
      u.voice = speechSynthesis.getVoices().find((v) => v.name === name) || null; u.rate = rate; u.onend = u.onerror = over;
      TRY.browser = true; b.textContent = 'Stop';
      speechSynthesis.speak(u);
      return;
    }
    const a = TRY.audio = new Audio(`/api/tts?engine=${encodeURIComponent(engine)}&voice=${encodeURIComponent(name)}&try=1&text=${encodeURIComponent(text)}`);
    a.playbackRate = rate; a.onended = over;
    b.textContent = 'Loading…';
    a.onplaying = () => { if (run === TRY.run) b.textContent = 'Stop'; };
    a.onerror = () => { if (run === TRY.run) { quiet(); toast('This voice did not answer. Try another one.', 'error'); } };
    a.play().catch(() => {});
  }

  // ------------------------------------------------------------ the macros

  const FEW = 5;
  // the macros in the formulas of the page, the most used first: { name, args, sample, n }
  function macrosUsed() {
    const known = { ...DOC.macros, ...DOC.optmacros }, found = new Map();
    for (const m of document.querySelectorAll('#doc .math[data-src]')) {
      const src = m.dataset.src;
      for (const x of src.matchAll(/\\[A-Za-z]+/g)) {
        const name = x[0];
        if (!Object.prototype.hasOwnProperty.call(known, name)) continue;
        const def = known[name], n = typeof def === 'string' ? Math.max(0, ...[...def.matchAll(/#(\d)/g)].map((k) => +k[1])) : def.args || 0;
        const args = [];
        let i = x.index + name.length;
        while (args.length < n) {
          while (/\s/.test(src[i] || '')) i++;
          if (src[i] === '[') { const e = src.indexOf(']', i); if (e < 0) break; args.push(src.slice(i + 1, e)); i = e + 1; continue; }
          const e = src[i] === '{' ? L.groupEnd(src, i) : i + (/^\\([A-Za-z]+|.)/.exec(src.slice(i)) || ['x'])[0].length;
          if (e <= i || e > src.length) break;
          args.push(src[i] === '{' ? src.slice(i + 1, e - 1) : src.slice(i, e)); i = e;
        }
        if (args.length < n) continue;
        const sample = src.slice(x.index, i), was = found.get(name);
        if (!was) found.set(name, { name, args, sample, n: 1 });
        else { was.n++; if (sample.length < was.sample.length) Object.assign(was, { sample, args }); }
      }
    }
    return [...found.values()].sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1));
  }
  const say = (tex) => mathSpeech('$' + tex + '$');
  // the words as they are now, with #1 and #2 in them: where a change begins
  function template(m) {
    const own = SAY.words(m.name);
    if (own) return own;
    const mark = ['alphaone', 'alphatwo', 'alphathree', 'alphafour', 'alphafive', 'alphasix', 'alphaseven', 'alphaeight', 'alphanine'];
    let t = say(m.name + m.args.map((a, i) => (m.sample.startsWith(m.name + '[') && !i ? `[\\text{${mark[i]}}]` : `{\\text{${mark[i]}}}`)).join(''));
    m.args.forEach((a, i) => { t = t.split(mark[i]).join('#' + (i + 1)); });
    return m.args.every((a, i) => t.includes('#' + (i + 1))) ? t : '';
  }
  async function keep(m, words) {
    const r = await postJson('/api/speech-macro', { name: m.name, words });
    if (!r || !r.ok) { toast('The words could not be kept', 'error'); return; }
    const macros = { ...SPEECH.macros() }, w = (await r.json()).words;
    delete macros[m.name];
    if (w) macros[m.name] = w;
    DOC.config = { ...DOC.config, speech: { ...((DOC.config || {}).speech || {}), macros } };
    TTS.renew();
    SPEECH.open = '';
    drawMacros(m.name);
    said();
  }
  function line(m) {
    const row = el('div', 'saymacro'), code = el('code', '', m.sample.length > 44 ? m.sample.slice(0, 43) + '…' : m.sample);
    row.dataset.name = m.name;
    if (code.textContent !== m.sample) code.title = m.sample;
    row.append(code);
    const words = el('span', 'saywords', say(m.sample) || 'nothing');
    if (SPEECH.open !== m.name) {
      const b = el('button', 'quiet', 'Change');
      b.setAttribute('aria-label', `Change how ${m.name} is said`);
      b.onclick = () => { SPEECH.open = m.name; drawMacros(m.name); };
      row.append(words, b);
      if (SPEECH.macros()[m.name]) row.append(el('span', 'why', 'Your words'));
      else if (SAY.words(m.name)) row.append(el('span', 'why', 'From “% say:” at its definition'));
      return row;
    }
    row.classList.add('open');
    const i = el('input', ''), acts = el('span', 'acts'), ok = el('button', 'primary', 'Keep'), no = el('button', '', 'Cancel');
    i.value = template(m); i.placeholder = m.args.length ? 'the advantage of #2 in the game #1' : 'the words to say'; i.spellcheck = false; i.maxLength = 300;
    i.setAttribute('aria-label', `How ${m.name} is said`);
    const shut = () => { SPEECH.open = ''; drawMacros(m.name); };
    ok.onclick = () => keep(m, i.value.trim());
    no.onclick = shut;
    row.onkeydown = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(); }
      else if (e.key === 'Enter' && e.target === i && !e.isComposing) { e.preventDefault(); e.stopPropagation(); keep(m, i.value.trim()); }
    };
    acts.append(ok, no);
    if (SPEECH.macros()[m.name]) { const back = el('button', 'quiet', 'Back to the usual words'); back.onclick = () => keep(m, ''); acts.append(back); }
    const args = m.args.map((a, k) => `#${k + 1} is ${a.length > 24 ? a.slice(0, 23) + '…' : a || 'empty'}`).join(', ');
    row.append(i, acts, el('span', 'why', (args ? `Here ${args}. ` : '') + 'Kept for this paper; the .tex files stay as they are.'));
    return row;
  }
  function drawMacros(focus = '') {
    const all = macrosUsed(), box = $('#voicemacros .v');
    const own = new Set(Object.keys(SPEECH.macros()));
    // the author's words first, then those with arguments: there the words matter
    all.sort((a, b) => own.has(b.name) - own.has(a.name) || !!b.args.length - !!a.args.length);
    const shown = SPEECH.all ? all : all.slice(0, Math.max(FEW, own.size));
    box.replaceChildren(...shown.map(line));
    $('#voicemacros').hidden = !all.length;
    if (all.length > shown.length || SPEECH.all) {
      const b = el('button', 'quiet saymore', SPEECH.all ? 'Show fewer' : `Show all ${all.length}`);
      b.onclick = () => { SPEECH.all = !SPEECH.all; drawMacros(); $('#voicemacros .saymore').focus(); };
      if (all.length > Math.max(FEW, own.size)) box.append(b);
    }
    const at = focus && [...box.querySelectorAll('.saymacro')].find((r) => r.dataset.name === focus);
    if (at) { const f = at.querySelector('input, button'); f.focus(); if (f.select) f.select(); }
  }

  // ------------------------------------------------------------ the page

  function draw() {
    const p = $('#voicephrase');
    if (!p.value) p.value = 'The advantage is at most $q^2/2^n$.';
    voiceNote();
    drawMacros();
    const reads = $('#voicereads');
    reads.replaceChildren(...PARTS.map(([k, text]) => switchBtn(text, SPEECH.reads(k), (on) => {
      try { localStorage.setItem('read-' + k, on ? '1' : '0'); } catch (e) { /* for this window only */ }
      TTS.renew(); said();
    })), el('span', 'why', 'Comments, holes and text that this version leaves out are never read.'));
  }
  $('#voicetry').onclick = hear;
  $('#voicephrase').addEventListener('input', () => { quiet(); said(); });
  $('#voicephrase').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); hear(); } });
  $('#voice').addEventListener('change', () => { quiet(); voiceNote(); });
  new MutationObserver(() => { if (!$('#settings').hidden) voiceNote(); }).observe($('#voice'), { childList: true });
  // the phrase stops with the page
  new MutationObserver(() => { if ($('#settings').hidden && (TRY.audio || TRY.browser)) quiet(); }).observe($('#settings'), { attributes: true, attributeFilter: ['hidden'] });
  settingsPage({ id: 'voice', draw });
}
