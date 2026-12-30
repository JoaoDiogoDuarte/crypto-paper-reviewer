// Writing in the formula box (formula.js) by the keyboard: a list that
// completes commands, a new macro defined where it is first used, and equations
// over several lines, with their numbers.
'use strict';

// ------------------------------------------------------- what LaTeX has

// The commands of maths that the list offers, with their sign where there is one.
const MATHS_NAMES = new Map(('alpha α beta β gamma γ delta δ epsilon ϵ varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ tau τ upsilon υ phi ϕ varphi φ chi χ psi ψ omega ω '
  + 'Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Phi Φ Psi Ψ Omega Ω '
  + 'le ≤ leq ≤ ge ≥ geq ≥ ne ≠ neq ≠ ll ≪ gg ≫ approx ≈ equiv ≡ sim ∼ simeq ≃ cong ≅ propto ∝ in ∈ notin ∉ ni ∋ subset ⊂ subseteq ⊆ supset ⊃ supseteq ⊇ cup ∪ cap ∩ setminus ∖ emptyset ∅ varnothing ∅ '
  + 'forall ∀ exists ∃ neg ¬ land ∧ lor ∨ wedge ∧ vee ∨ top ⊤ bot ⊥ oplus ⊕ otimes ⊗ odot ⊙ times × cdot ⋅ circ ∘ star ⋆ ast ∗ pm ± mp ∓ div ÷ '
  + 'to → gets ← leftarrow ← rightarrow → leftrightarrow ↔ Leftarrow ⇐ Rightarrow ⇒ Leftrightarrow ⇔ implies ⟹ iff ⟺ mapsto ↦ hookrightarrow ↪ '
  + 'ldots … cdots ⋯ dots … vdots ⋮ ddots ⋱ infty ∞ partial ∂ nabla ∇ ell ℓ hbar ℏ prime ′ mid ∣ nmid ∤ parallel ∥ perp ⊥ langle ⟨ rangle ⟩ lceil ⌈ rceil ⌉ lfloor ⌊ rfloor ⌋ '
  + 'sum ∑ prod ∏ int ∫ bigcup ⋃ bigcap ⋂ bigoplus ⨁ bigwedge ⋀ bigvee ⋁ '
  + 'Pr Pr log log ln ln exp exp max max min min sup sup inf inf lim lim gcd gcd deg deg det det dim dim ker ker arg arg bmod mod').split(' ').reduce((a, x, i, all) => (i % 2 ? a : [...a, [x, { sign: all[i + 1], args: 0 }]]), []));
for (const [n, args] of Object.entries({ frac: 2, dfrac: 2, tfrac: 2, binom: 2, sqrt: 1, mathsf: 1, mathcal: 1, mathbb: 1, mathbf: 1, mathrm: 1, mathit: 1, mathfrak: 1, mathtt: 1, boldsymbol: 1, text: 1, textsf: 1,
  operatorname: 1, overline: 1, underline: 1, widehat: 1, widetilde: 1, hat: 1, tilde: 1, bar: 1, vec: 1, dot: 1, underbrace: 1, overbrace: 1, stackrel: 2, overset: 2, underset: 2, substack: 1, pmod: 1,
  left: 0, right: 0, big: 0, Big: 0, bigl: 0, bigr: 0, quad: 0, qquad: 0, begin: 1 })) MATHS_NAMES.set(n, { sign: '', args });
const MATHS_ENVS = ['cases', 'aligned', 'gathered', 'array', 'matrix', 'pmatrix', 'bmatrix', 'vmatrix'];
// what LaTeX or a usual package has and KaTeX does not: never offered for defining
const LATEX_HAS = new Set(('label ref cref Cref eqref autoref pageref cite citep citet footnote intertext shortintertext si SI num qty unit mathlarger mathsmaller textsc textsl scalebox resizebox raisebox rotatebox makebox framebox parbox '
  + 'nicefrac sfrac mathds mathbbm bm ensuremath xspace hspace vspace hfill hphantom vphantom smash relax protect nonumber notag tag color textcolor colorbox cellcolor multicolumn hline cline noalign leavevmode displaystyle '
  + 'allowbreak nobreak allowdisplaybreaks displaybreak qedhere qed lefteqn mathchoice newline par item begin end limits nolimits left right middle sample pcreturn tikz node draw path includegraphics input over atop above').split(' '));

