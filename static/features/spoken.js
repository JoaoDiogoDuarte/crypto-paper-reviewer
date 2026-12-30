// What the reader says: a formula as a cryptographer would read it to a
// colleague, a reference by its name, a game or a table in one sentence and,
// when asked, line by line.
//
//   mathSpeech(src, { mood })   the words of a formula, in the form that SAY.mood(text before it) gives
//   SAY.ref(chip)  SAY.cite(chip)  SAY.other(chip)  SAY.figure(seg)  SAY.readOut(seg)
//
// A formula is typeset by KaTeX as MathML and read by its structure, never by
// its letters: brackets are matched, and what stands before them tells an
// argument ("F of x") from a product ("q times the quantity q minus 1").
// A comma marks where a part ends that would run into the next.
//
// The author's own words come first: a macro whose definition carries
//   % say: the advantage of #2 in the game #1
// is said like that.
'use strict';
const SAY = { get macros() { return SPEECH.macros(); }, open: new Set(), own: { of: null, map: {} } };

const INVISIBLE_RE = /[\u2061-\u2064\u200b-\u200d\u2060\ufeff]/g;
const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta',
  ϑ: 'theta', ι: 'iota', κ: 'kappa', ϰ: 'kappa', λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi', ϖ: 'pi', ρ: 'rho', ϱ: 'rho', σ: 'sigma',
  ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega', Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta',
  Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma', Υ: 'Upsilon', ϒ: 'Upsilon', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega', ℓ: 'ell', '∂': 'partial', '∇': 'nabla',
  ℵ: 'aleph', ħ: 'h bar', ℏ: 'h bar', ℘: 'p', ı: 'i', ȷ: 'j' };
{
  // relations: as a statement, and after "Let"
  const IS = (s) => ['is ' + s, 'be ' + s];
  const REL = { '=': ['equals', 'equal'], '≠': IS('not equal to'), '≤': IS('at most'), '⩽': IS('at most'), '≦': IS('at most'), '≥': IS('at least'), '⩾': IS('at least'), '≧': IS('at least'),
    '<': IS('less than'), '>': IS('greater than'), '≪': IS('much less than'), '≫': IS('much greater than'), '≈': IS('approximately'), '≃': IS('equivalent to'), '≅': IS('isomorphic to'),
    '≡': IS('equivalent to'), '≢': IS('not equivalent to'), '∼': IS('distributed as'), '≁': IS('not distributed as'), '∝': IS('proportional to'), '≔': IS('defined as'), '≜': IS('defined as'), '≝': IS('defined as'),
    '≲': IS('at most about'), '≳': IS('at least about'), '⪯': IS('at most'), '≼': IS('at most'), '⪰': IS('at least'), '≽': IS('at least'), '≺': IS('below'), '≻': IS('above'),
    '←': ['gets', 'be'], '⟵': ['gets', 'be'], '⇐': ['is implied by', 'be implied by'], '⟸': ['is implied by', 'be implied by'] };
  const SAMPLED = IS('sampled from'), sampled = (ctx) => (ctx.limit || ctx.mood === 'from' ? 'from' : mooded(SAMPLED, ctx));
  const SIGN = { '+': 'plus', '−': 'minus', '-': 'minus', '±': 'plus or minus', '∓': 'minus or plus', '⋅': 'times', '·': 'times', '×': 'times', '∗': 'star', '*': 'star', '⋆': 'star', '★': 'star',
    '/': 'over', '∕': 'over', '÷': 'divided by', '∈': 'in', '∉': 'not in', '∋': 'contains', '→': 'to', '⟶': 'to', '⇀': 'to', '↦': 'maps to', '⟼': 'maps to', '↪': 'embeds into', '↠': 'onto', '↔': 'swapped with', '⟷': 'swapped with', '⇄': 'exchanged with', '⇆': 'exchanged with',
    '⇒': 'implies', '⟹': 'implies', '⇔': 'if and only if', '⟺': 'if and only if', '∪': 'union', '∩': 'intersect', '⊎': 'disjoint union', '⊔': 'disjoint union', '⊓': 'meet', '∖': 'without', '△': 'symmetric difference',
    '⊂': 'a subset of', '⊆': 'a subset of', '⊊': 'a proper subset of', '⊈': 'not a subset of', '⊄': 'not a subset of', '⊃': 'a superset of', '⊇': 'a superset of',
    '∧': 'and', '∨': 'or', '¬': 'not', '∘': 'composed with', '∞': 'infinity', '∀': 'for all', '∃': 'there is', '∄': 'there is no', '∅': 'the empty set', '⊕': 'x-or', '⊗': 'tensor', '⊙': 'dot', '⊞': 'box plus', '⊟': 'box minus', '⊠': 'box times',
    '∥': 'concatenated with', '‖': 'concatenated with', '⊥': 'bottom', '⊤': 'top', '⊢': 'proves', '⊨': 'satisfies', '⊣': 'left tack', '!': 'factorial', '%': 'percent', '#': 'the number of', '&': 'and', '@': 'at', '_': 'underscore', '$': 'dollar', '?': 'question mark',
    '′': 'prime', '″': 'double prime', '†': 'dagger', '‡': 'double dagger', '∠': 'angle', '□': 'box', '■': 'box', '◻': 'box', '◯': 'circle', '◇': 'diamond', '⋄': 'diamond', '♦': 'diamond', '∎': '', '√': 'root', '↑': 'up', '↓': 'down', '⇑': 'up', '⇓': 'down', '⟂': 'orthogonal to', '⋈': 'joined with', '∴': 'therefore', '∵': 'because', '∣': 'divides', '|': 'bar', '\\': 'without', '"': 'quote', '✓': 'check', '✗': 'cross', '•': 'bullet', '∙': 'bullet', '°': 'degrees', '^': 'to the' };
  const BIG = { '∑': 'the sum', '∏': 'the product', '∐': 'the coproduct', '∫': 'the integral', '∬': 'the double integral', '∮': 'the integral', '⋃': 'the union', '⋂': 'the intersection', '⨄': 'the disjoint union', '⨆': 'the disjoint union', '⋁': 'the disjunction', '⋀': 'the conjunction', '⨁': 'the x-or', '⨂': 'the tensor product', '⨀': 'the product' };
  const LIMITS = { max: 'the maximum', min: 'the minimum', sup: 'the supremum', inf: 'the infimum', lim: 'the limit', limsup: 'the limit superior', liminf: 'the limit inferior', argmax: 'the arg max', argmin: 'the arg min', gcd: 'the greatest common divisor', lcm: 'the least common multiple', det: 'the determinant', dim: 'the dimension', ker: 'the kernel', deg: 'the degree' };
  const ACCENT = { '^': 'hat', 'ˆ': 'hat', '~': 'tilde', '˜': 'tilde', '∼': 'tilde', '¯': 'bar', 'ˉ': 'bar', '‾': 'bar', '→': 'vector', '⃗': 'vector', '˙': 'dot', '¨': 'double dot', 'ˇ': 'check', '˘': 'breve', 'ˊ': 'acute', 'ˋ': 'grave', '˚': 'ring', '←': 'left arrow', '↔': 'double arrow' };
  // notions that are always spelt
  const NOTION = /^(prf|prp|prg|prng|sprp|ind|cpa|cca\d?|cma|cda|kdm|euf|suf|seuf|nm|ae|aead|mac|kem|dem|pke|ske|ddh|cdh|dlog|dl|lwe|rlwe|mlwe|sis|rom|qrom|crs|nizk|zk|uc|owf|ow|cr|tcr|rka|ror|lor|rnd|vrf|ibe|abe|fhe|mpc|ot)$/i;
  const OPEN = { '(': ')', '[': ']', '{': '}', '⟨': '⟩', '⌊': '⌋', '⌈': '⌉', '⟦': '⟧', '⟪': '⟫' }, CLOSE = new Set(Object.values(OPEN));
  const BARS = { '|': 1, '∣': 1, '∥': 2, '‖': 2 };
  const clean = (t) => (t || '').replace(/[\u2061-\u2064\u200b-\u200d\u2060\ufeff]/g, '').replace(/[\p{L}\p{N}]+/gu, (s) => (/[ℓħℏ℘]/.test(s) ? s : s.normalize('NFKC')));

  // ------------------------------------------------ the formula as a row of parts
  //
  // { k: 'w' word or letter | 'n' number | 'o' sign | 't' text | 'x' built, s, v: its alphabet, el, tag }
  // \mathsf{Enc} is a row of letters of one alphabet; $\mathbf{A}\mathbf{s}$ is two letters
  const word_ = (e) => { const cs = [...e.children], v = cs[0] && cs[0].getAttribute('mathvariant'); return cs.length > 1 && !!v && cs.every((c) => /^(mi|mn|mo|mtext)$/i.test(c.tagName) && (/^mtext$/i.test(c.tagName) || /^[−-]$/.test(c.textContent) || c.getAttribute('mathvariant') === v)) && (v !== 'bold' || cs.length > 2); };
  function row(nodes) {
    const out = [];
    const walk = (e) => {
      const tag = e.tagName.toLowerCase(), v = e.getAttribute('mathvariant');
      if (/^(annotation|mphantom|mspace)$/.test(tag)) return;
      if (/^(math|mrow|mstyle|mpadded|semantics|mtd|menclose)$/.test(tag)) { for (const c of e.children) walk(c); return; }
      if (tag === 'mo' && e.children.length) { for (const c of e.children) walk(c); return; }      // \stackrel, \mathrel
      if (/^(mi|mn|mo|mtext|ms)$/.test(tag)) {
        const s = clean(e.textContent);
        if (!s) return;
        if (tag === 'mtext') { if (s.trim()) out.push({ k: 't', s: s.replace(/\\(?=[A-Za-z])/g, '') }); return; }
        if (tag === 'mn') { out.push({ k: 'n', s, v }); return; }
        if (/^[\p{L}\p{M}]/u.test(s) && !SIGN[s] && !BIG[s] && !REL[s]) { out.push({ k: 'w', s: s.trim(), p: word_(e.parentElement) && e.parentElement, v: v === 'normal' && !/^[A-Za-z]+$/.test(s) ? null : v || ([...s].length > 1 ? 'normal' : null) }); return; }
        if (/^[\d.,]+$/.test(s) && /\d/.test(s)) { out.push({ k: 'n', s, v }); return; }
        for (const c of s.replace(/\s+/g, '').replace(/^:=$/, '≔')) out.push({ k: 'o', s: c, gap: /^0\.27/.test(e.getAttribute('lspace') || ''), fence: e.getAttribute('fence') === 'true', tight: e.getAttribute('rspace') === '0em' });
        return;
      }
      const x = { k: 'x', tag, el: e, c: [...e.children] };
      // \left( ... \right)^k: the exponent hangs on the bracket, as without \left
      if (/^m(sub|sup|subsup)$/.test(tag)) {
        const b = row([x.c[0]]), o = b[0], z = b[b.length - 1];
        if (b.length > 2 && ((o.k === 'o' && OPEN[o.s] && closing(b, 0) === b.length - 1) || (BARS[o.s] && o.fence && z.s === o.s && closingBar(b, 0) === b.length - 1))) { out.push(...b.slice(0, -1)); x.b = [z]; }
      }
      out.push(x);
    };
    for (const n of nodes) walk(n);
    // letters of one alphabet are a word; two words with a dash are one notion
    const ws = [];
    for (const p of out) {
      const l = ws[ws.length - 1];
      if (l && l.k === 'w' && p.k === 'w' && l.v && l.p && l.p === p.p && /^[A-Za-z]+$/.test(l.s) && /^[A-Za-z]$/.test(p.s)) { l.s += p.s; continue; }
      if (l && l.k === 'w' && p.k === 'n' && l.v && l.s.length > 1 && (p.v === l.v || l.v !== 'normal') && /^\d+$/.test(p.s)) { l.s += p.s; continue; }
      if (l && l.k === 'w' && p.k === 't' && p.s === '-' && l.v) { ws.push({ k: 'o', s: '−' }); continue; }
      if (l && l.k === 'o' && l.s === ':' && p.k === 'o' && p.s === '=') { l.s = '≔'; continue; }
      ws.push(p.k === 'w' ? { ...p } : p);
    }
    const res = [];
    for (const [i, p] of ws.entries()) {
      // 1{,}000 is one number
      if (p.k === 'o' && p.s === ',' && p.tight && ws[i - 1] && ws[i - 1].k === 'n' && ws[i + 1] && /^\d{3}$/.test(ws[i + 1].s)) { ws[i + 1] = { k: 'n', s: res.pop().s + ws[i + 1].s }; continue; }
      const a = res[res.length - 2], d = res[res.length - 1];
      if (p.k === 'w' && d && d.k === 'o' && /^[−-]$/.test(d.s) && a && a.k === 'w' && a.v && a.v === p.v && a.v !== 'script' && a.v !== 'normal' && a.s.length > 1 && p.s.length > 1) { res.pop(); a.s += '-' + p.s; continue; }
      res.push(p);
    }
    return res;
  }
  const sub = (p) => /^(msub|munder)$/.test(p.tag) ? p.c[1] : /^(msubsup|munderover)$/.test(p.tag) ? p.c[1] : null;
  const sup = (p) => /^(msup|mover)$/.test(p.tag) ? p.c[1] : /^(msubsup|munderover)$/.test(p.tag) ? p.c[2] : null;
  const isScript = (p) => p.k === 'x' && /^m(sub|sup|subsup|under|over|underover)$/.test(p.tag);
  const base = (p) => (isScript(p) ? (p.b = p.b || row([p.c[0]])) : [p]);
  // the sign a part shows to its neighbours: KaTeX hangs the exponent of a bracket on the bracket
  const sign = (p) => { if (!p) return ''; const b = base(p); return b.length === 1 && b[0].k === 'o' ? b[0].s : ''; };
  const core = (p) => { let q = p; while (q && isScript(q)) { const b = base(q); if (!b.length) return null; q = b.length === 1 ? b[0] : { ...b[b.length - 1], many: true }; } return q; };
  const operand = (p) => !!p && (p.k === 'w' || p.k === 'n' || (p.k === 'x' && !REL[sign(p)] && !SIGN[sign(p)] && !BIG[sign(p)] && !OPEN[sign(p)]) || CLOSE.has(sign(p)));
  const isRel = (p) => !!REL[sign(p)] || /^[∈∉⊂⊆⊊⊃⊇⇒⟹⇔⟺]$/.test(sign(p));

  // the end of the bracket that opens at i, or -1
  function closing(ps, i) {
    let depth = 0;
    for (let j = i; j < ps.length; j++) {
      const s = sign(ps[j]);
      if (OPEN[s]) depth++;
      else if (CLOSE.has(s) && --depth === 0) return j;
      else if (s === ']' || s === '[') { /* half-open intervals */ }
    }
    return -1;
  }
  // the bar that closes the bar at i: the next of its kind outside of brackets
  function closingBar(ps, i) {
    const kind = BARS[sign(ps[i])];
    let depth = 0;
    for (let j = i + 1; j < ps.length; j++) {
      const s = sign(ps[j]);
      if (OPEN[s]) depth++;
      else if (CLOSE.has(s)) { if (--depth < 0) return -1; } else if (!depth && BARS[s] === kind && j > i + 1 && !ps[j].gap) return j;
    }
    return -1;
  }
  const top = (ps) => {             // the parts outside of brackets
    const out = [];
    for (let i = 0; i < ps.length; i++) { out.push(ps[i]); if (OPEN[sign(ps[i])]) { const j = closing(ps, i); if (j > 0) i = j; } }
    return out;
  };
  const binary = (ps) => top(ps).some((p, i, a) => i > 0 && /^[+−\-⋅·×/⊕∪∩∖±∧∨⊗∘∥‖]$/.test(sign(p)) && a[i - 1] && !OPEN[sign(a[i - 1])]);
  const simple = (ps) => ps.length <= 1 ? !ps.length || !/^m(frac|table)$/.test(ps[0].tag || '') && !(isScript(ps[0]) && composite(ps[0])) : ps.length === 2 && ((/^[−\-+¬#]$/.test(sign(ps[0])) && ps[1].k !== 'x') || (ps[0].k === 'n' && ps[1].k === 'w') || ps.every((p) => p.k === 'w' && !p.v));
  const composite = (p) => [sub(p), sup(p)].some((e) => e && row([e]).length > 1);
  const letters = (s) => s.split('-').map((x) => (NOTION.test(x) ? x.toUpperCase() : x)).join('-');
  const word = (p) => (GREEK[p.s] !== undefined ? GREEK[p.s] : [...p.s].length > 1 ? letters([...p.s].map((c) => (GREEK[c] ? ` ${GREEK[c]} ` : c)).join('').trim()) : p.s);
  const list = (ps) => { const out = [[]]; let depth = 0; for (const p of ps) { const s = sign(p); if (OPEN[s]) depth++; else if (CLOSE.has(s)) depth--; if (!depth && p.k === 'o' && (s === ',' || s === ';')) out.push([]); else out[out.length - 1].push(p); } return out.filter((x) => x.length); };

  // ------------------------------------------------ exponents, indices, accents

  function withSup(said, on, e, ctx) {
    const ps = row([e]), only = ps.length === 1 ? ps[0] : null, s = ps.map((p) => (p.k === 'o' ? p.s : 'x')).join('');
    if (!ps.length) return said;
    const primes = /^[′']+/.exec(ps.map((p) => (p.k === 'o' ? p.s : 'x')).join(''));
    if (primes) {
      const n = primes[0].length, now = `${said} ${['', 'prime', 'double prime', 'triple prime'][n] || n + ' primes'}`;
      if (n === ps.length) return now;
      return `${now} to the ${read(ps.slice(n), ctx)}`;
    }
    if (/^[∗*⋆]$/.test(s)) return said + ' star';
    if (/^[∗*⋆]{2}$/.test(s)) return said + ' double star';
    if (/^[+†‡⊥×°]$/.test(s)) return `${said} ${{ '+': 'plus', '⊥': 'perp', '×': 'cross' }[s] || SIGN[s]}`;
    if (s === '−' || s === '-') return said + ' minus';
    if (s === '⊤' || (only && only.k === 'w' && only.s === 'T' && (only.v || (on && /^bold/.test((core(on) || {}).v || ''))))) return said + ' transposed';
    if (s === '$') return said + ' random';
    if (only && only.k === 'n' && only.s === '2') return said + ' squared';
    if (only && only.k === 'n' && only.s === '3') return said + ' cubed';
    if (ps.length === 2 && /^[−-]$/.test(sign(ps[0])) && ps[1].s === '1' && on && on.k !== 'n') return said + ' inverse';
    const c = core(on), who = c && c.v === 'script', named = c && c.k === 'w' && c.v && !who && c.v !== 'double-struck', first = core(ps[0]);
    const power = ps.every((p) => p.k === 'n' || (p.k === 'o' && /^[+−\-⋅/×]$/.test(p.s)) || (p.k === 'w' && !p.v && /^[a-zαβγδλκμν]$/.test(p.s)) || (isScript(p) && core(p) && !core(p).v && /^[a-zℓλκ]$/.test(core(p).s || '')));
    if (who && !power) return `${said} with ${list(ps).length > 1 ? 'oracles' : 'oracle'} ${read(ps, ctx)}${simple(ps) ? '' : ','}`;
    if (named && first && first.v === 'script') return `${said} with ${read(ps, ctx)}`;
    if (sign(ps[0]) === '(' && closing(ps, 0) === ps.length - 1) return `${said} superscript ${read(ps.slice(1, -1), ctx)}${simple(ps.slice(1, -1)) ? '' : ','}`;
    if (first && first.k === 'w' && first.v && first.s.length > 1) return `${said} ${read(ps, ctx)}`;
    if (named && !power) return `${said} superscript ${read(ps, ctx)}${simple(ps) ? '' : ','}`;
    // the name of a game over an adversary: \mathsf{IND\text{-}CCA}^{\A}
    if (first && first.v === 'script' && ps.length === 1 && on && on.k !== 'n' && !(c && (c.v === 'double-struck' || (c.s || '').length === 1))) return `${said} with ${read(ps, ctx)}`;
    return simple(ps) ? `${said} to the ${read(ps, ctx)}` : `${said} to the power ${read(ps, { ...ctx, by: true })},`;
  }
  function withSub(said, on, e, ctx) {
    const ps = row([e]);
    if (!ps.length) return said;
    if (/^(log)$/.test(said.trim())) return `${said} base ${read(ps, ctx)} of`;
    return simple(ps) || list(ps).every((x) => simple(x)) ? `${said} ${read(ps, ctx)}` : `${said} sub ${read(ps, ctx)},`;
  }

  // the words before a formula choose the form: "x is at most y", "Let x be at most y", "with x at most y"
  const mooded = (w, ctx) => (ctx.limit ? w[0].replace(/^is /, '') : ctx.mood === 'be' ? w[1] : /^(bare|from)$/.test(ctx.mood) ? { equals: 'equal to', gets: 'set to' }[w[0]] || w[0].replace(/^is /, '') : w[0]);
  const relation = (s, ctx) => mooded(REL[s], ctx);
  // a relation or an arrow that carries something: \sample, \approx_c, \overset
  function withMarks(p, ctx) {
    const s = sign(p), marks = [sub(p), sup(p)].filter(Boolean).map((e) => row([e])), text = marks.map((m) => m.map((x) => x.s || '').join('')).join('');
    if (/^[←⟵]$/.test(s)) {
      if (/[$R?∗*]/.test(text) || /^(r|U|u|\\\$)$/.test(text)) return sampled(ctx);
      return `gets, by ${marks.map((m) => read(m, ctx)).join(' and ')},`;
    }
    if (/^[∈]$/.test(s) && /[$R]/.test(text)) return 'chosen at random from';
    if (s === '=' && text === '?') return 'is tested to equal';
    if (s === '=' && /^(def|Δ|△|\.|d)$/i.test(text)) return /^d$/.test(text) ? 'has the distribution of' : mooded(IS('defined as'), ctx);
    if (/^[≈≡≃≅∼=]$/.test(s) && /^(c|comp)$/.test(text)) return 'is computationally indistinguishable from';
    if (/^[≈≡≃≅∼=]$/.test(s) && /^(s|stat)$/.test(text)) return 'is statistically close to';
    if (/^[≈≡≃≅∼]$/.test(s) && /^(p|perf)$/.test(text)) return 'is perfectly indistinguishable from';
    const plain = REL[s] ? relation(s, ctx) : SIGN[s] || s;
    return marks.length ? `${plain}, by ${marks.map((m) => read(m, ctx)).join(' and ')},` : plain;
  }

  function built(p, ctx) {
    const c = p.c;
    switch (p.tag) {
      case 'mfrac': {
        const a = row([c[0]]), b = row([c[1]]);
        if (/^0(px|em|pt)?$/.test(p.el.getAttribute('linethickness') || '')) return `${read(a, ctx)} choose ${read(b, ctx)}`;
        return simple(a) && simple(b) ? `${read(a, ctx)} over ${read(b, ctx)}` : `the fraction ${read(a, ctx)}, over ${read(b, ctx)},`;
      }
      case 'msqrt': { const a = row(c); return `the square root of ${read(a, ctx)}${simple(a) ? '' : ','}`; }
      case 'mroot': { const a = row([c[0]]), n = read(row([c[1]]), ctx); return `the ${n === '3' ? 'cube root' : `root of order ${n}`} of ${read(a, ctx)}${simple(a) ? '' : ','}`; }
      case 'mtable': return table(p, ctx);
    }
    if (!isScript(p)) return read(row(c), ctx);
    const b = base(p), s = sign(p), lo = sub(p), hi = sup(p);
    if (/^m(under|over)$/.test(p.tag)) {
      const mark = row([c[1]]), m = mark.length === 1 ? mark[0].s : '';
      if (p.tag === 'mover' && ACCENT[m] && !SIGN[s] && !REL[s]) return `${read(b, ctx)} ${ACCENT[m]}`;
      if (/^[⏞⏟‾_¯]$/.test(m)) return read(b, ctx);
      if (b.length === 1 && b[0].k === 'x' && /^m(under|over)$/.test(b[0].tag) && /[⏞⏟]/.test(b[0].c[1].textContent)) return `${read(b, ctx)}, which ${REL[sign(mark[0])] ? '' : 'is '}${read(mark, ctx)},`;
    }
    if (REL[s] || (SIGN[s] && !/^[∗*⋆⊥⊤□◯◇∅∞]$/.test(s))) return withMarks(p, ctx);
    if (BIG[s] || (b.length === 1 && b[0].k === 'w' && LIMITS[b[0].s])) {
      const name = BIG[s] || LIMITS[b[0].s], from = lo ? row([lo]) : [], to = hi ? row([hi]) : [];
      const ranged = to.length > 0 && from.some((x) => sign(x) === '=');
      const start = from.length ? (ranged ? ` from ${read(from, { ...ctx, mood: '' })}` : ` ${name === 'the limit' ? 'as' : 'over'} ${read(from, { ...ctx, limit: true })}`) : '';
      return `${name}${start}${to.length ? ` to ${read(to, ctx)}` : ''}${from.length && !(simple(from) && !to.length) ? ',' : ''} of`;
    }
    const inner = b.length === 1 ? b[0] : null;
    let said = read(b, ctx);
    if (b.length > 1 && !simple(b)) said = `the quantity ${said},`;
    if (lo) said = withSub(said, inner, lo, ctx);
    if (hi) said = withSup(said, lo ? { ...(core(p) || {}) } : inner || core(p), hi, ctx);
    return said;
  }

  function table(p, ctx) {
    const rows = p.c.filter((r) => /^m(labeled)?tr$/i.test(r.tagName)).map((r) => [...r.children].map((d) => row([d])));
    if (ctx.cases) return rows.map((r) => { const [a, ...b] = r.filter((x) => x.length); return b.length ? `${read(a || [], ctx)}, ${/^\s*(if|when|for|otherwise|else|with|and|or)/i.test((b[0][0] || {}).s || '') ? '' : 'if '}${read(b.flat(), ctx)}` : read(a || [], ctx); }).join(', or ');
    if (ctx.matrix) return `the matrix with ${rows.length} rows, ${rows.map((r) => r.map((x) => read(x, ctx)).join(', ')).join(', next row, ')},`;
    return rows.map((r) => read(r.flat(), ctx)).filter(Boolean).join('. ');
  }

  // ------------------------------------------------ probabilities and advantages

  function probability(p, inner, ctx) {
    const over = sub(p) ? ` over the choice of ${read(row([sub(p)]), { ...ctx, limit: true })},` : '';
    const at = top(inner).findIndex((x) => x.k === 'o' && x.s === ':');
    const c2 = { ...ctx, pr: true, mood: '' };
    if (at > 0) {
      const mark = top(inner)[at], i = inner.indexOf(mark), a = inner.slice(0, i), b = inner.slice(i + 1);
      const samples = (x) => x.some((y) => /^[←⟵]$/.test(sign(y)));
      const [first, then] = samples(a) && !samples(b) ? [a, b] : [b, a];
      return `the probability,${over} when ${read(first, c2)}, that ${read(then, c2)},`;
    }
    const event = inner.some((x) => isRel(x) || x.k === 't');
    return `the probability${over ? ',' + over : ''} ${event ? 'that' : 'of'} ${read(inner, c2)}${simple(inner) ? '' : ','}`;
  }
  function advantage(p, args, ctx) {
    const lo = sub(p) ? list(row([sub(p)])) : [], hi = sup(p) ? list(row([sup(p)])) : [], who = [], against = [], game = [];
    const isWho = (x) => x.length === 1 && core(x[0]) && core(x[0]).v === 'script';
    for (const x of hi) (isWho(x) && !args.length ? who : game).push(x);
    for (const x of lo) (isWho(x) && !args.length ? who : !hi.length && x.length === 1 && core(x[0]) && x[0].k === 'w' && x[0].s.split('-').some((y) => NOTION.test(y)) ? game : against).push(x);
    let on = '';
    if (args.length) {
      const at = list(args), all = [...lo, ...hi].filter(isWho);
      // Adv_{F,A}(n): A is who attacks, n the parameter
      if (all.length && !at.some(isWho)) { who.push(...all); for (const g of [game, against]) for (const x of all) if (g.includes(x)) g.splice(g.indexOf(x), 1); on = ` for ${at.map((x) => read(x, ctx)).join(', ')}`; } else who.push(...at);
    }
    const say = (xs) => xs.map((x) => read(x, ctx)).join(', ');
    const many = [who, against, game].some((x) => x.length > 1 || x.some((y) => !simple(y)));
    return `the advantage${who.length ? ' of ' + say(who) : ''}${game.length ? ' in the game ' + say(game) : ''}${against.length ? ' against ' + say(against) : ''}${on}${many ? ',' : ''}`;
  }

  // ------------------------------------------------ a row of parts

  function read(ps, ctx = {}) {
    const out = [];
    const put = (s) => { if (s) out.push(s); };
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i], prev = ps[i - 1], next = ps[i + 1], s = sign(p);
      // what stands side by side is multiplied, where one of the two is a bracket or a fraction
      const glued = operand(prev) && (operand(p) || OPEN[s]) && !p.named && (CLOSE.has(sign(prev)) || prev.tag === 'mfrac' || (p.tag === 'mfrac' && prev.k !== 'o'));
      if (glued && !OPEN[s] && !(prev.app && p.k === 'w' && p.v)) put('times');
      const c = core(p), name = c && c.k === 'w' ? c.s : '';

      if (p.k !== 'o' && /^Pr(ob)?$|^ℙ$|^P$/.test(name) && next && /^[[(]$/.test(sign(next)) && (name !== 'P' || (sign(next) === '[' && c.v))) {
        const j = closing(ps, i + 1);
        if (j > 0) { put(probability(p, ps.slice(i + 2, j), ctx)); if (sup(ps[j])) put(withSup('all', null, sup(ps[j]), ctx)); ps[j].app = true; i = j; continue; }
      }
      if (p.k !== 'o' && /^(Pr|Prob)$/.test(name)) { put(sub(p) ? `the probability over ${read(row([sub(p)]), ctx)} of` : 'the probability'); continue; }
      if (p.k !== 'o' && /^(E|𝔼|Ex|Var|H)$/.test(name) && c.v && next && sign(next) === '[') {
        const j = closing(ps, i + 1);
        if (j > 0 && name !== 'H') {
          const inner = ps.slice(i + 2, j);
          put(`the ${name === 'Var' ? 'variance' : 'expected value'}${sub(p) ? ' over ' + read(row([sub(p)]), { ...ctx, limit: true }) + ',' : ''} of ${read(inner, ctx)}${simple(inner) ? '' : ','}`);
          ps[j].app = true; i = j; continue;
        }
      }
      if (p.k !== 'o' && /^(Adv|Advantage|adv)$/.test(name)) {
        const j = next && sign(next) === '(' ? closing(ps, i + 1) : -1;
        if (sub(p) || sup(p) || j > 0) {
          put(advantage(p, j > 0 ? ps.slice(i + 2, j) : [], ctx));
          if (j > 0) { ps[j].app = true; if (sup(ps[j])) put(withSup('', null, sup(ps[j]), ctx)); i = j; }
          continue;
        }
      }

      if (OPEN[s] && p.k === 'o') {
        const j = closing(ps, i);
        if (j < 0) {
          // cases: { and a table, without an end
          if (next && next.tag === 'mtable') { put(table(next, { ...ctx, cases: true })); i++; continue; }
          put(s === '{' ? 'brace' : s === '[' ? 'bracket' : 'parenthesis'); continue;
        }
        const inner = ps.slice(i + 1, j), end = sign(ps[j]), parts = list(inner);
        let said = '';
        if (inner.length === 1 && inner[0].tag === 'mtable') said = built({ ...inner[0], tag: 'mtable' }, { ...ctx, matrix: true }) ;
        else if (inner.length === 1 && inner[0].tag === 'mfrac' && /^0/.test(inner[0].el.getAttribute('linethickness') || '')) said = built(inner[0], ctx);
        else if (s === '⌊' || s === '⌈') said = `the ${s === '⌊' ? 'floor' : 'ceiling'} of ${read(inner, ctx)}${simple(inner) ? '' : ','}`;
        else if (s === '⟨' || s === '⟪') said = `angle brackets ${read(inner, ctx)},`;
        else if (s === '⟦') said = `double brackets ${read(inner, ctx)},`;
        else if (s === '{') {
          const zeroOne = inner.length === 3 && inner[0].s === '0' && inner[2].s === '1';
          const by = LIMITS[(core(prev) || {}).s];
          if (zeroOne && sup(ps[j])) said = '0 1';
          else if (by) said = `of ${read(inner, ctx)},`;
          else if (!inner.length) said = 'the empty set';
          else said = `the set ${top(inner).some((x) => x.k === 'o' && (/^[∣|:]$/.test(x.s))) ? 'of ' : ''}${read(inner, { ...ctx, set: true, mood: '' })}${simple(inner) || zeroOne ? '' : ','}`;
        } else if (s === '(' && inner[0] && inner[0].k === 'w' && inner[0].s === 'mod') said = `, modulo ${read(inner.slice(1), ctx)}`;
        else if (operand(prev) && !prev.k.startsWith('t')) {
          const q = core(prev), isNum = prev.k === 'n' || (CLOSE.has(sign(prev)) && !prev.app) || prev.tag === 'mfrac';
          const one = q && q.k === 'w' && !q.v && /^[a-eg-z]$/.test(q.s) && !/^[gh]$/.test(q.s) && !q.many && !(functions().has(q.s) && !inner.some((x) => (core(x) || {}).s === q.s));
          const group = `${parts.length < 2 && binary(inner) ? 'the quantity ' : ''}${read(inner, ctx)}${simple(inner) ? '' : ','}`;
          if (isNum || (s === '(' && one && parts.length < 2 && (binary(inner) || (inner.length === 1 && inner[0].k === 'n' && !/^[pstuvxyzc]$/.test(q.s))))) said = `times ${group}`;
          else if (!inner.length) said = 'with no input';
          else if (s === '[') said = `at ${read(inner, ctx)}${simple(inner) ? '' : ','}`;
          else said = `of ${read(inner, ctx)}${simple(inner) ? '' : ','}`;
          ps[j].app = !isNum;
        } else if (parts.length > 1 && (s === '[' || end === ']') && parts.length === 2 && !(parts[0][0].k === 'w' && parts[0][0].v)) said = `the interval from ${read(parts[0], ctx)} to ${read(parts[1], ctx)}${s === '(' ? ', without its start' : ''}${end === ')' ? ', without its end' : ''},`;
        else if (parts.length > 1) said = `the ${parts.length === 2 ? 'pair' : 'tuple'} ${read(inner, ctx)},`;
        else if (s === '[') said = `brackets ${read(inner, ctx)},`;
        else if (simple(inner) || top(inner).some(isRel)) said = read(inner, ctx) + (simple(inner) ? '' : ',');
        else said = `the quantity ${read(inner, ctx)},`;
        put(said);
        const e = ps[j];
        if (sub(e) || sup(e)) {
          const plain = said.replace(/,$/, ''), on = { k: 'x', tag: 'group' };
          out.pop();
          let t = plain;
          if (sub(e)) t = withSub(t + (/^0 1$/.test(t) || simple(inner) ? '' : ','), on, sub(e), ctx);
          if (sup(e)) t = withSup(t + (/^0 1$/.test(t) || simple(inner) || sub(e) ? '' : ', all'), on, sup(e), ctx);
          put(t);
        }
        i = j;
        continue;
      }
      if (CLOSE.has(s)) { put(s === ']' ? 'end of bracket' : s === '}' ? 'end of brace' : 'end of parenthesis'); continue; }

      if (BARS[s]) {
        const j = operand(prev) ? -1 : closingBar(ps, i);
        if (j > 0) {
          const inner = ps.slice(i + 1, j);
          const kind = BARS[s] === 2 ? 'the norm' : top(inner).some((x) => /^[−\-+]$/.test(sign(x))) || inner.some((x) => /^Pr/.test((core(x) || {}).s || '')) ? 'the absolute value' : 'the size';
          let t = `${kind} of ${read(inner, ctx)}`;
          if (sub(ps[j])) t += `, with index ${read(row([sub(ps[j])]), ctx)},`;
          if (sup(ps[j])) t = withSup(`${t}${simple(inner) ? '' : ', all'}`, null, sup(ps[j]), ctx);
          else if (!simple(inner)) t += ',';
          put(t);
          ps[j].app = true;
          i = j;
          continue;
        }
        if (BARS[s] === 1) { put(ctx.pr ? ', given' : ctx.set ? 'such that' : 'divides'); continue; }
      }

      if (p.k === 'o') {
        if (/^[←⟵]$/.test(s) && next && next.s === '$') { put(sampled(ctx)); i++; continue; }
        if (s === '$' && next && /^[←⟵]$/.test(sign(next))) { put(sampled(ctx)); i++; continue; }
        if (/^[…⋯⋮⋱]$/.test(s)) {
          const l = sign(prev), r = sign(next);
          if (l === ',' && r === ',') { out.pop(); put('up to'); i++; continue; }
          if (l && r && l === r) { out.pop(); put(`${SIGN[l] || ''} and so on ${SIGN[l] || 'up to'}`); i++; continue; }
          put('and so on'); continue;
        }
        if (s === ',' || s === ';') { put(','); continue; }
        if (s === '.') { put(next && operand(prev) ? 'dot' : '.'); continue; }
        if (s === ':') { put(ps.slice(i + 1).some((x) => /^[→⟶↦]$/.test(sign(x))) && prev && !ctx.set ? 'from' : ctx.set || ps.slice(0, i).some((x) => /^[∀∃]$/.test(sign(x))) ? 'such that' : ', where'); continue; }
        if ((s === '⇒' || s === '⟹') && ctx.pr) { put(next && next.k === 'n' ? 'outputs' : 'implies'); continue; }
        if ((s === '→' || s === '⟶') && ctx.pr && next && next.k === 'n') { put('outputs'); continue; }
        if (s === '→' && ctx.limit) { put('goes to'); continue; }
        if (REL[s]) {
          // 0 <= i < n: "0 is at most i, which is less than n"
          const w = relation(s, ctx), chain = /^is /.test(REL[s][0]) && top(ps.slice(0, i)).some((x) => isRel(x) && !ps.slice(ps.indexOf(x), i).some((y) => y.k === 't' || /^[,;:∧∨∣|⇒]$/.test(sign(y))));
          put(chain ? `, which ${REL[s][0]}` : w);
          continue;
        }
        if (/^[∈∉]$/.test(s) && (ctx.pr || ctx.cases || ctx.mood === 'is')) { put(s === '∈' ? 'is in' : 'is not in'); continue; }
        if (s === '×') { const set = (x) => /^(script|double-struck)$/.test((core(x) || {}).v || '') || CLOSE.has(sign(x)); put(ctx.by ? 'by' : prev && next && set(prev) && set(next) ? 'cross' : 'times'); continue; }
        if (s === '-' && prev && prev.k === 't') { put('-'); continue; }
        if (s === '¬' || s === '#') { put(SIGN[s]); continue; }
        if (BIG[s]) { put(BIG[s] + ' of'); continue; }
        if (SIGN[s] !== undefined) { put(SIGN[s]); continue; }
        put(s);
        continue;
      }
      if (p.k === 't') { put(p.s.replace(/[−–]/g, '-').trim()); continue; }
      if (p.k === 'n') { put(p.s); continue; }
      if (p.k === 'w') {
        if (LIMITS[p.s] && (next && !sign(next))) { put(LIMITS[p.s] + ' of'); continue; }
        if (LIMITS[p.s] && next && OPEN[sign(next)]) { put(LIMITS[p.s]); continue; }
        if (p.s === 'mod') { put('modulo'); continue; }
        put(word(p));
        continue;
      }
      put(built(p, ctx));
    }
    return out.join(' ');
  }

  // ------------------------------------------------ the letters that are functions

  // "f \colon X \to Y", "a polynomial $p$", "$f$ is a random function": then
  // f(x+1) is "f of x plus 1" and not a product.
  const FUN = '(?:functions?|polynomials?|permutations?|maps?|mappings?|injections?|bijections?|homomorphisms?|predicates?)', ONE = '([A-Za-z])(?:_(?:\\w|\\{[^{}$]*\\}))?';
  const FUN_RES = [`(?<![A-Za-z\\\\])${ONE}\\s*(?::|\\\\colon(?![A-Za-z]))(?!=)[^$]{1,80}?\\\\(?:to|rightarrow|longrightarrow)(?![A-Za-z])`,
    `\\b${FUN}[\\s~]+\\$${ONE}(?:\\([^$()]*\\))?\\$`, `\\$${ONE}(?:\\([^$()]*\\))?\\$\\s+(?:is|be|are)\\s+(?:an?\\s+)?(?:[\\w-]+\\s+){0,3}?${FUN}\\b`].map((x) => new RegExp(x, 'g'));
  const FUNS = { texts: [], set: new Set() };
  function functions() {
    const texts = Object.values(FILES || {}).map((f) => f.text || '');
    if (texts.length !== FUNS.texts.length || texts.some((t, i) => t !== FUNS.texts[i])) {
      FUNS.texts = texts;
      FUNS.set = new Set(texts.flatMap((t) => FUN_RES.flatMap((re) => [...t.matchAll(re)].map((m) => m[1]))));
    }
    return FUNS.set;
  }

  // ------------------------------------------------ the author's own words

  // "% say: ..." at the end of a definition, or on the line above it
  function ownWords() {
    const files = Object.values(FILES || {}).filter((f) => /%\s*say:/i.test(f.text || '')), of = files.map((f) => f.text).join('\0') + '\0' + JSON.stringify(SAY.macros);
    if (SAY.own.of === of) return SAY.own.map;
    const map = {}, DEF = /\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|def)\*?\s*\{?(\\[A-Za-z]+)/;
    for (const f of files) {
      const lines = f.text.split('\n');
      lines.forEach((l, i) => {
        const m = /%\s*say:\s*(.+?)\s*$/i.exec(l);
        if (!m) return;
        const d = DEF.exec(l.slice(0, m.index)) || (/^\s*%/.test(l) && DEF.exec(lines[i + 1] || ''));
        if (d) map[d[1]] = m[1];
      });
    }
    Object.assign(map, SAY.macros);
    SAY.own = { of, map };
    return map;
  }
  SAY.words = (name) => ownWords()[name] || '';
  // an argument that the definition sets as a word (\mathsf{#1}) is a word here too: "sw", not "s w"
  const asMacro = (words, def) => '{' + words.split(/(#\d)/).map((t) => (/^#\d$/.test(t) ? (new RegExp(`\\\\(?:math(?:sf|rm|tt|bf|it)|text(?:sf|rm|tt|bf|it|sc|normal)?|operatorname\\*?)\\s*\\{[^{}]*${t}`).test(def) ? `\\mathsf{${t}}` : `{${t}}`) : t ? `\\text{ ${t.replace(/[\\{}$%#&_^~]/g, ' ')} }` : '')).join('') + '}';

  window.mathSpeech = (src, { mood = '' } = {}) => {
    const [body, whole] = mathBody(src);
    const tex = withInputs(body).replace(/(^|[^\\])%[^\n]*\n?/g, '$1').replace(/\\label\s*\{[^}]*\}/g, '').replace(/\\(nonumber|notag)(?![A-Za-z])/g, '').replace(/\\tag\*?\s*\{[^{}]*\}/g, '')
      .replace(/\\(begin|end)\{(equation|align|gather|multline|flalign|alignat|eqnarray)\}/g, '\\$1{$2*}').replace(/\\(begin|end)\{(eqnarray|flalign|multline)\*\}/g, (m, a, n) => `\\${a}{${n === 'multline' ? 'gather' : 'align'}*}`)
      .replace(/\\intertext\s*\{([^{}]*)\}/g, '\\text{$1}\\\\');
    let html;
    const own = Object.fromEntries(Object.entries(ownWords()).map(([k, w]) => [k, asMacro(w, String((DOC.macros || {})[k] || ((DOC.optmacros || {})[k] || {}).body || ''))]));
    try { html = closeMathmlTags(katex.renderToString(tex, { output: 'mathml', displayMode: whole, throwOnError: false, maxExpand: katexLimit(tex), macros: { ...katexMacros(), ...own }, strict: false })); }
    catch (e) { return ''; }
    const m = new DOMParser().parseFromString(html, 'text/html').querySelector('math');
    if (!m) return !tex.replace(/\\(phantom|hphantom|vphantom)\s*\{[^{}]*\}|\\[,;:! ]|[\s{}]/g, '') ? '' : whole ? 'a displayed formula that cannot be read' : 'a formula that cannot be read';
    return tidy(read(row([m]), { mood }));
  };
  // 'be' after "Let", 'bare' after "with" or "has", 'from' after "draws", 'is' after "if"
  SAY.mood = (prose) => {
    const sentence = /[^.;:!?]*$/.exec(prose)[0], w = ((/([A-Za-z]+)[\s(]*$/.exec(sentence) || [])[1] || '').toLowerCase();
    if (/^(draws?|samples?|picks?|chooses?|sampling|drawing|picking|choosing)$/.test(w)) return 'from';
    if (/\b(we|they|to|must|also|then) (then |also |thus |now )?have[\s(]*$/i.test(sentence)) return 'is';
    if (/^(has|have|having|with|for|every|any|all|each|some|write|gives?|giving|obtains?|gets?|yields?|given)$/.test(w)) return 'bare';
    if (/^\s*(\(?i+\)\s*)?(let|\w+ let|and let)\b/i.test(sentence) && !/\b(such that|so that|where|then|with|if|be)\b/i.test(sentence)) return 'be';
    if (/\blet\b/i.test(w)) return 'be';
    return /^(if|whether|that|because|since|when|then|thus|hence|so|while|until|unless|where)$/.test(w) ? 'is' : '';
  };
  SAY.tidy = (t) => t.replace(/\s+/g, ' ').replace(/[.!?](?=, (?:with a footnote\.|footnote:))/g, '').replace(/ ([,.;:!?)])/g, '$1').replace(/ -(?=[a-z]{2}\b)/g, '-').replace(/,(\s*,)+/g, ',').replace(/,\s*([.;:!?])/g, '$1').trim();
  const tidy = (t) => t.replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1').replace(/,(\s*,)+/g, ',').replace(/,\s*\./g, '.').replace(/(\. )+\./g, '.').replace(/^[\s,]+|[\s,]+$/g, '').replace(/\bof of\b/g, 'of');

  // ------------------------------------------------ what is not a formula

  const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const count = (n, what, many = what + 's') => `${COUNT[n] || n} ${n === 1 ? what : many}`;
  const FULL = { sec: 'Section', secs: 'Sections', fig: 'Figure', figs: 'Figures', eq: 'equation', eqs: 'equations', eqn: 'equation', thm: 'Theorem', thms: 'Theorems', lem: 'Lemma', def: 'Definition', defs: 'Definitions', cor: 'Corollary', prop: 'Proposition', alg: 'Algorithm', app: 'Appendix', tab: 'Table', rem: 'Remark', ch: 'Chapter' };
  const ROMAN = { I: 1, V: 5, X: 10, L: 50 }, roman = (t) => [...t].reduce((n, c, i) => n + (ROMAN[c] < (ROMAN[t[i + 1]] || 0) ? -ROMAN[c] : ROMAN[c]), 0);
  const full = (t) => t.replace(/\b(Sections?|Sec\.|Secs\.|Tables?)([\s\u00a0]+)([IVXL]+)\b/g, (m, k, sp, n) => `${k}${sp}${roman(n)}`).replace(/\b([A-Za-z]+)\.(?=\s*[\dA-Z(])/g, (m, w) => FULL[w.toLowerCase()] || m).replace(/\u00a0/g, ' ');

  // what a label that has no number yet stands on: "Lemma 1", "Section The Bound"
  function labelled(key) {
    const at = ORDER.find((s) => !s.removed && s.src && s.src.includes(`\\label{${key}}`));
    if (!at || !at.el) return '';
    const before = at.src.slice(0, at.src.indexOf(`\\label{${key}}`));
    if (/\\begin\{(equation|align|gather|multline|flalign|alignat|eqnarray)\}(?![^]*\\end\{\1\})/.test(before)) return 'the equation';
    if (at.kind === 'heading') return `the section ${at.edit.textContent.trim()}`;
    const cap = at.el.querySelector('.capnum'), thm = at.edit && at.edit.querySelector('.thmhead');
    if (cap) return full(cap.textContent.trim()).replace(/[.:]\s*$/, '');
    if (thm) return thm.textContent.replace(/\s*[(.].*$/s, '').trim();
    // a \label on the line after its heading
    const prev = ORDER[ORDER.indexOf(at) - 1];
    return prev && prev.kind === 'heading' && !before.trim() ? `the section ${prev.edit.textContent.trim()}` : '';
  }
  // "Lemma 3", "equation 2"; said: the text before it, which may name the kind already
  SAY.ref = (c, said) => {
    const text = full(c.textContent.trim()), named = /\b(equations?|eqs?\.?|\(?in)\s*$/i.test(said) && /\b(equations?|eqs?\.?)\s*$/i.test(said);
    if (/\?\?/.test(text)) {
      const keys = ((/\{([^{}]*)\}\s*$/.exec(c.dataset.src || '') || [])[1] || '').split(',').map((k) => k.trim()).filter(Boolean);
      const names = keys.map((k) => labelled(k) || 'a reference that leads nowhere');
      const kind = (/([A-Za-z]+)\s*$/.exec(said) || [])[1];
      const cut = names.map((n) => (/^(sections?|chapters?|appendix|appendices|sec|subsections?)$/i.test(kind || '') ? n.replace(/^the section /, '') : n)).map((n) => (kind && n.toLowerCase().startsWith(kind.toLowerCase() + ' ') ? n.slice(kind.length + 1) : n));
      const last = cut.pop();
      return cut.length ? `${cut.join(', ')} and ${last}` : last || 'a reference that is still empty';
    }
    const eq = /^\((.+)\)$/.exec(text);
    return eq ? (named ? '' : 'equation ') + eq[1] : text.replace(/\((\d[\w.]*)\)/g, '$1').replace(/(\d)\s*[–-]\s*(?=\d)/g, '$1 to ');
  };

  // the surnames of an entry, as \cite{..} knows them
  function authors(key) {
    const info = (DOC.aux.citeinfo || {})[key] || {}, entry = String((DOC.bib || {})[key] || '');
    const clean = (t) => t.replace(/\\[a-zA-Z]+\s*|[{}]/g, '').replace(/~/g, ' ').trim();
    if (info.author) return clean(info.author).replace(/\bet al\.?/, 'and others');
    const first = clean(entry).split(/[.:]\s|,\s(?=[A-Z][a-z]+ [a-z])/)[0];
    const names = first.split(/,?\s+and\s+|,\s*/).map((n) => n.trim()).filter((n) => /^\p{Lu}[\p{L}.'\- ]+$/u.test(n) && !/^(\p{Lu}\.\s*)+$/u.test(n)).map((n) => n.split(/\s+/).pop());
    if (names.length && names.length < 12) return names.length > 2 ? `${names[0]} and others` : names.join(' and ');
    return '';
  }
  // a sentence ended here; "et al." and "Fig." end none
  const ended = (said) => /[.!?]\s*$/.test(said) && !ABBREV.test(said.trim());
  // what a command of the paper prints for its authors only: \todoada{...}
  const NOTED = { texts: [], names: new Map() };
  SAY.isNote = (src) => {
    const name = (/^\\([A-Za-z@]+)/.exec(src) || [])[1];
    if (!name) return false;
    const texts = Object.values(FILES || {}).map((f) => f.text);
    if (texts.length !== NOTED.texts.length || texts.some((t, i) => t !== NOTED.texts[i])) { NOTED.texts = texts; NOTED.names = CO.noteCommands(); }
    return NOTED.names.has(name);
  };
  // Briefly: "citing Bellare and Rogaway"; "cited" where the sentence names them
  SAY.cite = (c, said) => {
    if (!SPEECH.reads('citations')) return '';
    const src = c.dataset.src || '', keys = ((/\{([^{}]*)\}\s*$/.exec(src) || [])[1] || '').split(',').map((k) => k.trim()).filter(Boolean);
    if (/^\\(citet|textcite|citealt|citeauthor|citeyear|citeyearpar)\b/i.test(src)) return c.textContent.replace(/\s*\[[^\]]*\]/g, '').replace(/[()]/g, '').trim() || 'cited';
    if (!keys.length) return ', a citation that is still empty,';
    const names = keys.map(authors), recent = said.slice(-160);
    // "As [3] shows": the citation is a word of the sentence
    if (/\b(as|by|in|of|see|from|with|to|following|since|and|e\.g\.,?|cf\.)[\s\u00a0]*$/i.test(said) || !said.trim() || ended(said)) return names.every(Boolean) ? names.join(' and ') : `the cited ${keys.length > 1 ? 'works' : 'work'}`;
    const known = names.filter(Boolean).filter((n) => !recent.includes(n.split(' ')[0]));
    if (names.some((n) => n && recent.includes(n.split(' ')[0]))) return ', cited,';
    if (!known.length) return keys.length > 1 ? `, citing ${count(keys.length, 'work')},` : ', cited,';
    const rest = keys.length - 1;
    return `, citing ${known[0]}${rest ? ` and ${count(rest, 'more work', 'more works')}` : ''},`;
  };
  // what LaTeX draws in a line of text, and commands the page does not know
  // after a full stop a footnote still belongs to the sentence before it (tidy takes the stop away)
  SAY.other = (c, said = '') => {
    const words = other(c);
    return c.classList.contains('fnote') && words && ended(said) ? words.replace(/,$/, '. ') : ` ${words} `;
  };
  const other = (c) => {
    const src = c.dataset.src || '', name = (/^\\([A-Za-z]+)/.exec(src) || [])[1] || '', env = name === 'begin' ? (/^\\begin\s*\{([^{}]*)\}/.exec(src) || [])[1] : '';
    if (c.classList.contains('fnote')) {
      const at = src.indexOf('{'), text = SPEECH.reads('footnotes') && at > 0 ? wordsOf(src.slice(at + 1, src.lastIndexOf('}'))).replace(/[.;:!?]+(?=\s|$)/g, ',').replace(/[,\s]+$/, '') : '';
      return text ? `, footnote: ${text}, end of the footnote,` : name === 'footnotetext' ? '' : ', with a footnote,';
    }
    if (/^tikz|^pgf|picture$/.test(env || name) || name === 'includegraphics') return 'a picture';
    if (/^tabular|^array/.test(env)) return 'a table';
    if (c.classList.contains('listing') || env === 'verbatim' || env === 'lstlisting') return 'a listing';
    if (c.classList.contains('inputfile') && !c.classList.contains('src')) return wordsOf(inlineText(src.slice(src.indexOf('{') + 1, -1)) || '');
    if (/^(index|vspace|label|input|include|newpage|clearpage|pagebreak|bibliography|bibliographystyle|maketitle|appendix|tableofcontents|vfill|bigskip|medskip|smallskip|noindent|par|centering|small|footnotesize|thispagestyle|setcounter|addtocounter|pagestyle|color|phantomsection|addcontentsline|markboth)$/.test(name)) return '';
    if (!c.classList.contains('snippet')) return '';
    if (/^(rowcolor|cellcolor|columncolor|rowcolors|arrayrulecolor|definecolor|colorlet|selectfont|fontsize|hyphenation|linebreak|xspace|protect|ignorespaces|unskip)$/.test(name)) return '';
    if (/^(textcolor|colorbox|fcolorbox|fbox|framebox|raisebox|resizebox|scalebox|parbox|rotatebox|mbox|makebox|hl|hbox|sout|uwave|uline)$/.test(name)) { const at = src.lastIndexOf('{', src.length - 2); return at > 0 ? wordsOf(src.slice(at + 1, -1)) : ''; }
    const inside = [...src.matchAll(/\{([^{}\\]*)\}/g)].map((m) => m[1].trim()).filter(Boolean).join(', ');
    return env ? `a block of ${env}` : `${name} ${inside}`.trim();
  };

  // ------------------------------------------------ games and tables

  // the words of a piece of LaTeX, as the page would show it
  function wordsOf(tex) {
    const s = el('span');
    try { renderTokens(L.tokenize(tex), s, {}); } catch (e) { return ''; }
    return speechMap(s).text.replace(/\s+/g, ' ').trim();
  }
  const maths = (tex) => (/\$|\\\(/.test(tex) ? wordsOf(tex) : mathSpeech('$' + tex + '$'));
  const gamesOf = (seg) => { try { return L.parseGames(seg.src) || []; } catch (e) { return []; } };
  const tablesOf = (seg) => { try { return L.parseTabulars(seg.src) || []; } catch (e) { return []; } };
  const full_ = (l) => l.content.trim() || /^(End|Else|Return)/.test(l.kind || '');
  function gameTitle(g) {
    if (g.title) return maths(g.title);
    const l = g.lines.find(full_);
    return l && /^Statex/.test(l.kind || '') && /\\(underline|textbf|text)/.test(l.content) ? wordsOf(l.content) : '';
  }
  function gameLine(l, proc) {
    const kind = l.kind || '', text = l.content.trim() ? (proc ? maths(l.content.replace(/\\\\\s*$/, '')) : wordsOf(l.content)) : '';
    if (l.raw && !l.content) return '';
    if (/^(End|end)/.test(kind)) return `end of the ${kind.slice(3).toLowerCase() || 'block'}`;
    const lead = { If: 'if', ElsIf: 'else if', Else: 'else', For: 'for', ForAll: 'for all', While: 'while', Return: 'return', Until: 'until', Repeat: 'repeat', Require: 'requires', Ensure: 'ensures', Comment: 'comment:', Procedure: 'procedure', Function: 'function', Loop: 'repeat' }[kind] || '';
    return `${lead} ${/^(If|ElsIf|While|Until)$/.test(kind) ? text.replace(' in ', ' is in ') : text}${/^(If|ElsIf)$/.test(kind) ? ', then:' : /^(For|ForAll|While)$/.test(kind) ? ', do:' : ''}`.trim();
  }
  const lines = (g) => { const t = gameTitle(g), l0 = !g.title && t ? g.lines.find(full_) : null; return g.lines.filter((l) => l !== l0).map((l) => gameLine(l, g.kind === 'proc')).filter(Boolean); };
  const cells = (row) => row.cells.map((c) => wordsOf(c.content.trim()).replace(/[.;]\s*$/, ''));
  const headOf = (rows) => rows.length > 1 && /rule|hline/.test(rows[1].lead || '');
  const filled = (t) => t.rows.filter((r) => !r.empty && r.cells.some((c) => c.content.trim()));

  // One sentence before the caption: "Figure 1, with two games: G 0 and G 1."
  SAY.figure = (seg) => {
    const cap = seg.el.querySelector('.capnum'), num = cap ? full(cap.textContent.trim()).replace(/[.:]\s*$/, '') : seg.kind === 'table' ? 'A table' : 'A figure';
    const games = gamesOf(seg), tabs = seg.kind === 'table' || !games.length ? tablesOf(seg) : [];
    if (games.length) {
      const isGame = games.some((g) => /game|\\G\b|\\mathsf\{(G|IND|Exp)|experiment/i.test((g.title || '') + g.lines.slice(0, 3).map((l) => l.content).join(' ')));
      return `${num}, with ${isGame ? count(games.length, 'game') : count(games.length, 'algorithm')}.`;
    }
    if (tabs.length) { const rows = filled(tabs[0]); const head = headOf(rows); return `${num}, ${tabs.length > 1 ? `with ${count(tabs.length, 'table')}` : `with ${count(rows.length - (head ? 1 : 0), 'row')} and ${count(Math.max(0, ...rows.map((r) => r.cells.length)), 'column')}`}.`; }
    return `${num}${cap && !/tikz|includegraphics/.test(seg.src) ? '' : ', a picture'}.`;
  };
  SAY.canRead = (seg) => !!seg && (seg.kind === 'figure' || seg.kind === 'table') && (gamesOf(seg).length > 0 || tablesOf(seg).length > 0);
  // Line by line, when the author asked for it
  SAY.readOut = (seg) => {
    const out = [], games = gamesOf(seg);
    for (const [i, g] of games.entries()) {
      out.push(`${gameTitle(g) || (games.length > 1 ? `Part ${i + 1}` : 'The algorithm')}.`);
      out.push(...lines(g).map((l) => (/:$/.test(l) ? l : l + '.')));
    }
    if (!games.length) for (const t of tablesOf(seg)) {
      const rows = filled(t), head = headOf(rows) && cells(rows[0]);
      if (head) out.push(`The columns are ${head.filter(Boolean).join(', ')}.`);
      rows.slice(head ? 1 : 0).forEach((r, i) => out.push(`Row ${i + 1}: ${cells(r).map((c, k) => (c ? (head && head[k] && r.cells.length === head.length && k > 0 ? `${head[k]} ${c}` : c) : 'empty')).join(', ')}.`));
    }
    return out;
  };
}
