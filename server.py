#!/usr/bin/env python3
"""A local reading editor for a LaTeX paper.

    ./run path/to/main.tex [--port 8765] [--browser chrome-app] [--no-open]

Serves the editor on http://127.0.0.1:8765 only.  It reads the main file and
everything it \\inputs, writes a file back when you save in the editor, then
rebuilds the PDF (latexmk by default); numbers shown in the editor come from
the rebuilt .aux.  Settings that cannot be read from the document go in an
optional .paper-editor.json beside the main file; see README.md.
"""
import argparse
import atexit
import contextlib
import errno
import functools
import hashlib
import html
import http.server
import json
import math
import os
import re
import secrets
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import unicodedata
import urllib.parse
import urllib.request
import webbrowser

import contentcheck
import convert
import features
import features.anonymous
import features.corefix
import features.repair
import features.widths

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(HERE, 'static')
# LaTeX classes and bibliography styles TeX Live does not ship (iacrcc, iacrtrans,
# lipics, svjour3, sn-jnl) or ships in recent years only (iacrj): found by every build after the paper's own files
CLASSES = os.path.join(HERE, 'classes')
TOKEN = secrets.token_hex(16)

# Set by main(): the directory of the main file (LaTeX's working directory),
# the main file's name, a cache directory for this paper, and the settings.
PAPER = None         # LaTeX's working directory (the main file's directory, or --cwd)
MAIN = None          # the main file, relative to PAPER
ROOT = None          # the project root (git top level), for inputs outside PAPER
STATE = None         # <project>/.paper-editor: config.json, metadata.json, cache/
CACHE = None
CONFIG = {}
SESSION_START = {}   # file -> text when the editor first read it (diff baseline)
PROJECT_LOCK = threading.RLock()

DEFAULT_CONFIG = {
    # house rules applied to edited text when saving
    'house_rules': {'tie_before': ['cite', 'ref'], 'flag_bracketed_cref': True,
                    'one_sentence_per_line': False,
                    'on_save': 'ask'},     # or always, never
    # key style for bibliography entries added from Crossref/arXiv
    'key_style': 'cryptobib',
    # .bib file that receives new entries (default: the smallest listed one)
    'bib_add_to': None,
    # build command, run in the main file's directory
    'build': None,
    # environments shown as editable code boxes, besides lstlisting/minted/verbatim
    'code_envs': ['ecblock'],
    # the editor that "Open in your editor" runs: a list of arguments where
    # {file}, {line} and {col} are replaced, e.g. ["code", "-g", "{file}:{line}:{col}"]
    # (default: emacsclient, else VS Code, else the system's opener)
    'external_editor': None,
    # the language the browser checks the spelling of the paper's text in
    'spell_lang': 'en-GB',
}


def sha(text):
    return hashlib.sha1(text.encode('utf-8', 'surrogatepass')).hexdigest()


_half = re.compile('[\ud800-\udfff]')


def joined(s):
    """Two halves of a sign that came one after the other are that sign."""
    return s.encode('utf-16-le', 'surrogatepass').decode('utf-16-le', 'surrogatepass') if _half.search(s) else s


def plain(x):
    """Data from outside as JSON and UTF-8 can hold it: no NaN and no Infinity
    (the browser refuses the whole answer), no lone half of a sign."""
    if isinstance(x, str):
        return _half.sub('\ufffd', joined(x)) if _half.search(x) else x
    if isinstance(x, float):
        return x if math.isfinite(x) else None
    if isinstance(x, dict):
        return {plain(k) if isinstance(k, (str, float)) else k: plain(v) for k, v in x.items()}
    return [plain(v) for v in x] if isinstance(x, (list, tuple)) else x


def as_json(data):
    try:
        return json.dumps(data, allow_nan=False)
    except ValueError:
        return json.dumps(plain(data), allow_nan=False)


INPUT_RE = re.compile(r'(?<!\\)\\(?:input|include|subfile)\*?\s*\{([^}]*)\}')


@functools.lru_cache(maxsize=64)      # (one reading of a paper asks for the same files many times)
def strip_comments(text):
    return re.sub(r'(?<!\\)%.*', '', text)


def source_root():
    """The folder of the paper a converted main file belongs to: for
    <root>/converted/<venue>/x.tex, <root>; otherwise the main file's folder.
    Its \\input files, figures and bibliography stay there."""
    d = os.path.normpath(os.path.join(PAPER, os.path.dirname(MAIN)))
    parts = d.split(os.sep)
    for i in range(1, len(parts) - 1):
        if parts[i] == 'converted' and parts[i + 1] in convert.TARGETS:
            return os.sep.join(parts[:i]) or os.sep
    return d


def tex_env(*dirs, above='', cwd=''):
    """The environment for a LaTeX run: the given folders (searched with their
    subfolders), the folder above alone (with its subfolders it may be the
    whole home folder), the editor's bundled classes, then TeX's own path.
    cwd: where LaTeX runs, for a PDF that somebody else gets.  The PDF keeps the
    path by which a figure was found, so the folders are named from there: a
    full path would tell the login name."""
    env = dict(os.environ)

    def near(d):
        rel = os.path.relpath(d, cwd) if cwd else d
        return rel if os.path.realpath(os.path.join(cwd, rel)) == os.path.realpath(d) else d
    for k in ('TEXINPUTS', 'BIBINPUTS', 'BSTINPUTS'):        # (latexmk runs BibTeX in another folder)
        name = near if k == 'TEXINPUTS' else str
        paths = [name(d) + '//' for d in dirs if d] + ([name(above)] if above else []) + [CLASSES + '//']
        env[k] = ':'.join(paths) + ':' + env.get(k, '')
    return env


def trust():
    """features/realpapers.py: whether the folder's own Makefile, latexmkrc and
    build command may run."""
    return sys.modules['features.realpapers']


def tex_engine():
    """pdf, xe or lua: what the paper is written for.  A magic comment
    (% !TeX program = xelatex) or its latexmkrc says so, or the packages that
    pdfLaTeX refuses; pdf where the preamble has a branch for it."""
    head = read(MAIN)[:3000]
    m = re.search(r'^%\s*!\s*TeX\s+(?:TS-)?program\s*=\s*(\w+)', head, re.M | re.I)
    if m:
        return {'xelatex': 'xe', 'lualatex': 'lua'}.get(m.group(1).lower(), 'pdf')
    for name in ('latexmkrc', '.latexmkrc'):
        try:
            with open(os.path.join(PAPER, name), encoding='utf-8', errors='replace') as f:
                m = re.search(r'^\s*\$pdf_mode\s*=\s*(\d)', f.read(), re.M)
            if m:
                return {'4': 'lua', '5': 'xe'}.get(m.group(1), 'pdf')
        except OSError:
            pass
    pre = strip_comments(preamble_text())
    if re.search(r'\\if(?:pdf|xe|lua)(?:tex|latex)?\b|\\ifPDFTeX|\\ifXeTeX|\\ifLuaTeX|\\ifTUTeX|\\RequirePDFTeX', pre, re.I):
        return 'pdf'
    # \ifx\directlua\undefined, \ifdefined\XeTeXversion, \@ifundefined{directlua}
    if re.search(r'\\(?:ifx|ifdefined|@ifundefined)[\s\\{]*(?:@?undefined\s*\\|relax\s*\\)?'
                 r'(?:directlua|luatexversion|XeTeX(?:version|revision)|pdftexversion|pdfoutput)\b', pre):
        return 'pdf'
    loads = lambda names: re.search(r'\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(?:%s)\b' % names, pre)
    if loads('luacode|luatexja|lua-ul|luatexbase') or '\\directlua' in pre:
        return 'lua'
    return 'xe' if loads('fontspec|unicode-math|polyglossia|xeCJK|xltxtra') else 'pdf'


def latexmk():
    """latexmk with the engine of the paper, without the folder's latexmkrc
    unless the user allowed it."""
    return ['latexmk', *trust().latexmk_args(), {'pdf': '-pdf', 'xe': '-pdfxe', 'lua': '-pdflua'}[tex_engine()]]


def build_env():
    """A build of the main file: a converted one also finds the original's files."""
    root = source_root()
    return tex_env(root, cwd=PAPER) if root != os.path.normpath(PAPER) else tex_env()


def resolve_input(name):
    """The file an \\input refers to, as a path relative to PAPER, or None.
    LaTeX looks in its working directory; a document compiled from the
    project root is found by also trying the root."""
    name = name.strip()
    bases, d = [PAPER], PAPER
    while ROOT and d != ROOT and d.startswith(ROOT) and os.path.dirname(d) != d:
        d = os.path.dirname(d)
        bases.append(d)
    if source_root() not in bases:
        bases.append(source_root())
    for base in bases:
        for cand in (name, name + '.tex'):
            f = os.path.join(base, cand)
            if os.path.isfile(f):
                return os.path.normpath(os.path.relpath(f, PAPER))
    return None


def input_map():
    """Every \\input argument in the paper, mapped to the file it resolves to."""
    out = {}
    for name in paper_files():
        for m in INPUT_RE.finditer(strip_comments(read(name))):
            f = resolve_input(m.group(1))
            if f:
                out[m.group(1).strip()] = f
    return out


def expanded_source(folder, name, seen=None):
    """A .tex file of `folder` with the local files it \\input or \\include
    spliced in (comments removed), so that a main file whose \\documentclass
    sits in an \\input{preamble}, or a wrapper that only sets a flag and
    \\inputs main.tex, still reads as a document."""
    seen = set() if seen is None else seen
    path = os.path.normpath(os.path.join(folder, name))
    if path in seen or len(seen) > 200 or not os.path.isfile(path):
        return ''
    seen.add(path)
    try:
        text = strip_comments(features.textfiles.read(path, universal=True))
    except OSError:
        return ''

    def splice(m):
        arg = m.group(1).strip()
        for cand in (arg, arg + '.tex'):
            if os.path.isfile(os.path.join(folder, cand)):
                return expanded_source(folder, cand, seen)
        return ''
    return INPUT_RE.sub(splice, text)


def find_mains(folder):
    """The .tex files of a folder that are documents (\\documentclass and
    \\begin{document}, directly or through files they \\input), the most
    recently built first; a wrapper that only \\inputs another document
    (a second edition of the same paper) comes after the documents."""
    out = []
    for f in sorted(os.listdir(folder)):
        p = os.path.join(folder, f)
        if f.endswith('.tex') and os.path.isfile(p):
            t = expanded_source(folder, f)
            if re.search(r'\\documentclass', t) and re.search(r'\\begin\s*\{document\}', t):
                built = [os.path.getmtime(os.path.join(folder, f[:-4] + e)) for e in ('.aux', '.pdf')
                         if os.path.exists(os.path.join(folder, f[:-4] + e))]
                own = strip_comments(read_path(p))
                wrapper = not re.search(r'\\begin\s*\{document\}', own)
                out.append((wrapper, -(max(built) if built else 0), f != 'main.tex', f))
    out.sort()
    return [x[-1] for x in out]


KINDS = [('slides', re.compile(r'beamer|ctexbeamer|powerdot|prosper|seminar|slides')), ('letter', re.compile(r'letter|scrlttr2|scrletter|dinbrief|g-brief2?|newlfm|akletter'))]


def documents(folder, below=False):
    """The documents of a folder, for a reader who has to choose: [{main, title,
    kind, class}], kind '', 'slides', 'letter' or 'copy' (a conversion wrote it).  The
    one opened last comes first, then the papers, the copies, slides, letters.
    below: with the copies in converted/<venue>/."""
    names = find_mains(folder)
    if below:
        names += [f'converted/{v}/{m}' for v in convert.TARGETS if os.path.isdir(os.path.join(folder, 'converted', v))
                  for m in find_mains(os.path.join(folder, 'converted', v))]
    if len(names) < 2:
        return [{'main': n, 'title': '', 'kind': '', 'class': ''} for n in names]
    opened = {os.path.normpath(e['path']): e.get('t') or 0 for e in recent_papers()}
    out = []
    for i, n in enumerate(names):
        path = os.path.join(folder, n)
        text = expanded_source(os.path.dirname(path), os.path.basename(path))
        cls = convert.doc_class(text)
        kind = next((k for k, r in KINDS if r.fullmatch(cls)), '')
        if convert.split_origin(read_path(path))[1] is not None:
            kind = 'copy'
        order = (-opened.get(os.path.normpath(os.path.abspath(path)), 0), ['', 'copy', 'slides', 'letter'].index(kind), i)
        out.append((order, {'main': n, 'title': title_in(text), 'kind': kind, 'class': cls}))
    return [d for _, d in sorted(out, key=lambda x: x[0])]


def read_path(path):
    try:
        return features.textfiles.read(path, universal=True)
    except OSError:
        return ''


def paper_files():
    """The main file and every file it inputs, recursively, in input order."""
    seen, order = set(), []

    def visit(name):
        if name in seen:
            return
        seen.add(name)
        order.append(name)
        try:
            text = read(name)
        except OSError:            # gone, or it may not be read: unread() says so
            return
        for m in INPUT_RE.finditer(strip_comments(text)):
            f = resolve_input(m.group(1))
            if f and f.endswith('.tex'):
                visit(f)
    visit(MAIN)
    return order


def unread():
    """The files of the paper that cannot be read now: {name: why}, with ''
    for one that is gone."""
    out = {}
    for name in paper_files():
        try:
            with open(os.path.join(PAPER, name), 'rb'):
                pass
        except FileNotFoundError:
            out[name] = ''
        except OSError as e:
            out[name] = e.strerror or str(e)
    return out


def missing_inputs():
    """What the text reads with \\input and is not there: the page knows by it that a
    section it shows was deleted or renamed."""
    out = []
    for name in paper_files():
        try:
            text = strip_comments(read(name))
        except OSError:
            continue
        out += [m.group(1) for m in INPUT_RE.finditer(text) if not resolve_input(m.group(1))]
    return sorted(set(out))


def spliced_preamble(whole=False):
    """The main file up to \\begin{document}, with the local files it \\input
    or \\include spliced in where they stand (comments removed): a wrapper's
    \\def before its \\input{main} comes before the preamble that tests it,
    as in TeX.  Files after \\begin{document} are not read, unless whole:
    then it is the whole document."""
    seen, out = set(), []
    begin = re.compile(r'\\begin\s*\{document\}')

    def splice(name, depth):
        """False once \\begin{document} is reached."""
        if name in seen or depth > 12:
            return True
        seen.add(name)
        text, pos = strip_comments(read(name)), 0
        for m in INPUT_RE.finditer(text):
            b = None if whole else begin.search(text, pos, m.start())
            if b:
                out.append(text[pos:b.start()])
                return False
            out.append(text[pos:m.start()])
            pos = m.end()
            f = resolve_input(m.group(1))
            if not (f and f.endswith('.tex')):
                out.append(m.group(0))
            elif not splice(f, depth + 1):
                return False
        b = None if whole else begin.search(text, pos)
        out.append(text[pos:b.start()] if b else text[pos:])
        return not b
    splice(MAIN, 0)
    return ''.join(out)


def own_styles():
    """The .sty files of the paper's directory it loads: what they define may
    number something (papertext.js, count)."""
    return preamble_text()[len(convert.active_tex(spliced_preamble())):][:400000]


_reading = threading.local()       # .preamble: while one answer is put together, the preamble is read once


def one_reading(fn):
    @functools.wraps(fn)
    def run(*args):
        _reading.preamble = ''
        try:
            return fn(*args)
        finally:
            _reading.preamble = None
    return run


def preamble_text():
    kept = getattr(_reading, 'preamble', None)
    if kept is None:
        return read_preamble()
    if not kept:
        kept = _reading.preamble = read_preamble()
    return kept


def read_preamble():
    """Everything before \\begin{document}, with local files it inputs spliced
    in, the branches of decidable conditionals TeX would skip left out
    (convert.active_tex), and .sty files of the paper's directory it loads
    appended."""
    pre = convert.active_tex(spliced_preamble())
    out, seen = [pre], set()

    def expand(text):
        for m in INPUT_RE.finditer(strip_comments(text)):
            f = resolve_input(m.group(1))
            if f and f not in seen and not f.endswith('.tex'):
                seen.add(f)
                t = read(f)
                out.append(t)
                expand(t)
        for m in re.finditer(r'\\usepackage(?:\[[^\]]*\])?\{([^}]*)\}', strip_comments(text)):
            for pkg in m.group(1).split(','):
                f = pkg.strip() + '.sty'
                if os.path.isfile(os.path.join(PAPER, f)) and f not in seen and f != 'cryptocode.sty':   # (package_macros reads that)
                    seen.add(f)
                    t = read(f)
                    out.append(t)
                    expand(t)
    expand(pre)
    return '\n'.join(out)


def read(name):
    # \r\n exactly as it is in the file, and its own encoding (features/textfiles.py)
    return features.textfiles.read(os.path.join(PAPER, name))


def docclass():
    """The class, with its options after a slash (IEEEtran/conference), as
    LaTeX would load it: a \\documentclass in an \\input file or in one
    branch of an \\if counts."""
    m = class_line()
    if not m:
        return 'article'
    return m.group(2).strip() + ('/' + m.group(1) if m.group(1) else '')


CLASS_RE = re.compile(r'\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}')


def class_line():
    """The \\documentclass this document uses, as a match, or None.  Of several
    that no switch decides, the one that the .log of the last build names."""
    all_ = list(CLASS_RE.finditer(preamble_text()))
    if len({m.group(0) for m in all_}) > 1:
        m = re.search(r'^Document Class: (\S+)', build_log_text()[:200000], re.M)
        for x in all_ if m else ():
            if os.path.basename(x.group(2).strip()) == m.group(1):
                return x
    return all_[0] if all_ else None


def build_log_text():
    try:
        with open(os.path.join(PAPER, stem() + '.log'), encoding='utf-8', errors='replace') as f:
            return f.read(200000)
    except OSError:
        return ''


def class_file():
    """The file of the paper in which that line stands, or ''."""
    m = class_line()
    return next((n for n in paper_files() if m.group(0) in strip_comments(read_path(os.path.join(PAPER, n)))), '') if m else ''


def stem():
    return os.path.splitext(MAIN)[0]


# ------------------------------------------------------------------ main.aux

def group(t, i):
    """Content of the balanced {...} at t[i], and the index after it."""
    depth, k = 0, i
    while True:
        c = t[k]
        if c == '\\':
            k += 2
            continue
        depth += {'{': 1, '}': -1}.get(c, 0)
        k += 1
        if depth == 0:
            return t[i + 1:k - 1], k


def aux_text():
    path = os.path.join(PAPER, stem() + '.aux')
    if not os.path.exists(path):
        return ''
    text = open(path, encoding='utf-8', errors='replace').read()
    # an \include'd file's .aux is read where it is \@input, not at the end:
    # its headings come in document order (they were numbered after the rest)
    def splice(t, depth=0):
        def one(m):
            p = os.path.join(PAPER, m.group(1))
            if depth > 4 or not os.path.exists(p):
                return ''
            return splice(open(p, encoding='utf-8', errors='replace').read(), depth + 1)
        return re.sub(r'\\@input\{([^}]*)\}', one, t)
    return splice(text)


def cite_label(t):
    """A label of the list of references as it prints: AAB{$^{+}$}16 is AAB+16."""
    t = re.sub(r'\\etalchar\s*|\$\s*\^\s*\{?([^{}$]*)\}?\s*\$', lambda m: m.group(1) or '', t)
    return bib_plain(t) if re.search(r'[\\{}~$]', t) else t


def load_aux():
    """Label values and types, citation numbers and heading numbers."""
    labels, cites, heads, citeinfo = {}, {}, [], {}
    aux = aux_text()
    for m in re.finditer(r'\\newlabel\{([^}]*)\}', aux):
        key = m.group(1)
        try:
            body, _ = group(aux, m.end())
            val, _ = group(body, 0)
        except (IndexError, AssertionError):
            continue
        if key.endswith('@cref'):
            t = re.match(r'\[([^\]]*)\]', val)
            # (an item is an item at every depth)
            labels.setdefault(key[:-5], {})['type'] = re.sub(r'^enum(?:ii|iii|iv)$', 'enumi', t.group(1)) if t else ''
        else:
            v = re.sub(r'\\mbox\s*', '', val)
            if '\\ref' not in v:        # (one with a \ref: below, when every number is known)
                v = v.replace('{', '').replace('}', '').strip()
            labels.setdefault(key, {})['v'] = v
            # without cleveref the kind is the counter of hyperref's anchor
            # ({1}{2}{title}{theorem.1}{}), which is what \autoref names
            parts = []
            try:
                i = 0
                while i < len(body) and body[i] == '{' and len(parts) < 4:
                    g, i = group(body, i)
                    parts.append(g)
            except (IndexError, AssertionError):
                parts = []
            a = re.match(r'([A-Za-z*]+)\.', parts[3]) if len(parts) > 3 else None
            if a:
                kind = a.group(1).rstrip('*')
                kind = {'Item': 'enumi', 'enumii': 'enumi', 'enumiii': 'enumi', 'enumiv': 'enumi', 'AMS': 'equation'}.get(kind, kind)
                labels[key].setdefault('anchor', kind)
                if kind == 'appendix':      # \autoref goes by this, \cref by the kind
                    labels[key]['auto'] = kind
    # \tag{\ref{a}'}: the number of a and a prime
    for lab in labels.values():
        if '\\ref' in str(lab.get('v', '')):
            lab['v'] = re.sub(r'\{?\\ref\s*\{([^}]*)\}\}?', lambda m: str(labels.get(m.group(1), {}).get('v', '??')), lab['v']).replace('{', '').replace('}', '').strip()
    for lab in labels.values():
        if 'anchor' in lab:
            if not lab.get('type'):
                lab['type'] = lab['anchor']
            del lab['anchor']
    # \bibcite{key}{1}, or natbib's \bibcite{key}{{1}{2023}{{Author and Writer}}{{}}}
    plain = lambda t: re.sub(r'\\[a-zA-Z]+\s*|[{}]', '', t.replace('~', ' ')).strip()
    for m in re.finditer(r'\\bibcite\{([^}]*)\}', aux):
        try:
            body, _ = group(aux, m.end())
        except (IndexError, AssertionError):
            continue
        if body.startswith('{'):
            parts, i = [], 0
            while i < len(body) and body[i] == '{' and len(parts) < 4:
                g, i = group(body, i)
                parts.append(g)
            # (a label with braces of its own, {{Sta}21}, is no list of parts)
            cites[m.group(1)] = plain(parts[0] if i >= len(body.rstrip()) else body) if parts else ''
            citeinfo[m.group(1)] = {'year': plain(parts[1]) if len(parts) > 1 else '',
                                    'author': plain(parts[2]) if len(parts) > 2 else ''}
        else:
            cites[m.group(1)] = cite_label(body)
    # headings, in order, with the number LaTeX printed
    for m in re.finditer(r'\\contentsline\s*\{(part|chapter|section|subsection|subsubsection)\}', aux):
        try:
            body, _ = group(aux, m.end())
        except (IndexError, AssertionError):
            continue
        num = ''
        nl = re.match(r'\\numberline\s*', body)
        if nl:
            n, end = group(body, nl.end())
            num, title = n, body[end:]
        else:
            title = body
            part = m.group(1) == 'part' and re.match(r'([IVXLC]+|\d+)\s*\\hspace\s*\{[^{}]*\}', title)   # (article: I\hspace {1em}Title)
            if part:
                num, title = part.group(1), title[part.end():]
            a = re.match(r'(Appendix)\s*(?:\\nobreakspace\s*|~|\s)+(\w+)\s*:\s*', title)
            if a:
                num, title = a.group(1) + ' ' + a.group(2), title[a.end():]
        num = re.sub(r'\\mbox\s*', '', num).replace('{', '').replace('}', '').strip()
        heads.append({'level': m.group(1), 'num': num, 'title': title})
    # the numbers of the figures and tables by caption, for those without a label
    floats = {}
    for m in re.finditer(r'\\contentsline\s*\{(figure|table)\}', aux):
        try:
            body, _ = group(aux, m.end())
            num, end = group(body, re.match(r'\\numberline\s*', body).end())
        except (IndexError, AssertionError, AttributeError):
            continue
        cap = m.group(1) + ' ' + re.sub(r'[^A-Za-z0-9]', '', body[end:].replace('\\ignorespaces', ''))
        num = re.sub(r'\\mbox\s*|[{}]', '', num).strip()
        floats[cap] = num if cap not in floats else ''     # the same caption twice: neither
    # biblatex writes no \bibcite: numbers are \abx@aux@number in the .aux,
    # alphabetic labels (Aut19) and names/years are in the .bbl
    for m in re.finditer(r'\\abx@aux@number\{[^}]*\}\{([^}]*)\}\{[^}]*\}\{[^}]*\}\{([^}]*)\}', aux):
        cites.setdefault(m.group(1), m.group(2))
    bbl = os.path.join(PAPER, stem() + '.bbl')
    if os.path.exists(bbl) and '\\entry{' in (btext := open(bbl, encoding='utf-8', errors='replace').read()):
        # numeric styles: biber writes no labelnumber (and, without
        # defernumbers, biblatex writes no \abx@aux@number): the number is the
        # entry's place in the sorted list, the refcontext's datalist (else the
        # first one), counting only entries that get a label
        lists = re.findall(r'\\datalist\[entry\]\{([^}]*)\}(.*?)\\enddatalist', btext, re.S)
        ctx = re.search(r'\\abx@aux@refcontext\{([^}]*)\}', aux)
        sorted_list = next((b for n, b in lists if ctx and n == ctx.group(1)), lists[0][1] if lists else '')
        n = 0
        for m in re.finditer(r'\\entry\{([^}]*)\}(.*?)\\endentry', sorted_list, re.S):
            if re.search(r'\\field\{labelalpha\}', m.group(2)):
                break             # an alphabetic style: labels come from labelalpha below
            if re.search(r'\\field\{options\}\{[^}]*\bskip(?:lab|biblist)\b', m.group(2)):
                continue
            n += 1
            cites.setdefault(m.group(1), str(n))
        for m in re.finditer(r'\\entry\{([^}]*)\}(.*?)\\endentry', btext, re.S):
            k, e = m.group(1), m.group(2)
            f = lambda name: (re.search(r'\\field\{%s\}\{([^}]*)\}' % name, e) or [None, ''])[1]
            if k not in cites:
                label = f('labelalpha') + f('extraalpha') or f('labelnumber')
                if label:
                    cites[k] = label
            fam = re.findall(r'family=\{([^}]*)\}', e)
            if k not in citeinfo:
                who = fam[0] + ' et al.' if len(fam) > 2 else ' and '.join(fam)
                citeinfo[k] = {'year': f('year'), 'author': who}
    return {'labels': labels, 'cites': cites, 'heads': heads, 'citeinfo': citeinfo, 'floats': floats}


def load_macros():
    """Macro definitions of the preamble, as KaTeX macros.  Covers \\newcommand,
    \\renewcommand, \\providecommand, \\def, \\DeclareMathOperator and
    \\NewDocumentCommand with mandatory arguments; KaTeX knows the standard
    packages' macros itself."""
    pre = strip_comments(preamble_text())
    macros = macros_in(pre)
    # a macro defined in the body (inside a table, say) is known too, unless
    # the preamble or another place in the body defines it otherwise
    body = {}
    for name in paper_files():
        text = strip_comments(read(name))
        begin = re.search(r'\\begin\s*\{document\}', text)
        for k, v in macros_in(text[begin.end():] if begin else text).items():
            if isinstance(v, str):
                body.setdefault(k, set()).add(v)
    for k, v in body.items():
        if k not in macros and len(v) == 1:
            macros[k] = next(iter(v))
    # those with an optional argument: the page reads the brackets itself;
    # elsewhere they stand with the default put in and the rest shifted
    given = {k: v for k, v in macros.items() if isinstance(v, dict)}
    for k, v in given.items():
        body = v['body']
        if 'default' in v:
            body = body.replace('#1', v['default'])
            for n in range(2, v['args'] + 1):
                body = body.replace('#%d' % n, '#%d' % (n - 1))
        macros[k] = body
    packages = {k: v for k, v in package_macros(pre).items() if k not in macros}
    given.update({k: v for k, v in packages.items() if isinstance(v, dict)})
    turned = sorted({m.group(1) for m in re.finditer(r'\\(?:(?:re|provide)?newcommand|DeclareRobustCommand|def)\*?\s*\{?\s*(\\[A-Za-z]+)[^\n]*\\(?:rotatebox|reflectbox)(?![A-Za-z])', pre)})
    return {'turned': turned, 'macros': macros, 'optmacros': given, 'pkgmacros': {k: v for k, v in packages.items() if isinstance(v, str)}}


_cryptocode = {}         # path of cryptocode.sty -> option -> its definitions


def package_macros(pre):
    r"""What packages and classes define that papers use in formulas and KaTeX
    does not know: cryptocode's options (\sk, \negl, \prob ...), read from the
    installed package, and the bold \vec of llncs."""
    out = {}
    opts = ','.join(o or '' for o in re.findall(r'\\usepackage\s*(?:\[([^\]]*)\])?\s*\{[^}]*\bcryptocode\b[^}]*\}', pre))
    if re.search(r'\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\bcryptocode\b', pre):
        path = cryptocode_path()
        if path not in _cryptocode:
            _cryptocode[path] = cryptocode_options(path)
        for o in ['', *(x.strip() for x in opts.split(','))]:
            out.update(_cryptocode[path].get(o, {}))
    if docclass() == 'llncs' and not re.search(r'\\documentclass\s*\[[^\]]*\borivec\b', pre):
        out[r'\vec'] = r'\boldsymbol{#1}'
    return out


def cryptocode_path():
    """The cryptocode.sty the paper gets: its own copy, else the installed one."""
    own = os.path.join(PAPER, 'cryptocode.sty')
    if os.path.isfile(own):
        return own
    if '' not in _kpse:
        try:
            _kpse[''] = subprocess.run(['kpsewhich', 'cryptocode.sty'], capture_output=True, text=True, timeout=30).stdout.strip()
        except (OSError, subprocess.TimeoutExpired):
            _kpse[''] = ''
    return _kpse['']


def appendix_name():
    """Whether \\cref calls a section after \\appendix an appendix.  LaTeX's own
    repair of cleveref (firstaid) makes it say Section; only an older LaTeX, or a
    \\crefalias, says Appendix."""
    if 'appendix' not in _kpse:
        try:
            p = subprocess.run(['kpsewhich', 'latex2e-first-aid-for-external-files.ltx'], capture_output=True, text=True, timeout=30).stdout.strip()
            with open(p, encoding='utf-8', errors='replace') as f:
                _kpse['appendix'] = 'firstaid@cref@updatelabeldata' not in f.read()
        except (OSError, subprocess.TimeoutExpired):
            _kpse['appendix'] = True
    return _kpse['appendix']


_kpse = {}


def cryptocode_options(path):
    try:
        with open(path, encoding='utf-8', errors='replace') as f:
            sty = strip_comments(f.read())
    except OSError:
        sty = ''
    # its scaled brackets, \pc@olrk*{x}, written out
    for name, left, right in (('olrk', '(', ')'), ('elrk', '[', ']'), ('floor', r'\lfloor ', r'\rfloor '), ('ceil', r'\lceil ', r'\rceil '),
                              ('Angle', r'\langle ', r'\rangle '), ('abs', r'\lvert ', r'\rvert '), ('norm', r'\lVert ', r'\rVert '), ('tnorm', r'\lVert ', r'\rVert ')):
        while (m := re.search(r'\\%s%s(\*?)\s*(?=\{)' % ('(?:pc@)?' if name.endswith('lrk') else 'pc@', name), sty)):
            try:
                body, end = group(sty, m.end())
            except (IndexError, AssertionError):
                break
            size = (r'\left', r'\right') if m.group(1) else ('', '')
            sty = sty[:m.start()] + '{' + size[0] + left + body + size[1] + right + '}' + sty[end:]
    out = {}
    for m in re.finditer(r'\\DeclareOption\{(\w+)\}\s*(?=\{)', sty):
        try:
            body, _ = group(sty, m.end())
        except (IndexError, AssertionError):
            continue
        out[m.group(1)] = macros_in(body)
    styles = macros_in(sty[max(0, sty.rfind(r'\DeclareOption')):])
    out[''] = {k: v for k, v in styles.items() if re.fullmatch(r'\\pc\w*(style|name)', k)}
    out[''][r'\pcmathhyphen'] = '\\text{-}'
    out.setdefault('operators', {}).update({r'\sample': r'\mathrel{\leftarrow\mkern-2mu{\scriptscriptstyle\$}}', r'\pindist': r'\overset{\text{p}}{=}', r'\bin': r'\{0,1\}',
                                            r'\sindist': r'\overset{\text{s}}{\approx}', r'\cindist': r'\overset{\text{c}}{\approx}'})
    out['advantage'] = {r'\advantage': {'default': r'(\secpar)', 'args': 3, 'last': True, 'body': r'\mathsf{Adv}^{\mathrm{#1}}_{#2}#3'}}
    return out


def macros_in(pre):
    r"""{name: body} of the definitions in a text.  One with an optional
    argument is {'args': n, 'default': text, 'body': body}."""
    macros = {}

    def body_at(i):
        r"""The body of a definition: a group, or one command or character
        (\newcommand\eps\varepsilon)."""
        while i < len(pre) and pre[i] in ' \t\n':
            i += 1
        if pre[i:i + 1] == '{':
            return group(pre, i)[0]
        one = re.compile(r'\\(?:[A-Za-z@]+|.)|[^\s\\}]').match(pre, i)
        if not one:
            raise IndexError
        return one.group(0)

    for m in re.finditer(r'\\(?:(?:re)?newcommandx?|(providecommand)|DeclareRobustCommand)\*?\s*(?:\{\s*(\\(?:[A-Za-z@]+|[^A-Za-z@\s]))\s*\}|(\\(?:[A-Za-z@]+|[^A-Za-z@\s])))'
                         r'\s*(?:\[(\d)\])?\s*', pre):
        try:
            end, default = m.end(), None
            if pre[end:end + 1] == '[':
                default, end = bracket(pre, end)
            body = body_at(end)
        except (IndexError, AssertionError):
            continue
        n = int(m.group(4) or 0)
        name = m.group(2) or m.group(3)
        if m.group(1) and name in macros:
            continue
        macros[name] = {'args': n, 'default': default, 'body': body} if default is not None and n else body
    for m in re.finditer(r'\\(?:def|gdef)\s*(\\(?:[A-Za-z@]+|[^A-Za-z@\s]))((?:#\d)*)\s*(?=\{)', pre):
        try:
            body, _ = group(pre, m.end())
        except (IndexError, AssertionError):
            continue
        macros.setdefault(m.group(1), body)
    for m in re.finditer(r'\\DeclareMathOperator(\*?)\s*(?:\{\s*(\\[A-Za-z]+)\s*\}|(\\[A-Za-z]+))\s*(?=\{)', pre):
        try:
            body, _ = group(pre, m.end())
        except (IndexError, AssertionError):
            continue
        macros[m.group(2) or m.group(3)] = '\\operatorname' + m.group(1) + '{' + body + '}'
    for m in re.finditer(r'\\DeclarePairedDelimiter\s*(?:\{\s*(\\[A-Za-z@]+)\s*\}|(\\[A-Za-z@]+))\s*(?=[{\\])', pre):
        try:       # \abs{x}, \abs*{x} and \abs[\big]{x}: brackets that grow
            left = body_at(m.end())
            end = pre.index(left, m.end()) + len(left)
            right = body_at(re.compile(r'\}?\s*').match(pre, end).end())
        except (IndexError, AssertionError, ValueError):
            continue
        macros[m.group(1) or m.group(2)] = {'args': 1, 'pair': [left, right], 'body': '\\left' + left + ' #1\\right' + right}
    for m in re.finditer(r'\\(?:New|Renew|Provide|Declare)DocumentCommand\s*\{?(\\[A-Za-z]+)\}?\s*\{([^}]*)\}\s*(?=\{)', pre):
        try:
            body, _ = group(pre, m.end())
        except (IndexError, AssertionError):
            continue
        macros[m.group(1)] = body
    for m in re.finditer(r'\\let\s*(\\[A-Za-z]+)\s*=?\s*(\\[A-Za-z]+)', pre):
        # \let\oldvec\vec before \vec is defined again keeps the old one: only
        # a new name for a command the paper does not define itself
        if m.group(2) not in macros and m.group(1) != m.group(2):
            macros.setdefault(m.group(1), m.group(2))
    # (what a package does to \\ or \& in its own boxes is not what they are in a formula)
    return {k: {**v, 'body': katexify(v['body'])} if isinstance(v, dict) else katexify(v) for k, v in macros.items()
            if '@' not in k and not re.fullmatch(r'\\[\\&%$#_{}()\[\]]', k)}