const UNKNOWN = { cache: new Map(), later: new Set(), mine: new Map(), adding: [] };
const isDefinition = (n) => new RegExp('(?:command|commandx|Operator|let|def|Delimiter\\w*|Command|MathSymbol)\\*?\\s*\\{?\\s*\\\\' + n + '(?![A-Za-z])');
function commandKnown(n) {
  const name = '\\' + n;
  // one defined here, and taken back by an undo since
  if (UNKNOWN.mine.has(n) && !UNKNOWN.adding.some((d) => d.n === n)) {
    commit();
    if (!Object.values(FILES).some((f) => isDefinition(n).test(f.text || ''))) {
      if (DOC.macros[name] === UNKNOWN.mine.get(n)) { delete DOC.macros[name]; KATEX_CACHE.clear(); }
      UNKNOWN.mine.delete(n);
    }
  }
  if (LATEX_HAS.has(n) || MATHS_NAMES.has(n) || Object.prototype.hasOwnProperty.call(katexMacros(), name)) return true;
  let has = UNKNOWN.cache.get(n);
  if (has === undefined) {
    has = true;
    try { katex.__parse(name, { throwOnError: true, strict: false }); } catch (e) { has = !/Undefined control sequence/.test(e.message); }
    UNKNOWN.cache.set(n, has);
  }
  if (has) return true;
  // a command that the paper uses elsewhere is one of a package or a style
  const used = new RegExp('\\\\' + n + '(?![A-Za-z])');
  return !UNKNOWN.later.has(n) && Object.values(FILES).some((f) => used.test(f.text || ''));
}
// The commands of a formula that nobody defines: [{ n, at, args }], each once.
function unknownCommands(text, caret = -1) {
  const out = new Map();
  for (const m of text.matchAll(/%[^\n]*|\\(?:([A-Za-z]+)|[^])/g)) {
    if (!m[1] || m.index + m[0].length === caret || commandKnown(m[1])) continue;
    let args = 0, i = m.index + m[0].length;
    while (text[i] === '{' && args < 9) { const e = L.groupEnd(text, i); if (e < 0) break; args++; i = e; }
    const had = out.get(m[1]);
    if (had) { had.args = Math.max(had.args, args); had.all.push(m.index); } else out.set(m[1], { n: m[1], at: m.index, to: i, args, all: [m.index] });
  }
  return [...out.values()];
}

