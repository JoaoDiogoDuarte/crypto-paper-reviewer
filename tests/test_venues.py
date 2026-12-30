r"""The venues iacrj, Springer Nature sn-jnl and USENIX Security, and what an
author's own preamble meets in every venue; text only (tests/convert_matrix.py
builds the same papers).  Run: python3 -m unittest tests.test_venues"""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import convert  # noqa: E402

FIX = os.path.join(ROOT, 'tests', 'fixtures')


def read(*parts):
    with open(os.path.join(FIX, *parts), encoding='utf-8', newline='') as f:
        return f.read()


def conv(text, target, anonymous=False, used=(), files=None):
    """(the converted file without its record, the warnings)."""
    files = files or {}
    md = convert.extract(text)
    out, warnings = convert.convert(text, md, target, anonymous, list(used), files.get, '\n'.join(files.values()))
    return convert.split_origin(out)[0], ' '.join(warnings)


def paper(preamble='', front='\\title{T}\n\\author{Ann One}\n', body='Text.\n'):
    return '\\documentclass{article}\n' + preamble + '\\begin{document}\n' + front + '\\maketitle\n\\begin{abstract}\nA.\n\\end{abstract}\n' + body + '\\end{document}\n'


class ReadTest(unittest.TestCase):
    def test_sn_jnl(self):
        md = convert.extract(read('sn-jnl-joc', 'main.tex'))
        self.assertEqual([(a['name'], a['email'], a['affiliations']) for a in md['authors']],
                         [('First Author', 'first@example.org', [0, 1]), ('Second van Author', 'second@example.org', [1, 2]), ('Third Author', '', [0])])
        self.assertEqual([(a['department'], a['name'], a['city'], a['country']) for a in md['affiliations']],
                         [('Department of Maths', 'University One', 'Porto', 'Portugal'), ('', 'Institute Two', 'Bochum', 'Germany'), ('', 'Company Three', '', '')])
        self.assertIn('A second paragraph.', md['abstract'])
        self.assertEqual((md['running_title'], md['keywords'], md['acknowledgements']), ('Short Title', ['first', 'second word'], 'We thank Dora Secret.'))

    def test_iacrj(self):
        md = convert.extract(read('iacrj-tosc', 'main.tex'))
        self.assertEqual([(a['name'], a['orcid'], a['affiliations']) for a in md['authors']],
                         [('First Author', '0000-0003-1010-8157', [0, 1]), ('Second Author', '', [1])])
        self.assertEqual(md['affiliations'][0], {'name': 'University One', 'department': 'Computer Science', 'city': 'Leuven', 'country': 'Belgium', 'ror': '031v4g827'})
        self.assertIn('\\emph{macro}', md['abstract'], 'the printed abstract, not the plain copy')
        self.assertEqual(md['license'], 'CC-BY-4.0')

    def test_usenix(self):
        text = read('usenix-sec', 'main.tex')
        md = convert.extract(text)
        self.assertEqual(md['source_class'], 'usenix')
        self.assertEqual(md['title'], 'Breaking Things: An Example')
        self.assertEqual([a['name'] for a in md['authors']], ['First N.\\ Author', 'Second Author'])
        self.assertNotIn('usenix}', conv(text, 'llncs')[0])
        # article is another venue than the paper's own: no "restored" there
        self.assertNotIn('Restored', conv(conv(text, 'llncs')[0], 'article')[1])


