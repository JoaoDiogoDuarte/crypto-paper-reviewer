// Tests of the house rules (static/latex.js tidyEdits, app.js tidyPlan,
// static/features/houserules.js).  Real keys, and the files on disk.
'use strict';
module.exports = ({ sleep, eq, has, hasNot }) => {
  const TEXT = 'As shown by \\cite{GM84}, it is secure. This was open.  It is closed.';
  const PAPER = ['\\documentclass{article}', '\\begin{document}', '\\section{Intro}\\label{sec:x}', '', TEXT, '',
    'Another paragraph.', '', 'A third one.', '', '\\bibliography{refs}', '\\end{document}', ''].join('\n');
  const with_ = (text) => PAPER.replace(TEXT, () => text);
  async function open(env, page, rules) {
    env.write('main.tex', PAPER);

    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('Another paragraph')`, 8000, 'the paper');
    if (rules) await page.eval(`(() => { DOC.config.house_rules = { ...DOC.config.house_rules, ...${JSON.stringify(rules)} }; })()`);
  }
  async function change(page, from, to) { await page.select(from); await page.type(to); await sleep(120); }
  const said = (page) => page.dialogs.splice(0).length;

  const tests = {};
  // Whatever draws the page again between an edit and Save must not apply the rules
  const REDRAWS = {
    'two columns': async (env, page) => { await page.key('w', { ctrl: true, alt: true }); await sleep(500); },
    'the diff on and off': async (env, page) => { await page.key('v', { ctrl: true, alt: true }); await page.waitFor('DIFF_SHOWN'); await page.key('v', { ctrl: true, alt: true }); await page.waitFor('!DIFF.on && !DIFF_SHOWN'); await sleep(200); },
    'another edit undone': async (env, page) => { await sleep(1200); await change(page, 'Another', 'Second'); await sleep(1200); await page.key('z', { ctrl: true }); await sleep(400); has(await page.eval(`$('#doc').textContent`), 'Another', 'undone'); },
    'a paragraph moved and put back': async (env, page) => { await page.select('Another', 'start'); await page.key('ArrowDown', { alt: true, shift: true }); await sleep(400); await page.key('ArrowUp', { alt: true, shift: true }); await sleep(400); },
    'a reload that brings the edits back': async (env, page) => {
      await page.eval('writeDraft()');
      await page.send('Page.navigate', { url: `http://127.0.0.1:${env.port}/` });
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && /(is|are) back/.test($('#banner').textContent)`, 15000, 'the edits back');
      page.dialogs.length = 0;
    },
    'a build that finishes': async (env, page) => {
      await page.eval(`window.__drawn = 0; document.addEventListener('paper-drawn', () => { __drawn++; }); requestBuild(false)`);
      await page.waitFor('__drawn > 0', 20000, 'the page drawn after the build');
    },
    'an edit in the LaTeX view': async (env, page) => {
      await page.key('e', { ctrl: true, alt: true });
      await page.waitFor(`SRC.on && SRC.name === 'main.tex'`);
      hasNot(await page.eval(`$('#srcta').value`), 'shown in~', 'the source');
      await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf('A third'); t.focus(); t.setSelectionRange(i, i + 7); })()`);
      await page.type('One third');
      await sleep(600);
    },
  };
  for (const [what, redraw] of Object.entries(REDRAWS)) {
    tests[`house rules: not applied by ${what}; Save asks, No keeps the text as typed`] = async (env, page) => {
      await open(env, page);
      await change(page, 'shown by', 'shown in');
      await redraw(env, page);
      hasNot(await page.eval(`(commit(), FILES['main.tex'].text)`), 'shown in~', 'the text before saving');
      eq(env.read('main.tex'), PAPER, 'nothing written yet');
      page.dialogAnswer = false;
      await page.save();
      eq(said(page), 1, 'one question');
      eq(env.read('main.tex').replace('One third', 'A third'), with_(TEXT.replace('shown by', 'shown in')), 'as typed');
    };
  }

  tests['house rules: a tie accepted before stays after No, and Ctrl+Z takes the tidying back first'] = async (env, page) => {
    await open(env, page);
    await change(page, 'shown by', 'shown in');
    await page.save();
    const tied = TEXT.replace('shown by \\', 'shown in~\\');
    eq(env.read('main.tex'), with_(tied), 'tidied');
    page.dialogAnswer = false;
    said(page);
    await change(page, 'closed', 'quite  settled');
    await page.save();
    eq(said(page), 1, 'only the new place is asked about');
    eq(env.read('main.tex'), with_(tied.replace('closed', 'quite  settled')), 'the first tie is there');
    await page.key('z', { ctrl: true }); await sleep(400);
    await page.key('z', { ctrl: true }); await sleep(400);
    await page.save();
    eq(env.read('main.tex'), with_(TEXT.replace('shown by', 'shown in')), 'the tidying undone');
    await page.key('z', { ctrl: true }); await sleep(400);
    await page.save();
    eq(env.read('main.tex'), PAPER, 'the edit undone');
    eq(said(page), 0, 'an undo is not asked about');
  };

  tests['house rules: lines written in the LaTeX view stay, also when saved from the paper'] = async (env, page) => {
    await open(env, page);
    await page.key('e', { ctrl: true, alt: true });
    await page.waitFor(`SRC.on && SRC.name === 'main.tex'`);
    await page.eval(`(() => { const t = $('#srcta'), i = t.value.indexOf('A third'); t.focus(); t.setSelectionRange(i, i + 7); })()`);
    await page.type('By  hand in \\cite{GM84}');
    await sleep(500);
    await page.key('e', { ctrl: true, alt: true });
    await page.waitFor('!SRC.on');
    await page.save();
    eq(said(page), 0, 'no question');
    eq(env.read('main.tex'), PAPER.replace('A third', 'By  hand in \\cite{GM84}'), 'as written');
  };

  tests['house rules: \\verb and the alignment of a formula stay'] = async (env, page) => {
    await open(env, page);
    await page.select('Another paragraph', 'end');
    await page.paste(' with \\verb|a  b| and\n\\begin{align*}\n  x   &= y\n\\end{align*}\nso');
    await sleep(300);
    await page.save();
    eq(said(page), 0, 'nothing to ask');
    has(env.read('main.tex'), 'with \\verb|a  b| and\n\\begin{align*}\n  x   &= y\n\\end{align*}\nso.', 'as pasted');
  };

  tests['house rules: a suggestion takes its edit out of the paper'] = async (env, page) => {
    await open(env, page);
    await page.key('S', { ctrl: true, alt: true, shift: true });
    await page.waitFor(`document.body.classList.contains('co-suggesting')`);
    await change(page, 'shown by', 'shown in');
    await page.save();
    await page.waitFor(`editedFiles().length === 0`, 4000, 'no edit left in the paper');
    eq(env.read('main.tex'), PAPER, 'the file');
    has(env.read('comments.jsonl'), 'shown in \\\\cite', 'the suggestion, as typed');
  };

  tests['house rules: one sentence per line splits only the sentences that were edited'] = async (env, page) => {
    await open(env, page, { one_sentence_per_line: true });
    await change(page, 'closed', 'solved');
    await page.save();
    eq(env.read('main.tex'), with_(TEXT.replace('closed', 'solved').replace('open.  It', 'open.\nIt')), 'split before the edited one only');
    eq(said(page), 1, 'one question');
    await change(page, 'solved', 'settled');
    await page.save();
    eq(said(page), 0, 'not asked again');
  };
  // the citation palette, as a user would: its key, a word of the title, Enter
  async function cite(page) {
    await page.key('c', { ctrl: true, alt: true });
    await page.waitFor(`!$('#palette').hidden`);
    await page.type('Probabilistic');
    await page.waitFor(`!PAL.busy && PAL.items.length && /Probabilistic/.test($('#palette').textContent)`);
    await sleep(200);
    await page.key('Enter'); await sleep(200);
    if (await page.eval(`!$('#palette').hidden`)) { await page.key('Enter'); await sleep(200); }
    await page.waitFor(`$('#palette').hidden`);
  }
  for (const [what, spaces, rules, want] of [['after a word', '', null, 'Another~\\cite{GM84} paragraph.'], ['after a space', ' ', null, 'Another~\\cite{GM84}paragraph.'],
    ['without the rule', '', { tie_before: [] }, 'Another \\cite{GM84} paragraph.']])
    tests[`house rules: Cite ${what} ${rules ? 'writes a space' : 'writes the tie itself'}, and Save asks nothing`] = async (env, page) => {
      await open(env, page, rules);
      await page.select('Another' + spaces, 'end');
      await cite(page);
      await page.save();
      eq(said(page), 0, 'no question');
      eq(env.read('main.tex'), PAPER.replace('Another paragraph.', () => want), 'the file');
      await page.key('z', { ctrl: true }); await sleep(400);
      await page.save();
      eq(env.read('main.tex'), PAPER, 'one undo takes the citation and its tie out');
    };

  const gap = (name, act, want) => { tests['deleting a word: ' + name] = async (env, page) => {
    env.write('main.tex', PAPER.replace('Another paragraph.', 'The very quick proof is short.'));
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('very quick')`, 8000, 'the paper');
    await act(page);
    await page.save();
    eq(said(page), 0, 'no question');
    eq(env.read('main.tex'), PAPER.replace('Another paragraph.', want), 'the file');
  }; };
  gap('Ctrl+Backspace closes the gap', async (p) => { await p.select('very quick', 'end'); await p.key('Backspace', { ctrl: true }); }, 'The very proof is short.');
  gap('Ctrl+Delete closes the gap', async (p) => { await p.select('very quick proof', 'start'); await p.select('quick', 'start'); await p.key('Delete', { ctrl: true }); }, 'The very proof is short.');
  gap('a selected word, Delete', async (p) => { await p.select('quick'); await p.key('Delete'); }, 'The very proof is short.');
  gap('the last word, the space before the full stop goes', async (p) => { await p.select('short'); await p.key('Backspace'); }, 'The very quick proof is.');
  gap('another word typed there keeps its spaces', async (p) => { await p.select('quick'); await p.key('Delete'); await sleep(600); await p.typeKeys('long'); }, 'The very long proof is short.');
  gap('the gap closes when the cursor leaves, and Ctrl+Z brings the word back', async (p) => {
    await p.select('quick'); await p.key('Delete'); await sleep(300);
    await p.select('third', 'end'); await sleep(200);
    eq(await p.eval(`$('#doc').textContent.includes('The very proof')`), true, 'closed on the page');
    await p.key('z', { ctrl: true }); await sleep(400);
  }, 'The very quick proof is short.');
  gap('two spaces of the author stay', async (p) => { await p.select('closed', 'end'); await p.key('Backspace'); await p.type('d'); }, 'The very quick proof is short.');
  const ask = async (page) => { await page.key('s', { ctrl: true }); await page.waitFor(`!!$('#askbox:not([hidden]) .tidy')`, 4000, 'the question'); await sleep(80); };
  const line = (page, k) => page.eval(`[...document.querySelectorAll('#askbox .tidy-line code')].map((c) => c.textContent)[${k}]`);
  tests['tidying: the question shows the line as typed and tidied; Esc writes nothing and keeps the edit; Enter saves tidied'] = async (env, page) => {
    await open(env, page);
    await change(page, 'shown by', 'shown in');
    await ask(page);
    has(await page.eval(`$('#askbox').textContent`), 'main.tex, line 5', 'where');
    has(await line(page, 0), 'As shown in \\cite{GM84}, it', 'as typed');
    has(await line(page, 1), 'As shown in~\\cite{GM84}, it', 'tidied');
    eq(env.read('main.tex'), PAPER, 'nothing written while it is open');
    await page.key('Escape');
    await page.waitFor(`$('#askbox').hidden && !SAVING`);
    await sleep(200);
    eq(env.read('main.tex'), PAPER, 'nothing written on Esc');
    eq(await page.eval('editedFiles().length'), 1, 'the edit is there');
    await page.type(' fact');
    has(await page.eval(`$('#doc').textContent`), 'shown in fact', 'the cursor is where it was');
    await ask(page);
    await page.key('Enter');
    await page.waitFor(`$('#askbox').hidden && !SAVING`);
    eq(env.read('main.tex'), with_(TEXT.replace('shown by ', 'shown in fact~')), 'asked again and tidied');
  };
  tests['tidying: many places show the first few and the number of the rest'] = async (env, page) => {
    env.write('main.tex', PAPER.replace('Another paragraph.', Array.from({ length: 7 }, (x, k) => `Word${k} by \\cite{GM84} in paragraph ${k}.`).join('\n\n')));
    await page.eval('load(true)');
    await page.waitFor(`document.querySelector('#doc').textContent.includes('Word6')`, 8000, 'the paper');
    for (let k = 0; k < 7; k++) await change(page, `Word${k} by`, `Word${k} in`);
    await ask(page);
    has(await page.eval(`$('#ask-title').textContent`), '7 places', 'the number');
    eq(await page.eval(`document.querySelectorAll('#askbox .tidy-place').length`), 4, 'shown');
    has(await page.eval(`$('#askbox').textContent`), 'and 3 more places', 'the rest');
    await page.key('Enter');
    await page.waitFor(`$('#askbox').hidden && !SAVING`);
    eq((env.read('main.tex').match(/in~\\cite/g) || []).length, 7, 'all tidied');
  };
  tests['tidying: "from now on in this paper" is kept in config.json, and the menu asks again'] = async (env, page) => {
    const conf = () => JSON.parse(require('fs').readFileSync(env.state + '/config.json', 'utf8'));
    await open(env, page);
    await change(page, 'shown by', 'shown in');
    await ask(page);
    await page.click('#ask-check');
    await page.click(`js:$('#ask-actions').children[1]`);
    await page.waitFor(`$('#askbox').hidden && !SAVING`);
    eq(env.read('main.tex'), with_(TEXT.replace('shown by', 'shown in')), 'as typed');
    eq(JSON.stringify(conf()), '{"build":"true","house_rules":{"on_save":"never"}}', 'the settings, with what was there');
    await change(page, 'closed', 'quite  settled');
    await page.save();
    eq(said(page), 0, 'not asked');
    has(env.read('main.tex'), 'quite  settled', 'as typed');
    const choice = (t) => `js:[...document.querySelectorAll('#settings [aria-label="Tidy the LaTeX when you save"] button')].find((b) => b.textContent === '${t}')`;
    await page.eval(`openSettings('writing')`);
    eq(await page.eval(`document.querySelector('#settings [aria-label="Tidy the LaTeX when you save"] [aria-checked=true]').textContent`), 'As typed', 'the choice now');
    await page.click(choice('Tidy'));
    await page.waitFor(`tidyChoice() === 'always'`);
    await page.key('Escape');
    await page.eval('load(true)'); await sleep(300);
    eq(await page.eval('tidyChoice()'), 'always', 'the server knows it');
    await change(page, 'Another', 'See  another');
    await page.save();
    eq(said(page), 0, 'not asked');
    has(env.read('main.tex'), 'See another paragraph.', 'tidied');
    await page.eval('tidySettings(); 0');
    await page.waitFor(`!$('#askbox').hidden`);
    await page.key('Escape');
    await page.waitFor(`$('#askbox').hidden`);
    eq(conf().house_rules.on_save, 'always', 'Esc changes nothing');
  };
  return tests;
};
