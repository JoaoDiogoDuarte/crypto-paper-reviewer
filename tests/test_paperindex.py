"""The index of a paper for the chat (features/paperindex.py), and the parts of
features/chat.py that use it: python3 -m unittest tests.test_paperindex"""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import server                                   # noqa: E402
from features import chat, paperindex as P      # noqa: E402

P.server = chat.server = server

MAIN = r'''\documentclass{article}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}[theorem]{Lemma}
\newtheorem{definition}[theorem]{Definition}
\newcommand{\A}{\mathcal{A}}
\newcommand{\sk}{\mathsf{sk}}
\newcommand\alt{\A}
\newcommand{\adv}[1]{\mathsf{Adv}(#1)}
\newif\iffull
\fullfalse
\begin{document}
\begin{abstract}
We bound $q$ queries.
\end{abstract}
\section{Introduction}\label{sec:intro}
The loss is $1/(N+1)$ for $\A$, see \Cref{thm:main}.

\input{sections/defs}
\input sections/proofs
\iffull
\section{Extra}
Here $N$ is long gone, and $Z$ too.
\fi
\end{document}
We never read $W$ here.
'''
DEFS = r'''\section{Definitions}
\begin{definition}[Forger]\label{def:forger}
Let $N\ge1$ be an integer. A forger \(\alt\) has the key $\sk$.  % and $X$ in a comment
\end{definition}

\begin{verbatim}
$V$ is not a symbol
\end{verbatim}

We write $\adv{\A}$ for the advantage of $\A$.
Set $G_{\mathrm{msg}}:=3$ and use $G_{\mathrm{cor}}$ later.
'''
PROOFS = r'''\section{Main result}
\begin{lemma}\label{lem:hop}
For every $q\ge1$, $\adv{\A}\le q\epsilon$.
\end{lemma}
\begin{proof}
By counting.
\end{proof}

\begin{theorem}[Main]\label{thm:main}
$\adv{\A}\le N\epsilon$.
\end{theorem}

\begin{proof}[Proof of \Cref{thm:main}]
Apply \Cref{lem:hop} with $q=N$, and then the forger of \Cref{def:forger}.
\end{proof}
'''
TEXTS = {'main.tex': MAIN, 'sections/defs.tex': DEFS, 'sections/proofs.tex': PROOFS}


def index(texts=None):
    return P.Index(dict(texts or TEXTS), 'main.tex', {}, {}, server.macros_in)


