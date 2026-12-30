#!/usr/bin/env python3
"""What real papers showed to be lost in a conversion between venues, each on a
small example of its own; every result also passes contentcheck.py."""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import contentcheck  # noqa: E402
import convert  # noqa: E402
import server  # noqa: E402


def paper(front, body='Words.', pre='', cls='article', abstract='\\begin{abstract}We play.\\end{abstract}\n'):
    return f'\\documentclass{{{cls}}}\n{pre}{front}\n\\begin{{document}}\n\\maketitle\n{abstract}\\section{{One}}\n{body}\n\\end{{document}}\n'


def conv(text, target='llncs', files=None, anon=False, whole=None):
    """(the new file, the messages), checked."""
    files, left = files or {}, {}
    md = convert.extract_named(convert.active_tex(convert.strip_comments(whole or text)), whole or text)
    out, said = convert.convert(text, md, target, anon, [], files.get, '\n'.join(files.values()), left=left)
    places = contentcheck.compare(text, out, files, None, left['body'], left['front'], names=[a['name'] for a in md['authors']], anonymous=anon)['places']
    assert not places, (target, places)
    return convert.split_origin(out)[0], '\n'.join(said), md


class FrontTest(unittest.TestCase):
    def every(self, text, **kw):
        return {t: conv(text, t, **kw) for t in convert.TARGETS}

    def test_authblk(self):
        marks = paper('\\usepackage{authblk}\n\\renewcommand\\Affilfont{\\small}\n\\title{T}\n\\author[1]{Ann One}\n\\author[1,2]{Bo Two}\n'
                      '\\affil[1]{Upper Lab, Porto \\email{ann@up.org}}\n\\affil[2]{Lower Lab}')
        for t, (out, _, md) in self.every(marks).items():
            self.assertEqual([(a['name'], a['affiliations']) for a in md['authors']], [('Ann One', [0]), ('Bo Two', [0, 1])])
            for x in ('Upper Lab, Porto', 'Lower Lab', 'ann@up.org'):
                self.assertIn(x, out, t)
            self.assertNotIn('authblk', out)
        inline = paper('\\title{T}\n\\author{Ann One\\textsuperscript{1}, Bo Two\\textsuperscript{2 \\orcidlink{0000-0001-2345-6789}} and Cy Three\\textsuperscript{2}}\n'
                       '\\affil{\\textsuperscript{1}Upper Lab, \\email{ann@up.org}\\\\ \\textsuperscript{2}Lower Lab}')
        md = conv(inline)[2]
        self.assertEqual([(a['name'], a['email'], a['orcid'], a['affiliations']) for a in md['authors']],
                         [('Ann One', 'ann@up.org', '', [0]), ('Bo Two', '', '0000-0001-2345-6789', [1]), ('Cy Three', '', '', [1])])

    def test_the_names_beside_an_anonymous_branch(self):
        for a, b, c in (('\\makeatletter\\if@submission', '\\else', '\\fi\\makeatother'), ('\\ifbool{anonymous}{%', '}{%', '}')):
            text = paper(f'\\title{{T}}\n{a}\n\\author{{Anonymous Submission}}\n\\institute{{}}\n{b}\n\\author{{Ann One\\inst{{1}}}}\n\\institute{{Upper Lab \\email{{{{ann,bo}}@up.org}}}}\n{c}', cls='llncs')
            for t, (out, _, md) in self.every(text).items():
                self.assertEqual(md['authors'][0]['name'], 'Ann One')
                self.assertEqual(md['authors'][0]['email'], '{ann,bo}@up.org')
                self.assertNotIn('Submission}', out.split('\\begin{document}')[1], t)

    def test_notes_dates_and_second_addresses(self):
        text = paper('\\title{T}\n\\author{Ann One\\thanks{Paid by grant 7741.} \\\\ Upper Lab \\\\ ann@up.org, ann@home.org}\n\\date{May 2026}')
        for t, (out, said, _) in self.every(text).items():
            self.assertIn('Paid by grant 7741.', out, t)
            self.assertIn('ann@home.org', out, t)
            self.assertEqual('May 2026' in out, t == 'article')
            self.assertEqual('May 2026' in said, t != 'article')
        for t, (out, _, _) in self.every(text, anon=True).items():
            for x in ('7741', 'Ann', 'Upper', 'home.org'):
                self.assertNotIn(x, out, t)

    def test_subtitle_and_subjects(self):
        acm = paper('\\title{Games}\n\\subtitle{And Players}\n\\author{Ann One}\n\\affiliation{\\institution{Upper Lab}\\state{Minho}\\country{Portugal}}\n\\affiliation{\\institution{Lower Lab}\\country{Spain}}\n'
                    '\\email{a@up.org}\n\\ccsdesc[300]{Theory of computation~Games}', cls='acmart')
        for t, (out, said, _) in self.every(acm).items():
            self.assertIn({'acmart': '\\subtitle{And Players}', 'llncs': '\\subtitle{And Players}', 'iacrj': 'subtitle = {And Players}', 'iacrcc': 'subtitle = {And Players}'}.get(t, 'Games: And Players'), out)
            for x in ('Minho', 'Lower Lab', 'Spain'):
                self.assertIn(x, out, t)
            self.assertEqual('\\ccsdesc[300]{Theory of computation~Games}' in out, t in ('acmart', 'lipics'))
            self.assertEqual('Theory of computation~Games' in said, t not in ('acmart', 'lipics'))

    def test_a_comment_never_takes_the_next_line(self):
        pre = ('\\usepackage{amsthm}\n% \\newtheorem{lemma}{Lemma}[section]\n\n\\newcommand{\\one}{1}\n%\\usepackage{newtxmath,newtxtext}\n\\newcommand{\\two}{2}\n%\\usepackage{geometry}\n\\newcommand{\\three}{3}\n')
        for t, (out, _, _) in self.every(paper('\\title{T}\\author{Ann One}', '\\one\\two\\three', pre)).items():
            for x in ('\n\\newcommand{\\one}', '\n\\newcommand{\\two}', '\n\\newcommand{\\three}'):
                self.assertIn(x, out, t)

    def test_the_body_stays(self):
        body = '{\\small First.} \\email\n\\parencite[p.~5]{one}\n% \\bibliographystyle{old}\nText \\begin{verbatim}\n\\title{x}\n\\end{verbatim}\n\\appendix\n\\section{More}\n\\printbibliography'
        text = paper('\\title{T}\\author{Ann One}', body, '\\usepackage{biblatex}\n\\addbibresource{refs.bib}\n')
        for t, (out, _, _) in self.every(text).items():
            for x in ('\\parencite[p.~5]{one}', '% \\bibliographystyle{old}\nText', '\\title{x}', '\n\\appendix\n', '\\bibliography{refs}', '{\\small First.} \\email\n'):
                self.assertIn(x, out, t)

    def test_a_command_the_class_has_too(self):
        text = paper('\\title{\\textsf{T} $x$}\\author{Ann One}', pre='\\newcommand{\\state}{s}\n\\newcommand{\\other}{o}\n')
        out, _ = convert.convert(text, convert.extract(text), 'acmart', False, [], class_has=lambda names: [n for n in names if n == 'state'])
        self.assertIn('\\let\\state\\undefined\\makeatother', out)
        self.assertNotIn('\\let\\other', out)
        # the classes of the IACR stop at a command in a title without its plain form
        self.assertIn('plaintext = {T x}]{\\textsf{T} $x$}', conv(text, 'iacrcc')[0])
        self.assertIn('\\title[T x]{\\textsf{T} $x$}', conv(text, 'iacrtrans')[0])

    def test_thanks_before_the_text(self):
        text = paper('\\title{T}\\author{Ann One}{Upper Lab}{}{}{}\n\\acknowledgements{We thank Bob Helper.}', cls='lipics-v2021')
        for t in convert.TARGETS:
            self.assertIn('\\acknowledgements{We thank Bob Helper.}', conv(text, t)[0], t)
            out, said, _ = conv(text, t, anon=True)
            self.assertNotIn('Helper', out, t)
            self.assertIn('the acknowledgements', said, t)

    def test_bibliographies_that_come_with_latex(self):
        self.assertEqual(convert.relocate_bibliography('\\bibliography{IEEEabrv,refs}\n', '../..'), '\\bibliography{IEEEabrv,../../refs}\n')

    def test_the_counter_of_a_theorem_moves_with_it(self):
        pre = '\\usepackage{amsthm,aliascnt,cleveref}\n\\newtheorem{theorem}{Theorem}\n\\newaliascnt{cor}{theorem}\n\\newtheorem{cor}[cor]{Corollary}\n\\aliascntresetthe{cor}\n'
        for t, (out, _, _) in self.every(paper('\\title{T}\\author{Ann One}', '\\begin{cor}\\label{a}Yes.\\end{cor} \\cref{a}', pre)).items():
            self.assertLess(out.index('\\newtheorem{cor}'), out.index('\\aliascntresetthe{cor}'), t)
            self.assertEqual('\\AtEndPreamble{\\aliascntresetthe{cor}}' in out, 'AtEndPreamble{\\newtheorem{cor}' in out or 'AtEndPreamble{\\theoremstyle' in out, t)

    def test_the_name_a_statement_prints(self):
        for t, (out, _, _) in self.every(paper('\\title{T}\\author{Ann One}', '\\begin{claim}Yes.\\end{claim}', '\\newtheorem{claim}{Assertion}\n')).items():
            self.assertIn('\\newtheorem{claim}{Assertion}', out, t)

    @unittest.skipUnless(shutil.which('pdflatex'), 'needs pdflatex')
    def test_latex_says_what_a_class_defines(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(server, 'PAPER', d):
            self.assertEqual(server.class_has('llncs', False, d)(['institute', 'surelynot', 'spnewtheorem']), ['institute', 'spnewtheorem'])

    @unittest.skipUnless(shutil.which('pdflatex'), 'needs pdflatex')
    def test_what_a_style_file_of_the_paper_loads(self):
        """Each of these stopped the build of a converted paper."""
        body = 'See \\input{doc/part}\n\\begin{table}[H]\n\\centering\n\\caption{C}\n\\begin{tabular}{l}a\\end{tabular}\n\\end{table}\n\\begin{lem*}Yes.\\end{lem*}'
        sty = '\\usepackage[hidelinks]{hyperref}\n\\newcommand{\\institute}[1]{#1}\n\\expandafter\\newcommand\\csname own word\\endcsname{x}\n'
        for target, pre, extra in (('llncs', '\\usepackage{amsmath,thmtools,float}\n\\usepackage{own}\n\\usepackage{cleveref}\n', sty),
                                   ('springer', '\\usepackage{amsthm,float}\n\\usepackage{orcidlink}\n\\usepackage{own}\n', '\\newcommand{\\botrule}{}\n'),
                                   ('iacrj', '\\usepackage{amsthm,float}\n\\usepackage{own}\n', sty)):
            with self.subTest(target), tempfile.TemporaryDirectory(prefix='pe-front-') as d, \
                    mock.patch.object(server, 'RECENT_FILE', os.path.join(d, 'config', 'recent.json')):
                folder = os.path.join(d, 'doc')
                os.makedirs(folder)
                files = {'main.tex': paper('\\title{T}\\author{Ann One}', body, pre + '\\newtheorem*{lem*}{Lemma}\n'), 'part.tex': 'a file named from above.\n', 'own.sty': extra}
                if target == 'llncs':          # (article has no \newtheorem* without amsthm: thmtools loads with it here)
                    files['main.tex'] = files['main.tex'].replace('{amsmath,thmtools,float}', '{amsmath,amsthm,thmtools,float}')
                for n, t in files.items():
                    with open(os.path.join(folder, n), 'w') as f:
                        f.write(t)
                server.open_paper(os.path.join(folder, 'main.tex'))
                r = server.run_convert(target, False, 'c.tex', False)
                self.assertTrue(r['built'], r['errors'])

    @unittest.skipUnless(shutil.which('pdflatex'), 'needs pdflatex')
    def test_the_head_of_page_one_in_the_iacr_classes(self):
        # taken back when the page is printed, not with \afterpage, which stops where a paragraph starts there
        size = '\\typeout{HEAD \\the\\headheight}'
        body = f'{size}Words.\\afterpage{{\\typeout{{MINE}}}}\\newpage{size}More.\\newpage Last.{size}'
        classes = os.path.join(os.path.dirname(convert.__file__), 'classes')
        for t in ('iacrcc', 'iacrtrans'):
            out, _, _ = conv(paper('\\title{T}\\author{Ann One}', body), t, anon=True)
            self.assertIn(convert.TITLE_PAGE, out)
            with self.subTest(t), tempfile.TemporaryDirectory() as d:
                with open(os.path.join(d, 'm.tex'), 'w') as f:
                    f.write(out)
                said = subprocess.run(['pdflatex', '-interaction=nonstopmode', '-halt-on-error', 'm.tex'], cwd=d, capture_output=True, text=True,
                                      errors='replace', timeout=100, env=dict(os.environ, TEXINPUTS=f'{classes}//:')).stdout
                heads = re.findall(r'HEAD ([\d.]+)pt', said)
                self.assertEqual(len(heads), 3, said[-600:])
                self.assertGreater(float(heads[0]), float(heads[1]))
                self.assertEqual(heads[1], heads[2])
                self.assertEqual(said.count('MINE'), 1)
        self.assertNotIn('pe@titlepage', conv(paper('\\title{T}\\author{Ann One}'), 'llncs')[0])

    def test_an_abstract_in_a_file(self):
        front = '\\title{T}\\author{Ann One}'
        alone = paper(front, '\\input{abs}\nWords.', abstract='')
        for t, (out, _, _) in self.every(alone, files={'abs': '\\begin{abstract}We play.\\keywords{games}\\end{abstract}\n'}, whole=alone.replace('\\input{abs}', '\\begin{abstract}We play.\\keywords{games}\\end{abstract}')).items():
            self.assertEqual(out.count('We play.'), 1, t)
            self.assertNotIn('\\input{abs}', out)
        within = paper(front, '\\input{all}', abstract='')
        files = {'all': '\\begin{abstract}We play.\\end{abstract}\nThe text.\n'}
        for t, (out, _, _) in self.every(within, files=files, whole=within.replace('\\input{all}', files['all'])).items():
            self.assertNotIn('We play.', out, t)
            self.assertIn('\\input{all}', out)

    def test_a_note_whose_words_stand_in_the_title(self):
        text = paper('\\title{A Leek Protocol\\thanks{Thanks all.}}\n\\author{Ann One\\thanks{A} \\and Bo Two\\footnotemark[1] \\\\ Leek Lab}')
        for t, (out, _, _) in self.every(text).items():
            self.assertRegex(out, r'(?:One|Ann One): A\b|\{A\}', t)
            self.assertIn('Leek Lab', out, t)

    def test_an_address_that_has_its_place_is_no_note(self):
        text = paper('\\title{Leeks}\n\\author{Ann One\\inst{1} \\and Bo Two\\inst{2}}\n\\institute{Upper Lab, Porto \\and Lower Lab, Braga}', cls='llncs')
        out, said, _ = conv(text, 'acmart')
        self.assertEqual((out.count('Upper Lab'), out.count('Lower Lab')), (1, 1))
        self.assertNotIn('note to the title', said)

    def test_a_file_read_within_a_line_of_the_preamble(self):
        text = paper('\\title{T}\n\\author{Ann One}\n\\date{\\today\\input{word}}\n\\input{defs}\\newcommand{\\zz}{Z}\n\n\\newcommand{\\yy}{Y}\n\\input{own} % alone')
        files = {'word': 'May 2026 % odd\n', 'defs': '\\newcommand{\\xx}{X} % c\n', 'own': '\\newcommand{\\ww}{W}\n'}
        for t, (out, said, _) in self.every(text, files=files).items():
            live = convert.strip_comments(out)
            for x in ('\\newcommand{\\xx}{X}', '\\newcommand{\\zz}{Z}', '\\newcommand{\\yy}{Y}', '\\newcommand{\\ww}{W}'):
                self.assertIn(x, live, t)
            self.assertIn('\\today May 2026', live + said, t)
            self.assertEqual(live.count('{'), live.count('}'), t)

    def test_plain_abstract_of_the_iacr(self):
        text = paper('\\title{T}\n\\addauthor{Ann One}', abstract='\\begin{abstract}We play $q^2$.\\end{abstract}\n\\begin{textabstract}We play q2.\\end{textabstract}\n', cls='iacrcc')
        for t, (out, said, _) in self.every(text).items():
            self.assertEqual('We play q2.' in out, t in ('iacrj', 'iacrcc'), t)
            self.assertEqual('We play q2.' in said, t not in ('iacrj', 'iacrcc'), t)


if __name__ == '__main__':
    unittest.main()
