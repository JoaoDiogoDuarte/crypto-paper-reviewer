"""cryptobib for a new paper, fetched while the author already writes.

A new paper that wants cryptobib names cryptobib/abbrev3 and cryptobib/crypto
from the start, and gets two empty files there, so that it builds at once.
fetch() clones the real one beside them and puts it in their place.  The .tex
files are not touched when it arrives.  A stand-in left by a fetch that failed or was
cut off is found when the paper is opened again, and the fetch starts over.
"""
import os
import shutil
import threading
import time

import convert

server = None      # set by features.load

MARK = '% stand-in, until cryptobib is fetched'
NAMES = ('abbrev3.bib', 'crypto.bib')
FETCHES = {}       # folder of the paper -> {'state': 'running' | 'done' | 'failed', 'message'}
LOCK = threading.Lock()


def stand_in(folder, how):
    """The two empty files, and in the first line how the real ones come (clone, submodule)."""
    d = os.path.join(folder, 'cryptobib')
    os.makedirs(d)
    for n in NAMES:
        with open(os.path.join(d, n), 'w') as f:
            f.write(f'{MARK} ({how})\n')
    with open(os.path.join(d, '.gitignore'), 'w') as f:
        f.write('*\n')            # never committed in place of the real one


def is_stand_in(folder):
    """How the real one is to come ('clone', 'submodule'), or None: a folder
    with anything else in it is the author's, and is left alone."""
    d = os.path.join(folder, 'cryptobib')
    try:
        if sorted(os.listdir(d)) != sorted(NAMES + ('.gitignore',)):
            return None
        how = None
        for n in NAMES:
            with open(os.path.join(d, n), encoding='utf-8', errors='replace') as f:
                text = f.read(200)
            if text not in (f'{MARK} (clone)\n', f'{MARK} (submodule)\n'):
                return None
            how = text.rsplit('(', 1)[1].rstrip(')\n')
        return how
    except OSError:
        return None


def here():
    return os.path.dirname(os.path.abspath(os.path.join(server.PAPER, server.MAIN)))


def start(folder):
    """Fetch cryptobib for this paper in the background, if it waits for it."""
    folder = os.path.abspath(folder)
    with LOCK:
        if FETCHES.get(folder, {}).get('state') == 'running':
            return
        how = is_stand_in(folder)
        if not how:
            return
        FETCHES[folder] = {'state': 'running', 'message': ''}
    threading.Thread(target=run, args=(folder, how), daemon=True).start()


def run(folder, how):
    try:
        message = fetch(folder, how)
        FETCHES[folder] = {'state': 'done', 'message': message}
        if server.PAPER and here() == folder:
            server.BUILDER.saved()          # what is cited from it already
    except Exception as e:      # noqa: BLE001 (a thread: said on the page instead)
        FETCHES[folder] = {'state': 'failed', 'message': str(e)[-300:]}


def fetch(folder, how):
    """'' or what went wrong after the files arrived."""
    cache = os.path.join(folder, '.paper-editor', 'cache')
    os.makedirs(cache, exist_ok=True)
    new, old = os.path.join(cache, 'cryptobib-new'), os.path.join(cache, 'cryptobib-old')
    for d in (new, old):
        shutil.rmtree(d, ignore_errors=True)
    ok, out = server._git(['-c', 'protocol.file.allow=always', 'clone', '--quiet', '--depth', '1', convert.CRYPTOBIB_URL, new], folder)
    if not ok:
        shutil.rmtree(new, ignore_errors=True)
        raise RuntimeError(out)
    if not is_stand_in(folder):
        shutil.rmtree(new, ignore_errors=True)
        raise RuntimeError('the folder cryptobib was changed meanwhile, so it stays as it is')
    here = os.path.join(folder, 'cryptobib')
    os.rename(here, old)
    os.rename(new, here)
    shutil.rmtree(old, ignore_errors=True)
    if how != 'submodule':
        return ''
    for _ in range(20):
        ok, out = server._git(['-c', 'protocol.file.allow=always', 'submodule', 'add', convert.CRYPTOBIB_URL, 'cryptobib'], folder)
        if ok or 'index.lock' not in out:
            break
        time.sleep(0.5)
    if ok:
        server._git(['submodule', 'absorbgitdirs', 'cryptobib'], folder)
    return '' if ok else 'cryptobib is there, but not as a submodule: ' + out[-300:]


def status(h, req):
    """Where the fetch for the open paper stands; one that was cut off, or is
    asked for again, starts."""
    if not server.PAPER:
        return h.send(200, {'state': ''})
    folder = here()
    if req.get('again') or folder not in FETCHES:
        start(folder)
    return h.send(200, FETCHES.get(folder, {'state': ''}))


POST = {'/api/cryptobib': status}
