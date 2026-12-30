// Replacing inside LaTeX: a symbol in a formula, words in the source of what the
// page shows as one piece (a game, a table, the name of a theorem, the title).
// Nothing here needs a page, so Node can load it; app.js finds and applies.
//
//   symbolEdits(raw, find, put)  the places of a formula where a symbol stands
//   sourceMap(src, options)      the words of a piece of LaTeX, with where each letter is
//   mapEdit(map, m, parts, put)  what a match in such a map changes in the source
'use strict';
const REPL = (() => {
  // the letters in these are another symbol (\mathcal{A} is not A), or words
  const FONT = /^(?:math(?:bb|bf|cal|frak|it|normal|rm|scr|sf|tt|bfsf|ds)|boldsymbol|bm|pmb|text(?:bf|it|md|normal|rm|sc|sf|sl|tt|up)?|mbox|hbox|fbox|operatorname\*?|mathop|tag\*?|intertext|shortintertext)$/;
  const FONT_NAME = /^\\(?:text|mbox|hbox|fbox|intertext|shortintertext|tag)/;
  // their arguments are names and lengths, not maths
  const NAMES = /^(?:label|ref|eqref|[cC]ref|[cC]refrange|autoref|nameref|pageref|cite[a-z]*|hyperref|hypertarget|hyperlink|hspace\*?|vspace\*?|kern|color|cellcolor|rowcolor|includegraphics|input|notag|nonumber|begin|end|rule|raisebox)$/;
  // takes the next one or two symbols when they are not in braces
  const ONE = /^(?:sqrt|hat|bar|tilde|vec|dot|ddot|check|breve|acute|grave|overline|underline|widehat|widetilde|overbrace|underbrace|overrightarrow|not|mathring|bigl?|bigr?|Bigl?|Bigr?|left|right)$/;
  const TWO = /^(?:[dt]?frac|cfrac|[dt]?binom|overset|underset|stackrel)$/;

  function groupEnd(s, i) {       // the end of the {…} or […] that starts at i, or -1
    const open = s[i], close = open === '{' ? '}' : ']';
    let d = 0;
    for (let k = i; k < s.length; k++) {
      const c = s[k];
      if (c === '\\') { k++; continue; }
      if (c === '%') { const e = s.indexOf('\n', k); k = e < 0 ? s.length : e; continue; }
      if (c === '{') d++;
      else if (c === '}') { d--; if (!d && open === '{') return k + 1; if (d < 0) return -1; }
      else if (c === close && open === '[' && !d) return k + 1;
    }
    return -1;
  }
  const blank = (s, i) => {        // over spaces and comments
    for (;;) {
      while (/\s/.test(s[i] || '')) i++;
      if (s[i] !== '%') return i;
      const e = s.indexOf('\n', i);
      i = e < 0 ? s.length : e + 1;
    }
  };
  const single = (t) => /^(?:\\[A-Za-z]+|[A-Za-z0-9])$/.test(t);

  // The symbols of a formula: t the symbol, a..b where it stands, oa..ob with
  // the braces around a single one ({q} is q), prot the font or text it is in.
  function symbols(s) {
    const out = [];
    const read = (i, end, prot) => {
      while (i < end) {
        i = blank(s, i);
        if (i >= end) break;
        const c = s[i];
        if (c !== '\\') { out.push({ t: c, a: i, b: i + 1, prot }); i++; continue; }
        const name = (/^[A-Za-z@]+\*?/.exec(s.slice(i + 1, end)) || [])[0];
        if (!name) { out.push({ t: s.slice(i, i + 2), a: i, b: Math.min(end, i + 2), prot }); i += 2; continue; }
        const word = name.replace(/\*$/, '');
        const cmd = s[i + 1 + word.length] === '*' && (NAMES.test(name) || FONT.test(name)) ? name : word;
        out.push({ t: '\\' + cmd, a: i, b: i + 1 + cmd.length, prot });
        i += 1 + cmd.length;
        if (NAMES.test(cmd)) {
          for (let k = blank(s, i); s[k] === '{' || s[k] === '['; k = blank(s, i)) { const e = groupEnd(s, k); if (e < 0) break; i = e; }
          out.push({ t: '\u0000', a: i, b: i, prot });
        } else if (FONT.test(cmd)) {
          const k = blank(s, i), e = s[k] === '{' ? groupEnd(s, k) : -1;
          if (e > 0) { out.push({ t: '{', a: k, b: k + 1, prot }); read(k + 1, e - 1, '\\' + cmd); out.push({ t: '}', a: e - 1, b: e, prot }); i = e; }
          else if (k < end && s[k] !== '{') {
            const m = /^\\(?:[A-Za-z@]+|[^])|^[^]/.exec(s.slice(k, end));
            out.push({ t: m[0], a: k, b: k + m[0].length, prot: '\\' + cmd }); i = k + m[0].length;
          }
        }
      }
    };
    read(0, s.length, null);
    // an unbraced argument: x^q, \frac q2
    const opener = [], stack = [];
    out.forEach((x, i) => { if (x.t === '{') stack.push(i); else if (x.t === '}') opener[i] = stack.pop(); });
    const takes = (i, n) => {      // does the command before i take the symbol at i?
      const p = out[i - 1];
      if (!p) return false;
      const name = p.t[0] === '\\' ? p.t.slice(1) : '';
      if (n === 1) return p.t === '^' || p.t === '_' || ONE.test(name) || TWO.test(name) || FONT.test(name);
      return TWO.test(name);
    };
    out.forEach((x, i) => {
      if (x.t === '{' || x.t === '}') return;
      const first = out[i - 1] && out[i - 1].t === '}' ? opener[i - 1] : i - 1;
      x.arg = takes(i, 1) || (first > 0 && takes(first, 2));
    });
    const merged = [];
    for (let i = 0; i < out.length; i++) {
      const x = out[i];
      if (x.t === '{' && out[i + 2] && out[i + 2].t === '}' && single(out[i + 1].t)) { merged.push({ ...out[i + 1], oa: x.a, ob: out[i + 2].b, braced: true }); i += 2; } else merged.push({ ...x, oa: x.a, ob: x.b });
    }
    return merged;
  }
  const balanced = (s) => { let d = 0; for (let i = 0; i < s.length; i++) { if (s[i] === '\\') { i++; continue; } if (s[i] === '{') d++; else if (s[i] === '}' && --d < 0) return false; } return !d; };
  const kindOf = (t) => (/^[A-Za-z]$/.test(t) ? 'a' : /^[0-9]$/.test(t) ? '0' : '');

  // Where the symbol `find` stands in a formula and what goes there.
  // left: places it stands in and that stay: font (\mathcal{q}, \text{q}),
  // glued (qx, one word or two symbols: only the author knows), other.
  function symbolEdits(raw, find, put) {
    const toks = symbols(raw), q = symbols(find), r = symbols(put = put.trim());
    const left = { font: 0, glued: 0, other: 0 }, edits = [], held = [];      // held: [from, to, why] of the places left
    if (!q.length || !balanced(find) || !balanced(put)) return { edits, held, left: { ...left, other: 1 } };
    const group = put[0] === '{' && groupEnd(put, 0) === put.length;
    let depth = 0;
    const top = new Set();         // ^ and _ of the new text, outside its braces
    for (const x of r) { if (x.t === '{') depth++; else if (x.t === '}') depth--; else if (!depth && /^[\^_']$/.test(x.t)) top.add(x.t === "'" ? '^' : x.t); }
    for (let i = 0; i + q.length <= toks.length; i++) {
      if (!q.every((x, k) => x.t === toks[i + k].t)) continue;
      const a = toks[i], z = toks[i + q.length - 1], before = toks[i - 1], after = toks[i + q.length];
      if (a.prot) { left.font++; held.push([a.a, z.b, 'font', a.prot]); continue; }
      if ((kindOf(a.t) && before && kindOf(before.t) === kindOf(a.t) && before.b === a.a)
        || (kindOf(z.t) && after && kindOf(after.t) === kindOf(z.t) && z.b === after.a)) { left.glued++; held.push([a.a, z.b, 'glued']); continue; }
      const one = q.length === 1, from = one ? a.a : a.oa, to = one ? a.b : z.ob;
      if ((!one && a.arg && !a.braced) || !balanced(raw.slice(from, to))) { left.other++; held.push([from, to, 'other']); continue; }
      let text = put;
      const wrap = !group && ((r.length > 1 && one && a.arg && !a.braced) || (after && top.has(after.t === "'" ? '^' : after.t)));
      if (wrap) text = '{' + put + '}';
      else {
        if (/\\[A-Za-z@]+$/.test(text) && /[A-Za-z@]/.test(raw[to] || '')) text += ' ';
        if (/^[A-Za-z@]/.test(text) && /\\[A-Za-z@]+$/.test(raw.slice(0, from))) text = ' ' + text;
      }
      edits.push([from, to, text]);
      i += q.length - 1;
    }
    return { edits, left, held };
  }
  const apply = (s, edits) => { for (const [a, b, t] of [...edits].sort((x, y) => y[0] - x[0])) s = s.slice(0, a) + t + s.slice(b); return s; };

  // the formula between its delimiters: [from, to]
  function mathSpan(src) {
    const m = /^\s*(\$\$|\$|\\\(|\\\[|\\begin\{([^}]*)\})/.exec(src);
    if (!m) return [0, src.length];
    const end = m[2] ? '\\end{' + m[2] + '}' : { '$$': '$$', $: '$', '\\(': '\\)', '\\[': '\\]' }[m[1]];
    let a = m[0].length, b = src.lastIndexOf(end);
    if (b < a) return [0, src.length];
    while (/\s/.test(src[a]) && a < b) a++;
    while (/\s/.test(src[b - 1]) && b > a) b--;
    return [a, b];
  }
  const isDisplay = (src) => /^\s*(?:\$\$|\\\[|\\begin)/.test(src);

  // What the formulas of a match become.  want: the maths parts of the search
  // ('' any, '=x' the formula x, 'x' the symbol x), srcs: the formulas found, put:
  // the parts of the new text ({math, s}).  Gives {parts: [{math, s}], n}, where s of maths is a
  // whole formula, or {why}: nothing is changed.
  function mathsOf(want, srcs, put) {
    const fresh = put.filter((p) => p.math);
    if (fresh.length === srcs.length) {
      const done = [];
      let n = 0;
      for (let i = 0; i < srcs.length; i++) {
        const src = srcs[i], q = want[i].trim(), p = fresh[i].s.trim();
        if (!q && !p) { done.push(src); continue; }       // $$ to $$: as it is
        if (!p) return { why: 'empty' };
        if (!balanced(p)) return { why: 'braces' };
        if (!q || q[0] === '=') {
          if (!q && isDisplay(src)) return { why: 'display' };
          const [a, b] = mathSpan(src);
          done.push(src.slice(0, a) + p + src.slice(b)); n++;
          continue;
        }
        const { edits, left } = symbolEdits(src, q, p);
        if (!edits.length) return { why: left.font ? 'font' : left.glued ? 'glued' : 'other' };
        done.push(apply(src, edits)); n += edits.length;
      }
      let k = 0;
      return { parts: put.map((p) => (p.math ? { math: true, s: done[k++] } : p)), n: Math.max(1, n) };
    }
    // words for a formula, or another number of formulas: only for one that is
    // the symbol and nothing else
    for (let i = 0; i < srcs.length; i++) {
      const q = want[i].trim(), [a, b] = mathSpan(srcs[i]);
      if (isDisplay(srcs[i])) return { why: 'display' };
      if (!q || q[0] === '=') continue;
      const same = symbols(srcs[i].slice(a, b)).map((x) => x.t).join(' ') === symbols(q).map((x) => x.t).join(' ');
      if (!same) return { why: 'more' };
    }
    if (put.some((p) => p.math && !p.s.trim())) return { why: 'empty' };
    return { parts: put.map((p) => (p.math ? { math: true, s: '$' + p.s.trim() + '$' } : p)), n: 1 };
  }

  // ---- the words of a piece of source
  const TEXT = /^(?:text(?:bf|it|md|normal|rm|sc|sf|sl|tt|up)?|emph|underline|mbox|fbox|makecell|thead|shortstack|footnote(?:text|mark)?|caption\*?|subcaption|paragraph|item|state[x]?|if|els?eif|elsif|else|while|for|forall|return|comment|lcomment|require|ensure|until|loop|procedure|function|call|centerline|scalebox|resizebox)$/i;
  const SKIP_ARGS = { multicolumn: 2, multirow: 2, textcolor: 1, colorbox: 1, fcolorbox: 2, href: 1, scalebox: 1, resizebox: 2 };
  const SILENT = /^(?:label|ref|eqref|[cC]ref|autoref|pageref|nameref|cite[a-z]*|includegraphics|input|include|vspace\*?|hspace\*?|color|cellcolor|rowcolor|columncolor|setlength|addtolength|setcounter|renewcommand|newcommand|providecommand|def|definecolor|cmidrule|cline|rule|adjustbox|algrenewcommand|url|captionsetup|arrayrulecolor|lstinputlisting)$/;
  const RAW_ENV = /^(?:lstlisting|verbatim\*?|Verbatim|minted|tikzpicture|tikzcd|pgfpicture|games|comment)$/;
  const SPEC_ENV = /^(?:tabular[xy]?\*?|longtable|array|minipage|adjustbox|wrapfigure|wraptable|multicols|thebibliography|tabu|varwidth|threeparttable|subfigure|subtable)$/;
  const MATH_ENV = /^(?:equation|align|gather|multline|flalign|alignat|eqnarray|displaymath|math|IEEEeqnarray)\*?$/;

  // The text as the search sees it: words, a space for a line break or ~, \u0001
  // formula \u0002 (maths: how to write one), and \u0000 for any other LaTeX.
  // from[i]..to[i]: where character i stands in the source.  skipped: pieces it does not read.
  // titled(env): the […] of \begin{env} is text; hole: [a, b] left out (a caption, edited in place)
  function sourceMap(src, { maths = null, titled = () => false, hole = null, unescape = (t) => t } = {}) {
    const text = [], from = [], to = [], formulas = [], skipped = [];
    const put = (c, a, b) => { text.push(c); from.push(a); to.push(b); };
    const bar = (a, b) => { if (text[text.length - 1] !== '\u0000') put('\u0000', a, b); };
    const formula = (a, b) => {
      if (!maths) { bar(a, b); return; }
      const body = '\u0001' + maths(src.slice(a, b)) + '\u0002';
      formulas.push({ at: text.length, end: text.length + body.length, a, b });
      for (const c of body) put(c, a, b);
    };
    const skip = (a, b) => { bar(a, b); skipped.push(src.slice(a, b)); };
    const read = (i, end) => {
      while (i < end) {
        if (hole && i >= hole[0] && i < hole[1]) { bar(i, hole[1]); i = hole[1]; continue; }
        const c = src[i];
        if (c === '%') { const e = src.indexOf('\n', i); const n = e < 0 ? end : Math.min(end, e + 1); bar(i, n); i = n; continue; }
        if (c === '$') {
          const two = src[i + 1] === '$', d = two ? '$$' : '$';
          let e = i + d.length;
          while (e < end && !src.startsWith(d, e)) e += src[e] === '\\' ? 2 : 1;
          if (e >= end) { bar(i, end); return; }
          formula(i, e + d.length); i = e + d.length; continue;
        }
        if (c !== '\\') {
          if (c === '~' || /\s/.test(c)) put(' ', i, i + 1);
          else if ('{}&#^_'.includes(c)) bar(i, i + 1);
          else if (src.startsWith('---', i)) { put('\u2014', i, i + 3); i += 2; }
          else if (src.startsWith('--', i)) { put('\u2013', i, i + 2); i += 1; }
          else if (src.startsWith('``', i)) { put('\u201c', i, i + 2); i += 1; }
          else if (src.startsWith("''", i)) { put('\u201d', i, i + 2); i += 1; }
          else put(c, i, i + 1);
          i++;
          continue;
        }
        const name = (/^[A-Za-z@]+\*?/.exec(src.slice(i + 1, end)) || [])[0];
        if (!name) {
          const x = src[i + 1] || '';
          if (x === '(' || x === '[') {
            const e = src.indexOf(x === '(' ? '\\)' : '\\]', i + 2);
            if (e > 0 && e < end) { formula(i, e + 2); i = e + 2; continue; }
          }
          if ('%&#_{}$'.includes(x) && x) put(x, i, i + 2);
          else if (x === ' ' || x === '\n') put(' ', i, i + 2);
          else bar(i, i + 2);
          i += 2;
          if (x === '\\') { const k = blank(src, i); if (src[k] === '[') { const e = groupEnd(src, k); if (e > 0) i = e; } }
          continue;
        }
        const at = i;
        i += 1 + name.length;
        if (name === 'verb' || name === 'verb*' || name === 'lstinline') {
          const e = src.indexOf(src[i], i + 1);
          skip(at, e < 0 ? end : e + 1); i = e < 0 ? end : e + 1; continue;
        }
        const group = (ch) => { const k = blank(src, i), e = src[k] === ch ? groupEnd(src, k) : -1; return e > 0 && e <= end ? [k, e] : null; };
        if (name === 'begin' || name === 'end') {
          const g = group('{');
          if (!g) { bar(at, i); continue; }
          const env = src.slice(g[0] + 1, g[1] - 1);
          i = g[1];
          if (name === 'end') { bar(at, i); continue; }
          if (MATH_ENV.test(env) || RAW_ENV.test(env)) {
            const close = '\\end{' + env + '}', e = src.indexOf(close, i);
            const n = e < 0 ? end : Math.min(end, e + close.length);
            if (MATH_ENV.test(env)) formula(at, n); else skip(at, n);
            i = n; continue;
          }
          bar(at, i);
          for (let o; (o = group('[')); i = o[1]) if (titled(env)) { read(o[0] + 1, o[1] - 1); bar(o[1] - 1, o[1]); }
          for (let o, k = 0; (o = group('{')) && k < 3; i = o[1], k++) {
            if (SPEC_ENV.test(env)) continue;
            if (/^game/i.test(env)) { read(o[0] + 1, o[1] - 1); bar(o[1] - 1, o[1]); } else skip(...o);
          }
          continue;
        }
        bar(at, i);
        const plain = name.replace(/\*$/, '');
        if (/^(?:q?quad|ldots|dots|centering|small|footnotesize|scriptsize|normalsize|tiny|large|Large|hfill|hline|toprule|midrule|bottomrule|noindent|bfseries|itshape|sffamily|ttfamily|scshape|bf|it|sf|tt|rm|sc|em|par|newline|protect|relax)$/.test(plain)) continue;
        if (SILENT.test(name) || SILENT.test(plain)) {
          for (let o; (o = group('[') || group('{')); i = o[1]);
          continue;
        }
        const known = TEXT.test(plain) || SKIP_ARGS[plain] !== undefined;
        // [t], [1]: settings; the label of \item[…] and the short \caption[…] are text
        for (let o; (o = group('[')); i = o[1]) if (/^(?:item|caption|footnote)$/.test(plain)) { if (plain === 'item') { read(o[0] + 1, o[1] - 1); bar(o[1] - 1, o[1]); } else skip(...o); }
        for (let o, k = 0; k < 6 && (o = src[i] === '{' || known || SKIP_ARGS[plain] ? group('{') : null); i = o[1], k++) {
          if (k < (SKIP_ARGS[plain] || 0)) continue;
          if (!known) { skip(...o); continue; }
          read(o[0] + 1, o[1] - 1); bar(o[1] - 1, o[1]);
        }
      }
    };
    read(0, src.length);
    return { text: text.join(''), from, to, formulas, skipped, src };
  }
  // The edit of the source for a match at characters a..b of the map.
  // want, put: as in mathsOf; words: how text is written in LaTeX
  function mapEdit(map, a, b, want, put, words) {
    const inside = map.formulas.filter((f) => f.at >= a && f.end <= b);
    const x = map.from[a], y = map.to[b - 1];
    if (map.src.slice(x, y).includes('%') && /(^|[^\\])%/.test(map.src.slice(x, y))) return { why: 'other' };
    const got = inside.length || put.some((p) => p.math) ? mathsOf(want, inside.map((f) => map.src.slice(f.a, f.b)), put) : { parts: put, n: 1 };
    if (got.why) return got;
    let out = '';
    for (const p of got.parts) out += p.math ? p.s : words(p.s);
    if (/^[A-Za-z@]/.test(out) && /\\[A-Za-z@]+$/.test(map.src.slice(0, x))) out = ' ' + out;
    if (!inside.length && !balanced(map.src.slice(x, y))) return { why: 'other' };
    return { edit: [x, y, out], n: got.n };
  }
  return { symbols, symbolEdits, mathsOf, mathSpan, sourceMap, mapEdit, apply, balanced };
})();
if (typeof module !== 'undefined') module.exports = REPL;
