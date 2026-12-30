// What a merge gives, shown before it happens: the changed places of the
// merged text only, each with the side it comes from, and the places where
// both sides changed the same words with "mine", "theirs" and "both" to choose
// from.  mergeview-core.js makes the pieces; nothing here writes to disk.
//
//   mergeView(files, { mine, theirs, only, fixed, changed })
//     files: [{ name, base, mine, theirs, fragment }], fragment: a block, not a
//     whole file; mine and theirs in the options
//     are the names of the sides; only: 'theirs' leaves out the places that
//     the other side alone changed; fixed: nothing to choose, only to read
//   returns { el, texts(), open(), next(), count, pick(n) }
//
// It is in the question for files that changed on disk (#external), in the
// question for a suggestion and for a change of the chat that no longer fit,
// and in the Git view after a pull that could not merge.
'use strict';
function mergeView(files, opts = {}) {
  const names = { mine: 'yours', theirs: 'on disk', both: 'both alike', ...opts };
  const root = el('div', 'mv');
  const work = files.map((f) => ({ ...f, parts: MERGE.parts(f.base, f.mine, f.theirs), picks: {} }));
  const raw = new Set();     // the places shown as LaTeX
  let all = false;           // more places than LIMIT are drawn only when asked for
  const LIMIT = 40;
  const count = { mine: 0, theirs: 0, both: 0, clash: 0, spacing: 0 };
  for (const f of work) for (const p of f.parts) if (p.by) count[p.spacing ? 'spacing' : p.by]++;

  const clashes = () => work.flatMap((f) => f.parts.map((p, i) => ({ f, p, i, key: f.name + ':' + i }))).filter((c) => c.p.by === 'clash');
  const open = () => (opts.fixed ? 0 : clashes().filter((c) => !c.f.picks[c.i]).length);
  const texts = () => Object.fromEntries(work.map((f) => [f.name, MERGE.text(f.parts, f.picks)]));

  // ---- one file as it would be, and the blocks that have a change in them

  // The text shown: a clash not yet decided stands as mine.
  function places(f) {
    let at = 0, line = 1, text = '';
    const spans = [];
    f.parts.forEach((p, i) => {
      const s = MERGE.now(p, f.picks[i] || 'mine');
      if (p.by && !p.spacing && !(opts.only === 'theirs' && p.by === 'mine')) spans.push({ p, i, from: at, to: at + s.length, line });
      at += s.length; line += (s.match(/\n/g) || []).length; text += s;
    });
    const tex = /\.tex$/.test(f.name) || f.fragment;
    let blocks = null;
    if (tex) try { blocks = parseFile(f.name, text); } catch (e) { blocks = null; }
    if (!blocks || blocks.map((b) => b.src).join('') !== text) blocks = [{ kind: 'raw', src: text }];
    let b0 = 0;
    for (const b of blocks) { b.from = b0; b0 += b.src.length; b.to = b0; }
    const cards = [];
    for (const s of spans) {
      let hit = blocks.filter((b) => b.kind !== 'gap' && b.from < s.to && b.to > s.from);
      if (!hit.length) {         // something taken out: shown with the block it was in, else by itself
        const b = blocks.find((x) => x.kind !== 'gap' && x.from <= s.from && x.to >= s.to && (x.from < s.from || s.p.was.trim() && !/\n\s*\n/.test(s.p.was)));
        hit = b ? [b] : [];
      }
      const last = cards[cards.length - 1];
      if (last && hit.some((b) => last.blocks.includes(b))) { last.spans.push(s); last.blocks = [...new Set([...last.blocks, ...hit])]; } else cards.push({ f, text, blocks: hit, spans: [s] });
    }
    return cards;
  }

  // ---- drawing

  const inline = (src, into, ctx = {}) => { renderTokens(L.tokenize(src), into, ctx); return into; };
  const words = (cls, src, plain) => {
    const s = el('span', cls);
    if (plain) s.textContent = src; else inline(src, s);
    return s;
  };
  // one change: whose it is in words, what went, what came
  function mark(by, was, now, plain) {
    const c = el('span', 'mv-ch');
    c.dataset.by = by;
    c.append(el('b', 'mv-tag', names[by]));
    // in the LaTeX, only the words that differ (a caption is one word to the merge)
    const w = plain && was && now ? STRUCT.changes(was, now) : [];
    const [a, z] = w.length ? [w[0], w[w.length - 1]] : [null, null];
    if (a) c.append(was.slice(0, a.a));
    const [d, i] = a ? [was.slice(a.a, z.a2), now.slice(a.b, z.b2)] : [was, now];
    if (d.trim()) c.append(words('d-del', d, plain));
    if (i.trim()) c.append(words('d-ins', i, plain));
    if (a) c.append(was.slice(z.a2));
    return c;
  }
  function markOf(s, plain) {
    const { p, i } = s, f = s.f;
    if (p.by !== 'clash') return mark(p.by, p.was, p.now, plain);
    const pick = f.picks[i];
    if (pick === 'mine' || pick === 'theirs') return mark(pick, p.was, p[pick], plain);
    const c = el('span', 'mv-ch' + (pick ? '' : ' mv-open'));
    c.dataset.by = 'clash';
    if (pick) c.append(mark('mine', '', p.mine, plain), mark('theirs', '', p.theirs, plain));
    else {
      c.append(el('b', 'mv-tag', opts.fixed ? 'both changed' : 'to choose'));
      c.append(mark('mine', '', p.mine, plain), ' / ', mark('theirs', '', p.theirs, plain));
    }
    return c;
  }
  // text that did not change, shortened in the middle when it is long
  function quiet(src, into, ctx, first, last) {
    const toks = L.tokenize(src).flatMap((t) => (t.t === 'text' ? (t.s.match(/\s+|\S+/g) || []).map((w) => ({ t: 'text', s: w })) : [t]));
    const size = (t) => (t.t === 'text' ? t.s.length : t.t === 'fmt' || t.t === 'group' ? L.serializeTokens([t]).length : Math.min(12, t.s.length));
    const KEEP = 110;
    let a = 0, n = 0;
    if (!first) while (a < toks.length && n < KEEP) n += size(toks[a++]);
    let b = toks.length; n = 0;
    if (!last) while (b > a && n < KEEP) n += size(toks[--b]);
    if (toks.slice(a, b).reduce((k, t) => k + size(t), 0) < 60) { renderTokens(toks, into, ctx); return; }
    if (a) renderTokens(toks.slice(0, a), into, ctx);
    into.append(el('span', 'mv-skip', a ? ' … ' : '… '));
    if (b < toks.length) renderTokens(toks.slice(b), into, ctx);
  }
  // A paragraph with its changes marked.  False when a change begins or ends
  // inside something that is drawn whole (a display, an \emph{...}).
  function paragraph(b, spans, into) {
    const cuts = new Set([b.from]);
    let at = b.from;
    for (const t of L.tokenize(b.src)) {
      const n = L.serializeTokens([t]).length;
      if (t.t === 'text') for (let k = 0; k <= n; k++) cuts.add(at + k);
      at += n; cuts.add(at);
    }
    const own = spans.filter((s) => s.from < b.to && s.to > b.from || s.from === s.to && s.from >= b.from && s.from <= b.to);
    if (own.some((s) => !cuts.has(Math.max(b.from, s.from)) || !cuts.has(Math.min(b.to, s.to)))) return false;
    const ctx = {}, text = (x, y) => b.src.slice(x - b.from, y - b.from);
    at = b.from;
    own.forEach((s, k) => {
      const from = Math.max(at, s.from), to = Math.min(b.to, Math.max(from, s.to));
      if (from > at) quiet(text(at, from), into, ctx, k === 0, false);
      // a change over several paragraphs: each shows its part of what came
      into.append(s.from >= b.from && s.to <= b.to ? markOf(s) : mark(s.p.by === 'clash' ? s.f.picks[s.i] || 'mine' : s.p.by, s.from >= b.from ? s.p.was : '', text(from, to)));
      at = to;
    });
    if (at < b.to) quiet(text(at, b.to), into, ctx, !own.length, true);
    return true;
  }
  // the lines of the source around the changes
  function latex(c) {
    const pre = el('pre', 'mv-tex');
    const from = c.text.lastIndexOf('\n', c.spans[0].from - 1) + 1, z = c.spans[c.spans.length - 1].to, nl = c.text.indexOf('\n', z);
    let at = from;
    for (const s of c.spans) {
      const gap = c.text.slice(at, s.from), lines = gap.split('\n');
      pre.append(lines.length > 6 ? lines.slice(0, 2).join('\n') + `\n… ${lines.length - 4} lines\n` + lines.slice(-2).join('\n') : gap, markOf(s, true));
      at = Math.max(at, s.to);
    }
    pre.append(c.text.slice(at, nl < 0 || nl < at ? (nl < 0 ? c.text.length : at) : nl));
    return pre;
  }
  function choices(s) {
    const { p, i, f } = s, key = f.name + ':' + i, box = el('div', 'mv-pick');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Both changed the same words: choose');
    const was = el('div', 'mv-was');
    if (p.was.trim()) was.append('Both changed \u201c', words('mv-serif', p.was.trim()), '\u201d'); else was.append('Both wrote something here');
    box.append(was);
    const list = [['mine', opts.mineLabel || 'Mine', p.mine], ['theirs', opts.theirsLabel || 'Theirs', p.theirs]];
    if (p.mine.trim() && p.theirs.trim()) list.push(['both', 'Both', MERGE.both(p)]);
    const row = el('div', 'mv-sides');
    for (const [k, [id, label, src]] of list.entries()) {
      if (opts.fixed && id === 'both') continue;
      const b = el(opts.fixed ? 'div' : 'button', 'mv-side');
      b.dataset.pick = id; b.dataset.key = key;
      const head = el('span', 'mv-side-head', label);
      if (!opts.fixed) {
        b.type = 'button';
        b.setAttribute('aria-pressed', String(f.picks[i] === id));
        b.title = `Take ${id === 'both' ? 'both, mine first' : id === 'mine' ? 'my words' : 'the other words'} (${k + 1})`;
        head.append(el('kbd', '', String(k + 1)));
        b.onclick = (e) => { e.stopPropagation(); choose(f, i, id); };
      }
      const body = el('span', 'mv-side-text');
      if (src.trim()) { try { inline(src, body); } catch (e) { body.textContent = src; } } else body.append(el('i', '', '(taken out)'));
      b.append(head, body);
      row.append(b);
    }
    box.append(row);
    return box;
  }
  function card(c) {
    for (const s of c.spans) s.f = c.f;
    const key = c.f.name + ':' + c.spans[0].i, box = el('div', 'mv-card'), head = el('div', 'mv-head');
    box.dataset.key = key;
    const where = c.f.fragment ? '' : `${files.length > 1 ? c.f.name + ', ' : ''}line ${c.spans[0].line}`;
    const by = [...new Set(c.spans.map((s) => (s.p.by === 'clash' ? 'both changed the same words' : s.p.by === 'both' ? 'both alike' : names[s.p.by])))];
    head.append(el('span', 'mv-where', [where, by.join(', ')].filter(Boolean).join(' · ')));
    const text = el('div', 'mv-text');
    let whole = c.blocks.length > 0 && !c.blocks.some((b) => b.kind === 'raw' || b.kind === 'code');   // drawn as the paper
    let marked = true;
    if (whole) {
      for (const b of c.blocks) {
        const one = el('div', 'mv-block');
        let ok = false;
        try {
          if (b.kind === 'para') ok = paragraph(b, c.spans, one);
          if (!ok) {             // an equation, a figure, a table: drawn as it would be
            one.textContent = '';
            marked = false;
            const drawn = b.kind === 'para' ? words('', b.src) : renderSeg({ ...b }, { sec: 0, sub: 0, subsub: 0, app: false, counters: {}, heads: {}, env: [] });
            if (drawn) one.append(drawn); else whole = false;
          }
        } catch (e) { whole = false; }
        text.append(one);
      }
    } else if (!c.blocks.length) {     // a block taken out
      try { for (const s of c.spans) text.append(markOf(s)); whole = true; } catch (e) { whole = false; }
    }
    for (const e of text.querySelectorAll('[contenteditable], textarea, button, a, input')) { e.removeAttribute('contenteditable'); e.tabIndex = -1; if ('readOnly' in e) e.readOnly = true; }
    for (const e of text.querySelectorAll('[id]')) e.removeAttribute('id');
    const isRaw = raw.has(key) || !whole;
    if (whole) {
      const t = el('button', 'mv-raw', 'LaTeX');
      t.type = 'button';
      t.title = 'Show the LaTeX of this place, or the text';
      t.setAttribute('aria-pressed', String(isRaw));
      t.onclick = (e) => { e.stopPropagation(); if (raw.has(key)) raw.delete(key); else raw.add(key); draw(); root.querySelector(`.mv-card[data-key="${CSS.escape(key)}"] .mv-raw`).focus({ preventScroll: true }); };
      head.append(t);
    }
    box.append(head);
    if (whole && !raw.has(key)) box.append(text);
    // where the marks cannot be put into the drawing, the LaTeX says what changed
    if (isRaw || !marked) box.append(latex(c));
    for (const s of c.spans) if (s.p.by === 'clash') box.append(choices(s));
    return box;
  }

  const n = (k, one = 'place') => `${k} ${one}${k === 1 ? '' : 's'}`;
  function draw() {
    const top = root.scrollTop;
    root.textContent = '';
    const cards = work.flatMap(places);
    const ask = cards.filter((c) => c.spans.some((s) => s.p.by === 'clash')), rest = cards.filter((c) => !ask.includes(c));
    if (ask.length) {
      root.append(el('h4', '', opts.fixed ? 'Both changed the same words' : 'Both changed the same words: choose'));
      for (const c of ask) root.append(card(c));
      if (rest.length && !opts.fixed) root.append(el('h4', '', 'The rest goes together by itself'));
    }
    if (!opts.fixed) {
      for (const c of all ? rest : rest.slice(0, LIMIT)) root.append(card(c));
      if (!all && rest.length > LIMIT) {
        const b = el('button', 'mv-more', `Show the other ${n(rest.length - LIMIT)}`);
        b.type = 'button';
        b.onclick = (e) => { e.stopPropagation(); all = true; draw(); };
        root.append(b);
      }
    }
    if (count.spacing && !opts.fixed) root.append(el('p', 'mv-note', `Spaces or line breaks alone changed in ${n(count.spacing)}: the text reads the same there.`));
    const done = !opts.fixed && !open() && clashes().length ? texts() : null;
    if (done) {
      const lost = work.flatMap((f) => MERGE.broken(f.mine, f.theirs, done[f.name]).map((t) => t + (files.length > 1 ? ' in ' + f.name : '')));
      if (lost.length) { const w = el('p', 'mv-warn', `Put together like this, ${[...new Set(lost)].slice(0, 4).join(', ')} lacks its other half. Choose otherwise, or mend it on the page afterwards.`); w.setAttribute('role', 'status'); root.append(w); }
    }
    root.scrollTop = top;
  }
  function focusOpen() {
    const c = clashes().find((x) => !x.f.picks[x.i]);
    const b = c && root.querySelector(`.mv-side[data-key="${CSS.escape(c.key)}"]`);
    if (!b) return false;
    b.closest('.mv-card').scrollIntoView({ block: 'nearest' });
    b.focus({ preventScroll: true });
    return true;
  }
  function choose(f, i, id) {
    f.picks[i] = id;
    draw();
    if (!focusOpen()) { const b = root.querySelector(`.mv-side[data-key="${CSS.escape(f.name + ':' + i)}"][data-pick="${id}"]`); if (b) b.focus({ preventScroll: true }); }
    if (opts.changed) opts.changed(!open());
  }
  // 1, 2, 3: the clash with the focus, else the first that is open
  function pick(k) {
    const on = document.activeElement && document.activeElement.closest('.mv-side'), here = on && root.contains(on) ? on.dataset.key : null;
    const c = clashes().find((x) => x.key === here) || clashes().find((x) => !x.f.picks[x.i]);
    const b = c && root.querySelectorAll(`.mv-side[data-key="${CSS.escape(c.key)}"]`)[k - 1];
    if (b) b.click();
    return !!b;
  }
  // what was chosen before, where the same words still clash
  function keep(old) {
    for (const f of work) for (const [i, p] of f.parts.entries()) {
      if (p.by !== 'clash') continue;
      const g = old.find((x) => x.name === f.name), k = g ? g.parts.findIndex((q) => q.by === 'clash' && q.was === p.was && q.mine === p.mine && q.theirs === p.theirs) : -1;
      if (k >= 0 && g.picks[k]) f.picks[i] = g.picks[k];
    }
    draw();
  }
  root.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const b = e.target.closest('.mv-side');
    if (b && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      const next = e.key === 'ArrowRight' ? b.nextElementSibling : b.previousElementSibling;
      if (next) next.focus();
      e.preventDefault();
    }
  });
  root.tabIndex = 0;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'The changed places of the merged text');
  draw();
  return { el: root, texts, open, next: focusOpen, pick, count, work, keep };
}
// The question for a change that no longer fits: the preview, and the merged
// text of the file, or null when the paper stays as it is.
async function askMerge(file, { title, text, theirs, only, leave = 'Leave the paper as it is' }) {
  const v = mergeView([file], { theirs, theirsLabel: theirs[0].toUpperCase() + theirs.slice(1), only, changed: (done) => { if (done) $('#ask-actions').firstChild.focus({ preventScroll: true }); } });
  $('#askbox').mergeView = v;
  const wait = ask({ title, text, buttons: ['Take the merged text', leave], body: v.el, ready: () => !v.open() || !v.next() });
  if (!v.next()) $('#ask-actions').firstChild.focus({ preventScroll: true });
  const { choice } = await wait;
  $('#askbox').mergeView = null;
  return choice === 'Take the merged text' ? v.texts()[file.name] : null;
}
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || !/^[123]$/.test(e.key) || e.target.closest('input, textarea, select, [contenteditable=true]')) return;
  const box = topDialog(), v = box && box.mergeView;
  if (v && v.pick(+e.key)) { e.preventDefault(); e.stopPropagation(); }
}, true);

