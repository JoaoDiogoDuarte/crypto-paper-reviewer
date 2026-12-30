// Symbols typed or pasted as single characters (≤, α, ℕ, 𝔽, −): pdfLaTeX stops
// at them, so the file gets the LaTeX an author would write.  A small formula
// written that way ("x ≤ y", "α ∈ ℤ") becomes one formula, not one per symbol.
'use strict';

const UNI_MATH = {
  '≤': 'le', '≥': 'ge', '≠': 'neq', '≈': 'approx', '≡': 'equiv', '∈': 'in', '∉': 'notin', '⊆': 'subseteq', '⊂': 'subset',
  '⊇': 'supseteq', '⊃': 'supset', '∪': 'cup', '∩': 'cap', '∀': 'forall', '∃': 'exists', '¬': 'neg', '∧': 'land', '∨': 'lor',
  '→': 'to', '←': 'gets', '↦': 'mapsto', '⇒': 'Rightarrow', '⇐': 'Leftarrow', '⇔': 'Leftrightarrow', '↔': 'leftrightarrow',
  '×': 'times', '⋅': 'cdot', '±': 'pm', '∓': 'mp', '∞': 'infty', '∑': 'sum', '∏': 'prod', '∅': 'emptyset', '⊕': 'oplus',
  '⊗': 'otimes', '⊥': 'bot', '⊤': 'top', '∘': 'circ', '∂': 'partial', '∇': 'nabla', '⟨': 'langle', '⟩': 'rangle', '≪': 'll', '≫': 'gg',
  'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'varepsilon', 'ϵ': 'epsilon', 'ζ': 'zeta', 'η': 'eta', 'θ': 'theta',
  'ι': 'iota', 'κ': 'kappa', 'λ': 'lambda', 'μ': 'mu', 'ν': 'nu', 'ξ': 'xi', 'π': 'pi', 'ρ': 'rho', 'σ': 'sigma', 'τ': 'tau',
  'υ': 'upsilon', 'φ': 'varphi', 'ϕ': 'phi', 'χ': 'chi', 'ψ': 'psi', 'ω': 'omega', 'Γ': 'Gamma', 'Δ': 'Delta', 'Θ': 'Theta',
  'Λ': 'Lambda', 'Ξ': 'Xi', 'Π': 'Pi', 'Σ': 'Sigma', 'Υ': 'Upsilon', 'Φ': 'Phi', 'Ψ': 'Psi', 'Ω': 'Omega',
  'ϑ': 'vartheta', 'ϱ': 'varrho', 'ς': 'varsigma', 'ϖ': 'varpi',
  '∼': 'sim', '≃': 'simeq', '≅': 'cong', '∝': 'propto', '∣': 'mid', '∤': 'nmid', '∥': 'parallel', '∖': 'setminus', '√': 'surd', '∫': 'int',
  '⊢': 'vdash', '⊨': 'models', '⊓': 'sqcap', '⊔': 'sqcup', '⊙': 'odot', '⊖': 'ominus', '⊊': 'subsetneq', '⊄': 'not\\subset', '⊈': 'nsubseteq', '∌': 'not\\ni', '∋': 'ni',
  '≔': 'mathrel{:=}', '≜': 'triangleq', '≺': 'prec', '≻': 'succ', '⋆': 'star', '∗': 'ast', '∙': 'bullet',
  '⌈': 'lceil', '⌉': 'rceil', '⌊': 'lfloor', '⌋': 'rfloor', '⋯': 'cdots', '⋮': 'vdots', '⋱': 'ddots',
  '↑': 'uparrow', '↓': 'downarrow', '⟶': 'longrightarrow', '⟵': 'longleftarrow', '⟹': 'Longrightarrow', '⟸': 'Longleftarrow', '⟺': 'Longleftrightarrow',
  '⇌': 'rightleftharpoons', '↪': 'hookrightarrow', '↠': 'twoheadrightarrow', '□': 'square', '■': 'blacksquare', '✓': 'checkmark', '∎': 'blacksquare', '▪': 'blacksquare', '◦': 'circ', '★': 'bigstar',
  'ℓ': 'ell', 'ℏ': 'hbar', '℘': 'wp', 'ℵ': 'aleph', 'ℜ': 'Re', 'ℑ': 'Im',
};
// ℕ, 𝔽, 𝒜, 𝔤, 𝐱, 𝖪: a letter in one of the alphabets of mathematics
const MATH_LETTERS = { ℂ: 'mathbb{C}', ℍ: 'mathbb{H}', ℕ: 'mathbb{N}', ℙ: 'mathbb{P}', ℚ: 'mathbb{Q}', ℝ: 'mathbb{R}', ℤ: 'mathbb{Z}',
  ℬ: 'mathcal{B}', ℰ: 'mathcal{E}', ℱ: 'mathcal{F}', ℋ: 'mathcal{H}', ℐ: 'mathcal{I}', ℒ: 'mathcal{L}', ℳ: 'mathcal{M}', ℛ: 'mathcal{R}', ℭ: 'mathfrak{C}', ℌ: 'mathfrak{H}', ℨ: 'mathfrak{Z}' };