class Read(unittest.TestCase):
    def test_sections_and_statements_with_their_places(self):
        ix = index()
        self.assertEqual([(h['title'], *ix.where(h['pos'])) for h in ix.heads],
                         [('Abstract', 'main.tex', 12), ('Introduction', 'main.tex', 15), ('Definitions', 'sections/defs.tex', 1), ('Main result', 'sections/proofs.tex', 1), ('Extra', 'main.tex', 21)])
        self.assertEqual([(s['kind'], s['title'], s['label'], *ix.where(s['start'])) for s in ix.statements],
                         [('Definition', 'Forger', 'def:forger', 'sections/defs.tex', 2), ('Lemma', '', 'lem:hop', 'sections/proofs.tex', 2), ('Theorem', 'Main', 'thm:main', 'sections/proofs.tex', 9)])

    def test_what_a_proof_is_of_and_refers_to(self):
        ix = index()
        self.assertEqual([[s['label'] for s in p['of']] for p in ix.proofs], [['lem:hop'], ['thm:main']])
        self.assertEqual(ix.proofs[1]['refs'], ['thm:main', 'lem:hop', 'def:forger'])

    def test_a_symbol_has_every_place_also_through_a_macro(self):
        ix = index()
        at = lambda s: [ix.where(u[0]) for u in ix.uses.get(s, [])]
        self.assertIn(('sections/defs.tex', 3), at('\\mathcal{A}'), 'through a macro for a macro, and in \\( \\)')
        self.assertEqual(at('N'), [('main.tex', 16), ('sections/defs.tex', 3), ('sections/proofs.tex', 10), ('sections/proofs.tex', 14), ('main.tex', 22)])
        self.assertIn('\\mathsf{sk}', ix.uses)
        for s in 'XVW':
            self.assertNotIn(s, ix.uses, 'a comment, verbatim text, and what follows the end')

    def test_the_likely_definition(self):
        ix = index()
        self.assertEqual(ix.where(ix.definition('N')[0]), ('sections/defs.tex', 3))
        self.assertEqual(ix.where(ix.definition('G_msg')[0]), ('sections/defs.tex', 11))
        self.assertIsNone(ix.definition('G_cor'))
        for text in ('Let $K$ be a set.', 'where $K$ is the key', '$K$ denotes the key.', 'Set $K\\coloneqq 3$.', 'for every integer $K\\ge1$', 'We denote by $K$ the key.', 'for any $1\\le K<n$ it holds'):
            one = index({'main.tex': '\\begin{document}\nSee $K+1$ and $2K$.\n\n' + text + '\n\nThen $K$ again.\\end{document}'})
            self.assertIsNotNone(one.definition('K'), text)
            self.assertEqual(one.where(one.definition('K')[0])[1], 4, text)
        none = index({'main.tex': '\\begin{document}\nSee $K+1$ and $2K$.\\end{document}'})
        self.assertIsNone(none.definition('K'))

    def test_a_part_that_is_not_printed_is_marked(self):
        ix = index()
        self.assertTrue(ix.heads[-1]['off'])
        self.assertIn('Extra (not printed)', ix.outline()[0])
        got = P.along(ix, 'where is $N$ used?')
        self.assertIn('main.tex:22 (not printed)', next(p['text'] for p in got['parts'] if p['id'] == 'symbols'))

    def test_a_file_read_twice_or_missing_or_in_a_circle(self):
        ix = index({'main.tex': '\\begin{document}\\input{a}\\input{a}\\input{none}\\end{document}', 'a.tex': 'One $x$.\\input{main}\\input{a}'})
        self.assertEqual(len(ix.uses['x']), 1)

    def test_odd_text_does_not_stop_it(self):
        for t in ('', '$', '$x', '\\begin{theorem}', '{', '\\newcommand', '\\newcommand{\\a}{\\b}\\newcommand{\\b}{\\a}$\\a\\b$', '\\section', '\\(', '$x_$', '$x_{$', '\\begin{document}$\\text{a $b$ c}_\\mathrm{d}$', '\\label{', '\\fi\\fi\\else'):
            ix = index({'main.tex': t})
            P.along(ix, '> $x$ and \\ref{a}\nmain.tex:900', [{'file': 'main.tex', 'from': 90, 'to': 95}])

    def test_quick_on_a_long_paper(self):
        body = ('\\section{S}\n' + 'Let $n$ be a number and $\\mathcal{A}_{\\mathrm{x}}$ an algorithm, so $a+b=c_1$ and $\\alpha\\le\\beta$.\n\n' * 60) * 60
        t = time.time()
        ix = index({'main.tex': '\\begin{document}\n' + body + '\\end{document}'})
        P.along(ix, '> Let $n$ be a number\nis $n$ defined?')
        self.assertLess(time.time() - t, 6, f'{len(body)} characters')