def bracket(t, i):
    """The [optional argument] at t[i], and where it ends; ] inside braces does not end it."""
    depth, k = 0, i + 1
    while k < len(t):
        if t[k] == '\\':
            k += 1
        elif t[k] == '{':
            depth += 1
        elif t[k] == '}':
            depth -= 1
        elif t[k] == ']' and depth <= 0:
            return t[i + 1:k], k + 1
        k += 1
    raise IndexError


def katexify(body):
    """A display-only version of a macro body for KaTeX: unwrap boxes that
    KaTeX lacks or that switch to text mode around maths (\\rotatebox,
    \\scalebox, \\resizebox, \\mbox{...$x$...}), and drop the inner dollars
    and size commands.  A \\raisebox by a plain length stays: the $ of an arrow
    for sampling stands above the arrow.  The document is not changed."""
    return unboxed(body).replace('\0', '$')


def unboxed(body):
    """katexify; a NUL stands for a dollar that is to stay."""
    UNESC = r'(?<!\\)\$'          # a dollar that is not \$
    m = re.search(r'\\mathchoice\s*(?=\{)', body)
    if m:         # one of its four sizes is enough: KaTeX scales it
        try:
            args, k = [], m.end()
            for _ in range(4):
                while body[k] in ' \n\t':
                    k += 1
                a, k = group(body, k)
                args.append(a)
            return unboxed(body[:m.start()] + '{' + args[1] + '}' + body[k:])
        except (IndexError, AssertionError):
            pass
    if not re.search(UNESC, body) and not re.search(r'\\(rotatebox|scalebox|raisebox|resizebox|reflectbox)', body):
        return body
    out, i = [], 0
    pat = re.compile(r'\\(rotatebox|scalebox|raisebox|resizebox|reflectbox|mbox|hbox|text)\s*(\[[^\]]*\])?\s*(?=\{)')
    while True:
        m = pat.search(body, i)
        if not m:
            out.append(body[i:])
            break
        out.append(body[i:m.start()])
        k = m.end()
        args = []
        nargs = {'rotatebox': 2, 'scalebox': 2, 'raisebox': 2, 'resizebox': 3}.get(m.group(1), 1)
        try:
            for _ in range(nargs):
                while k < len(body) and body[k] in ' \n':
                    k += 1
                a, k = group(body, k)
                args.append(a)
                if m.group(1) == 'raisebox':          # \raisebox{up}[height][depth]{text}
                    k = re.compile(r'(?:\s*\[[^\]]*\])*').match(body, k).end()
        except (IndexError, AssertionError):
            out.append(body[m.start():])
            break
        inner = args[-1]
        if m.group(1) in ('mbox', 'hbox', 'text') and not re.search(UNESC, inner):
            out.append(body[m.start():k])          # ordinary text: keep it
        else:
            bold = re.search(r'\\boldmath\b', inner)
            small = re.match(r'\s*\\(tiny|scriptsize)(?![a-zA-Z])', inner)      # the little $ of an arrow for sampling
            lift = m.group(1) == 'raisebox' and re.fullmatch(r'\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*(ex|em|pt|mm|cm|in|bp|pc|sp)\s*', args[0])
            if lift and not re.search(UNESC, inner) and '\\' not in inner:
                out.append(body[m.start():m.end(1)] + '{' + args[0] + '}{' + inner + '}')      # words, higher or lower
                i = k
                continue
            style = re.match(r'[\s$]*(\\script(?:script)?style)(?![a-zA-Z])', inner) if lift else None
            inner = re.sub(r'\\(boldmath|textstyle|scriptstyle|scriptscriptstyle|tiny|scriptsize|footnotesize|small|normalsize|large|Large|displaystyle)\b', '', inner)
            size = {'tiny': '\\scriptscriptstyle ', 'scriptsize': '\\scriptstyle '}[small.group(1)] if small else style.group(1) + ' ' if style else ''
            box = ('\\boldsymbol{' if bold else '{') + size + re.sub(UNESC, '', unboxed(inner)) + '}'
            # (in braces: TeX puts the space of a relation between the arrow and the box)
            out.append('{\\raisebox{' + lift.group(1) + lift.group(2) + '}{\0' + box + '\0}}' if lift else box)
        i = k
    return re.sub(UNESC, '', ''.join(out))



THEOREM_DEFAULTS = {
    # amsthm and llncs/svjour defaults; \newtheorem in the document adds more
    'theorem': 'Theorem', 'lemma': 'Lemma', 'corollary': 'Corollary', 'proposition': 'Proposition',
    'definition': 'Definition', 'remark': 'Remark', 'example': 'Example', 'claim': 'Claim',
    'conjecture': 'Conjecture', 'fact': 'Fact', 'observation': 'Observation', 'assumption': 'Assumption',
    'problem': 'Problem', 'question': 'Question', 'note': 'Note', 'property': 'Property',
}


def load_theorems():
    """Theorem-like environments: env -> {name, counter, within}: the counter
    starts again in each section when within says so."""
    pre = strip_comments(preamble_text())
    th, within = {}, {}
    styles, heads = theorem_styles(pre)
    for m in re.finditer(r'\\(?:sp)?newtheorem(\*?)\s*\{([^}]*)\}\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}(?:\s*\[([^\]]*)\])?', pre):
        env, shared, name = m.group(2).strip(), m.group(3), m.group(4)
        th[env] = {'name': name, 'counter': None if m.group(1) else (shared or env)}
        if m.group(5) and not m.group(1) and not shared:
            within[env] = m.group(5).strip()
    for m in re.finditer(r'\\declaretheorem\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}', pre):
        opts, env = m.group(1) or '', m.group(2).strip()
        name = re.search(r'name\s*=\s*\{?([^,}]*)', opts)
        shared = re.search(r'(?:sibling|numberlike|sharenumber)\s*=\s*\{?([^,}]*)', opts)
        th[env] = {'name': name.group(1).strip() if name else env.capitalize(),
                   'counter': shared.group(1).strip() if shared else env}
        parent = re.search(r'(?:parent|numberwithin|within)\s*=\s*\{?([^,}]*)', opts)
        if parent and not shared:
            within[env] = parent.group(1).strip()
    for m in re.finditer(r'\\(?:numberwithin|counterwithin)\*?\s*\{([^}]*)\}\s*\{([^}]*)\}', pre):
        within[m.group(1).strip()] = m.group(2).strip()
    # \newaliascnt{definition}{theorem}: one count under two names
    alias = {m.group(1).strip(): m.group(2).strip() for m in re.finditer(r'\\newaliascnt\s*\{([^}]*)\}\s*\{([^}]*)\}', pre)}
    for v in th.values():
        for _ in alias:
            v['counter'] = alias.get(v['counter'], v['counter'])
    cls, _, options = docclass().partition('/')
    options = {o.strip() for o in options.split(',')}
    cls = 'lipics-v2021' if convert.DAGSTUHL.match(cls) else cls
    if cls in ('llncs', 'svjour', 'svjour3', 'lncs', 'iacrj', 'iacrcc', 'iacrtrans', 'acmart', 'lipics-v2021') or not th:
        for env, name in THEOREM_DEFAULTS.items():
            # (the classes of the IACR count each on its own, and claims not at all;
            # those of the ACM and of Dagstuhl all together, the ACM within the section)
            th.setdefault(env, {'name': name, 'counter': (None if env == 'claim' else env) if cls in ('iacrj', 'iacrcc', 'iacrtrans')
                                else 'theorem' if env != 'definition' or cls in ('acmart', 'lipics-v2021') else env}
                          if cls != 'llncs' else
                          # (each with its own numbers, unless the options say otherwise)
                          {'name': name, 'counter': None if env == 'claim' else 'theorem' if 'envcountsame' in options else env})
        if cls == 'acmart' and th['theorem']['counter'] == 'theorem':
            within.setdefault('theorem', 'section')
        if cls == 'llncs' and 'envcountsect' in options:
            within.update({v['counter']: 'section' for v in th.values() if v['counter'] and v['counter'] not in within})
    for env, v in th.items():
        if v['counter'] in within:
            v['within'] = within[v['counter']]
        if styles.get(env, env in UPRIGHT_THEOREMS.get(cls, ())):
            v['upright'] = True
        if heads.get(env, env in ITALIC_HEADS.get(cls, ())):
            v['italichead'] = True
    return th


def italic_head(font):
    return bool(re.search(r'\\(?:itshape|slshape|it|sl|em)(?![A-Za-z])', font)) and not re.search(r'\\(?:bfseries|bf)(?![A-Za-z])', font)


# The statements that the class sets upright, not in italics
UPRIGHT_THEOREMS = {
    'llncs': ('case', 'claim', 'conjecture', 'example', 'exercise', 'note', 'problem', 'property', 'question', 'remark', 'solution'),
    'acmart': ('definition', 'example'),
    **dict.fromkeys(('iacrj', 'iacrcc', 'iacrtrans'), ('definition', 'example', 'exercise', 'property', 'question', 'solution', 'remark', 'note', 'case')),
    'lipics-v2021': ('example', 'remark', 'note', 'claim'),
}


# ... and those whose name it sets in italics, not in bold
ITALIC_HEADS = {
    'llncs': UPRIGHT_THEOREMS['llncs'],
    **dict.fromkeys(('iacrj', 'iacrcc', 'iacrtrans'), ('remark', 'note', 'case')),
}


def theorem_styles(pre):
    """Whether the text of each statement that the preamble defines is upright,
    and whether its name is in italics:
    amsthm's \\theoremstyle, ntheorem's \\theorembodyfont, the fonts of llncs's
    \\spnewtheorem, thmtools's style=."""
    group_ = r'\{((?:[^{}]|\{[^{}]*\})*)\}'
    up = {'definition': True, 'remark': True, 'acmdefinition': True, 'plain': False,
          'thmstyletwo': True, 'thmstylethree': True}        # (sn-jnl)
    slanted = r'\\(?:itshape|slshape|it|sl|em)(?![A-Za-z])'
    for m in re.finditer(r'\\newtheoremstyle\s*' + r'\s*'.join([group_] * 4), pre):
        up[m.group(1).strip()] = not re.search(slanted, m.group(4))
    own_head = r'\\newtheoremstyle\s*' + r'\s*'.join([group_] * 6)
    slant = {'remark': True, **{m.group(1).strip(): italic_head(m.group(6)) for m in re.finditer(own_head, pre)}}
    out, now, heads, now_head = {}, False, {}, False
    rx = (r'\\theoremstyle\s*' + group_ + r'|\\theorembodyfont\s*' + group_ +
          r'|\\(sp)?newtheorem\*?\s*' + group_ + r'\s*(?:\[[^\]]*\])?\s*' + group_ + r'\s*(?:\[[^\]]*\])?(?:\s*' + group_ + r'\s*' + group_ + ')?'
          r'|\\declaretheorem\s*(?:\[([^\]]*)\])?\s*' + group_)
    for m in re.finditer(rx, pre):
        style, font, sp, env, _, cap, body, opts, declared = m.groups()
        if style is not None:
            now, now_head = up.get(style.strip(), False), slant.get(style.strip(), False)
        elif font is not None:
            now = not re.search(slanted, font)
        elif env is not None:
            out[env.strip()] = not re.search(slanted, body) if sp and body is not None else now
            heads[env.strip()] = italic_head(cap) if sp and cap is not None else now_head
        elif declared is not None:
            own = re.search(r'style\s*=\s*\{?([^,}]*)', opts or '')
            out[declared.strip()] = up.get(own.group(1).strip(), False) if own else now
            heads[declared.strip()] = slant.get(own.group(1).strip(), False) if own else now_head
    return out, heads


XCOLOR_BASE = {'red': (255, 0, 0), 'green': (0, 255, 0), 'blue': (0, 0, 255), 'black': (0, 0, 0), 'white': (255, 255, 255),
               'gray': (128, 128, 128), 'darkgray': (64, 64, 64), 'lightgray': (191, 191, 191), 'cyan': (0, 255, 255),
               'magenta': (255, 0, 255), 'yellow': (255, 255, 0), 'orange': (255, 128, 0), 'violet': (128, 0, 128),
               'purple': (191, 0, 64), 'brown': (191, 128, 64), 'teal': (0, 128, 128), 'olive': (128, 128, 0),
               'lime': (191, 255, 0), 'pink': (255, 191, 191)}


def color_value(expr, known):
    """An xcolor expression (name, name!pct, name!pct!other …) as RGB, or None."""
    parts = [p.strip() for p in expr.split('!')]
    if not parts or parts[0] not in known:
        return None
    rgb = known[parts[0]]
    i = 1
    while i < len(parts):
        try:
            pct = float(parts[i]) / 100
        except ValueError:
            return None
        other = known.get(parts[i + 1], None) if i + 1 < len(parts) else (255, 255, 255)
        if other is None:
            return None
        rgb = tuple(round(a * pct + b * (1 - pct)) for a, b in zip(rgb, other))
        i += 2
    return rgb


def paper_colors():
    """The colours the preamble defines (\\definecolor, \\colorlet), as #rrggbb,
    and the TikZ styles that draw in a colour picked by their argument
    (\\tikzset{gbox/.style={draw=g#1}}: gbox=one draws in gone)."""
    pre = strip_comments(preamble_text())
    known = dict(XCOLOR_BASE)
    out = {}
    for m in re.finditer(r'\\(definecolor|colorlet)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}(?:\s*\{([^}]*)\})?', pre):
        kind, name, a, b = m.group(1), m.group(2).strip(), m.group(3).strip(), (m.group(4) or '').strip()
        rgb = None
        try:
            if kind == 'colorlet':
                rgb = color_value(a, known)
            elif a.lower() == 'html':
                rgb = tuple(int(b[k:k + 2], 16) for k in (0, 2, 4))
            elif a == 'RGB':
                rgb = tuple(int(float(x)) for x in b.split(','))
            elif a == 'rgb':
                rgb = tuple(round(float(x) * 255) for x in b.split(','))
            elif a == 'gray':
                rgb = (round(float(b) * 255),) * 3
            elif a == 'cmyk':
                c, m_, y, k = (float(x) for x in b.split(','))
                rgb = tuple(round(255 * (1 - v) * (1 - k)) for v in (c, m_, y))
        except (ValueError, IndexError):
            rgb = None
        if rgb and len(rgb) == 3:
            known[name] = rgb
            out[name] = '#%02x%02x%02x' % rgb
    styles = {}
    for m in re.finditer(r'([A-Za-z][\w ]*)/\.style\s*=\s*\{([^{}]*)\}', pre):
        d = re.search(r'(?:draw|color|fill)\s*=\s*([^,]+)', m.group(2))
        if d:
            styles[m.group(1).strip()] = d.group(1).strip()
    return {'colors': out, 'styles': styles}


def uses_graphicx():
    """Whether \\includegraphics is available: graphicx (or graphics) in the
    preamble, or a class that loads it."""
    if docclass().split('/')[0] in ('iacrj', 'iacrcc', 'iacrtrans', 'acmart', 'sn-jnl', 'beamer') or convert.DAGSTUHL.match(docclass()):
        return True
    return bool(re.search(r'\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\bgraphicx?\b',
                          strip_comments(preamble_text())))


def cref_config():
    """How cleveref names references in this paper: its package options, the
    \\crefname / \\Crefname of the preamble (and of local .sty files, such as
    iacrcc's after-hyperref.sty), and the figure name of the captions."""
    texts = [strip_comments(preamble_text())]
    try:
        for f in sorted(os.listdir(PAPER)):
            if f.endswith('.sty'):
                texts.append(strip_comments(read(f)))
    except OSError:
        pass
    text = '\n'.join(texts)
    opts = []
    for m in re.finditer(r'\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}', text):
        if 'cleveref' in [p.strip() for p in m.group(2).split(',')] and m.group(1):
            opts += [o.strip() for o in m.group(1).split(',') if o.strip()]
    if re.search(r'\\let\s*\\cref\s*=?\s*\\Cref(?![A-Za-z])', text):       # \cref prints what \Cref does
        opts += ['capitalise', 'noabbrev']
    names, caps = {}, {}
    for m in re.finditer(r'\\(c|C)refname\s*\{([^}]*)\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}', text):
        (names if m.group(1) == 'c' else caps)[m.group(2).strip()] = [m.group(3).replace('~', ' '), m.group(4).replace('~', ' ')]
    fig = 'Fig.' if docclass().split('/')[0] in ('llncs', 'lncs', 'svjour', 'svjour3', 'IEEEtran') else 'Figure'
    m = re.search(r'\\(?:renewcommand\s*\{?\\figurename\}?|def\\figurename)\s*\{([^}]*)\}', text)
    if m:
        fig = m.group(1).replace('~', ' ').strip()
    loaded = re.search(r'\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\bcleveref\b', text) is not None or '@cref}' in aux_text()
    # what \autoref prints: hyperref's names are lower case for the parts of the
    # text; iacrtrans and its followers write them with a capital
    auto = {'section': 'section', 'subsection': 'subsection', 'subsubsection': 'subsubsection', 'chapter': 'chapter',
            'paragraph': 'paragraph', 'footnote': 'footnote', 'enumi': 'item', 'item': 'item', 'subfigure': fig if fig != 'Fig.' else 'Figure', 'subtable': 'Table'}
    if docclass().split('/')[0] in ('iacrj', 'iacrcc', 'iacrtrans'):
        auto.update(section='Section', subsection='Subsection', subsubsection='Subsubsection', chapter='Chapter')
    for m in re.finditer(r'\\(?:def|(?:re|provide)?newcommand\*?|(?:re|provide)command\*?)\s*\{?\\([A-Za-z]+)autorefname\}?\s*\{([^{}]*)\}', text):
        auto[m.group(1)] = re.sub(r'\\[a-zA-Z@]+', '', m.group(2)).replace('~', ' ').strip()
    return {'options': opts, 'names': names, 'Names': caps, 'figurename': fig, 'loaded': loaded, 'appendix': loaded and appendix_name(), 'auto': auto, 'citesort': cite_order(text)}


def cite_order(text):
    """Whether several numbers in one \\cite are sorted, and whether three in a
    row become a range: 'sort', 'compress', 'sort compress' or ''."""
    cls = docclass().split('/')[0]
    out = {'acmart': 'sort compress', 'llncs': 'compress', 'svjour3': 'compress', 'sn-jnl': 'sort compress'}.get(cls, '')
    for m in re.finditer(r'\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}', text):
        names, opts = [p.strip() for p in m.group(2).split(',')], re.sub(r'\s', '', m.group(1) or '')
        if 'cite' in names:
            out = ' '.join(w for w, off in (('sort', 'nosort'), ('compress', 'nocompress')) if off not in opts.split(','))
        elif 'natbib' in names:
            out = ' '.join(w for w in ('sort', 'compress') if re.search(r'(?:^|[,&])' + w + r'(?:$|[,&])', opts))
        elif 'biblatex' in names:
            comp = re.search(r'style=\{?(?:[a-z-]*-comp|ieee|science|nature)\b', opts)
            sort = re.search(r'sortcites(?:=true|,|$)', opts) or comp
            out = ' '.join(w for w, on in (('sort', sort and 'sortcites=false' not in opts), ('compress', comp)) if on)
    m = re.search(r'\\setcitestyle\s*\{([^}]*)\}', text)
    if m and 'sort' in m.group(1):
        out = 'sort compress' if 'compress' in m.group(1) else 'sort'
    return out


# ------------------------------------------------------------------ listings
#
# \lstinputlisting[opts]{file} and the paper's own macros around it (an
# \ecsnippet{File.ec}{name} that reads ../File.ec between the
# markers (*> name *) and (*< name *)) are shown as the code they typeset.

def lst_options(s):
    """listings key=value options as (key, value) pairs, in order (a key may
    repeat: morekeywords=..., morekeywords=[2]{...}); braces are removed."""
    out, i, n = [], 0, len(s)
    while i < n:
        while i < n and s[i] in ' \t\r\n,':
            i += 1
        k = i
        while i < n and s[i] not in '=,':
            i += 1
        key = s[k:i].strip()
        val = ''
        if i < n and s[i] == '=':
            i += 1
            v = i
            depth = 0
            while i < n and not (s[i] == ',' and depth == 0):
                if s[i] == '\\':
                    i += 2
                    continue
                depth += {'{': 1, '}': -1}.get(s[i], 0)
                i += 1
            val = s[v:i].strip()
            # a value ending in a control space keeps it: rangebeginprefix=(*>\ ,
            if val.endswith('\\') and s[v:i].rstrip() != s[v:i]:
                val += ' '
            if val.startswith('{') and val.endswith('}'):
                try:
                    inner, end = group(val, 0)
                    if end == len(val):
                        val = inner
                except (IndexError, AssertionError):
                    pass
        if key:
            out.append((key, val))
    return out


def lst_word_list(v):
    """morekeywords={a,b} or morekeywords=[2]{a,b}: (class, words)."""
    cls = 1
    m = re.match(r'\s*\[(\d+)\]\s*', v)
    if m:
        cls, v = int(m.group(1)), v[m.end():]
        if v.startswith('{') and v.endswith('}'):
            v = v[1:-1]
    return cls, [w.strip() for w in v.split(',') if w.strip()]


def lst_definitions(pre):
    """\\lstdefinelanguage and \\lstdefinestyle bodies: (languages, styles), and
    the options of the global \\lstset calls."""
    langs, styles, sets = {}, {}, []
    for m in re.finditer(r'\\lstdefine(language|style)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}\s*(?:\[[^\]]*\]\s*\{[^}]*\}\s*)?(?=\{)', pre):
        try:
            body, _ = group(pre, m.end())
        except (IndexError, AssertionError):
            continue
        (langs if m.group(1) == 'language' else styles)[m.group(2).strip().lower()] = lst_options(body)
    for m in re.finditer(r'\\lstset\s*(?=\{)', pre):
        try:
            sets.append(lst_options(group(pre, m.end())[0]))
        except (IndexError, AssertionError):
            continue
    return langs, styles, sets


def lst_effective(opts, langs, styles, depth=0):
    """Options with style= and language= expanded (theirs first, then these)."""
    out = []
    for k, v in opts:
        if k == 'style' and depth < 8 and v.strip().lower() in styles:
            out += lst_effective(styles[v.strip().lower()], langs, styles, depth + 1)
        elif k == 'language' and depth < 8:
            name = re.sub(r'^\[[^\]]*\]', '', v).strip().lower()
            out.append((k, name))
            if name in langs:
                out += lst_effective(langs[name], langs, styles, depth + 1)
        else:
            out.append((k, v))
    return out


def lst_language(eff):
    """Keywords by class, comment and string delimiters, for highlighting."""
    kws, comments, line_comments, strings = {}, [], [], []
    for k, v in eff:
        if k in ('morekeywords', 'keywords', 'morendkeywords', 'ndkeywords', 'emph', 'moreemph'):
            cls, words = lst_word_list(v)
            if k in ('morendkeywords', 'ndkeywords'):
                cls = 2
            if k in ('keywords', 'ndkeywords') and cls in kws:
                kws[cls] = []
            kws.setdefault(cls, [])
            kws[cls] += [w for w in words if w not in kws[cls]]
        elif k in ('morecomment', 'comment'):
            m = re.match(r'\s*\[([a-z]+)\]\s*\{([^{}]*)\}(?:\s*\{([^{}]*)\})?', v)
            if m and m.group(1) == 'l':
                line_comments.append(m.group(2))
            elif m and m.group(3) is not None:
                comments.append([m.group(2), m.group(3), m.group(1) == 'n'])
        elif k in ('morestring', 'string'):
            m = re.match(r'\s*\[[a-z]+\]\s*\{?([^{}])\}?', v)
            if m:
                strings.append(m.group(1))
    # a word listed in a higher class is shown in that class
    for c in sorted(kws):
        for d in kws:
            if d > c:
                kws[c] = [w for w in kws[c] if w not in kws[d]]
    uniq = lambda xs: [x for i, x in enumerate(xs) if x not in xs[:i]]
    return {'keywords': {str(c): w for c, w in kws.items()}, 'comments': uniq(comments),
            'line_comments': uniq(line_comments), 'strings': uniq(strings)}


def lst_value(eff, key, default=None):
    for k, v in reversed(eff):
        if k == key:
            return v
    return default


def listing_macros(pre=None):
    """The paper's macros whose body reads a file with \\lstinputlisting:
    name -> (number of arguments, body)."""
    pre = strip_comments(preamble_text()) if pre is None else pre
    out = {}
    for m in re.finditer(r'\\(?:re|provide)?newcommand\*?\s*(?:\{\\([A-Za-z@]+)\}|\\([A-Za-z@]+))'
                         r'\s*(?:\[(\d)\])?\s*(?=\{)', pre):
        try:
            body, _ = group(pre, m.end())
        except (IndexError, AssertionError):
            continue
        if '\\lstinputlisting' in body:
            out[m.group(1) or m.group(2)] = (int(m.group(3) or 0), body)
    return out


def listing_root():
    """Listings may read files of the project (its git work tree), or of the
    folder above the paper (a paper in note/ beside its .ec files)."""
    return os.path.realpath(ROOT if ROOT and ROOT != PAPER else os.path.dirname(PAPER))


def tex_unescape_title(t):
    t = re.sub(r'\\detokenize\s*\{([^{}]*)\}', r'{\1}', t)
    return bib_plain(t)


def read_listing(opts_text, path_arg, pre=None, facts=None):
    """The code an \\lstinputlisting typesets: {title, file, code} or {error}.
    facts: a list that gets what it read, for features/easycrypt.py: the file
    (path None: not there), its lines, and each part it prints."""
    pre = strip_comments(preamble_text()) if pre is None else pre
    langs, styles, sets = lst_definitions(pre)
    base = []
    for s in sets:
        base += s
    eff = lst_effective(base + lst_options(opts_text or ''), langs, styles)
    name = path_arg.strip()
    path = os.path.realpath(os.path.join(PAPER, name))
    root = listing_root()
    fact = {'name': name, 'path': None, 'lines': [], 'parts': []}
    if facts is not None:
        facts.append(fact)
    if not (path == root or path.startswith(root + os.sep)):
        return {'error': f'{name} is outside the project'}
    if not os.path.isfile(path):
        for d in (lst_value(eff, 'inputpath'),):
            if d and os.path.isfile(os.path.realpath(os.path.join(PAPER, d, name))):
                path = os.path.realpath(os.path.join(PAPER, d, name))
                break
        else:
            return {'error': f'{name} not found'}
    if os.path.getsize(path) > 4_000_000:
        return {'error': f'{name} is too large to show'}
    lines = read_path(path).split('\n')
    fact.update(path=path, lines=lines)
    sel = None
    rng = lst_value(eff, 'linerange')
    if rng:
        sp = lambda k, d='': (lst_value(eff, k, d) or '').replace('\\ ', ' ').replace('\\', '')
        bp, bs, ep, es = sp('rangebeginprefix', sp('rangeprefix')), sp('rangebeginsuffix', sp('rangesuffix')), \
            sp('rangeendprefix', sp('rangeprefix')), sp('rangeendsuffix', sp('rangesuffix'))
        include = (lst_value(eff, 'includerangemarker', 'true') or 'true').strip() != 'false'
        sel = []
        for part in rng.split(','):
            a, _, b = part.strip().partition('-')
            a, b = a.strip(), (b.strip() or a.strip())
            if re.fullmatch(r'\d*', a) and re.fullmatch(r'\d*', b):
                lo = int(a) if a else 1
                hi = int(b) if b else len(lines)
                sel += lines[lo - 1:hi]
                fact['parts'].append({'how': 'lines', 'lo': lo, 'hi': hi, 'given': bool(b)})
                continue
            fact['parts'].append({'how': 'marks', 'a': a, 'begin': bp + a + bs, 'end': ep + b + es})
            start = next((i for i, ln in enumerate(lines) if (bp + a + bs).strip() in ln), None)
            if start is None:
                return {'error': f'no marker {bp + a + bs!r} in {name}', 'file': name}
            end = next((i for i in range(start + 1, len(lines)) if (ep + b + es).strip() in lines[i]), len(lines) - 1)
            sel += lines[start:end + 1] if include else lines[start + 1:end]
    else:
        first = int(lst_value(eff, 'firstline', '1') or 1)
        last = lst_value(eff, 'lastline')
        sel = lines[first - 1:int(last) if last else None]
        if first > 1 or last:
            fact['parts'].append({'how': 'lines', 'lo': first, 'hi': int(last) if last else len(lines), 'given': bool(last)})
    # common indentation off, as gobble would
    code = '\n'.join(sel).rstrip('\n')
    title = lst_value(eff, 'title') or lst_value(eff, 'caption')
    return {'title': tex_unescape_title(title) if title else '', 'file': os.path.relpath(path, PAPER),
            'code': code, 'language': lst_language(eff)}


def expand_listing(src, pre=None, facts=None):
    """Every listing a piece of source typesets, in order: a direct
    \\lstinputlisting or one of the paper's macros around it."""
    pre = strip_comments(preamble_text()) if pre is None else pre
    macros = listing_macros(pre)
    out = []
    names = '|'.join(re.escape(n) for n in sorted(macros, key=len, reverse=True))
    pat = re.compile(r'\\(lstinputlisting' + ('|' + names if names else '') + r')(?![A-Za-z@])')
    for m in pat.finditer(src):
        i = m.end()
        try:
            if m.group(1) == 'lstinputlisting':
                body = src[m.start():]
                opts = ''
                j = len('\\lstinputlisting')
                while j < len(body) and body[j] in ' \t\n':
                    j += 1
                if j < len(body) and body[j] == '[':
                    k = body.index(']', j)
                    opts, j = body[j + 1:k], k + 1
                while body[j] in ' \t\n':
                    j += 1
                arg, _ = group(body, j)
                out.append(read_listing(opts, arg, pre, facts))
                continue
            n, body = macros[m.group(1)]
            args = []
            for _ in range(n):
                while src[i] in ' \t\n':
                    i += 1
                a, i = group(src, i)
                args.append(a)
            for k, a in enumerate(args, 1):
                body = body.replace('#%d' % k, a)
            for r in expand_listing(body, pre, facts):
                out.append(r)
        except (IndexError, AssertionError, ValueError):
            out.append({'error': 'could not read ' + src[m.start():m.start() + 60]})
    return out


def inline_lst_languages():
    """Highlighting for listings written in the paper (lstlisting, a wrapper
    such as ecblock around one): the global \\lstset ('base'), and each
    \\lstdefinelanguage and \\lstdefinestyle on top of it, by lower-case name,
    for a listing that picks one with language= or style=."""
    try:
        langs, styles, sets = lst_definitions(strip_comments(preamble_text()))
    except Exception:
        return {'base': lst_language([]), 'languages': {}, 'styles': {}}
    base = [kv for s in sets for kv in s]
    return {'base': lst_language(lst_effective(base, langs, styles)),
            'languages': {n: lst_language(lst_effective(base + [('language', n)], langs, styles)) for n in langs},
            'styles': {n: lst_language(lst_effective(base + [('style', n)], langs, styles)) for n in styles}}


def all_listings():
    """The listings of every listing command of the paper, by source text."""
    pre = strip_comments(preamble_text())
    macros = listing_macros(pre)
    names = ['lstinputlisting'] + list(macros)
    pat = re.compile(r'\\(?:' + '|'.join(re.escape(n) for n in names) + r')(?![A-Za-z@])')
    out = {}
    for name in paper_files():
        text = read(name)
        body = text.find('\\begin{document}') if name == MAIN else -1
        for m in pat.finditer(text):
            line = text[text.rfind('\n', 0, m.start()) + 1:m.start()]
            if m.start() < body or re.search(r'(?<!\\)%', line):
                continue      # the preamble that defines it, or a comment
            # the command with its arguments, as written
            j, nargs = m.end(), macros.get(text[m.start() + 1:m.end()], (1, ''))[0]
            try:
                if text[m.start() + 1:m.end()] == 'lstinputlisting':
                    while text[j] in ' \t\n':
                        j += 1
                    if text[j] == '[':
                        j = text.index(']', j) + 1
                    while text[j] in ' \t\n':
                        j += 1
                    _, j = group(text, j)
                else:
                    for _ in range(nargs):
                        while text[j] in ' \t\n':
                            j += 1
                        _, j = group(text, j)
            except (IndexError, AssertionError, ValueError):
                continue
            src = text[m.start():j]
            if src not in out:
                out[src] = expand_listing(src, pre)
    return out


BIB_ACCENTS = {"'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304',
               '.': '\u0307', 'H': '\u030b', 'c': '\u0327', 'v': '\u030c', 'u': '\u0306', 'k': '\u0328',
               'r': '\u030a'}
BIB_LETTERS = {'ss': 'ß', 'o': 'ø', 'O': 'Ø', 'ae': 'æ', 'AE': 'Æ', 'oe': 'œ', 'OE': 'Œ', 'aa': 'å', 'AA': 'Å',
               'l': 'ł', 'L': 'Ł', 'i': 'ı', 'j': 'ȷ', 'dh': 'ð', 'th': 'þ', 'textendash': '–', 'textemdash': '—',
               'etalchar': '', 'and': 'and', 'ldots': '…', 'dots': '…'}


