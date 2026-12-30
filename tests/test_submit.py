#!/usr/bin/env python3
"""The check before a submission and the source archive (features/submit.py),
on a paper that is built here with latexmk."""
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import server  # noqa: E402
import features.submit as submit  # noqa: E402

FILLER = 'The adversary makes at most $q$ queries to its oracle and then guesses a bit, which is a common game. ' * 9 + '\n\n'
MAIN = r'''\documentclass{llncs}
\usepackage{amsmath,graphicx,hyperref}
\usepackage{geometry} % Ann says: smaller margins
\hypersetup{pdfauthor={Ann Example}}
\setlength{\textfloatsep}{4pt}
% /home/ann/papers/secret
\begin{document}
\title{A Paper}
\author{Ann Example\inst{1}}
\institute{University of Somewhere\\ \email{ann@somewhere.edu}}
\maketitle
\begin{abstract}An abstract.\end{abstract}
\section{Introduction}
In our previous work~\cite{Known}, we built a scheme. See \cite{Missing} and Section~\ref{sec:gone}.
\todo{write this}\vspace{-3mm}
The code is at \url{https://github.com/annex/scheme}.
\input{sections/body}
\begin{comment}
A private remark of Ann.
\end{comment}
\subsubsection*{Acknowledgements.} Supported by the ERC grant agreement No.~101234567.
\bibliographystyle{splncs04}
\bibliography{refs}
\appendix
\section{Proofs}
@FILLER@
\end{document}
Notes after the end by Ann Example.
'''.replace('@FILLER@', FILLER * 5)
BODY = '\\section{Games}\n' + FILLER * 8 + 'A line % with a comment\nthat goes on, 100\\% sure.\n% alone\nThe last words of the body.\n'
REFS = '@article{Known, author={Ann Example}, title={A Known Paper}, journal={J}, year={2020}, file={/home/ann/Zotero/x.pdf}}\n'


class Handler:
    def send(self, status, body, ctype=''):
        self.status, self.body = status, body
        return self


def ask(fn, req):
    return fn(Handler(), req)


class SubmitTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='pe-submit-')
        cls.paper = os.path.join(cls.tmp, 'paper')
        os.makedirs(os.path.join(cls.paper, 'sections'))
        head = MAIN.replace(r'\usepackage{geometry}', r'\newcommand{\todo}[1]{}\usepackage{comment}\usepackage{geometry}')
        for name, text in {'main.tex': head, 'sections/body.tex': BODY, 'refs.bib': REFS, 'unused.tex': 'x', 'notes.txt': 'x'}.items():
            with open(os.path.join(cls.paper, name), 'w', encoding='utf-8') as f:
                f.write(text)
        subprocess.run(['latexmk', '-norc', '-pdf', '-synctex=1', '-interaction=nonstopmode', 'main.tex'], cwd=cls.paper, capture_output=True, timeout=120)
        cls.recent = mock.patch.object(server, 'RECENT_FILE', os.path.join(cls.tmp, 'config', 'recent.json'))
        cls.recent.start()
        server.open_paper(os.path.join(cls.paper, 'main.tex'))
        submit.server = server

    @classmethod
    def tearDownClass(cls):
        cls.recent.stop()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def check(self, venue='eurocrypt-2027', **k):
        h = ask(submit.check, {'venue': venue, **k})
        self.assertEqual(h.status, 200, h.body)
        return h.body

    def archive(self, **k):
        h = ask(submit.archive, {'venue': 'eurocrypt-2027', **k})
        self.assertEqual(h.status, 200, h.body)
        for _ in range(600):
            job = submit.shown_job()
            if job['state'] != 'running':
                return job
            time.sleep(.1)
        self.fail('the archive takes too long')

    def test_every_shipped_venue_has_sound_rules_a_source_and_a_date(self):
        with open(submit.SHIPPED, encoding='utf-8') as f:
            shipped = json.load(f)['venues']
        self.assertEqual(len({v['id'] for v in shipped}), len(shipped))
        for v in shipped:
            self.assertEqual(submit.check_rules(v), '', v['id'])
            self.assertRegex(v['source'], r'^https://')
            if v['read']:
                self.assertRegex(v['read'], r'^\d{4}-\d\d-\d\d$')
            else:                # nobody read the page: no rule may look confirmed
                self.assertIn('pages', v['unconfirmed'])
                self.assertIn('anonymous', v['unconfirmed'])
            self.assertLessEqual(set(v.get('unconfirmed', [])), set(v), v['id'])

    def test_pages_without_the_references_and_the_appendix(self):
        r = self.check()
        text = submit.pdf_texts(os.path.join(self.paper, 'main.pdf'))
        last = max(p for p, t in enumerate(text, 1) if 'last words of the body' in re.sub(r'\s+', ' ', t) or 'Acknowledgements' in t)
        fill = r['pages'].pop('filled')
        self.assertEqual(r['pages'], {'total': len(text), 'counted': last, 'about': False})
        self.assertTrue(last - 1 < fill <= last, fill)
        self.assertGreater(len(text), last, 'the appendix has pages of its own')
        with mock.patch.object(submit, 'sync_lines', lambda: {}):
            about = self.check()['pages']
        self.assertEqual((about['counted'], about['about']), (last, True), 'the same by the headings')
        with mock.patch.object(submit, 'venues', lambda: [{'id': 'x', 'name': 'X', 'pages': 1, 'not_counted': ['references', 'appendices']}]):
            f = next(f for f in self.check('x')['findings'] if f['kind'] == 'pages')
        self.assertEqual(f['page'], 2)
        self.assertEqual(f['places'][0]['file'], 'sections/body.tex')

    def test_what_is_wrong_is_found_with_its_place(self):
        r = self.check()
        kinds = {}
        for f in r['findings']:
            kinds.setdefault(f['kind'], []).append(f)
        for kind in ('name', 'acknowledgements', 'self', 'link', 'pdf-author', 'package', 'length', 'negative', 'numbers',
                     'undefined', 'todo', 'comments', 'comment-path', 'after-end'):
            self.assertIn(kind, kinds)
        raw = server.read('main.tex')
        at = lambda k: raw[kinds[k][0]['places'][0]['at']:kinds[k][0]['places'][0]['end']]
        self.assertEqual(at('link'), 'https://github.com/annex/scheme')
        self.assertTrue(at('self').startswith('our previous work'))
        self.assertEqual(at('negative'), r'\vspace{-3mm')
        self.assertEqual({f['id'].split(':', 1)[1] for f in kinds['undefined']}, {'Citation Missing', 'Reference sec:gone'})
        names = {n for f in kinds['name'] for n in re.findall('“(.*?)”', f['text'])}
        self.assertEqual(names, {'Ann Example', 'University of Somewhere', 'ann@somewhere.edu'})

    def fixed(self, f, files=None):
        """The texts with the correction of a finding, as the page makes them (no signs beyond 16 bits here)."""
        out = {}
        for e in sorted(f['fix']['edits'], key=lambda e: -e['at']):
            t = out.get(e['file']) or (files or {}).get(e['file']) or server.read(e['file'])
            self.assertEqual(t[e['at']:e['end']], e['was'])
            out[e['file']] = t[:e['at']] + e['to'] + t[e['end']:]
        return out

    def test_acknowledgements_and_grants_are_found_in_every_file(self):
        body = BODY + '\\paragraph{Acknowledgements.} We thank Bob. Supported by grant No.~7654321.\n\n\\section{After}\nText.\n'
        r = self.check(files={'sections/body.tex': body})
        found = {f['text'] + ', ' + f['places'][0]['file']: f for f in r['findings'] if f['kind'] == 'acknowledgements'}
        self.assertEqual(set(found), {'The acknowledgements name a grant, main.tex', 'The acknowledgements name a grant, sections/body.tex'})
        x = found['The acknowledgements name a grant, sections/body.tex']['fix']['leave'][0]
        self.assertEqual(body[x['at']:x['end']], body[body.index('\\paragraph'):body.index('\\section{After}')])
        self.assertFalse([f for f in r['findings'] if f['kind'] == 'grant'], 'they go with the acknowledgements')
        r = self.check(files={'sections/body.tex': BODY + 'This was supported by grant No.~7654321. We thank Bob for it.\n'})
        said = [(f['kind'], f['places'][0]['file']) for f in r['findings'] if f['kind'] in ('grant', 'thanks')]
        self.assertEqual(sorted(said), [('grant', 'sections/body.tex'), ('thanks', 'sections/body.tex')])
        raw = server.read('main.tex'); a = raw.index('\\subsubsection*{Ack'); b = raw.index('\\bibliographystyle')
        r = self.check(files={'main.tex': raw + ' '}, out={'main.tex': [[a, b]]})
        self.assertFalse([f for f in r['findings'] if f['kind'] == 'acknowledgements'], 'left out, though the old PDF still prints them')

    def test_the_corrections_change_only_their_words(self):
        raw = server.read('main.tex')
        of = lambda r, kind: next((f for f in r['findings'] if f['kind'] == kind), None)
        r = self.check()
        new = self.fixed(of(r, 'numbers'))['main.tex']
        self.assertEqual(new, raw.replace('\\begin{document}', '\\pagestyle{plain}\n\\begin{document}'))
        self.assertIsNone(of(self.check(files={'main.tex': new}), 'numbers'))
        self.assertEqual(self.fixed(of(r, 'negative'))['main.tex'], raw.replace('\\vspace{-3mm}', ''))
        two = raw.replace('See \\cite', 'See \\vspace{-1mm} \\cite').replace('\\appendix\n', '\\appendix\n  \\vspace*{-2pt}\n')
        f = of(self.check(files={'main.tex': two}), 'negative')
        self.assertEqual(f['fix']['label'], 'Take them out')
        self.assertEqual(self.fixed(f, {'main.tex': two})['main.tex'], raw.replace('\\vspace{-3mm}', ''))
        self.assertIsNone(of(self.check(files={'main.tex': two.replace('See ', 'See \\vskip -2pt ')}), 'negative')['fix'], 'not for all of them, so for none')
        with mock.patch.object(submit, 'venues', lambda: [{'id': 'x', 'name': 'X', 'classes': ['llncs'], 'options': ['a4paper'], 'line_numbers': True}]):
            for head, want in (('{llncs}', '[a4paper]{llncs}'), ('[runningheads]{llncs}', '[runningheads,a4paper]{llncs}'), ('[]{llncs}', '[a4paper]{llncs}')):
                t = raw.replace('\\documentclass{llncs}', '\\documentclass' + head)
                r = self.check('x', files={'main.tex': t})
                self.assertEqual(self.fixed(of(r, 'option'), {'main.tex': t})['main.tex'], raw.replace('\\documentclass{llncs}', '\\documentclass' + want))
            self.assertIn('\\usepackage{lineno}\n\\linenumbers\n\\begin{document}', self.fixed(of(self.check('x'), 'lines'))['main.tex'])

    def test_a_style_beside_the_paper_that_names_an_author(self):
        style = os.path.join(self.paper, 'own.sty')
        with open(style, 'w') as f:
            f.write('% by Ann Example\n')
        with open(os.path.join(self.paper, 'main.fls')) as f:
            was = f.read()
        try:
            with open(os.path.join(self.paper, 'main.fls'), 'w') as f:
                f.write(was + 'INPUT own.sty\n')
            r = self.check()
            self.assertEqual(r['others'], 1)
            self.assertEqual([f['text'].split(':')[0] for f in r['findings'] if f['kind'] == 'other-file'], ['own.sty, line 1'])
        finally:
            os.remove(style)
            with open(os.path.join(self.paper, 'main.fls'), 'w') as f:
                f.write(was)

    def test_the_archive_leaves_out_what_the_other_version_prints(self):
        raw = server.read('main.tex')
        ack = raw[raw.index('\\subsubsection*{Ack'):raw.index('\\bibliographystyle')]
        new = raw.replace(ack, '\\ifanon\\else\n' + ack + '\\fi\n').replace('\\begin{document}', '\\newif\\ifanon\\anontrue\n\\begin{document}')
        a = new.index('\\ifanon\\else') + len('\\ifanon\\else')
        job = self.archive(files={'main.tex': new}, out={'main.tex': [[a, new.index('\\fi\n', a)]]})
        self.assertEqual((job['state'], job['proof']), ('done', 'ok'), job['message'])
        with zipfile.ZipFile(job['path']) as z:
            main = z.read('main.tex').decode()
        self.assertIn('\\ifanon\\else\n\\fi', main)
        self.assertNotIn('101234567', main)
        self.assertFalse([x for x in job['leaks'] if 'funding' in x['text'] or 'acknowledgements' in x['text']])
        self.assertIn('what only the other version of the paper prints is left out', job['notes'])

    def test_a_venue_with_names_has_no_anonymity_findings(self):
        self.assertFalse([f for f in self.check('eurocrypt-2027-final')['findings'] if f['group'] == 'anonymity'])

    def test_texts_not_saved_and_left_out_parts(self):
        raw = server.read('main.tex')
        a = raw.index('In our previous'); b = raw.index('See \\cite')
        r = self.check(out={'main.tex': [[a, b]]})
        self.assertFalse([f for f in r['findings'] if f['kind'] == 'self'], 'text of another version')
        r = self.check(files={'main.tex': raw.replace('\\begin{document}', '\\pagestyle{plain}\\begin{document}')})
        self.assertFalse([f for f in r['findings'] if f['kind'] == 'numbers'])
        self.assertTrue(r['old'])
        for bad in ({'files': {'../x.tex': 'a'}}, {'files': {'/etc/x.tex': 'a'}}, {'files': []}, {'out': {'main.tex': [[1]]}}):
            self.assertEqual(ask(submit.check, {'venue': 'cic', **bad}).status, 400, bad)

    def test_places_count_as_javascript_does(self):
        raw = '𝔸𝔹 ' + server.read('sections/body.tex') + '\\todo{x}'
        f = next(f for f in self.check(files={'sections/body.tex': raw})['findings'] if f['kind'] == 'todo' and f['places'][0]['file'] != 'main.tex')
        self.assertEqual(f['places'][0]['at'], raw.index('\\todo') + 2)

    def test_the_archive_holds_what_is_needed_and_builds_to_the_same_pdf(self):
        before = {n: server.read(n) for n in ('main.tex', 'sections/body.tex', 'refs.bib')}
        job = self.archive()
        self.assertEqual((job['state'], job['proof']), ('done', 'ok'), job['message'])
        with zipfile.ZipFile(job['path']) as z:
            self.assertEqual({n for n in z.namelist() if not n.endswith(('.cls', '.bst', '.clo'))}, {'main.tex', 'main.bbl', 'refs.bib', 'sections/body.tex'})
            main, body = z.read('main.tex').decode(), z.read('sections/body.tex').decode()
            self.assertEqual({i.date_time for i in z.infolist()}, {(1980, 1, 1, 0, 0, 0)})
        for gone in ('Ann says', '/home/ann', 'private remark', 'Notes after'):
            self.assertNotIn(gone, main)
        self.assertIn('A line %\nthat goes on, 100\\% sure.\nThe last words', body)
        self.assertTrue(any(x['file'] == 'main.tex' and 'Ann Example' in x['text'] for x in job['leaks']), 'the author is still named')
        self.assertTrue(any(x['file'] == 'refs.bib' and '/home/ann' in x['text'] for x in job['leaks']))
        self.assertEqual(before, {n: server.read(n) for n in before})
        self.assertFalse(os.path.exists(submit.JOBS[(server.STATE, server.MAIN)]['work']), 'nothing left behind')

    def test_an_archive_asked_for_during_a_build_has_all_files(self):
        base = os.path.join(self.paper, 'main')
        with open(base + '.fls', encoding='utf-8') as f:
            whole = f.read()
        half = whole[:whole.index('sections/body.tex')].rsplit('\n', 1)[0] + '\n'
        now, stat = time.time(), os.stat(base + '.pdf')
        try:
            # LaTeX of another program is in the middle: the list is new, the PDF is the last one
            with open(base + '.fls', 'w', encoding='utf-8') as f:
                f.write(half)
            os.utime(base + '.pdf', (now - 60, now - 60))
            for n in ('main.tex', 'sections/body.tex', 'refs.bib'):
                os.utime(os.path.join(self.paper, n), (now - 90, now - 90))
            job = self.archive()
            self.assertEqual((job['state'], job['proof']), ('done', 'ok'), job['message'])
            with zipfile.ZipFile(job['path']) as z:
                self.assertIn('sections/body.tex', z.namelist())
            # our own build: the archive waits for it
            class Builder:
                state, wanted = {'state': 'running'}, threading.Event()
            def end():
                with open(base + '.fls', 'w', encoding='utf-8') as f:
                    f.write(whole)
                os.utime(base + '.pdf')
                Builder.state = {'state': 'ok'}
            with mock.patch.object(server, 'BUILDER', Builder()):
                Builder.state = {'state': 'running'}
                threading.Timer(1.5, end).start()
                job = self.archive()
            self.assertEqual((job['state'], job['proof']), ('done', 'ok'), job['message'])
            with zipfile.ZipFile(job['path']) as z:
                self.assertIn('sections/body.tex', z.namelist())
        finally:
            with open(base + '.fls', 'w', encoding='utf-8') as f:
                f.write(whole)
            os.utime(base + '.pdf', (now, now))

    def test_a_folder_copied_after_its_last_build(self):
        """The files of the build name the old folder: the pages, the places in the PDF and the archive are those of the copy."""
        from features import pdfview
        copy = os.path.join(self.tmp, 'a copy')
        shutil.copytree(self.paper, copy)
        was, places = self.check()['pages'], pdfview.places()
        self.assertFalse(server.built_elsewhere())
        try:
            server.open_paper(os.path.join(copy, 'main.tex'))
            server._pages['stamp'] = None
            self.assertTrue(server.built_elsewhere())
            self.assertEqual(self.check()['pages'], was)
            self.assertGreater(was['counted'], 0)
            self.assertEqual(pdfview.places(), places)
            self.assertIn('sections/body.tex', server.synctex_pages())
            job = self.archive()
            self.assertEqual((job['state'], job['proof']), ('done', 'ok'), job['message'])
            with zipfile.ZipFile(job['path']) as z:
                self.assertLessEqual({'main.tex', 'main.bbl', 'refs.bib', 'sections/body.tex'}, set(z.namelist()))
            # a build there begins afresh, and keeps the .bbl
            with mock.patch.object(server.threading, 'Thread'):
                b = server.Builder()
            b.log = lambda m: None
            b.need_build = True
            b.wanted.set()
            with mock.patch.object(b, 'figures', side_effect=[None, KeyboardInterrupt]), self.assertRaises(KeyboardInterrupt):
                b.loop()
            self.assertEqual(b.state['state'], 'ok', b.state)
            self.assertFalse(server.built_elsewhere(), 'the build files are those of this folder now')
            self.assertTrue(os.path.isfile(os.path.join(copy, 'main.bbl')))
        finally:
            server.open_paper(os.path.join(self.paper, 'main.tex'))

    def test_the_archive_of_a_converted_paper_has_its_bib(self):
        copy = os.path.join(self.tmp, 'converts')
        shutil.copytree(self.paper, copy)
        try:
            server.open_paper(os.path.join(copy, 'main.tex'))
            self.assertTrue(server.run_convert('llncs', False, 'x.tex', True)['built'])
            server.open_paper(os.path.join(copy, 'converted', 'llncs', 'x.tex'), cwd=copy, state=server.STATE)      # as its button "Open it in the editor"
            job = self.archive()
            self.assertEqual((job['state'], job['proof']), ('done', 'ok'), job['message'])
            self.assertFalse([n for n in job['notes'] if 'not found' in n], job['notes'])
            self.assertIn('refs.bib', [os.path.basename(f['name']) for f in job['files']])
        finally:
            server.open_paper(os.path.join(self.paper, 'main.tex'))

    def test_the_archive_with_comments_without_bib_and_with_edits(self):
        with mock.patch.object(submit, 'settings', lambda: {'venue': '', 'names': [], 'ignored': [], 'strip': False, 'bib': False}):
            raw = server.read('main.tex')
            record = ''.join(submit.convert.origin_record('Ann', raw + '\n'))
            job = self.archive(files={'main.tex': raw + '\n' + record})
        self.assertEqual((job['state'], job['proof']), ('done', 'ok'), job['message'])
        with zipfile.ZipFile(job['path']) as z:
            self.assertNotIn('refs.bib', z.namelist())
            main = z.read('main.tex').decode()
        self.assertIn('Ann says', main, 'comments stay when asked')
        self.assertNotIn('@paper-editor', main, 'the original never leaves')

    def test_an_archive_that_does_not_build_says_so(self):
        job = self.archive(files={'sections/body.tex': 'Text \\nosuchcommand.\n'})
        self.assertEqual(job['state'], 'error')
        self.assertIn('Undefined control sequence', job['message'])

    def test_comments_are_stripped_without_touching_code(self):
        s = submit.strip_comments
        self.assertEqual(s('a % b\nc'), 'a %\nc')
        self.assertEqual(s('a\n  % b\nc\n'), 'a\nc\n')
        self.assertEqual(s('a \\% b\\\\% c\nd'), 'a \\% b\\\\%\nd')
        self.assertEqual(s('% !TeX program = lualatex\n% x\nq'), '% !TeX program = lualatex\nq')
        for same in ('\\begin{lstlisting}\n% kept\n\\end{lstlisting}\n', '\\verb|% kept| x', '\\url{http://a.b/%20c} x', 'a%\nb', 'none'):
            self.assertEqual(s(same), same)
        self.assertEqual(s('a\n\\begin{comment}\nx % y\n\\end{comment}\nb\n'), 'a\nb\n')
        self.assertEqual(s('a\r\n% b\r\nc % d\r\ne'), 'a\r\nc %\r\ne')
        rnd = random.Random(4)
        parts = ['a', ' ', '\n', '%', '\\', '{', '}', '\\verb|%|', '\\begin{verbatim}', '\\end{verbatim}', '\\url{%a}', '\\end{document}', '\r\n', '\\begin{comment}', '\\end{comment}']
        for _ in range(4000):
            t = ''.join(rnd.choice(parts) for _ in range(rnd.randrange(1, 18)))
            once = s(t)
            self.assertEqual(s(once), once, repr(t))
            self.assertLessEqual(len(once), len(t) + 1)

    def test_parts_of_a_paper(self):
        def parts(text):
            t = '\\documentclass{article}\n\\begin{document}\n' + text + '\n\\end{document}\n'
            paper = submit.Paper({'main.tex': t})
            marks = submit.outline(paper)[0]['main.tex']
            return [submit.part_at(marks, i + 3) for i in range(text.count('\n') + 1)]
        self.assertEqual(parts('a\n\\section{References}\n[1] x\n\\section{Appendix A}\nb'), ['body', 'references', 'references', 'appendices', 'appendices'])
        self.assertEqual(parts('a\n\\section*{Ethical Considerations}\nb\n\\section{More}\nc'), ['body', 'ethics', 'ethics', 'body', 'body'])
        self.assertEqual(parts('a\n\\bibliography{x}\n\\section{Omitted things}\nb'), ['body', 'references', 'appendices', 'appendices'])
        self.assertEqual(parts('\\begin{acks}\nx\n\\end{acks}\ny'), ['acknowledgements', 'acknowledgements', 'body', 'body'])

    def test_a_file_above_the_folder_is_refused(self):
        above = os.path.join(self.tmp, 'above.tex')
        with open(above, 'w') as f:
            f.write('Above.\n')
        job = self.archive(files={'sections/body.tex': 'Text. \\input{../above}\n'})
        self.assertEqual(job['state'], 'error')
        self.assertIn('outside its folder', job['message'])

    def test_a_macro_above_the_folder_is_refused_and_a_bib_left_out(self):
        os.makedirs(os.path.join(self.tmp, 'shared'), exist_ok=True)
        for name, text in (('style.tex', 'Style.\n'), ('more.bib', REFS)):
            with open(os.path.join(self.tmp, 'shared', name), 'w') as f:
                f.write(text)
        job = self.archive(files={'sections/body.tex': 'Text. \\input{../shared/style}\n'})
        self.assertIn('outside its folder', job['message'])
        raw = server.read('main.tex')
        job = self.archive(files={'main.tex': raw.replace('{refs}', '{../shared/more}')})
        self.assertEqual((job['state'], job['proof']), ('done', 'ok'), job['message'])
        self.assertTrue(any('more.bib is outside' in n for n in job['notes']), job['notes'])
        self.assertFalse([f for f in job['files'] if f['name'].endswith('.bib')])

    def test_a_todo_in_a_definition_is_no_finding(self):
        t = ('\\documentclass{article}\n\\newcommand{\\tim}[1]{\\todo[inline]{Tim: #1}}\n\\def\\x#1{TODO #1}\n\\begin{document}\n'
             '\\NewDocumentCommand{\\ann}{m}{\\todo{#1}}\\newcommand\\bob{TODO}\n\\todo{real} and TODO\n\\end{document}\n')
        found = [f['text'] for f in self.check(files={'main.tex': t})['findings'] if f['kind'] == 'todo']
        self.assertEqual(found, ['To do: real', 'TODO in the text'])

    def test_a_failure_without_an_error_of_tex_says_what_it_can(self):
        r = subprocess.CompletedProcess([], 12, 'x\n!pdfTeX error: pdflatex (file a.pfb): cannot open\n ==> Fatal error occurred, no output PDF file produced!\n', '')
        self.assertIn('a.pfb): cannot open', server.tex_error(r))
        r = subprocess.CompletedProcess([], 12, 'x\npdflatex: a.pfb: cannot open ==> Fatal error occurred\n', 'Latexmk: Errors, so I did not complete making targets\n')
        self.assertIn('a.pfb: cannot open', server.tex_error(r))

    def test_rules_of_the_user(self):
        own = {'id': 'cic', 'name': 'My CiC', 'pages': 5}
        self.assertEqual(ask(submit.post_venue, {'rules': own}).status, 200)
        ask(submit.post_venue, {'rules': {'id': 'mine', 'name': 'Mine', 'pages': None}})
        by = {v['id']: v for v in submit.venues()}
        self.assertEqual((by['cic']['name'], by['cic']['own'], by['mine']['own']), ('My CiC', 'changed', 'added'))
        for bad in ({'id': '../x', 'name': 'x'}, {'id': 'x', 'name': ''}, {'id': 'x', 'name': 'x', 'pages': '12'}, {'id': 'x', 'name': 'x', 'source': 'javascript:x'},
                    {'id': 'x', 'name': 'x', 'not_counted': ['titles']}, 'x', None):
            self.assertEqual(ask(submit.post_venue, {'rules': bad}).status, 400, bad)
        for i in ('cic', 'mine'):
            ask(submit.post_venue, {'id': i, 'reset': True})
        self.assertEqual([v for v in submit.venues() if v['own']], [])


if __name__ == '__main__':
    unittest.main()
