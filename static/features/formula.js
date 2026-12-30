// A formula is written where it stands: an inline one in a box in its line, with
// how it looks under it, a displayed one in a box in the column.  The box holds
// the LaTeX without its dollars or its \begin and \end; the environment is chosen
// for what is written (several lines become an align*), and nothing is
// changed around a formula that was only looked at.
//
// "$" in the text opens an inline one and "$" closes it (DOLLAR.on; "\$" is a
// dollar sign).  The textarea is the drawer's (openDrawer in app.js).
'use strict';

// ------------------------------------------------- the LaTeX around a formula

const FX_ENV = /^\\begin\{((?:equation|align|gather|multline|flalign|eqnarray|displaymath|alignat|xalignat|math)\*?)\}((?:\s*\{\d+\})?(?:[ \t]*\\label\{[^{}]*\})?)([^]*?)((?:\s*\\label\{[^{}]*\}\s*)?)\\end\{\1\}$/;
// The parts of a formula's source: { kind, env, extra, inner, body, tail }: what stands around `body`, which is what one writes.
function formulaParts(src) {
  let m;
  if ((m = /^(\$\$)([^]*)(\$\$)$/.exec(src)) || (m = /^(\\\[)([^]*)(\\\])$/.exec(src))) return { kind: 'display', open: m[1], body: m[2], close: m[3] };
  if ((m = /^(\$)([^]*)(\$)$/.exec(src)) || (m = /^(\\\()([^]*)(\\\))$/.exec(src))) return { kind: 'inline', open: m[1], body: m[2], close: m[3] };
  if ((m = FX_ENV.exec(src))) {
    const p = { kind: 'env', env: m[1], extra: m[2], body: m[3], tail: m[4] };
    // one number: its \label is not shown.  More of them: each stands in its line
    if (!/^equation/.test(p.env) && (src.match(/\\label\{/g) || []).length > 1) {
      const at = /[ \t]*\\label/.exec(p.extra);
      if (at) { p.body = p.extra.slice(at.index) + p.body; p.extra = p.extra.slice(0, at.index); }
      p.body += p.tail; p.tail = '';
      return p;
    }
    // the lines of an equation with one number stand in an aligned of their own
    const a = /^(\s*(?:\\label\{[^{}]*\}\s*)?)\\begin\{(aligned|gathered|split)\}([^]*)\\end\{\2\}(\s*)$/.exec(p.body);
    if (a && /^equation/.test(p.env)) { p.extra += a[1].trimEnd(); p.inner = a[2]; p.body = a[3]; p.after = a[4]; }
    else { const l = /^(\s*\\label\{[^{}]*\})([^]*)$/.exec(p.body); if (l && !p.extra.includes('\\label')) { p.extra += l[1]; p.body = l[2]; } }
    return p;
  }
  return { kind: 'whole', body: src };
}
// What is written of it: without the indentation the file gives it.
function formulaText(p) {
  if (p.kind === 'whole') return p.body;
  if (p.kind === 'inline') return p.body.trim();
  const lines = p.body.replace(/^[ \t]*\n/, '').trimEnd().split('\n');
  const first = /^[ \t]*/.exec(lines[0])[0];
  return lines.map((l) => (l.startsWith(first) ? l.slice(first.length) : l.trimStart())).join('\n').trim();
}
const formulaRows = (text) => displayRows(text).filter((_, i) => i % 2 === 0).filter((r, i, all) => r.trim() || i < all.length - 1).length;
// & outside of cases, matrices and braces: the lines are aligned at it
function hasAlign(text) {
  let depth = 0;
  for (const m of text.matchAll(/\\begin\s*\{[^}]*\}|\\end\s*\{[^}]*\}|\\[^]|[{}&]/g)) {
    const t = m[0];
    if (/^\\begin/.test(t) || t === '{') depth++;
    else if (/^\\end/.test(t) || t === '}') depth--;
    else if (t === '&' && !depth) return true;
  }
  return false;
}
// The environment for what is written in a displayed formula.
function formulaEnv(p, text) {
  const many = formulaRows(text) > 1 || hasAlign(text), amp = hasAlign(text), was = formulaText(p), wasMany = formulaRows(was) > 1 || hasAlign(was);
  if (p.kind === 'display' || (p.kind === 'env' && /^(equation\*|displaymath)$/.test(p.env))) return many && !wasMany && !p.inner ? { env: amp ? 'align*' : 'gather*' } : {};
  if (p.kind !== 'env') return {};
  if (p.env === 'equation') return { inner: many ? (p.inner && (p.inner !== 'gathered' || !amp) ? p.inner : amp ? 'aligned' : 'gathered') : null };
  if (/^(align|gather)\*$/.test(p.env) && !many && wasMany) return { plain: true };
  if (/^gather/.test(p.env) && amp) return { env: p.env.replace('gather', 'align') };
  return {};
}
// `text` in place of the body, when what stands around it stays: the lines that
// were not edited, and the white space at both ends, are those of the file.
function formulaInPlace(src, p, text) {
  const end = p.kind === 'env' ? (p.inner ? `\\end{${p.inner}}${p.after}` : '') + p.tail + `\\end{${p.env}}` : p.close;
  const lead = /^[ \t]*\n/.exec(p.body), at = src.length - end.length - p.body.length, trail = /\s*$/.exec(p.body)[0];
  const old = p.body.slice(lead ? lead[0].length : 0, p.body.length - trail.length).split('\n'), shown = formulaText(p).split('\n'), now = text.split('\n');
  if (old.length !== shown.length) return null;
  const by = /^[ \t]*/.exec(old[0])[0];
  let a = 0, b = 0;
  while (a < shown.length && a < now.length && shown[a] === now[a]) a++;
  while (b < shown.length - a && b < now.length - a && shown[shown.length - 1 - b] === now[now.length - 1 - b]) b++;
  const lines = now.map((l, i) => (i < a ? old[i] : i >= now.length - b ? old[i - now.length + old.length] : l.trim() ? by + l.trimEnd() : ''));
  return src.slice(0, at) + (lead ? lead[0] : '') + lines.join('\n') + trail + end;
}
// The source with `text` in it, laid out as the source was.
function formulaSource(src, text) {
  const p = formulaParts(src);
  if (text === formulaText(p)) return src;
  text = text.trim();
  if (!text || p.kind === 'whole') return text;
  // written with its own marks all the same
  if (/^(\$[^]*\$|\\\([^]*\\\)|\\\[[^]*\\\])$/.test(text) && (p.kind === 'inline' || !/^\$[^$]/.test(text)) || FX_ENV.test(text)) return text;
  if (p.kind === 'inline') {
    const line = /\n/.test(p.body.trim()) ? text : text.replace(/\s*\n\s*/g, ' ');
    return p.body.trim() ? p.open + /^\s*/.exec(p.body)[0] + line + /\s*$/.exec(p.body)[0] + p.close : p.open + line + p.close;
  }
  const to = formulaEnv(p, text), stays = !to.env && !to.plain && (to.inner === undefined || (to.inner || undefined) === p.inner);
  if (stays && p.body.trim() && (/\n/.test(p.body) || !/\n/.test(text) || p.inner)) { const s = formulaInPlace(src, p, text); if (s !== null) return s; }
  const flat = !/\n/.test(p.body) && !/\n/.test(text) && !to.env && !to.inner && !p.inner && !to.plain && p.body.trim();
  const ind = (/\n([ \t]*)\S/.exec(p.body) || [])[1], close = (/\n([ \t]*)$/.exec(p.inner ? p.after : p.body) || (p.tail && /\n([ \t]*)$/.exec(p.tail)) || [])[1] || '';
  const indent = p.inner && !to.inner ? close + '  ' : ind === undefined || ind.length <= close.length ? close + '  ' : ind;
  const set = (t, by) => t.split('\n').map((l) => (l.trim() ? by + l.trimEnd() : l.trim())).join('\n');
  const lead = flat ? /^\s*/.exec(p.body)[0] : '\n', trail = flat ? /\s*$/.exec(p.body)[0] : '\n' + close;
  const body = flat ? lead + text + trail : lead + set(text, indent) + trail;
  if (to.plain) return '\\[' + body + '\\]';
  if (to.env && p.kind === 'display') return `\\begin{${to.env}}${body}\\end{${to.env}}`;
  if (p.kind === 'display') return p.open + body + p.close;
  const env = to.env || p.env, tail = p.tail && p.tail.trim() ? p.tail : '';
  if (to.inner) return `\\begin{${env}}${p.extra}\n${close}  \\begin{${to.inner}}\n${set(text, close + '    ')}\n${close}  \\end{${to.inner}}${tail || '\n' + close}\\end{${env}}`;
  return `\\begin{${env}}${p.extra}${tail ? body.trimEnd() + tail : body}\\end{${env}}`;
}

