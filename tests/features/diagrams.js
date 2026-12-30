// Tests of static/features/diagrams*.js and features/diagrams.py: protocols and
// TikZ pictures in the figure window, with real keys and clicks, and the file
// on disk compared after saving.
'use strict';
const path = require('path');
const R = String.raw;

const PROTO = R`\pseudocode{%
  \textbf{Alice} \< \< \textbf{Bob} \\[][\hline]
  x \sample \ZZ_q \< \< \\ % pick
    X \gets g^x  \< \< \\
  \< \sendmessageright*{X} \< \\
  \<\< y \sample {\ZZ_q % kept
  } \\
  \< \sendmessageleft{top=$Y$, style={dashed}} \< \\
  k \gets Y^x \< \< k \gets X^y
}`;
const TAB = R`\begin{tabular}{l@{\quad}c@{\quad}l}
  \textbf{Prover} & & \textbf{Verifier} \\ \hline
  $r \gets \mathbb{Z}_q$ & & \\
  & $\xrightarrow{\makebox[2cm]{$g^r$}}$ & \\
  & & $c \gets \mathbb{Z}_q$ \\
\end{tabular}`;
const PIC = R`\begin{tikzpicture}[every node/.style={draw}]
  \node (a) at (0, 0) {$A$}; % first
  \node (b) at (3, 0) {$B$};
  \node[circle] (c) at (1.5,-2) {$C$};
  \draw[->, thick] (a) -- node[above, draw=none] {$x$} (b);
\end{tikzpicture}`;

