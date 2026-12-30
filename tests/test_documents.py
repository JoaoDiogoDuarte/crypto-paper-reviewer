"""A folder of several documents, and a paper whose class stands in a file that
two main files read, in a switch between them."""
import json
import os
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import convert                                   # noqa: E402
import server                                    # noqa: E402

BODY = '\\title{Turnips in the Standard Model}\n\\begin{document}\n\\maketitle\n\\input{sections/intro}\n\\end{document}\n'
FILES = {
    'main.tex': '\\input{sections/preamble}\n' + BODY,
    'eprint.tex': '\\def\\iacrccmode{}\n\\input{sections/preamble}\n' + BODY,
    'sections/preamble.tex': '\\ifdefined\\iacrccmode\n  \\documentclass[version=preprint]{iacrcc}\n\\else\n  \\documentclass[runningheads]{llncs}\n\\fi\n\\usepackage{amsmath}\n',
    'sections/intro.tex': '\\section{Introduction}\nTurnips are hard.\n',
}


class DocumentsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix='pe-documents-'))
        self.was = server.PAPER, server.MAIN, server.ROOT, server.STATE, server.CACHE, server.RECENT_FILE
        server.PAPER, server.MAIN, server.ROOT = self.tmp, 'main.tex', self.tmp
        server.STATE = os.path.join(self.tmp, '.paper-editor')
        server.CACHE = os.path.join(server.STATE, 'cache')
        server.RECENT_FILE = os.path.join(self.tmp, 'config', 'recent.json')
        for name, text in FILES.items():
            self.put(name, text)

    def tearDown(self):
        server.PAPER, server.MAIN, server.ROOT, server.STATE, server.CACHE, server.RECENT_FILE = self.was
        shutil.rmtree(self.tmp)

    def put(self, name, text):
        path = os.path.join(self.tmp, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w') as f:
            f.write(text)

    def names(self, **more):
        return [d['main'] for d in server.documents(self.tmp, **more)]

    def test_the_class_each_document_uses_and_where_it_stands(self):
        self.assertEqual((server.docclass(), server.class_file()), ('llncs/runningheads', 'sections/preamble.tex'))
        server.MAIN = 'eprint.tex'
        self.assertEqual((server.docclass(), server.class_file()), ('iacrcc/version=preprint', 'sections/preamble.tex'))

    def test_a_switch_that_cannot_be_read_is_decided_by_the_last_build(self):
        self.put('sections/preamble.tex', FILES['sections/preamble.tex'].replace('\\ifdefined\\iacrccmode', '\\ifnum\\pdfstrcmp{\\jobname}{eprint}=0'))
        self.put('main.log', 'This is pdfTeX\nDocument Class: llncs 2023/01/01 v2.23\nDocument Class: article 2024/01/01\n')
        self.assertEqual(server.docclass(), 'llncs/runningheads')

    def test_two_documents_and_never_the_preamble(self):
        docs = server.documents(self.tmp)
        self.assertEqual([(d['main'], d['title'], d['kind'], d['class']) for d in docs],
                         [('main.tex', 'Turnips in the Standard Model', '', 'llncs'), ('eprint.tex', 'Turnips in the Standard Model', '', 'iacrcc')])
        self.assertEqual(server.documents(os.path.join(self.tmp, 'sections')), [])

    def test_the_likeliest_first_then_the_one_opened_last(self):
        self.put('talk.tex', '\\documentclass{beamer}\n\\title{The talk}\n\\begin{document}\nHi\n\\end{document}\n')
        self.put('answer.tex', '\\documentclass{letter}\n\\begin{document}\nDear editor,\n\\end{document}\n')
        self.put('talk.pdf', 'x')                 # built last, and still not the paper
        self.assertEqual(self.names(), ['main.tex', 'eprint.tex', 'talk.tex', 'answer.tex'])
        self.assertEqual([d['kind'] for d in server.documents(self.tmp)], ['', '', 'slides', 'letter'])
        self.put('config/recent.json', json.dumps({'last': self.tmp + '/talk.tex', 'recent': [{'path': self.tmp + '/talk.tex', 't': 9}, {'path': self.tmp + '/eprint.tex', 't': 5}]}))
        self.assertEqual(self.names(), ['talk.tex', 'eprint.tex', 'main.tex', 'answer.tex'])

    def test_the_converted_copy_is_named_as_one(self):
        resolve = lambda n: FILES.get(n if n.endswith('.tex') else n + '.tex')
        md = {'title': 'Turnips', 'authors': [], 'affiliations': []}
        server.MAIN = 'eprint.tex'
        text, _ = convert.convert(FILES['eprint.tex'], {**server.metadata()['metadata'], 'title': md['title']}, 'ieee', False, [], resolve, FILES['sections/intro.tex'])
        self.assertIn('Converted by paper-editor from iacrcc', text)
        self.assertEqual(len(convert.active_tex(convert.strip_comments(text)).split('\\documentclass')), 2, 'one class')
        self.put('converted/ieee/eprint-ieee.tex', text)
        self.assertEqual(self.names(), ['main.tex', 'eprint.tex'])
        self.assertEqual([d['kind'] for d in server.documents(self.tmp, True)], ['', '', 'copy'])


if __name__ == '__main__':
    unittest.main()
