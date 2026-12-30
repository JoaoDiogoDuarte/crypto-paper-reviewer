# Class compatibility findings (from building tests/fixtures)

Facts established by compiling the fixtures; input for docs/styles.md and
the converter.

| Class | Finding |
| --- | --- |
| iacrj, iacrcc, iacrtrans | load hyperref at the end of the preamble: `\usepackage{cleveref}` in the preamble stops with "cleveref must be loaded after hyperref", `\AtEndPreamble{\usepackage{cleveref}}` works. Theorems declared before it have no name ("?? 1") |
| iacrj, iacrcc | `\bibliographystyle`, natbib and `\pagestyle` in the document are errors |
| iacrj, iacrcc, acmart | `\thanks` in the title stops the build |
| sn-jnl | prints the mark of a title's `\thanks` without its text; its own `\artnote` calls `\footnoteA`, which the class never defines |
| IEEEtran, conference | drops `\thanks` without `\IEEEoverridecommandlockouts` |
| sn-jnl | does not build without amsmath (`\allowdisplaybreaks`) |
| acmart | a figure still waiting for its place on the last page is lost from the PDF, with an undefined reference as the only sign; the class option `balance=false` brings it back (`crypto-games`) |
| amsthm with cleveref | theorems that share a counter (`\newtheorem{lemma}[theorem]{Lemma}`) are all called "Theorem" by `\cref` (TeX Live 2026), in the original too |
| IEEEtran, llncs | the `appendix` package does not load |
| svjour3 | incompatible with `cleveref` (infinite loop on `\cl@chapter`, "TeX capacity exceeded") |
| llncs | `\spnewtheorem` environments need `\crefname{env}{…}{…}` for `\cref` |
| tricky | pdflatex has no glyph for `𝔼` (U+1D53C): use `\mathbb{E}` |
| iacrtrans | does not load `booktabs` (unlike acmart): tables with `\toprule` need `\usepackage{booktabs}` |

What the converter does about each is in [styles.md](styles.md).
