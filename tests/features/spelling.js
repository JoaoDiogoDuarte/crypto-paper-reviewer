// Tests of static/features/spelling.js: the red lines under misspelled words.
'use strict';
module.exports = ({ eq, untouched }) => {
  const marked = `[...(CSS.highlights.get('misspelled') || [])].map(String).join()`;
  return {
    async 'spelling: words of the trade and names of the bibliography have no red line, a misspelled word has; the file stays'(env, page) {
      if (require('child_process').spawnSync('which', ['hunspell']).status !== 0) return;
      env.write('refs.bib', env.read('refs.bib') + '\n@misc{x,\n  author = {G{\\"u}nzelbrot, Ann and S{\\o}rvik, Bo and Mali{\\v{c}}ek, C.},\n  title = {None}\n}\n');
      await page.select('encryption schemes', 'end');
      await page.type(' with ciphertexts, reducibility, Diffie, Okamoto, Goldwasser, Günzelbrot, Sørvik, Maliček, INDCCA and wrods too');
      await page.waitFor(`${marked} === 'wrods'`, 6000, 'only the misspelled word');
      eq(await page.eval(`document.documentElement.classList.contains('own-spelling')`), true, "the browser's own lines are off");
      // put into the paper's dictionary: its line goes
      await page.select('wrods', 'end');
      await page.key(',', { ctrl: true });
      await page.waitFor(`!$('#palette').hidden && PAL.items.length > 0`, 5000, 'the list');
      await page.eval(`PAL.active = PAL.items.length - 1`);
      await page.key('Enter');
      await page.waitFor(`${marked} === ''`, 5000, 'no line any more');
      untouched(env, 'main.tex');
    },
  };
};