const MATH_ALPHABETS = [[0x1d400, 0x1d433, 'mathbf'], [0x1d434, 0x1d467, ''], [0x1d468, 0x1d49b, 'boldsymbol'], [0x1d49c, 0x1d4cf, 'mathcal'], [0x1d4d0, 0x1d503, 'mathcal'],
  [0x1d504, 0x1d537, 'mathfrak'], [0x1d538, 0x1d56b, 'mathbb'], [0x1d56c, 0x1d59f, 'mathfrak'], [0x1d5a0, 0x1d5d3, 'mathsf'], [0x1d5d4, 0x1d607, 'mathsf'], [0x1d608, 0x1d66f, 'mathsf'],
  [0x1d670, 0x1d6a3, 'mathtt'], [0x1d7ce, 0x1d7d7, 'mathbf'], [0x1d7d8, 0x1d7e1, 'mathbb'], [0x1d7e2, 0x1d7ff, '']];
const UNI_MATH_RE = new RegExp('[' + Object.keys(UNI_MATH).join('') + Object.keys(MATH_LETTERS).join('') + '\u2212\u210e\u{1d400}-\u{1d7ff}\u2070\u2074-\u208e\u2090-\u209c\u2032-\u2034]', 'gu');
// x₁ and y²: subscripts and superscripts (¹ ² ³ alone print as they are)
const SUB_CHARS = '\u2080-\u208e\u2090-\u209c', SUP_CHARS = '\u2070\u00b9\u00b2\u00b3\u2074-\u207f\u2032-\u2034';

// One character as LaTeX inside a formula.
function mathSymbol(c) {
  if (UNI_MATH[c]) return '\\' + UNI_MATH[c];
  if (MATH_LETTERS[c]) return '\\' + MATH_LETTERS[c];
  if (c === '\u2212') return '-';
  if (/[\u2032-\u2034]/.test(c)) return primes(c);
  const plain = c.normalize('NFKC'), at = c.codePointAt(0);
  if (UNI_MATH[plain]) return '\\' + UNI_MATH[plain];
  const [, , font] = MATH_ALPHABETS.find(([a, b]) => at >= a && at <= b) || [0, 0, ''];
  // (the script capitals have no small letters in \mathcal, nor \mathbb digits)
  if (!font || (font === 'mathcal' || font === 'mathbb') && !/[A-Z]/.test(plain)) return plain;
  return '\\' + font + '{' + plain + '}';
}
// k\u2032 is k', and x\u2032\u00b2 is x'^2
function primes(s) {
  const n = s.normalize('NFKC'), up = n.replace(/\u2032/g, '').replace(/\u2212/g, '-');
  return "'".repeat(n.length - n.replace(/\u2032/g, '').length) + (up ? '^' + (up.length > 1 ? '{' + up + '}' : up) : '');
}
// The characters of a formula in a row: a space where a command would run into a letter.
function mathSource(s) {
  let out = '';
  // (𝔽𝑞 from a PDF has lost that its q stands lower)
  s = s.replace(/([𝔽ℤ])([𝑝𝑞𝑁])/gu, (_, a, b) => a + '_' + b);
  for (const [c] of s.matchAll(new RegExp('√(?:\\d+|\\p{Script=Latin})|[' + SUB_CHARS + ']+|[' + SUP_CHARS + ']+|.', 'gsu'))) {
    const small = (k) => { if (/[\u2032-\u2034]/.test(c)) return primes(c); const t = c.normalize('NFKC').replace(/\u2212/g, '-'); return k + (t.length > 1 ? '{' + t + '}' : t); };
    const x = c.length > 1 && c[0] === '√' ? '\\sqrt{' + c.slice(1) + '}'
      : new RegExp('^[' + SUB_CHARS + ']').test(c) ? small('_') : new RegExp('^[' + SUP_CHARS + ']').test(c) ? small('^') : mathSymbol(c);
    out += (/\\[A-Za-z]+$/.test(out) && /^[A-Za-z]/.test(x) ? ' ' : '') + x;
  }
  return out;
}

