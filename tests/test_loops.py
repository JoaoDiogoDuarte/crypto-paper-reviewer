"""A command that calls itself for ever: found, named, and LaTeX stopped soon."""
import os
import shutil
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server                                    # noqa: E402
from features import loops                       # noqa: E402

PAPER = r'''\documentclass{article}
\newcommand{\turnip}{\beet}
\newcommand{\beet}{\turnip}
\newcommand{\fine}[1]{\textbf{#1}}
\newcommand{\asks}{\ifmmode x\else\asks\fi}
\begin{document}
Words \fine{here}.

A formula $a+\turnip$ with one.
\end{document}
'''


class LoopsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pe-loops-')
        self.was = server.PAPER, server.MAIN, server.ROOT, server.STATE, server.CACHE, loops.KNOWN, loops.PIECE, loops.UNKNOWN
        server.PAPER, server.MAIN, server.ROOT = self.tmp, 'main.tex', self.tmp
        server.STATE = os.path.join(self.tmp, '.paper-editor')
        server.CACHE = os.path.join(server.STATE, 'cache')
        loops.KNOWN = loops.PIECE = loops.UNKNOWN = 3
        self.put(PAPER)

    def tearDown(self):
        server.PAPER, server.MAIN, server.ROOT, server.STATE, server.CACHE, loops.KNOWN, loops.PIECE, loops.UNKNOWN = self.was
        shutil.rmtree(self.tmp)

    def put(self, text, name='main.tex'):
        with open(os.path.join(self.tmp, name), 'w') as f:
            f.write(text)

    def test_the_circle_is_named_with_its_place(self):
        way, name, line = loops.of_paper()
        self.assertEqual((loops.said(way), name, line), (r'\turnip calls itself through \beet and never ends', 'main.tex', 9))

    def test_no_circle_where_an_if_may_end_it_or_a_command_is_defined_twice(self):
        self.put(PAPER.replace(r'$a+\turnip$', r'\asks'))
        self.assertIsNone(loops.of_paper())
        self.put(PAPER.replace(r'\begin{document}', '\\renewcommand{\\beet}{b}\n\\begin{document}'))
        self.assertIsNone(loops.of_paper())

    def test_a_file_of_definitions_that_the_preamble_reads(self):
        self.put(r'\newcommand{\turnip}{\turnip}' + '\n', 'macros.tex')
        self.put(PAPER.replace('\\newcommand{\\turnip}{\\beet}\n\\newcommand{\\beet}{\\turnip}', '\\input{macros}'))
        self.assertEqual(loops.said(loops.of_paper()[0]), r'\turnip calls itself and never ends')

    @unittest.skipUnless(shutil.which('latexmk') and os.path.isdir('/proc'), 'needs LaTeX and /proc')
    def test_the_formulas_are_settled_soon_and_the_others_drawn(self):
        os.makedirs(server.CACHE)
        for text, bad, why in ((PAPER, [r'$\turnip$', r'$b\beet$'], 'calls itself'),
                               (PAPER.replace(r'\newcommand{\beet}{\turnip}', '\\makeatletter\\def\\beet{\\@whilenum 1>0\\do{}}\\makeatother'), [r'$b\beet$'], '')):
            self.put(text)
            started = time.time()
            good = ['$x_1$', r'\fine{y}', '$z^2$']
            srcs = [good[0], bad[0], good[1], *bad[1:], good[2]]
            server.snippets_lookup(srcs)
            server.build_snippets(lambda *a: None)
            out, _ = server.snippets_lookup(srcs)
            server.SNIP_PENDING.clear()
            self.assertEqual([out[s]['state'] for s in good], ['ok'] * 3, out)
            for s in bad:
                self.assertEqual(out[s]['state'], 'error')
                self.assertTrue(out[s]['err'].startswith('LaTeX did not finish'), out[s])
                self.assertIn(why, out[s]['err'])
            self.assertLess(time.time() - started, 60)

    @unittest.skipUnless(shutil.which('latexmk') and os.path.isdir('/proc'), 'needs LaTeX and /proc')
    def test_a_run_that_writes_is_left_alone(self):
        # 12 seconds of work, a page every now and then
        self.put('\\documentclass{article}\\begin{document}\\count255=0 \\loop x\\newpage {\\count0=0 \\loop\\advance\\count0 1 \\ifnum\\count0<400000 \\repeat}'
                 '\\advance\\count255 1 \\ifnum\\count255<60 \\repeat\\end{document}')
        r = server.run_tex(['pdflatex', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'], 50, server.tex_env())
        self.assertEqual(r.returncode, 0, r.stdout[-300:])


if __name__ == '__main__':
    unittest.main()