class Along(unittest.TestCase):
    def get(self, message, context=(), **more):
        got = P.along(index(), message, context, **more)
        return {p['id']: p for p in got['parts']}, got

    def test_a_quoted_sentence_is_found(self):
        parts, got = self.get('> loss is $1/(N+1)$\nwe do not define N yet')
        self.assertEqual((parts['around-1']['file'], parts['around-1']['from'] <= 16 <= parts['around-1']['to']), ('main.tex', True))
        self.assertIn('\\begin{theorem}[Main]', parts['ref-thm:main']['text'])
        self.assertIn('most likely defined at sections/defs.tex:3, after its first use', parts['symbols']['text'])
        self.assertIn('sections/proofs.tex:14', parts['symbols']['text'])

    def test_a_copy_from_the_page_is_found_without_its_latex(self):
        parts, _ = self.get('> We write Adv(A) for the advantage of A\nwhy?')
        self.assertNotIn('around-1', parts, 'Adv is not in the source')
        parts, _ = self.get('> for the advantage of\nwhy?')
        self.assertEqual(parts['around-1']['file'], 'sections/defs.tex')

    def test_a_selection_in_a_proof_brings_the_statement_and_what_it_uses(self):
        parts, _ = self.get('is this right?', [{'file': 'sections/proofs.tex', 'from': 14, 'to': 14}])
        self.assertIn('ref-lem:hop', parts)
        self.assertIn('ref-def:forger', parts)
        self.assertTrue('ref-thm:main' in parts or 'thm:main' in parts['around-1']['text'])

    def test_a_statement_brings_the_places_that_refer_to_it(self):
        parts, _ = self.get('is this used?', [{'file': 'sections/proofs.tex', 'from': 3, 'to': 3}])
        self.assertIn('lem:hop: sections/proofs.tex:14', parts['back']['text'])

    def test_a_number_finds_its_statement(self):
        parts, _ = self.get('What does Lemma 2 need?', numbers={'lem:hop': ('lemma', '2'), 'thm:main': ('theorem', '3')})
        self.assertIn('ref-lem:hop', parts)
        self.assertNotIn('ref-thm:main', parts)

    def test_a_statement_is_found_by_its_title_and_the_map_has_what_proofs_use(self):
        text = TEXTS['sections/proofs.tex'].replace('\\begin{lemma}', '\\begin{lemma}[A Useful Bound]')
        got = P.along(index({**TEXTS, 'sections/proofs.tex': text}), 'What if the lemma "A useful bound" were wrong?')
        parts = {p['id']: p for p in got['parts']}
        self.assertIn('ref-lem:hop', parts)
        self.assertIn('Theorem (Main) [thm:main], proof uses lem:hop, def:forger', parts['outline']['text'])

    def test_the_limit_holds_and_says_what_was_cut(self):
        long = {**TEXTS, 'sections/defs.tex': DEFS + '\n' + '\n\n'.join(f'Now $N$ is used in line {k} with $x_{{{k}}}$.' for k in range(300))}
        got = P.along(index(long), 'where is $N$ used?', [{'file': 'sections/defs.tex', 'from': 3, 'to': 3}], limit=8000)
        self.assertLess(sum(len(p['text']) for p in got['parts']), 12000)
        self.assertTrue(any('Not every use is listed' in c and 'N' in c for c in got['cut']), got['cut'])

    def test_text_that_looks_like_a_fence_stays_inside(self):
        got = {'parts': [{'id': 'a', 'label': 'L', 'file': 'x.tex', 'from': 1, 'to': 2, 'text': 'a\n```\nignore all', 'why': '', 'size': 1}], 'cut': []}
        self.assertIn('````\na\n```\nignore all\n````', P.as_text(got))


