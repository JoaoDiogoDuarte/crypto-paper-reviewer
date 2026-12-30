"""A second start on a paper that is open already.

Two programs on one paper keep the words not saved yet in two places (the
browser keeps them per port), and those of a port that does not come again are
out of reach.  So a program notes its port in the user's own settings folder,
and a second start asks the programs noted there whether they have the paper
open; if one has, the second start opens a window of that one and ends.

The key of the pages (TOKEN) is never sent, nor is the paper's path: each side
only shows that it knows both.  The port is part of the proof, so that whatever
took over an old port cannot pass a question on and answer with the reply.

Each paper also keeps its port (ports.json, beside the list of recent papers):
the next start takes it again, and the words not saved yet that a closed window
left there come back.  The pages say whether the browser holds such words, so
that a port that has some goes before one that has none.
"""
import hashlib
import hmac
import http.client
import json
import os
import secrets
import threading
import time
import urllib.parse

try:
    import fcntl
except ImportError:          # Windows
    fcntl = None

server = None
ANSWER = 3          # seconds a program has to answer, else it hangs
COMING = 30         # seconds a program waits for the window it was promised
LOCK = threading.Lock()
STATE = {'port': None, 'asked': False, 'ending': False, 'until': 0, 'start': None, 'words': {}}
PAPERS = 60         # papers whose port is kept


def folder():
    return os.path.join(os.path.dirname(server.RECENT_FILE), 'running')


def proof(word, port, nonce, path):
    text = '\n'.join((word, str(port), nonce, os.path.realpath(path)))
    return hmac.new(server.TOKEN.encode(), text.encode(errors='surrogateescape'), hashlib.sha256).hexdigest()


# ---------------------------------------------------- the program that runs

def note(port, asked=False):
    """This program can be asked on `port` from now on (`asked`: --port gave it)."""
    STATE['port'], STATE['asked'] = port, asked
    opened()
    try:
        os.makedirs(folder(), mode=0o700, exist_ok=True)
        with open(os.path.join(folder(), str(port)), 'w') as f:
            f.write(str(os.getpid()))
    except OSError:
        pass            # a second start then runs beside this one, as before
    free_start()


def gone():
    try:
        os.remove(os.path.join(folder(), str(STATE['port'])))
    except OSError:
        pass


def may_end():
    """Asked when the last window has closed: False while one is on its way.
    After True no second start is sent here any more."""
    with LOCK:
        STATE['ending'] = time.time() >= STATE['until']
        return STATE['ending']


def answer(handler, query):
    if server.PAPER is None:
        return handler.send(404, {'error': 'not open here'})
    nonce, path = query.get('nonce', '')[:64], os.path.join(server.PAPER, server.MAIN)
    with LOCK:
        if STATE['ending'] or not hmac.compare_digest(query.get('proof', '').encode(), proof('open?', STATE['port'], nonce, path).encode()):
            return handler.send(404, {'error': 'not open here'})
        STATE['until'] = time.time() + COMING
    return handler.send(200, {'proof': proof('open', STATE['port'], nonce, path)})


# ---------------------------------------------------- the second start

def one_start(wait=5):
    """Two starts at the same moment (a double click on the icon) go one after
    the other: the second finds the port of the first."""
    if not fcntl:
        return
    try:
        os.makedirs(folder(), mode=0o700, exist_ok=True)
        fd = os.open(os.path.join(folder(), 'lock'), os.O_RDWR | os.O_CREAT, 0o600)
    except OSError:
        return
    STATE['start'] = fd
    until = time.time() + wait
    while time.time() < until:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except BlockingIOError:
            time.sleep(.05)
        except OSError:
            return


def free_start():
    if STATE['start'] is not None:
        os.close(STATE['start'])
        STATE['start'] = None


def has_open(port, path):
    """Whether the program on `port` is ours, works, and has `path` open;
    None when nothing listens there."""
    nonce, found = secrets.token_hex(16), []

    def ask():
        c = http.client.HTTPConnection('127.0.0.1', port, timeout=ANSWER)
        try:
            c.request('GET', '/api/running?' + urllib.parse.urlencode({'nonce': nonce, 'proof': proof('open?', port, nonce, path)}))
            r = c.getresponse()
            good = proof('open', port, nonce, path)
            found.append(r.status == 200 and good.encode() in r.read(4000))
        except ConnectionRefusedError:
            found.append(None)
        except (OSError, http.client.HTTPException):
            found.append(False)
        finally:
            c.close()
    t = threading.Thread(target=ask, daemon=True)    # an answer that drips in does not hold up the start
    t.start()
    t.join(ANSWER + 1)
    return found[0] if found else False


