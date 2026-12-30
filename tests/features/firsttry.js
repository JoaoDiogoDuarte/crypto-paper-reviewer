// What the user met when trying the program: the first screen, the § and the
// search field, folders of several documents, who the co-authors are, and
// affiliations that are being written.
'use strict';
module.exports = ({ eq, has, hasNot, sleep, untouched }) => {
  const fs = require('fs'), path = require('path'), { spawn, execFileSync } = require('child_process');
  const BODY = '\\title{Turnips in the Standard Model}\n\\begin{document}\n\\maketitle\n\\input{sections/intro}\n\\end{document}\n';
  // two main files that read one preamble, which chooses the class
  const EDITIONS = { 'main.tex': '\\input{sections/preamble}\n' + BODY, 'eprint.tex': '\\def\\iacrccmode{}\n\\input{sections/preamble}\n' + BODY,
    'sections/preamble.tex': '\\ifdefined\\iacrccmode\n  \\documentclass[version=preprint]{iacrcc}\n\\else\n  \\documentclass[runningheads]{llncs}\n\\fi\n',
    'sections/intro.tex': '\\section{Introduction}\nTurnips are hard to break.\n' };
  // the program started with the folder only, as in a terminal
  const startFolder = async (env, page, files) => {
    await page.send('Page.navigate', { url: 'about:blank' });
    await env.stopServer();
    for (const f of fs.readdirSync(env.paper)) fs.rmSync(path.join(env.paper, f), { recursive: true, force: true });
    for (const [n, t] of Object.entries(files)) env.write(n, t);
    env.srv = spawn(process.env.PYTHON || 'python3', [path.join(__dirname, '../../server.py'), env.paper, '--port', String(env.port), '--no-open', '--state', env.state],
      { stdio: 'ignore', env: { ...process.env, HOME: env.dir, XDG_CONFIG_HOME: path.join(env.dir, 'config'), PE_NO_RELOAD: '1' } });
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${env.port}/api/state`); break; } catch (e) { await sleep(100); } }
    await page.send('Page.navigate', { url: `http://127.0.0.1:${env.port}/` });
    await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0`, 15000, 'the page');
  };
  // a paper of these authors, with commits [name, address, words]; user: who Git says the reader is
  const withPeople = async (env, page, authors, user, commits) => {
    await page.send('Page.navigate', { url: 'about:blank' });
    const git = (as, ...a) => execFileSync('git', a, { cwd: env.paper, stdio: 'ignore', env: { ...process.env, HOME: env.dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: as[0], GIT_AUTHOR_EMAIL: as[1], GIT_COMMITTER_NAME: as[0], GIT_COMMITTER_EMAIL: as[1] } });
    env.write('main.tex', `\\documentclass{article}\n\\title{Turnips}\n\\author{${authors.join(' \\and ')}}\n\\begin{document}\n\\maketitle\nTurnips are hard.\n\\end{document}\n`);
    git(user, 'init', '-q', '-b', 'main'); git(user, 'config', 'user.name', user[0]); git(user, 'config', 'user.email', user[1]);
    for (const c of commits) { env.write('notes.txt', c[2]); git(c, 'add', '-A'); git(c, 'commit', '-q', '--allow-empty', '-m', c[2]); }
    await page.send('Page.navigate', { url: `http://127.0.0.1:${env.port}/` });
    await page.waitFor(`document.readyState === 'complete' && typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof PERSONS !== 'undefined' && PERSONS.git.length > 0`, 15000, 'the page with who committed');
    await sleep(150);
  };
  const letters = (page) => page.eval(`$('#people').hidden ? 'none' : $('#people').textContent`);
  const size = (page, width, height = 900, deviceScaleFactor = 1) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  return {
    async 'firsttry: the icons of the first screen are as tall as a line of text, each beside its name'(env, page) {
      await page.eval(`showStart(); 0`);
      await page.waitFor(`!$('#openbox').hidden && $('#open-recent').children.length`, 5000, 'the first screen');
      eq(await page.eval(`[...document.querySelectorAll('.open-card')].map((c) => { const i = c.querySelector('.ic').getBoundingClientRect(), b = c.querySelector('b'), t = b.getBoundingClientRect(), s = c.lastElementChild.getBoundingClientRect();
        return i.height <= parseFloat(getComputedStyle(b).fontSize) * 1.2 && Math.abs((i.top + i.bottom - t.top - t.bottom) / 2) < 2 && i.right < t.left && Math.abs(s.left - t.left) < 1; }).join()`), 'true,true,true', 'the icons');
    },
    async 'firsttry: the § stands in the middle of its button, at each zoom'(env, page) {
      const off = `(box, all) => { const b = document.querySelector(box).getBoundingClientRect(), r = all.map((x) => document.querySelector(x).getBoundingClientRect()), l = Math.min(...r.map((x) => x.left)), e = Math.max(...r.map((x) => x.right));
        return [Math.abs((r[0].top + r[0].bottom - b.top - b.bottom) / 2) < .6, Math.abs((l + e - b.left - b.right) / 2) < .6].join(); }`;
      // the box of the drawing is its ink: what is centred is what one sees
      eq(await page.eval(`(() => { const r = document.querySelector('#i-sect path').getAttribute('d').match(/[A-Z][^A-Z]*/g).flatMap((c) => c.slice(1).trim().split(/[ ,]/).filter(Boolean).map(Number)); return [document.querySelector('#i-sect').getAttribute('viewBox'), Math.min(...r) === 0, Math.max(...r) === 16].join('|'); })()`), '3 0 10 16|true|true', 'the drawing');
      for (const zoom of [1, 1.25, 1.5]) {
        await size(page, Math.round(1440 / zoom), Math.round(900 / zoom), zoom);
        eq(await page.eval(`(${off})('#menubtn', ['#menubtn .sect', '#menubtn .chev'])`), 'true,true', 'in the header at ' + zoom);
      }
      await page.eval(`showStart(); 0`);
      eq(await page.eval(`(${off})('.start-mark', ['.start-mark .sect'])`), 'true,true', 'on the first screen');
    },
    async 'firsttry: the key in the search field stays inside it, and is the one of the settings'(env, page) {
      const look = () => page.eval(`(() => { const b = $('#searchbtn').getBoundingClientRect(), k = $('#searchbtn kbd'), r = k.getBoundingClientRect(), w = [...$('#searchbtn').querySelectorAll('span')].find((x) => x.getClientRects().length).getBoundingClientRect();
        return k.getClientRects().length ? (b.right - r.right >= 8 && r.left - w.right >= 5 ? k.textContent : 'over the edge') : 'no sign'; })()`);
      const fits = (w) => page.eval(`$('#bar').scrollWidth <= innerWidth && $('#save').getBoundingClientRect().right <= innerWidth`).then((x) => eq(x, true, 'the header fits at ' + w));
      for (const w of [1920, 1440, 1280, 1100]) { await size(page, w); eq(await look(), 'Alt+X', 'at ' + w); await fits(w); }
      await page.eval(`USER_KEYS.finder = ['C-M-S-f'], applyKeymap(), 0`);
      for (const [w, want] of [[1920, 'Ctrl+Alt+Shift+F'], [1440, 'Ctrl+Alt+Shift+F'], [1345, 'Ctrl+Alt+Shift+F'], [1280, 'no sign'], [1100, 'no sign']]) { await size(page, w); eq(await look(), want, 'a long key at ' + w); await fits(w); }
      has(await page.eval(`$('#searchbtn').title`), 'Ctrl+Alt+Shift+F', 'the words of the mouse');
    },
    async 'firsttry: a folder with two documents asks which one, and the header says which is open'(env, page) {
      await startFolder(env, page, EDITIONS);
      await page.waitFor(`!$('#openbox').hidden`, 5000, 'the question');
      has(await page.eval(`$('#open-mainsay').textContent`), 'has 2 documents', 'it says so');
      const rows = () => page.eval(`[...document.querySelectorAll('#open-mains button')].map((b) => b.innerText.replace(/\\s*\\n\\s*/g, ' | ')).join(' / ')`);
      eq(await rows(), 'Turnips in the Standard Model | main.tex, llncs / Turnips in the Standard Model | eprint.tex, iacrcc', 'by title, file and class; the preamble is none');
      await page.key('ArrowDown'); await page.key('Enter');
      await page.waitFor(`DOC.main === 'eprint.tex' && $('#openbox').hidden`, 9000, 'the second one');
      eq(await page.eval(`$('#docsbtn').innerText.trim()`), 'eprint.tex', 'the header names it');
      // the title, the file and the § button stand on one line
      const mid = await page.eval(`(() => { const text = (e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return b.top + b.height / 2; }, box = (e) => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; }; return [text($('#title')), text($('#docsbtn > span')), box($('#menubtn'))]; })()`);
      eq(Math.max(...mid) - Math.min(...mid) <= 1.5, true, 'one line: ' + mid.join(' '));
      await page.click('#docsbtn');
      eq(await page.eval(`[...document.querySelectorAll('#docsmenu button')].map((b) => b.querySelector('.doc-file').textContent + (b.querySelector('.doc-here') ? '*' : '')).join()`), 'eprint.tex, iacrcc*,main.tex, llncs', 'the menu');
      await page.key('ArrowDown'); await page.key('Enter');
      await page.waitFor(`DOC.main === 'main.tex' && $('#docsbtn').innerText.trim() === 'main.tex'`, 9000, 'back to the other');
      for (const [n, t] of Object.entries(EDITIONS)) eq(env.read(n), t, n + ' is as it was');
      // the one opened last comes first the next time; Esc stays with it
      await page.click('#docsbtn'); await page.key('ArrowDown'); await page.key('Enter');
      await page.waitFor(`DOC.main === 'eprint.tex'`, 9000, 'eprint again');
      await startFolder(env, page, EDITIONS);
      await page.waitFor(`!$('#openbox').hidden && document.activeElement.closest('#open-mains')`, 5000, 'the question again');
      has(await page.eval(`document.activeElement.textContent`), 'eprint.tex', 'the last one is chosen');
      await page.key('Escape');
      await page.waitFor(`$('#openbox').hidden`, 3000, 'closed');
      eq(await page.eval(`DOC.main`), 'eprint.tex', 'and open');
    },
    async 'firsttry: a folder with one document asks nothing and shows no menu'(env, page) {
      const { 'eprint.tex': _, ...one } = EDITIONS;
      await startFolder(env, page, one); await sleep(300);
      eq(await page.eval(`[$('#openbox').hidden, $('#docsbtn').hidden].join()`), 'true,true', 'no question, no menu');
    },
    async 'firsttry: the class is found in the file and the switch where it stands'(env, page) {
      await startFolder(env, page, EDITIONS);
      const cls = async () => { await page.eval(`openSettings('paper'); 0`); await sleep(150); const t = await page.eval(`$('.paperlines').innerText.replace(/\\s+/g, ' ')`); await page.eval(`closeSettings(); 0`); return t; };
      await page.eval(`closeOpen(); 0`);
      has(await cls(), 'llncs in sections/preamble.tex', 'the class of main.tex');
      eq(await page.eval(`starLine('claim').slice(0, 13)`), '\\spnewtheorem', 'a new block is written as that class has it');
      await page.eval(`openCopy('eprint.tex'); 0`);
      await page.waitFor(`DOC.main === 'eprint.tex'`, 9000, 'the other edition');
      has(await cls(), 'iacrcc in sections/preamble.tex', 'the class of eprint.tex');
      eq(await page.eval(`starLine('claim').slice(0, 11)`), '\\newtheorem', 'a new block there');
      eq(await page.eval(`paperClass()`), 'iacrcc', 'the class of the page');
      // a switch for two versions goes after the one between the editions, not into it
      const t = await page.eval(`withNewSwitch(verTexts(), 'full', true)['sections/preamble.tex']`);
      eq(/\\fi\n\\newif\\iffull/.test(t), true, 'the new switch stands after \\fi');
    },
    async 'firsttry: one author who commits under several names and addresses is one person'(env, page) {
      await withPeople(env, page, ['Zoë Diogo Example'], ['Zoe Example', 'zoe@example.org'],
        [['Zoe Example', 'zoe@example.org', 'One'], ['zoe-laptop', 'zoe@example.org', 'Two'], ['Zoë D. Example', 'zoe@old.example', 'Three'], ['z@mail.example', 'z@mail.example', 'Four']]);
      eq(await letters(page), 'none', 'no co-authors in the header');
      eq(await page.eval(`JSON.stringify(PERSONS).includes('@old.example') || JSON.stringify(PERSONS).includes('zoe@')`), false, 'no address reaches the page');
    },
    async 'firsttry: a user name that the paper does not have is not a second author'(env, page) {
      await withPeople(env, page, ['Zoë Example'], ['zx81', 'zx@example.org'], [['zx81', 'zx@example.org', 'One']]);
      eq(await letters(page), 'none', 'one author, one person');
      await page.eval(`openSettings('people'); 0`);
      await page.waitFor(`document.querySelector('.person-asked select')`, 5000, 'the question who the user is');
      await page.eval(`(() => { const s = document.querySelector('.person-asked select'); s.focus(); s.value = 'Zoë Example'; s.dispatchEvent(new Event('change')); })()`);
      await page.waitFor(`document.querySelector('.person-said') && !document.querySelector('.person-asked')`, 5000, 'the answer');
      has(await page.eval(`document.querySelector('.person-said').textContent`), 'zx81 is Zoë Example', 'what was said');
      await page.eval(`closeSettings(); window.__before = 1; setTimeout(() => location.reload(), 50); 0`);
      await page.waitFor(`!window.__before && document.readyState === 'complete' && typeof PERSONS !== 'undefined' && PERSONS.git.length > 0 && ORDER.length > 0`, 15000, 'loaded again');
      eq(await page.eval(`[personsHere().length, personsAsked().length].join()`), '1,0', 'it is kept, and not asked again');
    },
    async 'firsttry: a real second person is shown, by name, with what they last did'(env, page) {
      await withPeople(env, page, ['Zoë Example', 'Bob Model'], ['Zoe Example', 'zoe@example.org'], [['Zoe Example', 'zoe@example.org', 'First version'], ['Bob Model', 'bob@example.org', 'Turnips are roots']]);
      eq(await letters(page), 'ZB', 'two letters');
      await page.eval(`$('#people').focus()`); await page.key('Enter');
      await page.waitFor(`!$('#peoplemenu').hidden`, 3000, 'the menu, from the keyboard');
      const rows = await page.eval(`[...document.querySelectorAll('#peoplemenu .person')].map((r) => r.innerText.replace(/\\s*\\n\\s*/g, ' | ')).join(' / ')`);
      has(rows, 'Zoe Example (you) | First version', 'the user'); has(rows, 'Bob Model | Turnips are roots', 'the other');
      await page.key('ArrowDown');
      eq(await page.eval(`document.querySelector('#peoplemenu .menu-at').id`), 'people-since', 'the arrows go to the entries');
    },
    async 'firsttry: two authors who commit from one address on a shared computer stay two'(env, page) {
      await withPeople(env, page, ['Zoë Example', 'Bob Model'], ['Zoe Example', 'lab@example.org'], [['Zoe Example', 'lab@example.org', 'One'], ['Bob Model', 'lab@example.org', 'Two']]);
      eq(await page.eval(`personsHere().map((p) => p.name + (p.you ? '*' : '')).join()`), 'Zoe Example*,Bob Model', 'both are there');
    },
    async 'firsttry: a name in Git that is no name in the paper is asked about once, and then the same everywhere'(env, page) {
      await withPeople(env, page, ['Zoë Example', 'Bob Model'], ['Zoe Example', 'zoe@example.org'], [['Zoe Example', 'zoe@example.org', 'First'], ['bm-77', 'bob@example.org', 'Roots']]);
      env.write('comments.jsonl', JSON.stringify({ id: 'c1', t: '2026-12-01T10:00:00Z', by: 'Bob Model', do: 'comment', at: { file: 'main.tex', kind: 'para', quote: 'Turnips', before: '', after: '' }, text: 'All of them?' }) + '\n');
      await page.waitFor(`CO.threads.length === 1`, 9000, 'the comment of Bob');
      eq(await page.eval(`personsHere().length`), 3, 'nothing is guessed');
      env.write('comments.jsonl', ''); await page.waitFor(`CO.threads.length === 0`, 9000, 'no comment');
      await page.click('#people'); await page.click('#people-same');
      await page.waitFor(`document.querySelector('.person-asked select')`, 5000, 'the question');
      has(await page.eval(`document.querySelector('.person-asked').textContent`), 'bm-77', 'about whom');
      await page.eval(`(() => { const s = document.querySelector('.person-asked select'); s.value = 'Bob Model'; s.dispatchEvent(new Event('change')); })()`);
      await page.waitFor(`document.querySelector('.person-said')`, 5000, 'the answer');
      eq(await letters(page), 'ZB', 'two persons, by the name Git has');
      eq(await page.eval(`[personName('Bob Model'), CO.face('Bob Model').className === CO.face('bm-77').className].join()`), 'bm-77,true', 'one name and one colour everywhere');
      await page.click(`js:document.querySelector('.person-said button')`);
      await page.waitFor(`document.querySelector('.person-asked')`, 5000, 'it can be taken back');
    },
    async 'firsttry: the Save button, the first save and the edited files say what saving means'(env, page) {
      await page.waitFor(`/Nothing is sent|Git is not touched/.test($('#save').title)`, 5000, 'the words on the button');
      await page.select('lazy dog', 'end'); await page.type(' asleep');
      await page.waitFor(`$('#dirty').textContent === '1 file edited'`, 5000, 'the count');
      for (const s of ['main.tex', 'the PDF is built', 'Nothing is sent anywhere', 'Ctrl+S']) has(await page.eval(`$('#save').title`), s, 'the button');
      await page.click('#dirty');
      await page.waitFor(`!$('#dirtymenu').hidden`, 3000, 'pressed, it opens');
      const t = await page.eval(`$('#dirtymenu').innerText`);
      has(t, 'main.tex', 'which file'); has(t, 'asleep', 'what changed'); has(t, 'Save writes main.tex to disk. Then the PDF is built.', 'what a save does');
      eq(await page.eval(`(() => { const r = $('#dirtymenu').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; })()`), true, 'inside the window');
      await page.key('ArrowDown'); await page.key('Enter');
      await page.waitFor(`DIFF.on && $('#dirtymenu').hidden`, 5000, 'the changes in the text, from the keyboard');
      await page.key('Escape'); await page.waitFor(`!DIFF.on`, 5000, 'back');
      untouched(env, 'main.tex');
      const said = async (n) => { await page.waitFor(`[...document.querySelectorAll('.toast')].filter((x) => /Saved/.test(x.textContent)).length >= ${n}`, 8000, 'the message'); return page.eval(`[...document.querySelectorAll('.toast')].filter((x) => /Saved/.test(x.textContent)).pop().textContent`); };
      await page.key('s', { ctrl: true });
      eq(await said(1), 'Saved main.tex; rebuilding the PDF. Nothing is sent anywhere.', 'the first save');
      await page.eval(`$('#toasts').textContent = ''`);
      await page.select('asleep', 'end'); await page.type(' now'); await page.key('s', { ctrl: true });
      eq(await said(1), 'Saved main.tex; rebuilding the PDF', 'and only the first');
    },
    async 'firsttry: the list of what waits begins at the words that changed, also far into a paragraph'(env, page) {
      env.write('main.tex', env.read('main.tex').replace('lazy dog', () => 'lazy dog' + ' and one more word'.repeat(20) + ' sleeps'));
      await page.waitFor(`$('#doc').textContent.includes('word sleeps')`, 9000, 'the long paragraph');
      await page.select('word sleeps', 'end'); await page.type(' soundly');
      await page.waitFor(`$('#dirty').textContent`, 5000); await page.click('#dirty');
      has(await page.eval(`$('#dirtymenu ins').textContent`), 'sleeps soundly', 'the words typed');
    },
    async 'firsttry: in a Git repository it says that Git is not touched, and it is not'(env, page) {
      await withPeople(env, page, ['Zoë Example'], ['Zoe Example', 'zoe@example.org'], [['Zoe Example', 'zoe@example.org', 'One']]);
      await page.waitFor(`/Git is not touched: nothing is committed or sent/.test($('#save').title)`, 5000, 'the button');
      await page.select('are hard', 'end'); await page.type(' to grow'); await page.key('s', { ctrl: true });
      await page.waitFor(`$('#toasts').textContent.includes('Git is not touched')`, 8000, 'the first save');
      has(env.read('main.tex'), 'are hard to grow', 'the file');
      eq(execFileSync('git', ['log', '--format=%s'], { cwd: env.paper, encoding: 'utf8' }).trim(), 'One', 'no commit');
    },
    async 'firsttry: nothing is red while an affiliation is being added, only what is left unfinished'(env, page) {
      env.write('main.tex', '\\documentclass{llncs}\n\\title{Turnips}\n\\author{Zoe Example}\n\\begin{document}\n\\maketitle\nTurnips.\n\\end{document}\n');
      await page.waitFor(`$('#doc').textContent.includes('Turnips.')`, 9000, 'the paper');
      await page.eval(`openPaper(); 0`);
      await page.waitFor(`document.querySelector('#md-body .author')`, 6000, 'Paper details');
      const red = () => page.eval(`[...document.querySelectorAll('#md-body .need, #md-body .missing')].map((e) => e.className + ':' + (e.value || e.textContent).slice(0, 40)).join(' | ')`);
      eq(await red(), '', 'an author without an affiliation is no fault yet');
      eq(await page.eval(`[...document.querySelectorAll('#md-body .none-yet')].map((e) => e.hidden).join()`), 'false', 'a calm hint says it');
      await page.click(`js:[...document.querySelectorAll('#md-body .md-add')].find((b) => b.textContent === 'Add an affiliation')`);
      eq(await page.eval(`document.activeElement.closest('.card').textContent.includes('Department')`), true, 'the cursor is in its name');
      eq(await red(), '', 'the new one is no fault');
      await page.type('University of Turnips');
      eq(await red(), '', 'nor while it is typed');
      await page.click(`js:document.querySelector('#md-body .author input[type=checkbox]')`);
      eq(await red(), '', 'chosen: all is there');
      eq(await page.eval(`document.querySelector('#md-body .none-yet').hidden`), true, 'and the hint is gone');
      // a second one, left without its name
      await page.click(`js:[...document.querySelectorAll('#md-body .md-add')].find((b) => b.textContent === 'Add an affiliation')`);
      await page.key('Tab'); eq(await red(), '', 'going on in its fields');
      await page.eval(`document.querySelector('#md-body .author input').focus()`);
      has(await red(), 'need:', 'left without its name');
      await page.eval(`(() => { const i = [...document.querySelectorAll('#md-body .row.card')].pop().querySelector('input'); i.focus(); })()`);
      await page.type('Beet College');
      eq(await red(), '', 'and right again as soon as it is there');
      await page.eval(`(() => { const b = document.querySelector('#md-body .author input[type=checkbox]'); if (b.checked) b.click(); })()`);
      eq(await red(), '', 'taken away again: a hint');
    },
  };
};
