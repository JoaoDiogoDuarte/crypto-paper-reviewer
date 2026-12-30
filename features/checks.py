"""The checks for cryptography papers (static/features/checks.js): the texts
that the page does not hold (.bib and .sty files of the paper's folder), and
before something is deleted every file that could use it (beside), and
which checks this paper turned off, kept in .paper-editor/checks.json."""
import json
import os
import re
import subprocess

from . import textfiles

server = None
LIMIT = 3_000_000       # a larger .bib is a shared collection
STY_LIMIT = 200_000     # a larger .sty is a class of a publisher


def _inside(path):
    """The real path, if it stays in the paper's folder; else None."""
    root = os.path.realpath(server.PAPER)
    full = os.path.realpath(os.path.join(root, path))
    return full if full.startswith(root + os.sep) and os.path.isfile(full) else None


def _text(path, limit):
    full = _inside(path)
    if not full or os.path.getsize(full) > limit:
        return None
    return textfiles.read(full)


def _named_bibs():
    out = []
    for name in server.paper_files():
        t = server.strip_comments(server.read(name))
        for m in re.finditer(r'\\bibliography\s*\{([^}]*)\}', t):
            out += [b.strip() + ('' if b.strip().endswith('.bib') else '.bib') for b in m.group(1).split(',') if b.strip()]
        out += [m.group(1).strip() for m in re.finditer(r'\\addbibresource(?:\[[^\]]*\])?\s*\{([^}]*)\}', t)]
    return list(dict.fromkeys(out))


def _settings_file():
    return os.path.join(server.STATE, 'checks.json')


def _strings(value):
    """A list of short strings, whatever the file or the request holds."""
    if not isinstance(value, list):
        return []
    return list(dict.fromkeys(v for v in value if isinstance(v, str) and 0 < len(v) <= 400))[:5000]


def settings():
    try:
        with open(_settings_file(), encoding='utf-8') as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = {}
    d = d if isinstance(d, dict) else {}
    return {'off': _strings(d.get('off')), 'ignored': _strings(d.get('ignored'))}


def _stamp():
    """Another one once a .bib or a .sty of the paper is another file."""
    out = []
    for name in _named_bibs() + sorted(n for n in os.listdir(server.PAPER) if n.endswith('.sty')):
        full = _inside(name)
        if full:
            st = os.stat(full)
            out.append(f'{name} {st.st_mtime_ns} {st.st_size}')
    return '\n'.join(out)


def stamp(handler, query):
    handler.send(200, {'stamp': _stamp()})


def get(handler, query):
    now = _stamp()          # (before the texts are read)
    bib, missing = {}, []
    for name in _named_bibs():
        text = _text(name, LIMIT)
        if text is None:
            missing.append(name)
        else:
            bib[name] = text
    sty = {}
    for name in sorted(os.listdir(server.PAPER)):
        if name.endswith('.sty'):
            text = _text(name, STY_LIMIT)
            if text is not None:
                sty[name] = text
    handler.send(200, {'bib': bib, 'missing': missing, 'sty': sty, 'stamp': now, 'settings': settings()})


SOURCES = ('.tex', '.bib', '.sty', '.cls', '.clo', '.def', '.cfg', '.ltx', '.tikz', '.pgf', '.bbx', '.cbx', '.lbx', '.dtx', '.pdf_tex')


def _folder():
    """(name: text) of the files of the folder that LaTeX could read, and the
    names of those that are too large or cannot be read."""
    out, unread, total = {}, [], 0
    state = os.path.realpath(server.STATE) if server.STATE else None
    for root, dirs, files in os.walk(server.PAPER):
        dirs[:] = sorted(d for d in dirs if not d.startswith('.') and d not in ('node_modules', '__pycache__', 'auto', '_minted')
                         and os.path.realpath(os.path.join(root, d)) != state)
        for f in sorted(files):
            if not f.lower().endswith(SOURCES) or f.startswith('.'):
                continue
            name = os.path.relpath(os.path.join(root, f), server.PAPER)
            try:
                size = os.path.getsize(os.path.join(root, f))
                if size > LIMIT or total + size > 40_000_000 or len(out) >= 2000:
                    raise ValueError('too large')
                out[name] = textfiles.read(os.path.join(root, f))
                total += size
            except (OSError, ValueError):
                unread.append(name)
    return out, unread


