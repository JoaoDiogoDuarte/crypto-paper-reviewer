// From the paper to the chat (chat.js): the bar at a selection, the list that @
// opens in the message, files of the author's own, and the passages of the
// paper that the editor sends with a message.
'use strict';
{
  const act = (id) => ACTION_DEFS.find((d) => d[0] === id);

  // ------------------------------------------------------ the bar at a selection

  const bar = el('div');
  bar.id = 'selbar'; bar.hidden = true;
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'The selected text');
  bar.onmousedown = (e) => e.preventDefault();          // the selection stays
  for (const [text, id, run] of [['Add to chat', 'chat-add', () => act('chat-add')[4]()], ['Comment', 'comment', () => act('comment')[4]()], ['Read from here', 'read', () => TTS.playHere()]]) {
    const b = el('button', '', text);
    b.type = 'button'; b.tabIndex = -1; b.dataset.act = id;
    b.onclick = () => { hide(); run(); };
    bar.append(b);
  }
  document.body.append(bar);
  // its switch in Settings, kept in this browser
  CHAT.selbar = () => { try { return localStorage.getItem('selbar') !== '0'; } catch (e) { return true; } };
  CHAT.setSelbar = (on) => { try { localStorage.setItem('selbar', on ? '1' : '0'); } catch (e) { toast('This browser does not keep settings', 'error'); } hide(); };
  let soon = 0;
  const hide = () => { clearTimeout(soon); bar.hidden = true; };
  function selected() {
    const s = getSelection();
    if (!s.rangeCount || s.isCollapsed || !CHAT.selbar() || SRC.on || DIFF.on || document.body.classList.contains('referee') || !$('#drawer').hidden || document.querySelector('.popover:not([hidden])')) return null;
    const r = s.getRangeAt(0);
    if (FV.page && FV.page.host.contains(r.commonAncestorContainer)) return null;      // a table or a game has a bar of its own there
    return doc.contains(r.commonAncestorContainer) && /\S/.test(s.toString() || (r.cloneContents().querySelector('.chip') ? 'x' : '')) ? r : null;
  }
  function place() {
    const r = selected(), rects = r ? [...r.getClientRects()].filter((x) => x.width > 1 && x.height > 1) : [];
    if (!rects.length) { hide(); return; }
    bar.hidden = false;
    const top = Math.min(...rects.map((x) => x.top)), bottom = Math.max(...rects.map((x) => x.bottom)), line = rects.filter((x) => x.top < top + 12);
    const mid = (Math.min(...line.map((x) => x.left)) + Math.max(...line.map((x) => x.right))) / 2;
    const page = doc.getBoundingClientRect(), right = document.body.classList.contains('panel') ? $('#panel').getBoundingClientRect().left : innerWidth;
    const h = bar.offsetHeight, w = bar.offsetWidth, under = chromeBottom() + 6;
    const y = top - h - 8 >= under ? top - h - 8 : bottom + 8;      // no room above: under it
    if (bottom < under || top > innerHeight || y + h > innerHeight - 4) { bar.hidden = true; return; }
    bar.style.top = Math.round(y) + 'px';
    bar.style.left = Math.round(Math.max(Math.max(8, page.left), Math.min(mid - w / 2, right - w - 8))) + 'px';
  }
  function show(after) {
    clearTimeout(soon);
    soon = setTimeout(() => {
      if (!selected()) return;
      const key = act('chat-add') && keysOfAct('chat-add')[0], first = bar.firstChild;
      first.replaceChildren('Add to chat', ...(key ? [el('kbd', '', prettyChord(key))] : []));
      place();
    }, after);
  }
  addEventListener('pointerdown', (e) => { if (!bar.contains(e.target)) hide(); }, true);
  addEventListener('pointerup', (e) => { if (!bar.contains(e.target)) show(150); }, true);
  addEventListener('keydown', (e) => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) hide(); }, true);
  addEventListener('keyup', (e) => { if (e.key === 'Shift') show(300); }, true);
  document.addEventListener('selectionchange', () => { if (!bar.hidden && !selected()) hide(); });
  addEventListener('scroll', () => { if (!bar.hidden) place(); }, { passive: true, capture: true });
  addEventListener('resize', hide);

  // ------------------------------------------------- @: a result, a section, a figure

  const pick = { box: null, rows: [], at: 0, all: null };
  function everything() {
    const claims = [];
    CHAT.claimAt(null, claims);
    const at = new Map(claims.map((c) => [c.from, c])), out = [];
    for (const s of ORDER) {
      if (s.removed) continue;
      if (at.has(s)) {
        const c = at.get(s), title = c.el.querySelector('.thmtitle'), say = title ? CHAT.wordsOf(title) : CHAT.wordsOf(s.el).replace(CHAT.wordsOf(c.el), '').trim();
        out.push({ name: c.name, more: say.slice(0, 80), get: () => CHAT.ofBlock(s) });
      } else if (s.kind === 'heading') out.push({ name: headingTitle(s) || 'Untitled', more: 'Section', word: `\u201c${headingTitle(s) || 'Untitled'}\u201d`, get: () => CHAT.ofSection(s) });
      else if (s.kind === 'figure' || s.kind === 'table') {
        const [name, more] = CHAT.captionOf(s);
        out.push({ name, more: more.slice(0, 80), get: () => CHAT.ofBlock(s) });
      }
    }
    return out;
  }
  const asked = () => { const i = CHAT.ui.input; return i.selectionStart === i.selectionEnd ? /(?:^|\s)@([^\n@]{0,40})$/.exec(i.value.slice(0, i.selectionStart)) : null; };
  function closePick() { if (pick.box) { pick.box.remove(); pick.box = null; pick.all = null; CHAT.ui.input.removeAttribute('aria-activedescendant'); CHAT.ui.input.setAttribute('aria-expanded', 'false'); } }
  function drawPick() {
    const m = asked();
    if (!m || pick.shut === m.index) { if (!m) pick.shut = null; closePick(); return; }
    pick.all = pick.all || everything();
    const q = m[1].toLowerCase().split(/\s+/).filter(Boolean);
    const fits = pick.all.filter((x) => q.every((w) => (x.name + ' ' + x.more).toLowerCase().includes(w)));
    // what is named so comes before what only mentions it
    const said = m[1].toLowerCase().trim(), rank = (x) => (x.name.toLowerCase().startsWith(said) ? 0 : 1);
    pick.rows = fits.sort((a, b) => rank(a) - rank(b));
    if (!pick.rows.length) { closePick(); return; }
    if (!pick.box) {
      pick.box = el('div', 'chat-pickbox'); pick.box.id = 'chat-pickbox';
      pick.box.setAttribute('role', 'listbox'); pick.box.setAttribute('aria-label', 'Results, sections and figures');
      pick.box.onmousedown = (e) => e.preventDefault();
      CHAT.ui.input.setAttribute('aria-controls', pick.box.id); CHAT.ui.input.setAttribute('aria-expanded', 'true');
      CHAT.ui.input.closest('.chat-box').append(pick.box);
    }
    pick.at = 0;
    pick.box.textContent = '';
    pick.rows.forEach((x, i) => {
      const row = el('div', 'chat-pickrow');
      row.id = 'chat-pick-' + i; row.setAttribute('role', 'option');
      row.append(el('span', 'chat-pickname', x.name), el('span', 'chat-pickmore', x.more));
      row.onclick = () => take(x);
      pick.box.append(row);
    });
    mark();
  }
  function mark() {
    [...pick.box.children].forEach((r, i) => r.setAttribute('aria-selected', String(i === pick.at)));
    pick.box.children[pick.at].scrollIntoView({ block: 'nearest' });
    CHAT.ui.input.setAttribute('aria-activedescendant', 'chat-pick-' + pick.at);
  }
  function take(x) {
    const i = CHAT.ui.input, m = asked(), end = i.selectionStart;
    closePick();
    // (its name stands in the sentence, as it is printed)
    if (m) i.setRangeText(x.word || x.name, end - m[1].length - 1, end, 'end');
    i.dispatchEvent(new Event('input'));
    CHAT.add(x.get());
  }
  function pickKey(e) {
    if (!pick.box || e.target !== CHAT.ui.input || e.isComposing) return;
    const n = pick.rows.length;
    if (e.key === 'ArrowDown') pick.at = (pick.at + 1) % n;
    else if (e.key === 'ArrowUp') pick.at = (pick.at + n - 1) % n;
    else if (e.key === 'Escape') { pick.shut = asked().index; closePick(); } else if (e.key === 'Tab' && !e.shiftKey || e.key === 'Enter' && !e.shiftKey) take(pick.rows[pick.at]);
    else return;
    e.preventDefault(); e.stopPropagation();
    if (pick.box) mark();
  }

  // -------------------------------------------------------------------- files

  const LARGEST = 20 << 20;
  const read = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error(`${f.name} could not be read`)); r.readAsDataURL(f); });
  function addFiles(files, name = null) {
    const work = (async () => {
      for (const f of files) {
        const label = name ? name(f) : f.name, wait = { label: label + ' \u2026', file: '', text: '', attached: true };
        CHAT.context.push(wait); CHAT.drawContext();
        let got = null;
        try {
          if (f.size > LARGEST) throw new Error(`${label} is too large: a file for the chat may have 20 MB`);
          got = await CHAT.call('/attach', { name: label, data: await read(f) });
        } catch (e) { CHAT.complain(e); }
        const i = CHAT.context.indexOf(wait);
        if (i >= 0) CHAT.context.splice(i, 1, ...(got ? [{ label: got.label, file: '', text: '', attached: true, kind: got.kind, upload: got.upload }] : []));
        else if (got) CHAT.call('/detach', { upload: got.upload }).catch(() => {});       // taken out meanwhile
        CHAT.drawContext();
        if (got) announce(`${got.label} added to the chat`);
      }
    })();
    const all = CHAT.adding = Promise.all([CHAT.adding, work]).then(() => { if (CHAT.adding === all) CHAT.adding = null; });
    if (CHAT.ui.input) CHAT.ui.input.focus({ preventScroll: true });
  }
  function chooseFiles() {
    const i = el('input');
    i.type = 'file'; i.multiple = true; i.accept = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.md,.tex,.bib,.csv,.log,.py,.sage,.ec,text/*';
    i.onchange = () => addFiles([...i.files]);
    i.click();
  }
  const carries = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files') && CHAT.ui.input && CHAT.ui.input.isConnected;
  const panel = PANELS.all.get('chat').el;
  panel.addEventListener('dragover', (e) => { if (!carries(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; panel.classList.add('chat-drop'); });
  panel.addEventListener('dragleave', (e) => { if (!panel.contains(e.relatedTarget)) panel.classList.remove('chat-drop'); });
  panel.addEventListener('drop', (e) => { panel.classList.remove('chat-drop'); if (!carries(e) || !e.dataTransfer.files.length) return; e.preventDefault(); addFiles([...e.dataTransfer.files]); });

  // ------------------------------------------- the passages that go along
  //
  // Asked of the server while the message is written, when it points at
  // something (paperindex.along).  Each can be left out.

  const along = { parts: [], without: new Set(), t: 0, sig: '', n: 0 };
  CHAT.along = () => { const without = [...along.without]; along.without.clear(); return DOC.referee || !CHAT.may('along') ? {} : { along: 'pointed', without }; };
  CHAT.contextDrawn = () => {
    if (!CHAT.ui.with || !CHAT.ui.input || DOC.referee) return;
    const text = CHAT.ui.input.value, context = CHAT.context.filter((c) => c.file), sig = JSON.stringify([CHAT.id, text.trim(), context.map((c) => [c.file, c.from, c.to])]);
    if (sig === along.sig) { drawAlong(); return; }
    along.sig = sig;
    clearTimeout(along.t);
    if (!CHAT.may('along') || !context.length && !text.trim()) { along.n++; along.parts = []; along.without.clear(); drawAlong(); return; }
    along.t = setTimeout(async () => {
      const n = ++along.n, files = {};
      for (const [k, f] of Object.entries(FILES)) if (f.text !== f.disk) files[k] = f.text;
      try {
        const d = await CHAT.call('/along', { chat: CHAT.id, text, context, files });
        if (n !== along.n) return;
        along.parts = d.points ? d.parts : [];
      } catch (e) { if (n !== along.n) return; along.parts = []; }
      drawAlong();
    }, context.length && !text.trim() ? 60 : 600);
  };
  CHAT.settingChanged = (what) => {
    if (what === 'along') { along.sig = ''; CHAT.contextDrawn(); }
    if (what === 'build' && CHAT.recheck) CHAT.recheck();
  };
  // (the server counts tokens; a word is about 4/3 of one)
  const words = (n) => { const w = n * 0.75; return `about ${(w < 100 ? Math.max(10, Math.round(w / 10) * 10) : Math.round(w / 50) * 50).toLocaleString('en')} words`; };
  function drawAlong() {
    const b = CHAT.ui.with, p = CHAT.ui.withList, sent = along.parts.filter((x) => !along.without.has(x.id));
    b.hidden = !along.parts.length;
    if (b.hidden) { p.hidden = true; return; }
    b.textContent = sent.length ? `With ${sent.length} passage${sent.length === 1 ? '' : 's'} of the paper, ${words(sent.reduce((a, x) => a + x.size, 0))}` : 'Without passages of the paper';
    if (!p.hidden && p.contains(document.activeElement)) return;        // (being chosen from)
    p.replaceChildren(el('p', 'chat-about', 'The editor sends these with your message, so that the assistant need not search for them.'));
    for (const x of along.parts) {
      const row = el('label', 'chat-withrow'), c = el('input');
      c.type = 'checkbox'; c.checked = !along.without.has(x.id);
      c.onchange = () => { if (c.checked) along.without.delete(x.id); else along.without.add(x.id); drawAlong(); };
      row.title = x.text.slice(0, 900);
      row.append(c, el('span', '', x.label), el('span', 'chat-withmore', `${x.file ? `${x.file.split('/').pop()}, lines ${x.from}\u2013${x.to}, ` : ''}${words(x.size)}`));
      p.append(row);
    }
  }

  // ------------------------------------------------ what the panel gets when it is built

  CHAT.built = (box, adds) => {
    const { ui } = CHAT;
    along.sig = ''; pick.box = null;
    const claim = CHAT.button('', 'Result, section or figure', '', () => {
      const i = ui.input, before = i.value.slice(0, i.selectionStart);
      i.focus();
      i.setRangeText((/(^|\s)$/.test(before) ? '' : ' ') + '@', i.selectionStart, i.selectionEnd, 'end');
      pick.shut = null;
      i.dispatchEvent(new Event('input'));
    });
    claim.append(el('kbd', '', '@'));
    adds.append(claim, CHAT.button('', 'File from this computer\u2026', '', chooseFiles));
    ui.with = CHAT.button('chat-with', '', 'Passages of the paper that go with the message');
    ui.withList = CHAT.popover('chat-with-pop', ui.with, 'Passages that go with the message', false);
    ui.with.hidden = true;
    ui.input.before(ui.with);
    ui.input.after(el('div', 'chat-dropsay', 'Drop the file here to add it to the message'));
    let used = false;
    new MutationObserver(() => {
      const p = ui.withList, first = p.querySelector('input');
      if (!p.hidden) { used = true; if (first) first.focus(); } else if (used) { used = false; if (document.activeElement === document.body || p.contains(document.activeElement)) ui.input.focus(); }
    }).observe(ui.withList, { attributes: true, attributeFilter: ['hidden'] });
    ui.input.addEventListener('input', drawPick);
    ui.input.addEventListener('blur', () => closePick());
    box.addEventListener('keydown', pickKey, true);
    ui.input.addEventListener('paste', (e) => {
      const files = e.clipboardData ? [...e.clipboardData.files] : [];
      if (!files.length || (e.clipboardData.getData('text/plain') || '').trim()) return;
      e.preventDefault();
      addFiles(files, (f) => (/^image\.\w+$/.test(f.name) ? 'Pasted picture' + f.name.slice(5) : f.name));
    });
  };
  if (CHAT.ui.input) CHAT.built(CHAT.ui.input.closest('.chat-box'), document.getElementById('chat-add-pop'));
}
