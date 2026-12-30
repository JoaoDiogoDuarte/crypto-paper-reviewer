// The open comments beside the text, each at the height of its words, where the
// window has room at the right of the text and nothing else stands there.
// Elsewhere they are in the panel Co-authors (coauthors.js), and a click on the bar
// at the right of a block opens it.
//
// The cards lie in a layer of their own and are measured from the page, so the
// text never moves for them.  The card chosen is exactly at its words; those
// above and below give way.  Where many would push each other far from their
// words, all but the chosen one are shown short.  Of more than ten comments on one
// block the first few have a card, and a button opens the others in the panel: the page
// stays as long as its text.
'use strict';
{
  const layer = el('div', ''); layer.id = 'margin'; layer.hidden = true;
  layer.setAttribute('role', 'region'); layer.setAttribute('aria-label', 'Comments beside the text');
  document.body.append(layer);
  CO.hosts.push(layer);
  const GAP = 10, FAR = 90, MANY = 10, FEW = 3;
  const width = () => Math.min(304, document.documentElement.clientWidth - left() - 14);
  const left = () => FRAME.x + FRAME.w + (document.body.classList.contains('pages') ? 84 : 24);
  const cls = document.body.classList;
  // is there room for them, and nothing else in their place?
  const room = () => !!DOC && !SRC.on && !DIFF_SHOWN && !PANELS.shown && !FRAME.right && !cls.contains('referee') && !cls.contains('pdfside')
    && !(cls.contains('details') && $('#structure').classList.contains('at-right')) && width() >= 190;
  CO.margin = room;

  let cards = [], sig = null, frame = 0;
  const near = (box) => box.bottom > -1.5 * innerHeight && box.top < 2.5 * innerHeight;
  // where the words of a card are, from the top of the page
  function wanted(c) {
    const box = c.seg.el.getBoundingClientRect(), r = near(box) && c.range() ? c.range().getClientRects()[0] : null;
    return (r && r.height ? r.top : box.top) + scrollY - 9;
  }
  // (apart from build(): what the cards keep would hold this map, and with it every block of an old page)
  function inOrder(list) {
    const at = new Map(ORDER.map((s, i) => [s, i])), from = (c) => (c.id === 'new' ? CO.writing.at.from : (CO.places.get(c.id) || {}).from) || 0;
    list.sort((a, b) => at.get(a.seg) - at.get(b.seg) || from(a) - from(b));
  }
  function build() {
    const list = CO.threads.filter((t) => t.kind === 'comment' && CO.isOpen(t) && (CO.places.get(t.id) || {}).b && CO.places.get(t.id).b.seg.el);
    const now = JSON.stringify([CO.stamp, CO.current, CO.me.name, !!CO.writing && CO.writing.at, [...CO.drafts.keys()], list.map((t) => { const p = CO.places.get(t.id); return [t.id, p.state, p.from === null ? '' : p.b.src.slice(p.from, p.to)]; })]);
    const segs = new Map(list.map((t) => [t.id, CO.places.get(t.id).b.seg]));
    if (now === sig) { for (const c of cards) if (segs.has(c.id)) c.seg = segs.get(c.id); return; }
    sig = now;
    CO.keeping(layer, null, () => {
      const all = new Map();
      for (const s of segs.values()) all.set(s, (all.get(s) || 0) + 1);
      const on = new Map(), others = new Map();       // how many cards a block has, and the comments without one
      const kept = list.filter((t) => t.id === CO.current || CO.drafts.has(t.id) || [t, ...t.replies].some((x) => CO.drafts.has('edit ' + x.id)));
      for (const t of kept) on.set(segs.get(t.id), (on.get(segs.get(t.id)) || 0) + 1);
      const shown = CO.inOrder(list).filter((t) => {
        const s = segs.get(t.id), n = on.get(s) || 0;
        if (kept.includes(t) || all.get(s) <= MANY) return true;
        if (n < FEW) { on.set(s, n + 1); return true; }
        if (!others.has(s)) others.set(s, []);
        others.get(s).push(t);
        return false;
      });
      cards = shown.map((t) => ({ id: t.id, seg: segs.get(t.id), range: () => CO.ranges.get(t.id), box: CO.card(t, { quote: false }) }));
      if (CO.writing) {
        const seg = ORDER.find((s) => s.file === CO.writing.at.file && s.el && segSource(s, [], null, false) === CO.writing.at.block);
        if (seg) cards.push({ id: 'new', seg, range: () => CO.writing && CO.writing.range, box: CO.newCard() });
      }
      inOrder(cards);
      for (const [seg, rest] of others) {
        const b = CO.ui.button(`${rest.length} more`, () => { CO.current = rest[0].id; CO.show('comments'); CO.redraw(); CO.focusKey(rest[0].id); }, 'more ' + rest[0].id, 'Shows the other comments on this text in the panel');
        b.classList.add('co-more');
        const last = cards.findLastIndex((c) => c.seg === seg), range = cards[last].range;
        cards.splice(last + 1, 0, { id: 'more ' + rest[0].id, seg, range, box: b });
      }
      for (const c of cards) if (c.box.querySelectorAll('.co-reply').length) c.box.dataset.more = c.box.querySelectorAll('.co-reply').length === 1 ? '1 reply' : c.box.querySelectorAll('.co-reply').length + ' replies';
      layer.replaceChildren(...cards.map((c) => c.box));
    });
  }
  // the tops of the cards: the chosen one at its words, the others give way
  function tops(want, high, k) {
    const out = [], n = want.length;
    let free = -Infinity;
    for (let i = 0; i < n; i++) { out[i] = i === k ? want[i] : Math.max(want[i], free); free = out[i] + high[i] + GAP; }
    if (k >= 0) for (let i = k - 1; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - high[i] - GAP);
    return out;
  }
  function draw() {
    frame = 0;
    if (!room()) { layer.hidden = true; return; }
    build();
    layer.hidden = !cards.length;
    if (!cards.length) return;
    layer.style.left = left() + 'px'; layer.style.width = width() + 'px';
    const want = cards.map(wanted), k = cards.findIndex((c) => c.id === (CO.writing ? 'new' : CO.current));
    const high = () => cards.map((c) => c.box.offsetHeight);
    layer.classList.remove('short');
    let at = tops(want, high(), k);
    if (at.some((y, i) => Math.abs(y - want[i]) > FAR)) { layer.classList.add('short'); at = tops(want, high(), k); }
    // not over the header, at the top of the page
    const least = $('#doc').getBoundingClientRect().top + scrollY;
    let free = least;
    at = at.map((y, i) => { const z = Math.max(y, free); free = i < k || k < 0 || z > y ? z + cards[i].box.offsetHeight + GAP : -Infinity; return z; });
    cards.forEach((c, i) => { c.box.style.top = Math.round(at[i]) + 'px'; });
  }
  const soon = () => { if (!frame) frame = requestAnimationFrame(draw); };
  document.addEventListener('comments-drawn', () => { if (room()) draw(); else layer.hidden = true; });
  for (const e of ['frame-fit', 'paper-drawn', 'diff-drawn']) document.addEventListener(e, soon);
  addEventListener('resize', soon);
  new ResizeObserver(() => { if (CO.threads.length || CO.writing) soon(); }).observe($('#doc'));
  new ResizeObserver(() => { if (!layer.hidden) soon(); }).observe(layer);
  new MutationObserver(soon).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  let last = 0;
  addEventListener('scroll', () => { if (!layer.hidden && Math.abs(scrollY - last) > innerHeight / 2) { last = scrollY; soon(); } }, { passive: true });
  document.fonts.ready.then(soon);

  // a field that grows with its words
  layer.addEventListener('input', soon);
  layer.addEventListener('keydown', (e) => {
    CO.cardKeys(e, layer);
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); caretBack(); }
  });
  // reached with Tab or the arrows: the card is the chosen one (with the mouse a
  // click does that, so that nothing moves under a pressed button)
  let pressed = false;
  addEventListener('pointerdown', () => { pressed = true; }, true);
  for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { pressed = false; }, true);
  layer.addEventListener('focusin', (e) => {
    const c = cards.find((x) => x.box.contains(e.target));
    if (!c || pressed || c.id === 'new' || c.id.startsWith('more ') || c.id === CO.current) return;
    CO.current = c.id; CO.redraw();
  });
  // F6 finds them after the text
  PARTS.splice(1, 0, { name: 'margin', says: 'The comments beside the text', box: '#margin', first: '.co-card' });
}
