// The versions of a paper: a full and a short one, a named and an anonymous
// one, printed from one source with a switch such as \newif\iffull.
//
//   - Which switches the paper has, and their values (readSwitches): \newif,
//     etoolbox's \newtoggle and \newbool, \newboolean, the environments of the
//     comment and versions packages, \ifnum\full=1, and \ifdefined\full.
//     L.condAt (latex.js) reads one conditional; app.js draws them.
//   - Block to a version (putIn): the text of the file is changed around the
//     block, then drawn again, so that Undo takes it back as any edit.
//   - Hiding what this version leaves out: marks on the page only.  A part is
//     shown again before anything selects it, goes to it or deletes next to it.
//   - Building every version (features/versions.py): from copies of the files
//     in which only the switches differ.
'use strict';
const VERSIONS = {
  scan: null,          // the last readSwitches()
  key: null,           // the texts it was made from
  parts: [],           // the parts left out, as markLeftOut found them
  shown: new WeakSet(),   // parts shown though the page hides (by their first mark)
  words: new Map(),    // words by the switches they depend on
  build: { running: false, items: {} },
};

// ------------------------------------------------------- reading the source

const VER_FULL = /full|long|extend|eprint|arxiv|tech/i, VER_SHORT = /short|conf|submi|camera|proceed|abridg|llncs|lncs/i, VER_ANON = /anon|blind/i;
const verTexts = () => Object.fromEntries(Object.entries(FILES).filter(([, f]) => typeof f.text === 'string').map(([n, f]) => [n, f.text]));

// Every command and brace of the document in the order LaTeX reads it, the
// files it inputs in their place; comments and code are stepped over.
function verWalk(texts, visit) {
  const seen = new Set();
  const go = (file) => {
    if (seen.has(file) || texts[file] === undefined) return;
    seen.add(file);
    const t = texts[file], re = /\\([A-Za-z@]+|[^])|%[^\n]*|[{}]/g;
    let m;
    while ((m = re.exec(t))) {
      if (m[0][0] === '%') continue;
      const name = m[1] || m[0];
      if (name === 'input' || name === 'include' || name === 'subfile') {
        const a = /^\s*\{([^}]*)\}/.exec(t.slice(re.lastIndex, re.lastIndex + 300));
        const f = a && resolveInput(a[1]);
        if (f) { re.lastIndex += a[0].length; visit({ file, t, name: 'input', at: m.index, end: re.lastIndex, input: f }); go(f); continue; }
      }
      const code = name === 'begin' && /^\{(lstlisting|verbatim|Verbatim|minted|comment)\}(\[[^\]]*\])?/.exec(t.slice(re.lastIndex, re.lastIndex + 400));
      if (code) {
        const e = L.envEnd(t, m.index, code[1]);
        visit({ file, t, name: 'code', at: m.index, end: re.lastIndex, opts: code[2] || '' });
        if (e > 0) re.lastIndex = e;
        continue;
      }
      if (name === 'verb' || name === 'lstinline') {
        const v = /^\*?(?:\[[^\]]*\])?([^\sA-Za-z{])[^\n]*?\1/.exec(t.slice(re.lastIndex, re.lastIndex + 400));
        if (v) re.lastIndex += v[0].length;
        continue;
      }
      const to = visit({ file, t, name, at: m.index, end: re.lastIndex });
      if (typeof to === 'number') re.lastIndex = to;
    }
  };
  go(DOC.main);
}

// The switches the source may have, whatever their values.
function verCandidates(texts) {
  const found = new Map(), nums = new Map(), asked = new Set(), tested = new Set();
  const add = (kind, name) => { const id = { newif: '', bool: '' }[kind] === '' ? name : kind + ':' + name; if (!found.has(id)) found.set(id, { id, kind, name, value: null, sets: [], decl: null }); };
  let body = false;
  verWalk(texts, ({ t, name, end }) => {
    if (name === '{' || name === '}' || name.length < 3 || !VER_NAMES.test(name)) return undefined;
    const rest = t.slice(end, end + 200);
    let m;
    if (name === 'begin' && /^\s*\{document\}/.test(rest)) body = true;
    else if (name === 'newif') { if ((m = /^\s*\{?\s*\\if([A-Za-z@]+)/.exec(rest))) { add('newif', m[1]); return end + m[0].length; } }
    else if (/^(new|provide)toggle$/.test(name)) { if ((m = /^\s*\{([^{}]*)\}/.exec(rest))) add('toggle', m[1].trim()); }
    else if (/^(new|provide)bool(ean)?$/.test(name)) { if ((m = /^\s*\{([^{}]*)\}/.exec(rest))) add('bool', m[1].trim()); }
    else if (/^(in|ex)clude(comment|version)$/.test(name)) { if (!body && (m = /^\s*\{([^{}]*)\}/.exec(rest)) && m[1].trim() !== 'comment') add('env', m[1].trim()); }
    else if (/^(def|newcommand|renewcommand|providecommand|newcount)$/.test(name)) { if ((m = /^\s*\{?\s*\\([A-Za-z@]+)/.exec(rest))) nums.set(m[1], true); }
    else if (name === 'ifnum') { if ((m = /^\s*\\([A-Za-z@]+)\s*[=<>]\s*[01](?!\d)/.exec(rest))) asked.add(m[1]); }
    else if (body && (name === 'ifdefined' || name === 'ifx')) {
      const c = /^\s*\\([A-Za-z@]+)(?:\s*\\@?undefined)?/.exec(rest);
      if (c && (name === 'ifdefined' || /undefined$/.test(c[0])) && !/^(XeTeX|luatex|Umath|pdf|HCode|directlua)/i.test(c[1])) tested.add(c[1]);
    }
    return undefined;
  });
  for (const n of asked) if (nums.has(n)) add('num', n);
  for (const n of tested) add('def', n);
  return found;
}

// The switches with their values, where each is set, every conditional of
// theirs in the text, and what \label and \ref stand in.
function readSwitches(texts) {
  const sws = verCandidates(texts);
  L.setSwitches([...sws.values()]);
  const defined = new Map(), conds = [], labels = [], refs = [], stack = [], waiting = [], inputs = {};
  let body = false, depth = 0;
  const values = {};
  const live = () => stack.every((c) => c.value === null || c.value !== c.inElse);
  const setTo = (id, value, x) => {
    const sw = sws.get(id);
    if (!sw || !live()) return;
    if (body) { sw.varies = true; return; }
    const set = { ...x, value, nested: stack.length > 0, after: null };
    if (set.nested) waiting.push(set);
    sw.value = value;
    sw.sets.push(set);
  };
  const where = () => stack.filter((c) => c.sw || c.value !== null).map((c) => (c.sw ? [c.sw, c.on !== c.inElse] : ['', c.value !== c.inElse]));
  const close = (file, a, b) => {
    const c = stack.pop();
    if (c.file !== file) return;
    c.close = [a, b];
    const t = texts[file];
    if (c.style === 'brace' && c.els && c.els[1] === c.close[0]) { c.close = [c.els[0], b]; c.els = null; }
    // \iffull\else ... \fi: one mark, for the other value
    if (c.els && /^[ \t]*$/.test(t.slice(c.open[1], c.els[0]))) { c.open = [c.open[0], c.els[1]]; c.els = null; c.on = !c.on; c.flipped = true; }
    conds.push(c);
    if (!stack.length) for (const s of waiting.splice(0)) s.after = { file, at: b };
  };
  // most commands of a paper (\emph, \alpha) are of no interest here
  const names = new Map(), own = new Set([...sws.values()].flatMap((s) => [s.name, s.name + 'true', s.name + 'false']));
  const matters = (n) => { let v = names.get(n); if (v === undefined) names.set(n, v = own.has(n) || VER_NAMES.test(n) || VER_REF.test(n)); return v; };
  verWalk(texts, (x) => {
    const { file, t, name, at, end } = x;
    if (!matters(name)) return undefined;
    const rest = t.slice(end, end + 300);
    let m;
    if (name === '{') { depth++; return undefined; }
    if (name === '}') {
      depth--;
      const top = stack[stack.length - 1];
      if (top && top.style === 'brace' && top.depth === depth && top.file === file) {
        if (!top.inElse && t[end] === '{') { top.inElse = true; top.els = [at, end + 1]; depth++; return end + 1; }
        close(file, at, end);
      }
      return undefined;
    }
    if (name === 'input') { inputs[x.input] = { file, at }; return undefined; }
    if (name === 'code') { const k = /label\s*=\s*\{?([^,\]{}]+)/.exec(x.opts); if (k) labels.push({ key: k[1].trim(), file, at, where: where() }); return undefined; }
    if (name === 'begin' && /^\s*\{document\}/.test(rest)) { body = true; return undefined; }
    const c = L.condAt(t, at);
    if (c) {
      if (c.kind === 'begin') {
        let value = c.name === 'iftrue' ? true : c.name === 'iffalse' ? false : null;
        const def = !c.sw && (/^\\ifdefined\s*\\([A-Za-z@]+)/.exec(t.slice(at, c.end)) || /^\\ifx\s*\\([A-Za-z@]+)\s*\\@?undefined/.exec(t.slice(at, c.end)));
        if (c.sw && c.sw.startsWith('def:')) value = defined.has(c.sw.slice(4)) === c.on;
        else if (c.sw) { const v = sws.get(c.sw).value; value = v === null ? null : v === c.on; }
        else if (def && !body) value = defined.has(def[1]) === (c.name === 'ifdefined');
        if (c.style === 'brace') depth++;
        stack.push({ file, sw: c.sw, on: c.on, value, inElse: false, style: c.style, depth: depth - 1, open: [at, c.end], els: null, close: null });
      } else if (stack.length && c.kind === 'else') { const top = stack[stack.length - 1]; top.inElse = true; top.els = [at, c.end]; }
      else if (stack.length && stack[stack.length - 1].style === c.style) close(file, at, c.end);
      return c.end;
    }
    if (name === 'newif') { if ((m = /^\s*\{?\s*\\if([A-Za-z@]+)\s*?\}?/.exec(rest))) { const s = sws.get(m[1]); if (s && live()) { s.value = false; s.decl = { file, at: end + m[0].length }; } return end + m[0].length; } }
    else if (/^(new|provide)(toggle|bool|boolean)$/.test(name)) { if ((m = /^\s*\{([^{}]*)\}/.exec(rest))) { const s = sws.get((/toggle/.test(name) ? 'toggle:' : '') + m[1].trim()); if (s && live()) { s.value = false; s.decl = { file, at: end + m[0].length }; } } }
    else if ((m = /^(.+)(true|false)$/.exec(name)) && sws.has(m[1]) && /^(newif|bool)$/.test(sws.get(m[1]).kind)) setTo(m[1], m[2] === 'true', { file, from: at, to: end, write: (v) => '\\' + m[1] + v });
    else if (/^(toggle|bool)(true|false)$/.test(name) && (m = /^\s*\{([^{}]*)\}/.exec(rest))) { const kind = /^toggle/.test(name) ? 'toggle' : 'bool'; setTo((kind === 'toggle' ? 'toggle:' : '') + m[1].trim(), /true$/.test(name), { file, from: at, to: end, write: (v) => '\\' + kind + v }); }
    else if (/^set(toggle|bool|boolean)$/.test(name) && (m = /^(\s*\{([^{}]*)\}\s*\{\s*)(true|false)/.exec(rest))) setTo((name === 'settoggle' ? 'toggle:' : '') + m[2].trim(), m[3] === 'true', { file, from: end + m[1].length, to: end + m[0].length, write: (v) => String(v) });
    else if (/^(in|ex)clude(comment|version)$/.test(name) && (m = /^\s*\{([^{}]*)\}/.exec(rest))) setTo('env:' + m[1].trim(), name.startsWith('in'), { file, from: at, to: end, write: (v) => '\\' + (v ? 'in' : 'ex') + name.slice(2) });
    else if (sws.has('num:' + name) && (m = /^\s*=?\s*([01])(?!\d)/.exec(rest))) setTo('num:' + name, m[1] === '1', { file, from: end + m[0].length - 1, to: end + m[0].length, write: (v) => (v ? '1' : '0') });
    else if (/^(def|gdef|edef|xdef|let|newcommand|renewcommand|providecommand|newcount)$/.test(name) && (m = /^\s*\*?\s*\{?\s*\\([A-Za-z@]+)\s*\}?/.exec(rest))) {
      const n = m[1], v = /^\s*\{?\s*([01])\s*\}?(?!\d)/.exec(t.slice(end + m[0].length, end + m[0].length + 20));
      if (live()) {
        defined.set(n, true);
        if (sws.has('num:' + n) && v && name !== 'newcount') { const p = end + m[0].length + v[0].search(/[01]/); setTo('num:' + n, v[1] === '1', { file, from: p, to: p + 1, write: (y) => (y ? '1' : '0') }); }
        if (sws.has('def:' + n) && !body) { sws.get('def:' + n).site = { file, at }; }
      }
      return end + m[0].length;
    } else if (name === 'label' && (m = /^\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(rest))) labels.push({ key: m[1].trim(), file, at, where: where() });
    else if (VER_REF.test(name)) {
      m = /range$/.test(name) ? /^\*?\s*\{([^}]*)\}\s*\{([^}]*)\}/.exec(rest) : name === 'hyperref' ? /^\s*\[([^\]]*)\]/.exec(rest) : /^\*?\s*(?:\[[^\]]*\]\s*)*\{([^}]*)\}/.exec(rest);
      if (m && body) for (const k of m.slice(1).filter(Boolean).join(',').split(',')) if (k.trim() && !k.includes('#')) refs.push({ key: k.trim(), file, at, name, where: where() });
    }
    return undefined;
  });
  for (const s of sws.values()) {
    if (s.kind === 'def') s.value = defined.has(s.name);
    if (s.varies) s.value = null;
    values[s.id] = s.value;
    if (s.kind === 'newif' || s.kind === 'bool') s.labels = null;
    Object.assign(s, verNames(s));
  }
  // (a \newif that a package or the preamble uses for itself is no version)
  const used = new Set([...conds.map((c) => c.sw), ...labels.concat(refs).flatMap((x) => x.where.map(([id]) => id))]);
  const list = [...sws.values()].filter((s) => used.has(s.id) || s.type !== 'other');
  return { switches: list, all: sws, values, conds, labels, refs, inputs };
}
// (the names readSwitches and verCandidates act on, besides the switches' own)
const VER_NAMES = /^([{}]|input|code|begin|end|else|fi|if.*|not(bool|toggle)|label|(new|provide)(if|toggle|bool|boolean)|(toggle|bool)(true|false)|set(toggle|bool|boolean)|(in|ex)clude(comment|version)|[gex]?def|let|(new|renew|provide)command|newcount)$/;
const VER_REF = new RegExp('^(' + REF_CMDS + '|hyperref)$');

