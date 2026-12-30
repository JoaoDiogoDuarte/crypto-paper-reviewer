// A line under the choice of a venue, in "Paper details, convert…" and in
// "New paper": what is left to the author, and where to get a class that is
// not installed.  app.js calls venueNote(after, venue, isNew).
'use strict';
async function venueNote(after, venue, isNew) {
  let p = after.parentNode.querySelector(':scope > .venuenote');
  if (!p) { p = el('p', 'venuenote'); p.setAttribute('role', 'status'); after.after(p); }
  p.dataset.venue = venue;
  const r = await fetch('/api/venue-note?venue=' + encodeURIComponent(venue) + (isNew ? '&new=1' : '')).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!r || p.dataset.venue !== venue) return;      // another venue was chosen meanwhile
  p.textContent = '';
  p.classList.toggle('absent', !r.installed);
  // the address in the text becomes a link
  for (const part of [r.install, r.note].filter(Boolean).join(' ').split(/(https:\/\/[^\s)]+)/)) {
    if (!part.startsWith('https://')) { p.append(part); continue; }
    const a = el('a', '', part.split('/').pop());
    a.href = part; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = part;
    p.append(a);
  }
  p.hidden = !p.textContent;
}
$('#new-venue').addEventListener('change', (e) => venueNote(e.target.closest('.new-row'), e.target.value, true));
