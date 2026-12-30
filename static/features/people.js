// The menu of the co-authors, behind their letters in the header: what changed
// since you last read, the comments, and sending to them.  Each entry opens a
// view of the Co-authors panel (static/features/coauthors.js), and is an action,
// so that Keys and Alt+X have it too.
'use strict';
{
  const menu = $('#peoplemenu');
  menu.setAttribute('aria-label', 'Co-authors');
  const open = (view) => {
    if (view === 'send') CO.sent.focus = true;      // to the field for the reason
    CO.show(view);
  };
  const ENTRIES = [
    ['since', 'Since you last read', 'What your co-authors changed since you last marked the paper as read', () => open('since')],
    ['comments', 'Comments', 'The comments and suggestions on the paper', () => open('comments')],
    ['look', 'Look for their changes', 'Ask the shared repository whether your co-authors sent something, and get it', () => CO.sendLook()],
    ['send', 'Send to co-authors…', 'Send what you changed and why, through the Git repository of the paper', () => open('send')],
  ];
  for (const [id, text, title, run] of ENTRIES) {
    const b = el('button', '', text);
    b.id = 'people-' + id; b.title = title; b.setAttribute('role', 'menuitem');
    b.append(el('span', 'people-n'), el('kbd'));
    b.onclick = (e) => { closePopovers(); run(); if (!e.detail && id !== 'send' && id !== 'look') enterPanel('coauthors'); };
    menu.append(b);
  }
  ACTION_DEFS.push(
    ['since', 'Since you last read: what your co-authors changed', 'global', [], () => { open('since'); enterPanel('coauthors'); }],
    ['look', 'Look for the changes of your co-authors (git fetch)', 'global', [], () => CO.sendLook()],
    ['send', 'Send to co-authors, or get their changes (Git)', 'global', [], () => open('send')]);
  Object.assign(ALIASES, { look: 'pull fetch get receive co-authors', since: 'new changes diff read mark', send: 'push pull share fetch upstream overleaf' });
  applyKeymap();
  // who they are and what each did last, above the entries
  const first = menu.firstElementChild, ask = el('button', '', 'Is one person here twice?');
  ask.id = 'people-same'; ask.setAttribute('role', 'menuitem'); ask.title = 'Say once who is who: Settings, Co-authors';
  ask.onclick = () => { closePopovers(); openSettings('people'); };
  function persons() {
    for (const x of menu.querySelectorAll('.person, hr, #people-same')) x.remove();
    const all = personsHere().filter((p) => p.counts || p.you);
    all.forEach((p) => {
      const row = el('div', 'person'), what = el('span', 'person-did', p.t ? `${CO.cut(p.did, 60)}, ${agoText(p.t)}` : p.you ? '' : 'nothing here yet');
      row.append(CO.face(p.name), el('span', 'person-name', p.name + (p.you ? ' (you)' : '')), what);
      if (p.names.length > 1) row.title = 'Also as ' + p.names.filter((n) => n !== p.name && !/@/.test(n)).join(', ');
      first.before(row);
    });
    if (personsAsked().length) first.before(ask);
    first.before(el('hr'));
  }
  // counts and keys, as they are when the menu opens
  new MutationObserver(() => {
    if (menu.hidden) return;
    persons();
    const n = { comments: CO.threads.filter((t) => t.state === 'open').length, send: CO.sendCount(), look: CO.git && CO.git.behind };
    const words = { comments: `${n.comments} open`, send: `${n.send} to send`, look: `${n.look} to get`, since: `${n.since} new` };
    n.since = CO.since.news;
    CO.sinceNews().then((k) => { const at = $('#people-since .people-n'); if (at) at.textContent = k ? `${k} new` : ''; });
    for (const [id] of ENTRIES) {
      const b = $('#people-' + id), a = ACTION_DEFS.find((d) => d[0] === (id === 'comments' ? 'panel-coauthors' : id));
      b.querySelector('.people-n').textContent = n[id] ? words[id] : '';
      b.querySelector('kbd').textContent = keysOfAction(a[0], a[3]);
    }
  }).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
}
