"""The bytes of a paper's files: what one did not touch is written back as it was."""
import os
import random
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server                                    # noqa: E402
from features import textfiles                   # noqa: E402


class Folder(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pe-text-')
        self.was = server.PAPER, server.MAIN
        server.PAPER, server.MAIN = self.tmp, 'main.tex'
        textfiles.server = server
        self.put('main.tex', b'\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n')

    def tearDown(self):
        server.PAPER, server.MAIN = self.was
        shutil.rmtree(self.tmp)

    def put(self, name, data):
        with open(os.path.join(self.tmp, name), 'wb') as f:
            f.write(data)

    def get(self, name):
        with open(os.path.join(self.tmp, name), 'rb') as f:
            return f.read()


class TextFilesTest(Folder):
    def test_every_byte_comes_back(self):
        rng = random.Random(7)
        some = ['Müller'.encode(), 'Müller'.encode('latin-1'), b'\r\n', b'\n', b'\r', b'plain', '𝔸–“x”'.encode(), b'\x80\x81\xff', '\uedfc\uf7fc'.encode(), b'\xef\xbb\xbf', b'\x00']
        cases = [bytes(rng.randrange(256) for _ in range(rng.randrange(40))) for _ in range(3000)]
        cases += [b''.join(rng.choice(some) for _ in range(rng.randrange(8))) for _ in range(6000)]
        cases += [bytes(range(256)), b'']
        for head in (b'', b'\\usepackage[latin1]{inputenc}', b'\\usepackage[latin2]{inputenc}', b'\\usepackage[koi8-r]{inputenc}'):
            self.put('main.tex', head + b'\\begin{document}')
            for data in cases:
                self.put('a.tex', data)
                text = textfiles.read(os.path.join(self.tmp, 'a.tex'))
                self.assertEqual(textfiles.encode(text, textfiles.how(data)), data)
                text.encode('utf-8')                              # (goes to the page and into History)
                # and something typed at the end changes nothing before it
                textfiles.write(os.path.join(self.tmp, 'a.tex'), text + ' typed')
                self.assertEqual(self.get('a.tex'), data + b' typed')

    def test_latin1(self):
        self.put('a.tex', "Müller's schöne".encode('latin-1'))
        p = os.path.join(self.tmp, 'a.tex')
        self.assertEqual(textfiles.read(p), "Müller's schöne")
        textfiles.write(p, "Müller's schöne Straße")
        self.assertEqual(self.get('a.tex'), "Müller's schöne Straße".encode('latin-1'))
        with self.assertRaisesRegex(ValueError, 'Latin-1, which has no “ő”'):
            textfiles.write(p, 'Erdős')
        self.assertEqual(self.get('a.tex'), "Müller's schöne Straße".encode('latin-1'))
        self.assertEqual(sorted(os.listdir(self.tmp)), ['a.tex', 'main.tex'])

    def test_a_file_without_accents_takes_the_encoding_of_the_paper(self):
        p = os.path.join(self.tmp, 'a.tex')
        for head, want in ((b'', 'utf-8'), (b'\\usepackage[latin1]{inputenc}', 'latin-1'), (b'%\\usepackage[latin1]{inputenc}', 'utf-8'), (b'\\usepackage[utf8]{inputenc}', 'utf-8')):
            self.put('main.tex', head + b'\n\\begin{document}')
            self.put('a.tex', b'plain')
            textfiles.write(p, 'schön')
            self.assertEqual(self.get('a.tex'), 'schön'.encode(want), head)
        self.put('main.tex', b'\\input{pre}\n\\begin{document}')
        self.put('pre.tex', b'\\usepackage[latin1]{inputenc}')
        self.put('a.tex', b'plain')
        textfiles.write(p, 'schön')
        self.assertEqual(self.get('a.tex'), 'schön'.encode('latin-1'))

    def test_a_stray_byte_comes_back_with_its_text(self):
        data = 'schön '.encode() + b'\xf6 end'
        p = os.path.join(self.tmp, 'a.tex')
        self.put('a.tex', data)
        text = textfiles.read(p)
        textfiles.write(p, 'schön')                  # deleted, saved, undone, saved
        textfiles.write(p, text)
        self.assertEqual(self.get('a.tex'), data)
        textfiles.write(os.path.join(self.tmp, 'new.tex'), text)      # moved into a file of its own
        self.assertEqual(self.get('new.tex'), data)
        self.put('b.tex', 'schön'.encode('latin-1'))   # pasted into a Latin-1 file, where the byte is a letter
        textfiles.write(os.path.join(self.tmp, 'b.tex'), 'schön ' + text)
        self.assertEqual(self.get('b.tex'), 'schön schön ö end'.encode('latin-1'))

    def test_a_link_stays_a_link(self):
        self.put('shared.tex', b'shared')
        os.chmod(os.path.join(self.tmp, 'shared.tex'), 0o640)
        p = os.path.join(self.tmp, 'body.tex')
        os.symlink('shared.tex', p)
        textfiles.write(p, 'new')
        self.assertTrue(os.path.islink(p))
        self.assertEqual(self.get('shared.tex'), b'new')
        self.assertEqual(os.stat(p).st_mode & 0o777, 0o640)


class HardLinkTest(Folder):
    """A file with a second name stays one file, also when a save is broken off."""
    def setUp(self):
        super().setUp()
        self.state, server.STATE = server.STATE, os.path.join(self.tmp, '.paper-editor')
        os.makedirs(server.STATE)
        self.a, self.b = os.path.join(self.tmp, 'a.tex'), os.path.join(self.tmp, 'other.txt')
        self.old = 'Müller and the first words.\n'.encode()
        self.put('a.tex', self.old)
        os.link(self.a, self.b)
        self.left = os.path.join(server.STATE, 'history', 'unfinished')

    def tearDown(self):
        server.STATE = self.state
        super().tearDown()

    def test_both_names_have_the_new_text(self):
        for text in ('Müller, much longer than it was before. ' * 400, 'short', '', 'Again é'):
            textfiles.write(self.a, text)
            self.assertEqual(self.get('other.txt'), text.encode())
            self.assertEqual(os.stat(self.a).st_nlink, 2)
            self.assertEqual(os.listdir(self.left), [])

    def test_a_read_only_one_stays_read_only(self):
        os.chmod(self.a, 0o444)
        textfiles.write(self.a, 'new')
        self.assertEqual((self.get('other.txt'), os.stat(self.a).st_mode & 0o777), (b'new', 0o444))

    def test_a_write_that_fails_leaves_the_old_text(self):
        real, calls = os.write, []

        def full(fd, data):
            calls.append(1)
            if len(calls) == 1:
                return real(fd, bytes(data[:5]))
            if len(calls) == 2:
                raise OSError(28, 'No space left on device')
            return real(fd, data)
        os.write = full
        try:
            with self.assertRaises(OSError):
                textfiles.write(self.a, 'XXXXXXXXXXXX' * 9)
        finally:
            os.write = real
        self.assertEqual((self.get('a.tex'), self.get('other.txt')), (self.old, self.old))
        self.assertEqual(os.listdir(self.left), [])

    def killed(self, new, at):
        """A process that is killed after `at` bytes of the new text."""
        pid = os.fork()
        if not pid:
            real = os.write

            def some(fd, data):
                real(fd, bytes(data[:at]))
                os.kill(os.getpid(), 9)
            os.write = some
            textfiles.write(self.a, new)
            os._exit(0)
        os.waitpid(pid, 0)

    @unittest.skipUnless(hasattr(os, 'fork'), 'needs fork')
    def test_killed_in_the_middle_the_old_text_is_back_at_the_start(self):
        for new in ('A text that is longer than the old one, by far. ' * 3, 'Shorter.'):
            for at in (0, 4, 8):
                self.killed(new, at)
                self.assertEqual(len(os.listdir(self.left)), 1)
                textfiles.bring_back(lambda *a: None)
                self.assertEqual((self.get('a.tex'), self.get('other.txt')), (self.old, self.old), (new, at))
                self.assertEqual(os.listdir(self.left), [])

    @unittest.skipUnless(hasattr(os, 'fork'), 'needs fork')
    def test_what_somebody_wrote_since_is_left(self):
        self.killed('A text that is longer than the old one, by far.', 9)
        self.put('a.tex', b'Written by another program meanwhile.\n')
        self.assertEqual(textfiles.bring_back(lambda *a: None), [])
        self.assertEqual(self.get('a.tex'), b'Written by another program meanwhile.\n')

    def test_a_copy_that_names_a_file_outside_the_paper_does_nothing(self):
        import hashlib
        import json
        out = tempfile.mkdtemp(prefix='pe-out-')
        try:
            p = os.path.join(out, 'x.tex')
            with open(p, 'wb') as f:
                f.write(b'abXX')
            os.makedirs(self.left)
            with open(os.path.join(self.left, '.editor-1.kept'), 'wb') as f:
                f.write(json.dumps({'path': p, 'old': 4, 'new': 4, 'sum': hashlib.sha1(b'evilabXY').hexdigest()}).encode() + b'\nevilabXY')
            textfiles.bring_back(lambda *a: None)
            with open(p, 'rb') as f:
                self.assertEqual(f.read(), b'abXX')
        finally:
            shutil.rmtree(out)


class NamedEncodingTest(Folder):
    """The line that names the encoding is changed; the bytes of the sections stay."""
    def setUp(self):
        super().setUp()
        self.state, server.STATE = server.STATE, os.path.join(self.tmp, '.paper-editor')
        os.makedirs(server.STATE)

    def tearDown(self):
        server.STATE = self.state
        super().tearDown()

    def main(self, enc):
        self.put('main.tex', b'\\documentclass{article}\n' + (b'\\usepackage[%s]{inputenc}\n' % enc if enc else b'') + b'\\begin{document}\nx\n\\end{document}\n')

    def test_read_as_before_when_the_line_names_utf8_or_is_gone(self):
        p = os.path.join(self.tmp, 'body.tex')
        self.put('body.tex', 'Erdős and Müller.'.encode('iso8859-2'))
        self.main(b'latin2')
        self.assertEqual(textfiles.read(p), 'Erdős and Müller.')
        for enc in (b'utf8', b''):
            self.main(enc)
            self.assertEqual(textfiles.read(p), 'Erdős and Müller.')
            textfiles.write(p, 'Erdős, Őry and Müller.')
            self.assertEqual(self.get('body.tex'), 'Erdős, Őry and Müller.'.encode('iso8859-2'))
            textfiles.write(p, 'Erdős and Müller.')
        self.main(b'latin1')          # another one named: as LaTeX reads it
        self.assertEqual(textfiles.read(p), 'Erdõs and Müller.')

    def test_an_edit_made_in_the_reading_from_before(self):
        data = 'Erdős wrote.\n\nMüller and Őry\n\nLast őű.\n'.encode('iso8859-2')
        was = data.decode('cp1252')
        self.assertIn('Erdõs', was)
        for text, want in ((was.replace('wrote', 'wrote this'), data.replace(b'wrote', b'wrote this')),
                           (was.replace('and', 'and Ő and'), data.replace(b'and', b'and \xd5 and')),
                           ('ű' + was.replace('Müller', 'Müllers') + 'ő', b'\xfb' + data.replace(b'ller', b'llers') + b'\xf5'),
                           (was.replace('Erdõs', 'Erdõsx'), data.replace(b's wrote', b'sx wrote')), ('', b'')):
            self.assertEqual(textfiles.carried(data, 'cp1252', text, 'iso8859-2'), want)


if __name__ == '__main__':
    unittest.main()
