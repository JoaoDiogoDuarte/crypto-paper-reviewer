// Referee mode: a PDF without its source, read, marked and reviewed.
//
// The server opens the page with <body class="referee"> when the "paper" that
// is open stands for a PDF (features/referee.py).  The paper behind it is a
// stand-in that is never shown; this file draws the PDF over it: pictures of
// the pages, and over them the words with their places, which make the
// selection, the marks, the search and the cursor.  All words of the PDF are
// numbered in reading order, and TEXT is their text as one string.
//
// REV is the review, saved as it changes:
//   notes     [{id, t, kind, sev, text, at, sec?, check?}]
//   sections  [{id, title, items: [{id, t, text} or {note: id}], pc?}]
// at = {a, b, page, line, to, col, quote, before, after, block}, with a and b
// the first and last word.  A note is in one section at most: one in none is
// not in the report.  Text of the PDF is only ever put in as textContent.
'use strict';

const REF = { on: document.body.classList.contains('referee'), key: document.body.dataset.referee || '' };
{
  const post = async (what, body = {}, keep = false) => {
    const send = () => fetch('/api/referee/' + what, { method: 'POST', keepalive: keep, headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ key: REF.key, ...body }) });
    let r = await send();
    if (r.status === 403 && await renewToken()) r = await send();
    if (r.ok && r.headers.get('Content-Type') === 'image/png') return r.blob();
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'the editor does not answer (' + r.status + ')'), { data: d, status: r.status });
    return d;
  };
  const fail = (e) => toast(e instanceof TypeError && /fetch/i.test(e.message) ? 'The editor is not running: start it again.' : e.message, 'error');
  const button = (label, fn, title, cls = '') => {
    const b = el('button', cls, label);
    b.type = 'button';
    if (title) { b.title = title; if (label.length < 3) b.setAttribute('aria-label', title); }
    b.onclick = (e) => { e.stopPropagation(); fn(b); };
    return b;
  };
  const div = (cls, ...x) => { const d = el('div', cls); d.append(...x); return d; };
  const cut = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);
  const keyNow = (id) => { const k = keysOfAct(id)[0]; return k ? prettyChord(k) : ''; };
  const withKey = (text, id) => { const k = keyNow(id); return k ? `${text} (${k})` : text; };

  // -------------------------------------------- opening a PDF, from any page

  async function openPdf(path) {
    if (!await leaveEdits()) return;
    if (REF.on && !await flush()) return;
    const go = $('#open-pdf-go');
    go.disabled = true; go.textContent = 'Opening…';
    try {
      const d = await post('open', { path });
      const r = await fetch('/api/open-project', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify(d) });
      const to = await r.json();
      if (!r.ok) throw new Error(to.error);
      if (goToProgram(to)) return;
      forgetDocument();
      location.reload();
    } catch (e) { fail(e); } finally { go.disabled = false; go.textContent = 'Review'; }
  }
  async function pickPdf() {
    let d;
    try { d = await post('pick'); } catch (e) {      // no window to choose with: its place is typed
      if ($('#openbox').hidden) await chooseProjectDirectory();
      $('.ref-openrow').hidden = false; $('#open-pdf').focus();
      return;
    }
    if (d.path) openPdf(d.path);
  }
  {
    const row = div('ref-openrow'), input = el('input'), go = el('button', '', 'Review');
    const label = el('label', '', 'The PDF');
    label.htmlFor = input.id = 'open-pdf'; input.placeholder = '~/Downloads/submission.pdf'; input.spellcheck = false; go.id = 'open-pdf-go';
    go.onclick = () => { if (input.value.trim()) openPdf(input.value); else input.focus(); };
    input.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go.click(); } };
    const pick = button('Choose…', pickPdf, 'Choose the PDF with the system\'s dialog');
    pick.id = 'open-pdf-pick';
    row.append(label, input, go, pick);
    row.title = 'Read a paper you have only as a PDF, mark it, and write the review';
    row.hidden = true;
    $('#open-mainrow').before(row);
    $('#open-pdfcard').onclick = pickPdf;
  }
  ACTION_DEFS.push(['openpdf', 'Review a PDF: choose the file', 'global', ['C-M-P'], pickPdf]);
  applyKeymap();

  // everything below is the reader
  const KINDS = [['question', 'Question', '?'], ['error', 'Error', '!'], ['typo', 'Typo', 'T'], ['unclear', 'Unclear', '~'], ['praise', 'Praise', '+']];
  const SEVS = [['major', 'Major'], ['moderate', 'Moderate'], ['minor', 'Minor']];
  const kindOf = (k) => KINDS.find(([id]) => id === k) || KINDS[0];
  const SECTIONS = [['summary', 'Summary'], ['strengths', 'Strengths'], ['weaknesses', 'Weaknesses'], ['questions', 'Questions'], ['minor', 'Minor comments']];
  let REV = null, rev = 0, D = null;
  let flush = async () => true;
  if (REF.on) start();

  function start() {
    // ------------------------------------------------------------ the frame

    const view = el('div', ''), bar = el('nav', ''), side = el('nav', ''), notice = el('div', '');
    view.id = 'ref'; view.tabIndex = 0; view.setAttribute('role', 'document'); view.setAttribute('aria-label', 'The PDF');
    bar.id = 'ref-bar'; bar.setAttribute('aria-label', 'Reading the PDF');
    side.id = 'ref-outline'; side.hidden = true; side.setAttribute('aria-label', 'Outline');
    notice.id = 'ref-notice'; notice.hidden = true; notice.setAttribute('role', 'status');
    $('#bar').after(bar, notice);
    $('#chrome').after(side, view);
    const local = (k, v) => { try { if (v === undefined) return localStorage.getItem('ref-' + k); localStorage.setItem('ref-' + k, v); } catch (e) { /* storage off */ } return null; };

    // ------------------------------------------------------------------ keys

    const act = (id, label, keys, fn) => ACTION_DEFS.push([id, 'PDF: ' + label, 'referee', keys, fn]);
    const page = (d) => { view.scrollTop += d * (view.clientHeight - 60); };
    for (const [i, [id, name]] of KINDS.entries()) act('ref-' + id, `${name.toLowerCase()} note on the text chosen, or the sentence at the cursor`, [String(i + 1)], () => write(id));
    act('ref-note', 'note of the kind used last', ['c'], () => write());
    for (const [id, label, key, dir] of [['left', 'cursor a word back', 'ArrowLeft', 'left'], ['right', 'cursor a word on', 'ArrowRight', 'right'], ['up', 'cursor a line up', 'ArrowUp', 'up'], ['down', 'cursor a line down', 'ArrowDown', 'down'], ['home', 'cursor to the start of the line', 'Home', 'home'], ['end', 'cursor to the end of the line', 'End', 'end']]) {
      act('ref-' + id, label, [key], () => move(dir, false));
      act('ref-sel-' + id, label.replace('cursor', 'choose text:'), ['S-' + key], () => move(dir, true));
    }
    act('ref-top', 'first page', ['C-Home'], () => jump(() => { select({ a: 0, f: 0 }); show(0, 0); }));
    act('ref-bottom', 'last page', ['C-End'], () => jump(() => { const g = W.length - 1; select({ a: g, f: g }); showWord(g); }));
    act('ref-grow', 'choose the sentence at the cursor, then the paragraph', ['s'], grow);
    act('ref-pagedown', 'a window down', ['PageDown', ' '], () => page(1));
    act('ref-pageup', 'a window up', ['PageUp', 'S- '], () => page(-1));
    act('ref-scrolldown', 'scroll down', ['j'], () => { view.scrollTop += 80; });
    act('ref-scrollup', 'scroll up', ['k'], () => { view.scrollTop -= 80; });
    act('ref-goto', 'go to a page', ['g'], () => pageField.focus());
    act('ref-search', 'search', ['/'], openSearch);
    act('ref-next', 'next place found', ['n'], () => nextFound(1));
    act('ref-prev', 'previous place found', ['N'], () => nextFound(-1));
    act('ref-link', 'next link, with what it leads to', ['l'], () => stepLink(1));
    act('ref-prevlink', 'previous link', ['L'], () => stepLink(-1));
    act('ref-enter', 'follow the link at the cursor, or change the note there', ['Enter'], () => {
      const g = SEL ? SEL.f : null;
      if (g === null) return;
      const [, link] = linkOfWord(g), m = noteAt(g);
      if (link) follow(link); else if (m) edit(m.id); else toast('No link and no note at the cursor');
    });
    act('ref-back', 'back to where you were before a jump', ['M-ArrowLeft'], () => walk(TRAIL.back, TRAIL.fwd));
    act('ref-fwd', 'forward again', ['M-ArrowRight'], () => walk(TRAIL.fwd, TRAIL.back));
    act('ref-nextnote', 'next note', [']'], () => stepNote(1));
    act('ref-prevnote', 'previous note', ['['], () => stepNote(-1));
    act('ref-delnote', 'delete the note chosen', ['Delete'], () => { if (openId && note(openId)) remove(openId); else toast('Choose a note first'); });
    act('ref-outline', 'outline: open or close it', ['o'], () => toggleOutline());
    act('ref-notes-key', 'Notes panel: open or close it', ['m'], () => togglePanel('ref-notes'));
    act('ref-review-key', 'Review panel: open or close it', ['r'], () => { togglePanel('ref-review'); const t = PANELS.shown === 'ref-review' && reviewRoot().querySelector('.ref-section textarea'); if (t) t.focus({ preventScroll: true }); });
    act('ref-fit', 'fit the page to the width', ['w'], fitWidth);
    act('ref-larger', 'larger', ['+', '='], () => zoom(1.15));
    act('ref-smaller', 'smaller', ['-'], () => zoom(1 / 1.15));
    applyKeymap();

    // ------------------------------------------------------------- the words

    let PAGES = [], W = [], FIRST = [], LINE = [], LINES = [], TEXT = '', LOW = '', FROM = [], TO = [], BLOCKS = [], NAMES = [];
    // LINES: every line of the PDF {p, a, b, x0, y0, x1, y1, no, col}; LINE[w]: the line of a word
    function index() {
      W = []; FIRST = []; LINE = []; LINES = []; FROM = []; TO = []; BLOCKS = [];
      PAGES.forEach((p, n) => {
        FIRST.push(W.length);
        const base = W.length;
        for (const w of p.words) W.push(w);
        p.lines.forEach((a, i) => {
          const b = (i + 1 < p.lines.length ? p.lines[i + 1] : p.words.length) - 1, ws = p.words.slice(a, b + 1), no = p.nos[i] || [0, 0];
          for (let k = a; k <= b; k++) LINE[base + k] = LINES.length;
          LINES.push({ p: n, a: base + a, b: base + b, x0: Math.min(...ws.map((w) => w[0])), y0: Math.min(...ws.map((w) => w[1])), x1: Math.max(...ws.map((w) => w[2])), y1: Math.max(...ws.map((w) => w[3])), no: no[0], col: no[1] });
        });
      });
      FIRST.push(W.length);
      const starts = new Set(LINES.map((l) => l.a)), vocab = new Set(W.map((w) => w[4].toLowerCase().replace(/[^\p{L}]+$/u, '')));
      const parts = [];
      let n = 0;
      W.forEach((w, g) => {
        let t = w[4], glue = ' ';
        const next = W[g + 1];
        // a word cut at the end of a line is whole again; a hyphen of its own stays
        if (next && starts.has(g + 1) && /\p{L}-$/u.test(t) && /^\p{Ll}/u.test(next[4])) {
          glue = '';
          const whole = (t.slice(0, -1) + next[4]).toLowerCase().replace(/[^\p{L}]+$/u, '');
          if (vocab.has(whole) || !vocab.has(t.toLowerCase().slice(0, -1).replace(/^[^\p{L}]+/u, ''))) t = t.slice(0, -1);
        }
        FROM.push(n); n += t.length; TO.push(n); n += glue.length;
        parts.push(t + glue);
      });
      TEXT = parts.join('');
      LOW = parts.map((s) => { const l = s.toLowerCase(); return l.length === s.length ? l : s; }).join('');
      PAGES.forEach((p, k) => p.blocks.forEach((a, i) => {
        const g = FIRST[k] + a, h = FIRST[k] + (i + 1 < p.blocks.length ? p.blocks[i + 1] : p.words.length) - 1;
        BLOCKS.push({ file: 'p' + k, kind: '', src: TEXT.slice(FROM[g], TO[h]), i: FROM[g], a: g, b: h });
      }));
      const labels = PAGES.map((p) => p.label);
      NAMES = labels.every(Boolean) && new Set(labels).size === labels.length ? labels : PAGES.map((_, i) => String(i + 1));
    }
    // the last index whose value in a sorted list is at most v
    const last = (list, v) => { let a = 0, b = list.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (list[m] <= v) a = m; else b = m - 1; } return a; };
    const pageOf = (g) => { let p = last(FIRST, g); while (p > 0 && p >= PAGES.length) p--; return p; };
    const wordAt = (offset) => last(FROM, offset);
    const words = (a, b) => TEXT.slice(FROM[a], TO[b]);
    const blockOf = (g) => BLOCKS[last(BLOCKS.map((b) => b.a), g)];

    function anchor(a, b) {
      const l = LINES[LINE[a]], m = LINES[LINE[b]], block = blockOf(a);
      return { a, b, page: l.p, line: l.no, ...(m.p === l.p && m.col === l.col && m.no > l.no ? { to: m.no } : {}), ...(l.col ? { col: l.col } : {}),
        quote: words(a, b), before: TEXT.slice(Math.max(0, FROM[a] - 60), FROM[a]), after: TEXT.slice(TO[b], TO[b] + 60), block: block.src, from: FROM[a] - block.i };
    }
    // An anchor made on another version, in this one: [at, what to check]
    function replace(at) {
      if (!at) return [null, ''];
      if (!at.quote) return [{ page: Math.min(at.page, PAGES.length - 1) }, 'page'];
      const { placeAt, sameEnd, sameStart } = CO.text;
      const q = at.quote;
      let best = null, many = 0;
      for (let i = TEXT.indexOf(q); i >= 0; i = TEXT.indexOf(q, i + 1)) {
        const g = wordAt(i), h = wordAt(i + q.length - 1);
        if (FROM[g] !== i || TO[h] !== i + q.length) continue;      // inside a word
        many++;
        const s = sameEnd(at.before || '', TEXT.slice(Math.max(0, i - 60), i)) + sameStart(at.after || '', TEXT.slice(i + q.length, i + q.length + 60));
        if (!best || s > best.s) best = { s, g, h };
      }
      if (best && (best.s >= 14 || (many === 1 && q.length > 25))) return [anchor(best.g, best.h), ''];
      const hit = placeAt({ ...at, file: 'p' + at.page, kind: '' }, BLOCKS);
      if (!hit.b) return [null, 'lost'];
      if (hit.from === null || hit.state === 'gone') return [anchor(hit.b.a, hit.b.b), 'gone'];
      const g = wordAt(hit.b.i + hit.from), h = Math.max(g, wordAt(hit.b.i + hit.to - 1));
      const now = anchor(g, h);
      return [now, now.quote === q ? '' : 'edited'];
    }
    const CHECKS = { edited: 'The text here was changed', gone: 'The marked words are gone: this is the paragraph they were in', page: 'A note on a page: check that it is still this one', lost: 'Not found in this version' };
    const where = (at) => {
      if (!at) return 'no place';
      const page = 'p. ' + (NAMES[at.page] || at.page + 1);
      return page + (at.col ? (at.col === 1 ? ', left column' : ', right column') : '') + (at.line ? ', l. ' + at.line + (at.to ? '–' + at.to : '') : '');
    };
    const order = (at) => (!at ? Infinity : at.a !== undefined ? at.a : FIRST[at.page] - 0.5);

    // ------------------------------------------------------------- the pages

    const BOX = [];          // the element of each page
    let S = 1.3, FIT = true; // CSS pixels in a point; whether the width is kept
    const DPI = [96, 144, 192, 288, 384];
    const dpi = () => DPI.find((r) => r >= 72 * S * devicePixelRatio * 0.92) || DPI[DPI.length - 1];
    const pics = new Map();  // 'page-dpi' -> {url, wait}
    function picture(n, r) {
      const id = n + '-' + r;
      let p = pics.get(id);
      if (!p) {
        p = { n, r, url: null };
        p.wait = post('page', { n, r }).then((b) => (p.url = URL.createObjectURL(b)));
        p.wait.catch(() => pics.delete(id));
        pics.set(id, p);
      }
      return p;
    }
    function layPages() {
      view.textContent = ''; BOX.length = 0;
      PAGES.forEach((p, n) => {
        const box = el('section', 'ref-page');
        box.dataset.n = n;
        box.setAttribute('aria-label', 'Page ' + NAMES[n]);
        box.style.setProperty('--w', p.w); box.style.setProperty('--h', p.h);
        box.append(el('img', 'ref-img'), el('div', 'ref-links'), el('div', 'ref-marks'), el('div', 'ref-sel'), el('div', 'ref-text'), el('div', 'ref-badges'));
        box.firstChild.alt = '';
        view.append(box); BOX.push(box);
      });
      if (!PAGES.length) view.append(el('p', 'ref-none', 'The PDF is not where it was, and its pages were not kept. The notes and the review are in the panel.'));
    }
    const part = (n, name) => BOX[n].querySelector('.ref-' + name);
    const put = (e, x0, y0, x1, y1) => { for (const [k, v] of [['--x', x0], ['--y', y0], ['--dx', x1 - x0], ['--dy', y1 - y0]]) e.style.setProperty(k, v.toFixed(1)); return e; };
    // the text of a page for a screen reader, its links, and its marks
    function furnish(n) {
      const box = BOX[n];
      if (box.dataset.full) return;
      box.dataset.full = '1';
      const text = part(n, 'text');
      for (const l of LINES.filter((x) => x.p === n)) text.append(put(el('div', '', words(l.a, l.b)), l.x0, l.y0, l.x1, l.y1));
      PAGES[n].links.forEach((k) => part(n, 'links').append(put(el('div', 'ref-link'), k[0], k[1], k[2], k[3])));
      paintMarks(n);
    }
    function seen() {
      const top = view.scrollTop, end = top + view.clientHeight;
      let a = 0;
      while (a < BOX.length - 1 && BOX[a].offsetTop + BOX[a].offsetHeight < top) a++;
      let b = a;
      while (b < BOX.length - 1 && BOX[b + 1].offsetTop < end) b++;
      return [a, b];
    }
    // the page that fills most of the window
    function current() {
      const [a, b] = seen(), mid = view.scrollTop + view.clientHeight / 2;
      for (let n = a; n <= b; n++) if (BOX[n].offsetTop + BOX[n].offsetHeight + 6 >= mid) return n;
      return b;
    }
    function draw() {
      if (!BOX.length) return;
      const [a, b] = seen(), r = dpi();
      const wanted = [];
      for (let n = a; n <= b; n++) wanted.push(n);
      wanted.push(b + 1, a - 1, b + 2);
      for (const n of wanted) {
        if (!BOX[n]) continue;
        furnish(n);
        const img = part(n, 'img');
        if (img.dataset.r === String(r)) continue;
        img.dataset.r = r;
        const p = picture(n, r);
        p.wait.then((url) => { if (img.dataset.r === String(r) && pics.get(n + '-' + r) === p) { img.src = url; BOX[n].classList.remove('failed'); } },
          (e) => { if (img.dataset.r === String(r)) { delete img.dataset.r; if (!img.getAttribute('src')) { BOX[n].classList.add('failed'); BOX[n].dataset.why = e.message; } } });
      }
      // pages far away give their memory back
      for (const [id, p] of pics) {
        if (!p.url || (p.n >= a - 6 && p.n <= b + 6 && p.r === r)) continue;
        const img = part(p.n, 'img');
        if (img.getAttribute('src') === p.url) {
          if (p.n >= a - 1 && p.n <= b + 2) continue;      // shown until the sharper one is there
          img.removeAttribute('src'); delete img.dataset.r;
        }
        URL.revokeObjectURL(p.url); pics.delete(id);
      }
      const now = current();
      if (document.activeElement !== pageField) pageField.value = NAMES[now];
      markOutline();
    }
    let ticking = false;
    view.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { ticking = false; draw(); keepPlace(); });
    }, { passive: true });
    const keepPlace = () => { clearTimeout(keepPlace.t); keepPlace.t = setTimeout(() => { if (BOX.length) { const n = current(); local('at-' + REF.key, n + ' ' + ((view.scrollTop - BOX[n].offsetTop) / S).toFixed(0)); } }, 400); };

    // zoom: what is in the middle of the window (or under the mouse) stays
    function scale(s, at = null) {
      view.classList.toggle('fit', FIT);
      s = Math.min(6, Math.max(0.3, s));
      const y = at ? at.y : view.clientHeight / 2, x = at ? at.x : view.clientWidth / 2;
      const n = BOX.length ? current() : 0, box = BOX[n];
      const py = box ? (view.scrollTop + y - box.offsetTop) / S : 0, px = box ? (view.scrollLeft + x - box.offsetLeft) / S : 0;
      S = s;
      view.style.setProperty('--s', S);
      if (box) { view.scrollTop = box.offsetTop + py * S - y; view.scrollLeft = box.offsetLeft + px * S - x; }
      zoomShow.textContent = Math.round(S * 75) + '%';
      for (let k = 0; k < BOX.length; k++) if (BOX[k].dataset.full) paintMarks(k);      // where the signs stand
      draw();
    }
    // the page as wide as the window; in a narrow one the text is, and the
    // margins of the paper are out of sight
    let INK = [0, 612];
    function inked() {
      const w = Math.max(1, ...PAGES.map((p) => p.w)), x0 = LINES.filter((l) => l.b > l.a + 3).map((l) => l.x0).sort((a, b) => a - b), x1 = LINES.filter((l) => l.b > l.a + 3).map((l) => l.x1).sort((a, b) => a - b);
      INK = x0.length ? [Math.max(0, x0[Math.floor(x0.length * 0.01)] - (REF.doc.printed ? 42 : 14)), Math.min(w, x1[Math.floor(x1.length * 0.99)] + 4)] : [0, w];
      view.style.setProperty('--ink', INK[1]);
    }
    function fitting() {
      const wide = view.clientWidth, whole = (wide - 20) / Math.max(1, ...PAGES.map((p) => p.w));
      return Math.max(0.4, whole >= 1.5 ? Math.min(2.2, whole) : Math.min(1.5, (wide - 34) / (INK[1] - INK[0])));
    }
    function fit() {
      scale(fitting());
      if (view.scrollWidth > view.clientWidth) view.scrollLeft = INK[0] * S - (view.clientWidth - 34 - (INK[1] - INK[0]) * S) / 2;
    }
    function fitWidth() { FIT = true; local('zoom', 'fit'); fit(); }
    function zoom(by, at) { FIT = false; scale(by ? S * by : 4 / 3, at); local('zoom', S.toFixed(3)); }
    new ResizeObserver(() => requestAnimationFrame(() => { if (FIT && PAGES.length && Math.abs(fitting() - S) > 0.004) fit(); else draw(); })).observe(view);
    view.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = view.getBoundingClientRect();
      zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 300), { x: e.clientX - r.left, y: e.clientY - r.top });
    }, { passive: false });

    // go to a place of the PDF: page, points from its top
    function show(n, y, how = 'top') {
      const box = BOX[n];
      if (!box) return;
      const at = box.offsetTop + y * S, h = view.clientHeight;
      if (how === 'near' && at > view.scrollTop + 40 && at < view.scrollTop + h - 60) return;
      view.scrollTop = how === 'top' ? at - 24 : at - h * 0.35;
      draw();
    }
    const showWord = (g, how = 'near') => {
      const l = LINES[LINE[g]];
      show(l.p, l.y0, how);
      const x = BOX[l.p].offsetLeft + W[g][0] * S, wide = view.clientWidth;
      if (FIT && x > view.scrollLeft && x < view.scrollLeft + wide - 10) return;
      if (x < view.scrollLeft + 10 || x > view.scrollLeft + wide - 60) view.scrollLeft = x - wide / 3;
    };
    const TRAIL = { back: [], fwd: [] };
    const placeNow = () => { const n = current(); return [n, (view.scrollTop - BOX[n].offsetTop) / S + 24 / S, SEL && { ...SEL }]; };
    function trailShow() { $('#navback').disabled = !TRAIL.back.length; $('#navfwd').disabled = !TRAIL.fwd.length; }
    function jump(go) { TRAIL.back.push(placeNow()); TRAIL.back.splice(0, TRAIL.back.length - 100); TRAIL.fwd = []; go(); trailShow(); }
    function walk(from, to) {
      if (!from.length) { toast(from === TRAIL.back ? 'Nothing to go back to' : 'Nothing to go forward to'); return; }
      to.push(placeNow());
      const [n, y, sel] = from.pop();
      select(sel); show(n, y); trailShow();
    }
    function goPage(name) {
      const t = String(name).trim(), n = NAMES.includes(t) ? NAMES.indexOf(t) : /^\d+$/.test(t) && +t >= 1 && +t <= PAGES.length ? +t - 1 : -1;
      if (n < 0) { toast(`There is no page ${t}`, 'error'); return false; }
      jump(() => { const g = FIRST[n]; if (g < FIRST[n + 1]) select({ a: g, f: g, quiet: true }); show(n, 0); });
      return true;
    }

    // ---------------------------------------------------- cursor and selection

    let SEL = null, goal = null;     // {a, f}: the word it began at, the word it ends at
    const range = () => (SEL ? [Math.min(SEL.a, SEL.f), Math.max(SEL.a, SEL.f)] : null);
    // a run of words as boxes, one a line
    function boxes(a, b) {
      const out = [];
      for (let i = LINE[a]; i <= LINE[b]; i++) {
        const l = LINES[i], ws = W.slice(Math.max(a, l.a), Math.min(b, l.b) + 1);
        out.push([l.p, Math.min(...ws.map((w) => w[0])), Math.min(...ws.map((w) => w[1])), Math.max(...ws.map((w) => w[2])), Math.max(...ws.map((w) => w[3]))]);
      }
      return out;
    }
    let selPages = [];
    function select(s) {
      SEL = s && s.a < W.length && s.f < W.length ? s : null;
      for (const n of selPages) part(n, 'sel').textContent = '';
      selPages = [];
      pop.remove();
      if (!SEL) return;
      const [a, b] = range(), one = a === b && !SEL.word;
      for (const [n, ...r] of boxes(a, b)) {
        part(n, 'sel').append(put(el('div', one ? 'ref-cursor' : 'ref-chosen'), ...r));
        if (!selPages.includes(n)) selPages.push(n);
      }
    }
    const chosen = () => SEL && (SEL.a !== SEL.f || SEL.word);
    // the word nearest to a point of a page; null when it is far from any
    function wordNear(n, x, y, far = 60) {
      let best = null, score = Infinity;
      for (let i = LINE[FIRST[n]]; i !== undefined && i < LINES.length && LINES[i].p === n; i++) {
        const l = LINES[i], dx = Math.max(l.x0 - x, 0, x - l.x1), dy = Math.max(l.y0 - y, 0, y - l.y1);
        const s = dx + 4 * dy;
        if (s < score && Math.hypot(dx, dy) < far) { score = s; best = l; }
      }
      if (!best) return null;
      let g = best.a, near = Infinity;
      for (let k = best.a; k <= best.b; k++) { const d = Math.max(W[k][0] - x, 0, x - W[k][2]); if (d < near) { near = d; g = k; } }
      return g;
    }
    // the place in the PDF under the mouse: [page, x, y]
    function point(e) {
      const r = view.getBoundingClientRect(), y = e.clientY - r.top + view.scrollTop, x = e.clientX - r.left + view.scrollLeft;
      if (!BOX.length) return null;
      let n = 0;
      while (n < BOX.length - 1 && BOX[n].offsetTop + BOX[n].offsetHeight + 6 < y) n++;
      return [n, (x - BOX[n].offsetLeft) / S, (y - BOX[n].offsetTop) / S];
    }
    const linkAt = (n, x, y) => PAGES[n] && PAGES[n].links.find((k) => x >= k[0] - 1 && x <= k[2] + 1 && y >= k[1] - 1 && y <= k[3] + 1);
    const noteAt = (g) => {
      const on = REV.notes.filter((m) => m.at && m.at.a !== undefined && m.at.a <= g && g <= m.at.b);
      return on.sort((p, q) => (p.at.b - p.at.a) - (q.at.b - q.at.a))[0];      // the innermost
    };
    let drag = null;
    view.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const r = view.getBoundingClientRect();
      if (e.clientX - r.left > view.clientWidth || e.clientY - r.top > view.clientHeight) return;   // the scroll bar
      e.preventDefault();
      view.focus({ preventScroll: true });
      hidePeek();
      const p = point(e);
      if (!p) return;
      const g = wordNear(...p);
      goal = null;
      if (g === null) { select(null); return; }
      if (e.shiftKey && SEL) { select({ a: SEL.a, f: g, word: true }); offer(); return; }
      if (e.detail === 2) { select({ a: g, f: g, word: true }); offer(); return; }
      if (e.detail >= 3) { const b = blockOf(g); select({ a: b.a, f: b.b, word: true }); offer(); return; }
      drag = { g, x: e.clientX, y: e.clientY, p, moved: false };
      select({ a: g, f: g });
    });
    addEventListener('mousemove', (e) => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
      drag.moved = true;
      const p = point(e), g = p && wordNear(...p, 1e9);
      if (g !== null && g !== undefined && (g !== SEL.f || !SEL.word)) select({ a: drag.g, f: g, word: true });
      const r = view.getBoundingClientRect();
      if (e.clientY > r.bottom - 24) view.scrollTop += 24; else if (e.clientY < r.top + 24) view.scrollTop -= 24;
    });
    addEventListener('mouseup', () => {
      const d = drag;
      drag = null;
      if (!d) return;
      if (d.moved) { offer(); return; }
      const link = linkAt(...d.p);
      if (link) { follow(link); return; }
      const m = noteAt(d.g);
      if (m) openNote(m.id, false);
    });
    // the buttons that come up at a text chosen with the mouse
    const pop = el('div', '');
    pop.id = 'ref-pop';
    function offer() {
      if (!chosen()) return;
      const [a, b] = range(), l = LINES[LINE[b]];
      pop.textContent = '';
      KINDS.forEach(([id, name, sign]) => { const x = button('', () => write(id), withKey(name, 'ref-' + id)); x.dataset.kind = id; x.append(el('i', 'ref-sign k-' + id, sign), ' ' + name); pop.append(x); });
      pop.append(button('Copy', () => { copyText(words(a, b)); }, 'Copy the text (Ctrl+C)'));
      put(pop, Math.max(0, Math.min(W[b][0] - 40, PAGES[l.p].w - 330 / S)), l.y1 + 4 / S, 0, 0);
      BOX[l.p].append(pop);
    }
    const copyText = (t) => navigator.clipboard.writeText(t).then(() => toast('Copied', 'ok'), () => toast('The clipboard is not available', 'error'));
    document.addEventListener('copy', (e) => {
      if (!chosen() || (document.activeElement && document.activeElement !== view && document.activeElement !== document.body)) return;
      e.clipboardData.setData('text/plain', words(...range()));
      e.preventDefault();
      toast('Copied', 'ok');
    });

    // the cursor, a word at a time; the first press puts it in sight
    function cursor() {
      if (SEL) { const l = LINES[LINE[SEL.f]], y = BOX[l.p].offsetTop + l.y0 * S; if (y > view.scrollTop - 10 && y < view.scrollTop + view.clientHeight) return SEL.f; }
      const [n0, n1] = seen();
      for (let n = n0; n <= n1; n++) {
        const top = (view.scrollTop - BOX[n].offsetTop) / S;
        const l = LINES.find((x) => x.p === n && x.y0 >= top);
        if (l) return l.a;
      }
      return null;
    }
    function moveTo(g, extend) {
      if (g === null || g === undefined) return;
      g = Math.max(0, Math.min(W.length - 1, g));
      select(extend && SEL ? { a: SEL.a, f: g, word: true } : { a: g, f: g });
      showWord(g);
    }
    function move(dir, extend) {
      if (!W.length) return;
      const seenAt = SEL && cursor() === SEL.f ? SEL.f : null;
      if (seenAt === null) { select(null); moveTo(cursor(), false); return; }
      const g = seenAt, i = LINE[g], l = LINES[i];
      if (dir === 'left' || dir === 'right') { goal = null; moveTo(g + (dir === 'left' ? -1 : 1), extend); return; }
      if (dir === 'home' || dir === 'end') { goal = null; moveTo(dir === 'home' ? l.a : l.b, extend); return; }
      if (goal === null) goal = (W[g][0] + W[g][2]) / 2;
      const down = dir === 'down', mid = (l.y0 + l.y1) / 2;
      let best = null, score = Infinity;
      for (const m of LINES.slice(Math.max(0, LINE[FIRST[l.p]]), LINE[FIRST[l.p + 1] - 1] + 1)) {
        const dy = ((m.y0 + m.y1) / 2 - mid) * (down ? 1 : -1), dx = Math.max(m.x0 - goal, 0, goal - m.x1);
        if (dy < 4 || dx > 150 || (l.x1 - l.x0 > 60 && m.x0 >= l.x1) || (l.x1 - l.x0 > 60 && m.x1 <= l.x0)) continue;
        if (dy + 0.5 * dx < score) { score = dy + 0.5 * dx; best = m; }
      }
      if (!best) best = LINES[i + (down ? 1 : -1)];
      // the end of a column: on in reading order, never back up the page
      if (best && best.p === l.p && LINES.indexOf(best) < i === down) best = LINES[i + (down ? 1 : -1)];
      if (!best) return;
      let to = best.a, near = Infinity;
      for (let k = best.a; k <= best.b; k++) { const d = Math.max(W[k][0] - goal, 0, goal - W[k][2]); if (d < near) { near = d; to = k; } }
      moveTo(to, extend);
    }
    // the sentence at the cursor; when it is chosen already, the paragraph
    const ENDS = /[.!?][)\]”"’]*$/, SHORT = /^(?:e\.g|i\.e|cf|resp|w\.l\.o\.g|vs|al|Fig|Sec|Thm|Def|Eq|Lem|Prop|Cor|[A-Z])\.$/;
    function sentence(g) {
      const b = blockOf(g);
      let a = g, z = g;
      const stop = (k) => ENDS.test(W[k][4]) && !SHORT.test(W[k][4].replace(/^[([]/, '')) && (k === b.b || !/^\p{Ll}/u.test(W[k + 1][4]));
      while (a > b.a && !stop(a - 1)) a--;
      while (z < b.b && !stop(z)) z++;
      return [a, z];
    }
    function grow() {
      const g = SEL ? SEL.f : cursor();
      if (g === null) return;
      const [a, z] = sentence(g), now = range(), b = blockOf(g);
      if (chosen() && now[0] <= a && now[1] >= z) select({ a: b.a, f: b.b, word: true }); else select({ a, f: z, word: true });
      showWord(range()[0]);
    }

    // ------------------------------------------------------ links, a look ahead

    const targetWord = (n, y) => { const l = LINES.find((x) => x.p === n && x.y1 > y + 1); return l ? l.a : null; };
    async function follow(link) {
      hidePeek();
      if (link.length === 5) {
        const { choice } = await ask({ title: 'Open this address in the browser?', text: link[4] + '\n\nIts site can see that someone opened it, which may tell the authors that the paper is being read.', buttons: ['Open it', 'Cancel'] });
        if (choice === 'Open it') window.open(link[4], '_blank', 'noopener,noreferrer');
        view.focus({ preventScroll: true });
        return;
      }
      jump(() => { const g = targetWord(link[4], link[5]); if (g !== null) select({ a: g, f: g }); show(link[4], link[5]); });
    }
    const peek = el('div', '');
    peek.id = 'ref-peek'; peek.hidden = true;
    document.body.append(peek);
    let peekAt = null, peekTimer = 0;
    function hidePeek() { clearTimeout(peekTimer); peekAt = null; peek.hidden = true; peek.textContent = ''; }
    // the lines a link leads to, beside it
    async function look(n, link) {
      if (peekAt === link) return;
      hidePeek();
      peekAt = link;
      const box = BOX[n].getBoundingClientRect(), wide = Math.min(560, innerWidth - 24);
      if (link.length === 5) { peek.append(el('div', 'ref-url', link[4])); peek.style.width = ''; }
      else {
        const [to, y] = link.slice(4), p = PAGES[to], k = wide / p.w, img = el('img');
        img.alt = words(...[targetWord(to, y) ?? 0].flatMap((g) => [g, Math.min(W.length - 1, g + 30)]));
        let url;
        try { url = await picture(to, dpi()).wait; } catch (e) { return; }
        if (peekAt !== link) return;
        img.src = url;
        img.style.width = wide + 'px'; img.style.marginTop = -Math.max(0, (y - 4) * k) + 'px';
        peek.style.width = wide + 'px';
        peek.append(el('div', 'ref-peekpage', 'p. ' + NAMES[to]), div('ref-crop', img));
      }
      peek.hidden = false;
      const x = Math.min(innerWidth - peek.offsetWidth - 12, Math.max(12, box.left + link[0] * S - 60)), under = box.top + link[3] * S + 8;
      peek.style.left = x + 'px';
      peek.style.top = (under + peek.offsetHeight < innerHeight - 8 ? under : Math.max(8, box.top + link[1] * S - peek.offsetHeight - 8)) + 'px';
    }
    view.addEventListener('mousemove', (e) => {
      if (drag) return;
      const p = point(e), link = p && linkAt(...p);
      view.classList.toggle('on-link', !!link);
      if (link === peekAt) return;
      clearTimeout(peekTimer);
      if (link) peekTimer = setTimeout(() => look(p[0], link), 300); else if (peekAt && !peek.dataset.key) hidePeek();
    });
    view.addEventListener('mouseleave', () => { if (!peek.dataset.key) hidePeek(); });
    view.addEventListener('scroll', () => { if (peekAt && !peek.dataset.key) hidePeek(); }, { passive: true });
    const linkOfWord = (g) => { const p = pageOf(g), w = W[g]; return [p, PAGES[p].links.find((k) => Math.min(k[2], w[2]) - Math.max(k[0], w[0]) > 1 && Math.min(k[3], w[3]) - Math.max(k[1], w[1]) > 2)]; };
    function stepLink(d) {
      const at = cursor();
      if (at === null) return;
      const from = SEL ? SEL.f : at, own = linkOfWord(from)[1];
      for (let g = from + (SEL ? d : 0); g >= 0 && g < W.length; g += d) {
        const [p, link] = linkOfWord(g);
        if (!link || link === own) continue;
        // backwards: the first word of the link
        while (d < 0 && g > 0 && linkOfWord(g - 1)[1] === link) g--;
        moveTo(g, false);
        requestAnimationFrame(() => { hidePeek(); peek.dataset.key = '1'; look(p, link); });
        return;
      }
      toast(d > 0 ? 'No link after this' : 'No link before this');
    }

    // --------------------------------------------------------------- outline

    let OUT = [];
    function outline() {
      const d = REF.doc.outline;
      if (d.length) return d.map(([depth, title, page, y]) => ({ depth, title, page, y }));
      // none in the file: lines that read as numbered headings, set larger or alone
      const sizes = LINES.map((l) => l.y1 - l.y0).sort((a, b) => a - b), usual = sizes[sizes.length >> 1] || 10;
      return LINES.filter((l) => l.b > l.a && l.b - l.a < 14 && l.y1 - l.y0 > usual * 1.02 && /^(?:[A-Z]|\d{1,2})(?:\.\d{1,2}){0,2}\.? \p{Lu}/u.test(words(l.a, l.b)) && !/[.,;]$/.test(words(l.a, l.b)))
        .map((l) => ({ depth: (words(l.a, l.a).match(/\.\d/g) || []).length, title: words(l.a, l.b), page: l.p, y: l.y0 }));
    }
    function drawOutline() {
      side.textContent = '';
      OUT = outline();
      if (!OUT.length) side.append(el('p', 'small', 'This PDF has no outline, and no numbered headings were found.'));
      for (const o of OUT) {
        const b = button('', () => { jump(() => { const g = targetWord(o.page, o.y); if (g !== null) select({ a: g, f: g }); show(o.page, o.y); }); view.focus({ preventScroll: true }); });
        b.style.paddingLeft = 0.6 + o.depth * 0.9 + 'em';
        b.append(el('span', '', o.title), el('span', 'ref-no', NAMES[o.page]));
        o.b = b;
        side.append(b);
      }
      markOutline();
    }
    function markOutline() {
      const n = current() || 0;
      let now = null;
      // the last heading that is above the middle of the window
      const line = view.scrollTop + view.clientHeight * 0.4;
      for (const o of OUT) if (o.page <= n && BOX[o.page] && BOX[o.page].offsetTop + o.y * S <= line) now = o;
      now = now || OUT.find((o) => o.page === n) || null;
      if (now && now.b.getAttribute('aria-current') === 'true') return;
      for (const o of OUT) o.b.removeAttribute('aria-current');
      if (now) { now.b.setAttribute('aria-current', 'true'); if (!side.hidden && !side.contains(document.activeElement)) now.b.scrollIntoView({ block: 'nearest' }); }
    }
    side.addEventListener('keydown', (e) => {
      const all = [...side.querySelectorAll('button')], i = all.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = all[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) n.focus(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggleOutline(false); }
    });
    function toggleOutline(on = side.hidden) {
      side.hidden = !on;
      document.body.classList.toggle('ref-side', on);
      outBtn.setAttribute('aria-pressed', String(on));
      local('outline', on ? '1' : '');
      if (on) { markOutline(); const b = side.querySelector('[aria-current]') || side.querySelector('button'); if (b && REF.ready) b.focus(); } else view.focus({ preventScroll: true });
    }

    // ---------------------------------------------------------------- search

    const FOUND = { list: [], at: -1, q: '' };
    function search(q) {
      q = q.toLowerCase().replace(/\s+/g, ' ').trim();
      FOUND.q = q; FOUND.list = []; FOUND.at = -1;
      if (q) for (let i = LOW.indexOf(q); i >= 0 && FOUND.list.length < 5000; i = LOW.indexOf(q, i + q.length)) FOUND.list.push([wordAt(i), wordAt(i + q.length - 1)]);
      for (let n = 0; n < BOX.length; n++) if (BOX[n].dataset.full) paintMarks(n);
      foundShow.textContent = !q ? '' : FOUND.list.length ? `${FOUND.list.length} found` : 'Not found';
      foundShow.classList.toggle('none', !!q && !FOUND.list.length);
    }
    function nextFound(d) {
      const n = FOUND.list.length;
      if (!n) { if (FOUND.q) toast('Not found'); else openSearch(); return; }
      if (FOUND.at < 0) {
        const from = SEL ? SEL.f : (cursor() ?? 0);
        FOUND.at = FOUND.list.findIndex(([a]) => a >= from);
        if (FOUND.at < 0) FOUND.at = 0;
        if (d < 0) FOUND.at = (FOUND.at + n - 1) % n;
      } else FOUND.at = (FOUND.at + d + n) % n;
      const [a, b] = FOUND.list[FOUND.at];
      select({ a, f: b, word: true });
      showWord(a);
      foundShow.textContent = `${FOUND.at + 1} of ${n}`;
    }
    function openSearch() { findField.focus(); findField.select(); }

    // --------------------------------------------------------------- the bar

    const pageField = el('input'), findField = el('input'), foundShow = el('span', 'ref-found'), zoomShow = button('', fitWidth, 'Fit the page to the width'), state = el('span', '');
    pageField.id = 'ref-page'; pageField.setAttribute('aria-label', 'Page'); pageField.size = 3; pageField.autocomplete = 'off';
    findField.id = 'ref-find'; findField.placeholder = 'Search'; findField.setAttribute('aria-label', 'Search in the PDF'); findField.spellcheck = false; findField.autocomplete = 'off';
    state.id = 'ref-state'; state.setAttribute('aria-live', 'polite'); foundShow.setAttribute('aria-live', 'polite');
    pageField.onfocus = () => pageField.select();
    pageField.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if (goPage(pageField.value)) view.focus({ preventScroll: true }); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pageField.value = NAMES[current()]; view.focus({ preventScroll: true }); }
    };
    let findTimer = 0;
    findField.oninput = () => { clearTimeout(findTimer); findTimer = setTimeout(() => search(findField.value), 150); };
    findField.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); clearTimeout(findTimer); const q = findField.value.toLowerCase().replace(/\s+/g, ' ').trim(); if (q !== FOUND.q) search(q); nextFound(e.shiftKey ? -1 : 1); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); findField.value = ''; search(''); view.focus({ preventScroll: true }); }
    };
    const outBtn = button('Outline', () => toggleOutline(), withKey('Outline of the paper', 'ref-outline'));
    outBtn.id = 'ref-outbtn'; outBtn.setAttribute('aria-pressed', 'false');
    const group = (...x) => { const s = el('span', 'group'); s.append(...x); return s; };
    const of = el('span', 'ref-of'), noteBtns = group();
    noteBtns.id = 'ref-kinds';
    for (const [id, name, sign] of KINDS) { const b = button('', () => write(id), withKey(`${name}: a note on the text chosen`, 'ref-' + id)); b.dataset.kind = id; b.append(el('i', 'ref-sign k-' + id, sign), el('span', 'ref-word', name)); noteBtns.append(b); }
    const panelBtn = (id, label, act) => { const b = button(label, () => togglePanel(id), withKey(label + ' panel', act)); b.id = 'refbtn-' + id; return b; };
    bar.append(outBtn, group($('#navback'), $('#navfwd')), group(pageField, of), group(button('−', () => zoom(1 / 1.15), withKey('Smaller', 'textsmaller')), zoomShow, button('+', () => zoom(1.15), withKey('Larger', 'textbigger'))),
      group(findField, foundShow), noteBtns, el('span', 'spacer'), state, panelBtn('ref-notes', 'Notes', 'ref-notes-key'), panelBtn('ref-review', 'Review', 'ref-review-key'));

    // a button of the bar leaves the keys with the PDF
    bar.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });

    // ------------------------------------------------------------ the review

    const fresh = () => ({ v: 1, notes: [], gone: {}, no: [], opts: { format: 'md', quotes: true, kinds: false },
      sections: [...SECTIONS.map(([id, title]) => ({ id, title, items: [] })), { id: 'pc', title: 'Comments for the committee', items: [], pc: true }] });
    const newId = () => [...crypto.getRandomValues(new Uint8Array(5))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const now = () => Date.now();
    // a review as it was read, in the form this file expects
    function clean(r) {
      const out = fresh(), str = (v) => (typeof v === 'string' ? v : '');
      if (!r || !Array.isArray(r.notes) || !Array.isArray(r.sections)) return out;
      out.gone = r.gone && typeof r.gone === 'object' ? r.gone : {};
      out.no = Array.isArray(r.no) ? r.no : [];
      out.opts = { ...out.opts, ...(r.opts || {}) };
      const ids = new Set();
      for (const m of r.notes) {
        if (!m || !str(m.id) || ids.has(m.id)) continue;
        ids.add(m.id);
        const at = m.at && Number.isInteger(m.at.page) ? m.at : null;
        out.notes.push({ ...m, t: +m.t || 0, kind: kindOf(m.kind)[0], sev: SEVS.some(([s]) => s === m.sev) ? m.sev : 'moderate', text: str(m.text), at: at && at.a !== undefined && !(at.b < W.length && at.a <= at.b) && W.length ? null : at });
      }
      const placed = new Set();
      out.sections = r.sections.filter((s) => s && str(s.id)).map((s) => ({ id: s.id, title: str(s.title), ...(s.pc ? { pc: true } : {}),
        items: (Array.isArray(s.items) ? s.items : []).filter((x) => x && (str(x.id) || (ids.has(x.note) && !placed.has(x.note) && placed.add(x.note)))).map((x) => (x.note ? { note: x.note } : { id: x.id, t: +x.t || 0, text: str(x.text) })) }));
      if (r.draft && typeof r.draft === 'object') out.draft = r.draft;
      return out;
    }
    const note = (id) => REV.notes.find((m) => m.id === id);
    const sectionOf = (id) => REV.sections.find((s) => s.items.some((x) => x.note === id));
    const usual = (m) => ({ question: 'questions', typo: 'minor', praise: 'strengths' }[m.kind] || (m.sev === 'minor' ? 'minor' : 'weaknesses'));
    // into a section, among its notes by their place in the paper
    function file(m, to = m.sec !== undefined ? m.sec : usual(m)) {
      for (const s of REV.sections) s.items = s.items.filter((x) => x.note !== m.id);
      const s = REV.sections.find((x) => x.id === to) || (to && m.sec === undefined ? REV.sections.find((x) => !x.pc) : null);
      if (!s) return;
      let i = -1, firstNote = -1;
      s.items.forEach((x, k) => { const o = x.note && note(x.note); if (!o) return; if (firstNote < 0) firstNote = k; if (order(o.at) <= order(m.at)) i = k; });
      s.items.splice(i >= 0 ? i + 1 : firstNote >= 0 ? firstNote : s.items.length, 0, { note: m.id });
    }

    // every change goes through change(): undo, saving, drawing
    const UNDO = [], REDO = [];
    const frozen = () => JSON.stringify({ ...REV, draft: undefined });
    function change(fn, { typed = null, redraw = true } = {}) {
      const before = frozen();
      fn();
      if (frozen() !== before && !(typed && change.typed === typed)) { UNDO.push(before); if (UNDO.length > 200) UNDO.shift(); REDO.length = 0; }
      change.typed = typed;
      dirty();
      if (redraw) drawAll();
    }
    function step(from, to, word) {
      if (!from.length) { toast('Nothing to ' + word); return; }
      to.push(frozen());
      const draft = REV.draft, old = REV;
      REV = JSON.parse(from.pop());
      if (draft) REV.draft = draft;
      // what comes back is newer than its deletion, and the other way round
      for (const m of REV.notes) { const o = old.notes.find((x) => x.id === m.id); if (!o || JSON.stringify(o) !== JSON.stringify(m)) m.t = now(); delete REV.gone[m.id]; }
      for (const m of old.notes) if (!note(m.id)) REV.gone[m.id] = now();
      const texts = (r) => r.sections.flatMap((s) => s.items.filter((x) => x.id));
      for (const x of texts(REV)) { x.t = now(); delete REV.gone[x.id]; }
      for (const x of texts(old)) if (!texts(REV).some((y) => y.id === x.id)) REV.gone[x.id] = now();
      change.typed = null;
      dirty(); drawAll();
    }
    let unsaved = false, saving = null, saveTimer = 0;
    function dirty() { unsaved = true; state.textContent = ''; clearTimeout(saveTimer); saveTimer = setTimeout(() => flush(), 500); }
    // what another window wrote meanwhile, joined with what is here
    function join(theirs) {
      theirs = clean(theirs);
      REV.gone = { ...theirs.gone, ...REV.gone };
      const alive = (x) => !(REV.gone[x.id] >= x.t);
      for (const m of theirs.notes) { const o = note(m.id); if (!o) { if (alive(m)) { REV.notes.push(m); m.fromOther = true; } } else if (m.t > o.t) Object.assign(o, m); }
      REV.notes = REV.notes.filter(alive);
      for (const s of theirs.sections) {
        let own = REV.sections.find((x) => x.id === s.id);
        if (!own) { own = { ...s, items: [] }; REV.sections.push(own); }
        for (const x of s.items) {
          if (x.note) { const m = note(x.note); if (m && m.fromOther) file(m, s.id); continue; }
          const o = REV.sections.flatMap((y) => y.items).find((y) => y.id === x.id);
          if (o) { if (x.t > o.t) Object.assign(o, x); } else if (alive(x) && x.text.trim()) own.items.push(x);
        }
        own.items = own.items.filter((x) => (x.note ? note(x.note) : alive(x)));
      }
      for (const m of REV.notes) delete m.fromOther;
    }
    flush = async () => {
      clearTimeout(saveTimer);
      if (saving) await saving;
      if (!unsaved || REF.gone) return true;
      unsaved = false;
      saving = (async () => {
        try {
          state.textContent = 'Saving…';
          for (let k = 0; k < 3; k++) {
            try { rev = (await post('save', { rev, review: REV })).rev; break; } catch (e) {
              if (e.status !== 409 || !e.data.review || k === 2) throw e;
              join(e.data.review); rev = e.data.rev;
              drawAll();
            }
          }
          state.textContent = unsaved ? '' : 'Saved'; state.classList.remove('bad');
          return true;
        } catch (e) {
          unsaved = true;
          state.textContent = 'Not saved: ' + e.message; state.classList.add('bad');
          clearTimeout(saveTimer); saveTimer = setTimeout(() => flush(), 4000);
          return false;
        } finally { saving = null; }
      })();
      return saving;
    };
    addEventListener('beforeunload', (e) => { if (unsaved && !REF.gone) { flush(); e.preventDefault(); } });

    // ------------------------------------------------------------- the marks

    let openId = null;      // the note chosen
    function paintMarks(n) {
      const marks = part(n, 'marks'), badges = part(n, 'badges');
      marks.textContent = ''; badges.textContent = '';
      FOUND.list.forEach(([a, b]) => { if (a < FIRST[n + 1] && b >= FIRST[n]) for (const [p, ...r] of boxes(a, b)) if (p === n) marks.append(put(el('div', 'ref-hit'), ...r)); });
      if (!REV) return;
      const at = [];
      for (const m of [...REV.notes].sort((x, y) => order(x.at) - order(y.at))) {
        if (!m.at) continue;
        const cls = `k-${m.kind} s-${m.sev}` + (m.id === openId ? ' now' : '');
        if (m.at.a !== undefined && m.at.a < FIRST[n + 1] && m.at.b >= FIRST[n]) for (const [p, ...r] of boxes(m.at.a, m.at.b)) if (p === n) marks.append(put(el('div', 'ref-mark ' + cls), ...r));
        if (m.at.page !== n) continue;
        let y = m.at.a !== undefined ? LINES[LINE[m.at.a]].y0 : 14;
        while (at.some((v) => Math.abs(v - y) * S < 21)) y += 21 / S;      // a sign is 20 px high
        at.push(y);
        const b = button(kindOf(m.kind)[2], () => openNote(m.id, false), `${kindOf(m.kind)[1]}, ${where(m.at)}: ${cut(m.text, 300)}`, 'ref-badge ' + cls);
        b.tabIndex = -1; b.dataset.id = m.id;
        b.style.setProperty('--y', y);
        badges.append(b);
      }
      if (REV.draft && REV.draft.at && REV.draft.at.a !== undefined) for (const [p, ...r] of boxes(REV.draft.at.a, REV.draft.at.b)) if (p === n) marks.append(put(el('div', 'ref-mark draft k-' + REV.draft.kind), ...r));
    }
    function drawAll() {
      for (let n = 0; n < BOX.length; n++) if (BOX[n].dataset.full) paintMarks(n);
      setPanelBadge('ref-notes', REV.notes.length);
      $('#refbtn-ref-notes').textContent = 'Notes' + (REV.notes.length ? ` (${REV.notes.length})` : '');
      if (PANELS.shown === 'ref-notes') drawNotes();
      if (PANELS.shown === 'ref-review') drawReview();
    }

    // -------------------------------------------------------- writing a note

    const LAST = { kind: 'question' };
    // the kind keys and buttons: a note on what is chosen, else on the sentence
    // at the cursor, else on the page
    function write(kind = LAST.kind) {
      if (REV.draft) {
        // one is being written: the key or button says its kind.  On another
        // text it would seem to start a second note: said instead
        const [a, b] = chosen() ? range() : [], held = REV.draft.at;
        if (REV.draft.text.trim() && a !== undefined && !(held && held.a === a && held.b === b)) { toast('Finish the note you are writing first', 'error'); openPanel('ref-notes'); drawAll(); focusWriter(); return; }
        REV.draft.kind = kind; LAST.kind = kind; dirty();
        openPanel('ref-notes'); drawAll(); focusWriter();
        if (REV.draft.text.trim() || !chosen()) return;
        REV.draft.at = anchor(...range());
      } else {
        LAST.kind = kind;
        const g = SEL && cursor() === SEL.f ? SEL.f : null;
        const at = chosen() ? anchor(...range()) : g !== null && !SEL.quiet ? anchor(...sentence(g)) : { page: current() };
        REV.draft = { at, kind, sev: kind === 'typo' ? 'minor' : 'moderate', text: '' };
      }
      dirty();
      pop.remove();
      openPanel('ref-notes');
      drawAll(); focusWriter();
    }
    const focusWriter = () => { const t = $('#panel-ref-notes .ref-write textarea'); if (t) { t.focus({ preventScroll: true }); t.closest('.ref-write').scrollIntoView({ block: 'nearest' }); } };
    function edit(id) {
      const m = note(id);
      if (!m) return;
      if (REV.draft && REV.draft.text.trim() && REV.draft.id !== id) { toast('Finish the note you are writing first', 'error'); openPanel('ref-notes'); focusWriter(); return; }
      REV.draft = { id, at: m.at, kind: m.kind, sev: m.sev, text: m.text };
      dirty(); openPanel('ref-notes'); drawAll(); focusWriter();
    }
    function keep() {
      const d = REV.draft;
      if (!d) return;
      if (!d.text.trim() && d.kind !== 'typo' && d.kind !== 'praise') { toast('Write the note first', 'error'); focusWriter(); return; }
      let id = d.id;
      change(() => {
        delete REV.draft;
        const m = id && note(id);
        if (m) {
          const was = usual(m);
          Object.assign(m, { kind: d.kind, sev: d.sev, text: d.text.trim(), t: now() });
          if (m.sec === undefined && usual(m) !== was) file(m);
        } else {
          const n = { id: id = newId(), t: now(), kind: d.kind, sev: d.sev, text: d.text.trim(), at: d.at };
          REV.notes.push(n); file(n);
        }
        openId = id;
      });
      select(null);
      if (d.at && d.at.a !== undefined) { SEL = null; select({ a: d.at.b, f: d.at.b }); }
      view.focus({ preventScroll: true });
    }
    function drop() { delete REV.draft; dirty(); drawAll(); view.focus({ preventScroll: true }); }
    function remove(id) {
      const m = note(id);
      if (!m) return;
      // what is typed into Edit goes into the note first, so that Undo brings it back
      const d = REV.draft;
      if (d && d.id === id && d.text.trim() && d.text.trim() !== m.text) change(() => Object.assign(m, { kind: d.kind, sev: d.sev, text: d.text.trim(), t: now() }), { redraw: false });
      change(() => { REV.notes = REV.notes.filter((x) => x !== m); for (const s of REV.sections) s.items = s.items.filter((x) => x.note !== id); REV.gone[id] = now(); if (REV.draft && REV.draft.id === id) delete REV.draft; if (openId === id) openId = null; });
      toast(withKey('Note deleted: undo brings it back', 'undo'));
      view.focus({ preventScroll: true });
    }
    // choose a note: its mark in sight, its card in the panel
    function openNote(id, go = true, focus = false) {
      const m = note(id);
      if (!m) return;
      openId = id;
      if (go && m.at) { if (m.at.a !== undefined) { select({ a: m.at.a, f: m.at.a }); showWord(m.at.a); } else show(m.at.page, 0, 'near'); }
      if (PANELS.shown !== 'ref-review' && PANELS.shown !== 'ref-notes') openPanel('ref-notes');
      drawAll();
      const c = document.querySelector(`#panel-${PANELS.shown} [data-id="${id}"]`);
      if (c) { c.scrollIntoView({ block: 'nearest' }); if (focus) (c.querySelector('textarea') || c).focus({ preventScroll: true }); }
    }
    function stepNote(d) {
      const all = REV.notes.filter((m) => m.at).sort((x, y) => order(x.at) - order(y.at) || x.t - y.t);
      if (!all.length) { toast('No notes yet'); return; }
      const i = all.findIndex((m) => m.id === openId), at = SEL ? SEL.f : cursor() ?? 0;
      let k = i >= 0 ? i + d : d > 0 ? all.findIndex((m) => order(m.at) >= at) : all.findLastIndex((m) => order(m.at) < at);
      if (k < 0 || k >= all.length) k = d > 0 ? 0 : all.length - 1;
      jump(() => openNote(all[k].id));
    }

    // -------------------------------------------------------- the notes panel

    const radios = (name, list, value, set) => {
      const box = div('ref-radios');
      box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', name);
      for (const [id, label, sign] of list) {
        const l = el('label'), r = el('input');
        r.type = 'radio'; r.name = 'ref-' + name; r.value = id; r.dataset.k = name + ' ' + id; r.checked = id === value;
        r.onchange = () => set(id);
        l.append(r); if (sign) l.append(el('i', 'ref-sign k-' + id, sign)); l.append(label);
        box.append(l);
      }
      return box;
    };
    const grown = (ta) => { ta.style.height = 'auto'; ta.style.height = Math.max(26, ta.scrollHeight + 2) + 'px'; };
    // the panel drawn again keeps the focus, the cursor and the scroll
    function redraw(root, fill) {
      const a = document.activeElement, inside = root.contains(a), k = inside && a.dataset.k, sel = inside && a.tagName === 'TEXTAREA' ? [a.selectionStart, a.selectionEnd] : null, top = root.scrollTop;
      root.textContent = '';
      fill();
      for (const t of root.querySelectorAll('textarea')) grown(t);
      root.scrollTop = top;
      if (k) { const e = [...root.querySelectorAll('[data-k]')].find((x) => x.dataset.k === k); if (e) { e.focus({ preventScroll: true }); if (sel && e.setSelectionRange) e.setSelectionRange(...sel); return; } }
      if (inside) view.focus({ preventScroll: true });
    }
    let onlyKind = '';
    const notesRoot = () => $('#panel-ref-notes');
    function drawNotes() {
      const root = notesRoot();
      redraw(root, () => {
        const d = REV.draft;
        if (d) {
          const w = div('ref-write'), ta = el('textarea');
          ta.dataset.k = 'draft'; ta.value = d.text; ta.placeholder = d.kind === 'typo' ? 'The correction (may stay empty)' : 'Your note'; ta.setAttribute('aria-label', 'The note'); ta.spellcheck = true; ta.lang = 'en-GB';
          ta.oninput = () => { d.text = ta.value; grown(ta); dirty(); };
          w.append(div('ref-head', el('b', '', d.id ? 'Change the note' : 'New note'), el('span', 'ref-where', where(d.at))));
          if (d.at && d.at.quote) w.append(el('div', 'ref-quote', cut(d.at.quote, 220)));
          const set = (k) => (v) => { d[k] = v; if (k === 'kind') LAST.kind = v; dirty(); drawAll(); };
          w.append(radios('kind', KINDS, d.kind, set('kind')), ...(d.kind === 'praise' ? [] : [radios('severity', SEVS, d.sev, set('sev'))]), ta,
            div('ref-row', button(d.id ? 'Change' : 'Add', keep, 'Ctrl+Enter', 'primary'), button('Cancel', drop), el('span', 'small', 'Ctrl+Enter keeps it. Alt+K and Alt+S change the kind and the severity.')));
          w.addEventListener('keydown', (e) => {
            const turn = (list, v) => list[(list.findIndex(([x]) => x === v) + 1) % list.length][0];
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); keep(); }
            else if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); set('kind')(turn(KINDS, d.kind)); focusWriter(); }
            else if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); set('sev')(turn(SEVS, d.sev)); focusWriter(); }
            // Esc goes back to the PDF; what is written waits here
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (d.text.trim()) view.focus({ preventScroll: true }); else drop(); }
          });
          // a click on a circle or beside the field leaves the cursor in the note
          w.addEventListener('mousedown', (e) => { if (e.target !== ta) e.preventDefault(); });
          w.addEventListener('click', (e) => { if (e.target.type === 'radio' && e.detail) focusWriter(); });
          root.append(w);
        }
        const all = [...REV.notes].sort((x, y) => order(x.at) - order(y.at) || x.t - y.t), lost = all.filter((m) => !m.at), list = all.filter((m) => m.at && (!onlyKind || m.kind === onlyKind));
        if (all.length) {
          const f = el('select');
          f.dataset.k = 'only'; f.setAttribute('aria-label', 'Show');
          f.append(new Option('All kinds', ''));
          for (const [id, name] of KINDS) { const n = all.filter((m) => m.kind === id).length; if (n) f.append(new Option(`${name} (${n})`, id)); }
          f.value = onlyKind; if (f.value !== onlyKind) { onlyKind = ''; f.value = ''; }
          f.onchange = () => { onlyKind = f.value; drawNotes(); };
          root.append(div('ref-row', f));
        } else if (!d) {
          root.append(el('p', '', 'No notes yet. Choose a text with the mouse, or with Shift and the arrows, and press a key for the kind of note:'));
          const keys = div('ref-keys');
          for (const [id, name, sign] of KINDS) keys.append(div('ref-row', el('i', 'ref-sign k-' + id, sign), name, el('kbd', '', keyNow('ref-' + id))));
          root.append(keys, el('p', 'small', 'The notes are kept on this computer, outside the PDF.'));
        }
        if (lost.length) {
          root.append(el('h4', '', `Not found in this version (${lost.length})`), el('p', 'small', 'Choose the text they belong to and press Place here, or delete them. They stay in the review.'));
          for (const m of lost) root.append(noteCard(m));
          if (list.length) root.append(el('h4', '', 'On the page'));
        }
        for (const m of list) root.append(noteCard(m));
      });
    }
    function noteCard(m) {
      const c = div(`ref-card k-${m.kind}` + (m.id === openId ? ' now' : ''));
      c.dataset.id = m.id; c.dataset.k = 'card ' + m.id; c.tabIndex = 0;
      c.append(div('ref-head', el('i', 'ref-sign k-' + m.kind, kindOf(m.kind)[2]), el('b', '', kindOf(m.kind)[1]), el('span', 'ref-sev', m.kind === 'praise' ? '' : m.sev), el('span', 'ref-where', m.at ? where(m.at) : m.was ? 'was at ' + m.was : '')));
      if (m.check) c.append(div('ref-check', el('span', '', CHECKS[m.check] || ''), ...(m.at ? [button('It is right', () => change(() => { delete m.check; delete m.old; m.t = now(); }), 'The note is in the right place')] : [])));
      const quote = m.check && m.old ? m.old : m.at && m.at.quote;
      if (quote) c.append(el('div', 'ref-quote', cut(quote, 160)));
      if (m.text) c.append(el('div', 'ref-body', m.text));
      const s = el('select');
      s.dataset.k = 'sec ' + m.id; s.setAttribute('aria-label', 'Heading in the review'); s.title = 'Where the note stands in the review';
      for (const x of REV.sections) s.append(new Option(x.title || 'No title', x.id));
      s.append(new Option('Not in the review', ''));
      s.value = (sectionOf(m.id) || { id: '' }).id;
      s.onchange = () => change(() => { m.sec = s.value; m.t = now(); file(m); });
      const place = () => { if (!chosen()) { toast('Choose the text in the PDF first', 'error'); return; } change(() => { m.at = anchor(...range()); m.t = now(); delete m.check; delete m.old; delete m.was; }); };
      c.append(div('ref-row', s, button('Edit', () => edit(m.id), 'Enter'), ...(m.at && !m.check ? [] : [button('Place here', place, 'Put the note on the text chosen in the PDF')]), button('Delete', () => remove(m.id), 'Delete')));
      c.onclick = (e) => { if (!e.target.closest('button, select')) openNote(m.id); };
      return c;
    }
    function notesKeys(e) {
      const c = e.target.classList.contains('ref-card') ? e.target : null;
      if (!c || e.ctrlKey || e.altKey || e.metaKey) return;
      const all = [...notesRoot().querySelectorAll('.ref-card')], i = all.indexOf(c);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = all[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) { openNote(n.dataset.id, true, true); } }
      else if (e.key === 'Enter') { e.preventDefault(); edit(c.dataset.id); }
      else if (e.key === 'Delete') { e.preventDefault(); remove(c.dataset.id); }
    }

    // ------------------------------------------------------- the review panel

    let showing = false;
    const reviewRoot = () => $('#panel-ref-review');
    // The report, or one section of it.  The referee's own words go out as they
    // are; words of the paper are escaped in Markdown.
    function report(only = null) {
      const md = REV.opts.format === 'md', out = [];
      const words2 = (t) => (md ? t.replace(/[\\`*_[\]<>#|~$]/g, '\\$&') : t);
      let counted = false;
      const line = (m) => {
        const head = [];
        if (m.at) { head.push(where(m.at)); if (m.at.line && !REF.doc.printed) counted = true; } else if (m.was) head.push(m.was + ' of an earlier version');
        if (REV.opts.quotes && m.at && m.at.quote && !(m.check === 'gone')) head.push('“' + words2(cut(m.at.quote, 90)) + '”');
        const kind = REV.opts.kinds ? ` (${kindOf(m.kind)[1].toLowerCase()}${m.kind === 'praise' ? '' : ', ' + m.sev})` : '';
        const text = m.text || (m.kind === 'typo' ? 'typo' : m.kind === 'praise' ? 'well done' : '');
        const h = head.join(', ');
        return '- ' + (h || kind ? (md && h ? `**${h.split(', “')[0]}**${h.includes(', “') ? ', “' + h.split(', “').slice(1).join(', “') : ''}` : h) + kind + ': ' : '') + text.split('\n').join('\n  ');
      };
      for (const s of REV.sections) {
        if (only ? s !== only : s.pc) continue;
        const parts = [];
        let list = [];
        const end = () => { if (list.length) parts.push(list.join('\n')); list = []; };
        for (const x of s.items) {
          if (x.note) { const m = note(x.note); if (m) list.push(line(m)); } else if (x.text.trim()) { end(); parts.push(x.text.trim()); }
        }
        end();
        if (!parts.length) continue;
        if (!only) out.push(md ? '## ' + s.title : s.title + '\n' + '-'.repeat([...s.title].length));
        out.push(...parts);
      }
      if (counted) out.push(`(Line numbers count the lines of text on the page${PAGES.some((p) => p.nos.some((x) => x && x[1])) ? ' or in the column' : ''}, from the top.)`);
      return out.length ? out.join('\n\n') + '\n' : '';
    }
    function saveFile() {
      const t = report();
      if (!t) { toast('The review is empty', 'error'); return; }
      const a = el('a'), name = (REF.doc.path.split(/[\\/]/).pop() || 'paper').replace(/\.pdf$/i, '');
      a.href = URL.createObjectURL(new Blob([t], { type: 'text/plain' }));
      a.download = 'review-' + name + (REV.opts.format === 'md' ? '.md' : '.txt');
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      toast('Saved as ' + a.download, 'ok');
    }
    function moveItem(s, x, d) {
      const i = s.items.indexOf(x), k = i + d;
      change(() => {
        s.items.splice(i, 1);
        if (k >= 0 && k <= s.items.length) { s.items.splice(k, 0, x); return; }
        // past the end: into the next section
        const t = REV.sections[REV.sections.indexOf(s) + d];
        if (!t) { s.items.splice(i, 0, x); return; }
        if (d > 0) t.items.unshift(x); else t.items.push(x);
        const m = x.note && note(x.note);
        if (m) { m.sec = t.id; m.t = now(); }
      });
      const e = [...reviewRoot().querySelectorAll('[data-k]')].find((n) => n.dataset.k === 'item ' + (x.note || x.id));
      if (e) { e.focus({ preventScroll: true }); e.closest('.ref-item').scrollIntoView({ block: 'nearest' }); }
    }
    function drawReview() {
      const root = reviewRoot(), o = REV.opts;
      redraw(root, () => {
        const fmt = el('select');
        fmt.append(new Option('Markdown', 'md'), new Option('Plain text', 'txt'));
        fmt.value = o.format; fmt.dataset.k = 'format'; fmt.setAttribute('aria-label', 'Format');
        fmt.onchange = () => change(() => { o.format = fmt.value; });
        const box = (k, label, title) => { const l = el('label', 'ref-opt'), i = el('input'); i.type = 'checkbox'; i.checked = !!o[k]; i.dataset.k = 'opt ' + k; i.onchange = () => change(() => { o[k] = i.checked; }); l.title = title; l.append(i, ' ' + label); return l; };
        const see = button(showing ? 'Back to writing' : 'Show the text', () => { showing = !showing; drawReview(); const e = reviewRoot().querySelector('.ref-report'); if (e) e.focus(); }, 'The review as it is copied');
        see.dataset.k = 'see';
        root.append(div('ref-row ref-export', fmt, button('Copy', () => { const t = report(); if (t) copyText(t); else toast('The review is empty', 'error'); }, 'Copy the review, to paste it into HotCRP or another form', 'primary'), button('Save as a file', saveFile), see),
          div('ref-row', box('quotes', 'Quote the paper', 'Each note starts with the words it is on'), box('kinds', 'Kind and severity', 'Each note says its kind and severity')));
        if (showing) {
          const t = el('textarea', 'ref-report');
          t.readOnly = true; t.value = report() || 'The review is empty.'; t.dataset.k = 'report'; t.setAttribute('aria-label', 'The text of the review');
          root.append(t);
          return;
        }
        const lost = REV.notes.filter((m) => m.check).length, out = REV.notes.filter((m) => !sectionOf(m.id)).length;
        if (lost) root.append(div('ref-check', el('span', '', `${lost} ${lost === 1 ? 'note' : 'notes'} from the earlier version to check.`), button('Show', () => openPanel('ref-notes'))));
        for (const s of REV.sections) root.append(sectionBox(s));
        root.append(div('ref-row', button('+ Heading', () => { const id = newId(); change(() => REV.sections.splice(REV.sections.findIndex((x) => x.pc) < 0 ? REV.sections.length : REV.sections.findIndex((x) => x.pc), 0, { id, title: 'New heading', items: [] })); const t = [...root.querySelectorAll('[data-k]')].find((x) => x.dataset.k === 'title ' + id); t.focus(); t.select(); })));
        if (out) root.append(el('p', 'small', `${out} ${out === 1 ? 'note is' : 'notes are'} not in the review (see the Notes panel).`));
      });
    }
    const writer = (value, k, hint) => {
      const t = el('textarea');
      t.value = value; t.dataset.k = k; t.rows = 1; t.placeholder = hint; t.setAttribute('aria-label', hint); t.spellcheck = true; t.lang = 'en-GB';
      return t;
    };
    function sectionBox(s) {
      const box = el('section', 'ref-section' + (s.pc ? ' pc' : '')), title = el('input', 'ref-title');
      box.dataset.sec = s.id;
      title.value = s.title; title.dataset.k = 'title ' + s.id; title.setAttribute('aria-label', 'Heading'); title.spellcheck = true;
      title.oninput = () => change(() => { s.title = title.value; }, { typed: 'title ' + s.id, redraw: false });
      const copy = button('Copy', () => { const t = report(s); if (t) copyText(t); else toast('Nothing under this heading yet', 'error'); }, 'Copy what is under this heading');
      const del = button('×', async () => {
        if (s.items.length) { const { choice } = await ask({ title: `Delete “${s.title}”?`, text: 'What you wrote under it goes too. Its notes stay in the Notes panel.', buttons: ['Delete', 'Cancel'] }); if (choice !== 'Delete') return; }
        change(() => { REV.sections = REV.sections.filter((x) => x !== s); for (const x of s.items) if (x.note) { note(x.note).sec = ''; note(x.note).t = now(); } else REV.gone[x.id] = now(); });
      }, 'Delete this heading');
      box.append(div('ref-row ref-sechead', title, copy, del));
      if (s.pc) box.append(el('p', 'small', 'Left out of the review when it is copied or saved. Copy it on its own.'));
      // a field that becomes a text of the review with its first letter
      const ghost = (at, hint) => {
        const t = writer('', `ghost ${s.id} ${at}`, hint);
        t.classList.add('ghost');
        t.oninput = () => {
          const x = { id: newId(), t: now(), text: t.value };
          change(() => s.items.splice(at === 'top' ? 0 : s.items.length, 0, x), { redraw: false });
          change.typed = 'item ' + x.id;
          t.dataset.k = 'item ' + x.id; t.classList.remove('ghost'); live(t, x); grown(t);
        };
        t.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.preventDefault(); };
        return div('ref-item', t);
      };
      const live = (t, x) => {
        const m = x.note && note(x.note);
        t.oninput = () => {
          change(() => { if (m) { m.text = t.value; m.t = now(); } else { x.text = t.value; x.t = now(); } }, { typed: t.dataset.k, redraw: false });
          grown(t);
        };
        t.onfocus = () => { change.typed = null; if (m) { openId = m.id; for (let n = 0; n < BOX.length; n++) if (BOX[n].dataset.full) paintMarks(n); if (m.at && m.at.a !== undefined) showWord(m.at.a, 'near'); } };
        t.onblur = () => { if (!m && !x.text.trim() && s.items.includes(x)) setTimeout(() => { if (x.text.trim() || !s.items.includes(x) || document.activeElement === t) return; REV.gone[x.id] = now(); s.items = s.items.filter((y) => y !== x); dirty(); if (PANELS.shown === 'ref-review') drawReview(); }, 0); };
        t.onkeydown = (e) => {
          if (e.altKey && !e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); e.stopPropagation(); moveItem(s, x, e.key === 'ArrowUp' ? -1 : 1); }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); below(x); }
        };
      };
      const below = (x) => {
        const y = { id: newId(), t: now(), text: '' };
        change(() => s.items.splice(s.items.indexOf(x) + 1, 0, y));
        const t = [...reviewRoot().querySelectorAll('[data-k]')].find((n) => n.dataset.k === 'item ' + y.id);
        t.focus();
      };
      if (s.items.length && s.items[0].note) box.append(ghost('top', 'Write before the notes…'));
      for (const x of s.items) {
        const m = x.note && note(x.note), item = div('ref-item' + (m ? ' note k-' + m.kind + (m.id === openId ? ' now' : '') : ''));
        const t = writer(m ? m.text : x.text, 'item ' + (x.note || x.id), m ? `${kindOf(m.kind)[1]}, ${where(m.at)}` : 'Text');
        if (m) {
          item.dataset.id = m.id;
          const go = button(where(m.at), () => { openNote(m.id); }, m.at && m.at.quote ? cut(m.at.quote, 300) : 'Go to the page', 'ref-go');
          item.append(div('ref-head', el('i', 'ref-sign k-' + m.kind, kindOf(m.kind)[2]), go, el('span', 'ref-quoted', m.at && m.at.quote ? cut(m.at.quote, 60) : '')));
        }
        const tools = div('ref-tools', button('↑', () => moveItem(s, x, -1), 'Move up (Alt+↑)'), button('↓', () => moveItem(s, x, 1), 'Move down (Alt+↓)'), button('¶', () => below(x), 'Write below this (Ctrl+Enter)'),
          button('×', () => (m ? change(() => { m.sec = ''; m.t = now(); file(m); }) : change(() => { REV.gone[x.id] = now(); s.items = s.items.filter((y) => y !== x); })), m ? 'Take it out of the review (the note stays)' : 'Delete this text'));
        (m ? item.firstChild : item).append(tools);
        item.append(t);
        live(t, x);
        box.append(item);
      }
      if (!s.items.length || s.items[s.items.length - 1].note) box.append(ghost('end', s.items.length ? 'Write after the notes…' : 'Write here…'));
      return box;
    }

    const back = () => setTimeout(() => { if (document.activeElement === document.body) view.focus({ preventScroll: true }); }, 0);
    addPanel({ id: 'ref-notes', title: 'Notes', group: 'review', icon: '<path d="M3 2.5h10v7.5l-3.5 3.5H3z"/><path d="M13 10H9.5v3.5M5.5 5.5h5M5.5 8h3"/>', open: (e) => { if (!e.dataset.set) { e.dataset.set = '1'; e.addEventListener('keydown', notesKeys); } widen(); if (REV) drawNotes(); }, close: back });
    addPanel({ id: 'ref-review', title: 'Review', group: 'review', icon: '<path d="M4 2h8v12H4z"/><path d="M6 5h4M6 7.5h4M6 10h2.5"/>', open: () => { widen(); if (REV) drawReview(); }, close: back });
    // Esc in the review goes back to the PDF, where r closes the panel
    $('#panel-ref-review').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); view.focus({ preventScroll: true }); } });
    const widen = () => document.body.classList.toggle('ref-writing', PANELS.shown === 'ref-review');
    for (const e of [$('#panel'), $('#panel-ref-review')]) new MutationObserver(widen).observe(e, { attributes: true, attributeFilter: ['hidden'] });

    // ------------------------------------------------------- another version

    function say(text, ...buttons) {
      notice.textContent = '';
      notice.append(el('span', '', text), ...buttons);
      notice.hidden = false;
    }
    const day = (t) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    function offerEarlier() {
      const e = REF.doc.earlier.find((x) => !REV.no.includes(x.key));
      if (!e) return false;
      say(`This looks like another version of a PDF you reviewed${e.t ? ' on ' + day(e.t) : ''}: “${cut(e.title, 80)}”, ${e.notes} ${e.notes === 1 ? 'note' : 'notes'}.`,
        button('Take over its notes and review', () => carry(e), 'Each note is put on the same text in this version', 'primary'),
        button('Start afresh', () => { change(() => { REV.no.push(e.key); }); notice.hidden = true; view.focus({ preventScroll: true }); }));
      return true;
    }
    async function carry(e) {
      let old;
      try { old = (await post('earlier', { from: e.key })).review; } catch (x) { fail(x); return; }
      const wordsNow = W; W = { length: Infinity };          // its places are of the other PDF
      old = clean(old);
      W = wordsNow;
      const tally = { '': 0, edited: 0, gone: 0, lost: 0, page: 0 };
      const names = where;
      change(() => {
        const fromEmpty = !REV.notes.length && !REV.sections.some((s) => s.items.length);
        for (const m of old.notes) {
          if (note(m.id)) continue;
          const [at, check] = replace(m.at);
          tally[check]++;
          const n = { ...m, at, t: now() };
          delete n.check; delete n.old; delete n.was;
          if (check) { n.check = check; if (m.at && m.at.quote) n.old = m.at.quote; n.was = m.at ? names(m.at) : m.was; }
          if (!m.at && m.was) n.was = m.was;
          delete REV.gone[n.id];
          REV.notes.push(n);
        }
        if (fromEmpty) { REV.sections = old.sections; REV.opts = old.opts; } else {
          for (const s of old.sections) {
            const own = REV.sections.find((x) => x.id === s.id);
            if (own) own.items.push(...s.items.filter((x) => !x.note || !sectionOf(x.note))); else REV.sections.push(s);
          }
        }
        REV.no.push(e.key);
      });
      const said = [`${tally['']} on the same text`];
      if (tally.edited) said.push(`${tally.edited} where the text was changed`);
      if (tally.gone) said.push(`${tally.gone} whose words are gone`);
      if (tally.page) said.push(`${tally.page} on a page`);
      if (tally.lost) said.push(`${tally.lost} not found`);
      say(`Notes taken over: ${said.join(', ')}.`, button('OK', () => { notice.hidden = true; view.focus({ preventScroll: true }); }));
      openPanel('ref-notes');
      flush();
    }
    function offerDisk(disk) {
      if (disk === REF.disk && !notice.hidden) return;
      REF.disk = disk;
      if (disk === 'changed') say('The PDF was replaced by another version since you opened it. Your notes are kept with the one you read.', button('Open the new version', () => openPdf(REF.doc.path), 'It asks whether to take over the notes', 'primary'), button('Later', () => { notice.hidden = true; view.focus({ preventScroll: true }); }));
      else if (disk === 'missing') say(`The PDF is no longer at ${REF.doc.path}. The notes and the pages already drawn are here.`, button('Choose it…', pickPdf));
    }
    async function lookAtDisk() {
      if (REF.gone || document.hidden) return;
      try {
        const d = await post('look');
        if (d.disk !== REF.disk) { if (d.disk === 'same') { REF.disk = 'same'; notice.hidden = true; } else offerDisk(d.disk); }
        if (d.rev > rev && !unsaved && !saving && !(document.activeElement && document.activeElement.tagName === 'TEXTAREA')) { const f = await post('doc'); REV = clean(f.review); rev = f.rev; drawAll(); }
      } catch (e) {
        // the editor went on to another paper, in another window
        if (e.data && e.data.other && !REF.other) { REF.other = true; say('Another paper was opened in this editor. What you write here is still saved with this PDF.', button('Show it', () => location.reload())); }
      }
    }
    addEventListener('focus', lookAtDisk);
    setInterval(lookAtDisk, 20000);

    async function deleteAll() {
      const { choice } = await ask({ title: 'Delete this review?', text: 'Your notes, the review, the pages kept for reading and the chats about this PDF are deleted for good. The PDF itself stays where it is.', buttons: ['Cancel', 'Delete'] });
      if (choice !== 'Delete') return;
      await flush();
      REF.gone = true;
      try { await post('delete'); } catch (e) { REF.gone = false; fail(e); return; }
      try { localStorage.removeItem('ref-at-' + REF.key); } catch (e) { /* storage off */ }
      gone();
    }
    function gone() {
      REF.gone = true;
      closePanel(); side.hidden = true; notice.hidden = true;
      document.body.classList.add('ref-gone');
      view.textContent = '';
      view.append(el('p', 'ref-none', 'The review was deleted. Open another paper or PDF.'));
      $('#title').textContent = 'Crypto Paper Reviewer';
      chooseProjectDirectory();
    }
    menuEntry('ref-delete', 'Delete review…', '<path d="M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.6 9h5.8l.6-9"/>', () => { closePopovers(); deleteAll(); }).title = 'The notes, the review and what the editor keeps of the PDF';
    // the features of a paper with a source have nothing to work on here
    addEventListener('DOMContentLoaded', () => { for (const [id, p] of PANELS.all) if (!/^(ref-|chat$)/.test(id)) p.tab.hidden = true; });

    // ------------------------------------------------------------------ chat

    function toChat() {
      openPanel('chat');
      if (!CHAT.info || !CHAT.info.on) return;
      if (!chosen()) { toast('Choose the text in the PDF first', 'error'); return; }
      const [a, b] = range(), at = anchor(a, b);
      CHAT.add({ label: 'Text at ' + where(at), file: 'paper.txt', text: at.quote });
    }

    // -------------------------------------------- the editor's keys, here

    // actions of the editor that mean something here too, with the user's keys for them
    const HERE = { find: openSearch, undo: () => step(UNDO, REDO, 'undo'), redo: () => step(REDO, UNDO, 'redo'), sidebar: () => toggleOutline(), textbigger: () => zoom(1.15), textsmaller: () => zoom(1 / 1.15), textreset: fitWidth,
      save: () => flush().then((ok) => { if (ok) toast('Saved. The notes are saved as you write them.', 'ok'); }), 'chat-add': toChat };
    const KEPT = /^(finder|open|openpdf|newpaper|menu|keys|help|report|theme|colourblind|cancel|panel-chat|panel-ref-.*|chat-(new|accept|reject))$/;
    // what the search of the header offers here
    REF.command = (id, scope, fn) => (HERE[id] || (scope === 'referee' || KEPT.test(id) ? fn.search || fn : null));
    const has = (id, k) => (USER_KEYS[id] || (ACTION_DEFS.find(([x]) => x === id) || [])[3] || []).includes(k);
    addEventListener('keydown', (e) => {
      if (RECORDING || PREFIX || e.isComposing || ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
      if (topDialog() || document.querySelector('.popover:not([hidden])')) return;
      const k = keyName(e) === ' ' && e.shiftKey ? 'S- ' : keyName(e), t = e.target, field = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      const run = (fn) => { e.preventDefault(); e.stopImmediatePropagation(); fn(); };
      const mine = Object.keys(HERE).find((id) => has(id, k));
      if (field) {
        if (mine && ['find', 'save', 'chat-add'].includes(mine)) run(HERE[mine]);
        return;
      }
      if (REF.gone) return;
      if (mine) { run(HERE[mine]); return; }
      const kept = ACTION_DEFS.find(([id]) => KEPT.test(id) && has(id, k));
      if (kept || ACTION_DEFS.some(([id, , , d]) => KEPT.test(id) && (USER_KEYS[id] || d).some((x) => x.startsWith(k + ' ')))) return;
      const reading = t === view || t === document.body || (t.closest && t.closest('#ref'));
      if (k === 'Escape' && reading) {
        if (peekAt) { run(hidePeek); return; }
        if (chosen()) { run(() => select({ a: SEL.f, f: SEL.f })); return; }
        if (FOUND.q) { run(() => { findField.value = ''; search(''); }); return; }
        if (PANELS.shown) { run(closePanel); view.focus({ preventScroll: true }); return; }
        return;
      }
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
      // a button, a card or the outline has the focus: its own keys stay its own
      const own = !reading && /^(Enter| |Arrow|Home|End|Delete|Tab|Escape)/.test(e.key);
      if (REFEREE_KEYS[k] && !own) {
        if (k !== 'Enter' && peek.dataset.key && !/^l$/i.test(k)) hidePeek();
        delete peek.dataset.key;
        if (/^[a-z0-9]$/i.test(k) || k !== 'Delete') run(REFEREE_KEYS[k]); else run(REFEREE_KEYS[k]);
        return;
      }
      // any other key of the editor would act on the paper that is not there
      if (GLOBAL_KEYS[k] && k !== 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (!plain && isPrefix(k)) { e.stopImmediatePropagation(); if (k !== 'C-c') e.preventDefault(); }
    }, true);
    $('#navback').onclick = () => walk(TRAIL.back, TRAIL.fwd);
    $('#navfwd').onclick = () => walk(TRAIL.fwd, TRAIL.back);

    // --------------------------------------------------------------- opening

    (async () => {
      let d;
      try { d = await post('doc'); } catch (e) { view.append(el('p', 'ref-none', 'The PDF could not be opened: ' + e.message)); return; }
      if (d.gone) { gone(); return; }
      REF.doc = d; PAGES = d.pages; rev = d.rev; REF.disk = 'same';
      index();
      REV = clean(d.review);
      if (!d.review || !d.review.v) REV.fresh = true;
      delete REV.fresh;
      of.textContent = '/ ' + PAGES.length;
      layPages();
      const z = local('zoom');
      FIT = !z || z === 'fit' || !+z;
      if (local('outline')) toggleOutline(true);
      drawOutline();
      inked();
      if (FIT) fit(); else scale(+z);
      const [n, y] = (local('at-' + REF.key) || '').split(' ').map(Number);
      if (BOX[n]) view.scrollTop = BOX[n].offsetTop + (y || 0) * S;
      if (FIT) requestAnimationFrame(() => { if (FIT && PAGES.length) fit(); });
      draw(); drawAll(); trailShow();
      if (d.disk !== 'same') offerDisk(d.disk); else offerEarlier();
      if (REV.draft) openPanel('ref-notes');
      if (!W.length && PAGES.length) say('This PDF has no text in it (it may be a scan), so notes can only be made on a page.', button('OK', () => { notice.hidden = true; }));
      if (!topDialog()) view.focus({ preventScroll: true });
      REF.ready = true;
    })();

    // for the tests
    Object.assign(REF, { words, chosenText: () => (chosen() ? words(...range()) : ''), cursorWord: () => (SEL ? W[SEL.f][4] : ''), review: () => REV, report, current, flush: () => flush(), page: () => current() + 1,
      point: (text, nth = 0, edge = 'mid') => { let i = -1; do i = TEXT.indexOf(text, i + 1); while (nth-- > 0); if (i < 0) return null; const g = wordAt(edge === 'end' ? i + text.length - 1 : i), l = LINES[LINE[g]]; showWord(g); const b = BOX[l.p].getBoundingClientRect(); return { x: b.left + (W[g][0] + W[g][2]) / 2 * S, y: b.top + (W[g][1] + W[g][3]) / 2 * S }; } });
  }
}
