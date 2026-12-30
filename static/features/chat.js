// The chat with an agent (Claude or Antigravity) in the panel at the right:
// what the author writes, the pieces of the paper added to it, the answer as
// it comes.  What the agent proposes to change is in proposals.js.
// features/chat.py runs the agent, on a copy of the paper.
//
// The answers are text
// from a model: everything goes in as text nodes, and formulas through KaTeX.
'use strict';
const CHAT = { info: null, paper: null, id: null, agent: 'claude', title: '', state: 'idle', v: 0, usage: {}, items: new Map(), context: [], changes: [], others: [],
  asked: new Set(), asked1: null, offline: false, since: 0, models: {}, run: 0, busy: false };
{
  const key = () => 'chat:' + (DOC.path || DOC.main);
  const keep = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* storage off */ } };
  const kept = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  // The message being written outlives a reload, with what was added to it.
  const draftKey = () => 'chat-draft:' + (DOC.path || DOC.main);
  function keepDraft() {
    if (CHAT.paper !== (DOC.path || DOC.main) || !CHAT.info || !CHAT.info.on) return;
    // (a long piece is kept as its place, and read in the file)
    const context = CHAT.context.filter((c) => !c.attached || c.upload || c.file).map((c) => (c.text && c.text.length > 20000 ? { ...c, text: '' } : c));
    keep(draftKey(), CHAT.draft || context.length ? JSON.stringify({ text: CHAT.draft || '', context }) : null);
  }
  function readDraft() {
    if (CHAT.draft || CHAT.context.length) return;
    try { const d = JSON.parse(kept(draftKey()) || 'null'); if (d) { CHAT.draft = String(d.text || ''); CHAT.context = (d.context || []).filter((c) => c.attached || FILES[c.file] || SRC.extra[c.file]); } } catch (e) { /* not ours */ }
  }
  const agentOf = (id) => (CHAT.info ? CHAT.info.agents : []).find((a) => a.id === id) || { id, name: id, maker: '' };

  async function call(path, body) {
    let r;
    try {
      const send = () => fetch('/api/chat' + path, body === undefined ? { cache: 'no-store' } : { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify(body) });
      r = await send();
      if (r.status === 403 && body !== undefined && await renewToken()) r = await send();
    } catch (e) { throw new Error('the editor is not running'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'error ' + r.status), { said: true });
    return d;
  }
  const complain = (e) => toast(e.message.charAt(0).toUpperCase() + e.message.slice(1), 'error');

  // ------------------------------------------------------------ Markdown
  //
  // What the agents write: paragraphs, headings, lists, code, quotes, tables,
  // bold, emphasis, links and formulas.  Anything else is shown as it is.
  // (each pattern begins once in a run of signs, or looks only so far: tried from
  // every letter to the end of the run, an answer of "aaaa…" would hang the page)
  const PLACE = /(?<![\w./-])([\w./-]*[\w-]\.(?:tex|bib))(?::|, lines? )(\d+)(?:\s?[-\u2013]\s?(\d+))?/;
  const INLINE = new RegExp(['(?<!`)(`+)(?!`)([\\s\\S]*?[^`])\\1(?!`)', '\\$\\$([\\s\\S]+?)\\$\\$', '\\\\\\[([\\s\\S]+?)\\\\\\]', '\\\\\\(([\\s\\S]+?)\\\\\\)',
    '\\$((?:[^$\\\\\\s]|\\\\[\\s\\S])(?:(?:[^$\\\\]|\\\\[\\s\\S])*?(?:[^$\\\\\\s]|\\\\[^\\s]))?)\\$(?!\\d)', '\\*\\*([^\\s*](?:[\\s\\S]*?[^\\s])?)\\*\\*', '\\*([^\\s*](?:[^*]*[^\\s*])?)\\*',
    '(?<![\\w])_([^\\s_](?:[^_]*[^\\s_])?)_(?![\\w])', '!?\\[([^\\]\\n]{0,2000})\\]\\(([^()\\s]*(?:\\([^()\\s]*\\)[^()\\s]*)*)\\)', PLACE.source, '\\\\([*_`#$\\[\\]])',
    '\\\\([cC]ref|autoref|eqref|ref)\\*?\\s*\\{([^{}]+)\\}', '(?<![\\w:/])([A-Za-z][\\w-]{0,200}:[\\w:.+-]*\\w)'].join('|'));
  const LONG = /(?<!\S)\S{20000,}/;       // (no word, no formula: shown as it is)
  function lastSigns(node, n) {
    let s = '';
    for (let c = node.lastChild; c && s.length < n; c = c.previousSibling) s = c.textContent + s;
    return s.slice(-n);
  }
  function inline(text, into) {
    const long = text.length >= 20000 && LONG.exec(text);
    if (long) {
      if (long.index) inline(text.slice(0, long.index), into);
      into.append(long[0]);
      const more = text.slice(long.index + long[0].length);
      return more ? inline(more, into) : into;
    }
    let rest = text;
    for (let m; (m = INLINE.exec(rest)); rest = rest.slice(m.index + m[0].length)) {
      if (m.index) into.append(rest.slice(0, m.index));
      const [all, , code, d1, d2, i1, i2, bold, em1, em2, label, url, file, from, , plain, ref, refs, name] = m;
      const before = lastSigns(into, 60), after = rest.slice(m.index + all.length);
      if (code !== undefined) {
        const only = new RegExp('^' + PLACE.source + '$').exec(code.trim()), said = /^(?:\\(?:[cC]ref|autoref|eqref|ref)\*?\s*\{([^{}]+)\}|([A-Za-z][\w-]*:[\w:.+-]*\w))$/.exec(code.trim());
        const at = said && labelLink(said[1] || said[2], before);
        if (at) into.append(at); else if (only) into.append(placeLink(only[1], +only[2], placeText(only[1], +only[2], code.trim(), before, after))); else into.append(el('code', '', code.trim()));
      } else if (d1 !== undefined || d2 !== undefined) into.append(formula(d1 !== undefined ? d1 : d2, true));
      else if (i1 !== undefined || i2 !== undefined) into.append(formula(i1 !== undefined ? i1 : i2, false));
      else if (bold !== undefined) into.append(inline(bold, el('strong')));
      else if (em1 !== undefined || em2 !== undefined) into.append(inline(em1 !== undefined ? em1 : em2, el('em')));
      else if (label !== undefined) {
        // (the tool's own way: file:///paper/x.tex#L3, a path in its copy)
        const own = /^(?:file:\/\/)?(?:\/paper\/|.*\/copy\/)?([\w./-]+\.(?:tex|bib))#L(\d+)/.exec(url), at = own || PLACE.exec(url) || PLACE.exec(label);
        if (/^https?:\/\//i.test(url)) {
          const a = el('a', '', label || url);
          a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = url;
          into.append(a);
        } else if (at) into.append(placeLink(at[1], +at[2], label));
        else into.append(label || url);
      } else if (file !== undefined) into.append(placeLink(file, +from, placeText(file, +from, all, before, after)));
      else if (ref !== undefined || name !== undefined) into.append(labelLink(refs || name, before, ref) || all);
      else into.append(plain);
    }
    into.append(rest);
    return into;
  }
  function formula(src, display) {
    const s = el('span', 'math' + (display ? ' display' : /\d{3,}(\.\d*)?\s*(em|ex|pt|mm|cm|in|mu|pc|bp)/.test(src) ? ' wide' : ''));
    // (a macro of the paper without its last argument is drawn with an empty one)
    for (const more of ['', '{}', '{}{}']) {
      typesetInto(display ? '\\[' + src + more + '\\]' : '$' + src + more + '$', s, display);
      if (!s.classList.contains('bad') && !s.querySelector('[style*="#cc0000"]')) return s;
    }
    return el('code', '', src.trim());
  }
  // The assistant reads the files, the author the printed paper: a label is said
  // as its number, and file and line as the statement or section there.
  function labelLink(keys, before = '', cmd = 'cref') {
    const all = keys.split(',').map((k) => k.trim()).filter(Boolean), known = (DOC.aux || {}).labels || {};
    if (!all.length || !all.every((k) => known[k] && known[k].v)) return null;
    let text = refText(cmd === 'eqref' || cmd === 'ref' ? cmd : 'Cref', all.join(','));
    const kind = /^([A-Za-z]+)\s/.exec(text);
    if (kind && new RegExp('\\b' + kind[1] + '[\\s~]*$', 'i').test(before)) text = text.slice(kind[0].length);     // ("Theorem thm:main")
    const b = el('button', 'chat-place', text);
    b.title = `Go to ${text} (${all.join(', ')} in the LaTeX)`;
    b.onclick = () => followKey(all[0]);
    return b;
  }
  function segAtLine(file, line) {
    if (!FILES[file]) { const names = Object.keys(FILES).filter((n) => n.endsWith('/' + file)); if (names.length === 1) file = names[0]; }
    const f = FILES[file];
    if (!f || !f.segs) return null;
    let at = 1, last = null;
    for (const s of f.segs) {
      const src = s.removed ? '' : segSource(s, []), n = src.split('\n').length - 1, to = at + n - (src.endsWith('\n') ? 1 : 0);
      if (s.el && !['gap', 'hidden', 'input'].includes(s.kind)) { if (line <= to && line >= at) return s; if (at > line) return last; last = s; }
      at += n;
    }
    return null;
  }
  const segName = (s) => (['figure', 'table', 'code'].includes(s.kind) ? captionOf(s)[0] : placeName(s) || '');
  function placeText(file, line, text, before = '', after = '') {
    if (DOC.referee) return text;
    const s = segAtLine(file, line), name = s && segName(s);
    if (!name) return text;
    const has = (t) => t.replace(/\u00a0/g, ' ').includes(name);
    return has(before) || has(after.slice(0, name.length + 6)) ? `line ${line}` : name;
  }
  function placeLink(file, line, text) {
    const b = el('button', 'chat-place', text);
    b.title = `Go to line ${line} of ${file}`;
    b.onclick = () => goTo(file, line);
    return b;
  }
  const BULLET = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
  function markdown(text, into, deep = 0) {       // (deep: in how many quotes and lists; no page holds a thousand)
    const lines = text.replace(/\r/g, '').split('\n');
    let i = 0;
    const para = [];
    const flush = () => { if (para.length) into.append(inline(para.join('\n'), el('p'))); para.length = 0; };
    while (i < lines.length) {
      const l = lines[i];
      const fence = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(l);
      if (fence) {
        flush();
        const body = [];
        for (i++; i < lines.length && !(lines[i].trim().startsWith(fence[1]) && !lines[i].trim().replace(/[`~]/g, '')); i++) body.push(lines[i]);
        i++;
        const pre = el('pre'); pre.append(el('code', '', body.join('\n'))); into.append(pre);
        continue;
      }
      // a displayed formula over several lines
      const open = /^\s*(\$\$|\\\[)/.exec(l);
      if (open) {
        const close = open[1] === '$$' ? '$$' : '\\]';
        const at = l.indexOf(open[1]) + 2;
        let end = i, body = l.slice(at);
        while (!body.includes(close) && end + 1 < lines.length && lines[end + 1].trim()) body += '\n' + lines[++end];
        const stop = body.indexOf(close);
        if (stop >= 0) {
          flush();
          into.append(formula(body.slice(0, stop), true));
          i = end + 1;
          if (body.slice(stop + 2).trim()) para.push(body.slice(stop + 2));
          continue;
        }
      }
      const head = /^(#{1,6})\s+(.*)$/.exec(l);
      if (head) { flush(); into.append(inline(head[2].replace(/(?<!#)#+$/, '').trim(), el('div', 'chat-h'))); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); into.append(el('hr')); i++; continue; }
      if (deep < 12 && /^\s*>/.test(l)) {
        flush();
        const body = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*> ?/, ''));
        const q = el('blockquote'); markdown(body.join('\n'), q, deep + 1); into.append(q);
        continue;
      }
      if (l.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] || '')) {
        flush();
        const cells = (x) => x.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
        const table = el('table'), row = (x, tag) => { const tr = el('tr'); for (const c of cells(x)) tr.append(inline(c, el(tag))); table.append(tr); };
        row(l, 'th');
        for (i += 2; i < lines.length && lines[i].includes('|'); i++) row(lines[i], 'td');
        const box = el('div', 'chat-table'); box.append(table); into.append(box);
        continue;
      }
      if (deep < 12 && BULLET.test(l)) { flush(); i = list(lines, i, into, deep + 1); continue; }
      if (!l.trim()) flush(); else para.push(l);
      i++;
    }
    flush();
    return into;
  }
  // The list that starts at line i; its items' further lines and inner lists
  // are Markdown of their own.  Returns the line after it.
  function list(lines, i, into, inner) {
    const [, indent, mark] = BULLET.exec(lines[i]);
    const numbered = /\d/.test(mark), box = el(numbered ? 'ol' : 'ul');
    if (numbered) box.start = parseInt(mark, 10);
    while (i < lines.length) {
      const m = BULLET.exec(lines[i]);
      if (!m || m[1].length !== indent.length || /\d/.test(m[2]) !== numbered) break;
      const body = [m[3]], deep = lines[i].length - m[3].length;
      for (i++; i < lines.length; i++) {
        const l = lines[i], own = l.length - l.trimStart().length;
        if (!l.trim()) { if (i + 1 < lines.length && lines[i + 1].trim() && lines[i + 1].length - lines[i + 1].trimStart().length > indent.length) { body.push(''); continue; } break; }
        if (own <= indent.length && (BULLET.test(l) || !body[body.length - 1])) break;
        body.push(own >= deep ? l.slice(deep) : l.trimStart());
      }
      while (i + 1 < lines.length && !lines[i].trim() && BULLET.test(lines[i + 1]) && BULLET.exec(lines[i + 1])[1].length === indent.length) i++;
      const li = el('li');
      markdown(body.join('\n'), li, inner);
      if (li.firstChild && li.firstChild.tagName === 'P') li.firstChild.replaceWith(...li.firstChild.childNodes);
      box.append(li);
    }
    into.append(box);
    return i;
  }

  // ------------------------------------------------------------ places

  async function goTo(file, line) {
    if (!FILES[file]) {
      const names = Object.keys(FILES).filter((n) => n.endsWith('/' + file));
      if (names.length === 1) file = names[0];
    }
    commit();
    const seg = !SRC.on && FILES[file] ? ORDER.find((s) => s.file === file && s.el && s.el.isConnected && !['gap', 'hidden', 'input'].includes(s.kind) && span(s).from <= line && line <= span(s).to) : null;
    if (seg) { jumpTo(seg.el, `${file}, line ${line}`); return; }
    if (!FILES[file] && !(await fetch('/api/srcfile?name=' + encodeURIComponent(file)).then((r) => r.ok, () => false))) { toast(`${file} is not a file of this paper`, 'error'); return; }
    navPush();
    if (!SRC.on) await toggleSource(true);
    await openSourceFile(file, line);
  }
  const lineAt = (text, at) => { let n = 1; for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) n++; return n; };
  // Where a block (or blocks a to b of its file) stands in the text of its file now.
  function span(a, b = a) {
    let at = 0, from = null, to = 0;
    const segs = FILES[a.file].segs || [];
    for (const s of segs) {
      const len = s.removed ? 0 : segSource(s, []).length;
      if (s === a) from = at;
      at += len;
      if (s === b) { to = at; break; }
    }
    const text = FILES[a.file].text, body = text.slice(from, to), lead = body.length - body.trimStart().length;
    return { file: a.file, from: lineAt(text, from + lead), to: lineAt(text, from + Math.max(lead, body.trimEnd().length)), text: body.trim() };
  }

  // ------------------------------------------------------------ add to chat

  const KIND = { para: 'Paragraph', heading: 'Heading', figure: 'Figure', table: 'Table', code: 'Code', quote: 'Quote', hidden: 'LaTeX' };
  function ofBlock(seg) {
    commit(false);
    if (seg.kind === 'heading') return ofSection(seg);
    const at = claimOf(seg), own = at && at.claim && at.end && at.from.file === seg.file && at.end.file === seg.file;
    if (own) return { label: at.name, ...span(at.from, at.end) };        // (a lemma goes whole)
    return { label: ['figure', 'table', 'code'].includes(seg.kind) ? captionOf(seg)[0] : placeName(seg, at) || KIND[seg.kind] || 'Block', ...span(seg) };
  }
  // What a part of the page says, each formula once (KaTeX has it twice).
  function wordsOf(node) {
    const c = node.cloneNode(true);
    for (const x of c.querySelectorAll('.katex-mathml, .tools')) x.remove();
    return c.textContent.replace(INVISIBLE_RE, '').replace(/\s+/g, ' ').trim();
  }
  // A figure or table: its name with the number, and its caption.
  function captionOf(seg) {
    const cap = seg.el && seg.el.querySelector('.cap, figcaption, .caption'), said = cap ? wordsOf(cap) : '';
    const m = /^(?:Fig(?:ure|\.)|Table|Listing|Algorithm)\s*([\w.]*\w)[.:]?\s*/i.exec(said);
    return [KIND[seg.kind] + (m ? ' ' + m[1] : ''), m ? said.slice(m[0].length) : said];
  }
  // The statement or proof a node of the page is in: its name as printed, and
  // its first and last block. `all` gives the statements of the paper.
  let claims = null;        // (kept while one drawing asks for many places)
  function claimChips() {
    if (!claims) { claims = [...doc.querySelectorAll('.chip.envbegin, .chip.envend')]; queueMicrotask(() => { claims = null; }); }
    return claims;
  }
  function claimAt(node, all = null) {
    const open = [];
    let last = '', found = null;
    for (const c of claimChips()) {
      const seg = c.isConnected && segOf(c);
      if (!seg || seg.removed) continue;
      if (node && !found && !(c === node || c.compareDocumentPosition(node) & 4)) {
        found = open.filter((x) => x.claim || x.proof).pop();
        if (!found) return null;
      }
      if (c.classList.contains('envend')) {
        const x = open.pop();
        if (x) x.end = seg;
        if (found && x === found) return found;
        continue;
      }
      const claim = c.classList.contains('thmhead'), proof = c.dataset.env === 'proof', said = c.textContent.replace(/\s+/g, ' ').trim();
      const x = { claim, proof, from: seg, el: c, name: claim ? said.replace(/ ?\(.*$|\.$/, '') : proof ? (/^Proof\.?$/i.test(said) && last ? last + ', proof' : said.replace(/\.$/, '')) : '' };
      if (claim) last = x.name;
      if (claim && all) all.push(x);
      open.push(x);
    }
    return found || (node ? open.filter((x) => x.claim || x.proof).pop() || null : null);
  }
  const claimOf = (seg) => (seg.el ? claimAt(seg.el.querySelector('.chip.thmhead, .chip.envbegin[data-env="proof"]') || seg.el) : null);
  function inAbstract(seg) {
    for (let k = ORDER.indexOf(seg); k >= 0 && ORDER[k].kind !== 'heading'; k--) {
      const src = ORDER[k].src || '', a = Math.max(src.lastIndexOf('\\begin{abstract}'), src.search(/\\abstract\s*\{/)), z = src.lastIndexOf('\\end{abstract}');
      if (a >= 0 && (ORDER[k] === seg || a > z && src[a + 1] === 'b')) return true;
      if (z >= 0 && ORDER[k] !== seg) return false;
    }
    return false;
  }
  // What a chip is called: the statement or proof it is from, else the section.
  function placeName(seg, at = claimOf(seg)) {
    if (at) return at.name;
    if (inAbstract(seg)) return 'Abstract';
    for (let k = ORDER.indexOf(seg); k >= 0; k--) if (ORDER[k].kind === 'heading' && !ORDER[k].removed) return `\u201c${headingTitle(ORDER[k])}\u201d`;
    return '';
  }
  function ofSection(seg) {
    commit(false);
    const r = sectionRange(seg), segs = FILES[seg.file].segs;
    const h = L.headingParts(seg.src);
    return { label: `Section \u201c${h ? plainOfLatex(h.title) : ''}\u201d`, ...span(seg, r ? segs[Math.max(r[0], r[1] - 1)] : seg) };
  }
  // The section the cursor is in (without a cursor: the one at the top of the window).
  function sectionHere() {
    let at = caretSeg();
    if (!at) at = ORDER.filter((s) => s.el && s.el.isConnected && s.el.getBoundingClientRect().top < chromeBottom() + 120).pop() || ORDER.find((s) => s.kind === 'heading');
    let near = null;
    for (let k = ORDER.indexOf(at); k >= 0; k--) {
      const s = ORDER[k];
      if (s.kind !== 'heading' || s.removed) continue;
      if (/^\s*\\section\b/.test(s.src)) return s;
      near = near || s;
    }
    return near;
  }
  // What the author points at: the open formula, the selection, else the block.
  function ofSentence({ seg, range: r }) {
    if (!r) return ofBlock(seg);
    commit(false);
    const at = (node, off) => sourceOffset(seg, mcOff(seg.edit, node, off)), text = FILES[seg.file].text;
    let a, b;
    try { a = at(r.startContainer, r.startOffset); b = at(r.endContainer, r.endOffset); } catch (e) { return ofBlock(seg); }
    if (!(b > a)) return ofBlock(seg);
    return { label: placeName(seg, claimAt(r.startContainer)) || 'Sentence', file: seg.file, from: lineAt(text, a), to: lineAt(text, b), text: text.slice(a, b).trim() };
  }
  function pointedAt() {
    if (SRC.on) {
      const ta = $('#srcta'), a = ta.selectionStart, b = ta.selectionEnd, text = ta.value;
      const from = lineAt(text, a), to = b > a ? lineAt(text, b - (text[b - 1] === '\n' ? 1 : 0)) : from;
      return { label: b > a ? 'Selection' : 'Line', file: SRC.name, from, to, text: b > a ? text.slice(a, b) : text.split('\n')[from - 1] };
    }
    if (drawerChip && !$('#drawer').hidden && drawerChip.closest('#doc')) {
      const seg = segOf(drawerChip);
      if (seg) {
        commit(false);
        const s = span(seg), src = drawerSource(), k = s.text.indexOf(drawerChip.dataset.src || '\0');
        const from = k < 0 ? s.from : s.from + lineAt(s.text, k) - 1;
        return { label: [drawerChip.classList.contains('math') ? 'Formula' : 'LaTeX', placeName(seg, claimAt(drawerChip))].filter(Boolean).join(', '), file: s.file, from, to: k < 0 ? s.to : from + src.split('\n').length - 1, text: src };
      }
    }
    const said = LISTEN.take();      // while it reads aloud: the sentence being read
    if (said) return ofSentence(said);
    const sel = getSelection();
    if (sel.rangeCount && !sel.isCollapsed && doc.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      const parts = selectionParts(), r = sel.getRangeAt(0);
      const boxOf = (n) => segOf(n.nodeType === 1 ? n : n.parentElement), a = boxOf(r.startContainer), b = boxOf(r.endContainer);
      if (parts && a && a.file) {
        commit(false);
        const at = (seg, node, off, end) => { try { return sourceOffset(seg, mcOff(seg.edit, node, off)); } catch (e) { return null; } };
        const text = FILES[a.file].text;
        const i = a.edit && a.edit.contains(r.startContainer) ? at(a, r.startContainer, r.startOffset) : null;
        const j = b && b.file === a.file && b.edit && b.edit.contains(r.endContainer) ? at(b, r.endContainer, r.endOffset) : null;
        const from = i === null ? span(a).from : lineAt(text, i);
        return { label: placeName(a, claimAt(r.startContainer.childNodes[r.startOffset] || r.startContainer)) || 'Selection', file: a.file, from, to: Math.max(from, j === null ? (b && b.file === a.file ? span(b).to : from) : lineAt(text, j)), text: parts.latex.trim() };
      }
    }
    const seg = caretSeg();
    return seg && seg.file ? ofBlock(seg) : null;
  }
  function ofBuildError() {
    if (BUILD.state !== 'error') return null;
    return { label: 'Build error', file: BUILD.file || DOC.main, ...(BUILD.line ? { from: buildErrorLine(), to: buildErrorLine() } : {}),
      text: BUILD.message + (BUILD.tex && BUILD.tex !== BUILD.message ? '\nLaTeX says: ' + BUILD.tex : '') };
  }
  function add(piece) {
    if (!piece) { toast('Select text, or put the cursor in a block, to add it to the chat', 'error'); return; }
    if (!CHAT.context.some((c) => c.file === piece.file && c.from === piece.from && c.to === piece.to && c.text === piece.text)) CHAT.context.push(piece);
    if (PANELS.shown !== 'chat') openPanel('chat');
    if (innerWidth < 860) leaveDrawer();      // (it would cover the message)
    drawContext();
    if (ui.input) ui.input.focus({ preventScroll: true });
    announce(`${piece.label} added to the chat`);
  }

  // ------------------------------------------------------------ the panel

  const ui = {};
  const button = (cls, text, title, fn) => { const b = el('button', cls, text); b.type = 'button'; if (title) b.title = title; b.onclick = fn; return b; };
  const select = (label) => { const s = el('select'); s.setAttribute('aria-label', label); return s; };
  const ICONS = { plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>', send: '<path d="M8 13V3.4M3.8 7.4 8 3.2l4.2 4.2"/>', stop: '<rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.2" fill="currentColor"/>',
    down: '<path d="M8 3v9.6M3.8 8.6 8 12.8l4.2-4.2"/>', open: '<path d="m4.6 6.4 3.4 3.4 3.4-3.4"/>' };
  const iconButton = (cls, icon, title, fn) => { const b = button(cls, '', title, fn); b.innerHTML = lineIcon(ICONS[icon]); b.setAttribute('aria-label', title); return b; };
  // A menu (or a small form) of the panel: it stands with the other menus, above everything.
  function popover(id, opener, label, menu = true) {
    const old = document.getElementById(id);
    if (old) old.remove();
    const p = el('div', 'popover' + (menu ? ' menu' : ''));
    p.id = id; p.hidden = true; p.setAttribute('role', menu ? 'menu' : 'dialog'); p.setAttribute('aria-label', label);
    opener.dataset.pop = id;
    opener.setAttribute('aria-haspopup', menu ? 'menu' : 'dialog'); opener.setAttribute('aria-expanded', 'false');
    $('#chrome').append(p);
    return p;
  }

  function build(root) {
    root.textContent = '';
    for (const id of ['chat-list-pop', 'chat-add-pop', 'chat-prompts-pop', 'chat-model-pop', 'chat-with-pop']) { const p = document.getElementById(id); if (p) p.remove(); }
    for (const k of Object.keys(ui)) delete ui[k];
    ui.root = root;
    const tools = PANELS.all.get('chat').tools;
    tools.textContent = '';
    if (!CHAT.info) { root.append(el('p', 'state', 'Loading\u2026')); return; }
    if (!CHAT.info.on || !CHAT.info.agents.some((a) => a.found)) { drawOff(root); return; }
    ui.chats = button('chat-name', '', 'This chat, earlier chats, turn off');
    ui.list = popover('chat-list-pop', ui.chats, 'Chats');
    tools.append(ui.chats, iconButton('chat-icon', 'plus', 'New chat', () => { openChat(null); ui.input.focus(); }));

    ui.log = el('div', 'panel-scroll chat-log');
    ui.log.tabIndex = 0;
    ui.log.setAttribute('role', 'log');
    ui.log.setAttribute('aria-label', 'Chat');
    ui.items = el('div', 'chat-items'); ui.start = el('div', 'chat-start'); ui.after = el('div', 'chat-after'); ui.changes = el('div', 'chat-changes');
    ui.log.append(ui.start, ui.items, ui.after, ui.changes);
    ui.log.onscroll = drawDown;

    const foot = el('div', 'panel-foot chat-foot'), box = el('div', 'chat-box');
    ui.down = iconButton('chat-down', 'down', 'Go to the end of the chat', () => { ui.log.scrollTop = ui.log.scrollHeight; });
    ui.wait = el('div', 'chat-wait');
    ui.wait.setAttribute('role', 'status');
    ui.context = el('div', 'chat-context');
    ui.input = el('textarea');
    ui.input.rows = 2;
    ui.input.placeholder = 'Ask, or say what to change\u2026';
    ui.input.setAttribute('aria-label', 'Message (Enter sends, Shift+Enter starts a new line)');
    ui.input.value = CHAT.draft || '';
    ui.input.oninput = () => { CHAT.draft = ui.input.value; keepDraft(); fit(); drawSend(); if (CHAT.contextDrawn) CHAT.contextDrawn(); };
    ui.input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing) { e.preventDefault(); if (CHAT.state === 'idle') send(); else { ui.held = true; drawState(); } }
    };
    box.onclick = (e) => { if (e.target === box) ui.input.focus(); };
    const acts = el('div', 'chat-acts');
    const addb = iconButton('chat-icon', 'plus', 'Add to the message');
    addb.onmousedown = (e) => e.preventDefault();      // the selection stays
    const adds = popover('chat-add-pop', addb, 'Add to the message');
    const point = button('', 'Selection, or the block at the cursor', '', () => add(pointedAt()));
    point.append(el('kbd', '', prettyChord('M-a')));
    point.onmousedown = (e) => e.preventDefault();
    ui.error = button('', 'Error of the last build', '', () => add(ofBuildError()));
    adds.append(point, ui.error);
    const prompts = button('chat-pill', 'Prompts');
    ui.prompts = popover('chat-prompts-pop', prompts, 'Prompts');
    ui.choice = button('chat-pill chat-model', '', 'Assistant, model, and how long it thinks');
    const pick = popover('chat-model-pop', ui.choice, 'Assistant and model', false);
    pick.classList.add('chat-pick');
    ui.agent = select('Assistant'); ui.model = select('Model'); ui.effort = select('Thinking');
    for (const [name, s] of [['Assistant', ui.agent], ['Model', ui.model], ['Thinking', ui.effort]]) {
      const row = el('label', 'menurow'); row.append(el('span', 'menulabel', name), s); pick.append(row);
    }
    ui.agent.onchange = async () => {
      const a = ui.agent.value;
      if (CHAT.id) openChat(null);           // a chat stays with its agent
      CHAT.agent = a;
      drawModels(); choose(choiceOf(a).effort || ''); askModels();
    };
    // (the level chosen is kept through a model that lacks it)
    ui.model.onchange = () => { drawEfforts(); choose(choiceOf(CHAT.agent).effort || ''); };
    ui.effort.onchange = () => { ui.fell = ''; choose(); };
    ui.about = el('p', 'chat-about'); ui.usage = el('p', 'chat-usage');
    pick.append(ui.about, ui.usage);
    // the keyboard goes into it, and back to its button
    let used = false;
    new MutationObserver(() => {
      if (!pick.hidden) { used = true; ui.agent.focus(); } else if (used) { used = false; if (document.activeElement === document.body || pick.contains(document.activeElement)) ui.choice.focus(); }
    }).observe(pick, { attributes: true, attributeFilter: ['hidden'] });
    ui.send = button('primary chat-send', '', '', () => (CHAT.state === 'idle' ? send() : stop()));
    acts.append(addb, prompts, ui.choice, ui.send);
    box.append(ui.context, ui.input, acts);
    foot.append(ui.down, ui.wait, box);
    root.append(ui.log, foot);
    if (CHAT.built) CHAT.built(box, adds);
    drawAll();
  }
  const fit = () => { ui.input.style.height = 'auto'; ui.input.style.height = Math.min(200, ui.input.scrollHeight) + 'px'; };

  function drawOff(root) {
    const box = el('div', 'chat-off'), none = !CHAT.info.agents.some((a) => a.found);
    root.append(box);
    if (none) {
      box.append(el('p', 'chat-lead', 'No assistant is installed'),
        el('p', '', 'The chat runs Claude Code (the command claude) or Antigravity (agy) under your own account. Install one of them and run it once in a terminal to sign in.'));
      const b = button('primary', 'Look again', '', async () => {
        try { CHAT.info = await call('', {}); } catch (e) { complain(e); return; }
        if (!CHAT.info.agents.some((a) => a.found)) toast('Neither claude nor agy was found');
        if (CHAT.info.on) begin(); else build(ui.root);
      });
      box.append(b);
      return;
    }
    box.append(el('p', 'chat-lead', `The assistant is off for this ${DOC.referee ? 'PDF' : 'paper'}`),
      el('p', '', DOC.referee ? 'Nothing of the PDF has been sent.' : 'Turned on, it answers questions about the paper and suggests changes. It works on a copy, and you accept or reject each change.'),
      el('p', '', 'What you write here, and any file of this paper it reads, goes to Anthropic (Claude) or Google (Antigravity), under your own account with them.'));
    if (DOC.referee) box.append(el('p', 'chat-warn', 'A paper under review is confidential. Many venues forbid giving a submission, or your review of it, to an AI service. Read the rules of the venue first. If you turn this on, the whole PDF and its text are given to the assistant, for this PDF only.'));
    box.append(button(DOC.referee ? '' : 'primary', DOC.referee ? 'The venue allows it: turn on for this PDF' : 'Turn on for this paper', '', async () => {
      try { CHAT.info = await call('/on', { on: true }); } catch (e) { complain(e); return; }
      begin();
      if (ui.input) ui.input.focus();
    }));
    const missing = CHAT.info.agents.filter((a) => !a.found);
    if (missing.length) box.append(el('p', 'state', `${missing[0].name} is not installed, so it is not offered.`));
    if (!CHAT.info.sandbox) box.append(el('p', 'state', 'bwrap (bubblewrap) was not found, so there is no sandbox: the assistant can edit its copy, and cannot run commands such as LaTeX.'));
  }
  async function turnOff() {
    if (!await sure('Turn the assistant off for this paper?', 'Nothing more is sent. The chats are kept, and are here again when you turn it on.', 'Turn it off')) return;
    try { CHAT.info = await call('/on', { on: false }); } catch (e) { complain(e); return; }
    CHAT.run++;
    CHAT.state = 'idle';
    setPanelBadge('chat', 0);
    build(ui.root);
    redrawTools();
  }
  // The blocks already on the page get their button, or lose it.
  function redrawTools() {
    for (const b of document.querySelectorAll('#doc .chat-block')) b.remove();
    for (const t of document.querySelectorAll('#doc .seg > .tools')) { const b = blockButton(t.parentElement); if (b) t.firstChild.after(b); }
  }

  // The chat is on (or the paper was opened): its choices and its last chat.
  function begin() {
    const c = CHAT.info.choices || {}, found = CHAT.info.agents.filter((a) => a.found);
    CHAT.models = { ...CHAT.info.models };
    CHAT.agent = (found.find((a) => a.id === c.agent) || found[0] || CHAT.info.agents[0]).id;
    readDraft();
    build(ui.root);
    redrawTools();
    const last = kept(key());
    if (CHAT.info.chats.some((x) => x.id === last)) openChat(last); else openChat(null);
    askModels();
  }

  // ---- agent, model, thinking level

  // The models come from the tool itself, once for each run of the page; the
  // list of the last time is shown meanwhile.
  async function askModels() {
    const a = CHAT.agent;
    if (CHAT.asked.has(a) || !agentOf(a).found) return;
    CHAT.asked.add(a);
    if (!(CHAT.models[a] || []).length && ui.about) ui.about.textContent = 'Asking for the list of models\u2026';
    try {
      const got = await call('/models', { agent: a });
      if (got.models.length) CHAT.models[a] = got.models;
      if (a === CHAT.agent && ui.model) drawModels();
    } catch (e) {
      CHAT.asked.delete(a);
      if (a === CHAT.agent && ui.about) { ui.about.textContent = 'The list of models could not be read: ' + e.message; ui.about.classList.add('bad'); }
    }
  }
  const choiceOf = (a) => (((CHAT.info.choices || {}).agents || {})[a]) || {};
  function choose(effort = ui.effort.value) {
    const c = { agent: CHAT.agent, model: ui.model.value, effort };
    CHAT.info.choices = { ...CHAT.info.choices, agent: c.agent, agents: { ...((CHAT.info.choices || {}).agents), [c.agent]: { model: c.model, effort: c.effort } } };
    call('/choose', c).catch(complain);
    drawAbout();
  }
  // The models in a list to choose from. The one the tool takes by itself has
  // the value '' and its own name, where the tool says which it is; the
  // orchestrators, which are no models of their own, stand in a group.
  const isOwn = (m) => m.default || m.id === 'default';
  function putModels(sel, list, want) {
    sel.textContent = '';
    if (!list.some(isOwn)) sel.append(new Option('Your account\u2019s default', ''));
    const groupOf = (m) => m.group || (/^orchestrator\b/i.test(m.name) ? 'Orchestrators' : ''), some = list.some(groupOf), groups = new Map();
    for (const m of some ? [...list].sort((a, b) => !!groupOf(a) - !!groupOf(b)) : list) {
      const o = new Option(m.id === 'default' ? 'Your account\u2019s default' : m.default ? `${m.name} (default)` : m.name, isOwn(m) ? '' : m.id), g = groupOf(m) || 'Models';
      o.title = m.about || '';
      if (!some) { sel.append(o); continue; }
      if (!groups.has(g)) { const box = el('optgroup'); box.label = g; groups.set(g, box); sel.append(box); }
      groups.get(g).append(o);
    }
    if (want && list.some((m) => m.default && m.id === want)) want = '';
    if (want && ![...sel.options].some((o) => o.value === want)) sel.append(new Option(want, want));
    sel.value = want;
  }
  const modelOf = (list, want) => list.find((m) => (want ? m.id === want : isOwn(m)));
  // The levels a model has, the one that is used, and what to say when the one
  // chosen before is not among them. Medium until another is chosen; the tool's
  // own usual level is only offered where there is no medium.
  const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  function levelsOf(m, want) {
    const list = (m && m.efforts) || [], usual = list.some((x) => x.id === 'medium') ? 'medium' : '';
    const choices = list.length ? [...(usual ? [] : [['', 'Usual']]), ...list.map((x) => [x.id, x.name])] : [];
    if (!want || !m || list.some((x) => x.id === want)) return { choices, value: list.length && want || usual, note: '' };
    const name = m.id === 'default' ? 'This model' : m.name, called = want === 'xhigh' ? 'Extra high' : want[0].toUpperCase() + want.slice(1), at = LEVELS.indexOf(want);
    if (!list.length) return { choices, value: '', note: `${name} has no thinking levels.` };
    const far = (x) => { const i = LEVELS.indexOf(x.id); return i < 0 || at < 0 ? 99 : Math.abs(i - at); }, near = list.reduce((a, b) => (far(b) < far(a) ? b : a));
    const got = far(near) === 99 ? list.find((x) => x.id === usual) : near;
    return { choices, value: got ? got.id : '', note: `${name} has no level \u201c${called}\u201d: ${got ? got.name : 'its usual one'} is used.` };
  }
  function drawModels() {
    ui.agent.textContent = '';
    for (const a of CHAT.info.agents) { const o = new Option(a.found ? a.name : `${a.name} (not found)`, a.id); o.disabled = !a.found; ui.agent.append(o); }
    ui.agent.value = CHAT.agent;
    ui.agent.title = CHAT.id ? 'A chat stays with its assistant: another one starts a new chat' : '';
    const list = CHAT.models[CHAT.agent] || [], want = choiceOf(CHAT.agent).model || '';
    putModels(ui.model, list, want);
    drawEfforts();
  }
  const modelNow = () => modelOf(CHAT.models[CHAT.agent] || [], ui.model.value);
  function drawEfforts() {
    const { choices, value, note } = levelsOf(modelNow(), choiceOf(CHAT.agent).effort);
    ui.effort.textContent = '';
    for (const [id, name] of choices) ui.effort.append(new Option(name, id));
    ui.effort.value = value; ui.fell = note;
    ui.effort.parentElement.hidden = ui.effort.hidden = !choices.length;
    drawAbout();
  }
  function drawAbout() {
    const m = modelNow();
    ui.about.classList.remove('bad');
    ui.about.textContent = [m && m.about, ui.fell].filter(Boolean).join(' ');
    const named = m && m.id !== 'default' ? { text: m.name } : ui.model.value && ui.model.selectedOptions[0], level = !ui.effort.hidden && ui.effort.value && ui.effort.selectedOptions[0];
    ui.choice.textContent = [agentOf(CHAT.agent).name, named && named.text, level && level.text].filter(Boolean).join(' \u00b7 ');
  }

  // ---- prompts

  const OWN = [
    { name: 'Proofread this section', section: true, text: 'Proofread this section. Correct spelling, grammar, punctuation and unclear phrasing in the files, in small separate changes. Keep the meaning, the mathematics and my way of writing. Then list briefly what you noticed and did not change.' },
    { name: 'Check notation and references', text: 'Check the notation and the references of the whole paper: symbols used before they are defined, one symbol for two things or two symbols for one, \\ref and \\cite keys that do not exist, and figures, tables and statements the text never refers to. Give each with its place as file:line. Do not change the files.' },
    { name: 'Play the referee', text: 'Read the paper as a critical referee of a cryptography conference would. Change nothing in the files. List the main weaknesses first, then the smaller ones, each with its place: claims that are stronger than what is proved, steps of a proof that you cannot follow, definitions that are missing or do not match their use, and related work that is not compared. Say for each whether you are sure or only suspect it.' },
    { name: 'Set up a new paper', text: 'Help me set up this paper. First ask me, in one message, what you need to know: the venue and its format, the title and the authors, the sections, and the notation I use. After my answer, change the files: the document class, macros for the notation, the sections, and the bibliography.' },
  ];
  // the switches of Settings (features/chat.py has the same defaults)
  CHAT.may = (what) => { const m = (CHAT.info && CHAT.info.may) || {}; return what in m ? m[what] : what !== 'web'; };
  const allPrompts = () => [...OWN, ...(CHAT.info.prompts || [])];
  function drawPrompts() {
    ui.prompts.textContent = '';
    for (const p of allPrompts()) ui.prompts.append(button('', p.name, p.text, () => usePrompt(p)));
    ui.prompts.append(el('hr'), button('', 'Save this message as a prompt\u2026', '', savePrompt));
    ui.start.textContent = '';
    ui.start.hidden = !!CHAT.id;
    if (CHAT.id) return;
    ui.start.append(el('p', 'state', CHAT.may('propose') ? 'Ask about the paper, or say what to change. Nothing in the paper changes until you accept it.' : 'Ask about the paper. It answers in words: suggesting changes is off in Settings.'), el('p', 'chat-lead', 'Start with a prompt'));
    allPrompts().forEach((p, i) => {
      const row = el('div', 'chat-prompt');
      row.append(button('', p.name, p.text, () => usePrompt(p)));
      if (i >= OWN.length) {
        const x = button('chat-x', '\u00d7', `Delete the prompt \u201c${p.name}\u201d`, async () => { if (await sure(`Delete the prompt \u201c${p.name}\u201d?`, '', 'Delete it', { danger: true })) setPrompts(CHAT.info.prompts.filter((q) => q !== p)); });
        x.setAttribute('aria-label', x.title);
        row.append(x);
      }
      ui.start.append(row);
    });
  }
  function usePrompt(p) {
    if (p.section) { const s = SRC.on ? null : sectionHere(); if (s) add(ofSection(s)); }
    ui.input.value = ui.input.value.trim() ? ui.input.value.trimEnd() + '\n\n' + p.text : p.text;
    ui.input.oninput();
    ui.input.focus();
  }
  async function setPrompts(list) {
    try { CHAT.info.prompts = (await call('/prompts', { prompts: list })).prompts; } catch (e) { complain(e); return false; }
    if (ui.input) drawPrompts();
    return true;
  }
  async function savePrompt() {
    const text = ui.input.value.trim();
    if (!text) { toast('Write the prompt first', 'error'); return; }
    const name = (await askLine('Keep this message as a prompt', text.split('\n')[0].slice(0, 40), 'Keep it', { text: 'Its name in the list:' }) || '').trim();
    if (name && await setPrompts([...CHAT.info.prompts.filter((p) => p.name !== name), { name, text }])) toast(`Prompt \u201c${name}\u201d saved`, 'ok');
  }

  // ---- drawing

  function drawAll() { drawChats(); drawModels(); drawPrompts(); drawContext(); drawItems(); drawState(); drawChanges(); fit(); }
  function drawChats() {
    const now = CHAT.info.chats.find((c) => c.id === CHAT.id);
    ui.chats.replaceChildren(el('span', '', now ? now.title || 'Chat' : 'New chat'));
    ui.chats.insertAdjacentHTML('beforeend', lineIcon(ICONS.open));
    ui.list.textContent = '';
    ui.list.append(button('', 'New chat', '', () => { openChat(null); ui.input.focus(); }));
    if (CHAT.info.chats.length) ui.list.append(el('hr'));
    for (const c of CHAT.info.chats) {
      const b = button('chat-earlier', '', c.title, () => openChat(c.id));
      b.append(el('span', '', c.title || 'Chat'));
      b.setAttribute('aria-current', String(c.id === CHAT.id));
      ui.list.append(b);
    }
    ui.list.append(el('hr'));
    if (now) ui.list.append(button('', 'Delete this chat\u2026', '', deleteChat));
    ui.list.append(button('', `Turn off for this ${DOC.referee ? 'PDF' : 'paper'}\u2026`, '', turnOff));
  }
  function drawContext() {
    keepDraft();
    if (!ui.context) return;
    ui.context.textContent = '';
    ui.context.hidden = !CHAT.context.length;
    CHAT.context.forEach((c) => {
      const chip = el('span', 'chat-chip');
      chip.title = c.attached ? 'A file that goes with the message' : `${c.file}${c.from ? ', line ' + linesOf(c) : ''}\n${c.text.slice(0, 600)}`;
      chip.append(el('span', '', nameOf(c)));
      const x = button('chat-x', '\u00d7', 'Take it out of the message', () => { if (c.upload) call('/detach', { upload: c.upload }).catch(() => {}); CHAT.context = CHAT.context.filter((d) => d !== c); drawContext(); ui.input.focus(); });
      x.setAttribute('aria-label', `Take ${nameOf(c)} out of the message`);
      chip.append(x);
      ui.context.append(chip);
    });
    if (CHAT.contextDrawn) CHAT.contextDrawn();
  }
  const linesOf = (c) => (c.from ? c.from + (c.to && c.to !== c.from ? '\u2013' + c.to : '') : '');
  // (a name of the paper says enough; what has none is told by its lines)
  const nameOf = (c) => c.label + (c.attached || !/^(Selection|Line|Text|LaTeX|Build error)$/.test(c.label) || !c.file ? '' : c.from ? `, line${c.to && c.to !== c.from ? 's' : ''} ${linesOf(c)} of ${c.file.split('/').pop()}` : ` of ${c.file.split('/').pop()}`);
  const atEnd = () => ui.log.scrollHeight - ui.log.scrollTop - ui.log.clientHeight < 60;
  // Along with the answer to its end, but never past its beginning: the reader
  // begins there.
  function toEnd() {
    const asked = [...ui.items.querySelectorAll('.chat-turn')].pop(), end = ui.log.scrollHeight - ui.log.clientHeight;
    const top = asked ? ui.log.scrollTop + asked.getBoundingClientRect().bottom - ui.log.getBoundingClientRect().top - 24 : end;
    ui.log.scrollTop = Math.max(ui.log.scrollTop, Math.min(end, top));
  }
  function drawDown() { ui.down.hidden = atEnd(); }

  // ---- what the assistant does

  // The section that a line of a file is in; without a line, the one the file starts with.
  function sectionAt(file, line) {
    const f = FILES[file];
    if (!f || !f.segs || (!line && file === DOC.main)) return '';
    let at = 0, name = '';
    for (const s of f.segs) {
      if (s.kind === 'heading' && !s.removed) {
        if (line && name && lineAt(f.text, at) > line) break;
        name = headingTitle(s);
        if (!line) break;
      }
      at += s.removed ? 0 : segSource(s, []).length;
    }
    return name;
  }
  const DOES = { read: ['Reading', 'Read'], search: ['Searching for', 'Searched for'], change: ['Preparing a change in', 'Prepared a change in'], build: ['Building its copy of the paper', 'Built its copy of the paper'], run: ['Running', 'Ran'] };
  function step(x, past) {
    const does = DOES[x.act];
    if (!does) return x.title;
    if (x.act === 'build') return does[+past];
    // (a command is for the title of the line; most only look for something)
    if (x.act === 'run' && x.what) return /^\s*(?:cd\s+\S+\s*&&\s*)?(?:grep|rg|find|ls|cat|head|tail|sed\s+-n|wc|awk)\b/.test(x.what) && !/[^2&]>|\b(?:rm|mv|cp|tee|latexmk|pdflatex)\b/.test(x.what) ? (past ? 'Looked through the files' : 'Looking through the files')
      : /\b(?:latexmk|(?:pdf|xe|lua)latex)\b/.test(x.what) ? (past ? 'Ran LaTeX' : 'Running LaTeX') : (past ? 'Ran a command' : 'Running a command');
    if (x.act === 'search' || x.act === 'run') return x.what ? `${does[+past]} ${x.act === 'run' ? x.what : `\u201c${x.what}\u201d`}` : x.act === 'run' ? x.title : past ? 'Searched the paper' : 'Searching the paper';
    if (/^(\.\.\/)*\.attached\//.test(x.file || '')) return `${does[+past]} ${x.file.split('/').pop()}`;
    const name = x.file ? sectionAt(x.file, x.line) : '';
    return `${does[+past]} ${name ? `\u201c${name}\u201d` : !x.file ? 'the paper' : x.file.endsWith('.bib') ? 'the bibliography' : x.file}`;
  }
  // The steps between two pieces of the answer are one line, which opens.
  function sumUp(box) {
    const steps = [...box.querySelectorAll('.chat-tool')].map((s) => CHAT.items.get(+s.dataset.id)).filter((x) => x.status !== 'running'), of = (act) => steps.filter((x) => x.act === act && x.status !== 'failed').length;
    const parts = [], say = (n, one, many) => { if (n) parts.push(n === 1 ? one : many.replace('#', n)); };
    say(of('read'), 'read 1 place', 'read # places');
    say(of('search'), 'searched once', 'searched # times');
    say(of('change'), 'prepared 1 change', 'prepared # changes');
    say(of('build'), 'built its copy', 'built its copy # times');
    say(steps.filter((x) => !x.act || x.act === 'run' || x.status === 'failed').length, '1 other step', '# other steps');
    const text = steps.length === 1 ? step(steps[0], true) : parts.join(', ');
    box.hidden = !steps.length;        // (the one that runs is said above the field)
    if (box.hidden) return;
    box.classList.toggle('one', steps.length === 1);
    box.firstChild.title = steps.length === 1 ? (steps[0].act === 'run' && steps[0].what) || steps[0].title || '' : '';
    box.firstChild.textContent = text.charAt(0).toUpperCase() + text.slice(1) + (steps.length === 1 && steps[0].status === 'failed' ? ' (refused or failed)' : '');
  }
  // While the answer comes, a formula that is not closed yet waits: it would
  // stand there as LaTeX for a moment.
  function whole(text) {
    const from = Math.max(text.lastIndexOf('\n\n'), 0), tail = text.slice(from);
    if (/^\s*(`{3}|~{3})/m.test(tail)) return text;
    let open = -1, by = '';
    for (const m of tail.matchAll(/\\[()[\]]|\\.|\$\$|\$|`[^`]*`/gs)) {
      const t = m[0];
      if (open < 0) { if (t === '$' || t === '$$' || t === '\\(' || t === '\\[') { open = m.index; by = { '\\(': '\\)', '\\[': '\\]' }[t] || t; } } else if (t === by) open = -1;
    }
    return open < 0 ? text : text.slice(0, from + open);
  }
  function drawItems(list = [...CHAT.items.values()]) {
    if (!ui.items) return;
    const end = atEnd();
    if (!CHAT.items.size) ui.items.textContent = '';
    for (const x of list) {
      const now = drawItem(x), old = ui.items.querySelector(`[data-id="${x.id}"]`);
      now.dataset.id = x.id;
      if (x.kind === 'tool') {
        let box = old ? old.closest('.chat-steps') : ui.items.lastElementChild;
        if (old) old.replaceWith(now); else {
          if (!box || !box.classList.contains('chat-steps')) { box = el('details', 'chat-steps'); box.append(el('summary')); ui.items.append(box); }
          box.append(now);
        }
        sumUp(box);
      } else if (!old) ui.items.append(now);
      else if (x.kind === 'text') {       // what stands already stays, with what the reader selected in it
        let i = 0;
        while (old.childNodes[i] && now.childNodes[i] && old.childNodes[i].isEqualNode(now.childNodes[i])) i++;
        while (old.childNodes[i]) old.childNodes[i].remove();
        const rest = [...now.childNodes].slice(i);
        old.append(...rest);
      } else old.replaceWith(now);
    }
    if (end) toEnd();
    drawDown();
  }
  function drawItem(x) {
    if (x.kind === 'user') {
      const all = el('div', 'chat-turn'), b = el('div', 'chat-user');
      all.append(b);
      for (const c of x.context || []) {
        if (c.attached) { b.append(el('span', 'chat-chip', nameOf(c))); continue; }
        const p = placeLink(c.file, c.from || 1, nameOf(c)), q = c.quote ? quoted(c) : null;
        p.title = `Go to line ${c.from || 1} of ${c.file}`;
        if (q) { q.prepend(p); all.append(q); } else { p.classList.add('chat-chip'); b.append(p); }
      }
      b.append(el('div', 'chat-said', x.text));
      if ((x.along || []).length) {
        const w = el('details', 'chat-steps');
        w.append(el('summary', '', `Sent with ${x.along.length} passage${x.along.length === 1 ? '' : 's'} of the paper`));
        for (const p of x.along) w.append(el('div', 'chat-tool', `${p.label}${p.file ? ` \u00b7 ${p.file}:${p.from}` : ''}`));
        all.append(w);
      }
      return all;
    }
    if (x.kind === 'text') return markdown(CHAT.state !== 'idle' && x === last() ? whole(x.text) : x.text, el('div', 'chat-text'));
    if (x.kind === 'tool') {
      const b = el('div', 'chat-tool ' + (x.status || ''), step(x, x.status !== 'running') + ({ failed: ' (refused or failed)', stopped: ' (stopped)' }[x.status] || ''));
      b.title = x.title;
      return b;
    }
    if (x.kind === 'changes') return el('div', 'chat-note', `Suggested ${x.count} change${x.count === 1 ? '' : 's'} in ${(x.files || []).join(', ')}.`);
    return el('div', 'chat-note' + (x.tone === 'error' ? ' bad' : ''), x.text);
  }
  // The words asked about, as the page shows them.
  function quoted(c) {
    if (!shownAsText({ file: c.file, line: c.from || 1 })) return null;
    // a figure or a table is quoted by its caption
    const float = /^\s*\\begin\s*\{(?:figure|table|wrapfigure|wraptable|algorithm)\*?\}/.test(c.quote), cap = float ? L.captionParts(c.quote) : null;
    if (float && !cap) return null;
    const said = (cap ? cap.caption : c.quote).trim();
    const box = el('div', 'chat-quote'), text = el('div', 'chat-quoted');
    try { renderWordDiff(said, said, text); } catch (e) { return null; }
    for (const b of text.querySelectorAll('button, [tabindex]')) b.tabIndex = -1;
    box.append(text);
    return box;
  }
  const last = () => [...CHAT.items.values()].pop();
  const lastAsked = () => [...CHAT.items.values()].filter((x) => x.kind === 'user').pop();
  // Under the end of the chat: copy the answer, or take the message up again.
  function drawAfter() {
    ui.after.textContent = '';
    const x = CHAT.state === 'idle' ? last() : null, mine = lastAsked();
    if (!x) return;
    if (CHAT.cut) { ui.after.append(el('div', 'chat-note bad', 'The editor is not running: the answer is not complete. Start it again.')); return; }
    if (x.kind === 'note' && mine && (x.tone === 'error' || x.why === 'stopped' || x.why === 'empty' || x.text === 'Stopped.')) {
      if (x.why === 'offline') ui.after.append(button('', 'Send again', '', () => { again(mine); send(); }));
      ui.after.append(button(x.why === 'offline' ? 'quiet' : '', 'Edit and send again', '', () => { again(mine); ui.input.focus(); }));
      return;
    }
    const said = [...CHAT.items.values()].filter((y) => y.kind === 'text' && (!mine || y.id > mine.id)).map((y) => y.text.trim()).join('\n\n');
    if (said) ui.after.append(button('quiet', 'Copy', 'Copy the answer, with its formulas as LaTeX', () => navigator.clipboard.writeText(said).then(() => toast('Copied', 'ok'), () => toast('The browser did not allow copying', 'error'))));
  }
  function again(mine) {
    ui.input.value = CHAT.draft = mine.text;
    const had = CHAT.asked1 && CHAT.asked1.text === mine.text ? CHAT.asked1.context : [];
    // (a file has the name it got in the copy; after a reload a long piece is its place, read in the file)
    CHAT.context = (mine.context || []).map((c, i) => ({ ...c, text: c.quote || !c.attached && had[i] && had[i].text || '' }));
    drawContext(); fit(); drawSend();
  }
  function drawSend() {
    const on = CHAT.state !== 'idle';
    ui.send.innerHTML = lineIcon(on ? ICONS.stop : ICONS.send);
    if (on) ui.send.append('Stop');
    ui.send.title = on ? 'Stop the answer' : 'Send (Enter)';
    ui.send.setAttribute('aria-label', on ? 'Stop' : 'Send');
    ui.send.disabled = CHAT.state === 'stopping' || !on && !ui.input.value.trim();
  }
  function drawWait() {
    if (!ui.wait) return;
    const on = CHAT.state !== 'idle';
    ui.wait.hidden = !on;
    if (!on) { ui.held = false; if (ui.wait.textContent) ui.wait.textContent = ''; return; }
    const x = last(), secs = Math.round((Date.now() - (CHAT.since || Date.now())) / 1000);
    let text = CHAT.state === 'stopping' ? 'Stopping' : CHAT.offline ? 'No connection. Trying again' : x && x.kind === 'tool' && x.status === 'running' ? step(x, false) : x && x.kind === 'text' ? 'Writing' : 'Thinking';
    text += '\u2026';
    if (ui.held) text += ' Send your message when it is done, or press Stop.';
    if (ui.wait.dataset.text !== text || !ui.wait.firstChild) { ui.wait.dataset.text = text; ui.wait.replaceChildren(el('span', 'chat-does', text), el('span', 'chat-secs')); }
    ui.wait.title = text;
    ui.wait.lastChild.textContent = secs >= 10 ? (secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`) : '';
    ui.wait.classList.toggle('bad', !!CHAT.offline);
  }
  function drawState() {
    if (!ui.send) return;
    if (CHAT.state === 'idle') CHAT.since = 0; else CHAT.since = CHAT.since || Date.now();
    drawWait(); drawSend(); drawAfter();
    ui.error.hidden = BUILD.state !== 'error';
    const u = CHAT.usage || {}, parts = [];
    if (u.tokens) parts.push(`${u.tokens >= 1000 ? Math.round(u.tokens / 1000) + 'k' : u.tokens} tokens`);
    if (u.cost) parts.push(`$${u.cost < 0.01 ? u.cost.toFixed(3) : u.cost.toFixed(2)}`);
    ui.usage.textContent = parts.length ? 'This chat: ' + parts.join(', ') : '';
    ui.usage.title = 'As the tool reports it. With a subscription the amount is what the same use would cost through the API.';
    if (ui.log && atEnd()) toEnd();
  }
  setInterval(() => { if (CHAT.state !== 'idle' && PANELS.shown === 'chat') drawWait(); }, 1000);

  // ---- sending and following

  async function openChat(id) {
    CHAT.run++;
    CHAT.id = id; CHAT.cut = false; CHAT.born = null; CHAT.offline = false; CHAT.since = 0; CHAT.items = new Map(); CHAT.v = 0; CHAT.state = 'idle'; CHAT.usage = {}; CHAT.changes = []; CHAT.others = []; CHAT.known = false;
    keep(key(), id);
    if (id) {
      const c = CHAT.info.chats.find((x) => x.id === id);
      if (c) CHAT.agent = c.agent;
    }
    setPanelBadge('chat', 0);
    if (ui.log) drawAll();
    if (id) await follow(id);
  }
  // The answer as it comes, until the turn ends; then its changes.
  async function follow(id) {
    const run = ++CHAT.run;
    let fails = 0;
    while (run === CHAT.run) {
      let d;
      try { d = await call(`/poll?chat=${id}&after=${CHAT.v}`); fails = 0; } catch (e) {
        if (run !== CHAT.run) return;
        // (it is asked again until the editor runs: then it says how the answer ended)
        if (++fails === 5) { CHAT.cut = !e.said && CHAT.state !== 'idle'; CHAT.state = 'idle'; drawState(); complain(e); if (e.said) return; }
        await new Promise((r) => setTimeout(r, fails < 5 ? 700 : 2000));
        continue;
      }
      if (run !== CHAT.run) return;
      CHAT.cut = false;
      if (CHAT.born && d.born !== CHAT.born && CHAT.v) {       // (another run of the program, with numbers of its own)
        CHAT.born = d.born; CHAT.v = 0; CHAT.items = new Map(); drawItems([]);
        continue;
      }
      CHAT.born = d.born;
      CHAT.v = d.v; CHAT.state = d.state; CHAT.usage = d.usage; CHAT.offline = d.offline;
      for (const x of d.items) CHAT.items.set(x.id, x);
      const end = d.state === 'idle' ? last() : null;       // (drawn whole now)
      drawItems(end && end.kind === 'text' && !d.items.includes(end) ? [...d.items, end] : d.items);
      drawState();
      if (d.state === 'idle') break;
    }
    if (run === CHAT.run) await getChanges();
  }
  async function send() {
    if (CHAT.adding) await CHAT.adding;       // (a file on its way)
    const text = ui.input.value.trim();
    if (!text || CHAT.state !== 'idle') return;
    // the agent starts from the page as it is, unsaved edits included
    const files = unsaved();
    CHAT.state = 'running'; drawState();
    let d;
    try {
      d = await call('/send', { chat: CHAT.id, agent: CHAT.agent, model: ui.model.value, effort: ui.effort.value, text, context: CHAT.context, files, ...(CHAT.along ? CHAT.along() : {}) });
    } catch (e) { CHAT.state = 'idle'; drawState(); complain(e); return; }
    CHAT.asked1 = { text, context: CHAT.context };
    ui.input.value = CHAT.draft = ''; fit(); drawSend();
    CHAT.context = []; drawContext();
    CHAT.changes = []; CHAT.others = []; CHAT.known = false; drawChanges();
    if (!CHAT.id) {
      CHAT.id = d.id;
      keep(key(), d.id);
      CHAT.info.chats.unshift({ id: d.id, title: d.title, agent: d.agent });
      drawChats(); drawModels(); drawPrompts();
    }
    ui.log.scrollTop = ui.log.scrollHeight;
    await follow(d.id);
  }
  async function stop() { try { await call('/stop', { chat: CHAT.id }); } catch (e) { complain(e); } }
  async function deleteChat() {
    if (!CHAT.id || !await sure('Delete this chat?', 'Changes in it that you have not accepted go with it.', 'Delete it', { danger: true })) return;
    try { CHAT.info.chats = (await call('/delete', { chat: CHAT.id })).chats; } catch (e) { complain(e); return; }
    openChat(null);
  }

  // ------------------------------------------------------------ changes

  // the texts of the page that are not on disk
  function unsaved() {
    flushSource();
    commit(false);
    const files = {};
    for (const [n, f] of Object.entries(FILES)) if (f.text !== f.disk) files[n] = f.text;
    for (const n of extraEdited()) files[n] = SRC.extra[n].text;
    return files;
  }
  // files: with these the server looks for files that have another name now
  async function getChanges(files) {
    const id = CHAT.id;
    let d;
    try { d = await call('/changes', { chat: id, files }); } catch (e) { complain(e); return; }
    if (id === CHAT.id) takeChanges(d);
  }
  function takeChanges(d) {
    CHAT.known = true;
    CHAT.changes = CHAT.sortChanges ? CHAT.sortChanges(d.changes) : d.changes; CHAT.others = d.others;
    setPanelBadge('chat', d.changes.length);
    drawChanges();
  }
  // Text of the document body is shown as the page shows it; the preamble, a
  // .bib and a new file as LaTeX.
  function shownAsText(c) {
    if (c.created || !c.file.endsWith('.tex') || !FILES[c.file]) return false;
    const t = FILES[c.file].disk || FILES[c.file].text, k = t.indexOf('\\begin{document}');
    return k < 0 ? c.file !== DOC.main : c.line > lineAt(t, k);
  }
  // (a file that the paper reads no more stays in FILES)
  CHAT.reads = (n) => !!FILES[n] && (!!DOC.files[n] || FILES[n].base === null || !!FILES[n].again || FILES[n].text !== FILES[n].disk);
  let missed = '';
  document.addEventListener('paper-drawn', () => {
    if (!CHAT.known || CHAT.state !== 'idle' || CHAT.busy) return;
    const gone = [...new Set(CHAT.changes.filter((c) => !c.created && c.file.endsWith('.tex') && !CHAT.reads(c.file)).map((c) => c.file))].join('\n');
    if (gone === missed) return;
    missed = gone;
    if (gone) setTimeout(() => { if (CHAT.known && CHAT.state === 'idle' && !CHAT.busy) getChanges(unsaved()); }, 0);
  });
  const drawChanges = () => { if (CHAT.drawChanges) CHAT.drawChanges(); };      // proposals.js

  // ------------------------------------------------------------ in the editor

  async function open(root) {
    ui.root = root;
    if (CHAT.info && CHAT.paper === (DOC.path || DOC.main)) {
      if (!ui.log && CHAT.info.on) build(root);
      if (CHAT.info.on) { drawState(); drawChanges(); }
      if (ui.input) ui.input.focus({ preventScroll: true });
      return;
    }
    if (CHAT.paper) CHAT.draft = '';        // (that of the other paper is kept with it)
    CHAT.paper = DOC.path || DOC.main;
    CHAT.info = null; CHAT.context = CHAT.context.filter((c) => FILES[c.file]);
    build(root);
    const here = document.activeElement;
    try { CHAT.info = await call('', {}); } catch (e) { root.textContent = ''; root.append(el('p', 'state', 'The chat could not be opened: ' + e.message)); CHAT.info = null; CHAT.paper = null; return; }
    if (CHAT.info.on) begin(); else build(root);
    const into = ui.input || root.querySelector('button');
    if (into && (document.activeElement === here || document.activeElement === document.body)) into.focus({ preventScroll: true });
  }
  addPanel({ id: 'chat', title: 'AI chat', group: 'chat', icon: '<path d="M2 3h12v8H7l-3 3v-3H2z"/>', keys: ['M-c'], tools: el('div', 'chat-tools'), open, close: () => { if (ui.root.contains(document.activeElement)) document.activeElement.blur(); setTimeout(drawChanges, 0); } });
  ACTION_DEFS.push(
    ['chat-add', 'Chat: add the selection to the message (the open formula, or the block at the cursor)', 'global', ['M-a'], () => add(pointedAt())],
    ['chat-new', 'Chat: start a new chat', 'global', [], () => { openPanel('chat'); if (ui.log && !CHAT.id && !CHAT.items.size) toast('This is a new chat already'); else if (ui.log) openChat(null); }],
    ['chat-stop', 'Chat: stop the answer', 'global', [], () => { if (CHAT.state === 'running') stop(); else toast('No answer is being written'); }]);
  // both keys work in a text field too (a formula being edited, the source view)
  for (const [id, , , , fn] of ACTION_DEFS) if (id === 'chat-add' || id === 'panel-chat') { fn.cancels = true; fn.inSource = true; }
  applyKeymap();

  // a block's own button, once the chat is on for the paper
  function blockButton(box) {
    if (!CHAT.info || !CHAT.info.on || CHAT.paper !== (DOC.path || DOC.main)) return null;
    const b = el('button', 'chat-block');
    b.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M2 3h12v8H7l-3 3v-3H2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
    b.title = 'Add this block to the chat (a heading adds its section)';
    b.setAttribute('aria-label', b.title);
    b.onclick = (e) => { e.stopPropagation(); add(ofBlock(box.seg)); };
    return b;
  }
  // ---- its page in Settings: the same choices as under the message, and more

  const refresh = () => { if (ui.input) { drawModels(); drawPrompts(); } };
  async function settings(page) {
    const run = page.run = (page.run || 0) + 1, here = () => run === page.run;
    for (const x of [...page.children].slice(1)) x.remove();
    const say = (...x) => page.append(...x);
    if (!DOC) { say(emptyState('No paper is open.', 'The assistant is turned on for one paper at a time.')); return; }
    if (!CHAT.info || CHAT.paper !== (DOC.path || DOC.main)) {
      const wait = el('p', 'state', 'Looking for the assistants on this computer\u2026');
      say(wait);
      let info;
      try { info = await call('', {}); } catch (e) { if (here()) wait.replaceWith(emptyState('The assistant could not be asked.', e.message, ['Try again', () => settings(page)])); return; }
      if (!here()) return;
      wait.remove();
      CHAT.info = info; CHAT.paper = DOC.path || DOC.main;
      const c = info.choices || {}, there = info.agents.filter((a) => a.found);
      CHAT.models = { ...info.models };
      CHAT.agent = (there.find((a) => a.id === c.agent) || there[0] || info.agents[0]).id;
    }
    const info = CHAT.info, found = info.agents.filter((a) => a.found), again = () => settings(page);
    if (!found.length) say(emptyState('No assistant is installed.', 'The chat uses Claude Code (the command claude) or Antigravity (agy), under your own account. Install one, sign in to it in a terminal, then open this page again.'));
    const makers = found.map((a) => a.maker).join(' or ') || 'Anthropic or Google';
    if (found.length) say(setLine('For this paper', switchBtn(info.on ? 'On' : 'Off', info.on, async (on) => {
      try { CHAT.info = await call('/on', { on }); } catch (e) { complain(e); again(); return; }
      if (!on) { CHAT.run++; CHAT.state = 'idle'; setPanelBadge('chat', 0); }
      if (ui.root) { build(ui.root); if (on) begin(); }
      redrawTools(); again();
    }), info.on ? `What you write to it, and the files it reads, go to ${makers}.` : `It is off: nothing is sent. Turning it on sends what you write to it, and the files it reads, to ${makers}.`));
    if (info.on && found.length) {
      const a = CHAT.agent, set = (o) => { const now = { agent: a, model: choiceOf(a).model || '', effort: choiceOf(a).effort || '', ...o };
        info.choices = { ...info.choices, agent: now.agent, agents: { ...((info.choices || {}).agents), [now.agent]: { model: now.model, effort: now.effort } } };
        call('/choose', now).catch(complain); refresh(); };
      say(setLine('Assistant', pickOne({ label: 'Assistant', value: a, choices: found.map((x) => [x.id, x.name, `By ${x.maker}`]),
        run: (id) => { if (CHAT.id && ui.input) openChat(null); CHAT.agent = id; info.choices = { ...info.choices, agent: id }; call('/choose', { agent: id, model: choiceOf(id).model || '', effort: choiceOf(id).effort || '' }).catch(complain); refresh(); askModels(); again(); } }),
        found.length < info.agents.length ? `${info.agents.find((x) => !x.found).name} is not installed.` : ''));
      const list = CHAT.models[a] || [], model = select('Model'), want = choiceOf(a).model || '';
      putModels(model, list, want);
      const m = modelOf(list, model.value);
      model.onchange = () => { set({ model: model.value }); again(); };
      say(setLine('Model', model, list.length ? (m && m.about) || '' : 'The list of models is being read.'));
      if (!CHAT.asked.has(a)) askModels().then(() => { if (here() && !page.hidden && JSON.stringify(CHAT.models[a] || []) !== JSON.stringify(list)) again(); });
      const { choices, value, note } = levelsOf(m, choiceOf(a).effort), cost = 'More thinking is slower and costs more.';
      if (choices.length) say(setLine('Thinking', pickOne({ label: 'Thinking', value, run: (effort) => { set({ effort }); if (note) again(); }, choices }), note ? `${note} ${cost}` : cost));
    }
    if (found.length) {
      const sw = (what, text, title) => {
        const b = switchBtn(text, CHAT.may(what), async (on) => {
          try { info.may = (await call('/may', { what, on })).may; } catch (e) { complain(e); b.setAttribute('aria-pressed', String(CHAT.may(what))); return; }
          refresh();
          if (CHAT.settingChanged) CHAT.settingChanged(what);
        });
        b.dataset.may = what; b.title = title;
        return b;
      };
      const all = [sw('propose', 'Can suggest changes', 'Each is shown in the paper, and none is made before you accept it. Off, its copy of the paper is read-only'),
        ...(info.sandbox ? [sw('build', 'Build a copy to check its changes', 'LaTeX runs on this computer, on the assistant\u2019s copy, when an answer suggests changes')] : []),
        sw('along', 'Get related passages with a message', 'Statements, uses of a symbol and the text around what you point at. They save it a search, and make the message longer'),
        ...(info.agents.some((x) => x.id === 'claude' && x.found) && !DOC.referee ? [sw('web', 'Search the web (Claude)', 'What it searches for leaves this computer, and can contain words of your paper')] : [])];
      const line = setLine('What it can do', all, `It reads the .tex and .bib files of the paper, on a copy.${all.some((b) => b.dataset.may === 'web') ? ' What it searches the web for can contain words of your paper.' : ''}${info.sandbox ? '' : ' It runs no commands: bubblewrap (bwrap), which shuts them in, is not installed.'}`);
      line.querySelector('.v').classList.add('stack');
      say(line);
      const tell = el('textarea');
      tell.rows = 3; tell.value = info.tell || ''; tell.maxLength = 4000;
      tell.placeholder = 'British English. Never change a statement without saying so.';
      tell.setAttribute('aria-label', 'Always tell it');
      const kept = el('span', 'why', 'Goes with every message, in every paper.');
      let t = 0;
      const keepTell = async () => { clearTimeout(t); if (tell.value.trim() === (info.tell || '')) return; try { info.tell = (await call('/tell', { tell: tell.value })).tell; kept.textContent = 'Kept. Goes with every message, in every paper.'; } catch (e) { complain(e); } };
      tell.oninput = () => { clearTimeout(t); t = setTimeout(keepTell, 700); };
      tell.onblur = keepTell;
      say(setLine('Always tell it', [tell, kept]));
      const prompts = el('span', 'chips');
      for (const p of info.prompts || []) {
        const chip = el('span', 'promptchip'), x = xButton(`Delete the prompt ${p.name}`, async () => { if (await sure(`Delete the prompt \u201c${p.name}\u201d?`, '', 'Delete it', { danger: true })) { await setPrompts(info.prompts.filter((q) => q !== p)); again(); } }, 'Delete it');
        const name = button('quiet', p.name, p.text, () => writePrompt(p));
        chip.append(name, x);
        prompts.append(chip);
      }
      const writePrompt = async (p) => {
        const area = el('textarea', 'promptarea');
        area.rows = 6; area.value = p ? p.text : ''; area.setAttribute('aria-label', 'The prompt'); area.placeholder = 'What to ask';
        const got = await ask2(p ? 'Change a prompt' : 'New prompt', p ? p.name : '', area);
        if (!got) return;
        if (!got.name || !got.text) { toast('A prompt needs a name and a text', 'error'); return; }
        await setPrompts([...info.prompts.filter((q) => q !== p && q.name !== got.name), got]);
        again();
      };
      prompts.append(button('', 'New prompt\u2026', 'A message you send often, under a name', () => writePrompt(null)));
      say(setLine('Your prompts', prompts));
    }
    if (!DOC.referee) say(setLine('In the text', Object.assign(switchBtn('Show a bar at a selection', CHAT.selbar(), CHAT.setSelbar), { id: 'selbar-on' }), 'Add to chat, Comment and Read from here. Their keys work without it.'));
  }
  // the name in the line of the question, the text under it
  async function ask2(title, name, area) {
    const a = await ask({ title, body: area, field: { value: name, placeholder: 'Its name in the list' }, buttons: ['Keep it', 'Cancel'] });
    return a.choice === 'Keep it' ? { name: a.value.trim(), text: area.value.trim() } : null;
  }
  settingsPage({ id: 'chat', title: 'AI chat', draw: settings });
  CHAT.add = add;   // for the reader of a PDF (referee.js)
  Object.assign(CHAT, { ui, call, complain, button, popover, pointedAt, wordsOf, captionOf, ofSection, ofBlock, claimAt, drawContext, placeName, placeLink, inline, segName, lineAt, atEnd, toEnd, takeChanges, shownAsText });     // for chatadd.js and proposals.js
  BLOCK_TOOLS.push(blockButton);
  // another paper opened in this page, and a build that failed or was mended
  setInterval(() => {
    if (!DOC || PANELS.shown !== 'chat') return;
    if (CHAT.paper && CHAT.paper !== (DOC.path || DOC.main)) { CHAT.run++; open(ui.root); return; }
    if (ui.error && ui.error.hidden !== (BUILD.state !== 'error')) drawState();
  }, 1000);
}
