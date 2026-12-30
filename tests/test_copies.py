"""What is only in a converted copy, and the likely new name of a file."""
import os
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server                                    # noqa: E402
from features import copies, moved               # noqa: E402

A = 'The first sentence of this section is about turnips and beets, and how they grow in a garden.\n'


class CopiesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pe-copies-')
        self.was = server.PAPER, server.MAIN, server.ROOT, server.STATE, server.CACHE
        server.PAPER, server.MAIN, server.ROOT = self.tmp, 'main.tex', self.tmp
        server.STATE = os.path.join(self.tmp, '.paper-editor')
        server.CACHE = os.path.join(server.STATE, 'cache')
        self.put('main.tex', '\\documentclass{article}\n\\begin{document}\n\\input{a}\n\\end{document}\n')

    def tearDown(self):
        server.PAPER, server.MAIN, server.ROOT, server.STATE, server.CACHE = self.was
        shutil.rmtree(self.tmp)

    def put(self, name, text):
        with open(os.path.join(self.tmp, name), 'w') as f:
            f.write(text)

    def test_words_only_in_the_copy(self):
        made, paper = 'One two three.\nFour five.\n', copies.flat('One two three.\nFour five.\n')
        self.assertEqual(copies.differing(made, made, paper), [])
        self.assertEqual(copies.differing(made, 'One two new words three.\nFour five.\n', paper), [{'words': 'new words', 'out': False}])
        self.assertEqual(copies.differing(made, 'One three.\nFour five.\n', paper), [{'words': 'two', 'out': True}])
        self.assertEqual(copies.differing(made, 'One two three and more.\nFour five.\n', paper), [{'words': 'and more', 'out': False}])
        # the same words typed in the paper too, and lines only broken anew
        self.assertEqual(copies.differing(made, 'One two new words three.\nFour five.\n', 'One two new words three. Four five.'), [])
        self.assertEqual(copies.differing(made, 'One two\nthree.\nFour five.\n', paper), [])

    def test_likely_new_name(self):
        self.put('b.tex', A.replace('turnips', 'red turnips'))
        self.assertEqual(moved.likely('a.tex', A, set())[0], 'b.tex')
        self.assertIsNone(moved.likely('a.tex', A, {'b.tex'}), 'it was there before')
        self.put('b.tex', 'Quite another text, on the storage of carrots in winter, with a few words on beets.\n')
        self.assertIsNone(moved.likely('a.tex', A, set()), 'another text')
        self.put('b.tex', A + 'More and more words about something else entirely. ' * 20)
        self.assertIsNone(moved.likely('a.tex', A, set()), 'a longer file that has it among much else')


if __name__ == '__main__':
    unittest.main()
