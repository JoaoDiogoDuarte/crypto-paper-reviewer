// The Comments panel: comments and suggestions of the co-authors, what changed
// since you last read the paper, the commits that wait upstream, and the notes
// (\todo and the like) that are in the text.
//
// Comments and suggestions are events in comments.jsonl (features/coauthors.py):
// fold() makes threads of them.  An anchor keeps the source of its block, and
// where in it the text commented on was; place() finds it again in the paper as
// it is now.  A suggestion keeps the old and the new source of a block: nothing
// of it is in the paper until it is accepted.  Nothing here is put inside a
// block of the page: what is commented on is painted (CSS highlights), and a
// suggestion is a box after its block.
'use strict';
const CO = {
  events: [], threads: [], stamp: '', file: 'comments.jsonl', bad: 0, paper: null, path: null,
  me: { name: 'me' }, places: new Map(), ranges: new Map(), hosts: [], current: null, view: 'comments', filter: 'open',
  drafts: new Map(), writing: null, accepted: new Map(), suggesting: false,
  git: null, notes: [], noteAt: -1,
};
{
  const post = async (what, body = {}) => {
    const send = () => fetch('/api/coauthors/' + what, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify(body) });
    let r = await send();
    if (r.status === 403 && await renewToken()) r = await send();
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'the editor does not answer (' + r.status + ')'), { conflicts: d.conflicts });
    return d;
  };
  const fail = (e) => { toast(e instanceof TypeError && /fetch/i.test(e.message) ? 'The editor is not running: start it again.' : e.message, 'error'); };
  const button = (label, fn, key, title) => {
    const b = el('button', '', label);
    b.type = 'button';
    if (key) b.dataset.k = key;
    if (title) b.title = title;
    b.onclick = (e) => { e.stopPropagation(); fn(b); };
    return b;
  };
  const when = (t) => {
    const d = typeof t === 'number' ? new Date(t * 1000) : new Date(t);
    if (isNaN(d)) return '';
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === new Date().toDateString()) return 'today ' + time;
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
    if (days === 1) return 'yesterday ' + time;
    if (days > 1 && days < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' });
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }) + ' ' + time;
  };
  const keyNow = (name) => { const k = keysOfAct(name)[0]; return k ? prettyChord(k) : 'no key'; };
  const cut = (t, n) => { t = t.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
  const store = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* storage off */ } };
  const stored = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };

  // ------------------------------------------------------- texts and places

  // words, spaces and signs of a source, with where each starts
  const unitCache = new Map();
  function units(src) {
    let u = unitCache.get(src);
    if (!u) {
      if (unitCache.size > 4000) unitCache.clear();
      u = [];
      for (const m of src.matchAll(/\\[A-Za-z@]+\*?|[\p{L}\p{N}]+|\s+|[^]/gu)) u.push({ s: /^\s+$/.test(m[0]) ? ' ' : m[0], i: m.index, e: m.index + m[0].length });
      unitCache.set(src, u);
    }
    return u;
  }
  // the units that two sources share, in order: [[unit of a, unit of b], ...]
  function matched(a, b) {
    const x = units(a), y = units(b), out = [];
    let p = 0;
    while (p < x.length && p < y.length && x[p].s === y[p].s) { out.push([x[p], y[p]]); p++; }
    let q = 0;
    while (q < x.length - p && q < y.length - p && x[x.length - 1 - q].s === y[y.length - 1 - q].s) q++;
    const ops = lcs(x.slice(p, x.length - q), y.slice(p, y.length - q), (m, n) => m.s === n.s) || [];
    for (const [op, m, n] of ops) if (op === '=') out.push([m, n]);
    for (let k = q; k > 0; k--) out.push([x[x.length - k], y[y.length - k]]);
    return out;
  }
  // where src.slice(from, to) of the old source is in the new one; null when
  // it was deleted
  function mapSpan(old, now, from, to) {
    if (old === now) return [from, to];
    let lo = 0, hi = now.length, first = null, last = null;
    for (const [a, b] of matched(old, now)) {
      if (a.e <= from) lo = b.e;
      else if (a.i >= to) { hi = b.i; break; }
      else {
        if (a.i <= from) first = Math.min(b.e, b.i + from - a.i);
        if (a.e >= to) last = Math.max(b.i, b.e - (a.e - to));
      }
    }
    let s = first === null ? lo : first, e = last === null ? hi : last;
    while (s < e && /\s/.test(now[s])) s++;
    while (e > s && /\s/.test(now[e - 1])) e--;
    return e > s ? [s, e] : null;
  }
  const bags = new Map();
  function bag(src) {
    let b = bags.get(src);
    if (!b) {
      if (bags.size > 4000) bags.clear();
      b = { n: 0, m: new Map() };
      for (const u of units(src)) if (/[\p{L}\p{N}]/u.test(u.s)) { b.n++; b.m.set(u.s, (b.m.get(u.s) || 0) + 1); }
      bags.set(src, b);
    }
    return b;
  }
  // the words two sources share: over both, and over the first
  function alike(a, b) {
    const x = bag(a), y = bag(b);
    if (!x.n || !y.n) return [a.trim() === b.trim() ? 1 : 0, 0];
    let same = 0;
    for (const [w, n] of x.m) same += Math.min(n, y.m.get(w) || 0);
    return [2 * same / (x.n + y.n), same / x.n];
  }
  const sameEnd = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; };
  const sameStart = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };

  // the blocks of a file's text, with where each starts
  function blocksOf(name, text) {
    const out = [];
    let i = 0;
    for (const s of parseFile(name, text)) {
      if (s.kind !== 'gap' && s.src.trim()) out.push({ file: name, kind: s.kind, src: s.src, i, e: i + s.src.length });
      i += s.src.length;
    }
    return out;
  }
  // the blocks of the paper as it is now, each with its segment
  function pageBlocks() {
    const out = [];
    out.texts = {};
    for (const [file, f] of Object.entries(FILES)) {
      let i = 0;
      out.texts[file] = '';
      for (const s of f.segs || []) {
        const src = s.removed ? '' : DIFF_SHOWN && s.diffSrc !== undefined ? s.diffSrc : segSource(s, [], null, false);
        if (s.kind !== 'gap' && src.trim()) out.push({ file, kind: s.kind, src, i, e: i + src.length, seg: s });
        i += src.length;
        out.texts[file] += src;
      }
    }
    return out;
  }
  // the block most like a source: { b, sim }
  function nearest(src, blocks, file, kind, quote = '') {
    let best = null, score = 0;
    for (const b of blocks) {
      const [sim, part] = alike(src, b.src);
      if (sim < 0.4 && !(part > 0.8 && sim > 0.25)) continue;
      const s = sim + (b.file === file ? 0.1 : 0) + (b.kind === kind ? 0.1 : 0) + (quote ? 0.6 * alike(quote, b.src)[1] : 0);
      if (s > score) { score = s; best = { b, sim }; }
    }
    return best;
  }
  // An anchor in the paper as it is now: { b, from, to, state }, where state is
  // 'here', 'edited' (its block or its text was changed), 'gone' (the text is
  // deleted, its block is there) or, with no b, 'lost'.
  function placeAt(at, blocks) {
    const quote = at.quote || '', block = at.block || '', from = at.from || 0;
    const context = (b, i) => sameEnd(at.before || '', b.src.slice(0, i)) + sameStart(at.after || '', b.src.slice(i + quote.length));
    const ours = (b) => (b.file === at.file ? 1 : 0);
    const same = blocks.filter((b) => b.src === block).sort((a, b) => ours(b) - ours(a));
    if (same.length) return { b: same[0], from: quote ? from : null, to: quote ? from + quote.length : null, state: 'here' };
    if (quote) {
      let best = null;
      for (const b of blocks) for (let i = b.src.indexOf(quote); i >= 0; i = b.src.indexOf(quote, i + 1)) {
        const c = context(b, i);
        if (c < (quote.length > 25 ? 0 : 14)) continue;
        const s = c + 40 * alike(block, b.src)[0] + 5 * ours(b);
        if (!best || s > best.s) best = { s, b, from: i, to: i + quote.length, state: 'edited' };
      }
      if (best) return best;
    }
    const hit = block ? nearest(block, blocks, at.file, at.kind, quote) : null;
    if (!hit) return { state: 'lost' };
    if (!quote) return { b: hit.b, from: null, to: null, state: 'edited', sim: hit.sim };
    const span = mapSpan(block, hit.b.src, from, from + quote.length);
    // the words between are others: the text commented on is not there any more
    const kept = span && alike(quote, hit.b.src.slice(...span))[0];
    if (!span || (kept < 0.2 && bag(quote).n > 2)) return { b: hit.b, from: null, to: null, state: 'gone', sim: hit.sim };
    return { b: hit.b, from: span[0], to: span[1], state: 'edited', sim: hit.sim };
  }
  CO.text = { placeAt, sameEnd, sameStart };   // the notes on a PDF are found again the same way (referee.js)
  function placeThread(t, blocks) {
    if (t.kind === 'suggest') return placeSuggestion(t, blocks);
    let best = null;
    const rank = { here: 3, edited: 2, gone: 1, lost: 0 };
    for (const at of [...t.ats].reverse()) {
      const p = placeAt(at, blocks);
      if (!best || rank[p.state] > rank[best.state]) best = p;
      if (p.state === 'here') break;
    }
    return best;
  }
  // Where the old source of a suggestion is: { file, a, b, now, state } with
  // state 'here' (word for word), 'edited', 'done' (the paper has the new text)
  // or 'lost'; a and b are offsets in the file's text as pageBlocks gave it.
  function placeSuggestion(t, blocks) {
    const files = [t.at.file, ...new Set(blocks.map((b) => b.file))].filter((n, i, l) => FILES[n] && l.indexOf(n) === i);
    const text = blocks.texts;
    const find = (src) => {
      let best = null;
      for (const n of files) for (let i = src ? text[n].indexOf(src) : -1; i >= 0; i = text[n].indexOf(src, i + 1)) {
        const whole = blocks.some((b) => b.file === n && b.i === i);
        if (!whole && src.length < 15) continue;
        const s = sameEnd(t.at.before || '', text[n].slice(0, i)) + sameStart(t.at.after || '', text[n].slice(i + src.length)) + (n === t.at.file ? 5 : 0) + (whole ? 5 : 0);
        if (!best || s > best.s) best = { s, file: n, a: i, b: i + src.length };
      }
      return best;
    };
    const seg = (h) => blocks.find((b) => b.file === h.file && b.e > h.a) || null;
    if (!t.old.trim()) {
      const empty = !!FILES[t.at.file] && !text[t.at.file].trim();
      return empty ? { file: t.at.file, a: 0, b: text[t.at.file].length, now: text[t.at.file], state: 'here', at: null } : { state: 'lost' };
    }
    const now = t.new.trim() ? find(t.new) : null, old = find(t.old);
    if (now && (!old || t.new.includes(t.old))) return { ...now, now: t.new, state: 'done', at: seg(now) };
    if (old) return { ...old, now: t.old, state: 'here', at: seg(old) };
    // sentences of a paragraph that was edited since: the same place in it
    if (t.at.block) {
      const m = nearest(t.at.block, blocks.filter((b) => b.kind === t.at.kind), t.at.file, t.at.kind), r = m && mapSpan(t.at.block, m.b.src, t.at.from, t.at.from + t.old.length);
      return r ? { file: m.b.file, a: m.b.i + r[0], b: m.b.i + r[1], now: m.b.src.slice(...r), state: 'edited', at: m.b } : { state: 'lost' };
    }
    const parts = blocksOf(t.at.file in FILES ? t.at.file : DOC.main, t.old);
    if (!parts.length) return { state: 'lost' };
    const near = (p) => blocks.find((b) => b.src === p.src && b.file === t.at.file) || (nearest(p.src, blocks.filter((b) => b.kind === p.kind), t.at.file, p.kind) || {}).b;
    const x = near(parts[0]), y = parts.length > 1 ? near(parts[parts.length - 1]) : x;
    if (!x || !y || x.file !== y.file || y.i < x.i) return { state: 'lost' };
    return { file: x.file, a: x.i, b: y.e, now: text[x.file].slice(x.i, y.e), state: 'edited', at: x };
  }

  // ------------------------------------------- the source and the page

  const editable = (seg) => (!DIFF_SHOWN && seg && seg.edit && seg.edit.isConnected && seg.edit.tagName !== 'TEXTAREA' ? seg.edit : null);
  const partsAt = (seg) => (seg.parts && seg.parts.prefix !== undefined ? seg.parts.prefix.length : 0);
  const keepUnicode = keepLetters;
  // a place of the page as an offset in its block's source
  function srcOffset(seg, node, off) {
    const edit = seg.edit, r = document.createRange();
    r.selectNodeContents(edit);
    r.setEnd(node, off);
    keepUnicode(seg);
    let n = ser(r.cloneContents()).length;
    // an element cut in two is closed in the copy: \textbf{half}
    for (let e = node; e && e !== edit; e = e.parentNode) if (e.nodeType === 1 && (/^(EM|I|STRONG|B)$/.test(e.tagName) || e.dataset.prefix !== undefined) && e.dataset.src === undefined) n--;
    return partsAt(seg) + n;
  }
  function domPoint(root, left, end) {
    for (const n of root.childNodes) {
      const f = document.createDocumentFragment();
      f.append(n.cloneNode(true));
      const len = ser(f).length;
      if (left > len || (left === len && (!end || !len))) { left -= len; continue; }
      if (n.nodeType === 3) {
        let k = 0;
        while (k < n.data.length && L.typeset(L.encodeText(n.data.slice(0, k + 1))).length <= left) k++;
        return [n, k];
      }
      const at = [...root.childNodes].indexOf(n);
      if (n.nodeType !== 1 || n.dataset.src !== undefined) return [root, end && left ? at + 1 : at];
      const head = n.dataset.prefix !== undefined ? n.dataset.prefix.length : /^(EM|I)$/.test(n.tagName) ? 6 : /^(STRONG|B)$/.test(n.tagName) ? 8 : 0;
      return left <= head ? [root, at] : domPoint(n, left - head, end);
    }
    return [root, root.childNodes.length];
  }
  function pageRange(seg, from, to) {
    const edit = editable(seg);
    if (!edit || from === null || from === undefined) return null;
    const p = partsAt(seg), size = seg.parts ? (seg.parts.title ?? seg.parts.caption ?? '').length : Infinity;
    if (to <= p || (!seg.touched && from >= p + size)) return null;
    keepUnicode(seg);
    try {
      const r = document.createRange();
      r.setStart(...domPoint(edit, Math.max(0, from - p), false));
      r.setEnd(...domPoint(edit, to - p, true));
      return r.collapsed ? null : r;
    } catch (e) { return null; }
  }
  // What a comment made now is on: the formula open in the drawer, the
  // selection (its part in the first block), or the block at the cursor.
  function target() {
    if (SRC.on || DIFF_SHOWN) return null;
    if (drawerChip && !$('#drawer').hidden && drawerChip.closest('#doc')) {
      const seg = segOf(drawerChip);
      if (seg && seg.edit && seg.edit.contains(drawerChip)) {
        const i = [...drawerChip.parentNode.childNodes].indexOf(drawerChip);
        const from = srcOffset(seg, drawerChip.parentNode, i);
        return { seg, from, to: from + drawerChip.dataset.src.length };
      }
      if (seg) return { seg };
    }
    const s = getSelection(), said = LISTEN.take();      // while it reads aloud: the sentence being read
    if (said && !said.range) return { seg: said.seg };
    if (said || (s.rangeCount && !s.isCollapsed)) {
      let r = said ? said.range : selectionInOneEditable();
      if (!r) {
        r = s.getRangeAt(0).cloneRange();
        const host = hostOf(r.startContainer);
        if (host) r.setEnd(host, host.childNodes.length);
      }
      const host = hostOf(r.startContainer), seg = host && segOf(host);
      if (seg && seg.edit === host && !r.collapsed) {
        const src = segSource(seg, [], null, false);
        let a = srcOffset(seg, r.startContainer, r.startOffset), b = srcOffset(seg, r.endContainer, r.endOffset);
        while (a < b && /\s/.test(src[a])) a++;
        while (b > a && /\s/.test(src[b - 1])) b--;
        if (b > a) return { seg, from: a, to: Math.min(b, src.length) };
      }
    }
    const a = document.activeElement;
    const seg = (a && a.closest && a.closest('#doc .seg') && segOf(a)) || caretSeg();
    return seg && seg.el ? { seg } : null;
  }
  function anchorOf({ seg, from, to }) {
    const src = segSource(seg, [], null, false), some = from !== undefined && from !== null;
    return { file: seg.file, kind: seg.kind, ...(some ? { quote: src.slice(from, to), from, before: src.slice(Math.max(0, from - 60), from), after: src.slice(to, to + 60) } : {}), block: src };
  }

  // ------------------------------------------------------------- threads

  function fold(events) {
    // In the order of the file, not of the clocks: what somebody did after
    // seeing a line stands below it, also when Git put two sides together.
    const list = events;
    const items = new Map(), threads = [];
    const text = (x) => (typeof x === 'string' ? x : '');
    for (const e of list) {
      if (e.do !== 'comment' && e.do !== 'suggest') continue;
      const at = e.at && typeof e.at === 'object' ? e.at : {};
      for (const k of ['file', 'kind', 'quote', 'before', 'after', 'block', 'commit', 'why']) if (typeof at[k] !== 'string') at[k] = '';
      if (!Number.isInteger(at.from)) at.from = 0;
      const t = { id: e.id, kind: e.do, by: e.by, who: e.who, t: e.t, text: text(e.text), at, ats: [at], old: text(e.old), new: text(e.new), replies: [], state: 'open' };
      t.thread = t;
      items.set(e.id, t); threads.push(t);
    }
    for (const e of list) {
      const t = e.do === 'reply' && items.get(e.re);
      if (!t || t.thread !== t) continue;
      const r = { id: e.id, by: e.by, who: e.who, t: e.t, text: text(e.text), thread: t };
      items.set(e.id, r); t.replies.push(r);
    }
    for (const e of list) {
      const x = e.re && items.get(e.re);
      if (!x) continue;
      const t = x.thread === x;
      if (e.do === 'edit') { x.text = text(e.text); x.edited = true; }
      else if (e.do === 'delete') x.deleted = true;
      else if (!t) continue;
      else if (e.do === 'revise') x.new = text(e.new);
      else if (e.do === 'anchor' && e.at && typeof e.at === 'object') x.ats.push({ ...x.at, ...e.at });
      else if (e.do === 'reopen') { x.state = 'open'; x.closed = null; }
      else if (['resolve', 'accept', 'reject'].includes(e.do)) { x.state = { resolve: 'resolved', accept: 'accepted', reject: 'rejected' }[e.do]; x.closed = e; }
    }
    for (const t of threads) t.replies = t.replies.filter((r) => !r.deleted);
    // a comment taken back goes, unless somebody answered it
    return threads.filter((t) => !t.deleted || (t.replies.length && t.kind === 'comment'));
  }
  const isOpen = (t) => t.state === 'open' && !CO.accepted.has(t.id);
  const thread = (id) => CO.threads.find((t) => t.id === id);

  function take(d) {
    if (d.same) return;
    Object.assign(CO, { events: d.events, ids: d.ids || [], stamp: d.stamp, bad: d.bad, file: d.file, paper: d.paper });
    CO.threads = fold(d.events);
    showPeople();       // who commented stands in the header too
    refresh();
  }
  async function reread(force = false) {
    const r = await fetch('/api/coauthors/comments' + (CO.stamp && !force ? '?have=' + encodeURIComponent(CO.stamp) : ''), { cache: 'no-store' });
    if (r.ok) take(await r.json());
  }
  async function send(events) {
    const d = await post('add', { events, paper: CO.paper });
    take(d);
    if (d.rule) toast('Comments are kept beside the paper. Send takes them to your co-authors.');
    CO.git = null;
    return d.added;
  }

  // ------------------------------------------------- marks on the page

  const paint = (name, ranges) => {
    if (!(window.CSS && CSS.highlights)) return;
    ranges = ranges.filter(Boolean);
    if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges)); else CSS.highlights.delete(name);
  };
  // the words of a block that a suggestion takes out
  function spansOut(old, now) {
    const kept = new Set(matched(old, now).map(([a]) => a)), out = [];
    for (const u of units(old)) {
      if (kept.has(u)) continue;
      const last = out[out.length - 1];
      if (last && last[1] === u.i) last[1] = u.e; else out.push([u.i, u.e]);
    }
    return out;
  }
  // where in a block a suggestion puts something in without taking anything out
  function spotsIn(old, now) {
    const out = [];
    let i = 0, j = 0;
    for (const [u, v] of [...matched(old, now), [{ i: old.length }, { i: now.length }]]) {
      if (u.i === i && now.slice(j, v.i).trim()) out.push(i);
      i = u.e; j = v.e;
    }
    return out;
  }
  // A green mark at each of these places.  They stand in the box of the
  // suggestion, not in the text, and follow the block when it is laid out anew.
  const follow = new ResizeObserver((list) => { for (const e of list) if (e.target.coMarks) for (const f of e.target.coMarks) f(); });
  function markSpots(seg, box, spots) {
    const marks = spots.map((at) => {
      const r = pageRange(seg, Math.max(0, at - 1), at) || pageRange(seg, at, at + 1);
      if (!r) return null;
      const m = el('span', 'co-in-at'); m.setAttribute('aria-hidden', 'true');
      box.append(m);
      return { m, r, after: at > 0 };
    }).filter(Boolean);
    if (!marks.length) return;
    const put = () => {
      if (!box.isConnected) return;
      const b = box.getBoundingClientRect(), k = b.width / box.offsetWidth || 1;
      for (const { m, r, after } of marks) {
        const list = r.startContainer.isConnected ? [...r.getClientRects()].filter((x) => x.height) : [], x = after ? list[list.length - 1] : list[0];
        m.hidden = !x;
        if (x) Object.assign(m.style, { left: ((after ? x.right : x.left) - b.left) / k - box.clientLeft + 'px', top: (x.top - b.top) / k - box.clientTop + 'px', height: x.height / k + 'px' });
      }
    };
    put();
    // (a block out of view is not laid out: its lines are known once it is seen)
    for (const e of [seg.el, seg.edit, box]) { if (!e.coMarks) follow.observe(e); (e.coMarks = e.coMarks || new Set()).add(put); }
    box.coPut = put; box.coOn = [seg.el, seg.edit];
    seg.edit.addEventListener('contentvisibilityautostatechange', put);
  }
  function dropBox(box) {
    for (const e of box.coOn || []) { e.coMarks.delete(box.coPut); if (!e.coMarks.size) { delete e.coMarks; follow.unobserve(e); } e.removeEventListener('contentvisibilityautostatechange', box.coPut); }
    if (box.coPut) follow.unobserve(box);
    box.remove();
  }
  const undone = new Map();       // accepted, and taken back by an undo: as CO.accepted
  function refresh() {
    if (!DOC || !ORDER.length) return;
    clearTimeout(refresh.t);
    const blocks = CO.threads.length ? pageBlocks() : Object.assign([], { texts: {} });
    for (const [id, a] of CO.accepted) {
      const t = thread(id), text = blocks.texts[a.file] || '';
      // undone: the text it replaced is back
      if (!t || t.state !== 'open' || (a.last ? text.endsWith(a.was) : text.includes(a.was))) { CO.accepted.delete(id); if (t && t.state === 'open') undone.set(id, a); }
    }
    // done again (Ctrl+Shift+Z): the paper has its text once more
    for (const [id, a] of undone) {
      const t = thread(id), text = blocks.texts[a.file] || '';
      if (!t || t.state !== 'open') undone.delete(id);
      else if (!(a.last ? text.endsWith(a.was) : text.includes(a.was)) && placeSuggestion(t, blocks).state === 'done') { undone.delete(id); CO.accepted.set(id, a); }
    }
    keepAccepted();
    CO.places = new Map(CO.threads.map((t) => [t.id, placeThread(t, blocks)]));
    marks();
    draw();
  }
  const soon = (ms = 500) => { clearTimeout(refresh.t); refresh.t = setTimeout(refresh, ms); };
  // Of very many suggestions for one block the first few have a box in the page,
  // and the chosen one: the others are in the panel (as with comments, margincards.js).
  const MANY = 10, FEW = 3;
  function fewBoxes(list) {
    const by = new Map(), rest = new Set();
    rest.at = new Map();
    for (const t of list) {
      const p = CO.places.get(t.id), seg = t.kind === 'suggest' && isOpen(t) && p && p.state !== 'done' && p.at && p.at.seg;
      if (!seg || !seg.el || !seg.el.isConnected) continue;
      if (!by.has(seg)) by.set(seg, []);
      by.get(seg).push(t);
    }
    for (const [seg, all] of by) {
      if (all.length <= MANY) continue;
      const others = all.filter((t, i) => i >= FEW && t.id !== CO.current);
      for (const t of others) rest.add(t);
      rest.at.set(seg, others);
    }
    return rest;
  }
  function marks() {
    for (const e of document.querySelectorAll('#doc .co-has')) { e.classList.remove('co-has', 'co-now'); delete e.dataset.co; }
    for (const e of document.querySelectorAll('#doc .co-sug')) dropBox(e);
    const quoted = [], out = [], spots = [];
    let now = null;
    CO.ranges.clear();
    const same = new Map();         // many comments on the same words: found and painted once
    const list = DIFF_SHOWN ? [] : order(CO.threads), rest = fewBoxes(list);
    for (const t of list) {
      const p = CO.places.get(t.id), b = p && (t.kind === 'suggest' ? p.at : p.b), seg = b && b.seg;
      if (!isOpen(t) || !seg || !seg.el || !seg.el.isConnected) continue;
      seg.el.classList.add('co-has');
      seg.el.dataset.co = ((seg.el.dataset.co || '') + ' ' + t.id).trim();
      if (t.kind === 'comment') {
        const at = [t.at.file, b.i, p.from, p.to].join(), old = same.get(at), r = old === undefined ? pageRange(seg, p.from, p.to) : old;
        same.set(at, r);
        CO.ranges.set(t.id, r);
        if (r && t.id === CO.current) now = r; else if (r && old === undefined) quoted.push(r);
        if (t.id === CO.current) seg.el.classList.add('co-now');
      } else if (p.state !== 'done') {
        if (rest.has(t)) continue;
        const on = p.state === 'here' && seg.edit && p.a >= b.i && p.b <= b.e, from = p.a - b.i;
        if (on) for (const [i, e] of spansOut(t.old, t.new)) out.push(pageRange(seg, from + i, from + e));
        let last = seg.el;
        while (last.nextElementSibling && last.nextElementSibling.classList.contains('co-sug')) last = last.nextElementSibling;
        const box = suggestionBox(t, p);
        last.after(box);
        if (on) spots.push([seg, box, spotsIn(t.old, t.new).map((i) => from + i)]);
      }
    }
    for (const [seg, others] of rest.at) {
      let last = seg.el;
      while (last.nextElementSibling && last.nextElementSibling.classList.contains('co-sug')) last = last.nextElementSibling;
      const id = others[0].id, box = el('div', 'co-sug co-rest');
      box.append(button(`${others.length} more suggestions`, () => { CO.current = id; show('comments'); CO.redraw(); focusKey(id); }, 'more ' + id, 'Shows the other suggestions for this text in the panel'));
      last.after(box);
    }
    for (const x of spots) markSpots(...x);       // (once all the boxes are in: they move the text)
    if (CO.writing) {
      const w = CO.writing, old = w.range;
      // the page was drawn again meanwhile: the same words in the new blocks
      if (old && (old.collapsed || !old.startContainer.isConnected)) {      // (a range whose blocks are gone shrinks to nothing)
        const seg = ORDER.find((s) => s.file === w.at.file && s.el && segSource(s, [], null, false) === w.at.block);
        w.range = seg && w.at.quote ? pageRange(seg, w.at.from, w.at.from + w.at.quote.length) : null;
      }
      now = w.range;
    }
    paint('co-quote', quoted); paint('co-now', [now]); paint('co-out', out);
    setPanelBadge('coauthors', CO.threads.filter(isOpen).length);
  }
  // the old and the new text of a suggestion as one, word by word
  function wordDiff(old, now, kind) {
    const box = el('div', 'co-diff');
    // a heading by its title, a figure by its caption when only that changed
    const x = kind === 'heading' ? L.headingParts(old) : /^(figure|table)$/.test(kind) ? L.captionParts(old) : null;
    const y = x && (kind === 'heading' ? L.headingParts(now) : L.captionParts(now));
    const part = y && x.prefix === y.prefix && x.suffix === y.suffix && !/\\section|\n\s*\n/.test(y.suffix) ? (kind === 'heading' ? 'title' : 'caption') : null;
    const [a, b] = part ? [x[part], y[part]] : [old, now];
    // a table by the cells that changed, where nothing else did
    const cells = !part && /^(figure|table)$/.test(kind) || part && a === b ? tableDiff.block(old, now) : null;
    if (cells && !cells.more) { box.classList.add('co-cells'); return tableDiff.lines(cells, box, 'd-del', 'd-ins'); }
    if (!part && (!['para', 'quote'].includes(kind) || /\\begin\s*\{(lstlisting|minted|verbatim|tabular|figure|table)/.test(a + b))) return sourceDiff(old, now, box);
    const runs = wordDiffRuns(a, b);
    if (!runs) return sourceDiff(old, now, box);
    // a new paragraph has a sign: the word diff takes a blank line for a space
    // (its line breaks may be in two runs)
    let blank = '';
    const put = (us, into, ctx, gone = false) => {
      let from = 0;
      if (!gone) us.forEach((u, k) => {
        const t = L.serializeTokens([u.tok]);
        blank = t.trim() ? '' : blank + t;
        if (!/\n[ \t]*\n/.test(blank)) return;
        renderTokens(us.slice(from, k + 1).map((x) => x.tok), into, ctx);
        into.append(el('span', 'co-par', '¶ '));
        from = k + 1; blank = '';
      });
      renderTokens(us.slice(from).map((u) => u.tok), into, ctx);
    };
    const ctx = {};
    runs.forEach((r, k) => {
      if (!r.eq) {
        for (const [us, cls] of [[r.a, 'd-del'], [r.b, 'd-ins']]) if (us.length) { const s = el('span', cls); put(us, s, ctx, cls === 'd-del'); box.append(s); }
        return;
      }
      // a long stretch that stays is shown by its ends
      const first = k === 0, last = k === runs.length - 1, keep = 16;
      if (r.b.length <= (first || last ? keep : 2 * keep) + 6) { put(r.b, box, ctx); return; }
      if (!first) put(r.b.slice(0, keep), box, ctx);
      box.append(' … ');
      if (!last) put(r.b.slice(-keep), box, ctx);
    });
    for (const e of box.querySelectorAll('[contenteditable], [tabindex]')) { e.removeAttribute('contenteditable'); e.removeAttribute('tabindex'); }
    return box;
  }
  // the same for LaTeX shown as it is: figures, listings, the preamble
  function sourceDiff(old, now, box) {
    box.classList.add('co-source');
    let i = 0, j = 0, same = '';
    const stays = (end) => {
      const l = same.split('\n');
      if (l.length > 5) { const first = !box.firstChild; box.append((first ? '' : l.slice(0, 2).join('\n') + '\n') + '…\n' + (end ? '' : l.slice(-2).join('\n'))); } else box.append(same);
      same = '';
    };
    const change = (a, b) => {
      if (!a && !b) return;
      stays(false);
      if (a) box.append(el('span', 'd-del', a));
      if (b) box.append(el('span', 'd-ins', b));
    };
    for (const [u, v] of matched(old, now)) { change(old.slice(i, u.i), now.slice(j, v.i)); same += now.slice(v.i, v.e); i = u.e; j = v.e; }
    change(old.slice(i), now.slice(j));
    stays(true);
    return box;
  }
  const verdicts = (t, p) => {
    const out = [];
    if (p.state === 'done') out.push(button('Close it', () => send([{ do: 'accept', re: t.id }]).catch(fail), 'accept ' + t.id, 'The paper has this text already'));
    else {
      if (p.state !== 'lost') out.push(button('Accept', () => accept([t.id]), 'accept ' + t.id, 'Put it in the paper as an edit: Ctrl+Z takes it back, saving keeps it'));
      out.push(button('Reject', () => reject([t.id]), 'reject ' + t.id, 'It stays under Closed. Ctrl+Z opens it again'));
    }
    return out;
  };
  const NOTE = { edited: 'The text was changed since.', gone: 'The text it was on is deleted.', lost: 'Its place in the paper is lost.', done: 'The paper has this text already.' };
  function suggestionBox(t, p) {
    const box = el('div', 'co-sug' + (t.id === CO.current ? ' co-now' : ''));
    box.dataset.id = t.id;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Suggestion by ' + personName(t.by));
    const head = el('div', 'co-head');
    head.append(el('b', '', personName(t.by)), el('span', 'co-when', ' suggests' + (p.state === 'edited' ? ' (the text was changed since)' : '')), ...verdicts(t, p),
      button('Reply', () => { if (PANELS.shown !== 'review') show('comments'); reply(t.id); }, 'reply ' + t.id));
    box.append(head, wordDiff(t.old, t.new, t.at.kind));
    if (t.text) box.append(el('div', 'co-text', t.text));
    return box;
  }

  // ------------------------------------------------- accept and reject

  const acceptedKey = () => 'co-accepted:' + CO.path;
  function keepAccepted() {
    if (CO.path) store(acceptedKey(), CO.accepted.size ? JSON.stringify([...CO.accepted]) : null);
  }
  const wait = { on: false };
  // a button of a suggestion in the page: the cursor goes on where it was in the text
  const inText = () => { const a = document.activeElement; return a === document.body || $('#doc').contains(a); };
  async function accept(ids) {
    if (wait.on) return;
    if (CO.suggesting) { toast('Stop suggesting first: an accepted change is an edit of the paper.', 'error'); return; }
    if (SRC.on) { toast('Leave the LaTeX view first.', 'error'); return; }
    wait.on = true; wait.many = ids.length > 1; wait.late = false;
    const late = () => { wait.many = false; if (wait.late) { wait.late = false; drawn(); } };
    let done = 0, kept = 0;
    try {
      if (DIFF.on) leaveDiff();
      const view = viewAnchor(), text0 = inText();
      if (text0) caretBack();
      const caret = text0 ? captureEditorState() : null;
      let first = true;
      for (const id of ids) {
        const t = thread(id);
        if (!t || !isOpen(t)) continue;
        flushEdits();
        let p = placeSuggestion(t, pageBlocks());
        if (p.state === 'lost' || p.state === 'done') { kept++; continue; }
        let text = t.new;
        if (p.state === 'edited') {
          text = (await post('merge', { mine: t.new, base: t.old, now: p.now })).merged;
          if (text === null) {
            if (ids.length > 1) { kept++; continue; }
            text = await askMerge({ name: p.file, fragment: true, base: t.old, mine: p.now, theirs: t.new }, { title: 'The same words were changed since', theirs: t.by,
              text: `${t.by} suggested a change here, and the paper was edited there afterwards. The merged text is an unsaved edit.` });
            if (text === null) return;
          }
          // typed meanwhile: the place again
          flushEdits();
          const again = placeSuggestion(t, pageBlocks());
          if (again.now !== p.now) { kept++; continue; }
          p = again;
        }
        if (first) snapshot(); else commit(false);
        first = false;
        const all = FILES[p.file].text;
        let end = p.b;
        // a deleted block goes with the blank line after it (at the end of the file, before it)
        let start = p.a;
        if (!text.trim() && !t.at.block) {
          const gap = /^\s*\n[ \t]*\n\s*?(?=\S|$)/.exec(all.slice(end));
          if (gap) end += gap[0].length;
          else { const lead = /\n[ \t]*\n\s*$/.exec(all.slice(0, start)); if (lead) start -= lead[0].length; }
        }
        CO.accepted.set(id, { file: p.file, was: all.slice(p.a, p.b + 60), last: p.b + 60 >= all.length });
        FILES[p.file].text = all.slice(0, start) + text + all.slice(end);
        render();
        done++;
      }
      if (!done) { if (kept) toast(kept === 1 ? 'This suggestion does not fit the paper as it is now.' : `${kept} suggestions do not fit the paper as it is now.`, 'error'); return; }
      if (caret) restoreEditorState(caret);
      late();
      restoreAnchor(view);
      markEdited();
      refresh();
      toast(`${done === 1 ? 'Accepted' : done + ' suggestions accepted'}: an edit like any other, save to keep it` + (kept ? `. ${kept} left: they do not fit the paper as it is now` : ''), 'ok');
    } catch (e) { fail(e); } finally { wait.on = false; late(); }
  }
  async function reject(ids) {
    try {
      const own = ids.map(thread).filter((t) => t && isOpen(t));
      if (!own.length) return;
      const text0 = inText();
      const all = (what) => own.map((t) => ({ do: what, re: t.id })), many = own.length > 1;
      await send(all('reject'));
      let last = Promise.resolve();        // (one after the other, however fast the keys are)
      const then = (what, words) => { last = last.then(() => send(all(what))).then(() => toast(words)).catch(fail); };
      snapshotDeed({ back: () => then('reopen', many ? `${own.length} suggestions are open again` : 'The suggestion is open again'), again: () => then('reject', many ? `${own.length} suggestions rejected` : 'Rejected') });
      if (text0 && document.activeElement === document.body) caretBack();
      toast(own.length === 1 ? (isMine(own[0]) ? 'Suggestion taken back: it is under Closed' : 'Rejected: it is under Closed') : `${own.length} suggestions rejected: they are under Closed`);
    } catch (e) { fail(e); }
  }
  // an accepted suggestion is closed once the paper that has it is saved; an
  // anchor whose text has drifted is written anew then
  document.addEventListener('paper-saved', async () => {
    if (!CO.threads.length || SRC.on || DIFF_SHOWN) return;
    refresh();
    const saved = (n) => FILES[n] && FILES[n].text === FILES[n].disk;
    const events = [...CO.accepted].filter(([, a]) => saved(a.file)).map(([re]) => ({ do: 'accept', re }));
    for (const t of CO.threads) {
      const p = CO.places.get(t.id);
      if (t.kind !== 'comment' || t.state !== 'open' || !p || p.state !== 'edited' || !saved(p.b.file)) continue;
      const last = t.ats[t.ats.length - 1], quote = p.from === null ? '' : p.b.src.slice(p.from, p.to);
      if (quote === last.quote && alike(last.block, p.b.src)[0] > 0.75) continue;
      events.push({ do: 'anchor', re: t.id, at: anchorOf({ seg: p.b.seg, from: p.from, to: p.to }) });
    }
    if (events.length) try { await send(events); } catch (e) { fail(e); }
  });

  // ------------------------------------------------------- suggesting

  // The changes between two texts of a file, block by block: { at, old, new }.
  // An added block goes with the one before it, so that it has a place.
  function hunks(name, was, now) {
    const a = blocksOf(name, was), b = blocksOf(name, now), out = [];
    const same = (x, y) => x.src === y.src && x.kind === y.kind;
    let p = 0, q = 0;
    while (p < a.length && p < b.length && same(a[p], b[p])) p++;
    while (q < a.length - p && q < b.length - p && same(a[a.length - 1 - q], b[b.length - 1 - q])) q++;
    const x = a.slice(p, a.length - q), y = b.slice(p, b.length - q);
    const ops = [...a.slice(0, p).map((s, i) => ['=', s, b[i]]), ...(lcs(x, y, same) || [...x.map((s) => ['-', s, null]), ...y.map((s) => ['+', null, s])]),
      ...a.slice(a.length - q).map((s, i) => ['=', s, b[b.length - q + i]])];
    const add = (kind, i, e, text) => out.push({ kind, old: was.slice(i, e), new: text, i, at: { file: name, kind, before: was.slice(Math.max(0, i - 60), i), after: was.slice(e, e + 60) } });
    for (let i = 0; i < ops.length; i++) {
      if (ops[i][0] === '=') continue;
      let j = i;
      while (j < ops.length && ops[j][0] !== '=') j++;
      const d = ops.slice(i, j).filter((o) => o[0] === '-').map((o) => o[1]), n = ops.slice(i, j).filter((o) => o[0] === '+').map((o) => o[2]);
      if (d.length === n.length && d.every((s, k) => s.kind === n[k].kind)) {
        d.forEach((s, k) => {
          if (s.kind !== 'hidden') return add(s.kind, s.i, s.e, n[k].src);
          // the preamble: the lines that changed, with two around them
          const l = s.src.split(/(?<=\n)/), m = n[k].src.split(/(?<=\n)/);
          let u = 0, v = 0;
          while (u < l.length && u < m.length && l[u] === m[u]) u++;
          while (v < l.length - u && v < m.length - u && l[l.length - 1 - v] === m[m.length - 1 - v]) v++;
          u = Math.max(0, u - 2); v = Math.max(0, v - 2);
          const from = s.i + l.slice(0, u).join('').length;
          add('hidden', from, from + l.slice(u, l.length - v).join('').length, m.slice(u, m.length - v).join(''));
        });
      } else if (!n.length) for (const s of d) add(s.kind, s.i, s.e, '');
      else if (d.length) add(d[0].kind, d[0].i, d[d.length - 1].e, now.slice(n[0].i, n[n.length - 1].e));
      else if (ops[i - 1]) {
        const [, s, t] = ops[i - 1], from = s.kind === 'hidden' ? s.src.trimEnd().lastIndexOf('\n') + 1 : 0;
        add(s.kind === 'hidden' ? 'para' : s.kind, s.i + from, s.e, now.slice(t.i + from, n[n.length - 1].e));
      } else if (ops[j]) add(ops[j][1].kind, ops[j][1].i, ops[j][1].e, now.slice(n[0].i, ops[j][2].e));
      else add('para', 0, was.length, now);
      i = j - 1;
    }
    return out;
  }

  // A changed paragraph as one change for each sentence, so that each is decided
  // for itself.  Cut where both texts have the same end of a sentence, outside
  // formulas and braces; put together, the parts are the whole change.
  function apart(h, was) {
    if (!['para', 'quote'].includes(h.kind) || !h.old.trim() || /%|\n[ \t]*\n/.test(h.old.trim() + h.new.trim())) return [h];
    // (end of a sentence -> how many environments are open there)
    const ends = (s) => new Map(L.sentenceGaps(s.replace(/\s/g, ' '), (DOC.config || {}).house_rules).map(([i]) => {
      const t = s.slice(0, i).replace(/\\[^A-Za-z]/g, '  '), n = (re) => (t.match(re) || []).length;
      return [i, n(/\{/g) === n(/\}/g) ? n(/\\begin\b/g) - n(/\\end\b/g) : -1];
    }).filter((x) => x[1] >= 0));
    const a = ends(h.old), b = ends(h.new), m = matched(h.old, h.new), cuts = [[0, 0]];
    for (let k = 1; k + 1 < m.length; k++) {
      const [[p, q], [u, v], [x, y]] = [m[k - 1], m[k], m[k + 1]];
      if (a.has(u.i) && a.get(u.i) === b.get(v.i) && p.e === u.i && q.e === v.i && u.e === x.i && v.e === y.i) cuts.push([u.e, v.e]);
    }
    cuts.push([h.old.length, h.new.length]);
    let parts = cuts.slice(1).map(([e, f], k) => ({ i: cuts[k][0], e, j: cuts[k][1], f }));
    const old = (p) => h.old.slice(p.i, p.e), now = (p) => h.new.slice(p.j, p.f), changed = (p) => old(p) !== now(p);
    // too short to be found again, or nothing left of it: with its neighbour
    for (let k = 0; parts.length > 1 && k < parts.length;) {
      if (!changed(parts[k]) || (old(parts[k]).trim().length >= 15 && now(parts[k]).trim())) { k++; continue; }
      const x = Math.max(0, k - 1), [p, q] = [parts[x], parts[x + 1]];
      parts.splice(x, 2, { i: p.i, e: q.e, j: p.j, f: q.f });
      k = x;
    }
    if (parts.length < 2) return [h];
    return parts.filter(changed).map((p) => {
      let o = old(p), n = now(p);
      const tail = /\s*$/.exec(o)[0];
      if (tail && n.endsWith(tail)) { o = o.slice(0, -tail.length); n = n.slice(0, -tail.length); }
      const i = h.i + p.i;
      return { kind: h.kind, old: o, new: n, i, at: { file: h.at.file, kind: h.kind, before: was.slice(Math.max(0, i - 60), i), after: was.slice(i + o.length, i + o.length + 60), block: h.old, from: p.i } };
    });
  }
  // The events for the changes of a file, with my open suggestions on the same
  // words: one that a change meets has both.
  async function eventsFor(n, was, text) {
    const own = [], events = [];
    for (const t of CO.threads) {
      if (t.kind !== 'suggest' || !isOpen(t) || !isMine(t) || t.at.file !== n) continue;
      let i = was.indexOf(t.old), best = -1;
      if (!t.old.trim()) best = 0;
      else for (; i >= 0; i = was.indexOf(t.old, i + 1)) if (best < 0 || was.slice(Math.max(0, i - 60), i) === t.at.before) best = i;
      if (best >= 0) own.push({ t, a: best, b: best + t.old.length, now: t.new, ids: [t.id] });
    }
    for (const h of hunks(n, was, text).flatMap((x) => apart(x, was))) {
      const a = h.i, b = h.i + h.old.length, hit = own.filter((x) => (x.a < b && x.b > a) || (x.a === a && x.b === b)).sort((x, y) => x.a - y.a);
      const from = Math.min(a, ...hit.map((x) => x.a)), to = Math.max(b, ...hit.map((x) => x.b));
      let theirs = null, at = from;
      if (hit.length) { theirs = ''; for (const x of hit) { if (x.a < at) { theirs = null; break; } theirs += was.slice(at, x.a) + x.now; at = x.b; } if (theirs !== null) theirs += was.slice(at, to); }
      const mine = was.slice(from, a) + h.new + was.slice(b, to);
      const both = theirs === null ? null : (await post('merge', { mine, base: was.slice(from, to), now: theirs })).merged;
      if (both === null) { events.push({ do: 'suggest', at: h.at, old: h.old, new: h.new }); continue; }
      if (both === theirs) continue;
      for (const x of hit) own.splice(own.indexOf(x), 1);
      const same = hit.find((x) => x.a === from && x.b === to && x.t);
      own.push({ t: same ? same.t : null, a: from, b: to, now: both, ids: hit.flatMap((x) => x.ids), kind: h.kind, at: a === from && b === to ? h.at : null, new: true });
    }
    for (const x of own.filter((y) => y.new)) {
      for (const id of x.ids) if (!x.t || id !== x.t.id) events.push({ do: 'reject', re: id });
      const cut = (i, e) => was.slice(Math.max(0, i), e);
      events.push(x.t ? { do: 'revise', re: x.t.id, new: x.now } : { do: 'suggest', at: x.at || { file: n, kind: x.kind, before: cut(x.a - 60, x.a), after: cut(x.b, x.b + 60) }, old: cut(x.a, x.b), new: x.now });
    }
    return events;
  }

  const flagKey = () => 'co-suggesting:' + CO.path;
  let bar = null, aside = null, recording = false;
  function setSuggesting(on) {
    CO.suggesting = on;
    store(flagKey(), on ? '1' : null);
    document.body.classList.toggle('co-suggesting', on);
    SAVE_INSTEAD = on ? async () => { await record(true); return true; } : null;
    // the steps of Undo before and in the mode are kept apart: what was
    // recorded is taken back in the panel
    if (on && !aside) { aside = { undo: HISTORY.undo, redo: HISTORY.redo }; HISTORY.undo = []; HISTORY.redo = []; HISTORY.aside = aside; }
    if (!on && aside) { Object.assign(HISTORY, aside); aside = HISTORY.aside = null; }
    if (!bar) {
      bar = el('div', ''); bar.id = 'co-bar'; bar.setAttribute('role', 'status');
      bar.append(el('span', ''), button('Stop suggesting', () => toggleSuggesting()));
      $('#chrome').append(bar);
    }
    bar.hidden = !on;
    bar.firstChild.textContent = `Suggesting as ${CO.me.name}: what you change becomes a suggestion when you leave the block or press Ctrl+S. The .tex files stay as they are.`;
    draw();
  }
  async function toggleSuggesting() {
    if (CO.suggesting) {
      if (!await record('stop')) return;
      setSuggesting(false);
      toast('You edit the paper again');
      return;
    }
    if (editedFiles().length) {
      const { choice } = await ask({ title: 'Save your edits first?', text: 'A suggestion is a change to the paper as it is saved.', buttons: ['Save and suggest', 'Cancel'] });
      if (choice !== 'Save and suggest') return;
      await save();
      if (editedFiles().length) { toast('Not suggesting: some edits are not saved.', 'error'); return; }
    }
    setSuggesting(true);
  }
  // Every edit into suggestions, and the page back to the text on disk.
  // False when edits are left on the page.
  async function record(asked = false) {
    if (recording) return false;
    recording = true;
    try {
      if (!CO.paper) await reread(true);
      if (asked && drawerChip) leaveDrawer();
      if (asked && drawerChip) return false;
      if (DIFF.on) { if (!asked) return false; leaveDiff(); }
      commit(false);
      if (asked && extraEdited().length) toast(extraEdited().join(', ') + ': not a text that can be suggested. Stop suggesting to save it.', 'error');
      const names = Object.keys(FILES).filter((n) => FILES[n].text !== FILES[n].disk);
      const fresh = editedFiles().filter(isNewFile);
      if (fresh.length) { if (asked) toast(`${fresh.join(', ')}: a new file cannot be suggested. Undo that change, or stop suggesting.`, 'error'); return false; }
      const was = Object.fromEntries(names.filter((n) => !isNewFile(n)).map((n) => [n, FILES[n].text]));
      const events = [];
      for (const [n, text] of Object.entries(was)) events.push(...await eventsFor(n, FILES[n].disk, text));
      if (events.length) await send(events);
      commit(false);
      // typed on while the suggestions were written: these edits stay, and
      // become part of the same suggestion next time
      const same = Object.keys(was).filter((n) => FILES[n].text === was[n]);
      const caret = captureEditorState(), y = viewAnchor();
      for (const n of same) FILES[n].text = FILES[n].disk;
      HISTORY.undo = []; HISTORY.redo = [];
      if (same.length) { render(); restoreEditorState(caret); restoreAnchor(y); markEdited(); }
      writeDraft();
      if (events.length) toast(events.length === 1 ? 'Suggestion recorded' : `${events.length} suggestions recorded`, 'ok');
      else if (asked === true && !same.length) toast('Nothing new to suggest');
      return same.length === Object.keys(was).length;
    } catch (e) { fail(e); return false; } finally { recording = false; }
  }
  // once the cursor has left what was changed, and nothing is open over the paper
  let pressed = false;
  addEventListener('pointerdown', () => { pressed = true; }, true);
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { pressed = false; if (CO.suggesting) later(); }, true);
  function later() { clearTimeout(later.t); later.t = setTimeout(maybeRecord, 60); }
  function maybeRecord() {
    if (!CO.suggesting || !CO.paper || recording || pressed || SRC.on || DIFF.on || drawerChip || topDialog() || !$('#figview').hidden || document.querySelector('.popover:not([hidden])') || getSelection().type === 'Range') return;
    if (!editedFiles().length || editedFiles().some(isNewFile)) return;
    const a = document.activeElement, seg = a && a.closest && a.closest('#doc .seg') ? segOf(a) : null;
    if (a && a.closest('#doc') && !seg) return;     // the title, being written
    if (seg && FILES[seg.file]) {
      const src = segSource(seg, [], null, false);
      if (!blocksOf(seg.file, FILES[seg.file].disk).some((b) => b.src === src)) return;
    }
    record();
  }
  $('#doc').addEventListener('focusout', () => { if (CO.suggesting) later(); });

  // --------------------------------------------------------- the panel

  let root = null, body = null;
  const VIEWS = [['comments', 'Comments'], ['since', 'Since you last read'], ['send', 'Send'], ['settle', 'Both changed'], ['notes', 'Notes']];
  function build(e) {
    root = e;
    const tabs = el('div', 'co-views');
    tabs.setAttribute('role', 'group');
    for (const [id, label] of VIEWS) { const b = button(label, () => show(id), 'view ' + id); b.dataset.view = id; tabs.append(b); }
    body = el('div', 'co-body');
    root.append(tabs, body);
    root.addEventListener('keydown', (ev) => cardKeys(ev, body));
  }
  // The keys of the cards, wherever they stand: arrows go from one to the next,
  // Enter presses the first button, Esc leaves a field.
  function cardKeys(ev, box) {
    const card = ev.target.classList && ev.target.classList.contains('co-card') ? ev.target : null;
    if (ev.key === 'Escape' && ev.target.closest('.co-write')) { ev.preventDefault(); ev.stopPropagation(); ev.target.closest('.co-write').cancel(); return; }
    if (!card || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const all = [...box.querySelectorAll('.co-card')], n = all[all.indexOf(card) + (ev.key === 'ArrowDown' ? 1 : -1)];
      ev.preventDefault();
      if (n) { n.focus(); return; }
      const more = box.querySelector(`:scope > .co-more[data-k="${ev.key === 'ArrowDown' ? 'later' : 'earlier'}"]`);
      if (more) more.click();
    } else if (ev.key === 'Enter') {
      const lead = card.querySelector('[data-lead]');
      ev.preventDefault(); if (lead) lead.click(); else if (card.go) card.go();
    }
  }
  function show(view) {
    if (CO.view === 'since' && view !== 'since') CO.sinceClose();
    if (CO.view === 'settle' && view !== 'settle') CO.settleClose();
    CO.view = view;
    if (view === 'since' || (view === 'comments' && CO.since.news === 0)) CO.sent.got = null;      // what came is being read
    if (PANELS.shown !== 'coauthors') openPanel('coauthors'); else { draw(); enter(); }
  }
  function enter() {
    if (CO.view === 'send') CO.sendOpen();
    if (CO.view === 'since') CO.sinceOpen();
    if (CO.view === 'settle') CO.settleOpen();
  }
  // drawn anew, and what has the focus and what is being written stay
  function keeping(box, scroller, fill) {
    const a = document.activeElement, inside = box.contains(a);
    const key = inside && a.dataset.k, sel = inside && a.tagName === 'TEXTAREA' ? [a.selectionStart, a.selectionEnd] : null, top = scroller ? scroller.scrollTop : 0;
    fill();
    if (scroller) scroller.scrollTop = top;
    if (!key) return true;
    const e = [...box.querySelectorAll('[data-k]')].find((x) => x.dataset.k === key);
    if (e) { e.focus({ preventScroll: true }); if (sel) e.setSelectionRange(...sel); }
    return !!e;
  }
  // While the mouse is held down in the panel it is not drawn again: the button
  // under it would be another one when it is let go, and the click lost.
  let heldDown = null;
  document.addEventListener('pointerdown', (e) => { heldDown = root && root.contains(e.target) ? { again: false } : null; }, true);
  for (const end of ['pointerup', 'pointercancel']) {
    document.addEventListener(end, () => { const p = heldDown; if (p) setTimeout(() => { if (heldDown === p) heldDown = null; if (p.again) { p.again = false; draw(); } }, 0); }, true);
  }
  document.addEventListener('click', () => { heldDown = null; }, true);      // it has arrived: what it does may draw at once
  function draw() {
    document.dispatchEvent(new CustomEvent('comments-drawn'));       // the margin (margincards.js) and the list of everything (review.js)
    if (!root || PANELS.shown !== 'coauthors') return;
    if (heldDown) { heldDown.again = true; return; }
    for (const b of root.querySelectorAll('.co-views button')) {
      b.setAttribute('aria-pressed', String(b.dataset.view === CO.view));
      if (b.dataset.view === 'settle') b.hidden = CO.view !== 'settle' && !CO.settleCount();       // (settle.js)
      if (b.dataset.view === 'notes') b.hidden = CO.view === 'settle';       // one row of tabs
    }
    if (!keeping(body, root, () => { body.textContent = ''; ({ comments: drawComments, since: () => CO.drawSince(body), send: () => CO.drawSend(body), settle: () => CO.drawSettle(body), notes: drawNotes })[CO.view](); })) (body.querySelector('.co-card') || root.querySelector('.co-views [aria-pressed="true"]')).focus({ preventScroll: true });
  }
  const card = (key, cls, go) => {
    const c = el('div', 'co-card ' + cls);
    c.tabIndex = 0; c.dataset.k = key; c.go = go;
    if (go) c.onclick = (e) => { if (!e.target.closest('button, textarea, input, select') && getSelection().isCollapsed) go(); };
    return c;
  };
  const row = (...x) => { const r = el('div', 'co-row'); r.append(...x); return r; };
  const small = (t) => el('div', 'co-small', t);

  // a text box with its buttons; its text is kept when the panel is drawn again
  function writer(key, label, done, cancel, placeholder) {
    const w = el('div', 'co-write'), ta = el('textarea');
    ta.rows = 2; ta.dataset.k = 'write ' + key; ta.placeholder = placeholder; ta.setAttribute('aria-label', placeholder);
    ta.value = CO.drafts.get(key) || '';
    ta.oninput = () => CO.drafts.set(key, ta.value);
    let busy = false;
    // the field is gone: on in the text where one was, or on the card while F8 goes through them
    const nowhere = () => document.activeElement === document.body;
    const after = () => {
      if (nowhere() && !(REVIEW.origin && !REVIEW.origin.left)) caretBack();
      if (nowhere()) focusKey(key);
    };
    const ok = async () => {
      if (busy || !ta.value.trim()) { ta.focus(); return; }
      busy = true;
      try { if (await done(ta.value.trim()) !== false) CO.drafts.delete(key); draw(); after(); } catch (e) { fail(e); } finally { busy = false; }
    };
    w.cancel = () => { CO.drafts.delete(key); cancel(); };
    ta.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ok(); } };
    const yes = button(label, ok, 'ok ' + key, 'Ctrl+Enter'), no = button('Cancel', () => w.cancel(), 'no ' + key, 'Esc');
    yes.className = 'primary'; yes.dataset.keys = prettyChord('C-Enter'); no.className = 'quiet';
    // as high as its words
    const size = () => { ta.style.height = 'auto'; ta.style.height = Math.min(320, ta.scrollHeight + 2) + 'px'; };
    ta.addEventListener('input', size); requestAnimationFrame(size);
    w.append(ta, row(yes, no));
    return w;
  }
  // in the panel, the list of everything or the margin: where the card is shown
  const hosts = () => [body, ...(CO.hosts || [])].filter((h) => h && h.isConnected && h.getClientRects().length);
  const focusKey = (k) => { for (const h of hosts()) { const e = [...h.querySelectorAll('[data-k]')].find((x) => x.dataset.k === k); if (e) { e.focus({ preventScroll: true }); e.scrollIntoView({ block: 'nearest' }); return; } } };

  // Ctrl+Alt+Shift+C: write a comment on what is selected, or on the block
  function comment(on = null) {
    const t = on || target();
    if (!t) { toast(SRC.on ? 'Comments are made in the paper: leave the LaTeX view first.' : DIFF_SHOWN ? 'Leave the diff first.' : 'Select a text or put the cursor in a block first.', 'error'); return; }
    CO.writing = { at: anchorOf(t), range: pageRange(t.seg, t.from, t.to), back: captureEditorState() };
    CO.current = null;
    marks();
    if (CO.margin && CO.margin()) draw(); else show('comments');        // beside the words where there is room, else in the panel
    focusKey('write new');
  }
  const stopWriting = () => {
    const back = CO.writing && CO.writing.back;
    CO.writing = null; marks(); draw();
    caretBack();
    if (!$('#doc').contains(document.activeElement)) restoreEditorState(back);
  };
  function reply(id) { CO.drafts.set(id, CO.drafts.get(id) || ''); CO.current = id; marks(); draw(); focusKey('write ' + id); }
  // the words commented on, printed as in the paper
  function quoteOf(at) {
    const box = el('div', 'co-quote'), q = (at.quote || '').trim();
    if (!q || /\\(?:begin|end|item|label)\b|\n\s*\n/.test(q)) { box.textContent = about(at); return box; }
    try { renderTokens(L.tokenize(q), box, {}); } catch (e) { box.textContent = about(at); }
    for (const e of box.querySelectorAll('[contenteditable], [tabindex]')) { e.removeAttribute('contenteditable'); e.removeAttribute('tabindex'); }
    return box;
  }
  // the letter of a person, in their colour of the header
  function face(name) {
    const all = peopleOf(), i = all.findIndex((n) => n === personName(name));
    const a = el('span', 'av a' + ((i < 0 ? all.length : i) % 3 + 1), ([...name][0] || '?').toUpperCase());
    a.setAttribute('aria-hidden', 'true');
    return a;
  }
  // Written by the reader?  x: a thread, an answer or what closed one.  Another
  // person may have the same name: the number beside it (who) tells.
  const isMine = (x) => x.by === CO.me.name && (typeof x.who !== 'string' || CO.ids.includes(x.who));
  const nameOf = (x) => (isMine(x) ? 'You' : personName(x.by));

  // what an anchor is on, in a few words
  function about(at) {
    const q = at.quote || '';
    if (q) return cut(q, 160);
    const name = { figure: 'Figure', table: 'Table', heading: 'Heading', code: 'Listing', quote: 'Quotation', hidden: 'Preamble' }[at.kind] || 'Paragraph';
    const text = plainOfLatex(contentOf({ kind: at.kind }, at.block || ''));
    return `${name}: ${cut(text || at.block || '', 90)}`;
  }
  function order(list) {
    const at = (t) => { const p = CO.places.get(t.id) || {}, b = t.kind === 'suggest' ? p.at : p.b; const i = b && b.seg ? ORDER.indexOf(b.seg) : -1; return i < 0 ? Infinity : i + (t.kind === 'suggest' ? Math.max(0, p.a - b.i) : p.from || 0) / 1e6; };
    return list.map((t) => [t, at(t)]).sort((a, b) => a[1] - b[1] || (a[0].t < b[0].t ? -1 : 1)).map((x) => x[0]);
  }
  const listed = () => order(CO.threads.filter((t) => CO.filter === 'all' || (CO.filter === 'open' ? t.state === 'open' : CO.filter === 'mine' ? t.state === 'open' && (isMine(t) || t.replies.some(isMine)) : t.state !== 'open')));
  const lost = (t) => t.state === 'open' && !CO.accepted.has(t.id) && ['lost', 'gone'].includes((CO.places.get(t.id) || {}).state);

  const PART = 50, part = { from: 0, of: null };
  function drawComments() {
    const add = button('Comment', () => comment(), 'add', `On the selection, or the block at the cursor (${keyNow('comment')})`);
    add.onmousedown = (e) => e.preventDefault();       // the selection stays
    add.className = 'primary';
    const mode = button('Suggest changes', () => toggleSuggesting(), 'suggest', `What you type becomes suggestions (${keyNow('suggesting')})`);
    mode.setAttribute('aria-pressed', String(CO.suggesting));
    const filter = el('select'); filter.dataset.k = 'filter'; filter.setAttribute('aria-label', 'Which comments');
    for (const [v, l] of [['open', 'Open'], ['mine', 'Mine'], ['closed', 'Closed'], ['all', 'All']]) filter.append(new Option(l, v));
    filter.value = CO.filter;
    filter.onchange = () => { CO.filter = filter.value; draw(); };
    body.append(row(add, mode, filter));
    if (CO.naming) {
      const i = el('input'); i.value = CO.me.name; i.dataset.k = 'name'; i.setAttribute('aria-label', 'Your name');
      const done = async (keep) => { CO.naming = false; try { if (keep && i.value.trim() !== CO.me.name) { CO.me = await post('me', { name: i.value }); if (CO.suggesting) setSuggesting(true); } } catch (e) { fail(e); } draw(); focusKey('me'); };
      i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); done(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } };
      body.append(row(el('span', '', 'Your name'), i, button('OK', () => done(true), 'name ok')));
    }
    if (CO.bad) body.append(el('div', 'co-warn', `${CO.bad} line${CO.bad > 1 ? 's' : ''} of ${CO.file} cannot be read (a conflict left by Git?). They are left as they are.`));
    if (CO.writing) {
      const w = newCard();
      w.prepend(quoteOf(CO.writing.at));
      body.append(w);
    }
    const list = listed(), sug = list.filter((t) => t.kind === 'suggest' && isOpen(t));
    if (sug.length > 1) body.append(row(el('span', 'co-small', `${sug.length} suggestions`), button('Accept all', () => accept(sug.map((t) => t.id)), 'accept all'),
      button('Reject all', async () => {
        const { choice } = await ask({ title: `Reject ${sug.length} suggestions?`, text: `They stay under Closed. Ctrl+Z opens them again.`, buttons: ['Reject all', 'Cancel'] });
        if (choice === 'Reject all') reject(sug.map((t) => t.id));
      }, 'reject all')));
    // Of very many a part is drawn: the one with the chosen comment, or the one asked for
    const all = [...list.filter(lost), ...list.filter((t) => !lost(t))], at = all.findIndex((t) => t.id === CO.current);
    if (at >= 0 && CO.current !== part.of && (at < part.from || at >= part.from + PART)) part.from = Math.max(0, at - 5);
    part.of = CO.current;
    if (part.from >= all.length) part.from = Math.max(0, all.length - PART);
    const from = all.length > PART ? part.from : 0, drawn = new Set(all.slice(from, from + PART));
    const go = (to, last) => { part.from = Math.max(0, to); draw(); const c = body.querySelectorAll('.co-card:not(.co-new)'), e = c[last ? c.length - 1 : 0]; if (e) { e.focus({ preventScroll: true }); e.scrollIntoView({ block: last ? 'end' : 'start' }); } };
    const more = (n, key, to) => { const b = button(`${n} ${key}`, () => go(to, key === 'earlier'), key, `Shows the ${Math.min(n, PART)} ${key === 'later' ? 'after' : 'before'} these`); b.classList.add('co-more'); body.append(b); };
    if (from) more(from, 'earlier', from - PART);
    const away = list.filter((t) => lost(t) && drawn.has(t));
    if (away.length) { body.append(el('h4', '', `Lost their place (${list.filter(lost).length})`)); for (const t of away) body.append(threadCard(t)); if (away.length < list.length) body.append(el('h4', '', 'In the paper')); }
    for (const t of list) if (!lost(t) && drawn.has(t)) body.append(threadCard(t));
    if (from + PART < all.length) more(all.length - from - PART, 'later', from + PART);
    if (!list.length && !CO.writing) body.append(small(CO.threads.length ? 'None of this kind.' : `No comments yet. Select a text and press Comment (${keyNow('comment')}). They are kept in ${CO.file} in the paper's folder, never in the .tex files; commit it to share them.`));
    if (!CO.naming) { const n = button('Change', () => { CO.naming = true; draw(); focusKey('name'); }, 'me', 'The name on your comments; empty: the one Git has'); n.className = 'quiet'; body.append(row(el('span', 'co-small', 'You write as ' + CO.me.name), n)); }
  }
  // the card of a comment being written
  function newCard() {
    const w = el('div', 'co-card co-open co-new'), h = el('div', 'card-head');
    h.append(face(CO.me.name), el('span', 'co-name', 'You'), el('span', 'when', 'new comment'));
    w.append(h, writer('new', 'Post', async (text) => {
      const [id] = await send([{ do: 'comment', text, at: CO.writing.at }]);
      CO.writing = null; CO.current = id; CO.filter = CO.filter === 'closed' ? 'open' : CO.filter;
      marks();
      setTimeout(() => focusKey(id), 0);
    }, stopWriting, 'Your comment'));
    return w;
  }
  // A thread as a card: in the panel, in the list of everything, and beside its
  // words (there without the words).
  function threadCard(t, { quote = true } = {}) {
    const p = CO.places.get(t.id) || { state: 'lost' }, now = t.id === CO.current;
    const c = card(t.id, (now ? 'co-open' : '') + (t.state === 'open' ? '' : ' co-closed'), () => goThread(t));
    c.setAttribute('role', 'group'); c.setAttribute('aria-label', `${t.kind === 'suggest' ? 'Suggestion' : 'Comment'} by ${nameOf(t)}`);
    if (now) c.setAttribute('aria-current', 'true');
    const quiet = (b) => { b.classList.add('quiet'); return b; };
    const own = (x, first) => (isMine(x) && t.state === 'open' && !x.deleted && !(first && t.kind === 'suggest')
      ? [quiet(button('Edit', () => { CO.drafts.set('edit ' + x.id, x.text); draw(); focusKey('write edit ' + x.id); }, 'e ' + x.id)),
        quiet(button('Delete', () => send([{ do: 'delete', re: x.id }]).then(() => toast('Deleted here; the line stays in ' + CO.file)).catch(fail), 'd ' + x.id))] : []);
    const said = (x, first) => {
      const d = el('div', 'co-said'), key = 'edit ' + x.id, h = el('div', 'card-head'), w = el('span', 'when', when(x.t) + (x.edited ? ', edited' : ''));
      const at = new Date(x.t); if (!isNaN(at)) w.title = at.toLocaleString('en-GB');
      const mine = CO.drafts.has(key) ? [] : own(x, first), box = el('span', 'co-own');
      box.append(...mine);
      h.append(face(x.by), el('b', 'co-name', nameOf(x)), ...(mine.length ? [box] : []), w);
      d.append(h);
      if (CO.drafts.has(key)) {
        d.append(writer(key, 'Change', (text) => send([{ do: 'edit', re: x.id, text }]), () => { draw(); focusKey(t.id); }, 'Your comment'));
        return d;
      }
      if (x.text || x.deleted) d.append(el('div', 'co-text', x.deleted ? '(deleted)' : x.text));
      return d;
    };
    const last = t.ats[t.ats.length - 1], words = t.kind === 'comment' && p.b && p.from !== null && p.state !== 'here' ? p.b.src.slice(p.from, p.to) : last.quote;
    if (t.kind === 'comment' && quote) {
      const q = quoteOf(words === last.quote ? last : { quote: words });
      if (p.b && p.b.seg) { q.tabIndex = 0; q.dataset.k = 'q ' + t.id; q.setAttribute('role', 'button'); q.title = 'Put the cursor there'; q.onclick = (e) => { e.stopPropagation(); goThread(t, true); }; q.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); goThread(t, true); } }; }
      c.append(q);
    }
    if (t.at.why) { const f = el('div', 'co-from', 'On the change \u201c' + cut(t.at.why, 80) + '\u201d'); f.title = 'Commit ' + (t.at.commit || '').slice(0, 7); c.append(f); }
    c.append(said(t, true));
    if (t.kind === 'suggest') c.append(wordDiff(t.old, t.new, t.at.kind));
    // (the words themselves are as they were: what changed around them is no news)
    if (NOTE[p.state] && isOpen(t) && !(p.state === 'edited' && t.kind === 'comment' && words === last.quote)) c.append(small(NOTE[p.state] + (p.state === 'edited' && t.kind === 'comment' && t.at.quote ? ` It was: ${cut(plainOfLatex(t.at.quote), 80)}` : '')));
    for (const r of t.replies) { const d = said(r, false); d.classList.add('co-reply'); c.append(d); }
    const lead = (b) => { b.dataset.lead = '1'; if (now) b.classList.add('primary'); return b; };
    if (CO.accepted.has(t.id)) c.append(small('Accepted. It is closed when you save; Ctrl+Z takes it back.'));
    else if (t.state !== 'open') {
      c.append(row(el('span', 'co-small', `${t.state === 'rejected' && t.closed && t.closed.by === t.by && (!t.who || !t.closed.who || t.who === t.closed.who || isMine(t) && isMine(t.closed)) ? 'Taken back' : t.state[0].toUpperCase() + t.state.slice(1)} by ${t.closed ? nameOf(t.closed) : '?'}`), quiet(button('Open again', () => send([{ do: 'reopen', re: t.id }]).catch(fail), 'o ' + t.id))));
    } else if (CO.drafts.has(t.id)) c.append(writer(t.id, 'Reply', (text) => send([{ do: 'reply', re: t.id, text }]), () => { draw(); focusKey(t.id); }, 'Your reply'));
    else {
      const answer = button('Reply', () => reply(t.id), 'reply ' + t.id);
      const acts = t.kind === 'suggest' ? [...verdicts(t, p), quiet(answer)] : [answer, quiet(button('Resolve', () => resolve(t), 'r ' + t.id, 'It is settled. It stays under Closed'))];
      if (t.kind === 'suggest' && acts[1] !== answer) quiet(acts[acts.length - 2]);
      lead(acts[0]);
      const r = row(...acts); r.classList.add('co-acts');
      c.append(r);
    }
    return c;
  }
  // the focus goes to the card after it, so that the next can be answered at once
  async function resolve(t) {
    const all = hosts().flatMap((h) => [...h.querySelectorAll('.co-card')]), i = all.findIndex((x) => x.dataset.k === t.id);
    const next = all[i + 1] || all[i - 1], had = all[i] && all[i].contains(document.activeElement);
    try { await send([{ do: 'resolve', re: t.id }]); toast('Resolved: it stays under Closed'); } catch (e) { fail(e); return; }
    if (had && next && next.dataset.k !== t.id) focusKey(next.dataset.k); else if (had && !$('#panel').contains(document.activeElement)) caretBack();
  }

  // ---------------------------------------------------- going to a place

  async function goTo(seg, from, to, focus = false) {
    if (SRC.on) await toggleSource(false);
    if (!seg.el || !seg.el.isConnected) { toast('This part is not on the page: see the LaTeX view.'); return; }
    navPush();
    const move = () => {
      const r = pageRange(seg, from, to), box = r ? r.getBoundingClientRect() : seg.el.getBoundingClientRect();
      const top = chromeBottom(), room = innerHeight - top;
      if (box.top < top + 20 || box.bottom > innerHeight - 20) window.scrollBy(0, box.top - top - Math.max(20, (room - box.height) / 3));
      return r;
    };
    if (anchorHold) anchorHold();
    move();
    requestAnimationFrame(() => {           // blocks out of view had an estimated height
      const r = move();
      if (!focus) return;
      const e = editable(seg);
      if (!e || !e.isContentEditable) { seg.el.tabIndex = -1; seg.el.focus({ preventScroll: true }); return; }
      const c = document.createRange();
      if (r) c.setStart(r.startContainer, r.startOffset); else c.selectNodeContents(e);
      c.collapse(true);
      e.focus({ preventScroll: true });
      const s = getSelection(); s.removeAllRanges(); s.addRange(c);
    });
  }
  async function goThread(t, focus = false) {
    CO.current = t.id;
    if (DIFF.on) leaveDiff();
    const p = CO.places.get(t.id) || {}, b = t.kind === 'suggest' ? p.at : p.b;
    marks(); draw();
    const c = PANELS.shown === 'coauthors' && body && [...body.querySelectorAll('.co-card')].find((x) => x.dataset.k === t.id);
    if (c) c.scrollIntoView({ block: 'nearest' });
    if (!b || !b.seg) { toast(NOTE.lost + ' Its old text is in the panel.'); return; }
    await goTo(b.seg, p.from, p.to, focus);
    announce(`${t.kind === 'suggest' ? 'Suggestion' : 'Comment'} by ${t.by}: ${cut(t.text || t.new, 200)}`);
  }
  function step(d) {
    const away = !(root && root.contains(document.activeElement));
    if (CO.sinceStep(d) || CO.settleStep(d)) return;
    if (PANELS.shown === 'coauthors' && CO.view === 'notes') {
      if (!CO.notes.length) { toast('No notes in the text'); return; }
      goNote((CO.noteAt + d + CO.notes.length) % CO.notes.length, away);
      return;
    }
    REVIEW.step(d, true);
  }
  // a click on a text with a comment, or on the bar at the right of its block
  $('#doc').addEventListener('click', (e) => {
    const s = e.target.closest('.seg.co-has');
    if (!s || !getSelection().isCollapsed || e.target.closest('button')) return;
    const ids = (s.dataset.co || '').split(' '), onBar = e.clientX > s.getBoundingClientRect().right;
    let id = onBar ? ids[0] : null;
    for (const x of onBar ? [] : ids) {
      const t = thread(x), p = CO.places.get(x), r = t && p && t.kind === 'comment' && pageRange(p.b.seg, p.from, p.to);
      if (r && [...r.getClientRects()].some((q) => e.clientX >= q.left && e.clientX <= q.right && e.clientY >= q.top && e.clientY <= q.bottom)) id = x;
    }
    const beside = !PANELS.shown && CO.margin && CO.margin();
    if (!id || (!onBar && !beside && PANELS.shown !== 'review' && (PANELS.shown !== 'coauthors' || CO.view !== 'comments'))) return;
    CO.current = id;
    if (onBar && !beside && PANELS.shown !== 'review') show('comments');
    marks(); draw();
    const c = PANELS.shown === 'coauthors' && [...body.querySelectorAll('.co-card')].find((x) => x.dataset.k === id);
    if (c) c.scrollIntoView({ block: 'nearest' });
  });

  // (Since you last read: static/features/since.js)
  document.addEventListener('diff-drawn', () => marks());

  // --------------------------------------------------- notes in the text

  const NOTES = ['todo', 'missingfigure', 'fixme', 'FIXME', 'TODO', 'fxnote', 'fxwarning', 'fxerror', 'fxfatal', 'marginnote', 'marginpar', 'pdfcomment', 'pdfmargincomment'];
  // commands that print a note: those of the packages, and the paper's own,
  // which use one of them or print a name or brackets in colour
  function noteCommands() {
    const out = new Map(NOTES.map((n) => [n, 1])), own = [], content = NOTED_GAMES.content(Object.values(FILES).map((f) => f.text), [CO.me.name, ...peopleOf()]);
    for (const f of Object.values(FILES)) {
      for (const m of f.text.matchAll(/\\FXRegisterAuthor\s*\{([A-Za-z]+)\}/g)) for (const k of ['note', 'warning', 'error', 'fatal']) out.set(m[1] + k, 1);
      for (const m of f.text.matchAll(/\\(?:(?:re)?newcommandx?|providecommand|DeclareRobustCommand)\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))\s*\[(\d)\](\[[^\]]*\])?\s*(?=\{)|\\def\s*\\([A-Za-z@]+)((?:#\d)+)\s*(?=\{)/g)) {
        if (L.inComment(f.text, m.index)) continue;
        const open = m.index + m[0].length, end = L.groupEnd(f.text, open);
        if (end > 0) own.push([m[1] || m[2] || m[5], m[5] ? m[6].length / 2 : +m[3] - (m[4] ? 1 : 0), f.text.slice(open + 1, end - 1)]);
      }
    }
    const says = (b, n) => {
      for (const m of b.matchAll(/\\([A-Za-z@]+)/g)) if (out.has(m[1])) return true;
      if (content(n, b)) return false;
      if (!/\\(textcolor|color|colorbox|fcolorbox|fbox|framebox|sethlcolor|hl|footnotesize)\b/.test(b)) return false;
      const left = b.replace(/\\(textcolor|color|colorbox|definecolor)\s*(\[[^\]]*\])?\s*\{[^}]*\}/g, '').replace(/\\fcolorbox\s*\{[^}]*\}\s*\{[^}]*\}/g, '').replace(NOTED_GAMES.SIZES, ' ').replace(/\\[A-Za-z@]+\*?/g, ' ');
      return /\[|<<|[\p{L}]{2,}[^#]*[:.]/u.test(left);
    };
    for (let k = 0; k < 2; k++) for (const [n, args, b] of own) if (args > 0 && !out.has(n) && says(b, n)) out.set(n, args);
    return out;
  }
  CO.noteCommands = noteCommands;
  // whose note a command is: \todoada is Ada's; \red is nobody's
  function noteBy(cmd) {
    const said = (w) => { for (const f of Object.values(FILES)) { const m = new RegExp(`(?:command[x*]*|\\\\def)\\s*\\{?\\s*\\\\${cmd}(?![A-Za-z@])[^\\n]*?[^\\p{L}\\\\](${w})\\s*\\}?\\s*:`, 'iu').exec(f.text); if (m && !L.inComment(f.text, m.index)) return m[1]; } return ''; };
    const stem = cmd.replace(/^(todo|note|comment|fixme|fix)(?=.)|(?<=.)(todo|notes?|comments?|says|fixme|fix|warning|error|fatal)$/gi, '');
    const one = [CO.me.name, ...peopleOf()].map((n) => (n || '').split(/\s+/)[0]).find((n) => n.toLowerCase() === stem.toLowerCase());
    if (one || (stem === cmd && !said(stem))) return one || '';
    if (/^(.|my|in|inline|the|new|side|margin|foot|small|big|long|short|un|no|do|s)$/i.test(stem)) return '';
    return said(stem) || stem[0].toUpperCase() + stem.slice(1);
  }
  function findNotes() {
    const cmds = noteCommands(), found = [];
    const re = new RegExp('\\\\(' + [...cmds.keys()].sort((a, b) => b.length - a.length).join('|') + ')(?![A-Za-z@])\\*?', 'g');
    for (const seg of ORDER) {
      if (seg.kind === 'gap' || seg.kind === 'hidden' || seg.kind === 'input' || seg.removed) continue;
      const src = segSource(seg, [], null, false);
      let upTo = 0;
      for (const m of src.matchAll(re)) {
        if (m.index < upTo || L.inComment(src, m.index)) continue;
        let i = m.index + m[0].length, options = '', texts = [];
        const skip = () => { const s = /^\s*/.exec(src.slice(i))[0]; if (!/\n\s*\n/.test(s)) i += s.length; };
        for (let k = 0; k < 2; k++) if (/^\s*\[/.test(src.slice(i))) { skip(); const e = L.groupEnd(src, i); if (e < 0) break; options = src.slice(i + 1, e - 1); i = e; }
        for (let k = 0; k < cmds.get(m[1]); k++) { if (!/^\s*\{/.test(src.slice(i))) break; skip(); const e = L.groupEnd(src, i); if (e < 0) break; texts.push(src.slice(i + 1, e - 1)); i = e; }
        if (!texts.length) continue;
        upTo = i;
        found.push({ seg, from: m.index, to: i, by: NOTES.includes(m[1]) ? (/author\s*=\s*\{?([^,}\]]+)/.exec(options) || [])[1] || '' : noteBy(m[1]), cmd: '\\' + m[1], text: plainOfLatex(texts.join(': ')) || texts.join(': ') });
      }
      for (const m of src.matchAll(/(^|[^\\%])(%+[ \t]*(TODO|FIXME|XXX)\b[:.]?[ \t]*(.*))$/gm)) found.push({ seg, from: m.index + m[1].length, to: m.index + m[0].length, by: '', cmd: '% ' + m[3], text: m[4] || m[3], quiet: true });
    }
    const at = new Map(ORDER.map((s, i) => [s, i]));
    return found.sort((a, b) => at.get(a.seg) - at.get(b.seg) || a.from - b.from);
  }
  function goNote(i, focus = false) {
    CO.notes = findNotes();
    const n = CO.notes[i];
    if (!n) return;
    CO.noteAt = i;
    if (DIFF.on) leaveDiff();
    draw();
    const c = body.querySelectorAll('.co-card')[i];
    if (c) c.scrollIntoView({ block: 'nearest' });
    paint('co-now', [pageRange(n.seg, n.from, n.to)]);
    goTo(n.seg, n.from, n.to, focus);
    announce(`Note${n.by ? ' by ' + n.by : ''}: ${cut(n.text, 200)}`);
  }
  // the note out of the text (an edit) and into the comments
  async function moveNote(n) {
    if (CO.suggesting) { toast('Stop suggesting first: this edits the paper.', 'error'); return; }
    if (DIFF.on || SRC.on) { toast('Leave the ' + (SRC.on ? 'LaTeX view' : 'diff') + ' first.', 'error'); return; }
    const src = segSource(n.seg, [], null, false);
    let a = n.from, b = n.to;
    const lead = /(^|\n)[ \t]*$/.exec(src.slice(0, a)), tail = /^[ \t]*(?:%[^\n]*)?(\n|$)/.exec(src.slice(b));
    if (lead && tail) { a -= lead[0].length - lead[1].length; b += tail[0].length; if (b === src.length) a -= lead[1].length; }
    else if (!n.quiet && /[ \t]$/.test(src.slice(0, a)) && /^(\s|[.,;:!?)]|$)/.test(src.slice(b))) a--;
    else if (!n.quiet && !src.slice(0, a).trim()) b += /^\s*/.exec(src.slice(b))[0].length;
    const rest = src.slice(0, a) + src.slice(b), empty = !rest.trim();
    const all = ORDER.filter((s) => s.file === n.seg.file && s.el && !s.removed), i = all.indexOf(n.seg);
    const near = empty ? all[i - 1] || all[i + 1] : n.seg;
    if (!near) return;
    const at = empty ? anchorOf({ seg: near }) : { file: n.seg.file, kind: n.seg.kind, block: rest };
    try { await send([{ do: 'comment', text: (n.by ? n.by + ': ' : '') + n.text, at }]); } catch (e) { fail(e); return; }
    if (segSource(n.seg, [], null, false) !== src || !FILES[n.seg.file].segs.includes(n.seg)) { toast('The text changed meanwhile: the note is still in it.', 'error'); return; }
    structural(() => { if (empty) removeSeg(n.seg); else n.seg.src = rest; });
    markEdited();
    toast('The note is a comment now, and out of the text: save to keep that', 'ok');
  }
  // the heading a block stands under
  function under(seg) {
    let h = null;
    for (const x of ORDER) { if (x.kind === 'heading') h = x; if (x === seg) break; }
    return h ? plainOfLatex((L.headingParts(h.src) || {}).title || '') : '';
  }
  function drawNotes() {
    CO.notes = DIFF_SHOWN ? CO.notes : findNotes();
    const n = CO.notes.length;
    body.append(small(n ? `${n} note${n === 1 ? '' : 's'} in the .tex files: \\todo, \\fixme, margin notes, % TODO, and the paper's own commands for them.` : 'No notes in the text: no \\todo, \\fixme, margin note or % TODO, nor a command of the paper that makes one.'));
    if (n) body.append(row(button('Previous', () => goNote((CO.noteAt - 1 + n) % n), 'prev', keyNow('coprev')), button('Next', () => goNote((CO.noteAt + 1) % n), 'next', keyNow('conext'))));
    CO.notes.forEach((x, i) => {
      const c = card('note ' + i, i === CO.noteAt ? 'co-open' : '', () => goNote(i)), h = el('div', 'co-head');
      h.append(el('b', '', x.by ? 'Note of ' + x.by : x.cmd), el('span', 'co-when', under(x.seg) && ' in ' + under(x.seg)));
      c.append(h, el('div', 'co-text', x.text), row(button('Move to the comments', () => moveNote(x), 'move ' + i, 'Takes it out of the .tex file (an edit) and makes a comment of it')));
      body.append(c);
    });
  }

  // ---------------------------------------------------------- the start

  addPanel({ id: 'coauthors', title: 'Co-authors', menu: 'Co-authors (comments, what changed, sending)', group: 'review', icon: '<circle cx="6" cy="5" r="2.4"/><path d="M1.8 13c.3-2.6 2-4 4.2-4s3.9 1.4 4.2 4M10.5 2.9a2.2 2.2 0 0 1 0 4.2M12 9.4c1.3.5 2 1.8 2.2 3.6"/>', keys: ['C-M-O'],
    open(e) { if (!root) build(e); draw(); enter(); reread().catch(() => {}); },
    close() { if (CO.view === 'since') CO.sinceClose(); if (CO.view === 'settle') CO.settleClose(); if (!CO.writing) marks(); } });
  ACTION_DEFS.push(
    ['comment', 'Comment on the selection, the formula being edited, or the block at the cursor', 'global', ['C-M-C'], () => comment()],
    ['suggesting', 'Suggest changes instead of editing, on or off', 'global', ['C-M-S'], () => toggleSuggesting()],
    ['conext', 'Next comment, suggestion or note', 'global', ['M-n'], () => step(1)],
    ['coprev', 'Previous comment, suggestion or note', 'global', ['M-N'], () => step(-1)]);
  // the formula being edited has the cursor in a field, where other keys wait
  ACTION_DEFS.find(([id]) => id === 'comment')[4].cancels = true;
  applyKeymap();
  BLOCK_TOOLS.push((box) => {
    const b = el('button', 'co-tool');
    b.innerHTML = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H11l-5 4v-4H4z"/></svg>';
    b.title = 'Comment on this block'; b.setAttribute('aria-label', 'Comment on this block');
    b.onclick = (e) => { e.stopPropagation(); comment({ seg: box.seg }); };
    return b;
  });
  async function start() {
    CO.path = DOC.path || DOC.main;
    Object.assign(CO, { stamp: '', threads: [], places: new Map(), current: null, writing: null, git: null, drafts: new Map(), noteAt: -1 });
    if (CO.sinceReset) CO.sinceReset();
    if (CO.sendReset) CO.sendReset();
    if (CO.settleReset) CO.settleReset();
    PERSONS.git = []; PERSONS.known = { own: [], same: [], apart: [] };
    try { CO.accepted = new Map(JSON.parse(stored(acceptedKey()) || '[]')); } catch (e) { CO.accepted = new Map(); }
    // edits kept from a session that was suggesting are suggestions still
    if (CO.suggesting !== !!stored(flagKey())) setSuggesting(!CO.suggesting);
    try {
      CO.me = await post('me'); PERSONS.known = CO.me.known; showPeople(); document.dispatchEvent(new Event('co-known'));
      if (CO.suggesting) setSuggesting(true);
      await reread(true);
      if (CO.suggesting) later();
      const g = CO.me.repo ? await post('status') : null;
      if (g) { CO.git = g; draw(); CO.sinceNews(); }
    } catch (e) { /* the editor says so itself when it is gone */ }
  }
  const drawn = () => {
    if (!DOC || !ORDER.length) return;
    if (wait.many) { wait.late = true; return; }       // (Accept all draws the page once for each: the boxes once, at its end)
    if (CO.path !== (DOC.path || DOC.main)) { start(); return; }
    if (CO.threads.length) refresh(); else { marks(); draw(); }
    if (CO.suggesting) later();
  };
  document.addEventListener('paper-drawn', drawn);
  $('#doc').addEventListener('input', () => { if (CO.threads.length) soon(); });
  setInterval(() => { if (document.visibilityState === 'visible' && CO.path && !wait.on && !recording) reread().catch(() => {}); }, 4000);
  // drawn before this file was read: again, with the button of each block
  if (ORDER.length) { RENDER_CACHE.clear(); redraw(); }
  // ---- its page in Settings: your name, and how the paper is shared
  settingsPage({ id: 'people', title: 'Co-authors', async draw(page) {
    const run = page.run = (page.run || 0) + 1;
    for (const x of [...page.children].slice(1)) x.remove();
    if (!DOC) { page.append(emptyState('No paper is open.', 'Who works on it, and how it is shared, stands here once one is.')); return; }
    const wait = el('p', 'state', 'Looking at the repository\u2026');
    page.append(wait);
    let git = null;
    try { git = await post('status'); if (!CO.path) CO.me = await post('me'); } catch (e) { if (run === page.run) wait.replaceWith(emptyState('The repository could not be read.', e.message)); return; }
    if (run !== page.run) return;
    wait.remove();
    const name = el('input'), why = el('span', 'why', CO.me.git ? 'From your Git settings. It stands on your comments and suggestions.' : 'It stands on your comments and suggestions.');
    name.value = CO.me.name; name.setAttribute('aria-label', 'Your name'); name.autocomplete = 'off'; name.spellcheck = false;
    name.onchange = async () => {
      try { CO.me = await post('me', { name: name.value }); name.value = CO.me.name; why.textContent = 'Kept, for every paper.'; if (CO.suggesting) setSuggesting(true); draw(); } catch (e) { fail(e); }
    };
    page.append(setLine('Your name', [name, why]));
    personLines(page);             // static/features/persons.js
    const open = (text, view) => { const b = el('button', '', text); b.onclick = () => { closeSettings(); openPanel('coauthors'); show(view); }; return b; };
    if (!git.repo) page.append(setLine('Shared through', [el('span', '', 'Not shared yet'), open('Set one up\u2026', 'send')], 'Your co-authors get the paper through a Git repository (at GitHub, GitLab or Overleaf). If they have one already, clone it and open the paper there.'));
    else page.append(setLine('Shared through', [el('span', 'path', git.to || 'Git, on this computer only'), open('Send and get changes\u2026', 'send')],
      git.to ? `${git.behind ? git.behind + ' to get' : 'Nothing new known'}, ${git.ahead || git.files.some((f) => f.used) || git.pending.length ? 'something to send' : 'nothing to send'}.` : 'There is no shared repository yet, so nothing can be sent. Send and get changes sets one up.'));
    // another person of this name, or the reader at another computer: only they know
    const named = CO.events.filter((e) => e.by === CO.me.name && typeof e.who === 'string' && e.who !== CO.ids[0]);
    for (const yes of [true, false]) {
      const list = named.filter((e) => CO.ids.includes(e.who) !== yes), n = new Set(list.map((e) => e.re && e.do !== 'reply' ? e.re : e.id)).size;
      if (!list.length) continue;
      const b = el('button', '', yes ? 'They are mine' : 'Not mine');
      b.onclick = async () => { try { take(await post('same', { who: [...new Set(list.map((e) => e.who))], yes })); await page.draw(page); const next = page.querySelector('.same-name button'); if (next) next.focus(); } catch (e) { fail(e); } };
      const l = setLine(yes ? 'The same name' : 'Also yours', [el('span', '', `${n} comment${n === 1 ? '' : 's'} as ${CO.me.name} from another computer`), b],
        yes ? 'They count as those of another person with your name. If you wrote them yourself, at another computer, say so here.' : 'You said that you wrote them, at another computer.');
      l.classList.add('same-name'); page.append(l);
    }
    page.append(setLine('Comments', [el('span', '', CO.threads.length ? `${CO.threads.filter((t) => t.state === 'open').length} open, ${CO.threads.length} in all` : 'None yet'), open('Show them', 'comments')], `They are kept in ${CO.file}, beside the paper, and never in the archive for a venue.`));
  } });
  Object.assign(CO, { reread, wordDiff, pageBlocks, placeAt, mapSpan, hunks, fold, findNotes, show, record, refresh, isOpen, lost, srcOffset, card: threadCard, newCard, isMine, inOrder: order, range: pageRange, paint, cardKeys, keeping, goTo, goThread, cut, focusKey, redraw: () => { marks(); draw(); }, face, nameOf,
    ui: { card, post, fail, button, when, row, small, writer, send, quiet: (b) => { b.classList.add('quiet'); return b; } } });
}