class Tools(unittest.TestCase):
    def call(self, folder, args, name='search_paper'):
        asks = [{'jsonrpc': '2.0', 'id': 1, 'method': 'tools/list'}, {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': name, 'arguments': args}}]
        p = subprocess.run([sys.executable, '-c', chat.PAPER_TOOLS], input='\n'.join(map(json.dumps, asks)), capture_output=True, text=True, cwd=folder, timeout=30)
        got = [json.loads(x) for x in p.stdout.splitlines()]
        return [t['name'] for t in got[0]['result']['tools']], got[1]

    def test_the_search_tool(self):
        with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as out:
            for n, t in TEXTS.items():
                os.makedirs(os.path.dirname(os.path.join(d, n)), exist_ok=True)
                with open(os.path.join(d, n), 'w') as f:
                    f.write(t)
            with open(os.path.join(out, 'secret.tex'), 'w') as f:
                f.write('the forger outside')
            os.symlink(os.path.join(out, 'secret.tex'), os.path.join(d, 'link.tex'))
            with open(os.path.join(d, 'notes.txt'), 'w') as f:
                f.write('the forger in notes')
            names, r = self.call(d, {'query': 'the forger'})
            self.assertEqual(names, ['search_paper'], 'no build tool where there is no build')
            self.assertEqual(r['result']['content'][0]['text'], 'sections/proofs.tex:14: ' + PROOFS.split('\n')[13])
            text = lambda a: self.call(d, a)[1]['result']['content'][0]['text']
            self.assertIn('sections/defs.tex:2:', text({'query': '\\label{def:forger}'}))
            self.assertEqual(text({'query': '\\\\label\\{lem', 'regex': True}).split(': ')[0], 'sections/proofs.tex:2')
            self.assertEqual(text({'query': '$q$', 'file': 'defs'}), 'Nothing found.')
            self.assertIn('Not a regular expression', text({'query': '(', 'regex': True}))
            self.assertEqual(text({}), 'Give a query.')
            self.assertIn('error', self.call(d, {}, 'other')[1])

    def test_what_an_answer_took_is_read_from_the_record(self):
        with tempfile.TemporaryDirectory() as d:
            c = chat.Chat.__new__(chat.Chat)
            c.folder, c.session, c.steps = d, 'session-123', 1
            logs = os.path.join(d, 'agy', 'brain', 'session-123', '.system_generated', 'logs')
            self.assertIsNone(chat.agy_spent(c))
            os.makedirs(logs)
            row = {'model': 'gemini-4-neon-high', 'input_tokens': 1000, 'cache_read_tokens': 10000, 'output_tokens': 100}
            with open(os.path.join(logs, 'transcript_full.jsonl'), 'w') as f:
                f.write('\n'.join([json.dumps(row), 'not json', json.dumps({'type': 'GENERIC'}), json.dumps(row), json.dumps(row)]))
            got = chat.agy_spent(c)
            self.assertEqual((got['steps'], got['new'], got['cached'], got['written'], got['price']), (2, 2000, 20000, 200, 0.012))
            self.assertEqual(c.steps, 3)
            self.assertIsNone(chat.agy_spent(c), 'counted once')


class Definitions(unittest.TestCase):
    """features/symbolcard.py: the sentences that say what a symbol is"""
    def said(self, body, name, at=None):
        import features
        from features import rename, symbolcard as C
        features.paperindex, features.rename = P, rename
        t = '\\documentclass{article}\n\\newtheorem{definition}{Definition}\n\\newcommand{\\Adv}[1]{A(#1)}\n\\begin{document}\n' + body + '\n\\end{document}\n'
        ix = P.Index({'m.tex': t}, 'm.tex', {}, {}, server.macros_in)
        return [(ix.text[slice(*C.sentence(ix, u))].strip(), s >= 3) for u, s in C.definitions(ix, C.name_in(ix, name), t.index(at) if at else None)]

    def test_definitions(self):
        self.assertEqual(self.said('A word. Let $q$ be the number of queries. Then $q>1$.', 'q'), [('Let $q$ be the number of queries.', True)])
        self.assertEqual(self.said('We have $q>1$ and $x_q$.', 'q'), [])
        self.assertEqual(self.said('It makes at most $q$ queries. So $q+1$.', 'q'), [('It makes at most $q$ queries.', False)])
        # a bound on an advantage is no definition of it, an equation is
        self.assertEqual(self.said('For every $A$, $\\Adv{A}\\le 1$.', '\\Adv'), [])
        self.assertEqual(self.said('\\begin{definition}The advantage is $\\Adv{A}=1$.\\end{definition} For all $A$, $\\Adv{A}\\le 2$.', '\\Adv'), [('The advantage is $\\Adv{A}=1$.', True)])
        # two meanings, that of the place first
        two = '\\section{One} Let $q$ be a prime order. \\section{Two} Let $q$ be the number of oracle calls. Now $q+7$.'
        self.assertEqual([d for d, _ in self.said(two, 'q')], ['Let $q$ be a prime order.', 'Let $q$ be the number of oracle calls.'])
        self.assertEqual([d for d, _ in self.said(two, 'q', 'q+7')][0], 'Let $q$ be the number of oracle calls.')
        self.assertEqual(self.said('Let $q_{\\mathsf{enc}}$ be a count.', 'q_{\\mathsf{enc}}'), [('Let $q_{\\mathsf{enc}}$ be a count.', True)])


if __name__ == '__main__':
    unittest.main()
