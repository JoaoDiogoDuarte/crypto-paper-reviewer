// The checks of the panel Checks, without the page: they read the source and
// return findings.  Shared by the browser (global PaperChecks) and Node
// (module.exports), so that they can be measured on papers without a browser.
//
//   run({ files, main, resolve, theorems, bib, bibMissing, bbl, sty })
//     files: name -> text;  resolve: \input argument -> file;  bib, sty: name -> text
//   returns { findings, units, pairs, bounds }
//     finding: { kind, id, text, places: [{ file, at, end }], pair }   (`code` in text;
//     pair: the two units to compare; same: the two ways to write one thing,
//     [{ name, edits: [{ file, at, end, was, to }] or null, why }], see unused.js)
//     unit: a game to compare: { name, plain, lines, file, at, fam, idx }
(function (root) {
  'use strict';
  const L = typeof module !== 'undefined' && module.exports ? require('../latex.js') : root.LatexDoc;

  // Wrong whatever the author meant; the others are questions of style or of taste.
  const SERIOUS = new Set(['game-unset', 'game-oracle', 'game-set', 'proof-bound', 'proof-game', 'cite-undefined']);
  const KINDS = [
    ['Games', [
      ['game-unset', 'Variable used but not set'],
      ['game-oracle', 'Oracle named but not defined'],
      ['game-flag', 'Flag set but not used'],
      ['game-set', 'Set never initialised'],
      ['game-mark', 'Colour mark and real difference'],
    ]],
    ['Proofs', [
      ['proof-bound', 'Bound and game hops'],
      ['proof-game', 'Game that does not exist'],
      ['claim-noproof', 'Claim without proof'],
      ['label-unused', 'Never referred to'],
    ]],
    ['Notation and terms', [
      ['macro-bypass', 'Macro not used'],
      ['macro-same', 'Two macros for one symbol'],
      ['symbol-order', 'Used before it is introduced'],
      ['spelling', 'Two spellings of one term'],
      ['acronym', 'Acronym used before it is written out'],
      ['macro-unused', 'Unused macro'],
    ]],
    ['Citations', [
      ['cite-undefined', 'Citation without an entry'],
      ['cite-unused', 'Entry never cited'],
      ['cite-same', 'Two entries for one paper'],
    ]],
  ];

  // ------------------------------------------------------------ the source

  const blank = (s) => s.replace(/[^\n]/g, ' ');
  // Comments, verbatim text and \iffalse parts as spaces: same length.
  function mask(t) {
    t = t.replace(/\\verb\*?([^A-Za-z\s*])[^\n]*?\1|\\[^]|%[^\n]*/g, (m) => (m[0] === '%' || /^\\verb/.test(m) ? blank(m) : m));
    t = t.replace(/\\begin\{(comment|verbatim\*?|lstlisting|minted)\}[^]*?\\end\{\1\}/g, blank);
    return t.replace(/\\iffalse(?![A-Za-z])[^]*?\\fi(?![A-Za-z])/g, blank);
  }
  // The paper as one text, each file where it is read, and the way back.
  function flatten(files, main, resolve = {}) {
    const parts = [], seen = new Set();
    let text = '';
    const visit = (name) => {
      seen.add(name);
      const t = mask(files[name]);
      const push = (a, b) => { parts.push({ start: text.length, file: name, off: a }); text += t.slice(a, b); };
      let at = 0;
      for (const m of t.matchAll(/\\(?:input|include|subfile)\s*\{([^{}]*)\}|\\input\s+([^\s{}\\]+)/g)) {
        const arg = (m[1] || m[2]).trim();
        const f = [resolve[arg], arg, arg + '.tex'].find((n) => n && files[n] !== undefined);
        if (!f || seen.has(f)) continue;
        push(at, m.index);
        visit(f);
        at = m.index + m[0].length;
      }
      push(at, t.length);
    };
    visit(main);
    const end = text.indexOf('\\end{document}');
    if (end >= 0) text = text.slice(0, end);
    const place = (a, b = a) => {
      let lo = 0, hi = parts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (parts[mid].start <= a) lo = mid; else hi = mid - 1; }
      const p = parts[lo];
      return { file: p.file, at: p.off + a - p.start, end: p.off + b - p.start, pos: a };
    };
    return { text, place };
  }

  const skipSpace = (s, i) => { while (/\s/.test(s[i] || '')) i++; return i; };
  // The group at i (after spaces): { text, a, end }, or null
  function groupAt(s, i, open = '{') {
    i = skipSpace(s, i);
    if (s[i] !== open) return null;
    const e = L.groupEnd(s, i);
    return e < 0 ? null : { text: s.slice(i + 1, e - 1), a: i + 1, end: e };
  }

  // ------------------------------------------------------------ macros

  const DEF = /\\(?:(newcommand|renewcommand|providecommand|DeclareRobustCommand|newrobustcmd|DeclareMathOperator|newcommandx)\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))|((?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand)\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))|([egx]?def)\s*\\([A-Za-z@]+)([^{\n]*)(?=\{)|(let)\s*\\([A-Za-z@]+)\s*=?\s*(\\[A-Za-z@]+)|(DeclarePairedDelimiterX?|newcites|newtoggle|newif)\s*(?:\{\s*)?\\([A-Za-z@]+))/g;
  function readMacros(text) {
    const out = [];
    for (const m of text.matchAll(DEF)) {
      const d = { start: m.index, end: m.index + m[0].length, nargs: 0, body: null };
      let i = d.end;
      if (m[1]) {
        d.name = m[2] || m[3]; d.cmd = m[1];
        if (m[1] !== 'DeclareMathOperator') {
          const n = groupAt(text, i, '[');
          if (n) {
            d.nargs = +n.text || 0; i = n.end;
            const o = groupAt(text, i, '[');
            if (o) { d.opt = o.text; i = o.end; }
          }
        }
      } else if (m[4]) {
        d.name = m[5] || m[6]; d.cmd = m[4];
        const spec = groupAt(text, i);
        if (!spec) continue;
        d.nargs = (spec.text.match(/[mM]/g) || []).length;
        if (/[^m\s]/.test(spec.text)) d.odd = true;
        i = spec.end;
      } else if (m[7]) {
        d.name = m[8]; d.cmd = m[7]; d.nargs = (m[9].match(/#/g) || []).length;
        if (m[9].replace(/#\d|\s/g, '')) d.odd = true;
      } else if (m[10]) {
        d.name = m[11]; d.cmd = 'let'; d.body = m[12]; out.push(d); continue;
      } else { d.name = m[14]; d.cmd = m[13]; out.push(d); continue; }
      const b = groupAt(text, i);
      if (!b) continue;
      d.body = m[1] === 'DeclareMathOperator' ? `\\operatorname{${b.text}}` : b.text;
      d.bodyAt = b.a; d.end = b.end;
      out.push(d);
    }
    return out;
  }

  // The text with the paper's macros replaced by what they stand for.
  // names: a macro for a word (\sk for sk) stays one name, not s times k.
  function expander(macros, names = false) {
    const table = new Map();
    for (let m of macros) if (m.body !== null && !m.odd && m.body.length < 600 && !/\\(?:begingroup|setbox|csname|expandafter|def|futurelet|char)(?![A-Za-z])/.test(m.body)) {
      if (names && !m.nargs && /^\s*[A-Za-z]{2,}\s*$/.test(m.body)) m = { ...m, body: `\\mathit{${m.body.trim()}}` };
      table.set(m.name, m);
    }
    const arg = (s, i) => {
      i = skipSpace(s, i);
      if (s[i] === '{') { const g = groupAt(s, i); return g && { text: g.text, end: g.end }; }
      const m = /^(?:\\[A-Za-z@]+|\\.|[^\s}])/.exec(s.slice(i, i + 40));
      return m && { text: m[0], end: i + m[0].length };
    };
    const expand = (s, depth = 0) => {
      if (depth > 6 || !s.includes('\\')) return s;
      let out = '', at = 0;
      const re = /\\([A-Za-z@]+)|\\[^]/g;
      for (let m; (m = re.exec(s));) {
        const d = m[1] && table.get(m[1]);
        if (!d) continue;
        let i = m.index + m[0].length, ok = true;
        const args = [];
        for (let k = 0; k < d.nargs; k++) {
          if (!k && d.opt !== undefined) {
            const o = groupAt(s, i, '[');
            args.push(o ? o.text : d.opt);
            if (o) i = o.end;
            continue;
          }
          const a = arg(s, i);
          if (!a) { ok = false; break; }
          args.push(a.text); i = a.end;
        }
        if (!ok) continue;
        const body = d.body.replace(/#(\d)/g, (_, k) => args[k - 1] ?? '').replace(/\\xspace(?![A-Za-z])/g, '');
        out += s.slice(at, m.index) + expand(body, depth + 1);
        // (\A b after \mathcal{A}: the space that ended the name goes)
        at = i;
        if (/\\[A-Za-z]+$/.test(out) && /[A-Za-z]/.test(s[at] || '')) out += ' ';
        re.lastIndex = Math.max(i, m.index + 1);
        if (out.length > 20000) return s;
      }
      return out + s.slice(at);
    };
    return expand;
  }

  // ------------------------------------------------------------ tokens of maths

  const SPACING = /^\\(?:[,;:!>\s]|quad|qquad|left|right|middle|[bB]igg?[lrm]?|displaystyle|textstyle|limits|nolimits|thinspace|hspace|xspace|allowbreak|nonumber|notag|relax|mathstrut|strut)$/;
  const FONT = /^\\(?:math(?:cal|sf|rm|bf|bb|tt|frak|scr|it|normal|ds|bbm)|text(?:sf|sc|rm|tt|bf|it|normal|up)?|operatorname\*?|boldsymbol|bm|pmb|pcalgostyle|pcadvstyle|mbox)$/;
  // [{ s, a, b }]: commands, characters; a group of one token is that token
  function tokens(src, base = 0) {
    const raw = [];
    for (const m of src.matchAll(/\\[A-Za-z@]+\*?|\\[^]|#\d|[^\s~]/g)) {
      const s = m[0] === '\\operatorname*' ? '\\operatorname' : /^\\[A-Za-z@]+\*$/.test(m[0]) && !/hspace|vspace/.test(m[0]) ? null : m[0];
      if (s === null) { raw.push({ s: m[0].slice(0, -1), a: base + m.index, b: base + m.index + m[0].length - 1 }, { s: '*', a: base + m.index + m[0].length - 1, b: base + m.index + m[0].length }); continue; }
      if (SPACING.test(s)) continue;
      raw.push({ s, a: base + m.index, b: base + m.index + m[0].length });
    }
    const out = [];
    for (const t of raw) {
      out.push(t);
      const n = out.length;
      if (t.s === '}' && n >= 3 && out[n - 3].s === '{' && !/^[{}]$/.test(out[n - 2].s)) out.splice(n - 3, 3, { s: out[n - 2].s, a: out[n - 3].a, b: t.b });
    }
    return out;
  }
  const canon = (src) => tokens(src).map((t) => t.s).join('\u0001');
  // index just past the group or single token at i
  function unitEnd(tk, i) {
    if (!tk[i] || tk[i].s === '}') return i;
    if (tk[i].s !== '{') return i + 1;
    let d = 0;
    for (let k = i; k < tk.length; k++) { if (tk[k].s === '{') d++; else if (tk[k].s === '}' && --d === 0) return k + 1; }
    return tk.length;
  }
  // Where pattern p (with #1, #2 …) ends when it matches at i, or -1.
  function matchAt(p, tk, i, pi = 0) {
    for (; pi < p.length; pi++) {
      if (/^#\d$/.test(p[pi])) {
        const one = unitEnd(tk, i);
        if (one > i) { const e = matchAt(p, tk, one, pi + 1); if (e >= 0) return e; }
        if (pi && p[pi - 1] === '{') {   // {… #1 …}: up to the end of the group
          let d = 0;
          for (let k = i; k < tk.length && k < i + 80; k++) {
            if (d === 0 && tk[k].s === (p[pi + 1] || '}') && k > i) { const e = matchAt(p, tk, k, pi + 1); if (e >= 0) return e; }
            if (/^[{(]$/.test(tk[k].s)) d++;
            if (/^[})]$/.test(tk[k].s) && --d < 0) return -1;
          }
          return -1;
        }
        if (!p[pi + 1] || /^#/.test(p[pi + 1])) return -1;
        let d = 0;
        for (let k = i; k < tk.length && k < i + 80; k++) {
          if (d === 0 && k > i && tk[k].s === p[pi + 1]) return matchAt(p, tk, k, pi + 1);
          if (/^[{(]$/.test(tk[k].s)) d++;
          if (/^[})]$/.test(tk[k].s) && --d < 0) return -1;
        }
        return -1;
      }
      if (!tk[i] || tk[i].s !== p[pi]) return -1;
      i++;
    }
    return i;
  }

  // ------------------------------------------------------------ formulas and prose

  const MATH = 'equation|align|alignat|gather|multline|flalign|eqnarray|displaymath|math|dmath|IEEEeqnarray';
  function formulas(text, from) {
    const out = [];
    const re = new RegExp('\\\\begin\\{((?:' + MATH + ')\\*?)\\}|\\\\\\[|\\\\\\(|\\\\[^]|\\$\\$?', 'g');
    re.lastIndex = from;
    for (let m; (m = re.exec(text));) {
      let end, a = m.index + m[0].length, b;
      if (m[1]) { end = L.envEnd(text, m.index, m[1]); b = end - ('\\end{' + m[1] + '}').length; }
      else if (m[0] === '\\[') { b = text.indexOf('\\]', a); end = b < 0 ? -1 : b + 2; }
      else if (m[0] === '\\(') { b = text.indexOf('\\)', a); end = b < 0 ? -1 : b + 2; }
      else if (m[0][0] === '$') {
        const n = m[0].length;
        b = a;
        while (b < text.length && text[b] !== '$') b += text[b] === '\\' ? 2 : 1;
        end = b >= text.length ? -1 : b + n;
        if (b - a > 3000 || /\n\s*\n/.test(text.slice(a, b))) end = -1;    // a $ of something else
      } else continue;
      if (end < 0) continue;
      out.push({ start: m.index, a, b, end, src: text.slice(a, b), env: m[1] || null, display: !!m[1] || m[0] === '\\[' || m[0] === '$$' });
      re.lastIndex = end;
    }
    return out;
  }

  // Commands whose arguments are not text of the paper
  const DROP = /^(?:[A-Za-z]*ref(?:range)?|[A-Za-z]*cite[A-Za-z]*|nocite|label|url|href|path|includegraphics|input|include|bibliography(?:style)?|addbibresource|vspace|hspace|vskip|hskip|setlength|addtolength|setcounter|addtocounter|usepackage|pagestyle|thispagestyle|hyperlink|hypertarget|tag|color|definecolor|colorlet|texttt|lstinline|mintinline|email|institute|author|affiliation|orcid[A-Za-z]*|ccsdesc|keywords|index|glsadd|gls|acrshort|acs?|acp|thanks|todo|newtheorem|theoremstyle|crefname|Crefname|hypersetup|pdfbookmark|phantomsection|documentclass)$/;
  const NOT_PROSE = /^(?:tabular[x*]?|array|algorithmic|gameenv|algorithm2e|tikzpicture|lstlisting|minted|verbatim|thebibliography|pchstack|pcvstack|ccsxml|CCSXML|filecontents\*?|pseudocode|games|ecblock)$/;
  const HOLE = '\u0001';
  // The words of the paper; anything else is a run of HOLE: same length.
  function proseOf(text, from, forms) {
    const out = text.split('');
    const fill = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = HOLE; };
    fill(0, from);
    let f = 0;
    for (let i = from; i < text.length;) {
      while (f < forms.length && forms[f].start < i) f++;
      if (f < forms.length && forms[f].start === i) { fill(i, forms[f].end); i = forms[f].end; continue; }
      if (text[i] === '{' || text[i] === '}') { out[i] = '\u0002'; i++; continue; }
      if (text[i] !== '\\') { i++; continue; }
      const m = /^\\([A-Za-z@]+)\*?|^\\[^]/.exec(text.slice(i, i + 60));
      let e = i + (m ? m[0].length : 1);
      if (m && (m[1] === 'begin' || m[1] === 'end')) {
        const g = groupAt(text, e);
        if (g && m[1] === 'begin' && NOT_PROSE.test(g.text)) { const x = L.envEnd(text, i, g.text); if (x > 0) { fill(i, x); i = x; continue; } }
        if (g) e = g.end;
        for (let o; m[1] === 'begin' && text[e] === '[' && (o = groupAt(text, e, '['));) e = o.end;
      } else if (m && m[1] && (DROP.test(m[1]) || /^(?:procedure|pseudocode)/.test(m[1]))) {
        for (let o; (o = (text[e] === '[' && groupAt(text, e, '[')) || (text[e] === '{' && groupAt(text, e)));) e = o.end;
      } else if (m && m[1]) { const o = text[e] === '[' && groupAt(text, e, '['); if (o) e = o.end; }
      fill(i, e);
      i = e;
    }
    return out.join('');
  }

  // Environments of a kind, in order: { env, start, a, b, end }
  function envs(text, re, from = 0) {
    const out = [];
    const scan = /\\begin\s*\{([A-Za-z*]+)\}/g;
    scan.lastIndex = from;
    for (let m; (m = scan.exec(text));) {
      if (!re.test(m[1])) continue;
      const end = L.envEnd(text, m.index, m[1]);
      if (end > 0) out.push({ env: m[1], start: m.index, a: m.index + m[0].length, b: end - ('\\end{' + m[1] + '}').length, end });
    }
    return out;
  }

  // LaTeX as short plain text, for names in a list
  const GREEKS = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', cdot: '·', ldots: '…', dots: '…', cdots: '…', bot: '⊥', secpar: 'λ' };
  function plain(src) {
    return src.replace(/\\(?:v|h)?phantom\s*\{[^{}]*\}|\\(?:ensuremath|protect|xspace|displaystyle|pmb|relax)(?![A-Za-z])/g, ' ')
      .replace(/\\([A-Za-z]+)(?![A-Za-z])\s*/g, (m, n) => (GREEKS[n] ? GREEKS[n] : m)).replace(/\\label\s*\{[^{}]*\}/g, '').replace(/\\(?:begin|end)\s*\{[^{}]*\}/g, '')
      .replace(/\\operatorname\*?|\\(?:math|text)[a-z]*(?![A-Za-z])|\\(?:underline|emph|boldsymbol|bm|fbox|boxed|left|right|quad|qquad|centering|small|footnotesize|scriptsize|normalsize|bfseries|sffamily)(?![A-Za-z])/g, '')
      .replace(/\\(?:Statex|State|noindent|hfill)(?![A-Za-z])/g, '')
      .replace(/\\([A-Za-z]+)\s*/g, '$1 ').replace(/\\[,;:! ]/g, ' ').replace(/[\\${}]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // ------------------------------------------------------------ names of games

  // The numbered games that a piece of LaTeX (macros replaced) names:
  // [{ fam, idx, at }].  \mathsf{G}_{0}, Game 0, \mathbf{G}_{1-3}, G_0,…,G_4.
  const GAME_WORD = /^(?:Games?|Hybrids?|Hyb|Hy|Hybs|Experiments?|Exp|Expt|Exper|Worlds?)$/i;
  function mentions(src) {
    const s = src.replace(/\\(?:left|right|[,;:!]|xspace(?![A-Za-z]))/g, (m) => ' '.repeat(m.length));
    const out = [];
    const re = /(?:(\\(?:math|text)[a-z]+|\\operatorname|\\boldsymbol|\\bm)\s*\{\s*([A-Za-z]{1,10})\s*\}|(?<![\\A-Za-z])([A-Za-z]{1,10}))\s*\}?\s*(?:\$\s*)?_\s*(?:\{\s*(\d+)\s*(?:(?:-{1,3}|\\text\s*\{\s*-+\s*\}|\\dots|\\ldots|:)\s*(\d+)\s*)?\}|(\d))|(?<![A-Za-z\\])(Games?|Hybrids?|Experiments?)[\s~$]*(\d+)(?![\d.])(?:\s*(?:-{1,3}|to|and)\s*(\d+)(?![\d.]))?/g;
    for (const m of s.matchAll(re)) {
      const fam = m[7] ? m[7].toLowerCase().replace(/s$/, '') : (m[1] ? m[1] + ':' : '') + (m[2] || m[3]);
      const lo = +(m[4] ?? m[6] ?? m[8]), hi = +(m[5] ?? m[9] ?? lo);
      for (let k = lo; k <= Math.max(lo, Math.min(hi, lo + 40)); k++) out.push({ fam, idx: k, at: m.index, end: m.index + m[0].length });
    }
    // G_0 -- G_3, G_0, …, G_3: those between too
    const more = [];
    for (let k = 1; k < out.length; k++) {
      const a = out[k - 1], b = out[k];
      if (a.fam === b.fam && b.idx > a.idx + 1 && b.idx < a.idx + 41 && /^[\s$,{}]*(?:-{1,3}|\\(?:text|mbox)\s*\{\s*-+\s*\}|\\[lc]?dots[a-z]?|\\textendash|\u2013|to)[\s$,{}]*$/.test(s.slice(a.end, b.at)))
        for (let i = a.idx + 1; i < b.idx; i++) more.push({ ...b, idx: i });
    }
    return out.concat(more);
  }

  // ------------------------------------------------------------ marks in games

  const MARK1 = /^\\(?:hl|highlight|gamechange|pcbox|boxed|fbox|framebox|dbox|colorboxed|mathbox|markline|changed|gray|graybox|greybox|shaded|hly?)$/;
  // A line without its colours and boxes, and whether it has any
  function unmark(src) {
    let marked = false, s = src;
    s = s.replace(/\\(?:adjustbox|tcbox|tcboxmath)\s*(?:\{([^{}]*)\}|\[([^\]]*)\])(?=\s*\{)/g, (m, a, b) => (/color|frame|colback/i.test(a || b) ? '\\hl ' : m)).replace(/\\strut(?![A-Za-z])/g, '');
    for (let k = 0; k < 12; k++) {
      const m = /\\(textcolor|mathcolor|colorbox|mathcolorbox|fcolorbox|color|[A-Za-z]+)(?![A-Za-z])/g;
      let hit = null;
      for (let x; (x = m.exec(s));) {
        const one = MARK1.test('\\' + x[1]);
        if (!one && !/^(?:textcolor|mathcolor|colorbox|mathcolorbox|fcolorbox|color)$/.test(x[1])) continue;
        let i = x.index + x[0].length;
        for (let o; (o = groupAt(s, i, '['));) i = o.end;
        if (!one) { const c = groupAt(s, i); if (!c) continue; i = c.end; }
        if (x[1] === 'fcolorbox') { const c = groupAt(s, i); if (!c) continue; i = c.end; }
        if (x[1] === 'color') { hit = [x.index, i, '']; break; }
        const g = groupAt(s, i);
        if (!g) continue;
        hit = [x.index, g.end, '{' + g.text + '}'];
        break;
      }
      if (!hit) break;
      marked = true;
      s = s.slice(0, hit[0]) + hit[2] + s.slice(hit[1]);
    }
    return { text: s, marked };
  }

  // A family is one of games when its name says so, or when the title does.
  const isGame = (m, head) => { const n = m.fam.replace(/^.*:/, ''); return GAME_WORD.test(n) || /^(?:G|H|GG|HH)$/.test(n) || (/^[A-Z]/.test(n) && /game|hybrid|experiment/i.test(head)); };
  // the text without what stands in round brackets (the arguments), same length
  const noArgs = (s) => { let d = 0; return s.replace(/[^]/g, (c) => { if (c === '(') return d++ ? ' ' : c; if (c === ')') return --d > 0 ? ' ' : ((d = Math.max(0, d)), c); return d > 0 ? ' ' : c; }); };

  // Lines of a against lines of b: [[i or -1, j or -1, same]]; a removed and
  // an added line that stand at one place share a row.
  function align(a, b) {
    const n = a.length, m = b.length, t = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    const rows = [];
    let i = 0, j = 0, del = [], add = [];
    const flush = () => {
      for (let k = 0; k < Math.max(del.length, add.length); k++) rows.push([del[k] ?? -1, add[k] ?? -1, false]);
      del = []; add = [];
    };
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) { flush(); rows.push([i++, j++, true]); }
      else if (j >= m || (i < n && t[i + 1][j] >= t[i][j + 1])) del.push(i++);
      else add.push(j++);
    }
    flush();
    return rows;
  }

  // ------------------------------------------------------------ variables of games

  const GREEK = /^\\(?:var)?(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega|ell)$/;
  const DECO = /^\\(?:hat|widehat|tilde|widetilde|bar|overline|vec|dot|check|underline|mathring)$/;
  const CC_VARS = new Set(['\\pk', '\\sk', '\\vk', '\\ek', '\\dk', '\\key', '\\state']);
  // The names of a statement: { key, tex, call, font, word, sup } in order
  function atoms(tk) {
    const out = [];
    const read = (i) => {
      const s = tk[i].s;
      if (DECO.test(s) && tk[i + 1]) {
        if (tk[i + 1].s === '{') return null;
        const r = read(i + 1);
        return r && { ...r, key: s + r.key };
      }
      if (FONT.test(s)) {
        const e = unitEnd(tk, i + 1), inner = tk.slice(i + 1, e).map((t) => t.s).filter((x) => x !== '{' && x !== '}');
        if (!inner.length || inner.some((x) => x[0] === '\\' && x !== '\\_' && x !== '\\text')) return null;
        const w = inner.join('');
        return /^[A-Za-z][A-Za-z0-9\-_\\*']*$/.test(w) ? { key: s + ':' + w, font: s, word: w, end: e } : null;
      }
      if (/^[A-Za-z]$/.test(s)) {
        // two letters in a row are a word typed in maths, or a product: not known
        return { key: s, font: '', word: s, end: i + 1 };
      }
      if (GREEK.test(s) || CC_VARS.has(s)) return { key: s, font: '', word: s, end: i + 1 };
      return null;
    };
    for (let i = 0; i < tk.length;) {
      if (/^\\(?:text|mbox|label|ref|cref|Cref|cite|textbf|textrm|textnormal)$/.test(tk[i].s)) { i = Math.max(i + 1, unitEnd(tk, i + 1)); continue; }
      const r = read(i);
      if (!r) { i++; continue; }
      let e = r.end, key = r.key, sub = false, sup = null, no = null;
      for (;;) {
        const c = tk[e] && tk[e].s;
        if (c === "'") { key += "'"; e++; }
        else if (c === '^') {
          const x = unitEnd(tk, e + 1), inner = tk.slice(e + 1, x).map((t) => t.s).join('');
          if (/^\{?(?:\\?\*|\\ast|\\star|\\prime|\\dagger|')+\}?$/.test(inner)) key += inner.replace(/[{}]/g, '').replace(/\\prime/g, "'").replace(/\\ast|\\star/g, '*');
          else sup = tk.slice(e + 1, x);
          e = Math.max(e + 1, x);
        } else if (c === '_') { sub = true; const x = Math.max(e + 1, unitEnd(tk, e + 1)), n = tk.slice(e + 1, x).map((t) => t.s).join(''); if (/^\{?\d+\}?$/.test(n)) no = n.replace(/\D/g, ''); e = x; }
        else break;
      }
      const next = tk[e] && tk[e].s;
      out.push({ ...r, key, sub, no, sup, a: tk[i].a, call: next === '(', array: next === '[', at: i, end: e });
      i = e;
    }
    // runs of plain letters (Setup typed in maths) are words, not variables
    return out.filter((x, k) => !(x.font === '' && /^[A-Za-z]$/.test(x.word) && x.key.length === 1 && !x.sub &&
      ((out[k + 1] && out[k + 1].at === x.end && /^[A-Za-z]$/.test(out[k + 1].word)) || (out[k - 1] && out[k - 1].end === x.at && /^[A-Za-z]$/.test(out[k - 1].word)))));
  }

  // ------------------------------------------------------------ the checks

  function run(input) {
    const { files, main, resolve, theorems = {}, bib = {}, bibMissing = [], bbl = {}, sty = {} } = input;
    const findings = [], out = { findings, units: [], pairs: [], bounds: [] };
    if (!files || files[main] === undefined) return out;
    const { text, place } = flatten(files, main, resolve);
    const begin = text.indexOf('\\begin{document}');
    const from = begin < 0 ? 0 : begin + 16;
    // fix: { label, edits: [[from, to, text], ...] }, given only when every place is the text of one file
    const asEdits = (list) => {
      const edits = list.map(([a, b, to]) => { const p = place(a, b); return { file: p.file, at: p.at, end: p.end, was: text.slice(a, b), to }; }).filter((e) => e.was !== e.to);
      return edits.length && edits.every((e) => e.end - e.at === e.was.length && (files[e.file] || '').slice(e.at, e.end) === e.was) ? edits : null;
    };
    const add = (kind, id, msg, at, pair, fix, same) => {
      const places = (Array.isArray(at) ? at : [at]).map((p) => (Array.isArray(p) ? place(p[0], p[1]) : typeof p === 'number' ? place(p) : p));
      findings.push({ kind, id: kind + ':' + id, text: msg, places, ...(pair ? { pair } : {}) });
      if (same) findings[findings.length - 1].same = same.map((s) => { const edits = s.why ? null : asEdits(s.edits); return { name: s.name, edits, why: s.why || (edits ? '' : 'The places could not be told for sure') }; });
      if (!fix) return;
      const edits = fix.edits.map(([a, b, to]) => { const p = place(a, b); return { file: p.file, at: p.at, end: p.end, was: text.slice(a, b), to }; });
      if (edits.length && edits.every((e) => e.end - e.at === e.was.length && e.was !== e.to && (files[e.file] || '').slice(e.at, e.end) === e.was)) findings[findings.length - 1].fix = { label: fix.label, edits };
    };
    const macros = readMacros(text), styText = Object.values(sty).map(mask).join('\n');
    const known = macros.concat(readMacros(styText));
    const expand = expander(known), expandNames = expander(known, true);
    const forms = formulas(text, from);
    const prose = proseOf(text, from, forms);
    const inDef = (p) => macros.some((d) => p >= d.start && p < d.end);
    const heads = [...text.matchAll(/\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\]\s*)?(?=\{)/g)].filter((m) => m.index >= from).map((m) => {
      const g = groupAt(text, m.index + m[0].length);
      return g && { at: m.index, end: g.end, level: m[1], title: g.text };
    }).filter(Boolean);
    const appendixAt = (() => { const m = /\\(?:appendix|begin\{(?:sub)?appendices\})(?![A-Za-z])/.exec(text); return m ? m.index : Infinity; })();
    const abstracts = envs(text, /^(?:abstract|textabstract)$/, from).concat([...text.matchAll(/\\(?:abstract|maketitle|title|keywords)\s*(?=\{)/g)].filter((m) => m.index >= from).map((m) => {
      const g = groupAt(text, m.index + m[0].length); return { start: m.index, end: g ? g.end : m.index };
    }));
    const inAbstract = (p) => abstracts.some((e) => p >= e.start && p < e.end);
    // figures, and environments of the paper's own around one
    const wraps = [...text.matchAll(/\\(?:re)?newenvironment\*?\s*\{([A-Za-z]+)\}(?=[^]{0,300}?\\begin\{(?:figure|algorithm|table))/g)].map((m) => m[1]);
    const floats = envs(text, new RegExp('^(?:figure|table|algorithm|wrapfigure|sidewaysfigure|sidewaystable|subfigure|[a-z]+figure' + wraps.map((w) => '|' + w).join('') + ')\\*?$'), from);
    const floatOf = (p) => floats.find((e) => p >= e.start && p < e.end);
    const captionOf = (f) => {
      const m = f && /\\caption(?:of\s*\{[^{}]*\})?\*?\s*(?:\[[^\]]*\]\s*)?(?=\{)/.exec(text.slice(f.start, f.end));
      const g = m && groupAt(text, f.start + m.index + m[0].length);
      return g ? { text: g.text, a: g.a, end: g.end } : null;
    };
    const ctx = { text, place, from, add, macros, known, styText, expand, expandNames, forms, prose, inDef, heads, appendixAt, inAbstract, floats, floatOf, captionOf, theorems, bib, bibMissing, bbl, out };
    for (const check of [checkMacros, checkOrder, checkSpelling, checkAcronyms, checkCitations, checkLabels, checkClaims, checkGames, checkProofs]) {
      try { check(ctx); } catch (e) { (out.errors = out.errors || []).push(`${check.name}: ${e && e.stack}`); }
    }
    return out;
  }

  // ---- what may be put right with one click: the paper prints the same, or
  // one of two spellings is the rarer one
  function bypassFix(d, list, text) {
    if (d.nargs || d.cmd === 'DeclareMathOperator') return null;
    const maths = d.pattern.some((s) => /^\\math/.test(s));
    // a command takes the letter after it into its name, and in text the space
    const after = (c) => (/[A-Za-z]/.test(c) ? (maths ? ' ' : '{}') : !maths && /\s/.test(c) ? '{}' : '');
    return { label: `Write \\${d.name}`, edits: list.map((h) => [h.a, h.b, '\\' + d.name + after(text[h.b] || '')]) };
  }
  // hyphens and spaces as `like` has them, between the same letters; -ise or -ize
  function spelledLike(word, like) {
    const gaps = new Map();
    let n = 0;
    for (const m of like.matchAll(/([A-Za-z])|([^A-Za-z]+)/g)) if (m[1]) n++; else gaps.set(n, m[2] === '-' ? '-' : ' ');
    let out = '', k = 0;
    for (const m of word.matchAll(/([A-Za-z])|([^A-Za-z]+)/g)) {
      if (m[2]) { if (gaps.get(k) === ' ' && /^\s+$/.test(m[2])) { out += m[2]; gaps.delete(k); } continue; }
      if (k && gaps.has(k)) { out += gaps.get(k); gaps.delete(k); }
      out += m[1]; k++;
    }
    return out;
  }
  function spellingFix(key, list, prose) {
    const [most, least] = list, form = (p) => prose.slice(p.a, p.b);
    if (list.length !== 2 || most[1].length <= least[1].length) return null;
    const like = form(most[1][0]);
    let to;
    if (key[0] !== 'v') to = (w) => spelledLike(w, like);
    else if (most[0][0] === '-' && least[0][0] === '-') { const c = most[0] === '-ize' ? 'z' : 's'; to = (w) => w.replace(/i[sz](?=(?:e|es|ed|ing|ation|ations|er|ers)$)/i, (x) => x[0] + c); } else return null;
    const n = least[1].length;
    return { label: `Write “${clip(to(form(least[1][0])).replace(/\s+/g, ' '), 28)}”`, edits: least[1].map((p) => [p.a, p.b, to(form(p))]), n };
  }
  // each of the two spellings, written wherever another one stands
  function spellings(key, list, prose) {
    const form = (p) => prose.slice(p.a, p.b);
    return list.slice(0, 2).reverse().map((like) => {
      const sample = form(like[1][0]), name = '“' + clip(sample.replace(/\s+/g, ' ')) + '”';
      const to = (w) => {
        if (key[0] !== 'v') return spelledLike(w, sample);
        if (like[0][0] === '-') return w.replace(/i[sz](?=(?:e|es|ed|ing|ation|ations|er|ers)$)/i, (x) => x[0] + (x[1] < 'a' ? like[0][2].toUpperCase() : like[0][2]));
        const s = sample.toLowerCase();
        if (/^(?:behavi|col|fav|hon|neighb|endeav)ou?r/.test(s)) return w.replace(/ou?r/i, /our/.test(s) ? 'our' : 'or');
        if (/^(?:defen|offen|licen)[cs]/.test(s)) return w.replace(/[cs](?=es?$)/, s.replace(/es?$/, '').slice(-1));
        return w.replace(/l+(?=(?:ed|ing|er)$)/, /ll(?:ed|ing|er)$/.test(s) ? 'll' : 'l');
      };
      const edits = list.filter((x) => x !== like).flatMap((x) => x[1]).map((p) => [p.a, p.b, to(form(p))]);
      return edits.some(([a, b, t]) => t === prose.slice(a, b)) || /[A-Z]{2}/.test(sample) ? { name, why: 'Not every place can be spelled like this one' } : { name, edits };
    });
  }
  // the one key of the bibliography that is the same but for capitals and signs
  // (not one letter off: BR05 and BR06 are two papers)
  function citeFix(k, at, have) {
    const bare = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, ''), same = [...have].filter((x) => bare(x) === bare(k));
    return same.length === 1 && bare(k).length > 3 ? { label: `Cite ${same[0]}`, edits: at.map(([a, b]) => [a, b, same[0]]) } : null;
  }

  // \keep written wherever \drop stands, or why that would not print the same
  function oneMacro(keep, drop, { text, macros, known, forms, expand }) {
    const name = '\\' + keep.name, no = (why) => ({ name, why });
    for (const d of [keep, drop]) if (known.filter((x) => x.name === d.name).length > 1) return no(`\\${d.name} is defined more than once`);
    if (macros.some((x) => x.cmd === 'let' && [keep.name, drop.name].some((n) => x.body === '\\' + n))) return no('One of them has another name by \\let');
    if (keep.nargs !== drop.nargs || (keep.opt === undefined) !== (drop.opt === undefined) || (keep.opt || '') !== (drop.opt || '')) return no('They do not take the same arguments');
    const star = (d) => d.cmd === 'DeclareMathOperator' && /^\\DeclareMathOperator\*/.test(text.slice(d.start, d.start + 24));
    if (star(keep) !== star(drop)) return no('One of them takes its limits below it, the other beside it');
    const ensured = (d) => /^\s*\\ensuremath\s*\{[^]*\}\s*$/.test(d.body), bare = (d) => expand(d.body.replace(/^\s*\\ensuremath\s*\{([^]*)\}\s*$/, '$1'));
    const maths = (d) => ensured(d) || /\\(?:math|operatorname)|[_^]/.test(bare(d)), spaced = (d) => bare(d).replace(/(\\[A-Za-z]+)\s+/g, '$1').replace(/\s+/g, ' ');
    if (spaced(keep) !== spaced(drop) && !(maths(keep) && maths(drop) && !/\\(?:text|mbox)/.test(bare(keep) + bare(drop)))) return no('They differ in their spaces');
    // (positions in a .sty are below zero: those files are not changed)
    const at = drop.uses.filter((p) => p >= 0);
    if (!at.length) return no(`\\${drop.name} is used in a .sty file only`);
    // (what stands in the body of another macro is read only where that one is used)
    if (at.some((p) => p < keep.start && !macros.some((x) => p >= x.start && p < x.end && !/^[ex]def$/.test(x.cmd)))) return no(`${name} is defined only after \\${drop.name} is used`);
    if (ensured(drop) && !ensured(keep) && at.some((p) => !forms.some((f) => p >= f.start && p < f.end))) return no(`\\${drop.name} also stands outside formulas, where ${name} cannot`);
    return { name, edits: at.map((p) => [p, p + drop.name.length + 1, name]) };
  }

  // ---- notation
  const AUTHOR_NOTE = /\\(?:text)?color|\\todo|\\marginpar|\\footnote|\\sout|\\hl(?![A-Za-z])|\\marginnote|\\note/;
  function checkMacros(ctx) {
    const { text, from, add, macros, styText, expand, inDef } = ctx;
    const own = macros.filter((d) => /^(?:newcommand|providecommand|DeclareRobustCommand|newrobustcmd|DeclareMathOperator|def|NewDocumentCommand|newcommandx)$/.test(d.cmd) && d.body !== null && !d.name.includes('@') && !inOther(d, macros));
    const uses = new Map();
    const count = (t, base) => { for (const m of t.matchAll(/\\([A-Za-z@]+)/g)) { if (!uses.has(m[1])) uses.set(m[1], []); uses.get(m[1]).push(base + m.index); } };
    count(text, 0); count(styText, -1e9);
    // not where it is defined itself, nor in its own body
    const usesOf = (d) => (uses.get(d.name) || []).filter((p) => !macros.some((x) => x.name === d.name && p >= x.start && p < x.end));
    const names = new Set();
    const symbols = [];
    for (const d of own) {
      if (names.has(d.name)) continue;
      names.add(d.name);
      d.uses = usesOf(d);
      const body = d.body.replace(/^\s*\\ensuremath\s*\{([^]*)\}\s*(?:\\xspace)?\s*$/, '$1').replace(/\\xspace(?![A-Za-z])/g, '');
      const p = tokens(body).map((t) => t.s);
      d.pattern = p;
      const literal = body.replace(/\\[A-Za-z@]+|#\d/g, ' ');
      const hasFont = p.some((s, k) => FONT.test(s) && p[k + 1] && !/^#/.test(p[k + 1]) && !(p[k + 1] === '{' && /^#/.test(p[k + 2] || '')));
      const special = p.length && p.some((s) => s[0] === '\\') && !AUTHOR_NOTE.test(body) && !/\\(?:begin|def|if|cite|ref|label|def|the|csname)/.test(body) && !/\n\s*\n/.test(body) && !d.odd;
      if (special && p.length < 60 && (d.nargs ? hasFont && /[A-Za-z]{2}/.test(literal) : hasFont || p.length >= 5) && !/^#/.test(p[0])) symbols.push(d);
    }
    // typed out where a macro exists; the longest macro has the place
    const tk = tokens(text.slice(from), from), first = new Map(), hits = [];
    for (const d of symbols) { if (!first.has(d.pattern[0])) first.set(d.pattern[0], []); first.get(d.pattern[0]).push(d); }
    tk.forEach((t, i) => {
      for (const d of first.get(t.s) || []) {
        const e = matchAt(d.pattern, tk, i);
        if (e > i) hits.push({ d, a: t.a, b: tk[e - 1].b, i, e });
      }
    });
    hits.sort((x, y) => (y.e - y.i) - (x.e - x.i) || x.d.start - y.d.start);
    const taken = new Uint8Array(tk.length), by = new Map();
    for (const h of hits) {
      if (taken[h.i] || taken[h.e - 1]) continue;
      if (inDef(h.a) || h.d.start > h.a) continue;
      taken.fill(1, h.i, h.e);
      if (!by.has(h.d)) by.set(h.d, []);
      by.get(h.d).push(h);
    }
    for (const [d, list] of by) {
      list.sort((x, y) => x.a - y.a);
      const typed = text.slice(list[0].a, list[0].b).replace(/\s+/g, ' ');
      add('macro-bypass', d.name, `\`${clip(typed)}\` is typed out ${times(list.length)}, and \`\\${d.name}\` prints the same. Is \`\\${d.name}\` meant?`, list.map((h) => [h.a, h.b]), null, bypassFix(d, list, text));
    }
    // one symbol, two macros, both used
    const same = new Map();
    for (const d of own) {
      if (!d.uses || !d.uses.length || d.odd || AUTHOR_NOTE.test(d.body) || /^\s*(?:\\[A-Za-z]+|\d+)\s*$|\\(?:ref|cref|hyperref|autoref)/.test(d.body)) continue;
      const full = expand(d.body.replace(/^\s*\\ensuremath\s*\{([^]*)\}\s*$/, '$1')), c = canon(full);
      if (!/[A-Za-z0-9]/.test(full.replace(/\\[A-Za-z]+|#\d/g, '')) || c.length > 200) continue;
      if (!same.has(c)) same.set(c, []);
      same.get(c).push(d);
    }
    for (const list of same.values()) {
      if (list.length < 2) continue;
      const [a, ...rest] = list;
      const b = rest.find((x) => !x.body.includes('\\' + a.name) && !a.body.includes('\\' + x.name));
      if (!b) continue;
      add('macro-same', [a.name, b.name].sort().join('='), `\`\\${a.name}\` and \`\\${b.name}\` both print \`${clip(a.body.trim())}\`: are they one thing?`, [[a.start, a.end], [b.start, b.end]], null, null, [oneMacro(a, b, ctx), oneMacro(b, a, ctx)]);
    }
    for (const d of own) {
      if (!d.uses || d.uses.length || by.has(d) || AUTHOR_NOTE.test(d.body)) continue;
      if (d.cmd === 'def' && !/\\(?:math|text|operatorname|ensuremath|bm|boldsymbol)/.test(d.body)) continue;   // it may set a package
      add('macro-unused', d.name, `\`\\${d.name}\` is defined and never used.`, [[d.start, d.end]]);
    }
  }
  const inOther = (d, all) => all.some((x) => x !== d && x.start < d.start && d.start < x.end);
  const clip = (s, n = 60) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  // a formula in what a finding says; one that is cut stays LaTeX
  const formula = (tex) => { const t = tex.replace(/\s+/g, ' ').trim(); return t.length > 60 ? '`' + clip(t) + '`' : '`$' + t + '$`'; };
  const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times');

  // ---- a symbol of the paper used in a section before the one that introduces it
  const EARLY = /introduc|overview|contribution|related|technique|technical|result|outline|summary|organi[sz]ation|motivation|nutshell|background|comparison/i;
  function checkOrder({ text, from, add, macros, expand, forms, heads, inAbstract, floatOf, inDef }) {
    const sections = heads.filter((h) => /^(?:chapter|section)$/.test(h.level));
    if (sections.length < 2) return;
    const sectionOf = (p) => { let k = -1; while (k + 1 < sections.length && sections[k + 1].at <= p) k++; return k; };
    const uses = new Map();
    for (const f of forms) for (const m of f.src.matchAll(/\\([A-Za-z]+)/g)) { if (!uses.has(m[1])) uses.set(m[1], []); uses.get(m[1]).push({ f, p: f.a + m.index, lead: !f.src.slice(0, m.index).trim() }); }
    const seen = new Set();
    for (const d of macros) {
      if (d.nargs || d.body === null || seen.has(d.name) || !uses.has(d.name)) continue;
      seen.add(d.name);
      if (!/^\s*(?:\\ensuremath\s*\{)?\s*\\(?:math(?:cal|sf|bb|bf|frak|scr|tt)|operatorname)(?![A-Za-z])/.test(expand(d.body))) continue;
      const all = uses.get(d.name).filter((u) => !inDef(u.p));
      const intro = all.filter((u) => {
        if (!u.lead) return false;
        const before = text.slice(Math.max(from, u.f.start - 60), u.f.start), after = text.slice(u.f.end, u.f.end + 40);
        return (/\b[Ll]et\s+$/.test(before) && /^\s*(?:be|denote)\b/.test(after)) || /^\s*(?:denotes|stands for|is defined (?:as|to be))\b/.test(after) ||
          (/\b[Ww]rite\s+$/.test(before) && /^\s*for\b/.test(after)) || /\b(?:denoted?|denoting)\s+(?:it\s+|them\s+|this\s+)?by\s+$/.test(before);
      });
      if (intro.length !== 1) continue;
      const at = sectionOf(intro[0].p);
      const early = all.filter((u) => u.p < intro[0].p && !inAbstract(u.p) && !floatOf(u.p) && sectionOf(u.p) >= 0 && sectionOf(u.p) < at && !EARLY.test(sections[sectionOf(u.p)].title));
      if (!early.length || early.length > 12) continue;
      // “an algorithm $\F$”, “the set $\R$”: said there what it is
      if (/\b(?:an?|the|some|any|every|each|all|of|for)\s+(?:[\w-]+\s+){1,4}$/i.test(text.slice(Math.max(from, early[0].f.start - 60), early[0].f.start).replace(/~/g, ' '))) continue;
      add('symbol-order', d.name, `\`\\${d.name}\` is used in “${clip(plain(sections[sectionOf(early[0].p)].title), 40)}”. Is it introduced only in “${clip(plain(sections[at].title), 40)}”?`, [[early[0].p, early[0].p + d.name.length + 1], [intro[0].p, intro[0].p + d.name.length + 1]]);
    }
  }

  // ---- two spellings of one term
  const STOP = new Set('a an and are as at be been but by can does for from had has have if in into is it its may more must not of on or our over per same so such than that the their then there these they this those to under up us was we were when where which while who whose will with within without would via using used one two all any each'.split(' '));
  const stem = (w) => w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
  function checkSpelling({ prose, add }) {
    const lower = prose.toLowerCase();
    const words = [];      // [{ w, a, b, gap }]  gap: what stands before it
    let last = 0;
    for (const m of lower.matchAll(/[a-z]+(?:-[a-z]+)*/g)) { words.push({ w: m[0], a: m.index, b: m.index + m[0].length, gap: lower.slice(last, m.index) }); last = m.index + m[0].length; }
    const by = new Map();
    const put = (key, form, p) => { if (!by.has(key)) by.set(key, new Map()); const t = by.get(key); if (!t.has(form)) t.set(form, []); t.get(form).push(p); };
    const near = (k) => words[k] && /^[ \t]*\n?[ \t]*$/.test(words[k].gap) && words[k].gap !== '';
    const hyphened = new Set(words.filter((x) => x.w.includes('-') && !/(?:^|-)[a-z]$|^[a-z]-|ly-/.test(x.w)).map((x) => x.w));
    const joined = new Map();
    for (const h of hyphened) joined.set(h.replace(/-/g, ''), h);
    const spaced = new Map();
    for (const h of hyphened) spaced.set(h.replace(/-/g, ' '), h);
    const longest = Math.max(1, ...[...hyphened].map((h) => h.split('-').length));
    const doubtful = /^(?:non|pre|post|re|co|sub|anti|multi|semi|pseudo|super|inter|intra|cyber|crypto|meta|over|under|hyper|quasi|counter)-/;
    const code = (x) => /[a-z][A-Z]|[A-Z]{2}/.test(prose.slice(x.a, x.b));
    words.forEach((x, k) => {
      if (hyphened.has(x.w)) {
        if (x.w.replace(/-/g, '').length >= 6 && !code(x)) put('j:' + stem(x.w.replace(/-/g, '')), stem(x.w), x);
        if (near(k + 1) && !STOP.has(words[k + 1].w) && !words[k + 1].w.includes('-')) put('s:' + x.w.replace(/-/g, ' ') + ' ' + stem(words[k + 1].w), x.w + ' ' + stem(words[k + 1].w), { a: x.a, b: words[k + 1].b });
        return;
      }
      const j = joined.get(x.w) || joined.get(stem(x.w));
      if (j && x.w.length >= 6 && !code(x)) put('j:' + stem(x.w), stem(x.w), x);
      let s = x.w;
      for (let n = 1; n < longest && near(k + n) && !words[k + n].w.includes('-'); n++) {
        s += ' ' + words[k + n].w;
        const h = spaced.get(s), next = words[k + n + 1];
        if (!h || STOP.has(x.w) || doubtful.test(h)) continue;
        if (near(k + n + 1) && !STOP.has(next.w) && !next.w.includes('-')) put('s:' + s + ' ' + stem(next.w), s + ' ' + stem(next.w), { a: x.a, b: next.b });
      }
      // British and American forms of one word
      let v = x.w;
      if (/^[a-z]{3,}i[sz](?:e|es|ed|ing|ation|ations|er|ers)$/.test(v)) v = v.replace(/i[sz](?=(?:e|es|ed|ing|ation|ations|er|ers)$)/, 'iz');
      else if (/^(?:model|label|signal|cancel|channel|tunnel|level)l?(?:ed|ing|er)$/.test(v)) v = v.replace(/ll?(ed|ing|er)$/, 'l$1');
      else if (/^(?:behavi|col|fav|hon|neighb|endeav)ou?r/.test(v)) v = v.replace(/ou?r/, 'or');
      else if (/^(?:defen|offen|licen)[cs]es?$/.test(v)) v = v.replace(/[cs](es?)$/, 's$1');
      else return;
      put('v:' + v.replace(/(?:es|ed|ing|ations?|ers?|e)$/, ''), /iz(?:e|es|ed|ing|ation|ations|er|ers)$/.test(v) ? (/iz/.test(x.w.slice(-8)) ? '-ize' : '-ise') : x.w, x);
    });
    for (const [key, forms] of by) {
      if (forms.size < 2) continue;
      const list = [...forms].sort((x, y) => y[1].length - x[1].length);
      const [most, least] = list;
      if (key[0] === 'v' && list.length === 2 && most[0][0] !== '-' && most[0].replace(/(?:ed|ing|ers?|s)$/, '') === least[0].replace(/(?:ed|ing|ers?|s)$/, '')) continue;
      const show = (f) => clip(prose.slice(f[1][0].a, f[1][0].b).replace(/\s+/g, ' '));
      add('spelling', key.slice(2), `“${show(least)}” (${times(least[1].length)}) and “${show(most)}” (${times(most[1].length)}): one term, two spellings?`, least[1].concat(most[1].slice(0, 1)).map((p) => [p.a, p.b]), null, spellingFix(key, list, prose), spellings(key, list, prose));
    }
  }

  // ---- acronyms
  function checkAcronyms({ prose, from, add, heads, inAbstract, floatOf }) {
    const inHead = (p) => heads.some((h) => p >= h.at && p < h.end);
    const defs = new Map();
    const plainWords = (s) => s.replace(/[\u0001\u0002]+/g, ' ').trim().split(/[\s-]+/).filter(Boolean);
    const fits = (acr, words) => {      // the initials, or letters of the words in order
      const c = acr.replace(/[^A-Za-z]/g, '').toLowerCase().split('');
      if (!words.length || words[0][0].toLowerCase() !== c[0]) return false;
      const s = words.join(' ').toLowerCase();
      let i = -1;
      for (const x of c) { i = s.indexOf(x, i + 1); if (i < 0) return false; }
      return words.filter((w) => c.includes(w[0].toLowerCase())).length >= Math.min(2, c.length - 1);
    };
    for (const m of prose.matchAll(/\(\u0002*([A-Z][A-Za-z]*[A-Z][A-Za-z]*?)s?\u0002*\)/g)) {
      if (m.index < from || inAbstract(m.index) || m[1].length < 2) continue;
      const before = prose.slice(Math.max(from, m.index - 120), m.index).split(/[.;:()\u0001]|\n\s*\n/).pop();
      const w = plainWords(before);
      let ok = false;
      for (let n = 2; n <= Math.min(w.length, m[1].length + 3) && !ok; n++) ok = fits(m[1], w.slice(-n)) && w.slice(-n).some((x) => /^[a-z]/i.test(x));
      if (ok && !defs.has(m[1])) defs.set(m[1], { at: m.index, long: before.replace(/[\u0001\u0002\s]+/g, ' ').trim() });
    }
    for (const [acr, d] of defs) {
      const early = [];
      for (const m of prose.matchAll(new RegExp('(?<![\\w\\-/])' + acr + 's?(?![\\w\\-/])', 'g'))) {
        if (m.index >= d.at) break;
        if (m.index < from || inAbstract(m.index) || inHead(m.index) || floatOf(m.index)) continue;
        early.push([m.index, m.index + m[0].length]);
      }
      if (!early.length || floatOf(d.at)) continue;
      const long = early.length > 1 ? `${times(early.length)} ` : '';
      add('acronym', acr, `“${acr}” is used ${long}before the place that writes it out.`, early.concat([[d.at + 1, d.at + 1 + acr.length]]));
    }
  }

  // ---- citations
  function readBib(src) {
    const out = [], uses = new Set();
    const re = /(?<=^[ \t]*|[})][ \t]*)@\s*([A-Za-z]+)\s*[{(]\s*([^\s,{}()"]+)\s*,/gm;
    for (const m of src.matchAll(re)) if (!/^(?:comment|string|preamble)$/i.test(m[1])) out.push({ key: m[2], at: m.index, end: m.index + m[0].length, set: /^(?:set|xdata)$/i.test(m[1]) });
    for (const m of src.matchAll(/\b(?:crossref|xref|xdata|related|entryset|ids)\s*=\s*[{"]([^}"]*)[}"]/gi)) for (const k of m[1].split(',')) uses.add(k.trim());
    return { entries: out, uses };
  }
  const CITE = /\\(?!nocitation|citation)(?:[A-Za-z]*cite[A-Za-z]*)\*?(?:\s*\[(?:[^\]{}]|\{[^{}]*\})*\]){0,2}\s*\{([^{}]*)\}/g;
  function checkCitations({ text, from, add, inDef, bib, bibMissing, bbl }) {
    const cited = new Map();
    let star = false;
    for (const m of text.matchAll(CITE)) {
      if (/^\\(?:citestyle|citeform|newcites|DeclareCite)/.test(m[0]) || m[1].includes('#')) continue;
      const base = m.index + m[0].length - 1 - m[1].length;
      let i = 0;
      for (const part of m[1].split(',')) {
        const k = part.trim(), a = base + i + part.indexOf(k);
        i += part.length + 1;
        if (!k) continue;
        if (k === '*') { star = true; continue; }
        if (!cited.has(k)) cited.set(k, []);
        if (!/^\\nocite/.test(m[0]) && !inDef(m.index)) cited.get(k).push([a, a + k.length]);
      }
    }
    const have = new Set(Object.keys(bbl)), low = new Set();
    for (const m of text.matchAll(/\\bibitem\s*(?:\[(?:[^\[\]{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\])?\s*\{([^{}]*)\}/g)) have.add(m[1].trim());
    let sources = have.size;
    const all = Object.entries(bib).map(([file, t]) => ({ file, ...readBib(t) }));
    for (const b of all) { sources += b.entries.length; for (const e of b.entries) have.add(e.key); for (const k of b.uses) have.add(k); }
    for (const k of have) low.add(k.toLowerCase());
    if (sources && !bibMissing.length) for (const [k, at] of cited) {
      if (!at.length || low.has(k.toLowerCase())) continue;
      add('cite-undefined', k, `\`${k}\` is cited ${times(at.length)}, and the bibliography has no entry of that name.`, at, null, citeFix(k, at, have));
    }
    if (star) return;
    const lowCited = new Set([...cited.keys()].map((k) => k.toLowerCase()));
    for (const b of all) {
      const free = b.entries.filter((e) => !e.set && !lowCited.has(e.key.toLowerCase()) && !b.uses.has(e.key));
      // a collection shared by many papers is not this paper's list
      if (b.entries.length > 60 && free.length > b.entries.length * 0.6) continue;
      for (const e of free) add('cite-unused', e.key, `\`${e.key}\` is in the bibliography and never cited.`, [{ file: b.file, at: e.at, end: e.end }]);
    }
    // two entries with one DOI, or with one title and one year
    const byKey = new Map(), group = new Map();
    for (const b of all) for (const e of b.entries) byKey.set(e.key, byKey.has(e.key) ? null : { ...e, file: b.file });
    for (const [k, e] of byKey) {
      if (!e || e.set || !cited.has(k)) continue;
      const f = bibFields(bib[e.file], e.at), t = (f.title || '').replace(/\\[A-Za-z]+|[^A-Za-z0-9]/g, '').toLowerCase(), doi = (f.doi || '').replace(/^.*?(?=10\.)/, '').toLowerCase();
      if (/crossref/.test(Object.keys(f).join()) && !f.year) continue;
      const who = (f.author || '').replace(/[^A-Za-z]/g, '').toLowerCase().split('').sort().join('');
      for (const id of [doi && 'd ' + doi, t.length > 14 && f.year && who && `t ${t} ${f.year.trim()} ${who}`]) if (id) { if (!group.has(id)) group.set(id, new Set()); group.get(id).add(k); }
    }
    const told = new Set();
    for (const set of group.values()) {
      const [a, b] = [...set];
      if (!b || told.has(a + '=' + b)) continue;
      told.add(a + '=' + b);
      const pos = (k) => { const e = byKey.get(k); return { file: e.file, at: e.at, end: e.end }; };
      add('cite-same', [a, b].sort().join('='), `\`${a}\` and \`${b}\` look like one paper in the bibliography. Are they?`, [pos(a), pos(b)], null, null, [oneKey(a, b, text), oneKey(b, a, text)]);
    }
    void from;
  }
  // keep cited wherever drop is; where both are cited together, once
  function oneKey(keep, drop, text) {
    const edits = [];
    for (const m of text.matchAll(CITE)) {
      if (/^\\(?:citestyle|citeform|newcites|DeclareCite)/.test(m[0]) || m[1].includes('#')) continue;
      const base = m.index + m[0].length - 1 - m[1].length, parts = [];
      let i = 0, there = false;
      for (const p of m[1].split(',')) { parts.push({ from: i, to: i + p.length, key: p.trim(), at: i + p.indexOf(p.trim()) }); i += p.length + 1; }
      there = parts.some((p) => p.key === keep);
      parts.forEach((p, n) => {
        if (p.key !== drop) return;
        if (!there) { edits.push([base + p.at, base + p.at + drop.length, keep]); there = true; return; }
        if (n) edits.push([base + p.from - 1, base + p.at + drop.length, '']);
        else edits.push([base + p.at, base + parts[1].at, '']);
      });
    }
    return edits.length ? { name: keep, edits } : { name: keep, why: `${drop} is not cited in the text` };
  }
  // The end of the entry of a .bib that starts at `at`, or -1.  BibTeX counts
  // every brace, one after a \ as well, and an entry in ( ) ends at its ).
  function entryEnd(src, at) {
    const m = /^@\s*[A-Za-z]+\s*([{(])/.exec(src.slice(at, at + 200));
    if (!m) return -1;
    let d = 0;
    for (let i = at + m[0].length; i < src.length; i++) {
      const c = src[i];
      if (c === '{') d++;
      else if (c === '}') { if (d) d--; else return m[1] === '{' ? i + 1 : -1; }
      else if (c === ')' && !d && m[1] === '(') return i + 1;
      else if (c === '@' && /^@\s*[A-Za-z]+\s*[{(]\s*[^\s,{}()"=]+\s*,/.test(src.slice(i, i + 300)) && /(?:^|\n)[ \t]*$/.test(src.slice(Math.max(at, i - 80), i))) return -1;     // (a brace is missing: the next entry began)
    }
    return -1;
  }
  function bibFields(src, at) {
    const end = entryEnd(src, at), out = {};
    if (end < 0) return out;
    const t = src.slice(at, end);
    for (const m of t.matchAll(/[,\s]([A-Za-z]+)\s*=\s*/g)) {
      const i = m.index + m[0].length, k = m[1].toLowerCase();
      if (out[k] !== undefined) continue;
      if (t[i] === '{') { const g = groupAt(t, i); if (g) out[k] = g.text; }
      else if (t[i] === '"') { const e = t.indexOf('"', i + 1); if (e > 0) out[k] = t.slice(i + 1, e); }
      else out[k] = (/^[^,\s}]+/.exec(t.slice(i)) || [''])[0];
    }
    return out;
  }

  // ---- labels
  const CLAIM = /theorem|lemma|proposition|corollary|claim|^thm|^lem|^prop|^cor$/i;
  function claimName(env, theorems) {
    const t = theorems[env] || theorems[env.replace(/\*$/, '')];
    const n = t && t.name ? plain(t.name) : '';
    const m = /theorem|lemma|proposition|corollary|claim/i.exec(n) || /theorem|lemma|proposition|corollary|claim|^thm|^lem|^prop(?!erty)|^cor$/i.exec(env);
    if (!m) return null;
    const w = m[0].toLowerCase();
    return { thm: 'theorem', lem: 'lemma', prop: 'proposition', cor: 'corollary' }[w] || w;
  }
  const cap = (w) => w[0].toUpperCase() + w.slice(1);
  function claimsOf(ctx) {
    if (ctx.claims) return ctx.claims;
    const { text, from, theorems } = ctx;
    const out = [];
    for (const e of envs(text, /^(?!proof|.*proof)[A-Za-z]+\*?$/, from)) {
      let env = e.env, a = e.a;
      if (/^restatable\*?$/.test(env)) {
        const o = text[a] === '[' ? groupAt(text, a, '[') : null;
        const g = groupAt(text, o ? o.end : a), g2 = g && groupAt(text, g.end);
        if (!g) continue;
        env = g.text.trim(); a = g2 ? g2.end : g.end;
        e.opt = o ? o.text : ''; e.restated = g2 ? g2.text.trim() : null;
      } else if (!CLAIM.test(env) && !theorems[env]) continue;
      const what = claimName(env, theorems);
      if (!what) continue;
      if (e.opt === undefined) { const o = groupAt(text, a, '['); e.opt = o ? o.text : ''; }
      const l = /\\label\s*\{([^{}]*)\}/.exec(text.slice(e.start, e.end));
      out.push({ ...e, what, label: l ? l[1].trim() : null, body: text.slice(a, e.b), bodyAt: a });
    }
    return (ctx.claims = out);
  }
  function checkLabels(ctx) {
    const { text, from, add, forms, floats, styText } = ctx;
    // every name in braces that is not a \label counts as a reference: the
    // paper may refer with macros of its own (\figref{one} for fig:one)
    const used = new Set();
    for (const m of (text + '\n' + styText).matchAll(/\\([A-Za-z@]+)\*?\s*(?:\[[^\]]*\]\s*)*((?:\{[^{}]*\}\s*){1,3})/g)) {
      if (/^(?:label|begin|end|bibitem|input|include)$/.test(m[1])) continue;
      for (const g of m[2].matchAll(/\{([^{}]*)\}/g)) for (const k of g[1].split(',')) used.add(k.trim());
    }
    for (const m of text.matchAll(/\\hyperref\s*\[([^\]]*)\]/g)) used.add(m[1].trim());
    const byRef = /#\d/.test([...used].join(' '));
    const refers = (l) => used.has(l) || (byRef && l.includes(':') && used.has(l.slice(l.indexOf(':') + 1)));
    const name = (l) => `\`${l}\``;
    for (const f of floats) {
      const src = text.slice(f.start, f.end);
      if (/^sub/.test(f.env) || !/\\caption/.test(src)) continue;
      const labels = [...src.matchAll(/\\label\s*\{([^{}]*)\}|[[,]\s*label\s*=\s*\{?([^,\]{}]+)/g)].map((m) => (m[1] || m[2]).trim());
      const what = { table: 'table', sidewaystable: 'table', algorithm: 'algorithm' }[f.env.replace('*', '')] || 'figure';
      if (!labels.length || labels.some(refers)) continue;
      add('label-unused', labels[0], `The text never refers to the ${what} ${name(labels[0])}.`, [[f.start, f.end]]);
    }
    for (const c of claimsOf(ctx)) {
      if (!c.label || !/lemma|proposition|claim/.test(c.what) || refers(c.label)) continue;
      add('label-unused', c.label, `The text never refers to the ${c.what} ${name(c.label)}. Is it used?`, [[c.start, c.end]]);
    }
    for (const f of forms) {
      if (!f.env) continue;
      for (const m of f.src.matchAll(/\\label\s*\{([^{}]*)\}/g)) {
        if (refers(m[1].trim())) continue;
        add('label-unused', m[1].trim(), `The equation ${name(m[1].trim())} has a label and is never referred to.`, [[f.start, f.end]]);
      }
    }
    void from;
  }

  // ---- proofs
  function proofsOf(ctx) {
    if (ctx.proofs) return ctx.proofs;
    const { text, from } = ctx, claims = claimsOf(ctx);
    const out = envs(text, /proof/i, from).map((e) => {
      const o = groupAt(text, e.a, '['), g = /of$/i.test(e.env) ? groupAt(text, e.a) : null;
      const head = (o ? o.text : '') + (g ? g.text : '');
      const refs = [...head.matchAll(/ref\*?\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g)].flatMap((m) => m[1].split(',').map((k) => k.trim()));
      const named = claims.filter((c) => c.label && refs.includes(c.label));
      const before = claims.filter((c) => c.end <= e.start).pop();
      return { ...e, of: named.length ? named : before && !refs.length ? [before] : [], named: named.length > 0, body: text.slice(e.a, e.b) };
    });
    return (ctx.proofs = out);
  }
  const key = (l) => `\\{(?:[^{}]*,\\s*)?${l}\\s*(?:,[^{}]*)?\\}`;
  function checkClaims(ctx) {
    const { text, add, heads } = ctx, claims = claimsOf(ctx), proofs = proofsOf(ctx);
    if (!proofs.length) return;        // a paper that writes its proofs in another way
    // lecture notes, surveys: most claims stand without a proof
    const main = claims.filter((c) => c.what !== 'corollary');
    if (main.filter((c) => proofs.some((p) => p.of.includes(c))).length < main.length * 0.6) return;
    claims.forEach((c, k) => {
      if (c.what === 'corollary' || /\*$/.test(c.env) || /informal|[A-Z][a-z]+(?:-{1,3}|\u2013)[A-Z]/.test(c.opt) || /informal/i.test(c.opt)) return;
      if (proofs.some((p) => p.of.includes(c))) return;
      // the claim inside a proof, or said again there, or restated
      if (c.restated && new RegExp('\\\\' + c.restated.replace(/[^A-Za-z]/g, '') + '\\*').test(text)) return;
      const next = claims[k + 1] ? claims[k + 1].start : text.length;
      const sec = heads.find((h) => h.at >= c.end && /^(?:section|chapter)$/.test(h.level));
      const after = text.slice(c.end, Math.min(next, sec ? sec.at : text.length, c.end + 4000));
      const before = text.slice(Math.max(0, c.start - 500), c.start).split(/\n\s*\n/).slice(-2).join('\n\n').split(/\\end\s*\{[^{}]*\}/).pop();   // (not the proof before it)
      if (/pro(?:of|ve|ving)|follow|appendix|full version|omit|immediate|straightforward|supplementary|trivial|sketch|argue|to see (?:this|why|that)|qed|\\blacksquare|\\square/i.test(after)) return;
      if (/\\[A-Za-z]*cite/.test(c.opt + c.body) || /\\[A-Za-z]*cite|\bpro(?:of|ven?|ved)\b|follow|recall|shown|appendix|well[- ]known|due to|standard/i.test(before)) return;
      // “Proof of Lemma 2” somewhere, in a heading or in the text
      if (c.label) {
        const l = c.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`pro(?:of|ve)[^]{0,120}${key(l)}|${key(l)}[^]{0,120}pro(?:of|ve)`, 'i').test(text.replace(/\\label\s*\{[^{}]*\}/g, ' '))) return;
      }
      add('claim-noproof', c.label || 'at ' + canon(c.body).slice(0, 80), `The ${c.what}${c.label ? ` \`${c.label}\`` : ''} has no proof environment after it, and the text near it does not say where the proof is. Is it proved?`, [[c.start, c.end]]);
    });
  }

  // ------------------------------------------------------------ games

  const COMMENT = /\\(?:Comment|pccomment|pclinecomment|comment|LComment|tcp|tcc|sslash|triangleright|gamecomment|gcom|cmt)(?![A-Za-z])|\/\s*(?:\\!)*\s*\//;
  // The games of the paper as units to compare.  A block of pseudocode is a
  // unit; blocks stacked in one cell of a figure go together; a block whose
  // title names several games and whose comments say which lines belong to
  // which game is one unit for each.
  function gameUnits(ctx) {
    const { text, from, expand, floatOf, inDef } = ctx;
    // \procedureblock, \pseudocodeblock and \gameprocedure read as \procedure
    const src = text.replace(/\\(procedureblock|pseudocodeblock)(?![A-Za-z])/g, (m, n) => ('\\' + n.replace('block', '')).padEnd(m.length));
    const games = L.parseGames(src, ['gameenv', 'algorithmic']).filter((g) => g.start >= from && !inDef(g.start) && g.end > g.start);
    const groups = new Map();
    for (const g of games) { const f = floatOf(g.start), key = f || g; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(g); }
    const units = [];
    for (const [f, list] of groups) {
      const box = f !== list[0] ? f : null;
      let cells = list.map((g, i) => [i]);
      if (box && list.length > 1) {
        const shift = list.map((g) => ({ ...g, start: g.start - box.a, end: g.end - box.a }));
        let lay = null;
        try { lay = L.gameLayout(src.slice(box.a, box.b), shift, []); } catch (e) { lay = null; }
        if (lay && lay.ok) cells = lay.rows.flat().filter((c) => c.length);
        else {
          const minis = envs(text, /^minipage$/, box.a).filter((m) => m.end <= box.end);
          const by = new Map();
          list.forEach((g, i) => { const m = minis.find((x) => g.start >= x.start && g.end <= x.end), k = m || g; if (!by.has(k)) by.set(k, []); by.get(k).push(i); });
          cells = [...by.values()];
        }
      }
      for (const cell of cells) {
        let u = null;
        for (const i of cell) {
          const g = list[i], b = readBlock(g, expand, ctx.expandNames);
          const own = b.mentions.map((m) => m.fam + m.idx).join();
          if (u && u.own && (!own || own === u.own)) { u.blocks.push(b); continue; }
          u = { blocks: [b], own, box, at: g.start, end: g.end };
          units.push(u);
        }
      }
    }
    // an oracle in the figure of one game belongs to that game
    for (const u of units) {
      if (u.own || !u.box || /adversary|reduction|simulat|distinguish/i.test(u.blocks[0].head)) continue;
      const near = units.filter((v) => v.box === u.box && v.own), ids = new Set(near.map((v) => v.own));
      if (ids.size === 1 && near[0].blocks[0].mentions.length === 1) u.of = near[0].blocks[0].mentions[0];
    }
    const out = [];
    for (const u of units) {
      const b0 = u.blocks[0], ms = b0.mentions;
      u.lines = u.blocks.flatMap((b) => b.lines);
      u.head = b0.head; u.fam = ms.length ? ms[0].fam : null; u.idx = ms.length ? ms[0].idx : null;
      if (u.of) { u.fam = u.of.fam; u.idx = u.of.idx; }
      u.binds = u.blocks.flatMap((b) => b.binds);
      u.role = ctx.expand(b0.head).replace(/\\label\{[^{}]*\}/g, '');
      if (ms.length) u.role = u.role.slice(0, ms[0].at) + u.role.slice(ms[0].end);
      u.role = canon(plain(u.role)).toLowerCase();
      const idx = [...new Set(ms.filter((m) => m.fam === u.fam).map((m) => m.idx))].sort((a, b) => a - b);
      const tagged = u.lines.map((l) => (l.comment && u.fam ? mentions(l.comment).filter((m) => m.fam === u.fam).map((m) => m.idx) : []));
      if (idx.length > 1 && tagged.some((t) => t.length)) {
        for (const i of idx) out.push({ ...u, idx: i, virtual: true, only: `game ${i}`, lines: u.lines.filter((l, k) => !tagged[k].length || tagged[k].includes(i)) });
      } else { if (idx.length > 1) u.several = idx; out.push(u); }
    }
    // a second G_0 starts the games of another proof
    const series = new Map();
    for (const u of out) {
      if (u.idx === null) continue;
      const now = series.get(u.fam) || { n: 0, seen: new Set() }, id = u.idx + ':' + u.role;
      if (now.seen.has(id)) { now.n++; now.seen = new Set(); }
      now.seen.add(id); series.set(u.fam, now);
      u.series = now.n;
    }
    const count = new Map();
    for (const u of out) {
      const cap1 = u.box && /\\label\s*\{([^{}]*)\}/.exec(text.slice(u.box.start, u.box.end));
      u.label = cap1 ? cap1[1] : null;
      u.plain = u.virtual ? gameName(u) : clip(plain(ctx.expand(u.head)), 60) || clip(plain(ctx.expand((ctx.captionOf(u.box) || { text: '' }).text)), 60) || 'Algorithm';
      if (u.of) u.plain += ` in ${gameName(u)}`;
      const n = (count.get(u.plain) || 0) + 1;
      count.set(u.plain, n);
      u.name = u.plain + (n > 1 ? ` (${n})` : '');
      u.file = ctx.place(u.at).file;
      u.pos = ctx.place(u.at);
    }
    return out;
  }
  const famName = (fam) => { const n = fam.replace(/^.*:/, ''); return n.length < 2 ? 'Game ' + n : cap(n); };
  const gameName = (u) => (u.idx === null ? u.name : GAME_WORD.test(u.fam.replace(/^.*:/, '')) ? `${cap(u.fam.replace(/^.*:/, ''))} ${u.idx}` : `${u.fam.replace(/^.*:/, '')}_${u.idx}`);

  const HEAD = /\\(?:underline|textbf|textsc|procfont)(?![A-Za-z])|\\(?:Procedure|Function)(?![A-Za-z])/;
  function readBlock(g, expand, names) {
    const b = { g, lines: [], binds: [], head: '', mentions: [] };
    let pos = g.bodyStart, no = 0, title = g.title || '', box = 0;
    for (const l of g.lines) {
      const src = L.gameLineSrc(l), at = pos;
      pos += src.length + (g.kind === 'algo' ? 1 : 0);
      if (!src.trim()) continue;
      if (/^\s*\\BeginBox/.test(src)) { box++; continue; }
      if (/^\s*\\EndBox/.test(src)) { box = Math.max(0, box - 1); continue; }
      const own = g.kind === 'proc' ? l.content : l.raw ? l.prefix : l.content;
      if (g.kind === 'algo' && l.raw && !HEAD.test(src) && !/[$A-Za-z]/.test(src.replace(/\\[A-Za-z]+(?:\s*\{[^{}]*\})?/g, ''))) continue;
      const ex = names(g.kind === 'proc' || l.raw ? own : own + l.suffix.replace(/^[}\s]+/, ' '));
      const c = COMMENT.exec(ex), code = c ? ex.slice(0, c.index) : ex;
      const head = /^(?:Procedure|Function)$/.test(l.kind) || (HEAD.test(own) && !/\\gets|\\leftarrow/.test(code) && (l.kind === 'Statex' || l.raw || l.kind === 'State' || g.kind === 'proc') && /\\underline|\\textbf\s*\{[^{}]*(?:Game|Oracle|Proc|Init|Final|Main|Hybrid|Experiment)/i.test(own));
      const u = unmark(code);
      const line = { g, l, at: at + src.length - src.trimStart().length, end: at + src.trimEnd().length, src: own, code, plainCode: u.text, marked: u.marked || box > 0, gone: /^\s*\\(?:removed|deleted|remove|sout|xout|st|cancel|xcancel)\s*\{/.test(own),
        comment: c ? ex.slice(c.index) : '', head, kind: l.kind || 'proc', no: head || l.kind === 'Statex' ? null : ++no };
      line.key = (l.kind && !/^State/.test(l.kind) ? l.kind + ' ' : '') + tokens(u.text.replace(/\$/g, ' ').replace(/\\(?:underline|pcind(?:\[\d+\])?|t|>)(?![A-Za-z])/g, ' ')).map((t) => t.s).filter((s) => !/^[{}]$/.test(s)).join('');
      if (head && !title && !b.lines.length) title = /^(?:Procedure|Function)$/.test(l.kind) ? src.replace(/^\s*\\(?:Procedure|Function)\s*\{([^{}]*)\}\s*\{([^]*)\}\s*$/, '$1($2)') : own;
      else if (!title && !b.lines.length && l.kind === 'Statex') { title = own; line.head = true; line.no = null; }
      if (line.head) b.binds.push(/^(?:Procedure|Function)$/.test(l.kind) ? names(src) : ex);
      b.lines.push(line);
    }
    b.head = title;
    if (g.title) b.binds.push(names(g.title));
    b.mentions = mentions(noArgs(expand(title))).filter((m) => isGame(m, title));
    return b;
  }

  const ASSIGN = new Set(['\\gets', '\\leftarrow', '\\coloneqq', '\\sample', '\\getsr', '\\longleftarrow', '\\xleftarrow', '\\Leftarrow', '\\defeq', '\\eqdef', '\\leftarrowtail', '\\twoheadleftarrow', '\\leftsquigarrow', '\\triangleq', '\\pluseq', '\\stackrel', '\\overset']);
  // What a line sets and uses.  With any doubt a name counts as set.
  function statement(line) {
    const sets = [], uses = [];
    if (line.gone) return { sets, uses };
    let src = line.plainCode;
    const words = src.replace(/\$[^$]*\$/g, ' ') + ' ' + (src.match(/\\text[a-z]*\s*\{[^{}]*\}/g) || []).join(' ').replace(/\\text[a-z]*/g, ' ');
    if (line.g.kind === 'algo') src = (src.match(/\$[^$]*\$|\\\([^]*?\\\)/g) || []).map((x) => x.replace(/^\$|\$$|^\\\(|\\\)$/g, '')).join(' ; ');
    src = src.replace(/\\xleftarrow\s*(?:\[[^\]]*\])?\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '\\gets ').replace(/\\(?:stackrel|overset)\s*\{(?:[^{}]|\{[^{}]*\})*\}\s*\{?\s*\\(?:gets|leftarrow)\s*\}?/g, '\\gets ')
      .replace(/\\(?:mathrel|mathbin|mathop)\s*(\{(?:[^{}]|\{[^{}]*\})*\})/g, (m, x) => (/\\(?:gets|leftarrow)(?![A-Za-z])|:=/.test(x) ? '\\gets ' : m)).replace(/:=|:\s*=/g, '\\gets ');
    const loose = /^(?:For|ForAll|Require|Ensure|Procedure|Function)$/.test(line.kind) || line.head || /\\(?:forall|exists|mid|pcfor|pcforeach|pcparse|colon)(?![A-Za-z])|\\\{[^]*[|:]/.test(src) ||
      /\b(?:for|parse|parsed|let|receive|input|given|where|such that|s\.t\.|choose|pick|sample|output[s]? by|invoke|run|obtain|get|set|initiali[sz]e|query|upon)\b/i.test(words);
    for (const part of src.split(/;|\\quad(?![A-Za-z])/)) {
      const tk = tokens(part);
      tk.forEach((t, i) => { if (i && t.s === '\\in') for (const x of atoms(tk.slice(Math.max(0, i - 6), i)).slice(-1)) sets.push({ ...x, line, value: [], op: '' }); });
      const at = tk.findIndex((t, i) => ASSIGN.has(t.s) || (t.s === '=' && !/\b(?:if|and|or|check|assert|while|abort|unless|when)\b/i.test(words) && !/^(?:If|ElsIf|While|Until|Return)$/.test(line.kind) && !/\\pc(?:if|return|while|assert|elseif)/.test(part) && !/\\(?:Return|return)/.test(part) && i > 0));
      const to = tk.findIndex((t) => /^\\(?:to|rightarrow|xrightarrow|longrightarrow|mapsto)$/.test(t.s));
      for (const x of atoms(tk)) {
        const item = { ...x, line };
        if (loose || (at >= 0 && x.at < at && !insideIndex(tk, x.at)) || (to >= 0 && at < 0 && x.at > to)) sets.push({ ...item, value: at >= 0 ? tk.slice(at + 1).map((t) => t.s) : [], op: at >= 0 ? tk[at].s : '' });
        else if (!x.call) uses.push(item);
        else uses.push({ ...item, fn: true });
      }
    }
    return { sets, uses };
  }
  function insideIndex(tk, i) { let d = 0; for (let k = 0; k < i; k++) { if (tk[k].s === '[') d++; else if (tk[k].s === ']') d--; } return d > 0; }

  function checkGames(ctx) {
    const { text, add, expandNames: expand, forms, prose, captionOf, out } = ctx;
    const units = out.units = gameUnits(ctx);
    // consecutive games: the same part of the next number of the family
    for (const a of units) {
      if (a.idx === null || a.several) continue;
      const next = units.filter((b) => b !== a && b.fam === a.fam && b.series === a.series && b.role === a.role && b.idx > a.idx && !b.several).sort((x, y) => x.idx - y.idx)[0];
      if (next && next.idx === a.idx + 1) out.pairs.push([units.indexOf(a), units.indexOf(next)]);
    }
    for (const u of units) {
      u.st = u.lines.map(statement);
      u.sets = u.st.flatMap((s) => s.sets); u.uses = u.st.flatMap((s) => s.uses);
      u.bound = new Set(u.binds.flatMap((s) => atoms(tokens(s.replace(/\$/g, ' '))).map((x) => x.key)));
    }
    const inUnits = (p) => units.some((u) => u.blocks.some((b) => p >= b.g.start && p < b.g.end));
    // the names in the text and the formulas outside the games
    const outside = new Set();
    for (const f of forms) if (!inUnits(f.start)) for (const x of atoms(tokens(expand(f.src)))) { outside.add(x.key); if (x.sup) for (const y of atoms(x.sup)) outside.add(y.key); }
    const words = new Set((prose.match(/[A-Za-z][A-Za-z0-9]*/g) || []).map((w) => w.toLowerCase()));
    const spoken = (x) => outside.has(x.key) || (x.word.length > 1 && words.has(x.word.toLowerCase()));
    // units that belong to one game or to its figure
    const siblings = (u) => units.filter((v) => v === u || (v.fam === u.fam && v.idx === u.idx && v.series === u.series && u.idx !== null) || (v.box && v.box === u.box && (v.idx === null || u.idx === null)) || (v.several && v.fam === u.fam && v.series === u.series && v.several.includes(u.idx)));
    // (x_i stands for every x_1; pk does not stand for pk_1)
    const same = (set, x) => set.key === x.key && (set.no === x.no || x.no === null || (set.no === null && set.sub));
    const isSet = (us, x) => us.some((v) => v.bound.has(x.key) || v.sets.some((s) => same(s, x)));
    const show = (x) => `\`${clip(plain(texOf(x)), 24)}${x.no ? '_' + x.no : ''}\``;
    const where = (l) => [l.at, l.end];
    const told = new Set();
    const tell = (kind, id, ...rest) => { if (told.has(kind + id)) return; told.add(kind + id); add(kind, id, ...rest); };

    // a variable that one of two consecutive games sets and the other only uses
    for (const [i, j] of out.pairs) {
      for (const [u, v] of [[units[j], units[i]], [units[i], units[j]]]) {
        const us = siblings(u);
        for (const x of us.filter((w) => w.idx !== null).flatMap((w) => w.uses)) {
          if (x.fn || isSet(us, x) || !v.sets.some((s) => same(s, x) && s.op) || v.bound.has(x.key)) continue;
          tell('game-unset', `${u.fam}${u.idx}:${x.key}${x.no || ''}`, `${show(x)} is used in ${gameName(u)} but not set there. ${gameName(v)} sets it.`, [where(x.line)], [i, j]);
        }
      }
    }
    for (const u of units) {
      const us = siblings(u), id = u.idx === null ? u.name : u.fam + u.idx;
      // a letter that no game sets and that the paper mentions nowhere else
      for (const x of u.uses) {
        if (x.fn || x.array || x.sub || !/^[a-z]$/.test(x.word) || x.key !== x.word || units.some((v) => isSet([v], x)) || outside.has(x.key)) continue;
        tell('game-unset', `${id}:${x.key}`, `${show(x)} is used in ${gameName(u)}, and neither the games nor the text say what it is. Is it set?`, [where(x.line)]);
      }
      // oracles in the superscript of an adversary
      u.lines.forEach((l, k) => {
        for (const x of u.st[k].uses.concat(u.st[k].sets)) {
          if (!x.sup || !(x.call || /^\\math(?:cal|scr|sf|bf)$/.test(x.font)) || x.word.length > 3 || !/^[A-Z]/.test(x.word)) continue;
          for (const o of atoms(x.sup)) {
            if (o.word.length < 2 || !/^[A-Z]/.test(o.word)) continue;
            const defined = units.some((v) => v.bound.has(o.key) || [...v.bound].some((b) => b.replace(/^.*:/, '') === o.word) || v.sets.some((s) => s.key === o.key) || v.binds.some((s) => new RegExp('(?<![A-Za-z])' + o.word.replace(/[^\w]/g, '.') + '(?![A-Za-z])').test(plain(s)))) ||
              [...text.matchAll(new RegExp('\\\\(?:Procedure|Function)\\s*\\{[^{}]*' + o.word.replace(/[^\w]/g, '.'), 'g'))].length;
            if (defined || spoken(o)) continue;
            tell('game-oracle', o.key, `The oracle ${show(o)} is named in ${gameName(u)}, and the paper does not define it.`, [where(l)]);
          }
        }
      });
      // flags and sets
      const cap1 = u.box && captionOf(u.box);
      for (const x of u.sets) {
        if (!x.op) continue;
        const val = x.value.join('');
        const flag = x.op !== '=' && x.word.length > 2 && x.font && !x.array && /^(?:0|1|\\(?:true|false|top|bot)|\\(?:mathsf|mathtt|mathrm|text|textsf|texttt)\{?(?:true|false)\}?)$/i.test(val);
        if (flag && !units.some((v) => v.uses.some((y) => y.key === x.key) || v.bound.has(x.key)) && !spoken(x))
          tell('game-flag', x.key, `The flag ${show(x)} is set in ${gameName(u)}, and nothing reads it: neither the games nor the text name it again.`, [where(x.line)]);
        const grows = x.value.some((s) => /^\\(?:cup|uplus|sqcup|Vert|\|)$/.test(s)) && atoms(x.value.map((s) => ({ s }))).some((y) => y.key === x.key);
        if (grows && !x.array && (u.idx !== null || /game|hybrid|exper|oracle/i.test(u.head) || (u.box && units.some((v) => v.box === u.box && v.idx !== null)))) {
          const start = us.concat(units.filter((v) => v.idx === null)).some((v) => v.bound.has(x.key) || v.sets.some((s) => s.key === x.key && (!s.op || !atoms(s.value.map((t) => ({ s: t }))).some((y) => y.key === x.key))));
          const chained = us.some((v) => v.lines.some((l) => /\\(?:emptyset|varnothing)|\\\{\s*\\\}|\[\s*\]/.test(l.plainCode) && atoms(tokens(l.plainCode.replace(/\$/g, ' '))).some((y) => y.key === x.key)));
          if (!start && !chained && !saidEmpty(x, cap1))
            tell('game-set', `${id}:${x.key}`, `${show(x)} grows in ${gameName(u)}, and neither the game nor the text says what it holds at the start.`, [where(x.line)]);
        }
      }
    }
    // a sentence with the set that says how it starts
    function saidEmpty(x, cap1) {
      const say = /empty|initial|start|begin|\\emptyset|\\varnothing|\\\{\s*\\\}/i;
      const names = (s) => atoms(tokens(expand(s).replace(/\$/g, ' '))).some((y) => y.key === x.key);
      if (cap1 && say.test(cap1.text) && names(cap1.text)) return true;
      return forms.some((f) => !inUnits(f.start) && names(f.src) && say.test(text.slice(Math.max(0, f.start - 200), f.end + 200)));
    }
    // colours that mark what changed
    for (const [i, j] of out.pairs) {
      const a = units[i], b = units[j];
      if (a.virtual || b.virtual) continue;
      const la = a.lines.filter((l) => !l.head), lb = b.lines.filter((l) => !l.head);
      const rows = align(la.map((l) => l.key), lb.map((l) => l.key));
      const changed = rows.filter((r) => !r[2] && r[1] >= 0).map((r) => lb[r[1]]);
      const right = changed.filter((l) => l.marked).length;
      if (!right) continue;                 // the figure does not mark changes so
      const start = units.filter((u) => u.fam === a.fam && u.series === a.series && u.role === a.role).sort((x, y) => x.idx - y.idx)[0];
      const id = b.fam + b.idx + ':';
      for (const l of changed) if (!l.marked && !l.gone && l.key) tell('game-mark', id + l.key, `Line ${l.no || ''} of ${gameName(b)} differs from ${gameName(a)} and has no colour mark, as other changed lines have.`.replace('Line  of', 'A line of'), [where(l)], [i, j]);
      for (const [x, y, eq] of rows) {
        if (!eq || !lb[y].marked || lb[y].gone || la[x].marked || (start !== a && !start.lines.some((l) => l.key === lb[y].key))) continue;
        tell('game-mark', id + '=' + lb[y].key, `Line ${lb[y].no || ''} of ${gameName(b)} is marked, and it is the same as in ${gameName(a)}.`.replace('Line  of', 'A line of'), [where(lb[y])], [i, j]);
      }
    }
  }
  const texOf = (x) => x.key.replace(/^(.*?)(\\[a-z]+):/, '$1');

  // ---- a proof beside the games and the bound
  function checkProofs(ctx) {
    const { text, add, expand, forms, floats, captionOf, heads, out } = ctx, claims = claimsOf(ctx), proofs = proofsOf(ctx), units = out.units;
    // the numbers of the games that the paper defines, for each family
    const have = new Map();
    const note = (src, strong) => { for (const m of mentions(noArgs(expand(src)))) { if (!isGame(m, src)) continue; if (!have.has(m.fam)) have.set(m.fam, { code: new Set(), all: new Set() }); const h = have.get(m.fam); h.all.add(m.idx); if (strong) h.code.add(m.idx); } };
    for (const u of units) for (const b of u.blocks) { note(b.head, true); for (const l of b.lines) if (l.head) note(l.src, true); }
    for (const f of floats) { const c = captionOf(f); if (c) note(c.text, false); }
    for (const h of heads) note(h.title, true);
    // “Game 2.” at the start of a paragraph, of an item, in bold
    for (const m of text.matchAll(/(?:\\(?:textbf|textit|emph|underline|textsc|textsf|gamehop|game|hybrid|paragraph|subparagraph|item)\*?\s*(?=[\[{])|\\item\s*|\n[ \t]*\n[ \t]*(?:\\noindent\s*)?|\{\s*\\(?:bf|it|bfseries|itshape)\s)/g)) {
      const i = m.index + m[0].length, g = text[i] === '{' ? groupAt(text, i) : text[i] === '[' ? groupAt(text, i, '[') : null;
      note(g ? g.text.slice(0, 200) : text.slice(i, i + 80).split(/[.:]\s|\n\s*\n/)[0], true);
    }
    // “Let G_3 be”, “G_3 is the same as”, “we define G_3”
    for (const f of forms) {
      const before = text.slice(Math.max(0, f.start - 50), f.start), after = text.slice(f.end, f.end + 60);
      if (/\b(?:let|defin\w*|introduc\w*|consider|call\w*|modif\w*|obtain\w*|in|chang\w*|new)\s+(?:the\s+|a\s+|an?other\s+|next\s+)*(?:game|hybrid|experiment)?s?[\s~]*$/i.test(before) || /^[\s,]*(?:is|be|are|denotes?|where|in which|works?|behaves?|proceeds?|differs?|runs?|modif\w+|chang\w+|as|we)\b/i.test(after)) note(f.src, false);
      else if (f.display && /:=|\\coloneqq/.test(f.src)) note(f.src, false);
    }
    const told = new Set();
    for (const p of proofs) {
      const inside = forms.filter((f) => f.start >= p.a && f.end <= p.b).map((f) => ({ src: f.src, at: [f.start, f.end] }));
      const say = text.slice(p.a, p.b);
      for (const m of say.matchAll(/(?<![A-Za-z\\])(?:Games?|Hybrids?)[\s~]+\d+(?![\d.]\d)/g)) inside.push({ src: m[0], at: [p.a + m.index, p.a + m.index + m[0].length] });
      for (const f of inside) for (const m of mentions(expand(f.src))) {
        const h = have.get(m.fam);
        if (!h || h.code.size < 2 || h.all.has(m.idx) || told.has(m.fam + m.idx)) continue;
        told.add(m.fam + m.idx);
        const n = m.fam.replace(/^.*:/, ''), list = [...h.code].sort((a, b) => a - b);
        add('proof-game', m.fam + m.idx, `The proof names \`${GAME_WORD.test(n) ? `${cap(n)} ${m.idx}` : `${n}_${m.idx}`}\`, and the paper has ${n}_${list[0]} to ${n}_${list[list.length - 1]}. Which game is meant?`.replace(/\b((?:game|hybrid|experiment))_(\d+)/g, (_, w, k) => `${cap(w)} ${k}`), [f.at]);
      }
    }
    // the bound of a theorem beside the hops of its proof
    const relation = /\\(?:leq?q?|leqslant|lesssim)(?![A-Za-z])/;
    for (const c of claims) {
      if (!/theorem|proposition|corollary|lemma/.test(c.what)) continue;
      const p = proofs.find((x) => x.of.includes(c));
      if (!p) continue;
      const stated = forms.filter((f) => f.start >= c.bodyAt && f.end <= c.b && relation.test(f.src)).map((f) => boundOf(f, expand)).filter((b) => b && b.terms.some((t) => t.adv) && /dv/.test(b.left)).pop();
      if (!stated) continue;
      // the formulas of the proof, and of the lemmas it uses
      const spans = [[p.a, p.b]];
      for (const m of p.body.matchAll(/ref\*?\s*\{([^{}]*)\}/g)) for (const k of m[1].split(',')) { const d = claims.find((x) => x.label === k.trim() && x !== c); if (d) spans.push([d.bodyAt, d.b]); }
      for (const d of claims) if (d !== c && d.start > c.end && d.end <= p.start) spans.push([d.bodyAt, d.b]);
      const hops = new Map();
      let lo = Infinity, hi = -1, fam = null;
      for (const f of forms) {
        if (!spans.some(([a, b]) => f.start >= a && f.end <= b)) continue;
        for (const row of rowsOf(f, expand)) {
          const ms = mentions(row.left), pair = [...new Set(ms.map((m) => m.fam + ' ' + m.idx))];
          for (const m of ms) if (!fam || m.fam === fam) { fam = m.fam; lo = Math.min(lo, m.idx); hi = Math.max(hi, m.idx); }
          if (pair.length !== 2 || ms[0].fam !== ms[1].fam || !/-|\\(?:Pr|Adv)|dv|\|/.test(row.left)) {
            // the last game: Pr[G_3] ≤ 1/2 + …
            if (pair.length === 1 && row.terms && row.terms.length && ms.length === 1 && !hops.has('end ' + ms[0].idx)) hops.set('end ' + ms[0].idx, { from: ms[0].idx, to: null, terms: row.terms, at: ctx.place(f.start, f.end) });
            continue;
          }
          const [a, b] = ms.map((m) => m.idx).slice(0, 2).sort((x, y) => x - y), key = a + '-' + b;
          if (b !== a + 1 || hops.has(key)) continue;
          hops.set(key, { from: a, to: b, terms: row.terms || [], at: ctx.place(f.start, f.end) });
        }
      }
      const steps = [...hops.values()].filter((h) => h.to !== null).sort((x, y) => x.from - y.from);
      if (!steps.length) continue;
      const last = [...hops.values()].filter((h) => h.to === null && h.from === hi);
      const whole = lo === 0 || lo === 1 ? steps.length === hi - lo : false;
      const all = steps.concat(last), sorted = (x) => x.core.split('').sort().join(''), fits = (s, t) => s.core === t.core || sorted(s) === sorted(t) || (s.core.length > 5 && t.core.includes(s.core)) || (t.core.length > 5 && s.core.includes(t.core));
      const terms = all.flatMap((h) => h.terms);
      for (const t of stated.terms) t.found = terms.some((s) => fits(s, t));
      for (const h of all) for (const t of h.terms) t.found = stated.terms.some((s) => fits(s, t));
      const name = c.label ? `\`${c.label}\`` : `“${clip(plain(c.body), 40)}”`;
      out.bounds.push({ what: cap(c.what), label: c.label, title: plain(c.opt || ''), place: ctx.place(c.start, c.end), fam: fam.replace(/^.*:/, ''), terms: stated.terms, hops: all, whole });
      for (const h of all) for (const t of h.terms) if (t.adv && !t.found)
        add('proof-bound', `${c.label}:${t.core}`, `The ${h.to === null ? `last game of the proof` : `hop from ${fam.replace(/^.*:/, '')}_${h.from} to ${fam.replace(/^.*:/, '')}_${h.to}`} costs ${formula(t.tex)}. Is it missing from the bound of the ${c.what} ${name}?`, [h.at, ctx.place(stated.at, stated.end)]);
      if (whole) for (const t of stated.terms) if (t.adv && !t.found)
        add('proof-bound', `${c.label}=${t.core}`, `The bound of the ${c.what} ${name} has the term ${formula(t.tex)}, and no game hop of its proof costs it. Is a hop missing?`, [[stated.at, stated.end], all[0].at]);
    }
  }
  // The = and ≤ of a formula that stand outside all brackets
  function relations(s) {
    const out = [];
    let d = 0;
    for (let k = 0; k < s.length; k++) {
      const c = s[k];
      if (c === '\\') {
        const m = /^\\(?:([A-Za-z]+)|[^])/.exec(s.slice(k, k + 30));
        if (/^(?:leq?q?|leqslant|lesssim|approx|equiv)$/.test(m[1] || '') && d <= 0) out.push({ at: k, end: k + m[0].length, le: m[1][0] === 'l' });
        k += m[0].length - 1;
      } else if (c === '{' || c === '(' || c === '[') d++;
      else if (c === '}' || c === ')' || c === ']') d--;
      else if (c === '=' && d <= 0 && !/[:<>]/.test(s[k - 1] || '')) out.push({ at: k, end: k + 1, le: false });
    }
    return out;
  }
  const bare = (src) => src.replace(/\\(?:label|tag|intertext|shortintertext)\s*\{[^{}]*\}|\\(?:nonumber|notag)(?![A-Za-z])/g, ' ');
  const ROW = /\\\\(?:\s*\[[^\]]*\])?/g;
  // A display as rows { left, terms }: a row that starts with the relation
  // goes on from the left side before it.
  function rowsOf(f, expand) {
    const rows = [];
    for (const raw of bare(f.src).split(ROW)) {
      const row = raw.replace(/(^|[^\\])&/g, '$1 '), at = relations(row);
      if (rows.length && (!at.length || !row.slice(0, at[0].at).trim())) { rows[rows.length - 1] += ' ' + row; continue; }
      rows.push(row);
    }
    return rows.map((s) => {
      const at = relations(s);
      if (!at.length) return { left: expand(s), terms: null };
      return { left: expand(s.slice(0, at[0].at)), terms: at.some((r) => r.le) ? termsOf(s, expand) : [] };
    });
  }
  function boundOf(f, expand) {
    const row = bare(f.src).replace(ROW, ' ').replace(/(^|[^\\])&/g, '$1 '), m = relations(row).find((r) => r.le);
    return m && { left: expand(row.slice(0, m.at)), terms: termsOf(row, expand), at: f.start, end: f.end };
  }
  // The terms of the sum after the last ≤
  function termsOf(src, expand) {
    const m = relations(src).filter((r) => r.le).pop();
    let s = src.slice(m.end).replace(/\\(?:text|mbox|textrm)\s*\{[^{}]*\b(?:where|for|with|and|if)\b[^]*$/, '').replace(/\\q?quad[^]*$/, '');
    const eq = relations(s)[0];
    if (eq) s = s.slice(0, eq.at);
    const terms = [];
    let d = 0, last = 0;
    for (let k = 0; k <= s.length; k++) {
      const c = s[k];
      if (k < s.length && c === '\\') { k++; continue; }
      if (c === '{' || c === '(' || c === '[') d++;
      else if (c === '}' || c === ')' || c === ']') d--;
      else if ((c === '+' && d === 0) || k === s.length) { terms.push(s.slice(last, k)); last = k + 1; }
    }
    return terms.map((t) => t.replace(/[\s.,;]+$/, '').trim()).filter(Boolean).map((tex) => {
      const full = expand(tex).replace(/\\[dt]?frac\s*(\{(?:[^{}]|\{[^{}]*\})*\})\s*(\{(?:[^{}]|\{[^{}]*\})*\})/g, '$1/$2');
      const core = tokens(full).map((t) => t.s)
        .join('\u0001').replace(/\\(?:mathcal|mathscr|bm|mathbf|mathsf)\u0001[A-Z](?:\u0001')*(?:\u0001_\u0001(?:\{[^{}]*\}|[^\u0001]+))?(?:\u0001')*/g, '•')
        .replace(/\\(?:cdot|times|math[a-z]+|text[a-z]*|operatorname|boldsymbol|bm)(?=\u0001|$)/g, '').replace(/[\u0001{}*]/g, '').replace(/^\d+/, '').replace(/λ|\\(?:lambda|secpar)|1\^\\?[a-z]+/g, '');
      return { tex, core, adv: /dv/.test(full) };
    });
  }

  const api = { run, KINDS, SERIOUS, align, flatten, mentions, readMacros, readBib, entryEnd, mask, plain, unmark, gameName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaperChecks = api;
})(typeof window !== 'undefined' ? window : this);
