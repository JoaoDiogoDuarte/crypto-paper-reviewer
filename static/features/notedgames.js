// Which commands of a paper are the content of its games, and not notes of the
// authors.  \gproc draws a \procedure, \gcom prints a remark beside a line: both
// may have colour or brackets, as a note has, and belong to the game.
// (features/anonymous.py says the same for Submission: game_content)
//
//   NOTED_GAMES.content(texts, people) -> (name, body) => true if it is content:
//     it builds a game, or it is used in games only and is signed by nobody
'use strict';
const NOTED_GAMES = (() => {
  const BUILDS = /\\(?:procedure|pseudocode|gameprocedure|createprocedurecommand|createpseudocodecommand|pccomment|pclinecomment|pcln|State|Statex|Procedure|Function)[A-Za-z]*(?![A-Za-z@])|\\begin\s*\{(?:algorithmic|algorithm|gameenv|pc[hv]stack|pcimage|pseudocode|games?|experiment)\*?\}/;
  const ENV = /\\begin\s*\{(algorithmic|algorithm|gameenv|pc[hv]stack|pcimage|pseudocode|games?|experiment)(\*?)\}/g;
  const DEFINED = /\\(?:(?:re)?newcommandx?|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand)\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))\s*(?:\[[^\]]*\]\s*){0,2}(?=\{)|\\[gex]?def\s*\\([A-Za-z@]+)[^{}\n]*(?=\{)/g;
  // an option of a box, the space after a line: brackets that are not printed
  const SIZES = /\\(?:framebox|makebox|parbox|raisebox|rule|\\)\s*(?:\[[^\]]*\]\s*)+/g;
  const TODO = /\b(?:to-?do|fix ?me|xxx|note to self)\b/i;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // The names in \author, and their initials: ada, lovelace, al
  function signs(texts, people) {
    const out = new Set(), add = (t) => {
      const ws = t.replace(/\\[A-Za-z@]+|[{}~]/g, ' ').match(/\p{Lu}[\p{L}'-]*/gu) || [];
      ws.forEach((w, i) => { if (w.length > 1) out.add(w.toLowerCase()); for (let k = 2; k < 5 && i + k <= ws.length; k++) out.add(ws.slice(i, i + k).map((x) => x[0]).join('').toLowerCase()); });
    };
    for (const p of people) add(p || '');
    for (const t of texts) for (const m of t.matchAll(/\\(?:author|name|givenname|surname|authorrunning)[a-z]*\s*(?:\[[^\]]*\]\s*)*(?=\{)/g)) { const e = L.groupEnd(t, m.index + m[0].length); if (e > 0) add(t.slice(m.index + m[0].length, e)); }
    return out;
  }
  // the end of a command with its arguments
  function argsEnd(t, i) {
    for (;;) {
      const s = /^\s*(?=[[{])/.exec(t.slice(i, i + 200));
      if (!s) return i;
      const e = L.groupEnd(t, i + s[0].length);
      if (e < 0) return i;
      i = e;
    }
  }
  function content(raw, people = []) {
    const texts = raw.map((t) => PTEXT.mask(t || '')), defs = [];
    texts.forEach((t, k) => { for (const m of t.matchAll(DEFINED)) {
      let a = m.index + m[0].length, e = L.groupEnd(t, a);
      if (/DocumentCommand/.test(m[0]) && e > 0) { a = e + /^\s*/.exec(t.slice(e))[0].length; e = t[a] === '{' ? L.groupEnd(t, a) : -1; }
      if (e > 0) defs.push({ k, name: m[1] || m[2] || m[3], from: m.index, to: e, body: t.slice(a + 1, e - 1) });
    } });
    // a command that uses one that builds a game builds one too
    const builds = new Set();
    for (let more = true; more;) {
      more = false;
      for (const d of defs) if (!builds.has(d.name) && (BUILDS.test(d.body) || [...d.body.matchAll(/\\([A-Za-z@]+)/g)].some((m) => m[1] !== d.name && builds.has(m[1])))) { builds.add(d.name); more = true; }
    }
    const games = texts.map((t) => {
      const out = [];
      for (const m of t.matchAll(ENV)) { const z = t.indexOf(`\\end{${m[1]}${m[2]}}`, m.index); out.push([m.index, z < 0 ? m.index : z]); }
      const re = new RegExp('\\\\(?:(?:procedure|pseudocode|gameprocedure)[A-Za-z]*' + [...builds].map((n) => '|' + esc(n)).join('') + ')(?![A-Za-z@])\\*?', 'g');
      for (const m of t.matchAll(re)) out.push([m.index, argsEnd(t, m.index + m[0].length)]);
      return out;
    });
    const onlyThere = (name) => {
      let n = 0;
      for (let k = 0; k < texts.length; k++) for (const m of texts[k].matchAll(new RegExp('\\\\' + esc(name) + '(?![A-Za-z@])', 'g'))) {
        if (defs.some((d) => d.k === k && m.index >= d.from && m.index < d.to)) continue;
        if (!games[k].some(([a, b]) => m.index > a && m.index < b)) return false;
        n++;
      }
      return n > 0;
    };
    let names = null;
    const signed = (name, body) => {
      const left = body.replace(/\\(?:textcolor|color|colorbox|definecolor)\s*(\[[^\]]*\])?\s*\{[^}]*\}/g, ' ').replace(/\\[A-Za-z@]+\*?/g, ' ');
      if (TODO.test(left)) return true;
      names = names || signs(texts, people);
      return [...left.matchAll(/([\p{L}]+)[^\p{L}#]*[:.\]]/gu)].some((m) => names.has(m[1].toLowerCase()));
    };
    return (name, body) => builds.has(name) || (onlyThere(name) && !signed(name, body));
  }
  return { content, SIZES };
})();
