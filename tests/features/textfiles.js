// The files of a paper as they lie on disk: their encoding, links, and a file
// that another program emptied.
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, sleep }) => ({
  async 'files: a Latin-1 section shows its accents and keeps every byte at a save'(env, page) {
    const p = path.join(env.paper, 'sections/body.tex'), latin = (t) => Buffer.from(t, 'latin1');
    const was = fs.readFileSync(p, 'latin1').replace('Detail text', "M\u00fcller's sch\u00f6ne Stra\u00dfe. Detail text");
    fs.writeFileSync(p, latin(was));
    await page.waitFor(`$('#doc').innerText.includes("M\u00fcller's sch\u00f6ne Stra\u00dfe")`, 10000, 'the accents');
    await page.select('Detail text', 'end'); await page.typeKeys(' more'); await page.save();
    eq(fs.readFileSync(p).equals(latin(was.replace('Detail text', 'Detail text more'))), true, 'only the word is new');
    // a letter Latin-1 does not have
    await page.select('text more', 'end'); await page.send('Input.insertText', { text: ' Erd\u0151s' });
    await page.key('s', { ctrl: true });
    await page.waitFor(`/Latin-1, which has no/.test($('#banner').innerText)`, 8000, 'it says why');
    eq(fs.readFileSync(p).equals(latin(was.replace('Detail text', 'Detail text more'))), true, 'and nothing is written');
  },
  async 'files: a section that is a link stays one, and the file it names is saved'(env, page) {
    const p = path.join(env.paper, 'sections/body.tex'), real = path.join(path.dirname(env.paper), 'shared-' + path.basename(env.paper) + '.tex');
    fs.renameSync(p, real); fs.symlinkSync(real, p);
    await page.select('Detail text', 'end'); await page.typeKeys(' more'); await page.save();
    eq(fs.lstatSync(p).isSymbolicLink(), true, 'a link');
    has(fs.readFileSync(real, 'utf8'), 'Detail text more', 'the file it names');
    fs.unlinkSync(real);
  },
  async 'files: another program empties the main file, or cuts it off: the page keeps its text and asks'(env, page) {
    const was = env.read('main.tex');
    for (const bad of ['', was.slice(0, was.indexOf('Other papers'))]) {
      await page.eval(`lastTyping = 0; RESUME.lastInput = 0; 1`);
      env.write('main.tex', bad);
      await page.waitFor(`!$('#banner').hidden && !!$('#banner button')`, 12000, 'the question');
      has(await page.eval(`$('#doc').innerText`), 'Other papers exist', 'the text is still there');
      await sleep(2500);
      has(await page.eval(`$('#doc').innerText`), 'Other papers exist', 'and stays');
      eq(env.read('main.tex'), bad, 'nothing is written by itself');
      has(await page.eval(`$('#banner').innerText`), bad ? 'cut off by another program' : 'emptied by another program', 'it says what happened');
      if (process.env.SHOT) for (const w of [1400, 700]) { await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 400, deviceScaleFactor: 1, mobile: false }); await sleep(300); fs.writeFileSync(process.env.SHOT + w + '.png', Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
      await page.eval(`[...document.querySelectorAll('#banner button')].find((b) => b.textContent === 'Write it back').click()`);
      for (let i = 0; i < 40 && env.read('main.tex') !== was; i++) await sleep(200);
      eq(env.read('main.tex'), was, 'Keep mine writes the whole text back');
      await page.waitFor(`$('#banner').hidden`, 6000, 'settled');
      await sleep(2500);
    }
    env.write('main.tex', '');
    await page.waitFor(`!$('#banner').hidden`, 12000, 'the question');
    await page.eval(`[...document.querySelectorAll('#banner button')].find((b) => b.textContent === 'Take the empty file').click()`);
    await page.waitFor(`!$('#doc').innerText.includes('Other papers exist')`, 8000, 'the empty file is taken');
    eq(env.read('main.tex'), '', 'and nothing is written');
  },
  async 'files: one file refused beside one that is saved: it says so, with every letter that is lacking'(env, page) {
    const p = path.join(env.paper, 'sections/body.tex');
    fs.writeFileSync(p, Buffer.from(fs.readFileSync(p, 'latin1').replace('Detail text', 'sch\u00f6ne Detail text'), 'latin1'));
    await page.waitFor(`$('#doc').innerText.includes('sch\u00f6ne')`, 10000, 'the accents');
    await page.select('Detail text', 'end'); await page.send('Input.insertText', { text: ' \u0151 \u0171' });
    await page.select('Other papers', 'end'); await page.typeKeys(' indeed');
    await page.key('s', { ctrl: true });
    for (let i = 0; i < 40 && !env.read('main.tex').includes('Other papers indeed'); i++) await sleep(200);
    await sleep(1200);
    has(await page.eval(`$('#banner').hidden ? '' : $('#banner').innerText`), 'has no \u201c\u0151\u201d, \u201c\u0171\u201d', 'the reason stays');
  },
  async 'files: the text of an emptied main file is offered again after a reload'(env, page) {
    const was = env.read('main.tex');
    env.write('main.tex', '');
    await page.waitFor(`/emptied by another/.test($('#banner').innerText)`, 12000, 'the question');
    await page.eval(`writeDraft()`); await page.send('Page.reload'); await sleep(1500);
    await page.waitFor(`typeof FILES !== 'undefined' && /empty on disk/.test($('#banner').innerText)`, 15000, 'offered');
    await page.eval(`[...document.querySelectorAll('#banner button')].find((b) => b.textContent === 'Put back').click()`);
    await page.waitFor(`$('#doc').innerText.includes('Other papers exist')`, 8000, 'on the page');
    await page.key('s', { ctrl: true });
    for (let i = 0; i < 40 && env.read('main.tex') !== was; i++) await sleep(200);
    eq(env.read('main.tex'), was, 'and on disk');
  },
  async 'files: a file that is empty for a moment only leaves no question behind'(env, page) {
    const was = env.read('main.tex');
    env.write('main.tex', '');
    await page.waitFor(`/emptied by another/.test($('#banner').innerText)`, 12000, 'the question');
    env.write('main.tex', was.replace('Other papers', 'Many other papers'));
    await page.waitFor(`$('#banner').hidden && $('#doc').innerText.includes('Many other papers')`, 12000, 'gone, with what a co-author wrote');
    eq(await page.eval(`editedFiles().length`), 0, 'nothing to save');
  },
  async 'files: a linked section renamed into another folder, and one whose target is gone'(env, page) {
    const p = path.join(env.paper, 'sections/body.tex');
    fs.mkdirSync(path.join(env.paper, 'own')); fs.renameSync(p, path.join(env.paper, 'own/r.tex')); fs.symlinkSync('../own/r.tex', p);
    const r = await page.eval(`fetch('/api/file/rename', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ from: 'sections/body.tex', to: 'part.tex' }) }).then((x) => x.json())`);
    eq(r.name, 'part.tex', 'renamed'); has(env.read('part.tex'), 'Detail text', 'still leads to the text');
    await page.waitFor(`FILES['part.tex'] && $('#doc').innerText.includes('Detail text')`, 12000, 'on the page');
    await page.select('Detail text', 'end'); await page.typeKeys(' more');
    fs.unlinkSync(path.join(env.paper, 'own/r.tex'));
    await page.key('s', { ctrl: true });
    await page.waitFor(`[...document.querySelectorAll('#banner button')].some((b) => b.textContent === 'Write it again')`, 10000, 'asked');
    await page.eval(`[...document.querySelectorAll('#banner button')].find((b) => b.textContent === 'Write it again').click()`);
    for (let i = 0; i < 40 && !fs.existsSync(path.join(env.paper, 'part.tex')); i++) await sleep(200);
    has(env.read('part.tex'), 'Detail text more', 'written as a file');
  },
  async 'files: a section that is a link out of the folder is renamed as a link'(env, page) {
    const p = path.join(env.paper, 'sections/body.tex'), real = path.join(path.dirname(env.paper), 'shared-' + path.basename(env.paper) + '.tex');
    fs.renameSync(p, real); fs.symlinkSync(real, p);
    const was = fs.readFileSync(real);
    await page.eval(`renameFile('sections/body.tex', 'sections/part.tex')`);
    await page.waitFor(`FILES['sections/part.tex'] && $('#doc').innerText.includes('Detail text')`, 12000, 'on the page');
    eq(fs.readlinkSync(path.join(env.paper, 'sections/part.tex')), real, 'the link has the new name');
    eq(fs.existsSync(p), false, 'and not the old one');
    eq(fs.readFileSync(real).equals(was), true, 'the file it names is as it was');
    has(env.read('main.tex'), '\\input{sections/part}', 'read under the new name');
    const r = await page.eval(`fetch('/api/file/rename', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ from: 'sections/part.tex', to: '../out.tex' }) }).then((r) => r.status)`);
    eq(r, 400, 'never out of the folder');
    fs.unlinkSync(real);
  },
  async 'files: a hard link stays one at a save'(env, page) {
    const p = path.join(env.paper, 'sections/body.tex'), other = path.join(path.dirname(env.paper), 'hard-' + path.basename(env.paper) + '.tex');
    fs.linkSync(p, other);
    await page.select('Detail text', 'end'); await page.typeKeys(' more'); await page.save();
    has(fs.readFileSync(other, 'utf8'), 'Detail text more', 'the other name has the new text');
    eq(fs.statSync(p).ino, fs.statSync(other).ino, 'one file');
    fs.unlinkSync(other);
  },
  async 'files: the encoding named in the preamble changes, with an edit in a section that has accents'(env, page) {
    const p = path.join(env.paper, 'sections/body.tex'), l2 = (t) => Buffer.from(t.replace(/\u0151/g, '\u00f5'), 'latin1');
    const main = env.read('main.tex'), begin = main.indexOf('\\begin{document}');
    const named = (enc) => main.slice(0, begin) + '\\usepackage[' + enc + ']{inputenc}\n' + main.slice(begin);
    const body = fs.readFileSync(p, 'utf8').replace('Detail text', 'Erd\u0151s wrote. Detail text');
    fs.writeFileSync(p, l2(body)); env.write('main.tex', named('latin2'));
    await page.waitFor(`$('#doc').innerText.includes('Erd\u0151s wrote')`, 12000, 'the accents');
    const change = (a, b) => page.eval(`(async () => { await toggleSource(true); await openSourceFile('main.tex'); const ta = $('#srcta'), at = ta.value.indexOf('[${a}]'); ta.focus(); ta.setSelectionRange(at + 1, at + 1 + ${a.length}); document.execCommand('insertText', false, '${b}'); await toggleSource(false); })()`);
    const quiet = async (what) => { await sleep(5000); eq(await page.eval(`$('#banner').hidden || !/on disk/.test($('#banner').textContent)`), true, what + ': no word of a change on disk'); };
    await page.select('Detail text', 'end'); await page.typeKeys(' more');
    await change('latin2', 'utf8');
    await page.save(); await quiet('utf8');
    eq(fs.readFileSync(p).equals(l2(body.replace('Detail text', 'Detail text more'))), true, 'only the word is new');
    has(await page.eval(`$('#doc').innerText`), 'Erd\u0151s wrote', 'the page shows the same letters');
    await page.eval(`window.before = true`); await page.send('Page.reload');
    await page.waitFor(`!window.before && typeof ORDER !== 'undefined' && $('#doc').innerText.includes('Detail text more')`, 15000, 'read again');
    has(await page.eval(`$('#doc').innerText`), 'Erd\u0151s wrote', 'also after a reload');
    // another encoding is named: LaTeX prints other letters for the same bytes, and so does the page
    await page.select('Detail text more', 'end'); await page.typeKeys(' now');
    await change('utf8', 'latin1');
    await page.save(); await quiet('latin1');
    eq(fs.readFileSync(p).equals(l2(body.replace('Detail text', 'Detail text more now'))), true, 'the bytes stay');
    await page.waitFor(`$('#doc').innerText.includes('Erd\u00f5s wrote')`, 8000, 'as LaTeX reads it');
    // back, saved from the LaTeX view first, with an edit in the section still open
    await page.select('text more now', 'end'); await page.typeKeys(' again');
    env.write('main.tex', named('latin2'));
    await quiet('changed outside');
    await page.save();
    eq(fs.readFileSync(p).equals(l2(body.replace('Detail text', 'Detail text more now again'))), true, 'the bytes stay again');
    await page.waitFor(`$('#doc').innerText.includes('Erd\u0151s wrote')`, 8000, 'right again');
  },
});
