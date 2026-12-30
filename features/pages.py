"""How many pages the PDF of the paper has, for the foot of the page."""
import os
import re

import features

server = None
_seen = {'of': None, 'n': 0}


def count():
    """The pages of the PDF as it was last built; 0 when nobody can tell.  While
    a build writes the PDF, the number before it."""
    pdf = os.path.join(server.PAPER, server.stem() + '.pdf')
    try:
        s = os.stat(pdf)
    except OSError:
        return 0
    of = (pdf, s.st_mtime_ns, s.st_size)
    if of == _seen['of']:
        return _seen['n']
    if server.BUILDER and server.BUILDER.state.get('state') == 'running':
        return _seen['n'] if _seen['of'] and _seen['of'][0] == pdf else 0
    _seen.update(of=of, n=features.versions.pages_of(pdf) or in_log(pdf[:-4] + '.log'))
    return _seen['n']


def in_log(path):
    # (without pdfinfo: what LaTeX wrote at the end of its log, which it wraps at 79 columns)
    try:
        with open(path, encoding='utf-8', errors='replace') as f:
            m = re.findall(r'Output written on [^()]*\((\d+) pages?', f.read().replace('\n', ' '))
    except OSError:
        return 0
    return int(m[-1]) if m else 0
