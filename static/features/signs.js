// < > | typed in words.  In LaTeX's old fonts (OT1, unless the paper has
// \usepackage[T1]{fontenc} or is made with XeLaTeX or LuaLaTeX) they print as
// ¡ ¿ and a dash outside maths.  In a game the comparison gets its dollars
// (dollarsFor in app.js); in the text they are \textless{} \textgreater{} \textbar{}.
'use strict';

// Whether < > | in the text print as themselves in this paper.
function printsSigns() {
  if (printsSigns.v === undefined) {
    let last = '';
    for (const f of Object.values(FILES)) {
      const text = (f.text || '').replace(/\\[^]|%.*/g, (t) => (t[0] === '%' ? '' : t));
      for (const m of text.matchAll(/\\(?:usepackage|RequirePackage)\s*\[([^\]]*)\]\s*\{[^}]*\bfontenc\b/g)) last = m[1].split(',').pop().trim();
    }
    printsSigns.v = unicodeEngine() || /^(?:T1|TU|T2[ABC]|T5|QX|LY1)$/.test(last);
  }
  return printsSigns.v;
}
L.setBar(() => !printsSigns());

// Commands whose argument is text; what others do with theirs is not known.
const SIGN_TEXT = /^\\(?:text(?!color)[a-z]*|emph|mbox|underline|Call|Comment|textcolor)$/;
const SIGN_RAW = /\\verb\*?([^A-Za-z\s])[^]*?\1|\$\$?[^$]*(?:\$\$?|$)|\\\([^]*?(?:\\\)|$)|\\\[[^]*?(?:\\\]|$)|\\[A-Za-z]+\*?|\\[^]|%[^]*/g;
// s with f(t) for each piece t of it that is plain text: not maths, a comment,
// a command, or the arguments of a command that may not be text.
function inPlainText(s, f) {
  if (/\\begin(?![A-Za-z])/.test(s)) return s;
  let out = '', from = 0;
  SIGN_RAW.lastIndex = 0;
  for (let m; (m = SIGN_RAW.exec(s));) {
    let end = m.index + m[0].length;
    if (/^\\[%&_#{}$ ]$/.test(m[0])) continue;      // a character of the text
    if (/^\\[A-Za-z]/.test(m[0]) && !/^\\verb/.test(m[0]) && !SIGN_TEXT.test(m[0])) {
      for (;;) {
        const next = /^\s*(?:\[[^\]]*\]|(?=\{))/.exec(s.slice(end));
        if (!next) break;
        const open = end + next[0].length;
        if (s[open - 1] === ']') { end = open; continue; }
        const e = L.groupEnd(s, open);
        if (e < 0) return s;
        end = e;
      }
    }
    out += f(s.slice(from, m.index)) + s.slice(m.index, end);
    from = SIGN_RAW.lastIndex = end;
  }
  return out + f(s.slice(from));
}
// Any < > | still in the text, in dollars by itself.
const signsAlone = (s) => (printsSigns() ? s : inPlainText(s, (t) => t.replace(/[<>|]+/g, '$$$&$$')));
// In maths already (cryptocode): only what stands in its texts and comments.
const signsInTexts = (s) => (printsSigns() ? s : s.replace(/(\\(?:text|mbox|pccomment|pclinecomment)\s*\{)([^{}]*)(?=\})/g, (all, a, t) => a + signsAlone(t)));

// Whether t, typed without dollars, is a condition or a statement in maths.
function signsAreMaths(t) {
  if (printsSigns()) return false;
  t = t.replace(/\\[A-Za-z]+\*?(?:\[[^\]]*\])*(?:\{[^{}]*\})+/g, '');      // (what a command does with its own is not known)
  return /[<>|]|(?:^|\s)!=(?:\s|$)/.test(t) || (/(?:^|[^!])=/.test(t) && !/[A-Za-z]{2,}=|=[A-Za-z]{2,}/.test(t));
}
const TYPED_SIGNS = { '<-': '\\gets', '->': '\\to', '<=': '\\leq', '>=': '\\geq', '!=': '\\neq' };

// The signs of `now` that stood in `was` already, as other characters: what was
// not typed now stays as it is.  signsBack() gives them back.
const SIGN_HOLD = { '<': '\ue0f1', '>': '\ue0f2', '|': '\ue0f3', '=': '\ue0f4' };
function holdSigns(was, now) {
  const n = Math.min(was.length, now.length);
  let a = 0, b = 0;
  while (a < n && was[a] === now[a]) a++;
  while (b < n - a && was[was.length - 1 - b] === now[now.length - 1 - b]) b++;
  const hold = (t) => t.replace(/[<>|=]/g, (c) => SIGN_HOLD[c]);
  return hold(now.slice(0, a)) + now.slice(a, now.length - b) + hold(now.slice(now.length - b));
}
const signsBack = (t) => t.replace(/[\ue0f1-\ue0f4]/g, (c) => '<>|='['\ue0f1\ue0f2\ue0f3\ue0f4'.indexOf(c)]);

// `now` with the signs typed since `was` in dollars, for a title.
const typedSigns = (was, now) => signsBack(signsAlone(holdSigns(was, now)));

// Saved with the cursor still in a line of a game: its signs get their dollars
// now, as when the cursor leaves it (words become blocks only then).
function signsInLine() {
  const at = FV.at;
  if (!at || printsSigns() || at.ta.value === at.text0) return;
  const { g, l, ta } = at, now = ta.value, held = holdSigns(at.text0, now);
  let next;
  if (!l) next = signsAlone(held);
  else if (g.kind === 'proc') next = signsInTexts(held);
  else if (signsAlone(held) === held) return;
  else {
    const parts = held.split(/(\\(?:If|ElsIf|For|ForAll|While|Until|Comment|Call)\s*\{|\\(?:State|Return)(?![A-Za-z])|\}\s*$|\}(?=\s*\\Comment)|(?:^|\s)\/\/\s)/);
    next = parts.map((t, i) => (i % 2 ? t : dollarsFor(t))).join('');
  }
  next = signsBack(next);
  if (next === now) return;
  const before = { src: figureWithEdits(), at: cursorPlace() }, p = ta.selectionStart;
  let k = 0;
  for (let j = 0; j < p && k < next.length; k++) if (next[k] === now[j]) j++;
  if (p === now.length) k = next.length;
  ta.value = next;
  if (l) L.setGameLineText(g.kind, l, next, at.tail); else g.newTitle = next;
  ta.setSelectionRange(k, k);
  growGameText(ta);
  pushDraft(before);
}
