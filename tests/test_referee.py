"""The server side of the reader of a PDF: files that are damaged or made to
harm, the file dialog, and what is on disk.  No browser, no window."""
import os
import random
import stat
import sys
import tempfile
import time
import unittest
import zlib
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from features import pdflinks, referee  # noqa: E402
import server  # noqa: E402,F401


def pdf(extra=b'', first=b'<< /Title (One) /Dest [4 0 R /XYZ 0 700 null] >>'):
    objs = [b'<< /Type /Catalog /Pages 2 0 R /Outlines 6 0 R >>', b'<< /Type /Pages /Count 1 /Kids [4 0 R] /MediaBox [0 0 612 792] >>',
            b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
            b'<< /Type /Page /Parent 2 0 R /Contents 5 0 R /Resources << /Font << /F 3 0 R >> >> /Annots [<< /Subtype /Link /Rect [72 700 120 712] /Dest [4 0 R /XYZ 0 500 null] >>'
            b' << /Subtype /Link /Rect [72 600 120 612] /A << /S /URI /URI (javascript:alert) >> >>] >>',
            b'<< /Length 42 >>\nstream\nBT /F 10 Tf 72 700 Td (Hello the page) Tj ET\nendstream', b'<< /First 7 0 R >>', first]
    out, at = b'%PDF-1.5\n', []
    for i, o in enumerate(objs):
        at.append(len(out))
        out += b'%d 0 obj\n%s\nendobj\n' % (i + 1, o)
    out += extra
    x = len(out)
    return out + b'xref\n0 8\n0000000000 65535 f \n' + b''.join(b'%010d 00000 n \n' % a for a in at) + b'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % x


class Reader(unittest.TestCase):
    def test_links_and_outline(self):
        r = pdflinks.read(pdf())
        self.assertEqual(r['pages'][0]['links'], [[72, 80, 120, 92, 0, 292]])       # the javascript: address is left out
        self.assertEqual(r['outline'], [[0, 'One', 0, 92]])

    def test_damaged(self):
        rnd, good = random.Random(5), pdf()
        t = time.monotonic()
        for _ in range(1500):
            b = bytearray(good)
            for _ in range(rnd.randint(1, 12)):
                i = rnd.randrange(len(b))
                k = rnd.random()
                if k < .5:
                    b[i] = rnd.randrange(256)
                elif k < .8:
                    del b[i:i + rnd.randint(1, 40)]
                else:
                    b[i:i] = rnd.choice([b'<<', b'[', b'(', b'1 0 R', b'-1', b'9' * 30, b'/Kids'])
            r = pdflinks.read(bytes(b))
            self.assertEqual(set(r), {'pages', 'outline', 'title'})
        self.assertLess(time.monotonic() - t, 30)

    def test_hostile(self):
        bomb = zlib.compress(b' ' * (80 << 20))
        cases = {'nested': pdf(b'9 0 obj\n' + b'[' * 200000 + b'\nendobj\n'),
                 'outline that goes round': pdf(first=b'<< /Title (One) /Next 7 0 R /First 7 0 R /Dest [4 0 R /Fit] >>'),
                 'bombs': pdf(b''.join(b'%d 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length %d >>\nstream\n%s\nendstream\nendobj\n' % (n, len(bomb), bomb) for n in range(20, 30))),
                 'open brackets': b'%PDF-1.5\n' + b'1 0 obj (' * 30000}
        for name, data in cases.items():
            with self.subTest(name):
                t = time.monotonic()
                pdflinks.read(data)
                self.assertLess(time.monotonic() - t, 12)


class Folder(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        self.old = referee.server.KEYS_FILE
        referee.server.KEYS_FILE = os.path.join(self.dir, 'config', 'keys.json')

    def tearDown(self):
        referee.server.KEYS_FILE = self.old
        self.tmp.cleanup()

    def file(self, name, data):
        p = os.path.join(self.dir, name)
        with open(p, 'wb') as f:
            f.write(data)
        return p

    def test_opens_and_keeps_private(self):
        main = referee.folder_of(self.file('a.pdf', pdf()))
        key = referee.key_of(main)
        self.assertTrue(key)
        self.assertEqual(stat.S_IMODE(os.stat(referee.base()).st_mode), 0o700)
        self.assertEqual([w[4] for w in referee.load(referee.cache(key, 'layout.json'))['pages'][0]['words']], ['Hello', 'the', 'page'])
        self.assertTrue(referee.is_submission(os.path.join(self.dir, 'a.pdf')))
        self.assertFalse(referee.is_submission(self.file('b.pdf', pdf(b'% other\n'))))

    def test_refused_in_words(self):
        for name, data in (('cut.pdf', pdf()[:60]), ('junk.pdf', b'%PDF-1.5\n' + os.urandom(3000)), ('empty.pdf', b''), ('text.pdf', b'hello')):
            with self.subTest(name), self.assertRaises(referee.RefereeError):
                referee.folder_of(self.file(name, data))
        self.assertEqual([n for n in (os.listdir(referee.base()) if os.path.isdir(referee.base()) else []) if n.startswith('.tmp')], [])
        for key in ('../x', 'a' * 31, None, 'A' * 32):
            with self.assertRaises(referee.RefereeError):
                referee.folder(key)

    def test_dialog(self):
        p = self.file('zenity', b'#!/bin/sh\necho "/some where/a b.pdf"\n')
        os.chmod(p, 0o755)
        with mock.patch.dict(os.environ, {'PATH': self.dir + os.pathsep + '/usr/bin:/bin'}), mock.patch.object(referee.server, 'PAPER', None):
            self.assertEqual(referee.do_pick({}), {'path': '/some where/a b.pdf'})
            self.file('zenity', b'#!/bin/sh\nexit 1\n')
            self.assertEqual(referee.do_pick({}), {'path': ''})
        with mock.patch.dict(os.environ, {'PATH': os.path.join(self.dir, 'none')}), mock.patch.object(referee.server, 'PAPER', None):
            with self.assertRaises(referee.RefereeError):
                referee.do_pick({})


if __name__ == '__main__':
    unittest.main()
