# Classes that come with the editor

LaTeX looks here after the paper's own files. Each file is unmodified, under
the licence its own header states.

| Files | What | Licence | From |
| --- | --- | --- | --- |
| `iacrj.cls` 0.9.4, `metacapture.sty` | IACR journals (CiC, ToSC, TCHES) | LPPL 1.3c or later | <https://github.com/IACR/latex>, <https://ctan.org/pkg/iacrj>: the complete works with their documentation |
| `iacrcc.cls` 0.57 | CiC, the older class | CC0 | <https://github.com/IACR/latex> |
| `iacrtrans.cls` 0.94 | ToSC and TCHES, the older class | CC0 | <https://github.com/Cryptosaurus/iacrtrans> |
| `lipics-v2021.cls` and its three pictures | LIPIcs | LPPL 1.3 or later | <https://github.com/dagstuhl-publishing/styles> |
| `sn-jnl.cls` | Springer Nature journals | LPPL 1.3c or later | Springer Nature's LaTeX author support |
| `sn-*.bst` | its reference styles | LPPL | the same |
| `spmpsci.bst` | Springer, mathematics | LPPL | Springer's svjour3 package |

`usenix.sty` is not here: it states no licence. Get it from the
[USENIX Security template](https://www.usenix.org/sites/default/files/conference-files/usenixsecurity2026_latex_templates.zip)
and put it in the folder of the paper, or in `~/texmf/tex/latex/usenix/` for
every paper.

The same holds for `svjour3.cls` and `svglov3.clo` (older Springer journals) and
for `sn-chicago.bst`: they come with Springer's LaTeX packages for authors. Put
them beside the paper to build one that uses them.
