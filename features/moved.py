"""A file that another program renamed and changed: the new file that has most
of its text.  Only a guess, so the page asks."""
import collections
import os

server = None


def pieces(text):
    words = text.split()
    return collections.Counter(tuple(words[i:i + 3]) for i in range(max(1, len(words) - 2))) if len(words) > 5 else collections.Counter()


def likely(name, text, there):
    """(file, its text) with most of `text`, among the files the paper does not
    read and that were not there when it was opened; or None."""
    mine, best = pieces(text), None
    if not mine:
        return None
    used, ext = set(server.paper_files()), os.path.splitext(name)[1]
    for n in server.source_files():
        if n == name or n in used or n in there or not n.endswith(ext):
            continue
        try:
            t = server.read(n)
        except OSError:
            continue
        its = pieces(t)
        same = sum((mine & its).values())
        share = min(same / sum(mine.values()), same / max(1, sum(its.values())))
        if share > .5 and (best is None or share > best[0]):
            best = (share, n, t)
    return best and best[1:]


def ask(h, req):
    name, text, there = req.get('name'), req.get('text'), req.get('there')
    if not isinstance(name, str) or not isinstance(text, str) or not isinstance(there, list):
        return h.send(400, {'error': 'expected the name and the text of the file, and the files that were there'})
    found = likely(name, text, {n for n in there if isinstance(n, str)})
    return h.send(200, {'to': found[0], 'text': found[1], 'hash': server.sha(found[1])} if found else {'to': None})


POST = {'/api/moved-like': ask}
