"""The program started twice on one folder: two saves of one file at the same
moment.  One is written, the other is refused, never both "Saved"."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEXT = '\\documentclass{article}\n\\begin{document}\nThe first words.\n\\end{document}\n'


class TwoPrograms(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pe-two-')
        self.paper = os.path.join(self.tmp, 'paper')
        os.makedirs(self.paper)
        self.file = os.path.join(self.paper, 'main.tex')
        with open(self.file, 'w', encoding='utf-8') as f:
            f.write(TEXT)
        self.servers = []
        for k in range(2):
            env = {**os.environ, 'XDG_CONFIG_HOME': os.path.join(self.tmp, f'c{k}'), 'XDG_CACHE_HOME': os.path.join(self.tmp, f'h{k}'), 'PE_NO_RELOAD': '1'}
            p = subprocess.Popen([sys.executable, '-u', os.path.join(ROOT, 'server.py'), self.file, '--no-open', '--port', str(self.free())],
                                 stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, env=env)
            url = None
            for line in p.stdout:
                m = re.search(r'on (http://\S+)', line)
                if m:
                    url = m.group(1)
                    break
            threading.Thread(target=p.stdout.read, daemon=True).start()
            page = urllib.request.urlopen(url, timeout=20).read().decode()
            token = re.search(r'name="token" content="([^"]+)"', page).group(1)
            self.servers.append((p, url, token))

    def tearDown(self):
        for p, _, _ in self.servers:
            p.terminate()
            p.wait(10)
            p.stdout.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    @staticmethod
    def free():
        import socket
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            return s.getsockname()[1]

    def save(self, k, text):
        _, url, token = self.servers[k]
        body = json.dumps({'name': 'main.tex', 'base': self.hash, 'text': text, 'build': False}).encode()
        req = urllib.request.Request(url + 'api/save', body, {'Content-Type': 'application/json', 'X-Token': token})
        try:
            return urllib.request.urlopen(req, timeout=20).status
        except urllib.error.HTTPError as e:
            return e.code

    def test_two_saves_at_the_same_moment(self):
        sys.path.insert(0, ROOT)
        import server
        now = TEXT
        for n in range(25):
            self.hash = server.sha(now)
            texts, got, gate = [now.replace('words.', f'words. Program {k}, {n}.') for k in range(2)], [None, None], threading.Barrier(2)

            def go(k):
                gate.wait()
                got[k] = self.save(k, texts[k])
            ts = [threading.Thread(target=go, args=(k,)) for k in range(2)]
            for t in ts:
                t.start()
            for t in ts:
                t.join()
            self.assertEqual(sorted(got), [200, 409], f'round {n}: one saved, one refused')
            with open(self.file, encoding='utf-8') as f:
                now = f.read()
            self.assertEqual(now, texts[got.index(200)], 'the one that says Saved is on disk')


if __name__ == '__main__':
    unittest.main()
