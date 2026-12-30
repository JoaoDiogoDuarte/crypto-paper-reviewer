// What the assistant proposes to change (chat.js, features/chat.py).  The
// changed words stand once, in the paper: over the block they change lies a
// copy of it with the proposal in it, and the author may write in the proposal
// there.  The block itself is hidden, never touched, so that saving, undoing and
// building know nothing of a proposal.  The card in the panel has the reason, the
// checks and the buttons; what the page cannot show as text (the preamble, a
// .bib, a table, a game) stands in the card as LaTeX.
//
// An accepted proposal is an unsaved edit like any other: a snapshot, then the
// new text of the file, so that Ctrl+Z takes it back.
'use strict';
{
  const { ui, call, complain, button, segName, placeLink, inline, lineAt, atEnd, toEnd, takeChanges, shownAsText } = CHAT;
  // (a proposal's id changes when one before it is accepted; its words do not)
  const keyOf = (c) => [c.file, c.old, c.new].join('\u0000');
  const P = { mine: new Map(), of: null, cur: null, raw: new Set(), write: null, groups: [], force: null, check: null, back: new Map(), seen: null, here: null, down: false, wait: false,
    keys: false, tab: false, from: null, lost: [], kept: new Set() };
  const nowOf = (c) => (P.mine.has(keyOf(c)) ? P.mine.get(keyOf(c)) : c.new);
  const byKey = (k) => CHAT.changes.find((c) => keyOf(c) === k);
  const current = () => byKey(P.cur) || CHAT.changes[0] || null;
  // The block of the page a proposal stands in, drawn or not; and the proposals
  // in the order of the paper: the preamble first, then the text, a .bib last.
  function blockOf(c, all = null) {
    const f = FILES[c.file];
    if (!f || !f.segs || c.created) return null;
    const at = place(c, f.text), line = c.line;
    let off = at ? at.a : 0, n = 0, last = null;
    if (!at) for (let k = 1; k < line; k++) { const i = f.text.indexOf('\n', off); if (i < 0) break; off = i + 1; }
    for (const s of f.segs) {
      const len = s.removed ? 0 : segSource(s, []).length;
      if (s.kind !== 'gap' && len) { if (n + len > off) return n <= off || !last ? s : (all || !at || c.old.trim() ? s : last); last = s; }
      n += len;
    }
    return last;
  }
  CHAT.sortChanges = (list) => {
    const rank = new Map(list.map((c) => {
      const s = blockOf(c), k = s ? ORDER.indexOf(s) : -1;
      return [c, s && k >= 0 ? k : FILES[c.file] && !c.file.endsWith('.bib') && !c.created ? -1 : 1e9];
    }));
    return list.map((c, i) => [c, i]).sort((x, y) => rank.get(x[0]) - rank.get(y[0]) || x[1] - y[1]).map((x) => x[0]);
  };
  // Changes that make sense only together are decided together: to accept one is
  // to accept those it needs, to reject one is to reject those that need it.
  function closure(ids, next) {
    const all = new Set(ids);
    for (let n = -1; n !== all.size;) { n = all.size; for (const c of CHAT.changes) next(c, all); }
    return CHAT.changes.filter((c) => all.has(c.id)).map((c) => c.id);
  }
  const withNeeded = (ids) => closure(ids, (c, all) => { if (all.has(c.id)) for (const k of c.needs || []) all.add(k); });
  const withUsers = (ids) => closure(ids, (c, all) => { if ((c.needs || []).some((k) => all.has(k))) all.add(c.id); });
  const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

  // The author's own wording of a proposal outlives a reload.
  const store = () => 'chat-mine:' + CHAT.id, storeLost = () => 'chat-lost:' + CHAT.id;
  function keepMine() {
    try { if (P.lost.length) localStorage.setItem(storeLost(), JSON.stringify(P.lost)); else localStorage.removeItem(storeLost()); } catch (e) { /* storage off */ }
    try { if (P.mine.size) localStorage.setItem(store(), JSON.stringify([...P.mine])); else localStorage.removeItem(store()); } catch (e) { /* storage off */ }
  }
  function readMine() {
    if (P.of === CHAT.id) return;
    P.of = CHAT.id; P.mine = new Map(); P.back = new Map(); P.raw = new Set(); P.lost = []; P.kept = new Set(); P.cur = P.write = P.check = null;
    try { P.lost = JSON.parse(localStorage.getItem(storeLost()) || '[]'); } catch (e) { /* storage off */ }
    try { P.mine = new Map(JSON.parse(localStorage.getItem(store()) || '[]')); } catch (e) { /* storage off */ }
  }
  function setMine(c, text) {
    const k = keyOf(c), was = nowOf(c);
    if (text === was) return;
    const b = P.back.get(k) || { undo: [], redo: [], t: 0 };
    P.back.set(k, b);
    if (Date.now() - b.t > 900 || !b.undo.length) b.undo.push(was);     // one step for a burst of typing
    b.t = Date.now(); b.redo = [];
    if (text === c.new) P.mine.delete(k); else P.mine.set(k, text);
    keepMine();
  }
  // The suggestion that took the place of one that is no more: of the same lines,
  // or the one most like it.
  function heir(file, old, now) {
    const words = (t) => new Set(t.match(/[\p{L}\p{N}\\]+/gu) || []), a = words(now);
    const like = (c) => { const b = words(c.new); return a.size && b.size ? [...a].filter((w) => b.has(w)).length / Math.max(a.size, b.size) : 0; };
    const renamed = CHAT.changes.find((c) => c.old === old && c.new === now);
    if (renamed) return renamed;
    const there = CHAT.changes.filter((c) => c.file === file);
    return (old.trim() && (there.find((c) => c.old === old) || there.find((c) => c.old.split(old).length === 2))) || there.map((c) => [like(c), c]).filter((x) => x[0] >= .5).sort((x, y) => y[0] - x[0]).map((x) => x[1])[0] || null;
  }
  // The words for that one: in place of their own lines only, or null.
  const inPlace = (c, old, text) => (c.old === old ? text : old.trim() && c.old.split(old).length === 2 ? c.old.split(old).join(text) : null);
  // The next answer changed a suggestion the author had written in: their words go
  // into the new one, or are shown above it where both changed the same words.
  function carryMine() {
    let gone = false;
    for (const [k, text] of [...P.mine]) {
      if (byKey(k)) continue;
      const [file, old, was] = k.split('\u0000'), c = heir(file, old, was);
      P.mine.delete(k); gone = true;
      if (c && !P.mine.has(keyOf(c))) {
        const parts = MERGE.parts(was, text, c.new), t = parts.some((p) => p.by === 'clash') ? null : MERGE.text(parts, {});
        if (t !== null && !MERGE.broken(text, c.new, t).length) {
          if (t !== c.new) { P.mine.set(keyOf(c), t); P.kept.add(keyOf(c)); }
          continue;
        }
      }
      P.lost.push({ file, old, was, text });
    }
    if (gone) keepMine();
  }
  // (decided: nothing of them is left to keep)
  const forget = (keys) => { for (const k of keys) P.mine.delete(k); keepMine(); };
  function drawLost() {
    for (const x of P.lost) {
      const box = el('div', 'chat-lost'), row = el('div', 'chat-decide'), c = heir(x.file, x.old, x.was), put = c ? inPlace(c, x.old, x.text) : null, pre = el('pre', '', x.text.trim());
      const act = (what, text, title, fn) => { const b = button('', text, title, fn); b.dataset.do = what; row.append(b); };
      const drop = () => { P.lost = P.lost.filter((y) => y !== x); keepMine(); };
      box.append(el('div', 'chat-note', `You wrote this in an earlier suggestion for ${x.file}. It is not in the paper${c ? ', and the last answer changed the same words' : ', and that suggestion is no more'}:`), pre);
      if (put !== null) act('lost-use', 'Use my words', 'Put them into the suggestion in place of its own', () => { drop(); P.cur = keyOf(c); P.write = null; setMine(c, put); drawPage(); drawCard(); show(c); });
      act('lost-copy', 'Copy', 'Copy them', async () => { try { await navigator.clipboard.writeText(x.text.trim()); toast('Copied', 'ok'); } catch (e) { toast('The clipboard is not open to this page', 'error'); } });
      act('lost-drop', 'Drop', 'Forget these words', () => { drop(); drawCard(); });
      box.append(row);
      ui.changes.append(box);
    }
  }

  // ------------------------------------------------------ where a proposal stands

  // The offsets of the lines a proposal replaces, in the text as it is in the
  // page now: found by the lines around them.
  function place(c, text) {
    if (c.created || typeof text !== 'string') return null;
    const [pre, post] = c.near, last = (pre.match(/[^\n]*\n$/) || [''])[0], next = (post.match(/^[^\n]*\n?/) || [''])[0];
    for (const [p, q, near] of [[pre, post, 1], [last, next, 1], [pre, ''], ['', post], ['', '']]) {
      const want = p + c.old + q, hits = [];
      if (!want.trim()) continue;
      for (let i = text.indexOf(want); i >= 0; i = text.indexOf(want, i + 1)) if (!i || text[i - 1] === '\n') hits.push(i + p.length);
      if (!hits.length || (hits.length > 1 && !near)) continue;
      const far = (i) => Math.abs(lineAt(text, i) - c.line);
      const a = hits.reduce((x, y) => (far(y) < far(x) ? y : x));
      return { a, b: a + c.old.length };
    }
    return null;
  }
  const same = (a, b, end) => { let n = 0; const m = Math.min(a.length, b.length); while (n < m && (end ? a[a.length - 1 - n] === b[b.length - 1 - n] : a[n] === b[n])) n++; return n; };
  // the part of the lines that differs
  function core(at, old, now) {
    const k = same(old, now), e = Math.min(same(old, now, true), old.length - k, now.length - k);
    return [at.a + k, at.b - e];
  }
  const isText = (s) => (s.kind === 'para' || s.kind === 'quote') && s.edit && s.el;
  const partsOf = (seg, src) => {
    if (seg.kind === 'heading') { const h = L.headingParts(src); return h && [h.prefix.length, h.title.length]; }
    if (seg.kind === 'figure' || seg.kind === 'table') { const h = L.captionParts(src); return h && [h.prefix.length, h.caption.length]; }
    return null;
  };
  // the blocks from x to y: { i, j, from, to, field }, or null when they are not text
  function blocksAt(segs, x, y) {
    let i, j;
    if (x === y) {
      const at = segs.map((s, k) => k).filter((k) => segs[k].from <= x && x <= segs[k].to);
      i = j = at.find((k) => isText(segs[k].seg)) ?? -1;
      // (a new paragraph at the end of a file, or before a heading)
      if (i < 0) { j = at.find((k) => segs[k].seg.kind === 'gap' && k && isText(segs[k - 1].seg)) ?? -1; i = j - 1; }
      if (i < 0) i = j = at.find((k) => segs[k].seg.kind !== 'gap') ?? -1;
      if (i < 0) return null;
    } else {
      i = segs.findIndex((s) => s.to > x); j = segs.length - 1;
      while (j > i && segs[j].from >= y) j--;
      if (i < 0) return null;
      const gap = (k) => segs[k] && segs[k].seg.kind === 'gap', text = (k) => segs[k] && isText(segs[k].seg);
      if (gap(i) && text(i - 1)) i--; else if (gap(i) && i === j && text(i + 1)) j++;
      if (gap(j) && text(j + 1)) j++;
    }
    const all = segs.slice(i, j + 1);
    if (i === j && all[0].seg.edit && all[0].seg.el) {
      const p = partsOf(all[0].seg, all[0].src);
      if (p && x >= all[0].from + p[0] && y <= all[0].from + p[0] + p[1]) return { i, j, from: all[0].from + p[0], to: all[0].from + p[0] + p[1], field: true };
    }
    if (!all.every((s) => s.seg.kind === 'gap' || isText(s.seg)) || !isText(all[0].seg)) return null;
    return { i, j, from: all[0].from, to: segs[j].to, field: false };
  }
  // The tokens of a text that a place would cut: [from, to] of the token, or null.
  // (words may be cut: a run of text is one token)
  function cutToken(src, at) {
    let n = 0;
    for (const t of L.tokenize(src)) {
      const e = n + L.serializeTokens([t]).length;
      if (e >= at) return e > at && n < at && t.t !== 'text' ? [n, e] : null;
      n = e;
    }
    return null;
  }
  // One proposal inside the text of its blocks: from, to, and the words before
  // and after; wide when a formula had to be taken whole.
  function pieceOf(c, at, src, base) {
    const now = nowOf(c);
    const head = Math.max(0, base - at.a), tail = Math.max(0, at.b - base - src.length);
    if (c.old.slice(0, head) !== now.slice(0, head) || c.old.slice(c.old.length - tail) !== now.slice(now.length - tail) || now.length < head + tail) return null;
    let old = c.old.slice(head, c.old.length - tail), text = now.slice(head, now.length - tail), a = at.a + head - base;
    const lead = same(old.match(/^\s*/)[0], text.match(/^\s*/)[0]);
    old = old.slice(lead); text = text.slice(lead); a += lead;
    const trail = same(old.match(/\s*$/)[0], text.match(/\s*$/)[0], true);
    old = old.slice(0, old.length - trail); text = text.slice(0, text.length - trail);
    const p = { c, a, b: a + old.length, old, text, wide: false, before: now.slice(0, head + lead), after: now.slice(now.length - tail - trail) };
    for (let k = 0; k < 8; k++) {
      const next = src.slice(0, p.a) + p.text + src.slice(p.b), gain = p.text.length - (p.b - p.a);
      const x = cutToken(src, p.a) || cutToken(next, p.a), y = cutToken(src, p.b) || (cutToken(next, p.b + gain) || []).map((n) => n - gain);
      const from = x ? x[0] : p.a, to = y && y.length ? y[1] : p.b;
      if (from === p.a && to === p.b) return p;
      p.text = src.slice(from, p.a) + p.text + src.slice(p.b, to); p.a = from; p.b = to; p.old = src.slice(from, to); p.wide = true;
    }
    return null;
  }
  // The blocks that show proposals, each with its pieces in order.
  function plan() {
    const out = [];
    if (!DOC || SRC.on || DIFF.on || DIFF_SHOWN || PANELS.shown !== 'chat' || CHAT.state !== 'idle') return out;
    flushEdits();
    for (const file of new Set(CHAT.changes.map((c) => c.file))) {
      const f = FILES[file];
      if (!f || !f.segs) continue;
      let n = 0;
      const segs = f.segs.map((seg) => { const src = segSource(seg); const s = { seg, src, from: n, to: n + src.length }; n = s.to; return s; });
      const text = segs.map((s) => s.src).join(''), found = [];
      for (const c of CHAT.changes) {
        if (c.file !== file || !shownAsText(c) || c.old.length + nowOf(c).length > 100000) continue;      // (so long a one stands in the card, as LaTeX)
        const at = place(c, text);
        if (!at) continue;
        const [x1, y1] = core(at, c.old, c.new), [x2, y2] = core(at, c.old, nowOf(c));
        const where = blocksAt(segs, Math.min(x1, x2), Math.max(y1, y2));
        if (where) found.push({ c, at, where });
      }
      found.sort((x, y) => x.at.a - y.at.a);
      const groups = [];
      for (const x of found) {
        const g = groups[groups.length - 1];
        if (g && !g.field && !x.where.field && x.where.i <= g.j) { g.j = Math.max(g.j, x.where.j); g.to = Math.max(g.to, x.where.to); g.all.push(x); }
        else if (g && g.field && x.where.field && g.i === x.where.i) g.all.push(x);
        else groups.push({ file, ...x.where, all: [x] });
      }
      for (const g of groups) {
        g.src = text.slice(g.from, g.to);
        g.segs = segs.slice(g.i, g.j + 1).map((s) => s.seg).filter((s) => s.el);
        g.pieces = [];
        let end = -1;
        for (const { c, at } of g.all) {
          const p = pieceOf(c, at, g.src, g.from);
          if (!p || p.a < end) continue;             // (two in one formula: the second when the first is settled)
          const next = g.src.slice(0, p.a) + p.text + g.src.slice(p.b);
          if (g.field ? /\n[ \t]*\n/.test(p.text) : L.segment(next).some((s) => !['para', 'quote', 'gap'].includes(s.kind))) continue;
          g.pieces.push(p); end = p.b;
        }
        if (g.pieces.length) out.push(g);
      }
    }
    return out;
  }

  // ---------------------------------------------- what one changes, and where

  // The blocks of a file with their sources (kept for the moment: a list asks for
  // the place of each suggestion).
  let cuts = null;
  function cutOf(file) {
    if (!cuts) { cuts = new Map(); setTimeout(() => { cuts = null; }, 0); }
    if (!cuts.has(file)) {
      let n = 0;
      const segs = FILES[file].segs.map((seg) => { const src = seg.removed ? '' : segSource(seg, [], null, false); const s = { seg, src, from: n, to: n + src.length }; n = s.to; return s; });
      cuts.set(file, { segs, text: segs.map((s) => s.src).join('') });
    }
    return cuts.get(file);
  }
  // Its words before and after, whole formulas where one changes, and the places
  // of the old ones in the file: { old, now, raw, at, spots: [[from, to]] }.
  // raw: only LaTeX can say it.
  function changeOf(c) {
    const kept = cuts && cuts.get(c), d = kept && kept.of === nowOf(c) ? kept : { ...findChange(c), of: nowOf(c) };
    if (cuts) cuts.set(c, d);
    return d;
  }
  function findChange(c) {
    const now = nowOf(c), f = FILES[c.file], long = c.old.length + now.length > 100000;
    let out = { old: c.old, now, raw: true, at: null, spots: [] };
    if (!f || !f.segs || c.created) return out;
    const { segs, text } = cutOf(c.file), at = place(c, text);
    if (!at) return out;
    out.at = at;
    let base = at.a;
    if (shownAsText(c) && !long) {
      const [x1, y1] = core(at, c.old, c.new), [x2, y2] = core(at, c.old, now), w = blocksAt(segs, Math.min(x1, x2), Math.max(y1, y2));
      const p = w && pieceOf(c, at, text.slice(w.from, w.to), w.from);
      if (p) { base = w.from + p.a; out = { ...out, old: p.old, now: p.text, raw: false }; }
    }
    out.spots = CHANGED.hunks(CHANGED.runs(out.old, out.now, out.raw)).map(([a, b]) => [base + a, base + b]);
    return out;
  }
  // The block of a table or a figure that it changes, before and after.
  function floatOf(c, at) {
    const s = at && cutOf(c.file).segs.find((x) => x.from <= at.a && at.b <= x.to && x.src.trim());
    return s && s.seg.el && /^(table|figure)$/.test(s.seg.kind) ? { seg: s.seg, old: s.src, now: s.src.slice(0, at.a - s.from) + nowOf(c) + s.src.slice(at.b - s.from) } : null;
  }
  // The places in the page for CHANGED.mark; none when the page does not show it.
  function targetsOf(c) {
    const d = changeOf(c), out = [];
    if (!d.at) return out;
    const fl = d.raw ? floatOf(c, d.at) : null;
    if (fl) {
      const g = CHANGED.games(fl.old, fl.now), rows = g ? g.lines.map(([i, l]) => fl.seg.el.querySelector(`.gline[data-game="${i}"][data-line="${l}"]`)).filter(Boolean) : [];
      const els = rows.length ? rows : CHANGED.cells(fl.seg, fl.old, fl.now);
      return els.length ? els.map((e) => ({ el: e })) : [{ seg: fl.seg }];
    }
    for (const [a, b] of d.spots) {
      for (const s of cutOf(c.file).segs) {
        if (s.seg.kind === 'gap' || s.seg.kind === 'hidden' || !s.seg.el || (a === b ? a < s.from || a > s.to : b <= s.from || a >= s.to)) continue;
        out.push({ seg: s.seg, from: Math.max(a, s.from) - s.from, to: Math.min(b, s.to) - s.from });
        if (a === b) break;
      }
    }
    if (!out.length) { const s = blockOf(c); if (s && s.el && s.kind !== 'hidden') out.push({ seg: s }); }
    return out;
  }
  // What it changes in a line, for a list: great -> little
  function brief(c) {
    const d = changeOf(c), r = CHANGED.runs(d.old, d.now, d.raw).find((x) => !x.eq), say = (us) => { const s = CHANGED.srcOf(us).trim(); return CO.cut((d.raw ? s : plainOfLatex(s)).replace(/\s+/g, ' ').trim(), 40); };
    if (!r || c.created) return whereOf(c);
    const a = say(r.a), b = say(r.b);
    return a && b ? `${a} \u2192 ${b}` : a ? `Remove \u201c${a}\u201d` : b ? `Add \u201c${b}\u201d` : whereOf(c);
  }
  // What it changes, for a card
  const long = new Set();
  function changeBody(c) {
    let box = null;
    if (P.raw.has(keyOf(c))) { box = el('div', 'chat-diff raw'); rawDiff(c.old, nowOf(c), box); return box; }
    const d = changeOf(c), fl = d.raw ? floatOf(c, d.at) : null, cells = d.raw ? tableWords(c) : null, g = fl && !cells ? CHANGED.games(fl.old, fl.now) : null;
    if (cells) return cells;
    box = g ? g.body : CHANGED.body(d.old, d.now, d.raw);
    CHANGED.fold(box, long.has(keyOf(c)), () => { long.add(keyOf(c)); });
    return box;
  }
  // (LaTeX is another view of it only where it is not shown as LaTeX already)
  const rawButton = (c, box, again) => {
    if (box.classList.contains('chg-raw')) return null;
    const b = button('quiet chat-raw', 'LaTeX', 'What changes, as LaTeX', () => { P.write = null; if (!P.raw.delete(keyOf(c))) P.raw.add(keyOf(c)); again(); });
    b.dataset.do = b.dataset.k = 'raw';
    b.setAttribute('aria-pressed', String(P.raw.has(keyOf(c))));
    return b;
  };
  const SAYS = 'Accept puts it into your paper, unsaved; Ctrl+Z takes it back. Reject leaves the paper as it is.';

  // ---------------------------------------------------------------- in the page

  const unmark = (box) => { for (const n of box.querySelectorAll('.prop-del')) n.remove(); for (const n of box.querySelectorAll('.prop-ins')) { while (n.firstChild) n.before(n.firstChild); n.remove(); } box.normalize(); return box; };
  // the LaTeX of a proposal as it stands in the page
  function read(p) {
    keepLettersOf(p.old + p.text);
    return ser(unmark(p.el.cloneNode(true)));
  }
  function drawPiece(p, ctx) {
    const box = p.el = el('span', 'prop');
    box.dataset.key = keyOf(p.c);
    const put = (units, cls, c) => { const s = el('span', cls); renderTokens(units.map((u) => u.tok), s, c); box.append(s); return s; };
    const runs = wordDiffRuns(p.old, p.text) || [{ eq: false, a: diffUnits(p.old), b: diffUnits(p.text) }];
    p.runs = runs;
    for (const r of runs) {
      if (r.eq) { renderTokens(r.b.map((u) => u.tok), box, ctx); continue; }
      if (r.a.length) { const d = put(r.a, 'prop-del', JSON.parse(JSON.stringify(ctx))); d.contentEditable = 'false'; d.setAttribute('aria-label', 'taken out'); }
      if (r.b.length) { const s = put(r.b, 'prop-ins', ctx); if (/^[.,;:!?)\]}]/.test(s.textContent)) s.classList.add('tight'); }
    }
    // a blank line shows as one, and a line break at the start of a line does not
    let line = /^[ \t]*\n/.test(p.text);
    for (const n of box.querySelectorAll('.chip.nl')) {
      if (n.closest('.prop-del')) continue;
      const b = n.previousSibling, after = b ? b.nodeType === 1 && b.classList.contains('nl') : line && n.parentElement === box.querySelector('.prop-ins');
      if (!b && after) n.classList.add('lead');
      else if (after || /\n[ \t]*\n/.test(n.dataset.src || '')) { n.classList.add('parbreak'); if (after && b) b.classList.add('lead'); }
      line = false;
    }
    p.shows = [...box.querySelectorAll('.prop-del, .prop-ins')].some((n) => /\S/.test(n.innerText || n.textContent) && !n.querySelector(':scope > .hidden:only-child'));
    p.writes = !p.wide && read(p) === p.text;
    box.contentEditable = String(p.writes);
    box.setAttribute('role', 'group');
    if (!p.writes) return box;
    box.spellcheck = true;
    new MutationObserver(() => {
      if (!p.el.isConnected) return;
      const said = read(p);
      if (said === p.said) return;
      p.said = said;
      setMine(p.c, p.before + said + p.after);
      drawCard();
    }).observe(box, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-src', 'data-prefix'] });
    p.said = p.text;
    return box;
  }
  // what numbers and environments the blocks begin with
  function contextOf(seg) {
    for (const [key, list] of RENDER_CACHE) if (list.some((x) => x.el === seg.el)) return JSON.parse(key.split('\u0000').find((s) => s.startsWith('{"sec"')) || '{}');
    return {};
  }
  function drawGroup(g) {
    const like = g.segs[0].edit;
    const box = g.el = like.cloneNode(false);
    box.removeAttribute('id'); box.classList.remove('quiet');
    box.classList.add('prop-text'); box.contentEditable = 'false';
    const ctx = g.field ? {} : contextOf(g.segs[0]);
    let at = 0;
    const plain = (src) => { if (src) renderTokens(L.tokenize(src), box, ctx); };
    // (a blank line of which the paper has one half and the proposal the other)
    const gap = (before, after) => { if (/\n[ \t]*$/.test(before) && /^[ \t]*\n/.test(after)) box.append(el('span', 'prop-break')); };
    for (const p of g.pieces) {
      plain(g.src.slice(at, p.a)); gap(g.src.slice(0, p.a), p.text);
      box.append(drawPiece(p, ctx)); at = p.b;
      gap(p.text, g.src.slice(at));
    }
    plain(g.src.slice(at));
    g.pieces = g.pieces.filter((p) => p.shows);
    if (!g.field) {
      hangItems(box);
      // the items of a proposal are items of the list, not of the one before
      for (const p of g.pieces) {
        if (![...p.el.querySelectorAll('.chip.item')].some((n) => !n.closest('.prop-del'))) continue;
        for (const n of [p.el, ...p.el.querySelectorAll(':scope > .prop-ins, :scope > .prop-del')]) hangItems(n);
        const li = p.el.closest('.li');
        if (!li || li.parentNode !== box) continue;
        const rest = []; for (let n = p.el; n; n = n.nextSibling) rest.push(n);
        li.after(...rest);
      }
      quietLeadingBreaks(box);
    }
    const tag = el('span', 'prop-tag', 'Suggestion');
    tag.setAttribute('aria-hidden', 'true');
    if (g.field) box.append(tag); else box.prepend(tag);        // (after a title or a caption)
    box.addEventListener('mousedown', (e) => {
      if (e.button || e.target.closest('.prop') || e.ctrlKey) return;
      e.preventDefault();                       // the rest of the block is the paper: written in as ever
      toPaper(g, e.clientX, e.clientY);
    });
    box.addEventListener('focusin', (e) => { const p = e.target.closest('.prop'); if (p && P.cur !== p.dataset.key) { P.cur = p.dataset.key; mark(); drawCard(); } });
    // chips are the page's to open; a click in a proposal that cannot be written in says how
    box.addEventListener('click', (e) => {
      const p = g.pieces.find((q) => q.el.contains(e.target));
      if (!p) { e.stopPropagation(); return; }
      P.cur = keyOf(p.c); mark();
      if (!p.writes) { e.stopPropagation(); e.preventDefault(); edit(p.c); } else drawCard();
    });
    return box;
  }
  const writing = (box) => !!box && (box.contains(document.activeElement) || !!(drawerChip && box.contains(drawerChip)));
  // The author writes in the block itself: it is shown as it is until they leave it.
  const inPaper = (g) => g.segs.some((s) => s === P.force || writing(s.edit));
  const sameGroup = (a, b) => a.file === b.file && a.src === b.src && a.pieces.map((p) => keyOf(p.c)).join() === b.pieces.map((p) => keyOf(p.c)).join();
  function clear() {
    for (const n of doc.querySelectorAll('.prop-under')) n.classList.remove('prop-under');
    for (const n of doc.querySelectorAll('.prop-text')) n.remove();
  }
  function drawPage() {
    clearTimeout(drawSoon.t);
    if (!doc) return;
    const was = P.groups, held = was.find((g) => writing(g.el) || (P.here && g.el.contains(P.here.node) && document.activeElement === document.body));
    const groups = plan();
    if (!groups.length && !was.length) { P.groups = []; mark(); return; }
    const caret = held && P.here, unders = new Set(doc.querySelectorAll('.prop-under'));
    // what is on the screen stays where it is
    const top = chromeBottom(), eye = ORDER.find((s) => s.el && s.el.isConnected && !s.el.classList.contains('prop-under') && s.el.getBoundingClientRect().top > top);
    const y = eye && eye.el.getBoundingClientRect().top;
    if (!held || !held.el.isConnected) clear();
    else { for (const n of doc.querySelectorAll('.prop-under')) n.classList.remove('prop-under'); for (const n of doc.querySelectorAll('.prop-text')) if (n !== held.el) n.remove(); }
    P.groups = [];
    for (let g of groups) {
      if (inPaper(g)) continue;
      const keep = held && sameGroup(held, g);
      if (keep) { held.segs = g.segs; g = held; } else { drawGroup(g); if (!g.pieces.length) continue; }
      if (g.field) { if (!g.el.isConnected) g.segs[0].edit.after(g.el); g.segs[0].edit.classList.add('prop-under'); }
      else { if (!g.el.isConnected) g.segs[0].el.before(g.el); for (const s of g.segs) s.el.classList.add('prop-under'); }
      P.groups.push(g);
    }
    if (held && !P.groups.includes(held)) held.el.remove();
    const sel = getSelection(), hid = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest('.prop-under');
    if (hid && !unders.has(hid)) P.left = { node: sel.anchorNode, off: sel.anchorOffset };
    if (eye && eye.el.isConnected && eye.el.getClientRects().length && !eye.el.classList.contains('prop-under')) { const d = eye.el.getBoundingClientRect().top - y; if (Math.abs(d) > 1) window.scrollBy(0, d); }
    if (caret && caret.node.isConnected && document.activeElement === document.body) {
      caret.node.parentElement.closest('.prop').focus({ preventScroll: true });
      caretTo(caret.node, Math.min(caret.off, caret.node.nodeType === 3 ? caret.node.data.length : caret.node.childNodes.length));
    }
    mark();
  }
  // (not under a pressed button: its click would be lost with it)
  const drawSoon = () => { clearTimeout(drawSoon.t); drawSoon.t = setTimeout(() => { if (P.down) { P.wait = true; return; } drawPage(); drawCard(); }, 0); };
  window.addEventListener('pointerdown', (e) => {
    const in_ = (sel) => !!(e.target.closest && e.target.closest(sel));
    P.down = in_('#panel-chat');
    P.tab = false;
    P.from = P.down ? where() : null;
    // (a click on Accept or Reject alone does not make keys of the letters typed after it)
    if (!in_('.chat-changes :is([data-do="yes"], [data-do="no"], [data-do="all"])')) P.keys = in_('.chat-change') && !in_('textarea');
    else if (P.from) P.keys = false;
  }, true);
  // A single letter decides only for one who has put the keyboard on the card:
  // with Tab, a click on it, Esc or the keys that go through the suggestions.
  window.addEventListener('keydown', (e) => {
    P.tab = e.key === 'Tab'; P.from = null;
    const card = e.target.closest && e.target.tagName !== 'TEXTAREA' && e.target.closest('.chat-change');
    if (!card && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) P.keys = false;
  }, true);
  window.addEventListener('focusin', (e) => { if (P.tab && e.target.closest && e.target.closest('.chat-change')) P.keys = true; }, true);
  for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => { P.down = false; if (P.wait) { P.wait = false; drawSoon(); } }, true);
  const pieceOn = (c) => { for (const g of P.groups) for (const p of g.pieces) if (keyOf(p.c) === keyOf(c)) return { g, p }; return null; };
  function mark() {
    const c = current(), n = CHAT.changes.length, box = c && CHAT.state === 'idle' && PANELS.shown === 'chat' && !pieceOn(c) ? blockOf(c) : null;
    for (const x of doc.querySelectorAll('.prop-at')) if (!box || x !== box.el) x.classList.remove('prop-at');
    if (box && box.el && box.kind !== 'hidden') box.el.classList.add('prop-at');
    // (Review marks its own; what is drawn in the page needs no mark)
    if (PANELS.shown !== 'review') CHANGED.mark('ai', box ? () => targetsOf(c).filter((t) => t.el || t.to !== undefined) : null);
    for (const g of P.groups) {
      for (const p of g.pieces) p.el.classList.toggle('cur', !!c && keyOf(p.c) === keyOf(c));
      const at = g.pieces.map((p) => CHAT.changes.findIndex((x) => keyOf(x) === keyOf(p.c)) + 1);
      g.el.querySelector('.prop-tag').textContent = 'Suggestion' + (n > 1 ? ' ' + at.join(', ') : '');
      for (const [k, p] of g.pieces.entries()) p.el.setAttribute('aria-label', `Suggestion ${at[k]} of ${n}`);
    }
  }
  // The place of the cursor in the paper: in a block, or in a suggestion as
  // letters of its LaTeX.
  function where() {
    const at = document.activeElement;
    if (!at || SRC.on || !doc.contains(at)) return null;
    const box = at.closest('.prop');
    if (!box) { const state = captureEditorState(); return state && { state }; }
    const p = P.groups.flatMap((g) => g.pieces).find((x) => x.el === box), r = selRange();
    if (!p) return null;
    let off = p.text.length;
    if (r && box.contains(r.startContainer)) {
      const part = document.createRange(), d = el('div');
      part.selectNodeContents(box); part.setEnd(r.startContainer, r.startOffset);
      d.append(part.cloneContents());
      off = ser(unmark(d)).length;
    }
    return { key: box.dataset.key, now: p.before.length + off, old: p.before.length + p.old.length };
  }
  // Into the block itself, at the place clicked in its copy.
  function toPaper(g, x, y) {
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
    const box = g.el, first = g.pieces[0].el, seg0 = g.segs[0], segN = g.segs[g.segs.length - 1];
    let from = 0, end = false;
    if (r && box.contains(r.startContainer)) {
      const span = document.createRange(); span.selectNodeContents(box);
      end = !!(first.compareDocumentPosition(r.startContainer) & 4);
      if (end) span.setStart(r.startContainer, r.startOffset); else span.setEnd(r.startContainer, r.startOffset);
      from = Math.max(0, span.toString().length - (end === g.field ? box.querySelector('.prop-tag').textContent.length : 0));
    }
    const seg = end ? segN : seg0;
    enter(seg, end ? Math.max(0, seg.edit.textContent.length - from) : from);
  }
  function enter(seg, off) {
    P.force = seg;
    drawPage();
    seg.edit.focus({ preventScroll: true });
    if (off !== undefined) {
      const w = document.createTreeWalker(seg.edit, 4);
      for (let n = w.nextNode(), left = off; n; n = w.nextNode()) { if (left <= n.data.length && !(n.parentElement.closest('[data-src]'))) { caretTo(n, left); break; } left = Math.max(0, left - n.data.length); }
    }
    P.force = null;
  }
  // a search, an undo or a link that puts the cursor into a hidden block shows it
  function reveal() {
    const s = getSelection(), n = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement);
    if (!n || !P.groups.length) return;
    const p = n.closest('.prop');
    if (p) { P.here = { node: s.anchorNode, off: s.anchorOffset }; return; }
    P.here = null;
    // left there when the block was hidden, not put there since
    if (P.left && P.left.node === s.anchorNode && P.left.off === s.anchorOffset) return;
    P.left = null;
    const under = n.closest('.prop-under'), box = under && under.closest('.seg');
    if (!box || !box.seg || !box.seg.edit) return;
    const r = s.getRangeAt(0).cloneRange();
    enter(box.seg);
    s.removeAllRanges(); s.addRange(r);
  }
  document.addEventListener('selectionchange', reveal);
  // the browser tells of a new selection a moment later: a key that comes first
  // would find the block still hidden, and what it writes would be lost
  for (const ev of ['keydown', 'compositionstart', 'beforeinput', 'paste']) window.addEventListener(ev, () => { if (P.groups.length) reveal(); }, true);
  doc.addEventListener('focusout', () => { if (P.groups.length || CHAT.changes.length) drawSoon(); });
  document.addEventListener('paper-drawn', () => { if (CHAT.changes.length) drawSoon(); });
  document.addEventListener('diff-drawn', () => { if (P.groups.length) drawSoon(); });

  // Keys inside a proposal: its own undo, Ctrl+Enter accepts, Esc goes to its card.
  window.addEventListener('keydown', (e) => {
    const box = e.target.closest && e.target.closest('.prop');
    if (!box || !doc.contains(box)) return;
    const c = byKey(box.dataset.key), ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (!c) return;
    const mineOnly = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (ctrl && /^[zy]$/i.test(e.key)) {
      const b = P.back.get(keyOf(c)), redo = e.key.toLowerCase() === 'y' || e.shiftKey;
      const from = b && (redo ? b.redo : b.undo);
      mineOnly();
      if (P.through === keyOf(c) && (!from || !from.length)) { document.activeElement.blur(); P.here = null; (redo ? ACTION_DEFS.find((d) => d[0] === 'redo')[4] : undo)(); return; }
      if (!from || !from.length) return;
      (redo ? b.undo : b.redo).push(nowOf(c));
      const to = from.pop();
      if (to === c.new) P.mine.delete(keyOf(c)); else P.mine.set(keyOf(c), to);
      b.t = 0;
      keepMine(); redraw(c);
    } else if (ctrl && e.key === 'Enter') { mineOnly(); P.keys = false; accept([c.id]); }
    else if (e.key === 'Escape') { mineOnly(); P.cur = keyOf(c); drawCard(); P.keys = true; toCard(); }
    else if (e.key === 'Enter' && !ctrl && !e.altKey) {
      mineOnly();
      const field = P.groups.some((g) => g.field && g.el.contains(box));
      const r = selRange();
      if (field || !r) return;
      r.deleteContents();
      const inside = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
      if (inside.closest('[data-src]')) return;
      const br = chip('parbreak', '\n\n', ''), t = document.createTextNode('\u200b');
      r.insertNode(br); br.after(t); caretTo(t, 1);
    } else if (ctrl && (e.key === 'Home' || e.key === 'End')) {       // to the ends of the proposal, not of the paper
      mineOnly();
      const r = document.createRange(), s = getSelection();
      r.selectNodeContents(box); r.collapse(e.key === 'Home');
      if (e.shiftKey && s.rangeCount) s.extend(r.startContainer, r.startOffset); else { s.removeAllRanges(); s.addRange(r); }
    } else if (!e.ctrlKey && !e.altKey && !e.metaKey) e.stopImmediatePropagation();    // letters and arrows: the browser's
  }, true);
  // (the page's own rules for typing are about its blocks)
  for (const ev of ['beforeinput', 'input']) window.addEventListener(ev, (e) => { if (e.target.closest && e.target.closest('#doc .prop')) e.stopImmediatePropagation(); }, true);
  window.addEventListener('paste', (e) => {
    if (!e.target.closest || !e.target.closest('#doc .prop')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s*\n\s*/g, ' '));
  }, true);
  // drawn again with the cursor at the end of what is proposed
  function redraw(c) {
    if (document.activeElement && document.activeElement.closest('.prop')) { P.here = null; document.activeElement.blur(); }
    drawPage(); drawCard();
    edit(c);
  }

  // ---------------------------------------------------------------- the card

  // The words of two sources, side by side as LaTeX.
  function rawDiff(a, b, into) {
    const words = (s) => s.match(/\s+|\\[A-Za-z@]+|[\p{L}\p{N}]+|[^\s]/gu) || [];
    const ops = a && b ? lcs(words(a), words(b), (x, y) => x === y) : null;
    if (!ops) { if (a) into.append(el('span', 'd-del', a)); if (b) into.append(el('span', 'd-ins', b)); return; }
    let last = null, op = null;
    for (const [o, x, y] of ops) {
      if (o !== op || !last) { last = el('span', { '-': 'd-del', '+': 'd-ins' }[o] || ''); into.append(last); op = o; }
      last.append(o === '+' ? y : x);
    }
  }
  // Why: the item of the answer that names the place.
  const ITEM = /^\s*(?:[-*+]|\d+[.)])?\s*[`*[(]*([\w./-]+\.(?:tex|bib)):(\d+)(?:[-\u2013](\d+))?[`*\])]*(?:\([^)]*\))?\s*[:\u2013\u2014-]?\s*(.+)$/;
  function reasonOf(c) {
    const lo = Math.min(c.line, c.now[0]), hi = Math.max(c.last, c.now[1]);
    for (const x of [...CHAT.items.values()].reverse()) {
      if (x.kind !== 'text') continue;
      let best = null;
      for (const l of x.text.split('\n')) {
        const m = ITEM.exec(l);
        if (!m || !(c.file === m[1] || c.file.endsWith('/' + m[1]))) continue;
        const a = +m[2], b = +(m[3] || a), far = Math.max(0, lo - b, a - hi);
        if (far <= 1 && (!best || far < best.far)) best = { far, text: m[4] };
      }
      if (best) return best.text;
    }
    return '';
  }
  // Prose alone may be accepted with others in one go: not a formula, nor
  // anything in a statement, a proof or a game.
  function isProse(c) {
    const on = pieceOn(c);
    if (!on || on.p.wide) return false;
    // (an abstract, a list or a quotation is prose like any other paragraph)
    if (on.g.segs.some((s) => CHAT.claimAt(s.edit) || s.edit.querySelector('.chip.thmhead') ||
      [...s.edit.querySelectorAll('.chip.envbegin')].some((k) => !/^(abstract|itemize|enumerate|description|quote|quotation)$/.test(k.dataset.env)))) return false;
    if (P.mine.has(keyOf(c)) && !balanced(c)) return false;
    return on.p.runs.every((r) => r.eq || [...r.a, ...r.b].every((u) => u.tok.t !== 'math' && u.tok.t !== 'env' && u.tok.t !== 'game' && !/\$|\\[[(]/.test(L.serializeTokens([u.tok]))));
  }
  const balanced = (c) => !brokenBalance(c.new, nowOf(c));

  // The build of the assistant's copy, with every proposal in it.
  async function check() {
    const sig = CHAT.id + '\u0000' + CHAT.changes.map(keyOf).join('\u0001');
    if (!CHAT.may('build')) { P.check = { sig, got: { ok: null }, n: CHAT.changes.length }; return; }
    if (!CHAT.changes.length || CHAT.state !== 'idle' || (P.check && P.check.sig === sig)) return;
    const mine = P.check = { sig, got: null, n: CHAT.changes.length };
    // (what was stopped halfway is not run on)
    if ([...CHAT.items.values()].slice(-2).some((x) => x.why === 'stopped')) { mine.got = { ok: null }; return; }
    try { mine.got = await call('/check', { chat: CHAT.id }); } catch (e) { mine.got = { ok: null }; }
    if (P.check !== mine) return;
    // a message sent meanwhile ends the build: it is done again after the answer
    if (mine.got.ended && (P.ended = P.ended === sig ? '' : sig)) { P.check = null; if (CHAT.state === 'idle') { check(); return; } }
    drawCard();
  }
  CHAT.recheck = () => { P.check = null; check(); drawCard(); };
  function checksOf(c) {
    const out = [], n = CHAT.changes.length, k = P.check, got = k && k.got;
    const all = k && k.n > 1 ? (k.n === 2 ? ' with both' : ` with all ${k.n}`) : '';
    if (P.mine.has(keyOf(c))) {
      out.push(['', CHAT.may('build') ? 'With your words, not built yet' : 'With your words']);
      if (!balanced(c)) out.push(['bad', 'A { or $ has no partner']);
    } else if (!k || !got) out.push(['wait', 'Building a copy\u2026']);
    else if (got.ok) {
      const miss = got.missing || [];
      out.push(miss.length ? ['bad', `Builds${all}, with a new ??: ${miss.slice(0, 3).join(', ')}${miss.length > 3 ? '\u2026' : ''}`] : ['ok', `Builds${all}; no new ??`]);
    } else if (got.ok === false) {
      const here = got.file === c.file && got.line >= c.now[0] - 1 && got.line <= c.now[1] + 1;
      if (BUILD.state === 'error') out.push(['', 'Not checked: the paper itself does not build']);
      else out.push(['bad', `Does not build${here ? '' : all}: ${here || !got.file ? '' : `${got.file}, line ${got.line}: `}${got.error || 'LaTeX stopped'}`]);
    } else if (got.error) out.push(['', `Not checked: ${got.error}`]);
    const f = FILES[c.file], at = f && place(c, f.text), line = at ? lineAt(f.text, at.a) : c.line, last = line + c.last - c.line;
    const added = c.new.split('\n').length - (c.new.endsWith('\n') ? 1 : 0);
    out.push(['ok', c.created ? `A new file of ${count(added, 'line')}` : !c.old ? `Adds ${count(added, 'line')}, changes none` : `Changes only ${last > line ? `lines ${line}\u2013${last}` : `line ${line}`}`]);
    if (!got && k && !P.mine.has(keyOf(c))) out.push(['', '\u00a0']);     // (kept for the pages, so that the buttons do not move)
    if (got && got.ok && got.pages && !P.mine.has(keyOf(c))) out.push(['', count(got.pages, 'page') + (!got.before ? '' : got.pages === got.before ? ', as before' : `, ${got.before} before`)]);
    return out;
  }
  // A change inside a table in words: which cells, or that the rows are the same
  // in another order. Null when only the LaTeX can say it.
  function tableWords(c) {
    const f = FILES[c.file], at = f && place(c, f.text);
    if (!at || !/&/.test(c.old + c.new)) return null;
    try {
      const old = tableDiff.around(f.text, at.a, at.a + c.old.trimEnd().length);
      if (!old) return null;
      const from = f.text.lastIndexOf(old, at.a), now = old.slice(0, at.a - from) + nowOf(c) + old.slice(at.b - from), box = el('div', 'chat-cells');
      const rows = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean), p = rows(c.old), q = rows(nowOf(c)), first = (r) => r.split(/(?<!\\)&/)[0].replace(/^(?:\\(?:hline|midrule|toprule)\s*)+/, '').trim();
      if (p.length > 1 && [...p].sort().join('\n') === [...q].sort().join('\n')) {
        box.append('The same rows in another order: ');
        q.filter((r) => /(?<!\\)&/.test(r)).forEach((r, i) => box.append(i ? ', ' : '', tableDiff.put(first(r))));
        return box;
      }
      const d = tableDiff(old, now);
      if (!d || !d.cells.length || d.more) return null;
      tableDiff.lines(d, box, 'd-del', 'd-ins');
      return box;
    } catch (e) { return null; }
  }
  function whereOf(c) {
    if (c.created) return `New file ${c.file}`;
    const on = pieceOn(c), s = on ? on.g.segs[0] : blockOf(c), name = s && s.el && s.kind !== 'hidden' ? segName(s) : '';
    if (name) return name;
    const f = FILES[c.file], at = f && place(c, f.text), line = at ? lineAt(f.text, at.a) : c.line;
    return c.file === DOC.main && f && line < lineAt(f.text, f.text.indexOf('\\begin{document}')) ? 'Preamble' : `${c.file.split('/').pop()}, line ${line}`;
  }
  function drawCard() {
    if (!ui.changes) return;
    if (P.down) { P.wait = true; return; }       // (a button is being pressed: its click would be lost)
    const stay = ui.changes.contains(document.activeElement) ? document.activeElement : null;
    if (stay && stay.tagName === 'TEXTAREA' && P.write && byKey(P.write)) { drawChecks(byKey(P.write)); return; }
    const focus = stay && stay.dataset.do, end = atEnd();
    ui.changes.textContent = '';
    drawLost();
    const n = CHAT.changes.length, c = current();
    if (c) {
      P.cur = keyOf(c);
      const k = CHAT.changes.indexOf(c), on = pieceOn(c), write = P.write === keyOf(c);
      const card = el('div', 'chat-change');
      card.dataset.id = c.id; card.dataset.do = 'card'; card.tabIndex = -1;       // (a click on it puts the keyboard there)
      card.setAttribute('role', 'group'); card.setAttribute('aria-label', `Suggestion ${k + 1} of ${n}`);
      const act = (what, cls, text, title, fn) => { const b = button(cls, text, title, fn); b.dataset.do = what; return b; };
      const head = el('div', 'chat-card');
      head.append(el('b', '', 'Suggestion'), el('span', 'chat-count', `${k + 1} of ${n}`));
      if (P.fresh && P.fresh.has(c.key)) { const s = el('span', 'chat-new', 'New'); s.title = 'Suggested in the last answer'; head.append(s); }
      const where = placeLink(c.file, c.line, whereOf(c));
      where.dataset.do = 'where';
      where.title = c.created ? c.file : `${c.file}, line ${c.line}: go there`;
      if (c.created) where.disabled = true; else if (on || blockOf(c) && blockOf(c).kind !== 'hidden' && blockOf(c).el) where.onclick = () => show(c);
      head.append(where);
      if (n > 1) {
        const step1 = (d, text, title) => { const b = act(d < 0 ? 'prev' : 'next', 'chat-step', text, title, () => step(d)); b.setAttribute('aria-label', title); return b; };
        head.append(step1(-1, '\u2039', 'Previous suggestion (Alt+Page Up)'), step1(1, '\u203a', 'Next suggestion (Alt+Page Down)'));
      }
      let body = null;
      card.append(head);
      const why = reasonOf(c);
      if (why) { const p = el('div', 'chat-why'); inline(why, p); card.append(p); }
      if (write) {
        const t = el('textarea', 'chat-write');
        t.value = nowOf(c); t.spellcheck = false; t.setAttribute('aria-label', 'The suggestion as LaTeX'); t.dataset.do = 'write';
        t.oninput = () => { setMine(c, t.value); size(); drawChecks(c); };
        const size = () => { t.style.height = 'auto'; t.style.height = Math.min(320, t.scrollHeight + 2) + 'px'; };
        t.onkeydown = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); P.write = null; t.blur(); drawPage(); drawCard(); P.keys = true; toCard(); }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); P.keys = false; accept([c.id]); }
        };
        card.append(t);
        setTimeout(size, 0);
      } else card.append(body = changeBody(c));
      if (P.kept.has(keyOf(c)) && P.mine.has(keyOf(c))) card.append(el('div', 'chat-note', 'Your words from before the last answer are in it.'));
      card.append(el('div', 'chat-checks'));
      const kin = [...new Set([...withNeeded([c.id]), ...withUsers([c.id])])].filter((id) => id !== c.id).map((id) => CHAT.changes.findIndex((x) => x.id === id) + 1);
      if (kin.length) {
        const both = (c.needs || []).length > 0, many = kin.length > 1;
        const list = kin.slice(0, 5).join(', ') + (kin.length > 5 ? '\u2026' : '');
        const users = withUsers([c.id]).length > 1;
        card.append(el('div', 'chat-note', `Belongs with suggestion${many ? 's' : ''} ${list}: ` + (both && users ? 'accepted or rejected together.' : both ? `accepting this one accepts ${many ? 'them' : 'it'} too.` : `rejecting this one rejects ${many ? 'them' : 'it'} too.`)));
      }
      if (c.failed) {
        const there = FILES[c.file] || SRC.extra[c.file];
        card.append(el('div', 'chat-note bad', there ? 'Not accepted: the paper has been edited at this place since.' : `Not accepted: ${c.file} is not in the paper any more.`));
        if (there) card.append(act('compare', 'chat-compare', 'Compare and choose\u2026', 'Your words and the suggested ones side by side', () => compare(c)));
      }
      const foot = el('div', 'chat-decide');
      foot.append(act('yes', 'chat-yes primary', 'Accept', 'Put this into the paper, as an unsaved edit (A)', () => accept([c.id])),
        act('edit', 'chat-edit', 'Edit', on && on.p.writes ? 'Write in the suggestion, in the paper (E)' : 'Write in the LaTeX of the suggestion (E)', () => edit(c)),
        act('no', 'chat-no', 'Reject', 'Drop this suggestion (R)', () => reject([c.id])));
      const t = body && rawButton(c, body, drawCard);
      if (t) foot.append(t);
      card.append(foot, el('div', 'chg-says', SAYS));
      card.onkeydown = (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.target.tagName === 'TEXTAREA') return;
        const fn = { a: () => accept([c.id]), e: () => edit(c), r: () => reject([c.id]), ArrowRight: () => step(1), ArrowLeft: () => step(-1) }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
        if (!fn) return;
        e.preventDefault(); e.stopPropagation();
        if (e.key.length > 1) fn();
        else if (!P.keys) toast('Nothing decided. Press Tab or click the suggestion first: then A accepts, E edits and R rejects');
        else if (!e.repeat) fn();
      };
      ui.changes.append(card);
      if (n > 1) {
        const all = el('div', 'chat-all'), prose = CHAT.changes.filter(isProse), nums = prose.map((x) => CHAT.changes.indexOf(x) + 1), which = nums.slice(0, -1).join(', ') + ' and ' + nums[nums.length - 1];
        if (prose.length > 1) all.append(act('all', 'chat-yes-all', prose.length === n ? 'Accept all' : prose.length > 5 ? `Accept ${prose.length} that change words only` : `Accept ${which}`,
          prose.length === n ? 'Put every suggestion into the paper, as one unsaved edit' : `Suggestions ${which} change words only. Formulas, statements, proofs, games and LaTeX are accepted one at a time`, () => accept(prose.map((x) => x.id))));
        all.append(act('none', 'chat-no-all', 'Reject all', 'Drop every suggestion', () => reject(CHAT.changes.map((x) => x.id))));
        ui.changes.append(all);
      }
      drawChecks(c);
    }
    if (CHAT.others.length) ui.changes.append(el('div', 'chat-note', 'Not taken over, since the editor changes .tex and .bib files only: ' +
      CHAT.others.map((o) => `${o.file} (${o.what})`).join(', ') + `. The agent's copy is in .paper-editor/chat/${CHAT.id}/copy.`));
    if (focus) { const b = ui.changes.querySelector(`[data-do="${focus}"]`); if (b) b.focus({ preventScroll: true }); }
    if (end) toEnd();
  }
  function drawChecks(c) {
    const box = ui.changes.querySelector('.chat-checks');
    if (box) box.replaceChildren(...checksOf(c).map(([kind, text]) => el('div', 'chat-check ' + kind, text)));
  }
  const toCard = () => { const b = ui.changes && ui.changes.querySelector('.chat-yes'); if (b) { b.focus({ preventScroll: true }); b.closest('.chat-change').scrollIntoView({ block: 'nearest' }); } else if (ui.log) ui.log.focus({ preventScroll: true }); };
  // The proposal comes into view; the cursor stays where it is.
  function show(c) {
    const on = pieceOn(c);
    if (!on) {       // not drawn in the page (a table, or edited over): its block comes into view
      const s = blockOf(c), box = s && s.el && s.el.isConnected && s.kind !== 'hidden' ? s.el : null;
      if (!box || !box.getClientRects().length) return;
      if (anchorHold) anchorHold();
      const r = box.getBoundingClientRect(), top = chromeBottom();
      if (r.top < top || r.bottom > innerHeight - 20) window.scrollBy(0, r.top - top - Math.max(24, (innerHeight - top - r.height) / 2));
      return;
    }
    if (on.g.field) showLeftOut(on.g.segs[0].el);
    if (anchorHold) anchorHold();
    const r = (on.p.el.querySelector('.prop-ins, .prop-del') || on.p.el).getBoundingClientRect(), top = chromeBottom();
    if (r.top < top + 24 || r.bottom > innerHeight - 40) window.scrollBy(0, r.top - top - (innerHeight - top) / 3);
  }
  function step(d) {
    const n = CHAT.changes.length;
    if (!n) { toast('The assistant suggests nothing now'); return; }
    if (PANELS.shown !== 'chat') { openPanel('chat'); drawPage(); d = 0; }
    P.write = null;
    P.cur = keyOf(CHAT.changes[(CHAT.changes.indexOf(current()) + d + n) % n]);
    mark(); drawCard(); show(current()); P.keys = true; toCard();
  }
  function edit(c) {
    P.cur = keyOf(c);
    const on = pieceOn(c);
    if (on && on.p.writes) {
      show(c); mark(); drawCard();
      on.p.el.focus({ preventScroll: true });
      const ins = [...on.p.el.querySelectorAll('.prop-ins')].pop(), r = document.createRange();
      // (with nothing but the full stop after the new words, writing goes on after it)
      const rest = document.createRange(); rest.selectNodeContents(on.p.el); if (ins) rest.setStartAfter(ins);
      r.selectNodeContents(!ins || /^[\s.,;:!?)\u200b]*$/.test(rest.toString()) && !rest.cloneContents().querySelector('.chip') ? on.p.el : ins); r.collapse(false);
      getSelection().removeAllRanges(); getSelection().addRange(r);
      return;
    }
    P.write = keyOf(c);
    drawCard();
    const t = ui.changes.querySelector('.chat-write');
    if (t) { t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length); }
  }
  // After an answer the card shows the first proposal that is new with it, and
  // says so where older ones wait too.
  function findNew() {
    const got = [...CHAT.items.values()], asked = got.map((x) => x.kind).lastIndexOf('user'), item = got.slice(asked + 1).find((x) => x.kind === 'changes' && x.keys);
    if (!CHAT.changes.length || CHAT.state !== 'idle') return;
    const is = CHAT.changes.filter((c) => item && item.keys.includes(c.key));
    P.fresh = new Set(is.length < CHAT.changes.length ? is.map((c) => c.key) : []);
    const of = CHAT.id + ' ' + (item ? item.id : '');
    if (item && P.newest !== of) { P.newest = of; if (is.length) P.cur = keyOf(is[0]); }
  }
  CHAT.drawChanges = () => {
    readMine();
    findNew();
    const keys = CHAT.changes.map(keyOf).join('\u0001'), fresh = keys && keys !== P.seen;
    P.seen = keys;
    if (CHAT.known && CHAT.state === 'idle') carryMine();
    check();
    drawPage(); drawCard();
    // the answer is a change: it is brought into view for one who waits in the chat
    if (fresh && $('#panel').contains(document.activeElement)) show(current());
  };

  // --------------------------------------------------------------- decisions

  const pageTexts = (names) => Object.fromEntries(names.map((n) => [n, FILES[n] ? FILES[n].text : SRC.extra[n] ? SRC.extra[n].text : undefined]));

  // A change that does not fit any more: both sides shown, and the text chosen
  // goes in as an accepted change does.
  async function compare(c) {
    if (CHAT.busy) return;
    leaveDrawer(); flushSource(); commit(false);
    const mine = pageTexts([c.file])[c.file];
    if (typeof mine !== 'string') { toast(`${c.file} is not in the paper any more`, 'error'); return; }
    try {
      const res = await call('/merge', { chat: CHAT.id, ids: [c.id], texts: { [c.file]: mine } });
      const clash = (res.clash || {})[c.id];
      if (!clash) return accept([c.id]);         // it fits again
      const text = await askMerge({ name: c.file, base: clash.base, mine, theirs: clash.theirs }, { title: 'The paper was edited at this place since', theirs: 'suggested', only: 'theirs',
        text: 'The merged text is an unsaved edit. Your other edits of the file stay as they are.' });
      if (text !== null) await accept([c.id], { from: mine, text });
    } catch (e) { complain(e); }
  }
  // A proposal whose lines still stand in the page goes in from here, with what
  // the author wrote in it; the server merges the others, or says they clash.
  async function mergeAll(wanted, texts, chosen) {
    if (chosen) return { texts: { [wanted[0].file]: chosen.text }, done: wanted.map((c) => c.id), failed: [] };
    const mid = { ...texts }, out = { texts: {}, done: [], failed: [] }, rest = [];
    for (const c of wanted) {
      const own = P.mine.has(keyOf(c)), at = own && c.created && mid[c.file] === undefined ? { a: 0, b: 0 } : place(c, mid[c.file]);
      if (!at) { if (own) out.failed.push(c.id); else rest.push(c); continue; }
      const t = mid[c.file] || '';
      out.texts[c.file] = mid[c.file] = t.slice(0, at.a) + nowOf(c) + t.slice(at.b);
      out.done.push(c.id);
    }
    if (rest.length) {
      const res = await call('/merge', { chat: CHAT.id, ids: rest.map((c) => c.id), texts: mid });
      Object.assign(out.texts, res.texts); out.done.push(...res.done); out.failed.push(...res.failed);
    }
    return out;
  }
  // All of what belongs together goes in, or none of it.
  async function mergeWhole(wanted, texts, chosen) {
    if (chosen && wanted.length > 1) {
      const c = wanted.find((x) => x.id === chosen.id), first = await mergeAll([c], texts, chosen);
      const more = await mergeAll(wanted.filter((x) => x !== c), { ...texts, ...first.texts });
      return more.failed.length ? { texts: {}, done: [], failed: more.failed } : { texts: { ...first.texts, ...more.texts }, done: [c.id, ...more.done], failed: [] };
    }
    const failed = [];
    for (let some = wanted; ;) {
      const res = await mergeAll(some, texts, chosen);
      failed.push(...res.failed);
      if (!res.failed.length) return { ...res, failed };
      const out = new Set(withUsers(res.failed)), left = some.filter((c) => !out.has(c.id));
      if (left.length === res.done.length) return { ...res, failed };
      if (!left.length) return { texts: {}, done: [], failed };
      some = left;
    }
  }
  // What a decision did to the assistant's texts, kept with the step of the undo:
  // Ctrl+Z brings the proposals back, and a redo decides them again.
  function takeBack(step, id, own, from) {
    const send = async (again) => {
      while (CHAT.busy || (CHAT.id === id && CHAT.state !== 'idle')) await new Promise((r) => setTimeout(r, 60));
      CHAT.busy = true;
      try {
        const s = await step;
        if (!s) return;
        const got = await call('/unsettle', { chat: id, step: s, again });
        if (CHAT.id !== id) return;
        if (again) forget(own.map((x) => x[0])); else { for (const [k, v] of own) P.mine.set(k, v); P.back = new Map(); P.cur = null; }
        takeChanges(got);
        if (!again) {
          const back = CHAT.changes.filter((c) => s.keys.includes(c.key));
          if (back.length) {
            P.cur = keyOf(back[0]); mark(); drawCard();
            const mine = from && back.find((c) => keyOf(c) === from.key), inText = from && doc.contains(document.activeElement);
            if (PANELS.shown !== 'chat' || (inText && !mine)) return;
            // who wrote in it is in it again; the next Ctrl+Z or its opposite is the paper's
            if (mine && inText) { P.through = from.key; document.activeElement.blur(); P.here = null; redraw(mine); } else { toCard(); drawPage(); show(back[0]); }
          }
        }
      } catch (e) { complain(e); } finally { CHAT.busy = false; }
    };
    let line = Promise.resolve();        // (undo and redo pressed quickly: one after the other)
    const run = (again) => { line = line.then(() => send(again)); };
    return { back: () => run(false), again: () => run(true) };
  }
  async function accept(ids, chosen) {
    if (CHAT.busy || !ids.length) return;
    if (chosen) chosen.id = ids[0];
    ids = withNeeded(ids);
    if (!ids.length) return;         // (pressed twice: they are in)
    if (SAVING) { toast('The paper is being saved: try again in a moment'); return; }
    leaveDrawer();
    if (drawerChip) { toast('Close the open formula first', 'error'); return; }
    if ($('#figview') && !$('#figview').hidden) { toast('Close the figure viewer first', 'error'); return; }
    const wanted = CHAT.changes.filter((c) => ids.includes(c.id)), names = [...new Set(wanted.map((c) => c.file))];
    if (wanted.some((c) => !balanced(c))) { toast('Not accepted: a { or $ in it has no partner', 'error'); return; }
    if (DIFF.on) leaveDiff();
    CHAT.busy = true;
    const was = focusNow();
    const before = CHAT.changes, first = before.findIndex((c) => ids.includes(c.id));
    let settled = () => {};
    try {
      for (const n of names) {
        if (FILES[n] && !CHAT.reads(n)) delete FILES[n];
        if (FILES[n] || SRC.extra[n]) continue;
        const r = await fetch('/api/srcfile?name=' + encodeURIComponent(n));
        const d = r.ok ? await r.json() : null;
        if (d) SRC.extra[n] = { text: d.text, disk: d.text, base: d.hash, truncated: !!d.truncated };
      }
      let res, texts;
      for (let tries = 0; ; tries++) {
        flushSource(); commit(false);
        texts = pageTexts(names);
        const said = wanted.map(nowOf);
        if (chosen && texts[names[0]] !== chosen.from) throw new Error('the paper was edited meanwhile: compare again');
        res = await mergeWhole(wanted, texts, chosen);
        flushSource(); commit(false);
        // what the author did while the server answered
        if (SAVING) throw new Error('the paper is being saved: try again in a moment');
        if ($('#figview') && !$('#figview').hidden) throw new Error('close the figure viewer first');
        if (drawerChip) { leaveDrawer(); commit(false); if (drawerChip) throw new Error('close the open formula first'); }
        if (DIFF.on) leaveDiff();
        if (wanted.some((c) => !balanced(c))) throw new Error('not accepted: a { or $ in it has no partner');
        const now = pageTexts(names);
        if (names.every((n) => now[n] === texts[n]) && wanted.every((c, i) => nowOf(c) === said[i])) break;      // (nothing typed meanwhile)
        if (tries > 4) throw new Error('the paper is being edited: try again');
      }
      const got = Object.keys(res.texts);
      if (got.length) {
        const extra = got.filter((n) => !FILES[n] && !(n.endsWith('.tex') && texts[n] === undefined));
        const made = got.filter((n) => !FILES[n] && !extra.includes(n));
        snapshot([...extra, ...made]);
        const top = HISTORY.undo[HISTORY.undo.length - 1], own = wanted.filter((c) => P.mine.has(keyOf(c))).map((c) => [keyOf(c), nowOf(c)]);
        // the cursor stays where the author writes, also when that is in the suggestion
        const from = where() || P.from, mine = from && from.key && wanted.find((c) => keyOf(c) === from.key && res.done.includes(c.id));
        const at0 = mine && place(mine, texts[mine.file]);
        const before0 = at0 ? wanted.filter((c) => c !== mine && c.file === mine.file && res.done.includes(c.id)).map((c) => [place(c, texts[c.file]), c]).filter(([p]) => p && p.a < at0.a) : [];
        const to = at0 && at0.a + from.now + before0.reduce((n, [, c]) => n + nowOf(c).length - c.old.length, 0);
        if (top && !top.with) Object.defineProperty(top, 'with', { value: takeBack(new Promise((r) => { settled = r; }), CHAT.id, own, from) });
        for (const n of got) {
          if (FILES[n]) FILES[n].text = res.texts[n];
          else if (made.includes(n)) newFile(n, res.texts[n]);
          else if (SRC.extra[n]) SRC.extra[n].text = res.texts[n];
          else SRC.extra[n] = { text: res.texts[n], disk: null, base: null };
        }
        const y = viewAnchor();
        render();
        // a new .tex the paper does not read is saved beside it, as in the source view
        const reach = made.length ? reachableFiles() : null;
        for (const n of made) if (!reach.has(n)) { delete FILES[n]; SRC.extra[n] = { text: res.texts[n], disk: null, base: null }; }
        // the author may be writing somewhere else in the paper, or in another proposal
        P.write = null;
        follow(first, res.done);
        CHAT.changes = CHAT.changes.filter((c) => !res.done.includes(c.id));
        if (from && from.state) restoreEditorState(from.state);
        else if (at0 && FILES[mine.file]) { document.activeElement.blur(); P.here = null; caretAtSource(mine.file, to); }
        P.from = null;
        drawPage();
        drawCard();
        restoreAnchor(y);
        if (SRC.on && got.includes(SRC.name)) { srcLoad(srcText(SRC.name)); paintSource(); }
        if (SRC.on) drawSourceFiles();
        markEdited();
        writeDraft();
      }
      const failed = new Set(res.failed);
      P.write = null;
      follow(first, res.done);
      let left;
      try { left = await call('/settle', { chat: CHAT.id, ids: res.done, accept: true }); settled(left.step); } catch (e) { CHAT.changes = before; throw e; }
      forget(wanted.filter((c) => res.done.includes(c.id)).map(keyOf));
      takeChanges(left);
      if (failed.size) {
        const lost = wanted.filter((c) => failed.has(c.id));
        for (const c of CHAT.changes) if (lost.some((d) => keyOf(d) === keyOf(c))) { c.failed = true; P.cur = keyOf(c); }
        mark(); drawCard();
        toast(`${count(failed.size, 'suggestion')} not accepted: ${lost.every((c) => !FILES[c.file] && !SRC.extra[c.file]) ? lost[0].file + ' is not in the paper any more' : 'the paper was edited there'}`, 'error');
      } else toast(`${res.done.length === 1 ? 'Suggestion' : res.done.length + ' suggestions'} accepted: save to keep, Ctrl+Z takes back`, 'ok');
      goOn(was);
    } catch (e) { complain(e); } finally { settled(null); CHAT.busy = false; }
  }
  async function reject(ids) {
    if (CHAT.busy || !ids.length) return;
    ids = withUsers(ids);
    CHAT.busy = true;
    const was = focusNow(), own = CHAT.changes.filter((c) => ids.includes(c.id) && P.mine.has(keyOf(c))).map((c) => [keyOf(c), nowOf(c)]);
    const first = CHAT.changes.findIndex((c) => ids.includes(c.id));
    const from = where() || P.from, mine = from && from.key && CHAT.changes.find((c) => keyOf(c) === from.key && ids.includes(c.id));
    P.from = null;
    try {
      P.write = null;
      follow(first, ids);
      const left = await call('/settle', { chat: CHAT.id, ids, accept: false });
      snapshotDeed(takeBack(Promise.resolve(left.step), CHAT.id, own, from));
      forget(own.map((x) => x[0]));
      takeChanges(left);
      toast(`${ids.length === 1 ? 'Suggestion' : ids.length + ' suggestions'} rejected: Ctrl+Z takes back`, 'ok');
      // (unless they are somewhere else by now)
      const at = document.activeElement;
      if (from && (at === document.body || ui.changes.contains(at))) {
        const p = mine && FILES[mine.file] && place(mine, FILES[mine.file].text);
        if (from.state) restoreEditorState(from.state); else if (p) caretAtSource(mine.file, p.a + from.old);
      }
      goOn(was);
    } catch (e) { complain(e); } finally { CHAT.busy = false; }
  }
  // after a decision, the next proposal is ready for the keyboard
  function follow(first, gone) {
    const left = CHAT.changes.filter((c) => !gone.includes(c.id)), next = left.find((c) => CHAT.changes.indexOf(c) >= first) || left[left.length - 1];
    P.cur = next ? keyOf(next) : null;
  }
  // (not for one who writes in the paper or in a message by now)
  const focusNow = () => { const at = document.activeElement; return { at, text: at && at.value }; };
  function goOn(was) {
    const { at, text } = focusNow();
    if (at && at !== document.body && !ui.changes.contains(at) && (doc.contains(at) || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName) && (at !== was.at || text !== was.text))) return;
    if (CHAT.changes.length) show(current());
    toCard();
  }

  const need = (fn) => () => { if (CHAT.changes.length) fn(); else toast('The assistant suggests nothing now'); };
  ACTION_DEFS.push(
    ['chat-next', 'Chat: go to the next suggestion of the assistant', 'global', ['M-PageDown'], () => step(1)],
    ['chat-prev', 'Chat: go to the previous suggestion of the assistant', 'global', ['M-PageUp'], () => step(-1)],
    ['chat-accept', 'Chat: accept the suggestion shown', 'global', [], need(() => accept([current().id]))],
    ['chat-accept-all', 'Chat: accept every suggestion that changes prose only', 'global', [], need(() => { const all = CHAT.changes.filter(isProse); const n = CHAT.changes.length;
      if (all.length) accept(all.map((c) => c.id)).then(() => { const left = CHAT.changes.length; if (left && left < n) toast(`${n - left} accepted, ${left} left: accept what is left one at a time`); }); else toast('None of the suggestions is prose only: accept them one at a time'); })],
    ['chat-edit', 'Chat: edit the suggestion shown', 'global', [], need(() => edit(current()))],
    ['chat-reject', 'Chat: reject the suggestion shown', 'global', [], need(() => reject([current().id]))],
    ['chat-reject-all', 'Chat: reject every suggestion', 'global', [], need(() => reject(CHAT.changes.map((c) => c.id)))]);
  // (from the message box, too)
  for (const [id, , , , fn] of ACTION_DEFS) if (id === 'chat-next' || id === 'chat-prev') fn.cancels = true;
  applyKeymap();
  // (the list of everything, review.js, shows a proposal and decides on it too)
  Object.assign(CHAT, { proposals: P, accept, reject, reasonOf, placeOf: (c) => targetsOf(c)[0] || null, targetsOf, changeBody, rawButton, whereOf, brief, SAYS, showProposal: (c) => { P.cur = keyOf(c); }, editProposal: (c) => { openPanel('chat'); drawPage(); edit(c); } });
}
