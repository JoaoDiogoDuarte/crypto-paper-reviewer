// Citing and referring by typing: "[@bellare game", \cite{bellare game and
// \cref{ in the text open a list at the cursor.  What is typed is the search,
// and it stays in the text until an entry is taken, so Esc leaves it as typed.
//
//   Enter        takes the entry (and the keys before it)
//   Ctrl+Enter   takes it and goes on: [@KEY; …  \cite{KEY, …
//   Tab          for a citation: the same words are looked up on the web
//
// The list itself is openList of typing.js; the online search and the entry
// written to the .bib are those of the Cite window (/api/online, /api/bibadd).
'use strict';
// The .bib files are searched as they are on the page, saved or not.
function bibFind(q, signal) {
  if (SRC.on) flushSource();
  const texts = {};
  for (const [n, f] of Object.entries({ ...FILES, ...SRC.extra })) if (/\.bib$/.test(n) && f && typeof f.text === 'string' && f.text !== f.disk) texts[n] = f.text;
  if (!Object.keys(texts).length) return fetch('/api/citefind?q=' + encodeURIComponent(q), { signal });
  return fetch('/api/citefind', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ q, texts }), signal });
}
// The same for a window that shows one answer: while a big .bib is read for the
// first time (seconds with cryptobib) it is asked again, until it is whole.
async function bibFindWhole(q, signal) {
  for (let t = 0; ; t++) {
    const r = await bibFind(q, signal);
    if (!r.ok || t > 200) return r;
    const d = await r.clone().json().catch(() => ({}));
    if (d.reading !== 'index' || (signal && signal.aborted)) return r;
    await new Promise((ok) => setTimeout(ok, 300));
    if (signal && signal.aborted) return r;
  }
}
{
  const OPEN = /(\[@|\\((?:no|full|foot|text|paren|auto)?cite[a-z]*|Cite[a-z]*|[cC]ref|v?ref|eqref|autoref)\*?((?:\[[^\][]*\]){0,2})\{)([^{}[\]]*)$/;
  const REFS = /^([cC]ref|v?ref|eqref|autoref)$/;
  // S: the citation or reference being typed. w: what typing() found; hits:
  // null while they are looked for; puts: labels to write; enter: Enter came first
  let S = null, left = null, seq = 0;

  // what is being typed before the cursor
  function typing() {
    const s = getSelection(), t = s.focusNode;
    if (!s.rangeCount || !s.isCollapsed || !t || t.nodeType !== 3 || quietDoc()) return null;
    const m = OPEN.exec(t.data.slice(Math.max(0, s.focusOffset - 300), s.focusOffset));
    if (!m || t.parentElement.closest('.chip, .hole, code, textarea') || !editableAt(selRange())) return null;
    const cmd = m[2] || 'cite', keys = m[4].split(/[,;]/), q = keys.pop();
    const from = s.focusOffset - m[0].length;
    if (m[1] === '[@' && /[\p{L}\p{N}\\]/u.test(t.data[from - 1] || '')) return null;
    return { t, from, to: s.focusOffset, cmd, at: m[1] === '[@', notes: m[3] || '', ref: REFS.test(cmd),
      keys: keys.map((k) => k.trim()).filter(Boolean), q: q.replace(/\u00a0/g, ' ').trim(), qAt: s.focusOffset - q.length };
  }
  const same = (a, b) => !!a && !!b && a.t === b.t && a.from === b.from;
  const isOpen = () => LIST.open && LIST.o.id === 'cite';
  function stop() { const kept = S && S.enter && S.enter.held; S = null; seq++; if (isOpen()) endSlash(); if (kept) typeHeld(kept); }
  // What is typed after an Enter that waits for the answer waits with it: at
  // once it would stand before the new paragraph, or in the citation.
  const typeHeld = (text) => { if (text) document.execCommand('insertText', false, text); };
  doc.addEventListener('beforeinput', (e) => {
    if (!S || !S.enter) return;
    if (e.inputType === 'insertText' && e.data) { e.preventDefault(); e.stopImmediatePropagation(); S.enter.held = (S.enter.held || '') + e.data; return; }
    const { more, held } = S.enter;             // anything else: not waited for any longer
    S.enter = null; stop();
    if (!more) insertBreak();
    typeHeld(held);
  }, true);

  // ------------------------------------------------------------- the entries

  // What can be referred to, with the numbers the page shows (those of the
  // last build may be older, or not there yet).
  function labels() {
    const all = collectLabels(), shown = [...paperItems('results'), ...paperItems('contents')], used = new Set();
    for (const l of all) {
      const it = shown.find((x) => !used.has(x) && (l.key ? x.key === l.key : !x.key && x.seg === l.seg && !!x.chip === (l.type !== 'section') && (!x.chip || x.env === l.type)));
      if (!it) continue;
      used.add(it);
      const num = it.chip ? (/\s([\dA-Z][\d.A-Z]*)(?= \(|$)/.exec(it.text) || [])[1] : it.num;
      if (num) l.num = num;
      if (it.chip) { l.head = it.text; const title = /\((.*)\)$/.exec(it.text); l.bold = title && l.text.startsWith(title[1]) ? title[1] : it.text; }
    }
    return all;
  }

  function refRows(w) {
    const eqOnly = w.cmd === 'eqref', words = w.q.toLowerCase().split(/\s+/).filter(Boolean);
    const rank = (l) => (l.key ? 0 : 0.5) + (words.length && !words.every((x) => ` ${l.name} ${l.type} ${l.num} ${l.key.replace(/[:_-]/g, ' ')}`.toLowerCase().includes(' ' + x)) ? 1 : 0);
    return S.labels.filter((l) => (!eqOnly || l.type === 'equation') && !w.keys.includes(l.key || '\0') && !S.puts.some((p) => p.l === l) &&
      words.every((x) => `${l.name} ${l.type} ${l.num} ${l.key} ${l.text}`.toLowerCase().includes(x)))
      .map((l) => [rank(l), l]).sort((a, b) => a[0] - b[0]).slice(0, 60).map(([, l]) => ({ l,
        label: l.head || l.name + (l.num && l.num !== '?' ? ' ' + l.num : '') + (l.type === 'section' && l.text ? ' ' + l.text : ''),
        sub: l.type === 'section' ? '' : l.head && l.text.startsWith(l.bold) ? l.text.slice(l.bold.length).replace(/^[\s.:]+/, '') : l.text, hint: l.key || (l.bare ? 'gets a number and a label' : 'gets a label') }));
  }
  const citeRow = (h) => (h.id === undefined ? { h, label: cleanTex(h.title) || h.key, hint: h.key,
    sub: [cleanTex(h.authors), h.year, h.cited ? 'cited here' : ''].filter(Boolean).join(' · ') }
    : { h, label: cleanTex(h.title), hint: h.have || h.key,
      sub: [cleanTex(h.authors), [h.venue, h.year].filter(Boolean).join(' '), h.have ? 'in your bibliography' : 'new, added to your .bib'].filter(Boolean).join(' · ') });

  async function search(w) {
    // one question at a time: the words typed meanwhile are asked next
    if (S.busy && !S.web && w.q) { S.next = true; S.hits = null; return; }
    const mine = ++seq, web = S.web, me = S;
    S.q = w.q; S.hits = null;
    if (!w.q) { S.hits = []; if (!S.warm) { S.warm = true; fetch('/api/citefind?q=').catch(() => null); } draw(); return; }     // (the index is read meanwhile)
    const late = setTimeout(() => { if (mine === seq && S) { S.late = true; draw(); } }, web ? 0 : 250);
    let res = null, err = '';
    if (!web) me.busy = true;
    try {
      const r = await (web ? fetch('/api/online?q=' + encodeURIComponent(w.q)) : bibFind(w.q));
      res = await r.json();
      if (!r.ok) { err = res.error || 'the search failed'; res = null; }
    } catch (e) { err = 'the search failed'; }
    clearTimeout(late);
    if (!web) me.busy = false;
    if (S === me && me.next) { me.next = false; search(S.w); return; }
    if (mine !== seq || !S) return;
    S.late = false;
    if (web) S.hits = res || []; else { S.hits = [...bibitems(w.q), ...(res ? res.hits : [])]; S.crypto = !!res && res.crypto; S.reading = res ? res.reading : ''; }
    S.err = err;
    // nothing has these words, and a sentence goes on: it is text that begins with "[@"
    if (!web && !S.hits.length && !S.reading && !S.enter && !w.keys.length && (w.q.split(/\s+/).length > 5 || /[.:;!?]\s/.test(w.q))) { left = { t: w.t, from: w.from }; stop(); return; }
    draw();
    // Enter came before the answer: with nothing to take it is an Enter in the text
    if (S && S.enter) { const e = S.enter; S.enter = null; if (LIST.rows.length) Promise.resolve(take(LIST.rows[LIST.active], e.more)).then(() => typeHeld(e.held)); else { if (!e.more) { stop(); insertBreak(); } typeHeld(e.held); } }
    // cryptobib was still being read: look again
    if (S && S.reading === 'index') setTimeout(() => { if (mine === seq && S) { const w2 = S.w; search(w2); } }, 700);
  }

  // ---------------------------------------------------------------- the list

  const key = (k, what) => { const s = el('span', 'cite-key'); s.append(el('kbd', '', k), ' ' + what); return s; };
  function draw() {
    const w = S.w, rows = w.ref ? refRows(w) : (S.hits || []).filter((h) => !w.keys.includes(h.have || h.key)).map(citeRow);
    const where = S.crypto ? 'your .bib or cryptobib' : 'your .bib', foot = [];
    const say = (t, cls = '') => foot.push(el('div', 'cite-say' + cls, t));
    if (S.adding) say('Adding it to your .bib…');
    else if (w.ref) {
      if (!rows.length) say(w.q ? 'Nothing in the paper has this number, name or label.' : 'Nothing in the paper to refer to yet.');
    } else if (S.err) say((S.web ? 'Crossref and arXiv: ' : '') + S.err, ' bad');
    else if (!w.q) say(w.keys.length ? 'Type for another one, or Enter cites.' : 'Type a name, a word of the title or a year.');
    else if (S.web) { if (!S.hits) say('Searching Crossref and arXiv…'); else if (!rows.length) say('Nothing on Crossref or arXiv.'); }
    else if (S.hits) {
      if (S.reading === 'index') say('cryptobib is being read for the first time. These are from your .bib.');
      else if (S.reading === 'fetch') say('cryptobib is still being downloaded. These are from your .bib.');
      else if (!rows.length) say(`Nothing in ${where}.`);
    } else if (S.late) say('Searching…');
    if (!w.ref && w.q && !S.web && !S.adding) {
      const b = el('button', 'cite-web'); b.type = 'button'; b.tabIndex = -1;
      b.append(el('span', '', 'Search Crossref and arXiv (sends them these words)'), el('kbd', '', 'Tab'));
      b.onmousedown = (e) => { e.preventDefault(); online(); };
      foot.push(b);
    }
    const keys = el('div', 'cite-keys');
    if (rows.length || (w.keys.length && !w.q)) keys.append(key('↵', w.ref ? 'refer' : 'cite'));
    if (rows.length && !/^(v?ref|eqref|autoref)$/.test(w.cmd)) keys.append(key('Ctrl ↵', 'several'));
    if (S.web) keys.append(key('Tab', where));
    keys.append(key('Esc', 'leave as typed'));
    keys.append(key(keyOfAct(w.ref ? 'cite' : 'ref'), w.ref ? 'papers' : 'labels'));
    foot.push(keys);
    // while the next answer is on its way the last one stays, so the list does not jump
    const shown = !w.ref && !S.hits && !S.late && !S.adding && isOpen() ? LIST.rows : rows;
    const r = document.createRange();
    r.setStart(w.t, w.from); r.setEnd(w.t, Math.min(w.to, w.t.data.length));
    paint('typed-mark', r);
    const first = document.createRange(); first.setStart(w.t, w.from); first.setEnd(w.t, w.from + 1);
    // the entry marked stays marked when the same words are looked for again
    const was = isOpen() && S.drawn === w.q ? LIST.rows[LIST.active] : null, active = was ? Math.max(0, shown.findIndex((x) => x.hint === was.hint && x.label === was.label)) : 0;
    S.drawn = w.q;
    openList({ id: 'cite', cls: 'cites', active, up: isOpen() ? LIST.o.up : undefined, rows: shown, foot, key: onKey, pick: (row, e) => take(row, !!(e && e.ctrlKey)),
      at: () => { if (!w.t.isConnected) return null; const b = first.getBoundingClientRect(); return { x: b.left, y: b.top, h: b.height }; } });
  }
  function online() { S.web = !S.web; S.err = ''; search(S.w); }

  function onKey(e) {
    if (!S || S.adding) return e.key !== 'Escape' ? !/^(Control|Shift|Alt|Meta)$/.test(e.key) && e.key.length > 1 : (stop(), true);
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') { left = { t: S.w.t, from: S.w.from }; stop(); return true; }
    if (e.key === 'Tab' && !mod && !e.altKey && !S.w.ref) { if (S.w.q) online(); return true; }
    const w = S.w;
    if (e.key === (w.at ? ']' : '}') && !mod) return shut(w);
    if (e.key !== 'Enter' || e.altKey || e.shiftKey) return false;
    if (!w.q && !mod && !LIST.active && (w.keys.length || !w.ref)) {       // the keys before it are all
      if (!w.keys.length) return false;
      put(w, w.keys);
      return true;
    }
    if (!w.ref && !S.hits) { S.enter = { more: mod }; return true; }        // as soon as they are found
    if (LIST.rows.length) { take(LIST.rows[LIST.active], mod); return true; }
    stop();             // nothing to take: what was typed stays, and Enter does what it does in the text
    return mod;
  }

  // ] or } typed: the keys are written out.  "]" makes a citation of keys that
  // exist; anything else in brackets stays text.
  function shut(w) {
    if (S.puts.length && !w.q) { put(w, w.keys); return true; }
    if (!w.at) return false;
    if (!w.q) { if (!w.keys.length) return false; put(w, w.keys); return true; }
    if (!S.hits || !S.hits.some((h) => h.key === w.q)) return false;
    put(w, [...w.keys, w.q]);
    return true;
  }

  // -------------------------------------------------------------- it is taken

  async function take(row, more) {
    if (!S || !row) return;
    const w = S.w;
    let k;
    if (w.ref) {
      const l = row.l;
      k = l.key;
      if (!k) {
        k = labelFor(l);
        for (let i = 2; S.puts.some((p) => p.key === k); i++) k = k.replace(/(-\d+)?$/, '-' + i);
        S.puts.push({ l, key: k });
      }
      S.types[k] = l;
      if (/^(v?ref|eqref|autoref)$/.test(w.cmd)) more = false;
    } else {
      const h = row.h;
      k = h.have || h.key;
      if (h.id !== undefined && !h.have) {
        const mine = S;
        S.adding = true; draw();
        let err = '';
        try {
          const r = await fetch('/api/bibadd', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ source: h.source, id: h.id, key: k }) });
          const res = await r.json();
          if (!r.ok) err = res.error || 'it could not be added';
        } catch (e) { err = 'it could not be added'; }
        if (!err) toast(`Added ${k} to your .bib`, 'ok');
        if (S !== mine || !isOpen()) { if (S === mine) { S.adding = false; stop(); } return; }     // left meanwhile: the entry is there, the text is as typed
        S.adding = false;
        if (err) { S.err = err; draw(); return; }
      }
    }
    if (!w.t.isConnected || !w.t.data.slice(w.from, w.to).trim()) { stop(); return; }
    if (!more) { put(w, [...w.keys, k]); return; }
    // the key takes the place of the words, and the list is there for the next
    const text = k + (w.at ? '; ' : ', ');
    getSelection().setBaseAndExtent(w.t, w.qAt, w.t, w.to);
    S.web = false; S.q = null;
    document.execCommand('insertText', false, text);
  }
  // What was typed becomes the command, in one step of undo.
  function put(w, keys) {
    const puts = S.puts.filter((p) => keys.includes(p.key)), types = S.types;
    stop();
    keys = [...new Set(keys)];
    const l = types[keys[0]];
    let src;
    if (w.cmd === 'cref' && DOC.cref && DOC.cref.loaded === false && l) src = keys.map((k) => (types[k] && types[k].type === 'equation' ? `\\eqref{${k}}` : `${types[k] ? types[k].name : 'Section'}~\\ref{${k}}`)).join(' and ');
    else if (w.cmd === 'cref' && l && keys.length === 1 && l.type === 'equation') src = `\\eqref{${keys[0]}}`;
    else src = `\\${w.cmd}${w.notes}{${keys.join(',')}}`;
    fire(() => {
      const t = w.t;
      let a = w.from, b = w.to;
      // (the bracket that was closed by itself)
      const s = getSelection(), on = s.focusNode === t && s.focusOffset > b ? s.focusOffset - b : 0;     // typed on while it was looked for
      if (PAPER_PAIRS && t.data[b] === (w.at ? ']' : '}')) b++;
      // a tie before it, where the paper's rule wants one
      const name = /^\\([A-Za-z]+)/.exec(src);
      if (name && (((DOC.config || {}).house_rules || {}).tie_before || []).includes(name[1])) {
        const m = /[A-Za-z0-9.]([ \u00a0]+)$/.exec(t.data.slice(0, a));
        if (m) { a -= m[1].length; src = '~' + src; }
      }
      const frag = document.createDocumentFragment();
      renderTokens(L.tokenize(src), frag, {});
      const last = frag.lastChild, r = document.createRange();
      r.setStart(t, a); r.setEnd(t, b);
      r.deleteContents();
      r.insertNode(frag);
      const host = last.parentElement.closest('[contenteditable=true]');
      host.focus({ preventScroll: true });
      if (on && last.nextSibling && last.nextSibling.nodeType === 3) caretTo(last.nextSibling, Math.min(on, last.nextSibling.data.length)); else setCaretAfter(last);
      if (!puts.length) return;
      // the labels go into their blocks, the last of a block first
      structural(() => {
        for (const p of [...puts].sort((x, y) => y.l.n - x.l.n)) { const u = unlabelledIn(p.l.seg, p.l.seg.src)[p.l.n]; if (u) p.l.seg.src = u.put(p.key); }
      }, false);
      const c = [...document.querySelectorAll('#doc [contenteditable=true] .chip.ref')].filter((x) => x.dataset.src.includes(keys[keys.length - 1])).pop();
      if (c) { c.closest('[contenteditable=true]').focus({ preventScroll: true }); setCaretAfter(c); }
    });
    if (puts.length) toast(puts.length === 1 ? `${puts[0].l.name} has the label ${puts[0].key} now` : 'They have labels now', 'ok');
  }

  // ---------------------------------------------------------- while it is typed

  doc.addEventListener('input', (e) => {
    if (S && S.adding) return;
    // (most letters end here)
    const s = getSelection(), n = s.focusNode;
    if (!S && !(n && n.nodeType === 3 && /[@{]/.test(n.data.slice(Math.max(0, s.focusOffset - 300), s.focusOffset)))) return;
    const w = typing();
    if (!w || !w.t.isConnected) { stop(); return; }
    if (left && !same(left, w)) left = null;
    if (left) return;
    if (!S || !same(S.w, w)) {
      if (w.q.length > 60) return;           // text that happens to stand after an old "[@"
      if (LIST.open && LIST.o.id !== 'cite') endSlash();
      S = { w, web: false, hits: [], puts: [], types: {}, labels: w.ref ? labels() : [], q: null, crypto: false, reading: '', err: '' };
    }
    if (S.enter) return;
    S.w = w;
    if (w.ref) { draw(); return; }
    if (S.web && w.q !== S.q) S.web = false;      // other words: first in the paper's own
    if (w.q === S.q) draw(); else search(w);
  });
  document.addEventListener('selectionchange', () => {
    if (!S || S.adding || S.enter) return;
    const w = typing();
    if (!w || !same(S.w, w)) stop();
    else if (!isOpen()) stop();
  });
}