// What a switch is about, and the names of its two values.
function verNames(s) {
  const cap = s.name.replace(/version$/i, '').replace(/^./, (c) => c.toUpperCase()) || s.name;
  if (VER_ANON.test(s.name)) return { type: 'anon', full: false, labels: { true: 'Anonymous', false: 'Named' } };
  if (VER_SHORT.test(s.name)) return { type: 'length', full: false, labels: { true: /short/i.test(s.name) ? 'Short' : cap, false: 'Full' } };
  if (VER_FULL.test(s.name)) return { type: 'length', full: true, labels: { true: /full/i.test(s.name) ? 'Full' : cap, false: 'Short' } };
  return { type: 'other', full: true, labels: { true: cap, false: 'Not ' + s.name } };
}
// How the source writes it, for the panel and the messages
const verSource = (s) => ({ newif: '\\if' + s.name, bool: '\\ifbool{' + s.name + '}', toggle: '\\iftoggle{' + s.name + '}', env: '\\begin{' + s.name + '}', num: '\\ifnum\\' + s.name + '=1', def: '\\ifdefined\\' + s.name }[s.kind]);

// Called before the page is drawn: the values that grey its text.
VERSIONS.read = function (force) {
  const texts = verTexts(), key = Object.keys(texts).map((n) => n + '\0' + texts[n]);
  if (!force && VERSIONS.key && VERSIONS.main === DOC.main && VERSIONS.key.length === key.length && key.every((k, i) => k === VERSIONS.key[i])) { DOC.flags = VERSIONS.scan.flags; return VERSIONS.scan; }
  let scan;
  try { scan = readSwitches(texts); } catch (e) { console.error('versions', e); scan = { switches: [], all: new Map(), values: {}, conds: [], labels: [], refs: [], inputs: {} }; L.setSwitches([]); }
  scan.flags = Object.fromEntries(Object.entries(scan.values).filter(([, v]) => v !== null));
  Object.assign(VERSIONS, { scan, key, main: DOC.main });
  DOC.flags = scan.flags;
  return scan;
};
const verNow = () => { commit(); return VERSIONS.read(); };
// The switch the block keys use: the one chosen for this paper, else the
// one between a full and a short version
function verSwitch(scan = VERSIONS.scan) {
  const list = scan.switches, kept = VIEW.read().verswitch;
  return list.find((s) => s.id === kept) || list.find((s) => s.type === 'length') || list.find((s) => s.type === 'other') || list[0] || null;
}
const verLabel = (s, value) => s.labels[String(value)];

// The versions to build: every choice of two switches, else (more of them)
// this version and those that differ from it in one switch.
function verList(scan) {
  const list = scan.switches.filter((s) => s.value !== null);
  if (!list.length) return [];
  let all = [Object.fromEntries(list.map((s) => [s.id, s.value]))];
  if (list.length <= 2) for (const s of list) all = all.flatMap((v) => [{ ...v, [s.id]: s.full }, { ...v, [s.id]: !s.full }]).filter((v, i, a) => a.findIndex((w) => JSON.stringify(w) === JSON.stringify(v)) === i);
  else all = all.concat(list.map((s) => ({ ...all[0], [s.id]: !s.value })));
  return all.map((values) => {
    const name = list.map((s) => verLabel(s, values[s.id])).join(', ');
    return { values, name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'version', now: list.every((s) => values[s.id] === s.value) };
  });
}

// ---------------------------------------------------- changing the source