module.exports = ({ eq, has, sleep, freePort }) => {
  void freePort;
  const D = require(path.join(__dirname, '../../static/features/diagrams-core.js'));
  const LOADS = '\\usepackage{amsmath,amssymb,tikz}\n\\usepackage[n,operators,sets,keys]{cryptocode}';
  // The paper with a figure around `diagram`, its window open; returns the file as it was
  async function open(env, page, diagram, loads = LOADS) {
    env.write('main.tex', env.read('main.tex').replace('\\usepackage{amsmath}', () => loads)
      .replace('\\end{document}', () => `\n\\begin{figure}\n\\centering\n${diagram}\n\\caption{The diagram.}\\label{fig:dia}\n\\end{figure}\n\\end{document}`));
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.src.includes('fig:dia'))`, 8000, 'the figure');
    await page.eval(`openFigure(ORDER.find((s) => s.src.includes('fig:dia')))`);
    await page.waitFor(`document.querySelector('#fv-body .dg-grid, #fv-body .dg-canvas')`, 4000, 'the diagram');
    await sleep(60);
    return env.read('main.tex');
  }
  const built = (page) => page.waitFor(`$('#fv-body .dg-state') && !/Typesetting/.test($('#fv-body .dg-state').textContent)`, 20000, 'the quick build');
  const cell = (k, pos) => `#fv-body .dg-cell[data-k="${k}"][data-pos="${pos}"]`;
  const replaceField = async (page, text) => { await page.key('a', { ctrl: true }); await page.type(text); };
  async function done(env, page) {
    await page.eval(`$('#fv-apply').click()`);
    eq(await page.eval(`$('#figview').hidden`), true, 'the window closed');
    await page.save();
    return env.read('main.tex');
  }
  const mouse = (page, type, x, y) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const middle = (page, sel) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const node = (i) => `#fv-body .dg-node[data-i="${i}"]`;

  return {
    async 'diagrams: a cell is edited where it stands; nothing else in the file changes'(env, page) {
      const was = await open(env, page, PROTO);
      eq(await page.eval(`FV.tab`), 'protocol', 'opened on the protocol');
      await page.click(cell(2, 0));
      eq(await page.eval(`document.activeElement.value`), 'X \\gets g^x', 'its LaTeX');
      await replaceField(page, 'X \\gets h^x');
      eq(await done(env, page), was.replace('X \\gets g^x', 'X \\gets h^x'), 'only that cell');
    },

    async 'diagrams: Enter makes a new step, Ctrl+Alt+Shift+M a message; Tab goes under the arrow'(env, page) {
      const was = await open(env, page, PROTO);
      await page.click(cell(2, 0));
      await page.key('Enter');
      await page.type('Z \\gets 1');
      await page.key('m', { ctrl: true, alt: true, shift: true });
      await page.type('Z');
      await page.key('Tab');
      await page.type('u');
      const now = await done(env, page);
      const line = R`    X \gets g^x  \< \< \\`;
      eq(now, was.replace(line, () => line + '\n' + R`    Z \gets 1 \< \< \\` + '\n' + R`    \< \sendmessage*{->}{top={Z},bottom={u}} \< \\`), 'two lines more, as the others are written');
    },

    async 'diagrams: an arrow is turned, a line moved and deleted by keys; Ctrl+Z takes each back'(env, page) {
      const was = await open(env, page, PROTO);
      await page.eval(`document.querySelector(${JSON.stringify(cell(3, 2))}).focus(); 0`);
      await page.key('ArrowDown');           // from the window: the first cell
      await page.click(cell(3, 2));
      await page.key('Escape');
      await page.key('t', { ctrl: true, alt: true, shift: true });
      has(await page.eval('FV.src'), '\\sendmessageleft*{X}', 'turned');
      await page.key('ArrowUp', { alt: true });
      eq(/sendmessageleft\*\{X\}[^\n]*\n\s*X .gets/.test(await page.eval('FV.src')), true, 'moved up');
      await page.key('Delete');
      eq((await page.eval('FV.src')).includes('\\sendmessageleft*{X}'), false, 'deleted');
      for (let i = 0; i < 3; i++) await page.key('z', { ctrl: true });
      eq(await page.eval('FV.src === FV.orig'), true, 'three times Ctrl+Z');
      eq(await page.eval(`$('#figview').hidden`), false, 'still open');
      await page.eval(`$('#fv-apply').click()`);
      eq(env.read('main.tex'), was, 'nothing written');
      eq(await page.eval(`FILES['main.tex'].text`), was, 'nothing changed');
    },

    async 'diagrams: Block by keys, typing straight after it, and the names of the parties stay on top'(env, page) {
      await open(env, page, PROTO);
      await page.click(cell(2, 0));
      await page.key('Escape');
      await page.eval(`$('#fv-body .dg-block').focus(); 0`);
      await page.key('ArrowDown'); await page.key('ArrowDown');
      eq(await page.eval('FV.src === FV.orig'), true, 'the arrows put nothing in');
      await page.key('Enter');
      await page.waitFor(`document.activeElement.tagName === 'TEXTAREA'`);
      await page.type('i');
      has(await page.eval('FV.src'), R`\pcwhile b = 1 \pcdo i`, 'the letter is not part of the command');
      await page.key('Escape');
      await page.key('z', { ctrl: true }); await page.key('z', { ctrl: true });
      await page.click(cell(1, 0));
      await page.key('Escape');
      await page.key('ArrowUp', { alt: true });
      eq(await page.eval('FV.src === FV.orig'), true, 'the first step stays under the names');
    },

    async 'diagrams: two nodes are joined once, and a label is written as it is typed'(env, page) {
      await open(env, page, PIC);
      await built(page);
      await page.eval(`document.querySelector('.dg-node[aria-label="Node a"]').focus(); 0`);
      await page.key('c');
      await page.eval(`document.querySelector('.dg-node[aria-label="Node b"]').focus(); 0`);
      await page.key('Enter');
      eq((await page.eval('FV.src')).split('(a) -- ').length, 2, 'one line from a to b');
      await page.eval(`document.querySelector('.dg-node[aria-label="Node c"]').focus(); 0`);
      await page.key('Enter');
      await page.key('a', { ctrl: true });
      await page.type('ab cd');
      has(await page.eval('FV.src'), '{ab cd};', 'no space added');
      await page.key('a', { ctrl: true });
      await page.type(' of $K$');
      has(await page.eval('FV.src'), '{ of $K$};', 'nor kept from before');
    },

    async 'diagrams: a cell with a comment inside stays whole and says so'(env, page) {
      const was = await open(env, page, PROTO);
      await page.click(cell(4, 4));
      eq(await page.eval(`!!document.querySelector('#fv-body .dg-ta')`), false, 'no field');
      has(await page.eval(`$('#toasts').textContent`), 'comment stands inside', 'says why');
      await page.click(cell(1, 4));
      await page.type('w');
      eq(await done(env, page), was.replace(R`x \sample \ZZ_q \< \< \\ % pick`, () => R`x \sample \ZZ_q \< \< w \\ % pick`), 'the empty cell is filled');
    },

    async 'diagrams: a brace left open is not taken; Escape keeps the last whole text'(env, page) {
      const was = await open(env, page, PROTO);
      await page.click(cell(2, 0));
      await replaceField(page, 'X \\gets g^{x');
      eq((await page.eval(`$('.dg-hint').textContent`)).includes('not closed'), false, 'no warning while typing');
      await page.waitFor(`$('.dg-hint').textContent.includes('not closed')`, 3000, 'the hint after a pause');
      await page.key('Enter');
      eq(await page.eval(`!!document.querySelector('#fv-body .dg-ta')`), true, 'stays in the field');
      await page.key('Escape');
      eq(await done(env, page), was, 'the file');
    },

    async 'diagrams: a protocol in a table, without cryptocode; a party is added and taken out'(env, page) {
      const was = await open(env, page, TAB, '\\usepackage{amsmath,amssymb}');
      eq(await page.eval(`FV.tab`), 'protocol', 'opened on the protocol');
      await page.click(cell(3, 1));
      await replaceField(page, 'g^{r}');
      await page.key('Enter');
      await page.click(cell(4, 2));
      await page.key('Enter');       // a line begun and not wanted
      await page.key('Escape');
      await page.eval(`ACTION_DEFS.find((a) => a[0] === 'diagram-party')[4]()`);
      await page.type('Judge');
      const src = await page.eval('FV.src');
      has(src, R`\begin{tabular}{l@{\quad}c@{\quad}lcl}`, 'two columns more');
      has(src, 'Judge', 'its name');
      await page.key('Escape');
      await page.eval(`ACTION_DEFS.find((a) => a[0] === 'diagram-noparty')[4]()`);
      eq(await done(env, page), was.replace('$g^r$', '$g^{r}$'), 'without it again');
    },

    async 'diagrams: the protocol is typeset beside the lines, an error is shown at its line'(env, page) {
      await open(env, page, PROTO);
      await built(page);
      eq(await page.eval(`$('.dg-picture img').naturalWidth > 100 && $('.dg-errors').hidden`), true, 'the picture');
      await page.click(cell(2, 0));
      await replaceField(page, 'X \\gets \\nosuch');
      await page.key('Escape');
      await page.waitFor(`document.querySelector('.dg-error')`, 20000, 'the error');
      has(await page.eval(`$('.dg-error').textContent`), 'Line 4: \\nosuch is not defined', 'what it says');
      eq(await page.eval(`document.querySelectorAll('.dg-cell.dg-bad[data-k="2"]').length > 0`), true, 'its row is marked');
    },

    async 'diagrams: a node is dragged; its coordinates change in the author’s style, nothing else'(env, page) {
      const was = await open(env, page, PIC);
      eq(await page.eval(`FV.tab`), 'drawing', 'opened on the drawing');
      await built(page);
      eq(await page.eval(`document.querySelectorAll('#fv-body .dg-node').length`), 3, 'three nodes');
      const p = await middle(page, node(2)), cm = await page.eval(`(() => { const [a, b] = [0, 1].map((i) => document.querySelector('#fv-body .dg-node[data-i="' + i + '"]').getBoundingClientRect()); return (b.left + b.width / 2 - a.left - a.width / 2) / 3; })()`);
      await mouse(page, 'mousePressed', p.x, p.y);
      for (let k = 1; k <= 8; k++) await mouse(page, 'mouseMoved', p.x + cm * 0.5 * k / 8, p.y + cm * k / 8);
      await mouse(page, 'mouseReleased', p.x + cm * 0.5, p.y + cm);
      eq(await done(env, page), was.replace('(1.5,-2)', '(2,-3)'), 'half to the right, one down');
    },

    async 'diagrams: a node just dragged is double-clicked and its label typed; an empty place makes a node'(env, page) {
      const was = await open(env, page, PIC);
      await built(page);
      const twice = async (p) => { for (const n of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: n }); };
      const p = await middle(page, node(2));
      await mouse(page, 'mousePressed', p.x, p.y);
      for (let k = 1; k <= 6; k++) await mouse(page, 'mouseMoved', p.x + 5 * k, p.y + 4 * k);
      await mouse(page, 'mouseReleased', p.x + 30, p.y + 24);
      await twice(await middle(page, node(2)));      // the build of the drag is still running
      await replaceField(page, '$C_1$');
      await page.key('Enter');
      has(await page.eval('FV.src'), '{$C_1$};', 'the label');
      eq(await page.eval(`(FV.src.match(/node.* at /g) || []).length`), 3, 'no node added by the way');
      await built(page);
      const a = await middle(page, node(0)), c = await middle(page, node(2));
      await twice({ x: a.x, y: c.y });
      await page.type('$E$');
      await page.key('Enter');
      has(await page.eval('FV.src'), '{$E$};', 'a node at the empty place');
      for (let i = 0; i < 3; i++) await page.key('z', { ctrl: true });
      eq(await page.eval('FV.src === FV.orig'), true, 'one Ctrl+Z each');
      eq(env.read('main.tex'), was, 'nothing written');
    },

    async 'diagrams: a diagram typed in the text: edited in the window, its picture on the page at once'(env, page) {
      await page.waitFor('ORDER.length > 3', 5000, 'the paper');
      env.write('main.tex', env.read('main.tex').replace('\\usepackage{amsmath}', () => LOADS).replace('\\end{document}', () => '\nThe parties:\n\n\\begin{center}\n' + PIC + '\n\\end{center}\n\n\\end{document}'));
      const was = env.read('main.tex');
      await page.eval('load(true)');
      await page.waitFor(`[...document.querySelectorAll('#doc .chip')].some((c) => /tikzpicture/.test(c.dataset.src || ''))`, 8000, 'the diagram');
      await page.eval(`[...document.querySelectorAll('#doc .chip')].find((c) => /tikzpicture/.test(c.dataset.src)).id = 'thechip'`);
      await page.click('#thechip');
      await page.click('#drawer-diagram');
      await page.waitFor(`document.querySelector('#fv-body .dg-node')`, 20000, 'the drawing');
      await page.eval(`document.querySelector('.dg-node[aria-label="Node b"]').focus(); 0`);
      await page.key('ArrowRight');
      await sleep(50);
      await built(page);
      await page.eval(`$('#fv-apply').click()`);
      eq(await page.eval(`!![...document.querySelectorAll('#doc .chip')].find((c) => /tikzpicture/.test(c.dataset.src || '')).querySelector('img')`), true, 'a picture, not LaTeX');
      await page.save();
      eq(env.read('main.tex'), was.replace('at (3, 0)', 'at (3.1, 0)'), 'only the coordinate');
    },

    async 'diagrams: keys move a node, edit its label, add, connect and delete; one Ctrl+Z each'(env, page) {
      const was = await open(env, page, PIC);
      await built(page);
      await page.eval(`$('#fv-body .dg-canvas').focus()`);
      await page.key('Tab');
      await page.key('ArrowRight');
      has(await page.eval('FV.src'), '(a) at (0.1, 0)', 'one step right');
      await page.key('Enter');
      await replaceField(page, '$A_1$');
      await page.key('Enter');
      has(await page.eval('FV.src'), '{$A_1$}; % first', 'the label');
      await page.key('n');
      await page.type('$D$');
      await page.key('Enter');
      has(await page.eval('FV.src'), '(d) at ', 'a node, named after the others');
      await page.key('c');
      await page.eval(`document.querySelector('.dg-node[aria-label="Node b"]').focus(); 0`);
      await page.key('Enter');
      has(await page.eval('FV.src'), R`\draw[->, thick] (d) -- (b);`, 'a line like the others');
      await page.key('Delete');
      eq((await page.eval('FV.src')).includes('(d) -- (b)'), false, 'the line is gone');
      for (let i = 0; i < 5; i++) await page.key('z', { ctrl: true });
      eq(await page.eval('FV.src === FV.orig'), true, 'five times Ctrl+Z');
      eq(await done(env, page).catch(() => env.read('main.tex')), was, 'the file');
    },

    async 'diagrams: the source is typed beside the picture; an error leads to its line'(env, page) {
      const was = await open(env, page, PIC);
      await built(page);
      await page.click('#fv-body textarea.dg-src');
      await page.eval(`(() => { const t = $('textarea.dg-src'), i = t.value.indexOf('(b);'); t.setSelectionRange(i + 1, i + 2); })()`);
      await page.type('zz');
      await page.waitFor(`document.querySelector('.dg-error')`, 20000, 'the error');
      eq(await page.eval(`$('.dg-error').textContent`), 'Line 5: there is no node named zz', 'line and words');
      await page.click('#fv-body .dg-error');
      eq(await page.eval(`(() => { const t = $('textarea.dg-src'); return t.value.slice(t.selectionStart, t.selectionEnd).trim().slice(0, 5); })()`), '\\draw', 'its line is selected');
      eq(await done(env, page), was.replace('{$x$} (b);', '{$x$} (zz);'), 'what was typed, nothing else');
    },

    async 'diagrams: a picture outside the subset is left to its source, and says so'(env, page) {
      const was = await open(env, page, R`\begin{tikzpicture}
  \foreach \i in {1,2,3} { \node[draw] at (\i,0) {\i}; }
  \draw (0,0) -- (4,1);
\end{tikzpicture}`);
      await built(page);
      eq(await page.eval(`document.querySelectorAll('#fv-body .dg-node').length`), 0, 'no node to drag');
      has(await page.eval(`$('.dg-hint').textContent`), 'edit its source', 'says so');
      await page.eval(`$('#fv-apply').click()`);
      eq(await page.eval(`FILES['main.tex'].text`), was, 'untouched');
    },

    async 'diagrams: a new diagram from the list, its package offered, all taken back by Ctrl+Z'(env, page) {
      const was = env.read('main.tex');
      await page.select('lazy dog', 'end');
      await page.key('d', { ctrl: true, alt: true, shift: true });
      await page.waitFor(`document.querySelectorAll('#pal-list .pal-item').length >= 6`, 4000, 'the list');
      await page.type('hops');
      await page.waitFor(`document.querySelectorAll('#pal-list .pal-item').length === 1`, 4000, 'found by its name');
      await page.key('Enter');
      await page.waitFor(`!$('#figview').hidden && FV.tab === 'drawing'`, 6000, 'the window');
      has(page.dialogs.join(), 'needs the tikz package', 'the package');
      await built(page);
      eq(await page.eval(`document.querySelectorAll('.dg-error').length + ' ' + document.querySelectorAll('.dg-node').length`), '0 3', 'typeset with the package not yet saved');
      await page.eval(`$('#fv-apply').click()`);
      eq(env.read('main.tex'), was, 'nothing written before Save');
      await page.save();
      has(env.read('main.tex'), '\\usepackage{tikz}\n\\begin{document}', 'the package');
      has(env.read('main.tex'), '\\label{fig:hops}', 'the figure');
      for (let i = 0; i < 4 && (await page.eval(`FILES['main.tex'].text`)) !== was; i++) await page.key('z', { ctrl: true });
      eq(await page.eval(`FILES['main.tex'].text`), was, 'Ctrl+Z takes it back');
    },

    async 'diagrams: usable 390 px wide: no control is cut off, every tool is a command'(env, page) {
      await open(env, page, PROTO);
      const wide = async (w) => { await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(120); };
      const cutOff = () => page.eval(`(() => { const b = $('#fv-body').getBoundingClientRect(); return [...document.querySelectorAll('.fv-tabs button, .dg-bar button, .dg-bar select, .dg-bar input')].filter((x) => { const r = x.getBoundingClientRect(); return r.width && (r.right > b.right + 1 || r.left < b.left - 1); }).map((x) => x.textContent || x.tagName).join() + '|' + ($('#fv-body').scrollWidth > $('#fv-body').clientWidth + 1); })()`);
      for (const w of [390, 900]) { await wide(w); eq(await cutOff(), '|false', `protocol at ${w}`); }
      await page.send('Emulation.clearDeviceMetricsOverride');
      const names = await page.eval(`ACTION_DEFS.filter((a) => a[0].startsWith('diagram')).map((a) => a[0]).join(' ')`);
      for (const n of ['step', 'message', 'turn', 'up', 'down', 'delete', 'rule', 'phase', 'frame', 'for', 'party', 'noparty', 'node', 'connect', 'label', 'remove']) has(names, 'diagram-' + n, 'a command');
    },

    async 'diagrams: /api/diagram needs the token'(env) {
      const r = await fetch(`http://127.0.0.1:${env.port}/api/diagram`, { method: 'POST', body: JSON.stringify({ src: 'x' }) });
      eq(r.status === 403 || r.status === 401, true, 'refused: ' + r.status);
    },

    async 'diagrams: core, edits that would not typeset are refused or written the way cryptocode needs'() {
      const src = '\\pseudocode{%\n  A \\< \\< B \\\\\n  x \\< \\< \\pclb\n  \\pcintertext[dotted]{P}\n  y \\< \\< \\\\[][\\hline]\n  z \\< \\< w\n}';
      const c = D.protocols(src)[0];
      eq(D.P.rule(src, c, 1), null, 'no rule between a row and its text line');
      eq(D.P.remove(src, c, c.items.length - 1), src.replace('\n  z \\< \\< w', ''), 'no empty line left');
    },

    async 'diagrams: core, rows moved any number of times never stand behind a comment'() {
      const words = (s) => s.split('\n').map((l) => l.replace(/(^|[^\\])%.*$/, '$1')).join('\n');
      for (const src of [
        '\\begin{tabular}{lcl}\n  A & & B \\\\ \\hline\n  one & & \\\\ % why\n  & $\\xrightarrow{two}$ & \\\\\n  & & three \\\\\n\\end{tabular}',
        '\\pseudocode{%\n  A \\< \\< B \\\\[][\\hline]\n  one \\< \\< \\\\ % why\n  \\< \\sendmessageright*{two} \\< \\\\\n  \\< \\< three\n}']) {
        // every order that up to three moves lead to
        let now = [src];
        for (let n = 0; n < 3; n++) {
          const next = new Set();
          for (const s of now) {
            const c = D.protocols(s)[0];
            if (!c) continue;
            c.items.forEach((it, k) => { const out = D.P.move(s, c, k, 1); if (out) next.add(out); });
          }
          for (const s of next) for (const w of ['A', 'B', 'one', 'two', 'three']) eq(words(s).includes(w), true, `${w} is not in a comment: ${s}`);
          now = [...next];
        }
      }
    },

    async 'diagrams: core, every edit of a protocol changes only the lines it is about'() {
      for (const src of [PROTO, TAB]) {
        const c = D.protocols(src)[0], was = src.split('\n');
        const kept = (out, n) => { const now = out.split('\n'); return was.filter((l) => !now.includes(l)).length <= n; };
        c.items.forEach((it, k) => {
          if (it.type !== 'row' || c.rows[it.row].tail) return;
          for (const [what, out, n] of [['step', D.P.addStep(src, c, it.row, c.parties[0], 'NEW'), 1], ['message', D.P.addMessage(src, c, it.row, c.links[0], 'left'), 1], ['remove', D.P.remove(src, c, k), 3]])
            if (out !== null) eq(kept(out, n), true, `${what} at ${k}: ${out}`);
          const down = D.P.move(src, c, k, 1);
          if (down) { const d = D.protocols(down, c.start)[0], back = D.P.move(down, d, k + 1, -1); eq(back.replace(/\s+/g, ' '), src.replace(/\s+/g, ' '), `down and up at ${k}`); }
        });
      }
    },
  };
};
