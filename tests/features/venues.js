// Tests of static/features/venues.js and of the venues iacrj, sn-jnl and
// USENIX in the page: the paper dialog, New paper, the authors.
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, hasNot, sleep, untouched }) => {
  const target = async (page, value) => {
    await page.eval(`(() => { const s = document.querySelector('#md-body .target'); s.focus(); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change')); })()`);
    await page.waitFor(`!!(document.querySelector('#md-body .venuenote') || {}).dataset && document.querySelector('#md-body .venuenote').dataset.venue === '${value}' && !!document.querySelector('#md-body .venuenote').textContent`, 5000, 'the note of ' + value);
    return page.eval(`document.querySelector('#md-body .venuenote').textContent`);
  };
  // a style of the same name: the real one has no licence and is not in the repository
  const STY = '\\RequirePackage{xcolor}\\RequirePackage{url}\\RequirePackage{hyperref}\n';
  const front = (cls, title) => `${cls}\n\\usepackage{amsmath}\n\\begin{document}\n${title}\n\\maketitle\n\n\\section{One}\n\nThe quick brown fox jumps over the lazy dog.\n\n\\end{document}\n`;
  // the first click may meet the page before it has settled
  const edit = async (page, sel, typed) => {
    for (let i = 0; i < 5 && !(await page.eval(`!!document.querySelector('.authoredit')`)); i++) { await page.click(sel); await sleep(100); }
    await page.waitFor(`!!document.querySelector('.authoredit')`, 1000, 'the field');
    await page.key('a', { ctrl: true });
    if (typed) await page.type(typed); else await page.key('Delete');
    await page.key('Enter');
  };
  const names = (page) => page.eval(`[...document.querySelectorAll('.docauthors .name')].map((n) => n.textContent).join()`);
  const nth = (kind, k) => `js:document.querySelectorAll('.docauthors .${kind}')[${k}]`;

  return {
    async 'venues: the dialog says what each needs, and a style that is missing stops the conversion before it writes'(env, page) {
      await page.key('p', { ctrl: true, alt: true });
      await page.waitFor(`!!document.querySelector('#md-body .target')`, 8000, 'the paper dialog');
      has(await target(page, 'iacrj'), 'journal=cic, tosc or tches', 'the note of iacrj');
      has(await page.eval(`document.querySelector('#md-body .missingbox').textContent`), 'license', 'what is missing comes from the server');
      const note = await target(page, 'usenix');
      if (/is not installed/.test(note)) {
        eq(await page.eval(`document.querySelector('#md-body .venuenote a').protocol`), 'https:', 'a link to the template');
        await page.click(`js:[...document.querySelectorAll('#md-body .convert button')].find((b) => /Convert/.test(b.textContent))`);
        await page.waitFor(`[...document.querySelectorAll('#md-body .convert div')].some((d) => /^usenix.sty is not installed/.test(d.textContent))`, 8000, 'the reason');
        eq(fs.existsSync(path.join(env.paper, 'converted')), false, 'nothing written');
      }
      fs.writeFileSync(path.join(env.paper, 'usenix.sty'), STY);
      await target(page, 'springer');
      hasNot(await target(page, 'usenix'), 'not installed', 'found in the folder of the paper');
      untouched(env, 'main.tex', 'sections/body.tex');
    },

    async 'venues: New paper for USENIX has its two appendices and says where the style is'(env, page) {
      const parent = path.join(env.dir, 'papers-venues');
      fs.mkdirSync(parent);
      await page.eval('openNewPaper()');
      await page.waitFor(`!$('#newbox').hidden && $('#new-venue').options.length > 3`, 4000, 'the dialog');
      await page.eval(`(() => { const s = $('#new-venue'); s.value = 'usenix'; s.dispatchEvent(new Event('change', { bubbles: true })); $('#new-parent').value = ${JSON.stringify(parent)}; $('#new-anon').checked = true; document.querySelector('input[name=new-cb][value=none]').checked = true; $('#new-name').focus(); })()`);
      await page.waitFor(`/Ethical Considerations/.test((document.querySelector('#newbox .venuenote') || {}).textContent)`, 5000, 'the note');
      await page.type('sec');
      await page.key('Enter');
      const file = path.join(parent, 'sec', 'main.tex');
      await page.waitFor(`$('#newbox').hidden`, 15000, 'made');
      const text = fs.readFileSync(file, 'utf8');
      for (const x of ['\\documentclass[letterpaper,twocolumn,10pt]{article}\n\\usepackage{usenix}', '\\section*{Ethical Considerations}', '\\section*{Open Science}', '\\bibliographystyle{plainurl}']) has(text, x, 'main.tex');
    },

    async 'venues: authors of a Springer Nature paper are edited, added and removed'(env, page) {
      const text = front('\\documentclass[pdflatex,sn-mathphys-num]{sn-jnl}', '\\title{T}\n\\author*[1]{\\fnm{Ann} \\sur{One}}\\email{ann@a.org}\n\\author[2]{\\fnm{Bo} \\sur{Two}}\n\\affil[1]{\\orgname{Uni A}, \\orgaddress{\\city{Town}, \\country{Land}}}\n\\affil[2]{\\orgname{Uni B}}\n\\abstract{We test.}');
      env.write('main.tex', text);
      await page.waitFor(`document.querySelectorAll('.docauthors .name').length === 2`, 8000, 'the authors');
      eq(await names(page), 'Ann One,Bo Two', 'the names');
      await edit(page, nth('affil', 0), 'Uni Z');
      await edit(page, '.docauthors .email', 'one@a.org');
      await page.save();
      const want = text.replace('Uni A', 'Uni Z').replace('ann@a.org', 'one@a.org');
      eq(env.read('main.tex'), want, 'only the pieces edited');
      await edit(page, '.docauthors .addauthor', 'Cy New, Uni N, cy@n.org');
      eq(await names(page), 'Ann One,Bo Two,Cy New', 'three authors');
      await page.save();
      eq(env.read('main.tex'), want.replace('\\sur{Two}}\n', '\\sur{Two}}\n\\author[3]{\\fnm{Cy} \\sur{New}}\\email{cy@n.org}\n').replace('{\\orgname{Uni B}}\n', '{\\orgname{Uni B}}\n\\affil[3]{\\orgname{Uni N}}\n'), 'the new author in the LaTeX');
      await edit(page, nth('name', 2), '');
      await page.save();
      eq(env.read('main.tex'), want, 'taken out with their affiliation');
      await page.key('z', { ctrl: true });
      eq(await names(page), 'Ann One,Bo Two,Cy New', 'Undo');
    },

    async 'venues: authors of an iacrj paper, with a department and a city'(env, page) {
      const text = front('\\documentclass[journal=cic,version=preprint]{iacrj}', '\\title{T}\n\\addauthor[inst = {1}, email = {ann@a.org}]{Ann One}\n\\addaffiliation[department = {Maths}, city = {Town}, country = {Land}]{Uni A}');
      env.write('main.tex', text);
      await page.waitFor(`document.querySelectorAll('.docauthors .affil').length === 1`, 8000, 'the affiliation');
      eq(await page.eval(`document.querySelector('.docauthors .affil').textContent`), 'Maths, Uni A, Town, Land', 'whole');
      await edit(page, nth('affil', 0), 'Uni Z');
      eq(await page.eval(`document.querySelector('.docauthors .affil').textContent`), 'Maths, Uni Z, Town, Land', 'the name changes, the rest stays');
      await edit(page, '.docauthors .addauthor', 'Bo Two, Uni B');
      await page.save();
      eq(env.read('main.tex'), text.replace('{Ann One}\n', '{Ann One}\n\\addauthor[inst = {2}]{Bo Two}\n').replace('{Uni A}\n', '{Uni Z}\n\\addaffiliation[]{Uni B}\n'), 'in the file');
    },

    async 'venues: authors of a USENIX paper keep their roman names'(env, page) {
      fs.writeFileSync(path.join(env.paper, 'usenix.sty'), STY);
      const text = front('\\documentclass[letterpaper,twocolumn,10pt]{article}\n\\usepackage{usenix}', '\\title{T}\n\\author{\n{\\rm Ann One}\\\\\nUni A\n\\and\n{\\rm Bo Two}\\\\\nUni B\n}');
      env.write('main.tex', text);
      await page.waitFor(`document.querySelectorAll('.docauthors .name').length === 2`, 8000, 'the authors');
      eq(await names(page), 'Ann One,Bo Two', 'without \\rm');
      await edit(page, nth('name', 0), 'Ann Won');
      await edit(page, '.docauthors .addauthor', 'Cy New, Uni N');
      await page.save();
      eq(env.read('main.tex'), text.replace('Ann One', 'Ann Won').replace('Uni B\n', 'Uni B \\and {\\rm Cy New} \\\\ Uni N\n'), 'in the file');
    },
  };
};