// Texts in which the switch has this value, or a message why not.
function withSwitch(texts, scan, id, value) {
  const s = scan.all.get(id), out = { ...texts };
  if (!s || s.value === null) return `${s ? verSource(s) : id} is set in the text of the paper: change it in the LaTeX view`;
  if (s.value === value) return out;
  const put = (file, a, b, src) => { out[file] = out[file].slice(0, a) + src + out[file].slice(b); };
  if (s.kind === 'def') {
    const line = new RegExp('(^|\\n)([ \\t]*)%+[ \\t]*(?=\\\\(?:def|newcommand)\\s*\\{?\\\\' + s.name + '(?![A-Za-z@]))');
    if (!value) {
      if (!s.site) return `\\${s.name} is not defined in the paper's own files`;
      const { file, at } = s.site;
      const eol = out[file].indexOf('\n', at), rest = out[file].slice(at, eol < 0 ? undefined : eol);
      if ((rest.match(/\{/g) || []).length !== (rest.match(/\}/g) || []).length || out[file].slice(out[file].lastIndexOf('\n', at - 1) + 1, at).trim()) return `The definition of \\${s.name} is not on a line of its own: change it in the LaTeX view`;
      put(file, at, at, '%');
      return out;
    }
    const order = [DOC.main, ...Object.keys(out).filter((n) => n !== DOC.main)];
    for (const n of order) { const m = line.exec(out[n]); if (m) { put(n, m.index + m[1].length + m[2].length, m.index + m[0].length, ''); return out; } }
    const m = /^[ \t]*\\documentclass\b/m.exec(out[DOC.main]);
    put(DOC.main, m ? m.index : 0, m ? m.index : 0, '\\def\\' + s.name + '{}\n');
    return out;
  }
  const last = s.sets[s.sets.length - 1];
  if (last && !last.nested) { put(last.file, last.from, last.to, last.write(value)); return out; }
  // set by another conditional (\ifdefined\FULL \fulltrue \fi), or never: a line of its own
  const at = last ? last.after : s.decl;
  if (!at) return `${verSource(s)}: no place found that sets it`;
  const line = { newif: `\\${s.name}${value}`, bool: `\\setboolean{${s.name}}{${value}}`, toggle: `\\toggle${value}{${s.name}}`, num: `\\def\\${s.name}{${value ? 1 : 0}}` }[s.kind];
  put(at.file, at.at, at.at, '\n' + (s.kind === 'bool' && !/\\newboolean\b/.test(texts[at.file]) ? `\\bool${value}{${s.name}}` : line));
  return out;
}

// Take these texts as the paper's, as one step of Undo.
async function verApply(texts) {
  if (SRC.on) await toggleSource(false);
  if (DIFF.on && leaveDiff()) return false;
  const y = viewAnchor();
  snapshot();
  for (const [n, t] of Object.entries(texts)) if (FILES[n]) FILES[n].text = t;
  render();
  restoreAnchor(y);
  return true;
}

async function setSwitch(id, value) {
  const scan = verNow(), texts = withSwitch(verTexts(), scan, id, value), s = scan.all.get(id);
  if (typeof texts === 'string') { toast(texts, 'error'); return; }
  if (s.value === value) return;
  const caret = captureEditorState();
  if (!await verApply(texts)) return;
  restoreEditorState(caret);
  toast(`${verLabel(s, value)} version: save to build it. Ctrl+Z goes back`, 'ok');
  drawVersions();
}

// A switch for a paper that has none (or one more): \newif\iffull, on, so
// that the PDF stays as it is.
function withNewSwitch(texts, name, on) {
  const file = [DOC.main, ...Object.keys(texts)].find((n) => /^[^%\n]*\\documentclass\b/m.test(texts[n] || ''));
  if (!file) return null;
  const t = texts[file], m = /^[^%\n]*?\\documentclass\s*/m.exec(t);
  let at = m.index + m[0].length;
  for (const open of ['[', '{']) if (t[at] === open) { const e = L.groupEnd(t, at); if (e < 0) return null; at = e; while (open === '[' && /\s/.test(t[at] || '')) at++; }
  const eol = t.indexOf('\n', at);
  if (eol >= 0 && /^[ \t]*(%.*)?$/.test(t.slice(at, eol))) at = eol;
  // (a class that stands in a switch between two editions: after the switch, or
  // the other edition would not have the new one)
  let depth = 0;
  for (const x of t.replace(/(^|[^\\])(%.*)$/gm, (a, b, c) => b + ' '.repeat(c.length)).matchAll(/\\newif\s*\\if[A-Za-z@]+|\\(if(?!thenelse)[A-Za-z@]*|fi)(?![A-Za-z@])/g)) {
    if (x.index >= at && !depth) break;
    if (!x[1]) continue;
    depth += x[1] === 'fi' ? -1 : 1;
    if (x.index >= at && !depth) { at = x.index + x[0].length; break; }
  }
  const names = verNames({ name }).labels;
  return { ...texts, [file]: t.slice(0, at) + `\n\\newif\\if${name}\n\\${name}${on}  % ${names[String(on)].toLowerCase()} version; \\${name}${!on}: ${names[String(!on)].toLowerCase()}` + t.slice(at) };
}
async function addSwitch(name) {
  name = (name || '').trim().replace(/^\\?(if(?=.))?/, '');
  if (!/^[A-Za-z]+$/.test(name)) { toast('The name of a switch has letters only, such as full or anon', 'error'); return false; }
  const scan = verNow(), all = Object.values(verTexts()).join('\n');
  if (scan.all.has(name) || new RegExp('\\\\(if' + name + '|' + name + '(true|false))(?![A-Za-z@])').test(all)) { toast(`\\if${name} is already in the paper`, 'error'); return false; }
  const texts = withNewSwitch(verTexts(), name, !VER_ANON.test(name) && !VER_SHORT.test(name));
  if (!texts) { toast('No \\documentclass found: the switch goes after it', 'error'); return false; }
  const caret = captureEditorState();
  if (!await verApply(texts)) return false;
  restoreEditorState(caret);
  toast(`Added \\newif\\if${name} after \\documentclass. The PDF stays the same`, 'ok');
  return true;
}

// ---- a block or sentences into one version

const verBlank = (t) => !/\S/.test(t);
const verLineStart = (t, p) => t.lastIndexOf('\n', p - 1) + 1;
const verLineEnd = (t, p) => { const e = t.indexOf('\n', p); return e < 0 ? t.length : e + 1; };
// A mark with the line it has to itself (its comment too), else with the
// spaces after it that LaTeX skips
function verExtent(t, [a, b], style) {
  const ls = verLineStart(t, a), le = verLineEnd(t, b);
  if (verBlank(t.slice(ls, a)) && /^[ \t\r]*(%.*)?\n?$/.test(t.slice(b, le)) && !(style === 'brace' && le === t.length && t[le - 1] !== '\n')) return [ls, le, true];
  return [a, style === 'brace' ? b : b + /^[ \t]*/.exec(t.slice(b))[0].length, false];
}
// The start and end of every environment of the text, and of what is in it
function verEnvs(t) {
  const out = [], open = [], re = /\\(begin|end)\s*\{([^{}]*)\}|\\[^]|%[^\n]*/g;
  let m;
  while ((m = re.exec(t))) {
    if (!m[1] || L.versionEnv(m[2]) || m[2] === 'document') continue;
    if (m[1] === 'begin') { open.push([m[2], m.index]); if (/^(lstlisting|verbatim|Verbatim|minted|comment)$/.test(m[2])) { const e = L.envEnd(t, m.index, m[2]); if (e > 0) { out.push([m.index, e, e, m.index]); open.pop(); re.lastIndex = e; } } continue; }
    for (let k = open.length - 1; k >= 0; k--) if (open[k][0] === m[2]) { out.push([open[k][1], m.index + m[0].length, open[k][1] + m[0].length + 2, m.index]); open.length = k; break; }
  }
  return out;
}

