// The panel Submission: the rules of a venue, what in the paper and in its
// PDF is against them, and the source archive.  features/submit.py does the
// reading; this file sends it the edits not saved yet.  Some findings have a
// correction: a click makes it, as one edit that Ctrl+Z takes back.
//
//   SUBMIT.f8(d)   F8 and Shift+F8 while the panel is shown (review.js)
'use strict';
const SUBMIT = {
  box: null, venues: [], set: null, res: null, archive: null, rules: '', text: '', path: '', aux: 0,
  at: null, step: 0, timer: 0, poll: 0, busy: false, edit: null, hidden: false, seq: 0, folds: {},
};
{
  const S = SUBMIT;
  const GROUPS = [['format', 'Pages and format'], ['anonymity', 'Anonymity'], ['layout', 'Margins and spacing'], ['build', 'Build and leftovers'], ['source', 'In the source only']];
  const PART = { references: 'the references', appendices: 'the appendices', acknowledgements: 'the acknowledgements', ethics: 'the ethics section', 'open-science': 'the open science section', ai: 'the statement on AI' };
  const post = async (path, body) => {
    const r = await fetch('/api/submit/' + path, { method: 'POST', headers: { 'X-Token': TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const d = r && await r.json().catch(() => null);
    return r && r.ok && d ? d : { error: (d && d.error) || 'no answer from the server' };
  };
  const TRI = '<path d="M8 2.2l6.3 11.3H1.7zM8 6.6v3.2M8 11.7h.01"/>', TICK = '<path d="M3 8.6l3.2 3.2L13 4.8"/>', PAGE = '<path d="M4 1.8h5.2l3 3v9.4H4zM9 1.8V5h3.2"/>';
  const icon = (path, cls) => { const s = el('span', 'sub-icon ' + cls); s.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${path}</g></svg>`; return s; };
  const venue = () => S.venues.find((v) => v.id === S.set.venue) || null;
  const stamp = () => Object.entries(FILES).map(([n, f]) => n + '\0' + (f.text || '')).join('\0');

  // The edits not saved yet, and the ranges that this version leaves out
  function texts() {
    commit(false);
    const all = verTexts(), scan = readSwitches(all), out = {};
    L.setSwitches([...scan.all.values()]);
    for (const c of scan.conds) {
      if (c.value === null || !c.close) continue;
      const first = c.flipped ? !c.value : c.value;
      const [a, b] = first ? (c.els ? [c.els[1], c.close[0]] : [0, 0]) : [c.open[1], c.els ? c.els[0] : c.close[0]];
      if (b > a) (out[c.file] = out[c.file] || []).push([a, b]);
    }
    return { scan, out, files: Object.fromEntries(Object.entries(all).filter(([n, t]) => t !== FILES[n].disk)) };
  }

  async function load() {
    const r = await fetch('/api/submit').then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (!r) { S.box.replaceChildren(el('p', '', 'The rules of the venues could not be read.')); return false; }
    S.venues = r.venues; S.set = r.settings; S.archive = r.archive; S.rules = r.rules; S.path = DOC.path;
    return true;
  }
  async function check() {
    if (!DOC || !S.set) return;
    if (!venue()) { S.res = null; draw(); return; }
    if (SRC.on) flushSource();
    const t = texts(), n = ++S.seq;
    S.have = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, f.text])); S.text = stamp(); S.aux = AUXVER; S.scan = t.scan; S.busy = true;
    const status = () => S.box.querySelector('.sub-status');
    if (status()) status().textContent = 'Checking…';
    // (a long paper takes a second or two: it says how far it is)
    const tick = setInterval(async () => {
      const p = await fetch('/api/submit/progress').then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (p && p.at && S.busy && n === S.seq && status()) status().textContent = `Checking… ${p.at[0]} of ${p.at[1]}`;
    }, 250);
    const r = await post('check', { venue: S.set.venue, files: t.files, out: t.out });
    clearInterval(tick);
    if (n !== S.seq) return;
    S.busy = false;
    if (r.error) toast('The check failed: ' + r.error, 'error'); else S.res = r;
    draw();
  }
  // again after an edit or a build, once the writer pauses, while the panel is open
  function watch() {
    clearInterval(S.timer);
    S.timer = setInterval(() => {
      if (PANELS.shown !== 'submit' || DIFF_SHOWN || S.busy || S.edit || !DOC || !S.set || Date.now() - lastTyping < 1500) return;
      if (S.path !== DOC.path) { S.res = null; load().then((ok) => ok && check()); }
      else if (venue() && (stamp() !== S.text || S.aux !== AUXVER)) check();
    }, 800);
  }
  async function keep(change) {
    Object.assign(S.set, change);
    const r = await post('settings', change);
    if (r.error) toast('This choice could not be saved: ' + r.error, 'error');
  }

  // ------------------------------------------------------- to a finding
  const openPdf = (page) => window.open('/pdf?' + Date.now() + (page ? '#page=' + page : ''), '_blank');
  // shown in the page, with the cursor left where it is (F8)
  // where a place of the last check is in the text as it is now
  function here(p) {
    const now = FILES[p.file] && FILES[p.file].text, at = now === undefined ? p.at : placeNow((S.have || {})[p.file], now, p.at);
    return at < 0 ? null : at === p.at ? p : { ...p, at, line: now.slice(0, at).split('\n').length };
  }
  function show(p) {
    p = p && here(p);
    const seg = p && !SRC.on && !DIFF.on ? segAtOffset(p.file, p.at) : null;
    if (!seg || !seg.el || !seg.el.isConnected || !seg.el.getClientRects().length) return;
    if (anchorHold) anchorHold();
    showLeftOut(seg.el);
    seg.el.scrollIntoView({ block: seg.el.offsetHeight > innerHeight * 0.7 ? 'start' : 'center' });
    flash(seg);
  }
  function flash(seg) {
    seg.el.classList.remove('boxflash'); void seg.el.offsetWidth; seg.el.classList.add('boxflash');
    setTimeout(() => seg.el.classList.remove('boxflash'), 1600);
  }
  async function go(p, source) {
    S.origin = null;                  // the cursor goes there, and stays
    if (DIFF.on && leaveDiff()) return;
    if (SRC.on) flushSource(); else commit(false);
    p = here(p);
    if (!p) { toast('This place has changed since the check: check again', 'error'); return; }
    const seg = source || SRC.on ? null : segAtOffset(p.file, p.at);
    if (!seg || !seg.el || !seg.el.isConnected || seg.el.firstElementChild && seg.el.firstElementChild.classList.contains('quiet')) {
      navPush();
      if (!SRC.on) await toggleSource(true);
      await openSourceFile(p.file, p.line, null, p.at);
      return;
    }
    navPush();
    showLeftOut(seg.el);
    seg.el.scrollIntoView({ block: seg.el.offsetHeight > innerHeight * 0.7 ? 'start' : 'center' });
    if (['para', 'quote', 'heading'].includes(seg.kind) && seg.edit) { try { setPaperCaret(seg, p.at); } catch (e) { /* the block is shown */ } }
    flash(seg);
  }
  function visit(f, source) {
    if (!f.places.length) { if (f.page) openPdf(f.page); return; }
    S.step = S.at === f.id ? (S.step + 1) % f.places.length : 0;
    S.at = f.id;
    for (const b of S.box.querySelectorAll('.sub-find')) mark(b);
    go(f.places[S.step], source);
  }
  function mark(b) {
    const f = b.finding, here = S.at === f.id, p = f.places[here ? Math.max(0, S.step) : 0];
    b.classList.toggle('current', here);
    if (here) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    b.querySelector('.sub-place').title = p ? p.file : '';
    b.querySelector('.sub-place').textContent = !p ? '' : `${p.file.split('/').pop()}, line ${p.line}` + (f.places.length > 1 ? ` · ${here && S.step >= 0 ? S.step + 1 + ' of ' : ''}${f.places.length} places` : '');
  }

  // -------------------------------------------------------- the corrections
  // The words go into the named version: into the switch the paper has for its
  // names, else into a new one, \ifanon, turned on.  The text stays in the source.
  function leaveOut(texts, scan, leave) {
    let s = scan.switches.find((x) => x.type === 'anon' && x.value !== null && x.kind !== 'env');
    const made = !s;
    if (made) {
      const all = Object.values(texts).join('\n'), name = ['anon', 'anonymous', 'anonversion'].find((n) => !scan.all.has(n) && !new RegExp('\\\\(if' + n + '|' + n + '(true|false))(?![A-Za-z@])').test(all));
      if (!name) return { error: 'The paper has switches of these names already: leave it out in the LaTeX view' };
      s = { id: name, name, kind: 'newif', full: false, on: true, opener: '\\if' + name, brace: false };
    } else s = verOpener(scan, s);
    const out = { ...texts };
    for (const x of leave) {
      const got = placeIn(out[x.file], scan.conds.filter((c) => c.file === x.file && c.close), s, x.at, x.end, s.full, null);
      if (got.error) return got;
      if (!got.same) out[x.file] = got.text;
    }
    return { texts: made ? withNewSwitch(out, s.name, true) : out, s, made };
  }
  async function correct(f) {
    if (f.fix.build) { await requestBuild(true); return; }      // (a clean one: the text is the same)
    if (SRC.on) flushSource(); else commit(false);
    if (stamp() !== S.text) { toast('The text changed meanwhile: look at the finding again', 'error'); check(); return; }
    const next = after(f);
    S.origin = null;
    if (f.fix.edits) { if (!CHECKS.fix(f)) return; } else {
      const got = leaveOut(verTexts(), verNow(), f.fix.leave);
      if (got.error || !got.texts) { toast(got.error || 'No \\documentclass found: leave it out in the LaTeX view', 'error'); return; }
      if (!await verApply(got.texts)) return;
      const named = !got.made && got.s.value === got.s.full;
      toast(named ? 'Only the named version prints this now, and it is the one set here. Print the anonymous version to leave it out. Ctrl+Z takes it back'
        : `Left out here, and kept for the named version${got.made ? `: \\${got.s.name}false prints it again` : ''}. Ctrl+Z takes it back, Ctrl+S saves it`, 'ok');
    }
    await check();
    if (PANELS.shown === 'submit' && !focusOn(next)) focusOn('again');
  }
  // where the keyboard goes when a finding is done: to the next one
  const after = (f) => { const all = finds(), i = all.findIndex((x) => x.finding.id === f.id), n = all[i + 1] || all[i - 1]; return n ? n.dataset.id : null; };

  // ---------------------------------------------------------- the rules
  function ruleLines(v) {
    const out = [], say = (key, text) => out.push([text, (v.unconfirmed || []).includes(key)]);
    const without = (v.not_counted || []).map((p) => PART[p]);
    say('pages', v.pages ? `At most ${v.pages} pages` + (without.length ? ', without ' + without.join(', ').replace(/, ([^,]*)$/, ' and $1') : ', everything counted') : 'No page limit');
    if (v.total_pages) say('total_pages', `At most ${v.total_pages} pages in all`);
    say('anonymous', v.anonymous ? 'Anonymous' : 'With the names of the authors');
    if ((v.classes || []).length) say('classes', 'Class: ' + v.classes.join(' or ') + (v.style ? ` with the style ${v.style}` : ''));
    if ((v.options || []).length) say('options', 'Class options: ' + v.options.join(', '));
    if (v.paper) say('paper', 'Paper size: ' + (v.paper === 'a4' ? 'A4' : 'US letter'));
    if (v.page_numbers) say('page_numbers', 'Page numbers');
    if (v.line_numbers) say('line_numbers', 'Line numbers');
    if (v.strict_layout) say('strict_layout', 'Margins, fonts and spacing of the class stay as they are');
    if ((v.sections || []).length) say('sections', 'Sections required: ' + v.sections.join(', '));
    if ((v.recommended_sections || []).length) say('sections', 'Sections recommended: ' + v.recommended_sections.join(', '));
    return out;
  }
  const btn = (text, id, fn, title) => { const b = el('button', '', text); b.type = 'button'; b.dataset.id = id; b.onclick = fn; if (title) b.title = title; return b; };
  function drawRules(into, v) {
    const d = el('details', 'sub-rules'), ul = el('ul'), lines = ruleLines(v), n = lines.filter(([, u]) => u).length;
    d.open = S.open !== undefined ? S.open : false;
    d.ontoggle = () => { S.open = d.open; };
    const sum = el('summary', '', 'Rules of the venue');
    sum.dataset.id = 'rules';
    if (v.own) sum.append(' (yours)');
    else if (n) sum.append(el('span', 'sub-unsure', `, ${n} not confirmed`));
    d.append(sum);
    for (const [text, unsure] of lines) { const li = el('li', '', text); if (unsure) li.append(el('span', 'sub-unsure', ' (not confirmed)')); ul.append(li); }
    d.append(ul);
    for (const x of v.notes || []) d.append(el('p', 'small', x));
    if (v.source) {
      const p = el('p', 'small', 'Source: '), a = el('a', '', v.source);
      a.href = v.source; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.className = 'sub-path'; a.dataset.id = 'source';
      p.append(a, v.read ? `, read ${v.read}. Look there again before you submit.` : ', not read yet. Look there before you submit.');
      d.append(p);
    }
    const row = el('div', 'sub-row');
    row.append(btn('Edit the rules', 'edit', () => { S.edit = { text: JSON.stringify(Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'own')), null, 1), error: '' }; draw(); S.box.querySelector('textarea').focus(); }));
    if (v.own) row.append(btn(v.own === 'changed' ? 'Back to the shipped rules' : 'Remove this venue', 'reset', async () => {
      const r = await post('venue', { id: v.id, reset: true });
      if (r.error) { toast(r.error, 'error'); return; }
      S.venues = r.venues; if (!venue()) await keep({ venue: '' });
      check(); draw();
    }));
    d.append(row);
    into.append(d);
  }
  function drawEdit(into) {
    const ta = el('textarea'), row = el('div', 'sub-row'), e = el('p', 'sub-warn', S.edit.error);
    ta.value = S.edit.text; ta.spellcheck = false; ta.setAttribute('aria-label', 'The rules of the venue'); ta.dataset.id = 'ruletext';
    ta.oninput = () => { S.edit.text = ta.value; };
    e.hidden = !S.edit.error; e.setAttribute('role', 'alert');
    const save = async () => {
      let rules;
      try { rules = JSON.parse(ta.value); } catch (x) { S.edit.error = 'Not valid JSON: ' + x.message; draw(); return; }
      const r = await post('venue', { rules });
      if (r.error) { S.edit.error = r.error; draw(); return; }
      S.venues = r.venues; S.edit = null; S.open = true;
      await keep({ venue: rules.id });
      check(); draw();
      toast('Your rules are saved', 'ok');
    };
    ta.addEventListener('keydown', (x) => {
      if (x.key === 'Enter' && (x.ctrlKey || x.metaKey) || x.key.toLowerCase() === 's' && x.ctrlKey && !x.altKey) { x.preventDefault(); x.stopPropagation(); save(); }
      else if (x.key === 'Escape') { x.preventDefault(); x.stopPropagation(); S.edit = null; draw(); }
    });
    row.append(btn('Save the rules', 'saverules', save, 'Ctrl+Enter'), btn('Cancel', 'cancelrules', () => { S.edit = null; draw(); }, 'Esc'));
    into.append(el('p', 'small', 'With another "id" this becomes a venue of its own. "unconfirmed" lists the rules you are not sure of.'), ta, e, row, el('p', 'small sub-path', 'Kept for all your papers in ' + S.rules));
  }

  // ------------------------------------------------------- the findings
  const finds = () => [...S.box.querySelectorAll('.sub-find')].filter((x) => x.getClientRects().length);
  // What is against a rule is a card with its button; what the author should
  // judge is a line.  Both: Enter does the first thing, Delete ignores.
  function item(f) {
    const bad = f.level === 'bad', gone = S.set.ignored.includes(f.id), c = el('div', 'sub-find ' + (bad && !gone ? 'co-card sub-card' : 'sub-item'));
    c.finding = f; c.tabIndex = 0; c.dataset.id = 'go-' + f.id; c.setAttribute('role', 'group'); c.setAttribute('aria-label', (bad ? 'To fix: ' : 'To look at: ') + f.text);
    const can = f.places.length || f.page, main = el('div', 'sub-main'), foot = el('div', 'sub-foot');
    main.append(el('div', 'sub-text', f.text), foot);
    foot.append(el('span', 'sub-place'));
    if (bad && !gone) c.append(icon(TRI, 'sub-bad'));
    c.append(main);
    const goTitle = 'Put the cursor there. Ctrl+click: in the source' + (f.places.length > 1 ? '. Again: the next place' : '');
    const goBtn = () => (f.places.length ? btn('Go there', 'there-' + f.id, (e) => visit(f, e.ctrlKey || e.metaKey), goTitle) : btn('Open the PDF', 'there-' + f.id, () => openPdf(f.page), `At page ${f.page}`));
    if (gone) c.append(btn('Bring back', 'x-' + f.id, () => ignore(f, true)));
    else {
      let lead = null;
      if (f.kind === 'name' && S.scan && !S.scan.switches.some((s) => s.type === 'anon' && s.value === s.full)) {
        const a = btn('Make an anonymous version…', 'details', () => openPaper({ anonymous: true, classes: (venue() || {}).classes }), 'A new file without the names, for this venue or another. You see it before anything is written');
        a.className = 'quiet'; foot.append(a);
      }
      if (f.fix) { lead = btn(f.fix.label, 'fix-' + f.id, () => correct(f), f.fix.build ? 'A clean build: figures are then found by a path that starts at the paper' : f.fix.leave ? 'Only the named version prints it then. The text stays in the source; Ctrl+Z takes it back' : 'Changes the text, as one edit: Ctrl+Z takes it back'); if (can) { const g = goBtn(); g.className = 'quiet'; foot.append(g); } }
      else if (can) lead = goBtn();
      if (lead) { lead.dataset.lead = '1'; lead.classList.add('sub-do'); }
      if (f.page && f.places.length) { const p = btn('p. ' + f.page, 'page-' + f.id, () => openPdf(f.page), 'Open the PDF at this page'); p.className = 'quiet'; foot.append(p); }
      const x = btn('Ignore', 'x-' + f.id, () => ignore(f, false), 'I looked at it: do not list it again for this paper (Delete)');
      x.className = 'quiet sub-x'; x.setAttribute('aria-label', 'Ignore: ' + f.text);
      const side = el('div', 'sub-side');
      if (lead) side.append(lead);
      side.append(x);
      c.append(side);
    }
    c.onclick = (e) => { if (!e.target.closest('button') && getSelection().isCollapsed && !gone) { pick(f); show(f.places[0]); } };
    mark(c);
    return c;
  }
  function pick(f) {
    if (S.at !== f.id) { S.at = f.id; S.step = -1; }
    for (const b of S.box.querySelectorAll('.sub-find')) mark(b);
    focusOn('go-' + f.id);
  }
  function ignore(f, gone) {
    const next = after(f);
    keep({ ignored: gone ? S.set.ignored.filter((i) => i !== f.id) : [...S.set.ignored, f.id] });
    draw();
    focusOn(next);
  }
  // F8 and Shift+F8 while the panel is shown: the next line of it, shown in the
  // page too.  Esc brings the cursor and the view back.
  S.f8 = (d) => {
    if (PANELS.shown !== 'submit' || !S.res || S.edit) return false;
    const all = finds().filter((x) => !S.set.ignored.includes(x.finding.id));
    if (!all.length) { toast('Nothing is left to look at for this venue', 'ok'); return true; }
    if (!S.box.contains(document.activeElement)) { const place = SRC.on ? null : navPlace(); S.origin = place && { place, caret: place.caret }; }
    const i = all.findIndex((x) => x.finding.id === S.at), n = all[i < 0 ? (d > 0 ? 0 : all.length - 1) : (i + d + all.length) % all.length];
    pick(n.finding);
    n.scrollIntoView({ block: 'nearest' });
    show(n.finding.places[0]);
    announce(`${all.indexOf(n) + 1} of ${all.length}. ${n.finding.text}`);
    return true;
  };
  function back() {
    const o = S.origin;
    S.origin = null;
    restoreAnchor(o.place);
    if (o.caret && o.caret.startContainer.isConnected) caretBack(o.caret); else document.activeElement.blur();
  }
  // a line that is as it should be
  function good(text, more) {
    const c = el('div', 'co-card sub-card sub-good'), main = el('div', 'sub-main');
    main.append(el('div', 'sub-text', text));
    if (more) main.append(el('div', 'sub-foot', more));
    c.append(icon(TICK, 'sub-ok'), main);
    return c;
  }
  const focusOn = (id) => { const b = id && S.box.querySelector(`[data-id="${CSS.escape(id)}"]`); if (b) b.focus({ preventScroll: true }); return !!b; };
  function drawFindings(into, v) {
    const r = S.res, live = r.findings.filter((f) => !S.set.ignored.includes(f.id));
    const bad = (...groups) => live.filter((f) => f.level === 'bad' && groups.includes(f.group)), any = (...kinds) => live.some((f) => kinds.includes(f.kind)), plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
    if (!r.pdf || r.old) {
      const p = el('p', 'sub-warn', !r.pdf ? 'There is no PDF yet, so the pages and what is printed are not checked. ' : 'The PDF is older than the text, so the page count and what is printed may be too. '), b = el('button', '', editedFiles().length ? 'Save and build' : 'Build now');
      b.dataset.id = 'build-first';
      b.disabled = BUILD.state === 'running';
      b.onclick = () => { if (editedFiles().length && !BUILDS.ask) applyAndSave(); else buildNow(); };
      p.append(b); into.append(p);
    }
    if (r.tools.length) into.append(el('p', 'sub-warn', `Not installed: ${r.tools.join(', ')} (poppler). The PDF is only partly checked.`));
    const sw = v.anonymous && S.scan && S.scan.switches.find((s) => s.type === 'anon' && s.value !== null && s.value === s.full);
    if (sw) {
      const p = el('p', 'sub-warn', 'This is the named version of the paper. ');
      p.append(btn('Print the anonymous version', 'anon', async () => { await setSwitch(sw.id, !sw.value); check(); }, 'Changes the switch ' + verSource(sw) + ' in the source; Ctrl+Z takes it back'));
      into.append(p);
    }
    // what is left to do, and one line for each thing that is as it should be
    const list = el('div', 'sub-cards'), add = (fs) => list.append(...fs.map(item));
    add(bad('build'));
    if (r.pages) {
      const p = r.pages, n = p.filled && p.filled <= p.counted ? p.filled.toFixed(1) : String(p.counted), without = (v.not_counted || []).filter((x) => x === 'references' || x === 'appendices').map((x) => PART[x]);
      const said = `${p.about ? 'About ' : ''}${n}${v.pages ? ` of ${v.pages}` : ''} page${(v.pages || p.counted) === 1 ? '' : 's'}`, more = `${p.total} in the PDF${p.total > p.counted && without.length ? ', with ' + without.join(' and ') : ''}` + (p.about ? '. The PDF was built without SyncTeX, so the end of the text is found by its headings' : '');
      if (!any('pages')) list.append(good(said, more));
    }
    add(bad('format'));
    if (r.pdf && !bad('build').length) list.append(good('No ??, fonts embedded, no notes left'));
    if (v.anonymous) {
      add(bad('anonymity'));
      if (r.names.length + S.set.names.length && !any('name', 'name-part', 'macro-name', 'mail', 'pdf-author', 'pdf-info', 'figure-author', 'pdf-mail') && r.pdf && !r.old) list.append(good(r.findings.some((f) => f.kind === 'name-cited') ? 'No names in the text or the PDF, but for the references' : 'No names in the text or the PDF'));
      if (r.others && !any('other-file')) list.append(good(`No names in ${r.others === 1 ? 'the other file' : `the ${r.others} other files`} of the paper`));
    }
    add(bad('layout'));
    add(bad('source'));
    if (v.strict_layout && !live.some((f) => f.group === 'layout')) list.append(good('Margins and spacing are those of the class'));
    into.append(list);
    drawArchive(into, v);
    const look = live.filter((f) => f.level !== 'bad');
    if (look.length) {
      into.append(el('h3', '', `To look at (${look.length})`), el('p', 'small', 'These may be as you want them.'));
      for (const [g, title] of GROUPS) {
        const some = look.filter((f) => f.group === g);
        if (some.length) into.append(el('h4', 'sub-group', title), ...some.map(item));
      }
    }
    const fixes = live.length - look.length;
    S.sum = [fixes ? `${fixes} to fix` : 'Nothing to fix', look.length ? `${look.length} to look at` : ''].filter(Boolean).join(', ');
    const gone = r.findings.filter((f) => S.set.ignored.includes(f.id));
    if (gone.length) {
      const d = el('details'), s = el('summary', '', `${gone.length} ignored`);
      s.dataset.id = 'ignored'; d.open = S.hidden; d.ontoggle = () => { S.hidden = d.open; };
      d.append(s, ...gone.map(item));
      into.append(d);
    }
    if (v.anonymous) {
      const lab = el('label', 'sub-field', 'More names to look for, with commas'), i = el('input');
      i.type = 'text'; i.value = S.set.names.join(', '); i.dataset.id = 'names'; i.spellcheck = false;
      i.placeholder = 'a project, a lab, a colleague';
      i.onchange = () => { keep({ names: i.value.split(',').map((x) => x.trim()).filter(Boolean) }).then(check); };
      lab.append(i);
      into.append(lab, el('p', 'small', r.names.length ? 'Looked for already: ' + r.names.join(', ') + '; first names and surnames also alone, and in the names of commands.' : 'No names were found in the front matter: write those of the authors here.'));
    }
  }

  // -------------------------------------------------------- the archive
  const size = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' kB' : (n / 1048576).toFixed(1) + ' MB');
  function drawArchive(into, v) {
    const a = S.archive, running = a && a.state === 'running', done = a && a.state === 'done', well = done && a.proof === 'ok' && !a.leaks.length;
    const c = el('div', 'co-card sub-card sub-zip'), main = el('div', 'sub-main'), st = el('div', 'sub-archive'); st.setAttribute('role', 'status');
    const b = btn(running ? 'Making it…' : done ? 'Make it again' : 'Make the archive', 'make', makeArchive, 'A .zip with only the files the paper needs, built once in an empty folder');
    b.className = 'sub-do'; b.disabled = !!running;
    c.append(icon(well ? TICK : a && !running && !(done && a.proof === 'ok') ? TRI : PAGE, well ? 'sub-ok' : a && !running && !(done && a.proof === 'ok') ? 'sub-bad' : ''), main, b);
    main.append(el('div', 'sub-text', done ? '' : 'Source archive'), st);
    const what = el('details', 'sub-what'), sum = el('summary', '', 'What goes in');
    sum.dataset.id = 'what'; what.open = !!S.what; what.ontoggle = () => { S.what = what.open; };
    what.append(sum);
    const tick = (text, key) => { const l = el('label', 'sub-tick'), i = el('input'); i.type = 'checkbox'; i.checked = S.set[key]; i.dataset.id = key; i.onchange = () => keep({ [key]: i.checked }); l.append(i, text); what.append(l); };
    tick('Leave out the comments', 'strip');
    tick('With the .bib files (the .bbl is always in it)', 'bib');
    what.append(el('p', 'small', `Only the files LaTeX read${v.anonymous ? ', without what only the named version prints' : ''}. Your comments, your history and Git stay out.`));
    main.append(what);
    into.append(c);
    if (!a) { st.append(el('p', 'small', 'Built once in an empty folder, to see that it works alone.')); return; }
    if (running) { st.append(el('p', 'small', a.step)); return; }
    if (a.state === 'error') { st.append(el('p', '', 'No archive: ' + a.message)); return; }
    const link = el('a', '', a.name);
    link.href = '/api/submit/zip'; link.download = a.name; link.dataset.id = 'zip'; link.title = 'Save a copy';
    main.firstChild.append(link, `, ${a.files.length} file${a.files.length === 1 ? '' : 's'}, ${a.proof === 'ok' ? 'builds alone.' : a.proof === 'differs' ? 'builds alone, but not to the same PDF.' : 'does not build alone.'}`);
    if (a.proof !== 'ok') st.append(el('p', '', a.message));
    const row = el('p', 'small', `Nothing was uploaded. ${a.pages && a.proof === 'ok' ? `${a.pages} page${a.pages === 1 ? '' : 's'}, the same text as your PDF. ` : ''}${size(a.size)}, made at ${a.at}. `);
    const sh = btn('Show the file', 'show', showFile, a.path); sh.className = 'quiet'; row.append(sh);
    st.append(row);
    // (what may name the authors has the width of the card)
    const more = el('div', 'sub-more'), fold = (text, key, ...x) => { const d = el('details'), s = el('summary', '', text); s.dataset.id = key; d.open = !!S.folds[key]; d.ontoggle = () => { S.folds[key] = d.open; }; d.append(s, ...x); more.append(d); };
    const rows = (list) => { const ul = el('ul', 'sub-files'); for (const [x, y] of list) { const li = el('li'); li.append(el('span', '', x), el('span', '', y)); ul.append(li); } return ul; };
    c.append(more);
    if (a.leaks.length) fold(`${a.leaks.length} place${a.leaks.length === 1 ? '' : 's'} in it may name you`, 'leaks', rows(a.leaks.map((x) => [x.text, x.file + (x.line ? ':' + x.line : '')])));
    else if (a.searched) more.append(el('p', 'small', a.searched.length ? `No names, paths, grants or thanks were found in it${(a.unseen || []).some((x) => x.includes('. They have ')) ? ', but for the references' : ''}.` : 'No paths, grants or thanks were found in it.'));
    if (a.searched || a.notes.length) fold('What was searched', 'searched', ...(a.searched && a.searched.length ? [el('p', 'small', 'Names looked for: ' + a.searched.join(', ') + '.')] : []),
      ...(a.unseen && a.unseen.length ? [el('p', 'small', 'Not searched: ' + a.unseen.join('; ') + '.')] : []), ...(a.notes.length ? [el('p', 'small', a.notes.join('. ') + '.')] : []));
    fold(`${a.files.length} file${a.files.length === 1 ? '' : 's'}`, 'files', rows(a.files.map((f) => [f.name, size(f.size)])));
    more.append(what);
  }
  async function showFile() {
    const r = await post('show', {});
    if (r.error) toast(r.error, 'error'); else if (!r.shown) toast('It is in ' + r.path, 'ok');
  }
  async function makeArchive() {
    if (SRC.on) flushSource();
    const t = texts(), r = await post('make', { venue: S.set.venue, files: t.files, out: t.out });
    if (r.error) { toast('No archive: ' + r.error, 'error'); return; }
    S.archive = { state: 'running', step: 'Starting…' };
    draw(); follow();
  }
  async function follow() {
    clearTimeout(S.poll);
    const r = await fetch('/api/submit/archive').then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (r && r.archive) S.archive = r.archive;
    if (S.archive && S.archive.state === 'running') { S.poll = setTimeout(follow, 700); const p = S.box.querySelector('.sub-archive p'); if (p) p.textContent = S.archive.step; return; }
    if (PANELS.shown === 'submit') draw();
    if (S.archive) toast(S.archive.state === 'error' ? 'No archive: ' + S.archive.message : S.archive.proof === 'ok' ? 'The source archive is made, and it builds' : 'The source archive is made: ' + S.archive.message, S.archive.state === 'done' && S.archive.proof === 'ok' ? 'ok' : 'error');
  }

  // ---------------------------------------------------------- the panel
  function draw() {
    const box = S.box, had = box.contains(document.activeElement) ? document.activeElement.dataset.id : null, top = box.scrollTop, v = venue();
    const typed = had === 'names' ? { value: document.activeElement.value, at: document.activeElement.selectionStart } : null;
    S.sum = '';
    const lab = el('label', 'sub-field', 'Venue'), pick = el('select'), out = [];
    pick.dataset.id = 'venue';
    pick.append(new Option('Choose a venue…', ''));
    for (const x of S.venues) pick.append(new Option(x.name, x.id));
    pick.value = v ? v.id : '';
    pick.onchange = async () => { S.edit = null; S.res = null; await keep({ venue: pick.value }); draw(); check(); };
    lab.append(pick);
    const body = el('div');
    out.push(lab, body);
    if (S.edit) drawEdit(body);
    else if (!v) body.append(el('p', 'small', 'The paper and its PDF are checked against the rules of the venue: pages, names, margins, notes left in the text. Nothing changes in the paper until you press a button that says so.'));
    else {
      drawRules(body, v);
      const row = el('div', 'sub-row sub-head'), st = el('span', 'sub-status'), again = btn('Check again', 'again', check); st.setAttribute('role', 'status');
      again.className = 'quiet';
      row.append(st, again);
      body.append(row);
      if (S.res && S.res.venue.id === v.id) drawFindings(body, v); else drawArchive(body, v);
      st.textContent = S.busy ? 'Checking…' : S.sum;
    }
    box.replaceChildren(...out);
    box.scrollTop = top;
    focusOn(had);
    if (typed && document.activeElement.dataset.id === 'names') { document.activeElement.value = typed.value; document.activeElement.setSelectionRange(typed.at, typed.at); }
    setPanelBadge('submit', v && S.res ? S.res.findings.filter((f) => f.level === 'bad' && !S.set.ignored.includes(f.id)).length : 0);
  }
  addPanel({
    id: 'submit', title: 'Submission', keys: ['C-M-U'],
    icon: '<path d="M14 2 2 7l5 2 2 5z"/><path d="M14 2 7 9"/>',
    open(box) {
      if (!S.box) {
        S.box = box;
        box.addEventListener('keydown', (e) => {
          // (the program's own shortcuts rest while a field has the keyboard)
          if (e.target.tagName === 'SELECT' && ['review-next', 'review-prev'].some((id, k) => keysOfAct(id).includes(keyName(e)) && S.f8(k ? -1 : 1))) { e.preventDefault(); return; }
          if (e.key === 'Escape' && S.origin && !e.target.closest('input, textarea, select')) { e.preventDefault(); e.stopPropagation(); back(); return; }
          const b = e.target.closest('.sub-find');
          if (!b || e.altKey) return;
          const all = finds(), i = all.indexOf(b);
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = all[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) { pick(n.finding); n.scrollIntoView({ block: 'nearest' }); } }
          else if (e.key === 'Delete') { e.preventDefault(); const x = b.querySelector('.sub-x'); if (x) x.click(); }
          else if (e.key === 'Enter' && e.target === b) {
            e.preventDefault();
            if ((e.ctrlKey || e.metaKey) && b.finding.places.length) { visit(b.finding, true); return; }
            const lead = b.querySelector('[data-lead]') || b.querySelector('button'); if (lead) lead.click();
          }
        });
      }
      watch();
      const free = document.activeElement === document.body || !!document.activeElement.closest('#chrome, #panel, #doc');
      (S.set && S.path === DOC.path ? Promise.resolve(true) : load()).then((ok) => {
        if (!ok) return;
        draw();
        if (free && PANELS.shown === 'submit') focusOn('venue');
        if (S.archive && S.archive.state === 'running') follow();
        return check();
      });
    },
    close() { clearInterval(S.timer); S.origin = null; },
  });
}
