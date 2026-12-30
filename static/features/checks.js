// The panel Checks: what checks-core.js finds in the paper, two games side by
// side, and the bound of a theorem beside the hops of its proof.  It reads
// the texts of the page (with edits not saved yet) and changes none of them.
'use strict';
const CHECKS = {
  box: null, res: null, have: {}, extra: null, extraVer: null, settings: { off: [], ignored: [] }, view: 'list',
  text: '', timer: 0, open: null, at: null, step: new Map(), games: [null, null], back: false,
  folded: new Set(['macro-unused', 'cite-unused', 'label-unused']),
};
{
  const C = CHECKS, KIND = new Map(PaperChecks.KINDS.flatMap(([, list]) => list));
  const VIEWS = [['list', 'Findings'], ['games', 'Compare games'], ['bounds', 'Bounds']];

  const texts = () => Object.fromEntries(Object.entries(FILES).filter(([n]) => !/\.bib$/.test(n)).map(([n, f]) => [n, f.text || '']));
  const stamp = () => Object.entries(FILES).map(([n, f]) => n + '\0' + (f.text || '')).join('\0') + (SRC.extra ? Object.entries(SRC.extra).filter(([n]) => /\.bib$/.test(n)).map(([n, f]) => n + f.text).join('\0') : '');

  // whether a .bib or a .sty is another on disk than when it was read
  async function moved() {
    const r = C.extra && await fetch('/api/checks/stamp').then((x) => (x.ok ? x.json() : null)).catch(() => null);
    return !!r && r.stamp !== C.extra.stamp;
  }
  async function run(quiet = false, again = false) {
    if (!DOC) return;
    if (!quiet) commit(false);
    if (again || !C.extra || C.extraVer !== AUXVER || C.path !== DOC.path) {
      const ver = AUXVER, r = await fetch('/api/checks').catch(() => null);
      if (r && r.ok) { C.extra = await r.json(); C.settings = C.extra.settings; C.extraVer = ver; C.path = DOC.path; }
      else { C.extra = C.extra || { bib: {}, missing: ['?'], sty: {} }; const said = TROUBLE.key.unread; if (!r) toast('The editor is not running: start it again', 'error'); else setTimeout(() => { if (!said && !TROUBLE.key.unread) toast('The checks could not read the bibliography', 'error'); }, 2500); }   // (a file that is gone is said by its name)
    }
    await besideNow(Object.keys(C.extra.bib));
    C.text = stamp();
    const bib = { ...C.extra.bib };
    for (const n of Object.keys(bib)) if (SRC.extra && SRC.extra[n] && !SRC.extra[n].truncated) bib[n] = SRC.extra[n].text;
    C.have = { ...bib, ...texts() };        // (what the places of the findings are offsets of)
    C.res = PaperChecks.run({ files: texts(), main: DOC.main, resolve: DOC.resolve, theorems: DOC.theorems || {}, bib, bibMissing: C.extra.missing, bbl: DOC.bib || {}, sty: C.extra.sty });
    C.when = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    if (C.res.errors) console.warn('checks: ' + C.res.errors.join('\n'));
    draw();
  }
  // again after an edit, once the writer pauses, while the panel is open
  function watch() {
    clearInterval(C.timer);
    let turn = 0;
    C.timer = setInterval(async () => {
      if (PANELS.shown !== 'checks' || DIFF_SHOWN || Date.now() - lastTyping < 1200 || !DOC) return;
      if (++turn % 4 === 0 && await moved()) run(false, true);
      else if (stamp() !== C.text || C.extraVer !== AUXVER || C.path !== DOC.path) { C.text = stamp(); run(); }
    }, 700);
  }

  // ---------------------------------------------------------- the findings
  const live = () => (C.res ? C.res.findings.filter((f) => !C.settings.off.includes(f.kind) && !C.settings.ignored.includes(f.id)) : []);
  const inOrder = () => { const l = live(); return [...KIND.keys()].flatMap((k) => l.filter((f) => f.kind === k)); };
  async function keep() {
    const r = await fetch('/api/checks', { method: 'POST', headers: { 'X-Token': TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(C.settings) }).catch(() => null);
    if (!r || !r.ok) toast('This choice could not be saved', 'error');
  }
  function ignore(f, focus = true) {
    const list = inOrder(), i = list.indexOf(f), next = list[i + 1] || list[i - 1];
    C.settings.ignored = [...C.settings.ignored, f.id];
    C.at = next ? next.id : null;
    draw(); if (focus) focusAt(); keep();
  }
  // The correction of a finding, as one undo step: only the words it is about.
  function fix(f) {
    if (SRC.on) flushSource(); else commit(false);
    const texts = {};
    for (const e of [...f.fix.edits].sort((a, b) => b.at - a.at)) {
      const t = texts[e.file] === undefined ? FILES[e.file] && FILES[e.file].text : texts[e.file];
      if (t === undefined || t.slice(e.at, e.end) !== e.was) { toast('The text changed meanwhile: look at the finding again', 'error'); run(); return false; }
      texts[e.file] = t.slice(0, e.at) + e.to + t.slice(e.end);
    }
    const n = f.fix.edits.length;
    applyTexts(texts, n === 1 ? 'Changed.' : `Changed in ${n} places.`);
    return true;
  }
  function turn(kind, off) {
    C.settings.off = C.settings.off.filter((k) => k !== kind).concat(off ? [kind] : []);
    draw(); keep();
  }
  // `code` in a sentence, and the numbers of games as subscripts
  function say(text, into) {
    text.split('`').forEach((t, i) => {
      if (i % 2) {
        // a formula is shown as one, its LaTeX only where it cannot be
        const m = /^\$[^]*\$$/.test(t) && el('span', 'check-maths');
        if (m) typesetInto(t, m, false);
        const good = m && !m.classList.contains('bad') && !m.querySelector('.katex-error, [style*="#cc0000"], [style*="rgb(204, 0, 0)"]');
        into.append(good ? m : el('code', '', m ? t.slice(1, -1) : t));
      }
      else t.split(/(?<=\b[A-Za-z]+)_(\d+)/).forEach((x, k) => { if (x) into.append(k % 2 ? el('sub', '', x) : document.createTextNode(x)); });   // G_1
    });
    return into;
  }
  const lineAt = (p) => {
    return (C.have[p.file] || '').slice(0, p.at).split('\n').length;
  };

  // The block of the page that holds an offset of a file, or null
  function blockAt(p) {
    const f = FILES[p.file];
    if (!f || !f.segs) return null;
    let at = 0;
    for (const s of f.segs) {
      const n = segSource(s, [], null, false).length;
      if (p.at < at + n) return s.el && s.el.isConnected && s.el.getClientRects().length ? s : null;
      at += n;
    }
    return null;
  }
  async function go(p, source = false) {
    if (DIFF.on && leaveDiff()) return;
    if (SRC.on) flushSource(); else commit(false);
    const now = textNow(p.file), at = placeNow(C.have[p.file], now, p.at);
    if (at < 0) { toast('This place has changed meanwhile', 'error'); return; }
    p = { ...p, at }; const line = now.slice(0, at).split('\n').length;
    const seg = source || SRC.on ? null : blockAt(p);
    if (!seg) {
      navPush();
      if (!SRC.on) await toggleSource(true);
      await openSourceFile(p.file, line, null, p.at);
      const row = $('#srchl') && $('#srchl').children[line - 1];
      if (row) { row.classList.add('defflash'); setTimeout(() => row.classList.remove('defflash'), 1600); }
      return;
    }
    if (anchorHold) anchorHold();
    navPush();
    seg.el.scrollIntoView({ block: seg.el.offsetHeight > innerHeight * 0.7 ? 'start' : 'center' });
    if (['para', 'quote', 'heading'].includes(seg.kind) && seg.edit) { try { setPaperCaret(seg, p.at); } catch (e) { /* the block is shown */ } }
    seg.el.classList.remove('boxflash'); void seg.el.offsetWidth; seg.el.classList.add('boxflash');
    setTimeout(() => seg.el.classList.remove('boxflash'), 1600);
  }
  const textNow = (name) => (FILES[name] ? FILES[name].text : SRC.extra[name] ? SRC.extra[name].text : C.have[name] || '');
  // The findings of the texts as they are now: f as it is found again, or null
  async function current(f, tell = true) {
    if (SRC.on) flushSource(); else commit(false);
    const other = await moved();
    if (other || stamp() !== C.text) await run(false, other);
    const same = C.res.findings.find((x) => x.id === f.id && x.text === f.text) || C.res.findings.find((x) => x.id === f.id);
    if (!same && tell) toast('This is no longer found in the paper', 'ok');
    return same || null;
  }
  // each time to the next place of the finding
  async function visit(f, source = false) {
    f = await current(f);
    if (!f) return;
    const k = C.at === f.id && C.step.has(f.id) ? (C.step.get(f.id) + 1) % f.places.length : 0;
    C.at = f.id; C.step.set(f.id, k);
    for (const b of C.box.querySelectorAll('.check-go')) mark(b);
    return go(f.places[k], source);
  }
  const goButton = (id) => [...C.box.querySelectorAll('.check-go')].find((b) => b.dataset.id === id);
  function focusAt() { const b = goButton(C.at) || C.box.querySelector('.check-go'); if (b) b.focus(); }
  function mark(b) {
    const f = b.finding, here = f.id === C.at;
    b.closest('.check').classList.toggle('current', here);
    const p = f.places[here ? C.step.get(f.id) || 0 : 0];
    b.querySelector('.check-place').textContent = `${p.file}, line ${lineAt(p)}` + (f.places.length > 1 ? ` · ${here && C.step.has(f.id) ? C.step.get(f.id) + 1 + ' of ' : ''}${f.places.length} places` : '');
  }

  function drawList(into) {
    const all = live(), n = all.length;
    const bad = all.filter((f) => PaperChecks.SERIOUS.has(f.kind)).length;
    if (!n) into.append(el('p', 'check-none', `Nothing ${C.res.findings.length ? 'left ' : ''}to look at. The checks last ran at ${C.when}.`));
    else into.append(el('p', 'check-sum', `${bad || 'None'} serious${n > bad ? `, ${n - bad} more that may be as you want ${n - bad === 1 ? 'it' : 'them'}` : ''}.`));
    for (const [title, kinds] of PaperChecks.KINDS) {
      const some = kinds.filter(([k]) => all.some((f) => f.kind === k));
      if (!some.length) continue;
      into.append(el('h3', '', title));
      for (const [kind, name] of some) {
        const list = all.filter((f) => f.kind === kind), group = el('section', 'check-group'), head = el('div', 'check-head');
        const fold = el('button', 'check-fold', `${name} (${list.length})`), off = el('button', 'check-off', 'Turn off');
        const items = el('div', 'check-list');
        const closed = C.folded.has(kind);
        fold.setAttribute('aria-expanded', String(!closed)); items.hidden = closed;
        fold.onclick = () => {
          if (!C.folded.delete(kind)) C.folded.add(kind);
          items.hidden = C.folded.has(kind); fold.setAttribute('aria-expanded', String(!items.hidden));
        };
        off.title = 'Turn this check off for this paper';
        off.setAttribute('aria-label', `Turn off: ${name}`);
        off.onclick = () => turn(kind, true);
        head.append(fold, off);
        if (list.length > 1 && UNUSED.can(list[0])) {
          const all = el('button', 'check-all', `Delete all ${list.length}${kind === 'label-unused' ? ' labels' : ''}…`);
          all.title = 'The list is shown first';
          all.onclick = () => UNUSED.run(list);
          items.append(all);
        }
        for (const f of list) {
          const row = el('div', 'check'), b = el('button', 'check-go'), x = el('button', 'check-x', '×');
          b.finding = f; b.dataset.id = f.id;
          b.append(say(f.text, el('span', 'check-text')), el('span', 'check-place'));
          b.title = 'Click: go there. Ctrl+click: in the source. Again: the next place';
          b.onclick = (e) => visit(f, e.ctrlKey || e.metaKey);
          x.title = 'Ignore this finding (Delete)'; x.setAttribute('aria-label', 'Ignore this finding');
          x.onclick = () => ignore(f);
          row.append(b, x);
          if (UNUSED.can(f)) {
            const c = el('button', 'check-pair', f.kind === 'label-unused' ? 'Delete the label' : 'Delete');
            c.title = 'It is looked for again in all files first. Ctrl+Z takes it back';
            c.setAttribute('aria-label', `${c.textContent}: ${f.text.replace(/`/g, '')}`);
            c.onclick = () => UNUSED.run([f]);
            row.append(c);
          }
          if (f.same) {
            const box = el('div', 'check-same');
            for (const s of f.same) {
              const c = el('button', 'check-pair', `Use ${s.name}`);
              c.title = s.why || 'Everywhere: the places are shown first';
              c.onclick = () => UNUSED.unify(f, s.name);
              box.append(c);
            }
            row.append(box);
          } else if (f.fix) {
            const c = el('button', 'check-pair', f.fix.label);
            c.title = 'Changes the text, as one edit: Ctrl+Z takes it back';
            c.onclick = () => { if (fix(f)) run().then(focusAt); };
            row.append(c);
          }
          if (f.pair) {
            const c = el('button', 'check-pair', 'Compare');
            c.title = 'Show the two games side by side';
            c.onclick = () => { C.games = f.pair.map((i) => C.res.units[i].name); show('games'); };
            row.append(c);
          }
          items.append(row);
          mark(b);
        }
        group.append(head, items);
        into.append(group);
      }
    }
    drawHidden(into);
  }
  // what was turned off or ignored, and the way back
  function drawHidden(into) {
    const gone = C.res.findings.filter((f) => C.settings.ignored.includes(f.id) && !C.settings.off.includes(f.kind)), off = C.settings.off.filter((k) => KIND.has(k));
    if (!gone.length && !off.length) return;
    const d = el('details', 'check-hidden'), s = el('summary', '', [gone.length ? `${gone.length} ignored` : '', off.length ? `${off.length} turned off` : ''].filter(Boolean).join(', '));
    d.open = C.back;
    d.ontoggle = () => { C.back = d.open; };
    d.append(s);
    const row = (node, label, fn) => { const r = el('div', 'check'), b = el('button', 'check-return', label); b.onclick = fn; r.append(node, b); d.append(r); };
    for (const k of off) row(el('span', 'check-text', KIND.get(k)), 'Turn on', () => turn(k, false));
    for (const f of gone) row(say(f.text, el('span', 'check-text')), 'Bring back', () => { C.settings.ignored = C.settings.ignored.filter((i) => i !== f.id); draw(); keep(); });
    into.append(d);
  }

  // ---------------------------------------------------------- two games
  function pick() {
    const us = C.res.units, at = C.games.map((n) => us.findIndex((u) => u.name === n));
    if (at[0] < 0 || at[1] < 0) { const p = C.res.pairs[0] || [0, Math.min(1, us.length - 1)]; C.games = p.map((i) => us[i].name); return p; }
    return at;
  }
  function gameCell(u, k, row) {
    const c = el('div', 'cg-line');
    if (k < 0) { c.classList.add('cg-gap'); return c; }
    const l = u.lines[k];
    if (l.head) c.classList.add('cg-head');
    c.append(el('span', 'cg-sign', row), el('span', 'cg-no', l.no ? String(l.no) : ''));
    const t = el('span', 'cg-text');
    t.style.paddingLeft = u.depth[k] * 1.1 + 'em';
    try { showGameLine(l.g, l.l, t); } catch (e) { t.textContent = l.src; }
    if (!t.textContent) t.textContent = l.src;
    c.append(t);
    return c;
  }
  function depths(u) {
    let d = 0;
    u.depth = u.lines.map((l) => {
      if (BLOCK_CLOSE.has(l.kind) || /^(?:Else|ElsIf)$/.test(l.kind)) d = Math.max(0, d - 1);
      const now = d;
      if (BLOCK_OPEN.has(l.kind) || /^(?:Else|ElsIf)$/.test(l.kind)) d++;
      return now;
    });
  }
  function drawGames(into) {
    const us = C.res.units;
    if (us.length < 2) { into.append(el('p', 'check-none', us.length ? 'The paper has one game, so there is nothing to compare.' : 'No games found. The checks read algorithmic, gameenv, \\procedure and \\pseudocode.')); return; }
    const at = pick(), bar = el('div', 'cg-bar');
    const pairAt = C.res.pairs.findIndex(([a, b]) => a === at[0] && b === at[1]);
    if (C.res.pairs.length) {
      const move = (d) => { const p = C.res.pairs[(pairAt < 0 ? (d > 0 ? 0 : C.res.pairs.length - 1) : pairAt + d)]; C.games = p.map((i) => us[i].name); draw(); C.box.querySelector(d < 0 ? '.cg-prev' : '.cg-next').focus(); };
      const a = el('button', 'cg-prev', '‹ Previous hop'), b = el('button', 'cg-next', 'Next hop ›');
      a.disabled = pairAt === 0; b.disabled = pairAt === C.res.pairs.length - 1;
      a.onclick = () => move(-1); b.onclick = () => move(1);
      bar.append(a, el('span', 'cg-count', pairAt < 0 ? '' : `${pairAt + 1} of ${C.res.pairs.length}`), b);
      into.append(bar);
    }
    const grid = el('div', 'cg-grid');
    at.forEach((i, side) => {
      const h = el('div', 'cg-pick'), s = el('select');
      s.setAttribute('aria-label', side ? 'The game at the right' : 'The game at the left');
      us.forEach((u, k) => { const o = el('option', '', u.name); o.value = k; s.append(o); });
      s.value = i;
      s.onchange = () => { C.games[side] = us[+s.value].name; draw(); C.box.querySelectorAll('.cg-pick select')[side].focus(); };
      const b = el('button', '', 'Show in the paper');
      b.onclick = () => { show('list'); go(us[i].pos); };    // (the wide panel would cover it)
      h.append(s, b);
      grid.append(h);
    });
    const [a, b] = at.map((i) => us[i]);
    depths(a); depths(b);
    let n = 0;
    for (const [x, y, same] of PaperChecks.align(a.lines.map((l) => l.key), b.lines.map((l) => l.key))) {
      const heads = x >= 0 && y >= 0 && a.lines[x].head && b.lines[y].head, differs = !same && !heads;
      if (differs) n++;
      for (const c of [gameCell(a, x, differs ? '−' : ''), gameCell(b, y, differs ? '+' : '')]) { if (differs) c.classList.add('cg-diff'); grid.append(c); }
    }
    const sum = el('p', 'cg-sum', n ? `${n} line${n === 1 ? ' differs' : 's differ'}. Colours and boxes are not compared.` : 'The two games have the same lines. Colours and boxes are not compared.');
    sum.setAttribute('aria-live', 'polite');
    into.append(sum, grid);
  }

  // ---------------------------------------------------------- bounds
  function drawBounds(into) {
    const bs = C.res.bounds;
    if (!bs.length) { into.append(el('p', 'check-none', 'No bound to compare. The checks look for a claim such as Adv(A) ≤ … whose proof bounds the difference of consecutive games, |Pr[G_0] − Pr[G_1]| ≤ ….')); return; }
    const tex = (t) => { const s = el('span', 'check-tex'); try { renderTokens(L.tokenize('$\\displaystyle ' + t + '$'), s, {}); } catch (e) { s.textContent = t; } return s; };
    const list = (ts, no) => { const d = el('div', 'cb-terms'); if (!ts.length) d.append(el('span', 'cb-zero', 'nothing')); for (const t of ts) { const r = el('div', t.found ? '' : 'cb-missing'); r.append(tex(t.tex)); if (!t.found) r.append(el('span', 'cb-note', no)); d.append(r); } return d; };
    for (const b of bs) {
      const s = el('section', 'cb'), h = el('button', 'cb-title');
      say(`${b.what}${b.label ? ` \`${b.label}\`` : ''}${b.title ? ` (${b.title})` : ''}`, h);
      h.title = 'Go to it'; h.onclick = () => go(b.place);
      const t = el('div', 'cb-grid');
      const left = el('div', 'cb-step', 'Bound');
      t.append(left, list(b.terms, b.whole ? 'in no hop' : 'not read in a hop'));
      for (const x of b.hops) {
        const g = say(x.to === null ? `${b.fam}_${x.from}` : `${b.fam}_${x.from} → ${b.fam}_${x.to}`, el('button', 'cb-step'));
        g.title = 'Go to this step of the proof'; g.onclick = () => go(x.at);
        t.append(g, list(x.terms, 'not in the bound'));
      }
      s.append(h, t);
      if (!b.whole) s.append(el('p', 'small', 'Not every hop of this proof could be read.'));
      into.append(s);
    }
  }

  // ---------------------------------------------------------- the panel
  function show(view) { C.view = view; draw(); const t = C.box.querySelector('.check-views [aria-pressed=true]'); if (t) t.focus(); }
  function draw() {
    const box = C.box;
    if (!C.res) return;
    setPanelBadge('checks', live().filter((f) => PaperChecks.SERIOUS.has(f.kind)).length);
    if (!box || PANELS.shown !== 'checks') return;
    const top = box.scrollTop, had = box.contains(document.activeElement) && document.activeElement, id = had && had.dataset.id;
    box.textContent = '';
    $('#panel').classList.toggle('checks-wide', C.view === 'games' && PANELS.shown === 'checks');
    const tabs = el('div', 'check-views');
    for (const [v, name] of VIEWS) {
      const b = el('button', '', name);
      b.setAttribute('aria-pressed', String(C.view === v));
      b.onclick = () => show(v);
      tabs.append(b);
    }
    box.append(tabs);
    ({ list: drawList, games: drawGames, bounds: drawBounds })[C.view](box);
    box.scrollTop = top;
    if (id && goButton(id)) goButton(id).focus({ preventScroll: true });
    else if (had && !box.contains(document.activeElement)) box.querySelector('.check-views [aria-pressed=true]').focus({ preventScroll: true });
  }
  addPanel({
    id: 'checks', title: 'Checks', group: 'review', icon: '<path d="M2 4l1.2 1.2L5.5 3M2 10.5l1.2 1.2 2.3-2.2M8 4.5h6M8 11h6"/>', keys: ['C-M-K'],
    open(box) {
      if (!C.box) {
        C.box = box;
        box.addEventListener('keydown', (e) => {
          const b = e.target.closest('.check-go');
          if (!b || e.altKey) return;
          const all = [...box.querySelectorAll('.check-go')].filter((x) => x.getClientRects().length), i = all.indexOf(b);
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = all[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) n.focus(); }
          else if (e.key === 'Delete') { e.preventDefault(); ignore(b.finding); }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); visit(b.finding, true); }
        });
      }
      if (!C.res) box.append(el('p', 'check-none', 'Reading the paper…'));
      watch();
      run().then(() => {
        if (document.activeElement === document.body || document.activeElement.closest('#chrome, #panel')) { const b = box.querySelector('.check-views button'); if (b) b.focus(); }      // (none when the panel was closed meanwhile)
      });
    },
    close() { clearInterval(C.timer); $('#panel').classList.remove('checks-wide'); },
  });
  // for the list of everything (review.js): the findings that are serious, and
  // the checks run without the panel when the text is another since
  Object.assign(C, { current, focusAt, live, fix, ignore, say, lineAt, run, go, stale: () => !C.res || stamp() !== C.text || C.extraVer !== AUXVER || C.path !== DOC.path,
    compare: (f) => { C.games = f.pair.map((i) => C.res.units[i].name); C.view = 'games'; openPanel('checks'); } });
  ACTION_DEFS.push(['checks-games', 'Checks: compare two games side by side', 'global', [], () => { C.view = 'games'; if (PANELS.shown === 'checks') show('games'); else openPanel('checks'); }]);
  applyKeymap();
}
