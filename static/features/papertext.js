// The paper as text: where its environments, labels and references stand and
// what numbers they get.  Nothing here needs a page, so Node can load it.
// A place is an offset in the text of a file; an edit is { file, from, to, text }.
//
//   mask(text)                     the text, with comments and verbatim parts as spaces
//   envs(masked)                   [{ env, from, open, close, to }], in order of their start
//   count(files, main, resolve, theorems)  the numbers of statements, sections, floats, equations
//   labelPlaces(text, key)         where a label is defined and referred to
//   splice(text, edits), moved(edits, at)
'use strict';
const PTEXT = (() => {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  function mask(text) {
    // one pass, so that a % in \verb and a \verb in a comment are both read as LaTeX reads them
    return text.replace(/\\(?:verb|lstinline)\*?([^\sA-Za-z*{[])[^\n]*?\1|\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|comment|filecontents\*?)\}[^]*?\\end\{\2\}|\\[^]|%[^\n]*/g,
      (m) => (/^%|^\\verb|^\\lstinline.|^\\begin/.test(m) ? blank(m) : m));
  }
  function envs(m) {
    const out = [], open = [];
    for (const x of m.matchAll(/\\(begin|end)\s*\{([^{}]*)\}/g)) {
      const env = x[2].trim();
      if (x[1] === 'begin') { const e = { env, from: x.index, open: x.index + x[0].length, close: -1, to: -1, up: open[open.length - 1] || null }; out.push(e); open.push(e); continue; }
      const i = open.findLastIndex((e) => e.env === env);
      if (i < 0) continue;
      open[i].close = x.index; open[i].to = x.index + x[0].length; open.length = i;
    }
    return out.filter((e) => e.to >= 0);
  }
  function groupEnd(s, i) {
    const shut = s[i] === '[' ? ']' : '}';
    let d = 0;
    for (let k = i; k < s.length; k++) {
      if (s[k] === '\\') { k++; continue; }
      if (s[k] === '{') d++;
      else if (s[k] === '}') { d--; if (!d && shut === '}') return k + 1; if (d < 0) return -1; }
      else if (s[k] === shut && !d) return k + 1;
    }
    return -1;
  }
  const skip = (s, i) => { while (/\s/.test(s[i] || '')) i++; return i; };
  // the [name] of a statement: { from, to, text }, or null
  function nameOf(text, m, e) {
    const i = skip(m, e.open);
    if (m[i] !== '[') return null;
    const to = groupEnd(m, i);
    return to < 0 || to > e.close ? null : { from: i, to, text: text.slice(i + 1, to - 1) };
  }
  const MATHS = /^(equation|align|gather|multline|flalign|alignat|eqnarray|subequations)\*?$/;
  // the label of the environment itself, not of an equation or another statement in it
  function ownLabel(m, e, all) {
    const inner = all.filter((x) => x !== e && x.from > e.from && x.to < e.to && !/^(itemize|enumerate|description|center|minipage)$/.test(x.env));
    for (const x of m.slice(e.open, e.close).matchAll(/\\label\s*\{([^{}]*)\}/g)) {
      const at = e.open + x.index;
      if (!inner.some((y) => at > y.from && at < y.to)) return { key: x[1].trim(), from: at, to: at + x[0].length };
    }
    return null;
  }

  // ------------------------------------------------------------- the numbers
  //
  // count() goes over the paper as LaTeX does: counters that step, start again
  // within others and print as \thesection says.  Where that cannot be told from
  // the text (a counter set by a macro), v is '' and the page shows the name.
  const table = () => Object.create(null);      // keyed by names of the paper: \toString and \constructor are names like any other
  const LEVEL = { part: 0, chapter: 0, section: 1, subsection: 2, subsubsection: 3, paragraph: 4, subparagraph: 5 };
  const ROMAN = [['m', 1000], ['cm', 900], ['d', 500], ['cd', 400], ['c', 100], ['xc', 90], ['l', 50], ['xl', 40], ['x', 10], ['ix', 9], ['v', 5], ['iv', 4], ['i', 1]];
  const roman = (n) => ROMAN.reduce((s, [r, k]) => { while (n >= k) { s += r; n -= k; } return s; }, '');
  const SHOW = {
    arabic: String, roman, Roman: (n) => roman(n).toUpperCase(),
    alph: (n) => (n > 0 && n < 27 ? String.fromCharCode(96 + n) : ''), Alph: (n) => (n > 0 && n < 27 ? String.fromCharCode(64 + n) : ''),
  };
  // the text of a \tag or a label of a list, where it is only text
  const plainText = (s) => {
    const t = s.replace(/\\(?:textbf|textit|textrm|textsf|textup|textnormal|text|emph|mathrm|mbox|bfseries|itshape|upshape|normalfont|rmfamily|sffamily|bf|it|rm|protect)(?![A-Za-z])\s*/g, '').replace(/\\[,;! ]/g, '');
    return /[\\$#]/.test(t) ? null : t.replace(/[{}]/g, '').trim();
  };
  // m without what this version of the paper leaves out.  condAt(m, i): the
  // conditional that starts at i (latex.js); value(cond): true, false or null.
  // dim: gets the places [from, to] that nobody can tell are printed or not.
  const BRANCHES = /^\\(?:ifthenelse|iftoggle|ifbool|ifboolexpr|ifstr\w+|ifdef\w*|ifundef|ifcs\w+|ifblank|ifnum\w+|ifdim\w+|@ifundefined|@ifpackageloaded|@ifclassloaded|IfFileExists|InputIfFileExists)(?![A-Za-z@])\s*(?=\{)/;
  function without(m, condAt, value, swallow = [], dim = []) {
    if (swallow.length) {           // \ignore{ … }
      const RE = new RegExp('\\\\(?:' + swallow.join('|') + ')\\s*(?=\\{)', 'g');
      for (let x; (x = RE.exec(m));) { const a = x.index + x[0].length, b = groupEnd(m, a); if (b > 0) { m = m.slice(0, x.index) + blank(m.slice(x.index, b)) + m.slice(b); RE.lastIndex = b; } }
    }
    const open = [], cuts = [];
    const off = () => open.some((c) => c.v !== null && c.v === c.other);
    let from = -1;
    const turn = (at, end) => { if (off()) { if (from < 0) from = end; } else if (from >= 0) { cuts.push([from, at]); from = -1; } };
    for (let i = 0; i < m.length; i++) {
      const ch = m[i], top = open[open.length - 1];
      if (ch === '{' && top && top.style === 'brace') { top.depth++; continue; }
      if (ch === '}' && top && top.style === 'brace') {
        if (top.depth) { top.depth--; continue; }
        const n = top.other || top.never ? null : /^\s*\{/.exec(m.slice(i + 1, i + 80));
        if (n) { top.other = true; turn(i, i + 1 + n[0].length); i += n[0].length; } else { const o = open.pop(); if (o.v === null) dim.push([o.at, i + 1]); turn(i, i + 1); }
        continue;
      }
      if (ch !== '\\') continue;
      // (these name a conditional and do not open it)
      const def = /^\\(?:newif|let|def|gdef|show|expandafter\\newif)\s*\\[A-Za-z@]+(?:\s*=?\s*\\if[A-Za-z@]*)?/.exec(m.slice(i, i + 90));
      if (def) { i += def[0].length - 1; continue; }
      const c = condAt(m, i);
      if (!c) {
        const b = BRANCHES.exec(m.slice(i, i + 60));
        if (b) {
          let to = i + b[0].length;
          for (let k = 0; k < 5 && m[skip(m, to)] === '{'; k++) { const e = groupEnd(m, skip(m, to)); if (e < 0) break; to = e; }
          dim.push([i, to]);
        }
        i++; continue;
      }
      if (c.kind === 'begin') { open.push({ at: i, v: c.name === 'iffalse' || c.never ? false : c.name === 'iftrue' ? true : value(c), other: false, style: c.style, never: c.never, depth: 0 }); if (c.name === 'iffalse' || c.never) open[open.length - 1].v = false; }
      else {
        const k = open.findLastIndex((x) => x.style === c.style);
        if (k >= 0) { if (c.kind === 'else') open[k].other = true; else { for (const o of open.splice(k)) if (o.v === null) dim.push([o.at, c.end]); } }
      }
      turn(i, c.end); i = c.end - 1;
    }
    // (never closed: what follows is anybody's guess)
    if (open.length) dim.push([open[0].at, m.length]);
    let out = '', at = 0;
    for (const [a, b] of cuts) { if (b <= a) continue; out += m.slice(at, a) + blank(m.slice(a, b)); at = b; }
    return out + m.slice(at);
  }

  const FLOATS = { figure: 'figure', table: 'table', wrapfigure: 'figure', wraptable: 'table', sidewaysfigure: 'figure', sidewaystable: 'table', SCfigure: 'figure', SCtable: 'table', longtable: 'table', algorithm: 'algorithm', algorithm2e: 'algorithm', marginfigure: 'figure', teaserfigure: 'figure' };
  const ROWS = /^(equation|align|gather|multline|flalign|alignat|eqnarray|IEEEeqnarray)(\*?)$/;
  const EVENT = new RegExp([
    '\\\\(begin|end)\\s*\\{([^{}]*)\\}',                                                          // 1 2
    '\\\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(\\*?)(?![A-Za-z*])', // 3 4
    '\\\\(appendix|appendices)(?![A-Za-z])',                                                                 // 5
    '\\\\label\\s*(?:\\[[^\\]]*\\])?\\s*\\{([^{}]*)\\}',                                          // 6
    '\\\\(?:input|include|subfile)\\s*\\{([^{}]*)\\}',                                            // 7
    '\\\\(caption|captionof|subfloat|subcaptionbox|subfigure|subcaption)(\\*?)(?![A-Za-z])',      // 8 9
    '\\\\([A-Za-z]*ref(?:range)?)\\*?\\s*\\{([^{}]*)\\}(?:\\s*\\{([^{}]*)\\})?',                  // 10 11 12
    '\\\\(setcounter|addtocounter|stepcounter|refstepcounter)\\s*\\{([^{}]*)\\}(?:\\s*\\{((?:[^{}]|\\{[^{}]*\\})*)\\})?', // 13 14 15
    '\\\\(?:renewcommand|def|gdef|renewrobustcmd)\\*?\\s*\\{?\\s*\\\\the([A-Za-z]+)\\s*\\}?\\s*(?=\\{)',  // 16
    '\\\\(numberwithin|counterwithin|counterwithout)(\\*?)\\s*(?:\\[[^\\]]*\\])?\\s*\\{([^{}]*)\\}\\s*\\{([^{}]*)\\}', // 17 18 19 20
    '\\\\newfloat\\s*(?:\\[[^\\]]*\\])?\\s*\\{([^{}]*)\\}(?:\\s*\\{[^{}]*\\}){2}(?:\\s*\\[([^\\]]*)\\])?', // 21 22
    '\\\\(item)(?![A-Za-z])',                                                                     // 23
    '\\\\([A-Za-z]*[cC]ite[A-Za-z]*)\\*?\\s*((?:\\[(?:[^\\]{}]|\\{[^{}]*\\})*\\]\\s*){0,2})\\{([^{}]*)\\}', // 24 25 26
    '\\\\bibitem\\s*(\\[(?:[^\\[\\]{}]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*\\])?\\s*\\{([^{}]*)\\}',   // 27 28
    '\\\\(footnote|footnotetext|thanks)\\s*(?:\\[[^\\]]*\\])?\\s*(?=\\{)',                        // 29
    '\\\\DeclareFloatingEnvironment\\s*(?:\\[([^\\]]*)\\])?\\s*\\{([^{}]*)\\}',                   // 30 31
    '(\\\\def\\s*\\\\@currentlabel(?![A-Za-z])|\\\\edef\\s*\\\\@currentlabel(?![A-Za-z]))',       // 32
  ].join('|'), 'g');

  // The macros and environments a text defines: [{ name, env, n, body, end, from, a, b }],
  // n: how many arguments, a to b: where the bodies stand
  const DEFINES = /\\(?:(newcommand|renewcommand|providecommand|DeclareRobustCommand|newrobustcmd|renewrobustcmd)\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))|(def|gdef|edef|xdef)\s*\\([A-Za-z@]+)((?:\s*\[?#\d\]?)*)\s*(?=\{)|((?:New|Renew|Provide|Declare)DocumentCommand)\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))|((?:re)?newenvironment|(?:New|Renew|Provide|Declare)DocumentEnvironment|(?:Re)?[nN]ewEnviron)\*?\s*\{([^{}]*)\})/g;
  function definitions(m) {
    const out = [];
    DEFINES.lastIndex = 0;
    for (let x; (x = DEFINES.exec(m));) {
      const name = x[2] || x[3] || x[5] || x[8] || x[9] || (x[11] || '').trim(), env = !!x[10], d = { name, env, n: 0, end: '', from: x.index };
      let i = skip(m, x.index + x[0].length);
      const group = () => { const to = m[i] === '{' ? groupEnd(m, i) : -1; if (to < 0) return null; const g = [i + 1, to - 1]; i = to; return g; };
      if (/Document/.test(x[7] || x[10] || '')) { const g = group(); if (!g) continue; d.n = (m.slice(...g).replace(/\{[^{}]*\}/g, '').match(/[A-Za-z]/g) || []).length; i = skip(m, i); }
      else if (x[4]) d.n = (x[6].match(/#/g) || []).length;
      else for (let k = 0; k < 2 && m[i] === '['; k++) { const to = groupEnd(m, i); if (to < 0) break; if (!k) d.n = +m.slice(i + 1, to - 1) || 0; else d.opt = true; i = skip(m, to); }
      const g = group();
      if (!g) continue;
      d.body = m.slice(...g); d.a = g[0]; d.b = g[1];
      if (env && !/Environ$/.test(x[10])) { i = skip(m, i); const e = group(); if (e) { d.end = m.slice(...e); d.b = e[1]; } }
      else if (env) d.whole = true;
      out.push(d);
      DEFINES.lastIndex = d.b;
    }
    return out;
  }
  // (numbers what is in it, or its lines; the label of a line has no number we know)
  const LINES = /\\begin\s*\{\s*(?:enumerate|itemize|description|list|trivlist|algorithmic|algpseudocode|compactenum|inparaenum|tabbing)\*?\s*\}|\\(?:list|enumerate|algorithmic|item)(?![A-Za-z@])/;
  // Environments that give no number and hide none: a label in them is that of what is around
  const PLAIN = /^(document|abstract|center|centering|flushleft|flushright|minipage|proof|quote|quotation|verse|small|footnotesize|scriptsize|tiny|normalsize|large|figure|table|sideways|sidewaysfigure|sidewaystable|tabular[xy*]?|tabulary|tabu|array|adjustbox|adjustwidth|threeparttable|tablenotes|multicols|multicols\*|spacing|singlespace|onehalfspace|doublespace|landscape|framed|mdframed|shaded|tcolorbox|tikzpicture|pgfpicture|scope|axis|appendices|appendix|subappendices|thebibliography|acks|acknowledgments|acknowledgements|frontmatter|IEEEkeywords|keywords|keyword|CCSXML|restatable|restatable\*|math|displaymath|aligned|alignedat|gathered|split|cases|dcases|rcases|[pbvBV]?matrix|smallmatrix|subarray|itemize|enumerate|description|samepage|sloppypar|raggedright|raggedleft|savenotes|figwindow|picture|pspicture|small|comment|titlepage|NoHyper|CJK\*?|refsection|refsegment|wrapfigure|wraptable|strip|widetext|boxedminipage|fbox|Form|filecontents)\*?$/;

  // The numbers as LaTeX would give them, in the order of reading:
  // { labels: { key: { v, type, counter } }, list: [{ env, file, from, v, key }],
  //   refs: { key: n }, heads: [{ level, num }], cites: [key], bibitems: { key: v } }
  // how: { cls: the class with its options, styles: the paper's own .sty files,
  //   clean(m, dim): m without the parts left out (see without) }
  // No number is better than a wrong one.  A counter is lost from the place on
  // where it cannot be told whether it steps: in a conditional nobody can decide,
  // at a macro of the paper that numbers something by itself.  It is known again
  // where the counter above it steps, or where it is set.
  function count(files, main, resolve = {}, theorems = {}, how = {}) {
    const labels = table(), list = [], refs = table(), heads = [], cites = new Set(), bibitems = table();
    const [cls, opts = ''] = (how.cls || 'article').split('/'), ieee = cls === 'IEEEtran', book = /^(book|report|scrbook|scrreprt|memoir)$/.test(cls);
    const n = table(), the = table(), kids = table(), floats = Object.assign(table(), FLOATS);
    theorems = Object.assign(table(), theorems);
    let odd = false;                    // the number of the last step cannot be told
    const lost = new Set();             // counters whose value cannot be told any more
    const define = (c, within, form) => {
      if (within) { (kids[within] = kids[within] || new Set()).add(c); the[c] = form || `\\the${within}.\\arabic{${c}}`; } else the[c] = form || `\\arabic{${c}}`;
    };
    define('part', '', '\\Roman{part}'); define('chapter', '');
    define('section', book ? 'chapter' : '', ieee ? '\\Roman{section}' : '');
    define('subsection', 'section', ieee ? '\\thesection-\\Alph{subsection}' : '');
    define('subsubsection', 'subsection', ieee ? '\\thesubsection\\arabic{subsubsection}' : '');
    define('paragraph', 'subsubsection', ieee ? '\\thesubsubsection\\alph{paragraph}' : ''); define('subparagraph', 'paragraph');
    for (const c of ['equation', 'figure', 'table', 'algorithm']) define(c, book ? 'chapter' : '', ieee && c === 'table' ? '\\Roman{table}' : '');
    for (const t of Object.values(theorems)) if (t.counter && !the[t.counter]) define(t.counter, t.within || '');
    let depthNo = /^(llncs|lncs|svjour3?)$/.test(cls) ? 2 : book ? 2 : 3;
    const value = (c, seen = 0) => {
      if (lost.has(c) || the[c] === null || seen > 6) return null;
      let bad = false;
      const s = (the[c] || `\\arabic{${c}}`).replace(/\\(arabic|roman|Roman|alph|Alph)\s*\{([^{}]*)\}|\\@(arabic|roman|Roman|alph|Alph)\s*\\c@([A-Za-z]+)|\\the([A-Za-z]+)(?:\s*\{\})?/g, (_, f, a, f2, a2, t) => {
        if (t) { const v = value(t, seen + 1); if (v === null) bad = true; return v; }
        const k = a || a2;
        if (lost.has(k)) bad = true;
        return SHOW[f || f2](n[k] || 0);
      });
      const v = bad ? null : plainText(s);
      return v;
    };
    let dim = false;                    // in a part that is perhaps printed
    const lose = (c) => { lost.add(c); for (const k of kids[c] || []) lose(k); };
    const clear = (c) => { for (const k of kids[c] || []) { n[k] = 0; if (dim) lost.add(k); else lost.delete(k); clear(k); } };
    const step = (c) => { n[c] = (n[c] || 0) + 1; clear(c); if (dim) lose(c); return value(c) || ''; };
    const set = (c, src, add) => {
      if (dim) { if (c === 'secnumdepth') for (const k of Object.keys(LEVEL)) lose(k); lose(c); return; }
      const t = (src || '').trim(), v = /^-?\d+$/.test(t) ? +t : (t = /^\\value\s*\{([^{}]*)\}$/.exec(src || '')) => (t && !lost.has(t[1]) ? n[t[1]] || 0 : null);
      const w = typeof v === 'number' ? v : v();
      if (c === 'secnumdepth') { if (w !== null) depthNo = add ? depthNo + w : w; return; }
      if (w === null) lost.add(c); else { n[c] = add ? (n[c] || 0) + w : w; if (!add) lost.delete(c); }
    };
    // cleveref names a statement by its counter, unless something gives it an alias of its own
    const named = /^(llncs|lncs|svjour3?)$/.test(cls) || Object.values(files).some((t) => /\b(?:thmtools|aliascnt|declaretheorem)\b/.test(t));
    const own = table(), restated = table(), ready = table(), NOTHING = { v: '', type: '', counter: '' };
    const clean = (m, d) => (how.clean ? how.clean(m, d) : m);
    const isCond = (b) => { let k = 0; for (const x of b.matchAll(/\\(newif\s*\\|let\s*\\)?(if[A-Za-z@]*|fi)(?![A-Za-z@])/g)) if (!x[1]) { if (x[2] === 'fi') k--; else if (!how.condAt || how.condAt(b, x.index)) k++; } return k !== 0; };
    // (\ifthen of the paper's own is a macro like any other: it opens nothing)
    const NOTIF = [...new Set([...(Object.values(files).join('\n') + (how.styles || '')).matchAll(/\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand)\*?\s*\{?\s*\\if([A-Za-z]+)/g)].map((x) => x[1]))];
    const notIf = NOTIF.length ? new RegExp('\\\\if(?=(?:' + NOTIF.join('|') + ')(?![A-Za-z@]))', 'g') : null;
    const take = (m0) => {
      const m1 = notIf ? mask(m0).replace(notIf, '\\zf') : mask(m0), defs = definitions(m1).filter((d) => !/^(?:the[A-Za-z]+|@currentlabel)$/.test(d.name));
      // (what a definition holds is counted where it is used)
      let m = '', at = 0;
      for (const d of defs) { m += m1.slice(at, d.a) + blank(m1.slice(d.a, d.b)); at = d.b; }
      const dims = [];
      m = clean(m + m1.slice(at), dims);
      for (const d of defs) if (m[d.from] === '\\') (own[(d.env ? '{' : '') + d.name] = own[(d.env ? '{' : '') + d.name] || []).push(d);
      for (const x of m.matchAll(/\\begin\s*\{restatable(\*?)\}\s*(?:\[(?:[^\[\]{}]|\{[^{}]*\})*\]\s*)?\{([^{}]*)\}\s*\{([^{}]*)\}/g)) {
        const to = m.indexOf('\\end{restatable' + x[1] + '}', x.index);
        restated[x[3].trim()] = { of: x[2].trim(), star: !!x[1], keys: [], eq: /\\begin\s*\{(?:equation|align|gather|multline|flalign|alignat|eqnarray|subequations)\}/.test(m.slice(x.index, to)) };
      }
      return { m, dims };
    };
    if (how.styles) take(how.styles);
    for (const f of Object.keys(files)) if (/\.(?:tex|ltx|latex|sty|cls|def|inc|tikz)$/i.test(f) || f === main) ready[f] = take(files[f] || '');
    // what a macro does with its arguments: 'drop' (never printed), 'dim' (perhaps, or twice)
    const fate = table();
    for (const [name, all] of Object.entries(own)) {
      if (name[0] === '{') continue;
      const each = all.map((d) => {
        const dims = [], b = clean(d.body, dims), at = [];
        for (let k = 1; k <= d.n; k++) {
          const uses = [...b.matchAll(new RegExp('#' + k, 'g'))];
          at.push(!uses.length ? 'drop' : uses.length > 1 || uses.some((u) => dims.some(([a, z]) => u.index > a && u.index < z)) ? 'dim' : '');
        }
        return at;
      });
      const at = each[0].map((f, k) => (each.every((e) => e[k] === f) ? f : 'dim'));
      if (at.some(Boolean)) fate[name] = { at, opt: all.some((d) => d.opt) };
    }
    const fated = Object.keys(fate).filter((k) => /^[A-Za-z]+$/.test(k));
    const settle = (m, dims) => {
      if (!fated.length) return m;
      const RE = new RegExp('\\\\(' + fated.join('|') + ')(?![A-Za-z@])\\*?', 'g');
      for (let x; (x = RE.exec(m));) {
        const { at, opt } = fate[x[1]];
        let i = x.index + x[0].length;
        for (let k = 0; k < at.length; k++) {
          const j = skip(m, i);
          if (!k && opt && m[j] !== '[') continue;
          if (m[j] !== '{' && m[j] !== '[') break;
          const to = groupEnd(m, j);
          if (to < 0) break;
          if (at[k] === 'drop') m = m.slice(0, j + 1) + blank(m.slice(j + 1, to - 1)) + m.slice(to - 1); else if (at[k]) dims.push([j, to]);
          i = to;
        }
      }
      return m;
    };
    for (const r of Object.values(ready)) r.m = settle(r.m, r.dims);
    // what a macro or an environment of the paper steps by itself: a set of counters
    const TOUCH = /\\begin\s*\{([^{}#]*)\}|\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(?![A-Za-z*@])|\\(caption)(?![A-Za-z*@])|\\(?:setcounter|addtocounter|stepcounter|refstepcounter)\s*\{([^{}]*)\}|\\(appendix)(?![A-Za-z@])|\\(?:renewcommand|def|gdef)\*?\s*\{?\s*\\the([A-Za-z]+)|\\([A-Za-z@]+)/g;
    const KNOWN = /^(?:begin|end|input|include|label|caption|captionof|item|part|chapter|section|subsection|subsubsection|paragraph|subparagraph|appendix|appendices|cite\w*|\w*ref|footnote|thanks|bibitem|State|STATE|setcounter|addtocounter|stepcounter|refstepcounter)$/;
    const reach = table();
    const touches = (src, path) => {
      const out = new Set();
      const add = (k) => { for (const c of touched(k, path)) out.add(c); };
      src = clean(src, []);
      if (isCond(src)) out.add('?');
      for (const x of src.matchAll(TOUCH)) {
        if (x[1] !== undefined) {
          const e = x[1].trim(), r = ROWS.exec(e);
          if (theorems[e]) { if (theorems[e].counter) out.add(theorems[e].counter); } else if (r ? !r[2] : e === 'subequations') out.add('equation');
          else if (own['{' + e]) add('{' + e);
          else if (floats[e]) out.add('float:' + floats[e]);
        } else if (x[2]) out.add(x[2]); else if (x[3]) out.add('caption');
        else if (x[4]) out.add(x[4].trim()); else if (x[5]) { out.add('section'); out.add('the:section'); } else if (x[6]) out.add('the:' + x[6]);
        else if (own[x[7]] && !KNOWN.test(x[7])) add(x[7]);
      }
      if (out.has('caption')) for (const c of [...out]) if (c.startsWith('float:')) { out.add(c.slice(6)); out.delete('caption'); }
      for (const c of [...out]) if (c.startsWith('float:')) out.delete(c);
      return out;
    };
    const touched = (k, path = []) => {
      if (reach[k]) return reach[k];
      if (path.includes(k) || path.length > 8) return new Set();
      const out = new Set();
      for (const d of own[k]) for (const c of touches(d.body, [...path, k])) out.add(c);
      if (!path.length) reach[k] = out;
      return out;
    };
    const watch = [...Object.keys(own).filter((k) => /^[A-Za-z]+$/.test(k) && !KNOWN.test(k) && touched(k).size), ...Object.keys(restated).filter((k) => /^[A-Za-z]+$/.test(k))];
    const EVENTS = new RegExp(EVENT.source + '|\\\\(State|STATE' + watch.map((k) => '|' + k).join('') + ')(?![A-Za-z@])(\\*?)', 'g');  // 33 34
    let here = null, depth = 0, started = false, app = false, alone = false;
    const enumOpts = (raw, d) => {      // how the items of an enumerate print
      const c = 'enum' + ['i', 'ii', 'iii', 'iv'][d - 1], own = ['\\arabic', '\\alph', '\\roman', '\\Alph'][d - 1];
      const o = { c, form: (k) => { const at = SHOW[own.slice(1)](k); return at; }, start: 0 };
      if (!raw) return o;
      const lab = /(?:^|,)\s*(ref|label)\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|[^,]*)/g;
      let m, use = null, isRef = false;
      while ((m = lab.exec(raw))) if (!isRef) { use = m[2]; isRef = m[1] === 'ref'; }
      const st = /(?:^|,)\s*start\s*=\s*(\d+)/.exec(raw);
      if (st) o.start = +st[1] - 1;
      if (/(?:^|,)\s*resume/.test(raw)) o.form = () => null;
      else if (use !== null) o.form = (k) => plainText(use.replace(/^\{([^]*)\}$/, '$1').replace(/\\(arabic|roman|Roman|alph|Alph)\s*(?:\*|\{[^{}]*\})/g, (_, f) => SHOW[f](k)));
      else if (!/=/.test(raw)) o.form = how.enumerate ? (k) => { const f = /[1aAiI]/.exec(raw.replace(/\{[^{}]*\}/g, '')); return f ? SHOW[{ 1: 'arabic', a: 'alph', A: 'Alph', i: 'roman', I: 'Roman' }[f[0]]](k) : null; }
        : (k) => plainText(raw.replace(/[1aAiI]/, (f) => SHOW[{ 1: 'arabic', a: 'alph', A: 'Alph', i: 'roman', I: 'Roman' }[f]](k)));
      o.own = use !== null || !/=/.test(raw);
      return o;
    };
    let inRows = -1;                    // up to here the labels are given
    function rows(m, x, env, star, file) {
      const to = m.indexOf('\\end{' + env + star + '}', x.index), src = to < 0 ? '' : m.slice(x.index, to);
      inRows = to;
      let flat = src.slice(x[0].length);
      // (the rows of an inner aligned or a matrix have no numbers of their own)
      for (let k = 0; k < 5; k++) flat = flat.replace(/\\begin\s*\{([^{}]*)\}(?:(?!\\begin)[^])*?\\end\s*\{\1\}/g, (t) => t.replace(/\\\\/g, '  '));
      let d = 0, cut = [''];
      for (let i = 0; i < flat.length; i++) {
        if (flat[i] === '\\') {
          if (flat[i + 1] === '\\' && !d && env !== 'equation' && env !== 'multline') { cut.push(''); i++; continue; }
          cut[cut.length - 1] += flat[i] + (flat[i + 1] || ''); i++; continue;
        }
        if (flat[i] === '{') d++; else if (flat[i] === '}') d--;
        cut[cut.length - 1] += flat[i];
      }
      if (cut.length > 1 && !cut[cut.length - 1].replace(/^\s*\*?\s*\[[^\]]*\]/, '').trim()) cut.pop();
      for (const r of cut) {
        const tag = /\\tag\*?\s*(?=\{)/.exec(r);
        let v = null;
        if (tag) { const i = tag.index + tag[0].length, e = groupEnd(r, i); v = e < 0 ? null : plainText(r.slice(i + 1, e - 1).replace(/\\(?:eq)?ref\s*\{([^{}]*)\}/g, (_, k) => (labels[k.trim()] || {}).v || '\\?')); }
        else if (star || /\\(nonumber|notag)(?![A-Za-z])/.test(r)) continue;
        else v = step('equation');
        const one = { v: v || '', type: 'equation', counter: tag ? 'tag' : 'equation' };
        if (!tag) list.push({ env, file, from: x.index, v: one.v, key: '', counter: 'equation' });
        for (const l of r.matchAll(/\\label\s*\{([^{}]*)\}/g)) { labels[l[1].trim()] = { ...one }; mark(l[1].trim(), file); if (!tag) list[list.length - 1].key = l[1].trim(); }
      }
    }
    // What a label is each time its file is read: LaTeX refers to the last, and
    // prints beside the thing itself the number it has there.
    const passes = {}, each = {};
    const mark = (key, file) => { const e = each[key] && each[key].file === file ? each[key] : each[key] = { file, v: [] }; e.v[passes[file] - 1] = labels[key].v; };
    function walk(file, seen, around = false) {
      if (files[file] === undefined || seen.includes(file) || depth > 12) return;
      depth++;
      passes[file] = (passes[file] || 0) + 1;
      const { m, dims } = ready[file] || (ready[file] = take(files[file])), stack = [];
      // (from here on a conditional is open that a macro opened)
      let open = around;
      const loseAll = (set) => {
        for (const c of set) {
          if (c === '?') open = true;
          else if (c.startsWith('the:')) the[c.slice(4)] = null;
          else if (c === 'caption') { const f = stack.findLast((e) => e.float); for (const k of f ? [f.float] : new Set(Object.values(floats))) lose(k); } else lose(c);
        }
      };
      const lists = () => stack.filter((e) => e.list);
      let until = -1; inRows = -1;                   // inside a definition or a footnote: up to here
      for (const x of m.matchAll(EVENTS)) {
        const end = x.index + x[0].length;
        dim = open || dims.some(([a, b]) => x.index > a && x.index < b);
        if (x[1] === 'begin' && x[2].trim() === 'document') { started = true; continue; }
        if (x[1] === 'end' && x[2].trim() === 'document') { depth = 99; return; }
        if (x[13]) {
          const c = x[14].trim();
          if (x.index < until) continue;
          if (x[13] === 'setcounter' || x[13] === 'addtocounter') set(c, x[15], x[13] === 'addtocounter');
          else { const v = step(c); if (x[13] === 'refstepcounter') here = { v, type: c, counter: c }; }
          continue;
        }
        if (x[16]) {
          const to = groupEnd(m, end), src = to < 0 ? '' : m.slice(end + 1, to - 1);
          until = Math.max(until, to);
          the[x[16]] = dim || plainText(src.replace(/\\@?(?:arabic|roman|Roman|alph|Alph|the[A-Za-z]+)(?:\s*\{[^{}]*\}|\s*\\c@[A-Za-z]+)?/g, '')) === null ? null : src;
          continue;
        }
        if (x[17]) {
          const c = x[19].trim(), w = x[20].trim();
          if (dim) { lose(c); the[c] = null; continue; }
          if (x[17] === 'counterwithout') { if (kids[w]) kids[w].delete(c); if (!x[18]) the[c] = `\\arabic{${c}}`; } else define(c, w, x[18] ? the[c] : '');
          continue;
        }
        if (x[21] || x[31]) {
          const c = (x[21] || x[31]).trim(), w = x[21] ? (x[22] || '').trim() : (/within\s*=\s*\{?([a-z]+)/.exec(x[30] || '') || [])[1] || '';
          floats[c] = c; define(c, w === 'none' ? '' : w); continue;
        }
        if (x[7] !== undefined) {
          const a = x[7].trim(), f = [resolve[a], a, a + '.tex'].find((k) => k && files[k] !== undefined);
          if (f) walk(f, [...seen, file], dim);
          if (depth >= 99) return;
          continue;
        }
        if (!started) continue;
        const env = x[2] && x[2].trim(), inNote = x.index < until;
        if (x[1] === 'begin') {
          let of = env, name = env;
          if (env === 'restatable' || env === 'restatable*') {
            let i = skip(m, end);
            if (m[i] === '[') i = skip(m, groupEnd(m, i));
            of = (/^\{([^{}]*)\}/.exec(m.slice(i, i + 60)) || [])[1] || env;
            // (thmtools: with a star the number is given where the statement is called)
            if (env === 'restatable*') {
              const k = (/^\{[^{}]*\}\s*\{([^{}]*)\}/.exec(m.slice(i, i + 160)) || [])[1], r = restated[(k || '').trim()];
              if (r && r.eq) lose('equation');
              stack.push({ env, was: here, late: r || { keys: [] } }); here = NOTHING;
              continue;
            }
          }
          // an environment of the paper around one statement counts as that statement
          const mine = !theorems[of] && own['{' + of];
          if (mine && mine.length === 1 && !dim) {
            const b = [...clean(mine[0].body, []).matchAll(/\\begin\s*\{([^{}#]*)\}/g)].filter((y) => theorems[y[1].trim()]), t = touched('{' + of);
            if (b.length === 1 && t.size === 1 && !/\\if|\\@if/.test(mine[0].body)) of = b[0][1].trim();
          }
          const th = theorems[of], at = { env, was: here };
          if (env === 'appendices') { n.section = 0; clear('section'); the.section = dim ? null : '\\Alph{section}'; app = true; }
          const r = ROWS.exec(env);
          if (th) {
            const v = th.counter ? step(th.counter) : '';
            at.one = { v, type: named || !th.counter ? of.replace(/\*$/, '') : th.counter, counter: th.counter };
            list.push(at.row = { env: of, raw: env, file, from: x.index, v, key: '', counter: th.counter, type: at.one.type });
            if (th.counter) here = at.one;
          } else if (r) rows(m, x, r[1], r[2], file);
          else if (env === 'subequations') {
            const v = step('equation');
            here = { v, type: 'equation', counter: 'equation' };
            at.eq = [n.equation, the.equation];
            n.equation = 0; the.equation = v.replace(/[\\{}]/g, '') + '\\alph{equation}';
          } else if (/^(sub(?:figure|table)|subcaptionblock)\*?$/.test(env)) {
            const f = stack.findLast((e) => e.float);
            at.sub = f || {};
          } else if (floats[env.replace(/\*$/, '')]) { at.float = floats[env.replace(/\*$/, '')]; at.subs = 0; }
          else if (/^(algorithmic|algpseudocode|pseudocode|pcvstack|pchstack|lstlisting|tabbing)\*?$|cbox$/.test(env)) here = { v: '', type: '', counter: '' };      // (a line has a number of its own)
          else if (/^(enumerate|itemize|description|inparaenum|compactenum)\*?$/.test(env)) {
            const i = skip(m, end), raw = m[i] === '[' && groupEnd(m, i) > 0 ? m.slice(i + 1, groupEnd(m, i) - 1) : '';
            at.list = /enum/.test(env) ? enumOpts(raw, Math.min(4, lists().filter((e) => e.list.c).length + 1)) : {};
            at.k = at.list.start || 0;
          } else if (mine) {
            loseAll(touched('{' + of));
            at.after = mine.reduce((s, d) => s + d.end, '');
            if (mine.some((d) => d.whole && !/\\BODY/.test(d.body))) { const to = m.indexOf('\\end{' + env + '}', end); if (to > 0) dims.push([x.index, to]); }
            const code = mine.map((d) => d.body).join('\n');
            if (LINES.test(code)) { at.list = {}; here = NOTHING; } else if (touched('{' + of).size) here = NOTHING;
          } else if (!PLAIN.test(env)) { here = NOTHING; at.list = {}; }
          stack.push(at);
        } else if (x[1] === 'end') {
          const i = stack.findLastIndex((e) => e.env === env);
          if (i >= 0) { if (stack[i].after) loseAll(touches(stack[i].after, [])); here = stack[i].was; if (stack[i].eq) [n.equation, the.equation] = stack[i].eq; stack.length = i; }
        } else if (x[3]) {
          if (x[4] || inNote) continue;
          const l = LEVEL[x[3]];
          if (l > depthNo) { if (l < 4) heads.push({ level: x[3], num: '', file, from: x.index }); continue; }
          const v = step(x[3]);
          // (IEEEtran writes "Appendix" alone over the only one)
          if (l && l < 4) heads.push({ level: x[3], num: ieee && alone && l === 1 ? '' : v, file, from: x.index });
          // (what \cref calls it is a matter of the LaTeX; \autoref goes by hyperref's anchor, which LNCS and IEEEtran leave alone)
          here = { v, type: app && how.alias && how.alias[x[3]] || (app && how.appendix !== false ? 'appendix' : x[3]), counter: 'section' };
          if (app && l === 1 && !/^(?:IEEEtran|llncs)$/.test(cls)) here.auto = 'appendix';
        } else if (x[5]) { const c = book ? 'chapter' : 'section'; n[c] = 0; clear(c); the[c] = dim ? null : `\\Alph{${c}}`; if (!dim) lost.delete(c); else lose(c); if (ieee && x[5] === 'appendix') { the.subsection = '\\Alph{subsection}'; alone = true; } app = true; }
        else if (x[6] !== undefined) {
          const key = x[6].trim();
          if (x.index < inRows && labels[key]) continue;
          // (used twice: LaTeX keeps the last)
          labels[key] = inNote ? { v: '', type: 'footnote', counter: 'footnote' } : here ? { ...here } : { v: '', type: '', counter: '' };
          mark(key, file);
          const late = stack.findLast((e) => e.late);
          if (late && here === NOTHING) late.late.keys.push(key);
          const at = stack.findLast((e) => e.one);
          if (at && !at.row.key && here === at.one) at.row.key = key;
        } else if (x[8]) {
          const of = x[8] === 'captionof' ? (/^\s*\{([^{}]*)\}/.exec(m.slice(end, end + 60)) || [])[1] : '';
          const sub = stack.findLast((e) => e.sub), f = stack.findLast((e) => e.float);
          if (x[9]) continue;
          // (a float of the paper's own, with a counter nobody told us of)
          if (x[8] === 'caption' && !f) { here = { v: '', type: '', counter: '' }; continue; }
          if (/^sub(?!caption$)/.test(x[8]) || (x[8] === 'caption' && sub) || x[8] === 'subcaption') {
            const p = f || {}, up = p.float && (p.done ? n[p.float] : (n[p.float] || 0) + 1), was = n[p.float];
            if (!p.float) continue;
            p.subs = (p.subs || 0) + 1;
            n[p.float] = up;
            const v = value(p.float); n[p.float] = was;
            const one = { v: v ? v + SHOW.alph(p.subs) : '', type: 'sub' + p.float, counter: 'sub' + p.float };
            if (/^sub(float|captionbox|figure)$/.test(x[8])) {
              // the labels stand in its groups
              let i = skip(m, end), last = end;
              for (let k = 0; k < 4 && /[[{]/.test(m[i] || ''); k++) { const e = groupEnd(m, i); if (e < 0) break; last = e; i = skip(m, e); }
              for (const l of m.slice(end, last).matchAll(/\\label\s*\{([^{}]*)\}/g)) if (!labels[l[1].trim()]) labels[l[1].trim()] = { ...one };
            } else here = one;
            continue;
          }
          const c = of ? floats[of] || of : f.float, v = step(c);
          if (f) f.done = true;
          here = { v, type: c, counter: c };
          list.push({ env: c, file, from: f ? x.index : x.index, v, key: '', counter: c });
        } else if (x[10]) {
          for (const k of (x[11] + (x[12] ? ',' + x[12] : '')).split(',')) refs[k.trim()] = (refs[k.trim()] || 0) + 1;
        } else if (x[23]) {
          const l = stack.findLast((e) => e.list);
          if (!l) here = NOTHING;
          if (!l || !l.list.c || m[skip(m, end)] === '[') continue;
          l.k++;
          const mine = l.list.form(l.k), ups = lists().filter((e) => e.list.c && e !== l).map((e) => e.list.form(e.k));
          // (\p@enumii and its like: 1a, 1(a)i)
          const v = mine === null ? '' : l.list.own ? mine : ups.some((u) => u === null) ? '' : ups.map((u, i) => (i === 1 ? `(${u})` : u)).join('') + mine;
          here = { v, type: 'enumi', counter: 'enumi' };
        } else if (x[24]) {
          for (const k of x[26].split(',')) if (k.trim()) cites.add(k.trim());
        } else if (x[28] !== undefined) {
          const k = Object.keys(bibitems).length;
          const own = x[27] ? plainText(x[27].slice(1, -1).replace(/\\etalchar/g, '')) || '' : String(Object.values(bibitems).filter((b) => !b.own).length + 1);
          bibitems[x[28].trim()] = { v: own, own: !!x[27], k };
        } else if (x[29]) until = Math.max(until, groupEnd(m, end));
        else if (x[32]) here = { v: '', type: '', counter: '' };
        else if (x[33] === 'State' || x[33] === 'STATE') here = NOTHING;          // (a line of an algorithm)
        else if (x[33] && restated[x[33]]) {
          const r = restated[x[33]], th = theorems[r.of];
          if (x[34] || !th || !th.counter) continue;
          const v = step(th.counter), one = { v, type: named ? r.of.replace(/\*$/, '') : th.counter, counter: th.counter };
          if (r.eq) lose('equation');
          for (const k of r.keys) labels[k] = { ...one };
        } else if (x[33]) loseAll(touched(x[33]));
      }
      depth--;
    }
    walk(main, []);
    const again = Object.fromEntries(Object.entries(each).filter(([, e]) => passes[e.file] > 1).map(([k, e]) => [k, e.v]));
    return { again, labels, list, refs, heads, cites: [...cites], bibitems };
  }

  // Where a label stands: { from, to, def, off } of each key itself.  off: in a comment or a verbatim part.
  const REFS = /\\(?:[A-Za-z]*(?:ref|refrange)|hyperlink|cpageref|label)\*?\s*(?=[{[])/g;
  function labelPlaces(text, key, m = mask(text)) {
    const out = [];
    for (const x of text.matchAll(REFS)) {
      const cmd = /[A-Za-z]+/.exec(x[0])[0];
      let i = x.index + x[0].length;
      const args = cmd === 'hyperref' ? 1 : /range$/.test(cmd) ? 2 : 1;
      if (cmd === 'hyperref' ? text[i] !== '[' : text[i] !== '{') continue;
      for (let a = 0; a < args && /[{[]/.test(text[i] || ''); a++) {
        const to = groupEnd(text, i);
        if (to < 0) break;
        let at = i + 1;
        for (const part of text.slice(i + 1, to - 1).split(',')) {
          if (part.trim() === key) { const from = at + part.indexOf(key); out.push({ from, to: from + key.length, def: cmd === 'label', off: m[x.index] !== '\\', cmd: x.index }); }
          at += part.length + 1;
        }
        i = to;
      }
    }
    return out;
  }
  const splice = (text, edits) => {
    let out = '', at = 0;
    for (const e of [...edits].sort((a, b) => a.from - b.from || a.to - b.to)) { out += text.slice(at, e.from) + e.text; at = e.to; }
    return out + text.slice(at);
  };
  // where the character at `at` stands after the edits of its file
  const moved = (edits, at) => {
    let by = 0;
    for (const e of [...edits].sort((a, b) => a.from - b.from || a.to - b.to)) {
      if (e.to <= at && !(e.from === e.to && e.from === at && e.after)) by += e.text.length - (e.to - e.from);
      else if (e.from < at) return e.from + by + Math.min(at - e.from, e.text.length);
      else break;
    }
    return at + by;
  };
  return { mask, definitions, envs, groupEnd, skip, nameOf, ownLabel, count, without, labelPlaces, splice, moved, MATHS };
})();
if (typeof module !== 'undefined') module.exports = PTEXT;
