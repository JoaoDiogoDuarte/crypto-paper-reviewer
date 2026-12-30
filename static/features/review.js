// All, the first tab of Review: the comments, suggestions, serious findings of
// the checks, proposals of the assistant and a failed build, in the order of the
// text.  One of them is open as a card, and its words are marked in the paper.
//
//   REVIEW.step(d, people)   F8 and Shift+F8, Alt+N and Alt+Shift+N (people only)
//
// F8 puts the focus on the card; Esc gives the cursor and the view back as they
// were before the first F8.  The number at Review is the number of lines here.
'use strict';
const REVIEW = { at: null, i: 0, origin: null, box: null, place: new Map(), step: null };
{
  const NAMES = { comment: 'Comment', suggest: 'Suggestion', check: 'Check', proposal: 'Suggestion', error: 'Build' };
  const KIND = new Map(PaperChecks.KINDS.flatMap(([, list]) => list));
  const serious = () => CHECKS.live().filter((f) => PaperChecks.SERIOUS.has(f.kind));
  const proposed = () => (typeof CHAT !== 'undefined' && CHAT.changes) || [];
  const away = () => document.body.classList.contains('referee');

  // where an offset of a file is: its block, and from where in it
  function finder() {
    const files = {};
    return (file, at) => {
      if (!FILES[file] || !FILES[file].segs) return null;
      if (!files[file]) { let i = 0; files[file] = FILES[file].segs.map((s) => { const n = segSource(s, [], null, false).length; i += n; return [i - n, i, s]; }); }
      const hit = files[file].find(([, end]) => at < end);
      return hit ? { seg: hit[2], from: at - hit[0] } : null;
    };
  }
  // everything there is: { key, kind, line, seg, from, to }
  function items(people = false) {
    const out = [], find = finder(), order = new Map(ORDER.map((s, i) => [s, i]));
    for (const t of CO.threads) {
      if (!CO.isOpen(t)) continue;
      const p = CO.places.get(t.id) || {}, b = t.kind === 'suggest' ? p.at : p.b;
      out.push({ key: t.id, kind: t.kind, t, who: CO.nameOf(t), line: t.text || CO.cut(plainOfLatex(t.new) || 'Take this out', 90), seg: b && b.seg, from: t.kind === 'suggest' ? (b ? Math.max(0, p.a - b.i) : 0) : p.from, to: p.to });
    }
    if (!people) {
      for (const f of serious()) {
        const n = REVIEW.place.get(f.id) || 0, q = f.places[Math.min(n, f.places.length - 1)], hit = find(q.file, q.at);
        out.push({ key: f.id, kind: 'check', f, q, who: '', line: f.text.replace(/`\$?|\$?`/g, ''), seg: hit && hit.seg, from: hit && hit.from, to: hit && hit.from + (q.end - q.at) });
      }
      for (const c of proposed()) { const p = CHAT.placeOf(c); out.push({ key: 'p ' + c.id, kind: 'proposal', c, who: 'Assistant', line: CHAT.reasonOf(c) || CHAT.brief(c), seg: p && (p.seg || ORDER.find((s) => s.el && s.el.contains(p.el))), from: (p && p.from) || 0 }); }
      if (BUILD.state === 'error') {
        const f = BUILD.file && FILES[BUILD.file], at = f ? f.text.split('\n').slice(0, Math.max(0, buildErrorLine() - 1)).join('\n').length + 1 : 0, hit = f && find(BUILD.file, at);
        out.push({ key: 'build', kind: 'error', who: '', line: BUILD.message || 'The PDF was not built', seg: hit && hit.seg, from: hit && hit.from });
      }
    }
    for (const x of out) { const i = x.seg ? order.get(x.seg) : undefined; x.order = i === undefined ? 1e9 : i; }
    return out.sort((a, b) => a.order - b.order || (a.from || 0) - (b.from || 0));
  }
  const count = () => (away() ? 0 : CO.threads.filter(CO.isOpen).length + serious().length + proposed().length + (BUILD.state === 'error' ? 1 : 0));

  // ------------------------------------------------------------ the place

  // the words of the open card (changed.js); those of people are marked by
  // coauthors.js, but for the formulas among them
  const marksOf = (x) => (x.kind === 'proposal' ? CHAT.targetsOf(x.c) : x.t ? (x.kind === 'comment' && x.seg && x.to > x.from ? [{ seg: x.seg, from: x.from, to: x.to, words: true }] : [])
    : x.kind === 'check' && x.seg ? [{ seg: x.seg, from: x.from, to: x.to }] : []);
  const paint = (x) => CHANGED.mark(x && (x.kind === 'proposal' ? 'ai' : x.t ? 'co' : 'check'), x ? () => { const y = items().find((z) => z.key === x.key); return y ? marksOf(y) : []; } : null);
  const rangeOf = (x) => (x.seg && x.to > x.from ? CO.range(x.seg, x.from, x.to) : null);
  function reveal(x) {
    if (x.kind === 'proposal') CHAT.showProposal(x.c);
    if (!x.seg || !x.seg.el || !x.seg.el.isConnected) return;
    if (typeof showLeftOut === 'function') showLeftOut(x.seg.el);
    if (anchorHold) anchorHold();
    const move = () => {
      const box = CHANGED.rect() || (rangeOf(x) || x.seg.el).getBoundingClientRect(), top = chromeBottom();
      if (box.top < top + 20 || box.bottom > innerHeight - 40) window.scrollBy(0, box.top - top - Math.max(20, (innerHeight - top - box.height) / 3));
    };
    move();
    requestAnimationFrame(move);        // blocks out of view had an estimated height
  }
  async function goThere(x) {
    if (x.kind === 'check' && !(x.seg && x.seg.el && x.seg.el.getClientRects().length)) { CHECKS.go(x.q, true); return; }
    if (!x.seg) return;
    REVIEW.origin = null;             // the cursor goes there, and stays
    await CO.goTo(x.seg, x.from, x.to, true);
  }

  // ------------------------------------------------------------ the cards

  const button = (text, run, key, title, cls = '') => { const b = el('button', cls, text); b.type = 'button'; b.dataset.k = key; if (title) b.title = title; b.onclick = (e) => { e.stopPropagation(); run(); }; return b; };
  function cardOf(x) {
    if (x.t) return CO.card(x.t);
    const c = el('div', 'co-card co-open rv-' + x.kind), head = el('div', 'card-head'), acts = el('div', 'co-row co-acts');
    c.tabIndex = 0; c.dataset.k = x.key; c.setAttribute('role', 'group'); c.setAttribute('aria-current', 'true');
    const lead = (b) => { b.dataset.lead = '1'; b.classList.add('primary'); return b; };
    let title = '', where = '', text = el('div', 'co-text');
    if (x.kind === 'check') {
      const f = x.f, n = REVIEW.place.get(f.id) || 0;
      title = KIND.get(f.kind); where = `${x.q.file.split('/').pop()}, line ${CHECKS.lineAt(x.q)}`;
      CHECKS.say(f.text, text);
      const go = button('Go there', () => goThere(x), 'go', 'Put the cursor there');
      if (f.fix) acts.append(lead(button(f.fix.label, () => fix(x), 'fix', `Changes ${f.fix.edits.length === 1 ? 'this place' : f.fix.edits.length + ' places'}, as one edit: Ctrl+Z takes it back`)));
      acts.append(f.fix ? (go.classList.add('quiet'), go) : lead(go));
      if (f.pair) acts.append(button('Compare', () => CHECKS.compare(f), 'pair', 'The two games side by side', 'quiet'));
      if (f.places.length > 1) acts.append(button(`Place ${n + 1} of ${f.places.length}`, () => { REVIEW.place.set(f.id, (n + 1) % f.places.length); draw(); reveal(items().find((y) => y.key === x.key)); }, 'place', 'Show the next place', 'quiet'));
      acts.append(button('Ignore', () => CHECKS.ignore(f, false), 'ignore', 'It is as you want it. Checks keeps it under ignored', 'quiet'));
    } else if (x.kind === 'proposal') {
      title = 'By the assistant'; where = CHAT.whereOf(x.c);
      const body = CHAT.changeBody(x.c), raw = CHAT.rawButton(x.c, body, draw);
      text.textContent = CHAT.reasonOf(x.c); text.hidden = !text.textContent;

      acts.append(lead(button('Accept', () => CHAT.accept([x.c.id]), 'yes', 'Put it into the paper, as an unsaved edit (A)')),
        button('Edit', () => CHAT.editProposal(x.c), 'edit', 'Write in the suggestion (E)', 'quiet'), button('Reject', () => CHAT.reject([x.c.id]), 'no', 'Drop it (R)', 'quiet'),
        button('In the chat', () => openPanel('chat'), 'chat', 'The suggestion in the AI chat', 'quiet'), ...(raw ? [raw] : []));
      if (!x.seg) body.append(el('div', 'co-small', 'The page does not show this LaTeX.'));
      c.append(head, text, body, el('div', 'co-small rv-where', where), acts, el('div', 'chg-says', CHAT.SAYS));
    } else {
      title = 'The PDF was not built'; where = BUILD.file ? `${BUILD.file.split('/').pop()}, line ${buildErrorLine()}` : '';
      text.textContent = x.line[0].toUpperCase() + x.line.slice(1) + '.';
      acts.append(lead(button('See what to do', () => { openPanel('repair'); goPart('panel'); }, 'repair', 'The error, what changed since the paper built, and a correction where there is one')));
      if (BUILD.file) acts.append(button('Go there', () => goThere(x), 'go', 'Put the cursor there', 'quiet'));
    }
    head.append(el('b', 'rv-kind', NAMES[x.kind]), el('span', 'co-name', title));
    if (x.kind !== 'proposal') c.append(head, text, ...(where ? [el('div', 'co-small rv-where', where)] : []), acts);
    c.setAttribute('aria-label', `${NAMES[x.kind]}: ${title}`);
    return c;
  }
  function fix(x) {
    if (!CHECKS.fix(x.f)) return;
    // (the change took the cursor to its place: the next card has the keyboard)
    CHECKS.run().then(() => { draw(); focusCard(); });
  }
  function rowOf(x) {
    const r = el('div', 'row-item rv-row rv-' + x.kind);
    r.tabIndex = 0; r.dataset.k = x.key; r.setAttribute('role', 'button');
    r.append(el('b', 'rv-kind', NAMES[x.kind]), x.kind === 'check' ? CHECKS.say(x.f.text, el('span', 'rv-line')) : el('span', 'rv-line', (x.who ? x.who + ': ' : '') + x.line));
    r.title = x.line;
    r.onclick = () => select(x, true);
    return r;
  }
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  // Of very many a part is drawn: the one with the open card, or the one asked for
  const PART = 50, part = { from: 0, of: null };
  function draw() {
    const box = REVIEW.box;
    if (!box || PANELS.shown !== 'review') return;
    const list = items(), had = box.contains(document.activeElement);
    let k = list.findIndex((x) => x.key === REVIEW.at);
    // what was open is done: the one after it has its place
    if (k < 0 && REVIEW.at && list.length) { k = Math.min(REVIEW.i, list.length - 1); REVIEW.at = list[k].key; CO.current = list[k].t ? list[k].key : null; if (had) setTimeout(() => { const x = items()[k]; if (x) reveal(x); }, 0); }
    REVIEW.i = Math.max(0, k);
    paint(k >= 0 ? list[k] : null);
    const kept = CO.keeping(box, box, () => {
      box.textContent = '';
      if (!list.length) {
        box.append(emptyState(CHECKS.live().length > serious().length ? 'Nothing serious to look at.' : 'Nothing to look at.', `Comments, suggestions of co-authors and of the assistant, a failed build and what the checks are sure of stand here, in the order of the text.${CHECKS.when ? ` The checks ran at ${CHECKS.when}.` : ''}`));
      } else {
        const n = (kind) => list.filter((x) => (x.kind === 'proposal' ? 'suggest' : x.kind) === kind).length, head = el('div', 'rv-head');
        const parts = [['comment'], ['suggest', 'suggestion'], ['check'], ['error', 'build error']].filter(([kind]) => n(kind)).map(([kind, name]) => plural(n(kind), name || kind));
        head.append(el('span', '', parts.join(', ')), el('span', 'rv-at', k >= 0 ? `${k + 1} of ${list.length}` : ''), el('kbd', '', prettyChord(keysOfAct('review-next')[0] || '') || ''));
        if (!head.lastChild.textContent) head.lastChild.remove();
        const rows = el('div', 'rv-list');
        if (k >= 0 && REVIEW.at !== part.of && (k < part.from || k >= part.from + PART)) part.from = Math.max(0, k - 5);
        part.of = REVIEW.at;
        if (list.length <= PART) part.from = 0; else if (part.from >= list.length) part.from = Math.max(0, list.length - PART);
        const from = part.from, to = from + PART;
        const more = (n, key, start) => {
          const b = button(`${n} ${key}`, () => { part.from = Math.max(0, start); draw(); const c = box.querySelectorAll('.rv-list > .co-card, .rv-list > .rv-row'), e = c[key === 'later' ? 0 : c.length - 1]; if (e) { e.focus({ preventScroll: true }); e.scrollIntoView({ block: key === 'later' ? 'start' : 'end' }); } }, key, `Shows the ${Math.min(n, PART)} ${key === 'later' ? 'after' : 'before'} these`);
          b.classList.add('co-more'); rows.append(b);
        };
        if (from) more(from, 'earlier', from - PART);
        for (const x of list.slice(from, to)) rows.append(x.key === REVIEW.at ? cardOf(x) : rowOf(x));
        if (to < list.length) more(list.length - to, 'later', to);
        box.append(head, rows);
      }
      const rest = CHECKS.live().length - serious().length;
      const more = (text, run) => { const p = el('div', 'rv-more', text + ' '); p.append(button('Show', run, 'more ' + text, '', 'quiet')); box.append(p); };
      if (rest) more(`${plural(rest, 'more check')}, none serious.`, () => openPanel('checks'));
      if (REVIEW.notes) more(`${plural(REVIEW.notes, 'note')} in the text (\\todo and the like).`, () => CO.show('notes'));
    });
    if (had && !kept) focusCard();
  }
  const soon = () => { if (!soon.f) soon.f = requestAnimationFrame(() => { soon.f = 0; draw(); }); };
  function focusCard() {
    const c = REVIEW.box && (REVIEW.box.querySelector('.co-card') || REVIEW.box.querySelector('.rv-row, button'));
    if (c) { c.focus({ preventScroll: true }); c.scrollIntoView({ block: 'nearest' }); } else if (PANELS.shown === 'review') { REVIEW.box.tabIndex = -1; REVIEW.box.focus({ preventScroll: true }); }
  }
  function select(x, focus) {
    REVIEW.at = x.key;
    CO.current = x.t ? x.key : null;
    CO.redraw();                      // (draws this list too)
    if (focus) focusCard();
    reveal(x);
    const list = items(), k = list.findIndex((y) => y.key === x.key);
    announce(`${k + 1} of ${list.length}. ${NAMES[x.kind]}${x.who ? ' by ' + x.who : ''}: ${CO.cut(x.line, 200)}`);
  }

  // ------------------------------------------------------------ F8 and Esc

  const inside = () => $('#panel').contains(document.activeElement);
  const sameCaret = (a, b) => !!a && !!b && a.startContainer === b.startContainer && a.startOffset === b.startOffset;
  // the first line after the cursor (d > 0) or the last before it; without a
  // cursor, from what is in view
  function fromCaret(list, d) {
    const s = document.activeElement && document.activeElement.closest('#doc') ? caretSeg() : null, top = chromeBottom();
    let i = s ? ORDER.indexOf(s) : ORDER.findIndex((x) => x.el && x.el.isConnected && x.el.getBoundingClientRect().bottom > top + 4), at = -1;
    if (s && s.edit && s.edit.isContentEditable) { try { const r = getSelection().getRangeAt(0); at = CO.srcOffset(s, r.startContainer, r.startOffset); } catch (e) { /* the block will do */ } }
    if (d > 0) { const k = list.findIndex((x) => x.order > i || (x.order === i && (x.from || 0) >= at)); return k < 0 ? 0 : k; }
    const k = list.findLastIndex((x) => x.order < i || (x.order === i && at >= 0 && (x.from || 0) < at));
    return k < 0 ? list.length - 1 : k;
  }
  let busy = false;
  async function step(d, people = false) {
    if (busy || !DOC || away() || CO.sinceStep(d) || CO.settleStep(d) || !people && SUBMIT.f8(d)) return;
    busy = true;
    try {
      const mine = inside() && PANELS.shown === 'review', back = REVIEW.origin && REVIEW.origin.left && sameCaret(TEXT_CARET, REVIEW.origin.caret);
      if (!mine) {
        const place = SRC.on ? null : navPlace();
        REVIEW.origin = { place, caret: place && place.caret, state: SRC.on ? null : captureEditorState(), panel: PANELS.shown === 'review' && REVIEW.origin ? REVIEW.origin.panel : PANELS.shown, field: $('#doc').contains(document.activeElement) };
        if (place) navPush(place);
      }
      if (DIFF.on && leaveDiff()) return;
      if (SRC.on) await toggleSource(false); else commit(false);
      if (!people && CHECKS.stale()) await CHECKS.run(true);
      const list = items(people);
      if (!list.length) { toast(people ? 'No open comments' : 'Nothing to look at: no comments, and the checks find nothing serious', 'ok'); return; }
      const i = list.findIndex((x) => x.key === REVIEW.at);
      const k = (mine || back) && i >= 0 ? (i + d + list.length) % list.length : fromCaret(list, d);
      if (PANELS.shown !== 'review') openPanel('review');
      select(list[k], true);
    } finally { busy = false; }
  }
  REVIEW.step = step;
  // the cursor and the view as they were
  function leave() {
    const o = REVIEW.origin;
    if (o.panel === null) closePanel(); else if (o.panel !== 'review' && PANELS.all.has(o.panel)) openPanel(o.panel);
    if (o.place) restoreAnchor(o.place);
    if (o.caret && o.caret.startContainer.isConnected && hostOf(o.caret.startContainer)) caretBack(o.caret); else if (o.state) restoreEditorState(o.state); else document.activeElement.blur();
    o.caret = TEXT_CARET; o.left = true;         // F8 goes on from here
  }

  addPanel({ id: 'review', title: 'All', group: 'review', menu: 'Everything to look at', icon: '<path d="M2 4h3M2 8h3M2 12h3M7.5 4H14M7.5 8H14M7.5 12H14"/>', keys: [],
    open(box) {
      if (!REVIEW.box) {
        REVIEW.box = box; CO.hosts.push(box);
        box.addEventListener('keydown', (e) => {
          const c = e.target.closest('.co-card, .rv-row'), on = c === e.target;
          if (e.key === 'Escape' && !e.target.closest('.co-write') && REVIEW.origin && !REVIEW.origin.left) { e.preventDefault(); e.stopPropagation(); leave(); return; }
          if (!on) { CO.cardKeys(e, box); return; }
          if (e.ctrlKey || e.altKey || e.metaKey) return;
          const list = items(), x = list.find((y) => y.key === c.dataset.k), k = list.indexOf(x);
          if (!x) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = list[k + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) select(n, true); }
          else if (e.key === 'Enter' && c.matches('.rv-row')) { e.preventDefault(); select(x, true); }
          else if (/^[aer]$/i.test(e.key) && c.matches('.rv-proposal.co-card')) { e.preventDefault(); c.querySelector(`[data-k="${{ a: 'yes', e: 'edit', r: 'no' }[e.key.toLowerCase()]}"]`).click(); }
          else CO.cardKeys(e, box);
        });
      }
      REVIEW.notes = DIFF_SHOWN || !DOC ? 0 : CO.findNotes().length;
      draw();
      if (DOC && CHECKS.stale()) CHECKS.run(true);
    },
    close() { paint(null); } });
  ACTION_DEFS.push(['review-next', 'Go to the next comment, check, suggestion or error', 'global', ['F8'], () => step(1)],
    ['review-prev', 'Go to the previous comment, check, suggestion or error', 'global', ['S-F8'], () => step(-1)]);
  Object.assign(ALIASES, { 'review-next': 'findings annotations review next', 'panel-review': 'annotations findings todo list everything' });
  applyKeymap();

  // ------------------------------------------------------------ up to date

  function news(e) {
    if (e && e.detail && e.detail.id === 'review') return;
    setPanelBadge('review', count());
    if (e && e.type === 'comments-drawn') draw(); else soon();       // (a reply puts the focus into its field at once)
  }
  for (const e of ['panel-badge', 'comments-drawn', 'build-state']) document.addEventListener(e, news);
  // the checks run by themselves once the paper has been still for a moment
  let timer = 0;
  function checkSoon(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!DOC || away() || SRC.on || DIFF_SHOWN || document.hidden || !CHECKS.stale()) return;
      if (Date.now() - lastTyping < 1500 || drawerChip) { checkSoon(1500); return; }
      requestIdleCallback(() => { if (CHECKS.stale()) CHECKS.run(true); }, { timeout: 3000 });
    }, ms);
  }
  document.addEventListener('paper-drawn', () => { checkSoon(2500); soon(); });
  document.addEventListener('paper-saved', () => checkSoon(1200));
}
