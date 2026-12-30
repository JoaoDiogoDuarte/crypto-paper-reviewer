"""The program started again on a paper that is open: another window of the
program that runs, and no second program.  The browser here is a script that
writes down the address it is given; nothing is shown.  The usual port (8765)
is never taken here: the user's own editor may be on it."""
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEXT = '\\documentclass{article}\n\\begin{document}\nThe first words.\n\\end{document}\n'


def read(path):
    with open(path) as f:
        return f.read()


class SecondStart(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pe-second-')
        self.paper, self.other = self.new('paper'), self.new('other')
        bin_ = os.path.join(self.tmp, 'bin')
        os.makedirs(bin_)
        self.opened = os.path.join(self.tmp, 'opened')
        for name in ('google-chrome', 'xdg-open'):
            with open(os.path.join(bin_, name), 'w') as f:
                f.write(f'#!/bin/sh\necho "$@" >> "{self.opened}"\n')
            os.chmod(os.path.join(bin_, name), 0o755)
        self.first = self.free()
        self.env = {**os.environ, 'PE_FIRST_PORT': str(self.first), 'PATH': bin_ + os.pathsep + os.environ['PATH'], 'PE_NO_RELOAD': '1', 'HOME': self.tmp,
                    'XDG_CONFIG_HOME': os.path.join(self.tmp, 'c'), 'XDG_CACHE_HOME': os.path.join(self.tmp, 'h'),
                    'XDG_DATA_HOME': os.path.join(self.tmp, 'd')}
        self.running = []

    def tearDown(self):
        for p, _ in self.running:
            if p.poll() is None:
                p.send_signal(signal.SIGCONT)
                p.kill()
            p.wait(10)
            p.stdout.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def new(self, name):
        os.makedirs(os.path.join(self.tmp, name))
        path = os.path.join(self.tmp, name, 'main.tex')
        with open(path, 'w', encoding='utf-8') as f:
            f.write(TEXT)
        return path

    def free(self):
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            return s.getsockname()[1]

    def begin(self, *args):
        p = subprocess.Popen([sys.executable, '-u', os.path.join(ROOT, 'server.py'), *args, '--browser', 'chrome'],
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=self.env)
        out = []
        self.running.append((p, out))
        threading.Thread(target=lambda: [out.append(x) for x in p.stdout], daemon=True).start()
        return p, out

    def start(self, *args):
        """The program, once it says where it runs (or has ended): (process, address)."""
        p, out = self.begin(*args)
        until = time.time() + 30
        while time.time() < until:
            m = re.search(r'^Crypto Paper Reviewer.* on (http://\S+)', ''.join(out), re.M)
            if m:
                self.assertNotIn(':8765', m.group(1))
                return p, m.group(1)
            if p.poll() is not None:
                return p, None
            time.sleep(.05)
        self.fail('did not start: ' + ''.join(out))

    def windows(self, n):
        until = time.time() + 10
        got = []
        while time.time() < until:
            got = read(self.opened).split() if os.path.exists(self.opened) else []
            if len(got) >= n:
                break
            time.sleep(.05)
        self.assertEqual(len(got), n)
        return got

    def joins(self, *args):
        first, url = self.start(self.paper)
        self.windows(1)
        second, own = self.start(*args)
        self.assertIsNone(own, 'a second program runs beside the first')
        self.assertEqual(second.wait(10), 0)
        self.assertEqual(self.windows(2), [url, url])
        self.assertIsNone(first.poll())

    def test_the_same_paper(self):
        self.joins(self.paper)

    def test_its_folder(self):
        self.joins(os.path.dirname(self.paper))

    def test_no_path(self):
        self.joins()

    def test_through_a_link(self):
        link = os.path.join(self.tmp, 'link')
        os.symlink(os.path.dirname(self.paper), link)
        self.joins(link)

    def test_both_at_once(self):
        both = [self.begin(self.paper) for _ in range(2)]
        got = self.windows(2)
        self.assertEqual(got[0], got[1])
        until = time.time() + 10
        while time.time() < until and all(p.poll() is None for p, _ in both):
            time.sleep(.05)
        self.assertEqual(sorted(p.poll() is None for p, _ in both), [False, True])

    def test_it_waits_for_the_window(self):
        """Its last window has just closed: it does not stop before the new one is there."""
        first, url = self.start(self.paper)
        page = urllib.request.urlopen(url, timeout=20).read().decode()
        token = re.search(r'name="token" content="([^"]+)"', page).group(1)
        urllib.request.urlopen(url + 'api/state?c=one', timeout=20).read()
        urllib.request.urlopen(url + 'api/bye', json.dumps({'token': token, 'c': 'one'}).encode(), timeout=20).read()
        second, own = self.start(self.paper)
        self.assertIsNone(own)
        time.sleep(9)
        self.assertIsNone(first.poll(), 'it stopped before the window came')
        urllib.request.urlopen(url + 'api/state?c=two', timeout=20).read()

    def test_as_before(self):
        """Another paper, or a port asked for: a program of its own."""
        _, url = self.start(self.paper)
        _, other = self.start(self.other)
        self.assertTrue(other and other != url)
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            port = s.getsockname()[1]
        _, third = self.start(self.paper, '--port', str(port))
        self.assertEqual(third, f'http://127.0.0.1:{port}/')
        _, fourth = self.start(self.paper, '--no-open')
        self.assertTrue(fourth and fourth not in (url, other, third))

    def test_one_that_hangs(self):
        first, url = self.start(self.paper)
        self.windows(1)
        first.send_signal(signal.SIGSTOP)
        _, own = self.start(self.paper)
        self.assertTrue(own and own != url)

    def test_one_that_was_killed(self):
        first, url = self.start(self.paper)
        self.windows(1)
        first.kill()
        first.wait(10)
        _, own = self.start(self.paper)
        self.assertTrue(own)

    def test_one_that_restarts(self):
        """Its port is closed for a moment while it starts its new code."""
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            port = s.getsockname()[1]
        noted = os.path.join(self.env['XDG_CONFIG_HOME'], 'paper-editor', 'running')
        os.makedirs(noted)
        with open(os.path.join(noted, str(port)), 'w') as f:
            f.write(str(os.getpid()))
        second, out = self.begin(self.paper)
        time.sleep(1)
        first, url = self.start(self.paper, '--port', str(port))
        self.assertEqual(second.wait(10), 0, ''.join(out))
        self.assertIn(url, self.windows(2))
        self.assertIsNone(first.poll())

    def test_the_key_goes_nowhere(self):
        """What listens on a port noted earlier learns neither the key nor the
        paper, and cannot pass for the program."""
        first, _ = self.start(self.paper)
        self.windows(1)
        first.kill()
        first.wait(10)
        config = os.path.join(self.env['XDG_CONFIG_HOME'], 'paper-editor')
        token = read(os.path.join(config, 'token')).strip()
        heard = []
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            s.listen()
            noted = os.path.join(config, 'running')
            os.makedirs(noted, exist_ok=True)
            open(os.path.join(noted, str(s.getsockname()[1])), 'w').close()

            def listen():
                c, _ = s.accept()
                heard.append(c.recv(65536).decode())
                proof = re.search(r'proof=(\w+)', heard[0]).group(1)
                body = json.dumps({'proof': proof})
                c.sendall(f'HTTP/1.0 200 OK\r\nContent-Length: {len(body)}\r\n\r\n{body}'.encode())
                c.close()
            t = threading.Thread(target=listen, daemon=True)
            t.start()
            second, own = self.start(self.paper)
            t.join(5)
        self.assertTrue(own, 'it took a stranger for the program')
        self.assertEqual(len(heard), 1)
        self.assertNotIn(token, heard[0])
        self.assertNotIn('main.tex', urllib.request.unquote(heard[0]))
        self.assertNotIn(token, ''.join(self.running[-1][1]))
        for n in os.listdir(noted):
            self.assertNotIn(token, read(os.path.join(noted, n)))

    # ------------------------------------------------ the port of each paper

    def at(self, port):
        return f'http://127.0.0.1:{port}/'

    def end(self, p):
        p.send_signal(signal.SIGCONT)
        p.terminate()
        p.wait(10)

    def says(self, url, held, path=None):
        """What a page says with every look: whether the browser holds unsaved words."""
        path = path or self.paper
        paper = urllib.request.quote(os.path.dirname(path) + '\n' + os.path.basename(path))
        urllib.request.urlopen(urllib.request.Request(url + f'api/state?c=one&d={int(held)}', headers={'X-Paper': paper}), timeout=20).read()

    def test_the_port_it_had(self):
        a, url = self.start(self.other)
        self.assertEqual(url, self.at(self.first))
        b, had = self.start(self.paper)
        self.assertNotEqual(had, url)
        self.end(a)
        self.end(b)
        self.assertEqual(self.start(self.paper)[1], had)

    def test_the_old_port_after_one_that_hung(self):
        a, url = self.start(self.paper)
        a.send_signal(signal.SIGSTOP)
        b, other = self.start(self.paper)
        self.assertNotEqual(other, url)
        a.kill()
        a.wait(10)
        self.end(b)
        self.assertEqual(self.start(self.paper)[1], url)

    def test_where_the_words_are(self):
        a, url = self.start(self.paper)
        a.send_signal(signal.SIGSTOP)
        b, other = self.start(self.paper)
        self.says(other, True)
        a.kill()
        a.wait(10)
        self.end(b)
        c, again = self.start(self.paper)
        self.assertEqual(again, other, 'the words left there are out of reach')
        self.says(again, False)
        self.end(c)
        self.assertEqual(self.start(self.paper)[1], url)

    def test_a_port_given_by_hand(self):
        """It is for that once, unless words were left there."""
        a, url = self.start(self.paper)
        self.end(a)
        port = self.free()
        b, _ = self.start(self.paper, '--port', str(port))
        self.end(b)
        c, again = self.start(self.paper)
        self.assertEqual(again, url)
        self.end(c)
        d, _ = self.start(self.paper, '--port', str(port))
        self.says(self.at(port), True)
        self.end(d)
        self.assertEqual(self.start(self.paper)[1], self.at(port))

    def test_words_somewhere_else_are_named(self):
        def kept(url):
            return json.load(urllib.request.urlopen(url + 'api/running/kept', timeout=20))['kept']
        a, url = self.start(self.paper)
        self.says(url, True)
        port = self.free()
        b, other = self.start(self.paper, '--port', str(port))
        self.assertEqual(kept(other), [], 'its window is open')
        self.end(a)
        self.assertEqual(kept(other), [{'port': self.first, 'taken': False}])
        self.start(self.other)
        self.assertEqual(kept(other), [{'port': self.first, 'taken': True}])
        self.assertEqual(os.stat(os.path.join(self.env['XDG_CONFIG_HOME'], 'paper-editor', 'ports.json')).st_mode & 0o77, 0)

    def test_open_asks_the_others(self):
        _, url = self.start(self.paper)
        _, other = self.start(self.other)

        def ask(url, path, **more):
            token = re.search(r'name="token" content="([^"]+)"', urllib.request.urlopen(url, timeout=20).read().decode()).group(1)
            body = json.dumps({'path': os.path.dirname(path), 'main': 'main.tex', **more}).encode()
            return json.load(urllib.request.urlopen(urllib.request.Request(url + 'api/open-project', body, {'X-Token': token}), timeout=20))
        self.assertEqual(self.at(ask(url, self.other).get('port')), other)
        self.assertNotIn('port', ask(url, self.paper))
        self.assertNotIn('port', ask(url, self.other, here=True))


if __name__ == '__main__':
    unittest.main()
