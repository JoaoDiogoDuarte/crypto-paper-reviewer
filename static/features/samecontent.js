// The answer to a conversion between venues: that the content is the same, or
// the places where it would differ, in which case nothing was written
// (contentcheck.py).  app.js calls both; the text comes from the paper.
'use strict';
function contentSame(box, res) {
  const c = res.same || {};
  if (!c.pieces) return;
  const count = (n, one) => (n ? `${n} ${one}${n > 1 ? 's' : ''}` : '');
  const parts = [count(c.definitions, 'macro'), count(c.labels, 'label'), count(c.references, 'reference'), count(c.citations, 'citation')].filter(Boolean);
  const last = parts.pop();
  box.append(el('p', 'ok same', 'The same content as the paper. Compared: the text, title, authors and abstract' + (last ? `; ${parts.length ? parts.join(', ') + ' and ' : ''}${last}` : '') + '.'));
}
function conversionRefused(box, res) {
  box.textContent = '';
  box.append(el('p', 'missing', res.error));
  if (!res.places) return;
  const list = el('ul', 'differs');
  for (const p of res.places.slice(0, 20)) {
    const li = el('li');
    li.append(el('b', '', p.what[0].toUpperCase() + p.what.slice(1) + (p.line ? `, line ${p.line}` : '')));
    if (p.old.trim()) li.append(el('span', 'was', 'Paper: '), el('code', '', p.old.trim()));
    if (p.new.trim()) li.append(el('span', 'was', 'New file: '), el('code', '', p.new.trim()));
    list.append(li);
  }
  box.append(list);
  if (res.places.length > 20) box.append(el('p', 'small', `and ${res.places.length - 20} more places.`));
  box.append(el('p', 'small', 'Your paper is unchanged. If it is about the title, the authors, the abstract or the keywords, correct them in the details above and convert again.'));
  box.lastChild.scrollIntoView({ block: 'nearest' });
}
