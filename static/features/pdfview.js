// The PDF beside the text: the pages as LaTeX made them, with the line of the
// cursor marked, and the sentence of the cursor marked in the text.  A click on
// a page puts the cursor at that place of the text.  The server's part is
// features/pdfview.py.
//
// The two are matched by their words (WORDPLACE), which also holds after edits
// that no build has seen; where a block has no words of its own (a figure, a
// game), SyncTeX says where its line went, and its lines are told apart by how
// alike they look.  The title and the authors are found by their words.  A click
// always goes to the nearest place that is known.
'use strict';

// ------------------------------------------------- one place in two texts
//
// A text is { s: length, toks: [{ w, a, b, page }] }: its words, small letters
// only, with the characters a to b that they take.  place() finds the spot of
// `to` that stands among the same words as the character `at` of `from`.
const WORDPLACE = {
  words(text, at = 0, page = 0) {
    const out = [];
    for (const m of text.matchAll(/[\p{L}\p{M}]{2,}/gu)) {
      const w = m[0].normalize('NFKD').replace(/[^A-Za-z]/g, '').toLowerCase();
      if (w.length > 1) out.push({ w, a: at + m.index, b: at + m.index + m[0].length, page });
    }
    return out;
  },
  index(toks) {
    const map = new Map();
    toks.forEach((t, i) => { const l = map.get(t.w); if (l) l.push(i); else map.set(t.w, [i]); });
    return map;
  },
  place(from, at, to, page, reach = 36) {
    let cut = from.toks.findIndex((t) => t.a >= at);
    if (cut < 0) cut = from.toks.length;
    const lo = Math.max(0, cut - reach), Q = from.toks.slice(lo, cut + reach), c = cut - lo, T = to.toks;
    if (!Q.length || !T.length) return null;
    // where the words would start in `to`: every word votes, a rare one more
    const votes = new Map();
    Q.forEach((q, j) => {
      const l = to.map.get(q.w);
      if (!l || l.length > 1500) return;
      const v = 1 / (1 + Math.log(l.length));
      for (const p of l) for (const k of [0, 1]) { const b = Math.floor((p - j) / 12) + k; votes.set(b, (votes.get(b) || 0) + v); }
    });
    const far = (p) => (page && p ? Math.min(4, Math.abs(p - page)) : 0);
    const best = [...votes].map(([b, v]) => [b, v - 0.25 * far(T[Math.max(0, Math.min(T.length - 1, b * 12))].page)]).sort((x, y) => y[1] - x[1]).slice(0, 6);
    let win = null;
    for (const [b] of best) {
      const s = Math.max(0, b * 12 - 30), R = T.slice(s, b * 12 + Q.length + 45), n = R.length + 1;
      // the longest run of common words, a gap costs a little
      const S = new Float32Array((Q.length + 1) * n), W = new Uint8Array((Q.length + 1) * n);
      let top = 0, ti = 0, tj = 0;
      for (let i = 1; i <= Q.length; i++) {
        const near = 1 + 1 / (1 + Math.abs(i - 0.5 - c));
        for (let j = 1; j < n; j++) {
          const same = Q[i - 1].w === R[j - 1].w ? S[(i - 1) * n + j - 1] + near * (Q[i - 1].w.length > 3 ? 1.2 : 0.8) : 0;
          const up = S[(i - 1) * n + j] - 0.25, left = S[i * n + j - 1] - 0.08, v = Math.max(0, same, up, left);
          S[i * n + j] = v;
          W[i * n + j] = !v ? 0 : v === Math.fround(same) || v === same ? 1 : v === up ? 2 : 3;
          if (v > top) { top = v; ti = i; tj = j; }
        }
      }
      const pairs = [];
      for (let i = ti, j = tj; i > 0 && j > 0 && W[i * n + j];) {
        const k = W[i * n + j];
        if (k === 1) { pairs.push([lo + i - 1, s + j - 1]); i--; j--; } else if (k === 2) i--; else j--;
      }
      if (!pairs.length) continue;
      pairs.reverse();
      const score = top - 0.7 * far(T[pairs[0][1]].page);
      if (!win || score > win.score) win = { score, pairs };
    }
    if (!win) return null;
    // sure: enough of the words are there, and some right beside the place
    const own = Q.length, beside = win.pairs.filter(([q]) => q >= cut - 4 && q < cut + 4).length;
    const dense = win.pairs.filter(([q]) => q >= cut - 6 && q < cut + 6).length >= Math.min(6, own / 2);
    const sure = win.pairs.length >= Math.min(3, own) && win.pairs.length >= 0.3 * own && beside >= Math.min(3, own);
    const A = win.pairs.filter(([q]) => q < cut).pop(), B = win.pairs.find(([q]) => q >= cut);
    const a = A && [from.toks[A[0]], T[A[1]]], b = B && [from.toks[B[0]], T[B[1]]];
    let spot;
    if (a && at <= a[0].b) spot = Math.min(a[1].b - 1, a[1].a + at - a[0].a);        // in a word, or at its end
    else if (b && at === b[0].a) spot = b[1].a;
    else if (a && b) {
      const part = (at - a[0].b) / Math.max(1, b[0].a - a[0].b);
      spot = Math.round(a[1].b + part * Math.max(0, b[1].a - a[1].b));
    } else spot = a ? a[1].b + Math.min(at - a[0].b, 40) : b[1].a - Math.min(b[0].a - at, 40);
    return { spot: Math.max(0, Math.min(to.s - 1, spot)), sure, dense, found: win.pairs.map(([q]) => from.toks[q].a), word: a && at <= a[0].b ? a[1] : b && at === b[0].a ? b[1] : null };
  },
};