def bib_plain(t):
    """A .bbl entry as plain readable text: accents as letters, dashes and
    ties as printed, links as their text, no LaTeX left, one line."""
    t = re.sub(r'(?<!\\)%[^\n]*\n\s*', '', t)
    t = re.sub(r'\\newblock\b', ' ', t)
    t = re.sub(r'\\BIBentry(?:ALT|STD)interwordspacing|\\BIBdecl[A-Za-z]*', '', t)
    t = re.sub(r'\\(?:showDOI|showISBNx|showISSN|showURL|urldef)\s*\{([^{}]*)\}', r'{\1}', t)
    t = re.sub(r'\\bib(?:field|info)\s*\{[^{}]*\}', '', t)
    # \href{url}{text} -> text; \url{u}, \path{u}, \nolinkurl{u} -> u; \doi{x} -> doi:x
    t = re.sub(r'\\href\s*\{[^{}]*\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}', r'{\1}', t)
    t = re.sub(r'\\(?:url|path|nolinkurl|texttt)\s*\{([^{}]*)\}', r'{\1}', t)
    t = re.sub(r'\\doi\s*\{([^{}]*)\}', r'{doi:\1}', t)
    t = re.sub(r'\\etalchar\s*\{([^{}]*)\}', r'{\1}', t)

    def accent(m):
        base = m.group(2) or m.group(3)
        base = {'\\i': 'i', '\\j': 'j'}.get(base, base)
        return unicodedata.normalize('NFC', base + BIB_ACCENTS[m.group(1)])
    # \'e, \'{e}, {\'e}, \'\i, \c{c}, \v s
    t = re.sub(r'\\([\'`^"~=.])\s*(?:\{\s*(\\?[A-Za-z])\s*\}|(\\[ij](?![A-Za-z])|[A-Za-z]))', accent, t)
    t = re.sub(r'\\([Hcvukr])(?:\s*\{\s*(\\?[A-Za-z])\s*\}|\s+(\\[ij](?![A-Za-z])|[A-Za-z]))', accent, t)
    t = re.sub(r'\\([A-Za-z]+)(?![A-Za-z])\s*(?:\{\})?', lambda m: BIB_LETTERS.get(m.group(1), m.group(0)), t)
    t = t.replace('---', '\u2014').replace('--', '\u2013').replace('``', '\u201c').replace("''", '\u201d')
    t = re.sub(r'(?<!\\)~', '\u00a0', t)
    t = re.sub(r'\\([&%$#_{}])', r'\1', t)
    # any other command: keep what it is applied to
    t = re.sub(r'\\[A-Za-z]+\*?\s*', '', t)
    t = re.sub(r'\\\\|\\[ ,;:!/]', ' ', t)
    t = t.replace('{', '').replace('}', '')
    return re.sub(r'[ \t\r\n]+', ' ', t).strip()


def load_bib():
    """Short entries for the reference list, from main.bbl, as plain text."""
    path = os.path.join(PAPER, stem() + '.bbl')
    if not os.path.exists(path):
        return {}
    bbl = open(path, encoding='utf-8', errors='replace').read()
    out = {}
    # \bibitem{key}, natbib's \bibitem[Author et~al.(2023)]%\n{key}, or an
    # alpha label with nested braces: \bibitem[BCK{\etalchar{+}}22]{key}
    label = r'\[(?:[^\[\]{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\]'
    for m in re.finditer(r'\\bibitem\s*(?:' + label + r')?\s*%?\s*\{([^}]*)\}(.*?)(?=\\bibitem|\\end\{thebibliography\})', bbl, re.S):
        out[m.group(1)] = bib_plain(m.group(2))
    # biblatex
    for m in re.finditer(r'\\entry\{([^}]*)\}(.*?)\\endentry', bbl, re.S):
        title = re.search(r'\\field\{title\}\{(.*?)\}\s*$', m.group(2), re.M)
        names = re.findall(r'family=\{([^}]*)\}', m.group(2))
        year = re.search(r'\\field\{year\}\{(\d+)\}', m.group(2))
        out[m.group(1)] = bib_plain((', '.join(names) + '. ' if names else '') + (title.group(1) if title else '') +
                                    ('. ' + year.group(1) if year else ''))
    return out


# ------------------------------------------------------------------ figures

FIG_RE = re.compile(r'\\begin\{((?:wrap|sideways|SC)?(?:figure|table)\*?)\}.*?\\end\{\1\}', re.S)


def float_inside(src):
    '''(kind, width, body) of a figure or table: what stands between its \\begin
    with the arguments and its \\end, and the width the text in it has.'''
    env = FIG_RE.match(src).group(1)
    body = src[src.index('}') + 1:src.rindex('\\end{')]
    kind = 'table' if 'table' in env else 'figure'
    width = r'\textwidth' if env.endswith('*') else r'\pefloatcolumnwidth'
    if env.startswith('wrap'):          # [lines]{side}[overhang]{width}
        m = re.match(r'\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}\s*(?:\[[^\]]*\]\s*)?(?=\{)', body)
        try:
            arg, end = group(body, m.end())
            # (0pt: as wide as what is in it)
            zero = re.fullmatch(r'\s*0*\.?0*\s*(?:[a-z]{2})?\s*', arg)
            return kind, width if zero else arg, body[end:]
        except (AttributeError, IndexError, AssertionError):
            return kind, width, body
    if env.startswith('sideways'):
        width = r'\textheight'
    return kind, width, re.sub(r'^(?:\s*\[[^\]]*\]){1,2}', '', body)


def strip_cmd(t, cmd):
    """Without the command and its argument, and a short form before it
    (\\caption[Short]{...})."""
    out, i = '', 0
    find = re.compile(r'\\' + cmd + r'\s*(?:\[(?:[^\[\]{}]|\{[^{}]*\})*\]\s*)?(?=\{)')
    while True:
        m = find.search(t, i)
        if not m:
            return out + t[i:]
        try:
            _, end = group(t, m.end())
        except (IndexError, AssertionError):
            return out + t[i:]
        out += t[i:m.start()]
        i = end


def own_caption_out(body):
    """A figure without its caption and label, which the page shows under the
    picture.  Those of its parts stay: they are in the picture only."""
    body = re.sub(r'\\captionof\*?\s*\{\w+\}\s*(?=[\[{])', r'\\caption', body)
    parts = []
    for m in re.finditer(r'\\begin\{(subfigure|subtable|subcaptionblock)\}', body):
        end = body.find('\\end{%s}' % m.group(1), m.end())
        if end >= 0:
            parts.append((m.start(), end))
    if not re.search(r'\\caption\s*[\[{]', ''.join(body[a:b] for a, b in zip([0] + [e for _, e in parts], [s for s, _ in parts] + [len(body)]))):
        parts = []          # no caption of its own: the page shows the first part's
    out, pos = '', 0
    for start, end in parts:
        if start >= pos:
            out += strip_cmd(strip_cmd(body[pos:start], 'caption'), 'label') + body[start:end]
            pos = end
    return out + strip_cmd(strip_cmd(body[pos:], 'caption'), 'label')


def figure_sources():
    found = []
    for name in paper_files():
        text = read(name)
        for m in FIG_RE.finditer(text):
            found.append(m.group(0))
    return found


def fig_key(src, labels=None):
    """Cache key: the source plus the numbers of the labels it references."""
    if labels is None:
        labels = load_aux()['labels']
    keys = sorted({k.strip() for g in re.findall(r'\\[a-zA-Z]*ref\*?\{([^}]*)\}', src) for k in g.split(',')})
    nums = ''.join(k + '=' + str(labels.get(k, {}).get('v', '')) + ';' for k in keys)
    cite_keys = sorted({k.strip() for g in re.findall(
        r'\\(?:cite|citep|citet|Cite)\*?(?:\[[^]]*\])*\{([^}]*)\}', src) for k in g.split(',')})
    if cite_keys:
        cites = load_aux()['cites']
        nums += ''.join('cite:' + k + '=' + str(cites.get(k, '')) + ';' for k in cite_keys)
    # Invalidate cached images made with the previous broken reference loader,
    # and those of figures with parts, which had lost the captions of the parts.
    return sha('figures-v5:' + src + nums + ''.join(input_texts(src)))[:16]


def input_texts(src, depth=0):
    """The texts of the files a figure reads: a change there draws it again."""
    for m in INPUT_RE.finditer(strip_comments(src)):
        f = resolve_input(m.group(1))
        if f and depth < 5:
            text = read(f)
            yield text
            yield from input_texts(text, depth + 1)


def aux_label_lines():
    """Copy complete aux definitions; they need not occupy a single line.

    A truncated ``\\newlabel`` copied into figs.tex used to produce
    ``File ended while scanning use of \\@newl@bel``.  Ignore incomplete
    definitions rather than poisoning an otherwise independent figure build.
    """
    aux, definitions = aux_text(), []
    for m in re.finditer(r'\\(?:newlabel|bibcite)\s*(?=\{)', aux):
        try:
            _, end = group(aux, m.end())
            _, end = group(aux, end)
        except (IndexError, AssertionError):
            continue
        definitions.append(aux[m.start():end])
    return definitions


def tex_error(result):
    """Show the TeX error instead of only saying 'LaTeX failed'."""
    lines = ((result.stdout or '') + '\n' + (result.stderr or '')).splitlines()
    errors = [line.strip() for line in lines if line.lstrip().startswith('!') and '==>' not in line]
    if errors:
        return ' '.join(errors[:3])
    said = 'the build failed (exit %s)' % result.returncode
    # no error of TeX's own: the lines that tell of a failure (a font, a file
    # or a folder that could not be opened), or else the last ones printed
    lines = [line.strip() for line in lines if line.strip(' -')]
    told = [line for line in lines if re.search(r'==>|error|cannot|could not|not found|no such file|killed|gave return code', line, re.I)
            and not re.search(r'^Latexmk: (?:Errors|If)|Collected error summary|rerun latexmk|caused the$', line)]
    return said + ''.join(': ' + ' / '.join(line[:200] for line in part[-2:]) for part in [told or lines] if part)


def build_error(result, folder):
    """tex_error; when TeX named no error, the folder of the build and all that
    latexmk printed are kept in the cache (the last five), and the message says where."""
    said = tex_error(result)
    if not said.startswith('the build failed'):
        return said
    root = os.path.join(CACHE, 'failed-builds')
    kept = os.path.join(root, time.strftime('%Y%m%d-%H%M%S-') + str(time.time_ns() % 10**9))
    try:
        os.makedirs(kept)
        with open(os.path.join(kept, 'latexmk.txt'), 'w', encoding='utf-8') as f:
            f.write(f'{result.args}\nexit {result.returncode}\n\n{result.stdout or ""}\n{result.stderr or ""}')
        shutil.copytree(folder, os.path.join(kept, 'folder'), symlinks=True, ignore=lambda d, names: [
            n for n in names if os.path.isfile(os.path.join(d, n)) and os.path.getsize(os.path.join(d, n)) > 20_000_000])
        for old in sorted(os.listdir(root))[:-5]:
            shutil.rmtree(os.path.join(root, old), ignore_errors=True)
    except (OSError, shutil.Error):
        pass          # the message matters more than the copy
    return f'{said} (kept in {kept})' if os.path.isdir(kept) else said


# What a TeX error means, for a reader who has not seen it before.
TEX_HINTS = features.repair.HINTS


def tex_error_place(log, output, sources):
    """The first error of a failed build: {'text', 'tex', 'file', 'line'}, or
    None when neither the LaTeX log nor BibTeX's output has one.  `text` is in
    plain words and `tex` as TeX wrote it; file and line are None when TeX
    does not tell them.  `sources` maps the paper's files to their texts."""
    def known(name):
        name = os.path.normpath(name)
        if os.path.isabs(name):
            name = os.path.relpath(name, PAPER)
        return name if name in sources else name + '.tex' if name + '.tex' in sources else None

    lines, buf = [], ''
    for line in log.split('\n'):            # TeX wraps its log at 79 columns
        buf += line
        if len(line) != 79 or line.endswith('...'):      # (a context line cut short by TeX is whole)
            lines.append(buf); buf = ''
    lines.append(buf)
    stack = []
    for i, line in enumerate(lines):
        direct = re.match(r'(\S+?\.\w+):(\d+): (.*)', line)      # -file-line-error
        if direct or (line.startswith('!') and '==>' not in line):
            tex = direct.group(3) if direct else line[1:].strip()
            after = lines[i + 1:i + 40]
            reading = direct.group(1) if direct else next((f for f in reversed(stack) if f), None)
            name = known(reading) if reading and re.search(r'\.\w+$', reading) else None
            at = next((m for m in (re.match(r'l\.(\d+) ?(.*)', x) for x in after) if m), None)
            number = int(direct.group(2)) if direct else int(at.group(1)) if at else None
            # TeX stops reading right after the command it does not know
            cs = re.search(r'(\\(?:[A-Za-z@]+|.))\s*$', at.group(2)) if at else None
            opened = re.search(r'on input line (\d+) ended by', tex)
            if opened:
                number = int(opened.group(1))
            # a missing brace is noticed far below it: the text TeX was
            # reading, which the log shows, tells where the brace opens
            if re.match(r'(File|Paragraph) ended', tex):
                k = next((k for k in range(i - 1, max(-1, i - 6), -1) if lines[k].startswith('Runaway argument')), None)
                start = re.split(r'\\', lines[k + 1].lstrip('{'))[0].strip()[:60] if k is not None else ''
                if len(start) > 3:
                    find = re.compile(r'\{\s*' + r'\s+'.join(re.escape(w) for w in start.split()))
                    hits = [(n, m) for n, s in sources.items() for m in find.finditer(s)]
                    if len(hits) == 1:
                        name, m = hits[0]
                        number = sources[name].count('\n', 0, m.start()) + 1
            # an error noticed at the blank line that ends a paragraph is in
            # the paragraph
            rows = sources[name].split('\n') if name and number else []
            while number and 1 < number <= len(rows) and not rows[number - 1].strip():
                number -= 1
            text = re.sub(r'^LaTeX Error: ', '', tex)
            for pattern, say in TEX_HINTS:
                m = re.search(pattern, tex)
                if m:
                    text = say(m, cs.group(1) if cs else '')
                    break
            place = {'text': text, 'tex': tex, 'file': name if number else None, 'line': number if name else None}
            made = re.search(r'\.(aux|bbl|out|toc|lof|lot|bcf|nav|snm)$', reading or '')
            if made:                 # LaTeX or BibTeX wrote that file, not the author
                place['made'], place['made_line'] = os.path.basename(reading), int(at.group(1)) if at else None
            fix = features.repair.explain(place, sources, at.group(2) if at else '')
            if fix:
                place['fix'] = fix
            return place
        for m in re.finditer(r'\(((?:\.{0,2}/|/)?[^\s()]+?\.\w+)?|\)', line):
            if m.group(0) == ')':
                if stack:
                    stack.pop()
            else:
                stack.append(m.group(1))
    m = re.search(r"^I couldn't open (?:database|style) file (.+)$", output, re.M)
    if m:
        return {'text': f'BibTeX did not find the file {m.group(1)}', 'tex': m.group(0), 'file': None, 'line': None}
    m = re.search(r'^(.+)---line (\d+) of file (.+)$', output, re.M)
    if m:
        name = os.path.normpath(m.group(3).strip())
        there = os.path.isfile(os.path.join(PAPER, name)) and not os.path.isabs(name) and not name.startswith('..')
        text = re.sub(r"`(.)'", r'\1', m.group(1))
        return {'text': 'BibTeX: ' + text, 'tex': m.group(0), 'file': name if there else None, 'line': int(m.group(2)) if there else None}
    return None


def debug_capture(kind, command, result, files=(), log=None):
    """Opt-in local evidence: PAPER_EDITOR_DEBUG=1, outside tracked sources."""
    if os.environ.get('PAPER_EDITOR_DEBUG', '').lower() in ('', '0', 'false', 'no'):
        return
    root = os.path.join(STATE, 'debug')
    os.makedirs(root, exist_ok=True)
    folder = tempfile.mkdtemp(prefix=time.strftime('%Y%m%d-%H%M%S-') + kind + '-', dir=root)
    for name, content in (('command.txt', repr(command) + '\n'),
                          ('stdout.log', result.stdout or ''),
                          ('stderr.log', result.stderr or '')):
        with open(os.path.join(folder, name), 'w', encoding='utf-8') as out:
            out.write(content)
    for path in files:
        if os.path.isfile(path):
            shutil.copy2(path, os.path.join(folder, os.path.basename(path)))
    if log:
        log('debug: %s logs in %s' % (kind, folder))


def item_errors(tex_log):
    """The first error of each item of a run of many: {item: message}.  Every
    item is announced by \\typeout{PE-ITEM=n}; None stands for the preamble,
    -1 for the end of the document."""
    out, item = {}, None
    for line in tex_log.splitlines():
        m = re.match(r'PE-ITEM=(-?\d+)\s*$', line)
        if m:
            item = int(m.group(1))
        elif line.startswith('! ') and '==>' not in line:
            out.setdefault(item, line[2:].strip())
    return out


def stop_group(p):
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except OSError:
        p.kill()


RUNNING_TEX = set()       # stopped with the server
atexit.register(lambda: [stop_group(p) for p in list(RUNNING_TEX)])

# A server that is killed stops nothing itself: a small shell beside it reads
# from a pipe which runs there are (+ and -), and stops those left when the
# pipe closes, which it does however the server ends.
WATCH_RUNS = ('L=" "; while read -r s p; do case $s in +) L="$L$p ";; -) case "$L" in *" $p "*) L="${L%%" $p "*} ${L#*" $p "}";; esac;; esac; done; '
              'for p in $L; do kill -9 -"$p" 2>/dev/null; done')
_watcher, _watcher_lock = None, threading.Lock()


def tell_watcher(sign, p):
    global _watcher
    if os.name != 'posix':
        return
    with _watcher_lock:
        try:
            if _watcher is None or _watcher.poll() is not None:
                _watcher = subprocess.Popen(['/bin/sh', '-c', WATCH_RUNS], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                            stderr=subprocess.DEVNULL, start_new_session=True, cwd='/')
            _watcher.stdin.write(f'{sign} {p.pid}\n'.encode())
            _watcher.stdin.flush()
        except OSError:
            pass


# TeX with -recorder finds its own folder by going through all the folders above
# it, and stops when anything in one of them is removed at that moment (another
# build in /tmp, a program that saves a file).  Nothing is wrong with the paper.
FOLDER_MOVED = re.compile(r'^\w*tex: [^:\n]+: No such file or directory$', re.M)


def run_tex(cmd, timeout, env, keep=(), cwd=None, quiet=None):
    """Run a build in the paper's folder (or cwd); once more, up to four times,
    when only a file that went away above the folder stopped it."""
    end = time.time() + timeout
    r = run_once(cmd, timeout, env, keep, cwd, quiet)
    for _ in range(4):
        if (r.returncode == 0 or not isinstance(cmd, list) or os.path.basename(cmd[0]) != 'latexmk' or time.time() > end
                or not FOLDER_MOVED.search(r.stderr or '') or re.search(r'^! ', r.stdout or '', re.M)):
            break
        r = run_once([cmd[0], '-g', *cmd[1:]], max(1, end - time.time()), env, keep, cwd, quiet)
    return r


def run_once(cmd, timeout, env, keep=(), cwd=None, quiet=None):
    """One run of a build.  When the time is up everything it
    started is stopped too: latexmk alone would leave a LaTeX that loops running
    for ever, and waiting for its output would never end.  What runs inherits
    the files keep (the lock around a build).  A LaTeX that works and writes
    nothing for quiet seconds is stopped before (features/loops.py)."""
    p = subprocess.Popen(cmd, cwd=cwd or PAPER, env=env, shell=isinstance(cmd, str), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, text=True, errors='replace', start_new_session=True, pass_fds=keep)
    RUNNING_TEX.add(p)
    tell_watcher('+', p)
    end = time.time() + timeout
    watch = features.loops.Watch(p.pid, [cwd or PAPER, *(c[8:] for c in cmd if isinstance(cmd, list) and c.startswith('-outdir='))], quiet)
    try:
        while True:
            try:
                out, err = p.communicate(timeout=max(0.01, min(2, end - time.time())))
                break
            except subprocess.TimeoutExpired:
                if time.time() >= end:
                    raise subprocess.TimeoutExpired(cmd, timeout) from None
                if watch.endless():
                    raise features.loops.Endless(cmd, watch.limit) from None
    except BaseException as e:
        if isinstance(e, features.loops.Endless):      # asked to end, LaTeX says in its log where it was
            try:
                os.killpg(p.pid, signal.SIGINT)
                p.wait(3)
            except (OSError, subprocess.TimeoutExpired):
                pass
        stop_group(p)
        said = p.communicate()[0]
        if isinstance(e, subprocess.TimeoutExpired):
            e.output = said
        raise
    finally:
        RUNNING_TEX.discard(p)
        tell_watcher('-', p)
    return subprocess.CompletedProcess(cmd, p.returncode, out, err)


def typeset_items(kind, items, document, settled, failed, log, deadline=300):
    """Typeset many pieces of the paper (figures, snippets) in one LaTeX run.

    document(items) is the text of the run, with PE-ITEM before each item.  A
    piece LaTeX stops at is taken out and the others are typeset again, so one
    that cannot be drawn alone never takes the rest with it.  settled(items,
    pdf, log) gets what was typeset, failed(item, message) what was not.
    Returns None, or the message of an error outside every item (the preamble):
    then nothing is settled, and the items left over are not reported.
    When the time is up the rest is left for the next time."""
    env = tex_env(PAPER, source_root(), above=os.path.dirname(PAPER))
    end = time.time() + deadline
    again = []        # stopped after another one did: perhaps not to blame
    todo, first = list(items), True
    while todo:
        if time.time() > end:
            log(f'{kind}: {len(todo) + len(again)} left for later')
            return None
        with tempfile.TemporaryDirectory() as tmp:
            tex, pdf = os.path.join(tmp, kind + '.tex'), os.path.join(tmp, kind + '.pdf')
            with open(tex, 'w', encoding='utf-8') as out:
                # (reading a file makes TeX print what it had to say: so the last item it began is known)
                out.write(re.sub(r'\\typeout\{PE-ITEM=-?\d+\}', lambda m: m.group(0) + r'\csname @@input\endcsname petick.tex ', document(todo)))
            with open(os.path.join(tmp, 'petick.tex'), 'w') as out:
                out.write('%\n')
            # run where the main build runs, so paths relative to it (an
            # \lstinputlisting{../x.ec}, which TEXINPUTS cannot find) still resolve
            cmd = [*latexmk(), '-interaction=nonstopmode', '-outdir=' + tmp, tex]
            stopped = False
            defs = features.loops.of_text()[0]
            ends = {k: way for k, way in ((k, features.loops.circle(x if isinstance(x, str) else x[1], defs)) for k, x in enumerate(todo)) if way}
            try:
                r = run_tex(cmd, 180, env, quiet=features.loops.KNOWN if ends else features.loops.PIECE)
                debug_capture(kind, cmd, r, [tex, os.path.join(tmp, kind + '.log'), os.path.join(tmp, kind + '.aux')], log)
            except subprocess.TimeoutExpired as e:
                stopped, printed = True, e.output or ''
                debug_capture(kind + '-stopped', cmd, subprocess.CompletedProcess(cmd, -1, str(e), ''), [tex, os.path.join(tmp, kind + '.log')], log)
            try:
                with open(os.path.join(tmp, kind + '.log'), encoding='utf-8', errors='replace') as f:
                    tex_log = f.read()
            except OSError:
                tex_log = ''
            errors = item_errors(tex_log)
            if stopped and ends:      # these never do
                for k, way in ends.items():
                    failed(todo[k], 'LaTeX did not finish: ' + features.loops.said(way))
                todo = [x for k, x in enumerate(todo) if k not in ends]
                if not todo:
                    todo, again, first = again, [], False
                continue
            if stopped:       # the item it was at never ends
                seen = re.findall(r'^PE-ITEM=(\d+)\b', printed, re.M) or re.findall(r'^PE-ITEM=(\d+)\s*$', tex_log, re.M)
                errors = {int(seen[-1]) if seen else None: 'LaTeX did not finish'}
            if None in errors:
                return errors[None]
            errors.pop(-1, None)
            if not errors:
                if not os.path.exists(pdf):
                    return 'LaTeX did not finish' if stopped else tex_error(r)
                settled(todo, pdf, tex_log)
                todo, again, first = again, [], False
                continue
            for k in sorted(errors):
                if first and k != min(errors):
                    again.append(todo[k])
                else:
                    failed(todo[k], errors[k])
            todo = [x for k, x in enumerate(todo) if k not in errors]
            if not todo:
                todo, again, first = again, [], False
    return None


def preview_package():
    return r'\usepackage[active,tightpage%s]{preview}' % (',xetex' if tex_engine() == 'xe' else '')


def doc_preamble():
    """What stands before \\begin{document}: of the main file as it is, or,
    when a file it \\inputs has the \\begin{document}, of the whole."""
    main = read(MAIN)
    cut = main.find('\\begin{document}')
    if cut >= 0:
        return main[:cut]
    whole = spliced_preamble()
    return whole if re.search(r'\\documentclass', whole) else None


def fig_errors(labels, sources):
    """Why LaTeX could not draw a figure: {source: message}."""
    out = {}
    for src in sources:
        try:
            with open(os.path.join(CACHE, fig_key(src, labels) + '.err'), encoding='utf-8') as f:
                out[src] = f.read()
        except OSError:
            pass
    return out


def build_figures(log):
    """Render figures as in-place boxes: no float placement or blank float pages."""
    os.makedirs(CACHE, exist_ok=True)
    labels = load_aux()['labels']
    todo = [s for s in dict.fromkeys(figure_sources()) if not os.path.exists(os.path.join(CACHE, fig_key(s, labels) + '.png'))]
    if not todo:
        return
    preamble = doc_preamble()
    if preamble is None:
        log('figures: main document has no \\begin{document}')
        return
    def figs_document(todo, tight):
        # Preserve the two-column width before switching to a predictable
        # single-column page; otherwise figure* float placement shifts pages.
        doc = [preamble, r'\newlength{\pefloatcolumnwidth}', r'\makeatletter']
        doc += aux_label_lines()
        # tight: one page per figure, sized to it, with no header, footer,
        # line numbers or draft notice (acmart review, iacrtrans submission,
        # LIPIcs number lines; pdfcrop kept those and a small table became a
        # tall, mostly empty picture)
        if tight:
            doc += [r'\makeatother', preview_package(),
                    r'\setlength\PreviewBorder{2pt}',
                    # a figure wider than the line is not cut: pdfcrop takes the rest off again
                    r'\renewcommand\PreviewBbAdjust{-120pt -\PreviewBorder 120pt \PreviewBorder}', r'\makeatletter']
        # \ps@empty is what \pagestyle{empty} runs; iacrcc redefines
        # \pagestyle to an error, so call it directly
        doc.extend([r'\ps@empty', r'\makeatother', r'\begin{document}',
                    r'\makeatletter\@ifpackageloaded{lineno}{\nolinenumbers}{}\makeatother',
                    *body_definitions(), r'\setlength{\pefloatcolumnwidth}{\columnwidth}', r'\onecolumn',
                    r'\typeout{PE-EM=\the\fontdimen6\font}'])
        for n, src in enumerate(todo):
            doc.append(r'\typeout{PE-ITEM=%d}' % n)
            kind, width, body = float_inside(src)
            # (\include would start a new page)
            body = re.sub(r'\\include\*?(?=\s*\{)', r'\\input', own_caption_out(body))
            box = [r'\noindent\begin{minipage}{%s}\makeatletter\def\@captype{%s}\makeatother' % (width, kind), body, r'\end{minipage}']
            doc.extend(([r'\begin{preview}'] + box + [r'\end{preview}'] if tight else box) + [r'\par\clearpage'])
        doc.append('\\typeout{PE-ITEM=-1}\n\\end{document}')
        return '\n'.join(doc) + '\n'

    rendered = 0

    def settled(items, pdf, tex_log):
        nonlocal rendered
        # the text's em in pt: the page shows the pictures at the size of its text
        em = re.search(r'PE-EM=([\d.]+)pt', tex_log)
        if em and float(em.group(1)) > 0:
            put_em(float(em.group(1)))
        tmp, whole = os.path.dirname(pdf), pdf
        crop = subprocess.run(['pdfcrop', '--margins', '6', pdf, 'crop.pdf'], cwd=tmp,
                              capture_output=True, timeout=300)
        if crop.returncode == 0 and os.path.exists(os.path.join(tmp, 'crop.pdf')):
            pdf = os.path.join(tmp, 'crop.pdf')
        else:
            log('figures: pdfcrop failed, using uncropped pages')
        for n, src in enumerate(items, 1):
            out = os.path.join(CACHE, fig_key(src, labels))
            png = subprocess.run(['pdftoppm', '-r', '200', '-png', '-singlefile', '-f', str(n), '-l', str(n),
                                  pdf, out], capture_output=True, timeout=120)
            if png.returncode != 0 or not os.path.isfile(out + '.png'):
                log('figures: PNG conversion failed for figure %s: %s' %
                    (n, (png.stderr or b'').decode(errors='replace')[-250:]))
                continue
            rendered += 1
            if os.path.exists(out + '.err'):
                os.remove(out + '.err')
            # the figure's text, for reading it in the viewer
            subprocess.run(['pdftotext', '-layout', '-f', str(n), '-l', str(n), whole,
                            out + '.txt'], capture_output=True, timeout=120)

    def failed(src, message):
        with open(os.path.join(CACHE, fig_key(src, labels) + '.err'), 'w', encoding='utf-8') as f:
            f.write(message)

    for tight in (True, False):
        problem = typeset_items('figs', todo, lambda items: figs_document(items, tight), settled, failed, log)
        if not problem:
            break
        if tight:
            log('figures: tight pages failed, trying plain pages: ' + problem)
    if problem:
        log('figures: ' + problem)
        for src in todo:
            failed(src, problem)
    log(f'figures: rendered {rendered}/{len(todo)}')


# ---------------------------------------------------------------- spelling
#
# For the spelling keys of the Chrome app window (the Electron window asks its
# own spell checker): hunspell's pipe mode, with the paper's dictionary,
# .paper-editor/words.txt (one word per line), as the personal dictionary.

def words_path():
    return os.path.join(STATE, 'words.txt')


def paper_words():
    try:
        with open(words_path(), encoding='utf-8') as f:
            return [w.strip() for w in f if w.strip()]
    except OSError:
        return []


def add_paper_word(word):
    words = paper_words()
    if word in words:
        return
    os.makedirs(STATE, exist_ok=True)
    with open(words_path(), 'a', encoding='utf-8') as f:
        f.write(word + '\n')


def spell_check(words, lang):
    """{word: [suggestions]} for the words hunspell finds misspelled."""
    exe = shutil.which('hunspell')
    if not exe:
        raise RuntimeError('hunspell is not installed')
    def run(d):
        cmd = [exe, '-a', '-d', d]
        if os.path.exists(words_path()):
            cmd += ['-p', words_path()]
        return subprocess.run(cmd, input=''.join('^' + w + '\n' for w in words), capture_output=True, text=True,
                              errors='replace', timeout=30)
    r = run((lang or 'en-GB').replace('-', '_'))
    if r.returncode != 0 or not r.stdout.startswith('@'):
        r = run('en_GB')
    if r.returncode != 0 or not r.stdout.startswith('@'):
        raise RuntimeError('hunspell did not run: ' + (r.stderr.strip().splitlines() or ['no dictionary'])[-1])
    # after the banner, the results of each input line end with an empty line
    groups = r.stdout.split('\n', 1)[1].split('\n\n')
    out = {}
    for w, g in zip(words, groups):
        for line in g.strip('\n').split('\n'):
            if line[:1] == '&':
                out[w] = line.split(': ', 1)[1].split(', ') if ': ' in line else []
            elif line[:1] == '#':
                out[w] = []
    return out


# ------------------------------------------------------------- latexindent

LATEXINDENT_SETTINGS = ('localSettings.yaml', 'latexindent.yaml', '.localSettings.yaml', '.latexindent.yaml')


def latexindent(text):
    """The text indented by latexindent, with the paper's own settings when it
    has some (localSettings.yaml and the like, next to the main file) and the
    user's (~/.indentconfig.yaml, which latexindent reads itself).  It reads
    the text on stdin and writes no log or backup into the paper."""
    exe = shutil.which('latexindent')
    if not exe:
        raise RuntimeError('latexindent is not installed (it comes with TeX Live)')
    cmd = [exe, '-g', os.devnull]
    if trust().allowed() and any(os.path.exists(os.path.join(PAPER, n)) for n in LATEXINDENT_SETTINGS):
        cmd.append('-l')
    try:
        r = subprocess.run(cmd, cwd=PAPER, input=text, capture_output=True, text=True, errors='replace', timeout=60)
    except subprocess.TimeoutExpired:
        raise RuntimeError('latexindent took more than a minute')
    if r.returncode != 0 or (not r.stdout.strip() and text.strip()):
        tail = (r.stderr or '').strip().splitlines()[-3:]
        raise RuntimeError('latexindent printed nothing' + (': ' + ' '.join(tail) if tail else ''))
    out = r.stdout
    # latexindent ends the text with a newline; keep the file's own ending
    if not text.endswith('\n') and out.endswith('\n'):
        out = out[:-1]
    return out


# ----------------------------------------------------------------- snippets
#
# A command or picture in running text that the page cannot draw itself
# (\intlongdivision{230}{17}, an inline tikzpicture) is typeset by LaTeX with
# the paper's preamble, one tight page each, and shown as a picture the size
# of the text around it.  The page asks for them (/api/snippets); the cache
# keeps the picture and its size by the source, the preamble and the numbers
# of the labels it references.  An environment the page does not draw (an
# algorithm, a tcolorbox) comes as a block: its source starts with the line
# %pe-block, and it is set in a box as wide as the text, as on the page.

SNIP_PENDING = {}            # key -> source, waiting for the builder
SNIP_LOCK = threading.Lock()


def snip_context():
    """What snippets are typeset with: the preamble (None: there is none), and
    the preamble with the definitions the body makes."""
    preamble = doc_preamble()
    if preamble is None:
        return None, []
    definitions = body_definitions()
    return preamble + '%\n' + '\n'.join(definitions), definitions


def equation_start(src, labels):
    """What makes the formulas of a snippet carry the numbers they have in the
    paper, from the first of their labels.  Without one the number is not known
    here, and none is shown."""
    if not re.search(r'\\begin\s*\{(?:subequations|equation|align|gather|multline|flalign|alignat|eqnarray)\}', src):
        return ''
    for k in re.findall(r'\\label\s*\{([^}]*)\}', src):
        m = re.fullmatch(r'(.*?)(\d+)[a-z]?', str(labels.get(k, {}).get('v', '')))
        if m and re.fullmatch(r'[A-Za-z0-9.\-]*', m.group(1)):
            return '\\setcounter{equation}{%d}\\def\\theequation{%s\\arabic{equation}}%%\n' % (int(m.group(2)) - 1, m.group(1))
    return '' if re.search(r'\\tag\b', src) else '\\makeatletter\\def\\tagform@#1{}\\def\\@eqnnum{}\\makeatother%\n'


def snip_key(src, preamble, labels):
    own = ''.join(f'{k}={labels.get(k, {}).get("v", "")};' for k in re.findall(r'\\label\{([^}]*)\}', src))
    return fig_key('%snippet-v4 ' + sha(preamble or '') + own + '\n' + src, labels)


