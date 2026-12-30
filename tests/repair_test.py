"""LaTeX's errors in plain words (features/repair.py), on real builds, and one
build of a folder at a time.  Run by tests/backend_test.py too."""
import concurrent.futures
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

import server
from features import repair

HEAD = '\\documentclass{article}\n%s\\begin{document}\n%s\n\\end{document}\n'
AMS = '\\usepackage{amsmath}\n'
# name: (preamble, body, words of the message, line of the paper or None, (from, to) of the correction or None)
ERRORS = {
    'typo': ('', 'Some \\emhp{word} here.', '\\emhp is not defined', 3, ('\\emhp', '\\emph')),
    'glued': ('\\newif\\iffull\n', 'One.\n\\iffullThird is here.\n\\fi', '\\iffullThird is not defined', 5, ('\\iffullThird', '\\iffull\nThird')),
    'package': ('', 'See \\cref{a}.', '\\cref is not defined', 3, ('\\begin{document}', '\\usepackage{cleveref}\n\\begin{document}')),
    'dollar': ('', 'The value a_b is.\n\nMore.', 'a $ is missing', 3, ('a_', 'a\\_')),
    'open formula': ('', 'The value $x is.\n\nMore.', 'a $ is missing', 3, None),
    'brace': ('', 'A \\textbf{word is.\n\nMore.', 'a closing brace } is missing', 3, None),
    'brace too many': ('', 'A word} is.', 'closing brace } too many', 3, None),
    'environments': ('', '\\begin{center}\nA\n\\end{quote}', '\\begin{center} is not closed before \\end{quote}', None, None),
    'no package file': ('\\usepackage{nosuchpackage}\n', 'A', 'the package nosuchpackage is not installed', None, None),
    'no file': ('', '\\input{nofile}', 'the file nofile.tex was not found', None, None),
    'environment typo': ('\\newtheorem{theorem}{Theorem}\n', '\\begin{theorm}\nA\n\\end{theorm}', 'the environment theorm is not defined', 4, ('\\begin{theorm}', '\\begin{theorem}')),
    'environment package': ('', '\\begin{align}\na\n\\end{align}', 'the environment align is not defined', 3, ('\\begin{document}', '\\usepackage{amsmath}\n\\begin{document}')),
    'ampersand': ('', 'Alice & Bob talk.', 'an & stands outside a table', 3, ('Alice & Bob talk.', 'Alice \\& Bob talk.')),
    'hash': ('', 'Query #1 is.', 'a # stands in the text', 3, ('Query #1 is.', 'Query \\#1 is.')),
    'cells': ('', '\\begin{tabular}{l}\na & b \\\\\n\\end{tabular}', 'more cells', 4, None),
    'hline': ('', '\\begin{tabular}{l}\na \\hline\n\\end{tabular}', 'not at the start of a row', 4, None),
    'subscripts': ('', '$x_a_b$', 'two subscripts', 3, None),
    'item text': ('', '\\begin{itemize}\ntext\n\\end{itemize}', 'before its first \\item', None, None),
    'lonely item': ('', 'A \\item b', 'stands outside a list', 3, None),
    'extra fi': ('', 'A \\fi b', '\\fi without its \\if', 3, None),
    'no fi': ('', 'A \\iftrue b', None, None, None),
    'no fi, skipped': ('', 'A \\iffalse b', '\\fi is missing', None, None),
    'right': (AMS, '$\\left( a$', '\\left and \\right do not match', None, None),
    'empty line in align': (AMS, '\\begin{align}\na\n\nb\n\\end{align}', 'an empty line inside a formula', None, None),
    'defined twice': ('\\newcommand{\\foo}{}\n\\newcommand{\\foo}{}\n', 'A', '\\foo is defined twice', 3, None),
    'character': ('', 'A 中 b', 'cannot be printed', 3, None),
    'no line': ('', 'A\n\n\\\\\nb', 'no line to end', None, None),
    'figure in figure': ('', '\\begin{figure}\\begin{figure}a\\end{figure}\\end{figure}', 'inside another one', 3, None),
    'before document': ('text\n', 'A', 'before \\begin{document}', 2, None),
    'number': ('', 'A\\hspace{x} b', 'a number or a length', 3, None),
}


class RepairTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pe-repair-')
        self.addCleanup(shutil.rmtree, self.tmp, True)
        for name, value in (('PAPER', self.tmp), ('MAIN', 'main.tex'), ('STATE', os.path.join(self.tmp, '.state')), ('CACHE', os.path.join(self.tmp, '.state', 'cache'))):
            p = mock.patch.object(server, name, value)
            p.start()
            self.addCleanup(p.stop)
        repair.server = server

    def write(self, name, text):
        with open(os.path.join(self.tmp, name), 'w', encoding='utf-8') as f:
            f.write(text)

    @unittest.skipUnless(shutil.which('pdflatex'), 'needs pdflatex')
    def test_common_errors_in_plain_words(self):
        def run(case):
            pre, body, *_ = ERRORS[case]
            text = HEAD % (pre, body)
            d = os.path.join(self.tmp, case.replace(' ', '-').replace(',', ''))
            os.makedirs(d)
            with open(os.path.join(d, 'main.tex'), 'w', encoding='utf-8') as f:
                f.write(text)
            r = subprocess.run(['pdflatex', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'], cwd=d, capture_output=True, timeout=60)
            with open(os.path.join(d, 'main.log'), encoding='utf-8', errors='replace') as f:
                return case, text, r.returncode, f.read()
        with concurrent.futures.ThreadPoolExecutor(6) as pool:
            for case, text, code, log in pool.map(run, ERRORS):
                _, _, words, line, change = ERRORS[case]
                with self.subTest(case):
                    if words is None:          # LaTeX does not mind
                        self.assertEqual(code, 0)
                        continue
                    got = server.tex_error_place(log, '', {'main.tex': text})
                    self.assertIsNotNone(got, log[-600:])
                    self.assertIn(words, got['text'])
                    if line:
                        self.assertEqual((got['file'], got['line']), ('main.tex', line), got)
                    fix = got.get('fix')
                    self.assertEqual((fix['from'], fix['to']) if fix else None, change)
                    if fix:
                        self.assertEqual(text.split('\n')[fix['line'] - 1].count(fix['from']), 1)

    def test_an_error_in_a_generated_file_is_not_the_authors(self):
        got = server.tex_error_place('(./main.tex (./main.aux\n! Undefined control sequence.\nl.4 \\foo\n', '', {'main.tex': 'a\n'})
        self.assertEqual((got['file'], got['made'], got['made_line']), (None, 'main.aux', 4))
        self.write('main.bbl', '\\begin{thebibliography}{1}\n\n\\bibitem{Good}\nA.\n\n\\bibitem[Bad and Co(2020)]{Bad20}\nB & C.\n')
        self.write('refs.bib', '@misc{Good,\n title={A}}\n\n@misc{Bad20,\n title = {B & C}}\n')
        self.assertEqual(repair.bib_entry(7), ('Bad20', 'refs.bib', 4))

    def test_the_last_version_that_built_is_kept(self):
        b = mock.Mock(state={'state': 'ok'})
        repair.done(b, {'main.tex': 'good'})
        b.state = {'state': 'error'}
        repair.done(b, {'main.tex': 'bad'})
        self.assertEqual(repair.good()['files'], {'main.tex': 'good'})
        with mock.patch.object(server, 'MAIN', 'other.tex'):
            self.assertIsNone(repair.good())

    @unittest.skipUnless(repair.fcntl, 'needs flock')
    def test_two_builds_of_a_paper_never_overlap(self):
        """The lock lasts as long as the LaTeX that the build started, also
        when the server that started it is gone."""
        code = ('import sys,time; f=open("trace","a"); f.write("("); f.flush(); time.sleep(0.4); f.write(")"); f.close()')
        def build():
            with repair.alone(mock.Mock()) as keep:
                p = subprocess.Popen([sys.executable, '-c', code], cwd=self.tmp, pass_fds=keep)
            self.addCleanup(p.wait)          # (not waited for: as after a crash)
        threads = [threading.Thread(target=build) for _ in range(3)]
        for t in threads: t.start()
        for t in threads: t.join()
        time.sleep(0.9)
        with open(os.path.join(self.tmp, 'trace')) as f:
            self.assertEqual(f.read(), '()()()')

    @unittest.skipUnless(os.path.isdir('/proc/self'), 'needs /proc')
    def test_a_build_waits_for_another_latexmk_in_the_folder(self):
        self.write('latexmk', 'import time; time.sleep(1.2)\n')
        run = lambda *a, cwd=self.tmp: subprocess.Popen([sys.executable, os.path.join(self.tmp, 'latexmk'), *a], cwd=cwd)
        quiet = [run('-pvc'), run('-outdir=/tmp/elsewhere'), run(cwd='/')]
        time.sleep(0.2)
        self.assertEqual(repair.builds_in(self.tmp), [])
        other = run('-pdf')
        time.sleep(0.2)
        b, t0 = mock.Mock(), time.time()
        with repair.alone(b):
            self.assertIsNotNone(other.poll())
        self.assertGreater(time.time() - t0, 0.6)
        self.assertIn('waiting for another build', b.state['message'])
        for p in (*quiet, other): p.wait()


if __name__ == '__main__':
    unittest.main()
