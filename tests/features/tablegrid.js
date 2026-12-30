// A table edited like a small spreadsheet on the page (static/features/tables.js,
// tablecore.js): size, selecting, the bar, cells in and out, handles, the width, and
// that it builds.  Real keys and mouse; the source is compared.
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
const R = String.raw;

module.exports = ({ eq, has, hasNot, sleep }) => {
  const paper = (body, cls = 'article', pre = '') => `\\documentclass{${cls}}\n\\usepackage{amsmath}\n${pre}\\begin{document}\n\\section{Results}\n\n${body}\n\nLast words.\n\\end{document}\n`;
  const type = async (page, text) => { for (const c of text) await page.key(c === '\n' ? 'Enter' : c === '\t' ? 'Tab' : c); };
  const text = (page) => page.eval(`(commit(), FILES['main.tex'].text)`);
  const cell = (page) => page.eval(`FV.page ? FV.page.place().at.cell.join() : ''`);
  const open = async (env, page, src) => {
    env.write('main.tex', src);
    await page.eval('load(true)');
    await page.waitFor(`FILES['main.tex'].text.includes('Last words') && document.querySelector('#doc').textContent.includes('Last words')`, 8000, 'the paper');
    await sleep(300);
  };
  const emptyLine = async (env, page, cls, pre) => {
    await open(env, page, paper('Sizes are below.', cls, pre));
    await page.select('are below.', 'end');
    await page.key('Enter');
  };
  const TABLE = R`\begin{table}[t]
\centering
\begin{tabular}{lrc}
  \toprule
  a & b & c \\
  \midrule
  d & $e_1$ & f \\
  g & h & 5\% \\
  \bottomrule
\end{tabular}
\caption{Letters.}
\label{tab:s}
\end{table}`;
  const BOOK = '\\usepackage{booktabs}\n';
  const td = (y, x) => `js:FV.page ? document.querySelector('#fv-body table').rows[${y}].cells[${x}] : [...document.querySelectorAll('.tabular-render')].find((t) => t.getClientRects().length).rows[${y}].cells[${x}]`;
  const box = (page, sel) => page.eval(`(() => { const r = (${sel.replace(/^js:/, '')}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, r: r.right, b: r.bottom }; })()`);
  const mouse = (page, type, p, buttons = 0, modifiers = 0) => page.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, modifiers });
  const drag = async (page, a, b) => {
    await mouse(page, 'mouseMoved', a); await mouse(page, 'mousePressed', a, 1);
    for (let k = 1; k <= 4; k++) await mouse(page, 'mouseMoved', { x: a.x + (b.x - a.x) * k / 4, y: a.y + (b.y - a.y) * k / 4 }, 1);
    await mouse(page, 'mouseReleased', b);
    await sleep(60);
  };
  const doIt = (page, name) => page.click(`js:document.querySelector('.tablebar [data-do="${name}"]')`);
  const menu = async (page, button, entry) => {
    await page.click(`js:[...document.querySelectorAll('.tablebar button')].find((b) => b.textContent === '${button}')`);
    await page.click(`js:[...document.querySelectorAll('#typelist .tl-row')].find((b) => b.querySelector('.tl-label').textContent.startsWith('${entry}'))`);
    await sleep(60);
  };
  const chosen = (page) => page.eval(`[...document.querySelectorAll('#fv-body td.insel')].map((t) => t.textContent.trim()).join('|')`);
  const put = (page, data, target = 'document.activeElement') => page.eval(`(() => { const dt = new DataTransfer(); for (const [k, v] of Object.entries(${JSON.stringify(data)})) dt.setData(k, v); ${target}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
  const inTable = (src) => /\\begin\{(tabularx?)\}[^]*\\end\{\1\}/.exec(src)[0];
  const T0 = inTable(TABLE);

  return {
    async 'tablegrid: the size: /table 4x3, the arrows on the squares, a click on one, and Enter alone'(env, page) {
      await emptyLine(env, page);
      await type(page, '/table 4x3');
      eq(await page.eval(`document.querySelectorAll('.tb-sq.on').length`), 12, 'the squares show what is typed');
      await type(page, '\n');
      eq(await page.eval(`(([t]) => [T = t.rows.filter((r) => !r.empty).length, L.tabularCols(t)].join())(FV.tables)`), '4,3', 'the size typed');
      await page.key('z', { ctrl: true });
      hasNot(await text(page), 'tabular', 'one step back');
      await emptyLine(env, page);
      await type(page, '/table');
      await page.key('ArrowRight'); await page.key('ArrowRight'); await page.key('ArrowDown'); await page.key('Enter');
      has(await text(page), '\\begin{tabular}{llll}\n    \\toprule\n    &  &  &  \\\\\n    \\midrule\n    &  &  &  \\\\\n    &  &  &  \\\\\n    &  &  &  \\\\\n    \\bottomrule', 'four and four by the arrows');
      await emptyLine(env, page);
      await type(page, '/table');
      await page.click(`js:document.querySelector('.tb-sq[data-y="2"][data-x="5"]')`);
      await page.waitFor('!!FV.page', 3000, 'the table');
      has(await text(page), '\\begin{tabular}{lllll}', 'five by the mouse');
    },

    async 'tablegrid: the + menu shows the squares; Enter makes the table under the block, Esc none'(env, page) {
      await open(env, page, paper('Sizes are below.'));
      const ask = () => page.eval(`(() => { const s = ORDER.find((x) => x.kind === 'para'); addMenu(s, s.el); [...document.querySelectorAll('#menu button')].find((b) => b.textContent === 'Table…').click(); })()`);
      await page.click(`js:ORDER.find((x) => x.kind === 'para').edit`);
      await ask();
      eq(await page.eval(`document.querySelector('#typelist').hidden ? 0 : document.querySelectorAll('.tb-sq.on').length`), 6, 'three and two');
      await page.key('Escape');
      eq(await page.eval('LIST.open || !!FV.page'), false, 'Esc makes none');
      await ask();
      await page.key('ArrowRight'); await page.key('Enter');
      await page.waitFor('!!FV.page', 3000, 'the table');
      has(await text(page), 'Sizes are below.\n\n\\begin{table}[t]', 'under the paragraph');
      has(await text(page), '{lll}', 'with three columns');
    },

    async 'tablegrid: cells are selected by dragging, Shift, a handle and Ctrl+A, and the bar works on all of them'(env, page) {
      const src = paper(TABLE, 'article', BOOK);
      await open(env, page, src);
      await page.click(td(1, 0));
      await drag(page, await box(page, td(1, 0)), await box(page, td(2, 1)));
      eq((await chosen(page)).split('|').length, 4, 'four by dragging');
      await sleep(350);
      eq(await page.eval(`getSelection().isCollapsed && document.querySelector('#selbar').hidden`), true, 'no text is selected, and no other bar comes over this one');
      await doIt(page, 'bold');
      eq(inTable(await text(page)), T0.replace('d & $e_1$', R`\textbf{d} & \textbf{$e_1$}`).replace('g & h', R`\textbf{g} & \textbf{h}`), 'bold');
      eq((await chosen(page)).split('|').length, 4, 'still selected');
      await doIt(page, 'bold');
      eq(inTable(await text(page)), T0, 'and not bold again');
      await page.key('Escape');
      eq(await page.eval('!!FV.page'), true, 'Esc drops the selection first');
      eq(await chosen(page), '', 'nothing is selected');
      await page.key('ArrowDown', { shift: true }); await page.key('ArrowRight', { shift: true }); await page.key('ArrowRight', { shift: true });
      eq(await chosen(page), 'd|' + await page.eval(`document.querySelector('#fv-body table').rows[1].cells[1].textContent.trim()`) + '|f|g|h|5%', 'Shift and the arrows');
      await page.key('Delete');
      hasNot(await text(page), 'f \\\\', 'emptied');
      await page.key('z', { ctrl: true });
      eq(await text(page), src, 'in one step');
      await page.click(`js:document.querySelectorAll('.grip.col')[2]`);
      eq(await chosen(page), 'c|f|5%', 'the handle takes the column');
      await doIt(page, 'align-r');
      eq(inTable(await text(page)), T0.replace('{lrc}', '{lrr}'), 'and the column is set to the right');
      await page.key('z', { ctrl: true });
      await page.click(td(0, 0));
      await page.key('a', { ctrl: true });
      eq((await chosen(page)).split('|').length, 9, 'Ctrl+A takes all');
      await doIt(page, 'align-c');
      eq(inTable(await text(page)), T0.replace('{lrc}', '{ccc}'), 'all centred');
      await page.key('z', { ctrl: true });
      await page.click(td(1, 0)); await page.key('ArrowRight', { shift: true });
      await doIt(page, 'align-c');
      eq(inTable(await text(page)), T0.replace('d & $e_1$', R`\multicolumn{1}{c}{d} & \multicolumn{1}{c}{$e_1$}`), 'a part of the columns: these cells only');
    },

    async 'tablegrid: merge and split, across and down, with multirow; each one step'(env, page) {
      const src = paper(TABLE, 'article', BOOK);
      await open(env, page, src);
      await page.click(td(0, 1)); await page.key('End');
      await page.key('ArrowRight', { shift: true });
      await doIt(page, 'merge');
      has(await text(page), R`a & \multicolumn{2}{c}{b c} \\`, 'across');
      eq(await cell(page), '0,0,1', 'the cursor is in it');
      await doIt(page, 'split');
      has(await text(page), R`a & b c &  \\`, 'split');
      await page.key('z', { ctrl: true }); await page.key('z', { ctrl: true });
      eq(await text(page), src, 'two steps');
      await page.click(td(1, 0)); await page.key('ArrowDown', { shift: true });
      await doIt(page, 'merge');
      const got = await text(page);
      has(got, R`\multirow{2}{*}{d g} & $e_1$ & f \\`, 'down');
      has(got, '\\usepackage{multirow}', 'its package');
      eq(await page.eval(`document.querySelector('#fv-body table').rows[1].cells[0].rowSpan`), 2, 'shown as one cell');
      await page.key('ArrowRight'); await page.key('ArrowDown'); await page.key('End'); await type(page, 'x');
      has(await text(page), 'hx &', 'the arrows go past it');
      await page.key('z', { ctrl: true }); await page.key('z', { ctrl: true });
      eq(await text(page), src, 'the package goes with the step');
    },

    async 'tablegrid: lines above, below, under some columns, and the whole table with lines or as in books'(env, page) {
      const src = paper(TABLE, 'article', BOOK);
      await open(env, page, src);
      await page.click(td(0, 1)); await page.key('End'); await page.key('ArrowRight', { shift: true });
      await menu(page, 'Lines', 'Line below, under columns 2 to 3');
      eq(inTable(await text(page)), T0.replace('\\midrule', R`\midrule \cmidrule(lr){2-3}`), 'under two columns');
      eq(await page.eval(`document.querySelectorAll('#fv-body td.part-above').length`), 2, 'drawn');
      await menu(page, 'Lines', 'Line below, under columns 2 to 3');
      eq(await text(page), src, 'and off again');
      await page.click(td(1, 0));
      await menu(page, 'Lines', 'Line below');
      has(await text(page), 'f \\\\\n  \\midrule\n  g', 'a line under this row');
      await page.key('z', { ctrl: true });
      await menu(page, 'Lines', 'Whole table: a line');
      const lined = inTable(await text(page));
      has(lined, '{|l|r|c|}', 'lines between the columns'); eq(lined.split('\\hline').length, 5, 'and the rows');
      await menu(page, 'Lines', 'Whole table: as in books');
      eq(await text(page), src, 'back as it was');
    },

    async 'tablegrid: cells pasted from CSV and a web page fill and grow the table; special characters are escaped, $…$ kept'(env, page) {
      await open(env, page, paper(TABLE, 'article', BOOK));
      await page.click(td(2, 1));
      await put(page, { 'text/plain': 'x_1,"50%, or so",A&B\n$y^2$,#3,end' });
      const got = inTable(await text(page));
      has(got, '{lrcc}', 'a column more');
      has(got, R`g & x\_1 & 50\%, or so & A\&B \\`, 'escaped');
      has(got, R`& $y^2$ & \#3 & end \\`, 'a row more');
      await page.key('z', { ctrl: true });
      eq(inTable(await text(page)), T0, 'one step');
      await page.click(td(1, 0));
      await put(page, { 'text/html': '<table><tr><td colspan="2">wide</td></tr><tr><td>p</td><td>q<script>1</script></td></tr></table>', 'text/plain': 'wide p q' });
      has(inTable(await text(page)), 'wide &  & f \\\\\n  p & q', 'a table of a web page');
    },

    async 'tablegrid: cells copied are read by a spreadsheet, and pasted here they keep their LaTeX; cut empties them'(env, page) {
      await open(env, page, paper(TABLE, 'article', BOOK));
      await page.click(td(1, 1)); await page.key('End'); await page.key('ArrowRight', { shift: true }); await page.key('ArrowDown', { shift: true });
      const clip = (kind) => page.eval(`(() => { const dt = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent('${kind}', { clipboardData: dt, bubbles: true, cancelable: true })); return Object.fromEntries([...dt.types].map((t) => [t, dt.getData(t)])); })()`);
      const got = await clip('copy');
      eq(got['text/plain'], '$e_1$\tf\nh\t5%', 'tabs and lines');
      has(got['text/html'], '<td>5%</td>', 'and as a table');
      await clip('cut');
      has(inTable(await text(page)), 'd &  &  \\\\', 'cut');
      await page.click(td(0, 0));
      await put(page, got);
      has(inTable(await text(page)), '$e_1$ & f & c \\\\\n  \\midrule\n  h & 5\\% &', 'pasted at the first cell');
    },

    async 'tablegrid: rows pasted on an empty line offer a table; a CSV file fills the cells'(env, page) {
      await emptyLine(env, page, 'article', BOOK);
      await put(page, { 'text/plain': 'Scheme\tBits\nAES\t128\nKyber\t800' });
      eq(await page.eval(`LIST.open && LIST.rows.map((r) => r.label).join()`), 'A table,The text as it is', 'asked');
      await page.key('Enter');
      await page.waitFor('!!FV.page', 3000, 'the table');
      has(await text(page), '\\begin{tabular}{lr}\n    \\toprule\n    Scheme & Bits \\\\\n    \\midrule\n    AES & 128 \\\\\n    Kyber & 800 \\\\\n    \\bottomrule', 'the table, numbers at the right');
      await page.key('ArrowDown');
      env.write('sizes.csv', 'Falcon;897\nSphincs+;"32"\n');
      const { root } = await page.send('DOM.getDocument', {}), { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#tablecsv' });
      await page.send('DOM.setFileInputFiles', { nodeId, files: [env.file ? env.file('sizes.csv') : path.join(env.paper, 'sizes.csv')] });
      await page.waitFor(`(commit(), FILES['main.tex'].text.includes('Falcon'))`, 3000, 'the file');
      has(await text(page), 'Falcon & 897 \\\\\n    Sphincs+ & 32', 'read with its semicolons');
      // text with commas stays text
      await emptyLine(env, page, 'article', BOOK);
      await put(page, { 'text/plain': 'First, we show it.\nThen, we use it.' });
      eq(await page.eval('LIST.open'), false, 'not asked for sentences');
      has(await text(page), 'Then, we use it.', 'pasted');
    },

    async 'tablegrid: rows and columns move by their handle and by Alt and the arrows; a + adds one at the pointer'(env, page) {
      const src = paper(TABLE, 'article', BOOK);
      await open(env, page, src);
      await page.click(td(1, 0));
      await page.key('ArrowRight', { alt: true });
      eq(inTable(await text(page)), T0.replace('{lrc}', '{rlc}').replace('a & b', 'b & a').replace('d & $e_1$', '$e_1$ & d').replace('g & h', 'h & g'), 'a column by key');
      eq(await cell(page), '0,1,1', 'the cursor goes with it');
      await page.key('ArrowLeft', { alt: true });
      eq(await text(page), src, 'and back');
      const grip = (way, i) => `js:document.querySelectorAll('.grip.${way}')[${i}]`;
      await page.click(td(2, 0)); await page.key('End'); await type(page, 'wwwwwwww'); await sleep(100);
      const off = await page.eval(`Math.max(...[0, 1, 2].map((i) => Math.abs(document.querySelectorAll('.grip.col')[i].getBoundingClientRect().left - document.querySelector('#fv-body table').rows[0].cells[i].getBoundingClientRect().left)))`);
      eq(off < 3, true, `the handles stay over their columns while one types (${off} px)`);
      await page.key('z', { ctrl: true });
      eq(await text(page), src, 'as it was');
      const last = await box(page, td(0, 2));
      await drag(page, await box(page, grip('col', 0)), { x: last.r - 2, y: last.t - 5 });
      has(await text(page), 'b & c & a \\\\', 'a column by its handle');
      await page.key('z', { ctrl: true });
      const low = await box(page, td(2, 0));
      await drag(page, await box(page, grip('row', 1)), { x: low.l - 6, y: low.b - 2 });
      has(await text(page), 'g & h & 5\\% \\\\\n  d & $e_1$ & f', 'a row by its handle');
      await page.key('z', { ctrl: true });
      const a = await box(page, td(0, 0)), plus = `!!document.querySelector('.tb-plus')`;
      await mouse(page, 'mouseMoved', { x: a.x, y: a.y });
      eq(await page.eval(plus), false, 'no + over the cells');
      await mouse(page, 'mouseMoved', { x: a.r, y: a.t - 6 });
      eq(await page.eval(plus), true, 'the + between two columns');
      await page.click(`js:document.querySelector('.tb-plus')`);
      has(await text(page), 'a &  & b & c', 'a column there');
      await page.key('z', { ctrl: true });
      const b = await box(page, td(2, 1));
      await mouse(page, 'mouseMoved', { x: b.x, y: b.b + 8 });
      await page.click(`js:document.querySelector('.tb-plus')`);
      has(await text(page), '5\\% \\\\\n   &  &  \\\\\n  \\bottomrule', 'a row under the last');
      await page.key('z', { ctrl: true });
      eq(await text(page), src, 'each one step');
    },

    async 'tablegrid: a table too wide is said under it; it is fitted, or goes over both columns'(env, page) {
      const long = 'the ciphertext is as long as the plaintext and one block';
      const src = paper(TABLE.replace('  g &', `  ${long} &`), 'IEEEtran', BOOK);
      await open(env, page, src);
      await page.click(td(1, 0));
      await page.waitFor(`!document.querySelector('.tb-note').hidden`, 3000, 'that it is too wide');
      has(await page.eval(`document.querySelector('.tb-note').textContent`), 'wider than its column', 'in words');
      await page.click(`js:document.querySelectorAll('.tb-note button')[0]`);
      const got = await text(page);
      has(got, R`\begin{tabularx}{\linewidth}{>{\raggedright\arraybackslash}Xrc}`, 'the long column wraps'); has(got, '\\usepackage{tabularx}', 'its package');
      await sleep(100);
      eq(await page.eval(`document.querySelector('.tb-note').hidden`), true, 'nothing to say now');
      await menu(page, 'More', 'Columns as wide as their text');
      eq(inTable(await text(page)), inTable(src), 'back to its text');
      await page.key('z', { ctrl: true }); await page.key('z', { ctrl: true });
      eq(await text(page), src, 'and undone');
      await page.waitFor(`!document.querySelector('.tb-note').hidden`, 3000, 'the note');
      await page.click(`js:document.querySelectorAll('.tb-note button')[1]`);
      has(await text(page), '\\begin{table*}[t]', 'over both columns'); has(await text(page), '\\end{table*}', 'to its end');
      eq(await page.eval('!!FV.page'), true, 'still open');
    },

    async 'tablegrid: strange tables keep their source; what cannot be done says why'(env, page) {
      const odd = R`\begin{table}
\begin{tabular}{@{}l*{2}{c}@{}} % star
 \rowcolor{gray} x&\multirow{2}*{y}   &z\\[1ex]
  %% a comment
 {\small u}&&\verb|w&w|\tabularnewline
 1 & 2 \\
\end{tabular}
\end{table}`;
      const src = paper(odd, 'article', '\\usepackage[table]{xcolor}\n\\usepackage{multirow}\n');
      await open(env, page, src);
      await page.click(td(0, 2));
      await page.key('Escape'); await page.save();
      eq(env.read('main.tex'), src, 'opened and left');
      await page.click(td(0, 0));
      await page.key('ArrowRight', { alt: true });
      await page.waitFor(`document.body.textContent.includes('The columns are given as {@{}l*{2}{c}@{}}')`, 3000, 'why a column does not move');
      eq(await text(page), src, 'nothing changed');
      await open(env, page, paper(TABLE.replace('b & c', R`\multicolumn{2}{c}{bc}`), 'article', BOOK));
      const was = await text(page);
      await page.click(td(1, 1)); await page.key('ArrowRight', { alt: true });
      await page.waitFor(`document.body.textContent.includes('A merged cell lies across these')`, 3000, 'why');
      eq(await text(page), was, 'nothing changed');
    },

    async 'tablegrid: from the page to the window and back; colours and lines of a row are no cells'(env, page) {
      const src = paper(TABLE.replace('  a &', '  \\rowcolor{gray!20} a &').replace('bottomrule', 'botrule'), 'article', BOOK + '\\usepackage[table]{xcolor}\n\\providecommand\\botrule{\\bottomrule}\n');
      await open(env, page, src);
      await page.click(td(0, 0));
      eq(await page.eval(`document.querySelector('#fv-body table').rows.length`), 3, 'three rows');
      await page.key('f', { ctrl: true, alt: true }); await page.key('f', { ctrl: true, alt: true });
      await page.waitFor(`!$('#figview').hidden`, 3000, 'the window');
      const first = `js:document.querySelector('#figview table.cells td[contenteditable=true]')`;
      await page.click(first); await page.key('End'); await type(page, 'Q');
      await page.click('#fv-apply');
      eq(await text(page), src.replace('} a &', '} aQ &'), 'typed in the window');
      await page.click(td(1, 0)); await page.key('End'); await type(page, 'W');
      eq(await text(page), src.replace('} a &', '} aQ &').replace('  d &', '  dW &'), 'and on the page again');
    },

    async 'tablegrid: a table with all of it builds in article, llncs and IEEEtran'(env, page) {
      const dir = path.dirname(env.file ? env.file('main.tex') : path.join(env.paper, 'main.tex'));
      for (const cls of ['article', 'llncs', 'IEEEtran']) {
        await emptyLine(env, page, cls);
        await type(page, '/table 4x3\nScheme\tSize\t\tAES\t128\tyes\tKyber\t800\tno\tours, which is shorter than all of the others here\t5%\t$x_1$');
        await page.click(td(0, 1)); await page.key('End'); await page.key('ArrowRight', { shift: true }); await doIt(page, 'merge');
        await menu(page, 'Lines', 'Line below, under');
        await page.click(td(1, 2)); await page.key('End'); await page.key('ArrowDown', { shift: true }); await doIt(page, 'merge');
        await page.click(td(1, 0)); await menu(page, 'More', 'Grey ground');
        await page.click(td(3, 0));
        await menu(page, 'More', 'As wide as the text');
        await page.key('Escape');
        await page.save();
        const src = env.read('main.tex');
        for (const w of ['multirow', 'colortbl', 'tabularx', 'booktabs']) has(src, `\\usepackage{${w}}`, cls);
        const job = `pe-table-${process.pid}`;
        const tex = require('path').join(require('path').dirname(env.paper), 'tex'); require('fs').mkdirSync(tex, { recursive: true });      // (the shared /tmp changes while TeX reads it)
        try { execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-output-directory=' + tex, '-jobname=' + job, 'main.tex'], { cwd: dir, timeout: 60000, stdio: 'pipe' }); }
        catch (e) { throw new Error(cls + ': ' + (/^![^]{0,300}/m.exec(String(e.stdout)) || [e.message])[0] + inTable(src)); }
        const out = execFileSync('pdftotext', ['-layout', `${tex}/${job}.pdf`, '-'], { encoding: 'utf8' });
        for (const w of ['Scheme', 'Kyber', '5%', 'yes no']) has(out, w, cls);
        const log = require('fs').readFileSync(`${tex}/${job}.log`, 'latin1');
        hasNot(log, 'Overfull \\hbox', cls + ': not too wide');
      }
    },
  };
};