def body_definitions():
    r"""The macros the paper defines after \begin{document}, for typesetting a
    piece of it alone: the first definition of each the preamble has not.  One
    inside an environment (a \def\n of a drawing) ends with it and one inside
    another macro is not made yet, so neither counts."""
    whole = spliced_preamble(whole=True)
    begin = re.search(r'\\begin\s*\{document\}', whole)
    if not begin:
        return []
    known, out, text = set(macros_in(whole[:begin.start()])), [], whole[begin.end():]
    depth = pos = 0
    token = re.compile(r'\\(begin|end)\s*\{|\\((?:re)?newcommand|providecommand|DeclareRobustCommand|def|gdef)\*?\s*\{?\s*(\\[A-Za-z@]+)\s*\}?\s*(?:\[\d\]\s*)?(?:\[[^\]]*\]\s*)?(?:#\d)*\s*(?=\{)')
    while True:
        m = token.search(text, pos)
        if not m:
            return out
        pos = m.end()
        if m.group(1):
            depth = max(0, depth + (1 if m.group(1) == 'begin' else -1))
            continue
        try:
            _, pos = group(text, m.end())
        except (IndexError, AssertionError):
            continue
        name, src = m.group(3), text[m.start():pos]
        if depth or name in known or m.group(2) == 'renewcommand':
            continue
        known.add(name)
        if m.group(2) in ('def', 'gdef'):       # not over a command of LaTeX (\c, \n of a package)
            src = r'\ifdefined%s\else%s\fi' % (name, src) if not re.search(r'\\(?:if|else|fi)', src) else src
        src = src.replace('\\newcommand', '\\providecommand', 1)
        out.append(r'\makeatletter %s\makeatother' % src if '@' in src else src)


def braces_match(src):
    """Whether the braces of a snippet close (comments and \\{ \\} aside)."""
    depth = 0
    for c in re.findall(r'\\.|%[^\n]*|[{}]', src, re.S):
        depth += {'{': 1, '}': -1}.get(c, 0)
        if depth < 0:
            return False
    return depth == 0


def long_table(src, labels, preamble=''):
    """A longtable as a tabular: it breaks over pages, which no box allows.
    The rows for the later pages are left out, the caption stands above."""
    def one(m):
        body = m.group(3)
        head = re.split(r'\\end(?:firsthead|head)(?![A-Za-z])', body, maxsplit=1)
        rest = re.split(r'\\end(?:firsthead|head|foot|lastfoot)(?![A-Za-z])', body)[-1]
        foot = re.search(r'\\endfoot(?![A-Za-z])(.*?)\\endlastfoot', body, re.S)
        rows = (head[0] + rest + (foot.group(1) if foot else '')) if len(head) > 1 else body
        cap = re.search(r'\\caption(\*?)\s*(?:\[[^\]]*\])?\s*(?=\{)', rows)
        above = ''
        if cap:
            try:
                text, end = group(rows, cap.end())
            except (IndexError, AssertionError):
                return '\\begin{longtable}' + m.group(2) + body + '\\end{longtable}'
            lab = re.search(r'\\label\{([^}]*)\}', rows)
            num = labels.get(lab.group(1), {}).get('v', '') if lab else ''
            above = '\\begin{center}%s%s\\end{center}\n' % ('' if cap.group(1) else 'Table~%s: ' % (num or '?'), text)
            after = re.match(r'\s*(?:\\label\{[^}]*\}\s*)?(?:\\\\\*?(?:\[[^\]]*\])?|\\tabularnewline)?', rows[end:])
            rows = rows[:cap.start()] + rows[end + after.end():]
        rows = re.sub(r'\\label\{[^}]*\}|\\(?:pagebreak|newpage|nopagebreak)(?:\[\d\])?', '', rows)
        return above + '\\begin{tabular}' + m.group(2) + rows + '\\end{tabular}'
    return _long_tables(_wide_tables(src, 'ltablex' in preamble), one)


def _wide_tables(src, all_long):
    """A tabularx that breaks over pages (ltablex makes each one do so), or has
    a \\caption in it, as a longtable whose X columns share the width."""
    out, pos = [], 0
    for m in re.finditer(r'\\begin\{tabularx\}\s*(?=\{)', src):
        end = src.find('\\end{tabularx}', m.end())
        if m.start() < pos or end < 0 or not (all_long or '\\caption' in src[m.end():end]):
            continue
        try:
            width, at = group(src, m.end())
            at += len(re.match(r'\s*(?:\[[^\]]*\]\s*)?', src[at:]).group(0))
            spec, body = group(src, at)
        except (IndexError, AssertionError):
            continue
        depth, cols = 0, []
        for c in spec:
            depth += {'{': 1, '}': -1}.get(c, 0)
            cols.append((c, depth))
        wide = sum(c == 'X' and d == 0 for c, d in cols)
        other = sum(c in 'lcrpmb' and d == 0 for c, d in cols)
        share = max(0.92 - 0.16 * other, 0.2) / max(wide, 1)
        column = 'p{%.3f\\dimexpr %s\\relax}' % (share, width.strip())
        out += [src[pos:m.start()], '\\begin{longtable}{%s}' % ''.join(column if c == 'X' and d == 0 else c for c, d in cols), src[body:end], '\\end{longtable}']
        pos = end + len('\\end{tabularx}')
    return ''.join(out) + src[pos:]


def _long_tables(src, one):
    out, pos = [], 0
    for m in re.finditer(r'\\begin\{longtable\}\s*(?:\[[^\]]*\])?\s*(?=\{)', src):
        end = src.find('\\end{longtable}', m.end())
        if m.start() < pos or end < 0:
            continue
        try:
            _, spec = group(src, m.end())
        except (IndexError, AssertionError):
            continue
        whole = re.match(r'(?s)()(.{%d})(.*)' % (spec - m.end()), src[m.end():end])
        out += [src[pos:m.start()], one(whole)]
        pos = end + len('\\end{longtable}')
    return ''.join(out) + src[pos:]


def in_place(src, preamble, labels):
    """A snippet with its floats (algorithm, a \\newfloat) where they stand:
    LaTeX lets no float into the box a snippet is measured in.  Each carries
    the number it has in the paper."""
    own = re.findall(r'\\(?:newfloat|DeclareFloatingEnvironment|DeclareCaptionType)\s*(?:\[[^\]]*\])?\s*\{([A-Za-z]+)\}', preamble)
    def here(m):
        env = m.group(1)
        end = src.find('\\end{%s}' % env, m.end())
        lab = re.search(r'\\label\{([^}]*)\}', src[m.end():end if end >= 0 else len(src)])
        num = str(labels.get(lab.group(1), {}).get('v', '')) if lab else ''
        counter = 'algocf' if env.startswith('algorithm') and 'algorithm2e' in preamble else env.rstrip('*')
        number = '\\expandafter\\def\\csname the%s\\endcsname{%s}' % (counter, num) if re.fullmatch(r'[\w.]+', num) else ''
        return number + '\\begin{%s}[H]' % env
    return re.sub(r'\\begin\{((?:%s)\*?)\}(?:\s*\[[^\]]*\])?' % '|'.join(['algorithm', 'algorithm2e', *map(re.escape, own)]), here, src)


def snip_meta(key):
    p = os.path.join(CACHE, key + '.json')
    try:
        with open(p, encoding='utf-8') as f:
            meta = json.load(f)
    except (OSError, ValueError):
        return None
    if meta.get('state') == 'ok':
        meta['url'] = '/fig/' + key + '.png'
    return meta


def snip_put(key, meta):
    tmp = os.path.join(CACHE, key + '.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(meta, f)
    os.replace(tmp, os.path.join(CACHE, key + '.json'))


def snippets_lookup(srcs):
    """What is known of each source; unknown ones are queued for the builder."""
    preamble, _ = snip_context()
    labels = load_aux()['labels']
    out, queued = {}, False
    for src in srcs:
        if preamble is None:
            out[src] = {'state': 'error', 'err': 'the main file has no \\begin{document}'}
            continue
        k = snip_key(src, preamble, labels)
        meta = snip_meta(k)
        if meta:
            out[src] = meta
            continue
        with SNIP_LOCK:
            SNIP_PENDING[k] = src
        out[src] = {'state': 'pending'}
        queued = True
    return out, queued


def put_em(em):
    """Keep the em of the paper's text, in pt, for sizing pictures on the page."""
    tmp = os.path.join(CACHE, 'em.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump({'em': em}, f)
    os.replace(tmp, os.path.join(CACHE, 'em.json'))


def text_em():
    try:
        with open(os.path.join(CACHE, 'em.json'), encoding='utf-8') as f:
            return json.load(f).get('em')
    except (OSError, ValueError, TypeError):
        return None


HIDDEN_ERROR = 'an error that the paper hides'


def build_snippets(log):
    """Typeset the waiting snippets; the number settled (drawn, blank or failed)."""
    with SNIP_LOCK:
        todo = list(SNIP_PENDING.items())
        SNIP_PENDING.clear()
    if not todo:
        return 0
    os.makedirs(CACHE, exist_ok=True)
    preamble, _ = snip_context()
    labels = load_aux()['labels']
    # the key again: the preamble or a number may have changed since
    todo = [(snip_key(src, preamble, labels), src) for _, src in todo]
    todo = [(k, src) for k, src in todo if not snip_meta(k)]
    if preamble is None or not todo:
        return 0
    done = 0

    def failed(item, message):
        nonlocal done
        if (upright is None or item[1].startswith('%pe-block')) and re.search(HIDDEN_ERROR + r'|Lonely|missing \\item', message) and item not in listed:
            listed.append(item)
            return
        if upright is not None and re.search(HIDDEN_ERROR + r'|LR mode|outer par mode|Lonely|missing \\item|hrule|prevdepth|horizontal mode|Missing (?:\\endgroup|\} ) ?inserted|\\begin\{lrbox\}', message) and not item[1].startswith('%pe-block'):
            upright.append(item)
            return
        done += 1
        snip_put(item[0], {'state': 'error', 'err': message})

    wider, extra = [], {}  # those with content past their right edge (games in a narrow minipage): once more, with room for it
    upright = []          # those that need lines of their own (a list): once more as a block
    listed = []           # those that are items of a list (a macro with \item): once more in one

    def document(items, block=False):
        doc = [preamble, r'\makeatletter'] + aux_label_lines() + [
            r'\makeatother', preview_package(), r'\setlength\PreviewBorder{0pt}',
            *([r'\usepackage{float}'] if 'DeclareCaptionType' in preamble and '{float}' not in preamble else []),
            r'\makeatletter\ps@empty\makeatother', r'\begin{document}',
            r'\makeatletter\@ifpackageloaded{lineno}{\nolinenumbers}{}\makeatother',
            r'\makeatletter\@twocolumnfalse\makeatother',      # algorithm2e refuses [H] in two columns
            # a paper that hides LaTeX's errors (\let\@latex@error\@gobble) would print their help as its text
            r'\makeatletter\def\@ehc{\errmessage{%s}}\let\@eha\@ehc\let\@ehd\@ehc\makeatother' % HIDDEN_ERROR,
            r'\newsavebox\pesnipbox', r'\typeout{PE-EM=\the\fontdimen6\font}']
        for n, (src_key, src) in enumerate(items):
            start = equation_start(src, labels)
            src = in_place(long_table(src, labels, preamble), preamble, labels)
            if any(src_key == k for k, _ in listed):
                src = '\\begin{itemize}\n' + src + '\n\\end{itemize}'
            if block or src.startswith('%pe-block\n'):
                src = '\\begin{minipage}{\\linewidth}\n' + src + '\n\\end{minipage}'
            # (a \newcommand in it may repeat one of the paper)
            doc.append('\\typeout{PE-ITEM=%d}\n' % n + '\\begin{preview}\\begin{lrbox}{\\pesnipbox}\\makeatletter\\let\\@ifdefinable\\@rc@ifdefinable\\makeatother%\n' + start + src + '%\n\\end{lrbox}' + ('\\wd\\pesnipbox=\\dimexpr\\wd\\pesnipbox+%.1fpt\\relax' % extra[src_key] if extra.get(src_key) else '') + '\\typeout{PE-SIZE=\\the\\ht\\pesnipbox+'
                       '\\the\\dp\\pesnipbox x\\the\\wd\\pesnipbox}\\usebox\\pesnipbox\\end{preview}')
        doc.append('\\typeout{PE-ITEM=-1}\n\\end{document}')
        return '\n'.join(doc) + '\n'

    def settled(items, pdf, tex_log):
        nonlocal done
        em = re.search(r'PE-EM=([\d.]+)pt', tex_log)
        em = float(em.group(1)) if em else 10.0
        put_em(em)
        sizes = {n: tuple(float(x) for x in m) for n, m in enumerate(
            re.findall(r'PE-SIZE=(-?[\d.]+)pt\+(-?[\d.]+)ptx(-?[\d.]+)pt', tex_log), 1)}
        logs = dict(re.findall(r'PE-ITEM=(\d+)(.*?)(?=PE-ITEM=|\Z)', tex_log, re.S))
        for n, (k, src) in enumerate(items, 1):
            h, d, w = sizes.get(n, (0, 0, 0))
            over = max([float(x) for x in re.findall(r'Overfull \\hbox \(([\d.]+)pt too wide', logs.get(str(n - 1), ''))] or [0])
            if k not in extra and 1 < over < 200:
                extra[k] = over + 1
                wider.append((k, src))
                continue
            done += 1
            if w <= 0 or h + d <= 0:
                snip_put(k, {'state': 'blank'})
                continue
            out = os.path.join(CACHE, k)
            png = subprocess.run(['pdftocairo', '-png', '-transp', '-r', '300', '-singlefile', '-f', str(n), '-l', str(n), pdf, out],
                                 capture_output=True, timeout=120)
            if png.returncode != 0 or not os.path.isfile(out + '.png'):
                snip_put(k, {'state': 'error', 'err': 'PNG conversion failed'})
                continue
            snip_put(k, {'state': 'ok', 'w': round(w / em, 3), 'h': round(h / em, 3), 'd': round(d / em, 3)})

    for item in [x for x in todo if not braces_match(x[1])]:
        failed(item, 'its braces { } do not match')
        todo.remove(item)
    problem = typeset_items('snips', todo, document, settled, failed, log, 120)
    blocks = {k for k, _ in upright}
    if upright and not problem:
        again, upright = upright, None
        problem = typeset_items('snips', again, lambda items: document(items, True), settled, failed, log, 60)
        todo = again
    upright = None
    if listed and not problem:
        again = list(listed)
        problem = typeset_items('snips', again, lambda items: document(items, True), settled, failed, log, 60)
        todo = again
        blocks |= {k for k, _ in again}
    for block in (False, True):
        again = [x for x in wider if (x[0] in blocks) == block]
        if again and not problem:
            problem = typeset_items('snips', again, lambda items: document(items, block), settled, failed, log, 60)
            todo = again
    if problem:
        log('snippets: ' + problem)
        for item in todo:
            failed(item, problem)
    log(f'snippets: {done} settled')
    return done


# ------------------------------------------------------------------ builder

def damaged_bbl(path):
    """A .bbl with the end of an older, longer one after its own end: two
    builds wrote it at once, or one was cut off."""
    try:
        with open(path, errors='replace') as f:
            text = f.read()
    except OSError:
        return False
    end = '\\end{thebibliography}'
    return end in text and bool(text.split(end, 1)[1].strip()) and '\\begin{thebibliography}' not in text.split(end, 1)[1]


BUILD_ALONE = lambda builder: contextlib.nullcontext(())   # features/repair.py: one build of a folder at a time
BUILD_DONE = []                                            # fn(builder, sources), after each build


def missing_bibs():
    """The .bib files the paper names and TeX does not find (a shared database
    that was not downloaded with it), when others are there: latexmk would then
    not run BibTeX at all, and every citation would be a ?.  A .bbl that came
    with the paper is left alone."""
    if os.path.isfile(os.path.join(PAPER, stem() + '.bbl')) and not os.path.isfile(os.path.join(PAPER, stem() + '.blg')):
        return []           # (a .blg: one of our own runs)
    names = [n if n.endswith('.bib') else n + '.bib' for n in named_bibs()]
    gone = [n for n in names if not os.path.isfile(os.path.join(PAPER, n))]
    if gone:
        try:
            r = subprocess.run(['kpsewhich', *gone], cwd=PAPER, env=build_env(), capture_output=True, text=True, errors='replace', timeout=30)
            found = r.stdout.split('\n')
            gone = [n for n in gone if not any(f.endswith('/' + os.path.normpath(n).lstrip('./')) for f in found)]
        except (OSError, subprocess.TimeoutExpired):
            pass
    return gone if len(gone) < len(names) else []


def bibs_all_gone():
    """The .bib files the paper names, when TeX finds none of them: LaTeX then
    goes on with the .bbl of an earlier build, and says nothing.  (A .bbl that came with
    the paper, without a run of BibTeX or Biber here, is meant to do without.)"""
    beside = os.path.join(PAPER, stem())
    if os.path.isfile(beside + '.bbl') and not os.path.isfile(beside + '.blg'):
        return []
    names = []
    for n in paper_files():
        for m in re.finditer(r'\\(?:bibliography|addbibresource(?:\[[^\]]*\])?)\s*\{([^}\\#]*)\}', strip_comments(read(n))):
            names += [b.strip() if b.strip().endswith('.bib') else b.strip() + '.bib' for b in m.group(1).split(',') if b.strip()]
    names = [n for n in dict.fromkeys(names) if '://' not in n]
    if not names or any(os.path.isfile(os.path.join(PAPER, n)) for n in names):
        return []
    try:
        r = subprocess.run(['kpsewhich', *names], cwd=PAPER, env=build_env(), capture_output=True, text=True, errors='replace', timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return []
    return [] if r.stdout.strip() else names


def bib_env(missing):
    """The environment of a build with an empty file, in the editor's cache, for
    each missing .bib: BibTeX skips the databases named after one it does not
    find.  (Not for ../x.bib, which TeX looks for in that one place only.)"""
    env = build_env()
    names = [n for n in missing if not os.path.isabs(n) and '..' not in n.split('/')]
    if names:
        folder = os.path.join(CACHE, 'no-bib')
        for n in names:
            os.makedirs(os.path.dirname(os.path.join(folder, n)), exist_ok=True)
            open(os.path.join(folder, n), 'w').close()
        env['BIBINPUTS'] += ':' + folder
    return env


def named_bibs():
    """What the paper's \\bibliography names, as written."""
    out = []
    for name in paper_files():
        for m in re.finditer(r'\\bibliography\s*\{([^}]*)\}', strip_comments(read(name))):
            out += [b.strip() for b in m.group(1).split(',') if b.strip()]
    return out


# saved without a build (the setting "Build the PDF: only when I ask")
OLD_PDF = {'state': 'old', 'message': 'out of date', 'at': 0}


def first_state():
    """What the page is told of the PDF before the first build of a session."""
    if os.path.isfile(os.path.join(PAPER, stem() + '.aux')) or CONFIG.get('build'):
        if features.numbers.older():
            return dict(OLD_PDF)
        return {'state': 'idle', 'message': '', 'at': 0}
    return {'state': 'unbuilt', 'message': 'not built yet', 'at': 0}


class Builder:
    """Runs latexmk after saves (debounced) and figure rendering."""

    def __init__(self):
        self.lock = threading.Lock()
        self.wanted = threading.Event()
        self.state = first_state()
        self.aux = load_aux()
        self.auxver = 1
        self.figver = 1     # counts the figure cuts: they finish after the PDF build
        self.clean = False
        self.need_build = False
        self.output = ''    # what the last build printed, for /log
        threading.Thread(target=self.loop, daemon=True).start()

    def log(self, msg):
        print(time.strftime('%H:%M:%S'), msg, flush=True)

    def request(self, clean=False):
        if clean:
            self.clean = True
        # at once: until the build starts, the state of the last one is over
        self.state = {'state': 'running', 'message': 'clean build queued' if clean else 'build queued', 'at': time.time()}
        self.need_build = True
        self.wanted.set()

    def saved(self, build=None):
        """A file was written: a build, unless the user wants to ask for it (a
        save says so itself)."""
        self.request() if (build if isinstance(build, bool) else not features.numbers.ASK['ask']) else self.hold()

    def hold(self):
        """Saved, and no build wanted: the PDF is older now.  (One that runs
        says so at its end, build_once.)"""
        if not self.need_build and self.state.get('state') not in ('unbuilt', 'ask', 'running'):
            there = os.path.isfile(os.path.join(PAPER, stem() + '.pdf'))        # (a build that fails can leave none)
            self.state = {**(OLD_PDF if there else {'state': 'unbuilt', 'message': 'not built yet'}), 'at': time.time()}
            self.wanted.set()

    def request_snippets(self):
        self.wanted.set()

    # what LaTeX, BibTeX and latexmk write beside the main file; a clean
    # build starts without them (they are kept in the cache, not deleted)
    BUILD_FILES = ('.aux', '.out', '.fdb_latexmk', '.fls', '.toc', '.lof', '.lot', '.bbl', '.blg',
                   '.bcf', '.run.xml', '.nav', '.snm', '.synctex.gz')

    def clean_files(self, suffixes=BUILD_FILES):
        backup = os.path.join(CACHE, 'clean', str(time.time_ns()))
        moved = 0
        for suffix in suffixes:
            path = os.path.join(PAPER, stem() + suffix)   # stem() keeps MAIN's subfolder
            if os.path.isfile(path):
                os.makedirs(backup, exist_ok=True)
                shutil.move(path, os.path.join(backup, os.path.basename(path)))
                moved += 1
        self.log(f'build: clean build, {moved} build file(s) moved to {backup}')

    def build_command(self):
        own = trust().allowed()
        if CONFIG.get('build') and (own or not trust().shipped_config()):
            return CONFIG['build']
        if own and os.path.isfile(os.path.join(PAPER, 'Makefile')):
            return ['make']
        # LaTeX writes beside where it runs: a main file in a subfolder
        # (converted/llncs/x.tex) keeps its .aux and .pdf beside it
        out = ['-outdir=' + os.path.dirname(MAIN)] if os.path.dirname(MAIN) else []
        return [*latexmk(), *(['-bibtex'] if missing_bibs() else []), '-synctex=1', '-interaction=nonstopmode', '-halt-on-error', *out, MAIN]

    def build_once(self):
        if trust().undecided():
            # its Makefile or latexmkrc can run anything: the page asks first
            self.state = {'state': 'ask', 'message': 'waiting for your answer', 'at': time.time()}
            return
        with BUILD_ALONE(self) as keep:
            sources = {}                  # what this build is of
            for n in source_files():
                try:
                    if n.endswith(('.tex', '.bib')):
                        sources[n] = read(n)
                except OSError as e:      # (another file of the folder: the paper builds without it)
                    names = {os.path.normpath(m) for f in paper_files() if f != n and os.path.isfile(os.path.join(PAPER, f)) and os.access(os.path.join(PAPER, f), os.R_OK)
                             for m in re.findall(r'\\(?:input|include|bibliography|addbibresource)\s*\{([^}]*)\}', strip_comments(read(f))) for m in m.replace(' ', '').split(',') if m}
                    if n == MAIN or {n, os.path.splitext(n)[0]} & names:
                        raise
                    self.log(f'build: {n} cannot be read: {e.strerror or e}')
            self.build_now(keep)
        for fn in BUILD_DONE:
            try:
                fn(self, sources)
            except Exception as e:      # the build itself is over
                self.log(f'after the build: {e}')
        if self.state.get('state') == 'ok' and not self.need_build and features.numbers.older():
            self.state = {**OLD_PDF, 'at': time.time()}      # (saved meanwhile, with no build after it)

    def build_now(self, keep=()):
        cmd = self.build_command()
        started = time.time()
        self.state = {'state': 'running', 'message': 'make' if cmd == ['make'] else 'latexmk', 'at': time.time()}
        log_files = [os.path.join(PAPER, stem() + suffix) for suffix in ('.log', '.aux', '.out', '.fdb_latexmk')]
        self.output = ''
        try:
            gone = missing_bibs() if isinstance(cmd, list) and '-bibtex' in cmd else []
            env = {**bib_env(gone), 'PE_BUILD': str(os.getpid())}
            r = run_tex(cmd, 600, env, keep)
            debug_capture('pdf-build', cmd, r, log_files, self.log)
            output = (r.stdout or '') + '\n' + (r.stderr or '')
            # Hyperref's .out is just as vulnerable to partial writes as .aux.
            # Keep the damaged files, and remove latexmk's stale status before
            # retrying.  Do not delete any manuscript .tex/.bib files.
            # \@writefile, \@newl@bel, \@@BOOKMARK, \abx@aux@... : any of them
            # truncated in the .aux/.out ends the run.  A missing brace in the
            # .tex gives the same message; one retry without the .aux is then
            # merely wasted time, and the error is shown as before.
            recoverable = re.search(r'File ended while scanning use of \\[@A-Za-z]', output)
            nontext = any(os.path.isfile(p) and b'\x00' in open(p, 'rb').read()
                          for p in log_files if p.endswith(('.aux', '.out')))
            # make may build other papers of the folder too (an ePrint version)
            stems = [stem()] if cmd != ['make'] else sorted(
                {stem()} | {f[:-4] for f in os.listdir(PAPER) if f.endswith('.aux') and os.path.isfile(os.path.join(PAPER, f[:-4] + '.tex'))})
            stale_bbl = [n for n in stems if damaged_bbl(os.path.join(PAPER, n + '.bbl'))]
            # stopped inside a file that LaTeX or BibTeX wrote: once more without it
            made = (self.error_place(log_files[0], started, output) or {}).get('made') if r.returncode != 0 else None
            if made and made.endswith('.bbl') and made[:-4] in stems and made[:-4] not in stale_bbl:
                stale_bbl.append(made[:-4])
            if (r.returncode != 0 and isinstance(cmd, list) and cmd
                    and os.path.basename(cmd[0]) in ('latexmk', 'make') and (recoverable or nontext or stale_bbl or made)):
                backup_dir = os.path.join(CACHE, 'bad-aux', str(time.time_ns()))
                os.makedirs(backup_dir, exist_ok=True)
                for path in [os.path.join(PAPER, n + suffix) for n in stems
                             for suffix in ('.aux', '.out', '.fdb_latexmk', '.fls') + (('.bbl',) if n in stale_bbl else ())]:
                    if os.path.isfile(path):
                        backup = os.path.join(backup_dir, os.path.basename(path))
                        shutil.copy2(path, backup)
                        os.unlink(path)
                self.log('build: saved damaged aux/out/bbl/build state in %s; rebuilding once' % backup_dir)
                retry = cmd + ['-g'] if cmd != ['make'] else cmd
                r = run_tex(retry, 600, env, keep)
                debug_capture('pdf-retry', retry, r, log_files, self.log)
                output = (r.stdout or '') + '\n' + (r.stderr or '')
            bib = None
            if r.returncode != 0 and 'in previous invocation' in output and isinstance(cmd, list):
                # nothing changed since a failure: latexmk only says so, without
                # the error (and what was missing may be installed by now)
                r = run_tex(cmd + ['-g'], 600, env, keep)
                debug_capture('pdf-again', cmd + ['-g'], r, log_files, self.log)
                output = (r.stdout or '') + '\n' + (r.stderr or '')
            if r.returncode != 0 and isinstance(cmd, list) and cmd and os.path.basename(cmd[0]) == 'latexmk' and not re.search(r'^! |:\d+: ', output, re.M):
                # only BibTeX complains (an entry twice, a missing comma): LaTeX
                # goes on, so that the numbers and the other citations are there
                # (with the .bbl BibTeX wrote all the same: after its failure latexmk
                # runs no LaTeX, not even with -f)
                self.output = output
                bib = self.error_place(log_files[0], started)
                if bib and 'BibTeX' in bib['text']:
                    r = run_tex(cmd + ['-bibtex-', '-g'], 600, env, keep)
                    debug_capture('pdf-bibtex', cmd + ['-bibtex-', '-g'], r, log_files, self.log)
                    self.aux = load_aux()
                    self.auxver += 1
                    r.returncode, r.stdout, r.stderr = 1, output, ''      # still told as an error, with its place
            if r.returncode == 0:
                self.aux = load_aux()
                self.auxver += 1
                self.state = {'state': 'ok', 'message': 'PDF rebuilt', 'at': time.time()}
                if gone:
                    self.state = {'state': 'error', 'message': f'BibTeX did not find the file {gone[0]}', 'built': True, 'at': time.time()}
                away = [] if gone else bibs_all_gone()
                if away:
                    old = os.path.isfile(os.path.join(PAPER, stem() + '.bbl'))
                    self.state = {'state': 'error', 'built': True, 'at': time.time(), 'message':
                                  f'{away[0]} is not in the folder' + (': the citations are those of an earlier build, and [?] for anyone without it' if old else ', so every citation is a [?]')}
            else:
                self.output = (r.stdout or '') + '\n' + (r.stderr or '')
                self.state = {'state': 'error', 'message': tex_error(r), 'at': time.time()}
                place = self.error_place(log_files[0], started)
                if place:
                    self.state.update(message=place['text'], file=place['file'], line=place['line'], tex=place['tex'])
                    self.state.update({k: place[k] for k in ('fix', 'made') if k in place})
                    entry = features.repair.bib_entry(place.get('made_line') or 0) if (place.get('made') or '').endswith('.bbl') else None
                    if entry:      # still there after a fresh .bbl: the entry of the .bib is to be corrected
                        self.state.update(message=f'the bibliography entry {entry[0]}: ' + place['text'], file=entry[1], line=entry[2])
                if bib and 'BibTeX' in bib['text'] and os.path.isfile(os.path.join(PAPER, stem() + '.pdf')):
                    self.state['built'] = True       # the PDF is there, without some of the citations
        except features.loops.Endless as e:
            self.output = e.output or ''
            self.state = {'state': 'error', 'message': str(e), 'at': time.time()}
            at = features.loops.of_paper()
            place = None if at else self.error_place(log_files[0], started, '')
            if place and place['line']:
                self.state.update(file=place['file'], line=place['line'])
            if at:
                self.state.update(file=at[1], line=at[2])
        except subprocess.TimeoutExpired:
            features.repair.stop_strays()
            self.state = {'state': 'error', 'message': 'latexmk timed out after 600 seconds', 'at': time.time()}
        except OSError as e:
            self.state = {'state': 'error', 'message': f'could not run build: {e}', 'at': time.time()}
        except Exception as e:
            self.state = {'state': 'error', 'message': f'build failed: {e}', 'at': time.time()}
        self.log('build: ' + self.state['message'])

    def error_place(self, path, started, output=None):
        """Where the build that just failed stopped (a log older than the
        build is an earlier build's)."""
        try:
            log = ''
            if os.path.isfile(path) and os.path.getmtime(path) >= started - 2:
                log = open(path, encoding='utf-8', errors='replace').read()
            return tex_error_place(log, self.output if output is None else output, {n: read(n) for n in paper_files()})
        except Exception as e:      # the plain message stands
            self.log(f'build: could not find the place of the error: {e}')
            return None

    def figures(self):
        try:
            build_figures(self.log)
        except Exception as e:  # figures are a nicety; never stop the server
            self.log(f'figures: {e}')
        self.figver += 1

    def snippets(self):
        try:
            if build_snippets(self.log):
                self.figver += 1
        except Exception as e:  # a nicety too
            self.log(f'snippets: {e}')
            self.figver += 1

    def loop(self):
        self.figures()
        while True:
            self.wanted.wait()
            # let several saves in a row share one build
            time.sleep(1.5 if self.need_build else 0.3)
            self.wanted.clear()
            if self.need_build:
                self.need_build = False
                try:
                    moved = built_elsewhere()   # latexmk would go on watching the files of the old folder
                except (OSError, ValueError):
                    moved = False
                if self.clean or moved:
                    clean, self.clean = self.clean, False
                    try:
                        self.clean_files(*([] if clean else [('.fdb_latexmk', '.fls')]))
                    except OSError as e:
                        self.log(f'build: clean failed: {e}')
                try:
                    self.build_once()
                except OSError as e:      # a file that cannot be read: said, and the next save builds again
                    self.state = {'state': 'error', 'message': f'could not run build: {os.path.basename(e.filename or "")} {e.strerror or e}', 'at': time.time()}
                    self.log(f'build: {e}')
                    continue
                except Exception as e:    # this build is over, not every one after it
                    self.log(f'build: {type(e).__name__}: {e}')
                    self.state = {'state': 'error', 'message': f'The build stopped: {e}', 'at': time.time()}
                self.figures()
            self.snippets()


BUILDER = None


@one_reading
def doc_payload():
    files = {}
    for name in paper_files():
        text = read(name)
        files[name] = {'text': text, 'hash': sha(text)}
    figs = {}
    labels = load_aux()['labels']
    for src in figure_sources():
        k = fig_key(src, labels)
        if os.path.exists(os.path.join(CACHE, k + '.png')):
            figs[src] = '/fig/' + k + '.png'
    figerr = fig_errors(labels, [src for src in figure_sources() if src not in figs])
    for name, f in files.items():
        SESSION_START.setdefault(name, f['text'])
        base_put(f['text'])
    pages = synctex_pages()
    return {'title': printed_title(), 'front': printed_authors(), 'skipped_refs': skipped_refs(), 'flags': switches(), 'pages': pages, 'pdftext': [] if pages else pdf_page_texts(), 'docclass': docclass(), 'classfile': class_file(),
            'main': MAIN, 'paper': paper_id(), 'referee': features.referee.here(), 'path': os.path.join(PAPER, MAIN), 'root': source_root(), 'mains': find_mains(PAPER), 'documents': documents(PAPER, True), 'resolve': input_map(), 'missing': missing_inputs(), 'files': files, 'aux': BUILDER.aux, 'auxver': BUILDER.auxver,
            **load_macros(), 'styles': own_styles(), 'theorems': load_theorems(), 'cref': cref_config(), 'listings': all_listings(), 'listing_macros': sorted(listing_macros()), 'lst_languages': inline_lst_languages(), 'disk_files': source_files(), 'colors': paper_colors(), 'graphicx': uses_graphicx(), 'config': CONFIG,
            'bib': load_bib(), 'figs': figs, 'figerr': figerr, 'em': text_em(), 'pdfpages': features.pages.count(), 'build': BUILDER.state, 'numbers': features.numbers.payload(),
            'online_voices': features.listening.allowed()}


# ------------------------------------------------------------------ box warnings
#
# Overfull and underfull boxes from the last build's .log, with the source
# file and lines TeX reports, so the page can mark the blocks concerned.

BOX_RE = re.compile(r'^(Overfull|Underfull) \\([hv]box) \((.*?)\) (in paragraph|in alignment|detected|has occurred)'
                    r'(?: at lines? (\d+)(?:--(\d+))?)?')
FILE_RE = re.compile(r'\(((?:\.{0,2}/|/)?[^\s()]+?\.(?:tex|ltx))(?=[\s()]|$)')


def parse_box_warnings(text, root=None):
    """[{kind, box, amount, file, from, to}] from LaTeX log text. The file is
    found from the log's ( ... ) nesting; lines wrapped at 79 columns are joined."""
    lines, buf = [], ''
    for line in text.split('\n'):
        buf += line
        if len(line) != 79:
            lines.append(buf); buf = ''
    if buf:
        lines.append(buf)
    stack, out, skip = [], [], False
    for line in lines:
        if skip:                      # the box contents shown after a warning
            if not line.strip():
                skip = False
            continue
        m = BOX_RE.match(line)
        if m:
            f = next((x for x in reversed(stack) if x), None)
            if f:
                f = os.path.normpath(f[2:] if f.startswith('./') else f)
                if root and os.path.isabs(f):
                    f = os.path.relpath(f, root)
            a = int(m.group(5)) if m.group(5) else None
            out.append({'kind': m.group(1).lower(), 'box': m.group(2), 'amount': m.group(3),
                        'file': f, 'from': a, 'to': int(m.group(6)) if m.group(6) else a})
            skip = True
            continue
        i = 0
        while i < len(line):
            c = line[i]
            if c == '(':
                fm = FILE_RE.match(line, i)
                if fm:
                    stack.append(fm.group(1)); i = fm.end(); continue
                stack.append(None)
            elif c == ')' and stack:
                stack.pop()
            i += 1
    return out


_boxes = {'stamp': None, 'list': []}


def box_warnings():
    """The last build's box warnings, re-read only when the .log changes."""
    path = os.path.join(PAPER, stem() + '.log')
    try:
        st = os.stat(path)
    except OSError:
        return []
    stamp = (st.st_mtime_ns, st.st_size)
    if _boxes['stamp'] != stamp:
        try:
            text = open(path, encoding='utf-8', errors='replace').read()
            _boxes['list'] = parse_box_warnings(text, PAPER)[:300]
            beside = os.path.dirname(MAIN)      # a conversion runs LaTeX beside its main file, and names the files from there
            for b in _boxes['list']:
                if beside and b['file'] and not os.path.isfile(os.path.join(PAPER, b['file'])) and os.path.isfile(os.path.join(PAPER, beside, b['file'])):
                    b['file'] = os.path.normpath(os.path.join(beside, b['file']))
        except OSError:
            _boxes['list'] = []
        _boxes['stamp'] = stamp
    return _boxes['list']


CODE_FILES = ('server.py', 'convert.py', 'contentcheck.py')


def code_version():
    """The editor's own code as it is on disk now: a page that sees this
    change reloads itself (where it was), so a new version needs no restart
    by hand."""
    stamps = []
    for name in CODE_FILES:
        try:
            stamps.append(os.path.getmtime(os.path.join(HERE, name)))
        except OSError:
            pass
    for f in sorted(os.listdir(STATIC)):
        if f.endswith(('.js', '.css', '.html', '.svg')):
            try:
                stamps.append(os.path.getmtime(os.path.join(STATIC, f)))
            except OSError:
                pass
    probe = os.environ.get('PE_CODE_PROBE')      # tests: a file of their own stands for the code
    if probe and os.path.exists(probe):
        stamps.append(os.path.getmtime(probe))
    return sha(repr(stamps))[:12]


def paper_id():
    """Which paper is open: the folder its names start from, and its main file."""
    return f'{PAPER}\n{MAIN}'


def state_payload():
    away = unread()
    if away:
        return {'paper': paper_id(), 'hashes': {n: sha(read(n)) for n in paper_files() if n not in away}, 'unread': away, 'missing': missing_inputs(), 'auxver': BUILDER.auxver, 'figver': BUILDER.figver,
                'pdfpages': features.pages.count(), 'build': BUILDER.state, 'code': code_version()}
    return {'paper': paper_id(), 'unread': {}, 'missing': missing_inputs(), 'hashes': {n: sha(read(n)) for n in paper_files()}, 'readings': other_readings(paper_files()), 'auxver': BUILDER.auxver, 'figver': BUILDER.figver,
            'pdfpages': features.pages.count(), 'build': BUILDER.state, 'boxes': box_warnings(), 'code': code_version()}


_readings = {}


def other_readings(names):
    """{file: the hashes of its bytes read in another encoding}, for the files that
    are not UTF-8: a page that has it so was not overtaken by another program."""
    out = {}
    for n in names:
        p = os.path.join(PAPER, n)
        try:
            st = os.stat(p)
            key = (st.st_size, st.st_mtime_ns)
            if _readings.get(p, (None,))[0] != key:
                found = []
                features.textfiles.reading(p, lambda t: found.append(sha(t)))
                _readings[p] = (key, sorted(set(found)))
        except OSError:
            continue
        if _readings[p][1]:
            out[n] = _readings[p][1]
    return out


def moved_to(name, digest):
    """The file of the folder that has the text a missing one had: it was renamed."""
    used, ext = set(paper_files()), os.path.splitext(name)[1]
    for n in source_files():
        if n == name or n in used or not n.endswith(ext):
            continue
        try:
            if sha(read(n)) == digest:
                return n
        except OSError:
            pass
    return None


def watch_own_code(port):
    """When server.py (or convert.py) changes and still compiles, start the
    new version in this process's place: same paper, same port, no new
    window; the page reconnects by itself.  Never during a build."""
    def stamps():
        out = {}
        for name in CODE_FILES:
            try:
                out[name] = os.path.getmtime(os.path.join(HERE, name))
            except OSError:
                pass
        return out
    seen = stamps()
    while True:
        time.sleep(1)
        now = stamps()
        if now == seen:
            continue
        time.sleep(0.5)        # an editor may write in several steps
        now = stamps()
        bad = None
        for name in CODE_FILES:
            r = subprocess.run([sys.executable, '-m', 'py_compile', os.path.join(HERE, name)], capture_output=True, text=True)
            if r.returncode != 0:
                bad = (r.stderr or r.stdout).strip().splitlines()[-1:] or ['does not compile']
        if bad:
            print(f'new code does not compile, still running the old one: {bad[0]}', flush=True)
            seen = now
            continue
        while BUILDER and (BUILDER.state.get('state') == 'running' or BUILDER.wanted.is_set()):
            time.sleep(0.5)
        print('the editor\'s code changed: restarting it on the same port', flush=True)
        argv = [a for a in sys.argv[1:]]
        # the same port, and the paper open now (it may have been opened since)
        for flag in ('--port',):
            while flag in argv:
                i = argv.index(flag)
                del argv[i:i + 2]
        argv = [a for a in argv if not a.startswith('--port=')]
        os.environ['PE_REEXEC'] = '1'
        if PAPER is not None:
            os.environ['PE_PAPER'] = os.path.join(PAPER, MAIN)
            os.environ['PE_CWD'] = PAPER
            os.environ['PE_STATE'] = STATE
        sys.stdout.flush()
        os.execv(sys.executable, [sys.executable, os.path.abspath(sys.argv[0])] + argv + ['--port', str(port)])


# ------------------------------------------------------------------ bibliography
#
# An index of the .bib files of the paper (key, title, authors,
# year), cached per file in the cache folder while the file is unchanged, and an
# online lookup (Crossref, arXiv) that appends a new entry to references.bib
# with a key in the cryptobib style (VENUE:AutAut24).

_bib = {'entries': None, 'stamp': None}


def bib_files():
    """The .bib files named by \\bibliography or \\addbibresource."""
    out = []
    for name in paper_files():
        t = strip_comments(read(name))
        for m in re.finditer(r'\\bibliography\s*\{([^}]*)\}', t):
            out += [b.strip() + ('' if b.strip().endswith('.bib') else '.bib') for b in m.group(1).split(',')]
        for m in re.finditer(r'\\addbibresource(?:\[[^\]]*\])?\s*\{([^}]*)\}', t):
            out.append(m.group(1).strip())
    return [b for b in dict.fromkeys(out) if os.path.isfile(os.path.join(PAPER, b))]


def source_files():
    """The .tex and .bib files of the project folder, for the source view:
    hidden folders, the editor's state and build caches are left out."""
    out = []
    skip = {'node_modules', '__pycache__', 'auto', '_minted'}
    state = os.path.realpath(STATE) if STATE else None
    for root, dirs, files in os.walk(PAPER):
        dirs[:] = sorted(d for d in dirs if not d.startswith('.') and d not in skip
                         and os.path.realpath(os.path.join(root, d)) != state)
        for f in sorted(files):
            if f.endswith(('.tex', '.bib')) and not f.startswith('.'):
                out.append(os.path.relpath(os.path.join(root, f), PAPER))
                if len(out) >= 400:
                    return out
    return out


def bib_target():
    """The .bib file that receives new entries."""
    if CONFIG.get('bib_add_to'):
        return CONFIG['bib_add_to']
    files = bib_files()
    if not files:
        return 'references.bib'
    return min(files, key=lambda b: os.path.getsize(os.path.join(PAPER, b)))
_bib_lock = threading.Lock()
_bib_add_lock = threading.Lock()   # check+write of one /api/bibadd must be atomic


BIB_BRACE = re.compile(r'[{})]')
BIB_HEAD = re.compile(r'@\s*(\w+)\s*([{(])')
BIB_KEY = re.compile(r'\s*([^\s,{}]+)\s*(,|(?=[})]))')
BIB_NEXT = re.compile(r'^[ \t]*@\s*\w+\s*[{(]\s*[^\s,{}=]+\s*,', re.M)
BIB_FIELD = re.compile(r'[\s,]*([^\s,={}"#()]+)\s*=\s*')
BIB_JOIN = re.compile(r'\s*#\s*')
BIB_SIMPLE = re.compile(r'\{([^{}]*)\}|"([^"{}]*)"|([^\s,{}"#]+)')


def bib_group_end(text, i, close):
    """Where the group that begins at i ends: the place of its closing brace (or
    of the ")" of @article(...)), or -1.  Braces count in quotes too, as in BibTeX."""
    depth = 0
    for d in BIB_BRACE.finditer(text, i + 1):
        c = d.group()
        if depth == 0 and c == close:
            return d.start()
        if c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
            if depth < 0:
                return -1
    return -1


def bib_scan(text):
    """(type, key, start, body from, body to) of every entry, wherever it stands
    in its line, and (type, '', ...) of every @string.  @comment and @preamble
    are passed over whole.  An entry that is never closed ends where the next begins."""
    i = 0
    while True:
        m = BIB_HEAD.search(text, i)
        if not m:
            return
        # a line that is commented out (biber passes over it)
        off = '%' in text[max(i, text.rfind('\n', 0, m.start()) + 1):m.start()]
        i = m.end()
        if off:
            continue
        typ, close = m.group(1).lower(), '}' if m.group(2) == '{' else ')'
        k = None
        if typ not in ('string', 'preamble', 'comment'):
            k = BIB_KEY.match(text, i)
            if not k:
                continue
            i = k.end()
        # nearly every entry ends at the first line that begins with a brace
        end = text.find('\n}', i) + 1 if close == '}' else 0
        if not end or text.find('@', i, end) >= 0 or text.count('{', i, end) != text.count('}', i, end):
            end = bib_group_end(text, m.end() - 1, close)
        if end < 0:
            if typ in ('preamble', 'comment'):
                continue
            n = BIB_NEXT.search(text, i)
            end = n.start() if n else len(text)
        if typ == 'string' or k:
            yield typ, k.group(1) if k else '', m.start(), i, end
        i = max(i, end)


def bib_fields(body, strings=None, want=None):
    """{name: value} of the fields of an entry: strings are put in, # joins."""
    out, i, n = {}, 0, len(body)
    while True:
        f = BIB_FIELD.match(body, i)
        if not f:
            # something that is no field: on to the next comma
            j = body.find(',', i + 1)
            if j < 0:
                return out
            i = j
            continue
        name, i, val = f.group(1).lower(), f.end(), []
        while i < n:
            v = BIB_SIMPLE.match(body, i)
            if v:
                word = v.group(3)
                val.append(v.group(v.lastindex) if word is None else (strings or {}).get(word.lower(), word))
                i = v.end()
            elif body[i] == '{':
                j = bib_group_end(body, i, '}')
                j = n if j < 0 else j
                val.append(body[i + 1:j])
                i = j + 1
            elif body[i] == '"':
                depth, j = 0, i + 1
                while j < n and not (body[j] == '"' and depth <= 0):
                    depth += (body[j] == '{') - (body[j] == '}')
                    j += 1
                val.append(body[i + 1:j])
                i = j + 1
            else:
                break
            more = BIB_JOIN.match(body, i)
            if not more:
                break
            i = more.end()
        if (want is None or name in want) and name not in out:
            out[name] = ''.join(val)


def parse_bib(text, source):
    """[key, title, authors, year, type, source] for every entry."""
    out, strings = [], {}
    for typ, key, _, at, end in bib_scan(text):
        body = text[at:end]
        if typ == 'string':
            strings.update(bib_fields(body, strings))
            continue
        fields = {k: re.sub(r'\s+', ' ', v.replace('{', '').replace('}', '')).strip()
                  for k, v in bib_fields(body, strings, ('title', 'author', 'year')).items()}
        authors = fields.get('author', '')
        last = ', '.join(a.strip().split(',')[0].split()[-1] if ',' not in a else a.split(',')[0].strip()
                         for a in re.split(r'\s+and\s+', authors) if a.strip())
        out.append([key, fields.get('title', ''), last, fields.get('year', ''), typ, source])
    return out


BIB_INDEX_VERSION = 2     # another number when parse_bib gives something else
BIB_BIG = 1 << 20     # a .bib file of more bytes is indexed in a process of its own


def index_bib_file(path, source):
    return parse_bib(features.textfiles.read(path, universal=True), source)


def bib_file_entries(name):
    """The entries of one .bib file, kept in the cache while that file is
    unchanged: a new reference in references.bib does not index cryptobib
    again.  cryptobib takes seconds, and in a thread of this process it would
    hold up every request meanwhile (the first page load above all)."""
    path = os.path.join(PAPER, name)
    try:
        st = os.stat(path)
    except OSError:
        return []
    stamp = [BIB_INDEX_VERSION, name, st.st_mtime_ns, st.st_size]
    cache = os.path.join(CACHE, 'bibindex-' + sha(name)[:16] + '.json')
    try:
        with open(cache, encoding='utf-8') as f:
            c = json.load(f)
        if c['stamp'] == stamp:
            return c['entries']
    except (OSError, ValueError, KeyError, TypeError):
        pass
    t = time.time()
    entries = None
    if st.st_size > BIB_BIG:
        code = ('import sys, json; sys.path.insert(0, sys.argv[1]); import server; '
                'sys.stdout.write(json.dumps(server.index_bib_file(sys.argv[2], sys.argv[3])))')
        try:
            r = subprocess.run([sys.executable, '-c', code, HERE, path, name], capture_output=True, timeout=300)
            if r.returncode == 0:
                entries = json.loads(r.stdout)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            pass
    if entries is None:
        entries = index_bib_file(path, name)
    try:
        os.makedirs(CACHE, exist_ok=True)
        with open(cache + '.tmp', 'w', encoding='utf-8') as f:
            f.write(json.dumps({'stamp': stamp, 'entries': entries}))
        os.replace(cache + '.tmp', cache)
        old = os.path.join(CACHE, 'bibindex.json')     # one index of all the files, as kept before
        if os.path.exists(old):
            os.unlink(old)
    except OSError:
        pass
    print(f'bib index: {len(entries)} entries of {name} in {time.time() - t:.1f}s', flush=True)
    return entries


def bib_entries():
    paths = [os.path.join(PAPER, f) for f in bib_files()]
    stamp = [os.path.getmtime(p) for p in paths if os.path.exists(p)]
    with _bib_lock:
        if _bib['entries'] is not None and _bib['stamp'] == stamp:
            return _bib['entries']
        entries = []
        for f in bib_files():
            entries += bib_file_entries(f)
        _bib.update(entries=entries, stamp=stamp)
        return entries


def bib_search(q, limit=40, entries=None):
    words = [w for w in re.split(r'\s+', q.lower().strip()) if w]
    if not words:
        return []
    cited = set(load_aux()['cites'])
    # once per search: bib_target() reads every file of the paper, and a short
    # query matches tens of thousands of cryptobib entries
    target = bib_target()
    hits = []
    for key, title, authors, year, typ, src in bib_entries() if entries is None else entries:
        hay = f'{key} {title} {authors} {year}'.lower()
        if all(w in hay for w in words):
            k = key.lower()
            score = (key in cited) * 4 + (src == target) * 2 + k.startswith(words[0]) * 3
            score += sum(w in k for w in words)
            hits.append((score, year, key, title, authors, src))
    hits.sort(key=lambda h: (-h[0], -(int(h[1]) if str(h[1]).isdigit() else 0)))
    return [{'key': k, 'title': t, 'authors': a, 'year': y, 'source': s, 'local': s == target, 'cited': k in cited}
            for _, y, k, t, a, s in hits[:limit]]


# Online lookup: Crossref (anything with a DOI) and arXiv.  DBLP's API sits
# behind a browser challenge and cannot be scripted.
VENUES = [('crypto', 'C'), ('eurocrypt', 'EC'), ('asiacrypt', 'AC'), ('theory of cryptography', 'TCC'),
          ('public key cryptography', 'PKC'), ('pkc', 'PKC'), ('ches', 'CHES'), ('cryptographic hardware', 'CHES'),
          ('fast software encryption', 'FSE'), ('computer security foundations', 'CSF'),
          ('computer and communications security', 'CCS'), ('security and privacy', 'SP'),
          ('usenix security', 'USENIX'), ('principles of programming languages', 'POPL'),
          ('computer aided verification', 'CAV'), ('interactive theorem proving', 'ITP'),
          ('theory of computing', 'STOC'), ('foundations of computer science', 'FOCS'),
          ('discrete algorithms', 'SODA'), ('automata, languages', 'ICALP'), ('journal of cryptology', 'JC'),
          ('siam journal on computing', 'SICOMP'), ('journal of the acm', 'JACM'),
          ('transactions on programming languages', 'TOPLAS'), ('esorics', 'ESORICS'),
          ('applied cryptography and network security', 'ACNS'), ('network and distributed system', 'NDSS')]


def venue_code(container):
    c = (container or '').lower()
    for pat, code in VENUES:
        if pat in c:
            return code
    words = [w for w in re.findall(r'[A-Za-z]+', container or '') if w[0].isupper() and w.lower() not in ('of', 'on', 'the', 'and', 'in')]
    return ''.join(w[0] for w in words)[:6].upper() or 'MISC'


def house_key(venue, authors, year):
    """A key in the cryptobib style: one author EC:Shamir84, two or three C:BelRog93, more C:ABCDE24."""
    last = [re.sub(r'[^A-Za-z]', '', a.split()[-1]) or 'X' for a in authors if a.strip()] or ['Anon']
    if len(last) == 1:
        names = last[0]
    elif len(last) <= 3:
        names = ''.join(n[:3] for n in last)
    else:
        names = ''.join(n[0] for n in last[:6]) + ('+' if len(last) > 6 else '')
    key = f'{venue}:{names}{str(year)[-2:]}'
    existing = {e[0] for e in bib_entries()}
    base, n = key, 0
    while key in existing:  # cryptobib appends a, b, ... to a clash
        key = base + 'abcdefghij'[n]
        n += 1
    return key


STOP = {'to', 'the', 'of', 'a', 'an', 'and', 'on', 'in', 'for', 'with', 'then', 'from', 'by', 'is', 'or',
        'do', 'at', 'as', 'be', 'are', 'its', 'via', 'how'}


def norm_title(t):
    return re.sub(r'[^a-z0-9]', '', (t or '').lower())


def online_search(q):
    out = []
    url = 'https://api.crossref.org/works?' + urllib.parse.urlencode(
        {'query.bibliographic': q, 'rows': 12, 'select': 'DOI,title,author,issued,container-title,type'})
    req = urllib.request.Request(url, headers={'User-Agent': 'paper-editor'})
    for it in json.load(urllib.request.urlopen(req, timeout=20))['message']['items']:
        authors = [f"{a.get('given', '')} {a.get('family', '')}".strip() for a in it.get('author', [])]
        year = str((it.get('issued', {}).get('date-parts') or [[None]])[0][0] or '')
        containers = it.get('container-title') or ['']
        # proceedings list their series too; the venue is the specific title
        specific = [c for c in containers if 'lecture notes' not in c.lower()] or containers
        venue = specific[-1]
        out.append({'source': 'crossref', 'id': it['DOI'], 'title': (it.get('title') or [''])[0],
                    'authors': ', '.join(authors), 'year': year, 'venue': venue,
                    'key': house_key(venue_code(' '.join(specific)), authors, year)})
    try:
        url = 'https://export.arxiv.org/api/query?' + urllib.parse.urlencode(
            {'search_query': ' AND '.join('all:' + w for w in re.findall(r'[A-Za-z0-9]+', q)
                                          if w.lower() not in STOP and len(w) > 1), 'max_results': 5})
        atom = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'paper-editor'}),
                                      timeout=20).read().decode()
        for e in re.findall(r'<entry>(.*?)</entry>', atom, re.S):
            aid = re.search(r'<id>https?://arxiv.org/abs/([^<v]+)', e).group(1)
            title = re.sub(r'\s+', ' ', re.search(r'<title>(.*?)</title>', e, re.S).group(1)).strip()
            authors = re.findall(r'<name>(.*?)</name>', e)
            year = re.search(r'<published>(\d{4})', e).group(1)
            out.append({'source': 'arxiv', 'id': aid, 'title': title, 'authors': ', '.join(authors),
                        'year': year, 'venue': 'arXiv', 'key': house_key('ARXIV', authors, year)})
    except Exception as e:
        print('arxiv:', e, flush=True)
    # mark the ones already in references.bib or cryptobib
    titles = {}
    for e in bib_entries():
        titles.setdefault(norm_title(e[1]), e[0])
    for h in out:
        h['have'] = titles.get(norm_title(h['title']))
    return out