class WriteTest(unittest.TestCase):
    MD = {'title': 'T', 'authors': [{'name': 'Ada de Lovelace', 'email': 'a@x.org', 'orcid': '0000-0000-0000-0001', 'affiliations': [0, 1]},
                                    {'name': 'Bo Two', 'email': '', 'orcid': '', 'affiliations': [1]}],
          'affiliations': [{'name': 'Uni', 'department': 'Maths', 'city': 'Porto', 'country': 'Portugal', 'ror': ''},
                           {'name': 'Lab', 'department': '', 'city': '', 'country': '', 'ror': ''}],
          'keywords': ['AAD', 'b'], 'abstract': 'A.', 'license': 'CC-by', 'running_title': 'R'}

    def both(self, target, anonymous=False):
        return '\n'.join(convert.front_matter(self.MD, target, anonymous))

    def test_front_matter(self):
        sn = self.both('springer')
        for x in (r'\title[R]{T}', r'\author*[1,2]{\fnm{Ada} \sur{de Lovelace}}\email{a@x.org}', r'\author[2]{\fnm{Bo} \sur{Two}}',
                  r'\affil[1]{\orgdiv{Maths}, \orgname{Uni}, \orgaddress{\city{Porto}, \country{Portugal}}}', r'\affil[2]{\orgname{Lab}}',
                  r'\keywords{\relax AAD, b}', r'\abstract{A.}'):
            self.assertIn(x, sn)
        us = self.both('usenix')
        self.assertIn('{\\rm Ada de Lovelace} \\\\\nMaths, Uni, Porto, Portugal \\\\\nLab \\\\\na@x.org\n\\and\n{\\rm Bo Two} \\\\\nLab}', us)
        ij = self.both('iacrj')
        for x in (r'\license{CC-BY-4.0}', r'\title[running = {R}]{T}', r'\addauthor[inst = {1,2}, email = {a@x.org}, orcid = {0000-0000-0000-0001}]{Ada de Lovelace}',
                  r'\addaffiliation[department = {Maths}, city = {Porto}, country = {Portugal}]{Uni}', '\\begin{abstract}'):
            self.assertIn(x, ij)

    def test_a_department_is_kept_in_every_venue(self):
        for t in convert.TARGETS:
            self.assertIn('Maths', self.both(t), t)

    def test_anonymous_has_no_names(self):
        for source in ('eprint-article', 'sn-jnl-joc', 'iacrj-tosc', 'usenix-sec', 'habits-article'):
            for t in convert.TARGETS:
                with self.subTest(source=source, target=t):
                    out, warnings = conv(read(source, 'main.tex'), t, True)
                    for word in ('Lovelace', 'Berg', 'Author}', 'example.org', 'Dora', 'Porto', 'Leuven', 'Institution', 'Secret', 'Ann One'):
                        self.assertNotIn(word, out)
                    self.assertIn('origin', warnings)      # the record of the original has them


