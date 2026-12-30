// Structure: where each environment starts and ends, the labels, the switches
// and the settings, written in the margin beside the text.  They lie in a layer
// of their own, measured from the page: no line of the text moves for them.
//
// An environment is a thin line along its text with its name; a click on the
// name puts the cursor at its start, a click on a label copies it.
'use strict';
{
  const layer = el('div', ''); layer.id = 'structure'; layer.hidden = true;
  layer.setAttribute('aria-hidden', 'true');      // (the names are in the contents and in the LaTeX view)
  document.body.append(layer);
  const on = () => document.body.classList.contains('details');
  const visible = (e) => e && e.getClientRects().length > 0;

  // The height of a mark: many are not shown, so the text beside them says it.
  function lineAt(node, end) {
    const own = !node.classList.contains('hidden') && [...node.getClientRects()].filter((r) => r.height);
    if (own && own.length && !(end && node.matches('.nl'))) return end ? own[own.length - 1] : own[0];
    const host = node.parentElement;
    const near = (n, back) => {
      for (let k = 0; n && k < 12; k++, n = back ? n.previousSibling : n.nextSibling) {
        const r = document.createRange(); r.selectNode(n);
        if (n.nodeType === 3 && !n.data.trim()) continue;
        const l = [...r.getClientRects()].filter((x) => x.height > 4);
        if (l.length) return back ? l.reduce((a, b) => (b.bottom > a.bottom ? b : a)) : l[0];
      }
      return null;
    };
    const got = near(end ? node.previousSibling : node.nextSibling, end) || near(end ? node.nextSibling : node.previousSibling, !end);
    if (got) return got;
    if (visible(host)) return host.getBoundingClientRect();
    // a block that shows nothing: the one after it
    for (let i = ORDER.indexOf(segOf(node)) + 1; i > 0 && i < ORDER.length; i++) if (ORDER[i].el && visible(ORDER[i].el)) return ORDER[i].el.getBoundingClientRect();
    return null;
  }

  const labelIn = (src) => (/\\label\s*\{([^}]*)\}/.exec(src || '') || [])[1] || '';
  // What the paper has, in order: { from, to, name, labels, depth, off, seg }.
  // Which there are changes seldom, their heights at every line.
  function read() {
    const out = [], open = [];
    let file = null;
    for (const seg of ORDER) {
      if (!seg.el || !seg.el.isConnected || seg.removed) continue;
      if (seg.file !== file) { if (file !== null) out.push({ from: seg.el, to: null, name: seg.file, labels: [], file: true, seg, depth: 0 }); file = seg.file; }
      if (seg.kind === 'figure' || seg.kind === 'table') {
        out.push({ from: seg.el, to: seg.el, name: (/\\begin\{([^}]*)\}/.exec(seg.src) || [])[1] || seg.kind, labels: [labelIn(seg.src)].filter(Boolean), depth: open.length, seg });
        continue;
      }
      for (const c of seg.el.querySelectorAll('.envmark, .hlabel, .chip.hidden, .chip.math.display')) {
        const src = c.dataset.src || '', top = open[open.length - 1];
        if (c.matches('.envbegin') || c.dataset.cond === 'begin') {
          const x = { from: c, to: null, name: c.dataset.env || src.trim().replace(/\s*\{$/, ''), labels: [], off: c.classList.contains('offmark'), depth: open.length, seg };
          if (labelIn(src)) x.labels.push(labelIn(src));
          out.push(x); open.push(x);
        } else if (c.matches('.envend') || c.dataset.cond === 'end') {
          const env = c.dataset.env, i = c.dataset.cond ? open.length - 1 : open.findLastIndex((x) => x.name === env);
          if (i >= 0) { open[i].to = c; open.length = i; }
        } else if (c.dataset.cond) {
          out.push({ from: c, to: null, name: src.trim(), labels: [], off: c.classList.contains('offmark'), depth: Math.max(0, open.length - 1), seg });
        } else if (c.matches('.math.display')) {
          const env = (/^\s*\\begin\{([^}]*)\}/.exec(src) || [])[1];
          if (env) out.push({ from: c, to: c, name: env, labels: [...src.matchAll(/\\label\s*\{([^}]*)\}/g)].map((m) => m[1]), depth: open.length, seg });
        } else if (/^\\label/.test(src)) {
          if (top && !c.matches('.hlabel')) top.labels.push(labelIn(src)); else out.push({ from: c, to: null, name: '', labels: [labelIn(src)], heading: c.matches('.hlabel') ? c.parentElement : null, depth: open.length, seg });
        } else if (c.matches('.setting')) out.push({ from: c, to: null, name: src.trim(), labels: [], depth: open.length, setting: true, seg });
      }
    }
    return out;
  }

  let marks = null, frame = 0;
  function draw() {
    frame = 0;
    if (!on() || !DOC || SRC.on) { layer.hidden = true; return; }
    layer.hidden = false;
    if (!marks) marks = read();
    const docBox = $('#doc').getBoundingClientRect(), W = document.documentElement.clientWidth, x = FRAME.x, w = FRAME.w;
    const bar = $('#sidebar'), taken = visible(bar) && !document.body.classList.contains('left-over') ? bar.getBoundingClientRect().right : 0;
    // on sheets the names stand beside the sheet, or in its margin where that has more room
    const sheet = document.body.classList.contains('pages') && document.querySelector('#doc .page'), box = sheet && sheet.getBoundingClientRect();
    const padL = box ? Math.max(0, x - box.left) : 0, padR = box ? Math.max(0, box.right - x - w) : 0, fit = (all, pad) => (pad && all - pad < pad ? [pad - 34, 0] : [all - 34 - pad, pad]);
    const [roomL, padl] = fit(x - taken, padL), [roomR, padr] = fit(W - FRAME.right - x - w, padR);
    const right = roomL < 90 && roomR > roomL, room = Math.max(24, Math.min(190, right ? roomR : roomL));
    layer.className = (right ? 'at-right' : '') + (room < 48 ? ' no-names' : '');      // no room for a word: the lines alone
    // (two windows more above and below, so that scrolling meets marks already drawn)
    const lo = -2 * innerHeight, hi = 3 * innerHeight, rows = [];
    for (const m of marks) {
      const a = m.seg.el.getBoundingClientRect(), z = m.to ? (segOf(m.to) || m.seg).el.getBoundingClientRect() : a;
      if (z.bottom < lo) continue;
      if (a.top > hi) break;
      const s = m.heading ? m.heading.getBoundingClientRect() : m.from === m.seg.el ? a : lineAt(m.from, false);
      if (!s) continue;
      const e = !m.to ? null : m.to === m.from ? m.to.getBoundingClientRect() : lineAt(m.to, true);
      rows.push({ m, top: s.top, bottom: e ? Math.max(e.bottom, s.bottom) : null });
    }
    const list = document.createDocumentFragment(), y0 = scrollY;
    let free = -1e9;
    for (const { m, top, bottom } of rows.sort((p, q) => p.top - q.top)) {
      const gap = 24 + Math.min(m.depth, 3) * 5 + (right ? padr : padl);
      const at = (e, px) => { e.style[right ? 'left' : 'right'] = (right ? x + w + px : W - x + px) + 'px'; };
      if (bottom !== null) {
        const l = el('div', 'st-line'); l.style.top = top + y0 + 2 + 'px'; l.style.height = Math.max(8, bottom - top - 4) + 'px'; at(l, gap); list.append(l);
      }
      const box = el('div', 'st-mark' + (m.off ? ' off' : '') + (m.file ? ' file' : ''));
      const y = Math.max(top + 3, free);
      box.style.top = y + y0 + 'px'; box.style.maxWidth = room - Math.min(m.depth, 3) * 5 + 'px'; at(box, gap + 6);
      let n = 0;
      const line = (cls, text, tip, run) => {
        const b = el('button', cls, text); b.tabIndex = -1; b.title = tip; b.onmousedown = (ev) => ev.preventDefault(); b.onclick = run; box.append(b); n++;
      };
      if (m.name) line('st-name', m.file ? m.name.slice(m.name.lastIndexOf('/') + 1).replace(/\.tex$/, '') : m.name, m.file ? 'From here on the text is in ' + m.name : m.off ? m.name + ': not in the PDF' : m.name + ': click to go to its start', () => goTo(m));
      for (const k of m.labels) line('st-label', k, k + ': click to copy the label', () => navigator.clipboard.writeText(k).then(() => toast('Copied the label ' + k), () => toast('The label could not be copied', 'error')));
      free = y + n * 15 + 1;
      list.append(box);
    }
    layer.replaceChildren(list);
    layer.dataset.width = Math.round(docBox.width);
  }
  function goTo(m) {
    const ed = m.seg.edit;
    if (!ed || !ed.isContentEditable) { m.seg.el.scrollIntoView({ block: 'nearest' }); return; }
    const r = document.createRange();
    if (m.from !== m.seg.el && ed.contains(m.from)) r.setStartAfter(m.from); else r.setStart(ed, 0);
    r.collapse(true);
    navPush(); caretBack(r);
  }
  const soon = (again) => { if (!on()) return; if (again) marks = null; if (!frame) frame = requestAnimationFrame(draw); };
  document.addEventListener('paper-drawn', () => soon(true));
  document.addEventListener('frame-fit', () => soon(false));
  // at a letter only the heights can change; the marks are read again at a pause
  let pause = 0;
  $('#doc').addEventListener('input', () => { if (on()) { clearTimeout(pause); pause = setTimeout(() => soon(true), 250); } });
  new ResizeObserver(() => soon(false)).observe($('#doc'));
  let last = 0;
  addEventListener('scroll', () => { if (on() && Math.abs(scrollY - last) > innerHeight / 2) { last = scrollY; soon(false); } }, { passive: true });
  new MutationObserver(() => { if (!on()) { if (!layer.hidden) { layer.hidden = true; layer.replaceChildren(); marks = null; } } else soon(layer.hidden); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  document.fonts.ready.then(() => soon(false));
  soon(true);
}
