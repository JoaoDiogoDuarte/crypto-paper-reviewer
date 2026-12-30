// What saving means, said where it happens: on the Save button, after the first
// save of a paper, and behind "1 file edited", which lists the files and what
// changed in them.
'use strict';
{
  const names = (list) => (list.length < 4 ? list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1] : `${list.length} files`);
  const suggests = () => document.body.classList.contains('co-suggesting');
  const key = () => { const a = ACTION_DEFS.find((d) => d[0] === 'save'); return a ? keysOfAction(a[0], a[3]) : ''; };
  const waiting = () => editedFiles().concat(SRC ? extraEdited() : []);
  const git = () => typeof CO !== 'undefined' && CO.me && CO.me.repo;
  const apart = () => (git() ? 'Git is not touched: nothing is committed or sent.' : 'Nothing is sent anywhere.');
  const then = () => (BUILDS.ask ? 'The PDF is built when you ask for it.' : 'Then the PDF is built.');
  const says = (files) => (suggests() ? 'Suggest turns your changes into suggestions. The .tex files stay as they are.'
    : `Save writes ${names(files)} to disk. ${then()} ${apart()}`);

  function title(files) {
    const k = key();
    $('#save').title = (files.length || suggests() ? says(files) : `All is written to the .tex files. Save writes what you edit to them. ${then()} ${apart()}`) + (k ? ' ' + k : '');
  }
  // after the first save of each paper: once, in the message that comes anyway
  function afterFirst(text) {
    const at = 'savedOnce:' + (DOC.path || DOC.main);
    try { if (localStorage.getItem(at)) return text; localStorage.setItem(at, '1'); } catch (e) { return text; }
    return `${text}. ${apart()}`;
  }

  const menu = $('#dirtymenu'), flat = (t) => plainOfLatex(t).replace(/\s+/g, ' ').trim() || t.replace(/\s+/g, ' ').trim();
  // two texts, each from a few words before the first that differs
  function around(a, b) {
    let p = 0;
    while (p < a.length && a[p] === b[p]) p++;
    const from = p < 40 ? 0 : a.lastIndexOf(' ', p - 25) + 1;
    return [a, b].map((t) => { const s = t.slice(from), x = s.length > 110 ? s.slice(0, 108).trimEnd() + '\u2026' : s; return x && from ? '\u2026 ' + x : x; });
  }
  function draw() {
    const files = waiting();
    menu.textContent = '';
    for (const n of files) {
      const box = el('div', 'dirty-file'), f = FILES[n];
      box.append(el('b', '', n));
      const all = !f ? [] : f.disk === undefined || f.disk === null ? [] : CO.hunks(n, f.disk, f.text);
      for (const h of all.slice(0, 4)) {
        const p = el('div', 'dirty-change'), [a, b] = around(flat(h.old || ''), flat(h.new || ''));
        if (a) p.append(el('del', '', a));
        if (b) p.append(el('ins', '', b));
        if (a || b) box.append(p);
      }
      if (all.length > 4) box.append(el('div', 'dirty-more', `and ${all.length - 4} more`));
      if (f && isNewFile(n)) box.append(el('div', 'dirty-more', 'a new file'));
      menu.append(box);
    }
    const see = el('button', '', 'See the changes in the text'), save = el('button', '', suggests() ? 'Suggest' : 'Save');
    see.id = 'dirty-see'; see.onclick = () => { closePopovers(); SEE_CHANGES[1](); }; see.title = SEE_CHANGES[2];
    save.id = 'dirty-save'; save.onclick = () => { closePopovers(); applyAndSave(); }; save.append(el('kbd', '', key()));
    for (const b of [see, save]) b.setAttribute('role', 'menuitem');
    menu.append(el('p', 'dirty-says', says(files)), see, save);
  }
  addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#dirty') && menu.hidden) draw(); }, true);       // (on the window: before the menu opens)
  ACTION_DEFS.push(['edited', 'What is not saved yet: which files, and what changed in them', 'global', [], () => {
    if (!waiting().length) { toast('Nothing waits to be saved'); return; }
    draw(); openPopover(menu);
  }]);
  ALIASES.edited = 'unsaved dirty edited files changes save';
  applyKeymap();
  document.addEventListener('edited-files', (e) => title(e.detail));
  for (const e of ['build-when', 'keymap', 'co-known']) document.addEventListener(e, () => { if (DOC) title(waiting()); });
  window.SAVE_WORDS = { afterFirst };
}
