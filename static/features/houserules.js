// The question before a save that would tidy the LaTeX of what was written
// (the house rules: tidyPlan and L.tidyEdits find the places), and the choice
// not to be asked, kept in the paper's .paper-editor/config.json.
'use strict';
const TIDY_SHOWN = 4;       // places shown in the question
const TIDY_WHY = {
  tie: 'the tie ~ keeps the number on the same line as the word before it',
  space: 'one space instead of several',
  sentence: 'each sentence you wrote on a line of its own',
};
const tidyChoice = () => ((DOC.config || {}).house_rules || {}).on_save || 'ask';

// The places of a plan, in order: edits close to each other are one.
function tidyPlaces(plan) {
  const out = [];
  for (const [file, edits] of Object.entries(plan.files)) {
    const text = FILES[file].text;
    let last = null;
    for (const e of edits) {
      if (last && e.from - last.edits[last.edits.length - 1].to < 60 && !text.slice(last.edits[0].from, e.from).includes('\n')) last.edits.push(e);
      else out.push(last = { file, line: text.slice(0, e.from).split('\n').length, edits: [e] });
    }
  }
  return out;
}
// One place as typed or as tidied, with a little of the text around it and
// the characters in question marked.
function tidyExcerpt(place, tidied) {
  const text = FILES[place.file].text, edits = place.edits, end = edits[edits.length - 1].to;
  let a = Math.max(text.lastIndexOf('\n', edits[0].from - 1) + 1, edits[0].from - 45);
  let b = text.indexOf('\n', end); b = Math.min(b < 0 ? text.length : b, end + 45);
  if (a > 0 && text[a - 1] !== '\n') a += Math.max(0, text.slice(a, edits[0].from).search(/\s\S/) + 1);
  if (b < text.length && text[b] !== '\n') b = Math.max(end, text.lastIndexOf(' ', b));
  const out = el('code', '');
  if (a > 0 && text[a - 1] !== '\n') out.append('… ');
  let at = a;
  for (const e of edits) {
    out.append(text.slice(at, e.from).trimStart().length === e.from - at || at > a ? text.slice(at, e.from) : text.slice(at, e.from).trimStart());
    const put = tidied ? e.with : text.slice(e.from, e.to);
    out.append(el('mark', '', put.startsWith('\n') ? '↵' : put));
    if (put.startsWith('\n')) out.append('\n');
    at = e.to;
  }
  out.append(text.slice(at, b));
  if (b < text.length && text[b] !== '\n') out.append(' …');
  return out;
}
function tidyBody(places) {
  const box = el('div', 'tidy');
  for (const p of places.slice(0, TIDY_SHOWN)) {
    const row = el('div', 'tidy-place');
    row.append(el('div', 'tidy-where', `${p.file}, line ${p.line}: ${[...new Set(p.edits.map((e) => TIDY_WHY[e.kind]))].join('; ')}`));
    for (const [label, tidied] of [['as typed', false], ['tidied', true]]) {
      const line = el('div', 'tidy-line');
      line.append(el('span', '', label), tidyExcerpt(p, tidied));
      row.append(line);
    }
    box.append(row);
  }
  const more = places.length - TIDY_SHOWN;
  if (more > 0) box.append(el('div', 'tidy-more', `and ${more} more place${more === 1 ? '' : 's'} like these`));
  return box;
}

// What to do with a plan: 'tidy', 'typed' or 'hold' (nothing is saved).
async function askTidying(plan) {
  const known = { always: 'tidy', never: 'typed' }[tidyChoice()];
  if (known) return known;
  const places = tidyPlaces(plan), n = places.length;
  const answer = ask({
    title: n === 1 ? 'Tidy the LaTeX of a place you edited?' : `Tidy the LaTeX of ${n} places you edited?`,
    body: tidyBody(places),
    option: 'Do the same from now on in this paper (to change it: Settings, Writing)',
    buttons: ['Save tidied', 'Save as typed', 'Do not save yet'],     // Esc is the last one
  });
  $('#ask-actions .primary').focus();
  const { choice, option } = await answer;
  const what = { 'Save tidied': 'tidy', 'Save as typed': 'typed' }[choice] || 'hold';
  if (option && what !== 'hold') await setTidying(what === 'tidy' ? 'always' : 'never');
  return what;
}

async function setTidying(on_save) {
  const r = await fetch('/api/house_rules', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ on_save }) }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!r || !r.ok) { toast(`The choice was not kept: ${d.error || 'no answer from the editor'}`, 'error'); return false; }
  DOC.config = { ...DOC.config, house_rules: { ...(DOC.config || {}).house_rules, on_save } };
  return true;
}
async function tidySettings() {
  const names = { ask: 'Ask each time', always: 'Always tidy', never: 'Never tidy' };
  const rules = (DOC.config || {}).house_rules || {};
  const what = [...(rules.tie_before && rules.tie_before.length ? [`a tie before ${rules.tie_before.map((c) => '\\' + c).join(' and ')}`] : []), 'one space instead of several',
    ...(rules.one_sentence_per_line ? ['each sentence on a line of its own'] : [])];
  const { choice } = await ask({
    title: 'Tidying on save',
    text: `When you save, the editor can tidy the LaTeX of what you wrote since the last save: ${what.join(', ')}. Text you did not edit stays as it is.\n\nNow, in this paper: ${names[tidyChoice()]}.`,
    // the choice now comes first: Enter keeps it
    buttons: [...new Set([names[tidyChoice()], ...Object.values(names)]), 'Cancel'],
  });
  const id = Object.keys(names).find((k) => names[k] === choice);
  if (id && await setTidying(id)) toast(`Tidying on save: ${names[id]}`, 'ok');
}
{
  ACTION_DEFS.push(['tidying', 'Tidying on save: ask, always or never', 'global', [], () => tidySettings()]);
  applyKeymap();      // (Settings, Writing has the same choice: static/dialogs.js)
}
