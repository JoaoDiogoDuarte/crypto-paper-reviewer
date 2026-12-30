// The panel EasyCrypt: the claims of the paper beside their counterparts in
// the .ec files, what is known about each, the listings read from files, and
// a table of what is covered.  features/easycrypt.py reads the .ec files and
// runs easycrypt.  The links are kept in easycrypt-links.json; the paper
// itself changes only by "Insert in the paper" and by a listing's new line
// numbers, both through the editor's own ways.
'use strict';
const EC = {
  box: null, data: null, claims: [], view: 'claims', open: null, choosing: null, filter: 'all', busy: null, again: null, full: false, poll: 0, timer: 0,
  run: null, seen: '', table: { all: true }, more: new Set(), error: '',
};
{
  const STATES = {     // the sign on the page, what the panel calls it, what the table says
    proved: ['✓', 'Proved', 'Proved'],
    partly: ['½', 'Checked in part', 'Checked in part'],
    unchecked: ['○', 'Not checked', 'Not checked'],
    admitted: ['!', 'Admitted', 'Admitted'],
    axiom: ['A', 'Axiom', 'Axiom'],
    open: ['…', 'Proof not finished', 'Not finished'],
    failed: ['✗', 'Check failed', 'Check failed'],
    changed: ['≠', 'Formal statement changed', 'Changed'],
    missing: ['?', 'Not found', 'Not found'],
    defined: ['≡', 'Defined', 'Defined'],
    declared: ['□', 'Declared, not defined', 'Declared'],
    none: ['–', 'No counterpart', 'None'],
  };
  const LANG = {
    keywords: {
      1: ('abbrev abstract axiom clone const declare end equiv export from hoare phoare import include inductive lemma local module nosmt op pred proc realize require section theory type var with as proof qed '
        + 'forall exists fun let in if then else while return res Pr glob').split(' '),
      2: 'admit admitted smt'.split(' '),
    },
    comments: [['(*', '*)', true]], strings: ['"'],
  };
  const words = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const button = (text, run, title, cls = '') => { const b = el('button', cls, text); b.onclick = run; if (title) b.title = title; return b; };
  // `code` in a sentence of the server
  function say(text, into) { text.split('`').forEach((t, i) => { if (t) into.append(i % 2 ? el('code', '', t) : t); }); return into; }
  async function post(path, body = {}) {
    const r = await fetch('/api/easycrypt' + path, { method: 'POST', headers: { 'X-Token': TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const d = r ? await r.json().catch(() => null) : null;
    if (!r || !r.ok || !d) throw new Error((d && d.error) || 'The server did not answer');
    return d;
  }
  const failed = (e) => toast(e.message, 'error');

  // ------------------------------------------------------ the claims
  // comments, and what stands in \begin{comment}, as spaces: offsets stay
  const uncommented = (t) => t.replace(/(\\[\\%])|%[^\n]*/g, (m, esc) => esc || ' '.repeat(m.length))
    .replace(/\\begin\{comment\}[^]*?\\end\{comment\}/g, (m) => m.replace(/[^\n]/g, ' '));
  const GAME = /\\begin\s*\{(?:algorithmic|gameenv|pchstack|pcvstack|pcimage)\}|\\(?:procedure|procedureblock|pseudocode|pseudocodeblock|game)\b/;
  const NO_CLAIM = /remark|example|exercise|note|notation|convention|question|proof|solution/i;
  const kindOf = (name) => (/^\s*(definition|assumption|construction)/i.exec(name) || [, 'claim'])[1].toLowerCase();
  function readClaims() {
    const out = [], chips = new Map();
    if (!SRC.on && !DIFF_SHOWN) for (const it of paperItems('results')) { const f = it.seg.file; chips.set(f, [...(chips.get(f) || []), it]); }
    for (const [file, f] of Object.entries(FILES)) {
      if (/\.bib$/.test(file) || typeof f.text !== 'string') continue;
      const t = uncommented(f.text), begin = t.indexOf('\\begin{document}');
      const mine = (chips.get(file) || []).slice();
      for (const m of t.slice(Math.max(0, begin)).matchAll(/\\begin\s*\{([A-Za-z]+\*?)\}/g)) {
        const at = m.index + Math.max(0, begin);
        let env = m[1], from = at + m[0].length, title = '';
        const isFloat = /^(?:figure|algorithm|game)\*?$/.test(env);
        const opt = () => { const o = /^\s*\[/.exec(t.slice(from, from + 40)); if (!o) return ''; let d = 0, i = from + o[0].length; for (; i < t.length && (d || t[i] !== ']'); i++) d += (t[i] === '{') - (t[i] === '}'); const s = t.slice(from + o[0].length, i); from = i + 1; return s; };
        const base = env;
        if (/^restatable\*?$/.test(env)) {
          title = opt();
          const g = /^\s*\{([^{}]*)\}\s*\{[^{}]*\}/.exec(t.slice(from));
          if (!g) continue;
          env = g[1].trim(); from += g[0].length;
        } else if (!isFloat) title = opt();
        const known = L.THM_ENVS.has(env.replace(/\*$/, '')) || (DOC.theorems || {})[env];
        const name = THM_NAME(env.replace(/\*$/, ''));
        if (!isFloat && (!known || NO_CLAIM.test(env) || NO_CLAIM.test(name))) continue;
        const stop = t.indexOf(`\\end{${base}}`, from), end = stop < 0 ? t.length : stop;
        let text = t.slice(from, end);
        if (isFloat && !GAME.test(text)) continue;
        const label = (/\\label\s*\{([^{}]*)\}/.exec(text) || [, ''])[1].trim();
        let what = isFloat ? 'game' : kindOf(name), head = name;
        if (isFloat) {
          const c = /\\caption\s*(?:\[[^\]]*\])?\s*(?=\{)/.exec(text), a = c ? c.index + c[0].length : -1, z = c ? L.groupEnd(text, a) : -1;
          title = z > 0 ? text.slice(a + 1, z - 1).replace(/\\label\s*\{[^{}]*\}/g, '') : '';
          head = env.startsWith('fig') ? 'Figure' : env[0].toUpperCase() + env.slice(1).replace('*', '');
        } else {
          // its head on the page has the number
          const k = mine.findIndex((it) => it.env === env && (it.key || '') === label);
          if (k >= 0) { head = mine[k].text.replace(/\s*\(.*$/, ''); mine.splice(0, k + 1); }
          text = text.replace(/\\label\s*\{[^{}]*\}/, '');
        }
        const num = label && labelValue(label);
        if (num) head = head.replace(/\s*[\d.]*$/, '') + ' ' + num;
        const plain = plainOfLatex(title).replace(/\s+/g, ' ').trim().replace(/\.$/, '');
        out.push({ file, at, label, what, head, title, text: text.trim(), near: t.slice(end, end + 700), name: head + (plain ? ` (${plain.length > 70 ? plain.slice(0, 67) + '…' : plain})` : '') });
      }
    }
    const order = [...new Set(ORDER.map((s) => s.file))];
    out.sort((a, b) => (order.indexOf(a.file) + 1 || 1e6) - (order.indexOf(b.file) + 1 || 1e6) || a.at - b.at);
    const used = new Map();
    for (const c of out) {          // a key for this session: the label, or the place among those of its kind
      const k = c.label || `${c.file} ${c.what}`, n = used.get(k) || 0;
      used.set(k, n + 1); c.key = n || !c.label ? `${k} ${n + 1}` : k;
    }
    return out;
  }
  function readListings() {
    const out = [];
    for (const [file, f] of Object.entries(FILES)) {
      if (/\.bib$/.test(file) || typeof f.text !== 'string') continue;
      const t = uncommented(f.text), from = Math.max(0, t.indexOf('\\begin{document}')), re = listingCommandRe();
      re.lastIndex = from;
      for (let m; (m = re.exec(t));) {
        let i = m.index + m[0].length, n = m[0] === '\\lstinputlisting' ? 1 : 9;
        for (;;) {
          const gap = /^\s*/.exec(t.slice(i, i + 200))[0].length;
          if (t[i + gap] === '[' && m[0] === '\\lstinputlisting') { const z = t.indexOf(']', i); if (z < 0) break; i = z + 1; continue; }
          if (t[i + gap] !== '{' || !n || (gap && /\n/.test(t.slice(i, i + gap)) && n < 9)) break;
          const z = L.groupEnd(t, i + gap);
          if (z < 0) break;
          i = z; n--;
        }
        out.push({ file, at: m.index, src: f.text.slice(m.index, i) });
      }
    }
    return out;
  }

  // ------------------------------------------------------ asking the server
  const stamp = () => Object.values(FILES).map((f) => f.text || '').join('\0');
  // One at a time: those asked for meanwhile become one more after it.
  function refresh(quick = false) {
    if (!DOC || DOC.referee) return Promise.resolve();
    if (!EC.busy) return (EC.busy = read(quick).finally(() => { EC.busy = null; }));
    EC.full = EC.full || !quick;
    return (EC.again = EC.again || EC.busy.then(() => { const full = EC.full; EC.again = null; EC.full = false; return refresh(!full); }));
  }
  async function read(quick) {
    if (!SRC.on && !DIFF_SHOWN) commit(false);
    const claims = readClaims(), listings = readListings(), path = DOC.path, at = stamp();
    try {
      const d = await post('', { quick, claims, listings: [...new Set(listings.map((l) => l.src))] });
      if (DOC.path !== path) return;
      EC.error = '';
      if (d.idle) { if (PANELS.shown !== 'easycrypt' && EC.data) { EC.data = null; marks(); } return; }
      EC.data = d; EC.claims = claims; EC.places = listings; EC.seen = at; EC.run = d.run;
      const byKey = new Map(d.claims.map((c) => [c.key, c]));
      for (const c of claims) { c.link = byKey.get(c.key) || null; c.suggest = d.suggest[c.key] || []; }
      if (d.run.on) watchRun();
    } catch (e) { EC.error = e.message; }
    draw(); marks();
  }
  // (quick while the panel is closed: a paper without links reads no .ec file)
  const soon = (wait = 700) => { clearTimeout(EC.timer); EC.timer = setTimeout(() => { if (Date.now() - lastTyping < 1000) soon(); else refresh(PANELS.shown !== 'easycrypt'); }, wait); };

  function watchRun() {
    if (EC.poll) return;
    let left = EC.run ? EC.run.done : 0;
    EC.poll = setInterval(async () => {
      const r = await fetch('/api/easycrypt/run').then((x) => x.json()).catch(() => null);
      if (!r) return;
      EC.run = r;
      drawRun();
      if (r.on && r.done === left) return;
      left = r.done;
      if (!r.on) { clearInterval(EC.poll); EC.poll = 0; }
      await refresh();
      if (!r.on) {
        const got = EC.data && !EC.stopped ? EC.data.claims.flatMap((c) => c.parts).filter((p) => p.state === 'failed') : [];
        toast(r.error || (EC.stopped ? 'The check was stopped' : got.length ? 'The check ended. It failed for some files' : 'The check ended'), r.error || got.length ? 'error' : 'ok');
      }
    }, 700);
  }
  async function check(files, withUses) {
    if (EC.starting) return;            // a second click before the server answered
    EC.starting = true;
    try { EC.stopped = false; EC.run = await post('/check', { files, with_uses: withUses }); EC.starting = false; drawRun(); draw(); watchRun(); } catch (e) { failed(e); } finally { EC.starting = false; }
  }
  async function stop() {
    EC.stopped = true;
    try { EC.run = await post('/stop'); } catch (e) { failed(e); }
  }
  async function link(c, what) {
    const claim = (x) => ({ key: x.key, label: x.label, title: x.title, what: x.what, text: x.text, file: x.file });
    try { await post('/link', { claim: claim(c), claims: EC.claims.map(claim), ...what }); } catch (e) { failed(e); return false; }
    await refresh();
    return true;
  }

  // ------------------------------------------------------ on the page
  function place(p) {
    const f = FILES[p.file];
    let at = 0;
    for (const s of (f && f.segs) || []) {
      const n = segSource(s, [], null, false).length;
      if (p.at < at + n) return s.el && s.el.isConnected ? s : null;
      at += n;
    }
    return null;
  }
  const stateOf = (c) => (!c.link ? null : c.link.parts.length ? c.link.state : 'none');
  function marks() {
    for (const m of document.querySelectorAll('.ec-mark')) m.remove();
    if (!EC.data || SRC.on || DIFF_SHOWN) return;
    if (EC.seen !== stamp()) {        // edited since the server was asked: the signs stay with their claims until it answers
      const was = EC.claims, now = readClaims();
      for (const c of now) { const o = was.find((x) => c.label && x.label === c.label) || was.find((x) => !c.label && !x.label && x.what === c.what && x.text === c.text); c.link = o ? o.link : null; c.suggest = o ? o.suggest : []; }
      EC.claims = now; EC.seen = stamp();
    }
    const n = new Map();
    for (const c of EC.claims) {
      const st = stateOf(c);
      if (!st || st === 'none') continue;
      const seg = place(c);
      if (!seg) continue;
      const b = el('button', 'ec-mark ec-' + st), names = c.link.parts.map((p) => p.name).join(', ');
      b.dataset.mark = STATES[st][0];
      b.title = `EasyCrypt: ${names}. ${STATES[st][1]}. Click to see the formal statement`;
      b.setAttribute('aria-label', `${c.head}: ${names} in EasyCrypt. ${STATES[st][1]}`);
      b.contentEditable = 'false';
      b.onmousedown = (e) => e.preventDefault();          // (the cursor stays in the text)
      b.onclick = (e) => { e.stopPropagation(); show(c.key); };
      const chip = [...seg.el.querySelectorAll('.chip.thmhead')].find((x) => c.label && (x.dataset.src || '').includes(`{${c.label}}`)), k = n.get(seg) || 0;
      n.set(seg, k + 1);
      const top = chip && chip !== seg.el.querySelector('.chip') ? chip.offsetTop : 0;
      b.style.top = top ? top + 'px' : k * 1.5 + 'em';
      seg.el.append(b);
    }
  }
  function goTo(p) {
    const seg = !SRC.on && !DIFF.on ? place(p) : null;
    if (!seg) return;
    if (anchorHold) anchorHold();
    navPush();
    seg.el.scrollIntoView({ block: seg.el.offsetHeight > innerHeight * 0.7 ? 'start' : 'center' });
    seg.el.classList.remove('boxflash'); void seg.el.offsetWidth; seg.el.classList.add('boxflash');
    setTimeout(() => seg.el.classList.remove('boxflash'), 1600);
  }
  async function show(key) {
    EC.view = 'claims'; EC.open = key; EC.choosing = null; EC.filter = 'all';
    if (PANELS.shown !== 'easycrypt') { EC.focus = key; openPanel('easycrypt'); return; }
    draw();
    focusRow(key);
  }
  const rows = () => [...EC.box.querySelectorAll('.ec-row')];
  function focusRow(key) {
    const b = rows().find((x) => x.dataset.key === key) || rows()[0];
    if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'start' }); }
  }

  // ------------------------------------------------------ the panel
  const code = (text) => { const p = el('pre', 'ec-code'); p.append(highlightListing(text, ((DOC.lst_languages || {}).languages || {}).easycrypt || LANG)); return p; };
  function diffed(old, now) {
    const cut = (t) => t.match(/\s+|[\w'.]+|[^\w\s]/g) || [], p = el('pre', 'ec-code');
    const a = cut(old), b = cut(now), same = (x, y) => x === y || (!x.trim() && !y.trim());
    const ops = a.length * b.length < 4e6 ? lcs(a, b, same) : null;
    if (!ops) { p.append(el('span', 'd-del', old), '\n', el('span', 'd-ins', now)); return p; }
    let last = null;
    for (const [op, x, y] of ops) {       // (neighbours of one kind in one span)
      if (last && last.op === op) last.node.textContent += op === '-' ? x : y;
      else { last = { op, node: el('span', { '=': '', '-': 'd-del', '+': 'd-ins' }[op], op === '-' ? x : y) }; p.append(last.node); }
    }
    return p;
  }
  const inView = (c) => EC.filter === 'all' || (EC.filter === 'none' ? !c.link : c.link && c.link.parts.length && !['proved', 'defined'].includes(c.link.state));

  function drawClaims(into) {
    const cs = EC.claims, linked = cs.filter((c) => c.link && c.link.parts.length), decided = cs.filter((c) => c.link);
    if (!cs.length) { into.append(el('p', 'ec-quiet', 'The paper has no theorem, lemma, definition or game yet.')); return; }
    const top = el('div', 'ec-bar'), sel = el('select');
    sel.setAttribute('aria-label', 'Which claims to show');
    for (const [v, t] of [['all', `All claims (${cs.length})`], ['none', `Not linked yet (${cs.length - decided.length})`], ['todo', `Linked, not proved (${linked.filter((c) => !['proved', 'defined'].includes(c.link.state)).length})`]]) { const o = el('option', '', t); o.value = v; sel.append(o); }
    sel.value = EC.filter;
    sel.onchange = () => { EC.filter = sel.value; draw(); EC.box.querySelector('.ec-bar select').focus(); };
    top.append(sel);
    const files = linkedFiles();
    if (files.length && EC.data.tool) {
      const b = button('Check all', () => check(files, true), 'Replay every linked file, and the files of the project they use, where the last check is out of date', 'ec-all');
      b.disabled = !!(EC.run && EC.run.on);
      top.append(b);
    }
    into.append(top);
    if (files.length && !EC.data.tool) into.append(el('p', 'ec-quiet', 'easycrypt was not found on this computer, so no file can be checked. What the files say is read from their text.'));
    const list = cs.filter(inView);
    if (!list.length) into.append(el('p', 'ec-quiet', 'None.'));
    for (const c of list) {
      const st = stateOf(c), row = el('button', 'ec-row'), open = EC.open === c.key;
      row.dataset.key = c.key;
      row.setAttribute('aria-expanded', String(open));
      const sign = el('span', 'ec-sign' + (st ? ' ec-' + st : ''), st ? STATES[st][0] : '');
      sign.setAttribute('aria-hidden', 'true');
      const text = el('span', 'ec-what'), sub = el('span', 'ec-sub');
      if (!c.link) sub.textContent = c.suggest.length ? `Suggested: ${c.suggest[0].name}` : 'Not linked';
      else if (!c.link.parts.length) sub.textContent = 'No formal counterpart';
      else sub.append(el('span', 'ec-word', STATES[st][1]), ' · ' + c.link.parts.map((p) => p.name).join(', '));
      text.append(el('span', '', c.name), sub);
      row.append(sign, text);
      row.onclick = () => { EC.open = open ? null : c.key; EC.choosing = null; draw(); focusRow(c.key); if (!open) goTo(c); };
      into.append(row);
      if (open) { const d = el('div', 'ec-detail'); (EC.choosing ? drawChoice : drawDetail)(c, d); into.append(d); }
    }
    if (EC.data.lost.length) {
      into.append(el('h3', '', 'Links whose claim is not in the paper any more'));
      EC.data.lost.forEach((l, k) => {
        const r = el('div', 'ec-lost'), p = l.paper;
        r.append(el('span', '', `${p.label || p.title || p.text.slice(0, 60) || p.what}${l.ec.length ? ' · ' + l.ec.map((e) => e.name).join(', ') : ''}`),
          button('Remove', () => post('/forget', { lost: k, claims: EC.claims }).then(() => refresh(), failed), 'Forget this link'));
        into.append(r);
      });
    }
  }
  // a formal statement, asked for when it is shown.  Drawn again it stands
  // there at once, as it was read last, and the first time what is below it
  // waits (.ec-waits): a button must not move away under the mouse, and the
  // next one, Remove, come to its place.
  const READ = new Map();
  function formal(p, into, was = null) {
    const box = el('div', 'ec-formal', ''), key = JSON.stringify([DOC.path, p.file, p.name]), old = READ.get(key);
    into.append(box);
    if (old) show(old); else { box.classList.add('ec-waits'); box.append(el('p', 'ec-quiet', 'Reading…')); }
    post('/item', { file: p.file, name: p.name }).then((d) => {
      READ.set(key, d);
      if (!old || JSON.stringify(old) !== JSON.stringify(d)) show(d);
    }, (e) => { READ.delete(key); box.classList.remove('ec-waits'); box.textContent = ''; box.append(el('p', 'ec-quiet', e.message)); });
    function show(d) {
      box.classList.remove('ec-waits');
      box.textContent = '';
      if (d.section.length) { const s = el('details', 'ec-section'); s.append(el('summary', '', `Its section declares ${words(d.section.length, 'thing')} before it`), code(d.section.join('\n'))); s.open = d.section.length < 4; box.append(s); }
      box.append(was === null ? code(d.statement) : diffed(was, d.statement));
      if (d.defs.length) {
        const s = el('details', 'ec-section'); s.append(el('summary', '', `It rests on ${words(d.defs.length, 'definition')}`));
        const ul = el('ul');
        for (const x of d.defs) { const li = el('li'); li.append(el('code', '', x.name), ` ${x.file}`); ul.append(li); }
        s.append(ul); box.append(s);
      }
      if (d.axioms) {
        const s = el('details', 'ec-section');
        s.append(el('summary', '', d.axioms.length ? `EasyCrypt lists ${words(d.axioms.length, 'axiom')} at the end of the file` : 'EasyCrypt lists no axiom of the project at the end of the file'),
          el('p', 'ec-quiet', `Every axiom in force there, whether this proof uses it or not${d.library_axioms ? `, and ${d.library_axioms} of EasyCrypt's own library` : ''}. The axioms of abstract theories are not in the list.`));
        for (const a of d.axioms) { s.append(el('div', 'ec-ax', a.name.replace(/\.[^.]*$/, '')), code(a.text)); }
        box.append(s);
      }
    }
  }
  function drawDetail(c, into) {
    if (!c.link) return drawSuggest(c, into);
    const l = c.link, on = !!(EC.run && EC.run.on);
    if (l.rewritten) {
      const w = el('div', 'ec-warn', 'The statement in the paper changed since the link was confirmed. Does it still say the same as the formal one?');
      w.append(button('It does', () => link(c, { same: true }), 'Confirm the link for the new text'));
      into.append(w);
    }
    l.parts.forEach((p, k) => {
      const box = el('section', 'ec-part'), h = el('div', 'ec-name');
      h.append(el('code', '', p.name), el('span', 'ec-quiet', p.line ? `${p.kind}, ${p.file}, line ${p.line}` : p.file));
      box.append(h);
      const st = p.changed && p.state !== 'missing' ? 'changed' : p.state;
      const s = el('p', 'ec-state'); s.append(el('span', 'ec-sign ec-' + st, STATES[st][0]), el('strong', '', STATES[st][1]));
      box.append(s);
      if (p.changed) {
        const w = el('div', 'ec-warn'), defs = p.changed.defs, name = (d) => `\`${d.name}\` (${d.file})`;
        const said = [];
        if (p.changed.was !== null) said.push(`The formal statement changed since it was confirmed on ${p.confirmed}.`);
        for (const [how, one, many] of [['changed', 'A definition it rests on changed', 'Definitions it rests on changed'], ['new', 'It rests on a new definition', 'It rests on new definitions'], ['gone', 'A definition it rested on is gone', 'Definitions it rested on are gone']]) {
          const xs = defs.filter((d) => d.how === how);
          if (xs.length) said.push(`${xs.length > 1 ? many : one}: ${xs.slice(0, 6).map(name).join(', ')}${xs.length > 6 ? ` and ${xs.length - 6} more` : ''}.`);
        }
        say(said.join(' '), w);
        w.append(button('Confirm as it is now', () => link(c, { file: p.file, name: p.name, instead: k }), 'The paper and the formal statement still say the same'));
        box.append(w);
      }
      if (p.state === 'missing') {
        for (const t of p.known) box.append(say(t, el('p', 'ec-known')));
        if (p.was) box.append(el('p', 'ec-quiet', 'The statement that was confirmed:'), code(p.was));
        for (const n of p.now) box.append(button(`Link ${n.name} in ${n.file}`, () => link(c, { file: n.file, name: n.name, instead: k })));
      } else {
        if (p.changed && p.changed.was !== null) formal(p, box, p.changed.was); else formal(p, box);
        const ul = el('ul', 'ec-known');
        for (const t of p.known) ul.append(say(t, el('li')));
        box.append(ul);
      }
      const bar = el('div', 'ec-bar'), short = p.file.replace(/^.*\//, '');
      if (p.state !== 'missing' && EC.data.tool) {
        const a = button(`Check ${short}`, () => check([p.file], false), 'EasyCrypt replays the proofs of this file only'), b = button('Check it and the files it uses', () => check([p.file], true), 'Each file of the project in turn, where the last check is out of date');
        a.disabled = b.disabled = on;
        bar.append(a, b);
      }
      bar.append(button('Replace…', () => { EC.choosing = { instead: k }; draw(); }, 'Link another formal item in its place'),
        button('Remove', async () => { if (await link(c, { drop: k })) focusRow(c.key); }, 'Take this link away'));
      s.after(bar);           // above all that grows or shrinks with a check: the buttons stay where they are
      into.append(box);
    });
    const bar = el('div', 'ec-bar');
    bar.append(button(l.parts.length ? 'Add another…' : 'Link one…', () => { EC.choosing = {}; draw(); }, 'A claim may have several counterparts, such as the games of one figure'));
    if (!l.parts.length) { into.prepend(el('p', 'ec-quiet', 'You said that this claim has no formal counterpart.')); bar.append(button('Forget this', async () => { if (await link(c, { clear: true })) focusRow(c.key); })); }
    into.append(bar);
  }
  function next(c) {
    const i = EC.claims.findIndex((x) => x.key === c.key), n = EC.claims.slice(i + 1).find((x) => !x.link) || c;
    EC.choosing = null; EC.open = n.key;
    draw(); focusRow(n.key);
    if (n.key !== c.key) goTo(n);
  }
  function drawSuggest(c, into) {
    if (!c.suggest.length) into.append(el('p', 'ec-quiet', EC.data.files ? 'No formal item looks like it.' : 'There are no .ec files here.'));
    c.suggest.forEach((s, k) => {
      const box = el('section', 'ec-part'), h = el('div', 'ec-name');
      h.append(el('code', '', s.name), el('span', 'ec-quiet', `${s.kind}, ${s.file}, line ${s.line}. Suggested: ${s.why}`));
      box.append(h);
      if (!k || EC.more.has(c.key + s.name)) formal(s, box); else box.append(button('Show', () => { EC.more.add(c.key + s.name); draw(); }, 'Show its statement'));
      box.append(button('Link', async () => { if (await link(c, { file: s.file, name: s.name })) { EC.open = c.key; draw(); focusRow(c.key); } }, 'This is the formal counterpart', 'ec-link'));
      into.append(box);
    });
    const bar = el('div', 'ec-bar');
    if (EC.data.files) bar.append(button('Choose…', () => { EC.choosing = {}; draw(); }, 'Look through every formal item'));
    bar.append(button('No counterpart', async () => { if (await link(c, { none: true })) next(c); }, 'This claim is not in the development; go to the next one'));
    into.append(bar);
  }
  async function drawChoice(c, into) {
    const what = EC.choosing, input = el('input'), list = el('div', 'ec-choices'), view = el('div', 'ec-preview');
    input.type = 'text'; input.placeholder = 'Name, file or kind'; input.setAttribute('aria-label', 'Find a formal item'); input.value = what.text || '';
    list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Formal items');
    into.append(input, list, view, button('Cancel', () => { EC.choosing = null; draw(); focusRow(c.key); }));
    if (!what.items) {
      try { what.items = (await post('/items')).items; } catch (e) { failed(e); return; }
      if (EC.choosing !== what) return;
    }
    let hits = [], at = 0, timer = 0;
    const preview = () => { clearTimeout(timer); timer = setTimeout(() => { view.textContent = ''; if (hits[at]) formal(hits[at], view); }, 120); };
    const pick = async (h) => {
      if (!await link(c, { file: h.file, name: h.name, ...(what.instead === undefined ? {} : { instead: what.instead }) })) return;
      EC.choosing = null; EC.open = c.key; draw(); focusRow(c.key);
    };
    const mark = () => [...list.children].forEach((b, i) => { b.setAttribute('aria-selected', String(i === at)); if (i === at) b.scrollIntoView({ block: 'nearest' }); });
    const fill = () => {
      what.text = input.value;
      const ws = input.value.toLowerCase().split(/\s+/).filter(Boolean), first = new Map(c.suggest.map((s, i) => [s.file + ' ' + s.name, i]));
      hits = what.items.filter((x) => ws.every((w) => `${x.name} ${x.kind} ${x.file}`.toLowerCase().includes(w)));
      const rank = (x) => { const s = first.get(x.file + ' ' + x.name), n = x.name.toLowerCase(); return s !== undefined ? s - 10 : ws.length && n === ws[0] ? 0 : ws.length && n.split('.').pop().startsWith(ws[0]) ? 1 : 2; };
      hits = hits.map((x, i) => [rank(x), i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
      const all = hits.length;
      hits = hits.slice(0, 200); at = 0;
      list.textContent = '';
      hits.forEach((x, i) => {
        const b = el('div', 'ec-choice');
        b.setAttribute('role', 'option');
        b.append(el('code', '', x.name), el('span', 'ec-quiet', `${x.kind}, ${x.file}`));
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => { if (at === i && view.childElementCount) { pick(x); return; } at = i; mark(); preview(); };
        list.append(b);
      });
      if (all > hits.length) list.append(el('div', 'ec-quiet', `${all - hits.length} more: type a word to narrow the list`));
      if (!all) list.append(el('div', 'ec-quiet', 'Nothing matches'));
      mark(); preview();
    };
    input.oninput = fill;
    input.onkeydown = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, Math.min(hits.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))); mark(); preview(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (hits[at]) pick(hits[at]); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); EC.choosing = null; draw(); focusRow(c.key); }
    };
    into.insertBefore(el('p', 'ec-quiet', 'Up and Down choose, Enter links.'), view);
    fill();
    input.focus({ preventScroll: true });
  }

  // ------------------------------------------------------ the listings
  function drawListings(into) {
    const ls = EC.data.listings, bad = ls.filter((l) => l.problems.length);
    if (!ls.length) { into.append(el('p', 'ec-quiet', 'The paper reads no listing from a file (\\lstinputlisting, or a macro around it such as \\ecsnippet).')); return; }
    into.append(el('p', 'ec-quiet', bad.length ? `${words(bad.length, 'listing')} of ${ls.length} need${bad.length === 1 ? 's' : ''} a look.` : `Every listing (${ls.length}) finds its file and its range.`));
    for (const l of [...bad, ...ls.filter((x) => !x.problems.length)]) {
      const at = EC.places.filter((p) => p.src === l.src), box = el('section', 'ec-part ec-listing' + (l.problems.length ? ' ec-bad' : ''));
      const h = button(l.what, () => goTo(at[0]), 'Go to it in the paper', 'ec-title');
      box.append(h);
      for (const p of l.problems) box.append(say(p, el('p', 'ec-known')));
      if (l.was !== null && l.was !== l.now && l.problems.length) { const d = el('details', 'ec-section'); d.append(el('summary', '', 'What changed'), diffed(l.was, l.now)); box.append(d); }
      const bar = el('div', 'ec-bar');
      if (l.moved && l.lines && renumbered(l)) bar.append(button(`Use lines ${l.moved[0]} to ${l.moved[1]}`, () => renumber(l), 'Change the numbers in the paper (Ctrl+Z takes it back)'));
      if (l.numbers && (!l.kept || l.problems.some((p) => /confirmed/.test(p))) && !l.problems.some((p) => /asks for|is no range/.test(p)))
        bar.append(button('These lines are right', () => post('/listing', { src: l.src }).then(() => refresh(), failed), 'Remember them, to say when others stand in their place'));
      if (bar.childElementCount) box.append(bar);
      into.append(box);
    }
  }
  // the command with the new line numbers, when it writes the old ones itself
  function renumbered(l) {
    const [a, b] = l.lines, [x, y] = l.moved;
    const forms = [[new RegExp(`(linerange\\s*=\\s*\\{?\\s*)${a}(\\s*-\\s*)${b}(?!\\d)`), (m, p, q) => p + x + q + y],
      [new RegExp(`(\\{\\s*)${a}(\\s*-\\s*)${b}(\\s*\\})`), (m, p, q, r) => p + x + q + y + r], [new RegExp(`(\\{\\s*)${a}(\\s*\\}\\s*\\{\\s*)${b}(\\s*\\})`), (m, p, q, r) => p + x + q + y + r]];
    for (const [re, to] of forms) if (re.test(l.src)) return l.src.replace(re, to);
    if (new RegExp(`firstline\\s*=\\s*\\{?${a}(?!\\d)`).test(l.src) && new RegExp(`lastline\\s*=\\s*\\{?${b}(?!\\d)`).test(l.src))
      return l.src.replace(/(firstline\s*=\s*\{?)\d+/, `$1${x}`).replace(/(lastline\s*=\s*\{?)\d+/, `$1${y}`);
    return null;
  }
  async function renumber(l) {
    const now = renumbered(l);
    if (SRC.on || DIFF.on) { toast('Go back to the paper first', 'error'); return; }
    let n = 0;
    structural(() => { for (const f of Object.values(FILES)) for (const s of f.segs || []) if (s.src.includes(l.src)) { s.src = s.src.split(l.src).join(now); n++; } });
    if (!n) { toast('The listing is not where it was. Look at it in the paper', 'error'); return; }
    await post('/listing', { src: now, instead: l.src }).catch(failed);
    await refresh();
    toast(`The listing reads lines ${l.moved[0]} to ${l.moved[1]} now. Save to keep it`, 'ok');
  }

  // ------------------------------------------------------ the table
  const texName = (s) => '\\texttt{' + s.replace(/[_&%$#{}]/g, '\\$&').replace(/~/g, '\\textasciitilde{}') + '}';
  const covered = () => EC.claims.filter((c) => EC.table.all || c.link && c.link.parts.length);
  const partState = (p) => (p.changed && p.state !== 'missing' ? 'changed' : p.state);
  function latexTable() {
    const all = Object.values(FILES).map((f) => f.text || '').join('\n') + (DOC.preamble || ''), books = /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bbooktabs\b/.test(all);
    const [top, mid, bottom] = books ? ['\\toprule', '\\midrule', '\\bottomrule'] : ['\\hline', '\\hline', '\\hline'];
    const lines = [];
    for (const c of covered()) {
      const kind = c.head.replace(/\s+[\dA-Z.]*\d[\dA-Z.]*$/, ''), name = c.label ? `${kind}~\\ref{${c.label}}` : c.title ? `${kind} (${c.title.replace(/\s+/g, ' ').trim()})` : c.head;
      const parts = (c.link && c.link.parts) || [];
      if (!parts.length) lines.push(`${name} & --- & --- & --- \\\\`);
      parts.forEach((p, k) => lines.push(`${k ? '' : name} & ${texName(p.name)} & ${texName(p.file)} & ${STATES[partState(p)][2]} \\\\`));
    }
    return ['\\begin{table}[t]', '\\centering', '\\caption{Claims of the paper and their EasyCrypt counterparts.}\\label{tab:easycrypt}', '\\begin{tabular}{llll}', top,
      'Claim & EasyCrypt & File & State \\\\', mid, ...lines, bottom, '\\end{tabular}', '\\end{table}'].join('\n');
  }
  function drawCoverage(into) {
    const cs = EC.claims, linked = cs.filter((c) => c.link && c.link.parts.length), n = (s) => linked.filter((c) => s.includes(c.link.state)).length;
    if (!cs.length) { into.append(el('p', 'ec-quiet', 'The paper has no theorem, lemma, definition or game yet.')); return; }
    const sum = [`${linked.length} of ${words(cs.length, 'claim')} ${linked.length === 1 ? 'has' : 'have'} a formal counterpart`];
    if (linked.length) sum.push(`${n(['proved', 'defined'])} proved or defined`);
    into.append(el('p', '', sum.join(', ') + '.'));
    const all = el('label', 'ec-check'), box = el('input'); box.type = 'checkbox'; box.checked = EC.table.all;
    box.onchange = () => { EC.table.all = box.checked; draw(); EC.box.querySelector('.ec-check input').focus(); };
    all.append(box, ' Claims without a counterpart too');
    const bar = el('div', 'ec-bar');
    bar.append(button('Copy as LaTeX', copyTable), button('Insert in the paper', insertTable, 'After the paragraph with the cursor'));
    into.append(all, bar);
    const t = el('table', 'ec-table'), head = el('tr');
    for (const h of ['Claim', 'EasyCrypt', 'State']) { const x = el('th', '', h); x.scope = 'col'; head.append(x); }
    t.append(head);
    for (const c of covered()) {
      const parts = c.link && c.link.parts.length ? c.link.parts : [null];
      parts.forEach((p, k) => {
        const r = el('tr'), a = el('td'), b = el('td'), s = el('td');
        if (!k) a.append(button(c.name, () => show(c.key), 'Show it', 'ec-title'));
        if (p) { b.append(el('code', '', p.name), el('span', 'ec-quiet', ' ' + p.file)); const st = partState(p); s.append(el('span', 'ec-sign ec-' + st, STATES[st][0]), ' ' + STATES[st][1]); }
        else { b.textContent = '–'; s.textContent = c.link ? 'None' : 'Not linked'; }
        r.append(a, b, s); t.append(r);
      });
    }
    into.append(t);
  }
  async function copyTable() {
    try { await navigator.clipboard.writeText(latexTable()); toast('The table is on the clipboard, as LaTeX', 'ok'); } catch (e) { toast('The browser refused the clipboard', 'error'); }
  }
  function insertTable() {
    if (SRC.on || DIFF.on) { toast('Go back to the paper first', 'error'); return; }
    caretBack();
    const host = editableAt(selRange() || document.createRange()), seg = host && segOf(host);
    if (!seg || !FILES[seg.file] || !FILES[seg.file].segs) { toast('Click in the paper where the table goes first', 'error'); return; }
    const src = latexTable();
    structural(() => { const k = FILES[seg.file].segs.indexOf(seg); if (k >= 0) seg.src = seg.src.replace(/\s*$/, '') + '\n\n' + src + (/\n\s*$/.exec(seg.src) || [''])[0]; });
    toast('The table is in the paper. Ctrl+Z takes it back', 'ok');
  }

  // ------------------------------------------------------ the folder
  async function chooseFolder(b) {
    let d;
    try { d = await post('/folder'); } catch (e) { failed(e); return; }
    const s = el('select');
    s.setAttribute('aria-label', 'The folder of the .ec files');
    const auto = el('option', '', 'Found by itself'); auto.value = ''; s.append(auto);
    for (const f of d.folders) { const o = el('option', '', `${f.folder} (${f.files})`); o.value = f.folder; s.append(o); }
    s.value = EC.data.chosen ? EC.data.folder : '';
    EC.picking = true;
    s.onblur = () => { EC.picking = false; };
    s.onchange = () => (EC.picking = false, post('/folder', { folder: s.value || null }).then(() => refresh()).then(() => { const c = EC.box.querySelector('.ec-folder button'); if (c) c.focus(); }, failed));
    s.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); EC.picking = false; draw(); EC.box.querySelector('.ec-folder button').focus(); } };
    b.replaceWith(s);
    s.focus();
  }

  function drawRun() {
    const box = EC.box && EC.box.querySelector('.ec-run'), r = EC.run;
    if (!box) return;
    box.hidden = !(r && r.on);
    if (box.hidden) return;
    if (!box.childElementCount) { box.append(el('span'), el('progress'), button('Stop', stop, 'Stop the check')); }
    const [text, bar] = box.children;
    text.textContent = r.file ? `Checking ${r.file}: line ${r.line} of ${r.lines}, ${r.seconds} s` + (r.left > 1 ? `. ${words(r.left - 1, 'file')} after it` : '') : 'Starting the check…';
    bar.max = r.lines || 1; bar.value = r.line || 0;
  }
  function draw() {
    const box = EC.box;
    if (!box || PANELS.shown !== 'easycrypt') return;
    const top = box.scrollTop, had = box.contains(document.activeElement) && document.activeElement, key = had && had.dataset.key;
    if (had && (had.matches('.ec-folder select') && EC.picking || EC.choosing && EC.choosing.items && had.matches('.ec-detail input'))) return;      // choosing goes on while a check ends
    box.textContent = '';
    if (EC.error) box.append(el('p', 'ec-warn', EC.error));
    if (!EC.data) { if (!EC.error) box.append(el('p', 'ec-quiet', 'Reading the .ec files…')); return; }
    const d = EC.data, tabs = el('div', 'ec-views'), bad = d.listings.filter((l) => l.problems.length).length;
    for (const [v, name] of [['claims', 'Claims'], ['listings', 'Listings' + (bad ? ` (${bad})` : '')], ['coverage', 'Coverage']]) {
      const b = button(name, () => { EC.view = v; draw(); EC.box.querySelector('.ec-views [aria-pressed=true]').focus(); });
      b.setAttribute('aria-pressed', String(EC.view === v));
      tabs.append(b);
    }
    const f = el('div', 'ec-folder ec-quiet');
    f.append(d.files ? `${words(d.files, '.ec file')} in ${d.folder === '.' ? "the paper's folder" : d.folder} ` : 'No .ec files in the project of this paper. ');
    if (d.files || d.chosen) { const b = button('Change…', () => chooseFolder(b), 'Choose the folder of the .ec files'); f.append(b); }
    const run = el('div', 'ec-run'); run.hidden = true; run.setAttribute('role', 'status');
    box.append(tabs, f);
    ({ claims: drawClaims, listings: drawListings, coverage: drawCoverage })[EC.view](box);
    box.append(run);         // at the lower edge: it comes and goes without moving a button
    drawRun();
    setPanelBadge('easycrypt', bad + EC.claims.filter((c) => c.link && ['changed', 'missing', 'failed'].includes(c.link.state)).length);
    box.scrollTop = top;
    if (had && !box.contains(document.activeElement)) { const b = key && rows().find((x) => x.dataset.key === key); (b || box.querySelector('.ec-views [aria-pressed=true]')).focus({ preventScroll: true }); }
  }

  addPanel({
    id: 'easycrypt', title: 'EasyCrypt', keys: ['C-M-E'],
    icon: '<path d="M2.5 3.5h11M2.5 8h5M2.5 12.5h4M9 11l2 2 3.5-4.5"/>',
    open(box) {
      if (!EC.box) {
        EC.box = box;
        box.addEventListener('keydown', (e) => {
          const b = e.target.closest('.ec-row');
          if (!b || e.altKey || e.ctrlKey || e.metaKey) return;
          const all = rows(), n = { ArrowDown: all.indexOf(b) + 1, ArrowUp: all.indexOf(b) - 1, Home: 0, End: all.length - 1 }[e.key];
          if (n !== undefined) { e.preventDefault(); if (all[n]) all[n].focus(); }
          else if (e.key === 'ArrowRight' && EC.open !== b.dataset.key || e.key === 'ArrowLeft' && EC.open === b.dataset.key) { e.preventDefault(); b.click(); }
        });
      }
      draw();
      refresh().then(() => {
        if (PANELS.shown !== 'easycrypt') return;
        if (EC.then) { const f = EC.then; EC.then = null; f(); return; }
        if (EC.focus) { const k = EC.focus; EC.focus = null; focusRow(k); }
        else if (!box.contains(document.activeElement) && DOC.path === EC.path) { const b = rows().find((x) => x.dataset.key === EC.open) || box.querySelector('.ec-row') || box.querySelector('.ec-views button'); if (b) b.focus({ preventScroll: true }); }   // (Esc goes back to the text)
      });
    },
  });
  // something the panel does, from outside it: opened, read, then done
  const inPanel = (fn) => { if (PANELS.shown === 'easycrypt' && EC.data && !EC.busy) fn(); else { EC.then = () => { if (EC.data) fn(); }; if (PANELS.shown === 'easycrypt') refresh().then(() => { const f = EC.then; EC.then = null; if (f) f(); }); else openPanel('easycrypt'); } };
  const showView = (v) => inPanel(() => { EC.view = v; EC.choosing = null; draw(); EC.box.querySelector('.ec-views [aria-pressed=true]').focus(); });
  // the claim with the cursor, or the last one before it
  function claimHere() {
    const host = TEXT_CARET && editableAt(TEXT_CARET), seg = host && segOf(host), f = seg && FILES[seg.file];
    if (!f || !f.segs) return null;
    const from = f.segs.slice(0, f.segs.indexOf(seg)).reduce((n, s) => n + segSource(s, [], null, false).length, 0), to = from + segSource(seg, [], null, false).length;
    const mine = EC.claims.filter((c) => c.file === seg.file);
    return mine.find((c) => c.at >= from && c.at < to) || mine.filter((c) => c.at < from).pop() || null;
  }
  const linkedFiles = () => [...new Set(EC.claims.flatMap((c) => (c.link ? c.link.parts : [])).filter((p) => p.state !== 'missing').map((p) => p.file))];
  const step = (d) => {
    const all = EC.claims.filter((c) => c.link && c.link.parts.length);
    if (!EC.data || !all.length) { openPanel('easycrypt'); return; }
    const i = all.findIndex((c) => c.key === EC.open), c = all[i < 0 ? (d > 0 ? 0 : all.length - 1) : (i + d + all.length) % all.length];
    show(c.key); goTo(c);
  };
  for (const [id, name, run] of [
    ['next', 'go to the next linked claim', () => step(1)],
    ['prev', 'go to the previous linked claim', () => step(-1)],
    ['here', 'show the formal statement of the claim at the cursor, or link it', () => inPanel(() => { const c = claimHere(); if (c) show(c.key); else toast('No theorem, lemma, definition or game before the cursor', 'error'); })],
    ['unlinked', 'go to the next claim that is not linked', () => inPanel(() => {
      const i = EC.claims.findIndex((c) => c.key === EC.open), c = [...EC.claims.slice(i + 1), ...EC.claims.slice(0, i + 1)].find((x) => !x.link);
      if (c) { show(c.key); goTo(c); } else toast('Every claim is linked, or said to have no counterpart', 'ok');
    })],
    ['check', 'check every linked file', () => inPanel(() => {
      const files = linkedFiles();
      if (!EC.data.tool) toast('easycrypt was not found on this computer', 'error'); else if (!files.length) toast('No claim is linked to a formal statement yet', 'error'); else check(files, true);
    })],
    ['stop', 'stop the check', () => { if (EC.run && EC.run.on) stop(); else toast('No check is running'); }],
    ['listings', 'show the listings read from files', () => showView('listings')],
    ['coverage', 'show which claims have a formal counterpart', () => showView('coverage')],
    ['copy', 'copy the table of formal counterparts as LaTeX', () => inPanel(copyTable)],
    ['insert', 'insert the table of formal counterparts in the paper', () => inPanel(insertTable)],
    ['folder', 'choose the folder of the .ec files', () => inPanel(() => { const b = EC.box.querySelector('.ec-folder button'); if (b) chooseFolder(b); else toast('No .ec files in the project of this paper', 'error'); })],
  ]) ACTION_DEFS.push(['easycrypt-' + id, 'EasyCrypt: ' + name, 'global', [], run]);
  applyKeymap();
  document.addEventListener('paper-drawn', () => {
    if (EC.data && EC.path === DOC.path) setTimeout(marks);
    else { EC.data = null; EC.open = null; EC.choosing = null; }
    EC.path = DOC.path;
    soon();
  });
  document.addEventListener('diff-drawn', () => setTimeout(marks));
  // an .ec file may have been edited in the meantime
  addEventListener('focus', () => { if (EC.data) soon(200); });
}
