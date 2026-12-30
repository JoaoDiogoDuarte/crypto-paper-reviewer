// Tables on the page (static/features/tables.js): "/table", the keys in the
// cells, the bar, tables of a paper opened by a click.  Real keys and clicks;
// the file on disk is compared.
'use strict';
const R = String.raw;

module.exports = ({ FILES, eq, has, hasNot }) => {
  const paper = (body, cls = 'llncs', pre = '') => `\\documentclass{${cls}}\n\\usepackage{amsmath}\n${pre}\\begin{document}\n\\section{Results}\n\n${body}\n\nLast words.\n\\end{document}\n`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const type = async (page, text) => { for (const c of text) await page.key(c === '\n' ? 'Enter' : c === '\t' ? 'Tab' : c); };
  const text = (page) => page.eval(`(commit(), FILES['main.tex'].text)`);
  const cell = (page) => page.eval(`FV.page ? FV.page.place().at.cell.join() : ''`);
  const open = async (env, page, src) => {
    env.write('main.tex', src);
    await page.eval('load(true)');
    await page.waitFor(`FILES['main.tex'].text.includes('Last words')`, 8000, 'the paper');
    await sleep(300);
  };
  const newTable = async (env, page, cls) => {
    await open(env, page, paper('Sizes are below.', cls));
    await page.select('are below.', 'end');
    await page.key('Enter');
    await type(page, '/table\n');
    await page.waitFor(`FV.page && FV.tab === 'cells'`, 4000, 'the table on the page');
  };
  const TABLE = R`\begin{table}[t]
\centering
\begin{tabular} {@{}lr|c@{}}   % widths
\toprule
Scheme   &  Size&  \multicolumn{1}{c}{Fast} \\ \cmidrule(r){1-2}
  \textbf{Ours} &$2^{10}$   & yes \\[2pt]
Other & 300 & 5\% \\
\bottomrule
\end{tabular}
\caption{Sizes, with \emph{all} bits.}
\label{tab:s}
\end{table}`;
  const td = (n) => `js:[...document.querySelectorAll('.tabular-preview td')].filter((x) => x.getClientRects().length)[${n}]`;

  return {
    async 'tables: /table, Tab, Enter, $ and Alt+Up write a booktabs table without the mouse; Esc and Enter go on below'(env, page) {
      await newTable(env, page);
      eq(await cell(page), '0,0,0', 'the cursor is in the first header cell');
      eq(await page.eval(`$('#figview').hidden`), true, 'no window');
      await type(page, 'Scheme\tBits\tours\t$2^k');
      await page.key('Enter');                       // applies the formula
      await sleep(150);
      await type(page, '\tother\t128\tlast\t9');       // Tab in the last cell adds a row
      await page.key('ArrowUp', { alt: true });
      await page.key('Enter'); await page.key('Enter');    // an empty row at the end, which goes again
      eq(await cell(page), '0,4,1', 'Enter goes to the cell below and adds a row');
      await page.key('Escape');
      await page.key('Enter');
      await type(page, 'And on.');
      await page.save();
      const src = env.read('main.tex');
      has(src, R`\begin{table}[t]
  \centering
  \caption{}
  \label{tab:table}
  \begin{tabular}{ll}
    \toprule
    Scheme & Bits \\
    \midrule
    ours & $2^k$ \\
    last & 9 \\
    other & 128 \\
    \bottomrule
  \end{tabular}
\end{table}

And on.

Last words.`, 'the table, its caption above as llncs has it');
      has(src, '\\usepackage{booktabs}', 'the package for the lines');
    },

    async 'tables: each action is one step of Ctrl+Z, down to the paper before /table, also after Esc'(env, page) {
      await newTable(env, page);
      const empty = await text(page);
      await type(page, 'Aa\tBb');
      const typed = await text(page);
      await page.click(`js:[...document.querySelectorAll('.tablebar button')].find((b) => b.textContent === '+ column')`);
      const column = await text(page);
      has(column, '\\begin{tabular}{lll}', 'a column more');
      await page.click(`js:[...document.querySelectorAll('.tablebar button')].find((b) => b.dataset.do === 'align-r')`);
      has(await text(page), '\\begin{tabular}{llr}', 'the new column to the right');
      await page.key('Escape');
      await page.key('z', { ctrl: true });
      eq(await text(page), column, 'the alignment');
      eq(await cell(page), '0,0,2', 'the cursor is back in its cell');
      await page.key('z', { ctrl: true });
      eq(await text(page), typed, 'the column');
      await page.key('z', { ctrl: true }); await page.key('z', { ctrl: true });
      eq(await text(page), empty, 'the two cells');
      await page.key('z', { ctrl: true });
      hasNot(await text(page), 'tabular', 'the table');
      hasNot(await text(page), 'booktabs', 'and its package');
      for (let i = 0; i < 5; i++) await page.key('y', { ctrl: true });
      has(await text(page), '\\begin{tabular}{llr}', 'all of it again');
    },

    async 'tables: a table of the paper opens at the cell clicked; what is not edited keeps its source byte for byte'(env, page) {
      const src = paper(TABLE + '\n\nMore words.'.repeat(30), 'article', '\\usepackage{booktabs}\n');      // (long enough to scroll)
      await open(env, page, src);
      const at = `Math.round([...document.querySelectorAll('.tabular-render')].find((t) => t.getClientRects().length).rows[2].getBoundingClientRect().top)`;
      const before = await page.eval(at);
      await page.click(td(7));
      eq(await cell(page), '0,2,1', 'the cell clicked');
      eq(await page.eval(at), before, 'the row stays under the mouse');
      await page.key('Escape');
      await page.save();
      eq(env.read('main.tex'), src, 'opened and left: nothing changed');
      await page.click(td(7));
      await page.key('End'); await type(page, '0');
      await page.save();
      eq(env.read('main.tex'), src.replace('300 &', '3000 &'), 'one cell changed');
      await page.key('ArrowDown');
      eq(await page.eval(`FV.page === null && document.activeElement.parentElement.className`), 'caption', 'down from the last row: the caption');
      await page.key('End'); await type(page, ' More.');
      await page.save();
      eq(env.read('main.tex'), src.replace('300 &', '3000 &').replace('bits.}', 'bits. More.}'), 'and the caption');
    },

    async 'tables: the bar by keyboard; Delete takes a row, a column or the whole table'(env, page) {
      const src = paper(TABLE, 'article', '\\usepackage{booktabs}\n');
      await open(env, page, src);
      await page.click(td(7));
      eq(await page.eval(`Math.round($('.tablebar').getBoundingClientRect().height)`), 28, 'the bar');
      const DEL = await page.eval(`[...document.querySelectorAll('.tablebar button:not(:disabled)')].findIndex((b) => b.textContent === 'Delete')`);
      const bar = async (n) => { await page.key('f', { ctrl: true, alt: true }); for (let i = 0; i < n; i++) await page.key('ArrowRight'); await page.key('Enter'); };
      await bar(DEL); await page.key('Enter');
      hasNot(await text(page), 'Other', 'the row is gone');
      await page.key('z', { ctrl: true });
      eq(await text(page), src, 'and back');
      await page.key('d', { ctrl: true });
      hasNot(await text(page), 'Other', 'the same by its key');
      await page.key('z', { ctrl: true });
      eq(await text(page), src, 'and back again');
      await bar(DEL); await page.key('ArrowDown'); await page.key('Enter');
      hasNot(await text(page), 'Size&', 'the column is gone');
      has(await text(page), '\\begin{tabular} {@{}l|c@{}}   % widths', 'and its letter');
      await page.key('z', { ctrl: true });
      await bar(DEL); await page.key('ArrowDown'); await page.key('ArrowDown'); await page.key('Enter');
      hasNot(await text(page), 'tabular', 'the table is gone');
      await page.key('z', { ctrl: true });
      eq(await text(page), src, 'one step back');
    },

    async 'tables: a table that cannot be edited on the page says why, and is not touched'(env, page) {
      const src = paper('\\begin{table}\n\\begin{longtable}{ll} a & b \\\\ \\end{longtable}\n\\caption{Long.}\n\\end{table}', 'article');
      await open(env, page, src);
      await page.click(`js:document.querySelector('.seg.table > div:first-child > .small')`);
      await page.waitFor(`document.body.textContent.includes('This table is written with longtable')`, 3000, 'the reason');
      eq(await page.eval('!!FV.page'), false, 'it does not open');
      eq(await text(page), src, 'nothing changed');
    },

    async 'tables: Ctrl+End in a paper that ends with a table stops on it, and Enter goes on below'(env, page) {
      const src = paper('Last words.\n\n\\begin{table}\n\\begin{tabular}{ll} a & b \\\\ \\end{tabular}\n\\caption{Last.}\n\\end{table}', 'article').replace('\n\nLast words.\n\\end{doc', '\n\\end{doc');
      await open(env, page, src);
      await page.select('Results', 'end');
      await page.key('End', { ctrl: true });
      eq(await page.eval(`document.activeElement.classList.contains('figfocus')`), true, 'on the table');
      await page.key('Enter');
      await type(page, 'After it.');
      eq(await text(page), src.replace('\\end{table}', '\\end{table}\n\nAfter it.'), 'below the table');
    },
  };
};
