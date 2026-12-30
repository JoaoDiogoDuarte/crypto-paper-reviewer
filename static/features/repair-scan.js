// The structure of a LaTeX source: braces, \begin and \end, \if... \else \fi,
// \begingroup and \endgroup, \left and \right, $ and \[ \].  No page here:
// repair.js uses it in the editor and tests/features/repair.js in Node.
//
//   STRUCT.scan(text)          { tokens, lone }: every mark, and those without a partner
//   STRUCT.broken(was, now)    the marks of `now` without a partner that `was` did not have
//   STRUCT.mend(was, now)      { text, edits }: the smallest change of `now` that makes it
//                              whole again, from the marks that went or came since `was`
'use strict';
const STRUCT = (() => {
  const VERBATIM = /^(verbatim\*?|Verbatim|BVerbatim|LVerbatim|lstlisting|minted|comment|filecontents\*?|alltt)$/;
  const LISTS = /^(itemize|enumerate|description|list|trivlist|compactitem|compactenum|inparaenum)\*?$/;
  const MATH_ENV = /^(equation|align|gather|multline|eqnarray|flalign|alignat|displaymath|math)\*?$/;
  // \ifx, \ifnum... and the \if... of a \newif; \iftoggle{x}{a}{b} and its like take arguments and have no \fi
  const NOT_COND = /^\\if(thenelse|def|csname|toggle|bool|f|str|blank|def[a-z]+|cs[a-z]+|numcomp|dimcomp|boolexpr|undef|inlist|xstrequal|PDFTeX|XeTeX|LuaTeX)?$/;
  const PRIMITIVE = /^\\if(x|num|dim|odd|cat|case|true|false|mmode|vmode|hmode|inner|void|hbox|vbox|eof|defined|csname|pdf)?$/;
  const DEF = /^\\((re)?new(command|environment|tcolorbox|theorem)|providecommand|DeclareRobustCommand|DeclareMathOperator|[gex]?def|(New|Renew|Provide|Declare)Document(Command|Environment)|(re)?newenvironmentx?|AtBeginDocument|AtEndDocument|pretocmd|apptocmd|patchcmd|tikzset|lstset|lstdefine(style|language)|titleformat)$/;

  function group(s, i) {          // the index after the group that starts at s[i] = '{', or -1
    let d = 0;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === '%') { const n = s.indexOf('\n', i); if (n < 0) return -1; i = n; continue; }
      if (c === '{') d++;
      else if (c === '}' && !--d) return i + 1;
    }
    return -1;
  }
  // the end of a definition: \name, *, [..], #1, {..}; what is in it is half of something by design
  function definition(s, i) {
    for (let named = false; ;) {
      const m = /^(?:[ \t]*\n?[ \t]*)(?:(\\[A-Za-z@]+)|\*|\[[^\]\n]*\]|#\d|=)/.exec(s.slice(i, i + 200));
      if (m && !(m[1] && named)) { i += m[0].length; named = named || !!m[1]; continue; }
      const g = /^[ \t]*\n?[ \t]*\{/.exec(s.slice(i, i + 80));
      if (!g) return i;
      const e = group(s, i + g[0].length - 1);
      if (e < 0) return i;
      i = e; named = true;
    }
  }

  function scan(s) {
    const tokens = [], lone = [], cmds = new Map();
    const braces = [], envs = [], conds = [], groups = [], lefts = [], disp = [];
    const inside = () => [...conds.map((c) => c.at + (c.alt ? '+' : '')), ...envs.map((e) => 'e' + e.at), ...groups.map((g) => 'g' + g.at)];
    const put = (fam, side, name, at, len, t = s.slice(at, at + len)) => { const k = { fam, side, name, at, len, t }; tokens.push(k); if (fam === 'brace' && side === 'open') k.inside = inside().join(); return k; };
    let dollar = null, mute = 0, i = 0;
    const close = (stack, k, same = () => true) => {
      let j = stack.length - 1;
      while (j >= 0 && !same(stack[j])) j--;
      if (j < 0) { lone.push(k); return null; }
      k.partner = stack[j]; stack[j].partner = k;
      return stack.splice(j, 1)[0];
    };
    const next = /[%{}\n$\\]/g;
    while (i < s.length) {
      next.lastIndex = i;
      const found = next.exec(s);
      if (!found) break;
      i = found.index;
      const c = s[i];
      if (c === '%') { const n = s.indexOf('\n', i); i = n < 0 ? s.length : n; if (!/^\n[ \t]*\n/.test(s.slice(i, i + 40))) i++; continue; }
      if (c === '{') { braces.push(put('brace', 'open', '', i, 1)); i++; continue; }
      if (c === '}') {
        const o = close(braces, put('brace', 'close', '', i, 1));
        // \emph{... \fi ... }: the braces pair up, and still the paper does not build
        if (o && o.inside !== inside().join()) lone.push({ ...o, fam: 'cross', t: 'braces around one end of a pair', end: i });
        i++; continue;
      }
      if (c === '\n') {
        const m = /^\n[ \t]*\n\s*/.exec(s.slice(i, i + 200));
        if (!m) { i++; continue; }
        if (dollar) { lone.push(dollar); dollar = null; }
        const f = disp[disp.length - 1] || envs.filter((e) => MATH_ENV.test(e.name)).pop();
        const b = braces[braces.length - 1];      // (these take no empty line in their braces)
        if (b && !b.said && i >= mute && /\\(emph|text(bf|it|tt|sc|sf|rm|sl|md|up)|(sub)*section\*?|caption|title|math[a-z]+)$/.test(s.slice(Math.max(0, b.at - 20), b.at))) {
          b.said = true;
          lone.push(put('blank', 'text', '', i, m[0].length, 'empty line in braces'));
        }
        if (f && i >= mute && s.slice(i + m[0].length).trim()) lone.push(put('blank', '', '', i, m[0].length, 'blank line'));
        i += m[0].length; continue;
      }
      if (c === '$') {
        const n = s[i + 1] === '$' && !(dollar && dollar.len === 1) ? 2 : 1;
        if (i >= mute) {
          const k = put('dollar', dollar ? 'close' : 'open', '', i, n);
          if (dollar) { k.partner = dollar; dollar.partner = k; dollar = null; } else dollar = k;
        }
        i += n; continue;
      }
            const m = /^\\(?:[A-Za-z@]+|[\s\S]?)/.exec(s.slice(i, i + 80)), t = m[0], after = i + t.length;
      if (t.length > 2) { if (cmds.has(t)) cmds.get(t).push(i); else cmds.set(t, [i]); }
      if (t === '\\verb' || t === '\\lstinline' || t === '\\mintinline') {
        const v = /^\*?(?:\[[^\]]*\])?(?:\{[A-Za-z]+\})?([^A-Za-z\s*{])[^\n]*?\1/.exec(s.slice(after, after + 2000));
        // \verb does not work inside the braces of a command (it does in {\itshape ...})
        if (i >= mute && braces.some((b) => /(\\[A-Za-z]+\*?|\])$/.test(s.slice(Math.max(0, b.at - 40), b.at)))) lone.push(put('cross', '', t, i, t.length, t + ' inside a command'));
        i = after + (v ? v[0].length : 0); continue;
      }
      if (t === '\\url' || t === '\\path' || t === '\\href') {
        const e = s[after] === '{' ? group(s.replace(/%/g, '.'), after) : -1;
        i = e > 0 ? e : after; continue;
      }
      if (t === '\\newif') { const n = /^\s*\\if[A-Za-z@]+/.exec(s.slice(after, after + 80)); i = after + (n ? n[0].length : 0); continue; }
      if (t === '\\let') { const n = /^\s*\\[A-Za-z@]+\s*=?\s*\\(?:[A-Za-z@]+|.)/.exec(s.slice(after, after + 120)); i = after + (n ? n[0].length : 0); continue; }
      if (DEF.test(t) && i >= mute) { mute = Math.max(mute, definition(s, after)); i = after; continue; }
      if (i < mute) { i = after; continue; }
      if (t === '\\iffalse') {        // skipped by LaTeX up to its \else or \fi, whatever it holds
        const re = /\\(if[A-Za-z@]*|else|fi)(?![A-Za-z@])/g;
        re.lastIndex = after;
        let d = 0, x;
        while ((x = re.exec(s))) { if (x[1] === 'fi' || x[1] === 'else') { if (!d) break; if (x[1] === 'fi') d--; } else if (!NOT_COND.test(x[0])) d++; }
        conds.push(put('cond', 'open', t, i, t.length));
        i = x ? x.index : after; continue;
      }
      if (t === '\\begin' || t === '\\end') {
        const e = /^\s*\{([^{}\n]*)\}/.exec(s.slice(after, after + 120));
        if (!e) { i = after; continue; }
        const len = t.length + e[0].length, k = put('env', t === '\\begin' ? 'open' : 'close', e[1], i, len);
        i += len;
        if (k.side === 'open') {
          if (VERBATIM.test(e[1])) {
            const end = s.indexOf('\\end{' + e[1] + '}', i);
            if (end >= 0) i = end;
          }
          envs.push(k);
          // text between \begin{itemize} and the first \item stops the build
          const text = LISTS.test(e[1]) && /^(?:\s|\[[^\]]*\]|%.*\n|\\(?:label|setlength|setcounter|addtolength)(?:\{[^{}]*\})+)*([^\s\\%{}[]|\\(?:emph|text[a-z]+|ref|cref|Cref|cite|footnote)\b)/.exec(s.slice(i, i + 600));
          if (text) lone.push(put('item', '', '', i + text[0].length - text[1].length, 0, 'text before the first \\item'));
        } else {
          const o = close(envs, k, (x) => x.name === e[1]);
          if (o && LISTS.test(o.name) && !o.items) lone.push({ ...o, fam: 'item', t: o.t + ' without \\item' });
        }
        continue;
      }
      if (t === '\\item') {
        const o = envs[envs.length - 1], list = envs.filter((e) => LISTS.test(e.name)).pop();
        if (list) list.items = 1;
        const k = put('item', '', '', i, t.length);
        if (!o || envs.every((e) => e.name === 'document')) lone.push(k);
      } else if (t === '\\begingroup' || t === '\\bgroup') groups.push(put('group', 'open', t === '\\bgroup' ? 'b' : '', i, t.length));
      else if (t === '\\endgroup' || t === '\\egroup') { const k = put('group', 'close', t === '\\egroup' ? 'b' : '', i, t.length); close(groups, k, (x) => x.name === k.name); }
      else if (t === '\\left') lefts.push(put('left', 'open', '', i, t.length));
      else if (t === '\\right') close(lefts, put('left', 'close', '', i, t.length));
      else if (t === '\\[' || t === '\\(') disp.push(put('math', 'open', t[1], i, 2));
      else if (t === '\\]' || t === '\\)') close(disp, put('math', 'close', t[1], i, 2), (x) => x.name === (t === '\\]' ? '[' : '('));
      else if (t === '\\fi') close(conds, put('cond', 'close', '', i, t.length));
      else if (t === '\\else' || t === '\\or') {
        const o = conds[conds.length - 1], k = put('cond', 'else', '', i, t.length);
        if (!o || (t === '\\else' && o.alt)) lone.push(k); else if (t === '\\else') { o.alt = k; k.of = o; }
      } else if (/^\\if/.test(t) && !NOT_COND.test(t) && (PRIMITIVE.test(t) || !/^\s*\{(?!\})/.test(s.slice(after, after + 20)))) conds.push(put('cond', 'open', t, i, t.length));
      i = after;
    }
    if (dollar) lone.push(dollar);
    lone.push(...braces, ...envs, ...conds, ...groups, ...lefts, ...disp);
    lone.sort((a, b) => a.at - b.at);
    return { tokens, lone, cmds };
  }

  // (a mark without a partner is told from the others by what it is, not where: text moves)
  function broken(was, now) {
    if (typeof was === 'string') was = scan(was);
    if (typeof now === 'string') now = scan(now);
    const a = was.lone.filter((k) => k.t).map((k) => k.t), many = (x, n) => (x.cmds.get(n) || []).length;
    const lone = now.lone.filter((k) => { const i = a.indexOf(k.t); if (i >= 0) a.splice(i, 1); return i < 0; });
    // \iffull and the word after it became one command, \iffullThird
    for (const [name, places] of now.cmds) {
      if (was.cmds.has(name)) continue;
      const p = [...was.cmds.keys()].find((x) => x.length > 2 && name.startsWith(x) && /[A-Za-z@]$/.test(x) && many(now, x) < many(was, x));
      if (p) lone.push({ fam: 'glue', side: '', name: p, at: places[0], len: p.length, t: name });
    }
    return lone;
  }

  // ---- what changed between two texts: [{ a, a2, b, b2 }], offsets in each
  const words = (s) => s.match(/\\(?:[A-Za-z@]+|[\s\S]?)|[A-Za-z0-9]+|[ \t]+|[\s\S]/g) || [];
  function myers(A, B, max) {
    const N = A.length, M = B.length, V = new Map([[1, 0]]), trace = [];
    for (let d = 0; d <= Math.min(N + M, max); d++) {
      trace.push(new Map(V));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && (V.get(k - 1) ?? -1) < (V.get(k + 1) ?? -1)) ? V.get(k + 1) : V.get(k - 1) + 1;
        let y = x - k;
        while (x < N && y < M && A[x] === B[y]) { x++; y++; }
        V.set(k, x);
        if (x >= N && y >= M) {
          const out = [];            // the pairs [i, j] kept, from the end
          for (let e = d; e >= 0; e--) {
            const W = trace[e], q = x - y;
            const pk = q === -e || (q !== e && (W.get(q - 1) ?? -1) < (W.get(q + 1) ?? -1)) ? q + 1 : q - 1;
            const px = e ? W.get(pk) : 0, py = e ? px - pk : 0;
            while (x > px && y > py) out.push([--x, --y]);
            x = px; y = py;
          }
          return out.reverse();
        }
      }
    }
    return null;
  }
  function changes(was, now, split = words, max = 1500) {
    const A = split(was), B = split(now);
    let p = 0; while (p < A.length && p < B.length && A[p] === B[p]) p++;
    let q = 0; while (q < A.length - p && q < B.length - p && A[A.length - 1 - q] === B[B.length - 1 - q]) q++;
    const kept = myers(A.slice(p, A.length - q), B.slice(p, B.length - q), max) || [];
    const at = (L) => { const o = [0]; for (const w of L) o.push(o[o.length - 1] + w.length); return o; };
    const oa = at(A), ob = at(B), out = [];
    let i = p, j = p;
    for (const [x, y] of [...kept.map(([x, y]) => [x + p, y + p]), [A.length - q, B.length - q]]) {
      if (x > i || y > j) out.push({ a: oa[i], a2: oa[x], b: ob[j], b2: ob[y] });
      i = x + 1; j = y + 1;
    }
    return out;
  }

  // a piece of LaTeX without the marks that lack a partner in it (a copy that began inside \iffull ... \fi)
  function withoutHalves(src) {
    const cut = scan(src).lone.filter((k) => (k.fam === 'cond' && k.len) || k.fam === 'group' && k.len);
    const more = cut.filter((k) => k.alt).map((k) => k.alt);
    return cut.length ? apply(src, [...cut, ...more].map((k, n) => ({ at: k.at, cut: k.len + (/^[ \t]*\n/.exec(src.slice(k.at + k.len)) || [''])[0].length, put: '', n }))) : src;
  }

  // ---- the smallest change that makes the text whole again
  function apply(text, edits) {
    let out = '', at = 0;
    for (const e of [...edits].sort((x, y) => x.at - y.at || x.n - y.n)) { out += text.slice(at, Math.max(at, e.at)) + e.put; at = Math.max(at, e.at + e.cut); }
    return out + text.slice(at);
  }
  const onOwnLine = (s, k) => /(^|\n)[ \t]*$/.test(s.slice(Math.max(0, k.at - 60), k.at)) && /^[ \t]*(\n|$)/.test(s.slice(k.at + k.len, k.at + k.len + 60));
  // the edits that bring back a mark that went (own line kept) or take out one that came
  function restore(was, now, k, at, n) {
    const before = now.slice(0, at), after = now.slice(at);
    let put = k.t;
    if (onOwnLine(was, k)) put = (/(^|\n)[ \t]*$/.test(before) ? '' : '\n') + put + (/^[ \t]*(\n|$)/.test(after) ? '' : '\n');
    else if (/[A-Za-z@]$/.test(k.t) && /^[A-Za-z@]/.test(after)) put += /^\s/.test(was.slice(k.at + k.len)) ? was[k.at + k.len] : ' ';
    return { at, cut: 0, put, n, k, back: true };
  }
  function mend(was, now, added = true) {
    const S = scan(was), C = scan(now), bad = broken(S, C);
    if (!bad.length) return null;
    const fams = new Set(bad.map((k) => k.fam)), list = [];
    let n = 0;
    const pos = (h, k) => (k.at - h.a <= h.a2 - (k.at + k.len) && h.b2 > h.b && k.side !== 'open' ? h.b : h.b2);
    const hunks = changes(was, now), went = new Set(S.tokens.filter((k) => hunks.some((h) => k.at < h.a2 && k.at + k.len > h.a)).map((k) => k.t));
    for (const h of hunks) {
      for (const k of S.tokens) if (fams.has(k.fam) && k.at < h.a2 && k.at + k.len > h.a) list.push(restore(was, now, k, pos(h, k), n++));
      // (added = false: only what the edit moved, a mark that went at one place and came at another)
      for (const k of C.tokens) if ((added || went.has(k.t)) && fams.has(k.fam) && k.at < h.b2 && k.at + k.len > h.b && k.fam !== 'blank') list.push({ at: k.at, cut: k.len, put: '', n: n++, k });
      if (added) for (const k of C.tokens) if (k.fam === 'blank' && k.at < h.b2 && k.at + k.len > h.b) list.push({ at: k.at, cut: k.len, put: '\n', n: n++, k });
    }
    for (const k of bad) if (k.fam === 'glue') list.unshift({ at: k.at + k.len, cut: 0, put: /^\\(if|else|fi)/.test(k.name) ? '\n' : ' ', n: n++, k, back: true });
    const good = (edits) => { const text = apply(now, edits); return broken(S, scan(text)).length ? null : { text, edits }; };
    const short = list.slice(0, 40);
    for (const e of [...short.filter((x) => x.back), ...short.filter((x) => !x.back)]) { const r = good([e]); if (r) return r; }
    if (short.length <= 16) for (let i = 0; i < short.length; i++) for (let j = i + 1; j < short.length; j++) { const r = good([short[i], short[j]]); if (r) return r; }
    const back = list.filter((e) => e.back);
    return (back.length && good(back)) || (list.length && good(list)) || null;
  }
  return { scan, broken, mend, changes, apply, group, withoutHalves };
})();
if (typeof module !== 'undefined') module.exports = STRUCT;