// ------------------------------------------ files that changed on disk
//
// The dialog and its other answers are in app.js.  EXT holds what the preview
// was made from: when the page or the disk has moved on since, the preview is
// made again and nothing is merged unseen.
const EXT = { view: null, files: [], gone: [], lost: [], asked: 0, ready: null };
{
  const many = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const key = (act) => { const k = keysOfAct(act)[0]; return k ? prettyChord(k) : act === 'undo' ? 'Undo' : 'Redo'; };
  async function read() {
    flushSource(); commit(false);
    const names = (PENDING_EXTERNAL || []).map(([n]) => n).filter((n) => fileOf(n));
    const send = () => fetch('/api/mergeview/texts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
      body: JSON.stringify({ files: names.map((n) => ({ name: n, base: fileOf(n).base, base_text: fileOf(n).disk })) }) });
    let r = await send();
    if (r.status === 403 && await renewToken()) r = await send();
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'the editor answered ' + r.status);
    flushSource(); commit(false);
    return names.map((n) => ({ name: n, ...d.files[n], mine: fileOf(n).text }));
  }
  const same = (a, b) => a.length === b.length && a.every((f, i) => f.name === b[i].name && f.mine === b[i].mine && f.hash === b[i].hash && !f.gone === !b[i].gone);

  // `moved`: the preview was made again since something changed under it
  async function refresh(moved) {
    const turn = ++EXT.asked;
    let got;
    try { got = await read(); } catch (e) {
      if (turn !== EXT.asked || !PENDING_EXTERNAL) return false;
      say(e instanceof TypeError ? 'No preview: the editor is not running. Start it again; your edits are still here.' : 'No preview: ' + e.message + '.');
      return false;
    }
    if (turn !== EXT.asked || !PENDING_EXTERNAL) return false;
    if (EXT.view && same(got, EXT.files)) return true;
    const old = EXT.view;
    EXT.files = got;
    EXT.gone = got.filter((f) => f.gone);
    EXT.lost = got.filter((f) => !f.gone && f.base === null);
    const files = got.filter((f) => !f.gone && f.base !== null).map((f) => ({ name: f.name, base: f.base, mine: f.mine, theirs: f.disk }));
    const v = EXT.view = mergeView(files, { theirsLabel: 'On disk', changed: (done) => { answers(); if (done) $('#external-merge').focus({ preventScroll: true }); } });
    if (old) v.keep(old.work);
    $('#external').mergeView = v;
    $('#external-preview').replaceChildren(v.el);
    answers();
    const why = [];
    if (moved) why.push('The text changed again meanwhile: this is the preview as it is now.');
    if (EXT.gone.length) why.push(`${EXT.gone.map((f) => f.name).join(', ')} is no longer on disk. Keep mine writes it again.`);
    if (EXT.lost.length) why.push(`${EXT.lost.map((f) => f.name).join(', ')}: the version your edits started from is no longer known, so nothing can be merged there.`);
    say(why.join(' '));
    // the first choice, or Merge, has the focus: one key answers
    const a = document.activeElement;
    if (!old || !a || a === document.body) { if (!v.next()) $('#external-merge').focus({ preventScroll: true }); }
    return !moved;
  }
  function say(text) { $('#external-why').textContent = text; $('#external-why').hidden = !text; }

  // what each answer does, with the numbers of this case
  function answers() {
    const v = EXT.view, c = v ? v.count : null, open = v ? v.open() : 0;
    const names = EXT.files.map((f) => f.name), it = names.length === 1 ? 'the file' : 'the files';
    const set = (id, text) => { $('#external-' + id + '-says').textContent = text; };
    const mine = c ? c.mine + c.clash + c.both : 0, theirs = c ? c.theirs + c.clash + c.both : 0;
    const my = !c || !mine ? 'your unsaved edits' : mine === 1 ? 'your 1 unsaved change' : `your ${mine} unsaved changes`;
    $('#external-count').textContent = !c ? 'Comparing the two versions…' : [
      `You changed ${many(mine, 'place')}, and ${it} on disk changed in ${theirs}.`,
      c.both ? `${many(c.both, 'change')} ${c.both === 1 ? 'is' : 'are'} the same on both sides.` : '',
      c.clash ? `In ${many(c.clash, 'place')} both changed the same words.` : 'All of it goes together.',
    ].filter(Boolean).join(' ');
    const none = !!v && !v.work.length;
    $('#external-merge').disabled = none;
    $('#external-merge').firstChild.textContent = open ? `Merge (${open} to choose)` : 'Merge';
    set('merge', none ? 'Not possible here.' : (open ? 'Choose above first. ' : '') + `Keeps both, as unsaved edits. Nothing is written until you save; ${key('undo')} takes it back.`);
    set('overwrite', `Saves your version now. ${!theirs ? 'What changed' : theirs === 1 ? 'The 1 change' : `The ${theirs} changes`} on disk ${theirs > 1 ? 'are' : 'is'} lost from ${it}, but kept in History.`);
    set('reload', `Drops ${my}. ${key('undo')} brings ${mine === 1 ? 'it' : 'them'} back.`);
    set('backup', `Drops ${mine === 1 ? 'it' : 'them'} too, after writing your version to a new file beside ${it}.`);
    set('later', 'Changes nothing. You go on editing, and the next save asks again.');
    $('#external-preview').hidden = !v || !v.work.length;
  }

  document.addEventListener('external-shown', () => {
    if ($('#external').hidden) return;
    if (EXT.view && !PENDING_EXTERNAL.every(([n]) => EXT.files.some((f) => f.name === n))) EXT.view = null;
    answers();
    EXT.ready = refresh(false);
  });
  new MutationObserver(() => {
    if (!$('#external').hidden) return;
    EXT.asked++; EXT.view = null; EXT.files = [];
    $('#external').mergeView = null;
    $('#external-preview').replaceChildren();
  }).observe($('#external'), { attributes: true, attributeFilter: ['hidden'] });

  async function merge() {
    if (!PENDING_EXTERNAL || merge.on) return;
    merge.on = true;
    try {
      // pressed before the preview was there: nothing is merged unseen
      if (!EXT.view) { await EXT.ready; if (EXT.view) EXT.view.next(); return; }
      if (!await refresh(true)) return;      // something moved: look again first
      if (EXT.view.open()) { EXT.view.next(); return; }
      const texts = EXT.view.texts(), names = Object.keys(texts), files = EXT.files;
      if (!names.length) return;
      const disk = {};
      for (const f of files) if (names.includes(f.name)) disk[f.name] = { text: texts[f.name], disk: f.disk, base: f.hash };
      const left = PENDING_EXTERNAL.filter(([n]) => !names.includes(n));
      closeExternal();
      takeDisk(disk);
      const y = viewAnchor(), caret = captureEditorState();
      if (DIFF.on) diffAgain(null); else { render(); restoreEditorState(caret); restoreAnchor(y); }
      refreshMerged(names);
      markEdited();
      writeDraft();
      toast(`Merged ${names.join(', ')}: save to keep it, ${key('undo')} takes it back`, 'ok');
      if (left.length) showExternal(left);
    } finally { merge.on = false; }
  }
  function refreshMerged(names) {
    if (!SRC.on) return;
    if (names.includes(SRC.name)) srcLoad(srcText(SRC.name));
    paintSource();
    drawSourceFiles();
  }
  $('#external-merge').onclick = merge;
}
