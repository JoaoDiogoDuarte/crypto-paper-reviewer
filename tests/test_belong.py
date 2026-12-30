"""Which changes of the assistant are one (features/belong.py):
python3 -m unittest tests.test_belong"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from features import belong      # noqa: E402
from features.chat import blocks    # noqa: E402

TABLE = 'x\n\\begin{tabular}{ll}\nA & B \\\\\n1 & a2 \\\\\n3 & b4 \\\\\n5 & c6 \\\\\n\\end{tabular}\ny\n'
PARAS = [f'Paragraph number {i} speaks of thing{i} and says why thing{i} is so good here.' for i in range(20)]
PAPER = '\n\n'.join(PARAS) + '\n'


def cut(**files):
    got = {}
    for name, (a, b) in files.items():
        a, b = a.splitlines(True), b.splitlines(True)
        got[name.replace('_', '.')] = (a, b, blocks(a, b))
    return belong.together(got)


class Belong(unittest.TestCase):
    def test_apart(self):
        got = cut(m_tex=(PAPER, PAPER.replace('number 1 ', 'nmber 1 ').replace('number 3 ', 'no 3 ')))
        self.assertEqual([x[2] for x in got], [[], []])
        got = cut(m_tex=(TABLE, TABLE.replace('a2', 'a9').replace('c6', 'c7')))
        self.assertEqual([x[2] for x in got], [[], []], 'two cells are decided one by one')

    def test_table(self):
        turned = TABLE.replace('1 & a2', 'first').replace('5 & c6', '1 & a2').replace('first', '5 & c6')
        self.assertEqual(len(cut(m_tex=(TABLE, turned))), 1, 'rows in another order')
        self.assertEqual(len(cut(m_tex=(TABLE, TABLE.replace('{ll}', '{lll}').replace(' \\\\', ' & 0 \\\\')))), 1, 'a new column')

    def test_moved(self):
        near, far = PARAS[:], PARAS[:]
        near.insert(3, near.pop(1))
        far.insert(15, far.pop(1))
        self.assertEqual(len(cut(m_tex=(PAPER, '\n\n'.join(near) + '\n'))), 1)
        self.assertEqual([x[2] for x in cut(m_tex=(PAPER, '\n\n'.join(far) + '\n'))], [[1], [0]])

    def test_opened_and_closed(self):
        new = PAPER.replace('Paragraph number 2 ', '\\begin{quote}\nParagraph number 2 ').replace('Paragraph number 4 ', '\\end{quote}\nParagraph number 4 ')
        self.assertEqual(len(cut(m_tex=(PAPER, new))), 1)

    def test_names(self):
        old = '\\section{A}\\label{sec:a}\n' + PAPER + 'See \\cref{sec:a}.\n'
        self.assertEqual([x[2] for x in cut(m_tex=(old, old.replace('sec:a', 'sec:b')))], [[1], [0]], 'a label renamed')
        got = cut(m_tex=(PAPER, PAPER.replace('thing7 is', 'thing7 \\cite{K1} is')), r_bib=('', '@book{K1,\n title={x}}\n'))
        self.assertEqual([x[2] for x in got], [[1], []], 'the entry can go in without the citation, not the other way round')


if __name__ == '__main__':
    unittest.main()
