// Editing beside \iffull, \else and \fi: they are hidden or small marks on the
// page, and one that goes without its partner stops the build.
'use strict';
module.exports = ({ eq, sleep, MAIN }) => {
  const PRE = '\\newif\\iffull\\fulltrue\n\\begin{document}';
  // a sentence, the switch on lines of its own in the same paragraph, as authors write it
  const TEXT = 'First stays here.\nSecond goes away.\n\\iffull\nThird is only in the full version.\n\\else\nFourth is only in the short one.\n\\fi\nFifth ends it.';
  const count = (s) => [/\\iffull(?![A-Za-z])/g, /\\else(?![A-Za-z])/g, /\\fi(?![A-Za-z])/g].map((t) => (s.replace(/\\newif\\iffull/, '').match(t) || []).length).join();
  const open = async (env, page) => {
    env.write('main.tex', MAIN.replace('\\begin{document}', () => PRE).replace('A second paragraph about encryption schemes.', () => TEXT));
    await page.waitFor(`document.querySelector('#doc').innerText.includes('Fifth ends it')`, 8000, 'the paragraph');
    await sleep(200);
  };
  const source = (page) => page.eval(`(commit(false), FILES['main.tex'].text)`);
  const whole = async (page, what) => {
    const s = await source(page);
    eq(count(s), '1,1,1', what + ': the switch is whole in\n' + s.slice(s.indexOf('First'), s.indexOf('\\input')));
    return s;
  };
  const tests = {};
  // each place beside a mark, with each key, more often than there is to delete there
  for (const [key, side] of [['Backspace', 'start'], ['Delete', 'end']]) {
    for (const [w, times] of [['Second goes away.', 6], ['Third is only in the full version.', 6], ['Fourth is only in the short one.', 6], ['Fifth ends it.', 6]]) {
      tests[`conditionals: ${key} at the ${side} of "${w}" never takes \\iffull, \\else or \\fi alone`] = async (env, page) => {
        await open(env, page);
        await page.select(w, side);
        for (let i = 0; i < times; i++) await page.key(key);
        await whole(page, `${key} ${times} times`);
      };
    }
  }
  for (const [key, side, w] of [['Backspace', 'start', 'Third is only in the full version.'], ['Backspace', 'start', 'Fifth ends it.'], ['Delete', 'end', 'Second goes away.'], ['Delete', 'end', 'Third is only in the full version.']]) {
    tests[`conditionals: Ctrl+${key} at the ${side} of "${w}" leaves the marks`] = async (env, page) => {
      await open(env, page);
      await page.select(w, side);
      for (let i = 0; i < 3; i++) await page.key(key, { ctrl: true });
      await whole(page, `Ctrl+${key}`);
    };
  }
  for (const more of [0, 1, 3, 5]) {
    tests[`conditionals: the sentence before \\iffull deleted, then Backspace ${more} more times`] = async (env, page) => {
      await open(env, page);
      await page.select('Second goes away.');
      await page.key('Backspace');
      for (let i = 0; i < more; i++) await page.key('Backspace');
      await page.key('ArrowRight');
      await page.key('Backspace');
      await whole(page, `${more} more`);
      await page.key('s', { ctrl: true });
      await sleep(700);
      eq(count(env.read('main.tex')), '1,1,1', 'the file on disk');
      eq(env.read('main.tex').includes('Third is only'), true, 'the text after \\iffull');
    };
  }
  tests['conditionals: a selection over one mark keeps it, over a whole pair takes it'] = async (env, page) => {
    await open(env, page);
    await page.eval(`(() => { const ed = [...document.querySelectorAll('#doc [contenteditable=true]')].find((x) => x.innerText.includes('Fifth ends')); ed.focus();
      const at = (t) => { const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes(t)) return [n, n.data.indexOf(t)]; };
      const r = document.createRange(); r.setStart(...at('goes away')); r.setEnd(...at('only in the full')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
    await page.key('Backspace');
    await whole(page, 'a selection over \\iffull');
  };
  tests['conditionals: the check behind every edit sees a lost \\else or \\fi, and not one that is typed'] = async (env, page) => {
    const b = (x, y) => page.eval(`(brokenBalance(${JSON.stringify(x)}, ${JSON.stringify(y)}) || { tokens: [] }).tokens.join()`);
    eq(await b('\\iffull\na\n\\else\nb\n\\fi', 'a\n\\else\nb\n\\fi'), '\\iffull');
    eq(await b('\\iffull\na\n\\fi', '\\iffulla\n\\fi'), '\\iffull', 'glued to the word after it');
    eq(await b('\\iffull\na\n\\else\nb\n\\fi', '\\iffull\na\nb\n\\fi'), '', 'an \\else alone may go');
    eq(await b('x \\iffull\na\n\\fi y', 'x y'), '', 'a whole pair may go');
    eq(await b('a\n\\fi', 'a'), '\\fi', 'the end of a pair begun in another block');
    eq(await b('a', 'a \\iffull'), '', 'typed');
  };
  return tests;
};