def format_bib(bib, key):
    """One field per line, the house key, no URL noise."""
    m = re.match(r'\s*@(\w+)\s*\{[^,]*,(.*)\}\s*$', bib, re.S)
    if not m:
        raise ValueError('unexpected BibTeX')
    typ, body = m.group(1).lower(), m.group(2)
    fields, i = [], 0
    for f in re.finditer(r'(\w+)\s*=\s*', body):
        if f.start() < i:
            continue
        k = f.end()
        if body[k] == '{':
            depth = 0
            while True:
                depth += {'{': 1, '}': -1}.get(body[k], 0)
                k += 1
                if depth == 0:
                    break
        else:
            k = re.match(r'[^,]*', body[k:]).end() + k
        name, val = f.group(1).lower(), body[f.end():k].strip().replace('\u2013', '--').replace('\u2014', '---')
        if len(val) >= 2 and (val[0], val[-1]) in (('{', '}'), ('"', '"')) and re.search(r'[&<>"]', val[1:-1]):
            # doi.org serves &amp; &lt; &#x27; …; escape inside the delimiters only
            inner = html.unescape(val[1:-1])
            inner = re.sub(r'(?<!\\)&', r'\\&', inner)
            inner = re.sub(r'(?<!\\)<', r'\\textless{}', inner)
            inner = re.sub(r'(?<!\\)>', r'\\textgreater{}', inner)
            if val[0] == '"':   # a bare " would end the value
                inner = re.sub(r'(?<!\\)"', r'\\textquotedbl{}', inner)
            val = val[0] + inner + val[-1]
        i = k
        if name not in ('url', 'timestamp', 'biburl', 'bibsource', 'issn', 'isbn', 'month'):
            fields.append(f'  {name} = {val},')
    return f'@{typ}{{{key},\n' + '\n'.join(fields) + '\n}'


def online_add(source, ident, key):
    """Fetch the BibTeX of a DOI or arXiv id and append it to references.bib."""
    if not re.fullmatch(r'[A-Za-z0-9:_+.-]+', key or ''):
        raise ValueError('bad key')
    with _bib_add_lock:   # the exists-check and the write are one step
        if any(e[0] == key for e in bib_entries()):
            raise ValueError(f'{key} already exists')
        if source == 'crossref':
            req = urllib.request.Request('https://doi.org/' + urllib.parse.quote(ident),
                                         headers={'Accept': 'application/x-bibtex', 'User-Agent': 'paper-editor'})
        elif source == 'arxiv':
            req = urllib.request.Request('https://arxiv.org/bibtex/' + urllib.parse.quote(ident),
                                         headers={'User-Agent': 'paper-editor'})
        else:
            raise ValueError('unknown source')
        bib = format_bib(urllib.request.urlopen(req, timeout=20).read().decode(), key)
        path = os.path.join(PAPER, bib_target())
        text = features.textfiles.read(path) if os.path.exists(path) else ''
        nl = '\r\n' if '\r\n' in text else '\n'
        bib = bib.replace('\n', nl)
        features.textfiles.write(path, text.rstrip('\n') + '\n\n' + bib + '\n')
        _bib.update(entries=None, stamp=None)   # the index is stale now
    return bib


# ------------------------------------------------------------------ speech
#
# Server-side voices, all optional:
#   azure  Azure AI Speech (Microsoft's neural voices, official API): set
#          AZURE_SPEECH_KEY and AZURE_SPEECH_REGION.  Free tier: 500k
#          characters a month.
#   edge   the Edge "Read Aloud" voices through the edge-tts package
#          (unofficial endpoint; may stop working): pip install edge-tts
#   google Google Cloud Text-to-Speech (Chirp 3 HD voices): set
#          GOOGLE_TTS_API_KEY.
#   kokoro, piper  local neural voices, offline: get_voices.py.
# The text of the paper is sent to Microsoft by azure and edge.  Audio is
# cached in .cache/tts by engine, voice and text.

class TTSError(Exception):
    pass


# PE_LOCAL_VOICES=1: no voice that sends text away is listed or used (the tests)
LOCAL_VOICES_ONLY = bool(os.environ.get('PE_LOCAL_VOICES'))


def have_edge():
    if LOCAL_VOICES_ONLY:
        return False
    try:
        import edge_tts  # noqa: F401
        return True
    except ImportError:
        return False


def google_key():
    return None if LOCAL_VOICES_ONLY else os.environ.get('GOOGLE_TTS_API_KEY')


def azure_conf():
    if LOCAL_VOICES_ONLY:
        return None
    key, region = os.environ.get('AZURE_SPEECH_KEY'), os.environ.get('AZURE_SPEECH_REGION')
    return (key, region) if key and region else None


VOICES = None


def server_voices():
    """English voices of every configured engine, best first."""
    global VOICES
    if VOICES is not None:
        return VOICES
    out = []
    conf = azure_conf()
    if conf:
        try:
            req = urllib.request.Request(
                f'https://{conf[1]}.tts.speech.microsoft.com/cognitiveservices/voices/list',
                headers={'Ocp-Apim-Subscription-Key': conf[0]})
            for v in json.load(urllib.request.urlopen(req, timeout=20)):
                if v.get('Locale', '').startswith('en-'):
                    out.append({'engine': 'azure', 'voice': v['ShortName'],
                                'label': f"Azure: {v.get('DisplayName', v['ShortName'])} ({v['Locale']})"})
        except Exception as e:
            print('azure voices:', e, flush=True)
    if have_edge():
        try:
            import asyncio
            import edge_tts
            for v in asyncio.run(edge_tts.list_voices()):
                if v['Locale'].startswith('en-'):
                    out.append({'engine': 'edge', 'voice': v['ShortName'],
                                'label': f"Edge: {v['ShortName'].split('-')[-1].replace('Neural', '')} ({v['Locale']})"})
        except Exception as e:
            print('edge voices:', e, flush=True)
    gkey = google_key()
    if gkey:
        try:
            req = urllib.request.Request(f'https://texttospeech.googleapis.com/v1/voices?languageCode=en&key={gkey}')
            for v in json.load(urllib.request.urlopen(req, timeout=20)).get('voices', []):
                if 'Chirp3-HD' in v['name'] or 'Studio' in v['name'] or 'Neural2' in v['name']:
                    out.append({'engine': 'google', 'voice': v['name'], 'label': 'Google: ' + v['name']})
        except Exception as e:
            print('google voices:', e, flush=True)
    for name, label in local_voices():
        out.append({'engine': name.split(':')[0], 'voice': name.split(':', 1)[1], 'label': label})
    # natural-sounding multilingual and US/GB voices first
    out.sort(key=lambda v: (v['engine'] != 'azure' and v['engine'] != 'edge',
                            'Multilingual' not in v['voice'], not v['voice'].startswith(('en-US', 'en-GB')), v['label']))
    VOICES = out
    return out


def speak(engine, voice, text):
    key = hashlib.sha1(f'{engine}\0{voice}\0{text}'.encode()).hexdigest()
    cache = os.path.join(CACHE, 'tts', key)
    ctype = 'audio/wav' if engine in ('piper', 'kokoro') else 'audio/mpeg'
    if os.path.exists(cache):
        return open(cache, 'rb').read(), ctype
    if LOCAL_VOICES_ONLY and engine in ('azure', 'edge', 'google'):
        raise TTSError('online voices are off')
    if engine == 'azure':
        conf = azure_conf()
        if not conf:
            raise TTSError('set AZURE_SPEECH_KEY and AZURE_SPEECH_REGION')
        lang = '-'.join(voice.split('-')[:2])
        ssml = (f"<speak version='1.0' xml:lang='{lang}'><voice name='{voice}'>"
                f"{html_escape(text)}</voice></speak>").encode()
        req = urllib.request.Request(
            f'https://{conf[1]}.tts.speech.microsoft.com/cognitiveservices/v1', data=ssml, method='POST',
            headers={'Ocp-Apim-Subscription-Key': conf[0], 'Content-Type': 'application/ssml+xml',
                     'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3',
                     'User-Agent': 'paper-editor'})
        try:
            audio = urllib.request.urlopen(req, timeout=30).read()
        except Exception as e:
            raise TTSError(f'azure: {e}')
    elif engine == 'edge':
        if not have_edge():
            raise TTSError('pip install edge-tts')
        import asyncio
        import edge_tts

        async def run():
            buf = b''
            async for chunk in edge_tts.Communicate(text, voice).stream():
                if chunk['type'] == 'audio':
                    buf += chunk['data']
            return buf
        try:
            # the network stream can stall without erroring: a phrase that
            # never arrives must not hang the reader on that sentence
            audio = asyncio.run(asyncio.wait_for(run(), timeout=30))
        except Exception as e:
            raise TTSError(f'edge: {e}')
    elif engine == 'google':
        gkey = google_key()
        if not gkey:
            raise TTSError('set GOOGLE_TTS_API_KEY')
        lang = '-'.join(voice.split('-')[:2])
        body = json.dumps({'input': {'text': text}, 'voice': {'languageCode': lang, 'name': voice},
                           'audioConfig': {'audioEncoding': 'MP3'}}).encode()
        req = urllib.request.Request(f'https://texttospeech.googleapis.com/v1/text:synthesize?key={gkey}',
                                     data=body, headers={'Content-Type': 'application/json'}, method='POST')
        try:
            import base64
            audio = base64.b64decode(json.load(urllib.request.urlopen(req, timeout=30))['audioContent'])
        except Exception as e:
            raise TTSError(f'google: {e}')
    elif engine in ('piper', 'kokoro'):
        audio = local_speak(engine, voice, text)
    else:
        raise TTSError('unknown engine')
    if not audio:
        raise TTSError(f'{engine}: no audio returned')
    os.makedirs(os.path.dirname(cache), exist_ok=True)
    with open(cache, 'wb') as f:
        f.write(audio)
    return audio, ctype


# Local neural voices, run in-process: Piper voices are .onnx files in
# .cache/voices/piper, Kokoro is .cache/voices/kokoro/{kokoro-v1.0.onnx,
# voices-v1.0.bin}.  `python3 tools/paper-editor/get_voices.py` downloads them.
VOICE_DIR = os.path.join(HERE, '.cache', 'voices')
KOKORO_VOICES = {'af_heart': 'Heart (US, f)', 'af_bella': 'Bella (US, f)', 'am_michael': 'Michael (US, m)',
                 'am_fenrir': 'Fenrir (US, m)', 'bf_emma': 'Emma (GB, f)', 'bm_george': 'George (GB, m)',
                 'bm_fable': 'Fable (GB, m)'}
_local = {}


def local_voices():
    out = []
    kdir = os.path.join(VOICE_DIR, 'kokoro')
    if os.path.exists(os.path.join(kdir, 'kokoro-v1.0.onnx')):
        try:
            import kokoro_onnx  # noqa: F401
            out += [(f'kokoro:{v}', f'Kokoro: {label}') for v, label in KOKORO_VOICES.items()]
        except ImportError:
            pass
    pdir = os.path.join(VOICE_DIR, 'piper')
    if os.path.isdir(pdir):
        try:
            import piper  # noqa: F401
            for f in sorted(os.listdir(pdir)):
                if f.endswith('.onnx'):
                    out.append((f'piper:{f[:-5]}', f'Piper: {f[:-5]}'))
        except ImportError:
            pass
    return out


def local_speak(engine, voice, text):
    import io
    import wave
    if engine == 'kokoro':
        from kokoro_onnx import Kokoro
        import soundfile
        if 'kokoro' not in _local:
            kdir = os.path.join(VOICE_DIR, 'kokoro')
            _local['kokoro'] = Kokoro(os.path.join(kdir, 'kokoro-v1.0.onnx'), os.path.join(kdir, 'voices-v1.0.bin'))
        lang = 'en-gb' if voice.startswith('b') else 'en-us'
        samples, rate = _local['kokoro'].create(text, voice=voice, speed=1.0, lang=lang)
        buf = io.BytesIO()
        soundfile.write(buf, samples, rate, format='WAV')
        return buf.getvalue()
    from piper import PiperVoice
    key = 'piper:' + voice
    if key not in _local:
        _local[key] = PiperVoice.load(os.path.join(VOICE_DIR, 'piper', voice + '.onnx'))
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        _local[key].synthesize_wav(text, w)
    return buf.getvalue()


def baseline(name, ref):
    """The text of a file at the last git commit (ref 'head'), at any commit
    (its hash), or when the editor opened ('session').  None when there is no
    such version (a new file, or not in git)."""
    if ref == 'session':
        return SESSION_START.get(name)
    rev = 'HEAD' if ref in ('head', '', None) else ref
    if not re.fullmatch(r'[0-9a-f]{7,40}|HEAD', rev):
        return None
    try:
        prefix = subprocess.run(['git', 'rev-parse', '--show-prefix'], cwd=PAPER, capture_output=True,
                                text=True, timeout=10)
        if prefix.returncode != 0:
            return SESSION_START.get(name)
        r = subprocess.run(['git', 'show', rev + ':' + prefix.stdout.strip() + name], cwd=PAPER,
                           capture_output=True, text=True, errors='replace', timeout=20)
        return r.stdout if r.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


