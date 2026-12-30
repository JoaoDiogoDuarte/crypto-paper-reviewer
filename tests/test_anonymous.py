#!/usr/bin/env python3
"""The anonymous version of a paper: nothing that names the authors is printed
or passes without a word, in any file (features/anonymous.py)."""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zlib
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import convert  # noqa: E402
import server  # noqa: E402
from features import anonymous, submit  # noqa: E402

FRONT = {
    'llncs': '\\documentclass{llncs}\n\\usepackage{graphicx}\n@PRE@\\begin{document}\n\\title{On Games}\n\\author{Jo\\~{a}o Exemplo\\inst{1}\\thanks{Funded by grant XY-77.} \\and Ann Sm{\\o}rensen\\inst{2}}\n'
             '\\institute{Weizling Institute\\\\ \\email{ana@weizling.edu} \\and University of Nowhere}\n\\maketitle\n\\begin{abstract}We play.\\end{abstract}\n',
    'article': '\\documentclass{article}\n\\usepackage{graphicx}\n@PRE@\\title{On Games}\n\\author{Jo\\~ao Exemplo \\and Ann Sm\\o rensen}\n\\begin{document}\n\\maketitle\n\\begin{abstract}We play.\\end{abstract}\n',
}
END = '\\section{Last}\nThe last section stays.\n\\end{document}\n'
KEEP = 'This sentence stays'
PAPERS = {
    'a file of its own': ('llncs', {'main.tex': '\\section{One}\n' + KEEP + ' 1.\n\\input{sections/ack}\n' + END,
                          'sections/ack.tex': '\\subsubsection*{\\ackname}\nWe thank Bob Helper. Supported by grant EX-1234.\n'}, 1),
    'the end of a section, two files down': ('article', {'main.tex': '\\input{sections/all}\n' + END,
                          'sections/all.tex': '\\section{One}\n' + KEEP + ' 1.\n\\input{sections/deep/end}\n' + KEEP + ' 2.\n',
                          'sections/deep/end.tex': '\\section{Two}\n' + KEEP + ' 3.\n\\section*{Acknowledgments}\nWe thank Bob Helper for grant EX-1234.\n\\section{Three}\n' + KEEP + ' 4.\n'}, 4),
    'a paragraph, and a heading with its text elsewhere': ('llncs', {'main.tex': '\\section{One}\n' + KEEP + ' 1.\n\\section*{Acknowledgements}\n\\input{thanks}\n\\input{more}\n' + END,
                          'thanks.tex': 'We thank Bob Helper. This is grant EX-1234.\n',
                          'more.tex': '\\section{Two}\n\\begin{quote}\n' + KEEP + ' 2.\n\\paragraph{Acknowledgement.} We thank Bob Helper, EX-1234.\n\\end{quote}\n' + KEEP + ' 3.\n'}, 3),
    'bold words, an environment and a comment': ('article', {'main.tex': '\\input{one}\n' + END, 'one.tex':
                          '\\section{One}\n% \\section*{Acknowledgements} once\n' + KEEP + ' 1.\n\n\\noindent\\textbf{Acknowledgements.} We thank Bob Helper\nfor grant EX-1234.\n\n' + KEEP + ' 2.\n'
                          '\\begin{acks}\nBob Helper, EX-1234.\n\\end{acks}\n' + KEEP + ' 3.\n', '@PRE@': '\\newenvironment{acks}{}{}\n'}, 3),
}
SECRETS = re.compile(r'Helper|EX-?1234|XY-?77|Exemplo|rensen|Weizling|Nowhere')


class AnonymousTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pe-anon-')
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        recent = mock.patch.object(server, 'RECENT_FILE', os.path.join(self.tmp, 'config', 'recent.json'))   # never the user's own
        recent.start()
        self.addCleanup(recent.stop)

    def paper(self, cls, files):
        folder = tempfile.mkdtemp(dir=self.tmp)
        self.files = {n: t for n, t in files.items() if n != '@PRE@'}
        self.files['main.tex'] = FRONT[cls].replace('@PRE@', files.get('@PRE@', '')) + files['main.tex']
        for n, t in self.files.items():
            os.makedirs(os.path.dirname(os.path.join(folder, n)), exist_ok=True)
            with open(os.path.join(folder, n), 'wb') as f:
                f.write(t if isinstance(t, bytes) else t.encode())
        server.open_paper(os.path.join(folder, 'main.tex'))
        self.folder = folder
        return folder

    def unchanged(self):
        for n, t in self.files.items():
            with open(os.path.join(self.folder, n), 'rb') as f:
                self.assertEqual(f.read(), t if isinstance(t, bytes) else t.encode(), n)

    def test_nothing_is_printed_and_nothing_else_is_lost(self):
        for title, (cls, files, kept) in PAPERS.items():
            for target in ('llncs', 'article'):
                with self.subTest(title, target=target):
                    folder = self.paper(cls, files)
                    r = server.run_convert(target, True, 'anon.tex', False)
                    self.assertTrue(r['built'], r['errors'])
                    text = ' '.join(submit.pdf_texts(os.path.join(folder, 'converted', target, 'anon.pdf')))
                    self.assertIsNone(SECRETS.search(text), text)
                    text = re.sub(r'\s+', ' ', text)
                    for k in range(1, kept + 1):
                        self.assertIn(f'{KEEP} {k}.', text)
                    self.assertIn('The last section stays.', text)
                    said = '\n'.join(r['warnings'])
                    self.assertIn('No name, address, grant or thanks was found', said)
                    self.assertIn('João Exemplo', said)
                    self.assertIn('Ann Sm\u00f8rensen', said)          # the names looked for
                    self.unchanged()
                    # the page shows the authors that this version prints, and back again nothing is lost
                    server.open_paper(os.path.join(folder, 'converted', target, 'anon.tex'))
                    self.assertNotRegex(str(server.printed_authors()), SECRETS)
                    # opened from the folder of the paper, as the page does, it has the same files
                    names = {os.path.realpath(os.path.join(server.PAPER, f)) for f in server.paper_files()}
                    server.open_paper(os.path.join(folder, 'converted', target, 'anon.tex'), folder)
                    self.assertEqual({os.path.realpath(os.path.join(server.PAPER, f)) for f in server.paper_files()}, names)
                    self.assertEqual(len(names), len([n for n in files if n.endswith('.tex')]) - ('thanks.tex' in files))
                    source = convert.restore(server.read(server.MAIN))
                    self.assertEqual(anonymous.copies_edited(server.read(server.MAIN), source), [])
                    copy = next(f for f in names if '-files' in f)
                    with open(copy, 'a') as f:
                        f.write('An edit.\n')
                    self.assertEqual([os.path.realpath(os.path.join(server.PAPER, f)) for f in anonymous.copies_edited(server.read(server.MAIN), source)], [copy])
                    self.assertNotIn('Taken out', '\n'.join(server.run_convert(cls, False, 'back.tex', False)['warnings']))
                    with open(os.path.join(folder, 'converted', cls, 'back.tex')) as f:
                        self.assertEqual(re.sub(r'\.\./\.\./', '', convert.split_origin(f.read())[0]), self.files['main.tex'])

    def test_what_stays_is_named_with_its_place(self):
        png = b'\x89PNG\r\n\x1a\n\x00\x00tEXtAuthor\x00/home/exemplo/fig.svg\x00\xff'
        self.paper('llncs', {'main.tex': '\\section{One}\n\\input{sections/one}\n\\InputIfFileExists{hidden.tex}{}{}\n\\iffalse\\includegraphics{a.png}\\fi\n' + END,
                             'sections/one.tex': '\\section{A}\nAs J.~Exemplo said.\nThe tool of S\\textsc{m{\\o}rensen}.\n% Exemplo in a comment\nWork done at the Weizling\nInstitute. This is grant AB-999.\nCode: \\url{https://github.com/jexemplo/x}\n',
                             'hidden.tex': 'We are grateful to all.\nExemplo, again.\n', 'a.png': png})
        r = server.run_convert('llncs', True, 'anon.tex', False)
        said = '\n'.join(r['warnings'])
        for line in ('sections/one.tex:2 has the author', 'sections/one.tex:3 has the surname', 'sections/one.tex:5 has the affiliation', 'sections/one.tex:6 has funding',
                     'sections/one.tex:7 has a link', 'hidden.tex:1 has thanks', 'hidden.tex:2 has the surname'):
            self.assertIn(line, said)
        self.assertNotIn('one.tex:4', said)
        self.assertNotIn('No name, address', said)
        self.unchanged()

    def test_the_pages_of_a_converted_paper_are_counted(self):
        words = 'The adversary makes at most $q$ queries to its oracle and then guesses a bit. ' * 12 + '\n\n'
        files = {'main.tex': '\\input{sections/body}\n\\appendix\n\\input{sections/app}\n\\end{document}\n',
                 'sections/body.tex': '\\section{A}\n' + words * 9 + '\\section*{Acknowledgements}\nBob.\n', 'sections/app.tex': '\\section{Proofs}\n' + words * 6}
        for target, anon in (('llncs', False), ('llncs', True), ('ieee', False), ('acmart', True)):
            with self.subTest(target, anonymous=anon):
                folder = self.paper('article', files)
                self.assertTrue(server.run_convert(target, anon, 'c.tex', False)['built'])
                server.open_paper(os.path.join(folder, 'converted', target, 'c.tex'))
                texts = submit.pdf_texts(os.path.join(server.PAPER, 'c.pdf'))
                last = next(p for p, t in enumerate(texts, 1) if re.search(r'p\s?roofs', t, re.I))
                count, heads, _ = submit.count_pages(submit.Paper(), texts, {'appendices'})
                self.assertFalse(count['about'])
                self.assertEqual((count['total'], count['counted']), (len(texts), last))
                self.assertEqual([(h[0], h[3]) for h in heads if h[0] in ('A', 'Proofs')], [('A', 'body'), ('Proofs', 'appendices')])

    def test_the_archive_of_an_anonymous_version_builds(self):
        for cwd in (False, True):
            with self.subTest(from_the_folder_of_the_paper=cwd):
                folder = self.paper(*PAPERS['the end of a section, two files down'][:2])
                self.assertTrue(server.run_convert('llncs', True, 'anon.tex', False)['built'])
                server.open_paper(os.path.join(folder, 'converted', 'llncs', 'anon.tex'), folder if cwd else None)
                paper = submit.Paper()
                job = {'state': 'running', 'texts': paper.raw, 'changed': set(), 'old': True, 'strip': True, 'bib': True, 'anonymous': True, 'names': submit.who(),
                       'engine': 'pdf', 'work': os.path.join(self.tmp, 'work'), 'folder': self.tmp, 'path': os.path.join(self.tmp, 'a.zip')}
                submit.run(job)
                self.assertEqual((job['state'], job.get('proof')), ('done', 'ok'), job.get('message'))
                self.assertEqual(job['leaks'], [])

    def test_first_names_and_the_notes_of_the_paper(self):
        self.paper('article', {'@PRE@': '\\usepackage{xcolor}\n\\newcommand{\\todoann}[1]{\\textcolor{red}{[Ann: #1]}}\n\\newcommand{\\bmnote}[1]{\\textcolor{blue}{\\textbf{BM:} #1}}\n\\newcommand{\\annex}[1]{\\emph{#1}}\n',
                               'main.tex': '\\input{sections/one}\n' + END,
                               'sections/one.tex': '\\section{A}\nAs \\annex{it} is \\todoann{shorter?}.\n% Ann: check this\nThen \\bmnote{longer}.\n'})
        said = '\n'.join(server.run_convert('article', True, 'anon.tex', False)['warnings'])
        for line in ('sections/one.tex:2 has a command named after “Ann”', 'sections/one.tex:4 has a note that is printed', 'anon.pdf has the first name “Ann” on page 1', 'In comments', '“Ann” (sections/one.tex, line 3)'):
            self.assertIn(line, said)
        self.assertNotIn('No name, address', said)
        self.assertNotIn('annex', said)
        self.unchanged()

    def test_a_first_name_that_is_a_word_is_for_the_author(self):
        names = [('author', 'Grace Exemplar'), ('author', 'Ada van Muster'), ('author', 'Share Doe')]
        texts = {'a.tex': ('By the grace of Grace, Ada knows. We share. Share it.',), 'b.bbl': ('\\bibitem{x} Ada van Muster.',), 'ada-1.tex': ('Text.',)}
        found, unseen = anonymous.look(texts, names)
        said = [x['text'].split(':')[0] for x in found]
        self.assertEqual(sorted(said), sorted(['“Grace”, a first name or the word', 'the first name “Ada”', '“Share”, a first name or the word', 'the first name “Ada” in the name of the file']))
        self.assertIn('They have “Ada van Muster”', ' '.join(unseen))

    def test_commands_named_after_an_author(self):
        text = '\\newcommand{\\ada}{}\\def\\todoada#1{}\\newcommand{\\AdaSays}[1]{}\\newcommand\\adapt[1]{}\\newcommand{\\canada}{}\\FXRegisterAuthor{muster}\\newcommand{\\markall}{}'
        self.assertEqual(set(anonymous.named_commands([text], [('author', 'Ada Muster'), ('author', 'Mark Doe')])),
                         {'ada', 'todoada', 'AdaSays', 'musternote', 'musterwarning', 'mustererror', 'musterfatal'})

    def everything(self, path):
        """The bytes of a file, and what its compressed streams hold."""
        with open(path, 'rb') as f:
            data = f.read()
        out = [data]
        for m in re.finditer(rb'stream\r?\n', data):
            try:
                out.append(zlib.decompressobj().decompress(data[m.end():]))
            except zlib.error:
                pass
        whole = b'\n'.join(out)
        return whole + whole.replace(b'\0', b'')

    def no_path(self, anon):
        fig = os.path.join(self.tmp, 'fig')
        os.makedirs(fig)
        with open(os.path.join(fig, 'share.tex'), 'w') as f:
            f.write('\\documentclass{article}\\pagestyle{empty}\\begin{document}Share\\end{document}')
        subprocess.run(['pdflatex', '-interaction=batchmode', 'share.tex'], cwd=fig, capture_output=True, timeout=60)
        with open(os.path.join(fig, 'share.pdf'), 'rb') as f:
            figure = f.read()
        folder = self.paper('article', {'main.tex': '\\section{One}\n\\includegraphics{figures/share.pdf}\n' + END, 'figures/share.pdf': figure})
        r = server.run_convert('llncs', anon, 'c.tex', False)
        self.assertTrue(r['built'], r['errors'])
        made = os.path.join(folder, 'converted', 'llncs', 'c')
        for again in (False, True):             # as converted, and as the editor builds it once opened
            if again:
                server.open_paper(made + '.tex')
                os.unlink(made + '.pdf')
                self.assertEqual(server.run_tex([*server.latexmk(), '-g', '-interaction=nonstopmode', 'c.tex'], 100, server.build_env()).returncode, 0)
            for ext in ('.pdf', '.tex'):
                whole = self.everything(made + ext)
                self.assertNotIn(os.path.realpath(self.tmp).encode(), whole, ext)
                self.assertNotIn(os.path.expanduser('~').encode(), whole, ext)
            self.assertIn(b'figures/share.pdf', self.everything(made + '.pdf'))        # (the figure is there)

    def test_a_converted_paper_has_no_full_path(self):
        self.no_path(False)

    def test_an_anonymous_version_has_no_full_path(self):
        self.no_path(True)

    def test_a_path_in_a_compressed_stream_is_found(self):
        path = os.path.join(self.tmp, 'x.pdf')
        with open(path, 'wb') as f:
            f.write(b'%PDF-1.5\n1 0 obj <</Filter/FlateDecode>>\nstream\n' + zlib.compress(b'<x>/home/jane/fig.svg</x>') + b'\nendstream endobj')
        self.assertIn(('path', '/home/jane'), submit.pdf_strings(path))

    def test_look(self):
        files = {'fig.png': os.path.join(self.tmp, 'fig.png'), 'refs.bib': os.path.join(self.tmp, 'refs.bib'), 'a.tex': ('All is well.',)}
        with open(files['fig.png'], 'wb') as f:
            f.write(b'\x89PNG\x00Software\x00made by Jane Exemplar\x00')
        with open(files['refs.bib'], 'w') as f:
            f.write('@misc{a, author={Jane Exemplar}}')
        found, unseen = anonymous.look(files, [('author', 'Jane Exemplar')])
        self.assertEqual([x['file'] for x in found], ['fig.png'])
        self.assertIn('fig.png', ' '.join(unseen))
        self.assertIn('refs.bib', ' '.join(unseen))
        found, unseen = anonymous.look({'a.tex': ('All is well.',)}, [])
        self.assertEqual(found, [])
        self.assertIn('names of the authors', ' '.join(unseen))
        self.assertEqual(anonymous.look({'a.tex': ('All is well.',)}, [('author', 'Jane Exemplar')]), ([], []))

    def test_names_in_the_branch_that_is_not_printed(self):
        self.paper('article', {'main.tex': END})
        with open(os.path.join(self.folder, 'main.tex'), 'w') as f:
            f.write('\\documentclass{article}\n\\newif\\ifanon\n\\anontrue\n\\title{T}\n\\ifanon\\author{Anonymous}\\else\\author{Jane Exemplar}\\fi\n\\begin{document}\n\\maketitle\nText.\n\\end{document}\n')
        self.assertIn(('author', 'Jane Exemplar'), anonymous.who())

    def test_cut(self):
        for text, want in {
            'A.\n\\newcommand{\\ack}{x}\\ack{Bob} B.': 'A.\n\\newcommand{\\ack}{x} B.',
            '\\begin{verbatim}\n\\section*{Acknowledgements}\n\\end{verbatim}\nB.': None,
            'The \\textbf{acknowledgement message} is sent.\n\nB.': None,
            '\\section{Acknowledgement schemes}\nWe define them.\n': None,
            '\\section*{Acknowledgements and Funding.}\nBob.\n\\section{B}': '\\section{B}',
            '{\\small\\section*{Acknowledgments} Bob.} B.\\cite{x}': '{\\small} B.\\cite{x}',
            'A.\\thanks{Bob \\{ {x}} B.': 'A. B.',
            '\\ifx\\a\\b\\section*{Funding} Bob.\\fi\nB.': '\\ifx\\a\\b\\fi\nB.',
        }.items():
            with self.subTest(text):
                self.assertEqual(convert.cut_acknowledgements(text)[0], text if want is None else want)


if __name__ == '__main__':
    unittest.main()