const MATH_RELS = '≤≥≠≈≡∈∉⊆⊂⊇⊃∪∩∧∨→←↦⇒⇐⇔↔×⋅±∓⊕⊗∘≪≫∼≃≅∝∣∤∥∖⊢⊨⊓⊔⊙⊖⊊⊄⊈∌∋≔≜≺≻⋆∗∙⟶⟵⟹⟸⟺⇌↪↠\u2212';
const MATH_RUN_RE = (() => {
  const all = UNI_MATH_RE.source.slice(1, -1), sym = `(?:(?![${MATH_RELS}✓□■∎▪★${SUB_CHARS}${SUP_CHARS}])[${all}])`;
  // a letter or a number that stands alone, or symbols in a row
  const small = `[${SUB_CHARS}${SUP_CHARS}]`;
  const atom = `(?:[∀∃¬\u2212] ?)*(?:√(?:\\d+|\\p{Script=Latin})(?!\\p{L})|(?:(?<![\\p{L}\\d\\\\_.])\\d+)?${sym}+|(?<![\\p{L}\\d\\\\_.'’])(?:\\p{Script=Latin}|\\d+(?:\\.\\d+)?)(?![\\p{L}\\d'’(\\\\{]))${small}*`;
  return new RegExp(`${atom}(?: ?[${MATH_RELS}=+] ?${atom})+|(?<![\\p{L}\\d\\\\_.])(?:\\p{Script=Latin}|\\d+)(?=${small}*[${SUB_CHARS}\u2070\u2074-\u207f\u2032-\u2034])${small}+|(?:[∀∃¬\u2212] ?)*(?:√(?:\\d+|\\p{Script=Latin})(?!\\p{L})|${sym}+)${small}*|\u2212(?:\\d+(?:\\.\\d+)?|\\p{Script=Latin}(?!\\p{L}))|${small}*[${SUB_CHARS}\u2070\u2074-\u207f]${small}*|[${all}]`, 'gu');
})();
// Text of the page (already escaped) with its symbols as formulas.  The
// characters in keep are the author's own and stay.
function symbolsToLatex(t, keep = '') {
  if (t.search(UNI_MATH_RE) < 0) return t;
  const one = (c) => (keep.includes(c) ? c : '$' + mathSymbol(c) + '$');
  // (don\u2032t: a prime that was meant as an apostrophe)
  if (!keep.includes('\u2032')) t = t.replace(/(?<=\p{L})\u2032(?=(?:t|s|m|d|ll|re|ve)(?!\p{L}))/gu, "'");
  return t.replace(MATH_RUN_RE, (run) => {
    if (run.search(UNI_MATH_RE) < 0) return run;             // "a = b" is the author's text
    if (keep && [...run].some((c) => keep.includes(c))) return run.replace(UNI_MATH_RE, one);
    return '$' + mathSource(run) + '$';
  });
}

// "$x_{1}$ $\le$ $y$", as a paste makes them piece by piece, is one formula.
function joinFormulas(src) {
  const REL = '(?:[=+-]|\\\\(?:le|leq|ge|geq|neq|approx|equiv|in|notin|subseteq|subset|supseteq|supset|cup|cap|to|gets|times|cdot|pm|oplus|otimes|circ|sim|cong|mid|setminus)(?![A-Za-z]))';
  const ends = new RegExp(REL + '\\s*$'), starts = new RegExp('^\\s*' + REL);
  const parts = src.split(/(\\\$|\\verb\*?([^A-Za-z\s]).*?\2|\$\$[^]*?\$\$|\$(?:\\[^]|[^$\\])+\$)/).filter((x, i) => i % 3 !== 2);
  const isMath = (x) => /^\$[^$]/.test(x || '');
  for (let i = 1; i + 2 < parts.length;) {
    const [a, gap, b] = parts.slice(i, i + 3);
    if (isMath(a) && isMath(b) && /^ ?$/.test(gap) && (ends.test(a.slice(1, -1)) || starts.test(b.slice(1, -1)))) parts.splice(i, 3, a.slice(0, -1) + (gap || (/\\[A-Za-z]+$/.test(a.slice(0, -1)) ? ' ' : '')) + b.slice(1));
    else i += 2;
  }
  return parts.join('');
}

