"""The PDF beside the text (static/features/pdfview.js): the words of its pages
with their places, a picture of each page, and where SyncTeX says that a line of
the source went.

A page is drawn from a copy of the PDF kept in the cache, so that a build that
writes the file meanwhile never mixes two versions: every answer names the
version (stamp) it belongs to."""
import glob
import gzip
import os
import re
import shutil
import threading

from features import referee

server = None
DRAW = threading.Semaphore(2)
LOOK = threading.Lock()
KEPT = {'stamp': None, 'data': None}
WIDTHS = range(200, 4001)


def folder():
    return os.path.join(server.CACHE, 'pdfview')


def the_pdf():
    return os.path.join(server.PAPER, server.stem() + '.pdf')


def copy_of(stamp):
    return os.path.join(folder(), stamp + '.pdf')


def lines(p):
    """Puts the words of a page into the lines a reader sees.  pdftotext cuts a
    line at an index and at a heading's number; and a tall sign, as a sum, must
    not join the line above with the one below: the middle height of its words
    says where a piece stands."""
    ends, blocks = p['lines'][1:] + [len(p['words'])], []
    for a, b in zip(p['lines'], ends):
        if a in p['blocks'] or not blocks:
            blocks.append([])
        ws = p['words'][a:b]
        mid = lambda i: sorted(w[i] for w in ws)[len(ws) // 2]
        blocks[-1].append([mid(1), mid(3), ws[0][0], max(w[2] for w in ws), ws])

    def beside(r, q):
        return min(r[1], q[1]) - max(r[0], q[0]) > 0.4 * min(r[1] - r[0], q[1] - q[0])
    done = []
    for block in blocks:
        found = []
        for q in sorted(block, key=lambda q: q[2] - q[3]):
            r = max((r for r in found if beside(r, q)), key=lambda r: min(r[1], q[1]) - max(r[0], q[0]), default=None)
            if r:
                r[2], r[3], r[4] = min(r[2], q[2]), max(r[3], q[3]), r[4] + q[4]
            else:
                found.append(q[:4] + [list(q[4])])
        # the halves of a fraction belong to the line they stand in
        for q in [q for q in found if q[3] - q[2] < 40 and not any(re.search('[A-Za-z]{3}', w[4]) for w in q[4])]:
            r = min((r for r in found if r is not q), key=lambda r: abs(r[0] + r[1] - q[0] - q[1]), default=None)
            if r and abs(r[0] + r[1] - q[0] - q[1]) < 18:
                r[2], r[3], r[4] = min(r[2], q[2]), max(r[3], q[3]), r[4] + q[4]
                found = [x for x in found if x is not q]
        done.append(sorted(found, key=lambda r: r[0]))
    # the number of a heading is a block of its own, just left of the words
    for i, block in enumerate(done):
        if len(block) == 1 and block[0][3] - block[0][2] < 40:
            q = block[0]
            for other in done:
                r = next((r for r in other if other is not block and beside(r, q) and 0 < r[2] - q[3] < 30), None)
                if r:
                    r[2], r[4] = q[2], q[4] + r[4]
                    done[i] = []
                    break
    words, p['lines'], p['blocks'] = [], [], []
    for block in filter(None, done):
        p['blocks'].append(len(words))
        for r in block:
            p['lines'].append(len(words))
            words += sorted(r[4], key=lambda w: (w[0], w[1]))
    p['words'] = words


def places():
    """{file: [[line, page, x, y], ...]}: where the output of each source line
    starts, in points from the top left corner of the page."""
    path = os.path.join(server.PAPER, server.stem() + '.synctex.gz')
    names, first, page, unit, here = {}, {}, 0, 1.0, None
    record = re.compile(r'[xkgvh$(\[](\d+),(\d+):(-?\d+),(-?\d+)')
    try:
        with gzip.open(path, 'rt', encoding='utf-8', errors='replace') as f:
            for line in f:
                if line[:1] == '{':
                    page = int(line[1:].strip() or 0)
                elif line.startswith('Input:'):
                    tag, _, name = line[6:].rstrip('\n').partition(':')
                    names[tag], here = server.synctex_name(name, here)
                elif line.startswith('Unit:'):
                    unit = float(line[5:].strip() or 1)
                elif page:
                    m = record.match(line)
                    if m and (m[1], m[2]) not in first and line[0] != '[':
                        first[m[1], m[2]] = (page, int(m[3]), int(m[4]))
    except (OSError, EOFError, ValueError):
        return {}
    out, pt = {}, unit * 72 / 72.27 / 65536
    for (tag, ln), (pg, x, y) in first.items():
        if names.get(tag) and not names[tag].startswith('..'):
            out.setdefault(names[tag], []).append([int(ln), pg, round(x * pt, 1), round(y * pt, 1)])
    for v in out.values():
        v.sort()
    return out


def look(h, req):
    pdf = the_pdf()
    stamp = referee.stamp(pdf)
    if not stamp:
        return h.send(200, {'none': True})
    if req.get('have') == stamp:
        return h.send(200, {'same': True, 'stamp': stamp})
    try:
        with LOOK:
            if KEPT['stamp'] != (server.PAPER, stamp):
                os.makedirs(folder(), exist_ok=True)
                kept = copy_of(stamp)
                if not os.path.isfile(kept):
                    shutil.copyfile(pdf, kept + '.tmp')
                    os.replace(kept + '.tmp', kept)
                pages = referee.pages_of(referee.tool('pdftotext', '-bbox-layout', kept, '-').decode('utf-8', 'replace'), lines)
                if not pages:
                    raise referee.RefereeError('the PDF has no pages')
                KEPT.update(stamp=(server.PAPER, stamp), data={'stamp': stamp, 'built': os.path.getmtime(pdf), 'pages': pages, 'places': places()})
                # the version before stays for a page that is being drawn
                old = sorted(glob.glob(os.path.join(glob.escape(folder()), '*.pdf')), key=os.path.getmtime)
                for f in old[:-2]:
                    if f != kept:
                        os.remove(f)
            data = KEPT['data']
    except (referee.RefereeError, OSError) as e:
        # a PDF that a build is writing now is no PDF for a moment
        return h.send(200, {'error': str(e)})
    return h.send(200, data)


def page(h, req):
    n, w, stamp = req.get('n'), req.get('w'), req.get('stamp')
    if type(n) is not int or type(w) is not int or not 0 < n < 5000 or w not in WIDTHS or not re.fullmatch(r'\d+-\d+', str(stamp)):
        return h.send(400, {'error': 'no such page'})
    kept = copy_of(stamp)
    if not os.path.isfile(kept):
        return h.send(409, {'error': 'there is a newer PDF'})
    try:
        with DRAW:
            data = referee.tool('pdftoppm', '-f', str(n), '-l', str(n), '-scale-to-x', str(w), '-scale-to-y', '-1', '-singlefile', '-png', '-pngcompression', '2', kept)
    except referee.RefereeError as e:
        return h.send(500, {'error': str(e)})
    return h.send(200, data, 'image/png')


GET = {}
POST = {'/api/pdf/look': look, '/api/pdf/page': page}
