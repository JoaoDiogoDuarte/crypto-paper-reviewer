// Keyboards where ^ and ~ are dead keys (Portuguese, French, Spanish, …) join
// them with the next key: 2^2 comes out as 2², q^i as qî, ~a as ã.  In a
// formula, a game line and the maths of the source view that is ^2, ^i and ~a
// again.  In text, "não" stays.
'use strict';

const DEAD = new Map([...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾'].map((c, i) => [c, '^' + '0123456789+-=()'[i]]));
function deadKeyText(c) {
  if (DEAD.has(c)) return DEAD.get(c);
  const d = c.normalize('NFD');
  return /^[A-Za-z][\u0302\u0303]$/.test(d) ? (d[1] === '\u0302' ? '^' : '~') + d[0] : '';
}

const MATH_ENVS = /^(math|displaymath|equation|align|alignat|xalignat|flalign|gather|multline|eqnarray|pseudocode|array|aligned|gathered|split|cases|[pbvBV]?matrix)\*?$/;
// Is `at` in maths?  Read from the start of its paragraph (from is where to
// begin, for a text that is maths from the start: whole = true).
function inMaths(text, at, whole = false) {
  const from = whole ? 0 : Math.max(0, text.lastIndexOf('\n\n', at - 1));
  const stack = [{ math: whole }], top = () => stack[stack.length - 1];
  const close = (kind) => { for (let i = stack.length - 1; i; i--) if (stack[i].kind === kind) { stack.length = i; return; } };
  let then = false;                    // the next { opens the lines of a \procedure
  for (const m of text.slice(from, at).matchAll(/\\(begin|end)\s*\{([^{}]*)\}|\\([A-Za-z]+)\*?(?:\s*\[[^\]]*\])*(\s*\{)?|\\[^]|\$\$?|[{}]|%[^\n]*|[^\s\\${}%]+/g)) {
    const t = m[0], math = top().math;
    const lines = then && t === '{';
    then = false;
    if (m[1] === 'begin') stack.push({ kind: m[2], math: MATH_ENVS.test(m[2]) || (math && !/^(proof|itemize|enumerate)$/.test(m[2])) });
    else if (m[1]) close(m[2]);
    else if (m[3]) {
      if (!m[4]) continue;
      const c = m[3];
      stack.push({ kind: '{', math: /^(pseudocode|pcb)$/.test(c) || (math && !/^(text[a-z]*|mbox|hbox|intertext|shortintertext|label|tag|ref|eqref|cref|Cref|cite|pccomment|operatorname|mathrm)$/.test(c)), lines: /^(procedure|procedureblock)$/.test(c) });
    } else if (t === '\\[' || t === '\\(') stack.push({ kind: t, math: true });
    else if (t === '\\]') close('\\[');
    else if (t === '\\)') close('\\(');
    else if (t[0] === '$') {
      if (stack.some((s, i) => i && s.kind === t) && math) close(t);
      else if (math && stack.some((s) => s.kind === '$')) close('$');
      else stack.push({ kind: t, math: true });
    } else if (t === '{') stack.push({ kind: '{', math: math || lines });
    else if (t === '}') { const was = top(); if (was.kind === '{') stack.pop(); then = !!was.lines; }
  }
  return top().math;
}
// The text of a field, as maths: all of it, or where it is.
function mathsField(ta, at) {
  if (ta.id === 'drawer-src') return inMaths(ta.value, at, inPlace() || !/[$\\]/.test(ta.value[0] || ''));
  // a line of a cryptocode procedure is maths, one of an algorithm between its dollars
  if (ta.matches('.gsrc')) return inMaths(ta.value, at, !!(FV.at && FV.at.ta === ta && FV.at.l && FV.at.g.kind === 'proc'));
  return inMaths(ta.value, at, ta.matches('.fx-maths'));
}
{
  const fix = (e) => {
    const ta = e.target;
    if (!ta || ta.tagName !== 'TEXTAREA' || !e.data || e.data.length > 4 || (e.type === 'input' && (e.isComposing || !/^insert(Text|CompositionText)$/.test(e.inputType)))) return;
    if (!ta.matches('#drawer-src, #srcta, .fv-src, .gsrc, .fx-maths')) return;
    const a = ta.selectionStart, t = e.data.normalize('NFC');
    if (a !== ta.selectionEnd || ta.value.slice(a - e.data.length, a) !== e.data) return;
    const last = [...t].pop(), to = deadKeyText(t) || t.slice(0, t.length - last.length) + (deadKeyText(last) || last);
    if (to === t || !mathsField(ta, a - e.data.length)) return;
    ta.setSelectionRange(a - e.data.length, a);
    if (document.execCommand('insertText', false, to)) return;
    ta.setRangeText(to, a - e.data.length, a, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };
  addEventListener('input', fix, true);
  addEventListener('compositionend', (e) => { if (e.target && e.target.tagName === 'TEXTAREA') setTimeout(() => fix({ type: 'end', target: e.target, data: e.data }), 0); }, true);
}
