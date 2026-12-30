#!/usr/bin/env python3
"""Pieces of the text that LaTeX draws (build_snippets in server.py): what the
paper hides from LaTeX, and macros that are items of a list."""
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import server  # noqa: E402

PRE = ('\\documentclass{article}\n\\makeatletter\\newcommand{\\hide}{\\let\\@latex@error\\@gobble}\\makeatother\n'
       '\\newcommand{\\instr}[1]{\\hide\\item \\texttt{#1}\n\n means #1.}\n\\newcommand{\\plain}[1]{\\item \\texttt{#1}\n\n means #1.}\n'
       '\\newcommand{\\wrong}{\\hide\\makeatletter\\csname @latex@error\\endcsname{Bad}\\csname @ehc\\endcsname}\n')


class SnippetsTest(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory(prefix='pe-snips-')
        self.addCleanup(t.cleanup)
        p = mock.patch.object(server, 'RECENT_FILE', os.path.join(t.name, 'config', 'recent.json'))   # never the user's own
        p.start()
        self.addCleanup(p.stop)
        main = os.path.join(t.name, 'main.tex')
        with open(main, 'w') as f:
            f.write(PRE + '\\begin{document}\nText.\n\\end{document}\n')
        server.open_paper(main)

    def draw(self, *srcs):
        preamble, labels = server.snip_context()[0], server.load_aux()['labels']
        keys = [server.snip_key(s, preamble, labels) for s in srcs]
        server.SNIP_PENDING.clear()
        server.SNIP_PENDING.update(zip(keys, srcs, strict=True))
        server.build_snippets(lambda m: None)
        return [server.snip_meta(k) for k in keys]

    def test_a_hidden_error_is_not_drawn_as_text(self):
        got = self.draw('\\wrong', '\\emph{fine}')
        self.assertEqual([g['state'] for g in got], ['error', 'ok'])
        self.assertIn(server.HIDDEN_ERROR, got[0]['err'])

    def test_a_macro_that_is_an_item_is_drawn_in_a_list(self):
        hidden, plain, block = self.draw('\\instr{add}', '\\plain{add}', '%pe-block\n\\instr{add}')
        self.assertEqual([hidden['state'], plain['state'], block['state']], ['ok'] * 3, (hidden, plain, block))
        self.assertEqual({k: hidden[k] for k in 'whd'}, {k: plain[k] for k in 'whd'})     # nothing more in one than in the other

    def test_the_folders_beside_the_paper_are_not_searched(self):
        # the folder above may be the whole home folder: with // TeX goes through all of it
        above = os.path.dirname(server.PAPER)
        paths = server.tex_env(server.PAPER, above=above)['TEXINPUTS'].split(':')
        self.assertIn(server.PAPER + '//', paths)
        self.assertIn(above, paths)
        self.assertNotIn(above + '//', paths)
        for f in ('server.py', 'features/diagrams.py'):
            with open(os.path.join(ROOT, f), encoding='utf-8') as g:
                self.assertNotRegex(g.read(), r'tex_env\([^)\n]*, *os\.path\.dirname')


if __name__ == '__main__':
    unittest.main()