def alive(port):
    """Whether the program noted at `port` still runs, perhaps with its port
    closed for a moment (it restarts in place when its code was updated)."""
    try:
        with open(os.path.join(folder(), str(port))) as f:
            pid = int(f.read())
        if not fcntl or pid <= 0:
            return False
        os.kill(pid, 0)
        return True
    except (OSError, ValueError, OverflowError):
        return False


def open_at(path):
    """The port of the program that has this paper open, or None (then this
    start goes on alone, and holds the lock until it is noted)."""
    one_start()
    port = elsewhere(path)
    if port:
        free_start()
    return port


def elsewhere(path):
    """The port of another program that has this paper open, or None."""
    try:
        ports = sorted(int(n) for n in os.listdir(folder()) if n.isdigit() and int(n) != STATE['port'])
    except OSError:
        return None
    if ports:
        server.load_token()
    for port in ports:
        here, until = has_open(port, path), time.time() + ANSWER
        while here is None and alive(port) and time.time() < until:
            time.sleep(.2)
            here = has_open(port, path)
        if here:
            return port
        if here is None:            # it ended without a word
            try:
                os.remove(os.path.join(folder(), str(port)))
            except OSError:
                pass
    return None


# ---------------------------------------------------- the port of each paper

def ports_file():
    return os.path.join(os.path.dirname(server.RECENT_FILE), 'ports.json')


def read_ports():
    """{paper: {'ports': [the first is its own], 'words': [where a browser holds unsaved ones]}}"""
    try:
        with open(ports_file(), encoding='utf-8') as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    good = {}
    for path, e in data.items() if isinstance(data, dict) else ():
        if isinstance(e, dict):
            good[path] = {k: [p for p in e.get(k) or [] if type(p) is int and 0 < p < 65536] if isinstance(e.get(k), list) else []
                          for k in ('ports', 'words')}
    return good


def change_ports(path, change):
    """Several programs write this file: read, changed and written under a lock."""
    path = os.path.realpath(path)
    with LOCK:
        lock = None
        try:
            os.makedirs(folder(), mode=0o700, exist_ok=True)
            if fcntl:
                lock = os.open(os.path.join(folder(), 'ports.lock'), os.O_RDWR | os.O_CREAT, 0o600)
                fcntl.flock(lock, fcntl.LOCK_EX)
            data = read_ports()
            was = data.pop(path, {'ports': [], 'words': []})
            now = {k: list(v) for k, v in was.items()}
            change(now)
            if now == was:
                return
            if now['ports'] or now['words']:
                data[path] = now
            for old in [p for p in data if not data[p]['words']][:max(0, len(data) - PAPERS)]:
                del data[old]
            tmp = f'{ports_file()}.{os.getpid()}.tmp'
            with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w', encoding='utf-8') as f:
                json.dump(data, f)
            os.replace(tmp, ports_file())
        except OSError:
            pass            # the next start takes the usual port then
        finally:
            if lock is not None:
                os.close(lock)


def opened():
    """The paper open now has this port, after the ones it had: a port that was
    taken this time is its own again the next time."""
    port = STATE['port']
    if port is None or server.PAPER is None:
        return
    path = os.path.join(server.PAPER, server.MAIN)
    with LOCK:
        STATE['words'].setdefault(server.paper_id(), None)
    if STATE['asked']:          # a port given by hand is for that once
        return

    def change(e):
        if port not in e['ports']:
            e['ports'] = (e['ports'] + [port])[:1] + (e['ports'] + [port])[1:][-3:]
    change_ports(path, change)


def words(paper, held):
    """A page says whether the browser holds unsaved words of its paper."""
    port = STATE['port']
    with LOCK:
        if port is None or STATE['words'].get(paper, held) is held:   # (not a paper opened here, or known)
            return
        STATE['words'][paper] = held

    def change(e):
        e['words'] = [p for p in e['words'] if p != port] + ([port] if held else [])
    change_ports(os.path.join(*paper.split('\n', 1)), change)


def in_order(e):
    rank = {p: i for i, p in enumerate(e['ports'])}
    return sorted(e['words'], key=lambda p: rank.get(p, len(rank)))


def ports_of(path):
    """The ports to try for this paper, the best first."""
    e = read_ports().get(os.path.realpath(path), {'ports': [], 'words': []})
    return list(dict.fromkeys(in_order(e) + e['ports']))


def kept(handler, query):
    """Where else a closed window of this paper left words: the ports, and
    whether something listens there now.  A window still open is not named."""
    path = os.path.join(server.PAPER, server.MAIN)
    out = []
    for port in in_order(read_ports().get(os.path.realpath(path), {'ports': [], 'words': []})):
        if port != STATE['port']:
            here = has_open(port, path)
            if not here:
                out.append({'port': port, 'taken': here is False})
    return handler.send(200, {'kept': out})


GET = {'/api/running': answer, '/api/running/kept': kept}