def baselines(names, ref):
    """The texts of several files at one version, as baseline() gives them,
    read with one git process for all of them."""
    if ref == 'session':
        return {n: SESSION_START.get(n) for n in names}
    rev = 'HEAD' if ref in ('head', '', None) else ref
    if not re.fullmatch(r'[0-9a-f]{7,40}|HEAD', rev):
        return {n: None for n in names}
    try:
        prefix = subprocess.run(['git', 'rev-parse', '--show-prefix'], cwd=PAPER, capture_output=True,
                                text=True, timeout=10)
        if prefix.returncode != 0:
            return {n: SESSION_START.get(n) for n in names}
        pre = prefix.stdout.strip()
        query = ''.join(f'{rev}:{pre}{n}\n' for n in names).encode()
        r = subprocess.run(['git', 'cat-file', '--batch'], cwd=PAPER, input=query, capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return {n: None for n in names}
    out, i, texts = r.stdout, 0, {}
    for n in names:
        # each answer is "<oid> <type> <size>\n<content>\n", or "<query> missing\n"
        j = out.find(b'\n', i)
        if j < 0:
            texts[n] = None
            continue
        head = out[i:j].split()
        if len(head) == 3 and head[1] == b'blob' and head[2].isdigit():
            size = int(head[2])
            texts[n] = features.textfiles.decode(out[j + 1:j + 1 + size])
            i = j + 1 + size + 1
        else:
            texts[n] = None
            i = j + 1
    return texts


def git_commits(limit=200):
    """The commits that touched the paper's folder, newest first: hash,
    short hash, time, subject, author."""
    try:
        r = subprocess.run(['git', 'log', '-n', str(limit), '--format=%H%x1f%h%x1f%ct%x1f%s%x1f%an', '--', '.'],
                           cwd=PAPER, capture_output=True, text=True, errors='replace', timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        return []
    if r.returncode != 0:
        return []
    out = []
    for line in r.stdout.splitlines():
        parts = line.split('\x1f')
        if len(parts) == 5:
            out.append({'hash': parts[0], 'short': parts[1], 't': int(parts[2]), 'subject': parts[3], 'author': parts[4]})
    return out


_pages = {'stamp': None, 'map': {}}


_pdftext = {'stamp': None, 'pages': []}


def pdf_page_texts():
    """The text of every page of the built PDF (pdftotext), letters only and
    lower case, for placing blocks on pages when there is no SyncTeX (a
    Makefile build without -synctex)."""
    pdf = os.path.join(PAPER, stem() + '.pdf')
    if not os.path.isfile(pdf):
        return []
    stamp = os.path.getmtime(pdf)
    if _pdftext['stamp'] == stamp:
        return _pdftext['pages']
    # kept on disk too: reading the PDF's text is most of the time of the
    # first page load of a paper built without SyncTeX
    disk = os.path.join(CACHE, 'pdftext.json') if CACHE else None
    try:
        with open(disk, encoding='utf-8') as f:
            c = json.load(f)
        if c.get('stamp') == stamp and isinstance(c.get('pages'), list):
            _pdftext.update(stamp=stamp, pages=c['pages'])
            return c['pages']
    except (OSError, ValueError, TypeError):
        pass
    try:
        r = subprocess.run(['pdftotext', '-enc', 'UTF-8', pdf, '-'], capture_output=True, timeout=60)
        text = r.stdout.decode('utf-8', 'replace')
    except (OSError, subprocess.TimeoutExpired):
        return []
    import unicodedata
    pages = []
    for page in text.split('\f'):
        page = unicodedata.normalize('NFKC', page)
        page = re.sub(r'-\n', '', page)          # words hyphenated at the end of a line
        pages.append(re.sub(r'[^a-z]', '', page.lower()))
    while pages and not pages[-1]:
        pages.pop()
    _pdftext.update(stamp=stamp, pages=pages)
    if disk:
        try:
            os.makedirs(CACHE, exist_ok=True)
            with open(disk + '.tmp', 'w', encoding='utf-8') as f:
                json.dump({'stamp': stamp, 'pages': pages}, f)
            os.replace(disk + '.tmp', disk)
        except OSError:
            pass
    return pages


def moved_here(main):
    """A function that gives the path of a file as a build wrote it (SyncTeX, .fls).
    main: the path the build has for the main file.  When the folder of the
    paper was copied, moved or renamed since that build, a path in the old
    folder is the same file in this one."""
    here = os.path.normpath(os.path.join(PAPER, os.path.dirname(MAIN)))
    was, root = os.path.dirname(os.path.normpath(os.path.join(PAPER, main))) if main else here, source_root()
    if os.path.realpath(was) == os.path.realpath(here) or (os.path.realpath(was) + os.sep).startswith(os.path.realpath(root) + os.sep):
        return lambda path: path
    old = os.path.normpath(os.path.join(was, os.path.relpath(root, here)))
    return lambda path: root + path[len(old):] if (path + os.sep).startswith(old + os.sep) else path


def synctex_name(name, here):
    """(the name from the folder of the paper, moved_here) for the name of an
    Input: line of SyncTeX; the first of them is the main file."""
    full = os.path.normpath(os.path.join(PAPER, name))
    here = here or moved_here(full if os.path.basename(full) == os.path.basename(MAIN) else '')
    return os.path.relpath(here(full), PAPER), here


def built_elsewhere():
    """Was this folder copied, moved or renamed after its last build?"""
    try:
        with open(os.path.join(PAPER, stem() + '.fls'), encoding='utf-8', errors='replace') as f:
            was = next((l[4:].rstrip('\n') for l in f if l.startswith('PWD ')), '')
    except OSError:
        return False
    root = os.path.realpath(source_root()) + os.sep
    return bool(was) and not (os.path.realpath(was) + os.sep).startswith(root) and not root.startswith(os.path.realpath(was) + os.sep)


def synctex_pages():
    """From <main>.synctex.gz: for every source file, the first PDF page of
    each line that produced output, as {file: [[line, page], ...]}."""
    import gzip
    path = os.path.join(PAPER, stem() + '.synctex.gz')
    if not os.path.exists(path):
        return {}
    stamp = os.path.getmtime(path)
    if _pages['stamp'] == stamp:
        return _pages['map']
    inputs, best, here = {}, {}, None
    page = 0
    try:
        with gzip.open(path, 'rt', encoding='utf-8', errors='replace') as f:
            for line in f:
                c = line[:1]
                if c == '{':
                    page = int(line[1:].strip() or 0)
                elif line.startswith('Input:'):
                    tag, _, name = line[6:].rstrip('\n').partition(':')
                    inputs[tag], here = synctex_name(name, here)
                elif page and c in 'xhvkg$([':
                    m = re.match(r'.(\d+),(\d+)', line)
                    if m:
                        key = (m.group(1), int(m.group(2)))
                        if key not in best:
                            best[key] = page
    except (OSError, EOFError, ValueError):
        return {}
    out = {}
    for (tag, ln), pg in best.items():
        name = inputs.get(tag)
        if name:
            out.setdefault(name, []).append([ln, pg])
    for v in out.values():
        v.sort()
    _pages.update(stamp=stamp, map=out)
    return out


KEYS_FILE = os.path.join(os.environ.get('XDG_CONFIG_HOME', os.path.expanduser('~/.config')), 'paper-editor', 'keys.json')


def load_keys():
    """Your key bindings (action -> list of keys), shared by every paper."""
    try:
        return json.load(open(KEYS_FILE))
    except (OSError, ValueError):
        return {}


def extracted_metadata():
    """What the front matter says; the names of an anonymous version are those of the branch beside it."""
    text = original_main()
    return convert.extract_named(text, convert.restore(read(MAIN)) or spliced_preamble(whole=True))


def metadata():
    """Metadata: what the front matter says, overridden by your edits
    (saved in .paper-editor/metadata.json)."""
    extracted = extracted_metadata()
    saved = {}
    path = os.path.join(STATE, 'metadata.json')
    if os.path.exists(path):
        try:
            saved = json.load(open(path))
        except ValueError:
            saved = {}
    merged = {**extracted, **{k: v for k, v in saved.items() if k != 'source_class'}}
    return {'metadata': merged, 'extracted': extracted, 'saved': bool(saved),
            'targets': {k: v[0] for k, v in convert.TARGETS.items()}, 'required': convert.REQUIRED,
            'missing': {t: convert.missing(merged, t) for t in convert.TARGETS}}


# Every save of the metadata first keeps the version it replaces, so a wrong
# click (Restore detected fields, a deleted author) is never final.
MD_HISTORY_KEEP = 50
MD_HISTORY_NAME = re.compile(r'^\d{8}-\d{6}(?:-\d+)?\.json$')


def metadata_history_dir():
    return os.path.join(STATE, 'metadata-history')


def backup_metadata(new=None):
    """Keep the current effective metadata before a save replaces it with
    something different (no backup for a save that changes nothing, no repeats)."""
    current = metadata()['metadata']
    strip = lambda m: {k: v for k, v in (m or {}).items() if k != 'source_class'}
    if new is not None and strip(new) == strip(current):
        return
    d = metadata_history_dir()
    os.makedirs(d, exist_ok=True)
    names = sorted(n for n in os.listdir(d) if MD_HISTORY_NAME.match(n))
    if names:
        try:
            if json.load(open(os.path.join(d, names[-1])))['metadata'] == current:
                return
        except (ValueError, KeyError, OSError):
            pass
    stamp = time.strftime('%Y%m%d-%H%M%S')
    k = 0     # same width, so names sort in the order they were made
    while os.path.exists(os.path.join(d, name := f'{stamp}-{k:03d}.json')):
        k += 1
    with open(os.path.join(d, name), 'w') as f:
        json.dump({'at': time.time(), 'metadata': current}, f, indent=2, ensure_ascii=False)
    for old in names[:max(0, len(names) + 1 - MD_HISTORY_KEEP)]:
        os.remove(os.path.join(d, old))


def metadata_history():
    d = metadata_history_dir()
    out = []
    if os.path.isdir(d):
        for n in sorted((n for n in os.listdir(d) if MD_HISTORY_NAME.match(n)), reverse=True):
            try:
                v = json.load(open(os.path.join(d, n)))
                md = v['metadata']
                out.append({'name': n, 'at': v.get('at'), 'title': md.get('title', ''),
                            'authors': len(md.get('authors') or []),
                            'affiliations': len(md.get('affiliations') or [])})
            except (ValueError, KeyError, OSError):
                continue
    return out


def original_main():
    """The main file's text; for a converted file, the original it came from
    (its front matter is where metadata lives: a converted one is lossy)."""
    text = read(MAIN)
    restored = convert.restore(text)
    if restored:
        return restored
    # front matter and the class may sit in \\input files, and in branches of
    # an \\if: what LaTeX would read (comments are gone)
    whole = spliced_preamble(whole=True)
    cut = re.search(r'\\begin\s*\{document\}', whole)
    return convert.active_tex(whole[:cut.start()]) + whole[cut.start():] if cut else convert.active_tex(whole)


def printed_front():
    """original_main(), with the \\if branches between \\begin{document} and
    \\maketitle settled too: many papers set \\title and \\author there."""
    own = convert.split_origin(read(MAIN))[0]
    # (the original has the names that a converted anonymous version hides)
    text = own if re.match(r'% Converted by paper-editor from [^\n]*\(anonymous\)', own) else convert.restore(read(MAIN)) or spliced_preamble(whole=True)
    end = re.search(r'\\maketitle(?![A-Za-z])', text)
    return convert.active_tex(text[:end.start()]) + text[end.start():] if end else original_main()


def printed_title():
    """The LaTeX of the title the document prints, '' if none is found."""
    try:
        text = printed_front()
        m = re.search(r'\\title\s*(\[[^\]]*\])?\s*\{', text)
        return group(text, m.end() - 1)[0] if m else ''
    except (IndexError, AssertionError, OSError, ValueError):
        return ''


def printed_authors():
    """The authors and affiliations of the version of the paper that LaTeX
    reads (its anonymous one, if that is the one built), for the page's top."""
    try:
        text = printed_front()
        md = convert.extract(text)
        authors, affs = md['authors'], md['affiliations']
        if not authors:            # an anonymous placeholder: shown as it prints
            m = re.search(r'\\author\s*(\[[^\]]*\])?\s*\{', text)
            name = convert.clean(group(text, m.end() - 1)[0]) if m else ''
            authors = [{'name': name, 'email': '', 'affiliations': []}] if name else []
        return {'authors': [{k: a.get(k) for k in ('name', 'email', 'affiliations')} for a in authors],
                'affiliations': [', '.join(x for x in (a.get('department'), a['name'], a.get('city'), a.get('country')) if x) for a in affs]}
    except (IndexError, AssertionError, OSError, ValueError, KeyError):
        return {'authors': [], 'affiliations': []}


def switches():
    """The \\newif switches whose value the preamble decides: {name: bool}.  One
    set again in the body has no single value and is left out."""
    try:
        pre, whole = spliced_preamble(), spliced_preamble(whole=True)
        names = set(re.findall(r'\\newif\s*\{?\s*\\if([A-Za-z@]+)', convert.active_tex(pre)))
        out = {}
        for n in sorted(names):
            if re.search(r'\\' + n + r'(?:true|false)(?![A-Za-z@])', whole[len(pre):]):
                continue
            out[n] = '\x01' in convert.active_tex(pre + '\n\\if' + n + ' \x01\\fi')
        return out
    except (IndexError, AssertionError, OSError, ValueError):
        return {}


def skipped_refs():
    """Keys referred to only in branches (\\iffull ... \\fi) that this version
    of the paper skips: they print nothing, so no build gives them a number."""
    try:
        whole = spliced_preamble(whole=True)
        cmd = re.compile(r'\\(?:[cC]ref|[cC]refrange|ref|eqref|autoref|pageref|nameref|[A-Za-z]*cite[A-Za-z]*)\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}')
        keys = lambda t: {k.strip() for m in cmd.finditer(t) for k in m.group(1).split(',')}
        return sorted(keys(whole) - keys(convert.active_tex(whole)))
    except (IndexError, AssertionError, OSError, ValueError):
        return []


def title_override():
    """The title corrected in the Paper dialog, if the metadata holds one."""
    try:
        with open(os.path.join(STATE, 'metadata.json')) as f:
            return json.load(f).get('title')
    except (OSError, ValueError, AttributeError):
        return None


def drop_title_override():
    """The title was changed in the LaTeX: the metadata follows it again (the
    version with the correction stays in the metadata history)."""
    path = os.path.join(STATE, 'metadata.json')
    try:
        backup_metadata()
        with open(path) as f:
            saved = json.load(f)
        saved.pop('title', None)
        with open(path, 'w') as f:
            json.dump(saved, f, indent=2, ensure_ascii=False)
    except (OSError, ValueError) as e:
        BUILDER.log(f'metadata: {e}')


def theorems_used():
    names = set(load_theorems()) | set(convert.PREDEFINED_THEOREMS['llncs'])
    used = set()
    for f in paper_files():
        used |= {e for e in re.findall(r'\\begin\{([A-Za-z]+)\}', strip_comments(read(f))) if e in names}
    return sorted(used - {'proof'})


def class_installed(target, *folders):
    """Whether TeX finds the class (or style) of a target: in these folders, in
    classes/ or in its own trees."""
    name = convert.CLASS_FILES[target]
    if any(os.path.isfile(os.path.join(d, name)) for d in (*folders, CLASSES) if d):
        return True
    if not shutil.which('kpsewhich'):
        return False
    return bool(subprocess.run(['kpsewhich', name], capture_output=True, text=True, errors='replace').stdout.strip())


CLASS_HAS = {}      # (target, anonymous, name) -> bool


def class_has(target, anonymous, *dirs):
    r"""A function that says which of some commands the class of a target defines: LaTeX is asked once for each."""
    def ask(names):
        new = [n for n in names if (target, anonymous, n) not in CLASS_HAS]
        if new:
            with tempfile.TemporaryDirectory(prefix='pe-class-') as d:
                with open(os.path.join(d, 'ask.tex'), 'w') as f:
                    f.write(convert.TARGETS[target][2 if anonymous else 1] + '\n\\makeatletter\n' +
                            ''.join(f'\\ifdefined\\{n}\\typeout{{PE-HAS {n};}}\\fi\n' for n in new) + '\\typeout{PE-END}\\@@end\n')
                try:
                    out = run_tex(['pdflatex', '-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'ask.tex'], 60, tex_env(*dirs), cwd=d).stdout
                except (OSError, subprocess.TimeoutExpired):
                    out = ''
            if 'PE-END' not in out:
                return []
            has = set(re.findall(r'PE-HAS ([A-Za-z@]+);', out.replace('\n', '')))
            CLASS_HAS.update({(target, anonymous, n): n in has for n in new})
        return [n for n in names if CLASS_HAS[target, anonymous, n]]
    return ask


class ContentDiffers(ValueError):
    """A conversion that would lose or alter content: nothing is written."""
    def __init__(self, places):
        super().__init__('Nothing was written: the new file would not have the same content as the paper.')
        self.places = places


def checked_content(source, text, left, moved, copied, extra, resolve_text, anonymous, md, own):
    """The counts of contentcheck.compare for a conversion; ContentDiffers when
    anything is lost or altered."""
    names = lambda *texts: {m.group(1).strip() for t in texts for m in INPUT_RE.finditer(strip_comments(t))}
    files, todo = {}, names(source, text)
    while todo:
        n = todo.pop()
        t = resolve_text(n)
        if n not in files and t is not None:
            files[n] = t
            todo |= names(t) - set(files)
    back = {new: old for old, new in moved.items()}
    new_files = {**files, **{new: extra[f] for new in back for f in extra if new.endswith('/' + f[:-4])}}
    r = contentcheck.compare(source, text, files, new_files, left.get('body', ()), left.get('front', ()), moved, own,
                             [a['name'] for a in md['authors']], anonymous)
    places = [{'what': w, 'line': n, 'old': a[:400], 'new': b[:400]} for w, n, a, b in r['places']]
    for old, new, texts in copied:
        places += [{'what': 'the text of a file', 'line': n, 'old': a[:400], 'new': b[:400]}
                   for n, a, b in contentcheck.compare_body(old, new, texts, moved)[0]]
    if places:
        raise ContentDiffers(places)
    return {**r['counts'], 'changed': [(w, a) for w, _, a, _ in r['changed']]}


def plan_convert(target, anonymous, name, overwrite, root=False):
    """Everything a conversion would write, made and checked, and nothing written yet."""
    if target not in convert.TARGETS:
        raise ValueError('unknown target')
    if not re.fullmatch(r'[A-Za-z0-9._-]+\.tex', name or ''):
        raise ValueError('the file name must end in .tex, without folders')
    if not re.search(r'\\begin\s*\{document\}', strip_comments(read(MAIN))):
        inner = [resolve_input(m.group(1)) for m in INPUT_RE.finditer(strip_comments(read(MAIN)))]
        inner = [f for f in inner if f and f in find_mains(PAPER)] if os.path.isdir(PAPER) else []
        raise ValueError(f'{MAIN} only sets options and \\inputs the paper'
                         + (f' ({inner[0]})' if inner else '') + ': open '
                         + (inner[0] if inner else 'the file with \\begin{document}') + ' and convert that')
    # A missing class is an installation problem, not a failed conversion.
    # Fail before writing an unusable .tex file.
    if not class_installed(target, PAPER, source_root()):
        raise ValueError(convert.install_hint(target))
    # from a converted file too: next to the original, never converted/x/converted/y/
    base_dir = source_root()
    out_dir = base_dir if root else os.path.join(base_dir, 'converted', target)
    path = os.path.join(out_dir, name)
    if os.path.exists(path) and not overwrite:
        raise FileExistsError(os.path.relpath(path, PAPER))
    info = metadata()
    md = info['metadata']
    def resolve_text(item):
        f = resolve_input(item)
        return read(f) if f else None
    everything = '\n'.join(read(f) for f in paper_files() if f != MAIN)
    hide, source = features.anonymous, convert.restore(read(MAIN)) or convert.split_origin(read(MAIN))[0]
    beside = os.path.join(out_dir, name[:-4] + '-files')
    extra, moved, gone, copied = hide.copies(source, base_dir, beside) if anonymous else ({}, {}, [], [])
    kept = [f for f in extra if os.path.exists(os.path.join(beside, f)) and not overwrite]
    if kept:
        raise FileExistsError(os.path.relpath(os.path.join(beside, kept[0]), PAPER))
    own = {k for k, fields in (('title', ('title', 'subtitle')), ('short', ('running_title',)), ('authors', ('authors', 'affiliations')),
                               ('abstract', ('abstract',)), ('keywords', ('keywords',)), ('other', ('license',)))
           if any(md.get(f) != info['extracted'].get(f) for f in fields)}
    left, md = {}, dict(md, changed=own)
    text, warnings = convert.convert(read(MAIN), md, target, anonymous, theorems_used(), resolve_text, everything,
                                     rel=os.path.relpath(base_dir, out_dir), change=lambda t: hide.rewrite(t, moved), left=left, class_has=class_has(target, anonymous, base_dir))
    # before anything is written: is it the same paper?
    if 'source' in left:
        counts = checked_content(left['source'], text, left, moved, copied, extra, resolve_text, anonymous, md, own)
        warnings += [f'Not in the new file, since you changed it in the details: {a}' + (f' ({w})' if w else '') for w, a in counts.pop('changed')]
    else:
        places = [{'what': w, 'line': n, 'old': a[:400], 'new': b[:400]} for w, n, a, b in contentcheck.compare_back(read(MAIN), text)]
        if places:
            raise ContentDiffers(places)
        counts = {}
    warnings += [f'Taken out of {f}: {", ".join(what)}.' for f, what in gone]
    if extra:
        warnings.append(f'The files of the paper are not changed. The anonymous version reads its own copies in {os.path.relpath(beside, base_dir)}/, '
                        'without these parts: convert again after you change the paper.')
    if source != read(MAIN):
        warnings += [f'{f} is a copy made for the anonymous version, and your changes in it are not carried over.' for f in hide.copies_edited(read(MAIN), source)]
    # bibliography files that do not exist: say which (a broken link to a
    # shared cryptobib is the usual reason for "undefined citations")
    for m in re.finditer(r'(?m)^[^%\n]*\\bibliography\{([^}]*)\}', convert.split_origin(text)[0]):
        for bib in m.group(1).split(','):
            bib = bib.strip()
            f = os.path.normpath(os.path.join(out_dir, bib if bib.endswith('.bib') else bib + '.bib'))
            if bib and not os.path.exists(f):
                link = next((p for p in [os.path.dirname(f), f] if os.path.islink(p)), None)
                warnings.append(f'Bibliography file not found: {os.path.relpath(f, base_dir)}' +
                                (f' ({os.path.relpath(link, base_dir)} is a broken link to {os.readlink(link)})' if link else '') +
                                '; its citations stay undefined.')
    return {'out_dir': out_dir, 'base_dir': base_dir, 'path': path, 'text': text, 'extra': extra, 'beside': beside, 'warnings': warnings, 'md': md, 'counts': counts}


def run_convert(target, anonymous, name, overwrite, root=False):
    plan = plan_convert(target, anonymous, name, overwrite, root)
    out_dir, base_dir, path, text, extra, beside, warnings, md = [plan[k] for k in ('out_dir', 'base_dir', 'path', 'text', 'extra', 'beside', 'warnings', 'md')]
    hide = features.anonymous
    how = features.textfiles.of_copy([text, *extra.values()])      # (the encoding its own preamble names)
    texts = {path: features.textfiles.encode(text, how), **{os.path.join(beside, f): features.textfiles.encode(t, how) for f, t in extra.items()}}
    os.makedirs(out_dir, exist_ok=True)
    for full, data in texts.items():
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, 'wb') as h:
            h.write(data)
    features.copies.record(path, extra and {os.path.join(beside, f): t for f, t in extra.items()})
    # Resolve source-relative includes, bibliography and styles from the paper root.
    env = tex_env(base_dir, above=os.path.dirname(base_dir), cwd=out_dir)       # a paper is also built from the folder above its own
    started = os.path.getmtime(path)
    # (-g: a PDF of an earlier conversion to the same name may have been built another way)
    r = run_tex([*latexmk(), '-g', '-synctex=1', '-interaction=nonstopmode', '-halt-on-error', name], 600, env, cwd=out_dir)
    logfile = os.path.join(out_dir, name[:-4] + '.log')
    pdf = os.path.join(out_dir, name[:-4] + '.pdf')
    log = open(logfile, errors='replace').read() if os.path.exists(logfile) else ''  # noqa: SIM115
    errors = [l for l in log.splitlines() if l.startswith('!')][:5]
    undefined = len(re.findall(r'(Citation|Reference) .* undefined', log))
    # latexmk also fails over an undefined citation, with the PDF made
    built = r.returncode == 0 or (not errors and undefined > 0 and os.path.isfile(pdf) and os.path.getmtime(pdf) >= started)
    if not built and not errors:
        errors = [build_error(r, out_dir)]
    if anonymous:
        warnings += hide.report(out_dir, name, base_dir, convert.split_origin(text)[0])
    widths = features.widths
    wide = [dict(x, file=os.path.relpath(os.path.join(out_dir, x['file']), base_dir)) for x in
            widths.runs(parse_box_warnings(log), lambda f: read_path(os.path.join(out_dir, f)))] if built else []
    return {'file': os.path.relpath(path, PAPER), 'built': built, 'errors': errors, 'wide': [widths.said(x, widths.two_columns(text)) for x in wide],
            'undefined': undefined, 'warnings': warnings, 'same': plan['counts'], 'missing': convert.missing(md, target)}


def html_escape(t):
    return t.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


# ------------------------------------------------------------------ HTTP

def keep_error(text):
    """Into <state>/debug/page-errors.log, last 1 MB."""
    try:
        os.makedirs(os.path.join(STATE, 'debug'), exist_ok=True)
        f = os.path.join(STATE, 'debug', 'page-errors.log')
        if os.path.exists(f) and os.path.getsize(f) > 1 << 20:
            os.replace(f, f + '.1')
        with open(f, 'a', encoding='utf-8', errors='replace') as out:
            out.write(time.strftime('%Y-%m-%d %H:%M:%S ') + text.replace('\n', '\n    ') + '\n')
    except OSError:
        pass


def no_room(e):
    return 'the disk is full' if isinstance(e, OSError) and e.errno in (errno.ENOSPC, errno.EDQUOT) else ''


def tripped(e):
    """What went wrong, as a sentence for the person."""
    if no_room(e):
        return no_room(e)
    if isinstance(e, OSError) and e.filename and e.strerror:
        name = os.path.basename(os.fsdecode(e.filename)) if isinstance(e.filename, (str, bytes)) else 'a file'
        return f'{name} cannot be read or written ({e.strerror})'
    if isinstance(e, UnicodeError):
        return 'a file name or a text has signs that cannot be stored'
    return f'something went wrong in the program ({type(e).__name__}: {str(e)[:200]})'


def answered(do):
    """A request the program trips over gets a sentence: a line that just drops
    looks to the page as if the program did not run."""
    def run(self):
        self.answering = False
        try:
            return do(self)
        except ConnectionError:
            raise            # the page has gone
        except Exception as e:
            keep_error('SERVER ' + self.path.split('?')[0] + '\n' + traceback.format_exc())
            if self.answering:
                raise        # half an answer is out
            return self.send(500, {'error': tripped(e).encode(errors='replace').decode()})
    return run


class Handler(http.server.BaseHTTPRequestHandler):
    def send_response(self, *args):
        self.answering = True
        super().send_response(*args)

    def log_message(self, fmt, *args):
        pass

    def parse_request(self):
        # Answer only requests addressed to this machine by name.  A web page
        # whose domain is made to resolve to 127.0.0.1 (DNS rebinding) sends
        # its own domain as the Host, and must not read the paper or get the
        # page's token.
        if not super().parse_request():
            return False
        host = (self.headers.get('Host') or '').strip().lower()
        host = host[1:host.find(']')] if host.startswith('[') else host.rsplit(':', 1)[0]
        # APP_HOST: browsers resolve *.localhost to this machine themselves, so
        # no outside domain can be made to send it
        if host not in ('127.0.0.1', 'localhost', '::1', APP_HOST):
            self.send_error(403, 'Forbidden host')
            return False
        return True

    def send(self, code, body, ctype='application/json', cache='no-store'):
        if isinstance(body, (dict, list)):
            body = as_json(body)
        if isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', cache)
        self.end_headers()
        self.wfile.write(body)

    def json_body(self):
        try:
            length = int(self.headers.get('Content-Length', 0))
            return json.loads(self.rfile.read(length))
        except (ValueError, json.JSONDecodeError, UnicodeDecodeError):
            return None

    def do_HEAD(self):
        if urllib.parse.urlparse(self.path).path == '/pdf':
            ok = os.path.isfile(os.path.join(PAPER, stem() + '.pdf'))
            self.send_response(200 if ok else 404)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        self.send_response(405)
        self.send_header('Content-Length', '0')
        self.end_headers()

    @answered
    def do_GET(self):
        LIFE['last'] = time.time()
        url = urllib.parse.urlparse(self.path)
        p = url.path
        if p == '/':
            html = open(os.path.join(STATIC, 'index.html'), encoding='utf-8').read()
            html = features.referee.page(html.replace('</body>', features.tags(STATIC) + '</body>'))
            return self.send(200, html.replace('__TOKEN__', TOKEN), 'text/html; charset=utf-8')
        if PAPER is None and not works_without_paper(p):
            return self.send(409, {'error': 'no paper is open'})
        if features.referee.refuses(p):
            return self.send(403, {'error': 'a review of a PDF is open: nothing of it is sent to a service'})
        if p in features.GET:
            return features.GET[p](self, {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()})
        if p == '/api/doc':
            if PAPER is None:
                return self.send(200, {'noPaper': True})
            away = unread()
            if away:
                return self.send(200, {'unread': away})
            d = doc_payload()
            if START['pick']:
                # once: the first page asks for the start list, a reload does not
                START['pick'] = False
                d = {**d, 'startPick': True}
            if START['choose']:
                START['choose'] = False
                d = {**d, 'choose': True}
            return self.send(200, d)
        if p == '/api/state':
            c = urllib.parse.parse_qs(url.query).get('c', [''])[0][:40]
            if c:
                CLIENTS[c] = time.time()
                LIFE['seen'] = True
            held, paper = urllib.parse.parse_qs(url.query).get('d', [''])[0], self.headers.get('X-Paper')
            if held and paper:
                features.running.words(urllib.parse.unquote(paper), held == '1')
            return self.send(200, state_payload() if PAPER is not None else {'noPaper': True, 'code': code_version()})
        if p == '/api/moved' and PAPER is not None:
            q = urllib.parse.parse_qs(url.query)
            return self.send(200, {'to': moved_to(q.get('name', [''])[0], q.get('hash', [''])[0])})
        if p.startswith('/fig/') and re.fullmatch(r'/fig/[0-9a-f]{16}\.png', p):
            f = os.path.join(CACHE, p[5:])
            if os.path.exists(f):
                return self.send(200, open(f, 'rb').read(), 'image/png')
            return self.send(404, {'error': 'no figure'})
        if p == '/image':
            try:
                img = image_file(urllib.parse.parse_qs(url.query).get('path', [''])[0])
            except (OSError, ValueError, subprocess.TimeoutExpired):
                img = None
            return self.send(200, img[0], img[1]) if img else self.send(404, {'error': 'no such image'})
        if p == '/pdf':
            pdf = os.path.join(PAPER, stem() + '.pdf')
            if os.path.isfile(pdf):
                return self.send(200, open(pdf, 'rb').read(), 'application/pdf')
            return self.send(404, {'error': 'no PDF yet: save to build it'})
        if p == '/log':
            # what the last build printed (when it failed), then LaTeX's log
            log = os.path.join(PAPER, stem() + '.log')
            text = BUILDER.output.strip()
            if os.path.isfile(log):
                text += '\n\n===== ' + stem() + '.log =====\n\n' + open(log, encoding='utf-8', errors='replace').read()
            return self.send(200, (text.strip() or 'LaTeX has not run since the program was started.').encode(), 'text/plain; charset=utf-8')
        if p == '/api/tts':
            return self.tts(urllib.parse.parse_qs(url.query))
        if p == '/api/bib':
            q = urllib.parse.parse_qs(url.query).get('q', [''])[0]
            return self.send(200, bib_search(q))
        if p == '/api/online':
            q = urllib.parse.parse_qs(url.query).get('q', [''])[0]
            try:
                return self.send(200, online_search(q))
            except Exception as e:
                return self.send(503, {'error': f'lookup failed: {e}'})
        if p == '/api/history':
            return self.send(200, history_list())
        if p == '/api/history/text':
            text = history_get(urllib.parse.parse_qs(url.query).get('id', [''])[0])
            return self.send(404, {'error': 'no such version'}) if text is None else self.send(200, {'text': text})
        if p in ('/api/recent', '/api/browse'):
            if self.headers.get('X-Token') != TOKEN:
                return self.send(403, {'error': 'bad token'})
            if p == '/api/recent':
                out = []
                for e in recent_papers():
                    folder, main = os.path.split(e['path'])
                    out.append({'path': folder, 'main': main, 'title': e.get('title') or '', 't': e.get('t'), 'pdf': features.referee.pdf_of(e['path']),
                                'current': os.path.normpath(e['path']) == os.path.normpath(os.path.join(PAPER, MAIN))})
                return self.send(200, out)
            return self.send(200, browse_dir(urllib.parse.parse_qs(url.query).get('path', [''])[0]))
        if p == '/api/commits':
            return self.send(200, git_commits())
        if p == '/api/baseline':
            q = urllib.parse.parse_qs(url.query)
            name, ref = q.get('name', [''])[0], q.get('ref', ['head'])[0]
            if name not in paper_files():
                return self.send(400, {'error': 'unknown file'})
            return self.send(200, {'text': baseline(name, ref)})
        if p == '/api/baselines':
            # every file of the paper at one version, for the diff view
            ref = urllib.parse.parse_qs(url.query).get('ref', ['head'])[0]
            return self.send(200, baselines(paper_files(), ref))
        if p.startswith('/figtext/') and re.fullmatch(r'/figtext/[0-9a-f]{16}', p):
            f = os.path.join(CACHE, p[9:] + '.txt')
            return self.send(200, {'text': open(f).read() if os.path.exists(f) else ''})
        if p == '/api/keys':
            return self.send(200, load_keys())
        if p == '/api/metadata':
            return self.send(200, metadata())
        if p == '/api/metadata/history':
            return self.send(200, metadata_history())
        if p.startswith('/api/metadata/history/'):
            name = p.rsplit('/', 1)[1]
            f = os.path.join(metadata_history_dir(), name)
            if not MD_HISTORY_NAME.match(name) or not os.path.isfile(f):
                return self.send(404, {'error': 'no such metadata backup'})
            return self.send(200, json.load(open(f)))
        if p == '/api/voices':
            return self.send(200, server_voices())
        if p == '/api/venues':
            return self.send(200, {'venues': [{'id': k, 'label': v[0], 'anonClass': v[1] != v[2]} for k, v in convert.TARGETS.items()],
                                   'home': os.path.expanduser('~'),
                                   'parent': papers_folder()})
        if p == '/api/spell/words':
            return self.send(200, {'words': paper_words()})
        if p == '/api/srcfiles':
            docs = set(paper_files())
            return self.send(200, [{'name': n, 'doc': n in docs} for n in source_files()])
        if p == '/api/srcfile':
            name = urllib.parse.parse_qs(url.query).get('name', [''])[0]
            if name not in source_files():
                return self.send(400, {'error': 'not a .tex or .bib file of this folder'})
            if os.path.getsize(os.path.join(PAPER, name)) > 4_000_000:
                # a huge file (cryptobib's crypto.bib) is shown in part, for reading
                with open(os.path.join(PAPER, name), 'rb') as f:
                    head = f.read(2_000_000)
                head = features.textfiles.decode(head[:head.rfind(b'\n') + 1])
                return self.send(200, {'text': head[:head.rfind('\n') + 1], 'hash': None, 'truncated': True})
            text = read(name)
            return self.send(200, {'text': text, 'hash': sha(text)})
        if p.startswith('/static/'):
            # static/ and its vendor/ folder (KaTeX, served here so that the
            # editor needs no network); nothing outside static/
            rel = os.path.normpath(urllib.parse.unquote(p[len('/static/'):]))
            f = os.path.realpath(os.path.join(STATIC, rel))
            if f.startswith(os.path.realpath(STATIC) + os.sep) and os.path.isfile(f):
                ext = os.path.splitext(f)[1]
                ctype = {'.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
                         '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png'}.get(ext, 'text/plain; charset=utf-8')
                # vendored files never change for a given version: cached a day
                cache = 'max-age=86400' if rel.startswith('vendor' + os.sep) else 'no-store'
                with open(f, 'rb') as src:
                    return self.send(200, src.read(), ctype, cache)
        self.send(404, {'error': 'not found'})

    def other_paper(self):
        """A window of this program shows another paper than the one open now: the
        names it sends (main.tex) would be taken for files of this one."""
        at = self.headers.get('X-Paper')
        return bool(at) and PAPER is not None and urllib.parse.unquote(at) != paper_id()

    def refuse_other(self):
        return self.send(410, {'error': 'another paper was opened in this program', 'other': True})

    @answered
    def do_POST(self):
        LIFE['last'] = time.time()
        if urllib.parse.urlparse(self.path).path == '/api/bye':
            # sent by navigator.sendBeacon, which cannot set headers: the token is in the body
            req = self.json_body() or {}
            if req.get('token') != TOKEN:
                return self.send(403, {'error': 'bad token'})
            CLIENTS.pop(str(req.get('c', ''))[:40], None)
            if isinstance(req.get('d'), bool) and isinstance(req.get('paper'), str):
                features.running.words(req['paper'], req['d'])
            return self.send(200, {})
        if self.headers.get('X-Token') != TOKEN:
            return self.send(403, {'error': 'bad token'})
        if PAPER is None and not works_without_paper(urllib.parse.urlparse(self.path).path) and urllib.parse.urlparse(self.path).path != '/api/referee/save':
            return self.send(409, {'error': 'no paper is open'})
        # (a review of a PDF is saved by its own key, whatever is open by now)
        if self.other_paper() and not works_without_paper(urllib.parse.urlparse(self.path).path) and urllib.parse.urlparse(self.path).path != '/api/referee/save':
            return self.refuse_other()
        if features.referee.refuses(urllib.parse.urlparse(self.path).path):
            return self.send(403, {'error': 'a review of a PDF is open: nothing of it is sent to a service'})
        if urllib.parse.urlparse(self.path).path in features.POST:
            req = self.json_body()
            if not isinstance(req, dict):
                return self.send(400, {'error': 'bad request'})
            return features.POST[urllib.parse.urlparse(self.path).path](self, req)
        if urllib.parse.urlparse(self.path).path == '/api/log':
            n = int(self.headers.get('Content-Length', 0))
            msg = self.rfile.read(n).decode(errors='replace')[:200000]
            BUILDER.log('page: ' + msg)
            # errors of the page are kept (the console of an app window is
            # rarely open): <state>/debug/page-errors.log, last 1 MB
            if msg.startswith('JSERROR'):
                keep_error(msg)
            return self.send(200, {})
        if urllib.parse.urlparse(self.path).path == '/api/build':
            req = self.json_body() or {}
            BUILDER.request(clean=bool(req.get('clean')))
            return self.send(200, {})
        if urllib.parse.urlparse(self.path).path == '/api/history/delete':
            req = self.json_body()
            if not isinstance(req, dict):
                return self.send(400, {'error': 'expected an object'})
            if req.get('all') is True and 'batch' not in req:
                batch = None
            elif isinstance(req.get('batch'), str) and 0 < len(req['batch']) <= 40 and not req.get('all'):
                batch = req['batch']
            else:
                return self.send(400, {'error': 'specify all:true or an existing save batch'})
            try:
                removed = history_delete(batch)
            except OSError as e:
                return self.send(500, {'error': str(e)})
            BUILDER.log(f'history: deleted {removed} snapshot(s)')
            return self.send(200, {'removed': removed, 'saves': history_list()})
        if urllib.parse.urlparse(self.path).path == '/api/metadata':
            md = self.json_body()
            if not isinstance(md, dict):
                return self.send(400, {'error': 'expected a JSON object'})
            ensure_state()
            backup_metadata(md)
            # Save only explicit differences; new metadata from LaTeX remains discoverable.
            extracted = extracted_metadata()
            overrides = {k: v for k, v in md.items() if k != 'source_class'
                         and v != extracted.get(k)}
            with open(os.path.join(STATE, 'metadata.json'), 'w') as f:
                json.dump(overrides, f, indent=2, ensure_ascii=False)
            return self.send(200, metadata())
        if urllib.parse.urlparse(self.path).path == '/api/convert':
            req = self.json_body()
            if not isinstance(req, dict):
                return self.send(400, {'error': 'expected a JSON object'})
            try:
                res = run_convert(req.get('target'), bool(req.get('anonymous')), req.get('name'), bool(req.get('overwrite')), bool(req.get('root')))
            except FileExistsError as e:
                there = os.path.normpath(os.path.join(PAPER, str(e)))
                return self.send(409, {'error': f'{e} exists', 'edited': features.copies.edited(there) if there.endswith('.tex') else []})
            except ContentDiffers as e:
                BUILDER.log(f"not converted to {req.get('target')}: the content would differ in {len(e.places)} place(s)")
                return self.send(422, {'error': str(e), 'places': e.places})
            except Exception as e:
                return self.send(400, {'error': str(e)})
            BUILDER.log(f"converted to {req.get('target')}: {res['file']} ({'built' if res['built'] else 'build failed'})")
            return self.send(200, res)
        if urllib.parse.urlparse(self.path).path == '/api/keys':
            keys = self.json_body()
            if not isinstance(keys, dict):
                return self.send(400, {'error': 'expected an object'})
            os.makedirs(os.path.dirname(KEYS_FILE), exist_ok=True)
            with open(KEYS_FILE, 'w') as f:
                json.dump(keys, f, indent=2, sort_keys=True)
            return self.send(200, {})
        if urllib.parse.urlparse(self.path).path == '/api/recent/forget':
            req = self.json_body()
            if not isinstance(req, dict) or not isinstance(req.get('path'), str) or not isinstance(req.get('main'), str):
                return self.send(400, {'error': 'expected {path, main}'})
            target = os.path.join(req['path'], req['main'])
            if os.path.normpath(target) == os.path.normpath(os.path.join(PAPER, MAIN)):
                return self.send(400, {'error': 'the paper open now stays on the list'})
            try:
                forget_paper(target)
            except OSError as e:
                return self.send(500, {'error': f'could not write the list of recent papers: {e}'})
            return self.send(200, {})
        if urllib.parse.urlparse(self.path).path == '/api/open':
            req = self.json_body()
            if not isinstance(req, dict):
                return self.send(400, {'error': 'expected a JSON object'})
            with PROJECT_LOCK:
                name = req.get('main', '')
                if not isinstance(name, str):
                    return self.send(400, {'error': 'invalid main document'})
                norm = os.path.normpath(name)
                if os.path.isabs(name) or norm.startswith('..') or not name.endswith('.tex'):
                    return self.send(400, {'error': 'invalid main document'})
                folder = os.path.dirname(norm)
                if os.path.basename(norm) not in find_mains(os.path.join(PAPER, folder)):
                    return self.send(400, {'error': 'not a document of this project'})
                open_paper(os.path.join(PAPER, norm), cwd=PAPER, state=STATE)
                ensure_state()
                BUILDER.aux = load_aux()
                BUILDER.auxver += 1
                return self.send(200, {'main': MAIN})
        if urllib.parse.urlparse(self.path).path == '/api/external-edit':
            req = self.json_body()
            if not isinstance(req, dict):
                return self.send(400, {'error': 'expected a JSON object'})
            name = req.get('name')
            if not isinstance(name, str) or (name not in paper_files() and name not in source_files()):
                return self.send(400, {'error': 'not a file of this paper'})
            try:
                line, col = int(req.get('line') or 1), int(req.get('col') or 1)
            except (TypeError, ValueError):
                return self.send(400, {'error': 'bad line or column'})
            err = open_in_editor(name, line, col)
            return self.send(500 if err else 200, {'error': err} if err else {'cmd': external_editor_cmd(name, line, col)[0]})
        if urllib.parse.urlparse(self.path).path == '/api/trace':
            req = self.json_body()
            n = trace_append((req or {}).get('entries') if isinstance(req, dict) else None, (req or {}).get('client') if isinstance(req, dict) else None)
            return self.send(200, {'kept': n})
        if urllib.parse.urlparse(self.path).path == '/api/trace/report':
            req = self.json_body()
            name = trace_report(req.get('note') if isinstance(req, dict) else '')
            BUILDER.log(f'problem report: {name}')
            return self.send(200, {'file': name})
        if urllib.parse.urlparse(self.path).path == '/api/file/rename':
            req = self.json_body()
            if not isinstance(req, dict):
                return self.send(400, {'error': 'expected a JSON object'})
            with PROJECT_LOCK:
                src = project_path(req.get('from'), ('.tex', '.bib'), link=True)
                dst = project_path(req.get('to'), ('.tex', '.bib'))
                if not src or not dst or os.path.splitext(src)[1] != os.path.splitext(dst)[1]:
                    return self.send(400, {'error': 'names must be .tex (or .bib) files inside the paper\'s folder, keeping their kind'})
                if src == MAIN:
                    return self.send(400, {'error': 'the main file cannot be renamed here'})
                if not os.path.isfile(os.path.join(PAPER, src)):
                    return self.send(400, {'error': f'{src} is not a file of this folder'})
                if os.path.lexists(os.path.join(PAPER, dst)):
                    return self.send(409, {'error': f'{dst} already exists'})
                try:
                    changed = rename_file(src, dst, req.get('batch'))
                except OSError as e:
                    return self.send(500, {'error': f'could not rename: {e.strerror or e}'})
            BUILDER.log(f'renamed {src} to {dst}' + (f' (updated {", ".join(changed)})' if changed else ''))
            BUILDER.saved()
            return self.send(200, {'name': dst, 'changed': changed})
        if urllib.parse.urlparse(self.path).path == '/api/file/trash':
            req = self.json_body()
            with PROJECT_LOCK:
                name = project_path(req.get('name') if isinstance(req, dict) else None, ('.tex', '.bib'), link=True)
                if not name or not os.path.isfile(os.path.join(PAPER, name)):
                    return self.send(400, {'error': 'not a .tex or .bib file of this folder'})
                if name in paper_files() or name == MAIN:
                    return self.send(400, {'error': f'{name} is still read by the document: take its \\input out first'})
                if name in bib_files():
                    return self.send(400, {'error': f'{name} is still named by \\bibliography or \\addbibresource'})
                try:
                    dest = trash_file(name, req.get('batch'))
                except OSError as e:
                    return self.send(500, {'error': f'could not move it: {e.strerror or e}'})
            BUILDER.log(f'moved {name} to {dest}')
            return self.send(200, {'trash': dest})
        if urllib.parse.urlparse(self.path).path == '/api/upload':
            req = self.json_body()
            if not isinstance(req, dict) or not isinstance(req.get('data'), str):
                return self.send(400, {'error': 'expected a name and base64 data'})
            try:
                import base64
                data = base64.b64decode(req['data'], validate=True)
            except ValueError:
                return self.send(400, {'error': 'the data is not base64'})
            if len(data) > 40_000_000:
                return self.send(413, {'error': 'images up to 40 MB'})
            try:
                with PROJECT_LOCK:
                    path = save_upload(req.get('name'), data)
            except (ValueError, OSError) as e:
                return self.send(400, {'error': str(e)})
            BUILDER.log(f'added {path}')
            return self.send(200, {'path': path, 'graphicx': uses_graphicx()})
        if urllib.parse.urlparse(self.path).path == '/api/listing':
            req = self.json_body()
            src = req.get('src') if isinstance(req, dict) else None
            if not isinstance(src, str) or len(src) > 20000:
                return self.send(400, {'error': 'expected the source of a listing command'})
            return self.send(200, {'listings': expand_listing(src)})
        if urllib.parse.urlparse(self.path).path == '/api/bibadd':
            req = self.json_body()
            if not isinstance(req, dict):
                return self.send(400, {'error': 'expected a JSON object'})
            try:
                bib = online_add(req.get('source', ''), req.get('id', ''), req.get('key', ''))
            except Exception as e:
                return self.send(400, {'error': str(e)})
            BUILDER.log(f"added {req.get('key')} to references.bib")
            return self.send(200, {'bib': bib})
        if urllib.parse.urlparse(self.path).path == '/api/snippets':
            req = self.json_body() or {}
            srcs = [x for x in (req.get('srcs') or []) if isinstance(x, str) and 0 < len(x) <= 4000][:300]
            out, queued = snippets_lookup(srcs)
            if queued:
                BUILDER.request_snippets()
            return self.send(200, out)
        if urllib.parse.urlparse(self.path).path == '/api/spell':
            req = self.json_body() or {}
            words = [w for w in (req.get('words') or []) if isinstance(w, str) and 0 < len(w) <= 60 and '\n' not in w][:500]
            try:
                return self.send(200, {'misspelled': spell_check(words, req.get('lang'))})
            except (RuntimeError, OSError, subprocess.TimeoutExpired) as e:
                return self.send(503, {'error': str(e)})
        if urllib.parse.urlparse(self.path).path == '/api/spell/add':
            req = self.json_body() or {}
            word = req.get('word')
            if not isinstance(word, str) or not word.strip() or len(word) > 60 or any(c.isspace() for c in word.strip()):
                return self.send(400, {'error': 'expected one word'})
            add_paper_word(word.strip())
            return self.send(200, {'words': paper_words()})
        if urllib.parse.urlparse(self.path).path == '/api/latexindent':
            # a text (a file as the page has it, saved or not) through latexindent
            req = self.json_body() or {}
            text = req.get('text')
            if not isinstance(text, str) or len(text) > 5_000_000:
                return self.send(400, {'error': 'expected the text of a file'})
            try:
                return self.send(200, {'text': latexindent(text)})
            except RuntimeError as e:
                return self.send(422, {'error': str(e)})
        if urllib.parse.urlparse(self.path).path == '/api/backup':
            req = self.json_body()
            if not isinstance(req, dict) or not isinstance(req.get('text'), str):
                return self.send(400, {'error': 'expected a JSON object with text'})
            name, text = req.get('name'), req['text']
            with PROJECT_LOCK:
                if name not in paper_files() and name not in source_files():
                    return self.send(400, {'error': 'unknown file'})
                path = os.path.join(PAPER, name)
                stamp = time.strftime('%Y%m%d-%H%M%S')
                try:
                    data = features.textfiles.encode(text, features.textfiles.how_for(path, text))
                except ValueError:           # (a letter its encoding lacks: the copy has it all the same)
                    data = text.encode('utf-8')
                with tempfile.NamedTemporaryFile('wb',
                                                 dir=os.path.dirname(path),
                                                 prefix=os.path.basename(path) + '.editor-backup-' + stamp + '-',
                                                 delete=False) as f:
                    f.write(data)
                    backup = f.name
            return self.send(200, {'backup': os.path.relpath(backup, PAPER)})
        if urllib.parse.urlparse(self.path).path == '/api/pick-directory':
            req = self.json_body()
            title = req.get('title') if isinstance(req, dict) and isinstance(req.get('title'), str) else ''
            try:
                directory = choose_directory(re.sub(r'[^\w .,:()-]', '', title)[:80] or 'Open paper directory')
            except LookupError as e:
                return self.send(501, {'error': str(e)})
            if not directory:
                return self.send(204, b'', 'text/plain')
            docs = documents(directory)
            return self.send(200, {'path': directory, 'mains': [d['main'] for d in docs], 'documents': docs})
        if urllib.parse.urlparse(self.path).path == '/api/new-project':
            req = self.json_body()
            if not isinstance(req, dict):
                return self.send(400, {'error': 'expected a JSON object'})
            with PROJECT_LOCK:
                try:
                    main, warnings = create_project(req)
                except ValueError as e:
                    return self.send(400, {'error': str(e)})
                open_paper(main)
                ensure_state()
                start_builder()
                BUILDER.aux = load_aux()
                BUILDER.auxver += 1
                BUILDER.log(f'new paper {main}')
                BUILDER.saved()          # the PDF button has something to show
                return self.send(200, {'main': MAIN, 'path': PAPER, 'warnings': warnings})
        if urllib.parse.urlparse(self.path).path == '/api/example':
            try:
                return self.send(200, {'path': example_paper(), 'main': 'main.tex'})
            except OSError as e:
                return self.send(500, {'error': f'the example could not be copied: {e.strerror or e}'})
        if urllib.parse.urlparse(self.path).path == '/api/open-project':
            req = self.json_body()
            if not isinstance(req, dict):
                return self.send(400, {'error': 'expected a JSON object'})
            directory, main = os.path.abspath(req.get('path', '')), req.get('main', '')
            at = os.path.join(directory, main) if isinstance(main, str) else ''
            if not req.get('here') and at.endswith('.tex') and os.path.isfile(at) and (PAPER is None or os.path.realpath(at) != os.path.realpath(os.path.join(PAPER, MAIN))):
                port = features.running.elsewhere(at)
                if port:            # another program has it open: the window goes there
                    return self.send(200, {'port': port})
            with PROJECT_LOCK:
                mains = find_mains(directory) if os.path.isdir(directory) else []
                if main not in mains:
                    return self.send(400, {'error': 'main file is not in that paper directory'})
                open_paper(os.path.join(directory, main))
                ensure_state()
                start_builder()
                BUILDER.state = first_state()
                BUILDER.aux = load_aux()
                BUILDER.auxver += 1
                return self.send(200, {'main': MAIN, 'path': PAPER})
        if urllib.parse.urlparse(self.path).path != '/api/save':
            return self.send(404, {'error': 'not found'})
        req = self.json_body()
        if not isinstance(req, dict):
            return self.send(400, {'error': 'expected a JSON object'})
        name, base, text = req.get('name'), req.get('base'), req.get('text')
        with PROJECT_LOCK, folder_lock():
            if self.other_paper():         # opened while this one waited for its turn
                return self.refuse_other()
            if not isinstance(name, str) or not isinstance(text, str):
                return self.send(400, {'error': 'expected a name and a text'})
            norm = os.path.normpath(name)
            safe = name.endswith(('.tex', '.bib')) and not os.path.isabs(name) and norm != '..' and not norm.startswith('..' + os.sep)
            if not os.path.isfile(os.path.join(PAPER, name)) and safe:
                # deleted (or renamed) since the editor read it: only on request
                # (the Overwrite button) is it written again
                if not req.get('create'):
                    return self.send(409, {'error': 'the file is gone from disk', 'hash': None, 'gone': True})
                try:
                    data = features.textfiles.encode(text, features.textfiles.how_for(os.path.join(PAPER, norm), text))
                except ValueError as e:
                    return self.send(400, {'error': str(e)})
                made, note, at = False, None, os.path.join(PAPER, norm)
                try:
                    os.makedirs(os.path.dirname(at) or PAPER, exist_ok=True)
                    if os.path.islink(at) and not os.path.exists(at):      # a link to a file that is gone
                        note = f'{norm} was a link to {os.readlink(at)}, which is not there. It is a file of its own now.'
                        os.unlink(at)
                    with open(os.path.join(PAPER, norm), 'xb') as f:
                        made = True
                        f.write(data)
                except OSError as e:
                    if made:      # (the disk is full: no half of a file stays)
                        os.unlink(os.path.join(PAPER, norm))
                    return self.send(500, {'error': f'could not write it: {e.strerror or e}'})
                try:
                    history_record(req.get('batch'), norm, '', text)
                except OSError as e:
                    BUILDER.log(f'history: {e}')
                BUILDER.log(f'saved {norm} (created again)')
                BUILDER.saved(req.get('build'))
                return self.send(200, {'hash': sha(text), 'note': note})
            if name not in paper_files() and name not in source_files():
                return self.send(400, {'error': 'not a file of this document'})
            try:
                current, other = read(name), None
                if sha(current) != base:
                    # the line that names the encoding was changed: the page has the same bytes in the reading from before
                    other = features.textfiles.reading(os.path.join(PAPER, name), lambda t: sha(t) == base)
                    current = other[0] if other else current
            except OSError as e:
                return self.send(500, {'error': f'could not read what is in it now: {e.strerror or e}'})
            if sha(current) != base:
                return self.send(409, {'error': 'changed on disk', 'hash': sha(current)})
            path = os.path.join(PAPER, name)
            if text == current:
                return self.send(200, {'hash': sha(text)})
            if not os.access(path, os.W_OK) and not req.get('locked'):
                return self.send(423, {'error': 'the file is read-only'})
            try:
                history_put(current)
            except OSError as e:
                # no history, no save: the version on disk must stay recoverable
                return self.send(500, {'error': f'could not keep the previous version ({e}); nothing was written'})
            title = printed_title() if title_override() is not None else None
            named = features.textfiles.last_named()
            try:
                if other:
                    with open(path, 'rb') as f:
                        data = f.read()
                    features.textfiles.write_bytes(path, features.textfiles.carried(data, other[1], text, features.textfiles.how(data)))
                else:
                    features.textfiles.write(path, text)
            except ValueError as e:       # a letter the encoding of the file does not have
                return self.send(400, {'error': str(e)})
            except OSError as e:
                return self.send(500, {'error': f'could not write {name}: {no_room(e) or e.strerror or e}'})
            try:
                history_record(req.get('batch'), name, current, text)
            except OSError as e:
                BUILDER.log(f'history: {e}')
            if title is not None and printed_title() != title:
                drop_title_override()
        BUILDER.log(f'saved {name}')
        BUILDER.saved(req.get('build'))
        # reread: other letters stand for the same bytes now, and the page takes them in
        self.send(200, {'hash': sha(text), 'reread': bool(other) or features.textfiles.last_named() != named})

    def tts(self, query):
        engine = query.get('engine', [''])[0]
        voice = query.get('voice', [''])[0]
        text = query.get('text', [''])[0]
        if not text:
            return self.send(400, {'error': 'no text'})
        why = features.listening.refused(query)
        if why:
            return self.send(403, {'error': why})
        try:
            audio, ctype = speak(engine, voice, text)
        except TTSError as e:
            return self.send(503, {'error': str(e)})
        self.send(200, audio, ctype)


# ------------------------------------------------------------------ trace
#
# What the page did and what was pressed, kept on this machine only
# (.paper-editor/debug/trace.jsonl, the last few MB), so that a problem can be
# looked into afterwards; Report a problem copies its last minutes aside.

TRACE_MAX = 4_000_000
_trace_lock = threading.Lock()


def trace_path():
    return os.path.join(STATE, 'debug', 'trace.jsonl')


def trace_append(entries, client):
    if not isinstance(entries, list):
        return 0
    lines = []
    for e in entries[:5000]:
        if isinstance(e, dict):
            e = dict(e)
            e['c'] = str(client or '')[:16]
            lines.append(json.dumps(e, ensure_ascii=False)[:4000] + '\n')
    if not lines:
        return 0
    path = trace_path()
    with _trace_lock:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'a', encoding='utf-8') as f:
            f.writelines(lines)
        if os.path.getsize(path) > TRACE_MAX:
            # keep the newer half
            with open(path, encoding='utf-8', errors='replace') as f:
                f.seek(os.path.getsize(path) - TRACE_MAX // 2)
                f.readline()
                rest = f.read()
            with open(path + '.tmp', 'w', encoding='utf-8') as f:
                f.write(rest)
            os.replace(path + '.tmp', path)
    return len(lines)


def trace_report(note, minutes=10):
    """The last minutes of the trace, with a note, in a file of their own."""
    since = (time.time() - minutes * 60) * 1000
    keep = []
    with _trace_lock:
        try:
            with open(trace_path(), encoding='utf-8', errors='replace') as f:
                for line in f:
                    try:
                        if json.loads(line).get('t', 0) >= since:
                            keep.append(line)
                    except ValueError:
                        continue
        except OSError:
            pass
    name = os.path.join(STATE, 'debug', time.strftime('report-%Y%m%d-%H%M%S.jsonl'))
    os.makedirs(os.path.dirname(name), exist_ok=True)
    head = {'t': time.time() * 1000, 'k': 'report', 'note': str(note or '')[:4000], 'paper': os.path.join(PAPER, MAIN),
            'build': dict(BUILDER.state) if BUILDER else None}
    with open(name, 'w', encoding='utf-8') as f:
        f.write(json.dumps(head, ensure_ascii=False) + '\n')
        f.writelines(keep)
        log = os.path.join(PAPER, stem() + '.log')
        if os.path.isfile(log):
            f.write(json.dumps({'k': 'latex-log-tail', 'text': read_path(log)[-6000:]}) + '\n')
    return name


# ------------------------------------------------------------------ files

def project_path(name, exts=('.tex',), link=False):
    """A path of the paper's folder given relative to it, normalised, or None
    when it leaves the folder, is hidden or has another extension.  link: the name
    itself may be a link that leads out of the folder (it is renamed, not the file
    it names)."""
    if not isinstance(name, str) or not name or os.path.isabs(name) or '\0' in name:
        return None
    norm = os.path.normpath(name)
    if norm == '..' or norm.startswith('..' + os.sep) or any(p.startswith('.') for p in norm.split(os.sep)):
        return None
    if exts and not norm.lower().endswith(tuple(exts)):
        return None
    at = os.path.join(PAPER, norm)
    full = os.path.join(os.path.realpath(os.path.dirname(at)), os.path.basename(at)) if link else os.path.realpath(at)
    if not full.startswith(os.path.realpath(PAPER) + os.sep):
        return None
    return norm


def input_arg_for(old_arg, new_name):
    """The \\input argument naming new_name, written as old_arg was (with or
    without .tex, relative to the same base)."""
    keep_ext = old_arg.strip().endswith('.tex')
    return new_name if keep_ext or new_name[:-4].endswith('.tex') else new_name[:-4]


def rename_file(src, dst, batch):
    """Rename a .tex file of the document and every \\input/\\include of it.
    Returns the files whose text changed."""
    old_text = read(src)
    texts = {n: read(n) for n in paper_files() if n != src}
    changed = {}
    for n, text in texts.items():
        def fix(m):
            arg = m.group(1)
            if resolve_input(arg) == src:
                return m.group(0).replace('{' + arg + '}', '{' + input_arg_for(arg, dst) + '}')
            return m.group(0)
        new = INPUT_RE.sub(fix, text) if src.endswith('.tex') else text
        if src.endswith('.bib'):
            # \bibliography{a,refs} (names without .bib) and \addbibresource{refs.bib}
            def fix_bib(m):
                names = m.group(2).split(',')
                out = []
                for b in names:
                    s = b.strip()
                    full = s if s.endswith('.bib') else s + '.bib'
                    out.append(b.replace(s, dst if s.endswith('.bib') else dst[:-4]) if os.path.normpath(full) == src else b)
                return m.group(1) + ','.join(out) + '}'
            new = re.sub(r'(\\bibliography\s*\{)([^}]*)\}', fix_bib, new)
            new = re.sub(r'(\\addbibresource(?:\[[^\]]*\])?\s*\{)([^}]*)\}', fix_bib, new)
        if new != text:
            changed[n] = (text, new)
    os.makedirs(os.path.dirname(os.path.join(PAPER, dst)) or PAPER, exist_ok=True)
    history_put(old_text)
    a, b = os.path.join(PAPER, src), os.path.join(PAPER, dst)
    to = os.readlink(a) if os.path.islink(a) else None
    if to and not os.path.isabs(to) and os.path.dirname(a) != os.path.dirname(b):      # seen from its new folder
        os.symlink(os.path.relpath(os.path.join(os.path.realpath(os.path.dirname(a)), to), os.path.realpath(os.path.dirname(b))), b)
        os.unlink(a)
    else:
        os.rename(a, b)
    history_record(batch, src, old_text, '')
    history_record(batch, dst, '', old_text)
    for n, (before, after) in changed.items():
        history_record(batch, n, before, after)
        features.textfiles.write(os.path.join(PAPER, n), after)
    return sorted(changed)


def trash_file(name, batch):
    """Move a file the document no longer reads to the editor's trash."""
    text = read(name)
    d = os.path.join(STATE, 'trash')
    os.makedirs(d, exist_ok=True)
    dest = os.path.join(d, time.strftime('%Y%m%d-%H%M%S-') + name.replace(os.sep, '__'))
    history_record(batch, name, text, '')
    at = os.path.join(PAPER, name)
    if os.path.islink(at):          # the link goes; the file it names stays, and its text is in the trash
        shutil.copyfile(at, dest)
        os.unlink(at)
    else:
        shutil.move(at, dest)
    return os.path.relpath(dest, PAPER)


def image_file(name):
    """The image \\includegraphics{name} reads, as (bytes, type), for the page:
    only images inside the paper's folder; a PDF as a picture of page 1."""
    root = os.path.realpath(PAPER)
    for ext in ('', '.pdf', '.png', '.jpg', '.jpeg'):
        full = os.path.realpath(os.path.join(root, name + ext))
        kind = os.path.splitext(full)[1].lower()
        if kind not in ('.pdf', '.png', '.jpg', '.jpeg') or not full.startswith(root + os.sep) or not os.path.isfile(full):
            continue
        if kind == '.pdf':
            r = subprocess.run(['pdftoppm', '-r', '150', '-png', '-singlefile', '-f', '1', full], capture_output=True, timeout=30)
            return (r.stdout, 'image/png') if r.returncode == 0 and r.stdout else None
        with open(full, 'rb') as f:
            return f.read(), 'image/png' if kind == '.png' else 'image/jpeg'
    return None


def svg_to_pdf(data):
    """LaTeX does not read SVG: the same drawing as a PDF."""
    try:
        r = subprocess.run(['rsvg-convert', '-f', 'pdf'], input=data, capture_output=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        r = None
    if r is None or r.returncode != 0 or not r.stdout:
        raise ValueError('LaTeX cannot read SVG files, and converting this one needs rsvg-convert (librsvg); export it as PDF or PNG')
    return r.stdout


IMAGE_EXTS = ('.png', '.jpg', '.jpeg', '.pdf', '.eps', '.svg')


def save_upload(name, data):
    """Write an added image under figures/ (beside the main file), never over
    another file: returns its path relative to the paper's folder."""
    base = re.sub(r'[^A-Za-z0-9._-]+', '-', os.path.basename(name or '')).strip('-.') or 'image.png'
    stem_, ext = os.path.splitext(base)
    if ext.lower() not in IMAGE_EXTS:
        raise ValueError('only images can be added (%s)' % ', '.join(IMAGE_EXTS))
    # what the file begins with: LaTeX stops at a picture that is none
    begins = {'.png': (b'\x89PNG',), '.jpg': (b'\xff\xd8',), '.jpeg': (b'\xff\xd8',), '.eps': (b'%!', b'\xc5\xd0\xd3\xc6')}.get(ext.lower())
    if (begins and not data.startswith(begins)) or (ext.lower() == '.pdf' and b'%PDF' not in data[:1024]):
        raise ValueError(f'{base} is not a {ext[1:].upper()} file, whatever its name says')
    if ext.lower() == '.svg':
        data, ext = svg_to_pdf(data), '.pdf'
    folder = os.path.join(os.path.dirname(MAIN), 'figures')
    os.makedirs(os.path.join(PAPER, folder), exist_ok=True)
    n, cand = 1, os.path.join(folder, stem_ + ext.lower())
    while os.path.exists(os.path.join(PAPER, cand)):
        n += 1
        cand = os.path.join(folder, '%s-%d%s' % (stem_, n, ext.lower()))
    with open(os.path.join(PAPER, cand), 'xb') as f:
        f.write(data)
    return os.path.normpath(cand)


RECENT_FILE = os.path.join(os.environ.get('XDG_CONFIG_HOME', os.path.expanduser('~/.config')), 'paper-editor', 'recent.json')


def paper_title(path):
    """The \\title of a main file, as plain text (for the list of recent papers)."""
    return title_in(strip_comments(read_path(path))[:200000])


def title_in(text):
    m = re.search(r'\\title\s*(?:\[[^\]]*\])?\s*(?=\{)', text)
    if not m:
        return ''
    try:
        title, _ = group(text, m.end())
    except (IndexError, AssertionError):
        return ''
    return bib_plain(title.replace('\\\\', ' '))[:200]


def recent_papers():
    try:
        data = json.load(open(RECENT_FILE))
    except (OSError, ValueError):
        return []
    out = []
    for e in data.get('recent') or ([{'path': data['last']}] if data.get('last') else []):
        if isinstance(e, dict) and isinstance(e.get('path'), str) and os.path.isfile(e['path']):
            out.append(e)
    return out


def write_recent(last, recent):
    os.makedirs(os.path.dirname(RECENT_FILE), exist_ok=True)
    tmp = RECENT_FILE + '.tmp'
    with open(tmp, 'w') as out:
        json.dump({'last': last, 'recent': recent}, out)
    os.replace(tmp, RECENT_FILE)


def remember_paper(path):
    """The paper just opened goes first in the list of recent papers (ten)."""
    # a scratch copy (a test, an archive unpacked to look at) would push the author's papers out of it
    scratch = os.path.realpath(tempfile.gettempdir()) + os.sep
    if os.path.realpath(path).startswith(scratch) and not os.path.realpath(RECENT_FILE).startswith(scratch):
        return
    try:
        entry = {'path': path, 't': time.time(), 'title': paper_title(path)}
        if not entry['title'] and os.path.normpath(path) == os.path.normpath(os.path.join(PAPER, MAIN)):
            entry['title'] = bib_plain(printed_title().replace('\\\\', ' '))[:200]   # a \\title in an \\input
        rest = [e for e in recent_papers() if os.path.normpath(e['path']) != os.path.normpath(path)]
        write_recent(path, [entry] + rest[:9])
    except OSError:
        pass


def forget_paper(path):
    """Take a paper off the list of recent papers (its files stay).  When it
    was the last one opened, the next one on the list becomes the last."""
    norm = os.path.normpath(path)
    rest = [e for e in recent_papers() if os.path.normpath(e['path']) != norm]
    last = last_paper()
    if last and os.path.normpath(last) == norm:
        last = rest[0]['path'] if rest else None
    write_recent(last, rest)


def browse_dir(path):
    """A folder's subfolders, and its main documents, for the Open window."""
    path = os.path.abspath(os.path.expanduser(path or '~'))
    if not os.path.isdir(path):
        path = os.path.expanduser('~')
    dirs = []
    try:
        with os.scandir(path) as it:
            for e in it:
                if e.name.startswith('.') or e.name in ('node_modules', '__pycache__'):
                    continue
                try:
                    if e.is_dir():
                        dirs.append(e.name)
                except OSError:
                    continue
    except OSError:
        pass
    dirs.sort(key=str.lower)
    has_tex = False
    try:
        has_tex = any(f.endswith('.tex') for f in os.listdir(path))
    except OSError:
        pass
    docs = documents(path) if has_tex else []
    return {'path': path, 'parent': os.path.dirname(path) if os.path.dirname(path) != path else None,
            'home': os.path.expanduser('~'), 'dirs': dirs[:800], 'mains': [d['main'] for d in docs], 'documents': docs}


def external_editor_cmd(path, line=1, col=1):
    """The command that opens path at line and column in the user's editor."""
    cmd = CONFIG.get('external_editor') if trust().allowed() or not trust().shipped_config() else None
    if isinstance(cmd, str) and cmd.strip():
        cmd = cmd.split()
    if not (isinstance(cmd, list) and cmd and all(isinstance(a, str) for a in cmd)):
        if shutil.which('emacsclient'):
            # a running Emacs server takes the file; without one, -a starts Emacs itself
            cmd = ['emacsclient', '-n', '-a', 'emacs', '+{line}:{col}', '{file}']
        elif shutil.which('code'):
            cmd = ['code', '-g', '{file}:{line}:{col}']
        else:
            cmd = ['xdg-open' if sys.platform.startswith('linux') else 'open', '{file}']
    has_file = any('{file}' in a for a in cmd)
    out = [a.replace('{file}', path).replace('{line}', str(line)).replace('{col}', str(col)) for a in cmd]
    return out if has_file else out + [path]


def open_in_editor(name, line=1, col=1):
    """Run the user's editor on a file of the project (detached: the editor
    outlives the request and the server).  Returns an error text or None."""
    full = os.path.join(PAPER, name)
    if not os.path.isfile(full):
        return f'no such file: {name}'
    cmd = external_editor_cmd(os.path.abspath(full), max(1, int(line or 1)), max(1, int(col or 1)))
    try:
        subprocess.Popen(cmd, cwd=PAPER, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)
    except OSError as e:
        return f'could not run {cmd[0]}: {e.strerror or e} (set "external_editor" in .paper-editor/config.json)'
    BUILDER.log(f'opened {name}:{line} in {cmd[0]}')
    return None


NEW_GITIGNORE = '''*.aux
*.bbl
*.blg
*.fdb_latexmk
*.fls
*.log
*.out
*.synctex.gz
*.toc
.paper-editor/cache/
'''


def _git(args, cwd, timeout=600):
    try:
        r = subprocess.run(['git'] + args, cwd=cwd, capture_output=True, text=True, errors='replace', timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, str(e)
    return r.returncode == 0, (r.stderr or r.stdout).strip()


def plain_metadata(v):
    """Metadata typed in the New paper dialog, with the characters LaTeX would
    take for its own escaped: a title with a % commented out its own brace."""
    if isinstance(v, dict):
        return {k: plain_metadata(x) for k, x in v.items()}
    if isinstance(v, list):
        return [plain_metadata(x) for x in v]
    return re.sub(r'\\.|[%&#]', lambda m: m.group(0) if m.group(0)[0] == '\\' else '\\' + m.group(0), v, flags=re.S) if isinstance(v, str) else v


def create_project(req):
    """A new paper folder: main.tex for the venue (\\ifanon switch), sections/,
    references.bib and, if asked, cryptobib (a clone, or a submodule of a new or
    the enclosing Git repository), which features/corefix.py fetches later.  Returns (main file, warnings)."""
    parent = os.path.abspath(os.path.expanduser(str(req.get('parent') or '')))
    name = str(req.get('name') or '').strip()
    target = req.get('venue') or 'article'
    cryptobib = req.get('cryptobib') or 'none'
    if not os.path.isdir(parent) and not os.path.isdir(os.path.dirname(parent)):
        raise ValueError(f'no such folder: {parent}')
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._ -]{0,80}', name) or '..' in name:
        raise ValueError('the folder name may have letters, digits, spaces, dots, dashes and underscores')
    if target not in convert.TARGETS:
        raise ValueError(f'unknown venue {target}')
    if cryptobib not in ('none', 'clone', 'submodule'):
        raise ValueError('cryptobib: none, clone or submodule')
    folder = os.path.join(parent, name)
    if os.path.exists(folder) and (not os.path.isdir(folder) or os.listdir(folder)):
        raise ValueError(f'{folder} already exists and is not empty')
    md = plain_metadata(req.get('metadata') if isinstance(req.get('metadata'), dict) else {})
    warnings = []
    os.makedirs(os.path.join(folder, 'sections'), exist_ok=True)
    for n, text in convert.NEW_SECTIONS.items():
        with open(os.path.join(folder, n), 'w') as f:
            f.write(text)
    with open(os.path.join(folder, 'references.bib'), 'w') as f:
        f.write('% Entries of your own; ' + ('cryptobib/ has the IACR ones (crypto.bib).\n' if cryptobib != 'none' else 'the editor adds the ones it finds on Crossref and arXiv here.\n'))
    if cryptobib == 'submodule':
        inside, _ = _git(['rev-parse', '--show-toplevel'], folder, 30)
        if not inside:
            ok, out = _git(['init'], folder, 60)
            if not ok:
                warnings.append('Could not make a Git repository: ' + out[-300:])
            else:
                with open(os.path.join(folder, '.gitignore'), 'w') as f:
                    f.write(NEW_GITIGNORE)
    bibs = ['references']
    if cryptobib != 'none':        # it takes a minute: the page fetches it once the paper is open
        features.corefix.stand_in(folder, cryptobib)
        bibs = ['cryptobib/abbrev3', 'cryptobib/crypto'] + bibs
    # a new paper keeps one sentence per line from the start
    with open(os.path.join(folder, '.paper-editor.json'), 'w') as f:
        json.dump({'house_rules': {'one_sentence_per_line': True}}, f, indent=2)
        f.write('\n')
    if not class_installed(target):
        warnings.append(convert.install_hint(target))
    main = os.path.join(folder, 'main.tex')
    with open(main, 'w') as f:
        f.write(convert.new_main(md, target, bool(req.get('anonymous')), bibs))
    return main, warnings


def last_paper():
    try:
        last = json.load(open(RECENT_FILE)).get('last')
        return last if last and os.path.isfile(last) else None
    except (OSError, ValueError, AttributeError):
        return None


# The pages open on this server: each polls /api/state with its id and says
# goodbye when it closes.  When the server opens its own window (and not
# --keep-running), it stops once no page is left.
CLIENTS = {}
START = {'pick': False,    # started without a paper: the page opens on the recent papers
         'choose': False}  # started with a folder of several documents: the page asks for one


def works_without_paper(path):
    """What the first screen needs while no paper is open (PAPER is None)."""
    return path.startswith('/static/') or path in (
        '/', '/api/doc', '/api/state', '/api/bye', '/api/keys', '/api/venues', '/api/voices', '/api/recent', '/api/recent/forget', '/api/browse',
        '/api/pick-directory', '/api/new-project', '/api/open-project', '/api/example', '/api/referee/open', '/api/referee/pick', '/api/log')


def start_builder():
    global BUILDER
    if BUILDER is None:
        BUILDER = Builder()


def papers_folder():
    """Where a new paper goes unless the author says otherwise: beside the
    paper open now or the last one, else in ~/papers."""
    at = os.path.join(PAPER, MAIN) if PAPER is not None else last_paper()
    if at and not features.referee.key_of(at):
        folder = os.path.dirname(os.path.dirname(at))
        if os.path.isdir(folder) and not at.startswith(EXAMPLE + os.sep):
            return folder
    return os.path.join(os.path.expanduser('~'), 'papers')


# the paper a newcomer can look at: a copy, so that anything may be tried in it
EXAMPLE = os.path.join(os.environ.get('XDG_DATA_HOME', os.path.expanduser('~/.local/share')), 'paper-editor', 'example-paper')


def example_paper():
    if not os.path.isfile(os.path.join(EXAMPLE, 'main.tex')):
        shutil.copytree(os.path.join(HERE, 'docs', 'demo-paper'), EXAMPLE, dirs_exist_ok=True, ignore=shutil.ignore_patterns('.paper-editor', 'main.pdf'))
    return EXAMPLE
LIFE = {'last': time.time(), 'seen': False}


def watch_clients(srv):
    tick = time.time()
    while True:
        time.sleep(1)
        now = time.time()
        # the computer slept (or the clock was set): the pages slept too and
        # were not gone; count their silence from now, not from before
        if now - tick > 30 or now < tick:
            for c in CLIENTS:
                CLIENTS[c] = now
            LIFE['last'] = now
            print(time.strftime('%H:%M:%S'), 'woke after %.0f s: keeping the open pages' % (now - tick), flush=True)
        tick = now
        # a page not heard from for long is gone (a throttled background
        # window still polls about once a minute)
        for c, t in list(CLIENTS.items()):
            if now - t > 900:
                CLIENTS.pop(c, None)
        if not LIFE['seen'] or CLIENTS or now - LIFE['last'] < 5:
            continue
        # never in the middle of a build: a cut-off LaTeX run leaves a damaged .aux
        if BUILDER and (BUILDER.state.get('state') == 'running' or BUILDER.wanted.is_set()):
            continue
        if not features.running.may_end():      # a second start opens a window here
            continue
        print('the editor window was closed: stopping', flush=True)
        srv.shutdown()
        return


def run_folder(path, root):
    """The folder LaTeX is run in: the main file's own, or the folder above it
    (inside the project) from which every file it \\inputs is found, for a
    paper that is built as latexmk paper/main.tex."""
    own = os.path.dirname(path)
    try:
        names = [m.group(1).strip() for m in INPUT_RE.finditer(strip_comments(read_path(path)))]
    except OSError:
        return own
    names = [n for n in names if n and '\\' not in n]
    there = lambda d, n: any(os.path.isfile(os.path.join(d, n + e)) for e in ('', '.tex'))
    d = own
    while root and any(not there(own, n) for n in names) and d != root and os.path.dirname(d) != d:
        d = os.path.dirname(d)
        if all(there(d, n) for n in names):
            return d
    return own


def open_paper(path, cwd=None, state=None):
    """Point the editor at a main file (path relative to PAPER or absolute)."""
    global PAPER, MAIN, ROOT, STATE, CACHE, CONFIG, VOICES
    path = os.path.abspath(path)
    r = subprocess.run(['git', 'rev-parse', '--show-toplevel'], cwd=os.path.dirname(path),
                       capture_output=True, text=True, errors='replace')
    root = r.stdout.strip() if r.returncode == 0 and not features.referee.key_of(path) else ''
    PAPER = os.path.abspath(cwd) if cwd else run_folder(path, root)
    MAIN = os.path.relpath(path, PAPER)
    ROOT = root or PAPER
    STATE = os.path.abspath(state) if state else os.path.join(os.path.dirname(path), '.paper-editor')
    CACHE = os.path.join(STATE, 'cache')
    CONFIG = json.loads(json.dumps(DEFAULT_CONFIG))
    for cfg in (os.path.join(os.path.dirname(path), '.paper-editor.json'), os.path.join(STATE, 'config.json')):
        if os.path.exists(cfg):
            for k, v in json.load(open(cfg)).items():
                # a file that sets one house rule keeps the defaults of the others
                if k == 'house_rules' and isinstance(v, dict):
                    CONFIG[k] = {**CONFIG[k], **v}
                else:
                    CONFIG[k] = v
    _bib.update(entries=None, stamp=None)
    features.textfiles.bring_back()
    remember_paper(path)
    features.running.opened()


def load_token():
    """The key a page sends with every write: kept beside the list of recent
    papers (one for the user, not one per paper), so that a page left open
    across a restart of the editor can still save, also after it switched to
    another paper (a key per paper refused every write and the recent list)."""
    global TOKEN
    p = os.path.join(os.path.dirname(RECENT_FILE), 'token')
    try:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        # the first time: the key the paper's cache had (a page open on it now keeps working)
        old = os.path.join(CACHE, 'token') if CACHE else ''
        if not os.path.exists(p) and os.path.isfile(old):
            shutil.copyfile(old, p)
            os.chmod(p, 0o600)
    except OSError:
        pass
    try:
        with open(p) as f:
            t = f.read().strip()
        if re.fullmatch(r'[0-9a-f]{32}', t):
            TOKEN = t
            return
    except OSError:
        pass
    try:
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w') as f:
            f.write(TOKEN)
    except OSError:
        pass        # a new key at every start, then


def ensure_state():
    """Create <project>/.paper-editor; generated data stays untracked."""
    os.makedirs(CACHE, exist_ok=True)
    gi = os.path.join(STATE, '.gitignore')
    if not os.path.exists(gi):
        with open(gi, 'w') as f:
            f.write('# written by paper-editor: generated data is not worth tracking\ncache/\nhistory/\ndebug/\n')
    else:
        with open(gi) as f:
            lines = f.read().splitlines()
        missing = [name for name in ('cache/', 'history/', 'debug/') if name not in lines]
        if missing:
            with open(gi, 'a') as f:
                f.write(('' if not lines or lines[-1] == '' else '\n') + '\n'.join(missing) + '\n')


# ------------------------------------------------------------------ save history
#
# Every save keeps the text it replaced and the text it wrote, so that any
# earlier version can be brought back: <state>/history/blobs/<sha1> (each
# text once) and <state>/history/log.jsonl, one line per file saved:
# {"batch", "t", "name", "before", "after"}.  A batch is one press of Save.

HISTORY_KEEP = 3000          # log lines kept; texts no line refers to are deleted
_history_lock = threading.Lock()


def history_dir():
    return os.path.join(STATE, 'history')


# Every version of a file the page was given, by hash: edits made on one of
# them can later be merged with the file as it is on disk (a draft kept from
# before a restart, a file changed by another program).  Kept 60 days.
BASES_KEEP = 60 * 86400


def base_put(text):
    try:
        d = os.path.join(CACHE, 'bases')
        os.makedirs(d, exist_ok=True)
        p = os.path.join(d, sha(text))
        if os.path.exists(p):
            os.utime(p)
            return
        tmp = p + '.tmp'
        with open(tmp, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
        os.replace(tmp, p)
        now = time.time()
        for b in os.listdir(d):
            q = os.path.join(d, b)
            if now - os.path.getmtime(q) > BASES_KEEP:
                os.unlink(q)
    except OSError:
        pass


def base_get(h):
    if not re.fullmatch(r'[0-9a-f]{40}', h or ''):
        return None
    for p in (os.path.join(CACHE, 'bases', h), os.path.join(history_dir(), 'blobs', h)):
        if os.path.exists(p):
            with open(p, encoding='utf-8', newline='') as f:
                return f.read()
    return None


def merge3(mine, base, disk):
    """Three-way merge of the page's edits and the file on disk (git merge-file).

    Returns (merged text or None, the lines of the file on disk where both
    changed the same place)."""
    with tempfile.TemporaryDirectory() as tmp:
        paths = []
        for n, t in (('mine', mine), ('base', base), ('disk', disk)):
            paths.append(os.path.join(tmp, n))
            with open(paths[-1], 'w', encoding='utf-8', newline='') as f:
                f.write(t)
        r = subprocess.run(['git', 'merge-file', '-p', '-L', 'mine', '-L', 'base', '-L', 'disk'] + paths,
                           capture_output=True)
    if r.returncode < 0 or r.returncode > 127:
        raise RuntimeError((r.stderr or b'').decode(errors='replace').strip() or 'git merge-file failed')
    out = r.stdout.decode('utf-8', errors='replace')
    if r.returncode == 0:
        return out, []
    # the line on disk where each conflict starts
    lines, where, line, part = out.splitlines(), [], 1, None
    for x in lines:
        if x.startswith('<<<<<<< mine'):
            part = 'mine'
            where.append(line)
        elif part == 'mine' and x.startswith('||||||| base'):
            part = 'base'     # merge.conflictStyle diff3
        elif part in ('mine', 'base') and x.startswith('======='):
            part = 'disk'
        elif part == 'disk' and x.startswith('>>>>>>> disk'):
            part = None
        elif part not in ('mine', 'base'):
            line += 1
    return None, where


def history_put(text):
    h = sha(text)
    d = os.path.join(history_dir(), 'blobs')
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, h)
    if not os.path.exists(p):
        tmp = p + '.tmp'
        with open(tmp, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
        os.replace(tmp, p)
    return h


def history_get(h):
    if not re.fullmatch(r'[0-9a-f]{40}', h or ''):
        return None
    p = os.path.join(history_dir(), 'blobs', h)
    if not os.path.exists(p):
        return None
    with open(p, encoding='utf-8', newline='') as f:
        return f.read()


def history_entries():
    p = os.path.join(history_dir(), 'log.jsonl')
    out = []
    if os.path.exists(p):
        with open(p, encoding='utf-8') as f:
            for line in f:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue          # a line cut short by a crash: skip it
                if isinstance(e, dict) and e.get('name') and e.get('before') and e.get('after'):
                    out.append(e)
    return out


def history_record(batch, name, before, after, clash=None):
    """Keep both texts of a save; called before the file is written.  clash: no
    save, but the two versions of a file that two people changed (features/
    settle.py), before: that of the co-author named, after: the one made here."""
    with _history_lock:
        entry = {'batch': str(batch or secrets.token_hex(6))[:40], 't': time.time(), 'name': name,
                 'before': history_put(before), 'after': history_put(after), **({'clash': clash} if clash else {})}
        os.makedirs(history_dir(), exist_ok=True)
        log = os.path.join(history_dir(), 'log.jsonl')
        with open(log, 'a', encoding='utf-8') as f:
            f.write(json.dumps(entry) + '\n')
            f.flush()
            os.fsync(f.fileno())
        entries = history_entries()
        if len(entries) > HISTORY_KEEP:
            keep = entries[-HISTORY_KEEP:]
            tmp = log + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                f.writelines(json.dumps(e) + '\n' for e in keep)
            os.replace(tmp, log)
            used = {e['before'] for e in keep} | {e['after'] for e in keep}
            d = os.path.join(history_dir(), 'blobs')
            for b in os.listdir(d):
                if b not in used:
                    os.unlink(os.path.join(d, b))


def history_delete(batch=None):
    """Discard a save batch, or all save snapshots; never touches paper files.

    Retained content blobs are garbage-collected after the log is updated.
    Serialize with history_record so a concurrent save cannot be lost.
    """
    with _history_lock:
        entries = history_entries()
        keep = [e for e in entries if e['batch'] != batch] if batch is not None else []
        removed = len(entries) - len(keep)
        if not removed:
            return 0
        directory = history_dir()
        os.makedirs(directory, exist_ok=True)
        log = os.path.join(directory, 'log.jsonl')
        tmp = log + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as out:
            out.writelines(json.dumps(e) + '\n' for e in keep)
        os.replace(tmp, log)
        used = {e['before'] for e in keep} | {e['after'] for e in keep}
        blobs = os.path.join(directory, 'blobs')
        if os.path.isdir(blobs):
            for name in os.listdir(blobs):
                if name not in used and re.fullmatch(r'[0-9a-f]{40}', name):
                    os.unlink(os.path.join(blobs, name))
        return removed


def history_list(limit=300):
    """The saves, newest first: {batch, t, files: [{name, before, after}]}."""
    batches = {}
    order = []
    for e in history_entries():
        b = batches.get(e['batch'])
        if b is None:
            b = batches[e['batch']] = {'batch': e['batch'], 't': e['t'], 'files': []}
            order.append(b)
        b['files'].append({'name': e['name'], 'before': e['before'], 'after': e['after']})
        if e.get('clash'):
            b['clash'] = e['clash']
        b['t'] = max(b['t'], e['t'])
    return order[::-1][:limit]


# The app window's address.  On Wayland, Chrome ignores --class and names an
# app window after its host and profile (chrome-<host>__-Default): a host of
# its own and a profile of its own give a name that is the same on every
# port, which the desktop entry's StartupWMClass matches, so the window shows
# under the editor's own icon and name in the dock (not as "run").
APP_HOST = 'paper-reviewer.localhost'
APP_WAYLAND_ID = 'chrome-' + APP_HOST + '__-Default'


def app_profile():
    base = os.environ.get('XDG_CONFIG_HOME', os.path.expanduser('~/.config'))
    return os.path.join(base, 'paper-editor', 'chrome-profile')


def carry_zoom(profile=None, sources=None):
    """The app window's profile starts at 100%: give it the zoom the editor
    had in the user's own Chrome (for 127.0.0.1), once.  Only while that
    profile is not running (Chrome writes its preferences back on exit)."""
    profile = profile or app_profile()
    prefs = os.path.join(profile, 'Default', 'Preferences')
    if os.path.lexists(os.path.join(profile, 'SingletonLock')):
        return None
    try:
        mine = json.load(open(prefs, encoding='utf-8')) if os.path.isfile(prefs) else {}
    except (OSError, ValueError):
        return None
    zooms = mine.setdefault('partition', {}).setdefault('per_host_zoom_levels', {}).setdefault('x', {})
    if APP_HOST in zooms:
        return None
    base = os.environ.get('XDG_CONFIG_HOME', os.path.expanduser('~/.config'))
    sources = sources or [os.path.join(base, d, 'Default', 'Preferences') for d in ('google-chrome', 'chromium', 'google-chrome-beta')]
    for src in sources:
        try:
            theirs = json.load(open(src, encoding='utf-8'))
        except (OSError, ValueError):
            continue
        for hosts in ((theirs.get('partition') or {}).get('per_host_zoom_levels') or {}).values():
            entry = hosts.get('127.0.0.1') or hosts.get('localhost')
            if isinstance(entry, dict) and isinstance(entry.get('zoom_level'), (int, float)):
                zooms[APP_HOST] = dict(entry)
                os.makedirs(os.path.dirname(prefs), exist_ok=True)
                tmp = prefs + '.editor.tmp'
                with open(tmp, 'w', encoding='utf-8') as out:
                    json.dump(mine, out)
                os.replace(tmp, prefs)
                return entry['zoom_level']
    return None


def chrome_zoom_level():
    """The zoom the editor has in the Chrome app window (else in the user's
    own Chrome, for 127.0.0.1), as a Chrome zoom level (0 is 100%), or None."""
    base = os.environ.get('XDG_CONFIG_HOME', os.path.expanduser('~/.config'))
    sources = [(os.path.join(app_profile(), 'Default', 'Preferences'), (APP_HOST,))]
    sources += [(os.path.join(base, d, 'Default', 'Preferences'), ('127.0.0.1', 'localhost'))
                for d in ('google-chrome', 'chromium', 'google-chrome-beta')]
    for prefs, hosts in sources:
        try:
            data = json.load(open(prefs, encoding='utf-8'))
        except (OSError, ValueError):
            continue
        for zooms in ((data.get('partition') or {}).get('per_host_zoom_levels') or {}).values():
            for host in hosts:
                entry = zooms.get(host)
                if isinstance(entry, dict) and isinstance(entry.get('zoom_level'), (int, float)):
                    return entry['zoom_level']
    return None


def electron_binary():
    """The Electron of shell/ (npm install there), or None."""
    dist = os.path.join(HERE, 'shell', 'node_modules', 'electron', 'dist')
    for name in ('electron', 'electron.exe', os.path.join('Electron.app', 'Contents', 'MacOS', 'Electron')):
        if os.path.isfile(os.path.join(dist, name)):
            return os.path.join(dist, name)
    return None


def open_browser(url, browser):
    if browser == 'electron':
        # the default: a window in which every key reaches the page (Chrome
        # keeps Ctrl+W, Ctrl+Tab and others for itself)
        found = electron_binary()
        if found:
            app_url = url.replace('://127.0.0.1:', '://' + APP_HOST + ':', 1)
            zoom = chrome_zoom_level()
            refresh_desktop_entry()
            subprocess.Popen([found, os.path.join(HERE, 'shell'), app_url]
                             + ([f'--chrome-zoom={zoom}'] if zoom is not None else []),
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        print('Electron is not installed (run: npm install --prefix shell, then node shell/node_modules/electron/install.js '
              'if npm skipped the download); opening the Chrome app window.', flush=True)
        browser = 'chrome-app'
    if browser in ('chrome', 'chrome-app'):
        executables = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']
        if sys.platform == 'darwin':
            executables += [
                '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
                '/Applications/Chromium.app/Contents/MacOS/Chromium',
            ]
        elif os.name == 'nt':
            for root in (os.environ.get('PROGRAMFILES'), os.environ.get('PROGRAMFILES(X86)'), os.environ.get('LOCALAPPDATA')):
                if root:
                    executables += [
                        os.path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
                        os.path.join(root, 'Chromium', 'Application', 'chrome.exe'),
                    ]
        for executable in executables:
            found = executable if os.path.isfile(executable) else shutil.which(executable)
            if found:
                if browser == 'chrome-app':
                    # --class names the window on X11; on Wayland the host and
                    # the profile do (APP_WAYLAND_ID).  A profile of its own also
                    # keeps the window out of a Chrome already running.
                    app_url = url.replace('://127.0.0.1:', '://' + APP_HOST + ':', 1)
                    refresh_desktop_entry()
                    os.makedirs(app_profile(), exist_ok=True)
                    try:
                        carry_zoom()
                    except Exception:      # a nicety: never stop the window opening
                        pass
                    subprocess.Popen([found, '--app=' + app_url, '--class=crypto-paper-reviewer',
                                      '--user-data-dir=' + app_profile(), '--no-first-run',
                                      '--no-default-browser-check'],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                else:
                    webbrowser.BackgroundBrowser(found).open(url)
                return
        print('Chrome/Chromium was not found; opening the system browser.', flush=True)
    webbrowser.open(url)




def desktop_entry_text(run):
    return ('[Desktop Entry]\nType=Application\nName=Crypto Paper Reviewer\n'
            'Comment=Read, listen to and edit a LaTeX paper\n'
            f'Exec="{run}" %f\nIcon=crypto-paper-reviewer\nTerminal=false\n'
            'Categories=Office;\nMimeType=text/x-tex;\n'
            'StartupWMClass=crypto-paper-reviewer\nStartupNotify=false\n')


def x11_alias_text(run):
    # The Electron window (its desktopName, and --class on X11) matches the
    # main entry; a hidden entry gives the Chrome app window the same icon.
    return ('[Desktop Entry]\nType=Application\nName=Crypto Paper Reviewer\n'
            f'Exec="{run}" %f\nIcon=crypto-paper-reviewer\nTerminal=false\nNoDisplay=true\n'
            f'StartupWMClass={APP_WAYLAND_ID}\n')


def refresh_desktop_entry():
    """An entry installed by an older version names the window as Wayland
    never does: bring it up to date (only if it is installed)."""
    data = os.environ.get('XDG_DATA_HOME', os.path.expanduser('~/.local/share'))
    entry = os.path.join(data, 'applications', 'crypto-paper-reviewer.desktop')
    try:
        if os.path.isfile(entry) and read_path(entry) != desktop_entry_text(os.path.join(HERE, 'run')):
            install_desktop(quiet=True)
    except OSError:
        pass


def install_desktop(quiet=False):
    """An entry in the applications menu that runs ./run (the last paper, else a folder chooser)."""
    data = os.environ.get('XDG_DATA_HOME', os.path.expanduser('~/.local/share'))
    icon = os.path.join(data, 'icons', 'hicolor', 'scalable', 'apps', 'crypto-paper-reviewer.svg')
    entry = os.path.join(data, 'applications', 'crypto-paper-reviewer.desktop')
    os.makedirs(os.path.dirname(icon), exist_ok=True)
    os.makedirs(os.path.dirname(entry), exist_ok=True)
    shutil.copyfile(os.path.join(STATIC, 'icon.svg'), icon)
    run = os.path.join(HERE, 'run')
    with open(entry, 'w') as out:
        out.write(desktop_entry_text(run))
    with open(os.path.join(os.path.dirname(entry), 'crypto-paper-reviewer-x11.desktop'), 'w') as out:
        out.write(x11_alias_text(run))
    for cmd in (['update-desktop-database', os.path.dirname(entry)], ['gtk-update-icon-cache', '-q', os.path.join(data, 'icons', 'hicolor')]):
        if shutil.which(cmd[0]):
            subprocess.run(cmd, capture_output=True)
    if not quiet:
        print(f'added {entry}')
    return 0


def choose_directory(title='Open paper directory'):
    """The folder chosen in the system's own dialog, None when it was closed;
    LookupError when there is no such dialog (PE_NO_FILE_DIALOG: the tests)."""
    commands = []
    if sys.platform == 'darwin':
        commands.append(['osascript', '-e', f'POSIX path of (choose folder with prompt "{title}")'])
    elif os.name == 'nt':
        script = ('Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; '
                  'if ($d.ShowDialog() -eq "OK") { $d.SelectedPath }')
        commands.append(['powershell', '-NoProfile', '-Command', script])
    else:
        commands += [
            ['zenity', '--file-selection', '--directory', f'--title={title}'],
            ['kdialog', '--getexistingdirectory', os.path.expanduser('~')],
        ]
    for command in commands:
        if not shutil.which(command[0]) or os.environ.get('PE_NO_FILE_DIALOG'):
            continue
        try:
            result = subprocess.run(command, capture_output=True, text=True, errors='replace', timeout=300)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if result.returncode == 0 and result.stdout.strip():
            return os.path.abspath(result.stdout.strip())
        if 'display' not in result.stderr:
            return None          # closed without a choice: no second window
    raise LookupError('this computer has no window to choose a folder with')


@contextlib.contextmanager
def folder_lock(wait=5):
    """One save at a time in the folder of the paper, also when the program was
    started twice: between the look at the file and its writing no other one
    writes it.  The folder itself is locked, so no file is made.  A lock that
    does not come (a file system without them, a program that hangs) does not
    hold up the save."""
    fd = None
    try:
        import fcntl
        fd = os.open(PAPER, os.O_RDONLY)
        until = time.time() + wait
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.time() > until:
                    break
                time.sleep(.01)
    except (ImportError, OSError, TypeError):
        pass
    try:
        yield
    finally:
        if fd is not None:
            os.close(fd)


def main():
    ap = argparse.ArgumentParser(description='A local reading editor for a LaTeX paper.')
    ap.add_argument('path', nargs='?', help='a project folder, its main .tex file, or a PDF to review '
                    '(default: the first screen, with the recent papers)')
    ap.add_argument('--main', help='the main file, when the folder has several documents')
    ap.add_argument('--cwd', help='the directory LaTeX runs in (default: the main file\'s directory)')
    ap.add_argument('--state', help='where to keep settings and caches (default: <project>/.paper-editor)')
    ap.add_argument('--port', type=int, help='port (default: the one this paper had last, else 8765, or a free one when it is taken)')
    ap.add_argument('--browser', choices=('electron', 'chrome-app', 'chrome', 'system'), default='electron',
                    help='browser to open (default: the Electron window in shell/, after npm install --prefix shell, '
                    'else the standalone Chrome app window)')
    ap.add_argument('--no-open', action='store_true', help='do not open a browser')
    ap.add_argument('--keep-running', action='store_true',
                    help='keep the server running when its window is closed (the default with --no-open)')
    ap.add_argument('--install-desktop', action='store_true',
                    help='add the editor to the applications menu (Linux, freedesktop), then exit')
    args = ap.parse_args()
    if args.install_desktop:
        return install_desktop()
    if os.environ.get('PE_REEXEC') and os.environ.get('PE_PAPER'):
        # restarted for new code: the paper open at that moment, as it was open
        args.path, args.main = os.environ.pop('PE_PAPER'), None
        args.cwd, args.state = os.environ.pop('PE_CWD', None), os.environ.pop('PE_STATE', None)
    if not args.path:
        # the last paper is loaded behind the first screen (recent papers, Open,
        # New paper); with none, the page shows the first screen alone
        START['pick'] = bool(last_paper())
        args.path = last_paper()
    path = os.path.abspath(os.path.expanduser(args.path)) if args.path else None
    if path is None:
        return serve(args, ap)
    if not os.path.exists(path):
        ap.error(f'{args.path}: no such file or folder')
    if path.lower().endswith('.pdf') and os.path.isfile(path):
        try:
            path = features.referee.folder_of(path)      # read and reviewed, without a source
        except (features.referee.RefereeError, OSError) as e:
            ap.error(str(e))
    if os.path.isdir(path):
        if args.main:
            mains = [args.main]
            if not os.path.isfile(os.path.join(path, args.main)):
                found = find_mains(path)
                ap.error(f'--main {args.main}: no such file in {args.path}'
                         + (f' (documents there: {", ".join(found)})' if found else ''))
        else:
            mains = [d['main'] for d in documents(path)]
        if not mains:
            tex = sorted(f for f in os.listdir(path) if f.endswith('.tex'))
            if not tex:
                ap.error(f'{args.path}: no .tex files in this folder; give the folder that holds the main file, '
                         'or the main .tex file itself')
            ap.error(f'{args.path}: none of its .tex files ({", ".join(tex[:8])}{", ..." if len(tex) > 8 else ""}) '
                     'is a whole document: no \\documentclass and \\begin{document}, directly or through '
                     '\\input. Give the main file: ./run <folder>/<main>.tex, or --main <file>')
        if len(mains) > 1 and not args.main:
            print(f'documents in {args.path}: {", ".join(mains)}; opening {mains[0]} (the page asks which one; or give --main)')
            START['choose'] = not os.environ.get('PE_REEXEC')
        path = os.path.join(path, mains[0])
    elif not path.endswith('.tex'):
        ap.error(f'{args.path}: not a .tex file, a PDF or a folder')
    if not (args.port or args.no_open or args.keep_running or args.cwd or args.state):
        port = features.running.open_at(path)
        if port:
            url = f'http://127.0.0.1:{port}/'
            print(f'{path} is open already: another window of the same program, on {url}', flush=True)
            open_browser(url, args.browser)
            return 0
    open_paper(path, args.cwd, args.state)
    ensure_state()
    serve(args, ap)


# (the tests take another one: the user's own editor may be on it)
FIRST_PORT = int(os.environ.get('PE_FIRST_PORT') or 8765)


def serve(args, ap):
    load_token()
    if PAPER is not None:
        start_builder()
        threading.Thread(target=bib_entries, daemon=True).start()   # index the .bib files now, not at the first search
    # the port this paper had, else the usual one, else a free one
    had = features.running.ports_of(os.path.join(PAPER, MAIN)) if PAPER is not None else []
    for port in [args.port] if args.port else [*had, FIRST_PORT, 0]:
        try:
            srv = http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler)
            break
        except OSError as e:
            if args.port:
                ap.error(f'--port {args.port}: cannot listen there ({e.strerror or e}); leave out --port to take a free one')
            if not port:
                raise
    port = srv.server_address[1]
    features.running.note(port, bool(args.port))
    url = f'http://127.0.0.1:{port}/'
    if not args.no_open and not args.keep_running:
        threading.Thread(target=watch_clients, args=(srv,), daemon=True).start()
    print(f'Crypto Paper Reviewer{" for " + os.path.join(PAPER, MAIN) if PAPER is not None else ""} on {url}  (Ctrl+C to stop)', flush=True)
    # the first page load's slow parts (the PDF's text, the bibliography
    # index) are read while the window opens, not when it asks
    def warm():
        if PAPER is None:
            return
        try:
            doc_payload()
            bib_entries()
        except Exception:
            pass
    threading.Thread(target=warm, daemon=True).start()
    # a restart after a change of the editor's code: the window is already open
    reexec = os.environ.pop('PE_REEXEC', None)
    if not args.no_open and not reexec:
        threading.Thread(target=open_browser, args=(url, args.browser), daemon=True).start()
    if not os.environ.get('PE_NO_RELOAD'):
        threading.Thread(target=watch_own_code, args=(port,), daemon=True).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        features.running.gone()


features.load(sys.modules[__name__])

if __name__ == '__main__':
    sys.exit(main())
