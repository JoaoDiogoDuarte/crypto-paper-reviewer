// Where a symbol, a macro or a label stands in the files of a paper, and what
// is written there under a new name.  Nothing here needs a page: Node loads it.
//
//   RENAME.find(files, what, to, how) -> [{ file, from, to, text, kind, on, why, env }]
//     what: { kind: 'symbol' | 'macro' | 'label', name }
//     to: the new name ('' only lists the places)
//     how: { main, order: the files as the paper reads them, macros: names the paper defines,
//            left(m): m without what this version leaves out, dead(m): without \iffalse parts, extra: files beside the paper }
//     kind: where it stands (KINDS); on: whether it is changed unless the user says no;
//     why: what makes it doubtful
//   RENAME.at(text, off, how)    what stands at a place of a source: { kind, name } or null
//   RENAME.symbolsOf(formula)    the symbols and macros of a formula, in order
//   RENAME.bad(what, to, how)    why the new name cannot be, or ''
'use strict';
const RENAME = (() => {
  const P = typeof PTEXT !== 'undefined' ? PTEXT : require('./papertext.js');
  const core = () => (typeof REPL !== 'undefined' ? REPL : require('./replace.js'));      // (read after this file)
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), blank = (s) => s.replace(/[^\n]/g, ' ');
  const MATH_ENV = '(?:equation|align|gather|multline|flalign|alignat|eqnarray|displaymath|math|dmath|IEEEeqnarray|subequations)\\*?';
  const TEXTY = /\\(?:text[a-z]*|mbox|hbox|fbox|intertext|shortintertext)\s*(?=\{)/g;
  // names of commands that LaTeX has: a letter is never one, nor are the words that build a formula
  const BUILT = /^\\(?:begin|end|left|right|[bB]igg?[lrm]?|frac|[dt]frac|sqrt|text[a-z]*|math[a-z]+|operatorname|mathrel|mathbin|mathord|mathop|quad|qquad|label|tag|ref|[cC]ref|eqref|cite[a-z]*|nonumber|notag|over(?:line|set|brace)|under(?:line|set|brace)|hat|bar|tilde|wide(?:hat|tilde)|vec|dot|ddot|limits|nolimits|hspace|vspace|displaystyle|textstyle|scriptstyle|phantom|vphantom|hphantom|boldsymbol|bm|pmb|mbox|hbox|substack|color|textcolor|middle|binom|[dt]binom|stackrel|item|par|intertext|cdots|ldots|dots|vdots|ddots|colon|mid|le|leq|ge|geq|ne|neq|in|notin|to|gets|cdot|times|cup|cap|subset|subseteq|setminus|sum|prod|int|lim|log|exp|min|max|sup|inf|Pr|det|gcd|bmod|pmod|approx|equiv|sim|land|lor|lnot|neg|forall|exists|infty|oplus|otimes|wedge|vee|langle|rangle|lfloor|rfloor|lceil|rceil|lvert|rvert|lVert|rVert|not|big|Big|sum|partial|nabla|rightarrow|leftarrow|Rightarrow|Leftarrow|mapsto|iff|implies|coloneqq|perp|bot|top|emptyset|varnothing|prime|circ|star|ast|parallel|ll|gg|leftrightarrow|bigoplus|bigcup|bigcap|bigwedge|bigvee|lbrace|rbrace|backslash|State|Return|If|For|While|EndIf|EndFor|hline|centering|small|footnotesize)$/;

  // The parts of a masked text that are formulas: [[from, to]], what is between the marks
  function maths(m, own = new Set()) {
    const out = [], RE = new RegExp('\\\\begin\\s*\\{(' + MATH_ENV + ')\\}|\\\\\\[|\\\\\\(|\\\\ensuremath\\s*(?=\\{)|\\\\((?:procedure|pseudocode|game|experiment|oracle)[A-Za-z]*)\\*?\\s*(?=[\\[{])|\\\\[^]|\\$\\$?', 'g');
    const inner = (a, b) => {          // the formulas in the words of a formula
      const s = m.slice(a, b);
      for (const x of s.matchAll(TEXTY)) { const i = a + x.index + x[0].length, e = P.groupEnd(m, i); if (e > 0 && e <= b) for (const y of m.slice(i, e).matchAll(/\$([^$]+)\$/g)) out.push([i + y.index + 1, i + y.index + 1 + y[1].length]); }
    };
    for (let x; (x = RE.exec(m));) {
      const k = x[0], a = x.index + k.length;
      let from = a, to = -1, end = -1;
      if (x[1]) { const c = '\\end{' + x[1] + '}'; to = m.indexOf(c, a); end = to < 0 ? -1 : to + c.length; if (/^alignat/.test(x[1]) && m[a] === '{') from = P.groupEnd(m, a); }
      else if (k === '\\[' || k === '\\(') { to = m.indexOf(k === '\\[' ? '\\]' : '\\)', a); end = to < 0 ? -1 : to + 2; }
      else if (k[0] === '$') {
        let d = 0, i = a;
        for (; i < m.length; i++) {
          if (m[i] === '\\') { i++; continue; }
          if (m[i] === '{') d++; else if (m[i] === '}') d--;
          else if (m[i] === '$' && d <= 0) break;
          if (d < 0 || (m[i] === '\n' && /^\n[ \t]*\n/.test(m.slice(i, i + 80)))) { i = m.length; break; }
        }
        if (i < m.length) { to = i; end = i + k.length; }
      } else if (k.startsWith('\\ensuremath')) { end = P.groupEnd(m, a); from = a + 1; to = end - 1; }
      else if (x[2] && !own.has('\\' + x[2])) {
        // \procedure[options]{title}{lines}: the lines are a formula, a title only where it says so
        let i = a, last = null;
        for (;;) { const j = P.skip(m, i); if (m[j] !== '[' && m[j] !== '{') break; const e = P.groupEnd(m, j); if (e < 0) break; if (m[j] === '{') last = [j + 1, e - 1]; i = e; }
        if (last && last[1] - last[0] > 10) { [from, to] = last; end = i; for (const y of m.slice(a, from).matchAll(/\$([^$]+)\$/g)) out.push([a + y.index + 1, a + y.index + 1 + y[1].length]); }
      } else continue;
      if (end < 0) continue;
      out.push([from, to]); inner(from, to);
      RE.lastIndex = end;
    }
    return out.sort((p, q) => p[0] - q[0]);
  }
  // A macro whose body is a formula though no $ says so: \newcommand{\bound}{q^2/2^n}
  const isMaths = (b) => !/\$/.test(b) && (/^\s*(?:[A-Za-z]|\\[A-Za-z]+)\s*$/.test(b) || /[\^_]|\\(?:frac|math[a-z]+|Pr|le|leq|ge|geq|cdot|sum|gets|in|left|ensuremath)(?![A-Za-z])/.test(b));

  // Comments and verbatim parts, the rest as spaces: [comments, verbatim]
  function hidden(text, m) {
    let c = '', v = '';
    let i = 0;
    for (const x of text.matchAll(/\\(?:verb|lstinline)\*?([^\sA-Za-z*{[])[^\n]*?\1|\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|comment|filecontents\*?)\}[^]*?\\end\{\2\}|\\[^]|%[^\n]*/g)) {
      if (m[x.index] === x[0][0]) continue;
      const gap = blank(text.slice(i, x.index)), note = x[0][0] === '%' || x[2] === 'comment';
      c += gap + (note ? x[0].replace(/^%+/, blank) : blank(x[0])); v += gap + (note ? blank(x[0]) : x[0]);
      i = x.index + x[0].length;
    }
    return [c + blank(text.slice(i)), v + blank(text.slice(i))];
  }

  const isWord = (name) => /^\\[A-Za-z@]+$/.test(name);
  const bare = (name) => (/^\\?[A-Za-z]+$/.test(name) ? '\\' + name.replace(/^\\/, '') : name);
  // q_{enc}, q_{\mathsf{H}}: the letter with a word at its foot is a symbol of its own
  const FOOT = /^\s*_\s*(?:\{\s*(?:\\(?:text|math)[a-z]*\s*\{([^{}]*)\}|([A-Za-z][A-Za-z-]{2,}))\s*\}|\\(?:text|math)[a-z]*\s*\{([^{}]*)\})/;
  const footOf = (s) => { const f = FOOT.exec(s); return f && !/^\\?mathbb/.test(s) ? f : null; };

  // the places in one kind of text; t has spaces for all the rest, at the same offsets
  function inText(t, what, to, how, plain) {
    const out = [], put = to || what.name;
    if (what.kind === 'label') return out;
    if (what.kind === 'macro') {
      const n = what.name.slice(1), b = bare(put).slice(1);
      for (const x of t.matchAll(new RegExp('\\\\' + n + '(?![A-Za-z@])', 'g'))) if (!/(?:^|[^\\])(?:\\\\)*\\$/.test(t.slice(Math.max(0, x.index - 6), x.index))) out.push({ from: x.index, to: x.index + x[0].length, text: '\\' + b });
      if (out.length) { const parts = maths(t, how.own); for (const p of out) { const r = parts.filter(([x, y]) => p.from >= x && p.from < y).pop(); if (r) p.maths = r; } }
      for (const x of t.matchAll(new RegExp('\\\\csname\\s+(' + n + ')(?=\\s*\\\\endcsname)|\\\\(?:@?nameuse|csuse|csdef|@namedef)\\s*\\{(' + n + ')\\}', 'g'))) { const at = x.index + x[0].lastIndexOf(n); out.push({ from: at, to: at + n.length, text: b }); }
      // \newif\iffull makes \fulltrue and \fullfalse too
      if (/^if/.test(n) && how.conditions.has(what.name)) for (const x of t.matchAll(new RegExp('\\\\' + n.slice(2) + '(true|false)(?![A-Za-z@])', 'g'))) out.push({ from: x.index, to: x.index + x[0].length, text: '\\' + b.slice(2) + x[1] });
      return out;
    }
    const seen = [], wordy = isWord(what.name);
    // ([2pt] after \\ is a length, and \hspace{q} and names are left out by REPL.symbols)
    const len = t.replace(/\\\\\*?\s*(\[[^\][]*\])/g, (s, g) => s.slice(0, -g.length) + blank(g));
    const parts = maths(len, how.own);
    if (!wordy) for (const d of P.definitions(len)) if (isMaths(d.body) && !parts.some(([a, b]) => a < d.b && b > d.a)) parts.push([d.a, d.a + d.body.length]);
    for (const [a, b] of parts) {
      // (the formulas in the words of a formula come by themselves)
      const src = len.slice(a, b).replace(/\$[^$]*\$/g, blank), got = core().symbolEdits(src, what.name, put);
      for (const [x, y, s] of got.edits) {
        const f = !/_/.test(what.name) && footOf(src.slice(y));
        out.push({ from: a + x, to: a + y, text: s, maths: [a, b], ...(f ? { why: 'named', foot: (f[1] || f[2] || f[3]).trim() } : {}) });
        seen.push(a + x);
      }
      for (const [x, y, why, font] of got.held) if (why !== 'font' || /^\\(?:math|bold|bm|pmb)/.test(font)) { out.push({ from: a + x, to: a + y, text: put, maths: [a, b], why, font }); seen.push(a + x); }
    }
    // \sigma outside every formula: in a macro, in the argument of one
    if (wordy) {
      const at = new Set(seen);
      for (const x of len.matchAll(new RegExp(esc(what.name) + '(?![A-Za-z@])', 'g'))) {
        if (at.has(x.index) || (x.index && len[x.index - 1] === '\\') || parts.some(([a, b]) => x.index >= a && x.index < b && !/\$/.test(len.slice(a, b)) && at.has(x.index))) continue;
        if (parts.some(([a, b]) => x.index >= a && x.index < b)) continue;
        const e = x.index + x[0].length;
        out.push({ from: x.index, to: e, text: /\\[A-Za-z]+$/.test(put) && /[A-Za-z]/.test(len[e] || '') ? put + ' ' : put });
      }
    }
    return out;
  }

  // the label at its \label and its references, also in the options of a listing and in macros of the paper
  function labelsIn(text, key, to, m, how) {
    const out = P.labelPlaces(text, key, m).map((p) => ({ from: p.from, to: p.to, text: to || key, def: p.def, off: p.off }));
    const add = (from, len, more) => { if (!out.some((p) => p.from <= from && p.to >= from + len)) out.push({ from, to: from + len, text: to || key, ...more }); };
    for (const x of text.matchAll(new RegExp('([\\[,{]\\s*label\\s*=\\s*\\{?\\s*)' + esc(key) + '(?=\\s*[},\\]])', 'g'))) {
      const line = text.lastIndexOf('\n', x.index) + 1;
      add(x.index + x[1].length, key.length, { def: true, off: /(?:^|[^\\])%/.test(text.slice(line, x.index)) });
    }
    // \lemref{until} with \newcommand{\lemref}[1]{\cref{lem:#1}}, \refs{a}{b}
    for (const [name, pre] of how.refMacros) {
      if (!key.startsWith(pre)) continue;
      const k = key.slice(pre.length), fits = !to || to.startsWith(pre);
      if (k) for (const x of text.matchAll(new RegExp('\\\\' + name + '\\*?\\s*(?:\\[[^\\]]*\\]\\s*)?\\{([^{}]*)\\}', 'g'))) {
        let at = x.index + x[0].length - 1 - x[1].length;
        for (const part of x[1].split(',')) {
          if (part.trim() === k) add(at + part.indexOf(k), k.length, { text: to ? (fits ? to.slice(pre.length) : k) : k, off: m[x.index] !== '\\', ...(fits ? {} : { why: 'prefix', stuck: true, foot: `\\${name} writes ${pre} before it` }) });
          at += part.length + 1;
        }
      }
    }
    return out;
  }

  // what stands around a place
  const FLOAT = /^(figure|table|wrapfigure|wraptable|sidewaysfigure|sidewaystable|longtable|algorithm|SCfigure|SCtable|teaserfigure|marginfigure)\*?$/, GAMEY = /^(pcvstack|pchstack|pcimage|algorithmic|algpseudocode|pseudocode|games?|gameenv|experiment|algorithm|tabbing|lstlisting)\*?$|cbox$/;
  function placer(text, m, how) {
    const all = P.envs(m), body = /\\begin\s*\{document\}/.exec(m), titles = [], games = [], shown = [...m.matchAll(/\\\[[^]*?\\\]|\$\$[^$]*\$\$/g)].map((x) => [x.index, x.index + x[0].length]), isDefs = !body && how.pre;
    const start = body ? body.index : isDefs ? m.length : 0;
    for (const x of m.matchAll(/\\(?:part|chapter|(?:sub){0,2}section|(?:sub)?paragraph|caption(?:of\s*\{[^{}]*\})?|title|subtitle|titlerunning)\*?\s*(\[(?:[^[\]{}]|\{[^{}]*\})*\]\s*)?(?=\{)/g)) { const i = x.index + x[0].length, e = P.groupEnd(m, i); if (e > 0) titles.push([x.index, e]); }
    for (const e of all) if (how.theorems[e.env] || e.env === 'proof') { const n = P.nameOf(text, m, e); if (n) titles.push([n.from, n.to]); }
    for (const x of m.matchAll(/\\(?:procedure|pseudocode|game|experiment|oracle)[A-Za-z]*\*?\s*(?=[[{])/g)) { let i = x.index + x[0].length; for (;;) { const j = P.skip(m, i); if (!/[[{]/.test(m[j] || '')) break; const e = P.groupEnd(m, j); if (e < 0) break; i = e; } games.push([x.index, i]); }
    const within = (list, at) => list.some(([a, b]) => at >= a && at < b);
    return (at) => {
      const up = all.filter((e) => at >= e.from && at < e.to), float = up.findLast((e) => FLOAT.test(e.env));
      if (at < start) return within(titles, at) ? 'titles' : 'defs';
      if (within(titles, at)) return 'titles';
      if (up.some((e) => GAMEY.test(e.env)) || within(games, at)) return 'games';
      if (float && /table/.test(float.env)) return { kind: 'table', at: float.from };
      if (up.some((e) => P.MATHS.test(e.env) || /^displaymath/.test(e.env)) || within(shown, at)) return 'display';
      return up.some((e) => how.theorems[e.env] || e.env === 'proof' || e.env === 'restatable') ? 'statements' : 'text';
    };
  }
  const KINDS = { defs: 'Definitions', titles: 'Titles and captions', statements: 'Statements and proofs', display: 'Displayed equations', text: 'Text', games: 'Games and algorithms', table: 'Table',
    out: 'Not in this version of the paper', comment: 'Comments', verbatim: 'Verbatim and listings', named: 'With a name at its foot', glued: 'Beside another letter', font: 'In another font', other: 'In a pair of braces that do not match', prefix: 'By a macro that writes part of it', extra: 'Other files of the folder' };

  // what the paper defines, from all its files
  function setting(files, how = {}) {
    const h = { theorems: {}, macros: [], left: (m) => m, dead: (m) => m, extra: {}, preFiles: new Set(), ...how };
    h.own = new Set(h.macros); h.conditions = new Set(); h.refMacros = [];
    for (const t of Object.values(files)) {
      const m = P.mask(t);
      for (const x of m.matchAll(/\\newif\s*(\\if[A-Za-z@]+)/g)) { h.conditions.add(x[1]); h.own.add(x[1]); }
      for (const x of m.matchAll(/\\(?:DeclareMathOperator\*?|DeclarePairedDelimiter[A-Za-z]*|newcommandx|let|newrobustcmd|createprocedurecommand|createpseudocodecommand)\*?\s*\{?\s*(\\[A-Za-z@]+)/g)) h.own.add(x[1]);
      for (const d of P.definitions(m)) {
        if (d.env) continue;
        h.own.add('\\' + d.name);
        const x = /\\(?:label|[A-Za-z]*ref)\*?\s*\{([^{}#]*)#1\}/.exec(d.body);
        if (x) h.refMacros.push([d.name, x[1].trim()]);
      }
    }
    return h;
  }

  function find(files, what, to = '', how0 = {}) {
    const how = how0.refMacros ? how0 : setting(files, how0), out = [], order = how.order || Object.keys(files);
    if (what.kind === 'macro' && to) to = bare(to.trim());
    for (const file of [...order, ...Object.keys(how.extra)]) {
      const beside = !(order.includes(file)), text = beside ? how.extra[file] : files[file];
      if (typeof text !== 'string' || !text.includes(what.kind === 'label' && how.refMacros.length ? '' : what.kind === 'label' ? what.name : what.name.replace(/^\\/, '').slice(0, 1))) continue;
      const m = P.mask(text), live = how.left(m), dead = how.dead(m), kindAt = placer(text, m, { ...how, pre: how.preFiles.has(file) });
      const put = (p, kind, on, more = {}) => out.push({ file, on, kind, ...p, ...more });
      const main = (p) => {
        const k = kindAt(p.from), kind = typeof k === 'string' ? k : k.kind;
        if (beside) put(p, 'extra', /\.bib$/.test(file)); else if (dead[p.from] === ' ' && m[p.from] !== ' ') put(p, 'comment', false); else if (live[p.from] === ' ' && m[p.from] !== ' ') put({ ...p, was: p.why }, 'out', !p.why && !p.stuck);
        else if (p.why) put(p, p.why, false); else put(p, kind, true, kind === 'table' ? { table: k.at } : {});
      };
      if (what.kind === 'label') { for (const p of labelsIn(text, what.name, to, m, how)) if (p.off) put(p, /^\s*$/.test(hidden(text, m)[0].slice(p.from, p.to)) ? 'verbatim' : 'comment', false); else main(p); continue; }
      for (const p of inText(m, what, to, how)) main(p);
      const [notes, code] = hidden(text, m);
      for (const p of inText(notes, what, to, how)) if (!p.why) put(p, 'comment', false);
      if (what.kind === 'macro' || isWord(what.name)) for (const p of inText(code, { kind: 'macro', name: what.name }, what.kind === 'macro' ? to : '', how)) put({ ...p, text: to || what.name }, 'verbatim', false);
    }
    const at = new Map(order.map((f, i) => [f, i]));
    out.sort((a, b) => (at.get(a.file) ?? 999) - (at.get(b.file) ?? 999) || a.from - b.from || (b.on ? 1 : 0) - (a.on ? 1 : 0));
    // (a formula in the title of a game is found twice: no place overlaps another)
    return out.filter((p, i) => { for (let k = i - 1; k >= 0 && out[k].file === p.file && k > i - 6; k--) if (!out[k].twice && out[k].to > p.from) { p.twice = true; return false; } return true; });
  }

  function symbolsOf(src) {
    const out = [], [a, b] = core().mathSpan(src), toks = core().symbols(src.slice(a, b));
    toks.forEach((x, i) => {
      let name = x.t;
      if (/^\\(?:math(?:bb|bf|cal|frak|it|rm|scr|sf|tt|ds|bfsf)|boldsymbol|bm)$/.test(name)) {
        const n = toks[i + 1];
        if (!n || !(/^(?:[A-Za-z]|\\[A-Za-z]+)$/.test(n.t)) || (toks[i + 2] && toks[i + 2].prot === n.prot && n.prot && toks[i + 2].t !== '}')) return;
        name = `${name}{${n.t}}`;
      } else if (x.prot || !(/^[A-Za-z]$/.test(name) || (isWord(name) && !BUILT.test(name)))) return;
      else if (/^[A-Za-z]$/.test(name)) { const p = toks[i - 1], q = toks[i + 1]; if ([p, q].some((y) => y && /^[A-Za-z]$/.test(y.t) && !y.prot && (y.b === x.a || x.b === y.a))) return; }
      const f = footOf(src.slice(a + x.ob));
      if (f && /^[A-Za-z]$|^\\/.test(x.t)) { const s = `${name}${/^\s*_\s*(?:\{(?:[^{}]|\{[^{}]*\})*\}|\\[A-Za-z]+\s*\{[^{}]*\})/.exec(src.slice(a + x.ob))[0].replace(/\s+/g, '')}`; if (!out.some((o) => o.name === s)) out.push({ name: s, at: a + x.a, to: a + x.ob }); }
      if (!out.some((o) => o.name === name)) out.push({ name, at: a + x.a, to: a + x.ob });
    });
    return out;
  }

  function at(text, off, how) {
    const m = P.mask(text);
    // a label, at its \label or a reference
    for (const x of text.matchAll(/\\((?:[A-Za-z]*ref(?:range)?)|label|hyperlink)\*?\s*(\[[^\]]*\]\s*)?((?:\{[^{}]*\})+)|\blabel\s*=\s*\{?([^\s{},\]]+)/g)) {
      if (x.index > off) break;
      if (x.index + x[0].length < off) continue;
      if (x[4]) return { kind: 'label', name: x[4] };
      if (x[1] === 'hyperref' && x[2] && off <= x.index + x[0].length - x[3].length) return { kind: 'label', name: x[2].trim().slice(1, -1).trim() };
      let i = x.index + x[0].length - x[3].length, best = '';
      for (const k of x[3].split(/[{},]/)) { if (k.trim() && (!best || i <= off)) best = k.trim(); i += k.length + 1; }
      if (best && x[1] !== 'hyperref') return { kind: 'label', name: best };
    }
    const region = maths(m, how.own).filter(([a, b]) => off >= a && off <= b).sort((p, q) => (p[1] - p[0]) - (q[1] - q[0]))[0];
    let word = null;
    for (const x of m.slice(Math.max(0, off - 60), off + 60).matchAll(/\\[A-Za-z@]+/g)) { const a = Math.max(0, off - 60) + x.index; if (a <= off && a + x[0].length >= off) word = x[0]; }
    if (word && how.own.has(word)) return { kind: 'macro', name: word };
    if (region) {
      const src = m.slice(...region), here = [];
      for (const x of core().symbols(src)) if (region[0] + x.oa <= off && region[0] + x.ob >= off && /^(?:[A-Za-z]|\\[A-Za-z]+)$/.test(x.t)) here.push(x);
      const x = here.find((y) => region[0] + y.oa === off) || here[0];
      if (x && x.prot && /^\\(?:math|bold|bm)/.test(x.prot)) return { kind: 'symbol', name: `${x.prot}{${x.t}}` };
      if (x && !x.prot && !BUILT.test(x.t)) return { kind: 'symbol', name: x.t };
    }
    return word && !BUILT.test(word) ? { kind: 'symbol', name: word } : null;
  }

  function bad(what, to, how) {
    const t = (to || '').trim();
    if (!t) return 'Write the new name';
    if (what.kind === 'label') {
      if (/[\s{},%\\#~]/.test(t)) return 'A label cannot hold spaces or { } , % \\ # ~';
      return '';
    }
    if (what.kind === 'macro') {
      if (!/^\\?[A-Za-z]+$/.test(t)) return 'The name of a macro is a \\ and letters only';
      if (how.conditions.has(what.name) && !/^\\?if[A-Za-z]/.test(t)) return 'The name of a condition begins with \\if';
      if (/^\\?(?:end|begin|relax|def|csname)/.test(t) && !how.own.has(bare(t)) && /^\\?end/.test(t)) return 'LaTeX does not allow a macro that begins with \\end';
      return '';
    }
    if (/\$/.test(t)) return 'Without the $ signs';
    if (/(^|[^\\])[%#&]/.test(t)) return '%, # and & cannot stand in a symbol';
    if (!core().balanced(t) || /(^|[^\\])(?:\\\\)*\\$/.test(t)) return 'A brace or a letter is missing';
    return '';
  }
  return { find, at, bad, bare, setting, symbolsOf, maths, hidden, KINDS, footOf, isWord };
})();
if (typeof module !== 'undefined') module.exports = RENAME;
