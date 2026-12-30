// The right side of the page, shared by the features.  It holds one thing at a
// time: the chat, the review (comments, checks, build), or what an entry of the
// § menu opened.
//
//   addPanel({ id, title, icon, group, menu, keys, tools, open(el), close() })
//
// `el` is the feature's own element, kept while the page lives: open() is
// called each time it is shown, to draw or refresh it.  group: 'review' puts it
// behind the word Review of the header, as one of its tabs; 'chat' behind Chat;
// without a group it is an entry of the § menu (menu: its words there, when the
// title alone does not say enough).  It gets an action `panel-<id>`, which Keys
// and Alt+X show (keys: its default keys, may be empty).  icon: the inside of an
// SVG of 16 by 16, drawn in lines.  setPanelBadge(id, n) puts a count on its tab,
// and the counts of a group on the word in the header.  tools: an element with a
// few buttons that stand in the head, before the ×.  run: what its entry of the menu
// does instead of only opening it.
'use strict';
const PANELS = { all: new Map(), shown: null, last: {}, badge: {} };
{
  const box = el('aside', '');
  box.id = 'panel'; box.hidden = true; box.tabIndex = -1; box.setAttribute('role', 'region'); box.setAttribute('aria-label', 'Right side');
  const head = el('div', 'panel-head'), title = el('b', 'panel-title'), tabs = el('div', 'panel-tabs');
  tabs.setAttribute('role', 'tablist');
  const x = el('button', 'xclose'); x.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-close"/></svg>';
  x.title = 'Close (Esc)'; x.setAttribute('aria-label', 'Close the right side'); x.onclick = () => closePanel();
  head.append(title, tabs, x);
  box.append(head);
  document.body.append(box);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); closePanel(); }
  });
}
const lineIcon = (icon) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${icon || '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M10 3v10"/>'}</g></svg>`;
// An entry of the § menu, in the group of the features.
function menuEntry(id, text, icon, run) {
  const b = el('button', '', text);
  b.id = id;
  b.onclick = run;
  $('#featuremenu').append(b);
  return b;
}
const panelGroup = (id) => (PANELS.all.get(id) || {}).group || '';
const TAB_ORDER = ['review', 'coauthors', 'checks', 'repair'];
const panelsOf = (group) => [...PANELS.all.values()].filter((p) => p.group === group && !p.tab.hidden).sort((a, b) => TAB_ORDER.indexOf(a.id) - TAB_ORDER.indexOf(b.id));
function addPanel(p) {
  p.tab = el('button', 'panel-tab');
  p.tab.append(el('span', 'panel-name', p.title), ' ', el('span', 'panel-count'));
  p.tab.setAttribute('role', 'tab');
  p.tab.onclick = () => openPanel(p.id);
  p.el = el('div', 'panel-body'); p.el.id = 'panel-' + p.id; p.el.hidden = true; p.el.setAttribute('role', 'tabpanel'); p.el.setAttribute('aria-label', p.title);
  $('#panel').append(p.el);
  PANELS.all.set(p.id, p);
  ACTION_DEFS.push(['panel-' + p.id, (p.menu || p.title) + ': open or close it at the right', 'global', p.keys || [], () => { togglePanel(p.id); enterPanel(p.id); }]);
  applyKeymap();
  if (!p.group) {
    const b = menuEntry('panelbtn-' + p.id, p.menu || p.title, p.icon, (e) => { closePopovers(); if (p.run) { p.run(); return; } openPanel(p.id); if (!e.detail) enterPanel(p.id); });
    if (p.keys && p.keys[0]) b.append(el('kbd', '', prettyChord(p.keys[0])));
    if (p.id === 'submit') $('#submitslot').replaceWith(b);
  }
}
// what stands at the top: the name, or the tabs of the group
function drawPanelHead() {
  const p = PANELS.all.get(PANELS.shown);
  if (!p) return;
  const mates = p.group ? panelsOf(p.group) : [p];
  $('#panel .panel-title').textContent = mates.length > 1 ? '' : p.title;
  $('#panel .panel-title').hidden = mates.length > 1;
  $('#panel .panel-tabs').hidden = mates.length < 2;
  $('#panel .panel-tabs').replaceChildren(...mates.map((q) => q.tab));
  for (const t of $('#panel').querySelectorAll('.panel-head > .panel-tools')) t.remove();
  if (p.tools) { p.tools.classList.add('panel-tools'); $('#panel .panel-head > .xclose').before(p.tools); }
  for (const q of mates) q.tab.setAttribute('aria-selected', String(q === p));
}
function openPanel(id) {
  const p = PANELS.all.get(id);
  if (!p) return;
  for (const q of PANELS.all.values()) {
    if (q !== p && !q.el.hidden) { q.at = q.el.scrollTop; if (q.close) q.close(); }
    q.el.hidden = q !== p;
  }
  PANELS.shown = id;
  if (p.group) PANELS.last[p.group] = id;
  drawPanelHead();
  $('#panel').hidden = false;
  document.body.classList.add('panel');
  fitFrame();
  if (p.open) p.open(p.el);
  if (p.at) { p.el.scrollTop = p.at; p.at = 0; }      // as it was left
}
function closePanel() {
  const p = PANELS.all.get(PANELS.shown), used = $('#panel').contains(document.activeElement);
  PANELS.shown = null;
  $('#panel').hidden = true;
  document.body.classList.remove('panel');
  if (p) { p.at = p.el.scrollTop; p.el.hidden = true; if (p.close) p.close(); }
  fitFrame();
  if (used) caretBack();
}
// opened from the keyboard: the focus goes into it (static/features/focus.js)
function enterPanel(id, from = document.activeElement, tries = 12) {
  if (PANELS.shown !== id || document.activeElement !== from || $('#panel').contains(from)) return;
  // one that is still being drawn: a moment, and it may take the focus itself
  if (tries && ![...PANELS.all.get(id).el.querySelectorAll(FOCUSABLE)].some(shown)) { setTimeout(() => enterPanel(id, from, tries - 1), 50); return; }
  goPart('panel');
}
const togglePanel = (id) => (PANELS.shown === id ? closePanel() : openPanel(id));
// a word of the header: its group, as it was left, else the first with something to see
function toggleGroup(group) {
  if (PANELS.shown && panelGroup(PANELS.shown) === group) { closePanel(); return; }
  const all = panelsOf(group);
  if (!all.length) return;
  const last = all.find((p) => p.id === PANELS.last[group]);
  openPanel(((last && (PANELS.badge[last.id] || !all.some((p) => PANELS.badge[p.id])) ? last : all.find((p) => PANELS.badge[p.id])) || all[0]).id);
}
// (All, the first tab of Review, counts what the others have)
const groupCount = (group) => (group === 'review' && PANELS.all.has('review') && !PANELS.all.get('review').tab.hidden) ? PANELS.badge.review || 0 : panelsOf(group).reduce((n, p) => n + (PANELS.badge[p.id] === '!' ? 1 : +PANELS.badge[p.id] || 0), 0);
function setPanelBadge(id, n) {
  const p = PANELS.all.get(id);
  if (!p) return;
  PANELS.badge[id] = n || 0;
  p.tab.querySelector('.panel-count').textContent = n ? String(n) : '';
  p.tab.title = p.title + (n ? ` (${n})` : '');
  document.dispatchEvent(new CustomEvent('panel-badge', { detail: { id, n } }));
}
