// Since you last read: what the co-authors changed, one card for each change,
// with the reason they gave in the commit.  A view of the Co-authors panel
// (coauthors.js draws it); the changes themselves are marked in the paper by
// the comparison of app.js (DIFF).
//
//   CO.sinceOpen()    the view was opened: compares with the commit last read
//   CO.sinceClose()   it was left: the paper is as it was
//   CO.sinceStep(d)   F8 and Shift+F8, Alt+N and Alt+Shift+N in this view
//
// A change is read (Mark read) for itself: its texts give it a name, kept with
// the commit last read on this computer.  With the last one read, the paper is
// read up to the commit that was shown.
'use strict';
{
  const { post, fail, button, when, row, small, writer, send, quiet } = CO.ui;
  const fresh = () => ({ ref: null, all: [], mark: null, head: null, seen: new Set(), commits: [], at: null, whose: null, busy: false, origin: null, focus: false, news: 0 });
  CO.since = fresh();
  CO.sinceReset = () => { CO.since = fresh(); };
  const shown = () => PANELS.shown === 'coauthors' && CO.view === 'since';
  const on = () => shown() && DIFF.on && !!CO.since.ref;
  const first = (name) => name.split(/\s+/)[0];
  const and = (list) => (list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]);
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  // a name for a change that is the same tomorrow
  const nameFor = (...texts) => {
    let a = 5381, b = 52711;
    for (const c of texts.join('\u0000')) { const n = c.codePointAt(0); a = (a * 33 ^ n) >>> 0; b = (b * 31 + n) >>> 0; }
    return a.toString(36) + b.toString(36);
  };

  // ------------------------------------------------- opened and left

  function take(d) {
    const s = CO.since;
    Object.assign(s, { mark: d.mark, head: d.head, news: d.new, seen: new Set(d.seen) });
    PERSONS.git = d.people; PERSONS.known = d.known; showPeople();
  }
  CO.sinceNews = async () => { const s = CO.since; try { const d = await post('read'); if (CO.since === s) take(d); } catch (e) { /* the menu shows no number */ } return CO.since.news; };
  let run = 0;
  CO.sinceOpen = async () => {
    const s = CO.since, n = ++run;
    if (!s.origin) { const place = SRC.on ? null : navPlace(); s.origin = { place, state: SRC.on ? null : captureEditorState() }; }
    s.focus = true;
    try { take(await post('read')); if (!COMMITS || !COMMITS.length) await loadCommits(); } catch (e) { fail(e); return; }
    if (n !== run || !shown()) return;
    if (s.mark) await compare(s.mark.commit); else { CO.redraw(); focusCard(); }
  };
  async function compare(ref) {
    const s = CO.since;
    Object.assign(s, { ref, all: [], commits: [], at: null, busy: true });
    if (SRC.on) await toggleSource(false);
    if (!shown() || CO.since !== s) return;
    await loadCommits();                                   // there may be a new one
    const head = (COMMITS && COMMITS[0] || {}).hash;
    if (head) s.head = s.tip = head;
    if (!shown() || CO.since !== s) return;
    // The page does not follow the disk while a comparison is shown.  (After the
    // commit was read: what comes in between is new the next time.)
    if (DIFF.on) diffOff();
    s.ref = ref; s.busy = true;
    try {
      const d = await (await fetch('/api/state', { cache: 'no-store' })).json();
      commit(false);
      if (!PENDING_EXTERNAL && Object.keys(d.hashes).some((n) => FILES[n] && d.hashes[n] !== FILES[n].base && FILES[n].text === FILES[n].disk)) await load(true);
    } catch (e) { /* the page follows by itself */ }
    s.ref = ref; s.busy = true;
    if (!shown() || CO.since !== s) return;
    $('#diffbase').value = DIFF.want = ref === s.head ? 'head' : ref;
    CO.redraw();
    ACTIONS.diff();
  }
  CO.sinceClose = () => {
    const s = CO.since;
    run++;
    document.body.classList.remove('co-since');
    if (s.ref && DIFF.on) diffOff();
    Object.assign(s, { ref: null, all: [], at: null, busy: false, origin: null, focus: false });
  };
  // a commit that comes while the list is open: said, not shown under your eyes
  setInterval(async () => {
    const s = CO.since;
    if (!on() || s.busy || document.hidden) return;
    try { const d = await post('read'); if (CO.since === s && on() && d.head !== s.tip) { s.tip = d.head; CO.redraw(); } } catch (e) { /* the editor says so itself */ }
  }, 5000);
  // Esc: the panel goes, the cursor and the view are as before
  function leave() {
    const o = CO.since.origin;
    closePanel();
    if (!o) return;
    if (o.place) restoreAnchor(o.place);
    if (o.state) restoreEditorState(o.state);
  }

  // ------------------------------------------------- whose, why, what

  document.addEventListener('diff-drawn', async () => {
    const s = CO.since, base = $('#diffbase').value;
    if (!s.ref) return;
    if (!shown() || (base !== s.ref && !(base === 'head' && s.ref === s.head))) { s.ref = null; s.all = []; s.busy = false; CO.redraw(); return; }
    const all = DIFF.marks.slice(), files = {}, at = new Map();
    for (const m of all) {
      const seg = m.seg;
      if (!seg || !seg.file) continue;
      const f = files[seg.file] = files[seg.file] || { text: FILES[seg.file].text, blocks: [], gone: [] };
      if (m.classList.contains('diff-ghost')) at.set(m, ['gone', f.gone.push(seg.src) - 1]);
      else at.set(m, ['blocks', f.blocks.push([seg.line, seg.lastLine]) - 1]);
    }
    try {
      const d = await post('who', { ref: s.ref, files });
      if (!DIFF_SHOWN || CO.since !== s || !s.ref || DIFF.marks.length !== all.length || DIFF.marks.some((m, i) => m !== all[i])) return;
      for (const c of d.commits) c.author = personName(c.author);
      for (const f of Object.values(d.files)) for (const x of [...f.blocks, ...f.gone]) x.by = [...new Set(x.by.map((n) => n && personName(n)))];
      s.commits = d.commits; s.busy = false;
      const names = [...new Set(d.commits.map((c) => (c.own ? '' : c.author)))], known = new Map(d.commits.map((c) => [c.hash, c])), twice = new Map();
      s.all = all.map((m) => {
        const [k, i] = at.get(m) || [], f = m.seg && d.files[m.seg.file], x = (f && k && f[k][i]) || { by: [], commits: [] };
        const gone = m.classList.contains('diff-ghost'), src = m.seg ? contentOf(m.seg, m.seg.diffSrc !== undefined ? m.seg.diffSrc : m.seg.src) : '';
        const old = gone ? src : m.diffOld, now = gone ? '' : src;
        let { by, commits } = x;
        // only words or lines taken out: no line tells who did it
        if (!by.length && names.length === 1) { by = names; commits = d.commits.length === 1 ? [d.commits[0].hash] : []; }
        // a figure or table is more than its caption, which is all that is compared in the page
        const now0 = !gone && old !== undefined && ['figure', 'table'].includes(m.seg.kind) ? (m.seg.diffSrc !== undefined ? m.seg.diffSrc : m.seg.src) : '', more = now0 ? [m.diffWas, now0] : null;
        let key = nameFor(m.seg ? m.seg.file : '', ...(more || [old || '', now]));
        const n = twice.get(key) || 0; twice.set(key, n + 1); if (n) key += '.' + n;
        return { m, seg: m.seg, by, commits: commits.map((h) => known.get(h)).filter(Boolean), old, now, more, gone, key, place: placeOf(m) };
      });
      mend();
      arrange();
    } catch (e) { s.busy = false; fail(e); CO.redraw(); }
  });
  // A formula in a block of its own has no text to compare in: its picture shows it.
  function mend() {
    flushEdits();
    proofEnds();                 // one box at the end of a proof, as in the page
    for (const x of CO.since.all) {
      const c = !x.gone && x.old && !x.m.querySelector('.d-ins, .d-del') && x.m.querySelector('.chip.math.display');
      const m = c && mathDiff(x.old.trim(), x.now.trim());
      if (m) typesetInto(m.src, c, true);
    }
    if (EDIT_OBSERVER) EDIT_OBSERVER.takeRecords();
  }
  const placeOf = (m) => stood(m).replace(/^\u201c|\u201d$/g, '');
  function stood(m) {
    if (!m.seg) return 'The paper';
    if (['figure', 'table', 'code'].includes(m.seg.kind)) return CHAT.captionOf(m.seg)[0];
    if (!m.classList.contains('diff-ghost')) return CHAT.placeName(m.seg) || 'The start';
    // what was taken out is no block of the paper: where it stood
    for (let e = m.nextElementSibling || m.previousElementSibling; e; e = e.nextElementSibling) if (e.seg && ORDER.includes(e.seg)) { const at = CHAT.placeName(e.seg) || 'The start'; return e.seg.kind === 'heading' ? 'Before ' + at.replace(/[\u201c\u201d]/g, '') : at; }
    return 'The end';
  }
  const ours = (x) => x.by.length > 0 && x.by.every((n) => !n);
  const theirs = (s = CO.since) => s.all.filter((x) => !ours(x));
  function listed() {
    const s = CO.since;
    return s.all.filter((x) => (s.whose === null ? !ours(x) : s.whose === '' ? ours(x) : x.by.includes(s.whose)) && !s.seen.has(x.key));
  }
  // The changes of the list are those the comparison steps through and marks in
  // the scroll bar; the others are pale.
  function arrange() {
    const s = CO.since, keep = listed();
    const old = s.all.findIndex((x) => x.key === s.at);
    if (!keep.some((x) => x.key === s.at)) s.at = ((keep.find((x) => s.all.indexOf(x) > old) || keep[keep.length - 1]) || {}).key || null;
    for (const x of s.all) { x.m.classList.remove('diff-current'); x.m.classList.toggle('co-dim', !keep.includes(x)); }
    DIFF.marks = keep.map((x) => x.m);
    DIFF.cur = keep.findIndex((x) => x.key === s.at);
    if (DIFF.cur >= 0) DIFF.marks[DIFF.cur].classList.add('diff-current');
    fillDiffMap();
    CO.redraw();
    if (s.focus) { s.focus = false; const x = keep[DIFF.cur]; if (x) reveal(x); focusCard(); }
  }
  function reveal(x) {
    const move = () => {
      const box = x.m.getBoundingClientRect(), top = chromeBottom();
      if (box.top < top + 20 || box.bottom > innerHeight - 40) window.scrollBy(0, box.top - top - Math.max(24, (innerHeight - top - box.height) / 3));
    };
    move(); requestAnimationFrame(move);          // blocks out of view had an estimated height
  }
  function focusCard() {
    const a = document.activeElement;
    // (not from under the hands of someone who went on writing)
    if (a && a !== document.body && !$('#panel').contains(a) && !$('#bar').contains(a) && !$('#doc').contains(a)) return;
    const b = $('#panel-coauthors .co-body'), c = b.querySelector('.since-card') || b.querySelector('.co-card, .since-first button');
    if (c) { c.focus({ preventScroll: true }); c.scrollIntoView({ block: 'nearest' }); }
  }
  function select(x) {
    const s = CO.since, keep = listed();
    s.at = x.key;
    arrange();
    reveal(x); focusCard();
    announce(`Change ${keep.indexOf(x) + 1} of ${keep.length}, ${who(x)}, ${x.place}. ${x.commits[0] ? x.commits[0].subject : ''}`);
  }
  CO.sinceStep = (d) => {
    if (!on()) return false;
    const keep = listed(), k = keep.findIndex((x) => x.key === CO.since.at);
    if (!keep.length) { if (!CO.since.busy) toast('No change is left to read'); return true; }
    select(keep[k < 0 ? 0 : (k + d + keep.length) % keep.length]);
    return true;
  };

  // ------------------------------------------------- read, reply, ask

  async function setRead(body, then) {
    const s = CO.since;
    try { const d = await post('read', body); if (CO.since !== s) return; take(d); then(); } catch (e) { fail(e); }
  }
  function markRead(x) {
    const s = CO.since, left = theirs().filter((y) => y !== x && !s.seen.has(y.key));
    if (!left.length && s.mark && s.ref === s.mark.commit) { readAll(); return; }
    setRead({ seen: [...s.seen, x.key] }, () => { arrange(); const y = listed().find((z) => z.key === s.at); if (y) reveal(y); focusCard(); });
  }
  // up to the commit that was shown: one that came meanwhile is still new
  function readAll() {
    const s = CO.since, back = s.mark && { mark: true, commit: s.mark.commit, t: s.mark.t, seen: [...s.seen] };
    setRead({ mark: true, ...(s.head ? { commit: s.head } : {}), seen: [] }, () => { s.back = back; s.done = true; compare(s.mark.commit).then(focusCard); announce('The paper is marked as read'); });
  }
  function unread() {
    const s = CO.since, back = s.back;
    s.back = null; s.done = false;
    setRead(back, () => { s.focus = true; compare(s.mark.commit); });
  }
  // where a comment on a change stands: the block, and of its words the longest that are new
  function anchor(x) {
    let seg = x.seg;
    if (x.gone) { for (let e = x.m.nextElementSibling || x.m.previousElementSibling; e; e = e.nextElementSibling) if (e.seg && ORDER.includes(e.seg)) { seg = e.seg; break; } if (seg === x.seg) return null; }
    const src = seg.diffSrc !== undefined ? seg.diffSrc : seg.src, at = { file: seg.file, kind: seg.kind, block: src };
    const words = x.gone || x.old === undefined ? '' : (wordDiffRuns(x.old, x.now) || []).filter((r) => !r.eq).map((r) => r.b.map((u) => L.serializeTokens([u.tok])).join('').trim()).sort((a, b) => b.length - a.length)[0] || '';
    const from = words ? src.indexOf(words) : -1;
    if (from >= 0) Object.assign(at, { quote: words, from, before: src.slice(Math.max(0, from - 60), from), after: src.slice(from + words.length, from + words.length + 60) });
    const c = x.commits[0];
    return c ? { ...at, commit: c.hash, why: c.subject } : at;
  }
  const answers = (x) => CO.threads.filter((t) => {
    if (t.kind !== 'comment' || t.deleted || !t.at.commit || !x.commits.some((c) => c.hash === t.at.commit)) return false;
    const a = anchor(x);
    return a && t.at.file === a.file && t.at.block === a.block;
  });
  function ask(x) {
    const s = x.seg, c = x.commits[0], text = [`Before:\n${x.old === undefined ? '(new)' : x.old.trim()}`, `Now:\n${x.now.trim() || '(taken out)'}`, ...(c ? [`Reason given by ${c.author}: ${c.subject}${c.body ? '\n' + c.body : ''}`] : [])].join('\n\n');
    CHAT.add({ label: `${x.place}, change by ${who(x)}`, file: s.file, from: s.line, to: s.lastLine, text });
  }

  // ------------------------------------------------- the cards

  const who = (x) => and(x.by.map((n) => (n || 'you'))) || 'somebody';
  const Who = (x) => { const w = who(x); return w[0].toUpperCase() + w.slice(1); };
  // the words that changed, struck and inserted, without those around them
  function words(x) {
    const box = el('div', 'since-words'), put = (cls, src) => { src = src.replace(/^[\s,;.]+(?=[^\s,;.])/, ''); if (!src.trim()) return; const n = el('span', cls); renderTokens(L.tokenize(src.trim()), n, {}); if (box.childNodes.length) box.append(' '); box.append(n); };
    const src = (us) => us.map((u) => L.serializeTokens([u.tok])).join('');
    if (x.gone || x.old === undefined) { put(x.gone ? 'd-del' : 'd-ins', x.gone ? x.old : x.now); return box; }
    const runs = wordDiffRuns(x.old, x.now);
    if (!runs) { put('d-ins', x.now.slice(0, 400)); return box; }
    for (const r of runs) {
      if (r.eq) continue;
      const a = src(r.a).trim(), b = src(r.b).trim(), m = a[0] === '$' && b[0] === '$' || /^\\(begin|\[|\()/.test(a) ? mathDiff(a, b) : null;
      if (m) for (const [p, q] of m.parts) { put('d-del', p && `$${p}$`); put('d-ins', q && `$${q}$`); } else { put('d-del', a); put('d-ins', b); }
      if (box.childNodes.length > 24) break;
    }
    // what changed beside the caption: the cells, with their row and column
    const d = x.more && tableDiff.block(...x.more);
    if (d) { const cells = el('div', 'since-cells'); box.append(tableDiff.lines(d, cells, 'd-del', 'd-ins')); }
    if (!box.childNodes.length && x.more) box.append(el('span', 'co-small', 'Its LaTeX changed, not its caption.'));
    return box;
  }
  function head(x) {
    const h = el('div', 'card-head'), c = x.commits[0], w = el('span', 'when', c ? when(c.t) : x.by.includes('') ? 'not committed' : '');
    if (c) w.title = `Commit ${c.short}, ${new Date(c.t * 1000).toLocaleString('en-GB')}`;
    const face = x.by.find((n) => n) || (ours(x) ? CO.me.name : '');
    h.append(...(face ? [CO.face(face)] : []), el('b', 'co-name', x.by.length ? Who(x) : 'Text taken out'), w);
    return h;
  }
  const kind = (x) => (x.gone ? ', taken out' : x.old === undefined ? ', new' : '');
  function rowOf(x) {
    const r = el('div', 'co-card since-row');
    r.tabIndex = 0; r.dataset.k = x.key; r.go = () => select(x); r.setAttribute('role', 'button');
    r.onclick = () => { if (getSelection().isCollapsed) select(x); };
    r.append(head(x), el('div', 'since-place', x.place + kind(x)), words(x));
    return r;
  }
  function cardOf(x) {
    const c = el('div', 'co-card co-open since-card');
    c.tabIndex = 0; c.dataset.k = x.key; c.setAttribute('role', 'group'); c.setAttribute('aria-current', 'true'); c.setAttribute('aria-label', `Change by ${who(x)}: ${x.place}`);
    c.go = () => reveal(x); c.onclick = (e) => { if (!e.target.closest('button, textarea') && getSelection().isCollapsed) reveal(x); };
    c.append(head(x), el('div', 'since-place', x.place + kind(x)), words(x));
    for (const m of x.commits.slice(0, 3)) {
      const d = el('div', 'since-why');
      d.append(el('div', 'since-subject', m.subject + (x.commits.length > 1 && x.by.length > 1 ? ` (${first(m.author)})` : '')));
      if (m.body) d.append(el('div', 'since-body', m.body.replace(/([^\n])\n(?=[^\n\s*-])/g, '$1 ')));
      c.append(d);
    }
    if (x.commits.length > 3) c.append(small(`and ${plural(x.commits.length - 3, 'commit')} before`));
    for (const t of answers(x)) for (const said of [t, ...t.replies]) {
      const d = el('div', 'co-said co-reply'), h = el('div', 'card-head');
      h.append(CO.face(said.by), el('b', 'co-name', CO.nameOf(said)), el('span', 'when', when(said.t)));
      d.append(h, el('div', 'co-text', said.deleted ? '(deleted)' : said.text)); c.append(d);
    }
    const key = 'since ' + x.key, other = x.by.filter((n) => n), to = x.commits[0] && other.includes(x.commits[0].author) ? x.commits[0].author : other[0], place = anchor(x);
    if (CO.drafts.has(key)) {
      c.append(writer(key, 'Reply', async (text) => {
        await send([{ do: 'comment', text, at: place }]);
        toast(CO.git && CO.git.repo === false ? 'Written into ' + CO.file : `Posted. ${to ? first(to) + ' gets it' : 'It goes'} with your next Send.`, 'ok');
        setTimeout(focusCard, 0);
      }, () => { CO.redraw(); focusCard(); }, to ? 'Your reply to ' + first(to) : 'Your comment'));
      return c;
    }
    const acts = [], more = answers(x).length > 0;
    if (place) { const b = button(to ? 'Reply to ' + first(to) : 'Comment', () => { CO.drafts.set(key, ''); CO.redraw(); CO.focusKey('write ' + key); }, 'reply', 'Writes a comment at this change. It goes to your co-authors with the next Send'); acts.push(b); }
    acts.push(button('Mark read', () => markRead(x), 'read', 'It leaves this list, on this computer only'));
    if (more) acts.reverse();
    acts[0].classList.add('primary'); acts[0].dataset.lead = '1';
    acts.push(quiet(button('Ask the chat', () => ask(x), 'ask', 'Puts this change, before and now, with its reason, along with your question to the AI chat')));
    const r = row(...acts); r.classList.add('co-acts');
    c.append(r);
    return c;
  }

  // ------------------------------------------------- the view

  function base(body, label) {
    const s = CO.since, sel = el('select');
    sel.dataset.k = 'commit'; sel.setAttribute('aria-label', 'Compare with');
    if (!s.ref) sel.append(new Option('Choose a commit\u2026', ''));
    if (s.mark) sel.append(new Option('What I last read, ' + when(s.mark.t), s.mark.commit));
    for (const c of COMMITS || []) { if (s.mark && c.hash === s.mark.commit) continue; const o = new Option(`${c.short} ${CO.cut(c.subject, 34)} (${personName(c.author)})`, c.hash); o.title = c.subject; sel.append(o); }
    sel.value = s.ref || '';
    sel.onchange = () => { if (sel.value) { s.done = false; s.whose = null; s.focus = true; compare(sel.value); } };
    const r = row(el('span', 'co-small', label), sel); r.classList.add('since-base');
    body.append(r);
  }
  CO.drawSince = (body) => {
    const s = CO.since;
    document.body.classList.toggle('co-since', on());
    if (COMMITS && !COMMITS.length) { body.append(emptyState('Nothing to compare with.', 'The paper\'s folder has no Git commits. With Git, the changes of your co-authors stand here, with the reasons they gave.')); return; }
    if (s.busy || !COMMITS) { body.append(small('Reading the history\u2026')); return; }
    if (!s.ref || !DIFF.on) {
      if (!s.mark) {
        const e = emptyState('You have not marked the paper as read yet.', 'Mark it after a full reading, and this list starts there. It is kept on this computer, for you alone.'), b = button('Mark as read now', () => { s.back = null; setRead({ mark: true }, () => { s.focus = true; compare(s.mark.commit); }); }, 'mark');
        b.classList.add('primary'); e.classList.add('since-first'); e.append(b); body.append(e);
        base(body, 'Or see what changed since');
      } else { const b = button('Show the changes', () => { s.focus = true; compare(s.mark.commit); }, 'compare'); b.classList.add('primary'); body.append(row(b)); }
      return;
    }
    if (s.tip !== s.head) body.append(row(el('span', 'co-small', 'There is a new commit.'), quiet(button('Read it too', () => { s.focus = true; compare(s.ref); }, 'more'))));
    const list = listed(), k = list.findIndex((x) => x.key === s.at), left = theirs().filter((x) => !s.seen.has(x.key)), own = s.all.filter(ours);
    if (list.length) {
      const h = el('div', 'rv-head'), key = prettyChord(keysOfAct('review-next')[0] || '');
      h.append(el('span', '', `Change ${k + 1} of ${list.length}`));
      if (key) h.append(el('kbd', '', key));
      if (left.length > 1 && s.whose === null) { const b = quiet(button('Mark all read', readAll, 'mark', 'Remember the last commit as what you have read')); b.classList.add('since-all'); h.append(b); }
      body.append(h);
    } else if (s.whose !== null) body.append(small('None left.'));
    else {
      const since = s.mark && s.ref === s.mark.commit;
      const e = s.done ? emptyState('You have read everything.', 'What your co-authors change from now on stands here.')
        : since ? emptyState(`Nothing changed since you last read, ${when(s.mark.t)}.`, 'What your co-authors change stands here, with the reasons they gave.')
          : emptyState('Your co-authors changed nothing in the text since that commit.', '');
      e.classList.add('since-first');
      if (s.done && s.back) e.append(quiet(button('Not yet: show it again', unread, 'unread')));
      body.append(e);
    }
    const names = [...new Set(s.all.flatMap((x) => x.by))].filter((n) => n).sort();
    if (names.length > 1 || (s.whose !== null && own.length)) {
      const sel = el('select'); sel.dataset.k = 'who'; sel.setAttribute('aria-label', 'Whose changes');
      sel.append(new Option('All co-authors', 'all'), ...names.map((n) => new Option(n, 'n' + n)), ...(own.length ? [new Option('You', 'you')] : []));
      sel.value = s.whose === null ? 'all' : s.whose === '' ? 'you' : 'n' + s.whose;
      sel.onchange = () => { s.whose = sel.value === 'all' ? null : sel.value === 'you' ? '' : sel.value.slice(1); arrange(); };
      const r = row(el('span', 'co-small', 'Changes by'), sel); r.classList.add('since-base'); body.append(r);
    }
    for (const x of list) body.append(x.key === s.at ? cardOf(x) : rowOf(x));
    const read = theirs().length - left.length, foot = el('div', 'since-foot');
    if (read) foot.append(row(el('span', 'co-small', `${read} marked read`), quiet(button('Show again', () => setRead({ seen: [...s.seen].filter((n) => !s.all.some((x) => x.key === n)) }, arrange), 'unsee'))));
    if (own.length && s.whose === null) foot.append(row(el('span', 'co-small', `${plural(own.length, 'change')} of your own`), quiet(button('Show', () => { s.whose = ''; arrange(); }, 'own'))));
    body.append(foot);
    base(body, 'Compared with');
  };
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !shown() || !$('#panel-coauthors').contains(e.target) || e.target.closest('.co-write, select')) return;
    e.preventDefault(); e.stopPropagation(); leave();
  }, true);
  // the comparison was closed some other way
  document.addEventListener('paper-drawn', () => { const s = CO.since; if (s.ref && !DIFF.on && !s.busy) { s.ref = null; s.all = []; s.busy = false; CO.redraw(); } });
}
