// Protocol diagrams and TikZ pictures, read from their LaTeX and changed in it,
// without the page.  Shared by the browser (global Diagrams) and Node.
//
// Nothing is ever written back from a model: an edit is a function from source
// to source that replaces the few characters it is about, so what is not
// understood here stays as it is, byte for byte.
//
//   protocols(src)  the protocols: rows of cells, messages and dividers
//   pictures(src)   the TikZ pictures: nodes, edges and where they are written
//   P.*, T.*        the edits; each returns the new source, or null with
//                   `Diagrams.why` saying what stood in the way
(function (root) {
  'use strict';
  const L = typeof module !== 'undefined' && module.exports ? require('../latex.js') : root.LatexDoc;
  const api = { why: '' };
  const no = (why) => { api.why = why; return null; };
  // (a command at the end of a piece does not run into a letter after it)
  // (and a comment ends its line: what comes to stand behind one starts a new line)
  const glue = (a, b) => (b && !/^[ \t]*\r?\n/.test(b) && L.endsInComment(a) ? a + '\n' + b : /\\[A-Za-z@]+$/.test(a) && /^[A-Za-z@]/.test(b) ? a + ' ' + b : a + b);
  const cut = (s, a, b, by) => (by ? glue(glue(s.slice(0, a), by), s.slice(b)) : glue(s.slice(0, a), s.slice(b)));

  // Index of the last character of what is taken whole at i (a comment,
  // \verb, an environment, a group), or -1.
  function atomEnd(s, i, end) {
    const c = s[i];
    if (c === '%') { const e = s.indexOf('\n', i); return e < 0 || e >= end ? end - 1 : e; }
    if (c === '{') { const e = L.groupEnd(s, i); return e < 0 || e > end ? end - 1 : e - 1; }
    if (c !== '\\') return -1;
    let m = /^\\verb\*?([^a-zA-Z\s*])/.exec(s.slice(i, i + 8));
    if (m) { const e = s.indexOf(m[1], i + m[0].length); return e < 0 || e >= end ? -1 : e; }
    m = /^\\begin\{([^}]+)\}/.exec(s.slice(i, i + 60));
    if (m) { const e = L.envEnd(s, i, m[1]); return e < 0 || e > end ? -1 : e - 1; }
    return -1;
  }
  // past the spaces and comments at i
  function skip(s, i, end) {
    for (;;) {
      while (i < end && /\s/.test(s[i])) i++;
      if (i < end && s[i] === '%') { const e = s.indexOf('\n', i); i = e < 0 || e >= end ? end : e + 1; continue; }
      return i;
    }
  }
  const spaces = (s, i, end) => { while (i < end && (s[i] === ' ' || s[i] === '\t')) i++; return i; };
  // whether s[a, b) is one formula between dollars ($ in a group inside is its own)
  function dollared(s, a, b) {
    if (s[a] !== '$' || s[b - 1] !== '$' || b - a < 2) return false;
    for (let i = a + 1; i < b - 1; i++) {
      if (s[i] === '$') return false;
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === '{') { const e = L.groupEnd(s, i); if (e < 0 || e > b - 1) return false; i = e - 1; }
    }
    return true;
  }
  // a range without the space around it
  function trim(s, a, b) {
    while (a < b && /\s/.test(s[a])) a++;
    while (b > a && /\s/.test(s[b - 1])) b--;
    return [a, b];
  }
  // the parts of a list between top-level commas: [{ a, b, key: [a, b], val: [a, b] | null }]
  function options(s, a, b) {
    const out = [];
    let from = a, eq = -1;
    const push = (to) => {
      const [x, y] = trim(s, from, to);
      if (y > x) out.push({ a: x, b: y, key: s.slice(...trim(s, x, eq < 0 ? y : eq)).replace(/\s+/g, ' '), val: eq < 0 ? null : trim(s, eq + 1, y) });
      from = to + 1; eq = -1;
    };
    for (let i = a; i < b; i++) {
      const c = s[i];
      if (c === '{' || c === '[') { const e = L.groupEnd(s, i); if (e > 0 && e <= b) i = e - 1; continue; }
      if (c === '(') { const e = parenEnd(s, i, b); if (e > 0) i = e - 1; continue; }
      if (c === '"') { const e = s.indexOf('"', i + 1); if (e > 0 && e < b) i = e; continue; }
      if (c === '%') { const e = s.indexOf('\n', i); i = e < 0 || e > b ? b : e; continue; }
      if (c === '\\') { i++; continue; }
      if (c === '=' && eq < 0) eq = i;
      if (c === ',') push(i);
    }
    push(b);
    return out;
  }
  function parenEnd(s, i, end) {
    let d = 0;
    for (let k = i; k < end; k++) {
      const c = s[k];
      if (c === '\\') { k++; continue; }
      if (c === '{') { const e = L.groupEnd(s, k); if (e < 0) return -1; k = e - 1; continue; }
      if (c === '(') d++;
      else if (c === ')' && --d === 0) return k + 1;
    }
    return -1;
  }

  // ---------------------------------------------------------- protocols

  const ARROWS = [['xrightarrow', 'xleftarrow'], ['longrightarrow', 'longleftarrow'], ['rightarrow', 'leftarrow'],
    ['Longrightarrow', 'Longleftarrow'], ['Rightarrow', 'Leftarrow'], ['xRightarrow', 'xLeftarrow'], ['to', 'gets'],
    ['rightharpoonup', 'leftharpoonup'], ['xmapsto', null], ['xleftrightarrow', null], ['longleftrightarrow', null], ['leftrightarrow', null]];
  const TURN = new Map();
  for (const [r, l] of ARROWS) if (l) { TURN.set(r, l); TURN.set(l, r); }
  const dirOf = (name) => /leftright|rightleft/i.test(name) ? 'both' : /left|gets/i.test(name) ? 'left' : 'right';

  // The text a wide argument is about: that of \makebox[2cm]{$m$}, of
  // \mathmakebox[..]{m}, of \text{m}, of a group; nothing for bare space.
  function innerText(s, a, b, math) {
    for (;;) {
      [a, b] = trim(s, a, b);
      const m = /^\\(makebox|mathmakebox|hbox to\s*[\d.]+\w+|mbox)\s*(\[[^\]]*\]\s*)*\{/.exec(s.slice(a, b));
      if (m) {
        const e = L.groupEnd(s, a + m[0].length - 1);
        if (e === b) { a += m[0].length; b = e - 1; if (m[1] !== 'mathmakebox') math = false; continue; }
      }
      if (!math && dollared(s, a, b)) { a++; b--; math = true; continue; }
      if (s[a] === '{' && L.groupEnd(s, a) === b) { a++; b--; continue; }
      break;
    }
    // \hspace*{2cm}, \quad and the like around the text stay out of it
    const pad = /^(?:\\(?:[hm]space|kern)\*?\s*(?:\{[^{}]*\}|[\d.]+\w+)|\\(?:quad|qquad|[;,:! ])(?![A-Za-z])|~|\s)+/;
    let m = pad.exec(s.slice(a, b));
    if (m) a += m[0].length;
    for (;;) {
      m = /(?:\\(?:[hm]space)\*?\s*\{[^{}]*\}|\\(?:quad|qquad)|\\[;,:! ]|~|\s)$/.exec(s.slice(a, b));
      if (!m) break;
      b -= m[0].length;
    }
    return { a, b, math };
  }

  // What a message says: { form, dir, name: [a, b], top, bottom } with places
  // in s, for the text s[a, b) of a cell that is one arrow; null for any other.
  function message(s, a, b) {
    let x = a, y = b, dollars = false;
    if (y - x > 2 && dollared(s, x, y)) { [x, y] = trim(s, x + 1, y - 1); dollars = true; }
    let m = /^\\(ensuremath|displaystyle)\s*/.exec(s.slice(x, y));
    if (m && m[1] === 'ensuremath' && L.groupEnd(s, x + m[0].length) === y) [x, y] = trim(s, x + m[0].length + 1, y - 1);
    const t = s.slice(x, y);
    m = /^\\sendmessage(right|left|rightleft|)(\*|x|)(?![A-Za-z])\s*/.exec(t);
    if (m) {
      const args = [];
      let i = x + m[0].length;
      while (i < y) {
        i = skip(s, i, y);
        if (s[i] !== '[' && s[i] !== '{') break;
        const e = L.groupEnd(s, i);
        if (e < 0 || e > y) return null;
        args.push({ open: s[i], a: i + 1, b: e - 1 });
        i = e;
      }
      if (i < y && s.slice(i, y).trim()) return null;
      const opt = args.filter((g) => g.open === '['), req = args.filter((g) => g.open === '{');
      const name = [x + 1, x + 1 + ('sendmessage' + m[1] + m[2]).length];
      const base = { a, b, x, y, cc: true, side: m[1], kind: m[2], name, dollars };
      if (m[1] && m[2] === '*') {                       // \sendmessageright*[length]{top}
        if (req.length !== 1 || m[1] === undefined) return null;
        return { ...base, form: 'star', dir: m[1] === 'rightleft' ? 'both' : m[1], top: { ...innerText(s, req[0].a, req[0].b, true) }, bottom: null, length: opt[0] ? s.slice(opt[0].a, opt[0].b) : null };
      }
      if (m[2] === 'x') {                               // \sendmessagerightx[length]{columns}[bottom]{top}
        if (req.length !== 2 || !m[1]) return null;
        const under = opt.find((g) => g.a > req[0].b);
        return { ...base, form: 'x', dir: m[1], span: +s.slice(req[0].a, req[0].b) || 1, top: { a: req[1].a, b: req[1].b, math: true },
          bottom: under ? { a: under.a, b: under.b, math: true } : null, afterSpan: req[0].b + 1 };
      }
      const list = m[1] ? req[0] : req[1], tips = m[1] ? opt[0] : req[0];
      if (!list || req.length !== (m[1] ? 1 : 2)) return null;
      const keys = options(s, list.a, list.b);
      const aligned = (k) => m[2] === '*' || keys.some((o) => o.key === k + 'aligned' && (!o.val || s.slice(...o.val) === 'true'));
      const part = (k) => {
        const o = keys.filter((q) => q.key === k).pop();
        if (!o || !o.val) return null;
        let [p, q] = o.val;
        const braced = s[p] === '{' && L.groupEnd(s, p) === q;
        if (braced) { p++; q--; }
        const math = aligned(k);
        if (!math && dollared(s, p, q)) return { a: p + 1, b: q - 1, math: true, braced: true };
        return { a: p, b: q, math, braced };
      };
      const tip = tips ? s.slice(tips.a, tips.b) : '';
      const dir = tips ? (/<-|latex-(?!>)|stealth-(?!>)/.test(tip) && !/->|-latex|-stealth/.test(tip) ? 'left' : /<->|<-|latex-latex|stealth-stealth/.test(tip) ? 'both' : 'right') : m[1];
      return { ...base, form: 'keys', dir, tips: tips || null, list, top: part('top'), bottom: part('bottom'), mathTop: aligned('top'), mathBottom: aligned('bottom') };
    }
    // \overset{m}{\longrightarrow}, \stackrel{m}{\rightarrow}, \underset{m}{…}
    m = /^\\(overset|stackrel|underset)\s*\{/.exec(t);
    if (m) {
      const e = L.groupEnd(s, x + m[0].length - 1);
      const k = e > 0 ? skip(s, e, y) : -1;
      if (e < 0 || s[k] !== '{' || L.groupEnd(s, k) !== y) return null;
      const inner = message(s, ...trim(s, k + 1, y - 1));
      if (!inner || inner.cc) return null;
      const text = innerText(s, x + m[0].length, e - 1, true);
      const under = m[1] === 'underset';
      if (under ? inner.bottom : inner.top && inner.top.b > inner.top.a) return null;
      return { ...inner, a, b, dollars, form: 'set', top: under ? inner.top : text, bottom: under ? text : inner.bottom };
    }
    m = /^\\([A-Za-z]+)\s*/.exec(t);
    if (!m || !ARROWS.some((p) => p.includes(m[1]))) return null;
    const base = { a, b, x, y, cc: false, name: [x + 1, x + 1 + m[1].length], dir: dirOf(m[1]), dollars };
    let i = x + m[0].length;
    if (m[1][0] !== 'x') return i >= y ? { ...base, form: 'plain', top: null, bottom: null } : null;
    let bottom = null;
    if (s[i] === '[') { const e = L.groupEnd(s, i); if (e < 0 || e > y) return null; bottom = innerText(s, i + 1, e - 1, true); i = skip(s, e, y); }
    if (s[i] !== '{' || L.groupEnd(s, i) !== y) return null;
    return { ...base, form: 'x-arrow', top: innerText(s, i + 1, y - 1, true), bottom, argAt: x + 1 + m[1].length };
  }

  const CC_RE = /\\(procedureblock|pseudocodeblock|procedure|pseudocode)\*?(?![A-Za-z])/g;
  const TAB_RE = /\\begin\{(tabular\*?|tabularx|array)\}/g;
  const RULES = /^\\(hline|hdashline|toprule|midrule|bottomrule|cline|cmidrule|cdashline|specialrule|addlinespace|noalign|rowcolor)(?![A-Za-z])/;

  // keep: the start of one that counts even without an arrow
  function protocols(src, keep = -1) {
    const out = [];
    let m;
    CC_RE.lastIndex = 0;
    while ((m = CC_RE.exec(src))) {
      if (L.inComment(src, m.index)) continue;
      let i = skip(src, m.index + m[0].length, src.length), title = null;
      if (src[i] === '[') { const e = L.groupEnd(src, i); if (e < 0) continue; i = skip(src, e, src.length); }
      if (src[i] !== '{') continue;
      let e = L.groupEnd(src, i);
      if (e < 0) continue;
      if (/^procedure/.test(m[1])) {
        title = [i + 1, e - 1];
        i = skip(src, e, src.length);
        if (src[i] !== '{' || (e = L.groupEnd(src, i)) < 0) continue;
      }
      out.push(container(src, { cc: true, start: m.index, end: e, bodyStart: i + 1, bodyEnd: e - 1, title }));
      CC_RE.lastIndex = e;
    }
    TAB_RE.lastIndex = 0;
    while ((m = TAB_RE.exec(src))) {
      if (L.inComment(src, m.index)) continue;
      const end = L.envEnd(src, m.index, m[1]);
      if (end < 0) continue;
      let k = m.index + m[0].length;
      while (src[k] === '[') k = L.groupEnd(src, k);
      if (/^tabular[*x]$/.test(m[1]) && src[k] === '{') k = L.groupEnd(src, k);
      if (k < 0 || src[k] !== '{' || L.groupEnd(src, k) < 0) continue;
      const spec = [k + 1, L.groupEnd(src, k) - 1];
      out.push(container(src, { cc: false, math: m[1] === 'array', env: m[1], start: m.index, end, spec, bodyStart: spec[1] + 1, bodyEnd: end - ('\\end{' + m[1] + '}').length, title: null }));
      TAB_RE.lastIndex = spec[1];       // one inside a cell counts too
    }
    out.sort((a, b) => a.start - b.start);
    return out.filter((c) => c.messages || c.parties.length > 1 && c.cc || c.start === keep);
  }

  // The rows of a body.  A row: { lead: [a, b], items (dividers in its lead),
  // cells: [{ a, b, pos, span, raw, msg }], seps: [{ a, b, w }], core: [a, b],
  // term: [a, b] | null, end }
  function container(src, c) {
    const end = c.bodyEnd, rows = [];
    let i = c.bodyStart;
    while (i <= end) {
      const row = { lead: [i, i], items: [], cells: [], seps: [], term: null };
      for (;;) {                              // spaces, comments, lines and phase titles before the row
        const k = skip(src, i, end);
        const at = src.slice(k, k + 40);
        let m = c.cc ? /^\\(hline|hdashline)(?![A-Za-z])/.exec(at) : RULES.exec(at);
        if (m) {
          let e = k + m[0].length;
          for (;;) {
            const q = spaces(src, e, end);
            if (src[q] === '{' || src[q] === '[') { const g = L.groupEnd(src, q); if (g < 0) break; e = g; }
            else if (src[q] === '(') { const g = parenEnd(src, q, end); if (g < 0) break; e = g; }
            else break;
          }
          row.items.push({ kind: 'rule', a: k, b: e, dashed: /dash/.test(m[1]) });
          i = e; continue;
        }
        m = c.cc && /^\\(pcintertext|intertext|shortintertext)\s*/.exec(at);
        if (m) {
          let q = k + m[0].length, style = '';
          if (src[q] === '[') { const g = L.groupEnd(src, q); if (g < 0) break; style = src.slice(q + 1, g - 1); q = skip(src, g, end); }
          const g = src[q] === '{' ? L.groupEnd(src, q) : -1;
          if (g < 0) break;
          row.items.push({ kind: 'text', a: k, b: g, dashed: style === 'dotted', style, text: [q + 1, g - 1] });
          i = g; continue;
        }
        i = k;
        break;
      }
      row.lead[1] = i;
      // the cells up to \\
      let from = i, pos = 0, sep = null;
      const cell = (to) => {
        const [a, b] = trim(src, from, to);
        // comments around the cell are not its text; one inside makes it raw
        let x = skip(src, a, b), y = b;
        if (x > y) x = y;
        const t = src.slice(x, y);
        const noted = /(^|[^\\])(\\\\)*%/.test(t);
        const cl = { a: x, b: y, from, to, pos, span: 1, raw: noted, msg: null, sep };
        const mc = /^\\multicolumn\s*\{\s*(\d+)\s*\}\s*\{/.exec(t);
        if (mc && !noted) {
          const e1 = L.groupEnd(src, x + mc[0].length - 1), k = e1 > 0 ? skip(src, e1, y) : -1;
          if (k > 0 && src[k] === '{' && L.groupEnd(src, k) === y) { cl.span = +mc[1]; [cl.a, cl.b] = trim(src, k + 1, y - 1); cl.outer = [x, y]; }
        }
        if (!noted && cl.b > cl.a) cl.msg = message(src, cl.a, cl.b);
        if (cl.msg && cl.msg.form === 'x') cl.span = cl.msg.span;
        row.cells.push(cl);
      };
      let done = false;
      for (; i < end; i++) {
        const brk = src[i] === '\\' && (src[i + 1] === '\\' ? '\\\\' : (/^\\(tabularnewline|pclb)(?![A-Za-z])/.exec(src.slice(i, i + 17)) || [])[0]);
        if (brk) {
          cell(i);
          let e = i + brk.length;
          if (src[e] === '*' && !c.cc) e++;
          row.lb = brk === '\\pclb';
          for (let n = 0; n < (c.cc && !row.lb ? 2 : 1); n++) {
            const q = spaces(src, e, end);
            if (src[q] !== '[' || L.groupEnd(src, q) < 0 || L.groupEnd(src, q) > end) break;
            const g = L.groupEnd(src, q);
            if (n) row.below = [q + 1, g - 1]; else row.skip = [q + 1, g - 1];
            e = g;
          }
          row.term = [i, e];
          i = e; done = true;
          break;
        }
        const w = src[i] === '&' ? 1 : c.cc && src[i] === '\\' && src[i + 1] === '>' ? 1 : c.cc && src[i] === '\\' && src[i + 1] === '<' ? 2 : 0;
        if (w) {
          cell(i);
          const last = row.cells[row.cells.length - 1];
          sep = { a: i, b: src[i] === '&' ? i + 1 : i + 2, w };
          row.seps.push(sep);
          pos += w + (last.span > 1 ? last.span - 1 : 0);
          i = sep.b - 1; from = sep.b;
          continue;
        }
        const e = atomEnd(src, i, end);
        if (e >= i) { i = e; continue; }
        if (src[i] === '\\') i++;
      }
      if (!done) cell(end);
      const first = row.cells[0], last = row.cells[row.cells.length - 1];
      // [start, end) of what the row says, without the space around it
      const a = first.b > first.a ? (first.outer ? first.outer[0] : first.a) : row.seps.length ? row.seps[0].a : row.term ? row.term[0] : first.a;
      const b = last.b > last.a ? (last.outer ? last.outer[1] : last.b) : row.seps.length ? row.seps[row.seps.length - 1].b : a;
      row.core = [a, b];
      row.blank = row.cells.every((x) => x.b <= x.a);
      if (done) {
        // the rest of the line, if only a comment is on it
        const q = spaces(src, i, end);
        const rest = src[q] === '%' ? (src.indexOf('\n', q) < 0 ? end : Math.min(end, src.indexOf('\n', q))) : q;
        row.note = src[q] === '%' ? [q, rest] : null;
        row.end = rest;
        i = src[rest] === '\n' && rest < end ? rest + 1 : row.note ? rest : i;
        rows.push(row);
        continue;
      }
      row.end = row.core[1];
      // what follows the last \\ is a row only if something is in it
      row.tail = row.blank && !row.seps.length;
      if (!row.tail || row.items.length) rows.push(row); else c.tail = row;
      break;
    }
    c.rows = rows;
    c.width = Math.max(1, ...rows.map((r) => 1 + r.seps.reduce((n, s) => n + s.w, 0) + r.cells.reduce((n, x) => n + (x.span > 1 ? x.span - 1 : 0), 0)));
    columns(src, c);
    // the items as they stand on the page, one under the other
    c.items = [];
    rows.forEach((r, ri) => {
      r.items.forEach((d) => c.items.push({ ...d, type: 'div', row: ri }));
      if (!r.tail) c.items.push({ type: 'row', row: ri });
    });
    return c;
  }

  // Which columns hold the parties (their names, their steps) and which the arrows.
  function columns(src, c) {
    const steps = new Map(), arrows = new Map();
    let head = null;
    c.messages = 0;
    c.rows.forEach((r, ri) => {
      const own = r.cells.filter((x) => x.b > x.a && !x.msg && x.span === 1);
      for (const x of own) steps.set(x.pos, (steps.get(x.pos) || 0) + 1);
      for (const x of r.cells) if (x.msg) { c.messages++; arrows.set(x.pos, (arrows.get(x.pos) || 0) + 1); }
      if (head === null && own.length > 1 && !r.cells.some((x) => x.msg)) head = ri;
      else if (head === null && own.length) head = -1;
    });
    // names stand in the first row that says something
    if (head === null || head < 0) {
      const first = c.rows.findIndex((r) => !r.blank);
      head = first >= 0 && c.rows[first].cells.filter((x) => x.b > x.a && !x.msg && x.span === 1).length > 1 ? first : -1;
    }
    c.head = head;
    const used = new Set([...steps.keys(), ...arrows.keys()]);
    c.used = [...used].sort((a, b) => a - b);
    // a column with an arrow and no name above it holds the arrows
    const named = new Set(head >= 0 ? c.rows[head].cells.filter((x) => x.b > x.a && !x.msg && x.span === 1).map((x) => x.pos) : []);
    c.parties = c.used.filter((p) => (named.size > 1 ? named.has(p) : steps.has(p) && !(arrows.get(p) > steps.get(p))));
    c.links = c.used.filter((p) => !c.parties.includes(p) && arrows.has(p));
    // no arrow yet between two parties: it goes where there is room
    for (let k = 1; k < c.parties.length; k++) {
      const [a, b] = [c.parties[k - 1], c.parties[k]];
      if (c.links.some((p) => p > a && p < b)) continue;
      const mid = full(c).find((p) => p > a && p < b);
      if (mid !== undefined) c.links.push(mid);
    }
    c.links.sort((a, b) => a - b);
    c.used = [...new Set([...c.used, ...c.links])].sort((a, b) => a - b);
  }
  // the places of the row with the most separators
  function pattern(c) {
    let best = null;
    for (const r of c.rows) {
      if (r.cells.some((x) => x.span > 1)) continue;
      const w = r.seps.reduce((n, s) => n + s.w, 0);
      if (!best || w > best.w) best = { w, r };
    }
    return best ? best.r : null;
  }
  const full = (c) => { const r = pattern(c); return r ? r.cells.map((x) => x.pos) : [0]; };

  // ---- writing rows in the author's style

  // the separators of a full row, and whether two of them stand together (\<\<)
  function rowStyle(src, c) {
    const seps = [], r = pattern(c);
    if (r) for (const s of r.seps) seps.push({ t: src.slice(s.a, s.b), w: s.w });
    let tight = 0, loose = 0;
    for (const q of c.rows) q.seps.forEach((s, i) => { if (i && !src.slice(q.seps[i - 1].b, s.a).trim()) { if (s.a === q.seps[i - 1].b) tight++; else loose++; } });
    return { seps, tight: tight > loose };
  }
  const indentAt = (src, at) => /^[ \t]*/.exec(src.slice(src.lastIndexOf('\n', at - 1) + 1, at))[0];
  function rowIndent(src, c, near) {
    const own = (r) => src.slice(r.lead[0], r.core[0]).includes('\n') || r.lead[0] === 0 || src[r.lead[0] - 1] === '\n';
    const r = near && own(near) ? near : c.rows.find((x) => own(x) && !x.tail);
    return r ? indentAt(src, r.core[0]) : '  ';
  }
  // the source of a row with the texts of `at` (place -> text) in it
  function rowText(src, c, at) {
    const st = rowStyle(src, c);
    let out = at[0] || '', pos = 0, bare = !at[0];
    for (const s of st.seps) {
      pos += s.w;
      out += (bare ? (st.tight || !out ? '' : ' ') : ' ') + s.t;
      if (at[pos]) { out += ' ' + at[pos]; bare = false; } else bare = true;
    }
    return out;
  }
  // a row after row r (its place in c.rows), or before the first one for -1
  function insertRow(src, c, r, text) {
    const real = c.rows.filter((x) => !x.tail), row = c.rows[r];
    if (r >= 0 && row && row.tail) r--;
    if (r < 0) {
      const f = real[0];
      if (!f) return cut(src, c.bodyStart, c.bodyStart, '\n  ' + text + '\n');
      const own = /\n[ \t]*$/.test(src.slice(c.bodyStart - 1, f.core[0]));
      return cut(src, f.core[0], f.core[0], text + ' \\\\' + (own ? '\n' + indentAt(src, f.core[0]) : ' '));
    }
    const p = c.rows[r], ind = rowIndent(src, c, p);
    if (!p.term) return cut(src, p.core[1], p.core[1], ' \\\\\n' + ind + text);
    const lined = src[p.end] === '\n';
    if (lined) return cut(src, p.end, p.end, '\n' + ind + text + ' \\\\');
    // several rows on a line, or the last \\ before the closing brace
    return cut(src, p.end, p.end, (p.note ? '\n' : ' ') + text + ' \\\\');
  }

  // A phase title (\pcintertext) follows \pclb, every other row ends in \\:
  // after an edit of the rows the breaks are those that LaTeX needs.  An
  // author who writes them another way keeps them.
  const odd = (c) => c.rows.filter((r, i) => {
    const next = c.rows[i + 1] || c.tail, text = !!next && next.items.length > 0 && next.items[0].kind === 'text';
    return r.term && text !== !!r.lb;
  });
  function settle(src, c, out) {
    if (!c.cc || out === null) return out;
    if (odd(c).length) return out;
    const d = protocols(out, c.start).find((q) => q.start === c.start);
    if (!d) return out;
    if (d.rows.some((r) => r.items.filter((x) => x.kind === 'text').length > 1 && !c.rows.some((q) => q.items.length > 1))) return no('Two such lines cannot follow each other');
    if (d.tail && d.tail.items.length || d.rows.some((r) => r.tail && r.items.some((x) => x.kind === 'text'))) return no('A line across the protocol needs a row under it');
    for (const r of odd(d).reverse()) {
      if (!r.lb && r.below) return no('The row above has a line under it already');
      out = cut(out, r.term[0], r.term[0] + (r.lb ? 5 : 2), r.lb ? '\\\\' : '\\pclb');
    }
    return out;
  }
  const P = {};
  const cellAt = (c, r, pos) => (c.rows[r] ? c.rows[r].cells.find((x) => x.pos === pos) : null);
  P.cellAt = cellAt;
  // A text in a cell.  A cell the row does not have yet gets its separators.
  P.setCell = (src, c, r, pos, text) => {
    const row = c.rows[r], x = cellAt(c, r, pos);
    if (x && x.raw) return no('A comment stands inside this cell: edit it in the LaTeX tab');
    if (/(^|[^\\])(\\\\)*%[^\n]*$/.test(text)) text += '\n';
    if (x) {
      if (x.b > x.a) return cut(src, x.a, x.b, text);
      if (!text) return src;
      // an empty cell: one space on each side, where there was none
      const glueL = x.from === row.core[0] || /\s/.test(src[x.from - 1] || '') || !x.sep;
      const at = x.sep ? x.sep.b : row.core[0];
      if (!x.sep) return cut(src, at, at, text + (src[at] === ' ' ? '' : ' '));
      const had = /^[ \t]*/.exec(src.slice(at, x.to))[0];
      const after = src[at + had.length];
      return cut(src, at, at + had.length, (glueL && !had ? '' : ' ') + (glueL && !had ? ' ' : '') + text + (after === undefined || after === '\n' ? '' : after === '}' ? had : had.slice(1) || (had || /[\\&]/.test(after) ? ' ' : '')));
    }
    if (!text) return src;
    const places = full(c);
    if (!places.includes(pos) || row.cells.some((q) => q.span > 1)) return no('This row has no such column');
    const st = rowStyle(src, c);
    let add = '', p = 0, have = row.seps.length;
    st.seps.forEach((s, i) => { p += s.w; if (i >= have && p <= pos) add += ' ' + s.t; });
    return cut(src, row.core[1], row.core[1], add + ' ' + text);
  };
  P.addStep = (src, c, r, pos, text) => insertRow(src, c, r, rowText(src, c, { [pos]: text }));

  // ---- messages

  // The arrow of a new message is written as the others of the protocol.
  function likeMessage(src, c, pos, dir) {
    let near = null;
    for (const r of c.rows) for (const x of r.cells) if (x.msg && (!near || x.pos === pos && near.pos !== pos)) near = x;
    if (near && near.msg.form !== 'plain' && near.msg.dir !== 'both') {
      const a = near.outer ? near.outer[0] : near.a, b = near.outer ? near.outer[1] : near.b;
      let t = src.slice(a, b);
      const put = (part) => {
        const m = message(t, ...at(t));
        if (m && m[part] && m[part].b > m[part].a) t = cut(t, m[part].a, m[part].b, '');
      };
      const at = (s) => (near.outer ? (() => { const k = L.groupEnd(s, s.indexOf('{', s.indexOf('}') + 1)); return trim(s, s.indexOf('{', k) + 1, s.length - 1); })() : [0, s.length]);
      put('top'); put('bottom');
      let m = message(t, ...at(t));
      if (m && m.dir !== dir) { const turned = turn(t, m); if (turned) t = turned; m = message(t, ...at(t)); }
      if (m && m.dir === dir) return { text: t, span: near.outer ? near : null };
    }
    if (c.cc) return { text: `\\sendmessage${dir}*{}`, span: null };
    const arrow = `\\x${dir}arrow{\\makebox[2cm]{$$}}`;
    return { text: c.math ? arrow : `$${arrow}$`, span: null };
  }
  P.addMessage = (src, c, r, pos, dir) => {
    const like = likeMessage(src, c, pos, dir);
    if (like.span) {        // over several columns: the row is copied with it
      const row = c.rows.find((q) => q.cells.includes(like.span)), o = like.span.outer;
      const clean = row.cells.every((x) => x === like.span || x.b <= x.a);
      if (clean) return insertRow(src, c, r, src.slice(row.core[0], o[0]) + like.text + src.slice(o[1], row.core[1]));
    }
    if (!full(c).includes(pos)) return no('There is no column for an arrow between the parties');
    return insertRow(src, c, r, rowText(src, c, { [pos]: like.text }));
  };
  const flipTips = (t) => (/<->|latex-latex|stealth-stealth/.test(t) ? t : /<-/.test(t) ? t.replace('<-', '->') : /->/.test(t) ? t.replace('->', '<-')
    : /-latex|-stealth/.test(t) ? t.replace(/-(latex|stealth)/, '$1-') : /(latex|stealth)-/.test(t) ? t.replace(/(latex|stealth)-/, '-$1') : null);
  function turn(s, m) {
    if (m.dir === 'both') return no('This arrow points both ways');
    const name = s.slice(...m.name);
    let out = s;
    if (m.tips) { const t = flipTips(s.slice(m.tips.a, m.tips.b)); if (t === null) return no('The arrow has a style of its own: turn it in the LaTeX tab'); out = cut(out, m.tips.a, m.tips.b, t); }
    if (m.cc) {
      if (!m.side) return out;
      return cut(out, m.name[0], m.name[1], name.replace(/right|left/, (x) => (x === 'right' ? 'left' : 'right')));
    }
    const other = TURN.get(name);
    return other ? cut(out, m.name[0], m.name[1], other) : no('This arrow has no other direction');
  }
  P.turn = (src, c, r, pos) => { const x = cellAt(c, r, pos); return x && x.msg ? turn(src, x.msg) : no('No message here'); };

  // The text over (top) or under (bottom) an arrow.
  const braced = (t, had) => (had ? t : `{${t}}`);
  P.setText = (src, c, r, pos, part, text) => {
    const x = cellAt(c, r, pos), m = x && x.msg;
    if (!m) return no('No message here');
    if (/(^|[^\\])(\\\\)*%/.test(text)) text = text.replace(/(^|[^\\])%/g, '$1\\%');
    // cryptocode sets it in aligned, which takes a [ at its start for an option
    if (m.cc && text[0] === '[' && (m.form !== 'keys' || (part === 'top' ? m.mathTop : m.mathBottom))) text = '{}' + text;
    const old = m[part];
    if (old) {
      if (m.form === 'keys' && !old.braced) return cut(src, old.a, old.b, braced(text, !/[,[\]=]|^\s|\s$/.test(text)));
      return cut(src, old.a, old.b, text);
    }
    if (!text) return src;
    if (m.form === 'star') {                    // \sendmessageright*{A} has no text under it
      const tips = m.dir === 'both' ? '<->' : m.dir === 'left' ? '<-' : '->';
      const len = m.length !== null ? `length=${m.length},` : '';
      return cut(src, m.x, m.y, `\\sendmessage*{${tips}}{${len}top={${src.slice(m.top.a, m.top.b)}},bottom={${text}}}`);
    }
    if (m.form === 'x') return cut(src, m.afterSpan, m.afterSpan, `[${text.replace(/(?<!\\)\[/g, '\\lbrack ').replace(/(?<!\\)\]/g, '\\rbrack ')}]`);
    if (m.form === 'keys') {
      const math = part === 'top' ? m.mathTop : m.mathBottom;
      const [, e] = trim(src, m.list.a, m.list.b), empty = !src.slice(m.list.a, m.list.b).trim();
      const at = empty ? m.list.a : e, comma = empty || src[e - 1] === ',' ? '' : ',';
      return cut(src, at, at, `${comma}${part}={${math ? text : `$${text}$`}}`);
    }
    if (m.form === 'x-arrow') return cut(src, m.argAt, m.argAt, `[${/[[\]]/.test(text) ? `{${text}}` : text}]`);
    // \longrightarrow, alone or under an \overset: over it and under it
    if (m.form === 'plain') return cut(src, m.x, m.y, `\\${part === 'top' ? 'overset' : 'underset'}{${text}}{${src.slice(m.x, m.y)}}`);
    if (m.form === 'set') {
      const inner = m.name[0] - 1;
      return cut(src, inner, m.name[1], `\\${part === 'top' ? 'overset' : 'underset'}{${text}}{${src.slice(inner, m.name[1])}}`);
    }
    return no('This arrow takes no text there');
  };
  // whether the text typed there is maths already
  P.isMath = (c, m, part) => (m[part] ? m[part].math : m.form === 'keys' ? true : true);

  // ---- rows and dividers

  // [start, end) of an item with the \\ and the comment that go with it
  function chunk(src, c, it) {
    if (it.type === 'div') return [it.a, it.b];
    const r = c.rows[it.row];
    return [r.core[0], r.term ? (r.note && src[r.end] === '\n' ? r.end : r.term[1]) : r.core[1]];
  }
  P.move = (src, c, k, dir) => {
    const lo = Math.min(k, k + dir), A = c.items[lo], B = c.items[lo + 1];
    if (!A || !B) return no(dir < 0 ? 'This is the first line' : 'This is the last line');
    if (c.head >= 0 && [A, B].some((it) => it.type === 'row' && it.row === c.head)) return no('The names of the parties stay on top');
    let [a1, a2] = chunk(src, c, A), [b1, b2] = chunk(src, c, B);
    const bRow = B.type === 'row' && c.rows[B.row], aRow = A.type === 'row' && c.rows[A.row];
    if (bRow && !bRow.term) {
      if (!aRow) return c.cc ? no('A line across the protocol needs a row under it') : cut(src, a1, b2, src.slice(b1, b2) + ' \\\\' + src.slice(a2, b1) + src.slice(a1, a2));
      // the last row has no \\: the two change places, the \\ stays
      return cut(src, a1, bRow.core[1], src.slice(b1, b2) + src.slice(aRow.core[1], b1) + src.slice(a1, aRow.core[1]));
    }
    return cut(src, a1, b2, glue(glue(src.slice(b1, b2), src.slice(a2, b1)), src.slice(a1, a2)));
  };
  P.remove = (src, c, k) => {
    const it = c.items[k];
    const whole = (a, b) => {        // with its line, when nothing else is on it
      const ls = src.lastIndexOf('\n', a - 1) + 1, rest = /^[ \t]*\n/.exec(src.slice(b));
      return rest && ls >= c.bodyStart && !src.slice(ls, a).trim() ? cut(src, ls, b + rest[0].length, '') : cut(src, a, spaces(src, b, c.bodyEnd), '');
    };
    if (it.type === 'div') return whole(it.a, it.b);
    const r = c.rows[it.row];
    if (r.term) return whole(...chunk(src, c, it));
    const prev = c.rows[it.row - 1];
    if (!prev || r.items.length || /%/.test(src.slice(prev.term[1], r.core[0])) || prev.below) {
      // no empty line stays behind: LaTeX takes it for a paragraph, an error in \pseudocode
      const a = prev && /^\s*\n/.test(src.slice(r.core[1])) ? src.slice(0, r.core[0]).trimEnd().length : r.core[0];
      return cut(src, Math.max(a, prev ? prev.term[1] : a), r.core[1], '');
    }
    // the row before it is the last one now: its \\ goes too
    return cut(src, prev.core[1], r.core[1], '');
  };
  // Move what a party does (or a message) to the next column of its kind.
  P.shift = (src, c, r, pos, dir) => {
    const x = cellAt(c, r, pos), list = x && x.msg ? c.links : c.parties;
    const to = list[list.indexOf(pos) + dir];
    if (!x || list.indexOf(pos) < 0 || to === undefined) return no('There is no column on that side');
    if (x.raw || x.outer) return no('This cell is laid out by hand: move it in the LaTeX tab');
    const y = cellAt(c, r, to);
    if (y && y.b > y.a) return no('The column on that side has something in this row');
    const text = src.slice(x.a, x.b);
    if (dir > 0) {
      const next = P.setCell(src, c, r, to, text);
      return next === null ? null : cut(next, x.a, x.b, '');
    }
    const bare = cut(src, x.a, x.b, '');
    const d = protocols(bare, c.start).find((q) => q.start === c.start);
    return P.setCell(bare, d, r, to, text);
  };
  P.rule = (src, c, r) => {
    const row = c.rows[r];
    if (c.cc) {
      if (!row.term) return no('The last row has no line under it');
      if (row.lb && !row.below) return no('A line with a text follows this row already');
      if (row.below) {
        if (!/^\s*\\h(dash)?line\s*$/.test(src.slice(...row.below))) return no('This row ends in LaTeX of its own');
        const plain = row.skip && !src.slice(...row.skip).trim();
        return cut(src, plain ? row.skip[0] - 1 : row.below[0] - 1, row.below[1] + 1, '');
      }
      return cut(src, row.term[1], row.term[1], (row.skip ? '' : '[]') + '[\\hline]');
    }
    const next = c.rows[r + 1] || c.tail;
    const have = next && next.items.find((d) => d.kind === 'rule' && /^\\hline/.test(src.slice(d.a, d.b)));
    if (have) return cut(src, have.a, spaces(src, have.b, c.bodyEnd), '');
    if (!row.term) return cut(src, row.core[1], row.core[1], ' \\\\ \\hline');
    return cut(src, row.term[1], row.term[1], ' \\hline');
  };
  // A dotted line across, with a text in it or none, under row r.
  P.divider = (src, c, r, text) => {
    const row = c.rows[r];
    if (c.cc) {
      if (!row || !row.term || !c.rows[r + 1] || c.rows[r + 1].tail) return no('A line across the protocol needs a row under it');
      const at = row.end, ind = rowIndent(src, c, c.rows[r + 1]), line = `\\pcintertext[dotted]{${text}}`;
      return src[at] === '\n' ? cut(src, at, at, '\n' + ind + line) : cut(src, at, at, ' ' + line + ' ');
    }
    const t = text ? `\\dotfill\\ ${text}\\ \\dotfill` : '\\dotfill';
    return insertRow(src, c, r, `\\multicolumn{${c.width}}{@{}l@{}}{${c.math ? `\\text{${t}}` : t}}`);
  };
  P.setDivider = (src, c, k, text) => { const d = c.items[k]; return d && d.text ? cut(src, d.text[0], d.text[1], text) : no('This line has no text'); };

  // Rows r1 to r2 in a loop or a condition of the party at pos.
  const BLOCKS = { for: ['for', 'i = 1, \\dots, n', 'do', 'endfor'], if: ['if', 'b = 1', 'then', 'fi'], while: ['while', 'b = 1', 'do', 'endwhile'] };
  P.block = (src, c, r1, r2, pos, kind) => {
    const [open, cond, mid, close] = BLOCKS[kind];
    let out = src;
    const words = { fi: 'end if', endfor: 'end for', endwhile: 'end while' };
    const head = c.cc ? `\\pc${open} ${cond} \\pc${mid}` : c.math ? `\\textbf{${open} } ${cond} \\textbf{ ${mid}}` : `\\textbf{${open}} $${cond}$ \\textbf{${mid}}`;
    const foot = c.cc ? `\\pc${close}` : `\\textbf{${words[close]}}`;
    const again = () => protocols(out, c.start).find((q) => q.start === c.start);
    out = P.addStep(out, c, r2, pos, foot);
    if (!out) return null;
    for (let r = r2; r >= r1; r--) {          // what it holds is set in
      const x = cellAt(c, r, pos);
      if (x && !x.msg && !x.raw && !x.outer && x.b > x.a) out = cut(out, x.a, x.a, c.cc ? '\\pcind ' : '\\quad ');
    }
    const d = again();
    const f = d.rows[r1], text = rowText(out, d, { [pos]: head });
    const own = src.slice(0, c.rows[r1].core[0]).match(/\n[ \t]*$/);
    return cut(out, f.core[0], f.core[0], text + ' \\\\' + (own ? '\n' + indentAt(out, f.core[0]) : ' '));
  };
  // A frame around a step, or no longer.
  P.frame = (src, c, r, pos) => {
    const x = cellAt(c, r, pos);
    if (!x || x.raw || x.msg || x.b <= x.a) return no('Only a step can have a frame');
    const t = src.slice(x.a, x.b), m = /^\\(pcbox|fbox)\s*\{/.exec(t);
    if (m && L.groupEnd(t, m[0].length - 1) === t.length) return cut(src, x.a, x.b, m[1] === 'fbox' && c.math ? t.slice(m[0].length, -1).replace(/^\$|\$$/g, '') : t.slice(m[0].length, -1));
    return cut(src, x.a, x.b, c.cc ? `\\pcbox{${t}}` : c.math ? `\\fbox{$${t}$}` : `\\fbox{${t}}`);
  };

  for (const k of ['addStep', 'addMessage', 'move', 'remove', 'divider', 'block', 'rule']) {
    const edit = P[k];
    P[k] = (src, c, ...args) => settle(src, c, edit(src, c, ...args));
  }

  // ---- parties

  P.addParty = (src, c, name) => {
    const st = rowStyle(src, c);
    if (c.rows.some((r) => r.cells.some((x) => x.span > 1))) return no('A cell runs over several columns: add the party in the LaTeX tab');
    if (c.head < 0) return no('The parties have no row of names: add the party in the LaTeX tab');
    const sep = c.cc ? (st.seps.length ? st.seps[st.seps.length - 1].t : '\\<') : '&';
    const two = st.tight ? sep + sep : sep + ' ' + sep;
    let out = src;
    const all = st.seps.length;
    for (let r = c.rows.length - 1; r >= 0; r--) {
      const row = c.rows[r];
      if (row.tail || (r !== c.head && row.seps.length < all)) continue;   // a row that stops early may go on doing so
      const fill = st.seps.slice(row.seps.length).map((s) => ' ' + s.t).join('');
      out = cut(out, row.core[1], row.core[1], fill + ' ' + two + (r === c.head ? ' ' + name : ''));
    }
    if (c.spec) {
      const col = c.math || !/[|]/.test(src.slice(...c.spec)) ? 'cl' : 'c|l|';
      out = cut(out, c.spec[1], c.spec[1], col);
    }
    return out;
  };
  // A party goes with its steps and with the arrows between it and the party
  // before it (after it, for the first one).
  P.removeParty = (src, c, i) => {
    if (c.parties.length < 3) return no('A protocol keeps two parties');
    if (c.rows.some((r) => r.cells.some((x) => x.span > 1 || x.raw))) return no('A cell runs over several columns: take the party out in the LaTeX tab');
    const pos = c.parties[i], near = c.parties[i ? i - 1 : 1];
    const [a, b] = i ? [near, pos] : [pos, near];
    // a row that says nothing without it goes too
    const gone = (x) => (i ? x.pos > a && x.pos <= b : x.pos < b);
    for (let k = c.items.length - 1; k >= 0; k--) {
      const r = c.items[k].type === 'row' && c.rows[c.items[k].row];
      if (!r || r.blank || !r.cells.every((x) => x.b <= x.a || gone(x))) continue;
      const less = P.remove(src, c, k), d = protocols(less).find((q) => q.start === c.start);
      return d ? P.removeParty(less, d, i) : no('The party could not be taken out: do it in the LaTeX tab');
    }
    let out = src;
    for (let r = c.rows.length - 1; r >= 0; r--) {
      const cells = c.rows[r].cells;
      if (i) {
        const from = cells.find((x) => x.pos > a && x.pos <= b), to = [...cells].reverse().find((x) => x.pos > a && x.pos <= b);
        if (from) { const e = to.b > to.a ? to.b : to.sep.b; const s0 = from.sep.a; out = cut(out, src[s0 - 1] === ' ' && s0 - 1 >= c.rows[r].core[0] ? s0 - 1 : s0, e, ''); }
      } else {
        const to = cells.find((x) => x.pos === b), first = cells[0];
        if (to) out = cut(out, first.b > first.a ? first.a : c.rows[r].core[0], spaces(src, to.sep.b, c.bodyEnd), '');
        else out = cut(out, c.rows[r].core[0], c.rows[r].core[1], '');
      }
    }
    if (c.spec) {
      const spec = src.slice(...c.spec), cols = L.parseColSpec ? L.parseColSpec(spec) : null;
      if (!cols) return no('The columns of this table are set in a way of their own: take the party out in the LaTeX tab');
      const at = i ? a + 1 : a, kept = colSpec(spec, at, b - a);
      if (kept === null) return no('The columns of this table are set in a way of their own: take the party out in the LaTeX tab');
      out = cut(out, c.spec[0], c.spec[1], kept);
    }
    return out;
  };
  // a plain column specification without n columns from `at`
  function colSpec(spec, at, n) {
    const cols = [];
    for (let i = 0; i < spec.length;) {
      const m = /^([lcrX]|[pmb]\{[^{}]*\})/.exec(spec.slice(i));
      if (m) { cols.push([i, i + m[0].length]); i += m[0].length; continue; }
      const q = /^(\s+|\||[@!><]\{)/.exec(spec.slice(i));
      if (!q) return null;
      if (q[0].endsWith('{')) { const e = L.groupEnd(spec, i + 1); if (e < 0) return null; i = e; } else i += q[0].length;
    }
    if (at + n > cols.length) return null;
    return cut(spec, cols[at][0], cols[at + n - 1][1], '');
  }

  // -------------------------------------------------------------- TikZ

  const PIC_ENVS = ['tikzpicture', 'tikzcd', 'circuitikz', 'forest', 'bbrenv', 'msc'];
  const PATHS = /^\\(node|coordinate|draw|path|fill|filldraw|shade|shadedraw|clip|pattern|matrix|graph|pic|spy|calendar|datavisualization|useasboundingbox|addplot)(?![A-Za-z])/;

  function pictures(src) {
    const out = [], re = new RegExp('\\\\begin\\{(' + PIC_ENVS.join('|') + ')\\}', 'g');
    let m;
    while ((m = re.exec(src))) {
      if (L.inComment(src, m.index)) continue;
      const end = L.envEnd(src, m.index, m[1]);
      if (end < 0) continue;
      out.push(picture(src, m[1], m.index, end));
      re.lastIndex = end;
    }
    return out;
  }

  // The coordinate in s[a, b), without its parentheses.
  const NUM = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)', UNIT = '(?:cm|mm|pt|em|ex|in|bp|pc)?';
  function coordinate(s, a, b) {
    const t = s.slice(a, b);
    let m = new RegExp(`^(\\s*)(${NUM})\\s*(${UNIT})(\\s*,\\s*)(${NUM})\\s*(${UNIT})\\s*$`).exec(t);
    if (m) {
      const xa = a + m[1].length, xb = xa + m[2].length, ya = a + t.indexOf(m[5], xb - a + m[3].length + m[4].length - (/\s*$/.exec(m[4])[0].length ? 0 : 0));
      const y0 = a + new RegExp(`^\\s*${NUM}\\s*${UNIT}\\s*,\\s*`).exec(t)[0].length;
      return { type: 'at', x: { a: xa, b: xb, v: +m[2], unit: m[3] }, y: { a: y0, b: y0 + m[5].length, v: +m[5], unit: m[6] }, ya };
    }
    m = new RegExp(`^\\s*(${NUM})\\s*:\\s*(${NUM})\\s*(${UNIT})\\s*$`).exec(t);
    if (m) {
      const xa = a + t.indexOf(m[1]), k = t.indexOf(':') + 1, ra = a + k + /^\s*/.exec(t.slice(k))[0].length;
      return { type: 'polar', angle: { a: xa, b: xa + m[1].length, v: +m[1] }, r: { a: ra, b: ra + m[2].length, v: +m[2], unit: m[3] } };
    }
    m = /^\s*\$\s*\([^()$]*\)\s*\+\s*\(([^()$:]*)\)\s*\$\s*$/.exec(t);
    if (m) {
      const k = a + t.lastIndexOf('(') + 1, c = coordinate(s, k, k + m[1].length);
      if (c.type === 'at') return c;
    }
    m = /^\s*([^,:$()+=[\]]+?)\s*$/.exec(t);
    return m ? { type: 'name', name: m[1] } : { type: 'other' };
  }
  const SIDES = ['above left', 'above right', 'below left', 'below right', 'above', 'below', 'left', 'right', 'base left', 'base right', 'mid left', 'mid right'];
  // where the options place a node: right=2cm of a, below right=1cm and 2cm of a, right of=a
  function placed(s, opts) {
    for (const o of opts) {
      let key = o.key;
      const old = / of$/.test(key);
      if (old) key = key.slice(0, -3);
      if (!SIDES.includes(key) || !o.val) continue;
      const v = s.slice(...o.val);
      if (old) return { type: 'rel', side: key, old: true, of: v.trim(), opt: o };
      const m = /^([^]*?)(\s*\bof\s+)([^]+)$/.exec(' ' + v);
      if (!m) continue;
      const base = o.val[0] - 1, list = [];
      const re = new RegExp(`(${NUM})\\s*(cm|mm|pt|em|ex|in|bp|pc)?`, 'g');
      for (let k; (k = re.exec(m[1]));) list.push({ a: base + k.index, b: base + k.index + k[1].length, v: +k[1], unit: k[2] || '' });
      const plain = !m[1].replace(re, '').replace(/\band\b/g, '').trim();
      return { type: 'rel', side: key, dist: plain ? list : null, of: m[3].trim().replace(/^\{?|\}?$/g, ''), opt: o, ofAt: base + m[1].length + /^\s*/.exec(m[2])[0].length };
    }
    return null;
  }

  function picture(src, env, start, end) {
    const p = { env, start, end, opts: null, nodes: [], edges: [], statements: [], scopes: [], other: 0 };
    let i = start + ('\\begin{' + env + '}').length;
    p.bodyEnd = end - ('\\end{' + env + '}').length;
    const k0 = spaces(src, i, p.bodyEnd);
    if (src[k0] === '[') { const e = L.groupEnd(src, k0); if (e > 0) { p.opts = [k0 + 1, e - 1]; i = e; } }
    p.bodyStart = i;
    if (env !== 'tikzpicture') return p;
    const stop = p.bodyEnd, stack = [];
    while ((i = skip(src, i, stop)) < stop) {
      const at = src.slice(i, i + 60);
      let m = /^\\begin\{(scope|pgfonlayer)\}/.exec(at);
      if (m) {
        i += m[0].length;
        const k = spaces(src, i, stop), g = src[k] === '[' || src[k] === '{' ? L.groupEnd(src, k) : -1;
        if (g > 0) i = g;
        stack.push(p.scopes.length); p.scopes.push({ end: -1 });
        continue;
      }
      m = /^\\end\{(scope|pgfonlayer)\}/.exec(at);
      if (m && stack.length) { p.scopes[stack.pop()].end = i; i += m[0].length; continue; }
      m = PATHS.exec(at);
      if (m) {
        const e = statementEnd(src, i, stop), st = { a: i, b: e, cmd: m[1], scope: stack.length ? stack[stack.length - 1] : -1, nodes: [], edges: [] };
        const n = p.nodes.length, d = p.edges.length;
        if (m[1] === 'node' || m[1] === 'coordinate') nodeStatement(src, p, st, i + m[0].length);
        else if (/^(draw|path|fill|filldraw)$/.test(m[1])) pathStatement(src, p, st, i + m[0].length);
        else st.other = true;
        st.nodes = p.nodes.slice(n); st.edges = p.edges.slice(d);
        if (st.other || !st.nodes.length && !st.edges.length) p.other++;
        p.statements.push(st);
        i = e;
        continue;
      }
      // a loop, a definition, a macro of the paper: it stays
      const e = otherEnd(src, i, stop);
      if (!/^\\(tikzset|usetikzlibrary|def|newcommand|renewcommand|pgfmathsetmacro|tikzstyle|small|footnotesize|scriptsize|tiny|normalsize|centering|pgfdeclarelayer|pgfsetlayers|definecolor|colorlet)(?![A-Za-z])/.test(at)) p.other++;
      p.statements.push({ a: i, b: e, other: true, nodes: [], edges: [], scope: stack.length ? stack[stack.length - 1] : -1 });
      i = Math.max(e, i + 1);
    }
    // an edge joins two nodes that are named here
    const names = new Set(p.nodes.map((q) => q.name).filter(Boolean));
    p.edges = p.edges.filter((e) => names.has(e.from) && names.has(e.to));
    for (const st of p.statements) st.edges = st.edges.filter((e) => p.edges.includes(e));
    p.nodes.forEach((q, k) => { q.i = k; });
    p.edges.forEach((q, k) => { q.i = k; });
    return p;
  }
  // past the ; that ends the statement at i
  function statementEnd(s, i, stop) {
    for (let k = i; k < stop; k++) {
      if (s[k] === ';') return k + 1;
      const e = atomEnd(s, k, stop);
      if (e >= k) k = e; else if (s[k] === '\\') k++;
    }
    return stop;
  }
  function otherEnd(s, i, stop) {
    if (/^\\foreach(?![A-Za-z])/.test(s.slice(i, i + 12))) {
      const m = /\s+in\s*|\s*in\s*(?=[{\\])/.exec(s.slice(i, stop));
      if (!m) return statementEnd(s, i, stop);
      let k = skip(s, i + m.index + m[0].length, stop);
      if (s[k] === '{') k = L.groupEnd(s, k); else { const n = /^\\[A-Za-z]+/.exec(s.slice(k, stop)); if (n) k += n[0].length; }
      if (k < 0) return statementEnd(s, i, stop);
      k = skip(s, k, stop);
      if (s[k] === '{') { const e = L.groupEnd(s, k); return e < 0 ? stop : e; }
      return s[k] === '\\' && /^\\foreach(?![A-Za-z])/.test(s.slice(k, k + 12)) ? otherEnd(s, k, stop) : statementEnd(s, k, stop);
    }
    const b = atomEnd(s, i, stop);
    if (b >= i) return b + 1;
    const m = /^\\([A-Za-z@]+\*?|.)/.exec(s.slice(i, stop));
    if (!m) return statementEnd(s, i, stop);
    let k = i + m[0].length;
    for (;;) {
      const q = spaces(s, k, stop), c = s[q];
      if (c === '{' || c === '[') { const e = L.groupEnd(s, q); if (e < 0) return stop; k = e; continue; }
      const n = /^(\\[A-Za-z@]+|#\d|=)/.exec(s.slice(q, q + 40));
      if (n && /^(def|gdef|edef|let|newcommand|renewcommand|pgfmathsetmacro|setlength|pgfmathtruncatemacro)$/.test(m[1])) { k = q + n[0].length; continue; }
      if (c === ';') return q + 1;
      return k;
    }
  }

  // \node[opts] (name) at (x,y) {label};  in any order, more than one [opts]
  function nodeParts(s, k, stop, inPath) {
    const n = { optAt: k, groups: [], opts: [], name: null, nameRange: null, at: null, label: null };
    for (;;) {
      k = skip(s, k, stop);
      const c = s[k];
      if (c === '<') { const e = s.indexOf('>', k); if (e < 0 || e > stop) return null; k = e + 1; n.overlay = true; if (!n.groups.length) n.optAt = k; continue; }
      if (c === '[') {
        const e = L.groupEnd(s, k);
        if (e < 0 || e > stop) return null;
        n.groups.push([k + 1, e - 1]); n.opts.push(...options(s, k + 1, e - 1)); k = e; continue;
      }
      if (c === '(' && !n.nameRange) {
        const e = parenEnd(s, k, stop);
        if (e < 0) return null;
        n.nameRange = [k + 1, e - 1]; n.name = s.slice(k + 1, e - 1).trim(); k = e; continue;
      }
      const m = /^at\s*(?=\()/.exec(s.slice(k, k + 20));
      if (m && !n.at) {
        const o = k + m[0].length, e = parenEnd(s, o, stop);
        if (e < 0) return null;
        n.at = [o + 1, e - 1]; k = e; continue;
      }
      if (c === '{' && !n.noLabel) { const e = L.groupEnd(s, k); if (e < 0 || e > stop) return null; n.label = [k + 1, e - 1]; k = e; }
      break;
    }
    n.end = k;
    const opt = (key) => n.opts.find((o) => o.key === key && o.val);
    if (!n.name && opt('name')) n.name = s.slice(...opt('name').val).trim();
    if (!n.at && opt('at')) { const [a, b] = opt('at').val; const t = s.slice(a, b), q = /^\{?\s*\(/.exec(t); if (q) { const o = a + q[0].length - 1, e = parenEnd(s, o, b); if (e > 0) n.at = [o + 1, e - 1]; } }
    return n;
  }
  const PLACED = /^(midway|near start|near end|very near start|very near end|at start|at end|pos|sloped)$/;
  function nodeStatement(s, p, st, k) {
    const n = nodeParts(s, k, st.b);
    if (!n || !n.label && st.cmd === 'node') { st.other = true; return; }
    n.st = st; n.kind = st.cmd;
    n.rest = s.slice(n.end, st.b).replace(/;$/, '').trim();
    n.place = (n.at && coordinate(s, ...n.at)) || placed(s, n.opts) || { type: 'none' };
    // shifts in the options, to add to
    n.shift = shifts(s, n.opts);
    p.nodes.push(n);
    if (/^edge(?![A-Za-z])/.test(n.rest) && n.name) walk(s, p, st, n.end, n.name);
  }
  function shifts(s, opts) {
    const out = {};
    for (const o of opts) if (/^[xy]shift$/.test(o.key) && o.val) {
      const m = new RegExp(`^(${NUM})\\s*(cm|mm|pt|em|ex|in|bp|pc)?$`).exec(s.slice(...o.val));
      out[o.key[0]] = m ? { a: o.val[0], b: o.val[0] + m[1].length, v: +m[1], unit: m[2] || 'pt' } : 'other';
    }
    return out;
  }
  function pathStatement(s, p, st, k) {
    k = skip(s, k, st.b);
    if (s[k] === '<') { const e = s.indexOf('>', k); if (e > 0 && e < st.b) k = e + 1; }
    st.optAt = k;
    walk(s, p, st, k, null);
  }
  // The coordinates and the lines between them of a path from k on.
  function walk(s, p, st, k, from) {
    const stop = st.b - 1;
    let cur = from && { name: from }, start = cur, op = null, simple = 0;
    st.tokens = 0;
    while ((k = skip(s, k, stop)) < stop) {
      const rest = s.slice(k, Math.min(stop, k + 24));
      let m;
      if (s[k] === '[') { const e = L.groupEnd(s, k); if (e < 0) break; if (!op && !st.opts) st.opts = [k + 1, e - 1]; k = e; continue; }
      if ((m = /^(\+\+?)?\(/.exec(rest))) {
        const o = k + m[0].length - 1, e = parenEnd(s, o, stop);
        if (e < 0) break;
        const co = coordinate(s, o + 1, e - 1);
        const to = { name: co.type === 'name' ? co.name.split('.')[0].trim() : null, a: o + 1, b: e - 1, co, plus: !!m[1], text: s.slice(o + 1, e - 1) };
        st.tokens++;
        if (op && cur) {
          const e1 = { st, from: op.op === 'edge' ? (start && start.name) : cur.name, to: to.name, fromRange: op.op === 'edge' ? start && start.a !== undefined && [start.a, start.b] : cur.a !== undefined ? [cur.a, cur.b] : null,
            toRange: [to.a, to.b], op: op.op, opAt: op.at, a: op.a, b: e, labels: op.labels, optsRange: op.opts };
          if (e1.from && e1.to) p.edges.push(e1);
          st.lastEdge = e1;
          simple++;
        } else st.lastEdge = null;
        if (!op || op.op !== 'edge') { cur = to; start = to; }
        op = null; k = e; continue;
      }
      if ((m = /^(--|-\||\|-|to(?![A-Za-z])|edge(?![A-Za-z]))/.exec(rest))) {
        op = { op: m[1], a: k, at: k + m[0].length, labels: [], opts: null };
        const q = skip(s, op.at, stop);
        if (s[q] === '[' && /^(to|edge)$/.test(m[1])) {
          const e = L.groupEnd(s, q);
          if (e < 0) break;
          op.opts = [q + 1, e - 1]; op.at = e;
          // the quotes library: edge["label"]
          for (const o of options(s, q + 1, e - 1)) { const t = /^"([^"]*)"/.exec(s.slice(o.a, o.b)); if (t) op.labels.push({ label: [o.a + 1, o.a + 1 + t[1].length], quoted: true }); }
        }
        k = op.at; continue;
      }
      if ((m = /^(node|coordinate)(?![A-Za-z])/.exec(rest))) {
        const n = nodeParts(s, k + m[0].length, stop);
        if (!n || m[1] === 'node' && !n.label) break;
        n.kind = m[1];
        const onLine = n.opts.some((o) => PLACED.test(o.key)) || /^(above|below|left|right|auto)/.test(n.opts.map((o) => o.key).join());
        if (op) op.labels.push(n);
        else if (st.lastEdge && !n.name && onLine) st.lastEdge.labels.push(n);
        else if (n.at || cur && cur.co) {
          // (0,0) node (a) {A}: it stands at the coordinate of the path
          n.st = st; n.inPath = true; n.rest = '';
          n.place = n.at ? coordinate(s, ...n.at) : placed(s, n.opts) || (cur.plus ? { type: 'other' } : cur.co);
          n.shift = shifts(s, n.opts);
          if (n.place.type === 'name' && !n.at) n.place = { type: 'other' };
          p.nodes.push(n);
        }
        k = n.end; st.tokens++; continue;
      }
      if ((m = /^cycle(?![A-Za-z])/.exec(rest))) { op = null; st.tokens++; st.closed = true; k += 5; continue; }
      // a circle, a curve, a plot: the rest is not lines between nodes
      st.odd = true;
      if (/^\.\./.test(rest)) { op = null; cur = null; }
      const e = atomEnd(s, k, stop);
      if (e >= k) { k = e + 1; continue; }
      m = /^([A-Za-z]+|\\[A-Za-z]+|\\?[^])/.exec(rest);
      if (/^(circle|ellipse|arc|grid|rectangle|sin|cos|parabola|plot|svg)$/.test(m[1])) {
        op = null; st.lastEdge = null;
        k += m[0].length;
        const q = skip(s, k, stop);
        if (s[q] === '(' && /^(circle|ellipse|arc)$/.test(m[1])) { const g = parenEnd(s, q, stop); if (g > 0) k = g; }
        continue;
      }
      k += m[0].length;
    }
    st.count = simple;
  }

  // ---- edits of a picture

  const T = {};
  const PT = { cm: 28.45274, mm: 2.845274, pt: 1, em: 10, ex: 4.3, in: 72.27, bp: 1.00375, pc: 12 };
  T.PT = PT;
  const decimals = (t) => { const m = /\.(\d*)$/.exec(t); return m ? m[1].length : 0; };
  // The step coordinates move by: that of the numbers the author wrote.
  function stepOf(src, p, unit) {
    if (unit === 'mm' || unit === 'pt' || unit === 'bp') return 1;
    if (unit === 'in') return 0.1;
    let d = 0;
    for (const n of p.nodes) for (const v of n.place.type === 'at' ? [n.place.x, n.place.y] : n.place.type === 'rel' ? n.place.dist || [] : [])
      if ((v.unit || 'cm') === (unit || 'cm')) d = Math.max(d, decimals(src.slice(v.a, v.b)));
    return d === 0 ? 0.5 : d === 1 ? 0.1 : 0.05;
  }
  T.step = stepOf;
  // A number as the author writes them: 1.50 or 1.5, 0.5 or .5
  function number(v, old, src, p, step) {
    const d = Math.max(decimals(old), decimals(String(step)));
    let t = v.toFixed(d);
    if (!(decimals(old) && /0$/.test(old))) t = t.includes('.') ? t.replace(/\.?0+$/, '') : t;
    if (/^-?0*$/.test(t.replace('.', ''))) t = decimals(old) && /0$/.test(old) ? (0).toFixed(d) : '0';
    if (/(^|[(,\s=-])\.\d/.test(src.slice(p.start, p.end)) && !/(^|[(,\s=-])0\.\d/.test(src.slice(p.start, p.end))) t = t.replace(/^(-?)0\./, '$1.');
    return t;
  }
  T.number = number;
  const snapTo = (v, step) => Math.round(v / step) * step;

  // How a node can be moved, in words; null when it can.
  T.stuck = (n) => {
    const t = n.place.type;
    if (n.rest && /^child/.test(n.rest)) return null;
    if (t === 'name') return `It stands at ${n.place.name}: move that, or edit its place in the source`;
    if (t === 'other') return 'Its place is computed: edit it in the source';
    if (t === 'rel' && !n.place.old && n.place.dist === null) return 'Its distance is computed: edit it in the source';
    if (n.shift.x === 'other' || n.shift.y === 'other') return 'Its shift is computed: edit it in the source';
    return null;
  };
  // Move node n.  d: { u, v } along the axes of its coordinates, { cx, cy } in
  // cm of the picture's scale, { px, py } in pt on the page.  free: no steps.
  T.move = (src, p, n, d, free = false) => {
    if (T.stuck(n)) return no(T.stuck(n));
    const pl = n.place, edits = [];
    const put = (r, v, step) => {
      const old = src.slice(r.a, r.b), fine = free ? 0.01 : step;
      if (Math.abs(v - r.v) < fine / 2) return;
      const to = number(free ? v : snapTo(v, step), old, src, p, free ? 0.01 : step);
      if (to !== old) edits.push([r.a, r.b, to]);
    };
    if (pl.type === 'at') {
      for (const [r, plain, cm] of [[pl.x, d.u, d.cx], [pl.y, d.v, d.cy]])
        put(r, r.v + (r.unit ? cm * PT.cm / PT[r.unit] : plain), stepOf(src, p, r.unit));
    } else if (pl.type === 'polar') {
      const a = pl.angle.v * Math.PI / 180, unit = pl.r.unit;
      const x = pl.r.v * Math.cos(a) + (unit ? d.cx * PT.cm / PT[unit] : d.u), y = pl.r.v * Math.sin(a) + (unit ? d.cy * PT.cm / PT[unit] : d.v);
      put(pl.r, Math.hypot(x, y), stepOf(src, p, unit));
      let to = Math.atan2(y, x) * 180 / Math.PI;
      while (to - pl.angle.v > 180) to -= 360;
      while (to - pl.angle.v < -180) to += 360;
      put(pl.angle, to, free ? 1 : 5);
    } else if (pl.type === 'rel') return moveRelative(src, p, n, d, free);
    else {            // none yet: it stood at the origin
      const f = (v) => number(free ? v : snapTo(v, stepOf(src, p, '')), '0', src, p, free ? 0.01 : stepOf(src, p, ''));
      const [x, y] = [f(d.u), f(d.v)];
      if (x === '0' && y === '0') return src;
      const at = n.nameRange ? n.nameRange[1] + 1 : n.groups.length ? n.groups[n.groups.length - 1][1] + 1 : n.optAt;
      return cut(src, at, at, ` at (${x},${y})`);
    }
    let out = src;
    for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = cut(out, a, b, t);
    return out;
  };
  // right=2cm of a: along its side the distance changes, across it a shift does
  function moveRelative(src, p, n, d, free) {
    const pl = n.place, side = pl.side, out = [];
    const units = pl.dist && pl.dist.length ? pl.dist[0].unit : '';
    const unit = units || (/\d\s*mm\b/.test(src.slice(p.start, p.end)) && !/\d\s*cm\b/.test(src.slice(p.start, p.end)) ? 'mm' : 'cm');
    const step = unit === 'cm' || unit === 'em' ? 0.1 : unit === 'ex' ? 0.5 : unit === 'in' ? 0.05 : 1;
    const fine = free ? step / 10 : step;
    const f = (v, old) => number(snapTo(v, fine), old, src, p, fine);
    const vert = /above/.test(side) ? 1 : /below/.test(side) ? -1 : 0, horiz = /right/.test(side) ? 1 : /left/.test(side) ? -1 : 0;
    const both = vert && horiz, given = !pl.old && pl.dist;
    let shift = { x: 0, y: 0 };
    const nd = nodeDistance(src, p);
    const along = { x: horiz ? horiz * d.px : 0, y: vert ? vert * d.py : 0 };
    if (given && given.length) {
      const place = (r, by) => {
        const to = f(r.v + by / PT[r.unit || 'cm'], src.slice(r.a, r.b));
        if (Math.abs(by / PT[r.unit || 'cm']) >= fine / 2 && to !== src.slice(r.a, r.b)) out.push([r.a, r.b, to]);
      };
      if (both && given.length === 2) { place(given[0], along.y); place(given[1], along.x); }
      else if (both) {
        const [y, x] = [f(given[0].v + along.y / PT[given[0].unit || 'cm'], '0'), f(given[0].v + along.x / PT[given[0].unit || 'cm'], '0')], u = given[0].unit;
        const end = given[0].b + src.slice(given[0].b).match(/^\s*[a-z]*/)[0].replace(/\s*(of|and)$/, '').length;
        if (x !== y) out.push([given[0].a, end, `${y}${u} and ${x}${u}`]); else place(given[0], along.y);
      } else place(given[0], horiz ? along.x : along.y);
    } else if (given) {                 // right=of a: the distance is that of the picture
      const w = (by) => f(nd.v + by / PT[unit], '0') + unit;
      const nv = nd.unit === unit ? nd.v : nd.v * PT[nd.unit] / PT[unit];
      nd.v = nv;
      const a = Math.abs(along.y) / PT[unit] >= fine / 2, b = Math.abs(along.x) / PT[unit] >= fine / 2;
      if (both && (a || b)) out.push([pl.ofAt, pl.ofAt, `${w(along.y)} and ${w(along.x)} `]);
      else if (a || b) out.push([pl.ofAt, pl.ofAt, w(horiz ? along.x : along.y) + ' ']);
    } else shift = { x: d.px, y: d.py };     // right of=a
    if (!pl.old && !both) { if (horiz) shift.y = d.py; else shift.x = d.px; }
    for (const ax of ['x', 'y']) {
      const by = shift[ax];
      const had = n.shift[ax];
      if (had) {
        const to = f(had.v + by / PT[had.unit], src.slice(had.a, had.b));
        const q = had.unit === 'pt' || had.unit === 'mm' ? 1 : fine;
        if (Math.abs(by / PT[had.unit]) >= q / 2) out.push([had.a, had.b, number(snapTo(had.v + by / PT[had.unit], free ? q / 10 : q), src.slice(had.a, had.b), src, p, free ? q / 10 : q)]);
      } else if (Math.abs(by / PT[unit]) >= fine / 2) out.push([pl.opt.b, pl.opt.b, `${/, /.test(src.slice(...n.groups[0])) || n.opts.length < 2 ? ', ' : ','}${ax}shift=${f(by / PT[unit], '0')}${unit}`]);
    }
    let s = src;
    out.map((e, i) => [...e, i]).sort((a, b) => b[0] - a[0] || b[3] - a[3]).forEach(([a, b, t]) => { s = cut(s, a, b, t); });
    return s;
  }
  function nodeDistance(src, p) {
    for (const t of [p.opts ? src.slice(...p.opts) : '']) {
      const m = new RegExp(`node distance\\s*=\\s*\\{?\\s*(${NUM})\\s*(cm|mm|pt|em|ex|in|bp|pc)?`).exec(t);
      if (m) return { v: +m[1], unit: m[2] || 'cm' };
    }
    return { v: 1, unit: 'cm' };
  }

  T.setLabel = (src, n, text) => (n.label ? cut(src, n.label[0], n.label[1], text) : no('It has no label'));
  // The label of an edge: the text of the one it has, or a new one.
  T.setEdgeLabel = (src, e, text) => {
    const l = e.labels.find((x) => x.label);
    if (l) {
      if (l.quoted && /["]/.test(text)) return no('A label in quotes cannot hold a quote');
      return cut(src, l.label[0], l.label[1], text);
    }
    return text ? cut(src, e.opAt, e.opAt, ` node[${e.op === '--' ? 'midway,above' : 'above'}] {${text}}`) : src;
  };

  const lineIndent = (src, at) => { const ls = src.lastIndexOf('\n', at - 1) + 1; return src.slice(ls, at).trim() ? null : src.slice(ls, at); };
  // a new statement on a line of its own after statement st (or at the end)
  function addStatement(src, p, st, text) {
    if (!st) {
      const a = src.lastIndexOf('\n', p.bodyEnd - 1) + 1, ind = /^[ \t]*/.exec(src.slice(src.lastIndexOf('\n', p.start - 1) + 1))[0] + '  ';
      return a > p.bodyStart && !src.slice(a, p.bodyEnd).trim() ? { src: cut(src, a, a, ind + text + '\n'), at: a + ind.length } : { src: cut(src, p.bodyEnd, p.bodyEnd, '\n' + ind + text + '\n'), at: p.bodyEnd + 1 + ind.length };
    }
    let ind = lineIndent(src, st.a);
    if (ind === null) ind = /^[ \t]*/.exec(src.slice(src.lastIndexOf('\n', st.a - 1) + 1))[0] + (src.lastIndexOf('\n', st.a - 1) < p.start ? '  ' : '');
    // a comment behind the statement stays with it
    const tail = /^[ \t]*(%[^\n]*)?(?=\n|$)/.exec(src.slice(st.b)), at = st.b + (tail ? tail[0].length : 0);
    return { src: cut(src, at, at, '\n' + ind + text + (tail ? '' : '\n' + ind)), at: at + 1 + ind.length };
  }
  // The next name in the author's series: a, b -> c; n1, n2 -> n3
  T.freeName = (p, like) => {
    const names = new Set(p.nodes.map((n) => n.name).filter(Boolean));
    let m = like && /^(.*?)(\d+)$/.exec(like);
    if (m) for (let k = +m[2] + 1; ; k++) if (!names.has(m[1] + k)) return m[1] + k;
    if (like && /^[A-Za-z]$/.test(like)) {
      const last = like === like.toUpperCase() ? 'Z' : 'z';
      for (let c = like.charCodeAt(0) + 1; c <= last.charCodeAt(0); c++) if (!names.has(String.fromCharCode(c))) return String.fromCharCode(c);
    }
    m = like && /^[A-Za-z][\w -]*$/.test(like) ? like.replace(/\s+/g, '') : 'n';
    for (let k = m === 'n' ? 1 : 2; ; k++) if (!names.has(m + k)) return m + k;
  };
  // A new node that looks like node `like` (or the last one), d away from it.
  T.addNode = (src, p, like, d, label) => {
    like = like || [...p.nodes].reverse().find((n) => !n.inPath && n.kind === 'node') || null;
    const name = T.freeName(p, like && like.name);
    if (!like || like.inPath || like.kind !== 'node') {
      const f = (v) => number(snapTo(v, 0.5), '0', src, p, 0.5);
      const box = like && like.groups.length ? src.slice(like.groups[0][0], like.groups[0][1]) : 'draw';
      const base = like && like.place.type === 'at' ? [like.place.x.v, like.place.y.v] : [0, 0];
      const r = addStatement(src, p, like && like.st, `\\node[${box}] (${name}) at (${f(base[0] + (d ? d.u : 2))},${f(base[1] + (d ? d.v : 0))}) {${label}};`);
      return { ...r, name };
    }
    // the author's own statement, with another name, place and label
    const st = like.st, a = st.a, text = src.slice(a, like.end) + ';', edits = [];
    // after the last node beside it, not between two of them
    const after = p.statements.filter((q) => q.scope === st.scope && q.b >= st.b && q.cmd === 'node').pop() || st;
    if (like.nameRange) edits.push([...like.nameRange, name]);
    else { const at = like.groups.length ? like.groups[like.groups.length - 1][1] + 1 : like.optAt; edits.push([at, at, ` (${name})`]); }
    edits.push([...like.label, label]);
    for (const o of like.opts) if (/^(name|alias|label|pin)$/.test(o.key)) { let e = o.b; while (/[\s]/.test(src[e])) e++; edits.push(src[e] === ',' ? [o.a, e + 1, ''] : [o.a, o.b, '']); }
    const pl = like.place;
    let move = d;
    if (pl.type === 'rel' && like.name) {        // placed from the node it is like
      const side = Math.abs(d.px) >= Math.abs(d.py) ? (d.px >= 0 ? 'right' : 'left') : d.py >= 0 ? 'above' : 'below';
      const dist = pl.dist && pl.dist.length ? src.slice(pl.dist[0].a, pl.ofAt).trim().split(/\s+and\s+/)[0] + ' ' : '';
      edits.push([pl.opt.a, pl.opt.b, pl.old ? `${side} of=${like.name}` : `${side}=${dist}of ${like.name}`]);
      for (const o of like.opts) if (/^[xy]shift$/.test(o.key)) { let s0 = o.a; while (/[\s]/.test(src[s0 - 1])) s0--; edits.push([src[s0 - 1] === ',' ? s0 - 1 : o.a, o.b, '']); }
      move = null;
    } else if (pl.type === 'name' || pl.type === 'other') {
      if (!like.at) return no('Its place is computed: add the node in the source');
      const f = (v) => number(snapTo(v, 0.5), '0', src, p, 0.5);
      edits.push([like.at[0], like.at[1], `$(${like.name || pl.name || ''})+(${f(d.u)},${f(d.v)})$`]);
      move = null;
      if (!like.name && !pl.name) return no('Its place is computed: add the node in the source');
    }
    let t = text;
    edits.map((e, i) => [...e, i]).sort((x, y) => y[0] - x[0] || y[3] - x[3]).forEach(([x, y, by]) => { t = cut(t, x - a, y - a, by); });
    const r = addStatement(src, p, after, t);
    if (move) {
      const q = pictures(r.src).find((x) => x.start === p.start), n = q && q.nodes.find((x) => x.st.a === r.at);
      const moved = n && T.move(r.src, q, n, move);
      if (moved) r.src = moved;
    }
    return { ...r, name };
  };
  // Give node n a name, when it has none: { src, name }
  T.named = (src, p, n) => {
    if (n.name) return { src, name: n.name };
    const like = [...p.nodes].reverse().find((x) => x.name && /^([A-Za-z]|.*\d)$/.test(x.name));
    const name = T.freeName(p, like && like.name);
    const at = n.groups.length ? n.groups[n.groups.length - 1][1] + 1 : n.optAt;
    return { src: cut(src, at, at, ` (${name})`), name };
  };
  // A line from node a to node b, drawn as the others are.
  T.connect = (src, p, a, b) => {
    const [first, second] = a.i > b.i ? [a, b] : [b, a];     // the later one first, so that places stay
    const r1 = T.named(src, p, first);
    let s = r1.src, q = pictures(s).find((x) => x.start === p.start);
    const r2 = T.named(s, q, q.nodes[second.i]);
    s = r2.src; q = pictures(s).find((x) => x.start === p.start);
    const [na, nb] = first === a ? [r1.name, r2.name] : [r2.name, r1.name];
    const like = [...q.edges].reverse().find((e) => e.op !== '-|' && e.op !== '|-') || q.edges[q.edges.length - 1];
    let text = `\\draw[->] (${na}) -- (${nb});`;
    if (like) {
      const head = src.slice(p.start, p.end) && s.slice(like.st.a, like.st.a + 1 + like.st.cmd.length), o = like.st.opts ? `[${s.slice(...like.st.opts)}]` : '';
      const own = like.optsRange ? options(s, ...like.optsRange).filter((x) => !/^"/.test(s.slice(x.a, x.b)) && !/^(bend|in|out|loop|looseness|swap)/.test(x.key)).map((x) => s.slice(x.a, x.b)).join(', ') : '';
      const op = like.op === '-|' || like.op === '|-' ? '--' : like.op;
      text = `${head}${o} (${na}) ${op}${own ? `[${own}]` : ''} (${nb});`;
    }
    const last = [...q.statements].reverse().find((st) => st.edges.length) || q.statements[q.statements.length - 1];
    // not before a node it needs
    const need = Math.max(q.nodes[a.i].st.b, q.nodes[b.i].st.b);
    const after = last && last.b >= need ? last : q.statements.find((st) => st.b === need) || last;
    const outer = after && after.scope >= 0 ? null : after;
    return addStatement(s, q, outer, text).src;
  };
  // the line st stands on, when it is alone there
  function dropStatement(src, st) {
    const ls = src.lastIndexOf('\n', st.a - 1) + 1, tail = /^[ \t]*\n/.exec(src.slice(st.b));
    return tail && !src.slice(ls, st.a).trim() ? cut(src, ls, st.b + tail[0].length, '') : cut(src, st.a, st.b, '');
  }
  const alone = (e) => e.st.count === 1 && !e.st.odd && !e.st.closed && !e.st.nodes.length;
  T.removeEdge = (src, p, e) => {
    if (alone(e)) return dropStatement(src, e.st);
    if (e.op === 'edge') { let a = e.a; while (/[ \t]/.test(src[a - 1])) a--; return cut(src, a, e.b, ''); }
    return no('This line is part of a longer path: edit it in the source');
  };
  T.turnEdge = (src, p, e) => {
    if (!e.fromRange || !alone(e)) return no('This line is part of a longer path: turn it in the source');
    const [a, b] = [src.slice(...e.fromRange), src.slice(...e.toRange)];
    return cut(cut(src, ...e.toRange, a), ...e.fromRange, b);
  };
  // Delete a node and the lines to it; not one that something else needs.
  T.removeNode = (src, p, n) => {
    if (n.inPath) return no('This node is part of a path: delete it in the source');
    let out = src;
    const drop = new Set([n.st]), parts = [];
    if (n.name) {
      for (const e of p.edges) if (e.from === n.name || e.to === n.name) {
        if (alone(e)) drop.add(e.st);
        else if (e.op === 'edge' && e.to === n.name) parts.push(e);
        else return no('A longer path runs through this node: delete it in the source');
      }
      // is it named anywhere else (right=of a, a loop, a fit)?
      let rest = src.slice(p.start, p.end).split('');
      const blank = (a, b) => { for (let i = a; i < b; i++) rest[i - p.start] = ' '; };
      for (const st of drop) blank(st.a, st.b);
      for (const e of parts) blank(e.a, e.b);
      const esc = n.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\(\\s*${esc}\\s*(\\.[^()]*)?\\)|\\bof\\s*=?\\s*${esc}(?![\\w])`).test(rest.join('').replace(/%[^\n]*/g, ''))) return no(`Something else in the picture is placed by “${n.name}”: delete it in the source`);
    }
    const cuts = [...[...drop].map((st) => ({ a: st.a, st })), ...parts.map((e) => ({ a: e.a, e }))].sort((x, y) => y.a - x.a);
    for (const c of cuts) {
      if (c.st) out = dropStatement(out, c.st);
      else { let a = c.e.a; while (/[ \t]/.test(out[a - 1])) a--; out = cut(out, a, c.e.b, ''); }
    }
    return out;
  };

  // The picture with marks that make LaTeX tell where its nodes are, on the
  // same lines as in the source.
  T.probed = (src, p) => {
    if (p.env !== 'tikzpicture') return src.slice(p.start, p.end);
    const add = [];
    for (const n of p.nodes) add.push([n.optAt, `[alias=peN${n.i}]`]);
    for (const e of p.edges) add.push([e.opAt, ` coordinate[midway](peE${e.i}) `]);
    const basis = (k) => `\\begin{pgfinterruptboundingbox}\\path (0,0) coordinate(peB${k}o) (1,0) coordinate(peB${k}x) (0,1) coordinate(peB${k}y) (1cm,0) coordinate(peB${k}c) (0,1cm) coordinate(peB${k}d);\\end{pgfinterruptboundingbox}`;
    p.scopes.forEach((s, k) => { if (s.end >= 0) add.push([s.end, basis(k)]); });
    const tell = [];
    for (const n of p.nodes) for (const a of ['center', 'north', 'south', 'east', 'west']) tell.push(`\\peat{peN${n.i}}{${a}}`);
    for (const e of p.edges) tell.push(`\\peat{peE${e.i}}{center}`);
    for (const k of ['T', ...p.scopes.keys()]) for (const x of 'oxycd') tell.push(`\\peat{peB${k}${x}}{center}`);
    add.push([p.bodyEnd, `${basis('T')}\\petell{${tell.join('')}}`]);
    let out = src.slice(p.start, p.end);
    add.map((x, i) => [...x, i]).sort((x, y) => y[0] - x[0] || y[2] - x[2]).forEach(([at, t]) => { out = cut(out, at - p.start, at - p.start, t); });
    return out;
  };
  // What stands before `at` in a figure and changes how it is drawn:
  // definitions, styles, the size of the text.
  api.settings = (src, at) => {
    const out = [];
    const re = /\\(tikzset|pgfplotsset|usetikzlibrary|tikzstyle|definecolor|colorlet|newcommand|renewcommand|providecommand|def|setlength|pgfmathsetmacro|small|footnotesize|scriptsize|tiny|normalsize|large|Large|sffamily|setlist|pgfdeclarelayer|pgfsetlayers)(?![A-Za-z])\*?/g;
    for (let m; (m = re.exec(src)) && m.index < at;) {
      if (L.inComment(src, m.index)) continue;
      let k = m.index + m[0].length;
      if (/^(small|footnotesize|scriptsize|tiny|normalsize|large|Large|sffamily)$/.test(m[1])) { out.push(m[0]); continue; }
      for (;;) {
        const q = spaces(src, k, at), c = src[q];
        if (c === '{' || c === '[') { const e = L.groupEnd(src, q); if (e < 0 || e > at) break; k = e; continue; }
        const n = /^(\\[A-Za-z@]+|#\d|=)/.exec(src.slice(q, q + 40));
        if (!n || src[k - 1] === '}' && c !== '=' && m[1] !== 'def') break;
        k = q + n[0].length;
      }
      out.push(src.slice(m.index, k).replace(/^\\newcommand/, '\\providecommand').replace(/%[^\n]*\n/g, ''));
      re.lastIndex = k;
    }
    return out.join('');
  };

  Object.assign(api, { protocols, pictures, message, options, P, T, PIC_ENVS });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Diagrams = api;
})(typeof window !== 'undefined' ? window : globalThis);
