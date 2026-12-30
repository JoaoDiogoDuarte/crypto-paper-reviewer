// Sending to the co-authors, and getting what they sent: the view 'send' of the
// Co-authors panel (static/features/coauthors.js, features/send.py).
//
// CO.git is what the server says of the repository: files (what a send would
// take), ahead (commits made here and not sent), behind and coming (theirs,
// known since the last look).  CO.sent.state is what the last action met with:
// sent, got, nothing, behind, offline, password, missing, refused, other,
// clash, both, merge, busy, identity, commit, withdrawn (a co-author took
// commits back that are still here: s.again, those to send all the same),
// signs (of a merge left half
// done), ask (features/bothsides.py: s.ask, answered in s.answers).
'use strict';
{
  const { card, post, fail, button, when, row, small, quiet } = CO.ui;
  const fresh = () => ({ state: '', detail: '', why: '', off: new Set(), on: new Set(), busy: '', incoming: null, open: false, address: null, last: null, got: null, error: '', ask: [], answers: {}, twice: [], aside: [], again: [] });
  CO.sent = fresh();
  CO.sendReset = () => { CO.sent = fresh(); };
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const shown = () => PANELS.shown === 'coauthors' && CO.view === 'send';
  const lead = (b) => { b.classList.add('primary'); b.dataset.lead = ''; return b; };
  const and = (list) => (list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]);

  // ------------------------------------------------------------ in words

  // "Mina and Tom": the others on the paper, by first name where one is enough
  function others() {
    const me = (CO.me && CO.me.name) || '', all = personsHere().filter((p) => p.counts && !p.you && !sameName(p.name, me)).map((p) => p.name);
    return firstNames(all);
  }
  function firstNames(all) {
    all = [...new Set(all.map(personName))];
    const first = (n) => n.split(' ')[0];
    return all.map((n) => (all.filter((m) => first(m) === first(n)).length === 1 ? first(n) : n));
  }
  const toWhom = () => { const o = others(); return !o.length ? 'your co-authors' : o.length < 4 ? and(o) : and([...o.slice(0, 2), `${o.length - 2} others`]); };
  const theirNames = () => firstNames([...new Set((CO.git.coming || []).map((c) => c.author))]);

  const KINDS = { new: 'new', gone: 'deleted' };
  const lineAt = (text, i) => { let n = 1; for (let k = text.indexOf('\n'); k >= 0 && k < i; k = text.indexOf('\n', k + 1)) n++; return n; };
  // the lines a file on disk differs in, as lines of the text of the page
  function moved(ranges, disk, now) {
    if (disk === now) return ranges;
    const a = disk.split('\n'), b = now.split('\n');
    let p = 0, q = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    const by = b.length - a.length, end = a.length - q;
    return [...ranges.filter(([, y]) => y <= p), ...ranges.filter(([x]) => x > end).map(([x, y]) => [x + by, y + by]), [p + 1, Math.max(p + 1, b.length - q)]];
  }
  // [{ words, seg }]: where in the paper a file was changed
  function places(f, blocks) {
    const file = FILES[f.name];
    if (!file || !blocks.texts[f.name] || f.state !== 'changed') return [];
    const ranges = moved(f.lines, file.disk || '', blocks.texts[f.name]), out = [];
    for (const b of blocks) {
      if (b.file !== f.name) continue;
      const lead = b.src.length - b.src.trimStart().length;
      const from = lineAt(blocks.texts[b.file], b.i + lead), to = from + b.src.trim().split('\n').length - 1;
      if (!ranges.some(([x, y]) => x <= to && y >= from)) continue;
      const s = b.seg;
      const words = (['figure', 'table', 'code'].includes(s.kind) ? CHAT.captionOf(s)[0] : s.kind === 'hidden' && ORDER.indexOf(s) < 1 ? 'Preamble' : CHAT.placeName(s) || 'Start').replace(/^\u201c|\u201d$/g, '');
      if (!out.some((x) => x.words === words)) out.push({ words, seg: s });
    }
    return out;
  }
  // what a send would take: the files of the repository, and those edited and not saved
  function offered() {
    const unsaved = CO.suggesting ? [] : editedFiles(), list = CO.git.files.slice();
    for (const n of unsaved) if (!list.some((f) => f.name === n)) list.push({ name: n, state: 'changed', used: true, lines: [], unsaved: true });
    const s = CO.sent;
    return list.map((f) => ({ ...f, take: f.used ? !s.off.has(f.name) : s.on.has(f.name) }));
  }
  const comments = () => (CO.git.pending || []).length > 0;
  CO.sendCount = () => (CO.git && CO.git.repo && CO.git.files ? CO.git.files.filter((f) => f.used).length + (comments() ? 1 : 0) || CO.git.ahead : 0);

  // -------------------------------------------------------------- actions

  let run = 0;
  async function ask1(what, say, body) {
    const s = CO.sent;
    if (s.busy) return null;
    s.focus = false;                  // the user went on before the repository was read
    s.busy = say; s.did = what; s.error = ''; CO.redraw();
    try {
      const d = await post(what, body);
      if (CO.sent !== s) return null;
      CO.git = d;
      if (d.state) { s.state = d.state; s.detail = d.detail || ''; s.kept = !!d.kept; s.clash = d.clash || []; s.ask = d.ask || []; s.how = d.how || ''; }
      return d;
    } catch (e) { s.error = e instanceof TypeError ? 'The editor is not running: start it again.' : e.message; return null; } finally { s.busy = ''; if (CO.sent === s) CO.redraw(); }
  }
  async function read() {
    const n = ++run, s = CO.sent;
    try { const d = await post('status'); if (n !== run || s.busy || CO.sent !== s) return; CO.git = d; if (!d.behind) { s.incoming = null; if (s.state === 'clash') s.state = ''; } } catch (e) { if (!CO.git) s.error = e.message; }
    CO.redraw();
  }
  CO.sendOpen = async () => {
    const s = CO.sent;
    if (!s.busy) { if (s.state !== 'clash') s.state = ''; s.error = ''; s.last = null; }
    await read();
    if (s.focus && shown()) { s.focus = false; focusLead(true); }
  };
  // the field for the reason, or the card of what comes first
  // (text: also from the text, where the cursor still is after a menu or a key; else someone went on writing there)
  function focusLead(text = false) {
    // (not from under the hands of someone who went on: in a question, the command box, a field)
    const a = document.activeElement;
    if (!$('#askbox').hidden || a && a !== document.body && !['#panel', '#bar', '#peoplemenu', ...(text ? ['#doc'] : [])].some((x) => $(x) && $(x).contains(a))) return;
    const e = $('#panel-coauthors [data-k="send why"]') || $('#panel-coauthors .send-card'); if (e) e.focus({ preventScroll: true });
  }

  async function send() {
    const s = CO.sent;
    if (s.busy) return;
    const names = offered().filter((f) => f.take).map((f) => f.name), why = s.why.trim() || ownWords();
    if (!await CO.saveFirst(names)) return;        // the save asked something first
    const to = toWhom(), d = await ask1('send', 'Sending\u2026', { files: names, why, again: s.again });
    if (!d) return;
    if (d.state === 'stopped') toast('Stopped. Nothing was sent');
    if (d.state === 'sent') {
      s.last = { t: Date.now(), why: why.split('\n')[0], to }; s.why = ''; s.off.clear(); s.on.clear();
      COMMITS = null;
      toast('Sent to ' + to, 'ok');
    } else if (d.state === 'behind') s.last = null;
    CO.redraw(); focusLead();
  }
  const editing = () => !CO.suggesting && editedFiles().length > 0;
  // Everything saved as it was a moment ago.  False when the save asked
  // something or failed; what is typed while it runs does not count.
  CO.saveFirst = async (names) => {
    if (CO.suggesting) return true;
    while (SAVING) await new Promise((r) => setTimeout(r, 40));
    const was = editedFiles().filter((n) => !names || names.includes(n)).map((n) => [n, fileOf(n).disk]);
    if (was.length) await save();
    return was.every(([n, d]) => !editedFiles().includes(n) || fileOf(n).disk !== d);
  };
  async function get(settled, who, mine, aside) {
    const s = CO.sent;
    if (s.busy) return;
    if (!settled && !await CO.saveFirst()) return;        // the save asked something first
    const from = theirNames(), d = await ask1('pull', 'Getting them\u2026', { ...(settled ? { settled, who } : {}), ...(aside ? { aside: true } : {}), answers: s.answers });
    if (!d) return;
    if (d.state === 'got') {
      s.answers = {}; s.twice = d.twice || []; s.aside = d.aside || [];
      s.incoming = null; s.open = false; COMMITS = null; if (from.length) s.got = [...new Set([...(s.got || []), ...from])]; else toast('Taken out here too', 'ok'); CO.since.news = null;       // (asked again below)
      CO.redraw(); focusLead();              // the reason can be written while the paper is read again
      await load(true);
      putTogether();
      if (settled) {               // Ctrl+Z gives my sentences back, and keeps the rest of theirs
        snapshot();
        for (const [n, t] of Object.entries(mine)) if (FILES[n]) HISTORY.undo[HISTORY.undo.length - 1][n] = t;
      }
      await CO.reread(true);
      await CO.sinceNews();
      await read();
      if (!$('#panel').contains(document.activeElement)) focusLead();
      return true;
    }
    if (d.state === 'clash' && !settled) { toClash(); return; }
    CO.redraw(); focusLead();
  }
  // Written on while they came: the page keeps such a file as it is, so their
  // changes go in beside what was typed.  Where both changed the same words, the
  // save asks, as always.
  function putTogether() {
    commit(false);
    const came = [];
    for (const [name, d] of Object.entries(DOC.files)) {
      const f = FILES[name];
      if (!f || f.text === f.disk || f.base === d.hash) continue;
      const text = MERGE.text(MERGE.parts(f.disk, f.text, d.text));
      if (text === null || MERGE.broken(f.text, d.text, text).length) continue;
      came.push({ name, was: f.disk, now: d.text, text, base: d.hash });
    }
    if (!came.length || SRC.on) return;
    const caret = captureEditorState(), y = viewAnchor();
    FOLLOW.mark(came);
    for (const c of came) { FILES[c.name] = { text: c.text, disk: c.now, base: c.base }; delete IGNORED_EXTERNAL[c.name]; }
    render(); restoreEditorState(caret); restoreAnchor(y); markEdited(); writeDraft();
  }
  // settled in the page, sentence by sentence (static/features/settle.js)
  const toClash = () => CO.settleGo('git', { names: CO.sent.clash });
  CO.sendSettled = (files, who, mine) => get(files, who, mine);
  async function look(menu = false) {
    const s = CO.sent, typed = lastTyping;
    s.incoming = s.last = null;
    const d = await ask1('fetch', 'Looking\u2026');
    if (d && d.state === 'stopped') toast('Stopped. Nothing was changed');
    if (d && d.state === 'looked' && !d.behind && !takenBack()) toast('Your co-authors sent nothing new');
    if (d) focusLead(menu && lastTyping === typed);
  }
  // a network that hangs is waited for a minute: not when the user has enough of it
  async function stopAsking() {
    const s = CO.sent;
    try { if ((await post('stop-asking')).stopped) return; } catch (e) { fail(e); return; }
    setTimeout(() => { if (s.busy && CO.sent === s) toast('It is on its way to the server already, and cannot be stopped any more'); }, 800);
  }
  const merge = (x) => /^Merge (remote-tracking )?branch /.test(x.subject);       // Git's own words, not a reason
  // from the menu of the co-authors
  CO.sendLook = async () => {
    CO.show('send');
    if (!CO.git || !CO.git.files) await read();
    if (CO.git && CO.git.to && !CO.sent.busy) look(true);
  };
  // got earlier, and not all of it read
  function unreadLine(body) {
    const n = CO.since.news;
    body.append(row(el('span', 'co-small', `${plural(n, 'commit')} of your co-authors ${n === 1 ? 'is' : 'are'} not marked as read.`), quiet(button('Read', () => CO.show('since'), 'got read', 'One change after the other, with the reasons'))));
  }
  // their changes are in: on to reading them (it stays until they are looked at)
  function gotCard(body) {
    const c = card('send got', 'send-card', null);
    c.append(el('b', '', `You have the changes of ${and(CO.sent.got)}.`));
    for (const t of CO.sent.twice) c.append(el('p', 'send-clash', `\u201c${t}\u201d stands in the paper twice now: you both moved it, and changed it too. Take one of them out.`));
    if (CO.sent.aside.length) c.append(el('p', '', `Yours is kept beside theirs: ${and(CO.sent.aside)}.`));
    // comments only: there is no changed text to read
    c.append(row(lead(CO.since.mark && CO.since.news === 0 ? button('See the comments', () => { CO.show('comments'); enterPanel('coauthors'); }, 'got read', 'What came is comments and answers')
      : button('Read them', () => CO.show('since'), 'got read', 'One after the other, with the reasons'))));
    body.append(c);
  }
  async function showIncoming() {
    const s = CO.sent;
    if (s.incoming) { s.open = !s.open; CO.redraw(); return; }
    try { s.incoming = await post('incoming'); s.open = true; } catch (e) { fail(e); }
    CO.redraw();
  }
  async function follow(branch) {
    const d = await ask1('follow', 'Asking the server\u2026', { branch });
    if (d && d.state === 'looked') toast(`You are with your co-authors on ${branch}`, 'ok');
    if (d) focusLead();
  }
  async function link(url) {
    const s = CO.sent, d = await ask1('link', 'Asking the server\u2026', { url });
    if (d && d.state === 'linked') { s.address = null; CO.me = await post('me').catch(() => CO.me); }
    CO.redraw(); if (d) focusLead();
  }
  // without a reason: what was changed, in words
  function ownWords() {
    const blocks = CO.pageBlocks(), said = [];
    for (const f of offered().filter((x) => x.take)) { const p = places(f, blocks).map((x) => x.words); said.push(...(p.length ? p : [f.name])); }
    const all = [...new Set(said)];
    return !all.length ? (comments() ? 'Comments on the paper' : '') : (CO.git.ahead && !CO.git.upstream && !CO.git.outgoing.length ? 'First version: ' : 'Changes to ') + (all.length > 4 ? all.slice(0, 3).join(', ') + ` and ${all.length - 3} more` : and(all));
  }

  // ------------------------------------------------------------ the cards

  const SAYS = {
    offline: ['No connection.', 'The server of the repository did not answer. Your work is saved here.'],
    password: ['The server refused the password.', 'Git keeps passwords and keys itself. Run git push once in a terminal, in the folder of the paper, and sending works here from then on.'],
    missing: ['The shared repository was not found.', 'It was moved or deleted, or your account may not open it.'],
    refused: ['The server refused it.', ''],
    other: ['That repository holds other files.', 'It shares no history with this paper. Clone it and open the paper there, or make an empty repository.'],
    identity: ['Git does not know who you are.', 'Give it your name and e-mail once, in a terminal: git config --global user.name "…" and git config --global user.email "…". Your co-authors see both.'],
    commit: ['Git could not keep the changes.', ''],
    merge: ['Git could not put their changes in.', 'Nothing was changed here.'],
    begun: ['Their repository was begun anew.', 'It shares no history with this paper, so the two cannot be put together. Ask them about it, or clone it into another folder and open the paper there. Nothing was changed here.'],
    busy: ['A merge is under way.', 'It was begun outside the editor. Finish it there first.'],
  };
  function trouble() {
    const s = CO.sent, x = SAYS[s.state];
    if (!x || s.busy) return null;           // (what the last try said does not stand above a new one)
    const c = card('send trouble', 'send-card send-bad', null);
    const said = s.did === 'send' && !['busy', 'merge', 'begun'].includes(s.state) ? 'Not sent: ' + x[0][0].toLowerCase() + x[0].slice(1) : x[0];
    c.append(el('b', '', said));
    if (x[1]) c.append(el('p', '', x[1]));
    if (s.kept) c.append(el('p', '', 'What you wrote is kept as a commit here, and goes with the next Send.'));
    if (s.detail && ['refused', 'commit', 'merge', 'missing'].includes(s.state)) c.append(el('pre', 'send-detail', s.detail.trim()));
    c.setAttribute('role', 'alert');
    return c;
  }
  // a merge somebody left half done: where its signs stand
  function signsCard(body) {
    const c = card('send signs', 'send-card send-bad', null), list = CO.git.signs;
    c.setAttribute('role', 'alert');
    c.append(el('b', '', 'A merge is only half done.'), el('p', '', 'Nothing is sent or fetched before it is finished: your co-authors would get both versions and the signs of Git.'));
    for (const x of list.slice(0, 8)) {
      const p = el('p', 'send-clash', x.line ? `${x.name}, line ${x.line}: keep what is right there, take out the lines with <<<<<<<, ======= and >>>>>>>, and save.`
        : `${x.name}: Git has two versions of it. Put the right one in the folder, then run git add ${x.name} in a terminal.`);
      c.append(p);
      if (x.line && FILES[x.name]) { const b = button('Show it', goToTrouble(x.name, x.line), 'signs ' + x.name, 'Go to the line in the LaTeX view'); c.append(row(x === list[0] ? lead(b) : b)); }
    }
    if (list.length > 8) c.append(small(`and ${list.length - 8} more`));
    body.append(c);
  }
  // what a co-author took back and is still here: a send would bring it again
  const takenBack = () => { const w = (CO.git && CO.git.withdrawn) || []; return w.length > 0 && w.map((x) => x.hash).join() !== CO.sent.again.join(); };
  function withdrawnCard(body) {
    const s = CO.sent, list = CO.git.withdrawn, c = card('send withdrawn', 'send-card', null), one = list.length === 1;
    c.append(el('b', '', `${plural(list.length, 'commit')} ${one ? 'was' : 'were'} taken back from the shared repository.`));
    for (const x of list.slice(0, 5)) { const p = el('div', 'send-commit'); p.append(el('span', '', x.subject), el('span', 'when', `${firstNames([x.author])[0]}, ${when(x.t)}`)); c.append(p); }
    if (list.length > 5) c.append(small(`and ${list.length - 5} more`));
    c.append(el('p', '', `${one ? 'It is' : 'They are'} still in your paper, and your next Send would put ${one ? 'it' : 'them'} back for everyone.`));
    const a = lead(button(s.busy || (editing() ? 'Save and take out here too' : 'Take out here too'), () => get(), 'withdrawn out', 'What you wrote yourself stays')),
      b = button(one ? 'Keep it, send it again' : 'Keep them, send them again', () => { s.again = list.map((x) => x.hash); CO.redraw(); focusLead(); }, 'withdrawn keep', 'Nothing is sent yet');
    a.disabled = b.disabled = !!s.busy;
    c.append(row(a, b));
    body.append(c);
  }
  // what cannot be put together: one question after the other, two answers each
  function askCard(body) {
    const s = CO.sent, who = theirNames(), they = and(who), theirs = who.length === 1 ? they : 'your co-authors', left = s.ask.filter((q) => !s.answers[q.key]), q = left[0];
    if (!q) return;
    const c = card('send ask', 'send-card', null), gone = q.kind === 'gone';
    c.setAttribute('role', 'group');
    const at = (side, x) => (x ? `${side}: ${q.head ? 'after' : 'in'} \u201c${x}\u201d` : `${side}: at the start`);
    c.append(el('b', '', q.kind === 'moved' ? `You and ${they} both moved \u201c${q.name}\u201d.` : gone && q.by === 'theirs' ? `${they} took out ${q.name}, and you changed it.` : gone ? `You took out ${q.name}, and ${they} changed it.` : `You and ${they} both changed ${q.name}.`));
    if (left.length > 1) c.append(small(`${left.length} questions left`));
    if (q.kind === 'moved') c.append(el('p', '', at('Yours', q.mine)), el('p', '', at('Theirs', q.theirs)), el('p', '', 'It can stand in one place only. The changes in its text are kept, yours and theirs.'));
    if (q.kind === 'file') {
      const both = el('div', 'send-pictures');
      for (const [label, src] of [['Yours', q.mine], ['Theirs', q.theirs]]) if (src) { const f = el('figure'), i = el('img'); i.src = src; i.alt = `${label}: ${q.name}`; f.append(i, el('figcaption', '', label)); both.append(f); }
      if (both.children.length) c.append(both);
      c.append(el('p', '', 'The two cannot be put together.' + (q.committed ? ' The other one stays in Git.' : ' If you take theirs, yours stays beside it under another name.')));
    }
    if (gone) c.append(el('p', '', q.by === 'theirs' ? 'What you wrote stays in Git or in History. If you keep the file, it may be one the paper no longer reads.' : 'Theirs stays in Git.'));
    c.append(el('p', '', 'Nothing was changed here yet.'));
    const words = q.kind === 'moved' ? [`Where ${theirs} put it`, 'Where I put it'] : gone ? (q.by === 'theirs' ? ['Take it out here too', 'Keep my file'] : ['Bring it back', 'Leave it out']) : [who.length === 1 ? `Take ${they}\u2019s` : 'Take theirs', 'Keep mine'];
    const say = (side) => () => { s.answers[q.key] = side; if (s.ask.some((x) => !s.answers[x.key])) { CO.redraw(); focusLead(); } else get(); };
    const a = lead(button(s.busy || words[0], say('theirs'), 'ask theirs')), b = button(words[1], say('mine'), 'ask mine');
    a.disabled = b.disabled = !!s.busy;
    c.append(row(a, b));
    body.append(c);
  }
  function coming(body) {
    const g = CO.git, s = CO.sent, who = theirNames(), c = card('send first', 'send-card', null);
    c.append(el('b', '', `${and(who)} sent changes${waiting() ? ' first' : ''}.`));
    const list = g.coming.some((x) => !merge(x)) ? g.coming.filter((x) => !merge(x)) : g.coming;
    // comments by what they say, not by the name of their commits
    const talk = g.talk || [], rest = talk.length ? list.filter((x) => x.subject !== 'Comments on the paper' || x.body) : list;
    for (const x of talk.slice(0, 3)) { const p = el('div', 'send-commit'); p.append(el('span', '', `${{ suggest: 'Suggestion', reply: 'Answer' }[x.do] || 'Comment'}: \u201c${CO.cut(x.text, 90)}\u201d`), el('span', 'when', `${firstNames([x.by])[0]}, ${when(Date.parse(x.t) / 1000 || Date.now() / 1000)}`)); c.append(p); }
    if (talk.length > 3) c.append(small(`and ${talk.length - 3} more in Comments`));
    for (const x of rest.slice(0, 5)) { const p = el('div', 'send-commit'); p.append(el('span', '', merge(x) ? 'Both versions, put together' : x.subject), el('span', 'when', `${firstNames([x.author])[0]}, ${when(x.t)}`)); c.append(p); }
    if (rest.length > 5) c.append(small(`and ${rest.length - 5} more`));
    if (s.state === 'clash') {
      c.append(el('p', 'send-clash', `You and ${and(who)} changed the same words in ${and(s.clash)}. Nothing was changed here.`));
      const b = button('Settle it', toClash, 'clash', 'Your version and theirs of each sentence that both changed, to choose from');
      c.append(row(lead(b)));
    } else if (s.state === 'both' && s.how) {
      c.append(el('p', 'send-clash', s.how === 'new' ? `You and ${and(who)} both made a new file ${s.detail}. Nothing was changed here.`
        : `${s.detail} was taken out or moved by ${and(who)}, and what you changed in it has no clear place in the new text. Nothing was changed here.`));
      c.append(row(lead(button(s.how === 'new' ? 'Get theirs, rename mine' : 'Get them, keep my file', () => get(null, '', null, true), 'aside', s.how === 'new' ? 'Your file stays beside theirs, with -mine in its name' : 'Your file stays in the folder; the paper no longer reads it'))));
    } else if (s.state === 'both') c.append(el('p', 'send-clash', `${s.detail} was changed here and by them in a way that cannot be put together. Commit it in a terminal, then get theirs.`));
    else if (s.state !== 'begun') c.append(el('p', '', waiting() ? 'Get them, then send yours.' : 'They go into the paper; nothing you wrote is lost.'));
    const b = button(s.busy === 'Getting them\u2026' ? s.busy : editing() ? 'Save and get them' : 'Get them', () => get(), 'get', 'Puts their changes into the paper'), see = quiet(button(s.open ? 'Hide what they change' : 'What they change', showIncoming, 'incoming'));
    if (!['clash', 'ask'].includes(s.state) && !(s.state === 'both' && s.how)) lead(b);
    b.disabled = !!s.busy;
    c.append(s.state === 'both' && s.how ? row(see) : row(b, see));       // (it would say the same again)
    see.setAttribute('aria-expanded', String(!!(s.open && s.incoming)));
    body.append(c);
    if (s.open && s.incoming) drawIncoming(body, s.incoming);
  }
  const waiting = () => offered().some((f) => f.take) || comments() || CO.git.ahead > 0;
  function drawIncoming(body, inc) {
    if (inc.comments) body.append(small(`${plural(inc.comments, 'new comment or answer', 'new comments and answers')}.`));
    if (inc.others.length) body.append(small('Other files: ' + inc.others.join(', ')));
    for (const f of inc.files) {
      const list = f.list = f.list || CO.hunks(f.name, f.old, f.new);
      body.append(el('h4', 'send-file', f.name));
      if (!list.length) body.append(small('Only spaces and blank lines.'));
      let from = 0;
      for (const [k, h] of list.entries()) {
        const c = card(`in ${f.name} ${k}`, '', null), i = h.new ? Math.max(0, f.new.indexOf(h.new, from)) : -1;
        if (i >= 0) from = i;
        const line = (n) => f.new.slice(0, n).split('\n').length - 1;
        const by = i >= 0 ? [...new Set(f.by.slice(line(i), line(i + h.new.length) + 1).filter(Boolean))] : [];
        const names = by.length ? by : [...new Set(inc.commits.map((x) => x.author))];
        const head = el('div', 'co-head');
        head.append(el('b', '', by.length || names.length === 1 ? names.join(', ') : 'Text taken out'), el('span', 'co-when', h.new ? '' : ' deleted'));
        c.append(head, CO.wordDiff(h.old, h.new, h.kind));
        body.append(c);
      }
    }
  }
  function fileRow(f, blocks) {
    const r = el('div', 'send-row'), box = el('input'), what = el('div', 'send-what'), at = places(f, blocks);
    box.type = 'checkbox'; box.checked = f.take; box.dataset.k = 'take ' + f.name;
    box.setAttribute('aria-label', `Send ${f.name}`); box.title = 'Send this file';
    box.onchange = () => { const s = CO.sent, [set, on] = f.used ? [s.off, !box.checked] : [s.on, box.checked]; set[on ? 'add' : 'delete'](f.name); CO.redraw(); };
    if (at.length) {
      const words = el('div', 'send-places');
      at.slice(0, 6).forEach((p, i) => { if (i) words.append(', '); const b = button(p.words, () => CO.goTo(p.seg, 0, 0), `at ${f.name} ${i}`, 'Go there'); b.className = 'send-at'; words.append(b); });
      if (at.length > 6) words.append(` and ${at.length - 6} more`);
      what.append(words);
    }
    what.append(el('div', at.length ? 'send-name' : 'send-name send-only', f.name + (KINDS[f.state] ? ` (${KINDS[f.state]})` : '')));
    r.append(box, what);
    return r;
  }
  function sendCard(body) {
    const g = CO.git, s = CO.sent, list = offered(), blocks = CO.pageBlocks(), taken = list.filter((f) => f.take);
    const c = card('send card', 'send-card co-write', null);
    c.append(el('b', 'send-title', 'Send to ' + toWhom()));
    const used = list.filter((f) => f.used), rest = list.filter((f) => !f.used);
    for (const f of used) c.append(fileRow(f, blocks));
    if (comments()) c.append(el('div', 'send-more', 'Your comments and answers'));
    if (g.ahead) {
      const d = el('div', 'send-more', g.ahead < 4 ? 'Not sent yet:' : `${plural(g.ahead, 'commit')} not sent yet`), said = (x) => (merge(x) ? 'Both versions, put together' : x.subject);
      d.title = g.outgoing.slice(0, 20).map(said).join('\n');
      if (g.ahead < 4) for (const x of g.outgoing) d.append(el('div', 'send-commit', said(x)));
      c.append(d);
    }
    if (rest.length) {
      const go = taken.length || comments() || g.ahead;
      const d = el('details', 'send-rest'); d.open = !!s.rest; d.ontoggle = () => { s.rest = d.open; };
      d.append(el('summary', '', `${plural(rest.length, 'new file')} the paper does not read`), ...rest.map((f) => fileRow(f, blocks)));
      d.firstChild.dataset.k = 'send rest';
      if (!go) { body.append(d); return; }          // nothing to send but these, if one is ticked
      c.append(d);
    }
    if (taken.length || comments()) {
      const label = el('label', 'send-label', 'Why (they see this)'), ta = el('textarea');
      ta.id = 'send-why'; label.htmlFor = 'send-why'; ta.rows = 2; ta.dataset.k = 'send why'; ta.value = s.why; ta.placeholder = ownWords();
      const size = () => { ta.style.height = 'auto'; ta.style.height = Math.min(240, ta.scrollHeight + 2) + 'px'; };
      ta.oninput = () => { s.why = ta.value; size(); }; requestAnimationFrame(size);
      c.append(label, ta);
    }
    const unsaved = taken.some((f) => FILES[f.name] && FILES[f.name].text !== FILES[f.name].disk) && !CO.suggesting;
    const b = lead(button(s.busy || (unsaved ? 'Save and send' : 'Send'), send, 'send', `To ${g.to}`));
    b.dataset.keys = prettyChord('C-Enter');
    b.disabled = !!s.busy || !(taken.length || comments() || g.ahead);
    c.append(row(b));
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !b.disabled) { e.preventDefault(); send(); } });     // from the field, a tick or the card
    c.cancel = () => c.focus();              // Esc leaves the field; what is written stays
    body.append(c);
  }
  function addressCard(body) {
    const s = CO.sent, c = card('send card', 'send-card co-write', null), label = el('label', 'send-label', 'Address of the repository'), i = el('input');
    c.append(el('b', '', 'Set up a shared repository'), el('p', '', 'Make an empty repository at GitHub, GitLab or another server, invite your co-authors there, and paste its address.'));
    i.id = 'send-address'; label.htmlFor = i.id; i.dataset.k = 'send why'; i.value = s.address; i.placeholder = 'https://github.com/ana/paper.git'; i.spellcheck = false; i.autocomplete = 'off';
    i.oninput = () => { s.address = i.value; };
    i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); link(i.value); } };
    const b = lead(button(s.busy || 'Use it', () => link(i.value), 'link', 'Nothing is sent yet')); b.disabled = !!s.busy;
    c.cancel = () => { s.address = null; s.state = ''; CO.redraw(); focusLead(); };
    c.append(label, i, row(b, quiet(button('Cancel', () => c.cancel(), 'unlink', 'Esc'))));
    if (!CO.git.repo) c.append(small('The folder of the paper becomes a Git repository. Nothing in your files changes.'));
    body.append(c);
  }
  CO.drawSend = (body) => {
    const g = CO.git, s = CO.sent;
    if (s.error) body.append(el('div', 'co-warn', s.error));
    if (!g || !g.files) { if (!s.error) body.append(small('Reading the repository\u2026')); return; }
    if (g.repo && !g.branch && !g.busy) { body.append(emptyState('No branch is checked out.', 'The repository stands at an older commit. Choose a branch in a terminal, then send.')); return; }
    const bad = trouble();
    if (bad) body.append(bad);
    if (g.busy) { if (!bad) body.append(emptyState(SAYS.busy[0], SAYS.busy[1])); return; }
    if (s.state === 'renamed') {
      const c = card('send first', 'send-card', null);
      c.append(el('b', '', `Your co-authors are on another branch: ${s.detail}.`), el('p', '', `The branch ${g.to.split('/').slice(1).join('/')} is no longer in the shared repository. Nothing was sent.`),
        row(lead(button(s.busy || `Go over to ${s.detail}`, () => follow(s.detail), 'send why', 'From then on you get and send there; your text stays as it is'))));
      body.append(c);
      return;
    }
    if (!g.to) {
      if (s.address !== null) { addressCard(body); return; }
      const e = emptyState('This paper has no shared repository.', g.repo ? 'It is in Git on this computer only. With a repository on a server, your co-authors get your changes and you get theirs.'
        : 'Through a Git repository on a server, your co-authors get your changes with the reasons, and you get theirs. If they have one already, clone it and open the paper there.');
      e.append(lead(button('Set one up', () => { s.address = ''; s.state = ''; CO.redraw(); focusLead(); }, 'send why'))); body.append(e);
      return;
    }
    if (g.signs && g.signs.length) { signsCard(body); return; }
    if (g.ignored) body.append(el('div', 'co-warn', `Git ignores ${CO.file} here (.gitignore), so your co-authors do not get your comments.`));
    if (s.got && !g.behind) gotCard(body);
    else if (!g.behind && CO.since.mark && CO.since.news > 0) unreadLine(body);
    if ((g.behind || takenBack()) && s.state === 'ask' && s.ask.some((q) => !s.answers[q.key])) askCard(body);
    else if (g.behind) coming(body);
    else if (takenBack()) withdrawnCard(body);
    else if (waiting() || offered().some((f) => f.used)) sendCard(body);
    else if (!s.got || s.last || offered().length) {
      const e = s.last ? emptyState(`Sent to ${s.last.to}, ${when(s.last.t / 1000)}.`, s.last.why) : emptyState('Nothing to send.', g.upstream ? 'Your co-authors have everything you saved.' : 'The paper has no files that Git could take.');
      body.append(e);
      const rest = offered();
      if (rest.length) sendCard(body);
    }
    const foot = row(quiet(button(s.busy === 'Looking\u2026' ? s.busy : 'Look for their changes', () => look(), 'fetch', 'Asks the server (git fetch); nothing in the paper changes')), el('span', 'co-small', g.to + (g.fetched ? ', last asked ' + when(g.fetched) : '')));
    foot.classList.add('send-foot'); foot.firstChild.disabled = !!s.busy;
    if (['Looking\u2026', 'Sending\u2026'].includes(s.busy)) foot.firstChild.after(button('Stop', () => stopAsking(), 'stop', 'Stops waiting for the server; nothing in the paper changes'));
    body.append(foot);
  };
  // Esc closes what they change, and leaves the panel open
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !shown() || !CO.sent.open || !CO.sent.incoming || !$('#panel-coauthors').contains(e.target) || e.target.closest('.co-write')) return;
    e.preventDefault(); e.stopPropagation();
    CO.sent.open = false; CO.redraw(); CO.focusKey('incoming');
  }, true);
  document.addEventListener('paper-saved', () => { if (CO.git && !CO.sent.busy) read(); });
  document.addEventListener('paper-edit', () => { if (shown() && !CO.sent.busy) { clearTimeout(CO.sendSoon); CO.sendSoon = setTimeout(() => { if (shown() && CO.git && !$('#panel').contains(document.activeElement)) CO.redraw(); }, 400); } });
}