// The line of a new macro goes after the last definition of the preamble: in
// main.tex, or in the file of notation that its preamble reads.
function macroIntoPreamble(line) {
  const DEF = /^[ \t]*\\(?:(?:re|provide)?newcommand|providecommand|DeclareMathOperator|DeclarePairedDelimiter|def)(?![A-Za-z])/gm;
  const lastDef = (text) => {
    let end = -1;
    for (const m of text.matchAll(DEF)) {
      const before = text.slice(0, m.index), depth = before.replace(/%.*$/gm, '').replace(/\\[^A-Za-z]/g, '');
      if (depth.split('{').length !== depth.split('}').length || (before.match(/\\if(?![A-Za-z]*\{)[A-Za-z@]*/g) || []).length > (before.match(/\\fi(?![A-Za-z])/g) || []).length) continue;
      let i = m.index + m[0].length;
      for (;;) {      // to the end of its last group
        const g = /^[^\n{}]*(?=\{)/.exec(text.slice(i));
        if (!g) break;
        const e = L.groupEnd(text, i + g[0].length);
        if (e < 0) break;
        i = e;
      }
      const nl = text.indexOf('\n', i);
      end = nl < 0 ? text.length : nl;
    }
    return end;
  };
  const into = (s) => {
    const text = s.patched !== undefined ? s.patched : s.src, end = lastDef(text);
    if (end < 0) return false;
    s[s.patched !== undefined ? 'patched' : 'src'] = text.slice(0, end) + '\n' + line + text.slice(end);
    return true;
  };
  const front = (FILES[DOC.main].segs || []).filter((s) => s.kind === 'hidden');
  for (const s of [...front].reverse()) if (into(s)) return DOC.main;
  const names = [...front.map((s) => s.src).join('\n').matchAll(/^[^%\n]*\\(?:input|include)\s*\{([^{}]+)\}/gm)].map((m) => m[1].trim().replace(/^\.\//, ''));
  for (const n of names.reverse()) {
    const file = [n, n + '.tex'].find((x) => FILES[x]);
    if (!file) continue;
    const f = FILES[file];
    if (f.segs) { if ([...f.segs].reverse().some((s) => !s.removed && into(s))) { f.text = f.segs.map((s) => (s.removed ? '' : segSource(s, []))).join(''); return file; } } else {
      const o = { src: f.text };
      if (into(o)) { f.text = o.src; return file; }
    }
  }
  return intoPreamble(line, /\\usepackage/) ? DOC.main : '';
}

// ------------------------------------------------------ lines and numbers

// The parts of a line outside of braces and \begin … \end: what stands where
function lineMarks(row) {
  let depth = 0, amp = false, rel = -1;
  const REL = /^(?:[=<>]|:=|\\(?:leq?|geq?|leqslant|geqslant|neq?|approx|equiv|simeq|sim|cong|propto|ll|gg|coloneqq|triangleq|stackrel|overset|not|gets|leftarrow|iff|implies|Leftrightarrow|Rightarrow|Longrightarrow|subseteq|subset)(?![A-Za-z]))/;
  for (let i = 0; i < row.length;) {
    const s = row.slice(i), m = /^(?:%[^\n]*|\\begin\s*\{[^}]*\}|\\end\s*\{[^}]*\}|\\label\s*\{[^}]*\}|:=|\\(?:[A-Za-z]+|[^])|[^])/.exec(s)[0];
    if (!depth && rel < 0 && REL.test(s)) rel = i;
    if (!depth && m === '&') amp = true;
    if (/^\\begin/.test(m) || /^(?:[{([]|\\\{|\\langle|\\lceil|\\lfloor)$/.test(m)) depth++;
    else if (/^\\end\b/.test(m) || /^(?:[})\]]|\\\}|\\rangle|\\rceil|\\rfloor)$/.test(m)) depth = Math.max(0, depth - 1);
    i += m.length;
  }
  return { amp, rel };
}
// Lines written one under the other, aligned at their first relation; one
// without a relation starts there.  Lines without any relation stay as they are.
function alignLines(text) {
  const rows = displayRows(text.replace(/\s*\\\\\s*$/, ''));
  if (rows.length < 3) return rows.join('');
  const marks = rows.map((r, i) => (i % 2 ? null : lineMarks(r)));
  if (!marks.some((m) => m && (m.amp || m.rel >= 0))) return rows.join('');
  return rows.map((r, i) => {
    if (i % 2 || marks[i].amp || !r.trim()) return r;
    const at = marks[i].rel >= 0 ? marks[i].rel : /^\s*/.exec(r)[0].length;
    return r.slice(0, at) + '&' + (marks[i].rel < 0 && i ? '\\quad ' : '') + r.slice(at);
  }).join('');
}
// The formula with one number, or with none (its label goes too).
function numberFormula(src, on, key = '') {
  const p = formulaParts(src);
  if (p.kind === 'inline' || p.kind === 'whole') return src;
  const many = p.inner ? p.inner : p.kind === 'env' && /^(align|gather|flalign|eqnarray|alignat)/.test(p.env) ? (/^gather/.test(p.env) ? 'gathered' : 'aligned') : '';
  const text = formulaText(p).replace(/\s*\\(?:nonumber|notag)(?![A-Za-z])/g, '').replace(on ? /$^/ : /\s*\\label\{[^{}]*\}/g, '');
  const set = (t, by) => t.split('\n').map((l) => (l.trim() ? by + l : l)).join('\n');
  if (on) {
    const lab = key ? `\\label{${key}}` : '';
    if (!many) return `\\begin{equation}${lab}\n  ${set(text, '  ').trimStart()}\n\\end{equation}`;
    return `\\begin{equation}${lab}\n  \\begin{${many}}\n${set(text, '    ')}\n  \\end{${many}}\n\\end{equation}`;
  }
  if (!many) return `\\[\n${set(text, '  ')}\n\\]`;
  const env = many === 'gathered' ? 'gather*' : 'align*';
  return `\\begin{${env}}\n${set(text, '  ')}\n\\end{${env}}`;
}
const hasNumber = (src) => { const p = formulaParts(src); return p.kind === 'env' && !/\*$|^(displaymath|math)$/.test(p.env); };

// ------------------------------------------------------------- in the box

{
  const FX = FORMULA_BOX, box = $('#drawer'), ta = $('#drawer-src');
  const insert = (t) => document.execCommand('insertText', false, t);
  const caretBox = (at) => { const p = textAreaPoint(ta, at); return { x: p.x - 4 - ta.scrollLeft, y: p.top, h: p.h }; };

  // the list of commands -------------------------------------------------
  const own = (n) => { const d = (DOC.macros || {})['\\' + n]; return typeof d === 'string' ? d : undefined; };
  const argsOf = (n) => { const d = own(n); return d === undefined ? (MATHS_NAMES.get(n) || {}).args || 0 : Math.max(0, ...[...d.matchAll(/#(\d)/g)].map((m) => +m[1])); };
  function word() {
    const a = ta.selectionStart, v = ta.value;
    if (a !== ta.selectionEnd) return null;
    let m = /\\begin\{([a-z]*)$/.exec(v.slice(0, a));
    if (m) return { env: true, from: a - m[1].length, q: m[1] };
    m = /(\\+)([A-Za-z]+)$/.exec(v.slice(0, a));
    return m && m[1].length % 2 && !/[A-Za-z]/.test(v[a] || '') ? { from: a - m[2].length, q: m[2] } : null;
  }
  function names(q) {
    const used = compNames().macros, ql = q.toLowerCase(), out = [];
    for (const n of new Set([...Object.keys(DOC.macros || {}).map((k) => k.slice(1)), ...MATHS_NAMES.keys()])) {
      const low = n.toLowerCase(), at = low.indexOf(ql);
      if (!/^[A-Za-z]+$/.test(n) || at < 0 || (at && q.length < 3)) continue;
      out.push({ n, r: (n === q ? 1e6 : 0) + (n.startsWith(q) ? 4e4 : at ? 0 : 2e4) + (own(n) !== undefined ? 1000 : 0) + Math.min(900, (used.get(n) || 0) * 5) - n.length / 100 });
    }
    return out.sort((x, y) => y.r - x.r).slice(0, 7).map((o) => o.n);
  }
  const shut = () => { if (LIST.open && LIST.o.cls === 'fx-list') closeList(); };
  function complete() {
    const w = word();
    if (!w) return shut();
    const all = w.env ? MATHS_ENVS.filter((n) => n.startsWith(w.q)) : names(w.q);
    if (!all.length || (all.length === 1 && all[0] === w.q && !w.env && !argsOf(w.q))) return shut();
    const had = LIST.open && LIST.o.cls === 'fx-list' && LIST.o.moved && LIST.rows[LIST.active].n, keep = had ? all.indexOf(had) : -1;
    // above the line; without room there, under the box: never over its keys
    // (from the second line on under the box too, where there is room: above it would hide the line before)
    const low = box.querySelector('.fx-foot').getBoundingClientRect().bottom, tall = Math.min(all.length, 8) * 30 + 20;
    const up = caretBox(w.from).y - all.length * 30 - 20 > chromeBottom() && !(ta.value.slice(0, w.from).includes('\n') && low + tall < innerHeight);
    const place = (c) => (up ? c : { x: c.x, y: c.y, h: Math.max(c.h, box.querySelector('.fx-foot').getBoundingClientRect().bottom - c.y) });
    openList({ id: 'fx', cls: 'fx-list', up, at: () => place(caretBox(w.from - (w.env ? 7 : 1))), active: Math.max(0, keep), moved: keep >= 0,
      rows: all.map((n) => ({ n, label: (w.env ? '' : '\\') + n, sub: w.env ? '' : own(n) !== undefined ? own(n).slice(0, 40) : (MATHS_NAMES.get(n) || {}).sign || '' })),
      key: (e) => {
        if (/^Arrow(Up|Down)$/.test(e.key) && !e.altKey && !e.ctrlKey) LIST.o.moved = true;
        // a command that is complete: Enter is for the formula
        if (e.key === 'Enter' && (e.shiftKey || e.ctrlKey || (!LIST.o.moved && !w.env && commandKnown(word() ? word().q : '')))) closeList();
      },
      pick: (row) => take(w, row.n) });
  }
  function take(w, n) {
    closeList();
    const v = ta.value, a = ta.selectionStart;
    if (w.env) {
      const more = /^\s*\S/.test(v.slice(a + (v[a] === '}' ? 1 : 0))), sep = FX.inline ? ' ' : '\n', ind = FX.inline ? '' : /^[ \t]*/.exec(v.slice(v.lastIndexOf('\n', a - 1) + 1))[0];
      const head = n + '}' + (n === 'array' ? '{cc}' : '') + sep + (FX.inline ? '' : ind + '  ');
      ta.setSelectionRange(w.from, a + (v[a] === '}' ? 1 : 0));
      insert(head + sep + ind + `\\end{${n}}` + (more && !FX.inline ? '\n' : ''));
      ta.setSelectionRange(w.from + head.length, w.from + head.length);
      return;
    }
    const args = /^\s*\{/.test(v.slice(a)) ? 0 : argsOf(n);
    ta.setSelectionRange(w.from, a);
    insert(n + '{}'.repeat(args));
    if (args) ta.setSelectionRange(w.from + n.length + 1, w.from + n.length + 1);
    if (n === 'begin') complete(); else shut();
  }
  ta.addEventListener('input', (e) => {
    if (!inPlace()) return;
    if (/^insertText|^deleteContentBackward/.test(e.inputType) && (LIST.open || e.inputType === 'insertText')) complete(); else shut();
    waves();
  });
  ta.addEventListener('blur', shut);

  // a command nobody defines -----------------------------------------------
  const marks = el('div', 'fx-waves'), def = el('div', 'fx-def'), said = el('div', 'fx-def-say'), line = el('input', 'fx-def-line'), like = el('span', 'fx-def-like'), foot = el('div', 'fx-def-foot'), where = el('span');
  marks.setAttribute('aria-hidden', 'true');
  line.type = 'text'; line.spellcheck = false; line.autocomplete = 'off';
  for (const [k, t] of [['↵', 'define'], ['Tab', 'next'], ['Esc', 'not now']]) { const s = el('span', 'fx-key'); s.append(el('kbd', '', k), ' ' + t); foot.append(s); }
  const under = el('div', 'fx-def-under');
  where.setAttribute('role', 'status');
  const shows = el('span', 'fx-def-shows'); shows.append(where, like);
  under.append(shows, foot);
  def.append(said, line, under);
  def.hidden = true;
  box.append(marks, def);
  let now = null;       // the command being defined
  function waves() {
    marks.textContent = '';
    if (!inPlace()) return;
    const v = ta.value;
    if (!v.includes('\\')) return;
    const b = box.getBoundingClientRect(), t = ta.getBoundingClientRect();
    for (const u of unknownCommands(v, now ? -1 : ta.selectionStart)) {
      for (const at of u.all) {
        const p = caretBox(at), q = caretBox(at + u.n.length + 1);
        if (q.y !== p.y || p.x + 4 < t.left - 1 || q.x + 4 > t.right + 1) continue;
        const m = el('span', 'fx-wave');
        m.style.left = p.x + 4 - b.left - box.clientLeft + 'px';
        m.style.top = p.y + p.h - 4 - b.top - box.clientTop + 'px';
        m.style.width = q.x - p.x + 'px';
        marks.append(m);
      }
    }
  }
  const DEF_LINE = (n) => new RegExp('^\\\\newcommand\\{\\\\' + n + '\\}(?:\\[([1-9])\\])?\\{([^]*)\\}$');
  function read() {
    const m = DEF_LINE(now.n).exec(line.value.trim());
    if (!m) return { why: `the line starts with \\newcommand{\\${now.n}}` };
    const args = +(m[1] || 0), body = m[2].trim(), most = Math.max(0, ...[...body.matchAll(/(?:^|[^\\])#(\d)/g)].map((x) => +x[1]));
    if (!body) return { why: '', empty: true };
    if (brokenBalance('', body)) return { why: 'a brace is missing or too many' };
    if (new RegExp('\\\\' + now.n + '(?![A-Za-z])').test(body)) return { why: `\\${now.n} cannot use itself` };
    if (most > args) return { why: `#${most} needs [${most}] after the name` };
    return { body, line: `\\newcommand{\\${now.n}}${args ? `[${args}]` : ''}{${body}}` };
  }
  function look() {
    const r = read();
    like.textContent = '';
    where.textContent = r.why || (r.empty ? 'Goes to the preamble, after your other notation.' : 'Looks like');
    line.classList.toggle('wrong', !!r.why);
    if (r.body) {
      const use = ta.value.slice(now.at, now.to);
      try { katex.render(use, like, { throwOnError: false, maxExpand: katexLimit(use), strict: false, macros: { ...katexMacros(), ['\\' + now.n]: r.body } }); } catch (e) { like.textContent = ''; }
    }
    FX.place();
  }
  function openDef(u) {
    now = u;
    said.textContent = `\\${u.n} is not defined yet. Define it here.`;
    line.value = `\\newcommand{\\${u.n}}${u.args ? `[${u.args}]` : ''}{}`;
    line.setAttribute('aria-label', `Definition of \\${u.n}`);
    def.hidden = false;
    box.classList.add('defining');
    line.focus({ preventScroll: true });
    line.setSelectionRange(line.value.length - 1, line.value.length - 1);
    look(); waves(); FX.show();
  }
  function shutDef() { def.hidden = true; now = null; box.classList.remove('defining'); }
  // Enter or $ in the box: what is not defined first, then the formula is done
  FX.done = () => {
    const v = ta.value;
    shut();
    if (v.trim() && v !== FX.was && !brokenBalance('', v)) {
      const u = unknownCommands(v).find((x) => !(FX.skip || []).includes(x.n));
      if (u) { openDef(u); return; }
    }
    shutDef();
    FX.leave();
  };
  const back = () => { shutDef(); ta.focus({ preventScroll: true }); FX.done(); };
  line.addEventListener('input', look);
  line.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); }, v = line.value, a = line.selectionStart, b = line.selectionEnd;
    e.stopPropagation();
    if (e.key === 'Enter') {
      stop();
      const r = read();
      if (!r.body) { where.textContent = r.why || 'Write what it stands for, or Esc'; return; }
      DOC.macros['\\' + now.n] = r.body;
      UNKNOWN.mine.set(now.n, r.body);
      UNKNOWN.adding.push({ n: now.n, line: r.line });
      UNKNOWN.later.delete(now.n);
      KATEX_CACHE.clear();
      back();
    } else if (e.key === 'Escape') {
      stop();
      UNKNOWN.later.add(now.n);
      (FX.skip = FX.skip || []).push(now.n);
      back();
    } else if (e.key === 'Tab') {     // the empty braces, the number of arguments, what it stands for
      stop();
      const m = /^\\newcommand\{\\[A-Za-z]+\}(\[(\d)\])?\{/.exec(v), parts = [];
      if (!m) return;
      if (m[1]) parts.push([m[0].length - 3, m[0].length - 2]);
      for (const x of v.slice(0, -1).matchAll(/\{\}/g)) if (x.index >= m[0].length) parts.push([x.index + 1, x.index + 1]);
      parts.push([v.length - 1, v.length - 1]);
      const at = e.shiftKey ? [...parts].reverse().find((p) => p[1] < a) || parts[parts.length - 1] : parts.find((p) => p[0] > b || (p[0] === b && p[0] !== a)) || parts[0];
      line.setSelectionRange(...at);
    } else if (e.key === '$') {        // (the second $ of $$)
      stop();
    } else if (e.key === '{' && plainKey(e) && v[a - 1] !== '\\') {
      stop();
      const inner = v.slice(a, b);
      insert('{' + inner + '}');
      line.setSelectionRange(a + 1, a + 1 + inner.length);
    } else if (e.key === '}' && a === b && v[a] === '}' && a < v.length - 1) { stop(); line.setSelectionRange(a + 1, a + 1); }
  });

  // several lines --------------------------------------------------------
  const rowsAt = (v, at) => {      // the lines of the equation, and which one the cursor is in
    const rows = displayRows(v);
    let n = 0, i = 0;
    while (i < rows.length - 1 && n + rows[i].length < at) n += rows[i++].length;
    return { rows, i: i % 2 ? i + 1 : i };
  };
  const inside = (v, at) => { let d = 0; for (const m of v.slice(0, at).matchAll(/\\(begin|end)\s*\{|\\[^]/g)) d += m[1] === 'begin' ? 1 : m[1] ? -1 : 0; return d > 0; };
  FX.newLine = () => {
    const v = ta.value, a = ta.selectionStart, before = v.slice(0, a);
    const had = /(^|[^\\])(\\\\)+(\[[^\]]*\])?\s*$/.test(before), deep = inside(v, a);
    if (!before.trim()) return;
    if (!deep) FX.lined = true;
    const ind = /^[ \t]*/.exec(v.slice(v.lastIndexOf('\n', a - 1) + 1))[0];
    const gap = /[ \t]*$/.exec(before)[0].length;
    ta.setSelectionRange(a - gap, ta.selectionEnd);
    insert((had ? '' : ' \\\\') + '\n' + ind);
    FX.show();
  };
  const plainSource = FX.source;
  FX.source = (text) => plainSource(FX.lined ? alignLines(text) : text);
  function moveLine(by) {
    const v = ta.value, { rows, i } = rowsAt(v, ta.selectionStart), j = i + 2 * by;
    if (rows.length < 3 || j < 0 || j >= rows.length || !rows[j].trim() || !rows[i].trim()) return;
    const start = rows.slice(0, i).join('').length, off = Math.max(0, ta.selectionStart - start - /^\s*/.exec(rows[i])[0].length);
    const cut = (r) => /^(\s*)([^]*?)(\s*)$/.exec(r), x = cut(rows[i]), y = cut(rows[j]);
    rows[i] = x[1] + y[2] + x[3]; rows[j] = y[1] + x[2] + y[3];
    const at = rows.slice(0, j).join('').length + y[1].length + Math.min(off, x[2].length);
    ta.setSelectionRange(0, v.length);
    insert(rows.join(''));
    ta.setSelectionRange(at, at);
    shut();
  }
  // the number of the equation, on or off
  function switchNumber() {
    const src = FX.source(ta.value), on = !hasNumber(src);
    if (!ta.value.trim()) return;
    if (!on) {
      const keys = [...src.matchAll(/\\label\{([^{}]*)\}/g)].map((m) => m[1]);
      commit();
      const text = Object.values(FILES).map((f) => f.text || '').join('\n');
      const cited = keys.find((k) => [...text.matchAll(/\\[A-Za-z]*ref\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g)].some((m) => m[1].split(',').some((x) => x.trim() === k)));
      if (cited) { FX.told = 'The text refers to it, so it keeps its number'; FX.preview(); return; }
    }
    FX.src = numberFormula(src, on);
    const at = ta.selectionStart, was = ta.value;
    ta.value = formulaText(formulaParts(FX.src));
    ta.setSelectionRange(...(was === ta.value ? [at, at] : [ta.value.length, ta.value.length]));
    drawerWas = '\0';            // changed, though the text in the box may be the same
    FX.preview(); waves();
  }
  FX.say = () => { const t = FX.told; FX.told = ''; return t; };
  function menu() {
    const on = hasNumber(FX.source(ta.value));
    const act = { n: switchNumber, del: () => applyDrawer(true) };
    openList({ id: 'fxmenu', cls: 'fx-list fx-menu', up: ta.getBoundingClientRect().top - 90 > chromeBottom(), at: () => { const r = ta.getBoundingClientRect(); return { x: r.left, y: r.top, h: r.height }; },
      rows: [{ act: 'n', label: on ? 'No number' : 'Give it a number', hint: 'N' }, { act: 'del', label: 'Delete the equation', hint: 'Del' }],
      key: (e) => {
        const k = !e.ctrlKey && !e.altKey && !e.metaKey && (e.key.toLowerCase() === 'n' ? 'n' : e.key === 'Delete' ? 'del' : '');
        if (k) { closeList(); act[k](); return true; }
        if (e.key.length === 1) closeList();
        return false;
      },
      pick: (row) => { closeList(); act[row.act](); } });
  }

  // its keys, before those of formula.js -----------------------------------
  const key = FX.key;
  FX.key = (e) => {
    const alone = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.getModifierState('AltGraph'), v = ta.value, a = ta.selectionStart;
    if (e.isComposing) return false;
    if (!FX.inline && alone && e.key === 'Enter') { shut(); menu(); return true; }
    if (!FX.inline && alone && /^Arrow(Up|Down)$/.test(e.key)) { moveLine(e.key === 'ArrowUp' ? -1 : 1); return true; }
    // \\ typed at the end of a line, then Enter
    if (!FX.inline && e.key === 'Enter' && plainKey(e) && !e.shiftKey && a === ta.selectionEnd && /(^|[^\\])(\\\\)+[ \t]*$/.test(v.slice(0, a)) && v.slice(0, a).trim() !== '\\\\') { FX.newLine(); return true; }
    return key(e);
  };
  const open = FX.open, closed = FX.closed, place = FX.place;
  FX.open = (...a) => { FX.lined = false; FX.skip = []; FX.told = ''; UNKNOWN.adding = []; shutDef(); open(...a); waves(); };
  FX.closed = () => {
    shut(); shutDef(); marks.textContent = '';
    // left with Esc: what was defined for it goes
    for (const d of UNKNOWN.adding) { delete DOC.macros['\\' + d.n]; UNKNOWN.mine.delete(d.n); }
    if (UNKNOWN.adding.length) { UNKNOWN.adding = []; KATEX_CACHE.clear(); }
    closed();
  };
  FX.place = () => { place(); if (inPlace()) waves(); };

  // The formula goes into the text (applyDrawer, after its step of undo is
  // taken): its new macros and the package of its environment go in the preamble.
  FX.before = (src) => {
    const all = UNKNOWN.adding, text = Object.values(FILES).map((f) => f.text || '').join('\n');
    UNKNOWN.adding = [];
    if (!FX.inline && !/^(?:amsart|amsbook|amsproc|acmart|iacrcc|iacrtrans|lipics.*|beamer|siamart.*)$/.test(paperClass()) && /\\begin\{(align|gather|multline|aligned|gathered|split|cases)\*?\}/.test(src)
        && !/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(?:amsmath|mathtools|empheq|cryptocode)\b|\\RequirePackage[^\n]*amsmath/.test(text)
        && !Object.keys(FILES).some((f) => /\.sty$/.test(f))) {
      if (intoPreamble('\\usepackage{amsmath}', /\\usepackage/)) toast(`Added \\usepackage{amsmath} to ${DOC.main}`);
    }
    if (!all.length) return;
    let file = '';
    for (const d of all) file = macroIntoPreamble(d.line) || file;
    toast(`Defined ${all.map((d) => '\\' + d.n).join(', ')} in ${file}`);
    // the other formulas that waited for it
    const re = new RegExp(`\\\\(?:${all.map((d) => d.n).join('|')})(?![A-Za-z])`);
    for (const c of document.querySelectorAll('#doc .chip.math')) {
      if (c === FX.chip || !re.test(c.dataset.src || '')) continue;
      c.classList.remove('viatex'); delete c.dataset.snip;
      typesetInto(c.dataset.src, c, c.classList.contains('display'));
    }
  };
}
