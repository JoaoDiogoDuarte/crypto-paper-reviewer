// What Checks says is never used can be deleted, and of two things that are one
// the author chooses which name stays.  Both are plans of edits on the texts as
// they are at that moment, applied as one step of undo (applyEdits).
//
//   UNUSED.can(f), UNUSED.run([f, …])     deleting: a macro, a label, an entry of a .bib
//   UNUSED.unify(f, way)                  way: one of f.same (checks-core.js)
//
// Before something is deleted it is looked for again in every file of the folder
// that could use it: files the page does not show, other documents that read the
// same file, classes and packages.  If it is there, it stays, and that is said.
'use strict';
const UNUSED = {};
{
  const PC = PaperChecks, NAMES = { 'macro-unused': ['macro', 'macros'], 'label-unused': ['label', 'labels'], 'cite-unused': ['entry', 'entries'] };
  const what = (f) => f.id.slice(f.kind.length + 1);
  const shown = (f) => (f.kind === 'macro-unused' ? '\\' : '') + what(f);
  const count = (n, [one, many]) => (n === 1 ? `one ${one}` : `${n} ${many}`);
  const lineOf = (t, at) => { let n = 1; for (let i = t.indexOf('\n'); i >= 0 && i < at; i = t.indexOf('\n', i + 1)) n++; return n; };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  class Stay extends Error {}
  UNUSED.can = (f) => f.kind in NAMES;

  // ------------------------------------------------ the files of the folder

  // { files, unread, classes, links }, with the texts of the page in the place of those on disk
  async function beside(macros) {
    const r = await fetch('/api/checks/beside', { method: 'POST', headers: { 'X-Token': TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ macros }) }).catch(() => null);
    if (!r || !r.ok) return null;
    const b = await r.json();
    for (const [n, x] of Object.entries(SRC.extra)) if (typeof x.text === 'string' && !x.truncated) b.files[n] = x.text;
    for (const [n, x] of Object.entries(FILES)) if (srcDoc(n)) b.files[n] = x.text;
    b.masked = {};
    b.mask = (n) => (b.masked[n] === undefined ? (b.masked[n] = /\.bib$/i.test(n) ? b.files[n] : PC.mask(b.files[n])) : b.masked[n]);
    return b;
  }
  const RE_READS = /\\(input|include|includeonly|subfile|usepackage|RequirePackage|documentclass|LoadClass|bibliography|addbibresource|externaldocument|externalcitedocument)\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}|\\input\s+([^\s{}\\]+)|\\(?:sub)?import\*?\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g;
  // the files that one reads, and those that they read
  function reach(b, from) {
    const seen = new Set([from]), todo = [from];
    while (todo.length) {
      const n = todo.pop(), dir = n.includes('/') ? n.slice(0, n.lastIndexOf('/') + 1) : '';
      if (/\.bib$/i.test(n)) continue;
      const take = (arg, exts) => {
        const a = arg.trim().replace(/^\.\//, '');
        for (const base of [a, dir + a]) for (const e of ['', ...exts]) {
          const name = base.split('/').reduce((o, p) => (p === '..' ? o.slice(0, -1) : p === '.' || !p ? o : [...o, p]), []).join('/') + e;
          if (b.files[name] !== undefined) { if (!seen.has(name)) { seen.add(name); todo.push(name); } return; }
        }
      };
      for (const m of b.mask(n).matchAll(RE_READS)) {
        if (m[3]) take(m[3], ['.tex']);
        else if (m[5]) take(m[4] + '/' + m[5], ['.tex']);
        else for (const a of m[2].split(',')) take(a, /package/i.test(m[1]) ? ['.sty'] : /lass/.test(m[1]) ? ['.cls'] : /bib/.test(m[1]) ? ['.bib'] : ['.tex']);
      }
      if (n === DOC.main) for (const f of Object.keys(FILES)) if (srcDoc(f) && !seen.has(f)) { seen.add(f); todo.push(f); }
    }
    return seen;
  }
  // the documents of the folder: { name: the files they read }; the paper first
  function documents(b) {
    if (b.docs) return b.docs;
    b.docs = { [DOC.main]: reach(b, DOC.main) };
    for (const n of Object.keys(b.files)) if (n !== DOC.main && /\.(?:tex|ltx)$/i.test(n) && !b.docs[DOC.main].has(n) && /\\document(?:class|style)(?![A-Za-z])|\\begin\s*\{document\}/.test(b.mask(n))) b.docs[n] = reach(b, n);
    return b.docs;
  }
  // where something that stands in `file` could be used: the paper, the other
  // documents that read that file, and what no document reads
  function scope(b, file) {
    const docs = documents(b), out = new Set(docs[DOC.main]), all = new Set();
    for (const [n, files] of Object.entries(docs)) { for (const f of files) all.add(f); if (files.has(file)) for (const f of files) out.add(f); else if (n !== DOC.main && [...files].some((f) => f === DOC.main)) for (const f of files) out.add(f); }
    for (const n of Object.keys(b.files)) if (!all.has(n) && !/\.bib$/i.test(n)) out.add(n);
    // (one that takes over the labels of this paper: \externaldocument)
    for (const [n, files] of Object.entries(docs)) if (n !== DOC.main && [...files].some((f) => !/\.bib$/i.test(f) && [...b.mask(f).matchAll(/\\external(?:cite)?document\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g)].some((m) => m[1].trim().replace(/^\.\//, '').replace(/\.tex$/, '') === DOC.main.replace(/\.tex$/, '')))) for (const f of files) out.add(f);
    return [...out].filter((n) => b.files[n] !== undefined).sort((x, y) => (srcDoc(y) ? 1 : 0) - (srcDoc(x) ? 1 : 0));
  }
  const usedAt = (b, n, at, name) => { throw new Stay(`${name} is used in ${n}, line ${lineOf(b.files[n], at)}`); };

  // the names that a file has between braces after a command
  function namesIn(b, n) {
    b.names = b.names || {};
    if (b.names[n]) return b.names[n];
    const out = [];
    for (const m of b.mask(n).matchAll(/\\([A-Za-z@]+)\*?\s*(?:\[[^\]]*\]\s*)*((?:\{[^{}]*\}\s*){1,6})|\\hyperref\s*\[([^\]]*)\]/g)) {
      if (m[3] !== undefined) { out.push([m.index, m[3].trim(), 'hyperref']); if (!m[2]) continue; }
      if (/^(?:label|begin|end|bibitem|input|include)$/.test(m[1])) continue;
      for (const g of (m[2] || '').matchAll(/\{([^{}]*)\}/g)) for (const k of g[1].split(',')) out.push([m.index, k.trim(), m[1]]);
    }
    // \hyperref[key]{words}: the words are matched above, the key is in brackets
    for (const m of b.mask(n).matchAll(/\\hyperref\s*\[([^\]]*)\]/g)) out.push([m.index, m[1].trim(), 'hyperref']);
    return (b.names[n] = out);
  }

  // -------------------------------------------------------- what is deleted

  // Without text[a, b): with its line when nothing else stands on it.  A
  // comment behind it stays.
  function cut(file, text, a, b, bib = false) {
    const start = text.lastIndexOf('\n', a - 1) + 1, nl = text.indexOf('\n', b), end = nl < 0 ? text.length : nl;
    const before = text.slice(start, a), after = text.slice(b, end);
    if (!before.trim() && (bib ? /^\s*$/ : /^[ \t]*%?\s*$/).test(after)) return { file, from: start, to: nl < 0 ? end : end + 1, text: '' };
    return { file, from: a, to: b, text: !bib && /\\[A-Za-z@]+$/.test(before) && /^[A-Za-z@]/.test(after) ? ' ' : '' };
  }
  function macroEdits(b, f) {
    const name = what(f), N = '\\' + name, all = [];
    for (const n of documents(b)[DOC.main]) {
      if (!srcDoc(n)) continue;
      const list = PC.readMacros(b.mask(n));
      for (const d of list) if (d.name === name) {
        if (d.body === null || d.cmd === 'let' || list.some((x) => x !== d && x.start < d.start && d.start < x.end)) throw new Stay(`${N} is defined in a way that has to be deleted by hand`);
        all.push({ ...d, file: n });
      }
    }
    const p = f.places[0];
    if (!all.some((d) => d.file === p.file && d.start === p.at)) throw new Stay(`The definition of ${N} is not where it was`);
    if ((b.classes[name] || []).length) throw new Stay(`${N} is named in ${b.classes[name].slice(0, 2).join(' and ')}, which the paper loads`);
    if (/^theH|autorefname$/.test(name)) throw new Stay(`${N} is read by the package hyperref`);
    const re = new RegExp(`\\\\${esc(name)}(?![A-Za-z@])`, 'g'), byName = new RegExp(`(?:\\\\csname\\s*|\\\\(?:@?nameuse|@nameuse|csuse|csname|@ifundefined|ifcsname|ifcsdef|csletcs|csdef|cslet)\\s*\\{?\\s*)${esc(name)}(?![A-Za-z@])`);
    for (const file of new Set(all.map((d) => d.file))) for (const n of scope(b, file)) {
      if (/\.bib$/i.test(n)) { const i = b.files[n].search(re); if (i >= 0) usedAt(b, n, i, N); continue; }
      const m = b.mask(n), own = srcDoc(n) ? all.filter((d) => d.file === n) : PC.readMacros(m).filter((d) => d.name === name && d.cmd !== 'providecommand');      // (that one takes the paper's)
      for (const x of m.matchAll(re)) if (!own.some((d) => x.index >= d.start && x.index < d.end)) usedAt(b, n, x.index, N);
      const c = byName.exec(m);
      if (c) usedAt(b, n, c.index, N);
      // \csname adv#1\endcsname, \csname\foo name\endcsname
      for (const x of m.matchAll(/\\(?:csname|@nameuse\s*\{|csuse\s*\{)\s*([^\n]*?)(?:\\endcsname|\})/g)) {
        const parts = x[1].split(/#+\d|\\[A-Za-z@]+\s*/);
        if (parts.length > 1 && parts.join('').length > 1 && new RegExp('^' + parts.map(esc).join('.*') + '$').test(name)) throw new Stay(`${N} may be used in ${n}, line ${lineOf(m, x.index)}, where a name is put together with \\csname`);
      }
    }
    return all.map((d) => {
      const t = b.files[d.file];
      let a = d.start;
      for (let m; (m = /\\(?:long|global|protected|outer|robust)\s*$/.exec(t.slice(Math.max(0, a - 40), a)));) a -= m[0].length;
      if (/\\(?:expandafter|noexpand|unexpanded|afterassignment|WithSuffix)\s*$/.test(t.slice(Math.max(0, a - 40), a))) throw new Stay(`${N} is defined in a way that has to be deleted by hand`);
      return cut(d.file, t, a, d.end);
    });
  }
  function labelEdits(b, f) {
    const key = what(f), all = [], re = new RegExp(`\\\\label\\s*\\{\\s*${esc(key)}\\s*\\}`, 'g');
    for (const n of documents(b)[DOC.main]) if (srcDoc(n)) for (const m of b.mask(n).matchAll(re)) all.push({ file: n, a: m.index, b: m.index + m[0].length });
    if (!all.length) throw new Stay(`${key} is not in a \\label: it has to be deleted by hand`);
    if (all.length > 1) throw new Stay(`${key} is the label of ${all.length} places`);
    const p = f.places[0], l = all[0];
    if (l.file !== p.file || l.a < p.at || l.b > p.end) throw new Stay(`The label ${key} is not where it was`);
    for (const n of scope(b, l.file)) {
      if (/\.bib$/i.test(n)) continue;
      const far = !documents(b)[DOC.main].has(n), names = namesIn(b, n), made = names.some(([, k]) => /#\d/.test(k));
      const hit = names.find(([, k]) => k === key || (far && k && k.endsWith(key)) || (made && key.includes(':') && k === key.slice(key.indexOf(':') + 1)));
      if (hit) usedAt(b, n, hit[0], key);
    }
    return [cut(l.file, b.files[l.file], l.a, l.b)];
  }
  function entryEdits(b, f) {
    const key = what(f), file = f.places[0].file, t = b.files[file], low = key.toLowerCase();
    if (t === undefined) throw new Stay(`${file} is not in the folder of the paper`);
    const mine = PC.readBib(t).entries.filter((e) => e.key === key);
    if (!mine.length) throw new Stay(`${file} has no entry ${key} any more`);
    if (mine.length > 1) throw new Stay(`${file} has ${mine.length} entries with the key ${key}`);
    const e = mine[0], end = PC.entryEnd(t, e.at);
    if (end < 0) throw new Stay(`The braces of the entry ${key} in ${file} do not match`);
    for (const n of scope(b, file)) {
      if (/\.bib$/i.test(n)) { if ([...PC.readBib(b.files[n]).uses].some((k) => k.toLowerCase() === low)) usedAt(b, n, b.files[n].search(new RegExp(`(?:ref|xdata|related|entryset|ids)\\s*=\\s*[{"][^}"]*${esc(key)}`, 'i')), key); continue; }
      const hit = namesIn(b, n).find(([, k, cmd]) => k.toLowerCase() === low || (k === '*' && /cite/i.test(cmd)));
      if (hit) usedAt(b, n, hit[0], hit[1] === '*' ? `\\nocite{*} prints every entry, and it` : key);
    }
    return [cut(file, t, e.at, end, true)];
  }
  const EDITS = { 'macro-unused': macroEdits, 'label-unused': labelEdits, 'cite-unused': entryEdits };
  // who else reads the .bib files among these edits
  function sharedBy(b, edits) {
    const out = [];
    for (const n of new Set(edits.map((e) => e.file))) if (/\.bib$/i.test(n)) {
      const who = Object.entries(documents(b)).filter(([d, files]) => d !== DOC.main && files.has(n)).map(([d]) => d);
      if (who.length) out.push(`${n} is also read by ${who.slice(0, 4).join(', ')}${who.length > 4 ? ` and ${who.length - 4} more` : ''}.`);
      else if (b.links.includes(n)) out.push(`${n} is a link to a file that stands elsewhere, or has a second name.`);
    }
    return out;
  }

  // ------------------------------------------------------------- one step

  // As one step of undo, in the paper and in the .bib files beside it
  async function apply(edits, b) {
    for (const n of new Set(edits.map((e) => e.file))) {
      if (srcDoc(n) || SRC.extra[n]) continue;
      const r = await fetch('/api/srcfile?name=' + encodeURIComponent(n)).catch(() => null), d = r && r.ok ? await r.json() : null;
      if (!d || d.truncated) { toast(`${n} is too large to be changed here`, 'error'); return false; }
      SRC.extra[n] = SRC.extra[n] || { text: d.text, disk: d.text, base: d.hash };
    }
    if (SRC.on) flushSource(); else commit(false);
    if (DIFF.on && leaveDiff()) return false;
    // (nothing may have changed since the plan was made: it goes by offsets)
    for (const n of new Set(edits.map((e) => e.file))) if ((srcDoc(n) ? FILES[n].text : SRC.extra[n].text) !== b.files[n]) { toast(`${n} changed meanwhile: nothing was changed. Try again`, 'error'); CHECKS.run(); return false; }
    const seen = SRC.on ? [$('#srcta').selectionStart, $('#srcta').scrollTop, srcText(SRC.name)] : null, view = SRC.on ? null : viewAnchor();
    clearTimeout(GUARD.timer); GUARD.was = null;      // (this change is meant as it is)
    applyEdits(edits, null);
    if (seen) {
      const now = srcText(SRC.name), at = Math.max(0, placeNow(seen[2], now, seen[0]));
      srcLoad(now); paintSource(); SRC.undoBase = HISTORY.undo.length; $('#srcta').setSelectionRange(at, at); $('#srcta').scrollTop = seen[1]; drawSourceFiles();
    } else restoreAnchor(view);
    markEdited();
    return true;
  }
  const again = async (id) => { CHECKS.at = id; await CHECKS.run(); CHECKS.focusAt(); };
  // the finding below this one, for the keyboard once this one is gone
  const nextOf = (gone) => { const all = [...document.querySelectorAll('#panel-checks .check-go')].filter((x) => x.getClientRects().length).map((x) => x.dataset.id), i = all.indexOf(gone[0]); return all.slice(i + 1).concat(all.slice(0, Math.max(0, i)).reverse()).find((x) => !gone.includes(x)) || null; };
  function list(rows, cls = '') {
    const u = el('ul', 'once-list ' + cls);
    for (const [name, where, line] of rows) { const li = el('li'); li.append(el('code', '', name), el('span', 'once-where', where)); if (line) li.append(line); u.append(li); }
    return u;
  }

  let busy = false;
  const alone = (fn) => async (...a) => { if (busy) return; busy = true; try { return await fn(...a); } finally { busy = false; } };

  // Delete these: one at once, several with the list shown first
  const mayEdit = () => { if (typeof CO !== 'undefined' && CO.suggesting) { toast('Stop suggesting first: this edits the paper.', 'error'); return false; } return true; };
  UNUSED.run = alone(async (fs) => {
    if (!mayEdit()) return;
    const kind = fs[0].kind, ask1 = fs.length === 1, ids = fs.map((f) => f.id), next = nextOf(ids);
    const first = await CHECKS.current(fs[0], ask1);
    fs = ids.map((id) => CHECKS.res.findings.find((x) => x.id === id)).filter(Boolean);
    if (!fs.length || (ask1 && !first)) return;
    const b = await beside(kind === 'macro-unused' ? fs.map(what) : []);
    if (!b) { toast('The other files of the folder could not be read, so nothing was deleted', 'error'); return; }
    const go = [], stay = [];
    for (const f of fs) { try { go.push([f, EDITS[kind](b, f)]); } catch (e) { if (!(e instanceof Stay)) throw e; stay.push([f, e.message]); } }
    if (ask1 && stay.length) { toast(`${stay[0][1]}. Nothing was deleted`, 'error'); return; }
    const edits = go.flatMap(([, e]) => e), shared = sharedBy(b, edits), where = (es) => es.map((e) => `${e.file}, line ${lineOf(b.files[e.file], e.from)}`).join(' and ');
    const other = b.unread.length ? [`${b.unread.slice(0, 3).join(', ')} could not be read, so it was not looked for there.`] : [];
    if (!ask1 || shared.length) {
      const body = el('div', 'once-body');
      for (const s of shared) body.append(el('p', '', s + ` ${go.length === 1 ? 'It is' : 'They are'} not cited in the files of this folder.`));
      if (go.length) body.append(list(go.map(([f, es]) => [shown(f), where(es)])));
      if (stay.length) body.append(el('p', '', go.length ? 'These stay:' : 'They all stay:'), list(stay.map(([f, why]) => [shown(f), why.startsWith(shown(f) + ' is ') ? why.slice(shown(f).length + 4) : why]), 'once-stay'));
      for (const s of other) body.append(el('p', '', s));
      const yes = go.length ? `Delete ${go.length === 1 ? shown(go[0][0]) : go.length}` : 'Close';
      const a = await ask({ title: go.length ? `Delete ${count(go.length, NAMES[kind])}?` : 'Nothing can be deleted', body, buttons: go.length ? [yes, 'Cancel'] : [yes], danger: !!go.length });
      if (!go.length || a.choice !== yes) return;
    }
    if (!await apply(edits, b)) return;
    toast(`Deleted ${go.length === 1 ? `${shown(go[0][0])} from ${where(go[0][1])}` : count(go.length, NAMES[kind])}. ${prettyChord('C-z')} takes it back, ${prettyChord('C-s')} saves it.${ask1 && other.length ? ' ' + other[0] : ''}`, 'ok');
    await again(next);
  });

  // One name everywhere, after the places are shown
  UNUSED.unify = alone(async (f, name) => {
    if (!mayEdit()) return;
    f = await CHECKS.current(f);
    const way = f && f.same && f.same.find((s) => s.name === name);
    if (!way) return;
    if (!way.edits) { toast(`${way.why}. Nothing was changed`, 'error'); return; }
    const files = Object.fromEntries(Object.entries(FILES).map(([n, x]) => [n, x.text])), edits = way.edits.map((e) => ({ file: e.file, from: e.at, to: e.end, text: e.to }));
    const n = edits.length, body = el('div', 'once-body'), u = el('ul', 'once-list once-places');
    for (const e of way.edits) {
      const t = files[e.file], from = t.lastIndexOf('\n', e.at - 1) + 1, nl = t.indexOf('\n', e.end), to = nl < 0 ? t.length : nl, li = el('li'), line = el('span', 'once-line');
      const lead = t.slice(from, e.at).trimStart(), tail = t.slice(e.end, to);
      line.append(lead.length > 46 ? '…' + lead.slice(-45) : lead, el('span', 'd-del', e.was), e.to ? el('span', 'd-ins', e.to) : '', tail.length > 60 ? tail.slice(0, 59) + '…' : tail);
      li.append(el('span', 'once-where', `${e.file}, line ${lineOf(t, e.at)}`), line); u.append(li);
    }
    body.append(u);
    const yes = n === 1 ? 'Change it' : `Change ${n} places`;
    if ((await ask({ title: `Write ${name} in ${n === 1 ? 'one place' : `these ${n} places`}?`, body, buttons: [yes, 'Cancel'] })).choice !== yes) return;
    if (!await apply(edits, { files })) return;
    const left = f.kind === 'spelling' ? '' : ` ${f.same.find((s) => s !== way).name} is no longer used: Checks can delete it.`;
    toast(`Changed in ${n === 1 ? 'one place' : n + ' places'}.${left} ${prettyChord('C-z')} takes it back, ${prettyChord('C-s')} saves it.`, 'ok');
    // on to deleting the one that is left over
    const spare = f.kind === 'macro-same' ? 'macro-unused:' : f.kind === 'cite-same' ? 'cite-unused:' : '';
    if (spare) CHECKS.folded.delete(spare.slice(0, -1));
    await again(spare ? spare + f.same.find((s) => s !== way).name.replace(/^\\/, '') : null);
  });
}
