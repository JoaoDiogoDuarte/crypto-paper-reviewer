r"""The numbers of a paper between two builds: the texts the last build was of
(static/features/numbers.js counts them, to see what it gets right), whether
the PDF is older than the text, and the numbers of the citations, which BibTeX
gives in the order of the paper's style without a run of LaTeX.
"""
import difflib
import os
import re
import tempfile
import threading

import features

server = None
ASK = {'ask': False}      # the setting "Build the PDF": only when I ask
_ran = {}            # (what BibTeX read) -> its answer
_alone = threading.Lock()


def built():
    """The .tex files as the last build read them, those that differ from the
    disk; None where the .aux is not of a build of ours."""
    g = features.repair.good()
    try:
        made = os.path.getmtime(os.path.join(server.PAPER, server.stem() + '.aux'))
    except OSError:
        return None
    if not g or g.get('at', 0) < made - 1:
        return None
    out = {}
    for name in server.paper_files():
        was = g['files'].get(name)
        if was is None or was != server.read(name):
            out[name] = was
    return out


def older():
    """Whether the PDF of our last build is of another text than the disk has."""
    was = built()
    if was is None or not os.path.isfile(os.path.join(server.PAPER, server.stem() + '.pdf')):
        return False
    files = features.repair.good()['files']
    return bool(was) or any(files.get(n) != server.read(n) for n in server.bib_files())


def payload():
    return {'built': built()}


def get(handler, query):
    b = server.BUILDER
    handler.send(200, {'aux': b.aux, 'auxver': b.auxver, 'numbers': payload()})


LABEL = r'\\bibitem\s*(\[(?:[^\[\]{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*\])?\s*%?\s*\{([^{}]*)\}'


def run_bibtex(keys, style, bibs):
    """{key: {n, label, author, year}} as BibTeX would write the list, and the
    keys it finds nowhere."""
    os.makedirs(server.CACHE, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=server.CACHE, prefix='bibtex-') as folder:
        base = os.path.join(folder, 'n')
        with open(base + '.aux', 'w', encoding='utf-8') as f:
            f.write('\\relax\n' + ''.join('\\citation{%s}\n' % k for k in keys) + '\\bibstyle{%s}\n\\bibdata{%s}\n' % (style, ','.join(bibs)))
        # (its two files go in that folder, whose path has a dot in it)
        env = {**server.bib_env(server.missing_bibs()), 'openout_any': 'a'}
        r = server.run_tex(['bibtex', base], 60, env)
        said = (r.stdout or '') + (r.stderr or '')
        try:
            with open(base + '.bbl', encoding='utf-8', errors='replace') as f:
                bbl = f.read()
        except OSError:
            return None
    out = {}
    plain = lambda t: re.sub(r'\\[a-zA-Z]+\s*|[{}]', '', t.replace('~', ' ')).strip()
    for m in re.finditer(LABEL, bbl):
        label, own = (m.group(1) or '')[1:-1], {'n': str(len(out) + 1)}
        # natbib's Author(2020)Long names: the list itself is numbered or not
        nat = re.search(r'^(.*?)\((\d{4}[a-z]*|[^()]*)\)', plain(label.replace('\\protect', '').replace('{\\natexlab{', '{{')), re.S)
        if nat:
            own.update(author=nat.group(1).strip(), year=nat.group(2))
        elif label:
            own['label'] = server.cite_label(label)
        end = re.compile(r'\\bibitem|\\end\{thebibliography\}').search(bbl, m.end())
        own['text'] = server.bib_plain(bbl[m.end():end.start() if end else len(bbl)])
        out[m.group(2).strip()] = own
    lost = re.findall(r'I didn\'t find a database entry for "([^"]*)"', said)
    return {'cites': out, 'missing': lost}


def post_cites(handler, req):
    keys, style, bibs = req.get('keys'), req.get('style'), req.get('bibs')
    name = lambda s: isinstance(s, str) and re.fullmatch(r'[^\\{}%#~\s,"\x00-\x1f]{1,200}', s)
    if not isinstance(keys, list) or not isinstance(bibs, list) or len(keys) > 5000 or len(bibs) > 50 or not all(name(b) for b in bibs):
        return handler.send(400, {'error': 'expected keys, a style and the names of the .bib files'})
    keys = [k for k in keys if isinstance(k, str) and re.fullmatch(r'[^\\{}%#~,\x00-\x1f]{1,300}', k)]
    entries = None
    if not style or not name(style):
        # no style of BibTeX: only whether the keys are there at all
        known = {e[0] for e in server.bib_entries()} if server.bib_files() else None
        return handler.send(200, {'cites': None, 'missing': [k for k in keys if k != '*' and k not in known] if known else []})
    stamps = []
    for f in server.bib_files() + [style + '.bst']:
        try:
            stamps.append((f, os.stat(os.path.join(server.PAPER, f)).st_mtime_ns))
        except OSError:
            stamps.append((f, 0))
    at = (server.PAPER, server.MAIN, tuple(keys), style, tuple(bibs), tuple(stamps))
    with _alone:
        if at not in _ran:
            try:
                got = run_bibtex(keys, style, bibs)
            except Exception as e:       # no BibTeX here: the page shows the keys
                server.BUILDER.log(f'numbers of the citations: {e}')
                got = None
            while len(_ran) > 20:
                _ran.pop(next(iter(_ran)))
            _ran[at] = got or {'cites': None, 'missing': []}
    handler.send(200, _ran[at])


def post_near(handler, req):
    """The keys of the .bib files most like one that is in none."""
    key = req.get('key')
    if not isinstance(key, str) or len(key) > 300:
        return handler.send(400, {'error': 'expected a key'})
    keys = {e[0].lower(): e[0] for e in server.bib_entries()}
    first = key.lower()
    near = difflib.get_close_matches(first, keys, 4, 0.6) if len(keys) < 20000 else \
        difflib.get_close_matches(first, [k for k in keys if k[:2] == first[:2]], 4, 0.6)
    handler.send(200, {'near': [keys[k] for k in near]})


def post_when(handler, req):
    ASK['ask'] = bool(req.get('ask'))
    handler.send(200, {})


GET = {'/api/numbers': get}
POST = {'/api/numbers/cites': post_cites, '/api/numbers/near': post_near, '/api/numbers/when': post_when}
