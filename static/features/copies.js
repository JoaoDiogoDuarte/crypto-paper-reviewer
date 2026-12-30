// A converted copy (converted/<venue>/x.tex) looks like the paper and is not:
// what is typed in it stays in it.  Said when a copy is opened, and when the
// paper is opened while a copy has words the paper lacks (features/copies.py).
'use strict';

const COPIES = { path: null };
const quotedWords = (list) => {
  const w = list[0], t = w.words.length > 70 ? w.words.slice(0, 68).trimEnd() + '\u2026' : w.words;
  return `${w.out ? 'taken out: ' : ''}\u201c${t}\u201d${list.length > 1 ? `, and ${list.length - 1} more place${list.length > 2 ? 's' : ''}` : ''}`;
};
async function openCopy(main) {
  if (!await leaveEdits()) return;
  const r = await fetch('/api/open', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify({ main }) });
  if (!r.ok) { banner('Could not open it: ' + (await r.json()).error); return; }
  forgetDocument();
  await load(false);
  AUXVER = DOC.auxver;
}
async function sayCopy() {
  const path = DOC && !DOC.noPaper ? DOC.path : null;
  if (!path || path === COPIES.path) return;
  COPIES.path = path;
  unstrip('copy'); unstrip('copy-edits');
  $('#where').classList.remove('copy');
  const d = await fetch('/api/copies').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!d || !DOC || DOC.path !== path) return;
  if (d.copy) {
    const c = d.copy, what = [c.anonymous && 'anonymous', c.venue].filter(Boolean).join(' ');
    $('#where').classList.add('copy');
    strip('copy', [`This is ${/^[aeiou]/i.test(what) && what[0] !== 'U' ? 'an' : 'a'} ${what ? what + ' ' : ''}copy, `, fileWord(path), ', made from ', fileWord(c.of), '. What you type here stays in the copy',
      c.shared ? `; only its ${c.shared === 1 ? 'section file is' : `${c.shared} section files are`} shared with the paper.` : ': the paper does not get it.'],
    c.open ? [['Open the paper', () => openCopy(c.open), `Go to ${c.of}`]] : [], { rank: 2 });
    return;
  }
  // (once for the same words)
  const key = 'copyEdits:' + path, all = JSON.stringify(d.edited.map((x) => [x.file, x.words, x.count]));
  let said = '';
  try { said = localStorage.getItem(key) || ''; } catch (e) { /* said again then */ }
  if (!d.edited.length || said === all) return;
  const x = d.edited[0], more = d.edited.length - 1, list = Array.from({ length: x.count }, (_, i) => x.words[i]);
  strip('copy-edits', ['The copy ', fileWord(x.file), ` has edits that this paper does not have: ${quotedWords(list)}.`, more ? ` So ${more === 1 ? 'has 1 other copy' : `have ${more} other copies`}.` : ''],
    [['Show them', () => showCopyEdits(d.edited), 'What was written in the copy, to put it here too']], { rank: 2 });
  try { localStorage.setItem(key, all); } catch (e) { /* said again then */ }
}
async function showCopyEdits(copies) {
  const text = copies.map((x) => `${x.file}\n` + x.words.map((w) => `\u2022 ${w.out ? 'taken out: ' : ''}${w.words}`).join('\n') + (x.count > x.words.length ? `\nand ${x.count - x.words.length} more` : '')).join('\n\n');
  const go = copies[0].open ? `Open ${name1(copies[0].file)}` : null;
  const { choice } = await ask({ title: 'Only in the copy', text, buttons: [...(go ? [go] : []), 'Close'] });
  if (go && choice === go) openCopy(copies[0].open);
}
const name1 = (n) => n.split('/').pop();
document.addEventListener('paper-drawn', sayCopy);

// The question before a conversion writes over an earlier copy
const replacesCopy = (edited) => (edited && edited.length
  ? `Somebody wrote in it since it was made, and the paper does not have that: ${quotedWords(edited)}. Replacing it takes these words out; History keeps them.`
  : 'A file of this name is there already, perhaps from an earlier conversion.');
