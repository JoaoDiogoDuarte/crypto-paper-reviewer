#!/usr/bin/env python3
"""What runs out of its column is named by its figure, table or formula (features/widths.py)."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from features import widths  # noqa: E402

TEX = r'''\documentclass[conference]{IEEEtran}
\begin{figure}
\includegraphics{a}
\caption[short]{A wide \emph{picture}\label{fig:a}}
\end{figure}
Some words, long.
\begin{table*}
\begin{tabular}{l}x\end{tabular}
\end{table*}
\begin{align*}
a &= b
\end{align*}
'''


def box(line, pt, to=None, kind='overfull', what='wide'):
    return {'kind': kind, 'box': 'hbox', 'amount': f'{pt}pt too {what}', 'file': 'x.tex', 'from': line, 'to': to or line}


class WidthsTest(unittest.TestCase):
    def test_each_place_once_by_its_name(self):
        got = widths.runs([box(3, 80.4), box(4, 20), box(6, 30), box(8, 13), box(10, 40, 12), box(6, 11.9), box(6, 99, what='high')], lambda f: TEX)
        self.assertEqual([(x['what'], x['line'], x['pt'], x['float']) for x in got],
                         [('Figure “A wide picture”', 3, 80, True), ('', 6, 30, False), ('Table', 8, 13, False), ('A formula', 10, 40, False)])
        self.assertEqual(widths.said(got[0], True), 'Figure “A wide picture” (x.tex, line 3) is 80pt too wide: figure* instead of figure gives it both columns')
        self.assertEqual(widths.said(got[1], True), 'Text (x.tex, line 6) is 30pt too wide')
        self.assertEqual(widths.runs([box(900, 50)], lambda f: '')[0]['what'], '')

    def test_two_columns(self):
        for tex, two in ((TEX, True), (r'\documentclass[onecolumn]{IEEEtran}', False), (r'\documentclass{llncs}', False),
                         ('% \\documentclass[twocolumn]{article}\n\\documentclass[10pt,twocolumn]{article}', True), (r'\documentclass[sigconf, anonymous]{acmart}', True), ('', False)):
            self.assertEqual(widths.two_columns(tex), two, tex)


if __name__ == '__main__':
    unittest.main()
