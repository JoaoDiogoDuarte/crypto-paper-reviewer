// History across a rename: a save made under the old name of a file is brought
// back under the name it has now, and what reads it is given that name.
'use strict';

// The files of a save as steps: { name, was, before, after }; was: its name
// before.  A rename is kept as the old file emptied and the new one filled with
// the same text: here it is one step that leaves the text as it was.
function historySteps(b) {
  if (b.clash) return b.files.map((f) => ({ ...f, was: f.name }));
  const gone = new Set(), out = [];
  for (const f of b.files) {
    const old = b.files.find((g) => g !== f && !gone.has(g) && g.name !== f.name && g.before === f.after && g.after === f.before && f.name.slice(-4) === g.name.slice(-4) && f.before === EMPTY_TEXT);
    if (old) gone.add(old);
    out.push(old ? { name: f.name, was: old.name, before: f.after, after: f.after } : { ...f, was: f.name });
  }
  return out.filter((f) => !b.files.some((g) => gone.has(g) && g.name === f.name));
}
const EMPTY_TEXT = 'da39a3ee5e6b4b0d3255bfef95601890afd80709';     // SHA-1 of no text

// The text with each file read under its new name (pairs: [old, new], oldest first).
function withNewNames(text, pairs) {
  for (const [was, now] of pairs) {
    const short = (n) => n.replace(/\.(?:tex|bib)$/, ''), plain = (s) => s.trim().replace(/^(?:\.\/)+/, '');
    const one = (arg) => (plain(arg) === was ? arg.replace(arg.trim(), () => now) : plain(arg) === short(was) ? arg.replace(arg.trim(), () => short(now)) : arg);
    const re = was.endsWith('.bib') ? /(\\(?:bibliography|addbibresource(?:\[[^\]]*\])?)\s*\{)([^{}]*)\}/g : /(\\(?:input|include|subfile)\*?\s*\{)([^{}]*)\}/g;
    text = text.replace(re, (_, head, args) => head + args.split(',').map(one).join(',') + '}');
  }
  return text;
}