def _installed(texts):
    """The class and the packages outside the folder: those of the last build,
    and those the texts name."""
    here = os.path.realpath(server.PAPER) + os.sep
    paths, names = [], []
    fls = os.path.join(server.PAPER, server.stem() + '.fls')
    if os.path.isfile(fls):
        try:
            paths = server.features.submit.read_inputs(fls, server.PAPER)[0]
        except (OSError, ValueError):
            paths = []
    for t in texts:
        for m in re.finditer(r'\\(documentclass|LoadClass|usepackage|RequirePackage)(?:WithOptions)?\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}', server.strip_comments(t)):
            names += [n.strip() + ('.cls' if 'lass' in m[1] else '.sty') for n in m[2].split(',') if re.fullmatch(r'[\w.+-]+', n.strip())]
    if names:
        try:
            r = subprocess.run(['kpsewhich', *dict.fromkeys(names)], cwd=server.PAPER, env=server.build_env(), capture_output=True, text=True, errors='replace', timeout=20)
            paths += [os.path.join(server.PAPER, p) for p in r.stdout.split('\n') if p]
        except (OSError, subprocess.TimeoutExpired):
            pass
    out = dict.fromkeys(os.path.realpath(p) for p in paths if p.endswith(('.cls', '.sty', '.clo', '.def', '.cfg', '.ltx', '.tex', '.bbx', '.cbx')))
    return [p for p in out if not p.startswith(here) and os.path.isfile(p) and os.path.getsize(p) < LIMIT]


def _reads(text, name):
    r"""Does a class or a package read \\name of the paper?  Not when it gives the
    name a meaning of its own first."""
    n = re.escape(name)
    if re.search(r'\\providecommand\*?\s*\{?\s*\\' + n + r'(?![A-Za-z@])|\\(?:@ifundefined|@ifdefinable|ifcsname|ifcsdef|ifcsundef|ifdef|ifundef|@nameuse|csuse|csname)\s*\{?\s*\\?' + n + r'(?![A-Za-z@])|\\ifx?(?:defined)?\s*\\' + n + r'(?![A-Za-z@])', text):
        return True
    if not re.search(r'\\' + n + r'(?![A-Za-z@])', text):
        return False
    return not re.search(r'\\(?:[egx]?def|let|futurelet|foreach|(?:re)?newcommand|DeclareRobustCommand|DeclareMathSymbol|DeclareMathOperator|new(?:count|dimen|skip|toks|box|if|read|write|length|counter|savebox))\*?\s*\{?\s*\\' + n + r'(?![A-Za-z@])', text)


def beside(handler, request):
    """Where else something could be used that is about to be deleted."""
    names = [n for n in _strings(request.get('macros')) if re.fullmatch('[A-Za-z@]+', n)]
    texts, unread = _folder()
    classes = {}
    if names:
        any_of = re.compile(r'(?<![A-Za-z@])(?:' + '|'.join(sorted(map(re.escape, names), key=len, reverse=True)) + r')(?![A-Za-z@])')
        for path in _installed(texts.values()):
            try:
                with open(path, encoding='utf-8', errors='replace') as f:
                    t = f.read()
            except OSError:
                continue
            if not any_of.search(t):
                continue
            t = re.sub(r'(?<!\\)%.*', '', t)
            for n in names:
                if _reads(t, n):
                    classes.setdefault(n, []).append(os.path.basename(path))
    links = []           # a file with a second name, or one that stands elsewhere
    for n in _named_bibs():
        full = os.path.join(server.PAPER, n)
        if os.path.isfile(full) and (os.path.islink(full) or os.stat(full).st_nlink > 1):
            links.append(n)
    handler.send(200, {'files': texts, 'unread': unread, 'classes': classes, 'links': links})


def post(handler, request):
    new = {'off': _strings(request.get('off')), 'ignored': _strings(request.get('ignored'))}
    server.ensure_state()
    path = _settings_file()
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(new, f, indent=1, ensure_ascii=False)
        f.write('\n')
    os.replace(path + '.tmp', path)
    handler.send(200, new)


GET = {'/api/checks': get, '/api/checks/stamp': stamp}
POST = {'/api/checks': post, '/api/checks/beside': beside}