// The text t of a file with [a, b) in the version where the switch s is
// `side` (true or false), or in every version (null).  Marks of the paper are
// kept where they can be, and neighbours share one.  Returns { text, from,
// to } (where the block is now), or { error } or { same }.
function placeIn(t, conds, s, a, b, side, pair) {
  const trim = () => { while (a < b && /\s/.test(t[a])) a++; while (b > a && /\s/.test(t[b - 1])) b--; };
  const inside = (c) => c.open[0] >= a && c.close[1] <= b;
  const meets = (c) => c.open[0] < b && c.close[1] > a;
  const marks = (c) => [c.open, c.els, c.close].filter(Boolean);
  const envs = verEnvs(t);
  trim();
  for (let again = true, n = 0; again && n < 50; n++) {
    again = false;
    // half of a pair at an edge does not belong to the block
    for (const c of conds) if (meets(c) && !inside(c)) for (const [p, q] of marks(c)) {
      if (p < b && q > a && p <= a) { a = Math.max(a, q); again = true; }
      else if (p < b && q > a && q >= b) { b = Math.min(b, p); again = true; }
      if (again) trim();
    }
    // an environment that starts or ends in it is taken whole
    for (const [p, q, in1, in2] of envs) if (p < b && q > a && !(in1 <= a && in2 >= b) && !(p >= a && q <= b)) { a = Math.min(a, p); b = Math.max(b, q); again = true; }
  }
  if (a >= b) return { error: 'There is no text here to put in a version' };
  // an \item goes with its text
  const item = /\\item\s*(\[[^\]\n]*\])?\s*$/.exec(t.slice(0, a));
  if (item && /^\s*(\\item\b|\\end\s*\{)/.test(t.slice(b))) a = item.index;
  const own = conds.filter((c) => c.sw === s.id || (pair && c.sw === pair.id));
  const cut = conds.find((c) => !own.includes(c) && meets(c) && !inside(c) && !marks(c).every(([p, q]) => q <= a || p >= b));
  if (cut) return { error: `The selection has only one end of ${t.slice(...cut.open).trim()}: select all of it, or less` };
  if (L.tokenize(t.slice(a, b)).some((k) => k.t === 'cmd' && !k.cond && /^[{}]$/.test(k.name) && !own.some((c) => marks(c).some(([p, q]) => q > a && p < b)))) return { error: 'The selection has only one of the braces { }: select a little more or less' };
  if (s.kind === 'toggle' && side !== null && /\\begin\s*\{(lstlisting|verbatim|Verbatim|minted)\}|\\verb\b|\\lstinline\b/.test(t.slice(a, b))) return { error: `LaTeX cannot read code inside ${verSource(s)}{…}: put the code in a file of its own, or use a \\newif switch` };
  const stateOf = (c, second) => { const v = c.sw === s.id ? c.on : !c.on; return second ? !v : v; };

  // whole lines, or a piece of a line
  let whole = verBlank(t.slice(verLineStart(t, a), a)) && /^[ \t\r]*(%.*)?\n?$/.test(t.slice(b, verLineEnd(t, b)));
  if (whole) { a = verLineStart(t, a); b = verLineEnd(t, b); }
  else if (s.kind !== 'env') {
    b += /^[ \t]*/.exec(t.slice(b))[0].length;
    const nl = /^\r?\n[ \t]*(?=\S)/.exec(t.slice(b));
    if (nl && !/^\\(end|fi|else)\b/.test(t.slice(b + nl[0].length))) {
      if (verBlank(t.slice(verLineStart(t, a), a))) { b += nl[0].length; a = verLineStart(t, a); whole = true; } else b += nl[0].length;
    }
  }

  // the conditionals of this switch that change
  const maximal = own.filter((c) => inside(c) && !own.some((d) => d !== c && inside(d) && d.open[0] <= c.open[0] && d.close[1] >= c.close[1]));
  const twoSided = (c) => !!c.els && !verBlank(t.slice(c.open[1], c.els[0])) && !verBlank(t.slice(c.els[1], c.close[0]));
  let left = t.slice(a, b), pure = maximal.length > 0;
  for (const c of [...maximal].sort((x, y) => y.open[0] - x.open[0])) left = left.slice(0, c.open[0] - a) + left.slice(c.close[1] - a);
  pure = pure && verBlank(left.replace(/^[ \t]*%.*$/gm, ''));
  const around = own.filter((c) => meets(c) && !inside(c)).sort((x, y) => (x.close[1] - x.open[0]) - (y.close[1] - y.open[0]));
  const holder = around.filter((c) => c.open[1] <= a && c.close[0] >= b).slice(0, 1), partial = around.filter((c) => !(c.open[1] <= a && c.close[0] >= b));
  let work = [...new Set([...holder, ...(holder.length ? [] : partial)])];
  if ((side === null || pure) && maximal.some(twoSided)) return { error: 'This has one text for each version: put the cursor in the one you mean' };
  work = work.concat(maximal);
  if (holder.length && !maximal.length && holder[0].els && holder[0].els[0] < b && holder[0].els[1] > a) return { error: 'This has one text for each version: put the cursor in the one you mean' };
  if (side === null && !work.length) return { same: true };
  const near = (c) => { const e = [verExtent(t, c.open, c.style), verExtent(t, c.close, c.style)]; return { from: e[0][0], to: e[1][1], lines: e[0][2] && e[1][2] }; };
  if (side !== null && !holder.length) for (const c of own) {
    if (work.includes(c) || meets(c)) continue;
    const n = near(c);
    if (n.lines !== whole) continue;
    const last = c.els ? stateOf(c, true) : stateOf(c, false);
    if (n.to <= a && verBlank(t.slice(n.to, a)) && (last === side || !c.els)) work.push(c);
    else if (n.from >= b && verBlank(t.slice(b, n.from)) && (stateOf(c, false) === side)) work.push(c);
  }

  // the window as pieces { text, side, block }, with the marks between them
  let wa = a, wb = b;
  const cuts = [];
  for (const c of work) {
    const o = verExtent(t, c.open, c.style), e = c.els && verExtent(t, c.els, c.style), z = verExtent(t, c.close, c.style);
    const src = ([p, q]) => t.slice(p, q);
    cuts.push({ at: o[0], end: o[1], side: stateOf(c, false), open: { src: src(o), side: stateOf(c, false), one: !c.els, style: c.style, own: c.sw === s.id } });
    if (e) cuts.push({ at: e[0], end: e[1], side: stateOf(c, true) });
    cuts.push({ at: z[0], end: z[1], side: null, close: src(z) });
    wa = Math.min(wa, o[0]); wb = Math.max(wb, z[1]);
  }
  cuts.sort((x, y) => x.at - y.at);
  let pieces = [], at = wa, now = null, opened = null;
  const push = (p, q) => {
    for (const [x, y] of [[p, Math.min(q, a)], [Math.max(p, a), Math.min(q, b)], [Math.max(p, b), q]]) {
      if (x >= y) continue;
      const block = x >= a && y <= b;
      pieces.push({ text: t.slice(x, y), side: now, block, open: opened, cond: now !== null });
      opened = null;
    }
  };
  for (const c of cuts) {
    push(at, c.at);
    if (c.close !== undefined && pieces.length) pieces[pieces.length - 1].close = c.close;
    if (c.open) opened = c.open;
    now = c.side; at = Math.max(at, c.end);
  }
  push(at, wb);
  // the block goes there; in one that has parts of its own for one version
  // already, those stay (short text put in the full one would print nowhere)
  const has = new Set(pieces.filter((p) => p.block && !verBlank(p.text)).map((p) => p.side));
  const same = has.size === 1 && has.has(side);
  for (const p of pieces) if (p.block && (side === null || has.size === 1 || p.side === null)) p.side = side;
  if (work.length && !pieces.some((p) => p.block)) return { error: 'There is no text here to put in a version' };
  if (same || (side !== null && !has.has(null) && has.size > 1)) return { same: true };

  // blank lines at a cut go between the parts, not into them
  const spaced = [];
  for (const [i, p] of pieces.entries()) {
    const prev = pieces[i - 1], next = pieces[i + 1];
    let text = p.text, lead = '', tail = '';
    if (whole && p.side !== null && !verBlank(text)) {
      if (prev && prev.side !== p.side) { lead = /^(?:[ \t]*\r?\n)*/.exec(text)[0]; text = text.slice(lead.length); }
      if (next && next.side !== p.side) { const k = /\n((?:[ \t]*\r?\n)+)$/.exec(text); if (k) { tail = k[1]; text = text.slice(0, -tail.length); } }
    }
    if (lead) spaced.push({ text: lead, side: null });
    spaced.push({ ...p, text });
    if (tail) spaced.push({ text: tail, side: null });
  }
  // blank text between two parts goes into the first
  pieces = [];
  for (const [i, p] of spaced.entries()) {
    const prev = pieces[pieces.length - 1], next = spaced.slice(i + 1).find((q) => !verBlank(q.text) || q.side !== null);
    if (p.side === null && !p.block && verBlank(p.text) && prev && prev.side !== null && next && next.side !== null && (next.side === prev.side)) { prev.text += p.text; continue; }
    if (prev && prev.side === p.side && !(p.block && !prev.block) && !(prev.block && !p.block)) { prev.text += p.text; prev.close = p.close || prev.close; continue; }
    pieces.push({ ...p });
  }
  // runs of one side, and of the two sides after each other, in one conditional
  const groups = [];
  for (const p of pieces) {
    const g = groups[groups.length - 1];
    if (g && g.runs[g.runs.length - 1].side === p.side) g.runs[g.runs.length - 1].list.push(p);
    else if (g && p.side !== null && g.runs.length === 1 && g.runs[0].side !== null && s.kind !== 'env' && (g.runs[0].side === s.on || g.runs[0].list.some((q) => q.open && !q.open.one && q.open.own && q.open.side === g.runs[0].side && q.open.src.endsWith('\n') === (whole || s.kind === 'env')))) g.runs.push({ side: p.side, list: [p] });
    else groups.push({ runs: [{ side: p.side, list: [p] }] });
  }
  let out = '', from = -1, to = -1;
  const nl = whole || s.kind === 'env';
  const add = (list) => { for (const p of list) { if (/\\fi$/.test(out) && /^[A-Za-z@]/.test(p.text)) out += ' '; if (p.block && from < 0) from = out.length; out += p.text; if (p.block) to = out.length; } };
  for (const g of groups) {
    const [one, two] = g.runs;
    if (one.side === null) { add(one.list); continue; }
    if (s.kind === 'env' && one.side !== s.on && !pair) return { error: `This paper marks text with ${verSource(s)}, and has no environment for the ${verLabel(s, one.side).toLowerCase()} version` };
    const kept = g.runs.flatMap((r) => r.list), openWas = one.list.map((p) => p.open).find((o) => o && o.side === one.side && (two ? !/\\else|\}\{/.test(o.src) : o.one) && o.own && o.src.endsWith('\n') === nl), closeWas = kept.map((p) => p.close).filter((c) => c !== undefined && c.endsWith('\n') === nl).pop();
    const m = verMarks(s, one.side, !!two, nl, pair);
    if (nl && out && !out.endsWith('\n')) out = out.replace(/[ \t]+$/, '') + '\n';
    else if (nl && !out && wa > 0 && t[wa - 1] !== '\n') out = '\n';
    out += openWas ? openWas.src : m.open;
    add(one.list);
    if (nl && !out.endsWith('\n')) out += '\n';
    if (two) { out += m.els; add(two.list); if (nl && !out.endsWith('\n')) out += '\n'; }
    out += closeWas !== undefined && (s.kind !== 'toggle' && s.kind !== 'bool' || openWas && !two) && (s.kind !== 'env' || openWas) ? closeWas : m.close;
  }
  let after = t.slice(wb);
  if (/\\(fi|else)$/.test(t.slice(0, wa)) && /^[A-Za-z@]/.test(out)) { out = ' ' + out; from++; to++; }
  // \fi needs its space before a letter, and at a line's end needs none
  if (!nl) { if (/\\fi$/.test(out) && /^[A-Za-z@]/.test(after)) out += ' '; else if (/\\fi[ \t]+$/.test(out) && !/^[A-Za-z@]/.test(after) && !cuts.length) out = out.trimEnd(); }
  else if (s.kind === 'env' && !whole) after = after.replace(/^[ \t]*\n?/, '');
  return { text: t.slice(0, wa) + out + after, from: wa + from, to: wa + to };
}
// The marks around a part for `side`, as this paper writes them
function verMarks(s, side, two, lines, pair) {
  const nl = lines ? '\n' : '';
  if (s.kind === 'env') { const n = side === s.on ? s.name : pair.name; return { open: `\\begin{${n}}\n`, els: '', close: `\\end{${n}}\n` }; }
  if (s.kind === 'toggle' || (s.kind === 'bool' && s.brace)) {
    const c = lines ? '%\n' : '', head = s.opener, first = side === s.on;
    return { open: first ? head + c : head + '}{' + c, els: '}{' + c, close: (first && !two ? '}{}' : '}') + c };
  }
  const head = s.opener, gap = lines ? '\n' : ' ';
  return { open: side === s.on ? head + gap : head + '\\else' + gap, els: '\\else' + gap, close: '\\fi' + (lines ? nl : ' ') };
}
// The mark this paper opens the switch with most often
function verOpener(scan, s) {
  const count = new Map();
  for (const c of scan.conds) if (c.sw === s.id && FILES[c.file]) {
    const src = FILES[c.file].text.slice(...c.open), head = c.flipped ? src.replace(c.style === 'brace' ? /\}\s*\{$/ : /\s*\\else$/, '') : src, on = c.flipped ? !c.on : c.on;
    const k = JSON.stringify([head.trim(), on, c.style]);
    count.set(k, (count.get(k) || 0) + 1);
  }
  const top = [...count].sort((x, y) => y[1] - x[1])[0];
  if (top) { const [opener, on, style] = JSON.parse(top[0]); return { ...s, opener, on, brace: style === 'brace' }; }
  return { ...s, on: true, opener: { newif: '\\if' + s.name, bool: '\\if' + s.name, toggle: `\\iftoggle{${s.name}}{`, env: '', num: `\\ifnum\\${s.name}=1`, def: `\\ifdefined\\${s.name}` }[s.kind], brace: s.kind === 'toggle' };
}

