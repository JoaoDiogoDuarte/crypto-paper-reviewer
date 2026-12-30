"""Converted copies of a paper, and the words that are only in them.

A conversion writes a main file of its own (converted/<venue>/x.tex, or beside
the paper), with a record of what it wrote at its end.  What is typed in it
later is not in the paper; the page says so when the copy is opened, when the
paper is opened again, and before another conversion writes over it.
"""
import collections
import difflib
import os
import re

import convert

server = None
WORD = re.compile(r'\\?\w+|\S')


def venue_of(path, root):
    """The venue of a file in <root>/converted/<venue>/, or ''."""
    parts = os.path.relpath(path, root).split(os.sep)
    return parts[1] if len(parts) > 2 and parts[0] == 'converted' and parts[1] in convert.TARGETS else ''


def original(path, root):
    """The main file (in root) that the copy at `path` was made from, or None."""
    origin = convert.split_origin(server.read_path(path))[1]
    if origin is None and not venue_of(path, root):
        return None
    mains = [m for m in server.find_mains(root) if os.path.join(root, m) != path
             and convert.split_origin(server.read_path(os.path.join(root, m)))[1] is None]
    named = [m for m in mains if os.path.basename(path).startswith(m[:-4] + '-')]
    if named:
        return max(named, key=len)
    if len(mains) < 2 or origin is None:
        return mains[0] if len(mains) == 1 else None
    lines = collections.Counter(origin.split('\n'))
    return max(mains, key=lambda m: sum((lines & collections.Counter(server.read_path(os.path.join(root, m)).split('\n'))).values()))


def flat(text):
    return ' '.join(text.split())


def differing(made, now, paper):
    """The words of `now` that differ from what the conversion wrote (`made`)
    and that the paper (`paper`: its text, flat) does not have: [{'words', 'out'}],
    out for words that were taken out and are still in the paper."""
    out = []
    if made == now:
        return out
    a, b = made.split('\n'), now.split('\n')
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == 'equal' or flat('\n'.join(b[j1:j2])) == flat('\n'.join(a[i1:i2])):
            continue
        new, old = flat('\n'.join(b[j1:j2])), flat('\n'.join(a[i1:i2]))
        if new and new in paper:
            continue
        n, o = [list(WORD.finditer(t)) for t in (new, old)]
        part = lambda t, at, p, q: t[at[p].start():at[q - 1].end()]
        for t, p1, p2, q1, q2 in difflib.SequenceMatcher(None, [m[0] for m in o], [m[0] for m in n], autojunk=False).get_opcodes():
            if t == 'equal':
                continue
            if q2 > q1:
                if part(new, n, max(0, q1 - 2), min(len(n), q2 + 2)) not in paper:
                    out.append({'words': part(new, n, q1, q2)[:300], 'out': False})
            elif part(old, o, max(0, p1 - 2), min(len(o), p2 + 2)) in paper:
                out.append({'words': part(old, o, p1, p2)[:300], 'out': True})
    return out


def record(path, texts):
    """Keep what a conversion wrote into the other files of the copy (their main
    file has its own record)."""
    for full, text in texts.items():
        if full == path:
            continue
        to = kept(full)
        os.makedirs(os.path.dirname(to), exist_ok=True)
        with open(to, 'w', encoding='utf-8', errors='surrogateescape', newline='') as h:
            h.write(text)


def kept(full):
    return os.path.join(server.STATE, 'made', os.path.relpath(full, server.source_root()).replace('..', '_'))


def text_of(root, main):
    """The text of the paper: its main file, and every other .tex file of its
    folder that is not in a converted copy."""
    out = [server.read_path(os.path.join(root, main))]
    for n in server.source_files():
        full = os.path.normpath(os.path.join(server.PAPER, n))
        rel = os.path.relpath(full, root)
        if n.endswith('.tex') and rel != main and not rel.startswith(('..', 'converted' + os.sep)) and '-files' + os.sep not in rel:
            text = server.read_path(full)
            if convert.split_origin(text)[1] is None:
                out.append(text)
    return flat('\n'.join(out))


def edits(path, root, paper):
    """What somebody wrote into the copy at `path` since it was made, and the paper lacks."""
    head, origin, made, _ = convert.split_origin(server.read_path(path))
    found = differing(made, head, paper) if origin is not None else []
    beside = path[:-4] + '-files'
    for folder, _, names in os.walk(beside):
        for n in sorted(names):
            full = os.path.join(folder, n)
            if n.endswith('.tex') and os.path.isfile(kept(full)):
                with open(kept(full), encoding='utf-8', errors='surrogateescape', newline='') as h:
                    found += differing(h.read(), server.read_path(full), paper)
    return found


def all_copies(root):
    """The main files that conversions of the papers in root wrote."""
    out = [os.path.join(root, m) for m in server.find_mains(root)]
    for venue in convert.TARGETS:
        folder = os.path.join(root, 'converted', venue)
        if os.path.isdir(folder):
            out += [os.path.join(folder, m) for m in server.find_mains(folder)]
    return out


def edited(path):
    """For the question before a conversion writes over `path`."""
    root = server.source_root()
    main = original(path, root) if os.path.isfile(path) else None
    return edits(path, root, text_of(root, main)) if main else []


def where(h, query):
    """GET: is the open paper a converted copy, and of what; or which copies of
    the open paper have words that it lacks."""
    if server.features.referee.here():
        return h.send(200, {'copy': None, 'edited': []})
    root = server.source_root()
    here = os.path.normpath(os.path.join(server.PAPER, server.MAIN))
    main = original(here, root)
    if main:
        venue, text = venue_of(here, root), server.read_path(here)
        to = os.path.relpath(os.path.join(root, main), server.PAPER)
        shared = [n for n in server.paper_files() if n != server.MAIN
                  and not os.path.relpath(os.path.join(server.PAPER, n), root).startswith('converted' + os.sep) and '-files/' not in n]
        return h.send(200, {'edited': [], 'copy': {
            'of': main, 'open': '' if to.startswith('..') else to, 'shared': len(shared),
            'venue': re.split(r'[ ,(]', convert.TARGETS[venue][0])[0] if venue else '', 'anonymous': here.endswith('-anon.tex') or '-files/' in text}})
    mine, found = None, []
    for path in all_copies(root):
        if path == here or original(path, root) != os.path.relpath(here, root):
            continue
        mine = text_of(root, os.path.relpath(here, root)) if mine is None else mine
        words = edits(path, root, mine)
        if words:
            to = os.path.relpath(path, server.PAPER)
            found.append({'file': os.path.relpath(path, root), 'open': '' if to.startswith('..') else to, 'words': words[:50], 'count': len(words)})
    return h.send(200, {'copy': None, 'edited': found})


GET = {'/api/copies': where}