// ------------------------------------------------------- the text's words

// The text of a block as { s, toks, parts: [{ at, n, node }] }: a formula, a
// citation or a picture counts as many characters as it shows, and no words.
function blockText(segs) {
  let s = '';
  const parts = [];
  for (const seg of segs) {
    if (!seg.el) continue;
    const box = seg.el.closest('.page'), page = box ? +box.dataset.page : 0;
    const add = (node, text, atom) => { parts.push({ at: s.length, n: text.length, node, atom, seg, page }); s += text; };
    const walk = (e) => {
      for (const c of e.childNodes) {
        if (c.nodeType === 3) { if (c.data) add(c, c.data, false); continue; }
        if (c.nodeType !== 1 || c.matches('.boxbadge, .tint, .pagemark, script, style, [hidden]')) continue;
        if (c.matches('.chip.hidden, button, .headtools, .segtools') || (c.contentEditable === 'false' && !c.matches('.chip, p') && !c.querySelector('.chip'))) continue;
        if (c.matches('.chip.parbreak')) { add(c, '\n', true); continue; }
        if (c.matches('.chip.nl')) { add(c, ' ', true); continue; }
        if (c.matches('.chip.math')) { const k = c.querySelector('.katex-html'); add(c, '\u00b7'.repeat(Math.max(1, ((k || c).textContent || '').length)), true); continue; }
        if (c.matches('.chip.cite, .chip.ref, .chip.fnote, img, svg')) { add(c, '\u00b7'.repeat(Math.max(1, (c.textContent || '').length)), true); continue; }
        // a line of its own (a paragraph just typed, an item of a list)
        const apart = /^(BR|DIV|P|LI|TR)$/.test(c.tagName) && s && !s.endsWith('\n');
        if (apart) s += '\n';
        walk(c);
      }
    };
    walk(seg.el);
    s += '\n';
  }
  const toks = [];
  let k = 0;
  for (const t of WORDPLACE.words(s)) {
    while (k + 1 < parts.length && parts[k + 1].at <= t.a) k++;
    toks.push({ ...t, page: parts[k] ? parts[k].page : 0 });
  }
  return { s: s.length, text: s, toks, parts };
}
// the character of a blockText where the cursor stands
function spotOf(T, node, off) {
  const r = document.createRange();
  r.setStart(node, off);
  for (const p of T.parts) {
    if (p.node === node) return p.at + Math.min(off, p.n);
    if (p.node.contains(node)) return p.at + Math.floor(p.n / 2);
    if (r.comparePoint(p.node, 0) >= 0) return p.at;
  }
  return T.s - 1;
}
function rangeOf(T, spot) {
  let k = T.parts.length - 1;
  while (k > 0 && T.parts[k].at > spot) k--;
  const p = T.parts[k], r = document.createRange();
  if (!p) return null;
  if (!p.atom) r.setStart(p.node, Math.min(p.n, spot - p.at)); else if (spot - p.at > p.n / 2) r.setStartAfter(p.node); else r.setStartBefore(p.node);
  r.collapse(true);
  return r;
}
// from where to where the sentence around a character goes
function sentenceIn(text, at) {
  const ends = /[.?!](?:["'”’)\]]*)(?=\s+[^\sa-z])|\n/g;
  const short = /(?:\b(?:e\.g|i\.e|cf|vs|resp|Fig|Figs|Sec|Thm|Def|Eq|Eqs|Lem|Prop|al|Dr|Prof|[A-Z])|\s)\.$/;
  let a = 0, b = text.length;
  for (const m of text.matchAll(ends)) {
    const end = m.index + m[0].length;
    if (m[0] !== '\n' && short.test(text.slice(Math.max(0, end - 8), end))) continue;
    if (end < at || (end === at && /\s/.test(text[at] || '') === false)) a = end; else { b = m[0] === '\n' ? m.index : end; break; }
  }
  while (a < b && /\s/.test(text[a])) a++;
  return [a, b];
}

// ------------------------------------------------------------- the pane

const PDFVIEW = { on: false, doc: null, text: null, whole: false, mark: null, asked: 0, shown: 1, wait: null };
{
  const V = PDFVIEW, button = $('#view-pdf');
  const pane = el('section', ''); pane.id = 'pdfside'; pane.hidden = true;
  pane.setAttribute('aria-label', 'The PDF');
  const head = el('div', 'pdf-head'), title = el('strong', '', 'PDF'), pageNo = el('span', 'pdf-no'), state = el('span', 'pdf-state');
  state.setAttribute('role', 'status');
  const act = (label, tip, fn) => { const b = el('button', 'quiet pdf-act', label); b.title = tip; b.onclick = fn; return b; };
  const fit = act('Whole page', 'Show the pages with their margins', () => { V.whole = !V.whole; fit.setAttribute('aria-pressed', String(V.whole)); VIEW.save('pdfwhole', V.whole ? '1' : '0'); layPages(); });
  fit.setAttribute('aria-pressed', 'false');
  const tab = act('\u2197', 'Open the PDF in a tab of the browser, to search, print or keep it', () => openPdf());
  tab.setAttribute('aria-label', 'Open the PDF in a tab');
  head.append(title, pageNo, state, fit, tab);
  const list = el('div', 'pdf-pages'); list.tabIndex = 0;
  list.setAttribute('role', 'document');
  list.setAttribute('aria-label', 'Pages of the PDF. Enter goes to the marked place in the text, Escape back to the text');
  const none = el('div', 'state pdf-none'); none.hidden = true;
  pane.append(head, list, none);
  $('#panel').before(pane);
  try { V.whole = localStorage.getItem('pdfwhole') === '1'; fit.setAttribute('aria-pressed', String(V.whole)); } catch (e) { /* storage unavailable */ }

  const post = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify(body) });

  // ---- its words
  function readWords(doc) {
    let s = '';
    const toks = [], raws = [];
    doc.pages.forEach((p, k) => {
      const starts = new Set(p.lines), blocks = new Set(p.blocks);
      p.rows = [];
      p.words.forEach((w, i) => {
        if (starts.has(i) || !p.rows.length) p.rows.push({ from: i, x0: 1e9, x1: 0, y0: 1e9, y1: 0, block: blocks.has(i) || !p.rows.length ? p.rows.length : p.rows[p.rows.length - 1].block });
        const r = p.rows[p.rows.length - 1];
        r.x0 = Math.min(r.x0, w[0]); r.y0 = Math.min(r.y0, w[1]); r.x1 = Math.max(r.x1, w[2]); r.y1 = Math.max(r.y1, w[3]); r.to = i + 1;
        raws.push({ at: s.length, page: k + 1, i, row: p.rows.length - 1 });
        // a word divided at the end of a line is one word
        const next = p.words[i + 1], cut = /[A-Za-z]-$/.test(w[4]) && starts.has(i + 1) && next && /^[a-z]/.test(next[4]);
        s += cut ? w[4].slice(0, -1) : w[4] + ' ';
      });
      for (const r of p.rows) for (const q of p.rows) if (q.block === r.block) { r.l = Math.min(r.l ?? 1e9, q.x0); r.r = Math.max(r.r ?? 0, q.x1); }
      s += '\n';
    });
    let k = 0;
    for (const t of WORDPLACE.words(s)) { while (k + 1 < raws.length && raws[k + 1].at <= t.a) k++; toks.push({ ...t, page: raws[k].page }); }
    Object.assign(doc, { s: s.length, toks, raws, map: WORDPLACE.index(toks) });
  }
  const rawAt = (doc, spot) => { let a = 0, b = doc.raws.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (doc.raws[m].at <= spot) a = m; else b = m - 1; } return doc.raws[a]; };

  // ---- its pages
  // the part of a page that is shown: the text with a small margin, the same for all
  function crop(doc) {
    const xs0 = [], xs1 = [], W = Math.max(...doc.pages.map((p) => p.w));
    for (const p of doc.pages) if (p.words.length > 20) { xs0.push(Math.min(...p.words.map((w) => w[0]))); xs1.push(Math.max(...p.words.map((w) => w[2]))); }
    if (V.whole || !xs0.length) return { x: 0, w: W };
    const x = Math.max(0, Math.min(...xs0) - 26), r = Math.min(W, Math.max(...xs1) + 26);
    return { x, w: r - x };
  }
  function layPages() {
    const doc = V.doc;
    if (!doc || pane.hidden) return;
    const was = [...list.children].map((d) => d.offsetTop), top = list.scrollTop, k = Math.max(0, was.findLastIndex((y) => y <= top + 1)), old = list.children[k];
    const part = old ? (top - was[k]) / Math.max(1, old.offsetHeight) : 0;
    const c = V.crop = crop(doc), width = Math.max(200, list.clientWidth - 32), scale = V.scale = width / c.w;
    while (list.children.length > doc.pages.length) list.lastElementChild.remove();
    doc.pages.forEach((p, i) => {
      let d = list.children[i];
      if (!d) { d = el('div', 'pdf-page'); d.dataset.n = i + 1; d.append(el('img', '')); d.firstChild.alt = ''; list.append(d); see.observe(d); }
      d.setAttribute('aria-label', 'Page ' + (i + 1));
      // at the top and bottom, the margins are cut to what the words leave
      const ys = p.words.map((w) => w[1]), ye = p.words.map((w) => w[3]);
      p.top = V.whole || !ys.length ? 0 : Math.max(0, Math.min(...ys) - 26);
      const bottom = V.whole || !ye.length ? p.h : Math.min(p.h, Math.max(...ye) + 26);
      d.style.width = width + 'px'; d.style.height = Math.round((bottom - p.top) * scale) + 'px';
      const img = d.firstChild;
      img.style.width = p.w * scale + 'px'; img.style.left = -c.x * scale + 'px'; img.style.top = -p.top * scale + 'px';
    });
    if (old && list.children[k]) list.scrollTop = list.children[k].offsetTop + part * list.children[k].offsetHeight;
    drawNear(); drawMark(); counted();
  }
  const near = new Set();
  const see = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) near.add(e.target); else near.delete(e.target); drawNear(); }, { root: list, rootMargin: '700px 0px' });
  // the old picture of a page stays until the new one is there
  async function drawPage(d) {
    const doc = V.doc, n = +d.dataset.n, p = doc.pages[n - 1];
    if (!p) return;
    const w = Math.max(200, Math.min(4000, Math.ceil(p.w * V.scale * Math.max(1, devicePixelRatio || 1) / 40) * 40)), key = doc.stamp + '/' + w;
    if (d.want === key) return;
    d.want = key;
    try {
      const r = await post('/api/pdf/page', { n, w, stamp: doc.stamp });
      if (r.status === 409) { d.want = ''; look(); return; }
      if (!r.ok) throw new Error((await r.json()).error || 'the page could not be drawn');
      const url = URL.createObjectURL(await r.blob()), img = d.firstChild, fresh = new Image();
      fresh.src = url;
      await fresh.decode();
      if (d.want !== key) { URL.revokeObjectURL(url); return; }
      if (img.src) URL.revokeObjectURL(img.src);
      img.src = url;
      d.classList.add('drawn');
    } catch (e) { if (d.want === key) { d.want = ''; d.title = String(e.message || e); } }
  }
  function drawNear() { if (V.doc && !pane.hidden) for (const d of near) if (d.isConnected) drawPage(d); }
  function counted() {
    if (!V.doc) { pageNo.textContent = ''; return; }
    const mid = list.scrollTop + list.clientHeight / 2;
    let n = 1;
    for (const d of list.children) if (d.offsetTop <= mid) n = +d.dataset.n; else break;
    V.shown = n;
    pageNo.textContent = `page ${n} of ${V.doc.pages.length}`;
  }
  list.addEventListener('scroll', () => requestAnimationFrame(counted), { passive: true });
  new ResizeObserver(() => { cancelAnimationFrame(V.lay); V.lay = requestAnimationFrame(() => { if (V.doc && !pane.hidden && Math.abs(list.clientWidth - 32 - (V.crop ? V.crop.w * V.scale : 0)) > 1) layPages(); }); }).observe(list);

  // ---- what the head says
  const ago = (t) => { const s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + (s < 172800 ? ' day ago' : ' days ago'); };
  function say() {
    if (pane.hidden) return;
    const b = BUILD.state, running = b === 'running', failed = b === 'error' && !BUILD.built, has = !!V.doc;
    state.className = 'pdf-state' + (failed ? ' failed' : running ? ' running' : '');
    const text = !has ? '' : running ? 'building…' : failed ? 'the last build failed' : b === 'old' ? `older than the text: ${keyOfAct('build')} builds` : V.lost ? 'not in this PDF yet' : 'built ' + ago(V.doc.built);
    if (state.textContent !== text) state.textContent = text;
    state.title = failed && has ? 'This PDF is older: ' + BUILD.message + buildPlace(BUILD) : has ? 'Built ' + new Date(V.doc.built * 1000).toLocaleString('en-GB') : '';
    fit.hidden = tab.hidden = !has;
    list.hidden = !has; none.hidden = has;
    if (has) return;
    const line = V.error || (running ? 'Building the PDF…' : failed ? 'No PDF. ' + BUILD.message[0].toUpperCase() + BUILD.message.slice(1) + buildPlace(BUILD) + '.' : V.none ? 'No PDF yet.' : '');
    const key = line + b;
    if (none.dataset.key === key) return;
    none.dataset.key = key;
    none.replaceChildren(el('p', '', line));
    if (V.none && !running) {
      const go = el('button', 'primary', failed ? 'Show the error' : 'Build now');
      go.onclick = failed ? () => goBuildError() : () => (b === 'ask' ? goBuildError() : editedFiles().length ? applyAndSave() : requestBuild(false));
      none.append(go);
    }
  }
  setInterval(say, 20000);

  // ---- a new PDF
  async function look() {
    if (!V.on) return;
    const ask = ++V.asked;
    let r = null;
    try { r = await (await post('/api/pdf/look', { have: V.doc ? V.doc.stamp : '' })).json(); } catch (e) { r = { error: 'The editor does not answer.' }; }
    if (ask !== V.asked || !V.on) return;
    V.none = !!r.none; V.error = '';
    if (r.pages) { readWords(r); V.doc = r; V.mark = null; say(); layPages(); follow(true); return; }
    if (r.none) { V.doc = null; list.replaceChildren(); near.clear(); counted(); }
    // (a PDF that is being written: the build's end asks again)
    if (r.error && !V.doc) { V.error = r.error[0].toUpperCase() + r.error.slice(1).replace(/\.?$/, '.'); }
    say();
  }
  document.addEventListener('build-state', (e) => { say(); if (e.detail.state !== 'running') look(); });

  // ---- what has no words of its own in the text
  // How alike two short texts are, from 0 to 1: the line of a game or a cell, as
  // the PDF has it (3 : bad <- 1) and as the page or its LaTeX has it.
  const plain = (t) => t.replace(/\\pc(?=[a-z])/g, '').replace(/\\(?:gets|sample)\b/g, '\u2190').replace(/\\adv\b/g, 'A').replace(/\\bin\b/g, '01').replace(/\\(?:math|text|operator)[a-z]*|\\[A-Za-z]+/g, '')
    .replace(/^\W?\s*\d+\s*:/, '').normalize('NFKD').replace(/[^\p{L}\p{N}\u2190=<>+]/gu, '').toLowerCase();
  function alike(a, b) {
    const x = plain(a), y = plain(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    const two = (t) => { const m = new Map(); for (let i = 0; i < t.length - 1; i++) m.set(t.slice(i, i + 2), (m.get(t.slice(i, i + 2)) || 0) + 1); return m; };
    const p = two(x), q = two(y); let n = 0;
    for (const [k, c] of p) n += Math.min(c, q.get(k) || 0);
    return 2 * n / Math.max(1, x.length + y.length - 2);
  }
  // the text of a line as it shows, a formula once
  const shownText = (e) => {
    const ta = e.querySelector('textarea, input');
    if (ta) return ta.value;
    let t = '';
    const walk = (n) => { if (n.nodeType === 3) t += n.data; else if (n.nodeType === 1 && !n.matches('.katex-mathml, button')) n.childNodes.forEach(walk); };
    walk(e);
    return t;
  };
  const rowText = (p, r) => p.words.slice(r.from, r.to).map((w) => w[4]).join(' ');
  const wordsOf = (t) => WORDPLACE.words(t).map((x) => x.w);
  const share = (some, all) => (some.length ? some.filter((w) => all.includes(w)).length / some.length : 0);
  const LINES = '.gline, .gname, td, th';
  // The blocks that SyncTeX puts on a page, each with the height it takes there
  function blocksOn(n) {
    const by = new Map();
    for (const [file, ls] of Object.entries(V.doc.places || {})) {
      const segs = ORDER.filter((s) => s.file === file && s.el && s.el.isConnected && !s.removed && s.line !== undefined);
      for (const l of ls) {
        if (l[1] !== n) continue;
        const seg = segs.find((s) => s.line <= l[0] && l[0] <= (s.lastLine || s.line));
        if (!seg) continue;
        const b = by.get(seg);
        if (!b) by.set(seg, { seg, y0: l[3], y1: l[3], x: l[2] }); else { b.y0 = Math.min(b.y0, l[3]); b.y1 = Math.max(b.y1, l[3]); }
      }
    }
    return [...by.values()];
  }
  const inBlock = (b, r) => (r.y0 + r.y1) / 2 > b.y0 - 8 && (r.y0 + r.y1) / 2 < b.y1 + 6;
  // the one a line of the page is in, else the nearest in its column
  function blockAt(n, r) {
    const p = V.doc.pages[n - 1], mid = p.w / 2, y = (r.y0 + r.y1) / 2;
    const across = p.rows.filter((q) => q.l < mid - 20 && q.r > mid + 20).length, columns = p.rows.length > 20 && across < p.rows.length / 3;
    let best = null, far = 1e9;
    for (const b of blocksOn(n)) {
      const d = (inBlock(b, r) ? 0 : y > b.y1 ? y - b.y1 : (b.y0 - y) * 1.5) + (columns && !b.seg.wide && (b.x < mid - 10) !== (r.l < mid - 10) ? 1000 : 0) + (b.y1 - b.y0) / 1000;
      if (d < far) { far = d; best = b; }
    }
    return best;
  }
  // The title, the authors and what stands with them
  const front = () => [...document.querySelectorAll('#doc > h1.doctitle, #doc > .docauthors [data-front], #doc > .docauthors [data-at]')];
  function frontFor(text, word) {
    const all = wordsOf(text), one = wordsOf(word);
    let best = null, top = 0.59;
    for (const e of front()) {
      const w = wordsOf(shownText(e)), n = share(all, w), v = Math.max(n, one.length && share(one, w) === 1 && share(all, front().flatMap((x) => wordsOf(shownText(x)))) >= 0.6 ? 1 + n : 0);
      if (v > top) { top = v; best = e; }
    }
    return best;
  }
  function rowOfFront(e) {
    const w = wordsOf(shownText(e));
    let best = null, top = 0.49;
    V.doc.pages.slice(0, 2).forEach((p, k) => p.rows.forEach((r, row) => {
      const own = wordsOf(rowText(p, r)), v = Math.min(1, share(w, own) + (own.length > 1 && share(own, w) > 0.7 ? 0.5 : 0));
      if (v > top) { top = v; best = { page: k + 1, row }; }
    }));
    return best;
  }
  // The lines of a figure or a table on the page of the PDF, and the one that
  // shows a line of the page here: by its text, and by its place among the others
  function rowOfLine(seg, e) {
    const on = new Set(((V.doc.places || {})[seg.file] || []).filter((l) => seg.line <= l[0] && l[0] <= (seg.lastLine || seg.line)).map((l) => l[1]));
    for (const n of [...on].sort((a, b) => a - b)) {
      const b = blocksOn(n).find((x) => x.seg === seg);
      if (!b) continue;
      const p = V.doc.pages[n - 1], rows = p.rows.map((r, row) => ({ r, row })).filter(({ r }) => inBlock(b, r));
      if (!rows.length) return null;
      const cap = seg.el.querySelector('.caption'), said = cap ? wordsOf(shownText(cap)) : [];
      if (said.length > 1 && share(said, wordsOf(p.rows.filter((r) => r.y1 > b.y0 - 60 && r.y0 < b.y1 + 60).map((r) => rowText(p, r)).join(' '))) < 0.5) return null;     // (another block stood there)
      const at = e && placeIn(e, seg.el);
      let best = rows[0].row, top = 0.35;
      if (!e && said.length) p.rows.forEach((r, row) => { const v = r.y1 > b.y0 - 60 && r.y0 < b.y1 + 60 ? share(said, wordsOf(rowText(p, r))) : 0; if (v > top) { top = v; best = row; } });
      if (e) for (const { r, row } of rows) {
        // (what stands above or below a line, an exponent, can be a row of its own: the numbered one is the line)
        const v = alike(shownText(e), rowText(p, r)) - 0.2 * apart(at, rowPlace(rows, r)) + (e.matches('.gline') && /^\W?\s*\d+\s*:/.test(rowText(p, r)) ? 0.15 : 0);
        if (v > top) { top = v; best = row; }
      }
      return { page: n, row: best };
    }
    return null;
  }
  const placeIn = (e, box) => { const a = e.getBoundingClientRect(), b = box.getBoundingClientRect(); return [(a.left + a.width / 2 - b.left) / (b.width || 1), (a.top + a.height / 2 - b.top) / (b.height || 1)]; };
  const rowPlace = (rows, r) => { const l = Math.min(...rows.map((q) => q.r.l)), t = Math.min(...rows.map((q) => q.r.y0)); return [((r.l + r.r) / 2 - l) / (Math.max(...rows.map((q) => q.r.r)) - l || 1), ((r.y0 + r.y1) / 2 - t) / (Math.max(...rows.map((q) => q.r.y1)) - t || 1)]; };
  const apart = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);

  // ---- from the text to the page
  function rowFor(sel) {
    const from = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement, box = from.closest('h1.doctitle, .docauthors');
    if (box) return rowOfFront(from.closest('[data-front], [data-at]') || box);
    const at = rowOfText(sel), seg = segOf(from);
    if (at || !seg || !seg.el || !['figure', 'table', 'code'].includes(seg.kind)) return at;
    const e = from.closest(LINES) || (document.activeElement && seg.el.contains(document.activeElement) && document.activeElement.closest(LINES));
    return rowOfLine(seg, e);
  }
  function rowOfText(sel) {
    const doc = V.doc, seg = segOf(sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    if (!seg || !seg.el || !doc) return null;
    const i = ORDER.indexOf(seg), around = [seg];
    // a short block is known by those around it
    // (a figure prints elsewhere than its neighbours)
    const float = (seg.kind === 'figure' || seg.kind === 'table') && WORDPLACE.words(blockText([seg]).text).length > 5;
    for (let k = 1, a = 0, b = 0; !float && k < 12 && (a < 300 || b < 300); k++) {
      const p = ORDER[i - k], n = ORDER[i + k];
      if (p && p.el && a < 300) { around.unshift(p); a += p.el.textContent.length; }
      if (n && n.el && b < 300) { around.push(n); b += n.el.textContent.length; }
    }
    const T = blockText(around), spot = spotOf(T, sel.focusNode, sel.focusOffset), box = seg.el.closest('.page');
    const own = T.parts.filter((p) => p.seg === seg), a = own.length ? own[0].at : 0, b = own.length ? own[own.length - 1].at + own[own.length - 1].n : 0;
    V.sentence = own.length ? [T, ...sentenceIn(T.text.slice(a, b), spot - a).map((x) => x + a)] : null;
    const page = box && DOC.pages && Object.keys(DOC.pages).length ? +box.dataset.page : 0;
    const hit = WORDPLACE.place(T, spot, doc, page);
    // words of its own that the PDF does not have: it is newer than the PDF
    const mine = T.toks.filter((t) => t.a >= a && t.b <= b), known = mine.filter((t) => doc.map.has(t.w));
    const [, from, to] = V.sentence || [], line = V.sentence ? T.toks.filter((t) => t.a >= from && t.b <= to) : [];
    if (hit && line.length > 3 && !line.some((t) => hit.found.includes(t.a))) return null;     // a new sentence
    const alone = hit && mine.length > 5 && !hitsOwn(T, hit, a, b, page);
    if (hit && hit.sure && !alone && known.length >= mine.length * 0.4) { const w = rawAt(doc, hit.spot); return { page: w.page, row: w.row }; }
    if (mine.length > 5) return null;
    // no words to go by: the line of the source
    const lines = (doc.places || {})[seg.file] || [], first = lines.findLast((l) => l[0] <= seg.line) || lines[0];
    if (!first) return null;
    const rows = doc.pages[first[1] - 1] ? doc.pages[first[1] - 1].rows : [];
    let row = -1, far = 1e9;
    rows.forEach((r, k) => { const d = Math.abs((r.y0 + r.y1) / 2 - first[3]) + (first[2] < r.l - 20 || first[2] > r.r + 20 ? 200 : 0); if (d < far) { far = d; row = k; } });
    return row < 0 ? null : { page: first[1], row };
  }
  // does the block itself stand there, not only its neighbours?
  function hitsOwn(T, hit, a, b, page) {
    const own = { s: T.s, toks: T.toks.filter((t) => t.a >= a && t.b <= b) };
    const back = WORDPLACE.place(own, own.toks[Math.floor(own.toks.length / 2)].a, V.doc, page);
    return back && back.sure;
  }
  function drawMark() {
    const old = list.querySelector('.pdf-mark'), m = V.mark;
    if (!m || !V.doc) { if (old) old.remove(); return; }
    const p = V.doc.pages[m.page - 1], r = p && p.rows[m.row], d = list.children[m.page - 1];
    if (!r || !d) { if (old) old.remove(); return; }
    const x = old || el('div', 'pdf-mark'), s = V.scale;
    x.style.left = (r.l - V.crop.x - 4) * s + 'px'; x.style.width = (r.r - r.l + 8) * s + 'px';
    x.style.top = (r.y0 - p.top - 1.5) * s + 'px'; x.style.height = (r.y1 - r.y0 + 3) * s + 'px';
    if (x.parentElement !== d) d.append(x);
    return x;
  }
  function follow(quiet = false) {
    clearTimeout(V.wait);
    if (!V.on || pane.hidden || SRC.on) return;
    const sel = getSelection(), host = sel.rangeCount && $('#doc').contains(sel.anchorNode);
    // (a figure or a name shown for a click on the page: marked until the cursor moves)
    if (!host || (V.mark && V.keep && standing().every((x, i) => x === V.keep[i]))) { if (V.mark) drawMark(); return; }
    V.keep = null;
    const at = V.doc ? rowFor(sel) : null, moved = at && (!V.mark || V.mark.page !== at.page || V.mark.row !== at.row);
    V.lost = !!V.doc && !at && !(sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest('h1.doctitle, .docauthors'); V.mark = at;
    const x = drawMark();
    say();
    if (window.CSS && CSS.highlights) {
      const T = V.sentence, a = T && V.doc && T[2] > T[1] && rangeOf(T[0], T[1]), b = a && rangeOf(T[0], T[2]);
      if (a && b) { const r = document.createRange(); r.setStart(a.startContainer, a.startOffset); r.setEnd(b.startContainer, b.startOffset); CSS.highlights.set('pdf-here', new Highlight(r)); } else CSS.highlights.delete('pdf-here');
    }
    if (!x || !moved) return;
    // the page moves only when the line is not in view
    const top = x.parentElement.offsetTop + x.offsetTop, room = list.clientHeight;
    if (top > list.scrollTop + 30 && top + x.offsetHeight < list.scrollTop + room - 30) return;
    const calm = quiet || matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(top - list.scrollTop) > 2 * room;
    list.scrollTo({ top: top - room * 0.35, behavior: calm ? 'auto' : 'smooth' });
  }
  document.addEventListener('selectionchange', () => { if (!V.on) return; clearTimeout(V.wait); V.wait = setTimeout(follow, 250); });
  document.addEventListener('paper-drawn', () => { if (V.on) { clearTimeout(V.wait); V.wait = setTimeout(follow, 160); } });

  // ---- from the page to the text
  function wordAt(e) {
    const d = e.target.closest('.pdf-page');
    if (!d || !V.doc) return null;
    const b = d.getBoundingClientRect(), n = +d.dataset.n, p = V.doc.pages[n - 1], x = (e.clientX - b.left) / V.scale + V.crop.x, y = (e.clientY - b.top) / V.scale + p.top;
    let row = -1, far = 1e9;
    p.rows.forEach((r, k) => { const dy = Math.max(0, r.y0 - y, y - r.y1), dx = Math.max(0, r.l - x, x - r.r), q = dy * 3 + dx; if (q < far) { far = q; row = k; } });
    if (row < 0) return null;
    const r = p.rows[row];
    let i = r.from, gap = 1e9;
    for (let k = r.from; k < r.to; k++) { const w = p.words[k], q = Math.max(0, w[0] - x, x - w[2]); if (q < gap) { gap = q; i = k; } }
    const w = p.words[i];
    return { page: n, row, i, part: Math.max(0, Math.min(1, (x - w[0]) / Math.max(1, w[2] - w[0]))) };
  }
  function toText(hit, y) {
    const doc = V.doc, raw = doc.raws.find((r) => r.page === hit.page && r.i === hit.i), w = doc.pages[hit.page - 1].words[hit.i][4];
    const spot = raw.at + Math.min(w.length - 1, Math.floor(hit.part * w.length));
    const here = ORDER.filter((s) => s.el && s.el.isConnected && !s.removed), near = here.filter((s) => { const b = s.el.closest('.page'); return b && Math.abs(+b.dataset.page - hit.page) <= 1; });
    const r0 = doc.pages[hit.page - 1].rows[hit.row], from = raw.at - doc.pages[hit.page - 1].words.slice(r0.from, hit.i).reduce((n, x) => n + x[4].length + 1, 0);
    const to = from + doc.pages[hit.page - 1].words.slice(r0.from, r0.to).reduce((n, x) => n + x[4].length + 1, 0), own = doc.toks.filter((t) => t.a >= from && t.a < to);
    // (a footnote: its words are in its mark, not on the page)
    const line = wordsOf(rowText(doc.pages[hit.page - 1], r0)), note = line.length > 2 && [...document.querySelectorAll('#doc .chip.fnote')].find((c) => share(line, wordsOf(c.dataset.src || '')) >= 0.8);
    if (note) { showPlace(note, y, hit); return; }
    let T = null, at = null;
    for (const segs of [near, here]) {
      if (!segs.length) continue;
      T = blockText(segs); T.map = WORDPLACE.index(T.toks);
      at = WORDPLACE.place(doc, spot, T, segs === near ? hit.page : 0);
      // (a line that has words must be known by one of them)
      if (at && at.sure && !at.dense) at.sure = false;
      if (at && at.sure && own.length && !at.found.some((a) => a >= from && a < to)) at.sure = false;
      if (at && !own.length) at.sure = false;      // (a formula, a number: known by its neighbours only)
      if (at && at.sure) break;
    }
    if (!at || !at.sure) {
      const p = doc.pages[hit.page - 1], row = p.rows[hit.row], text = rowText(p, row), top = frontFor(text, w);
      if (top) { showPlace(top, y, hit); return; }
      const b = blockAt(hit.page, row), k = at && T.parts.findLastIndex((x) => x.at <= at.spot);
      if (b && ['figure', 'table', 'code'].includes(b.seg.kind)) { showPlace(...lineIn(b, p, row), y, hit); return; }
      // above all that the page has: the title, or the authors
      if (b && hit.page === 1 && row.y1 < b.y0 - 8 && front().length) { showPlace(front()[0], y, hit); return; }
      if (b && !(k >= 0 && T.parts[k].seg === b.seg)) { T = blockText([b.seg]); at = { spot: 0 }; }
      if (!b && !at) {
        if (!near.length) { toast('Nothing in the text is known to be on this page of the PDF', 'error'); return; }
        T = blockText([near.find((s) => +s.el.closest('.page').dataset.page === hit.page) || near[0]]); at = { spot: 0 };
      }
    }
    const r = rangeOf(T, at.spot);
    if (!r) return;
    const host = hostOf(r.startContainer);
    if (!host || !host.isContentEditable) {      // a figure or a game
      const e = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement, box = e.closest('.seg'), b = blockAt(hit.page, r0);
      if (box) showPlace(...(b && b.seg.el === box ? lineIn(b, doc.pages[hit.page - 1], r0) : [e.closest(LINES) || box]), y, hit);
      return;
    }
    navPush();
    if (anchorHold) anchorHold();
    const seat = () => { const q = r.getClientRects()[0] || (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).getBoundingClientRect(); return q.top + q.height / 2; };
    window.scrollBy(0, seat() - y); window.scrollBy(0, seat() - y);
    caretBack(r);
    follow();
  }
  // the line of a figure or a table: its element, else the block and how far down it is
  function lineIn(b, p, row) {
    const rows = p.rows.filter((r) => inBlock(b, r)).map((r) => ({ r })), el0 = b.seg.el;
    let best = null, top = 0.35;
    if (rows.length && inBlock(b, row)) for (const e of el0.querySelectorAll(LINES)) {
      const v = alike(shownText(e), rowText(p, row)) - 0.2 * apart(placeIn(e, el0), rowPlace(rows, row));
      if (v > top) { top = v; best = e; }
    }
    if (best) return [best];
    const img = el0.querySelector(':scope > div:first-child img');
    return [img && rows.length && inBlock(b, row) ? img : el0, img && rows.length ? Math.max(0, Math.min(1, rowPlace(rows, row)[1])) : 0.5];
  }
  const standing = () => { const s = getSelection(); return [V.doc, s.anchorNode, s.anchorOffset]; };
  // A place that takes no cursor: it is shown, and its line stays marked in the PDF
  function showPlace(e, part, y, hit) {
    if (hit === undefined) { hit = y; y = part; part = 0.5; }
    navPush();
    if (anchorHold) anchorHold();
    const seat = () => { const q = e.getBoundingClientRect(); return q.top + q.height * part; };
    window.scrollBy(0, seat() - y); window.scrollBy(0, seat() - y);
    const box = e.matches(LINES + ', .chip') || e.closest('.docauthors, h1.doctitle') ? e : e.closest('.seg');
    box.classList.add('boxflash'); clearTimeout(V.flash); V.flash = setTimeout(() => { for (const x of document.querySelectorAll('#doc .boxflash')) x.classList.remove('boxflash'); }, 1200);
    V.lost = false; V.mark = { page: hit.page, row: hit.row }; V.keep = standing(); drawMark(); say();
  }
  list.addEventListener('click', (e) => { const hit = wordAt(e); if (hit) toText(hit, e.clientY); });
  const over = el('div', 'pdf-over');
  list.addEventListener('mousemove', (e) => {
    const hit = wordAt(e);
    if (!hit) { over.remove(); return; }
    const p = V.doc.pages[hit.page - 1], r = p.rows[hit.row], s = V.scale, d = list.children[hit.page - 1];
    over.style.left = (r.l - V.crop.x - 4) * s + 'px'; over.style.width = (r.r - r.l + 8) * s + 'px'; over.style.top = (r.y0 - p.top - 1.5) * s + 'px'; over.style.height = (r.y1 - r.y0 + 3) * s + 'px';
    if (over.parentElement !== d) d.append(over);
  });
  list.addEventListener('mouseleave', () => over.remove());
  list.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); caretBack(); return; }
    if (e.key !== 'Enter' || e.ctrlKey || e.altKey || !V.doc) return;
    e.preventDefault();
    const top = list.scrollTop, bottom = top + list.clientHeight, m = list.querySelector('.pdf-mark'), y = m ? m.parentElement.offsetTop + m.offsetTop : -1;
    if (y >= top && y < bottom) { caretBack(); return; }
    // the first line in view
    const d = list.children[V.shown - 1], p = V.doc.pages[V.shown - 1], row = p.rows.findIndex((r) => d.offsetTop + (r.y0 - p.top) * V.scale >= top);
    if (row >= 0) toText({ page: V.shown, row, i: p.rows[row].from, part: 0 }, chromeBottom() + 60);
  });

  V.follow = follow;

  // ---- open and closed
  V.set = (on, keep = true) => {
    if (V.on === on) return;
    const at = DOC && !SRC.on ? viewAnchor() : null;
    V.on = on; pane.hidden = !on;
    document.body.classList.toggle('pdfside', on);
    button.setAttribute('aria-checked', String(on));
    if (on) for (const b of ['#view-continuous', '#view-pages']) $(b).setAttribute('aria-checked', 'false');
    fitFrame();
    if (at) restoreAnchor(at);
    if (keep) VIEW.save('pdfside', on ? '1' : '0');
    if (on) { say(); if (V.doc) layPages(); look(); }
    else { clearTimeout(V.wait); if (window.CSS && CSS.highlights) CSS.highlights.delete('pdf-here'); }
  };
  button.onclick = () => showPdf();
  let first = false;
  try { first = localStorage.getItem('pdfside') === '1'; } catch (e) { /* storage unavailable */ }
  const start = () => { document.removeEventListener('paper-drawn', start); if (first && !DOC.referee) { setView('continuous', false); V.set(true, false); } };
  document.addEventListener('paper-drawn', start);
}
// The view PDF: shown, or hidden again
function showPdf(on = !PDFVIEW.on) {
  if (on) { if (SRC.on) toggleSource(false); setView('continuous', false); PDFVIEW.set(true); } else setView('continuous', false);
}
