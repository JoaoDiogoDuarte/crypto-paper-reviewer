"""The reading of .bib files (server.parse_bib): every entry with its own key,
title, authors and year, however the file is laid out."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server  # noqa: E402

A = '@article{Regev05,\n  author = {Oded Regev},\n  title = {On Lattices},\n  year = 2005\n}\n'
B = '@inproceedings{FO99,\n  author = {Fujisaki, Eiichiro and Tatsuaki Okamoto},\n  title = {Secure {I}ntegration},\n  year = {1999}\n}\n'
WANT = [('Regev05', 'On Lattices', 'Regev', '2005'), ('FO99', 'Secure Integration', 'Fujisaki, Okamoto', '1999')]


def indent(t, by='  '):
    return ''.join(by + x for x in t.splitlines(True))


def read(text):
    return [tuple(e[:4]) for e in server.parse_bib(text, 'x.bib')]


class Bib(unittest.TestCase):
    def test_indented_entries(self):
        for name, text in {'none': A + B, 'second': A + indent(B), 'first': indent(A) + B, 'both': indent(A, '\t') + indent(B, '      '),
                           'staircase': A + indent(B.replace('\n', '\n  ')), 'crlf': (A + indent(B)).replace('\n', '\r\n')}.items():
            self.assertEqual(read(text), WANT, name)

    def test_on_one_line(self):
        one = lambda t: ' '.join(t.split())
        self.assertEqual(read(one(A) + '\n' + one(B)), WANT)
        self.assertEqual(read(one(A) + ' ' + one(B)), WANT)
        self.assertEqual(read(one(A) + '\n' + indent(B)), WANT)
        self.assertEqual(read(one(A).replace('On L', '50\\% of L') + ' ' + one(B))[1:], WANT[1:])
        self.assertEqual(read('@misc{k}\n' + A + B), [('k', '', '', '')] + WANT)

    def test_closed_on_the_last_field(self):
        self.assertEqual(read(A.replace('\n}\n', '}\n') + B.replace('\n}\n', '}\n')), WANT)

    def test_strings_comments_preamble(self):
        text = ('@string{reg = "Oded Regev"}\n @String(lat = {On Lattices})\n@comment{jabref-meta: @article{no1, title={No}, year=1}}\n'
                '@comment a note\n@preamble{"\\newcommand{\\x}{y}"}\n% @article{no2, title={No}}\nmail me@home.org\n'
                + A.replace('{Oded Regev}', 'reg').replace('{On Lattices}', '"On " # "Lattices"') + B)
        self.assertEqual(read(text), WANT)
        self.assertEqual(read('@string{lat = "Lattices"}\n' + A.replace('{On Lattices}', '"On " # LAT') + B), WANT)

    def test_braces_quotes_and_words_like_fields(self):
        text = ('@article{x,\n title = "A {"}quoted{"} {B}race, year = 1900, @article{y, and}",\n note = {title = {Other}, year = 1},\n'
                ' author = {{The Group}},\n year = "2001",\n}\n')
        self.assertEqual(read(text + A), [('x', 'A "quoted" Brace, year = 1900, @articley, and', 'Group', '2001'), WANT[0]])
        self.assertEqual(read('@article{x,\n title = {A\n}, author = {B C}, year = 3}\n' + A), [('x', 'A', 'C', '3'), WANT[0]])

    def test_parentheses(self):
        self.assertEqual(read('@article(Regev05, author = {Oded Regev}, title = {On (hard) Lattices}, year = 2005)\n' + B)[0][:2], ('Regev05', 'On (hard) Lattices'))

    def test_an_entry_that_is_not_closed_keeps_to_itself(self):
        self.assertEqual(read(A.replace('\n}\n', '\n') + indent(B)), WANT)
        self.assertEqual(read(A + '@article{half,\n  title = {Ha'), [WANT[0], ('half', 'Ha', '', '')])


if __name__ == '__main__':
    unittest.main()
