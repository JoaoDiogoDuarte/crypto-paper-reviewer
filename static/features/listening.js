// Reading aloud, what is seen of it: the player under Read, the line at the
// foot with the words that are said, and the page that follows the sentence.
// The voice itself is TTS in app.js, which says 'reader' on the document:
//
//   'asked'   a sentence begins that the author asked for (Read, next, go on)
//   'phrase'  the next sentence begins by itself
//   'state'   reading, paused, stopped, loading, another speed
//
// The page follows only an author who follows.  One who scrolls to another
// place while it reads stays there, until the sentence comes back into view or
// they ask for it (LISTEN.back()).
'use strict';
const LISTEN = { away: false, busyUntil: 0, ownUntil: 0, wait: 0, before: null, range: null, foot: null, tick: 0 };
{
  const FOOT = 72;                     // the height of the line at the foot
  const CALM = 1200;                   // ms without wheel, key or press before the page moves by itself

  // ------------------------------------------------------------ the sentence in view

  // where the sentence is read: from under the player to 60 % of what is free
  // above the line at the foot
  function zone() {
    const player = $('#player').getBoundingClientRect();
    const top = Math.max(chromeBottom(), player.bottom) + 10;
    const foot = LISTEN.foot && !LISTEN.foot.hidden ? LISTEN.foot.getBoundingClientRect().top : innerHeight;
    return { top, bottom: foot - 10, low: top + (foot - top) * 0.6 };
  }
  const connected = (r) => !!r && r.startContainer.isConnected;
  const firstLine = (r) => r.getClientRects()[0] || r.getBoundingClientRect();
  function inView(range) {
    if (!connected(range)) return false;
    const r = range.getBoundingClientRect(), z = zone();
    return (r.width > 0 || r.height > 0) && r.bottom > z.top && r.top < z.bottom;
  }
  function bring(range) {
    if (!connected(range)) return;
    const z = zone(), first = firstLine(range), all = range.getBoundingClientRect(), room = z.bottom - z.top;
    const drawn = first.width || first.height;
    const cut = all.bottom > z.bottom && first.top > z.top + 12;
    if (drawn && first.top >= z.top && first.bottom <= z.low && !cut) return;
    // a quarter of the way down; a long one higher, so that its end is seen too
    const want = Math.max(z.top + 8, Math.min(z.top + room / 4, z.bottom - all.height));
    LISTEN.ownUntil = Date.now() + 900;
    revealRange(range, true, want);
    requestAnimationFrame(() => requestAnimationFrame(drawPhrase));    // what was off screen is laid out only now
  }
  const busy = () => Math.max(LISTEN.busyUntil, lastTyping + CALM) - Date.now();
  function follow() {
    clearTimeout(LISTEN.wait);
    LISTEN.wait = 0;
    const now = TTS.now();
    if (!now || now.paused || LISTEN.away) return;
    const left = busy();
    if (left > 0) { LISTEN.wait = setTimeout(follow, left + 20); return; }
    LISTEN.before = null;
    bring(now.range);
  }
  function setAway(away) {
    if (LISTEN.away === away) return;
    LISTEN.away = away;
    if (!away) follow();
    draw();
  }
  // Brought back on purpose: from the button, the search or the keys.
  LISTEN.back = () => {
    const now = TTS.now();
    if (!now) { toast('Nothing is being read'); return; }
    if (SRC.on) toggleSource(false);
    LISTEN.busyUntil = 0;
    LISTEN.away = false;
    clearTimeout(LISTEN.wait);
    bring(now.range);
    draw();
  };

  let looking = 0;
  addEventListener('scroll', () => {
    if (!TTS.now() || looking) return;
    looking = requestAnimationFrame(() => {
      looking = 0;
      const now = TTS.now();
      if (!now || Date.now() < LISTEN.ownUntil) return;
      // while the page waits for the author to be done, the sentence before counts too
      setAway(!(inView(now.range) || (LISTEN.wait && inView(LISTEN.before))));
    });
  }, { passive: true });
  // the hands of the author; the page keeps still under them
  const hands = () => { LISTEN.busyUntil = Date.now() + CALM; LISTEN.ownUntil = 0; };
  for (const ev of ['wheel', 'touchmove']) addEventListener(ev, (e) => { if (!e.target.closest || !e.target.closest('#panel, #sidebar, #said')) hands(); }, { capture: true, passive: true });
  addEventListener('pointerdown', (e) => { if (e.target === document.documentElement || (e.target.closest && e.target.closest('#doc'))) hands(); }, { capture: true, passive: true });
  addEventListener('keydown', (e) => { if (/^(PageUp|PageDown|Home|End|Arrow(Up|Down))$/.test(e.key) && !e.altKey) hands(); }, { capture: true, passive: true });
  document.addEventListener('contentvisibilityautostatechange', () => { if (PHRASE.range) { cancelAnimationFrame(PHRASE.raf); PHRASE.raf = requestAnimationFrame(drawPhrase); } }, true);

  // ------------------------------------------------------------ a note at the sentence

  let moved = false;                   // the author went to a place of their own since the pause
  let chosen = '';                     // what was selected when reading began: a start, not a choice
  const wentAway = (e) => { const n = TTS.now(); if (n && n.paused && e.target.closest && e.target.closest('#doc')) moved = true; };
  addEventListener('pointerdown', (e) => { wentAway(e); if (e.target.closest && !e.target.closest('.hole, #said')) LISTEN.hole.open = false; }, true);
  $('#doc').addEventListener('input', wentAway);
  $('#doc').addEventListener('keydown', (e) => { if (/^(Arrow|Page|Home|End)/.test(e.key) && !e.altKey) { wentAway(e); LISTEN.hole.open = false; } });

  // a formula box still open would get the note: what is typed in it is kept, as after a click elsewhere
  const leaveFormula = () => { if (!$('#drawer').hidden) leaveDrawer(); };

  // What a comment or a message to the chat is about while it reads: the
  // sentence, { seg, range }.  Null when the author chose something else: words
  // selected since, or a place of their own while it is paused.  The voice
  // waits, because the author is going to write.
  LISTEN.take = () => {
    const now = TTS.now(), s = getSelection();
    if (!now) return null;
    TTS.hold();
    leaveFormula();
    if (moved || (!s.isCollapsed && s.toString() !== chosen && $('#doc').contains(s.anchorNode))) return null;
    return TTS.sentence();
  };

  // Alt+T: "% TODO: " after the sentence being read (else at the cursor), with
  // the cursor in it.  Enter ends it, and the voice goes on.
  // (these work from a formula box and other fields too: typing there made the voice wait)
  for (const [id, , , , fn] of ACTION_DEFS) if (/^(readpause|readstop|hole)$/.test(id)) fn.inField = true;
  LISTEN.hole = () => {
    const field = document.activeElement;
    if (field && /^(INPUT|TEXTAREA|SELECT)$/.test(field.tagName) && !field.closest('.seg, #drawer') && $('#drawer').hidden) return;
    if (SRC.on || DIFF_SHOWN) { toast('Leave this view first: a hole is left in the text of the paper', 'error'); return; }
    const was = TTS.speaking(), said = LISTEN.take();
    if (!said) leaveFormula();
    let seg, r, after = '';
    if (said) {
      ({ seg, range: r } = said);
      if (seg.kind !== 'para' && seg.kind !== 'quote') {        // a heading, a game: the next paragraph begins with it
        const next = ORDER.slice(ORDER.indexOf(seg) + 1).find((s) => s.kind !== 'gap' && s.el && !s.removed);
        const name = { heading: 'heading', figure: 'figure', table: 'table' }[seg.kind] || 'block';
        if (!next || next.kind !== 'para' || !next.edit.isContentEditable) { toast(`There is no paragraph after this ${name}: leave a comment instead`, 'error'); return; }
        after = `The hole is in the paragraph after the ${name}`;
        seg = next; r = null;
      }
      if (!r) {      // its beginning, after "Lemma 2 (Switching)."
        r = document.createRange(); r.selectNodeContents(seg.edit); r.collapse(true);
        const name = seg.edit.querySelector('.thmhead');
        if (name) r.setStartAfter(name);
        for (let n = name && name.nextSibling; n && (n.nodeType === 3 ? !n.data.trim() : /^\s*(\\label\b[^]*)?$/.test(n.dataset.src || 'x')); n = n.nextSibling) if (n.nodeType === 1) r.setStartAfter(n);
      }
    } else {
      const s = getSelection();
      if (s.rangeCount) { r = s.getRangeAt(0).cloneRange(); const e = r.endContainer; seg = segOf(e.nodeType === 1 ? e : e.parentElement); }
      if (!seg || !seg.edit || !seg.edit.contains(r.endContainer) || (seg.kind !== 'para' && seg.kind !== 'quote')) { toast('Put the cursor in a paragraph first', 'error'); return; }
    }
    r = r.cloneRange(); r.collapse(false);
    const host = seg.edit, isLine = (n) => n === host || n.matches('.para, .li');
    const old = r.startContainer.parentElement && r.startContainer.parentElement.closest('.hole');
    if (old) r.setStartAfter(old);
    // out of the bold or the emphasis the sentence ends in
    for (let n = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement; !isLine(n); n = r.startContainer) r.setStartAfter(n);
    r.collapse(true);
    getSelection().collapse(r.startContainer, r.startOffset);
    snapshot();
    const s = getSelection();
    r = s.getRangeAt(0).cloneRange();
    // the comment takes the end of its line, so the space goes before it
    let t = r.startContainer, off = r.startOffset;
    if (t.nodeType !== 3) { const x = t.childNodes[off]; if (x && x.nodeType === 3) { t = x; off = 0; } }
    if (t.nodeType === 3) {
      while (off < t.data.length && /\s/.test(t.data[off])) off++;
      r.setStart(t, off); r.collapse(true);
    }
    const before = document.createRange();
    before.selectNodeContents(host); before.setEnd(r.startContainer, r.startOffset);
    const h = holeOf('% TODO: ');
    r.insertNode(h);
    if (/\S$/.test(before.toString())) h.before(document.createTextNode(' '));
    for (const x of [h.previousSibling, h.nextSibling]) if (x && x.nodeType === 3 && !x.data) x.remove();
    s.collapse(h.firstChild, h.firstChild.data.length);
    lastTyping = Date.now();
    markEditedSoon();
    LISTEN.hole.open = was;
    draw();
    if (after) toast(after);
  };
  LISTEN.hole.open = false;            // a hole left while it read is being written
  LISTEN.endHole = (h) => {
    if (!LISTEN.hole.open) return false;
    LISTEN.hole.open = false;
    setCaretAfter(h);
    if (TTS.now() && !TTS.speaking()) TTS.pause();
    return true;
  };

  // ------------------------------------------------------------ the line at the foot

  function build() {
    const foot = el('section', '');
    foot.id = 'said';
    foot.hidden = true;
    foot.setAttribute('aria-label', 'What is being read');
    const head = el('div', 'said-head');
    LISTEN.where = el('span', 'said-where');
    LISTEN.go = el('span', 'said-go');
    LISTEN.backBtn = el('button', 'quiet said-back', 'Back to the sentence');
    LISTEN.backBtn.title = 'You scrolled away, so the page stays where you are';
    LISTEN.backBtn.onmousedown = (e) => e.preventDefault();
    LISTEN.backBtn.onclick = () => LISTEN.back();
    LISTEN.outBtn = el('button', 'quiet said-out', 'Read it out');
    LISTEN.outBtn.title = 'Read the lines of this game or table';
    LISTEN.outBtn.onmousedown = (e) => e.preventDefault();
    LISTEN.outBtn.onclick = () => TTS.readOut();
    LISTEN.words = el('p', 'said-words');
    LISTEN.words.addEventListener('scroll', rest, { passive: true });
    head.append(LISTEN.where, LISTEN.go, LISTEN.outBtn, LISTEN.backBtn);
    foot.append(head, LISTEN.words);
    document.body.append(foot);
    LISTEN.foot = foot;
  }
  // "Lemma 2 · 2.1 The bound"
  function place(seg) {
    const thm = seg.edit && seg.edit.querySelector('.thmhead'), what = thm ? thm.textContent.replace(/[\s.(].*$/, '') : '';
    const no = thm ? (/^\S+\s+([\w.]*\w)/.exec(thm.textContent) || [])[1] || '' : '';
    const name = `${what} ${no}`.trim();
    for (let i = ORDER.indexOf(seg); i >= 0; i--) {
      const s = ORDER[i];
      if (s.kind !== 'heading' || !s.edit || !s.el) continue;
      const num = ((s.el.querySelector('.num') || {}).textContent || '').trim().replace(/\.$/, '');
      return [name, `${num} ${s.edit.textContent.trim()}`.trim()].filter(Boolean).join(' · ');
    }
    return name || (/^\s*Abstract/.test(seg.edit ? seg.edit.textContent : '') ? 'Abstract' : 'Start of the paper');
  }
  const tidy = (t) => t.replace(/\s+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim();
  const pauseKey = (now) => {
    if (LISTEN.hole.open) return '· Enter ends the note and goes on';
    const k = keysOfAct('readpause')[0];
    return k ? `· ${prettyChord(k)} goes on${now.fromChange ? ' from the changed sentence' : ''}` : '';
  };
  // More than two lines: they go up as they are said, with "…" at the end of
  // the second line while there is more.  Measured only after the frame is
  // drawn: asking for a height in the middle of an edit lays out the whole
  // paper, a quarter of a second on 50 pages, and the letter waits for it.
  const more = (w, tall) => w.classList.toggle('more', w.scrollTop + w.clientHeight < tall - 8);
  const rest = () => more(LISTEN.words, LISTEN.words.scrollHeight);
  let measuring = false;
  function measure() {
    if (measuring) return;
    measuring = true;
    requestAnimationFrame(() => setTimeout(() => {
      measuring = false;
      const now = TTS.now(), w = LISTEN.words;
      clearInterval(LISTEN.tick);
      LISTEN.tick = 0;
      if (!now) return;
      const tall = w.scrollHeight;
      more(w, tall);
      if (now.paused || tall <= w.clientHeight + 4) return;
      const line = parseFloat(getComputedStyle(w).lineHeight) || 19;
      LISTEN.tick = setInterval(() => {
        const n = TTS.now();
        if (!n || n.part === null || w.matches(':hover')) return;
        w.scrollTop = Math.max(0, Math.floor(n.part * tall / line) - 1) * line;
      }, 250);
    }));
  }
  function draw() {
    const now = TTS.now();
    if (!LISTEN.foot) build();
    const foot = LISTEN.foot, was = foot.hidden;
    foot.hidden = !now;
    document.body.classList.toggle('listening', !!now);
    clearInterval(LISTEN.tick);
    LISTEN.tick = 0;
    const rate = $('#rateval').textContent;
    if ($('#ttsrate').textContent !== rate) $('#ttsrate').textContent = rate;
    if (!now) { LISTEN.away = false; LISTEN.range = null; LISTEN.before = null; clearTimeout(LISTEN.wait); LISTEN.wait = 0; return; }
    $('#player').classList.toggle('paused', now.paused);
    const where = place(now.seg);
    LISTEN.where.textContent = now.paused ? 'Paused' : where;
    LISTEN.where.title = where;
    LISTEN.go.textContent = now.paused ? pauseKey(now) : '';
    LISTEN.backBtn.hidden = !LISTEN.away;
    LISTEN.outBtn.hidden = !SAY.canRead(now.seg) || SAY.open.has(now.seg.src);
    if (LISTEN.words.textContent !== tidy(now.text)) { LISTEN.words.classList.remove('more'); LISTEN.words.textContent = tidy(now.text); }
    measure();
    if (was) layFrame();
  }

  document.addEventListener('reader', (e) => {
    const now = TTS.now();
    if (!now || !now.paused) { moved = false; LISTEN.hole.open = false; }
    if (e.detail === 'asked') chosen = getSelection().toString();
    if (e.detail === 'phrase' && !LISTEN.wait) LISTEN.before = LISTEN.range;
    LISTEN.range = now && now.range;
    draw();
    if (e.detail === 'asked') LISTEN.back();
    else if (e.detail === 'phrase') {
      if (LISTEN.away && inView(now.range)) setAway(false);            // it has come to where the author is
      else follow();
    }
  });
  // ------------------------------------------------------------ the speed

  LISTEN.speed = (dir) => {
    const r = $('#rate'), step = 0.1, v = Math.round((parseFloat(r.value) + dir * step) * 10) / 10;
    r.value = Math.max(parseFloat(r.min), Math.min(parseFloat(r.max), v));
    r.dispatchEvent(new Event('change'));
    draw();
  };
  $('#ttsopts').onclick = () => openSettings('voice');
  $('#ttsslower').onclick = () => LISTEN.speed(-1);
  $('#ttsfaster').onclick = () => LISTEN.speed(1);
  draw();
}
