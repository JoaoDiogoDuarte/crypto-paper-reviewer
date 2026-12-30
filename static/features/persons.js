// Who works on the paper.  A co-author has the name Git has for them, the same
// in the header, on comments and in what changed.  Commits from one address are
// one person (features/coauthors.py), and so is a name written differently:
// João Duarte, Joao D. Duarte.  What neither tells is asked once, in Settings.
'use strict';

const PERSONS = { git: [], known: { own: [], same: [], apart: [] } };
const nameWords = (n) => {
  const [last, first] = n.split(/\s*,\s*/);
  return (first ? first + ' ' + last : n).normalize('NFKD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').replace(/ø/gi, 'o').replace(/ł/gi, 'l').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
};
// 2: the same name; 1: one that may be a shorter form of the other (initials, no
// middle name, the first name alone); 0: another
function sameName(a, b) {
  const [x, y] = [nameWords(a), nameWords(b)].sort((p, q) => p.length - q.length);
  if (!x.length || !y.length) return 0;
  if (x.join('') === y.join('')) return 2;
  if (x.length === 1) return x[0].length > 1 && x[0] === y[0] ? 1 : 0;
  const fits = (p, q) => p === q || (p.length === 1 || q.length === 1) && p[0] === q[0];
  if (x[x.length - 1] !== y[y.length - 1] || !fits(x[0], y[0])) return 0;
  let k = 1;
  for (const w of x.slice(1, -1)) { while (k < y.length - 1 && !fits(w, y[k])) k++; if (k++ >= y.length - 1) return 0; }
  return 1;
}
const paperAuthors = () => [...document.querySelectorAll('#doc .docauthors .name')].map((e) => {
  const c = e.cloneNode(true);
  for (const x of c.querySelectorAll('sup, .chip.hidden')) x.remove();
  return c.textContent.replace(/\s+/g, ' ').trim();
}).filter((n) => n && !/^anonym/i.test(n));