// What the cursor or the selection stands for: [{ file, a, b, what }]
function verRanges() {
  const doc = $('#doc'), sel = getSelection(), act = document.activeElement;
  const lens = (segs, i) => segs.slice(0, i).reduce((n, x) => n + segSource(x, [], null, false).length, 0);
  const hull = (segs) => {
    const by = new Map();
    for (const s of segs) if (s.file && s.kind !== 'gap' && s.kind !== 'hidden') by.set(s.file, [...(by.get(s.file) || []), s]);
    const out = [];
    for (const [file, list] of by) { const all = FILES[file].segs, i = all.indexOf(list[0]), j = all.indexOf(list[list.length - 1]); out.push({ file, a: lens(all, i), b: lens(all, j + 1) }); }
    // a file read by a part that is taken whole is in it already
    const ins = VERSIONS.scan.inputs;
    return out.filter((r) => { for (let x = ins[r.file]; x; x = ins[x.file]) if (out.some((q) => q !== r && q.file === x.file && q.a <= x.at && x.at < q.b)) return false; return true; });
  };
  if (act && act.tagName === 'TEXTAREA' && act.closest('#doc .seg')) return hull([segOf(act)]).map((r) => ({ ...r, what: 'the listing' }));
  let r = sel.rangeCount && doc.contains(sel.anchorNode) ? sel.getRangeAt(0) : TEXT_CARET && TEXT_CARET.startContainer.isConnected ? TEXT_CARET : null;
  if (!r) return [];
  const el1 = (n, end, off) => { const k = n.nodeType === 1 && n.childNodes.length ? n.childNodes[Math.min(off, n.childNodes.length) - (end && off ? 1 : 0)] || n : n; return segOf(k.nodeType === 1 ? k : k.parentElement) || segOf(n.nodeType === 1 ? n : n.parentElement); };
  const from = el1(r.startContainer, false, r.startOffset);
  let to = r.collapsed ? from : el1(r.endContainer, true, r.endOffset);
  if (!from || !from.file) return [];
  if (!to || !to.file) to = from;
  if (from !== to) {
    const i = ORDER.indexOf(from), j = ORDER.indexOf(to), list = ORDER.slice(i, j + 1).filter((s) => s.el);
    return hull(list).map((x) => ({ ...x, part: true, what: `the ${list.length} selected blocks` }));
  }
  const all = FILES[from.file].segs, i = all.indexOf(from);
  if (from.kind === 'heading') {
    let j = sectionEnd(all, i, headingRank(from));
    const stop = all.findIndex((x, k) => k > i && k < j && (x.kind === 'hidden' || fixedIn([x])));
    if (stop > 0) j = stop;
    const h = headingTitle(from), a = lens(all, i);
    let b = lens(all, j);
    // (the last paragraph may have \bibliography right under it)
    if (j < all.length && all[j].kind === 'para') { const f = /^[^%\n]*?\\(bibliographystyle|bibliography|printbibliography|appendix|appendices|backmatter|begin\{thebibliography\}|end\{document\})/m.exec(segSource(all[j], [], null, false)); if (f) b += f.index + f[0].lastIndexOf('\\' + f[1]); }
    return [{ file: from.file, a, b, what: `the section “${h.length > 40 ? h.slice(0, 38) + '…' : h}”` }];
  }
  const at = lens(all, i), len = segSource(from, [], null, false).length;
  if (!r.collapsed && from.edit && from.edit.contains(r.startContainer) && from.edit.contains(r.endContainer) && (from.kind === 'para' || from.kind === 'quote')) {
    const a = sourceOffset(from, mcOff(from.edit, r.startContainer, r.startOffset)), b = sourceOffset(from, mcOff(from.edit, r.endContainer, r.endOffset));
    if (!verBlank(r.toString()) || b > a) return [{ file: from.file, a, b, part: true, what: 'the selection' }];
  }
  const item = r.collapsed && from.edit && from.edit.contains(r.startContainer) && itemAt(r) && verItem(verTexts()[from.file], sourceOffset(from, mcOff(from.edit, r.startContainer, r.startOffset)));
  if (item) return [{ file: from.file, ...item }];
  return [{ file: from.file, a: at, b: at + len, what: 'the ' + (BLOCK_NAMES[from.kind] || 'block') }];
}
// The list item around a place in a text, or its whole list where it is the
// only item (a list without an item does not build).
function verItem(t, at) {
  const m = PTEXT.mask(t), lists = PTEXT.envs(m).filter((e) => /^(itemize|enumerate|description)$/.test(e.env));
  const e = lists.filter((x) => x.open <= at && at <= x.close).sort((x, y) => (x.to - x.from) - (y.to - y.from))[0];
  if (!e) return null;
  const items = [...m.slice(e.open, e.close).matchAll(/\\item(?![A-Za-z@])/g)].map((x) => e.open + x.index).filter((i) => !lists.some((x) => x.from > e.from && x.to < e.to && x.from < i && i < x.to));
  if (items.length === 1) return { a: e.from, b: e.to, what: 'the list' };
  const k = items.findLastIndex((i) => i <= at);
  return k < 0 ? null : { a: items[k], b: k + 1 < items.length ? items[k + 1] : e.close, what: 'the list item' };
}

