#!/usr/bin/env python3
"""Backend regression tests for save, document switching, builds and launching."""
import json
import os
import random
from concurrent.futures import ThreadPoolExecutor
import shutil
import signal
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest import mock
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import server  # noqa: E402


class FakeBuilder:
    def __init__(self):
        self.aux = {}
        self.auxver = 1
        self.state = {'state': 'idle', 'message': '', 'at': 0}
        self.logs = []
        self.requests = 0

    def log(self, message):
        self.logs.append(message)

    def request(self, clean=False):
        self.requests += 1

    def saved(self, build=None):
        self.request()


class BackendTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='paper-editor-backend-')
        self.state = os.path.join(self.tmp, '.state')
        self.main = os.path.join(self.tmp, 'main.tex')
        self.other = os.path.join(self.tmp, 'other.tex')
        with open(self.main, 'w') as f:
            f.write('\\documentclass{article}\n\\begin{document}\nMain.\\end{document}\n')
        with open(self.other, 'w') as f:
            f.write('\\documentclass{article}\n\\begin{document}\nOther.\\end{document}\n')
        # open_paper records the paper opened last: never in the user's config
        recent = mock.patch.object(server, 'RECENT_FILE', os.path.join(self.tmp, 'config', 'recent.json'))
        recent.start()
        self.addCleanup(recent.stop)
        server.open_paper(self.main, state=self.state)
        server.ensure_state()
        server.BUILDER = FakeBuilder()
        self.http = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        self.thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        self.thread.start()
        self.url = f'http://127.0.0.1:{self.http.server_port}'

    def tearDown(self):
        self.http.shutdown()
        self.http.server_close()
        self.thread.join()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def post(self, path, body):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        request = urllib.request.Request(self.url + path, data=data, method='POST', headers={
            'Content-Type': 'application/json', 'X-Token': server.TOKEN})
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            try:
                return error.code, json.loads(error.read())
            finally:
                error.close()

    def get(self, path):
        try:
            with urllib.request.urlopen(self.url + path) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            try:
                return error.code, json.loads(error.read())
            finally:
                error.close()

    def test_forget_a_recent_paper(self):
        """A paper comes off the recent list and its files stay; the open one cannot."""
        server.remember_paper(self.other)
        server.remember_paper(self.main)
        self.assertEqual(server.last_paper(), self.main)
        status, _ = self.post('/api/recent/forget', {'path': self.tmp, 'main': 'main.tex'})
        self.assertEqual(status, 400)
        status, _ = self.post('/api/recent/forget', {'path': self.tmp, 'main': 'other.tex'})
        self.assertEqual(status, 200)
        self.assertEqual([e['path'] for e in server.recent_papers()], [self.main])
        self.assertTrue(os.path.isfile(self.other))
        status, _ = self.post('/api/recent/forget', {'path': self.tmp})
        self.assertEqual(status, 400)
        # the last paper opened leaves too: the next one on the list takes its place
        server.remember_paper(self.other)
        server.forget_paper(self.other)
        self.assertEqual(server.last_paper(), self.main)
        server.forget_paper(self.main)
        self.assertIsNone(server.last_paper())
        self.assertEqual(server.recent_papers(), [])

    def test_requests_for_another_host_are_refused(self):
        """DNS rebinding: a page on evil.example resolved to 127.0.0.1 gets nothing."""
        import http.client
        for host, expected in [('evil.example', 403), (f'evil.example:{self.http.server_port}', 403),
                               ('127.0.0.1.evil.example', 403), (f'127.0.0.1:{self.http.server_port}', 200),
                               (f'localhost:{self.http.server_port}', 200), ('[::1]', 200),
                               (f'paper-reviewer.localhost:{self.http.server_port}', 200),
                               ('evil.paper-reviewer.localhost', 403), ('paper-reviewer.localhost.evil.example', 403)]:
            conn = http.client.HTTPConnection('127.0.0.1', self.http.server_port)
            try:
                conn.request('GET', '/api/doc', headers={'Host': host})
                response = conn.getresponse()
                body = response.read()
                self.assertEqual(response.status, expected, host)
                if expected == 403:
                    self.assertNotIn(server.TOKEN.encode(), body)
            finally:
                conn.close()

    def test_included_aux_headings_keep_document_order(self):
        stem = os.path.join(server.PAPER, server.stem())
        line = lambda n, t: '\\@writefile{toc}{\\contentsline {section}{\\numberline {%s}%s}{1}{}}\n' % (n, t)
        with open(stem + '.aux', 'w') as f:
            f.write(line(1, 'Top') + '\\@input{appendix.aux}\n' + line(3, 'After'))
        with open(os.path.join(server.PAPER, 'appendix.aux'), 'w') as f:
            f.write(line(2, 'Included'))
        self.assertEqual([h['num'] for h in server.load_aux()['heads']], ['1', '2', '3'])

    def test_label_kind_from_hyperref_anchor_without_cleveref(self):
        stem = os.path.join(server.PAPER, server.stem())
        with open(stem + '.aux', 'w') as f:
            f.write('\\newlabel{thm:a}{{1}{2}{}{theorem.1}{}}\n'
                    '\\newlabel{sec:s}{{1.2}{2}{Sub}{subsection.1.2}{}}\n'
                    '\\newlabel{sec:n}{{}{2}{Star}{section*.3}{}}\n'
                    '\\newlabel{it:x}{{3}{2}{}{Item.3}{}}\n'
                    '\\newlabel{lem:c}{{4}{3}{}{theorem.4}{}}\n'
                    '\\newlabel{lem:c@cref}{{[lemma][4][]4}{[1][3][]3}}\n')
        labels = server.load_aux()['labels']
        self.assertEqual({k: v['type'] for k, v in labels.items()},
                         {'thm:a': 'theorem', 'sec:s': 'subsection', 'sec:n': 'section', 'it:x': 'enumi',
                          'lem:c': 'lemma'})   # cleveref's kind wins over the anchor's

    def test_merge3_merges_separate_lines_and_reports_clashes(self):
        base = 'a\nb\nc\nd\ne\n'
        self.assertEqual(server.merge3('A\nb\nc\nd\ne\n', base, 'a\nb\nc\nd\nE\n'), ('A\nb\nc\nd\nE\n', []))
        self.assertEqual(server.merge3('a\nb\nmine\nd\ne\n', base, 'x\na\nb\ntheirs\nd\ne\n'), (None, [4]))

    def test_the_texts_of_a_merge_need_the_version_edits_started_from(self):
        start, now = 'one\ntwo\nthree\n', 'one\ntwo\nTHREE\n'
        server.base_put(start)
        with open(self.main, 'w') as f:
            f.write(now)
        ask = lambda *files: self.post('/api/mergeview/texts', {'files': list(files)})
        status, d = ask({'name': 'main.tex', 'base': server.sha(start)}, {'name': '../secret.tex', 'base': 'x'}, {'name': 'gone.tex', 'base': 'x'})
        self.assertEqual(status, 200)
        self.assertEqual(d['files'], {'main.tex': {'disk': now, 'hash': server.sha(now), 'base': start},
                                      '../secret.tex': {'gone': True, 'hash': None}, 'gone.tex': {'gone': True, 'hash': None}})
        self.assertEqual(ask({'name': 'main.tex', 'base': server.sha('given'), 'base_text': 'given'})[1]['files']['main.tex']['base'], 'given')
        self.assertIsNone(ask({'name': 'main.tex', 'base': server.sha('unknown'), 'base_text': 'x'})[1]['files']['main.tex']['base'])
        self.assertEqual(ask('x')[0], 400)
        with open(self.main) as f:
            self.assertEqual(f.read(), now)

    @unittest.skipUnless(shutil.which('hunspell'), 'hunspell is not installed')
    def test_spelling_with_the_paper_dictionary(self):
        status, d = self.post('/api/spell', {'words': ['recieve', 'receive', 'Shoup'], 'lang': 'en-GB'})
        self.assertEqual(status, 200)
        self.assertEqual(d['misspelled']['recieve'][0], 'receive')
        self.assertNotIn('receive', d['misspelled'])
        self.assertIn('Shoup', d['misspelled'])
        self.assertEqual(self.post('/api/spell/add', {'word': 'Shoup'})[0], 200)
        self.assertEqual(self.post('/api/spell/add', {'word': 'two words'})[0], 400)
        with open(os.path.join(self.state, 'words.txt')) as f:
            self.assertEqual(f.read(), 'Shoup\n')
        self.assertNotIn('Shoup', self.post('/api/spell', {'words': ['Shoup']})[1]['misspelled'])

    @unittest.skipUnless(shutil.which('latexindent'), 'latexindent is not installed')
    def test_latexindent_writes_nothing_into_the_paper(self):
        before = sorted(os.listdir(self.tmp))
        text = '\\begin{itemize}\n\\item a\n\\end{itemize}'
        status, d = self.post('/api/latexindent', {'text': text})
        self.assertEqual(status, 200)
        self.assertEqual(d['text'], '\\begin{itemize}\n\t\\item a\n\\end{itemize}')   # no newline added at the end
        self.assertEqual(sorted(os.listdir(self.tmp)), before)
        self.assertEqual(self.post('/api/latexindent', {'text': 5})[0], 400)

    def test_clients_survive_a_suspend(self):
        # the wall clock jumps by an hour between two ticks: the open page
        # is not taken for gone and the server keeps running
        clock = [1000.0]
        server.CLIENTS.clear()
        server.CLIENTS['page'] = 1000.0
        server.LIFE.update(last=1000.0, seen=True)
        stopped = []

        class Srv:
            def shutdown(self):
                stopped.append(True)
                raise SystemExit

        def tick(_):
            clock[0] += 3600 if clock[0] == 1001.0 else 1
            if clock[0] > 1000 + 3600 + 20:
                raise KeyboardInterrupt
        with mock.patch.object(server.time, 'time', lambda: clock[0]), mock.patch.object(server.time, 'sleep', tick):
            with self.assertRaises(KeyboardInterrupt):
                server.watch_clients(Srv())
        self.assertEqual(stopped, [])
        self.assertIn('page', server.CLIENTS)
        server.CLIENTS.clear()

    def test_citation_numbers_from_natbib_and_biblatex(self):
        stem = os.path.join(server.PAPER, server.stem())
        with open(stem + '.aux', 'w') as f:
            f.write('\\bibcite{AcmA}{{1}{2023}{{Author and Writer}}{{}}}\n\\bibcite{Plain}{7}\n')
        with open(stem + '.bbl', 'w') as f:
            f.write('\\entry{Lit1}{book}{}{}\n family={Author},\n \\field{labelalpha}{Aut19}\n'
                    ' \\field{year}{2019}\n\\endentry\n')
        a = server.load_aux()
        self.assertEqual(a['cites'], {'AcmA': '1', 'Plain': '7', 'Lit1': 'Aut19'})
        self.assertEqual(a['citeinfo']['AcmA'], {'year': '2023', 'author': 'Author and Writer'})
        self.assertEqual(a['citeinfo']['Lit1'], {'year': '2019', 'author': 'Author'})
        # numeric biblatex without defernumbers: numbers follow the sorted datalist
        with open(stem + '.aux', 'w') as f:
            f.write('\\abx@aux@refcontext{nyt/global//global/global/global}\n')
        entry = lambda k, extra='': '\\entry{%s}{misc}{}{}\n family={%s},\n%s \\field{year}{2020}\n\\endentry\n' % (k, k, extra)
        with open(stem + '.bbl', 'w') as f:
            f.write('\\refsection{0}\n\\datalist[entry]{nty/global//global/global/global}\n'
                    + entry('Zed') + entry('Ann') + '\\enddatalist\n'
                    '\\datalist[entry]{nyt/global//global/global/global}\n'
                    + entry('Ann') + entry('Hidden', ' \\field{options}{skiplab}\n') + entry('Zed')
                    + '\\enddatalist\n\\endrefsection\n')
        self.assertEqual(server.load_aux()['cites'], {'Ann': '1', 'Zed': '2'})
        with open(stem + '.bbl', 'w') as f:
            f.write('\\begin{thebibliography}{2}\n\\bibitem[Author and Writer(2023)]%\n{AcmA}\n'
                    '\\bibfield{author}{\\bibinfo{person}{Gina Author}}. 2023.\n\\end{thebibliography}\n')
        self.assertIn('Gina Author', server.load_bib()['AcmA'])
        self.assertNotIn('bibinfo', server.load_bib()['AcmA'])

    def test_a_changed_bib_file_does_not_index_the_others_again(self):
        def write(name, text):
            with open(os.path.join(self.tmp, name), 'w') as f:
                f.write(text)
        write('main.tex', '\\documentclass{article}\n\\begin{document}\n\\bibliography{big,refs}\n\\end{document}\n')
        write('big.bib', '@article{Big1,\n  author = "Ada {L}ovelace and Alan Turing",\n  title = {A {B}ig {"}one{"}},\n  year = 1950,\n}\n')
        write('refs.bib', '@misc{One,\n  title = {First},\n}\n')
        big = ['Big1', 'A Big "one"', 'Lovelace, Turing', '1950', 'article', 'big.bib']
        # a big file is indexed in a process of its own, with the same result
        with mock.patch.object(server, 'BIB_BIG', 10), \
                mock.patch.object(server, 'index_bib_file', side_effect=AssertionError('indexed in this process')):
            self.assertEqual([e[0] for e in server.bib_entries()], ['Big1', 'One'])
        self.assertEqual(server.bib_entries()[0], big)
        write('refs.bib', '@misc{One,\n  title = {First},\n}\n@misc{Two,\n  title = {Second},\n}\n')
        with mock.patch.object(server, 'index_bib_file', wraps=server.index_bib_file) as index:
            self.assertEqual([e[0] for e in server.bib_entries()], ['Big1', 'One', 'Two'])
        self.assertEqual([c.args[1] for c in index.call_args_list], ['refs.bib'])

    def test_box_warnings_are_read_from_the_log_with_their_file(self):
        long = ') (./sections/a-very-long-folder-name/and-another-one/that-makes-the-path-wrap-beyond.tex'
        wrapped = long[:79] + '\n' + long[79:]          # TeX breaks log lines at 79 columns
        log = ('This is pdfTeX\n(./main.tex\nLaTeX2e <2024-11-01>\n(/usr/share/texlive/article.cls\n'
               '(/usr/share/texlive/size10.clo)) (./sections/intro.tex\n'
               'Overfull \\hbox (28.80286pt too wide) in paragraph at lines 45--46\n'
               '[][][]\\T1/cmr/m/n/10 (see) [1] (x)\n\n'
               + wrapped + '\nUnderfull \\hbox (badness 10000) in paragraph at lines 3--5\n[]\n\n)\n'
               'Overfull \\vbox (2.0pt too high) detected at line 99\n)\n')
        got = server.parse_box_warnings(log)
        self.assertEqual([(b['kind'], b['file'], b['from'], b['to']) for b in got], [
            ('overfull', 'sections/intro.tex', 45, 46),
            ('underfull', 'sections/a-very-long-folder-name/and-another-one/that-makes-the-path-wrap-beyond.tex', 3, 5),
            ('overfull', 'main.tex', 99, 99)])
        self.assertEqual(got[0]['amount'], '28.80286pt too wide')

    def test_build_errors_are_found_with_their_file_and_line(self):
        sources = {'main.tex': 'a\nb\nText \\textbf{x more.\n\nAfter.\n', 'sections/s.tex': 'one\nHere $x more.\n\nthree\n', 'r.bib': ''}
        def place(log, output=''):
            got = server.tex_error_place(log, output, sources)
            return got and (got['file'], got['line'], got['text'])
        inside = '(./main.tex (/usr/share/article.cls) (./sections/s.tex\n'
        self.assertEqual(place(inside + '! Undefined control sequence.\nl.1 one \\foo\n            {x}\n')[:2], ('sections/s.tex', 1))
        # noticed at the blank line after the paragraph: the line before it
        self.assertEqual(place(inside + '! Missing $ inserted.\n<inserted text> \nl.3 \n')[:2], ('sections/s.tex', 2))
        # after the file is closed, the error is in the one that reads it
        self.assertEqual(place(inside + ')\n! Undefined control sequence.\nl.5 \\foo\n')[:2], ('main.tex', 5))
        # a missing brace: where it opens, not where TeX noticed
        self.assertEqual(place('(./main.tex\nRunaway argument?\n{x more. \\par After. \n! File ended while scanning use of \\textbf .\n<*> main.tex\n'),
                         ('main.tex', 3, 'a closing brace } is missing after \\textbf'))
        self.assertEqual(place('(./main.tex\n! LaTeX Error: \\begin{itemize} on input line 2 ended by \\end{document}.\nl.5 \\end{document}\n')[:2], ('main.tex', 2))
        self.assertEqual(place('./sections/s.tex:4: Undefined control sequence.\nl.4 \\foo\n')[:2], ('sections/s.tex', 4))
        # in a package: no place in the paper
        self.assertEqual(place('(./main.tex (/usr/share/x.sty\n! Undefined control sequence.\nl.9 \\foo\n')[:2], (None, None))
        self.assertIn('r.bib', place('', "I couldn't open database file r.bib\n")[2])
        self.assertIsNone(place('all is well\n'))

    def test_metadata_saves_keep_the_version_they_replace(self):
        """Losing 20 authors to a wrong click is never final: every save keeps the old version."""
        md = server.metadata()['metadata']
        md['authors'] = [{'name': f'Author {i}', 'email': '', 'orcid': '', 'affiliations': []} for i in range(20)]
        self.assertEqual(self.post('/api/metadata', md)[0], 200)
        md2 = server.metadata()['metadata']
        md2['authors'] = []                          # the wrong click
        self.assertEqual(self.post('/api/metadata', md2)[0], 200)
        self.assertEqual(self.post('/api/metadata', md2)[0], 200)   # same again: no new backup
        status, hist = self.get('/api/metadata/history')
        self.assertEqual(status, 200)
        self.assertEqual([h['authors'] for h in hist], [20, 0])     # newest first
        status, back = self.get('/api/metadata/history/' + hist[0]['name'])
        self.assertEqual(status, 200)
        self.assertEqual(len(back['metadata']['authors']), 20)
        for bad in ('../metadata.json', '..%2Fmetadata.json', 'x.json', '20260101-000000.txt'):
            self.assertEqual(self.get('/api/metadata/history/' + bad)[0], 404, bad)

    def test_torture_repeated_saves_conflicts_and_history(self):
        """HTTP saves are atomic and history chains never diverge (seed is reproducible)."""
        seed = int(os.environ.get('TORTURE_BACKEND_SEED', '91731'))
        rng = random.Random(seed)
        expected = open(self.main, encoding='utf-8').read()
        count = int(os.environ.get('TORTURE_BACKEND_OPS', '80'))
        previous_hash = server.sha(expected)
        edits = ('João', r'\~ao', r'\protect\url{https://example.org/a?b=2}',
                 r'\cite{A}', 'A & B', '日本語', ' $\u03b1$ ', '\r\n')
        before_requests = server.BUILDER.requests
        for n in range(count):
            value = rng.choice(edits) + ' seed-' + str(seed) + '-' + str(n)
            new = expected.replace('\\end{document}', value + '\\end{document}')
            status, result = self.post('/api/save', {
                'name': 'main.tex', 'base': previous_hash, 'text': new, 'batch': 'run-' + str(n)})
            self.assertEqual(status, 200, (seed, n, result))
            self.assertEqual(result['hash'], server.sha(new), (seed, n))
            with open(self.main, encoding='utf-8', newline='') as actual:
                self.assertEqual(actual.read(), new, (seed, n))
            # An out-of-date editor must never win or create a history entry.
            stale, _ = self.post('/api/save', {
                'name': 'main.tex', 'base': previous_hash, 'text': expected})
            self.assertEqual(stale, 409, (seed, n))
            expected, previous_hash = new, result['hash']
        log = [e for e in server.history_entries() if e['name'] == 'main.tex']
        self.assertEqual(len(log), count)
        for left, right in zip(log, log[1:]):
            self.assertEqual(left['after'], right['before'], seed)
        self.assertEqual(log[-1]['after'], server.sha(expected))
        self.assertEqual(server.BUILDER.requests, before_requests + count)

    def test_torture_concurrent_saves_one_winner(self):
        """Two simultaneous saves from one base cannot silently overwrite each other."""
        count = int(os.environ.get('TORTURE_CONCURRENT_ROUNDS', '12'))
        rng = random.Random(7254)
        for n in range(count):
            source = open(self.main, encoding='utf-8').read()
            options = [source.replace('\\end{document}', label + '\\end{document}')
                       for label in (f'Writer A {n}-{rng.randrange(100000)}',
                                     f'Writer B {n}-{rng.randrange(100000)}')]
            base = server.sha(source)
            def write(text):
                return self.post('/api/save', {
                    'name': 'main.tex', 'base': base, 'text': text, 'batch': f'parallel-{n}'})
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(write, options))
            self.assertEqual(sorted(r[0] for r in results), [200, 409], (n, results))
            winner = options[next(i for i, r in enumerate(results) if r[0] == 200)]
            with open(self.main, encoding='utf-8') as current:
                self.assertEqual(current.read(), winner)

    def test_torture_save_rejects_outside_files_and_keeps_source(self):
        original = open(self.main, encoding='utf-8').read()
        for path in ('../outside.tex', '../../etc/passwd', '/tmp/outside.tex',
                     'missing.tex', '.paper-editor/history/evil.tex',
                     'main.tex/../../outside.tex', 'other.txt'):
            code, _ = self.post('/api/save', {
                'name': path, 'base': server.sha(original), 'text': 'LOST'})
            self.assertIn(code, (400, 409), path)
        with open(self.main, encoding='utf-8') as current:
            self.assertEqual(current.read(), original)

    def test_torture_failed_history_write_never_writes_manuscript(self):
        original = open(self.main, encoding='utf-8').read()
        # Save is refused if the previous version cannot be backed up safely.
        with mock.patch('server.history_put', side_effect=OSError('read-only archive')):
            status, result = self.post('/api/save', {
                'name': 'main.tex', 'base': server.sha(original), 'text': 'corrupt'})
        self.assertEqual(status, 500)
        self.assertIn('nothing was written', result['error'])
        self.assertEqual(open(self.main, encoding='utf-8').read(), original)

    def test_torture_metadata_saved_overrides_and_source_autodetection(self):
        tex = (r'\documentclass[conference]{IEEEtran}' + '\n'
               + r'\title{First version}\ifanon\author{\IEEEauthorblockN{Anonymous authors}}' + '\n'
               + r'\else\author{\IEEEauthorblockN{André Simão Prata}'
               + r'\IEEEauthorblockA{\textit{University of Porto}\\Porto, Portugal}}\fi' + '\n'
               + r'\begin{IEEEkeywords}cryptography, proof games\end{IEEEkeywords}' + '\n'
               + r'\begin{abstract}An initial abstract.\end{abstract}' + '\n'
               + r'\begin{document}\end{document}')
        with open(self.main, 'w', encoding='utf-8') as f:
            f.write(tex)
        info = server.metadata()['metadata']
        self.assertEqual(info['authors'][0]['name'], 'André Simão Prata')
        self.assertEqual(info['affiliations'][0]['city'], 'Porto')
        self.assertEqual(info['keywords'], ['cryptography', 'proof games'])
        # An unmodified form must store no overrides; the source stays authoritative.
        status, _ = self.post('/api/metadata', info)
        self.assertEqual(status, 200)
        p = os.path.join(server.STATE, 'metadata.json')
        self.assertEqual(json.load(open(p, encoding='utf-8')), {})
        changed_source = tex.replace('First version', 'Second version')
        with open(self.main, 'w', encoding='utf-8') as f:
            f.write(changed_source)
        self.assertEqual(server.metadata()['metadata']['title'], 'Second version')
        override = server.metadata()['metadata']
        override['running_title'] = 'Manual short title'
        status, _ = self.post('/api/metadata', override)
        self.assertEqual(status, 200)
        saved = json.load(open(p, encoding='utf-8'))
        self.assertEqual(saved, {'running_title': 'Manual short title'})
        with open(self.main, encoding='utf-8') as f:
            self.assertEqual(f.read(), changed_source)
        newer = changed_source.replace('Second version', 'Third version')
        with open(self.main, 'w', encoding='utf-8') as f:
            f.write(newer)
        fetched = server.metadata()['metadata']
        self.assertEqual(fetched['title'], 'Third version')
        self.assertEqual(fetched['running_title'], 'Manual short title')

    def test_save_validation_conflict_and_atomic_write(self):
        with open(self.main) as f:
            original = f.read()
        base = server.sha(original)
        code, result = self.post('/api/save', b'{')
        self.assertEqual(code, 400)
        self.assertIn('JSON', result['error'])

        updated = original.replace('Main', 'Updated')
        code, result = self.post('/api/save', {'name': 'main.tex', 'base': base, 'text': updated})
        self.assertEqual(code, 200)
        with open(self.main) as f:
            self.assertEqual(f.read(), updated)
        self.assertEqual(server.BUILDER.requests, 1)

        code, result = self.post('/api/save', {'name': 'main.tex', 'base': base, 'text': original})
        self.assertEqual(code, 409)
        self.assertIn('changed', result['error'])

        code, result = self.post('/api/backup', {'name': 'main.tex', 'text': updated})
        self.assertEqual(code, 200)
        backup = os.path.join(self.tmp, result['backup'])
        self.assertTrue(os.path.exists(backup))
        with open(backup) as f:
            self.assertEqual(f.read(), updated)

    def test_save_keeps_file_mode(self):
        os.chmod(self.main, 0o644)
        with open(self.main) as f:
            original = f.read()
        code, _ = self.post('/api/save', {'name': 'main.tex', 'base': server.sha(original), 'text': original + '%\n'})
        self.assertEqual(code, 200)
        self.assertEqual(os.stat(self.main).st_mode & 0o777, 0o644)
        self.assertEqual([f for f in os.listdir(self.tmp) if f.startswith('.editor-')], [])

    def test_switch_documents_keeps_state_directory(self):
        code, _ = self.post('/api/open', {'main': 'other.tex'})
        self.assertEqual(code, 200)
        self.assertEqual(server.STATE, os.path.abspath(self.state))
        self.assertEqual(server.PAPER, os.path.abspath(self.tmp))

    def test_switch_documents(self):
        code, result = self.post('/api/open', {'main': 'other.tex'})
        self.assertEqual(code, 200)
        self.assertEqual(result['main'], 'other.tex')
        code, result = self.post('/api/open', {'main': 'missing.tex'})
        self.assertEqual(code, 400)

    @mock.patch('server.choose_directory')
    def test_pick_directory_and_open_project(self, picker):
        picker.return_value = self.tmp
        code, result = self.post('/api/pick-directory', {})
        self.assertEqual(code, 200)
        self.assertEqual(result['path'], self.tmp)
        self.assertEqual(set(result['mains']), {'main.tex', 'other.tex'})
        code, result = self.post('/api/open-project', {'path': self.tmp, 'main': 'other.tex'})
        self.assertEqual(code, 200)
        self.assertEqual(result['main'], 'other.tex')

    def test_ieee_metadata_ignores_anonymous_author_branch(self):
        tex = (r'\documentclass[conference]{IEEEtran}' + '\n' +
               r'\ifanon\author{\IEEEauthorblockN{Anonymous authors}}' + '\n' +
               r'\else\author{\IEEEauthorblockN{André Simão Prata}' +
               r'\IEEEauthorblockA{\textit{University of Porto}\\Porto, Portugal}}\fi' + '\n' +
               r'\begin{IEEEkeywords}crypto, proofs\end{IEEEkeywords}')
        md = server.convert.extract(tex)
        self.assertEqual([a['name'] for a in md['authors']], ['André Simão Prata'])
        self.assertEqual(md['affiliations'][0]['city'], 'Porto')
        self.assertEqual(md['affiliations'][0]['country'], 'Portugal')
        self.assertEqual(md['keywords'], ['crypto', 'proofs'])

    def test_history_delete_selected_and_all_keeps_paper(self):
        with open(self.main) as f:
            original = f.read()
        server.history_record('one', 'main.tex', 'version one', 'version two')
        server.history_record('two', 'main.tex', 'version two', 'version three')
        self.assertEqual(len(server.history_entries()), 2)
        code, result = self.post('/api/history/delete', {'batch': 'one'})
        self.assertEqual(code, 200)
        self.assertEqual(result['removed'], 1)
        self.assertEqual(len(result['saves']), 1)
        self.assertEqual(result['saves'][0]['batch'], 'two')
        self.assertIsNone(server.history_get(server.sha('version one')))
        self.assertEqual(server.history_get(server.sha('version two')), 'version two')
        code, result = self.post('/api/history/delete', {'all': True})
        self.assertEqual(code, 200)
        self.assertEqual(result['removed'], 1)
        self.assertFalse(server.history_entries())
        self.assertIsNone(server.history_get(server.sha('version two')))
        with open(self.main) as f:
            self.assertEqual(f.read(), original)

    def test_history_delete_rejects_invalid_requests(self):
        for request in ({}, {'all': 'yes'}, {'batch': ''}, {'all': True, 'batch': 'one'}):
            status, _ = self.post('/api/history/delete', request)
            self.assertEqual(status, 400)

    def test_makefile_is_default_build_command(self):
        with open(os.path.join(self.tmp, 'Makefile'), 'w') as f:
            f.write('all:\n\t@true\n')
        builder = server.Builder.__new__(server.Builder)
        builder.need_build = False
        old_config = server.CONFIG
        server.CONFIG = {}
        try:
            self.assertEqual(builder.build_command()[0], 'latexmk')      # not allowed yet
            with mock.patch('features.realpapers.allowed', return_value=True):
                self.assertEqual(builder.build_command(), ['make'])
            server.CONFIG = {'build': ['custom-build']}
            self.assertEqual(builder.build_command(), ['custom-build'])
        finally:
            server.CONFIG = old_config

    def test_build_failure_is_reported(self):
        builder = server.Builder.__new__(server.Builder)
        builder.need_build = False
        builder.aux = {}
        builder.auxver = 1
        builder.state = {'state': 'idle', 'message': '', 'at': 0}
        builder.log = lambda message: None
        old_config = server.CONFIG
        server.CONFIG = {'build': [sys.executable, '-c', 'import sys; sys.exit(1)']}
        try:
            builder.build_once()
        finally:
            server.CONFIG = old_config
        self.assertEqual(builder.state['state'], 'error')
        self.assertIn('failed', builder.state['message'])

    def test_broken_hyperref_bookmarks_get_one_clean_retry(self):
        p = os.path.join(self.tmp, 'main.out')
        with open(p, 'w') as f:
            f.write('\\BOOKMARK{partial')
        builder = server.Builder.__new__(server.Builder)
        builder.need_build = False
        builder.aux = {}
        builder.auxver = 1
        builder.state = {'state': 'idle', 'message': '', 'at': 0}
        builder.log = lambda message: None
        config = server.CONFIG
        server.CONFIG = {'build': ['latexmk', '-pdf', 'main.tex']}
        failed = server.subprocess.CompletedProcess([], 12,
            stdout='! File ended while scanning use of \\@@BOOKMARK.', stderr='')
        success = server.subprocess.CompletedProcess([], 0, stdout='', stderr='')
        try:
            with mock.patch('server.run_tex', side_effect=[failed, success]) as run:
                builder.build_once()
        finally:
            server.CONFIG = config
        self.assertEqual(builder.state['state'], 'ok')
        self.assertEqual(run.call_count, 2)
        self.assertFalse(os.path.exists(p))
        self.assertTrue(os.listdir(os.path.join(server.CACHE, 'bad-aux')))

    def test_a_build_that_never_ends_is_stopped_with_all_it_started(self):
        """latexmk alone would be stopped, and the LaTeX it runs would go on."""
        note = os.path.join(self.tmp, 'pid')
        started = server.time.time()
        with self.assertRaises(server.subprocess.TimeoutExpired):
            server.run_tex(['sh', '-c', 'sleep 60 & echo $! > "$0"; wait', note], 1, dict(os.environ))
        self.assertLess(server.time.time() - started, 20)
        with open(note) as f:
            pid = int(f.read())
        for _ in range(50):
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                break
            server.time.sleep(0.1)
        else:
            self.fail('what the build started is still running')

    def test_a_build_ends_with_a_server_that_is_killed(self):
        """SIGKILL: nothing of the server runs any more, and LaTeX must still end."""
        note = os.path.join(self.tmp, 'pid')
        code = ('import os, sys, threading, time; sys.path.insert(0, sys.argv[1]); import server; '
                "run = lambda *c: server.run_tex(list(c), 60, dict(os.environ), cwd='/'); run('true'); "
                "threading.Thread(target=run, args=('sh', '-c', 'sleep 60 & echo $! > \"$0.new\"; mv \"$0.new\" \"$0\"; wait', sys.argv[2]), daemon=True).start(); "
                'time.sleep(60)')
        for sig in (signal.SIGKILL, signal.SIGTERM):
            srv = server.subprocess.Popen([sys.executable, '-c', code, os.path.dirname(os.path.abspath(server.__file__)), note])
            for _ in range(300):
                if os.path.exists(note):
                    break
                server.time.sleep(0.1)
            with open(note) as f:
                pid = int(f.read())
            os.unlink(note)
            server.time.sleep(0.3)
            os.kill(pid, 0)               # it runs
            srv.send_signal(sig)
            srv.wait()
            for _ in range(50):
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    break
                server.time.sleep(0.1)
            else:
                os.kill(pid, signal.SIGKILL)
                self.fail(f'after {sig!r} what the build started is still running')

    def test_a_file_named_twice_tex_keeps_its_ending(self):
        self.assertEqual(server.input_arg_for('a', 'notes.tex.tex'), 'notes.tex.tex')
        self.assertEqual(server.input_arg_for('a', 'notes.tex'), 'notes')

    def test_make_recovers_from_a_bbl_with_the_end_of_an_older_one(self):
        """Every build fails on such a file, whatever the author corrects."""
        end = '\\end{thebibliography}\n'
        bbl = '\\begin{thebibliography}{1}\n\\bibitem{a} A.\n' + end
        def write(name, text):
            with open(os.path.join(self.tmp, name), 'w') as f:
                f.write(text)
        write('Makefile', 'all:\n\ttrue\n')
        write('main.bbl', bbl + '\\bibitem{b} B.\n' + end)
        write('eprint.tex', 'x')
        write('eprint.aux', 'x')
        write('eprint.bbl', bbl)
        builder = server.Builder.__new__(server.Builder)
        builder.need_build = False
        builder.aux, builder.auxver, builder.log = {}, 1, lambda message: None
        builder.state = {'state': 'idle', 'message': '', 'at': 0}
        config = server.CONFIG
        server.CONFIG = {'build': ['make']}
        failed = server.subprocess.CompletedProcess([], 2, stdout='! LaTeX Error: Lonely \\item', stderr='')
        success = server.subprocess.CompletedProcess([], 0, stdout='', stderr='')
        try:
            with mock.patch('server.run_tex', side_effect=[failed, success]) as run, mock.patch('features.realpapers.answer', return_value=True):
                builder.build_once()
        finally:
            server.CONFIG = config
        self.assertEqual(builder.state['state'], 'ok')
        self.assertEqual(run.call_count, 2)
        self.assertEqual(run.call_args[0][0], ['make'])
        self.assertFalse(os.path.exists(os.path.join(self.tmp, 'main.bbl')))
        self.assertTrue(os.path.exists(os.path.join(self.tmp, 'eprint.bbl')), 'a sound one stays')

    def test_torture_conversion_preflight_output_isolation_and_overwrite(self):
        """A missing class must create no output; conversions go to a subdir."""
        original = server.read('main.tex')
        names = {'ieee': 'IEEEtran.cls', 'llncs': 'llncs.cls',
                 'iacrcc': 'iacrcc.cls', 'iacrtrans': 'iacrtrans.cls',
                 'acmart': 'acmart.cls', 'lipics': 'lipics-v2021.cls',
                 'article': 'article.cls'}
        # no TeX installation and none of the classes the editor bundles
        with mock.patch('server.shutil.which', return_value=None), mock.patch('server.CLASSES', self.tmp + '/no-classes'):
            for target, class_name in names.items():
                with self.subTest(target=target):
                    with self.assertRaisesRegex(ValueError, class_name.replace('.', r'\.')):
                        server.run_convert(target, False, 'output.tex', False)
                    self.assertFalse(os.path.isdir(os.path.join(self.tmp, 'converted', target)))
        calls = []
        def fake_run(args, **kwargs):
            calls.append((args, kwargs))
            if args[0] == 'kpsewhich':
                return server.subprocess.CompletedProcess(args, 0, stdout='/fake/latex/class.cls\n', stderr='')
            raise AssertionError('unexpected conversion subprocess: ' + repr(args))
        def fake_tex(args, timeout, env, keep=(), cwd=None):       # LaTeX runs through run_tex only
            calls.append((args, {'env': env, 'cwd': cwd}))
            return server.subprocess.CompletedProcess(args, 0, stdout='Done', stderr='')
        with mock.patch('server.shutil.which', return_value='/usr/bin/kpsewhich'):
            with mock.patch('server.subprocess.run', side_effect=fake_run), mock.patch('server.run_tex', side_effect=fake_tex):
                for target in names:
                    with self.subTest(target=target):
                        name = 'out-' + target + '.tex'
                        result = server.run_convert(target, False, name, False)
                        self.assertEqual(result['file'], os.path.join('converted', target, name))
                        self.assertTrue(result['built'])
                        converted = os.path.join(self.tmp, result['file'])
                        self.assertTrue(os.path.isfile(converted))
                        self.assertIn(r'\begin{document}', open(converted, encoding='utf-8').read())
                        with self.assertRaises(FileExistsError):
                            server.run_convert(target, False, name, False)
                root = server.run_convert('article', True, 'main-article.tex', False, root=True)
        self.assertEqual(root['file'], 'main-article.tex')
        self.assertTrue(os.path.isfile(os.path.join(self.tmp, 'main-article.tex')))
        self.assertEqual(server.read('main.tex'), original)
        latexmk = [(args, kw) for args, kw in calls if args[0] == 'latexmk']
        self.assertEqual(len(latexmk), len(names) + 1)
        for args, kw in latexmk:
            # the paper's folder first, named from where LaTeX runs: a full path would end up in the PDF
            first = kw['env']['TEXINPUTS'].split(':')[0]
            self.assertTrue(first.endswith('//') and not os.path.isabs(first), first)
            self.assertTrue(os.path.isdir(kw['cwd']))
            self.assertEqual(os.path.realpath(os.path.join(kw['cwd'], first)), os.path.realpath(self.tmp))

    def test_missing_class_does_not_write_converted_file(self):
        with mock.patch('server.shutil.which', return_value=None), mock.patch('server.CLASSES', self.tmp + '/no-classes'):
            with self.assertRaisesRegex(ValueError, 'iacrcc.cls is not installed'):
                server.run_convert('iacrcc', True, 'conversion.tex', False)
        self.assertFalse(os.path.exists(os.path.join(self.tmp, 'converted', 'iacrcc', 'conversion.tex')))

    def test_corrupt_aux_is_backed_up_and_retried_once(self):
        aux_path = os.path.join(self.tmp, 'main.aux')
        with open(aux_path, 'w') as out:
            out.write('\\newlabel{bad}{{1}')
        builder = server.Builder.__new__(server.Builder)
        builder.need_build = False
        builder.aux = {}
        builder.auxver = 1
        builder.state = {'state': 'idle', 'message': '', 'at': 0}
        builder.log = lambda message: None
        old_config = server.CONFIG
        server.CONFIG = {'build': ['latexmk', '-pdf', 'main.tex']}
        failed = server.subprocess.CompletedProcess([], 1,
            stdout='! File ended while scanning use of \\@newl@bel.', stderr='')
        passed = server.subprocess.CompletedProcess([], 0, stdout='', stderr='')
        try:
            with mock.patch('server.run_tex', side_effect=[failed, passed]) as run:
                builder.build_once()
        finally:
            server.CONFIG = old_config
        self.assertEqual(builder.state['state'], 'ok')
        self.assertEqual(builder.auxver, 2)
        self.assertEqual(run.call_count, 2)
        self.assertIn('-g', run.call_args.args[0])
        self.assertTrue(os.listdir(os.path.join(server.CACHE, 'bad-aux')))

    def test_aux_truncated_in_writefile_is_retried(self):
        builder = server.Builder.__new__(server.Builder)
        builder.need_build = False
        builder.aux = {}
        builder.auxver = 1
        builder.state = {'state': 'idle', 'message': '', 'at': 0}
        builder.log = lambda message: None
        old_config = server.CONFIG
        server.CONFIG = {'build': ['latexmk', '-pdf', 'main.tex']}
        failed = server.subprocess.CompletedProcess([], 1,
            stdout='! File ended while scanning use of \\@writefile.', stderr='')
        passed = server.subprocess.CompletedProcess([], 0, stdout='', stderr='')
        try:
            with mock.patch('server.run_tex', side_effect=[failed, passed]) as run:
                builder.build_once()
        finally:
            server.CONFIG = old_config
        self.assertEqual(builder.state['state'], 'ok')
        self.assertEqual(run.call_count, 2)

    def test_clean_build_sets_build_files_aside(self):
        for suffix in ('.aux', '.bbl', '.fdb_latexmk'):
            with open(os.path.join(self.tmp, 'main' + suffix), 'w') as out:
                out.write('x')
        builder = server.Builder.__new__(server.Builder)
        builder.need_build = False
        builder.log = lambda message: None
        builder.clean_files()
        for suffix in ('.aux', '.bbl', '.fdb_latexmk'):
            self.assertFalse(os.path.exists(os.path.join(self.tmp, 'main' + suffix)))
        self.assertTrue(os.path.isfile(os.path.join(self.tmp, 'main.tex')))
        kept = os.listdir(os.path.join(server.CACHE, 'clean'))
        self.assertEqual(len(kept), 1)

    def test_main_with_documentclass_in_an_input_and_a_wrapper_edition(self):
        folder = os.path.join(self.tmp, 'split')
        os.makedirs(os.path.join(folder, 'sections'))
        files = {
            'preamble.tex': '\\documentclass{article}\n',
            'main.tex': '\\input{preamble}\n\\begin{document}\n\\input{sections/a}\n\\end{document}\n',
            'main-mobile.tex': '% \\documentclass{x} \\begin{document}\n\\def\\mobile{1}\n\\input{main.tex}\n',
            'macros.tex': '\\newcommand\\x{y}\n',
            'sections/a.tex': 'Text.\n',
        }
        for name, text in files.items():
            with open(os.path.join(folder, name), 'w') as out:
                out.write(text)
        os.utime(os.path.join(folder, 'main.tex'), (1, 1))
        with open(os.path.join(folder, 'main-mobile.pdf'), 'w') as out:
            out.write('x')   # the wrapper built last still comes second
        self.assertEqual(server.find_mains(folder), ['main.tex', 'main-mobile.tex'])
        os.remove(os.path.join(folder, 'main.tex'))
        self.assertEqual(server.find_mains(folder), [])

    def test_class_chosen_in_an_if_of_an_input_preamble(self):
        folder = os.path.join(self.tmp, 'editions')
        os.makedirs(folder)
        files = {
            'preamble.tex': '\\newif\\ifmobile\n\\ifdefined\\swapmobile\\mobiletrue\\else\\mobilefalse\\fi\n'
                            '\\ifmobile\n  \\documentclass[12pt]{article}\n\\else\n  \\documentclass[conference]{IEEEtran}\n\\fi\n',
            'main.tex': '\\input{preamble}\n\\title{Two Editions}\n\\begin{document}\n\\maketitle\nText.\n\\end{document}\n',
            'main-mobile.tex': '\\def\\swapmobile{1}\n\\input{main.tex}\n',
        }
        for name, text in files.items():
            with open(os.path.join(folder, name), 'w') as out:
                out.write(text)
        server.open_paper(os.path.join(folder, 'main.tex'), None, self.state)
        self.assertEqual(server.docclass(), 'IEEEtran/conference')
        self.assertEqual(server.metadata()['extracted']['source_class'], 'IEEEtran')
        self.assertEqual(server.metadata()['extracted']['title'], 'Two Editions')
        server.open_paper(os.path.join(folder, 'main-mobile.tex'), None, self.state)
        self.assertEqual(server.docclass(), 'article/12pt')
        self.assertEqual(server.metadata()['extracted']['title'], 'Two Editions')
        with self.assertRaisesRegex(ValueError, 'open main.tex and convert that'):
            server.run_convert('article', False, 'x.tex', True)

    def test_active_tex_decides_only_what_it_can(self):
        t = server.convert.active_tex
        self.assertEqual(t('\\iftrue A\\else B\\fi').replace(' ', ''), '\\iftrueA\\else\\fi')
        self.assertIn('B', t('\\iffalse A\\else B\\fi'))
        self.assertNotIn('A', t('\\iffalse A\\else B\\fi'))
        both = t('\\ifpdf A\\else B\\fi')
        self.assertIn('A', both); self.assertIn('B', both)
        nested = t('\\newif\\ifdraft \\drafttrue\\ifdraft \\ifnum1=1 C\\else D\\fi\\else E\\fi')
        self.assertIn('C', nested); self.assertIn('D', nested); self.assertNotIn('E', nested)
        self.assertNotIn('U', t('\\def\\foo{}\\ifx\\foo\\undefined U\\else V\\fi'))
        self.assertNotIn('V', t('\\ifx\\foo\\undefined U\\else V\\fi'))
        self.assertNotIn('W', t('\\iffalse \\def\\y{} \\fi \\ifdefined\\y W\\fi'))

    def test_clean_build_of_a_main_in_a_subfolder(self):
        os.makedirs(os.path.join(self.tmp, 'sub'))
        shutil.copy(self.main, os.path.join(self.tmp, 'sub', 'main.tex'))
        server.open_paper(os.path.join(self.tmp, 'sub', 'main.tex'), self.tmp, self.state)
        with open(os.path.join(self.tmp, 'sub', 'main.aux'), 'w') as out:
            out.write('x')
        builder = server.Builder.__new__(server.Builder)
        builder.need_build = False
        builder.log = lambda message: None
        builder.clean_files()
        self.assertFalse(os.path.exists(os.path.join(self.tmp, 'sub', 'main.aux')))

    def test_online_bib_entities_are_escaped_inside_the_value(self):
        bib = server.format_bib('@article{x, title = "A &amp; B", journal={J &amp; K}, year=2020}', 'k')
        self.assertIn('title = "A \\& B",', bib)
        self.assertIn('journal = {J \\& K},', bib)

    def test_desktop_entry_matches_the_electron_window_and_is_refreshed(self):
        data = os.path.join(self.tmp, 'data')
        with mock.patch.dict(os.environ, {'XDG_DATA_HOME': data}):
            entry = os.path.join(data, 'applications', 'crypto-paper-reviewer.desktop')
            os.makedirs(os.path.dirname(entry))
            with open(entry, 'w') as f:
                f.write('[Desktop Entry]\nStartupWMClass=chrome-paper-reviewer.localhost__-Default\n')   # an older version's
            server.refresh_desktop_entry()
            text = open(entry).read()
            self.assertIn('StartupWMClass=crypto-paper-reviewer\n', text)
            alias = open(os.path.join(data, 'applications', 'crypto-paper-reviewer-x11.desktop')).read()
            self.assertIn('StartupWMClass=chrome-paper-reviewer.localhost__-Default', alias)
            self.assertIn('NoDisplay=true', alias)

    def test_app_window_takes_the_zoom_the_editor_had_once(self):
        src = os.path.join(self.tmp, 'their', 'Preferences')
        os.makedirs(os.path.dirname(src))
        with open(src, 'w') as f:
            json.dump({'partition': {'per_host_zoom_levels': {'x': {'127.0.0.1': {'zoom_level': 1.22, 'last_modified': '1'}}}}}, f)
        prof = os.path.join(self.tmp, 'prof')
        self.assertEqual(server.carry_zoom(prof, [src]), 1.22)
        prefs = json.load(open(os.path.join(prof, 'Default', 'Preferences')))
        self.assertEqual(prefs['partition']['per_host_zoom_levels']['x'][server.APP_HOST]['zoom_level'], 1.22)
        self.assertIsNone(server.carry_zoom(prof, [src]))            # once: a zoom chosen since is kept
        os.symlink('host-1', os.path.join(prof, 'SingletonLock'))
        self.assertIsNone(server.carry_zoom(os.path.join(prof), [src]))   # never while it runs

    @mock.patch('server.shutil.which', return_value='/usr/bin/google-chrome')
    @mock.patch('server.subprocess.Popen')
    def test_app_window_uses_its_own_host_and_profile(self, popen, which):
        with mock.patch.dict(os.environ, {'XDG_CONFIG_HOME': os.path.join(self.tmp, 'cfg'), 'XDG_DATA_HOME': os.path.join(self.tmp, 'data')}):
            server.open_browser('http://127.0.0.1:9123/', 'chrome-app')
        args = popen.call_args[0][0]
        self.assertIn('--app=http://paper-reviewer.localhost:9123/', args)
        self.assertTrue(any(a.startswith('--user-data-dir=') and a.endswith('chrome-profile') for a in args), args)

    def test_multiline_aux_labels_are_not_truncated(self):
        data = ('\\newlabel{thm:one}{{1}{2}{A long title\ncontinued}{theorem.1}{}}\n'
                '\\bibcite{a}{{12}{2026}}\n'
                '\\newlabel{broken}{{1}{2}')
        with mock.patch('server.aux_text', return_value=data):
            definitions = server.aux_label_lines()
        self.assertEqual(len(definitions), 2)
        self.assertIn('continued}{theorem.1}', definitions[0])
        self.assertIn('\\bibcite{a}{{12}{2026}}', definitions[1])

    @unittest.skipUnless(shutil.which('latexmk') and shutil.which('pdftoppm'), 'needs latexmk and pdftoppm')
    def test_figures_with_a_locked_pagestyle_and_a_parent_relative_input(self):
        """iacrcc makes \\pagestyle an error; ../ paths resolve from the paper's folder."""
        paper = os.path.join(self.tmp, 'paper')
        os.makedirs(paper)
        with open(os.path.join(self.tmp, 'snippet.tex'), 'w') as f:
            f.write('Shared snippet.\n')
        with open(os.path.join(paper, 'locked.cls'), 'w') as f:
            f.write('\\LoadClass{article}\n\\def\\pagestyle#1{\\ClassError{locked}{no pagestyle}{}}\n')
        main = os.path.join(paper, 'main.tex')
        with open(main, 'w') as f:
            f.write('\\documentclass{locked}\n\\begin{document}\nText.\n'
                    '\\begin{figure}\\input{../snippet}\\caption{C}\\label{f}\\end{figure}\n\\end{document}\n')
        server.open_paper(main, state=os.path.join(paper, '.state'))
        logs = []
        server.build_figures(logs.append)
        self.assertIn('figures: rendered 1/1', logs, logs)
        self.assertEqual(sorted(os.listdir(paper)), ['.state', 'locked.cls', 'main.tex'])

    def test_the_engine_a_paper_is_written_for(self):
        """pdfLaTeX unless the paper needs another; a preamble that asks which
        engine runs works with pdfLaTeX."""
        main = os.path.join(self.tmp, 'main.tex')
        for pre, engine in (
                ('', 'pdf'),
                ('\\usepackage{fontspec}\n', 'xe'),
                ('\\usepackage{luacode}\n', 'lua'),
                ('% !TeX program = lualatex\n', 'lua'),
                ('\\usepackage{iftex}\n\\ifPDFTeX\\else\\usepackage{fontspec}\\fi\n', 'pdf'),
                ('\\ifx\\directlua\\undefined\n\\else\n\\usepackage{fontspec}\n\\fi\n', 'pdf'),
                ('\\ifx\\undefined\\XeTeXversion\\else\\usepackage{fontspec}\\fi\n', 'pdf'),
                ('\\ifdefined\\directlua\\usepackage{fontspec}\\fi\n', 'pdf'),
                ('\\makeatletter\\@ifundefined{directlua}{}{\\usepackage{fontspec}}\n', 'pdf'),
                ('\\usepackage{fontspec}\n\\directlua{x = 1}\n', 'lua')):
            with open(main, 'w') as f:
                f.write('\\documentclass{article}\n' + pre + '\\begin{document}\nText.\n\\end{document}\n')
            server.open_paper(main, state=os.path.join(self.tmp, '.state'))
            self.assertEqual(server.tex_engine(), engine, pre)

    @mock.patch('server.shutil.which', return_value='/usr/bin/google-chrome')
    @mock.patch('server.subprocess.Popen')
    def test_chrome_app_launch(self, popen, which):
        cfg = os.path.join(self.tmp, 'cfg')
        with mock.patch.dict(os.environ, {'XDG_CONFIG_HOME': cfg, 'XDG_DATA_HOME': os.path.join(self.tmp, 'data')}):
            server.open_browser('http://127.0.0.1:8765/', 'chrome-app')
        popen.assert_called_once_with(
            ['/usr/bin/google-chrome', '--app=http://paper-reviewer.localhost:8765/', '--class=crypto-paper-reviewer',
             '--user-data-dir=' + os.path.join(cfg, 'paper-editor', 'chrome-profile'), '--no-first-run',
             '--no-default-browser-check'],
            stdout=server.subprocess.DEVNULL, stderr=server.subprocess.DEVNULL)


from tests.repair_test import RepairTest  # noqa: E402,F401  (run with these)


if __name__ == '__main__':
    unittest.main()
