#!/usr/bin/env node
// What the panel Checks says about a paper on disk, without the editor: to
// measure false alarms.  The paper is only read.
//   node tests/checks_on.js path/to/main.tex [all | kind,kind…]
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('../static/features/checks-core.js');

const [main, kinds] = process.argv.slice(2);
if (!main) { console.error('usage: checks_on.js main.tex [all | kind,kind…]'); process.exit(2); }
const dir = path.dirname(path.resolve(main)), files = {}, bib = {}, sty = {}, bibMissing = [];
const small = (p, n) => fs.statSync(p).size <= n;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name), name = path.relative(dir, p);
    if (e.name[0] === '.' || e.name === 'node_modules') continue;
    if (e.isDirectory()) walk(p);
    else if (e.isFile() && e.name.endsWith('.tex') && small(p, 3e6)) files[name] = fs.readFileSync(p, 'utf8');
    else if (e.isFile() && e.name.endsWith('.sty') && d === dir && small(p, 2e5)) sty[name] = fs.readFileSync(p, 'utf8');
  }
})(dir);
const { text } = C.flatten(files, path.basename(main)), theorems = {};
for (const m of text.matchAll(/\\(?:sp)?newtheorem\*?\s*\{([^}]*)\}\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)) theorems[m[1]] = { name: m[2] };
for (const m of text.matchAll(/\\(?:bibliography|addbibresource(?:\[[^\]]*\])?)\s*\{([^}]*)\}/g)) for (const b of m[1].split(',')) {
  const n = b.trim().replace(/(\.bib)?$/, '.bib'), p = path.join(dir, n);
  if (fs.existsSync(p) && small(p, 3e6)) bib[n] = fs.readFileSync(p, 'utf8'); else bibMissing.push(n);
}
const r = C.run({ files, main: path.basename(main), theorems, bib, bibMissing, sty }), count = {};
for (const f of r.findings) count[f.kind] = (count[f.kind] || 0) + 1;
console.log(`${main}: ${r.units.length} games, ${r.pairs.length} hops, ${r.bounds.length} bounds, ${JSON.stringify(count)}`);
if (r.errors) { console.error(r.errors.join('\n')); process.exitCode = 1; }
for (const f of kinds ? r.findings.filter((x) => kinds === 'all' || kinds.split(',').includes(x.kind)) : []) {
  const p = f.places[0];
  console.log(`  ${f.kind}: ${f.text} ${p.file}:${(files[p.file] || bib[p.file] || '').slice(0, p.at).split('\n').length}`);
}