// side: 'full' (the full, or the first, version of the switch), 'other', 'both'
async function putIn(side) {
  if (SRC.on) { toast('Go back to the paper for that (Ctrl+Alt+E)', 'error'); return; }
  if (DIFF.on) { toast('Leave the diff for that (Ctrl+Alt+V)', 'error'); return; }
  let scan = verNow(), s = verSwitch(scan);
  if (!s) {
    if (side === 'both') { toast('This paper has one version'); return; }
    const keep = TEXT_CARET && TEXT_CARET.cloneRange();
    const asked = ask({ title: 'This paper has one version', text: 'Add a switch for a full and a short version? \\newif\\iffull goes after \\documentclass, set to the full version, so the PDF stays as it is.', buttons: ['Add the switch', 'Cancel'] });
    $('#ask-actions button').focus();
    const got = await asked;
    if (got.choice !== 'Add the switch') return;
    if (keep) caretBack(keep);
    snapshot();
    const held = SNAP_HOLD;
    // (the switch and the block are one step of Undo; the caret is found again by its text)
    SNAP_HOLD = true;
    try { if (await addSwitch('full')) await putIn(side); } finally { SNAP_HOLD = held; }
    return;
  }
  s = verOpener(scan, s);
  const value = side === 'both' ? null : side === 'full' ? s.full : !s.full;
  const pair = s.kind === 'env' ? scan.switches.find((x) => x.kind === 'env' && x.id !== s.id && x.type === s.type && x.full !== s.full) : null;
  const ranges = verRanges();
  if (!ranges.length) { toast('Put the cursor in the text first', 'error'); return; }
  const texts = verTexts(), refsWas = new Set(verWarnings(scan).map((w) => w.id));
  let place = null, changed = false;
  for (const r of ranges) {
    const got = placeIn(texts[r.file], scan.conds.filter((c) => c.file === r.file && c.close), s, r.a, r.b, value, pair);
    if (got.error) { toast(got.error, 'error'); return; }
    if (got.same) continue;
    texts[r.file] = got.text; changed = true;
    if (!place) place = { file: r.file, from: got.from, to: got.to, part: r.part };
    else place.end = { file: r.file, to: got.to };
  }
  const where = value === null ? 'in every version' : `in the ${verLabel(s, value).toLowerCase()} version only`;
  const what = ranges[0].what.replace(/^./, (c) => c.toUpperCase());
  if (!changed) { toast(`${what}: already ${where}`); return; }
  if (!await verApply(texts)) return;
  verSelect(place);
  scan = verNow();
  const fresh = verWarnings(scan).filter((w) => !refsWas.has(w.id));
  toast(`${what}: ${where}` + (fresh.length ? `. ${fresh.length === 1 ? 'A reference points' : fresh.length + ' references point'} into text its version does not have: see Versions` : ''), fresh.length ? 'error' : 'ok');
  drawVersions();
}
// The block just changed is selected again if it was a selection, else has
// the cursor; if the page hides it now, the next block has
function verSelect({ file, from, to, part, end }) {
  const first = segAtOffset(file, from) || ORDER.find((s) => s.file === file && s.el);
  if (!first || !first.edit) return;
  if (first.edit.closest('.offhide') || !first.edit.getClientRects().length) {
    const next = ORDER.slice(ORDER.indexOf(first)).find((s) => s.edit && s.edit.isContentEditable && s.edit.getClientRects().length);
    if (next) caretInBlock(next, false);
    return;
  }
  if (first.edit.tagName === 'TEXTAREA') { first.edit.focus({ preventScroll: true }); return; }
  if (!first.edit.isContentEditable) return;
  // (the offsets are set first at the end, then at the start, to make the selection)
  if (!part) { setPaperCaret(first, from); return; }
  const last = end || { file, to }, t = FILES[last.file].text;
  while (last.to > 0 && /\s/.test(t[last.to - 1])) last.to--;
  let to1 = segAtOffset(last.file, last.to - 1);
  if (!to1 || !to1.edit || !to1.edit.isContentEditable || !to1.edit.getClientRects().length) to1 = first;
  setPaperCaret(to1, last.to);
  const e = getSelection().getRangeAt(0).cloneRange();
  setPaperCaret(first, from);
  const b = getSelection().getRangeAt(0);
  if (!e.startContainer.parentElement.closest('.offhide, .offtext')) getSelection().setBaseAndExtent(b.startContainer, b.startOffset, e.startContainer, e.startOffset);
}

// --------------------------------------------------------------- references

// References printed in a version whose text does not have the label:
// [{ id, ref, label, version }]
function verWarnings(scan) {
  const by = new Map();
  for (const l of scan.labels) by.set(l.key, [...(by.get(l.key) || []), l]);
  const out = [], names = new Map(scan.switches.map((s) => [s.id, s]));
  const printed = (x, v) => x.where.every(([id, on]) => (id ? v[id] === undefined || v[id] === on : on));
  for (const r of scan.refs) {
    const labs = by.get(r.key);
    if (!labs) continue;       // no such label at all: the page says so
    const ids = [...new Set(labs.concat(r).flatMap((x) => x.where.map(([id]) => id)))].filter((id) => names.has(id)).slice(0, 6);
    if (!ids.length) continue;
    for (let k = 0; k < 1 << ids.length; k++) {
      const v = Object.fromEntries(ids.map((id, i) => [id, !!(k >> i & 1)]));
      if (!printed(r, v) || labs.some((l) => printed(l, v))) continue;
      const need = labs[0].where.filter(([id, on]) => names.has(id) && v[id] !== on)[0];
      if (!need) continue;
      const s = names.get(need[0]);
      out.push({ id: [r.file, r.key, r.at].join('\0').replace(/\0\d+$/, '') + '\0' + need.join(), ref: r, label: labs[0], version: verLabel(s, !need[1]), other: verLabel(s, need[1]) });
      break;
    }
  }
  return out;
}

// ------------------------------------------------- hiding what is left out

const verHides = () => VIEW.read().leftout === 'hide';
// Called by markLeftOut (app.js) each time it has found the parts left out.
VERSIONS.marked = function (parts) {
  VERSIONS.parts = parts;
  const hide = verHides() && !DIFF_SHOWN, keep = new Set();
  document.body.classList.toggle('hideleft', hide);
  for (const p of parts) {
    const c = p.from;
    const open = !hide || VERSIONS.shown.has(c);
    c.classList.toggle('offshown', hide && open);
    c.classList.toggle('offclosed', !open);
    if (hide) { c.tabIndex = 0; c.setAttribute('role', 'button'); } else { c.removeAttribute('tabindex'); c.removeAttribute('role'); }
    if (open) continue;
    let blocks = 0;
    const nodes = [];
    const between = (root, from, to) => {
      for (const n of [...root.childNodes]) {
        if (n.nodeType === 1 && n.classList.contains('tools')) continue;
        if (n === from || n === to || n.nodeType === 1 && n.contains(from || to)) { if (n !== from && n !== to) between(n, n.contains(from) ? from : null, n.contains(to) ? to : null); continue; }
        if (from && !(from.compareDocumentPosition(n) & 4)) continue;
        if (to && !(to.compareDocumentPosition(n) & 2)) continue;
        nodes.push(n);
      }
    };
    if (p.a === p.b) between(p.a.el, c, p.to);
    else {
      between(p.a.el, c, null);
      between(p.b.el, null, p.to);
      for (let k = ORDER.indexOf(p.a) + 1; k > 0 && k < ORDER.length && ORDER[k] !== p.b; k++) if (ORDER[k].el) { keep.add(ORDER[k].el); if (!ORDER[k].el.firstElementChild.classList.contains('quiet')) blocks++; }
    }
    const inBlocks = new Set();
    for (const n of nodes) {
      if (n.nodeType === 1) { keep.add(n); if (/\S/.test(n.textContent) && !n.matches('.nl, .hidden')) inBlocks.add(p.a.el.contains(n)); continue; }
      if (!n.data) continue;
      if (/\S/.test(n.data)) inBlocks.add(p.a.el.contains(n));
      let w = n.parentNode;
      if (!w.classList.contains('offtext')) { w = el('span', 'offtext'); n.replaceWith(w); w.append(n); }
      keep.add(w);
    }
    // (the line break after the last mark would start its line with a space)
    if (p.b !== p.a) for (let n = p.to.nextSibling; n && n.nodeType === 1 && n.matches('.nl'); n = n.nextSibling) keep.add(n);
    // the block with the last mark, and nothing after it, takes no room
    if (p.b !== p.a && p.b.edit && ![...p.b.edit.childNodes].some((n) => (n.nodeType === 3 ? /\S/.test(n.data) : !n.matches('.hidden, .nl, .offtext') && !keep.has(n)))) keep.add(p.b.el);
    const m = L.condAt(c.dataset.src || '', 0), s = m && m.sw && VERSIONS.scan && VERSIONS.scan.all.get(m.sw);
    blocks += inBlocks.size;
    c.dataset.off = (s && s.value !== null ? verLabel(s, !s.value) + ' version: ' : '') + (p.a === p.b ? 'text hidden' : `${blocks} block${blocks === 1 ? '' : 's'} hidden`);
    c.setAttribute('aria-label', c.dataset.off + ', press Enter to show');
    c.title = 'This text is in the source, not in the PDF of this version. Click to show it here';
  }
  for (const n of document.querySelectorAll('#doc .offhide')) if (!keep.has(n)) n.classList.remove('offhide');
  for (const n of document.querySelectorAll('#doc .offtext')) if (!keep.has(n)) { n.replaceWith(...n.childNodes); }
  for (const n of keep) if (!n.classList.contains('offtext')) n.classList.add('offhide');
};
// Show the hidden parts that a node or a range is in; true if there were any
VERSIONS.show = function (at) {
  if (DIFF_SHOWN || !document.body.classList.contains('hideleft')) return false;
  let r = at;
  if (at.nodeType) { r = document.createRange(); r.selectNode(at); }
  const hit = VERSIONS.parts.filter((p) => !VERSIONS.shown.has(p.from) && p.from.isConnected && p.to.isConnected && (() => {
    const q = document.createRange();
    q.setStartAfter(p.from); q.setEndBefore(p.to);
    // (a block that only holds the mark of a part is not in it)
    if (at.nodeType === 1 && at.contains(p.from) && at.contains(p.to)) return false;
    return r.compareBoundaryPoints(Range.END_TO_START, q) < 0 && r.compareBoundaryPoints(Range.START_TO_END, q) > 0;
  })());
  for (const p of hit) VERSIONS.shown.add(p.from);
  if (hit.length) markLeftOut();
  return hit.length > 0;
};
function setHide(on) {
  const y = viewAnchor();
  VIEW.save('leftout', on ? 'hide' : 'show');
  VERSIONS.shown = new WeakSet();
  markLeftOut();
  restoreAnchor(y);
  toast(on ? (VERSIONS.parts.length ? 'Text not in this version is hidden, with a mark where it is' : 'Nothing is left out of this version') : 'Text not in this version is shown in grey', 'ok');
  drawVersions();
}
$('#doc').addEventListener('click', (e) => {
  const c = e.target.closest && e.target.closest('.chip.offclosed, .chip.offshown');
  if (!c) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (VERSIONS.shown.has(c)) VERSIONS.shown.delete(c); else VERSIONS.shown.add(c);
  markLeftOut();
}, true);
// A selection that takes in hidden text shows it, so nobody deletes or copies
// what they cannot see.
let verMouse = false;
function verSelection() {
  const s = getSelection();
  if (verMouse || !document.body.classList.contains('hideleft') || !s.rangeCount || !$('#doc').contains(s.anchorNode)) return;
  const r = s.getRangeAt(0);
  if (!r.collapsed) VERSIONS.show(r);
  else if (r.startContainer.nodeType === 3 && r.startContainer.parentElement.closest('.offhide, .offtext')) VERSIONS.show(r.startContainer);
}
document.addEventListener('selectionchange', verSelection);
document.addEventListener('pointerdown', () => { verMouse = true; }, true);
addEventListener('pointerup', () => { verMouse = false; verSelection(); }, true);
addEventListener('pointercancel', () => { verMouse = false; }, true);
document.addEventListener('keydown', (e) => {
  if (!document.body.classList.contains('hideleft')) return;
  const c = e.target.closest && e.target.closest('.chip.offclosed, .chip.offshown');
  if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopImmediatePropagation(); c.click(); return; }
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
  verMouse = false;
  verSelection();
  // deleting towards a hidden part shows it first, and deletes nothing
  const k = keyName(e), fn = TEXT_KEYS[k], is = (id) => fn && keysOfAct(id).includes(k);
  const back = e.key === 'Backspace' || is('delback') || is('deltospace'), fwd = e.key === 'Delete';
  const sel = getSelection();
  if (!(back || fwd) || !sel.isCollapsed || !sel.rangeCount || !$('#doc').contains(sel.anchorNode)) return;
  const at = sel.getRangeAt(0), seg = segOf(sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
  if (!seg || !seg.edit || !seg.edit.isContentEditable) return;
  const near = VERSIONS.parts.find((p) => {
    if (VERSIONS.shown.has(p.from) || !p.from.isConnected) return false;
    const r = document.createRange();
    try {
      if (back) { r.setStartAfter(p.to); r.setEnd(at.startContainer, at.startOffset); } else { r.setStart(at.startContainer, at.startOffset); r.setEndBefore(p.from); }
    } catch (x) { return false; }
    if (r.collapsed && r.startContainer !== at.startContainer && !(p.from.compareDocumentPosition(at.startContainer) & (back ? 4 : 2))) return false;
    if ((back ? p.to.compareDocumentPosition(at.startContainer) & 2 : p.from.compareDocumentPosition(at.startContainer) & 4) && !(at.startContainer.nodeType === 1 && at.startContainer.contains(p.from))) return false;
    const f = r.cloneContents();
    f.querySelectorAll('.tools, .chip.hidden, .pagemark, .chip.nl').forEach((n) => n.remove());
    return !/\S/.test(f.textContent) && !f.querySelector('img, .chip, textarea');
  });
  if (!near) return;
  e.preventDefault(); e.stopImmediatePropagation();
  VERSIONS.shown.add(near.from);
  markLeftOut();
  toast('There is hidden text here: it is shown now, and nothing was deleted');
}, true);

