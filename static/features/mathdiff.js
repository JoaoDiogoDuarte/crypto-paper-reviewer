// What changed inside a formula: one formula with the old signs struck and the
// new ones inserted, in place of the whole formula twice.
//
//   mathDiff(old, now)   { src, parts } or null when little is left of the old
//                        one, or when KaTeX cannot show the marks
//
// Only whole signs are marked: a letter with its index and power, a command with
// its arguments, \left ... \right.  Inside a fraction or a root of which one
// part changed, that part.  The signs & and \\ of an aligned formula are never
// inside a mark.
'use strict';
{
  const TAKES = { frac: 2, dfrac: 2, tfrac: 2, cfrac: 2, binom: 2, dbinom: 2, tbinom: 2, overset: 2, underset: 2, stackrel: 2, sqrt: 1, vec: 1, hat: 1, widehat: 1, bar: 1, tilde: 1, widetilde: 1, dot: 1,
    overline: 1, underline: 1, mathbf: 1, mathcal: 1, mathsf: 1, mathrm: 1, mathbb: 1, mathfrak: 1, mathit: 1, mathtt: 1, boldsymbol: 1, text: 1, textbf: 1, textsf: 1, textrm: 1, operatorname: 1, label: 1, tag: 1 };
  const INSIDE = new Set(['frac', 'dfrac', 'tfrac', 'cfrac', 'sqrt']);
  const APART = /^(?:&|\\\\|\\(?:label|tag|notag|nonumber|begin|end|qedhere|displaystyle|textstyle|limits|nolimits|big|Big|bigg|Bigg|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr)(?![A-Za-z]))/;
  // the end of the group, command or sign that starts at i
  function group(s, i) {
    if (s[i] !== '{') return -1;
    for (let k = i, n = 0; k < s.length; k++) {
      if (s[k] === '\\') k++;
      else if (s[k] === '{') n++;
      else if (s[k] === '}' && !--n) return k + 1;
    }
    return -1;
  }
  const skip = (s, i) => { while (i < s.length && /\s/.test(s[i])) i++; return i; };
  const command = (s, i) => { const m = /^\\(?:[A-Za-z]+\*?|[^])/.exec(s.slice(i, i + 60)); return m ? i + m[0].length : -1; };
  function one(s, i) {          // an argument, with or without braces
    i = skip(s, i);
    if (i >= s.length) return -1;
    return s[i] === '{' ? group(s, i) : s[i] === '\\' ? command(s, i) : i + 1;
  }
  // the signs of a formula, or null when its braces do not match
  function signs(s) {
    const out = [];
    for (let i = skip(s, 0); i < s.length; i = skip(s, i)) {
      const from = i, x = { args: null, head: '' };
      if (s[i] === '}') return null;
      if (s[i] === '%') { const n = s.indexOf('\n', i); i = n < 0 ? s.length : n + 1; continue; }
      if (s[i] === '{') i = group(s, i);
      else if (s[i] === '\\') {
        i = command(s, i);
        if (i < 0) return null;
        const name = s.slice(from + 1, i);
        if (name === '\\') { const m = /^\s*\[[^\]]*\]/.exec(s.slice(i)); if (m && /\d/.test(m[0])) i += m[0].length; }
        else if (name === 'left') {
          let n = 1;
          while (n && i < s.length) {
            if (s[i] !== '\\') { i++; continue; }
            const e = command(s, i); if (e < 0) return null;
            const c = s.slice(i, e); i = e;
            if (c === '\\left') n++; else if (c === '\\right') n--;
          }
          if (n) return null;
          i = one(s, i);
        } else if (/^begin$/.test(name)) {
          const e = group(s, i), env = s.slice(i, e), again = '\\begin' + env, end = '\\end' + env;
          if (e < 0) return null;
          let n = 1; i = e;
          while (n) {
            const a = s.indexOf(again, i), b = s.indexOf(end, i);
            if (b < 0) return null;
            if (a >= 0 && a < b) { n++; i = a + again.length; } else { n--; i = b + end.length; }
          }
        } else if (/^[A-Za-z]/.test(name)) {
          const args = [];
          if (name === 'sqrt') { const m = /^\s*\[[^\]]*\]/.exec(s.slice(i)); if (m) i += m[0].length; }
          let e = i;
          for (let k = 0; k < (TAKES[name] || 0) && e >= 0; k++) { const a = skip(s, e); e = one(s, a); args.push([a, e]); }
          if (e < 0) return null;
          i = e;
          for (let g; !TAKES[name] && (g = group(s, i)) >= 0;) i = g;       // a macro of the paper with its arguments
          if (INSIDE.has(name)) { x.head = s.slice(from, args[0][0]); x.args = args.map(([a, b]) => s.slice(a, b)); }
        }
      } else i++;
      if (i < 0) return null;
      x.own = s.slice(from, i);
      if (!APART.test(x.own)) for (let k = skip(s, i); s[k] === '^' || s[k] === '_' || s[k] === "'"; k = skip(s, i)) {
        i = s[k] === "'" ? k + 1 : one(s, k + 1);
        if (i < 0) return null;
        x.args = null;
      }
      x.s = s.slice(from, i);
      x.key = x.s.replace(/\s+/g, ' ');
      if (/^[_^']/.test(x.s) || (x.s === '&&')) return null;
      out.push(x);
    }
    return out;
  }
  const bare = (a) => (a[0] === '{' ? a.slice(1, -1) : a);
  const join = (list) => list.map((x) => x.s).join(' ');
  function merge(old, now, parts, depth = 0) {
    const a = signs(old), b = signs(now), ops = a && b && lcs(a, b, (x, y) => x.key === y.key);
    if (!ops) return null;
    const same = ops.filter((o) => o[0] === '=' && !APART.test(o[1].s)).length;
    if (!depth && same * 4 < Math.max(a.length, b.length)) return null;
    let out = '', del = [], ins = [];
    const mark = (cls, list) => {
      let run = [], text = '';
      const end = () => { if (run.length) text += ` \\htmlClass{${cls}}{${join(run)}} `; run = []; };
      for (const x of list) if (APART.test(x.s)) { end(); if (cls === 'd-ins') text += ' ' + x.s + ' '; } else run.push(x);
      end();
      return text;
    };
    const flush = () => {
      if (!del.length && !ins.length) return;
      const [x, y] = [del[0], ins[0]];
      if (del.length === 1 && ins.length === 1 && x.args && y.args && x.head === y.head && x.args.length === y.args.length) {
        const inner = x.args.map((p, i) => (p === y.args[i] ? p : `{${merge(bare(p), bare(y.args[i]), parts, depth + 1)}}`));
        if (!inner.includes('{null}')) { out += ` ${y.head}${inner.join('')} `; del = []; ins = []; return; }
      }
      out += mark('d-del', del) + mark('d-ins', ins);
      const shown = (list) => join(list.filter((z) => !APART.test(z.s)));
      if (shown(del) || shown(ins)) parts.push([shown(del), shown(ins)]);
      del = []; ins = [];
    };
    for (const [op, x, y] of ops) {
      if (op === '-') del.push(x); else if (op === '+') ins.push(y); else { flush(); out += ' ' + y.s + ' '; }
    }
    flush();
    return out;
  }
  const FRAME = /^(\$\$|\$|\\\[|\\\(|\\begin\{(?:equation|align|gather|multline|flalign|eqnarray|displaymath|math)\*?\})([^]*?)(\$\$|\$|\\\]|\\\)|\\end\{(?:equation|align|gather|multline|flalign|eqnarray|displaymath|math)\*?\})$/;
  window.mathDiff = (old, now) => {
    const a = FRAME.exec(old), b = FRAME.exec(now);
    if (!a || !b || a[1] !== b[1] || a[2].length + b[2].length > 6000) return null;
    const parts = [], body = merge(a[2], b[2], parts);
    if (body === null || !parts.length) return null;
    const src = b[1] + body + b[3], c = el('span');
    typesetInto(src, c, false);
    if (c.classList.contains('bad') || c.querySelector('[style*="#cc0000"], [style*="rgb(204, 0, 0)"]')) return null;
    return { src, parts };
  };
}
