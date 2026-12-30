// Two sets of changes to one text, put together word by word.  No page here:
// mergeview.js draws it, and tests/features/mergeview.js runs it in Node.
//
//   MERGE.parts(base, mine, theirs)   the merged text in pieces, in order:
//       { same }                      text neither side changed
//       { by, was, now }              changed by 'mine', 'theirs' or 'both' (alike)
//       { by: 'clash', was, mine, theirs }   both changed the same words
//     (spacing: true when only spaces or line breaks differ)
//   MERGE.text(parts, picks)          the text; picks[i] says 'mine', 'theirs' or
//                                     'both' for the clash parts[i]; null when one is missing
//
// A side is never read more finely than the other needs: a formula, a citation
// or an \emph{...} is one word.
'use strict';
const MERGE = (() => {
  const node = typeof module !== 'undefined';
  const doc = node ? require('../latex.js') : LatexDoc;
  const struct = () => (node ? require('./repair-scan.js') : STRUCT);     // (the page loads it after this file)
  const LINES = (s) => s.match(/[^\n]*\n|[^\n]+$/g) || [];
  const WORDS = /\\[^A-Za-z]|[\p{L}\p{N}]+|\n|[^\S\n]+|[^]/gu;
  function units(s) {
    const out = [];
    for (const t of doc.tokenize(s)) {
      const src = doc.serializeTokens([t]);
      if (t.t === 'text' || t.t === 'nl') out.push(...(src.match(WORDS) || [])); else out.push(src);
    }
    return out.join('') === s ? out : s.match(WORDS) || [];
  }
  const wordy = (s) => /[\p{L}\p{N}\\$]/u.test(s);
  const flat = (s) => s.replace(/[ \t]*\n[ \t]*\n\s*/g, '\u2029').replace(/[ \t\n]+/g, ' ');
  const spacing = (a, b) => flat(a) === flat(b);

  // The changes of one side: [{ a, a2, now }], places in the base.  Changes
  // with only a short word or a sign between them are one, so that a rewritten
  // sentence is not cut into pieces around its "the" and "of".
  function hunks(base, side) {
    const out = [];
    for (const l of struct().changes(base, side, LINES)) {
      const was = base.slice(l.a, l.a2), now = side.slice(l.b, l.b2);
      const fine = was && now ? struct().changes(was, now, units) : [{ a: 0, a2: was.length, b: 0, b2: now.length }];
      for (let k = 1; k < fine.length;) {
        const p = fine[k - 1], q = fine[k], gap = was.slice(p.a2, q.a), n = gap.length;
        const small = !wordy(gap) && !gap.includes('\n') ||
          !gap.includes('\n') && n <= Math.max(p.a2 - p.a, p.b2 - p.b) && n <= Math.max(q.a2 - q.a, q.b2 - q.b);
        if (small) { fine.splice(k - 1, 2, { a: p.a, a2: q.a2, b: p.b, b2: q.b2 }); k = Math.max(1, k - 1); } else k++;
      }
      // the same space at both ends of the old and the new words is no part of it
      for (const f of fine) {
        while (f.a2 > f.a && f.b2 > f.b && was[f.a2 - 1] === now[f.b2 - 1] && /\s/.test(was[f.a2 - 1])) { f.a2--; f.b2--; }
        while (f.a2 > f.a && f.b2 > f.b && was[f.a] === now[f.b] && /\s/.test(was[f.a])) { f.a++; f.b++; }
      }
      for (const f of fine) out.push({ a: l.a + f.a, a2: l.a + f.a2, now: now.slice(f.b, f.b2) });
    }
    return out;
  }

  // the marks that must come in pairs, as far as one change opens or closes them
  const marks = (s) => { const r = struct().scan(s); return r.lone.map((k) => k.t).join(' '); };
  const halves = (base, h) => marks(base.slice(h.a, h.a2)) !== marks(h.now);

  function parts(base, mine, theirs) {
    const at = (h) => h.a === h.a2 && (!h.a || base[h.a - 1] === '\n') && /\n$/.test(h.now);   // whole lines put in
    const all = [...hunks(base, mine).map((h) => ({ ...h, side: 'mine' })), ...hunks(base, theirs).map((h) => ({ ...h, side: 'theirs' }))]
      .sort((x, y) => x.a - y.a || x.a2 - y.a2);
    // changes of both sides that overlap, or that nothing but a space keeps apart, are one place
    const meet = (g, h) => {
      if (h.a < g.a2) return true;
      const last = g.hunks[g.hunks.length - 1];
      if (h.a === g.a2 && (at(h) !== at(last))) return false;
      return /^[ \t~]*$/.test(base.slice(g.a2, h.a));
    };
    let groups = [];
    const join = (g, h) => { g.a2 = Math.max(g.a2, h.a2); g.hunks.push(...(h.hunks || [h])); };
    for (const h of all) {
      const g = groups[groups.length - 1];
      if (g && meet(g, h)) join(g, h); else groups.push({ a: h.a, a2: h.a2, hunks: [h] });
    }
    // Both changed one line, and a change there opens or closes a group: the
    // line is one place, since half of such a change breaks the paper.
    const start = (g) => (g.a ? base.lastIndexOf('\n', g.a - 1) + 1 : 0);
    const end = (g) => (g.a2 > g.a && base[g.a2 - 1] === '\n' ? g.a2 : (base.indexOf('\n', g.a2) + 1 || base.length + 1));
    const lines = [];
    for (const g of groups) {
      const run = lines[lines.length - 1];
      if (run && start(g) < end(run[run.length - 1])) run.push(g); else lines.push([g]);
    }
    groups = lines.flatMap((run) => {
      const mixed = run.length > 1 && new Set(run.flatMap((g) => g.hunks.map((h) => h.side))).size > 1;
      if (!mixed || !run.some((g) => g.hunks.some((h) => halves(base, h)))) return run;
      for (const g of run.slice(1)) join(run[0], g);
      return [run[0]];
    });
    const out = [];
    let pos = 0;
    for (const g of groups) {
      const was = base.slice(g.a, g.a2);
      const side = (s) => {
        let text = '', p = g.a;
        for (const h of g.hunks.filter((x) => x.side === s)) { text += base.slice(p, h.a) + h.now; p = h.a2; }
        return text + base.slice(p, g.a2);
      };
      const has = (s) => g.hunks.some((h) => h.side === s), m = side('mine'), t = side('theirs');
      if (g.a > pos) out.push({ same: base.slice(pos, g.a) });
      pos = g.a2;
      const one = (by, now) => out.push({ by, was, now, ...(spacing(was, now) ? { spacing: true } : {}) });
      if (!has('theirs')) one('mine', m);
      else if (!has('mine')) one('theirs', t);
      else if (m === t) one('both', m);
      else if (spacing(was, m) || spacing(m, t)) one('theirs', t);   // only the line breaks are in question
      else if (spacing(was, t)) one('mine', m);
      else out.push({ by: 'clash', was, mine: m, theirs: t });
    }
    if (pos < base.length) out.push({ same: base.slice(pos) });
    return out;
  }

  function both(p) {
    const [a, b] = [p.mine, p.theirs];
    if (!a || !b || /\s$/.test(a) || /^\s/.test(b)) return a + b;
    return a + (/\n/.test(a + b) ? '\n' : ' ') + b;
  }
  const now = (p, pick) => ('same' in p ? p.same : p.by !== 'clash' ? p.now : pick === 'both' ? both(p) : pick ? p[pick] : null);
  function text(list, picks = {}) {
    const out = list.map((p, i) => now(p, picks[i]));
    return out.includes(null) ? null : out.join('');
  }
  // what the merged text has open or closed that each of the two versions had whole
  function broken(mine, theirs, merged) {
    const a = struct().broken(mine, merged).map((k) => k.t), b = struct().broken(theirs, merged).map((k) => k.t);
    return a.filter((t) => b.includes(t));
  }

  // The parts of a merge, each clash made as wide as the
  // sentence it is in: what the author chooses is what the card shows.  A full
  // stop inside a displayed formula ends no sentence, and no formula is cut in two.
  const MATHS = 'equation|align|gather|multline|alignat|flalign|eqnarray|displaymath|math|split|cases|array|p?matrix|bmatrix';
  const EDGE = new RegExp(`\\n[ \\t]*\\n\\s*|\\\\end\\{(?:${MATHS})\\*?\\}\\s+(?=[A-Z])|[.!?]['\u2019\u201d)}]*\\s+(?=[A-Z\\\\$\u0060(\u201c])|\\\\(?:begin|end)\\{(?!(?:${MATHS})\\*?\\})[^}]*\\}(?:\\[[^\\]]*\\])?\\s*|\\\\label\\{[^}]*\\}\\s*|\\\\item\\b\\s*|\\\\(?:sub)*section\\*?\\{(?:[^{}\\n]*\\}(?:\\\\label\\{[^}]*\\})?\\s*)?`, 'g');
  const DISPLAY = new RegExp(`\\\\begin\\{((?:${MATHS})\\*?)\\}(?:(?!\\n[ \\t]*\\n)[^])*?\\\\end\\{\\1\\}|(?<!\\\\)\\\\\\[(?:(?!\\n[ \\t]*\\n)[^])*?\\\\\\]|(?<![\\\\$])\\$\\$(?:(?!\\n[ \\t]*\\n)[^])*?\\$\\$`, 'g');
  // (`from`: where s starts in the base; cut(x) is true where a formula would be cut)
  const lastEdge = (s, from, cut) => { let at = -1; for (const m of s.matchAll(EDGE)) if (!cut(from + m.index + m[0].length)) at = m.index + m[0].length; return at; };
  // (the full stop, or the formula at its end, belongs to the sentence; the space after it and a blank line do not)
  const CLOSES = new RegExp(`^(?:[.!?]|\\\\end\\{(?:${MATHS})\\*?\\})`);
  const firstEdge = (s, from, cut) => { for (const m of s.matchAll(EDGE)) { const k = m.index + (CLOSES.test(m[0]) ? m[0].trimEnd().length : 0); if (!cut(from + k)) return k; } return -1; };
  const side = (p, who) => ('same' in p ? p.same : p.by === 'clash' ? p[who] : who === 'was' ? p.was : p.by === 'both' || p.by === who ? p.now : p.was);
  const LONG = 1200;
  function sentences(parts) {
    const rest = parts.map((p) => ({ ...p })), out = [];
    const join = (a, b) => ({ by: 'clash', was: side(a, 'was') + side(b, 'was'), mine: side(a, 'mine') + side(b, 'mine'), theirs: side(a, 'theirs') + side(b, 'theirs') });
    const forms = [...parts.map((p) => side(p, 'was')).join('').matchAll(DISPLAY)].map((m) => [m.index, m.index + m[0].length]);
    const within = (x) => forms.find(([a, b]) => a < x && x < b), cut = (x) => !!within(x);
    let at = 0;                // where the next of `rest` starts in the base
    const edged = (p) => ['was', 'mine', 'theirs'].some((w) => /\n[ \t]*\n/.test(side(p, w)));
    while (rest.length) {
      let c = rest.shift();
      let from = at;
      at += side(c, 'was').length;
      if (c.by !== 'clash') { out.push(c); continue; }
      const size = () => c.was.length + c.mine.length + c.theirs.length;
      const starts = ['mine', 'theirs'].every((w) => !c[w] || /^\s*\n[ \t]*\n/.test(c[w])), ends = ['mine', 'theirs'].every((w) => !c[w] || /\n[ \t]*\n\s*$/.test(c[w]));
      while (out.length) {
        const p = out[out.length - 1], form = within(from), room = !starts && size() < LONG;
        if (!room && !form) break;
        const n = side(p, 'was').length;
        if ('same' in p) {
          // (both may begin with the first word of a sentence: the edge is then the end of what is the same)
          const first = ['mine', 'theirs'].every((w) => /^[A-Z\\$`(\u201c]/.test(c[w])) ? c.mine[0] : '';
          let k = room ? lastEdge(p.same + first, from - n, cut) : -1;
          if (k < 0 && (!room || p.same.length > LONG)) { if (!form) break; k = form[0] - from + n; }
          if (k >= 0) { if (k < n) { c = join({ same: p.same.slice(k) }, c); p.same = p.same.slice(0, k); from -= n - k; if (!p.same) out.pop(); } break; }
        } else if (!form && (p.by === 'clash' ? edged(p) : edged(p) || lastEdge(side(p, p.by === 'theirs' ? 'theirs' : 'mine'), 0, () => false) >= 0)) break;
        c = join(out.pop(), c);
        from -= n;
      }
      // a full stop that both have at the end closes the sentence
      while (rest.length) {
        const p = rest[0], form = within(at), room = !ends && size() < LONG;
        if (!room && !form) break;
        const n = side(p, 'was').length;
        if ('same' in p) {
          const lead = ['mine', 'theirs'].every((w) => /[.!?]$/.test(c[w])) && /^\s+[A-Z\\$]/.test(p.same) && !form;
          let k = !room ? -1 : lead ? 0 : firstEdge(p.same, at, cut);
          if (k < 0 && (!room || p.same.length > LONG)) { if (!form) break; k = form[1] - at; }
          if (k >= 0 && k <= n) { if (k > 0) { c = join(c, { same: p.same.slice(0, k) }); p.same = p.same.slice(k); at += k; if (!p.same) rest.shift(); } break; }
        } else if (!form && edged(p)) break;
        c = join(c, rest.shift());
        at += n;
      }
      out.push(c);
    }
    return out;
  }
  return { parts, text, now, both, broken, spacing, sentences, side };
})();
if (typeof module !== 'undefined') module.exports = MERGE;