// ------------------------------------------------------------------- words

// The words of the page by the switches they depend on; returns how many are
// in parts that this version leaves out.
VERSIONS.wordsOut = function () {
  const by = VERSIONS.words = new Map(), stack = [];
  if (!DOC || !VERSIONS.scan) return 0;
  if (DIFF_SHOWN) return countWords.out || 0;    // (the diff draws old text too)
  const some = document.querySelector('#doc .chip.hidden[data-cond]');
  const add = (n) => {
    if (!n) return;
    const key = JSON.stringify(stack.filter((c) => c.sw || c.value !== null).map((c) => (c.sw ? [c.sw, c.on !== c.inElse] : ['', c.value !== c.inElse])));
    by.set(key, (by.get(key) || 0) + n);
  };
  for (const seg of ORDER) {
    if (!seg.edit || !seg.edit.isConnected || !seg.el || !seg.el.isConnected) continue;
    const text = seg.edit.tagName !== 'TEXTAREA', chips = some ? [...seg.edit.querySelectorAll('.chip.hidden[data-cond]')] : [];
    if (!chips.length) { if (text) add(wordsOf(seg.edit)); continue; }
    const r = document.createRange();
    r.selectNodeContents(seg.edit);
    for (const c of chips) {
      r.setEndBefore(c); add(wordsOf(r.cloneContents()));
      const m = L.condAt(c.dataset.src || '', 0);
      if (c.dataset.cond === 'end') stack.pop();
      else if (c.dataset.cond === 'else') { if (stack.length) stack[stack.length - 1].inElse = true; }
      else stack.push({ sw: m && m.sw, on: m && m.on, value: m && /^if(true|false)$/.test(m.name) ? m.name === 'iftrue' : null, inElse: false });
      r.selectNodeContents(seg.edit); r.setStartAfter(c);
    }
    add(wordsOf(r.cloneContents()));
  }
  let all = 0;
  for (const n of by.values()) all += n;
  return all - wordsIn(VERSIONS.scan.values);
};
function wordsIn(values) {
  let n = 0;
  for (const [key, k] of VERSIONS.words) if (JSON.parse(key).every(([id, on]) => (id ? values[id] === undefined || values[id] === null || values[id] === on : on))) n += k;
  return n;
}

// ----------------------------------------------------------- building all

const verStamp = (texts) => { let h = 5381; for (const n of Object.keys(texts).sort()) for (const c of n + '\0' + texts[n]) h = (h * 33 ^ c.codePointAt(0)) >>> 0; return h.toString(36); };
const verOff = () => { try { return JSON.parse(VIEW.read().veroff || '[]'); } catch (e) { return []; } };
async function buildVersions() {
  const scan = verNow(), texts = verTexts(), off = verOff(), send = [];
  for (const v of verList(scan).filter((x) => !off.includes(x.slug))) {
    let t = texts;
    for (const [id, value] of Object.entries(v.values)) {
      t = withSwitch(t, id === Object.keys(v.values)[0] ? scan : readSwitches(t), id, value);
      if (typeof t === 'string') { L.setSwitches([...scan.all.values()]); toast(t, 'error'); return; }
    }
    send.push({ slug: v.slug, name: v.name, stamp: verStamp(texts), files: Object.fromEntries(Object.entries(t).filter(([n]) => t[n] !== FILES[n].disk)) });
  }
  L.setSwitches([...scan.all.values()]);
  if (!send.length) { toast('Tick a version to build first', 'error'); return; }
  const r = await fetch('/api/versions/build', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ versions: send }) }).catch(() => null);
  const got = r && await r.json().catch(() => ({}));
  if (!r || !r.ok) { toast('Could not build the versions: ' + ((got && got.error) || 'no answer from the server'), 'error'); return; }
  toast(`Building ${send.length} version${send.length === 1 ? '' : 's'}: see Versions`);
  openPanel('versions');
}
let verTimer = null;
async function pollVersions() {
  clearTimeout(verTimer);
  const was = VERSIONS.build.running;
  const r = await fetch('/api/versions').then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (r) VERSIONS.build = r;
  if (PANELS.shown === 'versions') drawVersions(false);
  if (r && r.running) verTimer = setTimeout(pollVersions, 1000);
  else if (was && r) {
    const bad = Object.values(r.items).filter((i) => i.state === 'error').length;
    toast(bad ? `${bad} version${bad === 1 ? '' : 's'} did not build: see Versions` : 'Every version is built', bad ? 'error' : 'ok');
  }
}

// ------------------------------------------------------------------ panel

