#!/usr/bin/env node
// A random test of the first promise of the editor: saving never changes text
// that the author did not edit.
//
//   node tests/random_edits.js                  # about a minute, a new seed
//   node tests/random_edits.js 1234             # the papers of seed 1234 onwards
//   node tests/random_edits.js 1234 600         # for 600 seconds
//   PAPERS=1 node tests/random_edits.js 1234    # only the paper of seed 1234
//
// Each seed gives a paper (its files are written here, with odd spaces,
// comments, line ends and commands) and a row of edits made through the page
// with real keys: typing, deleting, Enter, paste, bold, a formula, undo, redo,
// the source view, saving.  Beside the page, the test keeps the text that the
// files must have, made by the same edits on the source.  Everything outside
// the place of an edit has to be equal byte by byte, after each edit in the
// page and after each save on disk.  Only where a paragraph is split may the
// white space at the split be the editor's.
//
// The model of the edits, `Model` below, knows nothing of the page.
const E = require('./e2e.js');
const { CDP, Env, findChrome, freePort, waitHttp, sleep, SILENT } = E;
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const GAP = '\ue000';        // white space of the editor's own choice

function random(seed) {      // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ------------------------------------------------------------ a paper

function makePaper(rnd) {
  const pick = (a) => a[Math.floor(rnd() * a.length)], chance = (p) => rnd() < p;
  let no = 0;
  const words = [], maths = [];
  const word = () => { const w = pick(['alpha', 'game', 'proof', 'oracle', 'key', 'bound']) + String.fromCharCode(97 + no % 26, 97 + Math.floor(no / 26) % 26) + 'q'; no++; words.push(w); return w; };
  const formula = () => { const n = 100 + maths.length; maths.push(n); return pick([`$x_{${n}}$`, `\\(y^{${n}}\\)`, `$ \\Adv_{${n}} ( A )$`, `$\\frac{${n}}{2^n}$`]); };
  const bit = () => pick([word, word, word, word, word, formula,
    () => `\\emph{${word()}  ${word()}}`, () => `\\textbf {${word()}}`, () => '\\cite{Known}', () => `\\ref{sec:a}`, () => '``' + word() + "''", () => word() + '---' + word(), () => word() + '\\,' + word(),
    () => `{\\em ${word()}}`, () => `\\unknown[a]{b}`, () => word() + '\\footnote{' + word() + ' in a note.}', () => word() + '~' + word(), () => '100\\%', () => 'é' + word(), () => '\\textsc{' + word() + '}', () => '\\verb|a  b|', () => '\\@', () => '{}' ])();
  const gap = () => pick([' ', ' ', ' ', ' ', ' ', '  ', '\n', '\n  ', ' \n', '\t', ' % a comment, with  $odd$ {things\n', '%\n']);
  const sentence = () => { let s = word(); for (let k = 2 + Math.floor(rnd() * 9); k > 0; k--) s += gap() + bit(); return s + pick(['.', '.', '. ', '.  ', ' .']); };
  const prose = () => { let s = sentence(); for (let k = Math.floor(rnd() * 3); k > 0; k--) s += gap() + sentence(); return s; };
  const wrap = (env, inner, opt = '') => `\\begin{${env}}${opt}${pick(['\n', ' ', '\n  '])}${inner}${pick(['\n', ' \n'])}\\end{${env}}`;
  const block = () => pick([
    prose, prose, prose, prose,
    () => wrap(pick(['theorem', 'lemma', 'definition']), prose(), pick(['', `[${word()}]`, '\\label{t' + no + '}'])),
    () => wrap('proof', prose() + '\n\n' + prose()),
    () => wrap(pick(['itemize', 'enumerate']), [1, 2, 3].map(() => pick(['  ', '', '\t']) + '\\item' + pick([' ', '  ', '\n']) + sentence()).join('\n')),
    () => `\\[${pick([' ', '\n'])}a_{${no}}  =  b${pick([' ', '\n'])}\\]`,
    () => `\\begin{align}\n a &= b_{${no}} \\\\\n   &\\le  c % why\n\\end{align}`,
    () => `\\begin{table}[t]\n\\centering\n\\begin{tabular}{l|r}\n a${no}  & b \\\\ \\hline\nc&d\\\\\n\\end{tabular}\n\\caption{${sentence()}}\n\\end{table}`,
    () => '\\begin{verbatim}\n  code  { % $ \n\\end{verbatim}',
    () => `\\begin{unknownenv}{x}\n  ${sentence()}\n\\end{unknownenv}`,
    () => `\\section${pick(['', '*'])}{${word()} ${word()}}${pick(['', `\\label{s${no}}`, `  \\label{s${no}}  % here`])}\n${prose()}`,
    () => `\\paragraph{${word()}.} ${prose()}`,
    () => '% only a comment,  with $x$\n%\\section{Not here}',
    () => `\\iffalse\n${'hidden  text\n'}\\fi`,
    () => `\\noindent ${prose()}`,
    () => `{\\small\n${prose()}\n}`,
    () => '\\medskip',
  ])();
  const between = () => pick(['\n\n', '\n\n', '\n\n', '\n\n\n', '\n  \n', '\n%\n\n']);
  const body = (n) => { let s = ''; for (let k = 0; k < n; k++) s += block() + between(); return s; };
  const n = 5 + Math.floor(rnd() * 8);
  const files = {
    'main.tex': '\\documentclass{article}\n\\usepackage{amsmath,amsthm}\n\\newtheorem{theorem}{Theorem}\\newtheorem{lemma}{Lemma}\\newtheorem{definition}{Definition}\n\\newcommand{\\Adv}{\\mathsf{Adv}} % the advantage\n\\newcommand{\\unknown}[2][]{}\\newenvironment{unknownenv}[1]{}{}\n\\begin{document}\n'
      + `\\section{Start}\\label{sec:a}${pick(['\n', '\n\n', ' '])}` + body(n) + '\\input{sections/one}\n' + pick(['', '\n']) + body(3) + pick(['\\input{sections/two} % the end\n', '\\input{sections/two}\n\n']) + '\\end{document}' + pick(['\n', '', '\n\nafter  the end\n']),
    'sections/one.tex': pick(['', '\n', '% a file\n']) + body(4).replace(/\s+$/, pick(['', '\n', '\n\n'])),
    'sections/two.tex': '\\section{Two}\n' + body(3),
  };
  if (chance(0.15)) files['sections/two.tex'] = files['sections/two.tex'].replace(/\n/g, '\r\n');
  return { files, words, maths };
}

// ------------------------------------------------- the text it has to be

class Model {
  constructor(files) { this.text = { ...files }; this.past = []; this.future = []; }
  step(change) { this.past.push(this.text); this.future = []; this.text = { ...this.text }; change(this.text); }
  // the one file and place of a string that is there once
  place(s) {
    const found = Object.entries(this.text).filter(([, t]) => t.includes(s));
    if (found.length !== 1 || found[0][1].split(s).length !== 2) return null;
    return { file: found[0][0], at: found[0][1].indexOf(s) };
  }
  replace(was, now) { const p = this.place(was); this.step((t) => { t[p.file] = t[p.file].slice(0, p.at) + now + t[p.file].slice(p.at + was.length); }); }
  // Enter after a word, then a word typed: white space there is free
  split(after, typed) {
    const p = this.place(after), k = p.at + after.length;
    this.step((t) => { t[p.file] = t[p.file].slice(0, k) + GAP + typed + GAP + t[p.file].slice(k).replace(/^[ \t]+/, ''); });
  }
  undo() { if (this.past.length) { this.future.push(this.text); this.text = this.past.pop(); } }
  redo() { if (this.future.length) { this.past.push(this.text); this.text = this.future.pop(); } }
  check(files) { return Model.differs(this.text, files); }
  // '' when the files are what they have to be, else where they differ first
  static differs(text, files) {
    for (const [name, want] of Object.entries(text)) {
      const got = files[name];
      if (got === undefined) return `${name} is not there`;
      let i = 0;
      const parts = want.split(GAP);
      for (let k = 0; k < parts.length; k++) {
        if (k) { while (/\s/.test(got[i] || '') && !got.startsWith(parts[k], i)) i++; }
        if (!got.startsWith(parts[k], i)) {
          let d = 0; while (d < parts[k].length && got[i + d] === parts[k][d]) d++;
          return `${name}, character ${i + d}:\n  got  ${JSON.stringify(got.slice(Math.max(0, i + d - 50), i + d + 60))}\n  want ${JSON.stringify(parts[k].slice(Math.max(0, d - 50), d + 60))}`;
        }
        i += parts[k].length;
      }
      if (i !== got.length) return `${name}: more at its end: ${JSON.stringify(got.slice(i, i + 80))}`;
    }
    return '';
  }
}

// ------------------------------------------------------------ the edits

class PaperEnv extends Env {
  spawnServer() { fs.rmSync(path.join(this.paper, 'other.tex'), { force: true }); fs.rmSync(path.join(this.paper, 'sections'), { recursive: true, force: true }); for (const [n, t] of Object.entries(this.files)) this.write(n, t); super.spawnServer(); }
}

async function run(chrome, seed) {
  const rnd = random(seed), pick = (a) => a[Math.floor(rnd() * a.length)];
  const { files, words, maths } = makePaper(rnd);
  const env = new PaperEnv(), log = [];
  env.files = files;
  const disk = () => Object.fromEntries(Object.keys(files).map((n) => [n, env.read(n)]));
  let count = 0;
  try {
    const page = await env.start(chrome);
    page.dialogAnswer = false;        // no tidying of the edited paragraphs at a save
    const model = new Model(files);
    const inPage = () => page.eval(`(flushEdits && flushEdits(), commit(), Object.fromEntries(Object.entries(FILES).map(([n, f]) => [n, f.text])))`);
    const check = async (what, got) => { const bad = model.check(got); if (bad) throw new Error(`${what}: ${bad}`); };
    await check('opened', await inPage());
    let fresh = 0;
    const typed = () => 'new' + String.fromCharCode(97 + fresh % 26, 97 + Math.floor(fresh++ / 26)) + 'z';
    // words that stand once in the paper and once in the text that can be edited
    const here = async () => { const t = await page.eval(`[...document.querySelectorAll('#doc [contenteditable=true]')].map((e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let s = '', t; while ((t = w.nextNode())) if (!t.parentElement.closest('[contenteditable=false]')) s += t.data + '\\u0001'; return s; }).join('\\u0001')`);
      return words.filter((w) => t.split(w).length === 2 && model.place(w)); };
    const ops = {
      async type() { const w = pick(await here()), n = typed(); log.push(`type " ${n}" after ${w}`); await page.select(w, 'end'); await page.typeKeys(' ' + n); model.replace(w, w + ' ' + n); },
      async before() {
        // (at the first letter of bold words the browser types before them)
        const w = pick((await here()).filter((x) => { const p = model.place(x); return !/[{]\s*$/.test(model.text[p.file].slice(0, p.at)); })), n = typed();
        if (!w) return false;
        log.push(`type "${n} " before ${w}`); await page.select(w, 'start'); await page.typeKeys(n + ' '); model.replace(w, n + ' ' + w); },
      async backspace() { const w = pick(await here()); log.push(`Backspace after ${w}`); await page.select(w, 'end'); await page.key('Backspace'); await page.key('Backspace'); model.replace(w, w.slice(0, -2)); },
      async over() { const w = pick(await here()), n = typed(); log.push(`type ${n} over ${w}`); await page.select(w); await page.typeKeys(n); model.replace(w, n); },
      async paste() { const w = pick(await here()), n = typed() + ' and ' + typed(); log.push(`paste "${n}" over ${w}`); await page.select(w); await page.paste(n); model.replace(w, n); },
      async bold() { const w = pick((await here()).filter((x) => { const p = model.place(x); return !/\{[^{}]*$/.test(model.text[p.file].slice(0, p.at)); })); if (!w) return false; log.push(`bold ${w}`); await page.select(w); await page.key('b', { ctrl: true }); model.replace(w, `\\textbf{${w}}`); },
      async enter() {
        const w = pick((await here()).filter((x) => { const p = model.place(x), t = model.text[p.file]; return /^ [a-z]/.test(t.slice(p.at + x.length)) && /(^|\n)[^\\{}%\n]*$/.test(t.slice(0, p.at))
          // (Enter in a caption goes on after the table or figure: a caption is one paragraph)
          && !/\\caption\{(?:(?!\\end\{(?:table|figure)\*?\})[^])*$/.test(t.slice(0, p.at))
          && !['itemize', 'enumerate'].includes((/.*\\(?:begin|end)\{(\w+)\}/s.exec(t.slice(0, p.at)) || [])[1]); }));
        if (!w) return false;
        const n = typed(); log.push(`Enter and ${n} after ${w}`); await page.select(w, 'end'); await page.key('Enter'); await page.typeKeys(n + ' '); model.split(w, n + ' ');
      },
      async formula() {
        const shown = await page.eval(`[...document.querySelectorAll('#doc [contenteditable=true] .chip.math')].filter((c) => !c.parentElement.closest('.chip') && !c.dataset.src.includes('\\n')).map((c) => c.dataset.src)`);
        const n = pick(maths.filter((m) => model.place('{' + m + '}') && shown.filter((s) => s.includes('{' + m + '}')).length === 1));
        if (!n) return false;
        log.push(`formula with ${n}`);
        // in view, and still: the blocks off the screen get their real heights first
        await page.eval(`(async () => { const c = [...document.querySelectorAll('#doc [contenteditable=true] .chip.math')].find((x) => !x.parentElement.closest('.chip') && x.dataset.src.includes('{${n}}'));
          let was = null, same = 0; for (let k = 0; k < 60 && same < 6; k++) { c.scrollIntoView({ block: 'center' }); await new Promise((r) => requestAnimationFrame(r)); const y = c.getBoundingClientRect().top; same = y === was ? same + 1 : 0; was = y; } })()`);
        await page.click(`js:[...document.querySelectorAll('#doc [contenteditable=true] .chip.math')].find((c) => !c.parentElement.closest('.chip') && c.dataset.src.includes('{${n}}'))`);
        await page.waitFor(`!$('#drawer').hidden && $('#drawer-src').value.includes('{${n}}')`, 4000, 'the drawer').catch(async (e) => { throw new Error(e.message + ': ' + await page.eval(`JSON.stringify([$('#drawer').hidden, $('#drawer-src').value, [...document.querySelectorAll('#doc [contenteditable=true] .chip.math')].filter((c) => c.dataset.src.includes('{${n}}')).map((c) => [c.dataset.src, c.parentElement.outerHTML.slice(0, 300), JSON.stringify(c.getBoundingClientRect())])])`)); });
        await page.eval(`(() => { const t = $('#drawer-src'), i = t.value.indexOf('{${n}}') + 1; t.focus(); t.setSelectionRange(i, i + 3); })()`);
        await page.type('k' + n); await page.key('Enter');
        await page.waitFor(`$('#drawer').hidden`, 4000, 'the drawer closed').catch(async (e) => { throw new Error(e.message + ': ' + await page.eval(`$('#drawer-src').value + ' | ' + [...document.querySelectorAll('.toast')].map((t) => t.textContent).join() + ' | ' + document.activeElement.id + document.activeElement.className`)); });
        model.replace('{' + n + '}', '{k' + n + '}');
      },
      async undo() {
        if (!model.past.length) return false;
        log.push('undo');
        // (what was typed may be more than one step, and edits made within a
        // second or so are one: the text has to be that of some edit before)
        for (let k = 0; k < 6; k++) {
          await page.key('z', { ctrl: true }); await sleep(60);
          const got = await inPage(), n = model.past.findLastIndex((t) => !Model.differs(t, got));
          if (n >= 0) { while (model.past.length > n) model.undo(); return; }
        }
        model.undo();
      },
      async undoRedo() {
        if (!model.past.length || model.future.length) return false;
        log.push('undo and redo');
        const now = await inPage(); let k = 0;
        for (; k < 2; k++) { await page.key('z', { ctrl: true }); await sleep(60); }
        for (; k > 0; k--) { await page.key('y', { ctrl: true }); await sleep(60); }
        const after = await inPage();
        for (const f of Object.keys(now)) if (now[f] !== after[f]) throw new Error(`undo twice, redo twice: ${f} differs`);
      },
      async source() { log.push('the LaTeX view, and back'); await page.eval('toggleSource()'); await page.waitFor('SRC.on', 4000, 'the source'); await sleep(60); await page.eval('toggleSource()'); await page.waitFor('!SRC.on', 4000, 'the paper'); },
      async save() { log.push('save'); await page.save(); await check('on disk', disk()); },
      async again() { log.push('save and reload'); await page.save(); await check('on disk', disk()); await page.eval('location.reload()'); await sleep(200); await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof AUXVER !== 'undefined' && AUXVER > 0`, 15000, 'the page'); model.past = []; model.future = []; },
    };
    const names = ['type', 'type', 'before', 'backspace', 'over', 'paste', 'bold', 'enter', 'formula', 'formula', 'undo', 'undoRedo', 'source', 'save', 'save', 'again'];
    for (let k = 0; k < 22; k++) {
      const op = pick(names);
      if (['type', 'before', 'backspace', 'over', 'paste', 'bold'].includes(op) && !(await here()).length) continue;
      if (await ops[op]() === false) continue;
      count++;
      await sleep(rnd() < 0.3 ? 700 : 20);
      await check('in the page', await inPage());
    }
    log.push('save'); await page.save(); await check('on disk', disk());
    if (page.errors.length) throw new Error('script errors: ' + page.errors.join('\n'));
    return { count };
  } catch (e) {
    return { count, error: `${e.message}\n  edits: ${log.join('; ')}` };
  } finally { await env.stop(chrome); }
}

async function main() {
  const first = process.argv[2] ? +process.argv[2] : Math.floor(Math.random() * 1e6), seconds = +(process.argv[3] || 50), most = +(process.env.PAPERS || 1e9);
  console.log(`seed ${first}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pe-random-')), dport = await freePort();
  const proc = spawn(findChrome(), ['--headless=new', '--mute-audio', '--no-sandbox', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${dport}`, `--user-data-dir=${dir}`, '--window-size=1280,900', 'about:blank'], { stdio: 'ignore', env: { ...process.env, ...SILENT } });
  process.on('exit', () => proc.kill());
  let papers = 0, edits = 0, failed = 0;
  try {
    const ver = await (await waitHttp(`http://127.0.0.1:${dport}/json/version`)).json();
    const chrome = { cdp: await CDP.connect(ver.webSocketDebuggerUrl) };
    const end = Date.now() + seconds * 1000;
    let next = first;
    const worker = async () => {
      while (Date.now() < end && papers < most) {
        const seed = next++; papers++;
        const r = await run(chrome, seed);
        edits += r.count;
        if (r.error) { failed++; console.log(`FAIL seed ${seed} (PAPERS=1 node tests/random_edits.js ${seed})\n  ${r.error}`); }
      }
    };
    await Promise.all([worker(), worker()]);
    chrome.cdp.ws.close();
  } finally {
    // (the folder is Chrome's until it has ended)
    const ended = new Promise((ok) => proc.once('exit', ok));
    proc.kill(); await Promise.race([ended, sleep(10000)]); await sleep(300);
    // (a browser that still writes as it ends must not hide the result)
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch (e) { console.log('note: could not delete ' + dir); }
  }
  console.log(`${papers} papers, ${edits} edits, ${failed} failed`);
  process.exitCode = failed || !edits ? 1 : 0;
}

if (require.main === module) main();
module.exports = { makePaper, Model, random, GAP };
