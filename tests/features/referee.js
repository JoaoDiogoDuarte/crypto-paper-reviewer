// Tests of the reader of a PDF (static/features/referee.js, features/referee.py,
// features/pdflinks.py).  The PDFs are written here, a few lines a page, so
// that a new version of a paper is a call with other lines.
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { PROBE } = require('./layout.js');
const SILENT = { PULSE_SERVER: 'unix:/nonexistent', PIPEWIRE_REMOTE: 'nonexistent' };
const POPPLER = spawnSync('pdftotext', ['-v']).status === 0 && spawnSync('pdftoppm', ['-v']).status === 0;

// pages: [[line, ...], ...]; a line is a text or [x, y, text], y from the top.
// links: [page, x, y, w, h, page to, y to] or [page, x, y, w, h, url]
function makePdf(pages, { links = [], outline = [] } = {}) {
  const objs = [], add = (s) => objs.push(s);          // object i + 1
  const n = pages.length, esc = (t) => t.replace(/[\\()]/g, '\\$&');
  add('<< /Type /Catalog /Pages 2 0 R /Names << /Dests << /Names [' + links.filter((l) => l.length === 7).map((l, i) => [i, l]).sort((a, b) => ('d' + a[0] < 'd' + b[0] ? -1 : 1)).map(([i, l]) => `(d${i}) [${4 + 2 * l[5]} 0 R /XYZ 72 ${792 - l[6]} null]`).join(' ') + `] >> >>${outline.length ? ' /Outlines ' + (4 + 2 * n) + ' 0 R' : ''} >>`);
  add(`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => 4 + 2 * i + ' 0 R').join(' ')}] /MediaBox [0 0 612 792] >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let named = 0;
  const annots = links.map((l) => {
    const to = l.length === 7 ? `/A << /S /GoTo /D (d${named++}) >>` : `/A << /S /URI /URI (${esc(l[5])}) >>`;
    return [l[0], `<< /Type /Annot /Subtype /Link /Rect [${l[1]} ${792 - l[2] - l[4]} ${l[1] + l[3]} ${792 - l[2]}] ${to} >>`];
  });
  pages.forEach((lines, i) => {
    add(`<< /Type /Page /Parent 2 0 R /Contents ${5 + 2 * i} 0 R /Resources << /Font << /F 3 0 R >> >> /Annots [${annots.filter(([p]) => p === i).map(([, a]) => a).join(' ')}] >>`);
    const s = lines.map((l, k) => { const [x, y, t, size] = typeof l === 'string' ? [72, 80 + 14 * k, l] : l; return `BT /F ${size || 10} Tf ${x} ${792 - y} Td (${esc(t)}) Tj ET`; }).join('\n');
    add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  if (outline.length) {
    const root = objs.length + 1;
    add(`<< /Type /Outlines /First ${root + 1} 0 R /Last ${root + outline.length} 0 R /Count ${outline.length} >>`);
    outline.forEach(([title, p, y], i) => add(`<< /Title (${esc(title)}) /Parent ${root} 0 R ${i + 1 < outline.length ? `/Next ${root + i + 2} 0 R ` : ''}/Dest [${4 + 2 * p} 0 R /XYZ 0 ${792 - y} null] >>`));
  }
  let out = '%PDF-1.5\n';
  const at = objs.map((o, i) => { const a = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return a; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const TITLE = [72, 50, 'Tight Bounds for Toy Signatures', 18];
const P1 = [TITLE, 'We study signatures in the random oracle model. Our bound is tight.', 'The scheme is due to earlier work and we recall it in Section two. A', 'forgery gives a solution of the underlying problem with the same proba-', 'bility up to a constant factor that we compute exactly.',
  'Every adversary makes at most q queries to the hash oracle.', 'The simulator answers them with fresh values and keeps a table.'];
const P2 = ['The proof goes by a sequence of three games.', 'In the first game the challenger samples the key as in the scheme.', 'In the second game it aborts when two queries collide.', 'This happens with probability at most q squared over the group order.', 'In the third game the key is replaced by the problem instance.',
  'The two games are identical unless the adversary guesses a hash value.'];
const P3 = ['Related work treats the standard model, where no such bound is known.', 'We leave the quantum random oracle model open.', 'References', '[1] A. Author. Signatures from toys. 2020.'];
const LINKS = { links: [[0, 72, 97, 60, 11, 2, 113], [1, 72, 72, 40, 11, 'https://example.org/authors']], outline: [['Introduction', 0, 70], ['The proof', 1, 70], ['Related work', 2, 70]] };

module.exports = ({ eq, has, hasNot, sleep, untouched, waitHttp, freePort, ROOT }) => {
  const config = (env) => path.join(env.dir, 'config', 'paper-editor');
  const keyOf = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32);
  const folder = (env, bytes) => path.join(config(env), 'referee', keyOf(bytes));
  const kept = (env, bytes) => JSON.parse(fs.readFileSync(path.join(folder(env, bytes), 'review.json'), 'utf8'));
  const ready = async (page, n = null) => { await page.waitFor(`typeof REF !== 'undefined' && REF.on && REF.ready === true${n ? ` && REF.doc.pages.length === ${n}` : ''}`, 15000, 'the PDF to open'); await sleep(80); };
  // as a user: Ctrl+O, the path, Enter
  async function open(env, page, name, bytes) {
    const file = path.join(env.dir, name);
    if (bytes) fs.writeFileSync(file, bytes);
    const was = await page.eval('performance.timeOrigin');
    await page.key('o', { ctrl: true });
    await page.waitFor(`!$('#openbox').hidden`);
    await sleep(120);
    await page.click('#open-pdfcard');              // no file dialog here: the path is typed
    await page.waitFor(`document.activeElement.id === 'open-pdf'`);
    await page.type(file);
    await page.key('Enter');
    await page.waitFor(`performance.timeOrigin !== ${was}`, 15000, 'the page to load again');
    await ready(page);
    return file;
  }
  const mouse = (page, type, p, more = {}) => page.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more });
  async function drag(page, a, b) {
    const p = await page.eval(`REF.point(${JSON.stringify(a)})`), q = await page.eval(`REF.point(${JSON.stringify(b)}, 0, 'end')`);
    await mouse(page, 'mousePressed', p);
    for (const k of [0.3, 0.7, 1]) await mouse(page, 'mouseMoved', { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
    await mouse(page, 'mouseReleased', q);
    await sleep(30);
  }
  async function clickText(page, t) { const p = await page.eval(`REF.point(${JSON.stringify(t)})`); await mouse(page, 'mousePressed', p); await mouse(page, 'mouseReleased', p); await sleep(30); }
  const chosen = (page) => page.eval('REF.chosenText()');
  const saved = async (page) => { await page.waitFor(`document.querySelector('#ref-state').textContent === 'Saved'`, 5000, 'the review to be saved'); };
  // a note on a text, by the mouse and a key
  async function mark(page, a, b, key, text) {
    await drag(page, a, b);
    await page.key(key);
    if (text) await page.type(text);
    await page.key('Enter', { ctrl: true });
    await sleep(40);
  }
  const report = (page) => page.eval('REF.report()');

  const tests = {
    async 'referee: a PDF opens from the Open window, a note by keys alone is kept outside it, and the paper is as it was'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS), file = await open(env, page, 'submission.pdf', pdf);
      eq(await page.eval(`document.querySelector('#title').textContent`), 'Tight Bounds for Toy Signatures', 'the title is read from the page');
      await page.waitFor(`!!document.querySelector('.ref-page img').getAttribute('src') && document.querySelector('.ref-page img').naturalWidth > 600`, 8000, 'the first page to be drawn');
      for (let i = 0; i < 4; i++) await page.key('ArrowDown');       // the first press puts the cursor on the first line
      await page.key('s');
      has(await chosen(page), 'A forgery gives a solution of the underlying problem with the same probability up to', 'the sentence, its cut word whole');
      await page.key('2');
      await page.type('The factor is not constant.');
      await page.key('Enter', { ctrl: true });
      await saved(page);
      const r = kept(env, pdf), n = r.notes[0];
      eq([r.notes.length, n.kind, n.sev, n.text, n.at.page, n.at.line].join('|'), '1|error|moderate|The factor is not constant.|0|3', 'the note on disk');
      eq(fs.readFileSync(file).equals(pdf), true, 'the PDF is untouched');
      eq(fs.readdirSync(env.dir).filter((x) => x.startsWith('submission')).join(), 'submission.pdf', 'nothing is written beside it');
      // back to the paper: it is in the list, with its own page
      const was = await page.eval('performance.timeOrigin');
      await page.key('o', { ctrl: true });
      await page.waitFor(`document.querySelectorAll('.open-paper').length === 2`);
      has(await page.eval(`document.querySelector('.open-paper').textContent`), 'submission.pdf', 'the list names the PDF');
      await page.key('Enter');
      await page.waitFor(`performance.timeOrigin !== ${was} && typeof ORDER !== 'undefined' && ORDER.length > 3 && !document.body.classList.contains('referee')`, 15000, 'the paper to open');
      untouched(env, 'main.tex', 'sections/body.tex');
      // and the PDF again, as it was left
      await open(env, page, 'submission.pdf');
      eq(await page.eval(`REF.review().notes.length + ' ' + document.querySelectorAll('.ref-mark.k-error').length`), '1 3', 'the note and its mark (three lines) are back');
    },

    async 'referee: text chosen with the mouse, the buttons at it, double click, Shift, copy'(env, page) {
      await open(env, page, 'a.pdf', makePdf([P1, P2, P3], LINKS));
      await drag(page, 'solution of', 'constant factor');
      eq(await chosen(page), 'solution of the underlying problem with the same probability up to a constant factor', 'over a line end');
      const copied = await page.eval(`(() => { const d = new DataTransfer(); document.querySelector('#ref').dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true })); return d.getData('text/plain'); })()`);
      eq(copied, await chosen(page), 'what a copy takes');
      await page.click('#ref-pop [data-kind=unclear]');
      await page.type('Which constant?');
      await page.key('Enter', { ctrl: true });
      eq(await page.eval(`REF.review().notes.map((n) => n.kind + ':' + n.at.quote.slice(0, 11)).join()`), 'unclear:solution of', 'the note');
      const p = await page.eval(`REF.point('simulator')`);
      await mouse(page, 'mousePressed', p, { clickCount: 1 }); await mouse(page, 'mouseReleased', p, { clickCount: 1 });
      await mouse(page, 'mousePressed', p, { clickCount: 2 }); await mouse(page, 'mouseReleased', p, { clickCount: 2 });
      eq(await chosen(page), 'simulator', 'a double click');
      await page.key('ArrowRight', { shift: true }); await page.key('ArrowRight', { shift: true });
      eq(await chosen(page), 'simulator answers them', 'Shift and an arrow');
      await clickText(page, 'underlying');
      eq(await page.eval(`PANELS.shown + ' ' + document.querySelectorAll('.ref-card.now').length`), 'ref-notes 1', 'a click on a mark shows its note');
    },

    async 'referee: notes are changed, stepped through, deleted, and Ctrl+Z brings them back; Esc keeps a draft'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS);
      await open(env, page, 'a.pdf', pdf);
      await mark(page, 'random oracle', 'oracle model', '1', 'Programmable?');
      await mark(page, 'three games', 'three games', '3', '');
      await page.key('Escape');
      await page.eval(`document.querySelector('#ref').focus()`);
      await page.key(']');
      eq(await page.eval(`document.querySelector('.ref-card.now, .ref-badge.now') ? REF.cursorWord() : ''`), 'random', 'around to the first note');
      await page.key('Enter');
      await page.key('End');
      await page.type(' In which sense?');
      await page.key('k', { alt: true });
      await page.key('Enter', { ctrl: true });
      eq(await page.eval(`(() => { const n = REF.review().notes.find((x) => x.text); return n.kind + ' ' + n.text; })()`), 'error Programmable? In which sense?', 'changed, with its kind');
      await page.key(']'); await page.key('Delete');
      eq(await page.eval('REF.review().notes.length'), 1, 'deleted');
      await page.key('z', { ctrl: true });
      eq(await page.eval('REF.review().notes.length'), 2, 'back');
      await page.key('Z', { ctrl: true, shift: true });
      eq(await page.eval('REF.review().notes.length'), 1, 'and redone');
      await clickText(page, 'aborts'); await page.key('4'); await page.type('half a tho'); await page.key('Escape');
      await sleep(700);
      eq(kept(env, pdf).draft.text, 'half a tho', 'a draft is on disk');
      const was = await page.eval('performance.timeOrigin');
      await page.send('Page.reload'); await page.waitFor(`performance.timeOrigin !== ${was}`); await ready(page);
      eq(await page.eval(`document.querySelector('.ref-write textarea').value`), 'half a tho', 'and there after a reload');
    },

    async 'referee: the review: notes under their headings, text around them, moving, Markdown and plain text'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS);
      await open(env, page, 'a.pdf', pdf);
      await mark(page, 'This happens', 'squared over', '2', 'Should be q*(q-1)/2.');
      await mark(page, 'Our bound', 'is tight', '5', 'Good to have.');
      await mark(page, 'two games', 'are identical', '1', 'Why?\nThe tables differ.');
      await mark(page, 'earlier work', 'earlier work', '3', 'cite it');
      await page.key('r');
      await page.type('The paper gives a *tight* bound.');       // the summary has the focus
      await page.eval(`[...document.querySelectorAll('[data-sec=weaknesses] textarea')].pop().focus()`);
      await page.type('I may have misread the abort.');
      await page.eval(`document.querySelector('[data-sec=pc] textarea').focus()`);
      await page.type('I know the authors.');
      await saved(page);
      const md = await report(page);
      eq(md, ['## Summary', 'The paper gives a *tight* bound.', '## Strengths', '- **p. 1, l. 2**, “Our bound is tight.”: Good to have.', '## Weaknesses',
        '- **p. 2, l. 4**, “This happens with probability at most q squared over”: Should be q*(q-1)/2.', 'I may have misread the abort.', '## Questions', '- **p. 2, l. 6**, “two games are identical”: Why?\n  The tables differ.',
        '## Minor comments', '- **p. 1, l. 3**, “earlier work”: cite it', '(Line numbers count the lines of text on the page, from the top.)'].join('\n\n') + '\n', 'the report');
      hasNot(md, 'I know the authors', 'the words for the committee stay out');
      // Alt+Up on the text puts it above the note; the last note goes to another heading
      await page.eval(`[...document.querySelectorAll('[data-sec=weaknesses] textarea')].find((t) => /misread/.test(t.value)).focus()`);
      await page.key('ArrowUp', { alt: true });
      await page.eval(`[...document.querySelectorAll('[data-sec=weaknesses] textarea')].find((t) => /q-1/.test(t.value)).focus()`);
      await page.key('ArrowDown', { alt: true });
      await page.eval(`(() => { const s = document.querySelector('#panel-ref-review select'); s.value = 'txt'; s.dispatchEvent(new Event('change')); })()`);
      await page.click(`js:[...document.querySelectorAll('.ref-export button')].find((b) => b.textContent === 'Show the text')`);
      const txt = await page.eval(`document.querySelector('.ref-report').value`);
      has(txt, 'Weaknesses\n----------\n\nI may have misread the abort.\n\nQuestions\n---------\n\n- p. 2, l. 4, “This happens with probability at most q squared over”: Should be', 'plain text, moved');
      await saved(page);
      eq(kept(env, pdf).sections.find((s) => s.id === 'pc').items[0].text, 'I know the authors.', 'kept');
    },

    async 'referee: a new version of the PDF takes over the notes, and says which need a look'(env, page) {
      const one = makePdf([P1, P2, P3], LINKS), file = await open(env, page, 'a.pdf', one);
      await mark(page, 'keeps a table', 'keeps a table', '1', 'How large?');
      await mark(page, 'aborts when', 'queries collide', '2', 'And otherwise?');
      await mark(page, 'We leave', 'model open', '4', 'Say why.');
      await page.key('r'); await page.type('My summary.');
      await saved(page);
      // the authors add a page, change a sentence and drop another; the file is replaced while it is open
      const two = makePdf([P1.slice(0, 5).concat(['A new sentence about the model comes here first.']), P1.slice(5).concat(P2.map((l) => l.replace('it aborts when two queries collide', 'it aborts as soon as two hash queries collide'))), [P3[0], ...P3.slice(2)]], LINKS);
      fs.writeFileSync(file, two);
      await page.eval(`dispatchEvent(new Event('focus'))`);
      await page.waitFor(`!$('#ref-notice').hidden`, 5000, 'the question about the file on disk');
      has(await page.eval(`$('#ref-notice').textContent`), 'replaced by another version', 'the new file is seen');
      const was = await page.eval('performance.timeOrigin');
      await page.click('#ref-notice button');
      await page.waitFor(`performance.timeOrigin !== ${was}`, 15000); await ready(page);
      eq(await page.eval('REF.review().notes.length'), 0, 'nothing is taken over unasked');
      has(await page.eval(`$('#ref-notice').textContent`), '3 notes', 'the earlier review is offered');
      await page.click('#ref-notice button');
      await page.waitFor('REF.review().notes.length === 3');
      const got = await page.eval(`REF.review().notes.map((n) => [n.text, n.check || 'same', n.at ? 'p' + (n.at.page + 1) + ' ' + n.at.quote : 'none'].join(' | ')).join('\\n')`);
      has(got, 'How large? | same | p2 keeps a table.', 'moved to the next page');
      has(got, 'And otherwise? | edited | p2 aborts as soon as two hash queries collide.', 'on the changed words');
      eq(/Say why\. \| (lost|gone) \|/.test(got), true, 'the sentence taken out is said to be missing: ' + got);
      has(await report(page), 'My summary.', 'the text of the review came too');
      await sleep(700);
      eq(kept(env, one).notes.length + ' ' + kept(env, two).notes.length, '3 3', 'the review of the first version stays');
    },

    async 'referee: links, back, outline, search and pages by keys; an address outside asks first'(env, page) {
      await open(env, page, 'a.pdf', makePdf([P1, P2, P3], LINKS));
      await page.key('l');
      await page.waitFor(`!$('#ref-peek').hidden && !!$('#ref-peek img')`, 5000, 'the look at what the link leads to');
      await page.key('Enter');
      eq(await page.eval('REF.cursorWord()'), '[1]', 'at the reference');
      await page.key('ArrowLeft', { alt: true });
      eq(await page.eval(`REF.page() + ' ' + REF.cursorWord()`), '1 The', 'back at the link');
      await page.key('o');
      eq(await page.eval(`[...document.querySelectorAll('#ref-outline button')].map((b) => b.textContent).join()`), 'Introduction1,The proof2,Related work3', 'the outline');
      await page.eval(`document.querySelector('#ref-outline button').focus()`);
      await page.key('ArrowDown'); await page.key('Enter');
      eq(await page.eval('REF.cursorWord()'), 'The', 'at the section');
      await page.key('o');
      await page.key('f', { ctrl: true }); await page.type('hash'); await page.key('Enter'); await page.key('Enter');
      eq(await page.eval(`document.querySelector('.ref-found').textContent + ' ' + REF.chosenText()`), '1 of 2 hash', 'from the cursor on, then around');
      await page.key('Escape');
      await page.key('g'); await page.type('3'); await page.key('Enter');
      eq(await page.eval(`document.activeElement.id + REF.cursorWord()`), 'refRelated', 'on page 3');
      await page.key('L', { shift: true }); await page.key('Enter');
      await page.waitFor(`!$('#askbox').hidden`);
      has(await page.eval(`$('#ask-text').textContent`), 'https://example.org/authors', 'the address is shown');
      await page.key('Escape');
      eq(await page.eval(`$('#askbox').hidden`), true, 'and not opened');
    },

    async 'referee: line numbers printed in the margin are used, and are no part of the text; two columns are counted apart'(env, page) {
      const lines = (n, from) => Array.from({ length: n }, (_, i) => [[50, 80 + 14 * i, String(from + i), 6], [72, 80 + 14 * i, `Numbered line of text with word${from + i} in it goes here`]]).flat();
      await open(env, page, 'ln.pdf', makePdf([lines(30, 1), lines(30, 31)]));
      await mark(page, 'word42 in it', 'word42 in it', '1', 'Why?');
      eq(await report(page), '## Questions\n\n- **p. 2, l. 42**, “word42 in it”: Why?\n', 'the printed number, with no remark on counting');
      const col = (x, name) => Array.from({ length: 30 }, (_, i) => [x, 80 + 14 * i, `This is the ${name} column at ${name}${i + 1} here`]);
      await open(env, page, 'two.pdf', makePdf([[...col(60, 'left'), ...col(330, 'right')]]));
      await mark(page, 'right7 here', 'right7 here', '1', 'Why?');
      has(await report(page), '**p. 1, right column, l. 7**', 'the column is named');
    },

    async 'referee: the keys and saves of the editor do nothing to a paper while a PDF is open'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS);
      await open(env, page, 'a.pdf', pdf);
      const stub = fs.readFileSync(path.join(folder(env, pdf), 'review.tex'), 'utf8');
      for (const [k, m] of [['b', { ctrl: true, alt: true }], ['e', { ctrl: true, alt: true }], ['h', { ctrl: true }], ['p', { ctrl: true, alt: true }], ['a', { ctrl: true, alt: true }], ['x', {}], ['Backspace', {}]]) await page.key(k, m);
      await page.key('s', { ctrl: true });
      await sleep(300);
      eq(await page.eval(`SRC.on + ' ' + $('#paperbox').hidden + ' ' + editedFiles().length + ' ' + PANELS.shown`), 'false true 0 null', 'nothing opened');
      eq(fs.readFileSync(path.join(folder(env, pdf), 'review.tex'), 'utf8'), stub, 'the stand-in is as it was');
      eq(fs.readdirSync(folder(env, pdf)).filter((n) => /\.(aux|log|pdf|txt)$/.test(n)).join(), '', 'no build, and no copy of the PDF');
      untouched(env, 'main.tex', 'sections/body.tex');
    },

    async 'referee: the chat has nothing of the PDF until it is turned on for it, and nothing after it is turned off'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS), dir = folder(env, pdf);
      await open(env, page, 'a.pdf', pdf);
      const ask = (p, body = {}) => page.eval(`fetch(${JSON.stringify(p)}, { method: 'POST', headers: { 'X-Token': TOKEN, 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
      eq(await ask('/api/chat/send', { agent: 'claude', text: 'hello' }), 400, 'a message is refused while it is off');
      eq(await page.eval(`Promise.all(['/api/tts?text=x&engine=edge', '/api/online?q=x'].map((u) => fetch(u).then((r) => r.status))).then((l) => l.join())`), '403,403', 'voices and online lookup are refused');
      await page.key('c', { alt: true });
      await page.waitFor(`!!document.querySelector('.chat-off button')`);
      has(await page.eval(`document.querySelector('.chat-warn').textContent`), 'Many venues forbid', 'the warning');
      const shared = () => ['paper.pdf', 'paper.txt'].filter((n) => fs.existsSync(path.join(dir, n))).join();
      eq(shared(), '', 'nothing is given before');
      await page.click('.chat-off button');
      await page.waitFor(`!!document.querySelector('.chat-foot textarea')`);
      eq(shared(), 'paper.pdf,paper.txt', 'given now');
      has(fs.readFileSync(path.join(dir, 'paper.txt'), 'utf8'), '[page 2]\n1\tThe proof goes', 'the text with pages and lines');
      await page.click('.chat-name');
      await page.click(`js:[...document.querySelectorAll('#chat-list-pop button')].find((b) => b.textContent.startsWith('Turn off'))`);
      await page.waitFor(`!!document.querySelector('.chat-off button')`);
      eq(shared(), '', 'taken back');
      // another PDF starts with the chat off
      await open(env, page, 'b.pdf', makePdf([P2, P3]));
      eq(await ask('/api/chat/send', { agent: 'claude', text: 'hello' }), 400, 'off for another PDF');
    },

    async 'referee: a chat about a PDF gets its text and the rules for referees; its copy is emptied when the chat is turned off'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS), dir = folder(env, pdf);
      await open(env, page, 'a.pdf', pdf);
      await page.key('c', { alt: true });
      await page.waitFor(`!!document.querySelector('.chat-off button')`);
      await page.click('.chat-off button');
      await page.waitFor(`!!document.querySelector('.chat-foot textarea') && document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
      await drag(page, 'three games', 'three games');
      await page.key('a', { alt: true });
      has(await page.eval(`document.querySelector('.chat-foot').textContent`), 'Text at p. 2, l. 1', 'Alt+A adds the text chosen, with its place');
      await page.click('.chat-foot textarea');
      await page.type('CONTEXT\nREAD paper.txt');
      await page.key('Enter');
      await page.waitFor(`CHAT.state === 'idle' && document.querySelectorAll('.chat-text').length > 0 && !CHAT.busy`, 20000, 'the answer');
      const said = await page.eval(`[...document.querySelectorAll('#panel-chat .chat-text')].map((x) => x.textContent).join('\\n')`);
      has(said, 'three games', 'the text chosen'); has(said, 'aborts when two queries collide', 'the text of the PDF');
      const copies = () => fs.readdirSync(path.join(dir, '.paper-editor', 'chat')).filter((n) => /^[0-9a-f]{12}$/.test(n)).flatMap((n) => fs.readdirSync(path.join(dir, '.paper-editor', 'chat', n, 'copy'))).filter((n) => /^paper\./.test(n)).sort().join();
      eq(copies(), 'paper.pdf,paper.txt', 'the copy of the agent');
      page.dialogAnswer = true;
      await page.click('.chat-name');
      await page.click(`js:[...document.querySelectorAll('#chat-list-pop button')].find((b) => b.textContent.startsWith('Turn off'))`);
      await page.waitFor(`!!document.querySelector('.chat-off button')`);
      eq(copies(), '', 'emptied');
    },

    async 'referee: a submission lying in the folder of a paper stays out of the chat about that paper'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS), other = makePdf([P2]);
      env.write('to-review.pdf', pdf); env.write('figure.pdf', other);
      await open(env, page, '../' + path.basename(env.dir) + '/paper/to-review.pdf');
      const was = await page.eval('performance.timeOrigin');
      await page.key('o', { ctrl: true });
      await page.waitFor(`document.querySelectorAll('.open-paper').length === 2`); await sleep(120);
      await page.click(`js:[...document.querySelectorAll('.open-paper')].find((b) => !/to-review/.test(b.textContent))`);
      await page.waitFor(`performance.timeOrigin !== ${was} && typeof ORDER !== 'undefined' && ORDER.length > 3 && !document.body.classList.contains('referee')`, 15000);
      await page.key('c', { alt: true });
      await page.waitFor(`!!document.querySelector('.chat-off button')`); await page.click('.chat-off button');
      await page.waitFor(`!!document.querySelector('.chat-foot textarea') && document.querySelectorAll('.chat-pick select')[1].options.length > 1`);
      await page.click('.chat-foot textarea'); await page.type('SAY hello'); await page.key('Enter');
      await page.waitFor(`CHAT.state === 'idle' && document.querySelectorAll('.chat-text').length > 0`, 20000, 'the answer');
      const chats = path.join(env.paper, '.paper-editor', 'chat'), id = fs.readdirSync(chats).find((n) => /^[0-9a-f]{12}$/.test(n));
      const copied = spawnSync('find', [path.join(chats, id, 'copy'), '-name', '*.pdf', '-printf', '%f\n'], { encoding: 'utf8' }).stdout.trim();
      eq(copied, 'figure.pdf', 'the PDFs in the copy');
    },

    async 'referee: the server side: damaged and hostile PDFs, the file dialog, notes kept (tests/test_referee.py)'() {
      const r = spawnSync('python3', ['-m', 'unittest', 'tests.test_referee'], { cwd: ROOT, encoding: 'utf8' });
      eq(r.status, 0, r.stderr.slice(-1500));
    },

    async 'referee: a review can be deleted, with all that was kept of the PDF'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS), file = await open(env, page, 'a.pdf', pdf);
      await mark(page, 'three games', 'three games', '1', 'Why three?');
      await saved(page);
      await page.click('#ref-delete');
      await page.waitFor(`!$('#askbox').hidden`);
      await page.click(`js:[...document.querySelectorAll('#ask-actions button')].find((b) => b.textContent === 'Delete')`);
      await page.waitFor(`document.body.classList.contains('ref-gone') && !$('#openbox').hidden`);
      const left = spawnSync('grep', ['-rlE', 'Why three|Toy Signatures|sequence of', config(env)], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l && !/debug|token/.test(l));
      eq(left.join(), '', 'nothing of it is left');
      eq(fs.existsSync(path.join(folder(env, pdf), '.paper-editor', 'cache', 'layout.json')), false, 'nor its pages');
      eq(fs.readFileSync(file).equals(pdf), true, 'the PDF stays');
    },

    async 'referee: two windows on one PDF keep the notes of both'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS);
      await open(env, page, 'a.pdf', pdf);
      const second = await env.openPage({ cdp: page.cdp });
      await ready(second);
      await page.send('Page.bringToFront');
      await mark(page, 'three games', 'three games', '1', 'From the first.');
      await saved(page);
      await second.send('Page.bringToFront');
      await mark(second, 'random oracle', 'oracle model', '1', 'From the second.');
      await saved(second);
      eq(kept(env, pdf).notes.map((n) => n.text).sort().join(), 'From the first.,From the second.', 'both on disk');
    },

    async 'referee: what is no PDF is refused in words, and ./run takes a PDF'(env, page) {
      const bad = path.join(env.dir, 'bad.pdf');
      fs.writeFileSync(bad, 'not a pdf');
      await page.key('o', { ctrl: true });
      await page.waitFor(`!$('#openbox').hidden`); await sleep(120);
      await page.click('#open-pdfcard'); await page.waitFor(`document.activeElement.id === 'open-pdf'`); await page.type(bad); await page.key('Enter');
      await page.waitFor(`/is not a PDF/.test($('#toasts').textContent)`, 5000, 'the refusal');
      const file = path.join(env.dir, 'given.pdf'), port = await freePort();
      fs.writeFileSync(file, makePdf([P1, P2], LINKS));
      const srv = spawn('python3', [path.join(ROOT, 'server.py'), file, '--port', String(port), '--no-open'], { stdio: 'ignore', env: { ...process.env, ...SILENT, HOME: env.dir, XDG_CONFIG_HOME: path.join(env.dir, 'config2'), PE_NO_RELOAD: '1' } });
      try {
        await waitHttp(`http://127.0.0.1:${port}/api/state`);
        has(await (await fetch(`http://127.0.0.1:${port}/`)).text(), '<body class="referee" data-referee="', 'the page of the PDF');
        eq((await fetch(`http://127.0.0.1:${port}/api/referee/doc`, { method: 'POST', body: '{}' })).status, 403, 'nothing is told without the token');
      } finally { srv.kill(); }
    },
  };

  Object.assign(tests, {
    async 'referee: a note being written keeps the cursor through clicks, is not turned by another text, and Delete can be undone with what was typed'(env, page) {
      await open(env, page, 'a.pdf', makePdf([P1, P2, P3], LINKS));
      const draft = () => page.eval(`[REF.review().draft.kind, REF.review().draft.sev, REF.review().draft.text, document.activeElement.tagName].join('|')`);
      await drag(page, 'three games', 'three games');
      await page.key('1');
      await page.type('Why');
      await page.click('#panel-ref-notes input[value=typo]');
      await page.type(' three');
      await page.click('#panel-ref-notes input[value=major]');
      await page.type(' m o');
      await page.click('#panel-ref-notes .ref-write .ref-where');
      await page.type('?');
      eq(await draft(), 'typo|major|Why three m o?|TEXTAREA', 'typed into the note');
      await page.key('Tab', { shift: true }); await page.key('ArrowLeft');
      eq(await page.eval(`REF.review().draft.sev + ' ' + document.activeElement.type`), 'minor radio', 'the circles by keys');
      await page.key('ArrowRight');
      await page.click('#panel-ref-notes .ref-write textarea');
      // a kind key with another text chosen
      await drag(page, 'Our bound', 'is tight');
      await page.key('2');
      eq(await draft(), 'typo|major|Why three m o?|TEXTAREA', 'as it was');
      await page.key('Enter', { ctrl: true });
      // Edit, more words, Delete: Ctrl+Z brings the note back with them
      await page.key(']'); await page.key('Enter'); await page.key('End'); await page.type(' More.');
      await page.click('js:[...document.querySelectorAll(".ref-card button")].find((b) => b.textContent === "Delete")');
      eq(await page.eval('REF.review().notes.length'), 0, 'deleted');
      await page.key('z', { ctrl: true });
      eq(await page.eval('REF.review().notes.map((n) => n.text).join()'), 'Why three m o? More.', 'back, with the words');
    },

    async 'referee: a note written after another paper was opened in the program is saved with its PDF'(env, page) {
      const pdf = makePdf([P1, P2, P3], LINKS), other = path.join(env.dir, 'b.pdf');
      await open(env, page, 'a.pdf', pdf);
      fs.writeFileSync(other, makePdf([P2, P3]));
      await page.eval(`(async () => { const how = (b) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify(b) });
        const d = await (await fetch('/api/referee/open', how({ path: ${JSON.stringify(other)} }))).json(); await fetch('/api/open-project', how(d)); })()`);
      await mark(page, 'three games', 'three games', '1', 'Still kept?');
      await saved(page);
      eq(kept(env, pdf).notes.map((n) => n.text).join(), 'Still kept?', 'in the review of the first PDF');
    },

    async 'referee: the header, Alt+X, r, o, the buttons of the bar and the outline do what a review needs'(env, page) {
      await open(env, page, 'a.pdf', makePdf([P1, P2, P3], LINKS));
      eq(await page.eval(`['#views', '#structbtn', '#sourcebtn', '#reviewbtn'].filter((s) => $(s).getClientRects().length).join()`), '', 'none of the paper’s buttons');
      await page.key('x', { alt: true });
      await page.waitFor(`!$('#palette').hidden`);
      await page.type('bold');
      await sleep(150);
      eq(await page.eval(`/Bold/.test($('#palette').textContent)`), false, 'no command of a paper');
      await page.key('a', { ctrl: true }); await page.type('outline'); await sleep(150);
      await page.key('Enter');
      await page.waitFor(`!$('#ref-outline').hidden`);
      await page.key('o');
      eq(await page.eval(`$('#ref-outline').hidden`), true, 'o closes it, from inside it');
      await page.click('#refbtn-ref-notes');
      await page.key('ArrowDown');
      eq(await page.eval('REF.cursorWord() !== ""'), true, 'the arrows after a click on the bar');
      await page.key('r');
      await page.type('x');
      await page.key('Escape'); await page.key('r');
      eq(await page.eval(`String(PANELS.shown)`), 'null', 'Esc, then r closes the review');
    },
  });

  tests['referee: the outline marks the heading in sight, and the signs of notes on lines close together do not lie on each other (900 wide)'] = async (env, page) => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    await open(env, page, 'a.pdf', makePdf([P1, P2], { outline: [['Introduction', 0, 70], ['Further down', 0, 700]] }));
    await page.key('o');
    eq(await page.eval(`document.querySelector('#ref-outline [aria-current]').textContent`), 'Introduction1', 'the heading in sight');
    await page.key('o');
    await mark(page, 'We study', 'We study', '1', 'One?');
    await mark(page, 'forgery gives', 'forgery gives', '1', 'Two?');
    await mark(page, 'Every adversary', 'Every adversary', '1', 'Three?');
    eq(await page.eval(`(() => { const r = [...document.querySelectorAll('.ref-badge')].map((b) => b.getBoundingClientRect()).sort((a, b) => a.top - b.top); return r.length + ' ' + r.filter((x, i) => i && x.top < r[i - 1].bottom - 0.5).length; })()`), '3 0', 'three signs, none on another');
  };

  for (const [w, h, theme] of [[1400, 900, 'light'], [900, 700, 'dark'], [700, 450, 'light']]) {
    tests[`referee: layout: nothing covers or cuts off a control of the reader, its panels or the menu (${w} by ${h})`] = async (env, page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await open(env, page, 'a.pdf', makePdf([P1, P2, P3], LINKS));
      await page.eval(`setTheme('${theme}')`);
      await mark(page, 'three games', 'three games', '1', 'Why three games, and not two, when the first changes nothing?');
      await mark(page, 'Our bound', 'is tight', '5', 'Good.');
      const bad = [], look = async (root, what) => { for (const x of await page.eval(`${PROBE}(${JSON.stringify(root)})`)) bad.push(`${what}: ${x}`); };
      for (const side of [false, true]) {
        await page.eval(`if ($('#ref-outline').hidden === ${side}) $('#ref-outbtn').click()`);
        for (const id of [null, 'ref-notes', 'ref-review', 'chat']) {
          await page.eval(id ? `openPanel('${id}')` : 'closePanel()');
          await sleep(200);
          const with_ = `${id || 'no panel'}${side ? ' and the outline' : ''}`;
          if (id) await look('#panel', with_);
          await look('#bar', 'header, ' + with_); await look('#ref-bar', 'bar, ' + with_);
          if (side) await look('#ref-outline', 'outline, ' + with_);
          await page.eval(`openPopover($('#mainmenu'))`);
          await look('#mainmenu', 'menu, ' + with_);
          await page.eval('closePopovers()');
          eq(await page.eval(`[...document.querySelectorAll('#panel .panel-tab .panel-name')].filter((t) => t.getClientRects().length).map((t) => t.textContent).join()`), id && id !== 'chat' ? 'Notes,Review' : '', 'only the tabs that mean something here');
          eq(await page.eval(`[...PANELS.all.values()].filter((p) => !p.tab.hidden).map((p) => p.id).sort().join()`), 'chat,ref-notes,ref-review', 'only the panels that mean something here');
        }
      }
      eq(bad.join('\n'), '', 'controls that cannot be seen');
    };
  }
  if (!POPPLER) { console.log('note: no poppler (pdftotext, pdftoppm): the tests of the PDF reader are left out'); return {}; }
  return tests;
};
