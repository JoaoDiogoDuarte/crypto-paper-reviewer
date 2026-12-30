"""The entries for a citation typed in the text (static/features/citing.js).

The answer never waits for cryptobib: the first time it is read (seconds), the
search looks in the paper's own .bib meanwhile and says so.
"""
import os
import threading

server = None      # set by features.load

WAIT = 0.2         # seconds a search waits for the index
READING = {'thread': None}
TYPED = {}         # (file, sum of its text) -> entries
HAY = {'of': None, 'text': []}     # the index in small letters


def index_ready():
    """Whether every .bib of the paper is in the index; if not, it is read in a thread."""
    t = READING['thread']
    if t is None or not t.is_alive():
        t = READING['thread'] = threading.Thread(target=read_quietly, daemon=True)
        t.start()
    t.join(WAIT)
    return not t.is_alive()


def read_quietly():
    try:
        server.bib_entries()
    except OSError:
        pass


def small_entries(names):
    out = []
    for n in names:
        path = os.path.join(server.PAPER, n)
        try:
            if os.path.getsize(path) <= server.BIB_BIG:
                out += server.index_bib_file(path, n)
        except OSError:
            pass
    return out


def typed_entries(texts, names):
    """The entries of the .bib files as they are written on the page and not saved yet."""
    out = []
    for n in names:
        if isinstance(texts.get(n), str):
            at = (n, server.sha(texts[n]))
            if at not in TYPED:
                while len(TYPED) > 4:
                    TYPED.pop(next(iter(TYPED)))
                TYPED[at] = server.parse_bib(texts[n], n)
            out += TYPED[at]
    return out


def matching(q):
    """The entries with every word of q (all of them again would take the
    search a tenth of a second with cryptobib, and it runs at each letter)."""
    entries = server.bib_entries()
    if HAY['of'] is not entries:
        HAY.update(of=entries, text=[f'{k} {t} {a} {y}'.lower() for k, t, a, y, _, _ in entries])
    words = q.lower().split()
    return [e for e, text in zip(entries, HAY['text']) if all(w in text for w in words)]


def find_typed(h, req):
    """The same, with the texts of the .bib files that have edits not saved."""
    texts = req.get('texts')
    return find(h, {'q': str(req.get('q') or '')}, texts if isinstance(texts, dict) else {})


def find(h, query, texts={}):
    """{hits, crypto, reading}: crypto, whether the paper names cryptobib;
    reading: 'index' while it is read, 'fetch' while it is still downloaded."""
    q = query.get('q', '')[:300]
    names = server.bib_files()
    crypto = any('crypto' in n for n in names)
    ready = index_ready()
    hits = []
    if q.strip():
        entries = matching(q) if ready else small_entries(names)
        if texts:
            entries = [e for e in entries if e[5] not in texts] + typed_entries(texts, names)
        hits = server.bib_search(q, entries=entries)
    corefix = server.features.corefix
    fetching = corefix.FETCHES.get(corefix.here(), {}).get('state') == 'running'
    return h.send(200, {'hits': hits, 'crypto': crypto, 'reading': 'fetch' if fetching else '' if ready else 'index'})


GET = {'/api/citefind': find}
POST = {'/api/citefind': find_typed}
