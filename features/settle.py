"""Settling a clash in the page (static/features/settle.js): who changed a file
on disk, and both versions kept in History before the settled text is made."""
import secrets

from . import coauthors

server = None


def keep(batch, name, mine, theirs, who=''):
    """Both versions in full, as one entry: back to theirs, or back to mine."""
    server.history_record(batch, name, theirs, mine, clash=who or 'on disk')


def keep_both(h, req):
    files = req.get('files')
    known = set(server.source_files()) | set(server.paper_files())
    if not isinstance(files, list) or not files or len(files) > 500 or not all(
            isinstance(f, dict) and f.get('name') in known and isinstance(f.get('mine'), str) and isinstance(f.get('theirs'), str) for f in files):
        return h.send(400, {'error': 'expected the two versions of each file'})
    batch = secrets.token_hex(6)
    for f in files:
        keep(batch, f['name'], f['mine'], f['theirs'], str(req.get('who') or '')[:80])
    return h.send(200, {})


def changer(h, req):
    """{name: author}: the co-author whose commit wrote the file as it is on
    disk, for the files where that is known."""
    names, out = req.get('names'), {}
    if not isinstance(names, list):
        return h.send(400, {'error': 'expected the names of files'})
    known, own = set(server.source_files()), coauthors.is_mine() if coauthors.in_git() else None
    for n in names[:50]:
        if n not in known or not own:
            continue
        clean = coauthors.git('diff', '--quiet', 'HEAD', '--', n)[0]
        who, _, mail = (coauthors.git_line('log', '-1', '--format=%aN%x1f%aE', '--', n) if clean else '').partition('\x1f')
        if who and not own(who, mail):
            out[n] = who
    return h.send(200, {'who': out})


POST = {'/api/coauthors/keep': keep_both, '/api/coauthors/changer': changer}
