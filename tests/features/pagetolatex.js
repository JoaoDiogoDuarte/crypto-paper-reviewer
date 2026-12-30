// What an edit on the page writes into the file: LaTeX an author would write,
// and a paper that still builds.
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
module.exports = ({ eq, has, hasNot, sleep }) => {
  const BASE = (pre = '\\usepackage{hyperref}\n', cls = 'article') => `\\documentclass{${cls}}\n\\usepackage{amsmath,amsthm,graphicx}\n${pre}\\newtheorem{theorem}{Theorem}\n\\begin{document}\n\\title{A title}\\author{A. B.}\\maketitle\n\\section{One}\\label{s:one}\nAlpha text here.\n\nBeta text \\emph{soft} here.\n\n\\begin{theorem}\\label{t:x}\nGamma words.\n\\end{theorem}\n\nDelta end here.\n\nOmega last.\n\\end{document}\n`;
  const open = async (env, page, src) => {
    await env.stopServer();
    env.write('main.tex', src);
    fs.writeFileSync(path.join(env.state, 'config.json'), JSON.stringify({ build: 'true' }));
    await env.startServer();
    await page.send('Page.navigate', { url: `http://127.0.0.1:${env.port}/` });
    await sleep(200);
    await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof AUXVER !== 'undefined' && AUXVER > 0 && typeof PANELS !== 'undefined'`, 15000, 'the page');
  };
  const builds = (env) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p2l-'));
    try {
      fs.writeFileSync(path.join(d, 'a.tex'), env.read('main.tex'));
      const out = cp.spawnSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'a.tex'], { cwd: d, timeout: 60000 });
      if (out.error) return;      // no LaTeX on this machine
      eq((/^!.*/m.exec(out.stdout.toString()) || [''])[0], '', 'the build');
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  };
  const save = async (page) => { await sleep(200); await page.save(); await sleep(200); };
  const pasted = async (env, page, plain, html, src = BASE()) => {
    await open(env, page, src);
    await page.select('Alpha text', 'end');
    await page.paste(plain, html ? { 'text/html': html } : {});
    await save(page);
    const t = env.read('main.tex');
    if (process.env.SHOW) console.log(t.slice(t.indexOf('Alpha'), t.indexOf('Beta')));
    return t;
  };
  return {
    async 'page to latex: typed symbols are the formulas an author writes'(env, page) {
      await open(env, page, BASE());
      const cases = { 'for x ≤ y and α ∈ ℤ': 'for $x \\le y$ and $\\alpha \\in \\mathbb{Z}$', 'a field 𝔽 of ℕ': 'a field $\\mathbb{F}$ of $\\mathbb{N}$', 'α≤β': '$\\alpha\\le\\beta$',
        'security → privacy': 'security $\\to$ privacy', 'the λ-bit key': 'the $\\lambda$-bit key', 'at −1 or 5 − 3': 'at $-1$ or $5 - 3$', 'f(x) ≤ 3': 'f(x) $\\le$ 3', 'n ≥ 3.': '$n \\ge 3$.',
        '∀ x ∈ ℝ': '$\\forall x \\in \\mathbb{R}$', 'by √n and √2': 'by $\\sqrt{n}$ and $\\sqrt{2}$', 'a = b': 'a = b', '𝒜 wins': '$\\mathcal{A}$ wins', 'steps ≤ words': 'steps $\\le$ words', 'λκ': '$\\lambda\\kappa$', 'αx': '$\\alpha$x', 'x₁ ≤ y²': '$x_1 \\le y^2$', '𝔽𝑞 of 2ⁿ⁻¹': '$\\mathbb{F}_q$ of $2^{n-1}$', 'at 2𝑛 − 1': 'at $2n - 1$', '5 m² wide': '5 m² wide', 'x\\_1 ≤ 3': 'x\\_1 $\\le$ 3' };
      for (const [t, want] of Object.entries(cases)) eq(await page.eval(`symbolsToLatex(${JSON.stringify(t)})`), want, t);
      eq(await page.eval(`symbolsToLatex('x ≤ y ≥ z', '≤')`), 'x ≤ y $\\ge$ z', 'the author\'s own stay');
      await page.select('Alpha text', 'end');
      await page.type(' for x ≤ y in ℕ and 𝔽 ⊨ ⌈n⌉ − 1 ✓ □');
      await save(page);
      const t = env.read('main.tex');
      has(t, 'for $x \\le y$ in $\\mathbb{N}$ and $\\mathbb{F}'); has(t, '\\usepackage{amssymb}\n\\begin{document}'.slice(0, 21));
      builds(env);
    },
    async 'page to latex: a symbol typed into a paper that has amssymb adds nothing to the preamble'(env, page) {
      await open(env, page, BASE('\\usepackage{amssymb}\n'));
      await page.select('Alpha text', 'end');
      await page.type(' in ℕ');
      await save(page);
      eq(env.read('main.tex'), BASE('\\usepackage{amssymb}\n').replace('Alpha text', 'Alpha text in $\\mathbb{N}$'));
    },
    async 'page to latex: a title and a formula written in a box, a decomposed accent and a thin space'(env, page) {
      await open(env, page, BASE());
      await page.click('.doctitle, #doc h1');
      await sleep(200);
      await page.key('End');
      await page.type(' of α ≤ β "well"');
      await page.key('Enter');
      await sleep(200);
      await page.select('Alpha text', 'end');
      await page.type(' cafe\u0301 at\u20093 a\u2011b ');
      await page.key('m', { ctrl: true });
      await sleep(300);
      await page.type('αx ∈ ℤ');
      await page.key('Enter');
      await save(page);
      const t = env.read('main.tex');
      has(t, "\\title{A title of $\\alpha \\le \\beta$ ``well''}"); has(t, 'café at 3 a-b $\\alpha x \\in \\mathbb{Z}$'); builds(env);
    },
    async 'page to latex: undo takes the symbol and its package back'(env, page) {
      await open(env, page, BASE());
      await page.select('Alpha text', 'end');
      await page.type(' ℕ');
      await sleep(400);
      await page.key('z', { ctrl: true });
      await save(page);
      eq(env.read('main.tex'), BASE());
    },
    async 'page to latex: a typed " opens or closes the quote'(env, page) {
      await open(env, page, BASE());
      await page.select('Gamma words', 'end');
      await page.typeKeys(' "in quotes" ("so")');
      await save(page);
      has(env.read('main.tex'), "Gamma words ``in quotes'' (``so'')."); builds(env);
      await open(env, page, BASE().replace('Gamma', 'Old "plain" Gamma'));
      await page.select('Gamma words', 'end');
      await page.typeKeys(' "new"');
      await save(page);
      has(env.read('main.tex'), 'Old "plain" Gamma words "new".', 'a paragraph with plain ones keeps to them');
    },
    async 'page to latex: a pasted link keeps its address'(env, page) {
      const html = '<p>See <a href="https://x.org/a_b?c=1&amp;d=%20#e">this <i>good</i> link</a>, <a href="#top">up</a>, <a href="javascript:alert(1)">no</a> and <a href="https://www.google.com/url?q=https://y.org/z&amp;sa=D">docs</a></p>';
      let t = await pasted(env, page, 'See this good link, up, no and docs', html);
      has(t, 'See \\href{https://x.org/a_b?c=1&d=\\%20\\#e}{this \\emph{good} link}, up, no and \\href{https://y.org/z}{docs}'); builds(env);
      t = await pasted(env, page, 'See [this](https://x.org/a) now');
      has(t, 'See \\href{https://x.org/a}{this} now');
      t = await pasted(env, page, 'See this good link', html, BASE(''));
      has(t, 'See this \\emph{good} link'); hasNot(t, '\\href');
      has(await page.eval(`[...document.querySelectorAll('.toast, #toast, [role=status]')].map((x) => x.textContent).join(' ')`), 'pasted without the address');
    },
    async 'page to latex: a web page with powers, indices, headings and code'(env, page) {
      const t = await pasted(env, page, 'x', '<h2>Head &amp; tail</h2><p>Take x<sub>1</sub>, a<sub>i</sub><sup>2</sup> and 2<sup>10</sup>, the 21<sup>st</sup> of ℤ<sub>q</sub>, 5 ≤ n.</p><blockquote>Quote 5%</blockquote><pre>if (a &lt; b) {\n  c_d\n}</pre>');
      has(t, '\\section{Head \\& tail}'); has(t, 'Take $x_1$, $a_i^{2}$ and $2^{10}$, the 21\\textsuperscript{st} of'); has(t, '$5 \\le n$');
      has(t, '\\end{verbatim}\nhere.'); builds(env);
    },
    async 'page to latex: a PDF, with ligatures, broken words and its own letters'(env, page) {
      const t = await pasted(env, page, 'The eﬃcient veri-\nﬁer picks 𝑥 ∈ 𝔽𝑞 and 𝑟 ← ℤ, so |𝑥| ≤ 2𝑛 − 1 “as\nsaid” in [3, §2].');
      has(t, 'efficient verifier'); has(t, '``as said'); has(t, '$x \\in \\mathbb{F}_q$'); has(t, '\\le 2n - 1$'); hasNot(t, '𝑥'); builds(env);
    },
    async 'page to latex: Word, with a list, bold words, a table and its own marks'(env, page) {
      const w = (n, m, t) => `<p class=MsoListParagraph style='margin-left:.5in;text-indent:-.25in;mso-list:l0 level${n} lfo1'><![if !supportLists]><span style='mso-list:Ignore'>${m}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>${t}<o:p></o:p></p>`;
      const t = await pasted(env, page, 'x', `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal {margin:0}</style></head><body><!--StartFragment--><h1>Our result<o:p></o:p></h1><p class=MsoNormal>We <b style='mso-bidi-font-weight:normal'>prove</b> it – with “care” &amp; 5% loss… at −3<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p>${w(1, '1.', 'first')}${w(2, 'a.', 'inner')}${w(1, '2.', 'second')}<table class=MsoTableGrid><tr><td><p class=MsoNormal><b>A</b></p></td><td><p class=MsoNormal>B</p></td></tr><tr><td><p class=MsoNormal>1</p></td><td><p class=MsoNormal>2_x</p></td></tr></table><!--EndFragment--></body></html>`);
      has(t, '\\section{Our result}'); has(t, 'We \\textbf{prove} it -- with ``care\'\' \\& 5\\% loss'); has(t, 'at $-3$'); has(t, '\\item second'); has(t, '1 & 2\\_x \\\\'); hasNot(t, 'mso'); builds(env);
    },
    async 'page to latex: bold over an emphasis, a footnote, a heading, a list in mid paragraph, a table'(env, page) {
      await open(env, page, BASE());
      await page.select('Beta', 'start');
      await page.key('End', { shift: true });
      if (process.env.SHOW) console.log(await page.eval(`JSON.stringify([getSelection().toString(), document.activeElement.className, getSelection().anchorNode.parentElement.className])`));
      await page.key('b', { ctrl: true });
      await save(page);
      has(env.read('main.tex'), '\\textbf{Beta text \\emph{soft} here.}');
      await page.select('Alpha text', 'end');
      await page.eval(`ACTION_DEFS.find((a) => a[0] === 'footnote')[4]()`);
      await sleep(400);
      await page.typeKeys('50% & "more"');
      await page.key('Enter', { ctrl: true });
      await save(page);
      if (process.env.SHOW) console.log(env.read('main.tex'));
      has(env.read('main.tex'), "Alpha text\\footnote{50\\% \\& ``more''} here.");
      await page.select('Delta end', 'end');
      await page.eval(`ACTION_DEFS.find((a) => a[0] === 'enumerate')[4]()`);
      await sleep(200);
      await page.typeKeys('first');
      await page.key('Enter');
      await page.typeKeys('second');
      await save(page);
      has(env.read('main.tex'), 'Delta end\n\\begin{enumerate}\n  \\item first\n  \\item second\n\\end{enumerate}\nhere.');
      builds(env);
    },
    async 'page to latex: a letter typed in any block changes that letter and nothing else'(env, page) {
      const src = BASE().replace('Omega last.', 'Old — dash, α as it is,  two  spaces and "plain" quotes, cafe\u0301 a\u2011b x\u2009y.\n\n\n\n%% a comment\n\\subsection*{Two  words $x$}\n\\begin{itemize}\n\\item[(a)]   eins\n\t\\item zwei % note\n\\end{itemize}\n\\begin{figure}[t]\n\\centering\n\\fbox{x}\n\\caption{A  caption~\\ref{t:x}\\label{f}}\n\\end{figure}\n{\\bf old} style \\textbf{ bold } \\\\\nline.\\footnote{Foot  note.}   \n\n\\begin{proof}[Of it]\nWords  \\dots  more\\end{proof}\nOmega last.');
      await open(env, page, src);
      const r = await page.eval(`(() => {
        const out = { bad: [], tried: 0 };
        for (const f of Object.values(FILES)) if (f.segs && f.segs.map((s) => s.src).join('') !== f.disk) out.bad.push('the pieces do not make the file');
        for (const s of ORDER) {
          if (!s.edit || !s.edit.isContentEditable) continue;
          const w = document.createTreeWalker(s.edit, NodeFilter.SHOW_TEXT);
          const texts = []; let t;
          while ((t = w.nextNode())) { const c = t.parentElement.closest('[data-src], [contenteditable=false]'); if ((!c || !s.edit.contains(c)) && /[A-Za-z]{2}/.test(t.data)) texts.push(t); }
          for (t of texts) {
            const was = t.data, k = /[A-Za-z]{2}/.exec(was).index + 1, f = FILES[s.file];
            t.data = was.slice(0, k) + 'Q' + was.slice(k);
            commit(); out.tried++;
            const from = f.segs.slice(0, f.segs.indexOf(s)).reduce((n, x) => n + x.src.length, 0), at = f.text.indexOf('Q', from);
            if (f.text.slice(0, at) + f.text.slice(at + 1) !== f.disk || at > from + s.src.length) out.bad.push([s.kind, s.src.slice(0, 80)]);
            t.data = was; flushEdits(); s.touched = false;
          }
        }
        commit();
        if (Object.values(FILES).some((f) => f.text !== f.disk)) out.bad.push('not back');
        return out;
      })()`);
      eq(JSON.stringify(r.bad), '[]', 'blocks changed beyond the letter');
      eq(r.tried > 12, true, 'places tried: ' + r.tried);
    },
  };
};
