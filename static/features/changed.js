// What a suggestion changes: the words before and after for its card, and marks
// at its words in the paper.  Review and the AI chat both use it.
//
//   CHANGED.runs(old, now, raw)    the word diff, as wordDiffRuns gives it; raw: by the words of the LaTeX
//   CHANGED.hunks(runs)            [[from, to], ...] in the old source; from === to: something comes in there
//   CHANGED.body(old, now, raw)    an element: Before and After, or Added, or Removed, with a few words around
//   CHANGED.games(old, now)        the same for a figure with games: { lines: [[game, line]], body } or null
//   CHANGED.cells(seg, old, now)   the cells of the table on the page that change
//   CHANGED.mark(kind, find)       marks what find() gives: { seg, from, to }, { el } or { seg }; null: no marks
//   CHANGED.rect()                 where the first mark is in the window
//
// The marks are painted by the browser (CSS highlights) or lie on a layer outside
// the paper: nothing of them can get into the file, a selection, a copy or an undo.
'use strict';
const CHANGED = {};
{
  // ------------------------------------------------------------- the words

  const srcOf = (us) => us.map((u) => u.s ?? L.serializeTokens([u.tok])).join('');
  CHANGED.srcOf = srcOf;
  const RAW = /\s+|\\[A-Za-z@]+|[\p{L}\p{N}]+|[^\s]/gu;
  function rawRuns(old, now) {
    const units = (s) => (s.match(RAW) || []).map((x) => ({ s: x, key: 'T' + x })), ops = lcs(units(old), units(now), (x, y) => x.s === y.s), out = [];
    if (!ops) return [{ eq: false, a: units(old), b: units(now) }];
    for (const [op, a, b] of ops) {
      let r = out[out.length - 1];
      if (!r || r.eq !== (op === '=')) out.push(r = { eq: op === '=', a: [], b: [] });
      if (a) r.a.push(a); if (b) r.b.push(b);
    }
    // (changes with only a sign or a space between them are one)
    for (let k = 1; k + 1 < out.length;) {
      if (out[k].eq && !/[\p{L}\p{N}]/u.test(srcOf(out[k].a))) { const [p, e, q] = out.splice(k - 1, 3); out.splice(k - 1, 0, { eq: false, a: [...p.a, ...e.a, ...q.a], b: [...p.b, ...e.b, ...q.b] }); } else k++;
    }
    return out;
  }
  CHANGED.runs = (old, now, raw) => (raw ? rawRuns(old, now) : wordDiffRuns(old, now) || [{ eq: false, a: diffUnits(old), b: diffUnits(now) }]);
  CHANGED.hunks = (runs) => {
    const out = [];
    let n = 0;
    for (const r of runs) {
      const s = srcOf(r.a);
      if (!r.eq) { const a = s.length - s.trimStart().length, b = s.trimEnd().length; out.push(s.trim() ? [n + a, n + b] : [n, n]); }
      n += s.length;
    }
    return out;
  };

  // ------------------------------------------------------------ the card

  const AROUND = 5;            // words before and after
  const isWord = (u) => /[\p{L}\p{N}]/u.test(u.key), breaks = (u) => (u.s === undefined ? u.tok.t !== 'text' && /\n[ \t]*\n|^(?:\$\$|\\\[|\\begin)/.test(srcOf([u])) : /\n/.test(u.s));
  function near(us, end) {      // the last words (end) or the first of a run that stays
    const list = end ? [...us].reverse() : us, out = [];
    let n = 0, cut = false;
    for (const u of list) {
      if (breaks(u)) break;
      if (n === AROUND) { cut = true; break; }
      out.push(u); if (isWord(u)) n++;
    }
    return { units: end ? out.reverse() : out, cut };
  }
  // one side of a formula of which a part changed (mathdiff.js)
  function side(src, drop) {
    const head = `\\htmlClass{${drop}}{`;
    for (let i; (i = src.indexOf(head)) >= 0;) { const e = L.groupEnd(src, i + head.length - 1); if (e < 0) return null; src = src.slice(0, i) + src.slice(e); }
    return src;
  }
  function pair(a, b) {
    const [x, y] = [a, b].map((us) => us.filter((u) => u.tok && u.key.trim() !== 'T'));
    if (x.length !== 1 || y.length !== 1 || x[0].tok.t !== 'math' || y[0].tok.t !== 'math' || !window.mathDiff) return null;
    const m = mathDiff(x[0].tok.s, y[0].tok.s), p = m && side(m.src, 'd-ins'), q = m && side(m.src, 'd-del');
    return p && q ? [p, q] : null;
  }
  function put(us, into, cls) {
    if (!us.length) return;
    const n = el('span', cls);
    if (us[0].s !== undefined) n.textContent = srcOf(us); else renderTokens(us.map((u) => u.tok), n, {});
    into.append(n);
  }
  const row = (name, value) => { const r = el('div', 'chg-row'); r.append(el('b', 'chg-k', name), value); return r; };
  CHANGED.body = (old, now, raw = false) => {
    const box = el('div', 'chg' + (raw ? ' chg-raw' : '')), runs = CHANGED.runs(old, now, raw), groups = [];
    runs.forEach((r, k) => {
      if (r.eq) return;
      const g = groups[groups.length - 1], gap = k - 2 >= 0 && g && g.to === k - 2 ? runs[k - 1].a : null;
      if (gap && gap.filter(isWord).length <= AROUND && !gap.some(breaks)) g.to = k; else groups.push({ from: k, to: k });
    });
    for (const g of groups) {
      const part = runs.slice(g.from, g.to + 1), some = (x) => part.some((r) => !r.eq && srcOf(r[x]).trim());
      const pre = g.from ? near(runs[g.from - 1].b, true) : { units: [] }, post = runs[g.to + 1] ? near(runs[g.to + 1].b, false) : { units: [] };
      const line = (x, cls) => {
        const v = el('div', 'chg-v');
        if (pre.cut) v.append('\u2026');
        put(pre.units, v, 'chg-near');
        for (const r of part) {
          if (r.eq) { put(r.b, v, 'chg-near'); continue; }
          const m = pair(r.a, r.b);
          if (m) { const n = el('span', 'chg-math'); renderTokens(r[x].map((u) => (u.tok.t === 'math' ? { ...u.tok, s: m[x === 'a' ? 0 : 1] } : u.tok)), n, {}); if (!n.querySelector('.bad')) { v.append(n); continue; } }
          put(r[x], v, cls);
        }
        put(post.units, v, 'chg-near');
        if (post.cut) v.append('\u2026');
        return v;
      };
      const one = el('div', 'chg-one');
      if (!some('a')) one.append(row('Added', line('b', 'd-ins'))); else if (!some('b')) one.append(row('Removed', line('a', 'd-del')));
      else one.append(row('Before', line('a', 'd-del')), row('After', line('b', 'd-ins')));
      box.append(one);
    }
    if (!groups.length) box.append(el('div', 'chg-one', 'Only spaces or line breaks change.'));
    return box;
  };
  // A long one shows its beginning, and all of it when asked.
  CHANGED.fold = (box, open, all) => {
    if (open) return;
    box.classList.add('chg-cut');
    requestAnimationFrame(() => {
      if (!box.isConnected) return;
      if (box.scrollHeight <= box.clientHeight + 30) { box.classList.remove('chg-cut'); return; }
      const b = el('button', 'quiet chg-more', 'Show all of it');
      b.type = 'button'; b.dataset.k = b.dataset.do = 'chg-more';
      b.onclick = (e) => { e.stopPropagation(); box.classList.remove('chg-cut'); b.remove(); all(); };
      box.after(b);
    });
  };

  // ---------------------------------------------------- games and tables

  CHANGED.games = (old, now) => {
    const a = parseGames(old), b = parseGames(now);
    if (!a.length || a.length !== b.length) return null;
    // (what stands around the games is not said by their lines)
    const rest = (s, games) => { let n = 0, out = ''; for (const g of games) { out += s.slice(n, g.start); n = g.end; } return out + s.slice(n); };
    if (rest(old, a) !== rest(now, b)) return null;
    const lines = [], box = el('div', 'chg');
    const key = (l) => [l.prefix, l.cmd, l.content, l.suffix].join('\u0000').replace(/\s+/g, ' ').trim();
    for (const [gi, g] of a.entries()) {
      const h = b[gi], ops = lcs(g.lines.map((l, i) => [i, key(l)]), h.lines.map((l, i) => [i, key(l)]), (x, y) => x[1] === y[1]);
      if (!ops) return null;
      const boxes = [gameBox(g, gi, null, null), gameBox(h, gi, null, null)];
      let del = [], ins = [], last = -1;
      const flush = () => {
        if (!del.length && !ins.length) return;
        const shown = (which, list, cls) => {
          const v = el('div', 'chg-v');
          for (const i of list) { const n = boxes[which].querySelector(`.gline[data-line="${i}"] > .gshow`); if (n) { const d = el('div'), c = el('span', cls); c.append(...n.childNodes); d.append(c); v.append(d); } }
          return v;
        };
        const p = shown(0, del, 'd-del'), q = shown(1, ins, 'd-ins'), one = el('div', 'chg-one');
        for (const i of del) lines.push([gi, i]);
        if (!del.length) lines.push([gi, Math.max(0, last)]);
        if (p.firstChild) one.append(row(q.firstChild ? 'Before' : 'Removed', p));
        if (q.firstChild) one.append(row(p.firstChild ? 'After' : 'Added', q));
        if (one.firstChild) box.append(one);
        del = []; ins = [];
      };
      for (const [op, x, y] of ops) { if (op === '-') del.push(x[0]); else if (op === '+') ins.push(y[0]); else { flush(); last = x[0]; } }
      flush();
    }
    return box.firstChild ? { lines, body: box } : null;
  };
  // the cells of a table as laid out: [y][x], with those that span several
  function layout(table) {
    const at = [];
    [...table.rows].forEach((tr, y) => {
      at[y] = at[y] || [];
      let x = 0;
      for (const td of tr.cells) {
        while (at[y][x]) x++;
        for (let j = 0; j < (td.rowSpan || 1); j++) for (let i = 0; i < (td.colSpan || 1); i++) (at[y + j] = at[y + j] || [])[x + i] = td;
        x += td.colSpan || 1;
      }
    });
    return at;
  }
  CHANGED.cells = (seg, old, now) => {
    const tables = seg.el.querySelectorAll('.tabular-preview table'), d = tables.length === 1 ? tableDiff.block(now, old) : null;     // (backwards: the places are those of the old one)
    if (!d) return [];
    const at = layout(tables[0]), out = new Set();
    for (const c of d.cells) {
      if (c.now === null) { const y = Math.min(c.y, at.length - 1); for (const td of at[y] || []) if (td) out.add(td); }     // (a row that comes in: the one now in its place)
      else if (c.x === undefined) for (const td of at[c.y] || []) { if (td) out.add(td); } else if (at[c.y] && at[c.y][c.x]) out.add(at[c.y][c.x]);
    }
    return [...out];
  };

  // ------------------------------------------------------ marks on the page

  const M = { kind: null, find: null, ranges: [], things: [], layer: null };
  const NAMES = { check: 'rv-now', ai: 'rv-ai' };
  const paint = (name, list) => { if (window.CSS && CSS.highlights) { if (list.length) CSS.highlights.set(name, new Highlight(...list)); else CSS.highlights.delete(name); } };
  // the text of a range in pieces, and the formulas and the like it touches
  function split(r, ranges, things) {
    const top = r.commonAncestorContainer, host = top.nodeType === 1 ? top : top.parentElement, whole = host.closest('[data-src]');
    if (whole) { things.push({ el: whole }); return; }
    const walk = (n) => {
      if (!r.intersectsNode(n)) return;
      if (n.nodeType === 1) { if (n.dataset.src === undefined) n.childNodes.forEach(walk); else if (!n.classList.contains('nl')) things.push({ el: n }); return; }      // (not into a formula)
      if (n.nodeType !== 3) return;
      const p = document.createRange(); p.selectNodeContents(n);
      if (n === r.startContainer) p.setStart(n, r.startOffset);
      if (n === r.endContainer) p.setEnd(n, r.endOffset);
      if (p.toString().trim()) ranges.push(p);
    };
    if (top.nodeType === 1) top.childNodes.forEach(walk); else walk(top);
  }
  const visible = (e) => { const q = e.getBoundingClientRect(); return q.width > 0 && q.height > 0 ? q : null; };
  function rectOf(t) {
    if (t.el) return t.el.isConnected ? visible(t.el) : null;
    const list = t.range.startContainer.isConnected ? [...t.range.getClientRects()].filter((q) => q.height) : [], q = t.after ? list[list.length - 1] : list[0];
    return q ? new DOMRect(t.after ? q.right : q.left, q.top, 0, q.height) : null;
  }
  function place() {
    if (!M.layer) return;
    const o = M.layer.getBoundingClientRect();
    for (const t of M.things) {
      const q = rectOf(t);
      t.box.hidden = !q;
      if (q) Object.assign(t.box.style, { left: q.left - o.left + 'px', top: q.top - o.top + 'px', width: q.width + 'px', height: q.height + 'px' });
    }
  }
  const placeSoon = () => { if (!placeSoon.f && M.things.length) placeSoon.f = requestAnimationFrame(() => { placeSoon.f = 0; place(); }); };
  const sizes = new ResizeObserver(placeSoon);
  addEventListener('scroll', placeSoon, { passive: true });         // (blocks out of view had an estimated height)
  function draw() {
    const found = M.find ? M.find() : [], ranges = [], things = [], whole = new Set();
    for (const t of found) {
      if (t.el) { things.push(t); continue; }
      if (!t.seg.el || !t.seg.el.isConnected) continue;
      const n = ranges.length + things.length;
      if (t.to > t.from) { const r = CO.range(t.seg, t.from, t.to); if (r) split(r, ranges, things); }
      else if (t.from !== undefined) {
        const b = CO.range(t.seg, Math.max(0, t.from - 1), t.from), r = b || CO.range(t.seg, t.from, t.from + 1);
        if (r) things.push({ range: r, after: !!b });
      }
      if (n === ranges.length + things.length && !t.words && !whole.has(t.seg)) { whole.add(t.seg); things.push({ el: t.seg.el, whole: true }); }
    }
    for (const [kind, name] of Object.entries(NAMES)) paint(name, kind === M.kind ? ranges : []);
    if (M.layer) M.layer.remove();
    sizes.disconnect();
    M.layer = null; M.ranges = ranges; M.things = things;
    if (!things.length) return;
    M.layer = el('div', 'rv-marks'); M.layer.setAttribute('aria-hidden', 'true'); M.layer.dataset.kind = M.kind;
    for (const t of things) M.layer.append(t.box = el('div', t.el ? 'rv-box' + (t.whole ? ' rv-whole' : '') : 'rv-in'));
    document.body.append(M.layer);
    sizes.observe($('#doc'));
    for (const t of things) sizes.observe(t.el || t.range.startContainer.parentElement);
    place();
  }
  CHANGED.mark = (kind, find) => { if (!find && !M.find) return; M.kind = kind; M.find = find; draw(); };
  CHANGED.kind = () => M.find && M.kind;
  CHANGED.rect = () => {
    const all = [...M.ranges.map((r) => (r.startContainer.isConnected ? r.getBoundingClientRect() : null)), ...M.things.map(rectOf)].filter((q) => q && q.height);
    return all.length ? all.reduce((a, b) => (b.top < a.top ? b : a)) : null;
  };
  document.addEventListener('paper-drawn', () => { if (M.find) draw(); });
}
