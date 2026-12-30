#!/usr/bin/env python3
"""No content is lost or altered by a conversion between venues, and the check
that says so (contentcheck.py) sees every conversion damaged on purpose."""
import os
import random
import re
import shutil
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
import contentcheck  # noqa: E402
import convert  # noqa: E402
import server  # noqa: E402

PAPER = r"""\documentclass{article}
\usepackage{amsmath,amsthm}
% \newtheorem{lemma}{Lemma}[section]

\newcommand{\adv}[1]{\mathrm{Adv}(#1)}
\newtheorem{theorem}{Theorem}
\title{Small Games\thanks{A longer version is online.}}
\author{Ada One\thanks{Paid by grant 7741.} \\ Upper Lab, Porto \\ ada@one.org, ada@home.org \and Bo Two \\ Lower Lab}
\date{May 2026}
\begin{document}
\maketitle
{\small A group after the title.}
\begin{abstract}We play $q^2$ games of 128 bits.\end{abstract}
\section{Play}\label{sec:play}
The first paragraph has a footnote.\footnote{It says 42.} % \maketitle in a comment

The second paragraph cites \cite[p.~5]{one,two} and Section~\ref{sec:play}.
\begin{theorem}\label{thm:a}If $\adv{A} \le 2^{-128}$, then so.\end{theorem}
\begin{verbatim}
\title{code}
\end{verbatim}
\appendix
\section{More}
The last words.
\bibliography{refs}
\end{document}
"""
DAMAGE = {
    'a word gone': lambda t: t.replace('second paragraph', 'paragraph'),
    'a digit changed in a formula': lambda t: t.replace('2^{-128}', '2^{-127}'),
    'a digit changed in the abstract': lambda t: t.replace('128 bits', '129 bits'),
    'two paragraphs swapped': lambda t: re.sub(r'(The first[^\n]*)\n\n(The second[^\n]*)', r'\2\n\n\1', t),
    'a footnote lost': lambda t: t.replace(r'\footnote{It says 42.}', ''),
    'two paragraphs joined': lambda t: t.replace('comment\n\nThe second', 'comment\nThe second'),
    'a comment lost': lambda t: t.replace(' % \\maketitle in a comment', ''),
    'the page of a citation lost': lambda t: t.replace('[p.~5]', ''),
    'a citation key changed': lambda t: t.replace('one,two', 'one,too'),
    'a label changed': lambda t: t.replace(r'\label{thm:a}', r'\label{thm:b}'),
    'a macro changed': lambda t: t.replace(r'\mathrm{Adv}', r'\mathrm{Avd}'),
    'a macro hidden in a comment': lambda t: t.replace(r'\newcommand{\adv}', r'% \newcommand{\adv}'),
    'code changed': lambda t: t.replace(r'\title{code}', r'\title{cod}'),
    'a word of the title lost': lambda t: t.replace('{Small Games', '{Games'),
    'an author lost': lambda t: t.replace('Bo Two', '').replace('\\fnm{Bo} \\sur{Two}', ''),
    'the grant of an author lost': lambda t: t.replace('7741', ''),
    'the second address of an author lost': lambda t: t.replace('home', ''),
    'the group after the title lost': lambda t: t.replace(r'{\small A group after the title.}', ''),
    'the bibliography of another paper': lambda t: t.replace(r'\bibliography{refs}', r'\bibliography{ref}'),
    'a sentence added': lambda t: t.replace('The last words.', 'The last words. And one more.'),
    'the abstract twice': lambda t: t.replace(r'\appendix', '\\begin{abstract}We play $q^2$ games of 128 bits.\\end{abstract}\n\\appendix'),
}


def cut(text):
    """(the converted text, the record of its original)."""
    i = text.rfind('\n' + contentcheck.RECORD)
    return text[:i], text[i:]


class ContentTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pe-same-')
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        # (never the list of recent papers of whoever runs the test)
        for name, value in (('class_installed', lambda *a: True), ('class_has', lambda *a: lambda names: []),
                            ('RECENT_FILE', os.path.join(self.tmp, 'config', 'recent.json'))):
            p = mock.patch.object(server, name, value)
            p.start()
            self.addCleanup(p.stop)

    def open(self, text, name='main.tex'):
        with open(os.path.join(self.tmp, name), 'w') as f:
            f.write(text)
        server.open_paper(os.path.join(self.tmp, name))
        server.ensure_state()

    def converted(self, text, target, anon=False):
        """(source, new text, what was left out, the names), as plan_convert hands them to the check."""
        self.open(text)
        md, left = convert.extract(text), {}
        out, _ = convert.convert(text, md, target, anon, ['theorem'], left=left)
        return out, left, [a['name'] for a in md['authors']]

    def test_every_damage_is_seen(self):
        for target in convert.TARGETS:
            out, left, names = self.converted(PAPER, target)
            check = lambda t: contentcheck.compare(PAPER, t, left_out=left['body'], front_out=left['front'], names=names)['places']
            self.assertEqual(check(out), [], target)
            head, rec = cut(out)
            for what, harm in DAMAGE.items():
                with self.subTest(target=target, damage=what):
                    self.assertNotEqual(harm(head), head, 'the damage does nothing')
                    self.assertTrue(check(harm(head) + rec), 'not seen')
            self.assertTrue(check(head + rec.replace('%|The last words.', '%|The last word.')), 'the original kept')

    def test_the_order_of_the_authors(self):
        out, left, names = self.converted(PAPER, 'llncs')
        swapped = out.replace('Ada One', '@@').replace('Bo Two', 'Ada One').replace('@@', 'Bo Two')
        swapped = cut(swapped)[0] + cut(out)[1]
        self.assertIn('the order of the authors', [p[0] for p in contentcheck.compare(PAPER, swapped, left_out=left['body'], front_out=left['front'], names=names)['places']])

    def test_any_word_or_digit_of_the_fixtures(self):
        rnd, seen = random.Random(7), 0
        for src in sorted(os.listdir(os.path.join(HERE, 'fixtures'))):
            folder = os.path.join(self.tmp, src)
            shutil.copytree(os.path.join(HERE, 'fixtures', src), folder)
            main = next(m for m in ('main.tex', os.path.join('paper', 'main.tex')) if os.path.isfile(os.path.join(folder, m)))
            server.open_paper(os.path.join(folder, main))
            server.ensure_state()
            for target in convert.TARGETS:
                for anon in (False, True):
                    plan, args = None, []
                    real = contentcheck.compare
                    with mock.patch.object(contentcheck, 'compare', lambda *a: args.append(a) or real(*a)):
                        plan = server.plan_convert(target, anon, 'x.tex', True)     # raises when the content differs
                    self.assertGreater(plan['counts']['pieces'], 0)
                    head, rec = cut(plan['text'])
                    start = head.index('\\begin{document}')
                    begin = max(start, head.rfind('\\maketitle'), head.rfind('\\end{abstract}'), head.rfind('\\keywords{'))
                    begin = head.index('\n', begin) if '\n' in head[begin:] else begin
                    body = [m for m in re.finditer(r'(?<![\\A-Za-z])[a-z]{3,}(?![A-Za-z])|\d', head[begin:head.rindex('\\end{document}')])
                            if not re.search(r'\\bibliographystyle\{[^}]*$', head[:begin + m.start()])]
                    for m in rnd.sample(body, min(2, len(body))):
                        a, b = begin + m.start(), begin + m.end()
                        harmed = head[:a] + (str((int(m.group(0)) + 1) % 10) if m.group(0).isdigit() else '') + head[b:]
                        got = real(args[0][0], harmed + rec, *args[0][2:])['places']
                        self.assertTrue(got, f'{src} {target} {anon}: {head[max(0, a - 30):b + 20]!r}')
                        seen += 1
        self.assertGreater(seen, 500)

    def test_nothing_is_written_when_it_differs(self):
        self.open(PAPER)
        real = convert.convert

        def harmed(*a, **kw):
            text, warnings = real(*a, **kw)
            head, rec = cut(text)
            return head.replace('The last words.', 'The last.') + rec, warnings
        before = sorted(os.listdir(self.tmp))
        with mock.patch.object(convert, 'convert', harmed), self.assertRaises(server.ContentDiffers) as e:
            server.run_convert('llncs', False, 'main-llncs.tex', False)
        self.assertEqual([(p['what'], p['line']) for p in e.exception.places], [('the text', PAPER[:PAPER.index('The last words')].count('\n') + 1)])
        self.assertEqual(sorted(os.listdir(self.tmp)), before)

    def test_back_to_the_original(self):
        out, _, _ = self.converted(PAPER, 'llncs')
        self.assertEqual(contentcheck.compare_back(out, PAPER), [])
        edited = out.replace('The last words.', 'The very last words.', 1)
        self.assertEqual(contentcheck.compare_back(edited, convert.restore(edited)), [])
        self.assertEqual(convert.restore(edited), PAPER.replace('The last words.', 'The very last words.'))
        self.assertTrue(contentcheck.compare_back(edited, PAPER), 'the edit is lost')
        self.assertTrue(contentcheck.compare_back(out, PAPER.replace('128 bits', '129 bits')))

    def test_what_is_left_out_is_named(self):
        self.open(PAPER)
        plan = server.plan_convert('llncs', False, 'x.tex', True)
        self.assertTrue(any('May 2026' in w for w in plan['warnings']), plan['warnings'])
        self.assertTrue(any('Ada One: Paid by grant 7741.' in w for w in plan['warnings']), plan['warnings'])
        anon = server.plan_convert('llncs', True, 'x.tex', True)
        self.assertNotIn('7741', cut(anon['text'])[0])


if __name__ == '__main__':
    unittest.main()