let verDrawn = null;
function drawVersions(poll = true) {
  setPanelBadge('versions', VERSIONS.scan ? verWarnings(VERSIONS.scan).length : 0);
  if (PANELS.shown !== 'versions' || !DOC) return;
  if (poll) pollVersions();
  const box = $('#panel-versions'), scan = verNow();
  const focus = box.contains(document.activeElement) ? document.activeElement.dataset.id : null, top = box.scrollTop;
  const btn = (text, id, fn, title) => { const b = el('button', '', text); b.dataset.id = id; b.type = 'button'; b.onclick = fn; if (title) b.title = title; return b; };
  const out = [], part = (title) => { const s = el('section', 'ver-part'); s.append(el('h4', '', title)); out.push(s); return s; };
  const key = (id) => { const k = keysOfAct(id)[0]; return k ? ` (${prettyChord(k)})` : ''; };
  if (!scan.switches.length) {
    const s = part('One version');
    s.append(el('p', '', 'This paper has no switch between versions. With one, the same source prints a full and a short version, and each block can be in one of them or in both.'));
    s.append(btn('Add a full and a short version', 'add-full', () => addSwitch('full').then(() => drawVersions()), 'Adds \\newif\\iffull after \\documentclass. The PDF stays the same'));
  } else {
    const s = part('This version');
    for (const w of scan.switches) {
      const row = el('div', 'ver-row');
      const name = el('code', '', verSource(w)); name.title = 'The switch in the source';
      row.append(name);
      if (w.value === null) row.append(el('span', 'small', 'changes within the text: set it in the source'));
      else {
        const g = el('span', 'ver-choice'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'Version of ' + verSource(w));
        for (const v of [w.full, !w.full]) { const b = btn(verLabel(w, v), `set-${w.id}-${v}`, () => setSwitch(w.id, v), `Print this version: changes the switch in the source`); b.setAttribute('aria-pressed', String(w.value === v)); g.append(b); }
        row.append(g);
      }
      s.append(row);
    }
    const lab = el('label', 'ver-hide'), tick = el('input'); tick.type = 'checkbox'; tick.checked = verHides(); tick.dataset.id = 'hide'; tick.onchange = () => setHide(tick.checked);
    lab.append(tick, 'Hide the text this version leaves out' + key('versionhide'));
    s.append(lab);

    const chosen = verSwitch(scan), b = part('The block or selection');
    if (scan.switches.length > 1) {
      const pick = el('select'); pick.dataset.id = 'pick'; pick.setAttribute('aria-label', 'The switch for blocks');
      for (const w of scan.switches) { const o = el('option', '', verSource(w)); o.value = w.id; o.selected = w === chosen; pick.append(o); }
      pick.onchange = () => { VIEW.save('verswitch', pick.value); drawVersions(false); };
      b.append(pick);
    }
    const g = el('div', 'ver-choice');
    for (const [side, id, text] of [['full', 'versionfull', verLabel(chosen, chosen.full) + ' only'], ['other', 'versionshort', verLabel(chosen, !chosen.full) + ' only'], ['both', 'versionboth', 'Both']]) {
      const x = btn(text, 'put-' + side, () => putIn(side), 'Put the block at the cursor there' + key(id));
      x.onmousedown = (e) => e.preventDefault();   // the selection stays in the text
      g.append(x);
    }
    b.append(g, el('p', 'small', 'In a heading: the whole section.'));

    const a = part('All versions'), list = verList(scan), off = verOff(), table = el('table', 'ver-list'), head = el('tr'), stamp = verStamp(verTexts());
    for (const h of ['', 'Version', 'Words', 'Pages']) head.append(el('th', '', h));
    table.append(head);
    VERSIONS.wordsOut();
    for (const v of list) {
      const tr = el('tr', v.now ? 'now' : ''), it = VERSIONS.build.items[v.slug];
      const c = el('input'); c.type = 'checkbox'; c.checked = !off.includes(v.slug); c.dataset.id = 'tick-' + v.slug; c.setAttribute('aria-label', 'Build ' + v.name);
      c.onchange = () => VIEW.save('veroff', JSON.stringify(c.checked ? verOff().filter((x) => x !== v.slug) : [...verOff(), v.slug]));
      const cells = [c, v.name, wordsIn(v.values).toLocaleString('en'), ''].map((x) => { const td = el('td'); td.append(x); return td; });
      if (v.now) cells[1].append(el('span', 'small', ' shown'));
      if (it) {
        if (it.pages) { const old = it.stamp !== stamp; const p = btn(it.pages + (old ? '*' : ''), 'pdf-' + v.slug, () => window.open('/api/versions/pdf?name=' + encodeURIComponent(v.slug) + '&' + Date.now(), '_blank'), `Open ${it.path}` + (old ? '. The paper has changed since this was built' : '')); p.setAttribute('aria-label', `${it.pages} pages, open the PDF of ${v.name}`); cells[3].append(p); }
        if (it.state === 'running' || it.state === 'queued') cells[3].append(el('span', 'small', it.state === 'running' ? ' building…' : ' waiting…'));
      }
      tr.append(...cells); table.append(tr);
      const say = it && (it.state === 'error' ? it.message : it.undefined ? `${it.undefined} undefined reference${it.undefined === 1 ? '' : 's'} or citation${it.undefined === 1 ? '' : 's'}` : '');
      if (say) { const m = el('tr'), td = el('td', 'ver-bad', say); td.colSpan = 4; m.append(td); table.append(m); }
    }
    const go = btn(VERSIONS.build.running ? 'Building…' : 'Build the ticked versions', 'build', buildVersions, 'One PDF for each, in .paper-editor/versions' + key('versionbuild'));
    go.disabled = VERSIONS.build.running;
    a.append(table, go, el('p', 'small', 'The PDFs go to .paper-editor/versions, with the edits not saved yet. The source files do not change.'
      + (list.some((v) => (VERSIONS.build.items[v.slug] || {}).pages && VERSIONS.build.items[v.slug].stamp !== stamp) ? ' * built before the last edits.' : '')));

    const w = verWarnings(scan), r = part('References between versions');
    if (!w.length) r.append(el('p', 'small', 'No reference points into text that its version does not have.'));
    for (const [i, x] of w.entries()) {
      const line = el('button', 'ver-ref'); line.dataset.id = 'ref-' + i; line.type = 'button';
      line.append(el('code', '', `\\${x.ref.name}{${x.ref.key}}`), ` in the ${x.version.toLowerCase()} version points to text in the ${x.other.toLowerCase()} version only`);
      line.title = 'Go to the reference';
      line.onclick = () => verGo(x.ref);
      r.append(line);
    }
  }
  const more = el('details', 'ver-more'), form = el('form'), name = el('input');
  more.append(el('summary', '', scan.switches.length ? 'Add another switch' : 'Add a switch of another name'));
  name.placeholder = 'anon'; name.setAttribute('aria-label', 'Name of the switch'); name.spellcheck = false; name.dataset.id = 'newname';
  const old = box.querySelector('.ver-more'); if (old) { more.open = old.open; name.value = old.querySelector('input').value; }
  form.append(name, btn('Add', 'addname', null));
  form.querySelector('button').type = 'submit';
  form.onsubmit = (e) => { e.preventDefault(); addSwitch(name.value).then((ok) => { if (ok) { name.value = ''; more.open = false; drawVersions(); } }); };
  more.append(form);
  out.push(more);
  box.replaceChildren(...out);
  box.scrollTop = top;
  const again = focus && box.querySelector(`[data-id="${CSS.escape(focus)}"]`);
  if (again) again.focus({ preventScroll: true });
}
async function verGo({ file, at }) {
  if (SRC.on) await toggleSource(false);
  const seg = segAtOffset(file, at);
  if (!seg || !seg.el) { toast('That place is not on the page: see the source', 'error'); return; }
  navPush();
  showLeftOut(seg.el);
  if (seg.edit && seg.edit.isContentEditable && (seg.kind === 'para' || seg.kind === 'quote')) setPaperCaret(seg, at);
  revealChanged(seg.el.getBoundingClientRect(), seg);
  seg.el.classList.add('boxflash');
  setTimeout(() => seg.el.classList.remove('boxflash'), 1200);
}
// the panel follows the text
document.addEventListener('input', (e) => { if (e.target.closest && e.target.closest('#doc')) { clearTimeout(verDrawn); verDrawn = setTimeout(() => { if (!SRC.on && !DIFF_SHOWN && !mcActive()) { verNow(); drawVersions(false); } }, 1200); } });

ACTION_DEFS.push(
  ['versionfull', 'Versions: the block at the cursor (in a heading, the section) or the selection in the full version only', 'global', ['C-M-7'], () => putIn('full')],
  ['versionshort', 'Versions: the same, in the short version only', 'global', ['C-M-8'], () => putIn('other')],
  ['versionboth', 'Versions: the same, in both versions', 'global', ['C-M-9'], () => putIn('both')],
  ['versionnext', 'Versions: print the other version (changes the switch in the source)', 'global', ['C-M-6'], () => { const s = verSwitch(verNow()); if (s) setSwitch(s.id, !s.value); else toast('This paper has one version: see Versions in the ☰ menu'); }],
  ['versionhide', 'Versions: hide the text this version leaves out, or show it in grey', 'global', ['C-M-H'], () => setHide(!verHides())],
  ['versionbuild', 'Versions: build every version into a PDF of its own', 'global', [], () => { if (verList(verNow()).length) buildVersions(); else openPanel('versions'); }],
);
addPanel({ id: 'versions', title: 'Versions', icon: '<circle cx="8" cy="8" r="5.8"/><path d="M8 2.2v11.6M10.5 3.5v9M12.5 5v6"/>', keys: ['C-M-V'], open: () => drawVersions() });

// the button beside every block: a small menu
BLOCK_TOOLS.push((box) => {
  if (!BLOCK_NAMES[box.seg.kind] || box.firstChild.classList.contains('quiet')) return null;   // a block that shows no text
  const b = el('button', 'vertool', '◐');
  b.title = 'The versions this block is in';
  b.setAttribute('aria-label', 'The versions this block is in');
  b.onclick = (e) => { e.stopPropagation(); verMenu(box, b); };
  return b;
});
function verMenu(box, anchor) {
  const old = $('#vermenu'); if (old) old.remove();
  const s = verSwitch(verNow()), m = el('div'); m.id = 'vermenu'; m.setAttribute('role', 'menu');
  const off = () => { m.remove(); document.removeEventListener('pointerdown', away, true); };
  const away = (e) => { if (!m.contains(e.target)) off(); };
  const names = s ? [verLabel(s, s.full), verLabel(s, !s.full)] : ['Full', 'Short'];
  for (const [side, id, text] of [['full', 'versionfull', names[0] + ' version only'], ['other', 'versionshort', names[1] + ' version only'], ['both', 'versionboth', 'Both versions']]) {
    const b = el('button', '', text), k = keysOfAct(id)[0]; b.setAttribute('role', 'menuitem');
    if (k) b.append(el('kbd', '', prettyChord(k)));
    b.onclick = () => {
      off();
      const sel = getSelection();
      if (!sel.rangeCount || sel.isCollapsed || segOf(sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement) !== box.seg) {
        const seg = box.seg;
        if (seg.edit && seg.edit.tagName === 'TEXTAREA') seg.edit.focus({ preventScroll: true });
        else { const r = document.createRange(); r.selectNodeContents(seg.edit || seg.el); r.collapse(true); if (seg.edit) seg.edit.focus({ preventScroll: true }); sel.removeAllRanges(); sel.addRange(r); }
      }
      putIn(side);
    };
    m.append(b);
  }
  m.addEventListener('keydown', (e) => {
    const all = [...m.children], i = all.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); off(); anchor.focus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus(); }
  });
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 8) + 'px';
  m.firstChild.focus({ preventScroll: true });
  document.addEventListener('pointerdown', away, true);
}
// (the paper may have been drawn before this file was read)
if (DOC && ORDER.length) { RENDER_STAMP = ''; redraw(); }
