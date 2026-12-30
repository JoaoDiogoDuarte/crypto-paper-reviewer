// Tests of static/features/settle.js and features/settle.py: a sentence that
// both changed, settled in the page: on disk under unsaved edits, and between
// two branches of Git.  Both versions are kept in History.
'use strict';
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
// The panel opens with what is known and is drawn again when Git has answered:
// its buttons have stood still for a moment, as they have when a hand gets there.
const still = (page) => page.eval(`new Promise((done) => { let was = '', n = 0; const t = setInterval(() => { const now = [...document.querySelectorAll('#panel-coauthors button')].map((b) => Math.round(b.getBoundingClientRect().top)).join(); n = now === was ? n + 1 : 0; was = now; if (n > 5) { clearInterval(t); done(); } }, 60); })`);
module.exports = ({ eq, has, hasNot, sleep, MAIN, BODY }) => {
  const MERGE = require('../../static/features/mergeview-core.js');
  const ANA = 'Ana Ribeiro', MINA = 'Mina Okafor';
  const git = (dir, who, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org', GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: who.split(' ')[0].toLowerCase() + '@example.org' } }).trim();
  const start = (env) => {
    git(env.paper, ANA, 'init', '-q', '-b', 'main');
    for (const [k, v] of [['user.name', ANA], ['user.email', 'ana@example.org'], ['commit.gpgsign', 'false']]) git(env.paper, ANA, 'config', k, v);
    git(env.paper, ANA, 'add', '-A'); git(env.paper, ANA, 'commit', '-qm', 'First version');
  };
  const shared = (env) => {
    const remote = path.join(env.dir, 'remote.git'), mina = path.join(env.dir, 'mina');
    start(env);
    git(env.dir, ANA, 'init', '-q', '--bare', '-b', 'main', remote);
    git(env.paper, ANA, 'remote', 'add', 'origin', remote); git(env.paper, ANA, 'push', '-qu', 'origin', 'main');
    git(env.dir, MINA, 'clone', '-q', remote, mina);
    return { remote, sends: (...prs) => { const f = path.join(mina, 'main.tex'); let s = fs.readFileSync(f, 'utf8'); for (const [a, b] of prs) { if (!s.includes(a)) throw new Error('not there: ' + a); s = s.replace(a, () => b); } fs.writeFileSync(f, s); git(mina, MINA, 'commit', '-qam', 'Mina'); git(mina, MINA, 'push', '-q'); } };
  };
  const type = async (page, word, more) => { await page.select(word, 'end'); await page.type(more); };
  const text = (page) => page.eval(`$('#panel-coauthors .co-body').innerText`);
  const said = (page) => page.eval(`$('#banner').hidden ? '' : $('#banner .said').textContent`);
  const sides = (page) => page.eval(`[...document.querySelectorAll('.settle-card.co-open .settle-text')].map((x) => x.textContent.trim()).join(' | ')`);
  const focus = (page) => page.waitFor(`document.activeElement.classList.contains('settle-card')`, 8000, 'the focus on the card').catch(async (e) => { throw new Error(e.message + '\n' + await page.eval(`(document.activeElement.outerHTML || '').slice(0, 200) + ' / ' + ($('#panel-coauthors .co-body') || {}).innerText + ' / ' + JSON.stringify(CO.clash.error)`)); });
  // the save was refused: to the clash by its button
  const refused = async (page) => {
    await page.eval('lastTyping = Date.now() + 1e6');
    await page.key('s', { ctrl: true });
    await page.waitFor(`STRIPS.shown === 'clash' && /^Go to the/.test($('#banner .banner-act').textContent)`, 8000, 'the strip');
  };
  const go = async (page) => { await page.click('#banner .banner-act'); await focus(page); };
  const done = (page) => page.waitFor(`!CO.settleCount() && !SAVING && !CO.clash.busy && !editedFiles().length && $('#banner').hidden`, 9000, 'settled and saved').catch(async (e) => { throw new Error(e.message + '\n' + await page.eval(`JSON.stringify([CO.clash.error, CO.clash.busy, editedFiles(), $('#banner').textContent])`)); });
  const kept = async (env, page) => page.eval(`(async () => { const l = await (await fetch('/api/history')).json(), b = l.filter((x) => x.clash), out = []; for (const x of b) for (const f of x.files) out.push([x.clash, f.name, await historyText(f.before), await historyText(f.after)]); return out; })()`);

  return {
    async 'settle: where both changed the first word of a sentence, the card has that sentence and not the one before'(env, page) {
      const got = await page.eval(`(() => { const b = 'It falls in a set of $k$ values.\\nSumming over all blocks gives $z$. More.\\n';
        return MERGE.sentences(MERGE.parts(b, b.replace('Summing over', 'Counting'), b.replace('Summing over', 'Adding up'))).filter((p) => p.by === 'clash').map((p) => p.mine + '|' + p.theirs).join('#'); })()`);
      eq(got, 'Counting all blocks gives $z$.|Adding up all blocks gives $z$.');
    },

    async 'settle: in Node, a clash is as wide as its sentence, and no side loses a sign'() {
      const base = 'One is here. The bound is $q^2/2^n$ for all. Three is here.\n\nNext paragraph.\n', m = base.replace('q^2', 'q\\sigma').replace('for all', 'for some'), t = base.replace('q^2', '\\sigma^2');
      const p = MERGE.sentences(MERGE.parts(base, m, t)), c = p.filter((x) => x.by === 'clash');
      eq(c.length, 1, 'one'); eq(c[0].mine, 'The bound is $q\\sigma/2^n$ for some.', 'mine'); eq(c[0].theirs, 'The bound is $\\sigma^2/2^n$ for all.', 'theirs');
      let seed = 11;
      const R = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
      const W = ['a', 'the', '$x$', '. The', '.', '\n', '\n\n', '\\item ', '\\begin{lemma}\n', '\\end{equation}\n', 'word', ' ', '? \\cref{x}'];
      const make = (n) => Array.from({ length: n }, () => W[R(W.length)] + (R(2) ? ' ' : '')).join('');
      const edit = (s, k) => { while (k--) { const i = R(s.length + 1); s = s.slice(0, i) + (R(3) ? make(R(4)) : '') + s.slice(i + R(12)); } return s; };
      const all = (list, pick) => MERGE.text(list, Object.fromEntries(list.map((x, i) => [i, pick])));
      for (let i = 0; i < 4000; i++) {
        const b = make(R(60)), x = edit(b, R(4)), y = edit(b, R(4)), parts = MERGE.parts(b, x, y), wide = MERGE.sentences(parts);
        const whole = (list, who) => list.map((q) => MERGE.side(q, who)).join('');
        for (const who of ['was', 'mine', 'theirs']) eq(whole(wide, who), whole(parts, who), who + ' as before');
        eq(whole(wide, 'was'), b, 'the start');
        if (parts.every((q) => q.by !== 'clash')) eq(all(wide, 'mine'), all(parts, 'mine'), 'nothing to choose, nothing else');
      }
    },

    async 'settle: in Node, a full stop inside a displayed formula cuts no formula in two, however long it is'() {
      const row = '  \\mathsf{Adv}(A) &\\leq q_c \\cdot \\delta_1 + \\mathsf{Adv}(B) + 2^{-128} \\\\\n', long = row.repeat(14);
      for (const [open, close] of [['\\begin{equation}\n', '\\end{equation}'], ['\\[\n', '\\]'], ['\\begin{align*}\n' + long, '\\end{align*}']]) {
        const f = open + '  x \\leq q_c + \\delta_1 .\n' + close, base = `One is here. Then there are $B$ such that\n${f}\nThe next one. And more.\n`;
        const c = MERGE.sentences(MERGE.parts(base, base.replace('q_c + \\delta_1 .', '(q_c+1) + \\delta_1 .'), base.replace('q_c + \\delta_1 .', '2 q_c + \\delta_1 .'))).filter((p) => p.by === 'clash');
        eq(c.length, 1, 'one');
        for (const who of ['was', 'mine', 'theirs']) eq([c[0][who].includes(open), c[0][who].includes(close)].join(), 'true,true', `${who}: the formula is whole in ${open.slice(0, 16)}`);
      }
    },

    async 'settle: an equation both changed is drawn, with the signs that differ marked; of a table, the cells with their row and column'(env, page) {
      const table = '\\begin{table}\n\\caption{Cost.}\n\\begin{tabular}{l rr}\n\\toprule\nPlatform & $K_1$ & $K_2$ \\\\\n\\midrule\nDesktop & 118 & 62 \\\\\nLaptop & 131 & 70 \\\\\n\\bottomrule\n\\end{tabular}\n\\end{table}\n';
      const base = MAIN.replace('\\end{document}', () => `Then there is $B$ such that\n\\begin{equation}\n  a \\leq b + q_c \\cdot d + n .\n\\end{equation}\n\n${table}\n\\end{document}`);
      const make = (q, n) => base.replace('+ q_c', () => '+ ' + q).replace('118', n);
      env.write('main.tex', base); await page.eval('lastTyping = 0; RESUME.lastInput = 0');
      await page.waitFor(`FILES['main.tex'].text.includes('Desktop') && ORDER.some((s) => s.kind === 'table')`, 15000, 'the paper');
      await page.eval(`(() => { const t = FILES['main.tex'].text, put = (a, b) => ({ file: 'main.tex', from: t.indexOf(a), to: t.indexOf(a) + a.length, text: b }); applyEdits([put('q_c', '(q_c+1)'), put('118', '119')]); })()`);
      await sleep(400);
      eq(await page.eval(`FILES['main.tex'].text`), make('(q_c+1)', '119'), 'mine');
      env.write('main.tex', make('2 q_c', '120'));
      await refused(page); await go(page);
      const math = `[...document.querySelectorAll('.settle-card.co-open .settle-text')]`;
      eq(await page.eval(`${math}.map((x) => x.querySelectorAll('.katex-display').length + ' ' + !!x.querySelector('.bad, .katex-error') + ' ' + /begin/.test(x.innerText)).join()`), '1 false false,1 false false', 'both drawn');
      eq(await page.eval(`${math}.map((x) => [...x.querySelectorAll('.katex-html .d-ins')].map((y) => y.textContent.replace(/[^\\x20-\\x7e]/g, '')).join(' ')).join('|')`), '( +1)|2', 'the signs that differ, and no others');
      await page.key('F8');
      await page.waitFor(`document.querySelector('.settle-card.co-open .settle-cells')`, 3000, 'the table');
      eq(await page.eval(`[...document.querySelectorAll('.settle-card.co-open tr')].map((r) => [...r.children].map((c) => (c.querySelector('annotation') ? c.textContent.split(',')[0] + ', ' + c.querySelector('annotation').textContent : c.textContent)).join(' / ')).join('|')`), 'Cell / Yours / On disk|Desktop, K_1 / 119 / 120', 'the cell');
      hasNot(await text(page), 'toprule', 'no code');
      eq(await page.eval(`document.querySelector('.settle-cells .td-place').title`), 'Row 2, column 2', 'and where');
    },

    async 'settle: a table and an equation are not called sentences'(env, page) {
      const tab = (n) => `\\begin{tabular}{ll}\nA & ${n} \\\\\nB & 7 \\\\\n\\end{tabular}`, eqn = (x) => `\\begin{equation}\n  a = ${x}\n\\end{equation}`;
      const made = (n, x, w) => MAIN.replace('Final words', `\\begin{table}\n${tab(n)}\n\\caption{Numbers}\n\\end{table}\n\n${eqn(x)}\n\n${w} words`);
      env.write('main.tex', made(1, 'b', 'Final'));
      await page.waitFor(`FILES['main.tex'].text.includes('Numbers')`, 9000);
      const kinds = async (mine, theirs, want) => {
        await page.eval(`(() => { const p = MERGE.sentences(MERGE.parts(...${JSON.stringify([made(1, 'b', 'Final'), mine, theirs])})); CO.clash.files = [{ name: 'main.tex', parts: p, picks: {}, base: '', mine: ${JSON.stringify(mine)}, theirs: ${JSON.stringify(theirs)} }]; CO.show('settle'); CO.redraw(); })()`);
        has(await text(page), want);
      };
      await kinds(made(2, 'c', 'Last'), made(3, 'd', 'Closing'), 'Both changed 3 places, 3 left');
      await kinds(made(1, 'c', 'Final'), made(1, 'd', 'Final'), 'Both changed this equation');
      await kinds(made(2, 'b', 'Final'), made(3, 'b', 'Final'), 'Both changed this table');
      await kinds(made(1, 'b', 'Last'), made(1, 'b', 'Closing'), 'Both changed this sentence');
    },

    async 'settle: a refused save, both sentences in full, T takes the other; saved, both in History, Ctrl+Z gives mine back'(env, page) {
      start(env);
      await type(page, 'brown fox', ' quickly');
      await type(page, 'encryption schemes', ' and more');
      const mine = await page.eval(`FILES['main.tex'].text`);
      const theirs = MAIN.replace('brown fox', 'brown fox slowly').replace('Other papers', 'Some papers');
      env.write('main.tex', theirs); git(env.paper, MINA, 'commit', '-qam', 'Mina');
      await refused(page);
      eq(await said(page), 'Not saved: Mina changed main.tex. Nothing was written.', 'who');
      eq(await page.eval(`$('#banner .banner-act').textContent`), 'Go to the 1 clash', 'the button');
      await go(page);
      eq(await sides(page), 'The quick brown fox quickly jumps over the lazy dog. | The quick brown fox slowly jumps over the lazy dog.', 'both in full');
      eq(await page.eval(`[...document.querySelectorAll('.settle-card.co-open .d-ins')].map((x) => x.textContent.trim()).join()`), 'quickly,slowly', 'the changed words marked');
      has(await text(page), 'Take Mina\u2019s', 'by name');
      eq(await page.eval(`[...CSS.highlights.get('clash-now')].map(String).join()`), 'The quick brown fox quickly jumps over the lazy dog.', 'marked in the page');
      eq(env.read('main.tex'), theirs, 'nothing written');
      await page.key('t');
      await done(page);
      eq(env.read('main.tex'), theirs.replace('encryption schemes', 'encryption schemes and more'), 'hers there, and mine where only I wrote');
      eq(JSON.stringify(await kept(env, page)), JSON.stringify([[MINA, 'main.tex', theirs, mine]]), 'both in History');
      await page.waitFor(`$('#toasts').textContent.includes('Both versions are in History')`, 4000, 'said');
      await page.eval(`$('#doc').contains(document.activeElement) || document.activeElement.blur()`);
      await page.key('z', { ctrl: true });
      eq(await page.eval(`FILES['main.tex'].text`), mine, 'one step back');
    },

    async 'settle: K keeps mine, W writes it; a brace left open is not taken; F8 goes from one to the next; two files are saved at the end'(env, page) {
      await type(page, 'brown fox', ' quickly'); await type(page, 'Other papers', ' mine'); await type(page, 'text lives here', ' mine');
      const mine = await page.eval(`FILES['main.tex'].text`);
      const a = MAIN.replace('brown fox', 'brown fox slowly').replace('Other papers', 'Other papers theirs'), b = BODY.replace('lives here', 'lives here theirs');
      env.write('main.tex', a); env.write('sections/body.tex', b);
      await refused(page);
      eq(await page.eval(`$('#banner .banner-act').textContent`), 'Go to the 3 clashes', 'three');
      await go(page);
      has(await text(page), 'Both changed 3 sentences, 3 left', 'counted'); has(await text(page), 'Take the one on disk', 'no name is known');
      await page.key('F8');
      await page.waitFor(`document.activeElement.getAttribute('aria-label').startsWith('Related work')`, 3000, 'F8');
      await page.key('F8', { shift: true }); await focus(page);
      await page.key('k');
      await page.waitFor(`CO.settleCount() === 2 && document.activeElement.classList.contains('co-open')`, 3000, 'the next has the focus');
      eq(env.read('main.tex') + env.read('sections/body.tex'), a + b, 'nothing written before the last'); eq(await page.eval(`FILES['main.tex'].text`), mine, 'nor changed in the page');
      await page.key('w');
      await page.waitFor(`document.activeElement.tagName === 'TEXTAREA'`, 3000, 'the field');
      eq(await page.eval(`document.activeElement.value`), 'Other papers mine exist.', 'starts from mine');
      await page.key('a', { ctrl: true }); await page.type('Ours \\emph{exist.'); await page.key('Enter', { ctrl: true });
      await page.waitFor(`/lacks its other half/.test($('.settle-bad').textContent)`, 3000, 'said');
      await page.type('}'); await page.key('Enter', { ctrl: true });
      await page.waitFor(`CO.settleCount() === 1 && document.activeElement.classList.contains('co-open')`, 3000, 'the third');
      await page.key('Enter');
      await done(page);
      eq(env.read('main.tex'), a.replace('fox slowly', 'fox quickly').replace('Other papers theirs exist.', () => 'Ours \\emph{exist.}'), 'the first file');
      eq(env.read('sections/body.tex'), b, 'Enter is the dark button');
      eq((await kept(env, page)).length, 2, 'both files in History');
    },

    async 'settle: seen before a save: Esc leaves all as it was, the answer is an unsaved edit; the disk moves on meanwhile'(env, page) {
      await type(page, 'brown fox', ' quickly');
      const one = MAIN.replace('brown fox', 'brown fox slowly');
      env.write('main.tex', one); await page.eval('lastTyping = 0; RESUME.lastInput = 0');
      await page.waitFor(`STRIPS.shown === 'clash' && /^Go to the/.test($('#banner .banner-act').textContent)`, 12000, 'the strip');
      await go(page);
      await page.key('Escape');
      await page.waitFor(`!PANELS.shown && STRIPS.shown === 'clash'`, 3000, 'left');
      eq(env.read('main.tex'), one, 'nothing written');
      await go(page);
      const two = MAIN.replace('brown fox', 'brown fox at once');
      env.write('main.tex', two);
      await page.key('k');
      await page.waitFor(`/changed again meanwhile/.test($('#panel-coauthors .co-body').innerText)`, 6000, 'looked at again');
      has(await sides(page), 'fox at once jumps', 'as it is now');
      await focus(page); await page.key('k');
      await page.waitFor(`!PANELS.shown && !CO.settleCount()`, 6000, 'settled');
      eq(await page.eval(`FILES['main.tex'].text`), MAIN.replace('brown fox', 'brown fox quickly'), 'mine'); eq(env.read('main.tex'), two, 'not saved by itself');
      await page.save();
      eq(env.read('main.tex'), MAIN.replace('brown fox', 'brown fox quickly'), 'saved, and no second question');
    },

    async 'settle: Git: not committed here, then committed here; the merge has what was chosen and goes with the next Send'(env, page) {
      const r = shared(env);
      const waits = (t) => page.waitFor(`$('#panel-coauthors .co-body') && $('#panel-coauthors .co-body').innerText.includes(${JSON.stringify(t)}) && !CO.sent.busy`, 12000, 'the panel to show ' + t);
      const k = (key) => `js:[...document.querySelectorAll('#panel-coauthors [data-k]')].find((x) => x.dataset.k === ${JSON.stringify(key)})`;
      const get = async () => { await page.command('send'); await page.waitFor(`CO.git && !CO.sent.busy && !!document.querySelector('#panel-coauthors .send-card')`, 8000, 'Send'); await still(page); await page.click(k('fetch')); await waits('Mina sent changes'); await page.click(k('get')); await focus(page); };
      // edited here, saved, not committed
      r.sends(['brown fox', 'brown fox slowly'], ['Other papers', 'Some papers']);
      await type(page, 'brown fox', ' quickly'); await page.save();
      const mine = env.read('main.tex');
      await get();
      has(await sides(page), 'fox quickly jumps over the lazy dog. | The quick brown fox slowly', 'both');
      eq(env.read('main.tex'), mine, 'nothing written');
      await page.key('Escape'); await waits('changed the same words in main.tex');
      eq(env.read('main.tex'), mine, 'Esc changes nothing');
      await page.waitFor(`document.activeElement.classList.contains('send-card')`, 8000, 'the focus on the card of Send'); await page.key('Enter'); await focus(page);
      await page.key('k'); await waits('Send to');
      const now = MAIN.replace('brown fox', 'brown fox quickly').replace('Other papers', 'Some papers');
      eq(env.read('main.tex'), now, 'mine there, the rest hers');
      eq(git(env.paper, ANA, 'log', '-1', '--format=%an'), MINA, 'no commit of my own yet');
      eq(git(env.paper, ANA, 'status', '--porcelain', '--', 'main.tex'), 'M main.tex', 'to send');
      const h = await kept(env, page); eq(h.length + h[0][0], '1' + MINA, 'in History'); eq(h[0][3], mine, 'mine whole');
      // committed here
      await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(now)}`, 8000, 'the page');
      git(env.paper, ANA, 'commit', '-qam', 'Ana');
      r.sends(['fox slowly', 'fox at once']);
      await page.key('Escape');
      await get(); await page.key('t'); await waits('Send to');
      const end = now.replace('fox quickly', 'fox at once');
      eq(env.read('main.tex'), end, 'hers'); eq(git(env.paper, ANA, 'show', 'HEAD:main.tex'), end.trim(), 'in the merge');
      eq(git(env.paper, ANA, 'log', '-1', '--format=%P').split(' ').length, 2, 'a merge'); eq(git(env.paper, ANA, 'status', '--porcelain', '--', 'main.tex'), '', 'clean');
      await page.waitFor(`FILES['main.tex'].text === ${JSON.stringify(end)}`, 8000, 'the page');
      await page.waitFor(`$('#panel-coauthors').contains(document.activeElement)`, 8000, 'the focus in Send').catch(async (e) => { throw new Error(e.message + await page.eval(`document.activeElement.outerHTML.slice(0, 200) + $('#panel-coauthors').innerText + JSON.stringify(CO.sent)`)); }); await sleep(300);
      await page.eval(`document.activeElement.blur()`); await page.key('z', { ctrl: true });
      eq(await page.eval(`FILES['main.tex'].text`), now, 'Ctrl+Z gives my text back, as an edit');
      await page.key('y', { ctrl: true });
      eq(await page.eval(`FILES['main.tex'].text`), end, 'and Ctrl+Y the settled one');
      await page.command('send'); await waits('Send to'); await still(page); await page.click(k('send')); await waits('Sent to');
      eq(git(r.remote, ANA, 'show', 'main:main.tex'), end.trim(), 'sent');
    },
    async 'send: a click counts although the panel is drawn again while the mouse is down'(env, page) {
      shared(env);
      await page.command('send');
      await page.waitFor(`CO.git && !CO.sent.busy && !!document.querySelector('#panel-coauthors [data-k="fetch"]')`, 8000, 'Send');
      const b = JSON.parse(await page.eval(`(() => { const e = document.querySelector('#panel-coauthors [data-k="fetch"]'); e.scrollIntoView({ block: 'center' }); window.CLICKS = 0; document.addEventListener('click', (x) => { if (x.target.closest('[data-k="fetch"]')) window.CLICKS++; }, true); const r = e.getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()`));
      const mouse = (type) => page.send('Input.dispatchMouseEvent', { type, x: b[0], y: b[1], button: 'left', clickCount: 1 });
      await mouse('mousePressed');
      await page.eval(`window.OLD = document.querySelector('#panel-coauthors [data-k="fetch"]'); CO.redraw()`);
      await mouse('mouseReleased');
      eq(await page.eval(`window.CLICKS`), 1, 'the click');
      await page.waitFor(`!window.OLD.isConnected`, 4000, 'drawn again after it');
    },
  };
};
