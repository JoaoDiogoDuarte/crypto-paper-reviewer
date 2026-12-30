// A clash settled in the page: both changed the same sentence.  One card for
// each, with your version and theirs in full, in the panel beside the text and
// with the sentence marked.  A view of the Co-authors panel (coauthors.js draws
// it).  It is for files that changed on disk under unsaved edits (strip.js) and
// for changes of co-authors that Git could not put together (send.js).
//
//   CO.settleGo('disk' | 'git', { refused, names })  opens it
//   CO.settleStep(d)   F8 and Shift+F8, Alt+N and Alt+Shift+N in this view
//
// Nothing changes while there is a card to answer.  With the last answer all
// files are put together in one step of the undo, after both versions of each
// went into History; what a save had held back is then saved.
'use strict';
{
  const { post, button, row, small, writer, quiet, card } = CO.ui;
  const fresh = () => ({ from: null, refused: false, names: [], files: [], at: null, busy: '', error: '', moved: false, writing: null, who: '', origin: null, focus: false });
  CO.clash = fresh();
  CO.settleReset = () => { CO.clash = fresh(); };
  const shown = () => PANELS.shown === 'coauthors' && CO.view === 'settle';
  const all = () => CO.clash.files.flatMap((f) => f.parts.map((p, i) => ({ f, p, i, key: `${f.name}:${i}` })).filter((c) => c.p.by === 'clash')).sort((a, b) => a.p.order - b.p.order);      // (as they stand in the text)
  const settled = (c) => c.f.picks[c.i] !== undefined;
  const open = () => all().filter((c) => !settled(c));
  CO.settleCount = () => open().length;
  const first = (name) => name.split(/\s+/)[0];
  const Theirs = () => (CO.clash.who ? first(CO.clash.who) + '\u2019s' : 'On disk');

  // --------------------------------------------------------- what clashes

  async function versions() {
    const s = CO.clash;
    flushSource(); commit(false);
    if (s.from === 'git') {
      const r = await fetch('/api/mergeview/upstream', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ names: s.names }) }), d = await r.json();
      if (!r.ok) throw new Error(d.error);
      // (all is asked there that cannot be shown here as two sentences)
      const lost = s.names.filter((n) => !d.files.some((f) => f.name === n));
      if (lost.length) throw new Error(`Git cannot put ${lost.join(', ')} together, and it cannot be shown here as two versions. Nothing was changed. Run git merge in a terminal, in the folder of the paper`);
      return d.files;
    }
    const names = clashesLeft().map(([n]) => n);
    const r = await fetch('/api/mergeview/texts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
      body: JSON.stringify({ files: names.map((n) => ({ name: n, base: fileOf(n).base, base_text: fileOf(n).disk })) }) }), d = await r.json();
    if (!r.ok) throw new Error(d.error);
    // a file that is gone, or whose start is not known, is for the question of app.js
    return names.filter((n) => d.files[n] && !d.files[n].gone && d.files[n].base !== null).map((n) => ({ name: n, base: d.files[n].base, mine: fileOf(n).text, theirs: d.files[n].disk, hash: d.files[n].hash }));
  }
  // the first name of the one co-author whose commit is on disk, or ''
  const author = async (names) => { const w = [...new Set(Object.values((await post('changer', { names })).who))]; return w.length === 1 ? w[0] : ''; };
  CO.changer = async (names) => { try { return first(await author(names)); } catch (e) { return ''; } };
  const same = (a, b) => a.length === b.length && a.every((f, i) => f.name === b[i].name && f.base === b[i].base && f.mine === b[i].mine && f.theirs === b[i].theirs);
  // read again; the answers given stay where the same words still clash.  True: nothing moved
  async function read() {
    const s = CO.clash, got = await versions();
    if (CO.clash !== s) return false;
    if (same(got, s.files)) return true;
    const old = s.files;
    s.files = got.map((f) => ({ ...f, parts: MERGE.sentences(MERGE.parts(f.base, f.mine, f.theirs)), picks: {} }));
    const blocks = CO.pageBlocks();
    for (const c of all()) { const p = placeOf(c, blocks); c.p.order = p ? ORDER.indexOf(p.seg) : 1e9; }
    for (const c of all()) {
      const g = old.find((f) => f.name === c.f.name), k = g ? g.parts.findIndex((q) => q.by === 'clash' && q.was === c.p.was && q.mine === c.p.mine && q.theirs === c.p.theirs) : -1;
      if (k < 0 || g.picks[k] === undefined) continue;
      c.f.picks[c.i] = g.picks[k]; c.p.own = g.parts[k].own;
    }
    s.moved = old.length > 0;
    return false;
  }
  CO.settleGo = async (from, { refused = false, names = [] } = {}) => {
    const s = CO.clash;
    if (s.from !== from) Object.assign(s, fresh());
    Object.assign(s, { from, refused, names, focus: true, error: '' });
    if (from === 'git') s.who = theirName();
    if (shown()) CO.settleOpen(); else CO.show('settle');
  };
  const theirName = () => { const a = [...new Set((CO.git && CO.git.coming || []).map((c) => personName(c.author)))]; return a.length === 1 ? a[0] : ''; };
  let run = 0;
  CO.settleOpen = async () => {
    const s = CO.clash, n = ++run;
    if (!s.from) return;
    if (!s.origin) { const place = SRC.on ? null : navPlace(); s.origin = { place, state: SRC.on ? null : captureEditorState() }; }
    if (SRC.on) await toggleSource(false);
    if (DIFF.on) diffOff();
    try {
      if (s.from === 'disk') s.who = await author(clashesLeft().map(([x]) => x)).catch(() => '');
      await read();
      s.moved = false;
    } catch (e) { s.error = e instanceof TypeError ? 'The editor is not running: start it again. Your edits are still here.' : e.message; }
    if (n !== run || !shown() || CO.clash !== s) return;
    if (!s.error && s.files.length && !all().length) { await finish(); return; }      // it goes together after all
    const list = all();
    if (!list.some((c) => c.key === s.at)) s.at = ((open()[0] || list[0]) || {}).key || null;
    CO.redraw(); mark(true);
    if (s.focus) { s.focus = false; focusCard(); }
  };
  CO.settleClose = () => { run++; CO.paint('clash-now', []); CO.clash.origin = null; };
  function leave() {
    const s = CO.clash, o = s.origin;
    if (s.from === 'git') { CO.sent.focus = true; CO.show('send'); return; }
    closePanel();
    back(o);
  }
  function back(o) { if (!o) return; if (o.place) restoreAnchor(o.place); if (o.state) restoreEditorState(o.state); }

  // ----------------------------------------------------------- the sentence

  // where your version of it stands in the page: { seg, from, to }
  function placeOf(c, blocks = CO.pageBlocks()) {
    let at = 0;
    for (const p of c.f.parts.slice(0, c.i)) at += MERGE.side(p, 'mine').length;
    const lead = c.p.mine.length - c.p.mine.trimStart().length, from = at + lead, to = at + Math.max(lead, c.p.mine.trimEnd().length);
    if (blocks.texts[c.f.name] !== c.f.mine) return null;
    const mine = blocks.filter((b) => b.file === c.f.name), b = mine.find((x) => x.i <= from && x.e > from) || mine.find((x) => x.e > at) || mine[mine.length - 1];
    return b ? { seg: b.seg, from: Math.max(0, from - b.i), to: Math.min(b.src.length, to - b.i) } : null;
  }
  function mark(go) {
    const c = all().find((x) => x.key === CO.clash.at), p = c && placeOf(c);
    const r = p && p.seg.el && (p.to > p.from ? CO.range(p.seg, p.from, p.to) : null);
    CO.paint('clash-now', r ? [r] : []);
    if (!go || !p || !p.seg.el || !p.seg.el.isConnected) return;
    const move = () => {
      const box = (r && r.getClientRects().length ? r : p.seg.el).getBoundingClientRect(), top = chromeBottom();
      if (box.top < top + 20 || box.bottom > innerHeight - 40) window.scrollBy(0, box.top - top - Math.max(24, (innerHeight - top - box.height) / 3));
    };
    move(); requestAnimationFrame(move);          // blocks out of view had an estimated height
  }
  function where(c) {
    const p = placeOf(c), s = p && p.seg, file = c.f.name.split('/').pop();
    const words = s ? (['figure', 'table', 'code'].includes(s.kind) ? CHAT.captionOf(s)[0] : CHAT.placeName(s) || '').replace(/^\u201c|\u201d$/g, '') : '';
    return words || file;
  }

  // -------------------------------------------------------------- answers

  function select(c) { CO.clash.at = c.key; CO.redraw(); mark(true); focusCard(); announce(`${where(c)}: both changed this sentence. ${all().findIndex((x) => x.key === c.key) + 1} of ${all().length}`); }
  function focusCard() {
    const b = $('#panel-coauthors .co-body'), c = b && (b.querySelector('.settle-card.co-open') || b.querySelector('.co-card, button'));
    if (c) { c.focus({ preventScroll: true }); c.scrollIntoView({ block: 'nearest' }); }
  }
  CO.settleStep = (d) => {
    if (!shown() || !all().length) return false;
    const list = all(), k = list.findIndex((c) => c.key === CO.clash.at);
    select(list[(k + d + list.length) % list.length]);
    return true;
  };
  async function choose(c, pick) {
    const s = CO.clash;
    if (s.busy) return;
    c.f.picks[c.i] = pick;
    s.writing = null; s.moved = false;
    const list = all(), next = list.slice(list.findIndex((x) => x.key === c.key)).concat(list).find((x) => !settled(x));
    if (next) select(next); else await finish();
  }
  function rest(pick) { for (const c of open()) c.f.picks[c.i] = pick; CO.clash.writing = null; return finish(); }

  async function finish() {
    const s = CO.clash;
    if (s.busy) return;
    s.busy = 'Putting them together\u2026'; s.error = ''; CO.redraw();
    try {
      for (let k = 0; ; k++) {
        if (s.from === 'git' && !await CO.saveFirst()) throw new Error('What you wrote meanwhile is not saved yet: save it, then put them together');
        if (!await read() && (CO.clash !== s || open().length)) {        // it changed since: looked at again
          s.busy = ''; s.at = (open()[0] || {}).key || null; CO.redraw(); mark(true); focusCard();
          return;
        }
        const texts = Object.fromEntries(s.files.map((f) => [f.name, MERGE.text(f.parts, f.picks)]));
        if (s.from !== 'git') { await intoPage(s, texts); break; }
        // (saved once more between the two: with the answers given, again)
        if (await intoGit(s, texts) !== 'again' || open().length || k > 3) break;
      }
    } catch (e) { s.error = e instanceof TypeError ? 'The editor is not running: start it again. Your edits are still here.' : e.message; } finally { s.busy = ''; if (CO.clash === s) CO.redraw(); }
  }
  async function intoPage(s, texts) {
    if (!s.files.length) { closePanel(); return; }
    await post('keep', { who: s.who, files: s.files.map((f) => ({ name: f.name, mine: f.mine, theirs: f.theirs })) });
    flushSource(); commit(false);
    if (s.files.some((f) => fileOf(f.name).text !== f.mine)) throw new Error('You went on writing meanwhile: press it again');
    const y = viewAnchor(), caret = captureEditorState(), refused = s.refused, names = s.files.map((f) => f.name);
    takeDisk(Object.fromEntries(s.files.map((f) => [f.name, { text: texts[f.name], disk: f.theirs, base: f.hash }])));
    CO.settleReset();
    closePanel();
    render(); restoreEditorState(caret); restoreAnchor(y);
    for (const n of names) if (SRC.on && SRC.name === n) srcLoad(srcText(n));
    markEdited(); writeDraft(); clashSettled();
    if (refused && !SAVE_INSTEAD) await save();
    const left = editedFiles().some((n) => names.includes(n));
    toast(`${left ? 'Put together: save to keep it' : 'Settled and saved'}. Both versions are in History.`, 'ok');
  }
  async function intoGit(s, texts) {
    const files = Object.fromEntries(s.files.map((f) => [f.name, { text: texts[f.name], mine: f.hashes[0], theirs: f.hashes[1] }]));
    const mine = Object.fromEntries(s.files.map((f) => [f.name, MERGE.text(f.parts, Object.fromEntries(f.parts.map((p, i) => [i, p.by === 'clash' ? 'mine' : null])))]));
    if (await CO.sendSettled(files, s.who, mine)) { CO.settleReset(); const got = CO.sent.got; CO.sent.focus = true; CO.show('send'); CO.sent.got = got; toast('Settled. Both versions are in History.', 'ok'); }
    else if (CO.sent.state === 'clash') { s.names = CO.sent.clash; await read(); s.moved = true; s.at = (open()[0] || {}).key || null; return 'again'; } else { const { state, detail, ask, how } = CO.sent; CO.show('send'); Object.assign(CO.sent, { state, detail, ask, how }); CO.redraw(); }     // what stopped it is said there
  }

  // ------------------------------------------------------------ the cards

  // one version, with the words marked that the other has not
  function version(label, src, other) {
    const box = el('div', 'settle-side'), text = el('div', 'settle-text');
    box.append(el('div', 'settle-who', label), text);
    if (!src.trim()) { text.append(el('i', '', 'Taken out')); return box; }
    let plain = false;
    try {
      renderWordDiff(other.trim(), src.trim(), text);
      for (const e of text.querySelectorAll('.d-del')) if (!e.closest('.katex')) e.remove();
      plain = !text.textContent.trim() || !text.querySelector('.d-ins, .d-math') && !!other.trim() && !other.includes(src.trim());
    } catch (e) { plain = true; }
    if (plain) { text.replaceChildren(el('pre', 'settle-tex', src.trim())); }       // what changed is only in the LaTeX
    // a displayed formula marked whole: the part of its LaTeX that differs, below it
    if (!plain && other.trim() && text.querySelector('.d-ins .chip.display')) {
      const w = STRUCT.changes(other.trim(), src.trim());
      if (w.length) {
        const s = src.trim(), a = w[0].b, z = w[w.length - 1].b2, from = Math.max(0, a - 24), to = Math.min(s.length, z + 24), pre = el('pre', 'settle-tex');
        pre.append((from ? '\u2026' : '') + s.slice(from, a), el('span', 'd-ins', s.slice(a, z)), s.slice(z, to) + (to < s.length ? '\u2026' : ''));
        box.append(pre);
      }
    }
    still(text);
    return box;
  }
  const still = (box) => { for (const e of box.querySelectorAll('[contenteditable], [id], a, button, input')) { e.removeAttribute('contenteditable'); e.removeAttribute('id'); e.tabIndex = -1; } };
  // a clash inside a table: the cells that differ, or null
  function cellsOf(c) {
    const text = (pick) => c.f.parts.map((p, i) => MERGE.now(p, i === c.i ? pick : 'mine')).join('');
    let at = 0;
    for (const p of c.f.parts.slice(0, c.i)) at += MERGE.now(p, 'mine').length;
    if (!/\\begin\{tabular/.test(c.f.mine)) return null;
    try {
      const a = tableDiff.around(text('mine'), at, at + c.p.mine.trimEnd().length), b = a && tableDiff.around(text('theirs'), at, at + c.p.theirs.trimEnd().length);
      return b ? tableDiff(a, b) : null;
    } catch (e) { return null; }
  }
  function cellTable(d) {
    const t = el('table', 'settle-cells'), h = el('tr'), put = (tr, v) => {
      const td = el('td');
      if (v === null) td.append(el('i', '', 'No such row')); else if (Array.isArray(v)) v.forEach((x, i) => td.append(i ? ' | ' : '', tableDiff.put(x))); else if (v) td.append(tableDiff.put(v, 'd-ins')); else td.append(el('i', '', 'Empty'));
      tr.append(td);
    };
    for (const n of ['Cell', 'Yours', Theirs()]) { const th = el('th', '', n); th.scope = 'col'; h.append(th); }
    t.append(h);
    for (const c of d.cells) { const tr = el('tr'), th = el('th'); th.scope = 'row'; th.append(tableDiff.place(c)); tr.append(th); put(tr, c.was); put(tr, c.now); t.append(tr); }
    still(t);
    const box = el('div', 'settle-text');
    box.append(t);
    if (d.more) box.append(small('The lines, colours or alignment of the table differ too.'));
    return box;
  }
  const said = (c) => { const k = c.f.picks[c.i]; return k === 'mine' ? 'Yours is kept' : k === 'theirs' ? (CO.clash.who ? `${Theirs()} is taken` : 'The one on disk is taken') : 'You wrote it'; };
  function cardOf(c) {
    const s = CO.clash, on = c.key === s.at, x = card(c.key, 'settle-card' + (on ? ' co-open' : ''), on ? () => mark(true) : () => select(c)), h = el('div', 'card-head');
    x.setAttribute('role', 'group'); x.setAttribute('aria-label', `${where(c)}: both changed this sentence`);
    if (on) x.setAttribute('aria-current', 'true');
    h.append(el('b', 'co-name', where(c)), el('span', 'when', settled(c) ? said(c) : s.files.length > 1 ? c.f.name.split('/').pop() : ''));
    x.append(h);
    if (!on) { const t = el('div', 'settle-line'), d = cellsOf(c); try { if (d && d.cells.length) { d.cells.forEach((q, i) => t.append(i ? '; ' : '', tableDiff.place(q))); still(t); } else renderTokens(L.tokenize((c.p[settled(c) ? c.f.picks[c.i] : 'mine'] || '').trim()), t, {}); } catch (e) { t.textContent = c.p.mine; } x.append(t); return x; }
    const cells = cellsOf(c);
    if (cells && cells.cells.length) x.append(cellTable(cells)); else x.append(version('Yours', c.p.mine, c.p.theirs), version(Theirs(), c.p.theirs, c.p.mine));
    if (s.writing === c.key) { x.append(field(c)); return x; }
    const take = button(s.who ? `Take ${Theirs()}` : 'Take the one on disk', () => choose(c, 'theirs'), 'theirs ' + c.key, 'T'), keep = button('Keep mine', () => choose(c, 'mine'), 'mine ' + c.key, 'K'), write = button('Write it', () => writeIt(c), 'own ' + c.key, 'Write the sentence yourself (W)');
    take.classList.add('primary'); take.dataset.lead = '1';
    for (const [b, k] of [[take, 'T'], [keep, 'K'], [write, 'W']]) { b.dataset.keys = k; b.disabled = !!s.busy; }
    const r = row(take, keep, write); r.classList.add('co-acts');
    x.append(r);
    x.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.target.closest('input, textarea, select')) return;
      const b = { t: take, k: keep, w: write }[e.key.toLowerCase()];
      if (b) { e.preventDefault(); e.stopPropagation(); b.click(); }
    });
    return x;
  }
  function writeIt(c) {
    const s = CO.clash, key = 'settle ' + c.key;
    s.writing = c.key; s.lost = '';
    if (!CO.drafts.has(key)) CO.drafts.set(key, (c.p.own !== undefined ? c.p.own : c.p.mine.trim() ? c.p.mine : c.p.theirs).trim());
    CO.redraw(); CO.focusKey('write ' + key);
  }
  function field(c) {
    const s = CO.clash, key = 'settle ' + c.key, look = el('div', 'settle-text settle-look'), bad = el('p', 'settle-bad');
    const w = writer(key, 'Use this', async (text) => {
      const like = c.p.mine.trim() ? c.p.mine : c.p.theirs, whole = like.match(/^\s*/)[0] + text + like.match(/\s*$/)[0];
      const lost = MERGE.broken(c.p.mine, c.p.theirs, whole);
      if (lost.length) { s.lost = `${lost.slice(0, 3).join(', ')} lacks its other half.`; return false; }       // (drawn again with it)
      c.p.own = whole;
      await choose(c, 'own');
    }, () => { s.writing = null; CO.redraw(); focusCard(); }, 'The sentence as it should be, in LaTeX');
    const ta = w.querySelector('textarea');
    const draw = () => { look.textContent = ''; try { renderTokens(L.tokenize(ta.value.trim()), look, {}); } catch (e) { look.textContent = ta.value; } };
    ta.addEventListener('input', () => { bad.textContent = s.lost = ''; draw(); }); draw();
    bad.textContent = s.lost || '';
    bad.setAttribute('role', 'alert');
    ta.after(look, bad);
    return w;
  }

  const kindOf = (c) => (cellsOf(c) ? 'table' : /^\s*(\\\[|\$\$|\\begin\s*\{(equation|align|gather|multline|eqnarray|displaymath|flalign|alignat)\*?\})/.test(c.p.mine) ? 'equation' : 'sentence');
  CO.drawSettle = (body) => {
    const s = CO.clash, list = all(), left = open();
    if (s.error) { const p = el('p', 'settle-bad', s.error + (/[.!?]$/.test(s.error) ? '' : '.')); p.setAttribute('role', 'alert'); body.append(p); }
    if (!list.length) {
      if (!s.error) body.append(s.from && !s.files.length || s.busy ? small(s.busy || 'Reading both versions\u2026') : emptyState('Nothing to settle.', 'When you and a co-author change the same sentence, both versions stand here.'));
      return;
    }
    const kinds = new Set(list.map(kindOf)), what = kinds.size === 1 ? [...kinds][0] : 'place';
    const k = list.findIndex((c) => c.key === s.at), h = el('div', 'rv-head'), key = prettyChord(keysOfAct('review-next')[0] || '');
    h.append(el('span', '', list.length === 1 ? `Both changed this ${what}` : `Both changed ${list.length} ${what}s, ${left.length} left`));
    if (key && list.length > 1) h.append(el('kbd', '', key));
    body.append(h);
    if (s.moved) body.append(small('The text changed again meanwhile: this is how it is now.'));
    for (const c of list) body.append(cardOf(c));
    if (!left.length && !s.busy) { const b = button('Put them together', finish, 'finish', 'With the answers you gave'); b.classList.add('primary'); body.append(row(b)); }
    if (left.length > 2) {
      const r = row(el('span', 'co-small', `For the ${left.length} left:`), quiet(button(s.who ? `Take ${Theirs()}` : 'Take those on disk', () => rest('theirs'), 'rest theirs')), quiet(button('Keep mine', () => rest('mine'), 'rest mine')));
      r.classList.add('settle-rest'); body.append(r);
    }
    const foot = el('div', 'since-foot');
    const other = s.files.some((f) => f.parts.some((p) => p.by === 'theirs' && !p.spacing));
    foot.append(small(s.busy || `${s.from === 'git' || !s.refused ? 'Nothing changes' : 'Nothing is written'} before ${list.length === 1 ? 'you choose' : 'the last is chosen'}. Both versions are kept in History.${other ? ` What else ${s.who ? first(s.who) : 'was'} changed goes in too.` : ''}`));
    if (s.from === 'disk') foot.append(quiet(button('Other ways\u2026', () => showExternal(clashesLeft(), s.refused), 'ways', 'Keep all of yours, take the files on disk, or see everything that changed')));
    body.append(foot);
  };
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !shown() || !$('#panel-coauthors').contains(e.target) || e.target.closest('.co-write, select')) return;
    e.preventDefault(); e.stopPropagation(); leave();
  }, true);
  // settled some other way: in the question, by an undo, by a save
  document.addEventListener('paper-drawn', () => {
    const s = CO.clash;
    if (s.from !== 'disk' || s.busy) return;
    setTimeout(() => { if (CO.clash === s && !s.busy && !clashesLeft().length) { CO.settleReset(); if (shown()) closePanel(); } }, 0);
  });
}