class PreambleTest(unittest.TestCase):
    def test_margins_and_fonts_of_the_venue(self):
        text = paper('\\usepackage[margin=1in]{geometry}\n\\geometry{top=2cm}\n\\usepackage{lmodern,booktabs}\n')
        for t in convert.TARGETS:
            out, warnings = conv(text, t)
            self.assertEqual('geometry' in out, t == 'article', t)
            self.assertEqual('geometry dropped' in warnings, t != 'article', t)
            self.assertIn('booktabs', out)
        self.assertNotIn('lmodern', conv(text, 'usenix')[0])

    def test_options_of_packages_the_class_loads_go_before_it(self):
        text = paper('\\usepackage[dvipsnames,table]{xcolor}\n')
        for t in ('iacrj', 'iacrcc', 'iacrtrans', 'usenix', 'springer', 'acmart', 'lipics'):
            out, _ = conv(text, t)
            self.assertLess(out.index('\\PassOptionsToPackage{dvipsnames,table}{xcolor}'), out.index('\\documentclass'), t)
            self.assertIn('\\usepackage{xcolor}', out)
        self.assertIn('\\usepackage[dvipsnames,table]{xcolor}', conv(text, 'llncs')[0])

    def test_cleveref_after_hyperref_in_the_iacr_classes(self):
        text = paper('\\usepackage{hyperref}\n\\usepackage[capitalise]{cleveref}\n\\newtheorem{theorem}{Theorem}\n\\theoremstyle{definition}\n'
                     '\\newtheorem{fact}[theorem]{Fact}\n\\crefname{fact}{Fact}{Facts}\n', body='\\cref{a}\n')
        for t in ('iacrj', 'iacrcc', 'iacrtrans'):
            out, _ = conv(text, t, used=['theorem', 'fact', 'conjecture'])
            order = [out.index(x) for x in (r'\AtEndPreamble{\usepackage[capitalise]{cleveref}}',
                                            r'\AtEndPreamble{\theoremstyle{definition}\newtheorem{fact}[theorem]{Fact}}',
                                            r'\AtEndPreamble{\crefname{fact}{Fact}{Facts}}')]
            self.assertEqual(order, sorted(order))
            self.assertIn(r'\crefname{conjecture}{Conjecture}{Conjectures}', out)
            self.assertNotIn(r'\newtheorem{theorem}{Theorem}', out)

    def test_a_numbered_claim_stays_numbered(self):
        text = paper('\\newtheorem{claim}{Claim}\n')
        for t in ('llncs', 'iacrj', 'iacrcc', 'iacrtrans'):
            out, _ = conv(text, t, used=['claim'])
            self.assertLess(out.index('\\let\\claim\\relax'), out.index('\\newtheorem{claim}{Claim}'), t)
        self.assertNotIn('\\newtheorem{claim}', conv(paper('\\newtheorem*{claim}{Claim}\n'), 'iacrj', used=['claim'])[0])

    def test_theorems_of_the_old_class_are_defined_when_the_new_one_has_none(self):
        text = '\\documentclass{llncs}\n' + paper().split('\n', 1)[1]
        for t in convert.TARGETS:
            out, _ = conv(text, t, used=['theorem', 'question'])
            owned = convert.PREDEFINED_THEOREMS.get(t, set())
            for e in ('theorem', 'question'):
                self.assertEqual(f'newtheorem{{{e}}}' in out, e not in owned, (t, e))

    def test_natbib(self):
        text = paper('\\usepackage[authoryear,round]{natbib}\n', body='\\citet*{k} \\citeauthor{k}\n\\bibliographystyle{plainnat}\n\\bibliography{r}\n')
        out, _ = conv(text, 'article')
        self.assertIn('\\usepackage[authoryear,round]{natbib}', out)
        self.assertIn('\\bibliographystyle{plainnat}', out)
        for t in ('ieee', 'llncs', 'lipics', 'iacrtrans', 'iacrj', 'iacrcc', 'usenix'):
            out, warnings = conv(text, t)
            self.assertNotIn('natbib', out, t)
            self.assertIn('\\ProvideDocumentCommand{\\citet}', out)
            self.assertIn('become \\cite', warnings)
        for t in ('springer', 'acmart'):
            self.assertNotIn('natbib', conv(text, t)[0], t)
        for t in ('iacrj', 'springer'):
            self.assertNotIn('\\bibliographystyle{', conv(text, t)[0], t + ' sets its own style')

    def test_abstract_in_a_file(self):
        text = read('habits-article', 'main.tex')
        files = {'sections/abstract': read('habits-article', 'sections', 'abstract.tex')}
        for t in convert.TARGETS:
            out, warnings = conv(text, t, files=files)
            self.assertIn('The abstract in a file.', out, t)
            self.assertNotIn('\\input{sections/abstract}', out)
            self.assertIn('copied into the main file', warnings)

    def test_the_note_of_a_title(self):
        text = paper(front='\\title{T\\thanks{At \\emph{Lab}.}}\n\\author{Ann One}\n')
        own = {'iacrj': 'genericfootnote', 'iacrcc': 'genericfootnote', 'acmart': 'titlenote', 'springer': 'artnote'}
        for t in convert.TARGETS:
            out, _ = conv(text, t)
            self.assertIn('\\' + own.get(t, 'thanks') + '{At \\emph{Lab}.}', out, t)
            self.assertEqual(convert.extract(out)['title'], '\\'.join(['T', 'thanks{At ', 'emph{Lab}.}']), t)
            self.assertNotIn('Lab', conv(text, t, True)[0], t)
        ieee = conv(text, 'ieee')[0]        # IEEEtran prints it only with this, which no other class knows
        self.assertLess(ieee.index('\\IEEEoverridecommandlockouts'), ieee.index('\\begin{document}'))
        for t in convert.TARGETS:
            self.assertEqual(conv(ieee, t)[0].count('\\IEEEoverridecommandlockouts'), int(t == 'ieee'), t)
        for t, name in own.items():         # and from there into a class without the command
            back, _ = conv(conv(text, t)[0], 'llncs')
            self.assertNotIn(name, back)
            self.assertIn('\\title{T\\thanks{At \\emph{Lab}.}}', back)

    def test_usenix_asks_for_its_appendices(self):
        self.assertIn('Ethical Considerations, Open Science', conv(paper(), 'usenix')[1])
        self.assertNotIn('Ethical', conv(read('usenix-sec', 'main.tex'), 'usenix')[1])
        new = convert.new_main({}, 'usenix', True)
        self.assertLess(new.index('\\section*{Open Science}'), new.index('\\bibliography{'))


class InstalledTest(unittest.TestCase):
    def test_every_target_names_its_class(self):
        self.assertEqual(set(convert.CLASS_FILES), set(convert.TARGETS))
        self.assertEqual(set(convert.REQUIRED), set(convert.TARGETS))
        self.assertIn('https://www.usenix.org/', convert.install_hint('usenix'))

    def test_the_bundled_ones_are_found(self):
        import server
        for t in ('iacrj', 'iacrcc', 'iacrtrans', 'springer', 'lipics'):
            self.assertTrue(server.class_installed(t), t)


if __name__ == '__main__':
    unittest.main()
