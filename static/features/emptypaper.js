// A paper with nothing between \begin{document} and \end{document}, or only its
// title, its abstract and its bibliography: a line that says where to begin.  A click on it, Enter, or just typing starts the first
// paragraph.  Nothing changes in the file before that.
'use strict';
{
  const line = el('button', '', 'Start writing here');
  line.id = 'startline';
  line.title = 'Start the first paragraph. Alt+X finds a heading, a list or a formula by its name';
  // what stands around the text and is not the text
  const AROUND = /^(?:\s|%[^\n]*(?:\n|$)|\\(?:maketitle|tableofcontents|newpage|clearpage)(?![a-zA-Z])|\\begin\{(abstract|keywords?|IEEEkeywords)\}[^]*?\\end\{\1\}|\\(?:keywords|pagestyle|thispagestyle|pagenumbering)\{[^{}]*\})*$/;
  const AFTER = /^(?:\s|%[^\n]*(?:\n|$)|\\(?:bibliographystyle|bibliography|nocite)\{[^{}]*\}|\\printbibliography(?![a-zA-Z])(?:\[[^\]]*\])?)*$/;
  const blank = () => DOC && FILES[DOC.main] && !SRC.on && !DIFF.on && !document.body.classList.contains('referee')
    && !ORDER.some((s) => !s.removed && s.kind !== 'gap' && s.kind !== 'hidden' && !AROUND.test(s.src) && !AFTER.test(s.src));
  // the last thing before the bibliography or \end{document}: the text goes after it
  function before() {
    const segs = FILES[DOC.main].segs, end = segs.findIndex((s) => s.kind === 'hidden' && /^\s*\\end\{document\}/.test(s.src));
    for (let i = end - 1; i >= 0; i--) if (segs[i].kind !== 'gap' && !segs[i].removed && !AFTER.test(segs[i].src)) return segs[i];
    return null;
  }
  function start() {
    const seg = before();
    if (!seg) { toggleSource(true); return; }      // an unusual file: its LaTeX says more
    structural(() => { insertAfter(seg, PLACEHOLDER); return PLACEHOLDER; });
  }
  line.onclick = start;
  document.addEventListener('paper-drawn', () => {
    if (!blank()) { line.remove(); return; }
    const seg = before(), node = seg && seg.el && seg.el.isConnected && seg.el;
    if (node) node.after(line); else $('#doc').append(line);
  });
  addEventListener('keydown', (e) => {
    if (!line.isConnected || e.defaultPrevented || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.altKey || e.metaKey) return;
    if (document.activeElement !== document.body && document.activeElement !== line && document.activeElement !== $('#doc')) return;
    if (topDialog() || document.querySelector('.popover:not([hidden])')) return;
    start();      // the placeholder is selected, so the letter takes its place
  });
}