// ------------------------------------------------------------------ the box

const DOLLAR = { on: true, last: 0 };
try { DOLLAR.on = localStorage.getItem('dollar-maths') !== '0'; } catch (e) { /* storage unavailable */ }
function setDollarMaths(on) {
  DOLLAR.on = !!on;
  try { localStorage.setItem('dollar-maths', on ? '1' : '0'); } catch (e) { /* storage unavailable */ }
}
{
  const box = $('#drawer'), ta = $('#drawer-src'), shown = $('#drawer-preview');
  const note = el('span', 'fx-note'), keys = el('span', 'fx-keys'), foot = el('div', 'fx-foot');
  note.setAttribute('role', 'status');
  // the drawer's buttons go with the box, for the mouse
  const head = box.querySelector('.drawer-head'), buttons = ['apply', 'delete', 'cancel'].map((n) => $('#drawer-' + n));
  const tools = el('span', 'fx-tools');
  foot.append(note, keys, tools);
  box.append(foot);
  const kbd = (k, what) => { const s = el('span', 'fx-key'); s.append(el('kbd', '', k), ' ' + what); return s; };
  const FX = FORMULA_BOX = { chip: null, src: '', was: '', inline: false, good: '' };

  FX.takes = (c) => c.classList.contains('math') && !!c.closest('#doc [contenteditable=true]') && !!hostOf(c) && !c.parentElement.closest('.chip');
  FX.source = (text) => (FX.fresh && !text.trim() ? '' : withLineEnds(formulaSource(FX.src, text), FX.chip.dataset.src));
  FX.open = (c, title) => {
    FX.dollar = false;
    tools.append(...buttons);
    buttons[1].hidden = false;
    FX.chip = c; FX.src = c.dataset.src.replace(/\r\n?/g, '\n'); FX.fresh = drawerFresh; FX.good = '';
    const p = formulaParts(FX.src);
    FX.inline = !c.classList.contains('display');
    ta.value = FX.was = drawerWas = formulaText(p);
    c.classList.add('writing');
    box.classList.add('inplace'); box.classList.toggle('inline', FX.inline);
    $('#drawer-title').textContent = title || 'Edit maths';
    ta.setAttribute('aria-label', FX.inline ? 'Formula in the text, in LaTeX' : 'Displayed equation, in LaTeX');
    const macro = (ta.value.match(/\\[A-Za-z]+/g) || []).some((n) => Object.prototype.hasOwnProperty.call(DOC.macros || {}, n));
    $('#drawer-hint').textContent = ta.title = (macro ? 'Ctrl+click a command: its definition · ' : '') + 'Enter applies';
    keys.replaceChildren(kbd('↵', 'apply'), kbd('Shift ↵', 'new line'), kbd('Alt ↵', 'number'), kbd('Esc', FX.fresh ? 'take away' : 'cancel'));
    box.hidden = false;
    shown.style.minHeight = FX.inline ? '' : '3.4em';
    FX.preview();
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(ta.value.length, ta.value.length);
    FX.show(true);
  };
  FX.closed = () => {
    const c = FX.chip;
    if (c) { c.classList.remove('writing'); c.style.removeProperty('--fx-w'); c.style.removeProperty('--fx-h'); }
    FX.chip = null; ta.title = '';
    head.append(...buttons);
    box.classList.remove('inplace', 'inline', 'wrong');
    box.style.left = box.style.top = box.style.width = '';
    ta.style.height = ta.style.width = '';
    shown.style.minHeight = '';
  };
  FX.done = () => FX.leave();
  // the width of what is written, in the box's own letters
  const ruler = document.createElement('canvas').getContext('2d');
  const widthOf = (text) => { const s = getComputedStyle(ta); ruler.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; return ruler.measureText(text).width; };
  FX.place = () => {
    const c = FX.chip;
    if (!c || !c.isConnected) return;
    const host = hostOf(c), col = host.getBoundingClientRect();
    if (FX.inline) {
      const w = Math.ceil(Math.min(col.width, Math.max(34, widthOf(ta.value.replace(/\n/g, ' ')) + 18)));
      c.style.setProperty('--fx-w', w + 'px');
      ta.style.width = w + 'px';
      const r = c.getBoundingClientRect();
      box.style.left = r.left + scrollX + 'px';
      box.style.top = r.top + scrollY + 'px';
      box.style.height = r.height + 'px';
      // how it looks: under the box, inside the window, and the rest beside it
      const own = shown.hidden ? 0 : shown.offsetWidth + 4, over = r.left + own + foot.offsetWidth + 12 - innerWidth, left = -Math.max(0, Math.min(over, r.left - 6));
      shown.style.left = left + 'px';
      foot.style.left = left + own + 'px';
    } else {
      const out = Math.min(18, Math.max(0, col.left - 6));
      box.style.height = '';
      box.style.width = col.width + 2 * out + 'px';
      ta.style.height = 'auto';
      ta.style.height = ta.scrollHeight + 2 + 'px';
      c.style.setProperty('--fx-h', box.offsetHeight + 'px');
      box.style.left = col.left - out + scrollX + 'px';
      box.style.top = c.getBoundingClientRect().top + scrollY + 'px';
    }
  };
  // the box in the window, with as little scrolling as that takes
  FX.show = (opening) => {
    const r = box.getBoundingClientRect(), low = FX.inline ? shown.getBoundingClientRect().bottom : r.bottom, top = chromeBottom() + 8;
    let by = r.top < top ? r.top - top : low > innerHeight - 12 ? Math.min(low - innerHeight + 12, r.top - top) : 0;
    // taller than the window: the line of the cursor stays in it, not the top of the box
    if (!opening && by && low - r.top > innerHeight - 12 - top) {
      const p = textAreaPoint(ta, ta.selectionStart);
      by = p.top < top ? p.top - top : p.top + p.h > innerHeight - 24 ? p.top + p.h - innerHeight + 24 : 0;
    }
    if (by) { scrollBy({ top: by, behavior: 'instant' }); FX.place(); }
  };
  const missing = (text) => {
    const s = text.replace(/\\[^]/g, ''), n = s.split('{').length - s.split('}').length;
    if (n) return n > 0 ? 'a } is missing' : 'a } too many';
    const begins = (text.match(/\\begin\s*\{/g) || []).length, ends = (text.match(/\\end\s*\{/g) || []).length;
    if (begins !== ends) return begins > ends ? 'an \\end is missing' : 'an \\end too many';
    const l = (text.match(/\\left(?![A-Za-z])/g) || []).length, r = (text.match(/\\right(?![A-Za-z])/g) || []).length;
    return l === r ? '' : l > r ? 'a \\right is missing' : 'a \\left is missing';
  };
  FX.preview = (typed) => { if (!drawTyped(draw, typed, ta.value)) { FX.place(); FX.show(); } };
  function draw() {
    const text = ta.value, src = FX.source(text);
    let wrong = text.trim() ? missing(text) : '';
    if (!text.trim()) shown.textContent = '';
    else if (!wrong) {
      const m = mathChip(src, !FX.inline);
      const half = /end of input|got 'EOF'|expected group|as (super|sub)script/i.test((m.querySelector('.katex-error') || {}).title || '');      // being written
      const c = m.classList.contains('bad') && !m.classList.contains('viatex');
      if (half) wrong = 'not finished'; else if (c) wrong = why(m); else { shown.replaceChildren(m); FX.good = src; }
    }
    if (wrong && !FX.good) shown.textContent = '';
    box.classList.toggle('wrong', !!wrong);
    shown.hidden = FX.inline && !shown.firstChild;
    note.textContent = wrong || (FX.say && FX.say(text)) || (FX.inline ? '' : status(src, text));
    FX.place();
    if (!FX.inline) { const h = shown.getBoundingClientRect().height; if (h > parseFloat(getComputedStyle(shown).minHeight || 0)) { shown.style.minHeight = h + 'px'; FX.place(); } FX.show(); }
  }
  function why(m) {
    const e = m.querySelector('.katex-error');
    return ((e && e.title) || m.title || 'This cannot be shown').replace(/^ParseError: KaTeX parse error: /, '').replace(/ at position \d+:?[^]*$/, '').slice(0, 90);
  }
  function status(src, text) {
    if (!text.trim()) return '';
    const p = formulaParts(src), rows = formulaRows(text), tag = shown.querySelector('.tag');
    const env = p.kind === 'env' && (p.env + (p.inner ? ', ' + p.inner : ''));
    const num = tag && /\(([^()]*)\)/.exec(tag.textContent);
    return rows > 1 ? `${rows} lines, saved as ${env || '\\[ \\]'}` : num ? `equation (${num[1]})` : p.kind === 'env' && !/\*$/.test(p.env) ? 'numbered' : 'no number';
  }
  addEventListener('resize', () => FX.place());
  document.addEventListener('scroll', (e) => { if (FX.chip && e.target !== document && e.target !== ta && !box.contains(e.target)) FX.place(); }, { capture: true, passive: true });

  // ---------------------------------------------------------------- its keys

  const insert = (t) => document.execCommand('insertText', false, t);
  // inside \text{…} and the like a dollar is a character (or starts maths there)
  function inText(v, at) {
    const open = [];
    for (const m of v.slice(0, at).matchAll(/\\[A-Za-z]+\s*\{|\\[^]|[{}]/g)) {
      const t = m[0];
      if (t === '}') open.pop(); else if (t.endsWith('{') && t !== '\\{') open.push(/^\\(text[a-z]*|mbox|intertext|hbox|label|tag)\s*\{$/.test(t));
    }
    return open.some(Boolean);
  }
  // "$5 or": a number and then words, or a number alone left unclosed, is a
  // price; and so is "5$ or", a number before it and a space or a stop after it
  const afterNumber = () => { const n = FX.chip && FX.chip.previousSibling; return !!n && n.nodeType === 3 && /\d$/.test(n.data); };
  FX.price = (left) => {
    const v = ta.value;
    if (!inPlace() || !FX.dollar || !FX.fresh || !FX.inline) return false;
    if (!(left ? /^\d[\d.,]*\s*$/ : /^\d[\d.,]*\s+[A-Za-z]{2}$/).test(v) && !((left ? /^(\s|$)/ : /^[\s.,;:)]/).test(v) && afterNumber())) return false;
    closeDrawer(false);
    insert('$' + v);
    return true;
  };
  ta.addEventListener('input', () => { FX.price(false); });
  FX.leave = (before = false) => {
    const c = FX.chip, host = hostOf(c), prev = document.createTextNode('');
    if (before) c.before(prev);
    if (ta.value.trim() || !FX.fresh) applyDrawer(false); else closeDrawer(false);
    if (before && prev.isConnected && $('#drawer').hidden) { host.focus({ preventScroll: true }); caretTo(prev, 0); }
  };
  FX.key = (e) => {
    const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd, none = a === b, k = e.key;
    const alt = e.getModifierState('AltGraph'), mod = (e.ctrlKey || e.altKey || e.metaKey) && !alt;
    if (e.isComposing) return false;
    if (k === 'Enter' && e.shiftKey && !mod) { if (!FX.inline) FX.newLine ? FX.newLine() : insert('\n'); return true; }
    if (k === 'Enter' && !e.altKey) { FX.done(); return true; }
    if (mod) {
      // nothing written: the dollar typed is a dollar
      if (e.ctrlKey && !e.shiftKey && k.toLowerCase() === 'z' && FX.fresh && FX.dollar && !v) { closeDrawer(false); insert('$'); return true; }
      return false;
    }
    if (k === '$') {
      if (v[a - 1] === '\\' || inText(v, a)) return false;
      if (!v.trim() && FX.fresh && FX.inline) {          // $$: a displayed equation
        const seg = segOf(FX.chip);
        if (!seg || (seg.kind !== 'para' && seg.kind !== 'quote')) return true;
        closeDrawer(false);
        displayHere();
        return true;
      }
      if (none && !v.slice(a).trim()) { DOLLAR.last = FX.inline ? 0 : Date.now(); FX.done(); }
      return true;
    }
    if (k === 'Tab') {
      const at = e.shiftKey ? v.lastIndexOf('{}', a - 2) : v.indexOf('{}', a);
      if (at >= 0) ta.setSelectionRange(at + 1, at + 1); else FX.leave(e.shiftKey);
      return true;
    }
    if (k === 'Backspace' && !v) {
      const old = !FX.fresh;
      if (old) applyDrawer(true); else closeDrawer(false);
      return true;
    }
    if (none && !e.shiftKey && ((k === 'ArrowRight' && a === v.length) || (k === 'ArrowLeft' && !a))) { FX.leave(k === 'ArrowLeft'); return true; }
    if (k === '{' && (a !== b || !v[a] || /[\s})\]$&,;]/.test(v[a])) && v[a - 1] !== '\\') {
      const inner = v.slice(a, b);
      insert('{' + inner + '}');
      ta.setSelectionRange(a + 1, a + 1 + inner.length);
      return true;
    }
    if (k === '}' && none && v[a] === '}' && v[a - 1] !== '\\') { ta.setSelectionRange(a + 1, a + 1); return true; }
    if (k === 'Backspace' && none && v[a - 1] === '{' && v[a] === '}' && v[a - 2] !== '\\') { ta.setSelectionRange(a - 1, a + 1); document.execCommand('delete'); return true; }
    return false;
  };
  ta.addEventListener('keydown', (e) => {
    if (inPlace() && FX.key(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  // a paste into an inline formula is one line, without the dollars around it
  ta.addEventListener('paste', (e) => {
    if (!inPlace() || !e.clipboardData) return;
    let t = e.clipboardData.getData('text/plain').replace(PASTE_INVISIBLE_RE, '').trim();
    const p = formulaParts(t);
    if (p.kind !== 'whole') t = formulaText(p);
    // (a comment ends its line: what follows it stays on the next one)
    if (FX.inline) t = t.split('\n').reduce((s, l) => s + (L.endsInComment(s) ? '\n' : ' ') + l.trim()).replace(/[ \t]+/g, ' ');
    const v = ta.value, from = v.slice(0, ta.selectionStart), rest = v.slice(ta.selectionEnd);
    const row = p.kind === 'whole' && !FX.inline && /\n[ \t]*$/.test(e.clipboardData.getData('text/plain')) && /(^|\n)[ \t]*$/.test(from);
    if (/^[ \t]*[^\s]/.test(rest) && (row || L.endsInComment(t))) t += '\n';
    e.preventDefault();
    insert(t);
  });

  // ---------------------------------------------------------- $ in the text

  // $$: a displayed equation at the caret; the sentence is split there
  function displayHere() {
    const r = selRange(), t = r && r.startContainer;
    // no space at the end of the line before it
    for (let n = t && t.nodeType === 3 ? t : r && t.childNodes[r.startOffset - 1], end = n === t ? r.startOffset : Infinity; n && n.nodeType === 3; n = n.previousSibling, end = Infinity) {
      const to = Math.min(end, n.data.length), cut = n.data.slice(0, to).replace(/[ \u00a0]+$/, '').length;
      if (cut < to) { n.deleteData(cut, to - cut); caretTo(n, cut); }
      if (cut) break;
    }
    insertMath(true);
  }
  FX.display = displayHere;
  // The line under a formula that ends its block, empty again
  // when what was there is deleted: the caret shows there, and Enter counts there.
  const underFormula = () => {
    const s = getSelection();
    let n = s.isCollapsed && s.anchorNode;
    const ed = n && hostOf(n);
    if (!ed || !ed.closest('#doc .seg.para, #doc .seg.quote')) return;
    if (n === ed) n = ed.childNodes[s.anchorOffset - 1]; else if (n.nodeType !== 3 || n.data.trim() || n.parentNode !== ed) return;
    while (n && (isBlankNode(n) || n.tagName === 'BR' || n.nodeType === 1 && n.classList.contains('nl') && !envOf(n))) n = n.previousSibling;
    if (!n || n.nodeType !== 1 || !n.classList.contains('display') || !endsBlock(n)) return;
    for (let x = n.nextSibling; x;) { const y = x.nextSibling; if (x.tagName === 'BR' || (x.nodeType === 3 && !x.data.trim())) x.remove(); else if (!x.classList || !x.classList.contains('nl') || envOf(x)) break; x = y; }
    placeUnderDisplay(n);
  };
  doc.addEventListener('input', (e) => { if (/^delete/.test(e.inputType || '')) underFormula(); });
  doc.addEventListener('keydown', (e) => {
    if (e.key !== '$' || !plainKey(e) || e.isComposing || e.defaultPrevented || !e.target.isContentEditable || quietDoc() || TEXT_KEYS.$) return;
    const s = getSelection(), stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    // the second $ of the $$ that closed a displayed equation
    if (DOLLAR.last && Date.now() - DOLLAR.last < 1500) { DOLLAR.last = 0; stop(); return; }
    if (!DOLLAR.on || !s.isCollapsed || holeAt(s.focusNode)) return;
    const t = s.focusNode, o = s.focusOffset;
    if (t.nodeType === 3 && t.data[o - 1] === '\\') {      // \$ is a dollar sign
      stop();
      s.setBaseAndExtent(t, o - 1, t, o);
      insert('$');
      return;
    }
    // (an earlier $ typed as text is closed as before)
    if (t.nodeType === 3 && /(^|[^\\])\$[^$\s][^$]*$/.test(t.data.slice(0, o)) && closeMathAtCaret()) { stop(); return; }
    if (!editableAt(selRange())) return;
    stop();
    TYPING.fired = null;
    mathAtSelection();       // beside a formula, that one: $x$$y$ would start a displayed one
    FX.dollar = true;
  }, true);
  addEventListener('keydown', (e) => {
    const t = TYPE_INTO, s = getSelection();
    // a space typed after $$ … $$ is none at the start of the next line
    if (e.key === ' ' && plainKey(e) && t && t.isConnected && !t.data && s.isCollapsed && hostOf(s.anchorNode) === hostOf(t)) {
      let p = t.previousSibling;
      while (p && (isBlankNode(p) || p.nodeType === 1 && p.classList.contains('nl') && !envOf(p))) p = p.previousSibling;
      if (p && p.nodeType === 1 && p.classList.contains('display')) { e.preventDefault(); e.stopImmediatePropagation(); }
    }
  }, true);
  doc.addEventListener('keydown', (e) => { if (e.key !== '$' && e.key !== 'Shift') DOLLAR.last = 0; }, true);
}
ACTION_DEFS.push(['dollar', 'Typing $ starts a formula, on or off', 'global', [], () => {
  setDollarMaths(!DOLLAR.on);
  toast(DOLLAR.on ? '$ starts a formula as you type; \\$ is a dollar sign' : '$ is a dollar sign as you type; Ctrl+M starts a formula');
}]);
applyKeymap();
writingSwitch({ text: 'Typing $ starts a formula', why: 'When off, $ is a dollar sign, and Ctrl+M starts a formula.', get: () => DOLLAR.on, set: setDollarMaths });
