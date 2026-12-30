"""What the preview of a merge is made from: the version a file's edits
started from and the one on disk (static/features/mergeview.js does the rest
in the page).  Everything here only reads."""
import os

from . import coauthors, textfiles

server = None


def texts(h, req):
    """{name: {disk, hash, base}}: base is None when the version the edits
    started from is no longer known; {gone: true} for a file not on disk."""
    files = req.get('files')
    if not isinstance(files, list) or len(files) > 500:
        return h.send(400, {'error': 'expected a list of files'})
    known, out = set(server.source_files()) | set(server.paper_files()), {}
    for f in files:
        name = f.get('name') if isinstance(f, dict) else None
        if not isinstance(name, str):
            return h.send(400, {'error': 'expected the name of each file'})
        if name not in known or not os.path.isfile(os.path.join(server.PAPER, name)):
            out[name] = {'gone': True, 'hash': None}
            continue
        with server.PROJECT_LOCK:
            disk = server.read(name)
        base, given = f.get('base'), f.get('base_text')
        start = given if isinstance(given, str) and server.sha(given) == base else server.base_get(base) if isinstance(base, str) else None
        out[name] = {'disk': disk, 'hash': server.sha(disk), 'base': start}
    return h.send(200, {'files': out})


def as_saved(name, committed):
    try:
        return textfiles.read(os.path.join(server.PAPER, name))
    except OSError:
        return committed


def upstream(h, req):
    """The three versions of the files that a pull could not merge: where the
    two branches parted, here (saved, committed or not), and upstream."""
    names = req.get('names')
    if not isinstance(names, list) or not all(isinstance(n, str) for n in names):
        return h.send(400, {'error': 'expected the names of files'})
    start, out = coauthors.base(), []
    allowed = set(coauthors.changed(start + '..@{u}')) & set(server.source_files())
    for n in names[:50]:
        if n not in allowed:
            continue
        got = [coauthors.git('show', f'{ref}:./{n}') for ref in (start, 'HEAD', '@{u}')]
        if start and got[1][0] and got[2][0]:
            out.append({'name': n, 'base': got[0][1] if got[0][0] else '', 'mine': as_saved(n, got[1][1]), 'theirs': got[2][1]})
            out[-1]['hashes'] = [server.sha(out[-1][k]) for k in ('mine', 'theirs')]
    return h.send(200, {'files': out})


POST = {'/api/mergeview/texts': texts, '/api/mergeview/upstream': upstream}
