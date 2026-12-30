#!/usr/bin/env python3
"""A build that fails says why, and one that only a vanished file above the
paper's folder stopped is done again (run_tex, build_error in server.py)."""
import os
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import server  # noqa: E402

GONE = 'pdflatex: tmpabc: No such file or directory'


class FailedBuildTest(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory(prefix='pe-failed-')
        self.addCleanup(t.cleanup)
        self.tmp = t.name
        for k, v in (('PAPER', self.tmp), ('CACHE', os.path.join(self.tmp, 'cache'))):
            p = mock.patch.object(server, k, v)
            p.start()
            self.addCleanup(p.stop)

    def latexmk(self, script):
        """A stand-in that notes its arguments, one line for each run."""
        path = os.path.join(self.tmp, 'latexmk')
        with open(path, 'w') as f:
            f.write('#!/bin/sh\ncd "$(dirname "$0")"\necho "$@" >> runs\nn=$(wc -l < runs)\n' + script)
        os.chmod(path, 0o755)
        r = server.run_tex([path, 'x.tex'], 20, dict(os.environ))
        with open(os.path.join(self.tmp, 'runs')) as f:
            return r, f.read().split('\n')[:-1]

    def test_a_file_that_went_away_above_the_folder(self):
        r, runs = self.latexmk(f'[ $n -lt 3 ] && {{ echo "{GONE}" >&2; exit 12; }}\nexit 0\n')
        self.assertEqual((r.returncode, runs), (0, ['x.tex', '-g x.tex', '-g x.tex']))

    def test_it_does_not_go_on_for_ever(self):
        r, runs = self.latexmk(f'echo "{GONE}" >&2; exit 12\n')
        self.assertEqual((r.returncode, len(runs)), (12, 5))
        self.assertIn(GONE, server.tex_error(r))

    def test_an_error_of_the_paper_is_not_tried_again(self):
        r, runs = self.latexmk(f'echo "! Undefined control sequence."; echo "{GONE}" >&2; exit 12\n')
        self.assertEqual(len(runs), 1)
        self.assertEqual(server.build_error(r, self.tmp), '! Undefined control sequence.')
        self.assertFalse(os.path.exists(server.CACHE))

    def test_without_an_error_the_last_lines_are_said_and_the_folder_is_kept(self):
        r, _ = self.latexmk('echo one; echo; echo "strange ending"; exit 7\n')
        folder = os.path.join(self.tmp, 'out')
        os.makedirs(folder)
        with open(os.path.join(folder, 'x.log'), 'w') as f:
            f.write('the log')
        for _ in range(7):
            said = server.build_error(r, folder)
        self.assertIn('the build failed (exit 7): one / strange ending (kept in ', said)
        root = os.path.join(server.CACHE, 'failed-builds')
        kept = sorted(os.listdir(root))
        self.assertEqual(len(kept), 5)
        with open(os.path.join(root, kept[-1], 'latexmk.txt')) as f:
            self.assertIn('strange ending', f.read())
        self.assertTrue(os.path.isfile(os.path.join(root, kept[-1], 'folder', 'x.log')))

    def test_a_real_build_while_files_come_and_go_above_it(self):
        folder = os.path.join(self.tmp, 'paper')
        os.makedirs(folder)
        with open(os.path.join(folder, 'x.tex'), 'w') as f:
            f.write('\\documentclass{article}\\begin{document}\\section{A}\\label{a}See \\ref{a}.\\end{document}')
        for n in range(1500):          # TeX is longer on its way through a full folder
            open(os.path.join(self.tmp, f'full{n}'), 'w').close()
        stop = threading.Event()

        def churn():
            while not stop.is_set():
                d = tempfile.mkdtemp(dir=self.tmp)
                stop.wait(.0005)
                os.rmdir(d)
        threads = [threading.Thread(target=churn) for _ in range(3)]
        for t in threads:
            t.start()
        stopped = []
        once = server.run_once

        def counted(*a):
            r = once(*a)
            stopped.append(r.returncode)
            return r
        try:
            for _ in range(6):
                with mock.patch.object(server, 'run_once', counted):
                    r = server.run_tex(['latexmk', '-g', '-pdf', '-interaction=nonstopmode', 'x.tex'], 60, dict(os.environ), cwd=folder)
                self.assertEqual(r.returncode, 0, (stopped, r.stderr[-300:]))
        finally:
            stop.set()
            for t in threads:
                t.join()

    def test_a_build_that_stops_on_an_error_does_not_end_the_later_ones(self):
        b = server.Builder.__new__(server.Builder)
        b.wanted, b.need_build, b.clean, b.state, b.lines = threading.Event(), True, False, {'state': 'queued'}, []
        b.log = b.lines.append
        b.figures = b.snippets = lambda: None
        built, tries = threading.Event(), []

        def once():
            tries.append(1)
            if len(tries) == 1:
                raise PermissionError(13, 'Permission denied', 'refs.bib')
            b.state = {'state': 'ok'}
            built.set()
        b.build_once = once
        with mock.patch.object(server, 'built_elsewhere', return_value=False), mock.patch.object(server.time, 'sleep'):
            threading.Thread(target=b.loop, daemon=True).start()
            b.wanted.set()
            for _ in range(200):
                if b.state['state'] == 'error':
                    break
                threading.Event().wait(.02)
            self.assertEqual(b.state['state'], 'error', b.lines)
            self.assertIn('refs.bib Permission denied', b.state['message'])
            b.need_build = True
            b.wanted.set()
            self.assertTrue(built.wait(5), 'the next build runs')


if __name__ == '__main__':
    unittest.main()
