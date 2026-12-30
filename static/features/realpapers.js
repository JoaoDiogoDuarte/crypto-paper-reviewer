// What the folder of a paper may run (features/realpapers.py): its Makefile,
// its latexmkrc or a build command of its .paper-editor.json can start any
// program.  The first build that would use them waits for an answer, given
// once for the folder; ☰ opens the question again.
'use strict';
{
  const box = el('section', '');
  box.id = 'trustbox'; box.hidden = true;
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-labelledby', 'trust-title');
  document.body.append(box);
  let shownFor = null, before = null;      // the state the box opened for; what had the focus

  function close() {
    const inside = box.contains(document.activeElement);
    box.hidden = true;
    if (inside) { if (before && before.isConnected && before !== document.body) before.focus(); else caretBack(); }
  }

  async function open(focus) {
    const r = await fetch('/api/trust').then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (!r) return toast('The editor could not read what the folder would run', 'error');
    if (!r.files.length) { box.hidden = true; return toast('This folder has no Makefile, latexmkrc or build command of its own'); }
    if (!box.contains(document.activeElement)) before = document.activeElement;
    box.textContent = '';
    const names = r.files.map((f) => f.name), list = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
    const title = el('h2', '', `This folder has its own ${list}`);
    title.id = 'trust-title';
    const x = el('button', 'trust-close', '×');
    x.title = 'Decide later (Esc)'; x.setAttribute('aria-label', 'Decide later'); x.onclick = close;
    box.append(title, x, el('p', '', (names.length > 1 ? 'They' : 'It') + ' can start any program on your computer. Allow this only if you trust where the paper comes from. ' +
      (names.length > 1 ? 'Without them' : 'Without it') + ', the PDF is built by plain latexmk.'));
    if (r.use !== null) box.append(el('p', 'small', r.use ? 'Now: allowed for this folder.' : 'Now: not used for this folder.'));
    for (const f of r.files) {
      const d = el('details', ''), pre = el('pre', '', f.text);
      pre.tabIndex = 0;
      d.append(el('summary', '', 'Read ' + f.name), pre);
      box.append(d);
    }
    const acts = el('div', 'trust-acts');
    const button = (label, use) => {
      const b = el('button', '', label);
      b.onclick = async () => {
        const a = await fetch('/api/trust', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ use, files: names }) }).catch(() => null);
        if (a && a.status === 409) { toast('The folder has changed: look again'); return open(true); }
        if (!a || !a.ok) return toast('The answer could not be kept', 'error');
        close();
        toast(use ? 'Allowed for this folder. Building…' : 'Building with plain latexmk…');
      };
      return b;
    };
    acts.append(button('Build without them'.replace('them', names.length > 1 ? 'them' : 'it'), false), button('Allow for this folder', true));
    box.append(acts);
    box.hidden = false;
    if (focus) acts.firstChild.focus(); else announce(title.textContent + '. The build waits for your answer: click the message under the title.');
  }

  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  document.addEventListener('build-state', (e) => {
    const b = e.detail;
    if (b.state === 'ask' && shownFor !== b.at) { shownFor = b.at; open(false); }      // not into the way of typing: no focus
    else if (b.state !== 'ask' && shownFor !== null) { shownFor = null; if (!box.contains(document.activeElement)) box.hidden = true; }
  });
  document.addEventListener('build-ask', () => open(true));
  ACTION_DEFS.push(['folder-trust', 'What the folder of the paper may run (Makefile, latexmkrc)', 'global', [], () => open(true)]);
  applyKeymap();
  const b = settingsRow({ page: 'paper', label: 'What a build may run', id: 'trustbtn', text: 'Build permissions…', run: () => { closeSettings(); open(true); } });
  b.title = 'Its Makefile, latexmkrc and build command: allow them or not';
}
