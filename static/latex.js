// Parsing and serialization of the paper's LaTeX for the reading editor.
//
// Every segment and every token keeps its exact source text, so that
// serialize(parse(text)) === text for any file, and saving a paragraph that
// was not edited writes back exactly what was read.  Shared by the browser
// (global LatexDoc) and the Node round-trip test (module.exports).
(function (root) {
  'use strict';

  const MATH_ENVS = new Set(['align', 'align*', 'equation', 'equation*', 'gather', 'gather*',
    'multline', 'multline*', 'eqnarray', 'eqnarray*', 'displaymath']);
  const THM_ENVS = new Set(['theorem', 'lemma', 'corollary', 'definition', 'proposition']);
  const VERBATIM_ENVS = new Set(['lstlisting', 'verbatim', 'tikzpicture', 'games', 'algorithmic',
    'tabular', 'tabular*', 'tabularx']);
  // Environments the page draws as prose (their text editable in place).  Any
  // other environment is one token, typeset by LaTeX as a picture, so an
  // environment the page does not know is shown as the PDF shows it.
  const PROSE_ENVS = new Set(['document', 'itemize', 'enumerate', 'description', 'center', 'flushleft', 'flushright',
    'quote', 'quotation', 'verse', 'proof', 'abstract', 'sloppypar', 'otherlanguage', 'otherlanguage*',
    // theorem-like names a class may define without \newtheorem in the preamble
    'theorem', 'lemma', 'corollary', 'proposition', 'definition', 'remark', 'example', 'claim', 'note', 'notation',
    'observation', 'conjecture', 'fact', 'assumption', 'construction', 'problem', 'exercise', 'solution', 'case',
    'property', 'question', 'hypothesis', 'thm', 'lem', 'cor', 'prop', 'defn', 'restatable',
    // class and package environments around prose
    'multicols', 'appendices', 'subappendices', 'acks', 'acknowledgments', 'acknowledgements', 'keywords',
    'IEEEkeywords', 'textabstract', 'thebibliography', 'compactitem', 'compactenum', 'compactdesc', 'inparaenum',
    'tiny', 'scriptsize', 'footnotesize', 'small', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge']);
  const ENV_ARGS = { thebibliography: 1, multicols: 1, 'multicols*': 1, restatable: 2, 'restatable*': 2, otherlanguage: 1, 'otherlanguage*': 1 };
  const FMT_CMDS = new Set(['emph', 'textbf', 'textit', 'paragraph', 'subparagraph']);
  const TEXT_ESCAPES = '%&_#${}';
  // TeX accent commands accept either a braced argument (\\~{a}) or a single
  // unbraced character (\\~ao means an accented 'a' followed by 'o').
  // Keep the accent and its argument together so a preview chip retains the
  // original bytes when neighbouring prose is edited.
  const SYMBOL_ACCENTS = new Set(["'", '`', '"', '^', '~', '=', '.']);
  const WORD_ACCENTS = new Set(['c', 'u', 'v', 'H', 'r', 'k']);
  const ACCENT_LETTER = /[A-Za-zÀ-ÿ]/;


  // ------------------------------------------------------------------ helpers

  // Index just past the group that opens at s[i] ('{' or '['), or -1.
  function groupEnd(s, i) {
    const open = s[i];
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    for (let k = i; k < s.length; k++) {
      const c = s[k];
      if (c === '\\') { k++; continue; }
      if (c === '%') { const e = s.indexOf('\n', k); if (e < 0) return -1; k = e; continue; }
      if (open === '[' && c === '{') { const e = groupEnd(s, k); if (e < 0) return -1; k = e - 1; continue; }
      if (c === open) depth++;
      else if (c === close && --depth === 0) return k + 1;
    }
    return -1;
  }

  // Index just past the \end{name} that closes the \begin{name} at s[i].
  function envEnd(s, i, name) {
    const esc = name.replace(/[*]/g, '\\*');
    const re = new RegExp('\\\\(begin|end)\\{' + esc + '\\}', 'g');
    re.lastIndex = i;
    let depth = 0, m;
    while ((m = re.exec(s))) {
      if (inComment(s, m.index)) continue;
      depth += m[1] === 'begin' ? 1 : -1;
      if (depth === 0) return m.index + m[0].length;
    }
    return -1;
  }

  // True when position p lies after an unescaped % on its line.
  function inComment(s, p) {
    const lineStart = s.lastIndexOf('\n', p - 1) + 1;
    for (let k = lineStart; k < p; k++) {
      if (s[k] === '\\') { k++; continue; }
      if (s[k] === '%') return true;
    }
    return false;
  }

  // Decoding and encoding of plain text tokens.  A text token contains no
  // backslash other than the escapes below, and none of the characters that
  // the tokenizer turns into tokens, so encode(decode(s)) === s.
  function decodeText(s) { return s.replace(/\\([%&_#${}])/g, '$1'); }
  // one pass, so that an escape is never escaped again
  const ENC = { '%': '\\%', '&': '\\&', '_': '\\_', '#': '\\#', '$': '\\$', '{': '\\{', '}': '\\}',
    '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}', '\u00a0': ' ',
    // pdfLaTeX/OT1 prints raw < and > as ¡ and ¿: escape them so they print as
    // themselves.  A raw " is fine: OT1 prints it as ”, T1 as "
    '<': '\\textless{}', '>': '\\textgreater{}' };
  // (and | as a dash, but not in every font: the editor says, features/signs.js)
  let barToo = () => false;
  const setBar = (f) => { barToo = f; };
  function encodeText(t) {
    const s = t.replace(/[%&_#${}\\~^\u00a0<>]/g, (c) => ENC[c]);
    return s.includes('|') && barToo() ? s.replace(/\|/g, '\\textbar{}') : s;
  }

  // --------------------------------------------------------------- conditionals
  //
  // The switches between versions of the paper (static/features/versions.js
  // finds them): { id, name, kind }, with kind newif (\iffull), toggle
  // (\iftoggle{full}{..}{..}), bool (\ifbool{full}{..}{..}, \iffull), env
  // (\begin{full}, of the comment and versions packages), num
  // (\ifnum\full=1) and def (\ifdefined\full).
  let SWITCHES = new Map(), BRACED = false, OWN_ENVS = [];
  function setSwitches(list) {
    for (const e of OWN_ENVS) PROSE_ENVS.delete(e);
    SWITCHES = new Map(list.map((x) => [x.id, x]));
    BRACED = list.some((x) => x.kind === 'toggle' || x.kind === 'bool');
    OWN_ENVS = list.filter((x) => x.kind === 'env' && !PROSE_ENVS.has(x.name)).map((x) => x.name);
    for (const e of OWN_ENVS) PROSE_ENVS.add(e);
  }
  // the paper's macros that print nothing of their argument: \newcommand{\ignore}[1]{}
  let SWALLOW = new Set();
  function setSwallow(names) { SWALLOW = new Set(names); }
  const versionEnv = (name) => SWITCHES.has('env:' + name);
  // \if... names that are macros with arguments in braces, not ended by \fi
  const NOT_IF = /^if(f|thenelse|toggle|bool\w*|(num|dim)(comp|equal|greater|less|odd)\w*|str\w+|def|undef|def(macro|empty|void|param|prefix|counter|length|dimen|str|string|strequal)\w*|cs(?!name)\w+|\w*blank|patchable|inlist\w*|package\w*|class\w*|file\w*)$/;
  // The conditional at s[i] (a backslash): its kind (begin, else, end), where
  // it ends, its switch (sw; null when it is none of the paper's) and the
  // value of that switch (on) with which its first part is printed.
  function condAt(s, i) {
    const m = /^\\([A-Za-z@]+)/.exec(s.slice(i, i + 60));
    if (!m) return null;
    const name = m[1], after = i + m[0].length, rest = () => s.slice(after, after + 160);
    if (SWALLOW.has(name)) {       // \ignore{ over several paragraphs: a part that is never printed
      const b = /^\s*\{/.exec(rest());
      return b && groupEnd(s, after + b[0].length - 1) < 0 ? { kind: 'begin', name, sw: null, on: false, never: true, style: 'brace', end: after + b[0].length } : null;
    }
    const own = (id, more, on, style = 'if') => ({ kind: 'begin', name, sw: SWITCHES.has(id) ? id : null, on, style, end: after + more });
    if (name === 'else' || name === 'fi') return { kind: name === 'fi' ? 'end' : 'else', name, style: 'if', end: after };
    if (name === 'begin' || name === 'end') {
      const e = /^\{([^{}]*)\}/.exec(rest());
      if (!e || !versionEnv(e[1])) return null;
      return name === 'end' ? { kind: 'end', name, style: 'env', end: after + e[0].length } : own('env:' + e[1], e[0].length, true, 'env');
    }
    if (/^(iftoggle|nottoggle|ifbool|notbool|ifthenelse)$/.test(name)) {
      const b = (name === 'ifthenelse' ? /^\s*\{\s*(?:\\(not|NOT)\s*)?\\boolean\s*\{([^{}]*)\}\s*\}\s*\{/ : /^\s*()\{([^{}]*)\}\s*\{/).exec(rest());
      const id = b && (/toggle$/.test(name) ? 'toggle:' : '') + b[2].trim();
      return b && BRACED && SWITCHES.has(id) ? own(id, b[0].length, !/^not/.test(name) && !b[1], 'brace') : null;
    }
    if (!name.startsWith('if') || (NOT_IF.test(name) && !SWITCHES.has(name.slice(2)))) return null;
    if (name === 'ifnum') {
      const t = /^\s*\\([A-Za-z@]+)\s*([=<>])\s*(\d+)[ \t]?/.exec(rest());
      if (t) {
        const is = (v) => (t[2] === '=' ? v === +t[3] : t[2] === '<' ? v < +t[3] : v > +t[3]);
        const c = own('num:' + t[1], t[0].length, is(1));
        if (is(1) === is(0)) c.sw = null;
        return c;
      }
      const u = /^[^\n]*?[=<>]\s*(?:\d+[ \t]?|\\[A-Za-z@]+)/.exec(rest());
      return own('', u ? u[0].length : 0);
    }
    if (name === 'ifdefined') { const t = /^\s*\\([A-Za-z@]+)/.exec(rest()); return own(t ? 'def:' + t[1] : '', t ? t[0].length : 0, true); }
    if (name === 'ifx') {
      const t = /^\s*(\\[A-Za-z@]+|[^\s\\])\s*(\\[A-Za-z@]+|[^\s\\])/.exec(rest());
      const no = /^\\@?undefined$/, x = !t ? '' : no.test(t[2]) ? t[1] : no.test(t[1]) ? t[2] : '';
      return own(x ? 'def:' + x.slice(1) : '', t ? t[0].length : 0, false);
    }
    return own(name.slice(2), 0, true);
  }

  // ---------------------------------------------------------------- tokenizer

  // Tokens: text, nl (a line break and the indentation after it), tie (~),
  // comment, math {display}, env {mode: begin|end, env, opt}, fmt {name,
  // prefix, children}, cmd {name}, group {children}.  Each has .s, its
  // source, except fmt and group, which are rebuilt from their children.
  function tokenize(s) {
    const out = [];
    let i = 0, buf = '';
    const flush = () => { if (buf) { out.push({ t: 'text', s: buf }); buf = ''; } };
    const push = (tok) => { flush(); out.push(tok); };

    while (i < s.length) {
      const c = s[i];
      if (c === '\\') {
        const n = s[i + 1];
        if (n === undefined) { push({ t: 'cmd', name: '', s: c }); i++; continue; }
        if (TEXT_ESCAPES.includes(n)) { buf += c + n; i += 2; continue; }
        if (n === '(' || n === '[') {
          const closer = n === '(' ? '\\)' : '\\]';
          const e = s.indexOf(closer, i + 2);
          const end = e < 0 ? s.length : e + 2;
          push({ t: 'math', display: n === '[', s: s.slice(i, end) });
          i = end; continue;
        }
        if (/[A-Za-z@]/.test(n)) {
          let k = i + 1;
          while (k < s.length && /[A-Za-z@]/.test(s[k])) k++;
          const name = s.slice(i + 1, k);
          // \if..., \else, \fi: with what they test, never with a group after
          // them; \iftoggle{full}{ is the start of a part, ended by a lone }
          const cd = name === 'begin' || name === 'end' ? null : condAt(s, i);
          if (cd) { push({ t: 'cmd', name: cd.style === 'brace' ? 'iftoggle' : name, cond: cd, s: s.slice(i, cd.end) }); i = cd.end; continue; }
          if ((name === 'begin' || name === 'end') && s[k] === '{') {
            const ge = groupEnd(s, k);
            // A user may be halfway through typing \\begin{...}. Do not
            // move the cursor backwards (ge === -1), which loops forever.
            if (ge < 0) {
              push({ t: 'cmd', name, s: s.slice(i, k) });
              i = k; continue;
            }
            const env = s.slice(k + 1, ge - 1);
            const whole = MATH_ENVS.has(env) || VERBATIM_ENVS.has(env);
            // an environment of neither kind ending outside this text (it
            // spans a blank line) stays as its \begin and \end
            const base = env.replace(/\*$/, '');     // theorem*, itemize*: as theorem, itemize
            if (name === 'begin' && !whole && !PROSE_ENVS.has(base) && !THM_ENVS.has(env) && !THM_ENVS.has(base)
                && envEnd(s, i, env) >= 0) {
              const end = envEnd(s, i, env);
              push({ t: 'cmd', name: 'verbatim', env, s: s.slice(i, end) });
              i = end; continue;
            }
            if (name === 'begin' && whole) {
              const ee = envEnd(s, i, env);
              const end = ee < 0 ? s.length : ee;
              push(MATH_ENVS.has(env) ? { t: 'math', display: true, s: s.slice(i, end) }
                : { t: 'cmd', name: 'verbatim', env, s: s.slice(i, end) });
              i = end; continue;
            }
            let end = ge, opt = null;
            // (\begin{theorem} takes its title from the next line too, as LaTeX does)
            if (name === 'begin' && (THM_ENVS.has(env) || env === 'proof')) { const g = /^[ \t]*\n?[ \t]*(?=\[)/.exec(s.slice(end, end + 80)); if (g && groupEnd(s, end + g[0].length) > 0) end += g[0].length; }
            if (name === 'begin' && s[end] === '[') {
              const oe = groupEnd(s, end);
              if (oe > 0) { opt = s.slice(end + 1, oe - 1); end = oe; }
            }
            // the arguments of a prose environment (\begin{multicols}{2}) are
            // part of its \begin, not text
            for (let n = name === 'begin' ? ENV_ARGS[env] || 0 : 0; n > 0 && /^\s*\{/.test(s.slice(end, end + 40)); n--) {
              const ae = groupEnd(s, s.indexOf('{', end));
              if (ae < 0) break;
              end = ae;
            }
            push({ t: 'env', mode: name, env, opt, s: s.slice(i, end) });
            i = end; continue;
          }
          if ((name === 'verb' || name === 'lstinline' || name === 'mintinline') && s[k] !== '{') {
            // \verb|...|: everything up to the next delimiter is literal
            let k2 = k;
            if (s[k2] === '*') k2++;
            if (name === 'mintinline' && s[k2] === '{') k2 = groupEnd(s, k2);
            while (s[k2] === '[') { const e = groupEnd(s, k2); if (e < 0) break; k2 = e; }
            const delim = s[k2];
            const close = delim === undefined ? -1 : s.indexOf(delim, k2 + 1);
            const end = close < 0 ? s.length : close + 1;
            push({ t: 'cmd', name: 'verb', s: s.slice(i, end) });
            i = end; continue;
          }
          // Control words swallow separating spaces in TeX.  For example,
          // \\c c has the same result as \\c{c}; do not emit a raw chip.
          if (WORD_ACCENTS.has(name) && /[ \t]/.test(s[k] || '')) {
            let j = k;
            while (s[j] === ' ' || s[j] === '\t') j++;
            if (ACCENT_LETTER.test(s[j] || '')) {
              push({ t: 'cmd', name, s: s.slice(i, j + 1), accentBase: s[j] });
              i = j + 1; continue;
            }
          }
          if (FMT_CMDS.has(name)) {
            let k2 = k;
            if (s[k2] === '*' && /paragraph$/.test(name)) k2++;
            while (s[k2] === ' ') k2++;
            if (s[k2] === '{') {
              const ge = groupEnd(s, k2);
              if (ge > 0) {
                push({ t: 'fmt', name, prefix: s.slice(i, k2 + 1), children: tokenize(s.slice(k2 + 1, ge - 1)) });
                i = ge; continue;
              }
            }
          }
          // \tikz[options] \draw … ; reads up to the semicolon
          if (name === 'tikz') {
            let k2 = k;
            const blank = () => { while (/[ \t]/.test(s[k2] || '') || (s[k2] === '\n' && !/^\n\s*\n/.test(s.slice(k2)))) k2++; };
            blank();
            if (s[k2] === '[') { const oe = groupEnd(s, k2); if (oe > 0) k2 = oe; blank(); }
            if (s[k2] === '{') k2 = groupEnd(s, k2);
            else while (k2 > 0 && k2 < s.length && s[k2 - 1] !== ';') {
              if (/^\n\s*\n/.test(s.slice(k2))) k2 = -1;
              else if (s[k2] === '\\') k2 += 2;
              else if (s[k2] === '{') k2 = groupEnd(s, k2);
              else k2++;
            }
            if (k2 > k && k2 <= s.length && /[;}]/.test(s[k2 - 1])) { push({ t: 'cmd', name, s: s.slice(i, k2) }); i = k2; continue; }
          }
          // a generic command: name, optional star, then every group that
          // follows immediately (without spaces)
          let end = k;
          if (s[end] === '*') end++;
          while (s[end] === '{' || s[end] === '[') {
            const ge = groupEnd(s, end);
            if (ge < 0) break;
            const empty = ge === end + 2 && s[end] === '{';
            end = ge;
            if (empty) break;   // \cmd{} ends the command: what follows is text
          }
          // a length or count set as TeX does (\emergencystretch=1em): the value belongs to it
          if (/^(emergencystretch|parindent|parskip|hfuzz|vfuzz|hbadness|vbadness|tolerance|pretolerance|looseness|baselineskip|lineskip|clubpenalty|widowpenalty|abovedisplayskip|belowdisplayskip)$/.test(name)) {
            const v = /^\s*=?\s*-?(?:\d*\.?\d+)?\s*(?:pt|em|ex|cm|mm|in|bp|sp|\\[a-zA-Z]+)?/.exec(s.slice(end));
            if (v && /[\d\\]/.test(v[0])) end += v[0].length;
          }
          push({ t: 'cmd', name, s: s.slice(i, end) });
          i = end; continue;
        }
        // a control symbol: \\, \,, \ , \; ...
        let end = i + 2;
        if (SYMBOL_ACCENTS.has(n) && ACCENT_LETTER.test(s[end] || '')) {
          push({ t: 'cmd', name: n, s: s.slice(i, end + 1), accentBase: s[end] });
          i = end + 1; continue;
        }
        // \"{i}, \'{\i}
        const braced = SYMBOL_ACCENTS.has(n) && /^\{\s*(?:\\([ij])|([A-Za-z\u00c0-\u00ff]))\s*\}/.exec(s.slice(end, end + 12));
        if (braced) {
          push({ t: 'cmd', name: n, s: s.slice(i, end + braced[0].length), accentBase: braced[1] || braced[2] });
          i = end + braced[0].length; continue;
        }
        if (n === '\\' && s[end] === '[') { const ge = groupEnd(s, end); if (ge > 0) end = ge; }
        push({ t: 'cmd', name: n, s: s.slice(i, end) });
        i = end; continue;
      }
      if (c === '$') {
        const dbl = s[i + 1] === '$';
        // the closing $ is at brace depth 0: a $ inside \text{...} opens
        // a nested formula, as in $\Pr[\text{bad at $t$}]$
        let k = i + (dbl ? 2 : 1), depth = 0;
        while (k < s.length) {
          if (s[k] === '\\') { k += 2; continue; }
          if (s[k] === '{') depth++;
          else if (s[k] === '}') depth--;
          else if (s[k] === '$' && depth <= 0) break;
          k++;
        }
        const end = Math.min(s.length, k + (dbl ? 2 : 1));
        push({ t: 'math', display: dbl, s: s.slice(i, end) });
        i = end; continue;
      }
      if (c === '%') {
        let e = s.indexOf('\n', i);
        if (e < 0) e = s.length;
        push({ t: 'comment', s: s.slice(i, e) });
        i = e; continue;
      }
      if (c === '~') { push({ t: 'tie', s: '~' }); i++; continue; }
      if (c === '\n' || (c === '\r' && s[i + 1] === '\n')) {
        // a line break (\n or \r\n) and the indentation after it
        let k = i + (c === '\r' ? 2 : 1);
        while (k < s.length && (s[k] === ' ' || s[k] === '\t')) k++;
        push({ t: 'nl', s: s.slice(i, k) });
        i = k; continue;
      }
      if (c === '{') {
        const ge = groupEnd(s, i);
        if (ge > 0) { push({ t: 'group', children: tokenize(s.slice(i + 1, ge - 1)) }); i = ge; continue; }
        push({ t: 'cmd', name: '{', s: c }); i++; continue;
      }
      if (c === '}' && (BRACED || SWALLOW.size)) {
        // }{ and }{} after \iftoggle{full}{...
        const b = /^\}(?:\{\}|\{)?/.exec(s.slice(i, i + 3))[0];
        push({ t: 'cmd', name: '}', s: b, brace: b === '}{' ? 'else' : 'fi' }); i += b.length; continue;
      }
      if ('}^_&#'.includes(c)) { push({ t: 'cmd', name: c, s: c }); i++; continue; }
      buf += c; i++;
    }
    flush();
    return out;
  }

  function serializeTokens(tokens) {
    let out = '';
    for (const tok of tokens) {
      if (tok.t === 'fmt') out += tok.prefix + serializeTokens(tok.children) + '}';
      else if (tok.t === 'group') out += '{' + serializeTokens(tok.children) + '}';
      else out += tok.s;
    }
    return out;
  }

  // ----------------------------------------------------------------- segments

  // Segments: para (editable text), heading, quote (a quote or quotation
  // environment, shown as a block quote), code (a listing, optionally in
  // ecblock), figure, table, gap (the blank lines between, kept verbatim).
  // Code environments are shown as editable boxes; the list can be extended
  // per paper (setCodeEnvs), e.g. with a wrapper environment around listings.
  let CODE_ENVS = ['lstlisting', 'minted', 'verbatim', 'Verbatim', 'ecblock'];
  let BLOCK_RE;
  function buildBlockRe() {
    const code = CODE_ENVS.map((e) => e.replace(/[*]/g, '\\*')).join('|');
    BLOCK_RE = new RegExp('\\\\begin\\{((?:wrap|sideways|SC)?(?:figure|table)\\*?|quote|quotation|' + code + ')\\}|' +
      '\\\\(part|chapter|section|subsection|subsubsection)\\*?(?=[ \\t]*[\\[{])', 'g');
  }
  buildBlockRe();
  function setCodeEnvs(envs) { CODE_ENVS = [...new Set([...CODE_ENVS, ...(envs || [])])]; buildBlockRe(); }

  function segment(text) {
    const segs = [];
    let i = 0, m;
    BLOCK_RE.lastIndex = 0;
    while ((m = BLOCK_RE.exec(text))) {
      if (inComment(text, m.index)) continue;
      // a block starts at the beginning of its line
      const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
      if (text.slice(lineStart, m.index).trim() !== '') continue;
      let end;
      let kind;
      if (m[1]) {
        end = envEnd(text, m.index, m[1]);
        if (end < 0) continue;
        kind = /figure\*?$/.test(m[1]) ? 'figure' : /table\*?$/.test(m[1]) ? 'table'
          : (m[1] === 'quote' || m[1] === 'quotation') ? 'quote' : 'code';
      } else {
        let k = m.index + 1 + m[2].length;
        if (text[k] === '*') k++;
        for (;;) {      // \section [short] {title}: spaces are allowed, but the title ends the command
          let at = k;
          while (text[at] === ' ' || text[at] === '\t') at++;
          const ge = text[at] === '[' || text[at] === '{' ? groupEnd(text, at) : -1;
          if (ge < 0) break;
          k = ge;
          if (text[at] === '{') break;
        }
        const lab = /^[ \t]*\\label\{[^}]*\}/.exec(text.slice(k));
        end = k + (lab ? lab[0].length : 0);
        kind = 'heading';
      }
      splitParas(text.slice(i, lineStart), segs);
      segs.push({ kind, src: text.slice(lineStart, end) });
      i = end;
      BLOCK_RE.lastIndex = end;
    }
    splitParas(text.slice(i), segs);
    return segs;
  }

  function splitParas(text, segs) {
    if (!text) return;
    const re = /\r?\n[ \t\r]*\n\s*/g;
    let i = 0, m;
    // blank lines inside these environments do not end a paragraph
    const keep = [];
    const envRe = /\\begin\{([A-Za-z]+\*?)\}/g;
    let em;
    while ((em = envRe.exec(text))) {
      if (!(MATH_ENVS.has(em[1]) || VERBATIM_ENVS.has(em[1]) || /^(algorithm|algorithmic|tabularx?|longtable|array|cases|minipage|center)\*?$/.test(em[1]))) {
        // the author's own algorithm environment: \State and \If stand in no paragraph
        if (/^(document|itemize|enumerate|description|proof|abstract)$/.test(em[1]) || THM_ENVS.has(em[1])) continue;
        const e = envEnd(text, em.index, em[1]);
        if (e < 0 || !/^[ \t]*\\(?:State|If|For|ForAll|While|Procedure|Function|Require|Ensure|STATE|IF|FOR|WHILE)\b/m.test(text.slice(em.index, e)) || /\\begin\{(?:algorithm|algorithmic)\*?\}/.test(text.slice(em.index, e))) continue;
      }
      if (inComment(text, em.index)) continue;
      const e = envEnd(text, em.index, em[1]);
      if (e > 0) { keep.push([em.index, e]); envRe.lastIndex = e; }
    }
    // nor do those in the braces of a note, which may have paragraphs of its own
    const noteRe = /\\(?:footnote|footnotetext|marginpar|todo)\s*(?:\[[^\]]*\])?\s*(?=\{)/g;
    while ((em = noteRe.exec(text))) {
      const at = em.index + em[0].length, e = inComment(text, em.index) ? -1 : groupEnd(text, at);
      if (e > 0) { keep.push([at, e]); noteRe.lastIndex = e; }
    }
    const kept = (p) => keep.some(([a, b]) => p > a && p < b);
    // a theorem or proof is a paragraph of its own when printed, with or
    // without a blank line around it: split at the line breaks before its
    // \begin and after its \end
    const own = (env) => env === 'proof' || THM_ENVS.has(env);
    const pushParas = (t, from, to) => {
      const src = t.slice(from, to);
      const br = /\\end\{([A-Za-z]+\*?)\}[ \t]*(\r?\n[ \t]*)(?=\S)|(\r?\n[ \t]*)(?=\\begin\{([A-Za-z]+\*?)\})/g;
      let at = 0, b;
      while ((b = br.exec(src))) {
        const gap = b[2] || b[3], end = b.index + b[0].length, start = end - gap.length;
        if (!own(b[1] || b[4]) || kept(from + b.index) || (b[1] && inComment(t, from + b.index))) { br.lastIndex = b[1] ? start : end; continue; }
        if (start > at) segs.push(paraSeg(src.slice(at, start)));
        segs.push({ kind: 'gap', src: gap });
        at = end;
      }
      segs.push(paraSeg(src.slice(at)));
    };
    const lead = /^\s*/.exec(text)[0];
    if (lead) { segs.push({ kind: 'gap', src: lead }); i = lead.length; }
    re.lastIndex = i;
    while ((m = re.exec(text))) {
      if (kept(m.index)) continue;
      if (m.index > i) pushParas(text, i, m.index);
      segs.push({ kind: 'gap', src: m[0] });
      i = m.index + m[0].length;
    }
    if (i < text.length) {
      const rest = text.slice(i);
      // a space after the last word is the paragraph's, as in one with a blank
      // line under it: typing goes on after it
      const body = rest.replace(/\r?\n\s*$/, '');
      if (body.trim()) pushParas(text, i, i + body.length);
      if (body.length < rest.length) segs.push({ kind: 'gap', src: rest.slice(body.length) });
    }
  }

  function paraSeg(src) {
    const lines = src.split('\n').filter((l) => l.trim());
    const allComment = lines.every((l) => /^\s*%/.test(l));
    return { kind: allComment && !/^[ \t]*%+[ \t]*TODO:/m.test(src) ? 'gap' : 'para', src };
  }

  function serializeSegments(segs) { return segs.map((s) => s.src).join(''); }

  // Split a code segment into the part before the listing body, the body
  // and the part after, so that only the body is shown for editing.
  function splitCode(src) {
    // the innermost verbatim-like environment holds the code; a wrapper
    // environment around it stays in pre and post
    const m = /^([\s\S]*\\begin\{(lstlisting|minted|verbatim|Verbatim)\}(?:\[[^\]]*\])?(?:\{[^}]*\})?\n?)([\s\S]*?)(\\end\{\2\}[\s\S]*)$/.exec(src);
    return m ? { pre: m[1], body: m[3], post: m[4] } : { pre: '', body: src, post: '' };
  }

  // Whether this place is inside a figure or table: a picture or a table read
  // from a file there is part of it, and LaTeX draws the whole.
  function inFloat(text, at) {
    const re = /\\(begin|end)\s*\{((?:sideways|wrap|SC)?(?:figure|table)|algorithm)\*?\}/g;
    let open = null, m;
    while ((m = re.exec(text)) && m.index < at) if (!inComment(text, m.index)) open = m[1] === 'begin' ? m[2] : null;
    for (; open && m; m = re.exec(text)) if (!inComment(text, m.index)) return m[1] === 'end' && m[2] === open;
    return false;
  }

  // The \input order of main.tex: returns pieces of main.tex text (with
  // their offsets) interleaved with the names of the files it inputs.
  // An \input within a line (in a sentence, a formula or a table) is part of
  // what stands around it: no piece of its own, but named in `inline`.
  // whole(name): that file holds more than words (a section, a theorem), so it
  // is a piece also after words on its line.
  const LINE_ENV = /^(?:(?:long|tall)?tblr|tabular[xy]?\*?|longtable|longtabu|tabu|supertabular|xltabular|NiceTabular\*?|array|matrix|[pbBvV]matrix|cases|aligned|split|flalign\*?|alignat\*?|math)$/;
  function inLine(text, at, end, whole) {
    const re = /\\(begin|end)\s*\{([^{}]*)\}/g;
    const start = Math.max(0, text.lastIndexOf('\\begin{document}', at));
    const open = [];
    let m;
    re.lastIndex = start;
    while ((m = re.exec(text)) && m.index < at) {
      if (inComment(text, m.index) || !(LINE_ENV.test(m[2]) || MATH_ENVS.has(m[2]) || VERBATIM_ENVS.has(m[2]) || CODE_ENVS.includes(m[2]))) continue;
      if (m[1] === 'begin') open.push(m[2]); else if (open[open.length - 1] === m[2]) open.pop();
    }
    if (open.length && envEnd(text, text.lastIndexOf('\\begin{' + open[0] + '}', at), open[0]) > at) return true;
    // a formula: an odd number of dollars since the paragraph began
    const para = text.slice(start, at).split(/\n[ \t\r]*\n/).pop().replace(/(^|[^\\])%[^\n]*/g, '$1');
    let math = '';
    for (const x of para.matchAll(/\\[^]|\$\$?/g)) {
      const t = x[0];
      if (t === '\\(' || t === '\\[') math = math || t;
      else if (t === '\\)' || t === '\\]') math = '';
      else if (t[0] === '$') math = !math ? t : math[0] === '$' ? '' : math;
    }
    if (math) return true;
    // a sentence: words before or after it on its line (a heading, a label are none)
    const words = (s) => /[\p{L}\p{N}]/u.test(s.replace(/(^|[^\\])%.*$/, '$1').replace(/\\(?:emph|text[a-z]{2})\s*(?=\{)/g, '').replace(/\\[A-Za-z@]+\*?(?:\s*\[[^\][]*\])*(?:\s*\{[^{}]*\})*/g, ' '));
    const nl = text.indexOf('\n', end);
    return (words(text.slice(text.lastIndexOf('\n', at - 1) + 1, at)) || words(text.slice(end, nl < 0 ? text.length : nl))) && !(whole && whole(m0(text.slice(at, end))));
  }
  const m0 = (s) => s.slice(s.indexOf('{') + 1, -1).trim();
  function documentPieces(mainText, whole, inline = []) {
    const pieces = [], front = mainText.indexOf('\\begin{document}');
    const re = /\\(?:input|include|subfile)\*?\s*\{([^}]*)\}/g;
    let i = 0, m;
    while ((m = re.exec(mainText))) {
      if (inComment(mainText, m.index) || inFloat(mainText, m.index)) continue;
      if (m.index > front && inLine(mainText, m.index, m.index + m[0].length, whole)) { inline.push(m[1].trim()); continue; }
      pieces.push({ text: mainText.slice(i, m.index) });
      pieces.push({ text: m[0], input: m[1].trim() });
      i = m.index + m[0].length;
    }
    pieces.push({ text: mainText.slice(i) });
    return pieces;
  }

  // ---------------------------------------------------------- one sentence per line

  // Abbreviations whose period never ends a sentence, with the misspelt
  // forms that occur in papers.  Matched without regard to case (except
  // CASED), with any spaces between the parts.  A misspelt form maps to the
  // standard one, which the question before saving names.
  const ABBREVIATIONS = [
    'e.g.', 'i.e.', 'cf.', 'etc.', 'et al.', 'vs.', 'v.', 'resp.', 'viz.', 'sc.', 'N.B.', 'ca.', 'approx.', 'appr.',
    'ibid.', 'op. cit.', 'loc. cit.', 'w.r.t.', 'w.l.o.g.', 'w.h.p.', 'w.o.p.', 'iff.', 'i.i.d.', 'u.a.r.', 'poly.', 'p.p.t.',
    'Fig.', 'Figs.', 'Sec.', 'Sect.', 'Secs.', 'Eq.', 'Eqs.', 'Thm.', 'Thms.', 'Def.', 'Defn.', 'Lem.', 'Prop.', 'Cor.',
    'Rem.', 'Ex.', 'Alg.', 'App.', 'Apx.', 'Ch.', 'Chap.', 'Tab.', 'Fn.', 'Prob.', 'Conj.', 'Obs.', 'Clm.', 'Hyb.', 'Exp.',
    'Vol.', 'pp.', 'p.', 'ed.', 'eds.', 'Proc.', 'Conf.', 'Symp.', 'Trans.', 'Univ.', 'Inst.', 'Dept.', 'Tech.', 'Rep.',
    'Dr.', 'Prof.', 'Mr.', 'Mrs.', 'Ms.', 'St.', 'Jr.', 'Sr.',
    'Jan.', 'Feb.', 'Mar.', 'Apr.', 'Jun.', 'Jul.', 'Aug.', 'Sep.', 'Sept.', 'Oct.', 'Nov.', 'Dec.',
    'a.k.a.', 'a.s.', 'max.', 'min.', 'avg.', 'est.', 'incl.', 'excl.', 'esp.', 'cont.', 'orig.', 'rev.', 'ver.', 'Nos.',
  ];
  const CASED = ['No.'];
  const MISSPELT = {
    'eg.': 'e.g.', 'e. g.': 'e.g.', 'ie.': 'i.e.', 'i. e.': 'i.e.', 'c.f.': 'cf.',
    'e.t.c.': 'etc.', 'ect.': 'etc.', 'et. al.': 'et al.', 'et.al.': 'et al.', 'etal.': 'et al.', 'et alii.': 'et al.',
    'v.s.': 'vs.', 'n.b.': 'N.B.', 'NB.': 'N.B.', 'wrt.': 'w.r.t.', 'wlog.': 'w.l.o.g.', 'whp.': 'w.h.p.',
    'iid.': 'i.i.d.', 'aka.': 'a.k.a.',
  };
  // forms without their last period: not abbreviations to the splitter (no
  // period to split at), but misspelt
  const MISSPELT_BARE = { 'e.g': 'e.g.', 'i.e': 'i.e.', 'et al': 'et al.', 'e.t.c': 'etc.', 'w.r.t': 'w.r.t.',
    'w.l.o.g': 'w.l.o.g.', 'i.i.d': 'i.i.d.', 'u.a.r': 'u.a.r.' };
  const formRe = (f) => f.replace(/\.$/, '').split(/\s+/).map((w) => w.replace(/[.]/g, '\\.\\s*')).join('\\s*');
  // the text before a period ends with an abbreviation
  const abbrevRe = (extra) => new RegExp('(?:^|[^A-Za-z])(?:' +
    [...ABBREVIATIONS, ...Object.keys(MISSPELT), ...(extra || [])].map(formRe).join('|') + ')\\.$', 'i');
  const CASED_RE = new RegExp('(?:^|[^A-Za-z])(?:' + CASED.map(formRe).join('|') + ')\\.$');
  const MISSPELT_RE = new RegExp('(?:^|(?<=[^A-Za-z]))(' +
    [...Object.keys(MISSPELT), ...Object.keys(MISSPELT_BARE)].sort((a, b) => b.length - a.length)
      .map((f) => f.replace(/\./g, '\\.').replace(/ /g, '\\s+')).join('|') + ')(?![A-Za-z.])', 'gi');
  // The text with everything that is not prose masked: N for a command,
  // formula, comment or anything inside a non-prose environment (no split
  // there), S at the start of a command that can start a sentence (\Cref,
  // \emph, \TSUF), braces kept.  Same length as the text.
  function proseMask(text) {
    const N = '\u0001', S = '\u0002';
    let out = '';
    const fill = (str, first) => first + N.repeat(Math.max(0, str.length - 1));
    const walk = (tokens, envs) => {
      for (const tok of tokens) {
        const prose = envs.every((e) => (PROSE_ENVS.has(e) || THM_ENVS.has(e)) && e !== 'thebibliography');
        if (tok.t === 'fmt') {
          if (!prose) { out += N.repeat(tok.prefix.length + serializeTokens(tok.children).length + 1); continue; }
          out += fill(tok.prefix, S); walk(tok.children, envs); out += '}';
        } else if (tok.t === 'group') {
          if (!prose) { out += N.repeat(serializeTokens(tok.children).length + 2); continue; }
          out += '{'; walk(tok.children, envs); out += '}';
        } else if (tok.t === 'env') {
          out += N.repeat(tok.s.length);
          if (tok.mode === 'begin') envs = [...envs, tok.env];
          else if (envs.length && envs[envs.length - 1] === tok.env) envs = envs.slice(0, -1);
        } else if (tok.t === 'text' && prose) {
          // an escaped character (\%, \&) is a character, never a period
          out += tok.s.replace(/\\./g, 'xx');
        } else if (tok.t === 'cmd' && prose && /^[A-Z]/.test(tok.name)) out += fill(tok.s, S);
        else out += N.repeat(serializeTokens([tok]).length);
      }
    };
    walk(tokenize(text), []);
    return out;
  }

  // The lines of text that are not lines of original (each line of the
  // original matches one line of the text at most), as [start, end) spans.
  function changedLines(text, original) {
    const left = new Map();
    for (const l of (original || '').split('\n')) left.set(l, (left.get(l) || 0) + 1);
    const spans = [];
    let at = 0;
    for (const l of text.split('\n')) {
      const n = original === undefined ? 0 : left.get(l) || 0;
      if (n) left.set(l, n - 1); else spans.push([at, at + l.length]);
      at += l.length + 1;
    }
    return spans;
  }

  // Where the list b differs from a: [{a0, a1, b0, b1}], the items a0..a1 of
  // the one replaced by b0..b1 of the other (the shortest edit, Myers).
  function listHunks(a, b) {
    let p = 0, n = a.length, m = b.length;
    while (p < n && p < m && a[p] === b[p]) p++;
    while (n > p && m > p && a[n - 1] === b[m - 1]) { n--; m--; }
    const N = n - p, M = m - p;
    if (!N && !M) return [];
    if (!N || !M) return [{ a0: p, a1: n, b0: p, b1: m }];
    const LIMIT = 1500, off = LIMIT + 1, V = new Int32Array(2 * LIMIT + 3), trace = [];
    let D = -1;
    for (let d = 0; d <= Math.min(N + M, LIMIT) && D < 0; d++) {
      trace.push(V.slice(off - d - 1, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && V[off + k - 1] < V[off + k + 1]) ? V[off + k + 1] : V[off + k - 1] + 1;
        while (x < N && x - k < M && a[p + x] === b[p + x - k]) x++;
        V[off + k] = x;
        if (x >= N && x - k >= M) { D = d; break; }
      }
    }
    if (D < 0) return [{ a0: p, a1: n, b0: p, b1: m }];     // too different: all of it
    const out = [];
    let x = N, y = M;
    for (let d = D; d > 0; d--) {
      const v = trace[d], at = (k) => v[k + d + 1], k = x - y;
      const pk = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
      const px = at(pk), py = px - pk;
      const e = pk === k + 1 ? [px, px, py, py + 1] : [px, px + 1, py, py];
      const l = out[0];
      if (l && l.a0 === p + e[1] && l.b0 === p + e[3]) { l.a0 = p + e[0]; l.b0 = p + e[2]; }
      else out.unshift({ a0: p + e[0], a1: p + e[1], b0: p + e[2], b1: p + e[3] });
      x = px; y = py;
    }
    return out;
  }

  // What of `text` was written since `old`: [{from, to, was}], word by word
  // (a deletion is an empty span), each with the old lines it stands for.
  function changedSpans(old, text) {
    const lines = (s) => s.match(/[^\n]*\n|[^\n]+$/g) || [], words = (s) => s.match(/[\p{L}\p{N}]+|[^]/gu) || [];
    const A = lines(old), B = lines(text), out = [];
    let at = 0, seen = 0;
    for (const h of listHunks(A, B)) {
      for (; seen < h.b0; seen++) at += B[seen].length;
      const was = A.slice(h.a0, h.a1).join(''), wa = words(was), wb = words(B.slice(h.b0, h.b1).join(''));
      let i = 0, o = at;
      for (const w of listHunks(wa, wb)) {
        for (; i < w.b0; i++) o += wb[i].length;
        const from = o;
        for (; i < w.b1; i++) o += wb[i].length;
        // the same deletion can often be read a little further on: the last
        // place, so that a sentence taken out ends where the next one starts
        let by = 0;
        if (from === o) { const gone = wa.slice(w.a0, w.a1).join(''); while (text[from + by] !== undefined && text[from + by] === (by < gone.length ? gone[by] : text[from + by - gone.length])) by++; }
        out.push({ from: from + by, to: o + by, was });
      }
    }
    return out;
  }

  // Where spaces and characters mean what they are: \verb, \url, comments,
  // formulas, and environments that do not hold prose. As [start, end) spans.
  function literalSpans(src) {
    const re = /\\(?:verb\*?|lstinline(?:\[[^\]]*\])?)([^A-Za-z\s{*])[^\n]*?\1|\\(?:url|path|href|lstinline)\s*(?:\[[^\]]*\])?\{[^{}]*\}|\\\([^]*?\\\)|\\\[[^]*?\\\]|\\begin\{([^{}]+)\}|\\[^]|%[^\n]*|\$\$[^]*?\$\$|\$(?:\\[^]|[^$\\])*\$/g;
    const out = [];
    for (let m; (m = re.exec(src));) {
      if (m[2] !== undefined) {
        const env = m[2], base = env.replace(/\*$/, '');
        if ((PROSE_ENVS.has(base) || THM_ENVS.has(env) || THM_ENVS.has(base)) && env !== 'thebibliography') continue;
        const e = src.indexOf('\\end{' + env + '}', re.lastIndex);
        re.lastIndex = e < 0 ? src.length : e;
      } else if (/^\\[^]$/.test(m[0])) continue;
      out.push([m.index, re.lastIndex]);
    }
    return out;
  }

  // The spaces between two sentences of one line, as [start, end) spans.  A
  // sentence ends at . ! or ?, then closing brackets or quotes, then plain
  // spaces, before a capital (or a command that starts with one, or \emph),
  // and not after an abbreviation, an initial (J. Smith) or a bare ellipsis.
  function sentenceGaps(text, rules) {
    const mask = proseMask(text);
    if (mask.length !== text.length) return [];     // never guess
    const abbrev = abbrevRe((rules && rules.abbreviations) || []);
    const cuts = [];
    const re = /([.!?]+)((?:[)\]'"’”}]|'')*)([ \t]+)(?=[(\[`'"‘“]*[A-Z\u0002])/g;
    for (let m; (m = re.exec(mask));) {
      const sp = m.index + m[1].length + m[2].length;
      const marks = m[1];
      // a bare ellipsis (.. or ...) goes on; a period after it ends
      if (/^\.{2,3}$/.test(marks)) continue;
      const before = mask.slice(Math.max(0, m.index - 40), m.index + 1);
      if (marks === '.') {
        if (abbrev.test(before) || CASED_RE.test(before)) continue;
        // an initial: one capital after a space or a bracket
        if (/(?:^|[ \t\n(~{])[A-Z]\.$/.test(before)) continue;
      }
      cuts.push([sp, sp + m[3].length]);
    }
    return cuts;
  }

  // The house rules for text the author wrote: what to put where in `src`, as
  // [{from, to, with, kind}] in order.  `spans` is what was written (changedSpans),
  // `known` the lines the paper has on disk: a line that only moved is left
  // alone, and so is a place where the author took a tidying out again.
  //   tie_before: a tie between a word and \cite{…} or \ref{…}
  //   two spaces: one (always)
  //   one_sentence_per_line: the sentences written stand on lines of their own
  function tidyEdits(src, rules, spans, known) {
    rules = rules || {};
    const literal = literalSpans(src), out = [];
    const inLiteral = (i) => literal.some(([a, b]) => i >= a && i < b);
    const over = (s, a, b) => (s.from === s.to ? s.from > a && s.from < b : s.from < b && s.to > a);
    const add = (kind, from, to, put, touched) => {
      const hit = spans.filter(touched);
      if (!hit.length || out.some((e) => from < e.to && to > e.from)) return;
      const line = src.slice(src.lastIndexOf('\n', from - 1) + 1, (src.indexOf('\n', to) + 1 || src.length + 1) - 1);
      if (known && known.has(line)) return;
      const undone = /\S*$/.exec(src.slice(Math.max(0, from - 60), from))[0] + put + /^\S*/.exec(src.slice(to, to + 60))[0];
      if (hit.some((s) => s.was && s.was.includes(undone))) return;
      out.push({ from, to, with: put, kind });
    };
    const cmds = (rules.tie_before || []).map((c) => String(c).replace(/[^A-Za-z]/g, '')).filter(Boolean).join('|');
    if (cmds) for (const m of src.matchAll(new RegExp('[A-Za-z0-9.]( +)\\\\(?:' + cmds + ')\\{[^}]*\\}', 'g'))) {
      const a = m.index + 1, b = a + m[1].length;
      if (inLiteral(a) || inLiteral(b)) continue;
      const word = a - /\S*$/.exec(src.slice(Math.max(0, a - 200), a))[0].length;
      add('tie', a, b, '~', (s) => over(s, word, m.index + m[0].length));
    }
    if (rules.one_sentence_per_line) {
      const gaps = sentenceGaps(src, rules);
      // a sentence goes from one gap, or a line that ends one, to the next
      const ends = [...src.matchAll(/[.!?][)\]'"}]*[ \t]*\n|\n(?=[ \t]*(?:\n|\\(?:item|begin|end)(?![A-Za-z])))/g)].map((m) => m.index + m[0].length);
      const stops = [0, ...ends.map((e) => [e, e]), ...gaps, src.length].map((x) => (Array.isArray(x) ? x : [x, x])).sort((x, y) => x[0] - y[0]);
      for (const [a, b] of gaps) {
        const k = stops.findIndex((s) => s[0] === a && s[1] === b);
        const indent = /^[ \t]*/.exec(src.slice(src.lastIndexOf('\n', a - 1) + 1))[0];
        add('sentence', a, b, '\n' + indent, (s) => over(s, stops[k - 1][1], a) || over(s, a, b) || over(s, b, stops[k + 1][0]));
      }
    }
    for (const m of src.matchAll(/\S( {2,})(?=[^\s%&])/g)) {
      const a = m.index + 1, b = a + m[1].length;
      if (!inLiteral(a)) add('space', a, b, ' ', (s) => (s.from === s.to ? s.from >= a && s.from <= b : s.from < b && s.to > a));
    }
    return out.sort((x, y) => x.from - y.from);
  }
  function applyEdits(text, edits) {
    let out = '', at = 0;
    for (const e of edits) { out += text.slice(at, e.from) + e.with; at = e.to; }
    return out + text.slice(at);
  }
  // A whole text tidied against an older one (undefined: all of it is new).
  function tidy(text, original, rules) {
    const spans = original === undefined ? [{ from: 0, to: text.length }] : changedSpans(original, text);
    return applyEdits(text, tidyEdits(text, rules, spans, original === undefined ? null : new Set(original.split('\n'))));
  }

  // Misspelt abbreviations (c.f., eg., et. al.) in the changed lines.
  function misspeltAbbreviations(text, original) {
    const mask = proseMask(text);
    const spans = changedLines(text, original);
    const found = new Set();
    for (const [a, b] of spans) {
      const line = mask.slice(a, b);
      for (const m of line.matchAll(MISSPELT_RE)) {
        const key = m[1].toLowerCase().replace(/\s+/g, ' ');
        const std = Object.entries({ ...MISSPELT, ...MISSPELT_BARE }).find(([k]) => k.toLowerCase() === key);
        if (std) found.add(`${m[1]} (${std[1]})`);
      }
    }
    return [...found];
  }

  // What the house rules only name, in a block that was edited.
  function houseWarnings(text, rules, original) {
    rules = rules || {};
    const warnings = [];
    if (rules.flag_bracketed_cref && /\(\s*\\[cC]ref\{/.test(text)) warnings.push('bracketed \\cref: refer in prose instead');
    if (rules.one_sentence_per_line) {
      const bad = misspeltAbbreviations(text, original);
      if (bad.length) warnings.push('check ' + bad.join(', '));
    }
    return warnings;
  }

  // The title of a heading segment: prefix (up to and including the brace
  // that opens the title), title source and the rest (closing brace, label).
  function headingParts(src) {
    const m = /^[ \t]*\\(part|chapter|section|subsection|subsubsection)(\*?)[ \t]*(\[[^\]]*\][ \t]*)?\{/.exec(src);
    if (!m) return null;
    const open = m[0].length - 1;
    const end = groupEnd(src, open);
    if (end < 0) return null;
    return { level: m[1], star: m[2], prefix: src.slice(0, open + 1),
      title: src.slice(open + 1, end - 1), suffix: src.slice(end - 1) };
  }

  // The caption of a figure or table segment, split the same way.
  // One with parts (subfigure) has the caption that stands outside them; that
  // of its first part only when there is no other.
  function captionParts(src) {
    const re = /\\caption(?:of\s*\{\w+\})?\s*(\[[^\]]*\])?\{/g, parts = floatParts(src);
    const all = [...src.matchAll(re)].filter((m) => !inComment(src, m.index));
    const m = all.find((c) => !parts.some(([a, b]) => c.index > a && c.index < b)) || all[0];
    if (m) {
      const open = m.index + m[0].length - 1;
      const end = groupEnd(src, open);
      if (end < 0) return null;
      return { prefix: src.slice(0, open + 1), caption: src.slice(open + 1, end - 1), suffix: src.slice(end - 1) };
    }
    return null;
  }

  // Where the parts of a float stand: [start, end] of each subfigure, subtable, \subfloat.
  function floatParts(src) {
    const out = [];
    for (const m of src.matchAll(/\\begin\{(subfigure|subtable|subcaptionblock)\*?\}|\\(?:subfloat|subfigure|subcaptionbox)\s*(?=[\[{])/g)) {
      let end = m[1] ? envEnd(src, m.index, /\{([^}]*)\}/.exec(m[0])[1]) : m.index + m[0].length;
      while (!m[1] && (src[end] === '[' || src[end] === '{')) { const ge = groupEnd(src, end); if (ge < 0) break; end = ge; }
      if (end > 0) out.push([m.index, end]);
    }
    return out;
  }
  // The label of a figure or table itself ({ key, part: false }), else of its first part.
  function floatLabel(src) {
    const parts = floatParts(src), all = [...src.matchAll(/\\label\{([^}]*)\}/g)].filter((m) => !inComment(src, m.index));
    const m = all.find((l) => !parts.some(([a, b]) => l.index > a && l.index < b)) || all[0];
    return m ? { key: m[1], part: parts.some(([a, b]) => m.index > a && m.index < b) } : null;
  }

  // Typography for text typed into the editor (never produced by decoding
  // the source, so the round trip is unaffected).
  function typeset(t) {
    return t.replace(/\u2014/g, '---').replace(/\u2013/g, '--')
      .replace(/\u201c/g, '``').replace(/\u201d/g, "''")
      .replace(/\u2018/g, '`').replace(/\u2019/g, "'").replace(/\u2026/g, '\\dots{}');
  }

  const ARG_CMDS = new Set(['If', 'ElsIf', 'For', 'ForAll', 'While', 'Until', 'Procedure', 'Function']);
  // algorithmicx blocks: [{start, end, title, lines:[{prefix, content, suffix, kind, raw}]}]
  function parseGames(src, envs) {
      envs = envs || ['gameenv', 'algorithmic'];
    const out = [];
    const re = new RegExp('\\\\begin\\{(' + envs.join('|') + ')\\}', 'g');
    let m;
    while ((m = re.exec(src))) {
      if (inComment(src, m.index)) continue;
      const end = envEnd(src, m.index, m[1]);
      if (end < 0) continue;
      let bodyStart = m.index + m[0].length, title = null, titleRange = null;
      while (src[bodyStart] === '[' || (src[bodyStart] === '{' && m[1] === 'gameenv' && title === null)) {
        const ge = groupEnd(src, bodyStart);
        if (src[bodyStart] === '{') { title = src.slice(bodyStart + 1, ge - 1); titleRange = [bodyStart + 1, ge - 1]; }
        bodyStart = ge;
      }
      const bodyEnd = end - ('\\end{' + m[1] + '}').length;
      const body = src.slice(bodyStart, bodyEnd);
      // algorithmic has no title: a \textbf{…} on the line above it is one
      let start = m.index;
      if (title === null) {
        const from = src.lastIndexOf('\n', src.lastIndexOf('\n', start) - 1) + 1, above = /^[ \t]*(\\textbf\{)[^\n]*\}[ \t]*\n[ \t]*$/.exec(src.slice(from, start));
        const open = above && from + src.slice(from, start).indexOf('{'), ge = above ? groupEnd(src, open) : -1;
        if (ge > 0 && !src.slice(ge, start).trim()) { start = open - 7; title = src.slice(open + 1, ge - 1); titleRange = [open + 1, ge - 1]; }
      }
      out.push({ kind: 'algo', env: m[1], start, end, bodyStart, bodyEnd, title, titleRange, lines: gameSourceLines(body).map(parseGameLine) });
      re.lastIndex = end;
    }
    // cryptocode: \procedure[opts]{title}{body}
    const pre = /\\(procedure|pseudocode)\*?\s*(\[[^\]]*\])?\s*\{/g;
    while ((m = pre.exec(src))) {
      if (inComment(src, m.index)) continue;
      let i = m.index + m[0].length - 1;
      let title = null, titleRange = null;
      if (m[1] === 'procedure') {
        const te = groupEnd(src, i);
        if (te < 0) continue;
        title = src.slice(i + 1, te - 1); titleRange = [i + 1, te - 1];
        i = te;
        while (src[i] === ' ' || src[i] === '\n') i++;
      }
      if (src[i] !== '{') continue;
      let be = groupEnd(src, i);
      // a brace still open in one of its lines: the body ends at the } on a line of its own
      const broken = be < 0;
      if (broken) {
        const m2 = /\n[ \t]*\}[ \t]*(?=\n|$)/.exec(src.slice(i));
        if (!m2) continue;
        be = i + m2.index + m2[0].trimEnd().length;
      }
      const body = src.slice(i + 1, be - 1);
      // lines end at a top-level \\ (the separator stays with its line)
      const lines = [];
      let depth = 0, last = 0;
      for (let k = 0; k < body.length; k++) {
        const c = body[k];
        if (c === '\\' && body[k + 1] === '\\' && (depth === 0 || broken)) {
          // [2pt] and a comment behind the \\ belong to this line, and go where it goes
          const note = /^(?:\[\s*-?[\d.]+\s*[a-z]+\s*\])?(?:[ \t]*%[^\n]*)?/.exec(body.slice(k + 2))[0];
          let e = k + 2 + note.length;
          while (e < body.length && /[ \t\r\n]/.test(body[e])) e++;
          lines.push({ content: body.slice(last, k), suffix: '\\\\' + body.slice(k + 2 + note.length, e), prefix: '', ...(note ? { note } : {}) });
          last = e; k = e - 1; continue;
        }
        if (c === '\\') { k++; continue; }
        if (c === '{') depth++; else if (c === '}') depth--;
      }
      lines.push({ content: body.slice(last), suffix: '', prefix: '' });
      out.push({ kind: 'proc', numbered: /linenumbering/.test(m[2] || ''), start: m.index, end: be, bodyStart: i + 1, bodyEnd: be - 1, title, titleRange, lines });
      pre.lastIndex = be;
    }
    return out.sort((a, b) => a.bodyStart - b.bodyStart);
  }

  // The lines of an algorithmic body: a line that ends in % goes on in the
  // next one (\State $x$%  then  \layoutchoice{…}{…}), unless that one is a
  // statement of its own
  // a line whose only comment is a % at its end, after a statement
  function endsInPercent(line) {
    let k = 0;
    for (; k < line.length; k++) { if (line[k] === '\\') { k++; continue; } if (line[k] === '%') break; }
    return k < line.length && !line.slice(k + 1).trim() && !!line.slice(0, k).trim();
  }
  function gameSourceLines(body) {
    const out = [];
    for (const line of body.split('\n')) {
      const prev = out[out.length - 1];
      if (prev !== undefined && endsInPercent(prev) && line.trim() &&
          !/^\s*\\(State|Statex|If|ElsIf|Else|EndIf|For|ForAll|EndFor|While|EndWhile|Repeat|Until|Loop|EndLoop|Procedure|EndProcedure|Function|EndFunction|Require|Ensure|Return|BeginBox|EndBox)(?![A-Za-z])/.test(line))
        out[out.length - 1] = prev + '\n' + line;
      else out.push(line);
    }
    return out;
  }

  function parseGameLine(line) {
    const m = /^(\s*)\\(State|Statex|If|ElsIf|Else|EndIf|For|ForAll|EndFor|While|EndWhile|Repeat|Until|Loop|EndLoop|Procedure|EndProcedure|Function|EndFunction|Require|Ensure|Return)(?![A-Za-z])(\s*)/.exec(line);
    if (!m) return { kind: 'raw', prefix: line, content: '', suffix: '', raw: true };
    const kind = m[2];
    let i = m[0].length;
    let prefix = line.slice(0, i), content, suffix;
    if (ARG_CMDS.has(kind) && line[i] === '{' && groupEnd(line, i) > 0) {
      const ge = groupEnd(line, i);
      prefix += '{';
      content = line.slice(i + 1, ge - 1);
      suffix = line.slice(ge - 1);
      if (kind === 'Procedure' || kind === 'Function') { // \Procedure{name}{args}: edit the args, keep the name
        const ge2 = line[ge] === '{' ? groupEnd(line, ge) : -1;
        if (ge2 > 0) { prefix = line.slice(0, ge + 1); content = line.slice(ge + 1, ge2 - 1); suffix = line.slice(ge2 - 1); }
      }
    } else {
      // the statement, up to a trailing \Comment{...}
      const rest = line.slice(i);
      // a \Comment at the top level only: one inside an argument
      // (\layoutchoice{…}{\Comment{…}}) belongs to that argument
      let c = -1;
      for (let k = 0, depth = 0; k < rest.length; k++) {
        const ch = rest[k];
        if (ch === '\\' && depth === 0 && /^\\Comment\s*\{/.test(rest.slice(k))) { c = k; break; }
        if (ch === '\\') { k++; continue; }
        if (ch === '{') depth++; else if (ch === '}') depth--;
      }
      content = c >= 0 ? rest.slice(0, c) : rest;
      suffix = c >= 0 ? rest.slice(c) : '';
      // keep trailing spaces out of the editable part
      const tr = /\s*$/.exec(content)[0];
      if (tr) { content = content.slice(0, content.length - tr.length); suffix = tr + suffix; }
    }
    const ret = /^\\Return\b\s*/.exec(content);
    return { kind: ret ? 'Return' : kind, cmd: kind, prefix: ret ? prefix + ret[0] : prefix,
      content: ret ? content.slice(ret[0].length) : content, suffix };
  }

  function gameLineSrc(l) { return l.note ? joinPieces(gameLinePieces(l)) : l.prefix + l.content + l.suffix; }
  // The source of a line in pieces, for joinPieces: l.note, what stands behind
  // the \\ of a cryptocode line, is not part of the suffix, which stays in its place.
  function gameLinePieces(l) {
    const own = l.prefix + l.content, k = l.suffix.indexOf('\\\\') + 2;
    if (!l.note) return [own, l.suffix];
    if (k > 1) return [own, l.suffix.slice(0, k), l.note, l.suffix.slice(k)];
    const why = gameNoteText(l), body = own.trimEnd(), end = own.slice(body.length);     // the last line has no \\
    return why ? [body, ' ' + why, end.includes('\n') ? end : '\n' + end] : [own];
  }
  const gameNoteText = (l) => (/%[^]*$/.exec(l.note || '') || [''])[0];

  // A game line as it is typed in the game editor.  The indentation, the
  // \State that starts a statement and the spaces (or the \\ of cryptocode)
  // at the end are not shown: lead + text + tail is the source of the line.
  const GAME_COMMANDS = /^\\(State|Statex|If|ElsIf|Else|EndIf|For|ForAll|EndFor|While|EndWhile|Repeat|Until|Loop|EndLoop|Procedure|EndProcedure|Function|EndFunction|Require|Ensure|BeginBox|EndBox)(?![A-Za-z])/;
  function gameLineText(kind, l) {
    const s = kind === 'proc' ? l.content : gameLineSrc(l);
    const lead = (kind === 'proc' ? /^(?:\s*%[ \t]*\n)*\s*/ : l.cmd === 'State' || /^\s*\\State(?![A-Za-z])/.test(s) ? /^\s*\\State\s*/ : /^\s*/).exec(s)[0];
    const rest = s.slice(lead.length);
    if (kind === 'proc' && !rest) {   // an empty line: what is typed goes before the break to the closing brace
      const cut = Math.max(/^(?:\s*%[ \t]*\n)*/.exec(lead)[0].length, 0), at = lead.indexOf('\n', cut) < 0 ? -1 : lead.lastIndexOf('\n');
      if (at >= 0) return { lead: lead.slice(0, at), text: '', tail: lead.slice(at) };
      return cut ? { lead, text: '', tail: '' } : { lead: '', text: '', tail: lead };
    }
    let tail = /\s*$/.exec(rest)[0];
    if (tail && /(^|[^\\])(\\\\)*\\$/.test(rest.slice(0, rest.length - tail.length))) tail = tail.slice(1);   // "\ " is a command
    return { lead, text: rest.slice(0, rest.length - tail.length), tail };
  }
  // whether s ends inside a % comment
  function endsInComment(s) {
    const last = s.slice(s.lastIndexOf('\n') + 1);
    for (let k = 0; k < last.length; k++) { if (last[k] === '\\') { k++; continue; } if (last[k] === '%') return true; }
    return false;
  }
  // Pieces of source one after the other.  A comment ends its line: a piece
  // that came to stand behind one starts a new line.  was: the text before the
  // edit; what stood together there stays as it was.
  function joinPieces(pieces, was = '') {
    let out = '';
    for (const p of pieces) {
      if (!p) continue;
      const line = out.slice(out.lastIndexOf('\n') + 1);
      if (endsInComment(line) && !/^[ \t]*\r?\n/.test(p) && !was.includes(line + p.split('\n')[0])) out += '\n';
      out += p;
    }
    return out;
  }
  // Give line l the text typed.  A text that starts with a command of
  // algorithmicx (\If{…}, \Statex …) or with % is the whole line; any other
  // one is a statement, after \State.  A line that never was one (\vspace…)
  // stays as it is written.  tail: the end of the line in the file, when the
  // text being typed can end in a space of its own.
  function setGameLineText(kind, l, text, tail) {
    const now = gameLineText(kind, l);
    if (tail !== undefined) now.tail = tail;
    else if (text === now.text) return l;
    if (kind === 'proc') {
      l.content = now.lead + text + now.tail;
      if (l.suffix && endsInComment(l.content)) l.content += '\n';
      return l;
    }
    const src = gameLineSrc(l), indent = /^\s*/.exec(src)[0];
    let lead;
    if (GAME_COMMANDS.test(text) || text[0] === '%') lead = indent;
    else if (/^\s*\\State(?![A-Za-z])/.test(now.lead)) lead = now.lead;
    else if (l.raw && src.trim()) lead = indent;
    else if (l.cmd === 'Return' && /^\\Return(?![A-Za-z])/.test(text)) lead = indent;
    else lead = indent + '\\State ';
    if (/\\State$/.test(lead) && /^[A-Za-z]/.test(text)) lead += ' ';
    delete l.raw; delete l.cmd;
    return Object.assign(l, parseGameLine(lead + text + now.tail));
  }
  // What would stop LaTeX in a line typed by hand: a brace or a $ left open,
  // or _ and ^ outside maths (kind 'proc': the line is maths already).
  function gameTextProblem(kind, text) {
    let depth = 0, math = kind === 'proc', bare = false;
    for (let k = 0; k < text.length; k++) {
      const c = text[k];
      if (c === '\\') {
        if (text[k + 1] === '(') math = true;
        if (text[k + 1] === ')') math = false;
        // the names in \label{a_b}, \ref{…}, \url{…} are not printed as text
        const name = /^\\(?:label|url|href|input|includegraphics|[a-zA-Z]*ref|[a-zA-Z]*cite[a-z]*|ensuremath)\s*(?=\{)/.exec(text.slice(k));
        const end = name ? groupEnd(text, k + name[0].length) : -1;
        k = end > 0 ? end - 1 : k + 1;
        continue;
      }
      if (c === '%') { const e = text.indexOf('\n', k); if (e < 0) break; k = e; continue; }
      if (c === '{') depth++;
      else if (c === '}') { if (--depth < 0) return 'A } has no { before it'; }
      else if (c === '$') math = !math;
      else if ((c === '_' || c === '^') && !math) bare = true;
    }
    if (depth) return 'A { is not closed';
    if (math !== (kind === 'proc')) return 'A $ is not closed';
    return bare ? '_ or ^ is outside $…$' : null;
  }


  // A tabular split for cell editing: [{start, end, specRange, rows}] where a
  // row is {lead (rules, spaces), cells:[{lead, content, trail}], sep (\\, its
  // optional [..] and the spaces after)}.  Rebuilt with tabularSrc.
  // In a tabular body, the index of the last character of a unit that must
  // not be split at & or \\: \verb|...| (any delimiter), a nested
  // \begin{x}...\end{x}, a % comment to the end of its line. -1 otherwise.
  function tabularAtomEnd(t, i) {
    if (t[i] === '%') { const e = t.indexOf('\n', i); return e < 0 ? t.length - 1 : e; }
    if (t[i] !== '\\') return -1;
    let m = /^\\verb\*?([^a-zA-Z\s*])/.exec(t.slice(i, i + 8));
    if (m) { const e = t.indexOf(m[1], i + m[0].length); return e < 0 ? -1 : e; }
    m = /^\\begin\{([^}]+)\}/.exec(t.slice(i, i + 60));
    if (m) { const e = envEnd(t, i, m[1]); return e < 0 ? -1 : e - 1; }
    return -1;
  }

  // What stands before the first cell of a row: lines, space, the colour of the row.
  const ROW_LEAD = /^(?:\s|%[^\n]*(?:\n|$)|\\(?:(?:toprule|midrule|bottomrule|botrule|hline|addlinespace|morecmidrules)(?![A-Za-z])(?:\s*\[[^\]]*\])?|(?:cmidrule|cline|Xhline|noalign)\s*(?:\[[^\]]*\]\s*)?(?:\([^)]*\)\s*)?\{(?:[^{}]|\{[^{}]*\})*\}|specialrule\s*(?:\{[^{}]*\}\s*){3}|rowcolor\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}(?:\s*\[[^\]]*\]){0,2}))*/;
  function parseTabulars(src) {
    const out = [];
    const re = /\\begin\{(tabular\*?|tabularx)\}/g;
    let m;
    while ((m = re.exec(src))) {
      if (inComment(src, m.index)) continue;
      const end = envEnd(src, m.index, m[1]);
      if (end < 0) continue;
      let k = m.index + m[0].length;
      const blank = () => { while (/[ \t]/.test(src[k] || '')) k++; };
      blank();
      while (src[k] === '[') { k = groupEnd(src, k); blank(); }
      if (m[1] !== 'tabular' && src[k] === '{') { k = groupEnd(src, k); blank(); }   // width
      if (src[k] !== '{') continue;
      const specEnd = groupEnd(src, k);
      const specRange = [k + 1, specEnd - 1];
      const bodyStart = specEnd, bodyEnd = end - ('\\end{' + m[1] + '}').length;
      const body = src.slice(bodyStart, bodyEnd);
      // split rows at top-level \\
      const rows = [];
      let depth = 0, last = 0;
      const pushRow = (text, sep) => {
        const lead = ROW_LEAD.exec(text)[0];
        const rest = text.slice(lead.length);
        const cells = [];
        let d = 0, c0 = 0;
        for (let i = 0; i <= rest.length; i++) {
          const ch = rest[i];
          const atom = tabularAtomEnd(rest, i);
          if (atom >= 0) { i = atom; continue; }
          if (ch === '\\') { i++; continue; }
          if (ch === '{') d++; else if (ch === '}') d--;
          if ((ch === '&' && d === 0) || i === rest.length) {
            const raw = rest.slice(c0, i);
            const l = /^\s*/.exec(raw)[0], t = /\s*$/.exec(raw.slice(l.length))[0];
            cells.push({ lead: l, content: raw.slice(l.length, raw.length - t.length), trail: t });
            c0 = i + 1;
          }
        }
        rows.push({ lead, cells: rest.trim() === '' && cells.length === 1 ? [] : cells, empty: rest.trim() === '', sep, rawRest: rest });
      };
      for (let i = 0; i < body.length; i++) {
        const ch = body[i];
        if (ch === '\\' && body[i + 1] === '\\' && depth === 0) {
          let e = i + 2;
          if (body[e] === '[') e = groupEnd(body, e);
          while (e < body.length && /[ \t\r\n]/.test(body[e])) e++;
          pushRow(body.slice(last, i), body.slice(i, e));
          last = e; i = e - 1; continue;
        }
        const atom = tabularAtomEnd(body, i);
        if (atom >= 0) { i = atom; continue; }
        if (ch === '\\') { i++; continue; }
        if (ch === '{') depth++; else if (ch === '}') depth--;
      }
      pushRow(body.slice(last), '');
      out.push({ env: m[1], start: m.index, bodyStart, bodyEnd, specRange, spec: src.slice(specRange[0], specRange[1]), rows });
      re.lastIndex = end;
    }
    return out;
  }

  // ------------------------------------------------------------ game layout
  //
  // The games of a figure as a grid: rows of cells, a cell a stack of games
  // (indexes into parseGames).  Read from minipages side by side (a row ends
  // at \par, \\, a blank line or a skip), from multicols columns split at
  // \columnbreak (or \gamebreak), or from games one under the other.  Written
  // as rows of top-aligned minipages.
  const MINI_BEGIN = /\\begin\{minipage\}(?:\s*\[[^\]]*\])*\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/y;
  const LAYOUT_TOKENS = [
    ['space', /\s+/y], ['comment', /%[^\n]*\n?/y], ['mini', MINI_BEGIN], ['end', /\\end\{minipage\}/y],
    ['colbreak', /\\(?:columnbreak|gamebreak)(?![A-Za-z])/y],
    ['skip', /\\vspace\*?\s*\{0pt\}/y],      // tops of minipages aligned
    ['break', /\\(?:par|medskip|smallskip|bigskip|newline)(?![A-Za-z])|\\vspace\*?\s*\{[^{}]*\}|\\\\(?:\s*\[[^\]]*\])?/y],
    ['skip', /\\(?:hfill|quad|qquad|noindent|centering|null)(?![A-Za-z])|\\hspace\*?\s*\{[^{}]*\}|\\mbox\{\}/y],
  ];
  // the tokens a layout region may begin or end with
  const EDGE = new Set(['space', 'comment', 'mini', 'end', 'skip']);

  function layoutTokens(src, games) {
    const toks = [];
    let i = 0, gi = 0;
    while (i < src.length) {
      if (gi < games.length && i === games[gi].start) { toks.push({ t: 'game', g: gi, a: i, b: games[gi].end }); i = games[gi++].end; continue; }
      let hit = null;
      for (const [t, re] of LAYOUT_TOKENS) {
        re.lastIndex = i;
        const m = re.exec(src);
        if (m && m[0].length) { hit = { t, a: i, b: i + m[0].length, s: m[0], w: m[1] }; break; }
      }
      if (hit && gi < games.length && hit.b > games[gi].start) hit = null;
      if (!hit) {
        const next = gi < games.length ? games[gi].start : src.length;
        const last = toks[toks.length - 1];
        if (last && last.t === 'other') { last.b = i + 1; } else toks.push({ t: 'other', a: i, b: i + 1 });
        i++;
        if (i > next) i = next;
        continue;
      }
      if (hit.t === 'space' && /\n[ \t]*\n/.test(hit.s)) hit.t = 'blank';
      toks.push(hit);
      i = hit.b;
    }
    return toks;
  }

  const widthOf = (w) => { const m = /^\s*([\d.]+)\s*\\(?:line|text|column)width\s*$/.exec(w || ''); return m ? parseFloat(m[1]) : null; };

  // multicolEnvs: environments that open multicols (as \begin{env}{n}).
  function gameLayout(src, games, multicolEnvs) {
    const fail = (reason) => ({ ok: false, reason });
    if (!games.length) return fail('no games');
    if (games.some((g) => !(g.end > g.start))) return fail('a game has no clear extent');
    for (let k = 1; k < games.length; k++) if (games[k].start < games[k - 1].end) return fail('nested games');
    const toks = layoutTokens(src, games);
    const first = toks.findIndex((t) => t.t === 'game');
    let lastG = -1;
    toks.forEach((t, k) => { if (t.t === 'game') lastG = k; });
    let lo = first, hi = lastG;
    while (lo > 0 && EDGE.has(toks[lo - 1].t)) lo--;
    while (hi < toks.length - 1 && EDGE.has(toks[hi + 1].t)) hi++;
    // keep the whitespace and comments around the region as they are
    while (lo < first && (toks[lo].t === 'space' || toks[lo].t === 'comment')) lo++;
    while (hi > lastG && (toks[hi].t === 'space' || toks[hi].t === 'comment')) hi--;
    const region = toks.slice(lo, hi + 1);
    if (region.some((t) => t.t === 'other')) return fail('text or commands between the games');
    // minipages must open and close inside the region
    let depth = 0;
    for (const t of region) {
      if (t.t === 'mini') depth++;
      if (t.t === 'end' && --depth < 0) return fail('unbalanced minipages');
      if (t.t === 'mini' && depth > 1) return fail('nested minipages');
    }
    if (depth) return fail('unbalanced minipages');
    // a multicols wrapper around the games: \begin{multicols}{n}, \begin{games}{n}
    let wrapper = null;
    const envs = new Set(['multicols', ...(multicolEnvs || [])]);
    const wre = /\\begin\{([A-Za-z*]+)\}\s*\{\s*(\d+)\s*\}/g;
    for (let m; (m = wre.exec(src)) && m.index < region[0].a;) {
      if (!envs.has(m[1]) || inComment(src, m.index)) continue;
      const e = envEnd(src, m.index, m[1]);
      if (e >= region[region.length - 1].b) {
        const at = m.index + m[0].lastIndexOf(m[2]);
        wrapper = { env: m[1], n: +m[2], argRange: [at, at + m[2].length] };
      }
    }
    const rows = [];
    let cols = 1;
    const hasMini = region.some((t) => t.t === 'mini');
    if (wrapper && wrapper.n > 1 && !hasMini) {
      // columns of a multicols: split at \columnbreak, else as balanced by
      // length (as multicols would, roughly)
      const columns = [[]];
      for (const t of region) {
        if (t.t === 'colbreak') columns.push([]);
        if (t.t === 'game') columns[columns.length - 1].push(t.g);
      }
      if (columns.length === 1 && wrapper.n > 1) {
        const all = columns[0], size = all.map((g) => games[g].lines.length + 2);
        const total = size.reduce((x, y) => x + y, 0);
        columns.length = 0;
        let acc = 0, col = [];
        all.forEach((g, k) => {
          if (col.length && acc + size[k] / 2 > total * (columns.length + 1) / wrapper.n && columns.length < wrapper.n - 1) { columns.push(col); col = []; }
          col.push(g); acc += size[k];
        });
        columns.push(col);
      }
      cols = Math.max(wrapper.n, columns.length);
      rows.push(columns);
    } else {
      let row = null, cell = null, width = 1;
      const close = () => { if (row && row.length) rows.push(row); row = null; };
      for (const t of region) {
        if (t.t === 'mini') { cell = []; row = row || []; const w = widthOf(t.w); if (w) width = Math.min(width, w); }
        else if (t.t === 'end') { row.push(cell); cell = null; }
        else if (t.t === 'game') { if (cell) cell.push(t.g); else { close(); rows.push([[t.g]]); } }
        else if (!cell && (t.t === 'break' || t.t === 'blank' || t.t === 'colbreak')) close();
      }
      close();
      cols = Math.max(1, ...rows.map((r) => r.length), hasMini && width < 1 ? Math.min(4, Math.floor(1 / width + 0.05)) : 1);
    }
    for (const r of rows) while (r.length < cols) r.push([]);
    return { ok: true, cols, rows, region: [region[0].a, region[region.length - 1].b], wrapper };
  }

  // The columns of games that cryptocode sets side by side: one \begin{pchstack}
  // around them all, a \begin{pcvstack} or a game in it a column.  Only to show
  // them so: gameLayout says what can be arranged.  null when they stand otherwise.
  function gameColumns(src, games) {
    const re = /\\(begin|end)\{(pchstack|pcvstack)\}/g, open = [], cols = [];
    let gi = 0, cell = null, stacks = 0;
    const take = (upTo) => {
      for (; gi < games.length && games[gi].start < upTo; gi++) {
        if (!open.includes('pchstack')) return false;
        if (cell && open.length > 1) cell.push(gi); else cols.push([gi]);
      }
      return true;
    };
    for (let m; (m = re.exec(src));) {
      if (inComment(src, m.index)) continue;
      if (!take(m.index)) return null;
      if (m[1] === 'end') {
        if (open.pop() !== m[2]) return null;
        if (open.length === 1) cell = null;
      } else {
        if (!open.length && (m[2] !== 'pchstack' || stacks++)) return null;
        open.push(m[2]);
        if (open.length === 2) cols.push(cell = []);
      }
    }
    if (!take(src.length) || open.length || gi < games.length) return null;
    const full = cols.filter((c) => c.length);
    return full.length > 1 && full.length < 5 ? full : null;
  }

  const cellWidth = (cols) => Math.floor((1 - 0.03 * (cols - 1)) / cols * 100) / 100;

  // The figure with its games laid out as `rows` (cells of game indexes) in
  // `cols` columns; `layout` is what gameLayout read from the same source.
  function writeGameLayout(src, games, layout, cols, rows) {
    const text = (g) => src.slice(games[g].start, games[g].end);
    rows = rows.map((r) => r.map((c) => c.slice())).filter((r) => r.some((c) => c.length));
    // (two procedures of cryptocode would stand beside each other)
    const stack = (list) => list.map((g, k) => (k ? (games[g].kind === 'proc' ? '\n\\par\\medskip\n' : '\n') : '') + text(g)).join('');
    let out;
    if (cols <= 1) {
      out = stack(rows.flat(2));
    } else {
      const w = String(cellWidth(cols)).replace(/^0/, '');
      out = rows.map((r) => {
        while (r.length < cols) r.push([]);
        return '\\noindent\n' + r.slice(0, cols).map((c) => `\\begin{minipage}[t]{${w}\\linewidth}\\vspace{0pt}\n` +
          (c.length ? stack(c) : '\\mbox{}') + '\n\\end{minipage}').join('\\hfill\n');
      }).join('\n\\par\\medskip\n');
    }
    const [a, b] = layout.region;
    let res = src.slice(0, a) + out + src.slice(b);
    // the games are now in minipages: a multicols wrapper keeps one column
    const wr = layout.wrapper;
    if (wr && wr.n !== 1) res = res.slice(0, wr.argRange[0]) + '1' + res.slice(wr.argRange[1]);
    return res;
  }

  // The columns of a tabular: [{sep (| and @{..} before it), mods (>{..}),
  // type}], and what follows the last one.  Null for a spec this does not
  // read (*{3}{c}, a macro).  Joined again they give the spec unchanged.
  function parseColSpec(spec) {
    const cols = [];
    let i = 0, sep = '', mods = '';
    while (i < spec.length) {
      const ch = spec[i];
      if (/\s/.test(ch)) { if (mods) mods += ch; else sep += ch; i++; continue; }
      if (ch === '|') { if (mods) return null; sep += ch; i++; continue; }
      let e = i + 1;
      if ('@!><'.includes(ch)) {
        if (spec[e] !== '{' || (e = groupEnd(spec, e)) < 0) return null;
        const s = spec.slice(i, e);
        if (ch === '>') mods += s;
        else if (mods) return null;
        else if (ch !== '<') sep += s;
        else if (!cols.length || sep) return null;
        else cols[cols.length - 1].type += s;
        i = e; continue;
      }
      if (!/[A-Za-z]/.test(ch)) return null;
      while (spec[e] === '{' || spec[e] === '[') { e = groupEnd(spec, e); if (e < 0) return null; }
      cols.push({ sep, mods, type: spec.slice(i, e) });
      sep = mods = ''; i = e;
    }
    return mods ? null : { cols, tail: sep };
  }
  const colSpecSrc = (s) => s.cols.map((c) => c.sep + c.mods + c.type).join('') + s.tail;

  // What a cell shows and what is around it: \multicolumn{2}{c}{x}, \multirow{2}{*}{x}
  // and \cellcolor{y}x print x.  span: its columns, down: its rows.
  function cellParts(content) {
    let pre = '', inner = content, post = '', span = 1, down = 1, m;
    for (;;) {
      if ((m = /^\s*\\cellcolor\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}\s*/.exec(inner))) { pre += m[0]; inner = inner.slice(m[0].length); continue; }
      if (!(m = /^\s*\\(multicolumn|multirow)\s*(?=[{[])/.exec(inner))) break;
      let e = m[0].length, open = -1;
      const args = [];
      while (inner[e] === '{' || inner[e] === '[' || (inner[e] === '*' && args.length === 1)) {
        if (inner[e] === '*') { args.push('*'); e++; continue; }
        const g = groupEnd(inner, e);
        if (g < 0) break;
        if (inner[e] === '{') { args.push(inner.slice(e + 1, g - 1)); open = e; }
        e = g;
        if (args.length === 3) break;
      }
      if (args.length !== 3 || inner.slice(e).trim()) break;
      if (m[1] === 'multicolumn') span = Math.max(1, parseInt(args[0], 10) || 1);
      else down = Math.max(1, parseInt(args[0], 10) || 1);
      pre += inner.slice(0, open + 1); post = inner.slice(e - 1) + post;
      inner = args[2];
    }
    return { pre, inner, post, span, down };
  }
  const setSpan = (c, n) => { c.content = c.content.replace(/(\\multicolumn\s*\{)\s*\d+\s*(\})/, `$1${n}$2`); };
  const tabularCols = (t) => {
    const s = parseColSpec(t.spec);
    return Math.max(1, s ? s.cols.length : 0, ...t.rows.map((r) => r.cells.reduce((n, c) => n + cellParts(c.content).span, 0)));
  };
  // \cmidrule{2-3} and \cline{2-3} count columns: from, to go through f
  const shiftRules = (t, f) => { for (const r of t.rows) r.lead = r.lead.replace(/(\\(?:cmidrule|cline)\s*(?:\([^)]*\))?\s*\{)(\d+)-(\d+)(\})\s*/g, (all, a, x, y, b) => {
    const [p, q] = f(+x, +y);
    return p > q ? '' : a + p + '-' + q + b + /\s*$/.exec(all)[0];
  }); };
  // A new empty column before column `at` (counted from 0; the number of
  // columns puts it last), of the type of its left neighbour.
  function insertColumn(t, at) {
    const n = tabularCols(t), s = parseColSpec(t.spec);
    for (const r of t.rows) {
      if (r.empty) continue;
      let col = 0, k = 0;
      while (k < r.cells.length && col < at) {
        const span = cellParts(r.cells[k].content).span;
        if (col + span > at) { setSpan(r.cells[k], span + 1); k = -1; break; }
        col += span; k++;
      }
      if (k < 0 || (k === r.cells.length && col < at)) continue;   // inside a \multicolumn, or a short row
      if (k === r.cells.length) {
        const last = r.cells[k - 1];
        r.cells.push({ lead: ' ', content: '', trail: (last && last.trail) || ' ' });
        if (last) last.trail = ' ';
      } else {
        if (!k) r.cells[0].lead = r.cells[0].lead || ' ';
        r.cells.splice(k, 0, { lead: k ? ' ' : '', content: '', trail: ' ' });
      }
    }
    shiftRules(t, (a, b) => [a > at ? a + 1 : a, b > at ? b + 1 : b]);
    if (s && s.cols.length === n) {
      const like = s.cols[Math.max(0, at - 1)], next = s.cols[at];
      // the line beside its neighbours, if they have one
      const sep = at && /^\|*$/.test(next ? next.sep : like.sep) ? (next || like).sep : '';
      const col = { sep: at > 1 || next ? sep : '', mods: like.mods, type: like.type };
      if (!at) { col.sep = next.sep; next.sep = s.cols[1] && /^\|*$/.test(s.cols[1].sep) ? s.cols[1].sep : ''; }
      s.cols.splice(at, 0, col);
      t.spec = colSpecSrc(s);
    } else t.spec += 'l';
    t.specEdited = true;
  }
  function deleteColumn(t, at) {
    const s = parseColSpec(t.spec);
    if (!s || s.cols.length !== tabularCols(t) || s.cols.length < 2) return false;
    for (const r of t.rows) {
      let col = 0;
      for (let k = 0; k < r.cells.length; k++) {
        const c = r.cells[k], span = cellParts(c.content).span;
        if (col + span <= at) { col += span; continue; }
        if (span > 1) setSpan(c, span - 1);
        else if (r.cells.length === 1) c.content = '';
        else {
          r.cells.splice(k, 1);
          if (k === r.cells.length) r.cells[k - 1].trail = c.trail;
          else if (!k) r.cells[0].lead = c.lead;
        }
        break;
      }
    }
    shiftRules(t, (a, b) => [a > at + 1 ? a - 1 : a, b >= at + 1 ? b - 1 : b]);
    const [gone] = s.cols.splice(at, 1);
    if (!at) s.cols[0].sep = gone.sep;
    t.spec = colSpecSrc(s);
    t.specEdited = true;
    return true;
  }

  // The rules above a row (its lead), with the comments there left alone.
  const RULES_RE = /%[^\n]*(?:\n|$)|\\(?:toprule|midrule|bottomrule|botrule|hline|cmidrule|cline)(?![A-Za-z])\s*(?:\[[^\]]*\])?\s*(?:\([^)]*\))?\s*(?:\{[^}]*\})?\s*/g;
  const FULL_RULE = /\\(toprule|midrule|bottomrule|botrule|hline)/;
  const withoutRules = (lead) => lead.replace(RULES_RE, (m) => (m[0] === '%' ? m : ''));
  const hasRule = (lead) => withoutRules(lead) !== lead;
  // The line above row ri (or under the last row) on or off.
  function toggleRule(t, ri, rule) {
    if (!t.rows[ri]) {   // the last row has no \\ yet
      t.rows[ri - 1].sep = ' \\\\\n';
      t.rows.push({ lead: '', cells: [], empty: true, sep: '', rawRest: '' });
    }
    const r = t.rows[ri];
    if (hasRule(r.lead)) { r.lead = withoutRules(r.lead); return; }
    const ws = /^\s*/.exec(r.lead)[0];
    const nl = /\n([ \t]*)$/.exec(ws) || /\n([ \t]*)$/.exec(ri ? t.rows[ri - 1].sep : '');
    r.lead = ws + rule + (nl ? '\n' + nl[1] : ' ') + r.lead.slice(ws.length);
  }
  // A row taken out: the rule above it stays, unless the next row has one.
  function deleteRow(t, ri) {
    const r = t.rows[ri], next = t.rows[ri + 1];
    if (t.rows.filter((x) => !x.empty).length < 2) return false;
    r.lead = r.lead.replace(/\\rowcolor\s*(?:\[[^\]]*\]|\{[^{}]*\}|[ \t])+/, '');       // its colour goes with it
    if (next) {
      const first = t.rows.findIndex((x) => !x.empty) === ri;
      if (hasRule(r.lead) && hasRule(next.lead)) { if (first || (FULL_RULE.test(r.lead) && !FULL_RULE.test(next.lead))) next.lead = withoutRules(next.lead); else r.lead = withoutRules(r.lead); }
      next.lead = r.lead + (r.lead.trim() || first ? next.lead.replace(/^\s+/, '') : next.lead);
    } else t.rows[ri - 1].sep = r.sep;
    t.rows.splice(ri, 1);
    return true;
  }
  function insertRow(t, ri) {   // an empty row under row ri
    const n = tabularCols(t), r = t.rows[ri], prev = t.rows[ri - 1];
    let sep = r.sep;
    if (!r.sep) r.sep = prev && /^\\\\\s*$/.test(prev.sep) ? prev.sep : ' \\\\\n';
    // the last row's \\ is followed by the indentation of \end: the new row takes it
    else if (prev && !prev.empty && /^\\\\\s*$/.test(r.sep) && /^\\\\[ \t]*\n\s*$/.test(prev.sep)) r.sep = prev.sep;
    t.rows.splice(ri + 1, 0, { lead: '', empty: false, rawRest: '', sep,
      cells: Array.from({ length: n }, (_, k) => ({ lead: k ? ' ' : '', content: '', trail: k === n - 1 && !sep ? '' : ' ' })) });
  }

  function tabularBody(t) {
    return t.rows.map((r) => r.lead + (r.empty ? r.rawRest : r.cells.map((c, i) => c.lead + c.content + c.trail + (i < r.cells.length - 1 ? '&' : '')).join('')) + r.sep).join('');
  }

  const api = { tokenize, serializeTokens, segment, serializeSegments, splitCode, documentPieces,
    joinPieces, gameLinePieces, gameNoteText, endsInComment, gameColumns, setSwallow, setBar, decodeText, encodeText, houseWarnings, changedSpans, tidyEdits, applyEdits, tidy, misspeltAbbreviations, proseMask, sentenceGaps, headingParts, captionParts, floatLabel, parseColSpec, colSpecSrc, cellParts, tabularCols, insertColumn, deleteColumn, hasRule, toggleRule, deleteRow, insertRow, typeset, setCodeEnvs, parseGames, parseGameLine, gameLineSrc, gameLineText, setGameLineText, gameTextProblem, gameLayout, writeGameLayout, parseTabulars, tabularBody, groupEnd, envEnd, inComment, THM_ENVS, MATH_ENVS, PROSE_ENVS, setSwitches, versionEnv, condAt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LatexDoc = api;
})(this);
