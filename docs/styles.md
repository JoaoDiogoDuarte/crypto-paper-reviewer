# How the venue classes differ

What a converter between these classes has to handle. **V** = verified by
building `tests/fixtures/` (the fixture compiles with it, or fails exactly
as stated); **D** = from the class's documentation, not yet exercised by a
fixture. Facts change between class versions: re-run `tests/fixtures.py`
after updating a class in `tests/classes/`.

## Front matter

| Class (venues) | Authors and affiliations | Abstract | Keywords | Anonymous version |
| --- | --- | --- | --- | --- |
| IEEEtran conference (S&P, CSF, EuroS&P) | `\author{\IEEEauthorblockN{Name}\IEEEauthorblockA{Affiliation}}` (V) | `abstract` env after `\maketitle` (V) | `\begin{IEEEkeywords}…\end{IEEEkeywords}` (D) | no option: replace the author block by hand (V, conventionally "Anonymous submission") |
| llncs (Eurocrypt, Crypto, Asiacrypt, TCC, PKC) | `\author{A\inst{1}\orcidID{…} \and B\inst{2}}`, `\institute{X \email{…} \and Y}`, `\authorrunning`, `\titlerunning` (V) | `abstract` env after `\maketitle` (V) | `\keywords{a \and b}` inside the abstract (V) | no option: replace authors and institutes (D) |
| acmart sigconf (CCS) | `\author{…}\affiliation{\institution{…}\city{…}\country{…}}\email{…}` per author (V) | `abstract` env **before** `\maketitle` (V) | `\keywords{a, b}` before `\maketitle` (V) | class option `anonymous` hides authors; `review` adds line numbers (V) |
| iacrj (CiC, ToSC, TCHES) | `\addauthor[inst={1,2}, email=…, orcid=…]{Name}`, `\addaffiliation[department=…, city=…, country=…, ror=…]{Name}`; `\author` and `\thanks` are errors (V) | `abstract` env, printed; `textabstract` for the final version, a plain copy for the web page (V) | `\keywords{a, b}` (V) | class option `version=submission`, with line numbers (V) |
| sn-jnl (Springer Nature journals) | `\author*[1,2]{\fnm{…} \sur{…}}\email{…}` (the star: corresponding), `\affil[1]{\orgdiv{…}, \orgname{…}, \orgaddress{\city{…}, \country{…}}}` (V) | the command `\abstract{…}` before `\maketitle` (V) | `\keywords{a, b}` before `\maketitle`; a list whose first two letters are equal ("AAD") is garbled without a `\relax` before it (V) | no option: the authors are left out (V) |
| article with `usenix.sty` (USENIX Security) | `\author{{\rm Name}\\ Affiliation \and …}` (V) | `abstract` env after `\maketitle` (V) | none | no option: "Anonymous submission", the author block stays (V) |
| iacrcc (CiC, older) | `\addauthor[inst={1,2}, email=…, orcid=…]{Name}`, `\addaffiliation[country=…, ror=…]{Name}` (V) | `abstract` env, printed; `textabstract` is only written to a file (V) | `\keywords{a, b}` (V) | class option `version=submission` (V) |
| iacrtrans (ToSC, TCHES, older) | `\author{A\inst{1} \and B}`, `\institute{…}` (V) | `abstract` env after `\keywords` (V) | `\keywords{a \and b}` (V) | class option `submission` (V: builds; D: hides authors) |
| svjour3 (JoC) | `\author{A \and B}`, `\institute{A \at X \\ \email{…} \and B \at Y}` (V) | `abstract` env with `\keywords{a \and b}` inside (V) | inside the abstract (V) | no option (D) |
| lipics-v2021 (ITP) | `\author{Name}{Affiliation}{email}{ORCID}{funding}` (V), plus `\authorrunning`, `\Copyright`, `\ccsdesc` (V) | `abstract` env (V) | `\keywords{a, b}` (V) | class option `anonymous` (D) |
| article | `\author{…}`, free form (V) | `abstract` env (V) | none standard | by hand |

Metadata that only some classes take, and that conversion must ask for when
the target needs it: ORCID (llncs, iacrcc, LIPIcs), ROR id and country
(iacrcc), email per author (iacrcc, acmart, LIPIcs), city and country
(acmart), licence (iacrcc `\license{CC-by}`, LIPIcs `\Copyright`), ACM CCS
concepts (acmart, LIPIcs `\ccsdesc`), running title and authors (llncs,
iacrcc `running=`, LIPIcs), event data (LIPIcs `\EventEditors` …), journal
name (svjour3 `\journalname`).

## Body