// [{ name, names, you, git, paper, talk, t, did }]: the reader, who committed,
// who commented, whom the paper names; each once.
function personsHere() {
  const all = [], known = PERSONS.known, me = typeof CO !== 'undefined' && CO.me ? CO.me.name : '';
  const find = (name) => {
    const said = known.same.find(([a]) => a === name);
    if (said) { const p = all.find((x) => x.names.includes(said[1])); if (p) return p; }
    const back = all.find((p) => known.same.some(([a, b]) => b === name && p.names.includes(a)));
    if (back) return back;
    if (known.own.includes(name)) { const p = all.find((x) => x.you); if (p) return p; }
    const level = (p) => Math.max(...p.names.map((n) => sameName(n, name))), full = all.find((p) => level(p) === 2);
    if (full) return full;
    const near = known.apart.includes(name) ? [] : all.filter((p) => level(p) === 1 && !p.names.some((n) => known.apart.includes(n)));
    return near.length === 1 ? near[0] : null;       // (of two that it may be, neither)
  };
  const add = (name, what, t = 0, did = '') => {
    name = (name || '').replace(/\s+/g, ' ').trim();
    if (!name) return null;
    let p = find(name);
    if (!p) { if (/@/.test(name)) return null; p = { name, names: [name], t: 0, did: '' }; all.push(p); }      // an address alone is nobody
    if (!p.names.includes(name)) p.names.push(name);
    p[what] = true;
    if (t > p.t) { p.t = t; p.did = did; }
    return p;
  };
  if (me) add(me, 'you');
  // (one address used by two whom the paper names, on a shared computer: two)
  const names = paperAuthors(), groups = PERSONS.git.flatMap((g) => {
    const of = g.names.map((n) => names.findIndex((a) => sameName(a, n) === 2)), at = [...new Set(of.filter((i) => i >= 0))];
    return at.length < 2 ? [g] : at.map((i, k) => ({ ...g, names: g.names.filter((n, j) => of[j] === i || !k && of[j] < 0), you: g.you && !!me && sameName(names[i], me) > 0 }));
  });
  for (const g of groups) {
    const mine = g.you && all.find((p) => p.you), real = g.names.filter((n) => !/@/.test(n));
    if (mine) { mine.git = true; for (const n of g.names) if (!mine.names.includes(n)) mine.names.push(n); if (g.t > mine.t) { mine.t = g.t; mine.did = g.did; } continue; }
    const p = add(real[0], 'git', g.t, g.did);
    if (p) for (const n of g.names) if (!p.names.includes(n)) p.names.push(n);
  }
  if (typeof CO !== 'undefined') for (const t of CO.threads) for (const x of [t, ...(t.replies || [])]) add(x.by, 'talk', Date.parse(x.t) / 1000 || 0, x === t ? (t.kind === 'suggest' ? 'a suggestion' : 'a comment') : 'an answer');
  for (const n of names) add(n, 'paper');
  // the reader is one of the authors: where the names do not tell which, they
  // are not counted beside them
  for (const p of all) p.counts = !p.you || p.paper || known.apart.includes(p.name) || !names.length && !!(p.git || p.talk);
  const place = (p) => { const i = names.findIndex((n) => p.names.includes(n)); return i < 0 ? names.length : i; };
  return all.sort((a, b) => place(a) - place(b));
}
const personOf = (name) => personsHere().find((p) => p.names.includes(name)) || null;
const personName = (name) => { const p = name && personOf(name); return p ? p.name : name; };
// Those the paper does not name, while it names somebody who did nothing here:
// they may be one person.
function personsAsked(all = personsHere()) {
  const free = all.filter((p) => p.paper && !p.git && !p.talk && !p.you);
  return free.length ? all.filter((p) => !p.paper && !p.names.some((n) => PERSONS.known.apart.includes(n))).map((p) => ({ p, free })) : [];
}
async function sayPerson(name, is) {
  const r = await fetch('/api/coauthors/persons', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ name, is }) }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!r || !r.ok) { toast(d.error || 'It could not be kept', 'error'); return; }
  PERSONS.known = d.known; PERSONS.git = d.people;
  showPeople();
  if (CO.redraw) CO.redraw();
}

// Settings, Co-authors: who is on the paper, and the question where two of
// them may be one
function personLines(page) {
  const all = personsHere(), asked = personsAsked(all), known = PERSONS.known;
  const line = (p) => p.name + (p.you ? ' (you)' : '');
  if (all.length) page.append(setLine('On this paper', all.filter((p) => p.counts || p.you).map(line).join(', ')));
  for (const { p, free } of asked) {
    const s = el('select'); s.dataset.person = p.name;
    s.setAttribute('aria-label', `Who ${p.name} is`);
    s.append(new Option('Choose', ''), ...free.map((f) => new Option('This is ' + f.name, f.name)), ...(p.you ? [] : [new Option('This is me', '\u0000you')]), new Option(p.you ? 'None of them' : 'Somebody else', '\u0000apart'));
    s.onchange = async () => { if (s.value) { await sayPerson(p.name, s.value === '\u0000you' ? { you: true } : s.value === '\u0000apart' ? { apart: true } : { same: s.value }); page.draw(page); } };
    const l = setLine(p.you ? 'You here' : 'The same person?', [el('span', '', p.name), s], p.you ? 'The paper does not have this name. If you are one of its authors, say so once.' : 'The paper does not name them. If they are one of its authors, or you, say so once.');
    l.classList.add('person-asked'); page.append(l);
  }
  const said = [...known.own.map((n) => [n, 'you']), ...known.same, ...known.apart.map((n) => [n, 'somebody else'])];
  for (const [n, is] of said) {
    const b = el('button', '', 'Undo'); b.setAttribute('aria-label', `Undo: ${n} is ${is}`);
    b.onclick = async () => { await sayPerson(n, null); page.draw(page); };
    const l = setLine('You said', [el('span', '', `${n} is ${is}`), b]); l.classList.add('person-said'); page.append(l);
  }
}