// The commands of amssymb that a typed symbol can bring: the package is
// loaded when the paper does not have them yet.
const AMSSYMB_RE = /\\(?:mathbb|mathfrak|triangleq|nsubseteq|subsetneq|nmid|square|blacksquare|checkmark|twoheadrightarrow|bigstar)(?![A-Za-z])/;
function loadSymbols(text) {
  if (unicodeEngine()) return;
  const used = AMSSYMB_RE.exec(text) || AMSSYMB_RE.exec(mathSource((text.match(UNI_MATH_RE) || []).join('')));
  if (!used || paperClass() === 'acmart' || Object.values(FILES).some((f) => /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(?:amssymb|amsfonts|newtxmath|newpxmath|mathabx|unicode-math)\b/.test(f.text || ''))) return;
  const front = preambleSeg();
  const src = front && (front.patched !== undefined ? front.patched : front.src);
  if (!front || /\\usepackage\{amssymb\}/.test(src)) return;
  const i = src.lastIndexOf('\\begin{document}');
  if (i < 0) return;
  front.patched = src.slice(0, i) + '\\usepackage{amssymb}\n' + src.slice(i);
  front.touched = true;
  toast(`Added to the preamble: \\usepackage{amssymb}, for ${used[0]}`, 'ok');
}
// (a formula being typed in its own editor is not text of the page)
document.getElementById('doc').addEventListener('input', (e) => {
  if (e.data && !/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) loadSymbols(e.data);
});

// " typed in the text is an opening or a closing quote, by what stands before
// it (saved as `` and ''): LaTeX prints a plain " as a closing one always.  Not
// in a paragraph that has plain ones already (csquotes, a language of babel).
document.getElementById('doc').addEventListener('beforeinput', (e) => {
  if (e.inputType !== 'insertText' || e.data !== '"' || e.defaultPrevented || (MC.cursors && MC.cursors.length)) return;
  const s = getSelection(), n = s.focusNode, host = s.rangeCount && s.isCollapsed && editableAt(selRange());
  if (!host || !n || (n.nodeType === 1 ? n : n.parentElement).closest('code, pre, textarea, input, [data-hole]')) return;
  const seg = segOf(host);
  if (!seg || seg.kind === 'code' || /(?<!\\)"/.test(seg.src) || Object.values(FILES).some((f) => /\\(?:MakeOuterQuote|usepackage\s*\[[^\]]*german[^\]]*\]\s*\{babel\})/.test(f.text || ''))) return;
  const r = document.createRange();
  r.selectNodeContents(host); r.setEnd(n, s.focusOffset);
  const before = r.toString().replace(/[\u200b\ufeff]/g, '').slice(-1);
  e.preventDefault();
  document.execCommand('insertText', false, !before || /[\s\u00a0([{\u2014\u2013\u2018/]/.test(before) ? '\u201c' : '\u201d');
});

// A formula written in a box, with its symbols as commands (α in it stops
// pdfLaTeX just the same); those it had before stay.
function formulaSymbols(src, was = '') {
  if (unicodeEngine()) return src;
  const words = [...src.matchAll(/\\(?:text\w*|mbox)\s*\{[^{}]*\}/g)].map((m) => [m.index, m.index + m[0].length]);
  return src.replace(new RegExp('(?:' + UNI_MATH_RE.source + ')+', 'gu'), (run, at) => {
    if ([...run].some((c) => was.includes(c)) || words.some(([a, b]) => at > a && at < b)) return run;
    const x = mathSource(run);
    return (/\\[A-Za-z]+$/.test(src.slice(0, at)) && /^[A-Za-z]/.test(x) ? ' ' : '') + x + (/\\[A-Za-z]+$/.test(x) && /^[A-Za-z]/.test(src.slice(at + run.length)) ? ' ' : '');
  });
}
// Words typed in a box as LaTeX (a title, a name, a footnote): symbols become
// formulas, and "words" are in quotes, but not what stood there before.
function boxWords(v, was) {
  if (v === was || unicodeEngine()) return v;
  const keep = (was.match(UNI_MATH_RE) || []).join('');
  let out = v.split(/(\\\$|\$(?:\\[^]|[^$\\])+\$|\\\([^]*?\\\))/).map((x, i) => (i % 2 ? (x === '\\$' ? x : formulaSymbols(x, was)) : symbolsToLatex(x, keep))).join('');
  if (!was.includes('"') && (out.match(/"/g) || []).length % 2 === 0) out = out.replace(/(?<!\\)"([^"\n]*)(?<!\\)"/g, "``$1''");
  if (out !== v) loadSymbols(v);
  return out;
}
// What the box of a formula, a footnote or other LaTeX writes.  A %, & or # typed
// in a footnote is that character (a % would hide the closing brace).
function boxLatex(v, was, math) {
  if (v === was) return v;
  if (math) { const x = formulaSymbols(v, was); if (x !== v) loadSymbols(v); return x; }
  if (!/^\\(?:footnote|footnotetext|thanks)\s*[[{]/.test(v) || /\\begin\s*\{|\\(?:url|href)\s*\{|\\verb/.test(v)) return v;
  for (const c of ['%', '&', '#']) {
    if (new RegExp('(?<!\\\\)' + c).test(was) || (c === '%' && /\n/.test(v))) continue;
    v = v.replace(new RegExp('(?<!\\\\)' + c, 'g'), '\\' + c);
  }
  return boxWords(v, was);
}