| Class | Theorem environments | `\cref` | Bibliography | Tables | Appendices | Columns |
| --- | --- | --- | --- | --- | --- | --- |
| IEEEtran | none predefined: needs amsthm and `\newtheorem` (V) | works, cleveref after hyperref (V) | BibTeX, `IEEEtran.bst` (V) | caption above (convention), `TABLE I` numbering (V) | `\appendices`, numbered A, B … (V) | two; `figure*` spans both (V) |
| llncs | predefined (theorem, lemma, corollary, proposition, definition, example, remark, note, claim, …); `\spnewtheorem` for more (V) | works; each `\spnewtheorem` type needs `\crefname` (V) | BibTeX `splncs04.bst` (V), or biblatex with biber (V) | caption above (D) | `\appendix` (D) | one |
| acmart | amsthm loaded; theorem, lemma, … predefined (D) | works (V) | natbib, `\citet`/`\citep`, `ACM-Reference-Format.bst` (V) | caption above (V) | `\appendix` (D) | two in sigconf (V) |
| iacrj | predefined, each with its own counter; `claim` has no number (V) | after hyperref, which the class loads at the end of the preamble: `\AtEndPreamble{\usepackage{cleveref}}` (V) | BibTeX, `alphaurl` set by the class, `\bibliographystyle` and natbib are errors (V) | booktabs not loaded (V) | `\appendix` (V) | one |
| sn-jnl | none, amsthm loaded; styles `thmstyleone`, `…two`, `…three` (V) | works (V) | natbib and the style from the class option (`sn-mathphys-num`) (V) | caption above (V) | `appendices` environment or `\appendix` (V) | one, two with `iicol` (D) |
| usenix.sty | none: needs amsthm (V) | works (V) | BibTeX `plainurl.bst`; loads `cite`, so no natbib (V) | caption above (D) | `\appendix`; "Ethical Considerations" and "Open Science" before the references (V) | two (V) |
| iacrcc | as iacrj (V) | as iacrj (V) | BibTeX, style set by the class; natbib is an error (V) | (D) | `\appendix` (D) | one |
| iacrtrans | predefined (V: `theorem`) | as iacrj (V) | BibTeX, any style (V: `alpha`) | **booktabs not loaded**: `\toprule` needs `\usepackage{booktabs}` (V) | `\appendix` (D) | one |
| svjour3 | predefined (theorem, lemma, …) (V) | **incompatible**: infinite loop on `\cl@chapter` (V) | BibTeX `spmpsci.bst` (V) | (D) | `\appendix` (D) | one |
| lipics-v2021 | predefined (theorem, lemma, …) (V) | via the class option `cleveref` (V) | BibTeX `plainurl.bst` (V) | (D) | `\appendix` (D) | one |

Acknowledgements: acmart `\begin{acks}` (hidden by `anonymous`) (D);
svjour3 `\begin{acknowledgements}` (D); LIPIcs `\acknowledgements{…}` (D);
others a `\section*{Acknowledgments}` by hand. An anonymous version must
drop them in every class.

## Consequences for conversion

1. Into iacrj, iacrcc or iacrtrans: cleveref, its `\crefname`s and the
   paper's own theorems move, in their order, into `\AtEndPreamble`, after
   the hyperref of the class. The class's own theorems that cleveref has no
   name for (`conjecture`, `problem`, …) get a `\crefname`.
2. A theorem-like environment that the body uses and neither the paper nor
   the target defines gets a `\newtheorem` (in every target, with amsthm for
   IEEEtran, USENIX and article). A `claim` that the paper numbers stays
   numbered where the class has one without a number.
3. Into llncs: drop `\newtheorem` for environments llncs predefines (a
   redefinition is an error); use `\spnewtheorem` (and `\crefname`) for
   the rest.
4. Into acmart: `\cite` works (natbib); keep `\citet`/`\citep` out of
   classes without natbib, or load natbib there.
5. Bibliography: `\bibliographystyle` follows the target (IEEEtran,
   splncs04, ACM-Reference-Format, plainurl, spmpsci); biblatex papers keep
   biblatex unless the target forbids it (acmart supports both).
6. `\appendices` (IEEEtran) ↔ `\appendix` (others).
7. Front matter from the metadata, never by rewriting the old commands.
8. Anonymous: the class's own mechanism where there is one (acmart
   `anonymous`, iacrtrans `submission`, iacrcc `version=submission`, LIPIcs
   `anonymous`), otherwise an "Anonymous submission" author block; and
   acknowledgements and funding removed in every class.

9. The margins are the venue's: `geometry`, `fullpage`, `savetrees` and the
   like are dropped (not for article), and text fonts for acmart and USENIX.
10. Options of a package that the target loads itself (`xcolor`, `microtype`,
   …) move to `\PassOptionsToPackage` before the class, or LaTeX stops with
   an option clash.
11. natbib stays for article (with `plainnat`), and sn-jnl and acmart load
   their own. In the others `\citet`, `\citep` and the like become `\cite`:
   iacrj, iacrcc and USENIX do not take natbib, and with the styles of the
   rest `\citet` prints "(author?) [1]".
12. An abstract in a file of its own goes into the front matter. A `\thanks`
   in the title becomes `\genericfootnote` (iacrj, iacrcc), `\titlenote`
   (acmart) or `\artnote` (sn-jnl), and back.

The USENIX rows were verified with `usenix.sty` of the 2026 template, which
states no licence and is therefore not in the repository: put a copy in
`tests/classes/` to build with it. The same holds for `svjour3.cls` and
`svglov3.clo`. svjour3 is read but not written.
