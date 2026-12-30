"""New papers: the main file of every venue, anonymous and named, with full
and with empty metadata, builds with latexmk; the editor reads its metadata
as the named version.  Run: python3 -m unittest tests.test_new_paper"""
import concurrent.futures
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import convert  # noqa: E402

FULL = {'title': 'A Test Paper', 'abstract': 'We test.', 'keywords': ['a', 'b'], 'license': 'CC-by',
        'authors': [{'name': 'Ada Lovelace', 'email': 'ada@x.org', 'affiliation': 'University of Porto',
                     'country': 'Portugal', 'city': 'Porto'},
                    {'name': 'Bob Babbage', 'affiliation': 'INESC TEC', 'country': 'Portugal'}]}


class NewPaper(unittest.TestCase):
    def test_metadata_read_as_named(self):
        for t in convert.TARGETS:
            md = convert.extract(convert.new_main(FULL, t, True))
            self.assertEqual(md['title'], 'A Test Paper', t)
            self.assertTrue(any('Ada Lovelace' in a['name'] for a in md['authors']), t)
            self.assertIn('\\ifanon\\else\n', convert.new_main(FULL, t, True), t)

    def build(self, tmp, t, label, md, anon):
        """None, or the errors of the build."""
        env = dict(os.environ)
        env['TEXINPUTS'] = env['BSTINPUTS'] = ''.join(os.path.join(ROOT, d) + '//:' for d in ('classes', 'tests/classes'))
        d = os.path.join(tmp, f'{t}-{label}-{anon}')
        os.makedirs(os.path.join(d, 'sections'))
        with open(os.path.join(d, 'main.tex'), 'w') as f:
            f.write(convert.new_main(md, t, anon))
        for n, text in convert.NEW_SECTIONS.items():
            extra = '' if label == 'untouched' else 'See~\\cref{sec:intro,l} and~\\cite{k}.\n\\begin{lemma}\\label{l}x\\end{lemma}\n' if 'intro' in n else ''
            with open(os.path.join(d, n), 'w') as f:
                f.write(text + extra)
        with open(os.path.join(d, 'references.bib'), 'w') as f:
            f.write('@misc{k, author={A B}, title={T}, year={2020}}\n')
        for again in ([], ['-g'], ['-g'], ['-g']):     # -g: latexmk does not repeat a failed run by itself
            r = subprocess.run(['latexmk', '-pdf', '-interaction=nonstopmode', '-halt-on-error', *again, 'main.tex'],
                               cwd=d, env=env, capture_output=True, text=True, errors='replace', timeout=300)
            if not re.search(r'^pdflatex: \S+: No such file or directory', r.stdout + r.stderr, re.M):   # see convert_matrix.py
                break
        log = r.stdout
        if os.path.exists(os.path.join(d, 'main.log')):
            with open(os.path.join(d, 'main.log'), errors='replace') as f:
                log = f.read()
        bad = [l for l in log.split('\n') if l.startswith('!') or re.search(r'(Reference|Citation) .* undefined', l)]
        return '\n'.join(bad)[:500] or 'latexmk failed' if r.returncode else None

    @unittest.skipUnless(shutil.which('latexmk'), 'needs latexmk')
    def test_every_venue_builds(self):
        import server
        have = [t for t in convert.TARGETS if server.class_installed(t, os.path.join(ROOT, 'tests', 'classes'))]
        cases = [(t, label, md, anon) for t in have for label, md in (('full', FULL), ('empty', {}), ('untouched', FULL)) for anon in (True, False)]
        with tempfile.TemporaryDirectory() as tmp, concurrent.futures.ThreadPoolExecutor(max(1, (os.cpu_count() or 2) // 2)) as pool:
            for (t, label, _, anon), errors in zip(cases, pool.map(lambda c: self.build(tmp, *c), cases)):
                with self.subTest(venue=t, metadata=label, anonymous=anon):
                    self.assertIsNone(errors)


class NewPaperHouseRules(unittest.TestCase):
    def test_one_sentence_per_line_on(self):
        import json
        import server
        from unittest import mock   # never the user's list of recent papers
        with tempfile.TemporaryDirectory() as d, mock.patch.object(server, 'RECENT_FILE', os.path.join(d, 'recent.json')):
            main, _ = server.create_project({'parent': d, 'name': 'p', 'venue': 'article'})
            with open(os.path.join(d, 'p', '.paper-editor.json')) as f:
                self.assertEqual(json.load(f), {'house_rules': {'one_sentence_per_line': True}})
            # the other house rules keep their defaults
            server.open_paper(main, state=os.path.join(d, 'state'))
            rules = server.CONFIG['house_rules']
            self.assertTrue(rules['one_sentence_per_line'])
            self.assertEqual(rules['tie_before'], ['cite', 'ref'])
            self.assertTrue(rules['flag_bracketed_cref'])


if __name__ == '__main__':
    unittest.main()
