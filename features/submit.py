"""The check before a submission, and the source archive.

The rules of the venues are data: submission-venues.json beside this file, and
the user's own changes in submission-venues.json beside the list of recent
papers.  The page sends the texts not saved yet and the ranges of each file
that this version of the paper leaves out; everything else is read from the
last build (.pdf, .log, .synctex.gz, .fls, .aux).  Nothing here writes to the
paper: the archive goes to .paper-editor/submission/.
"""
import datetime
import functools
import hashlib
import html
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import unicodedata
import zipfile
import zlib

import convert
from . import anonymous, textfiles, widths

server = None           # set by features.load
SHIPPED = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'submission-venues.json')
LOCK = threading.Lock()
JOBS = {}               # state folder and main file -> the archive being made, or the last one
CHECKING = {}           # the same -> [step, of how many] of a check that runs
TIMEOUT = 600
PRIVATE = {'comments.jsonl', 'easycrypt-links.json', '.paper-editor.json'}     # the editor's own, never sent to a venue
PARTS = {'references', 'appendices', 'acknowledgements', 'ethics', 'open-science', 'ai'}


# ------------------------------------------------------------ the venues

def own_file():
    return os.path.join(os.path.dirname(server.RECENT_FILE), 'submission-venues.json')


def check_rules(v):
    """What is wrong with the rules of a venue, or ''."""
    if not isinstance(v, dict):
        return 'the rules must be an object, { … }'
    text = lambda k, most=400: isinstance(v.get(k, ''), str) and len(v.get(k, '')) <= most
    strings = lambda k: isinstance(v.get(k, []), list) and all(isinstance(x, str) and len(x) <= 1000 for x in v.get(k, []))
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,60}', str(v.get('id', ''))):
        return '"id" must be small letters, digits and hyphens'
    if not text('name') or not v.get('name', '').strip():
        return '"name" is missing'
    for k in ('source', 'read', 'style', 'paper'):
        if not text(k):
            return f'"{k}" must be a text'
    if v.get('source') and not re.match(r'https?://', v['source']):
        return '"source" must be a web address'
    if v.get('paper', '') not in ('', 'a4', 'letter'):
        return '"paper" must be "a4" or "letter"'
    for k in ('classes', 'options', 'sections', 'recommended_sections', 'not_counted', 'unconfirmed', 'notes'):
        if not strings(k):
            return f'"{k}" must be a list of texts, [ … ]'
    bad = [p for p in v.get('not_counted', []) if p not in PARTS]
    if bad:
        return f'"not_counted" knows {", ".join(sorted(PARTS))}, not "{bad[0]}"'
    for k in ('pages', 'total_pages'):
        if v.get(k) is not None and (not isinstance(v[k], int) or isinstance(v[k], bool) or not 0 < v[k] < 10000):
            return f'"{k}" must be a number of pages, or null for no limit'
    for k in ('anonymous', 'page_numbers', 'line_numbers', 'strict_layout'):
        if not isinstance(v.get(k, False), bool):
            return f'"{k}" must be true or false'
    return ''


def read_json(path):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def own_venues():
    data = read_json(own_file())
    got = data.get('venues') if isinstance(data, dict) else None
    return [v for v in got if not check_rules(v)] if isinstance(got, list) else []


def venues():
    """Every venue: the shipped ones, each replaced by the user's own of the
    same id, then those the user added."""
    own = {v['id']: v for v in own_venues()}
    out = []
    for v in read_json(SHIPPED)['venues']:
        out.append({**own.pop(v['id']), 'own': 'changed'} if v['id'] in own else {**v, 'own': ''})
    return out + [{**v, 'own': 'added'} for v in own.values()]


def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
        f.write('\n')
    os.replace(path + '.tmp', path)


def post_venue(handler, req):
    """Keep the user's rules of a venue; {"id", "reset": true} drops them."""
    if os.path.exists(own_file()) and not isinstance(read_json(own_file()), dict):
        return handler.send(409, {'error': f'{own_file()} cannot be read: correct or remove it first'})
    rules = req.get('rules')
    if req.get('reset'):
        gone = str(req.get('id', ''))
        kept = [v for v in own_venues() if v['id'] != gone]
    else:
        wrong = check_rules(rules)
        if wrong:
            return handler.send(400, {'error': wrong})
        rules = {k: v for k, v in rules.items() if k != 'own'}
        kept = [v for v in own_venues() if v['id'] != rules['id']] + [rules]
    write_json(own_file(), {'venues': kept})
    return handler.send(200, {'venues': venues()})


# --------------------------------------------------- the choices for a paper

def settings():
    d = read_json(os.path.join(server.STATE, 'submission.json'))
    d = d if isinstance(d, dict) else {}
    strings = lambda v: [x for x in v if isinstance(x, str) and 0 < len(x) <= 400][:2000] if isinstance(v, list) else []
    return {'venue': d.get('venue') if isinstance(d.get('venue'), str) else '',
            'names': strings(d.get('names')), 'ignored': strings(d.get('ignored')),
            'strip': d.get('strip') is not False, 'bib': d.get('bib') is not False}


def post_settings(handler, req):
    now = settings()
    now.update({k: req[k] for k in now if k in req and isinstance(req[k], type(now[k]))})
    server.ensure_state()
    write_json(os.path.join(server.STATE, 'submission.json'), now)
    return handler.send(200, settings())


# --------------------------------------------------------- reading a source

CODE_ENVS = r'lstlisting|verbatim\*?|Verbatim\*?|BVerbatim|LVerbatim|minted|comment|filecontents\*?'
SCAN = re.compile(r'\\begin\s*\{(?P<env>' + CODE_ENVS + r')\}'
                  r'|\\(?:verb\*?|lstinline\s*(?:\[[^\]]*\])?|mintinline\s*(?:\[[^\]]*\])?\{[^}]*\})(?P<d>[^\sA-Za-z{*])[^\n]*?(?P=d)'
                  r'|\\(?:url|path|nolinkurl|href)\s*\{[^{}\n]*\}'
                  r'|\\.|(?P<comment>%[^\n]*)', re.S)


def pieces(text):
    """(kind, start, end) of what is not plain LaTeX: 'comment' (from the % to
    the end of the line), 'hidden' (a comment environment) and 'code'."""
    k = 0
    while True:
        m = SCAN.search(text, k)
        if not m:
            return
        k = m.end()
        if m.group('comment') is not None:
            yield 'comment', m.start(), m.end()
        elif m.group('env'):
            e = re.compile(r'\\end\s*\{' + re.escape(m.group('env')) + r'\}').search(text, k)
            k = e.end() if e else len(text)
            yield 'hidden' if m.group('env') == 'comment' else 'code', m.start(), k
        elif m.group('d'):
            yield 'code', m.start(), m.end()


def blank(text, ranges):
    """The text with the ranges as spaces, so that every offset stays."""
    out, at = [], 0
    for a, b in sorted(ranges):
        a = max(a, at)
        if b > a:
            out += [text[at:a], re.sub(r'[^\n]', ' ', text[a:b])]
            at = b
    return ''.join(out) + text[at:]


def after_end(text):
    """Where the text after \\end{document} starts (nothing there is printed)."""
    m = re.search(r'\\end\s*\{document\}', blank(text, [(a, b) for _, a, b in pieces(text)]))
    return m.end() if m else len(text)


class Paper:
    """The texts of the paper: raw, `live` (what this version prints: without
    comments and left out branches) and `tex` (live, without code listings)."""

    def __init__(self, changed=None, out=None):
        self.files = server.paper_files()
        self.changed = changed or {}
        self.raw = {n: self.changed.get(n, None) if n in self.changed else server.read(n) for n in self.files}
        for n in self.changed:           # a file made in the editor, not saved yet
            if n not in self.raw:
                self.files.append(n)
                self.raw[n] = self.changed[n]
        self.live, self.tex, self.comments = {}, {}, {}
        for n, t in self.raw.items():
            end = after_end(t)
            left = [(units_to(t, a), units_to(t, b)) for a, b in (out or {}).get(n, [])] + [(end, len(t))]
            p = list(pieces(t))
            self.comments[n] = [(a, b) for k, a, b in p if k == 'comment']
            self.live[n] = blank(t, left + [(a, b) for k, a, b in p if k != 'code'])
            self.tex[n] = blank(self.live[n], [(a, b) for k, a, b in p if k == 'code'])

    def place(self, name, a, b=None):
        t = self.raw[name]
        return {'file': name, 'line': t.count('\n', 0, a) + 1, 'at': units(t, a), 'end': units(t, a if b is None else b)}

    def find(self, pattern, which='tex', flags=0):
        r = re.compile(pattern, flags)
        for n in self.files:
            for m in r.finditer(getattr(self, which)[n]):
                yield n, m

    def resolve(self, arg):
        f = server.resolve_input(arg)
        if f is None:
            f = next((c for c in (arg, arg + '.tex') if c in self.raw), None)
        return f if f in self.raw else None


def units(text, i):
    """JavaScript counts in UTF-16 units, Python in code points."""
    return len(text[:i].encode('utf-16-le', 'surrogatepass')) // 2


def units_to(text, u):
    if text.isascii():
        return min(u, len(text))
    return len(text.encode('utf-16-le', 'surrogatepass')[:2 * u].decode('utf-16-le', 'ignore'))


# ------------------------------------------------------------ the page count

NAMED = [('acknowledgements', r'acknowledge?ments?|funding'), ('ethics', r'ethic'),
         ('open-science', r'open.?science|data availability|availability of (?:data|code|artifacts?)'),
         ('ai', r'\bAI\b|generative|language models? usage')]
SECTION = re.compile(r'\\(chapter|section|subsection|subsubsection)\s*\*?\s*(?:\[[^\]]*\]\s*)?(?=\{)'
                     r'|\\begin\s*\{(acks|credits|thebibliography|appendix|appendices|subappendices|document)\}'
                     r'|\\end\s*\{(acks|credits|thebibliography|appendices|subappendices|document)\}'
                     r'|\\(appendix|appendices|printbibliography|bibliography)(?![A-Za-z])'
                     r'|\\(?:input|include|subfile)\s*\{([^}]*)\}')
LEVEL = {'chapter': 0, 'section': 1, 'subsection': 2, 'subsubsection': 3}
AFTER = re.compile(r'appendi|supplement|auxiliary|additional|omitted|deferred|proofs? of', re.I)


def outline(paper):
    """The part each line of each file is in: {file: [(line, part)]}, and the
    headings [(title, file, offset, part)].  Parts: body, references,
    appendices and those of NAMED."""
    marks, heads = {n: [] for n in paper.files}, []
    st = {'main': 'body', 'named': None, 'level': 9, 'refs': False, 'cited': False, 'on': False, 'after': None}
    now = lambda: 'references' if st['refs'] else st['named'] or st['main']
    seen = set()

    def visit(name):
        if name in seen:
            return
        seen.add(name)
        t = paper.tex[name]
        defined = definitions(t)
        line = lambda i: t.count('\n', 0, i) + 1
        put = lambda i: marks[name].append((line(i), now() if st['on'] else ''))
        marks[name].append((1, now() if st['on'] else ''))
        for m in SECTION.finditer(t):
            cmd, begin, end, single, arg = m.groups()
            # the preamble and a definition only name \appendix (a converted
            # paper defines \appendices there): nothing starts
            if arg is None and begin != 'document' and (not st['on'] or any(a <= m.start() < b for a, b in defined)):
                continue
            if arg is not None:
                f = paper.resolve(arg.strip())
                if f:
                    visit(f)
                    marks[name].append((line(m.start()) + 1, now() if st['on'] else ''))
                continue
            if cmd and st['on']:
                try:
                    title = convert.clean(convert.group(t, m.end())[0])
                except (IndexError, AssertionError):
                    title = ''
                level = LEVEL[cmd]
                if st['named'] and level <= st['level']:
                    st['named'] = None
                part = next((p for p, r in NAMED if re.search(r, title, re.I if p != 'ai' else 0)), None)
                if re.fullmatch(r'\s*(?:references|bibliography)\s*', title, re.I):        # a list written by hand
                    st.update(named='references', level=level, cited=True)
                elif part and not st['named'] and st['main'] == 'body':
                    st.update(named=part, level=level)
                elif st['main'] == 'body' and level <= 1 and (AFTER.match(title) or (st['cited'] and not part)):
                    # the usual end of a paper: references, then supplementary
                    # material without \appendix
                    st['main'] = 'appendices'
                    if not re.search(r'appendi|supplement|auxiliary', title, re.I):
                        st['after'] = (title, name, m.start())
                heads.append((title, name, m.start(), now()))
                put(m.start())
            elif begin == 'document':
                st['on'] = True
                put(m.start())
            elif end == 'document':
                st['on'] = False
                put(m.end())
            elif begin in ('acks', 'credits'):
                st.update(named='acknowledgements', level=1)
                heads.append(('Acknowledgements', name, m.start(), now()))
                put(m.start())
            elif end in ('acks', 'credits'):
                st['named'] = None
                put(m.end())
            elif begin == 'thebibliography':
                st['refs'] = st['cited'] = True
                put(m.start())
            elif end == 'thebibliography':
                st['refs'] = False
                marks[name].append((line(m.end()) + 1, now()))
            elif single in ('appendix', 'appendices') or begin in ('appendix', 'appendices', 'subappendices'):
                st.update(main='appendices', named=None)
                put(m.start())
            elif end in ('appendices', 'subappendices'):
                st['main'] = 'appendices' if st['cited'] else 'body'
                put(m.end())
            elif single and st['on']:
                st['refs'], st['cited'] = True, True
                put(m.start())
                st['refs'], st['named'] = False, None
                marks[name].append((line(m.end()) + 1, now()))
    visit(paper.files[0])
    return marks, heads, st['after']


def part_at(marks, line):
    part = ''
    for ln, p in marks:
        if ln > line:
            break
        part = p
    return part


def sync_lines():
    """{page: {(file, line)}} of what SyncTeX places on each page, or {}."""
    import gzip
    path = os.path.join(server.PAPER, server.stem() + '.synctex.gz')
    pages, inputs, page, here = {}, {}, 0, None
    try:
        with gzip.open(path, 'rt', encoding='utf-8', errors='replace') as f:
            for line in f:
                c = line[:1]
                if c == '{':
                    page = int(line[1:].strip() or 0)
                    pages.setdefault(page, set())
                elif line.startswith('Input:'):
                    tag, _, name = line[6:].rstrip('\n').partition(':')
                    inputs[tag], here = server.synctex_name(name, here)
                elif page and c in 'xgk$':         # (a box has the line where it was closed)
                    m = re.match(r'.(\d+),(\d+)', line)
                    if m:
                        pages[page].add((m.group(1), int(m.group(2))))
    except (OSError, EOFError, ValueError):
        return {}
    return {p: {(inputs.get(t, ''), ln) for t, ln in s} for p, s in pages.items()}


def heading_lines(paper):
    """{(file, line)} of titles, authors and headings, where nothing else is on
    the line.  Later pages have them again in the running head, which is no
    text of the page."""
    out = set()
    r = re.compile(r'\\(?:' + '|'.join(convert.FRONT_CMDS) + r'|maketitle|shorttitle|shortauthors|markboth|markright|chapter|section|subsection|subsubsection)(?![A-Za-z])')
    for n, t in paper.tex.items():
        for m in r.finditer(t):
            try:
                rest = re.compile(r'\*?(?:\s*\[[^\]]*\])?\s*(?=\{)').match(t, m.end())
                end = convert.group(t, rest.end())[1] if rest else m.end()
            except (IndexError, AssertionError):
                continue
            after = t[end:t.find('\n', end) if '\n' in t[end:] else len(t)]
            if re.fullmatch(r'\s*(?:\\label\s*\{[^{}]*\}\s*)?', after):
                a = t.count('\n', 0, m.start()) + 1
                out |= {(n, k) for k in range(a, t.count('\n', 0, end) + a + 1 - t.count('\n', 0, m.start()))}
    return out


def count_pages(paper, texts, skip):
    """{total, counted, about, over: fn}: the pages that hold text of a part
    that counts.  A page shared by the body and the references counts."""
    marks, heads, after = outline(paper)
    sync = sync_lines()
    total = len(texts)
    if sync and len(sync) == total:
        counted, first, heads_at, before = [], {}, heading_lines(paper), set()
        for p in sorted(sync):
            found, again = [], before & heads_at
            before |= sync[p]
            for name, line in sync[p] - again:
                if name in marks:
                    part = part_at(marks[name], line)
                elif name.endswith('.bbl'):
                    part = 'references'
                elif name.endswith(('.toc', '.lof', '.lot')):
                    part = 'body'
                else:
                    continue
                if part and part not in skip:
                    found.append((paper.files.index(name) if name in marks else -1, line, name))
            if found:
                counted.append(p)
                found = [x for x in found if x[0] >= 0]
                if found:
                    _, line, name = min(found)
                    first[p] = (name, line)
        return {'total': total, 'counted': len(counted), 'pages': counted, 'first': first, 'about': False}, heads, after
    # no SyncTeX: up to the heading of the references or of the first appendix
    counted = total
    names = [r'references|bibliography'] if 'references' in skip else []
    first = next((h[0] for h in heads if h[3] == 'appendices'), None) if 'appendices' in skip else None
    if first:
        names.append(r'(?:appendix\s+)?(?:[A-Z]\.?\s+)?' + re.escape(first))
    if names:
        r = re.compile(r'\s*(?:\d+\.?\s+)?(?:' + '|'.join(names) + r')\s*$', re.I)
        for p, t in enumerate(texts, 1):
            lines = [x for x in t.split('\n') if x.strip()]
            at = next((i for i, x in enumerate(lines) if r.match(x)), None)
            if at is not None:
                counted = p if at > 3 else p - 1
                break
    return {'total': total, 'counted': counted, 'pages': list(range(1, counted + 1)), 'first': {}, 'about': bool(skip)}, heads, after


def page_lines(pdf, first, last):
    """{page: [(top, bottom, left, right, text)]} of the lines, from pdftotext."""
    out, page = {}, first - 1
    for m in re.finditer(r'<page |<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</line>',
                         tool('pdftotext', '-bbox-layout', '-f', str(first), '-l', str(last), pdf, '-'), re.S):
        if m.group(1) is None:
            page += 1
            out[page] = []
        else:
            x, y, x2, y2 = (float(m.group(k)) for k in range(1, 5))
            out[page].append((y, y2, x, x2, html.unescape(re.sub(r'\s+', ' ', re.sub(r'<[^>]*>', ' ', m.group(5)))).strip()))
    for p, lines in out.items():
        lines.sort()
        for at in (0, -1):          # the running head and the foot, by the number of the page
            if lines:
                row = [x for x in lines if abs(x[0] - lines[at][0]) < 3]
                said = ' '.join(x[4] for x in sorted(row, key=lambda x: x[2]))
                if re.match(rf'{p}\b', said) or re.search(rf'(?<!\S){p}$', said):
                    lines[:] = [x for x in lines if x not in row]
    return out


def filled(pdf, count, heads, skip):
    """How many pages the counted text fills, with a decimal (15.6), or None
    where that says nothing: two columns, or parts that count after some that
    do not."""
    n = count['counted']
    if n < 2 or count['about'] or count['pages'] != list(range(1, n + 1)):
        return None
    parts = [h[3] in skip for h in heads]
    if True in parts and False in parts[parts.index(True):]:
        return None
    pages = page_lines(pdf, 1, n)
    body = [x for p in range(2, n + 1) for x in pages.get(p, [])]
    if len(body) < 20:
        return None
    left, right = min(x[2] for x in body), max(x[3] for x in body)
    if sorted(x[3] - x[2] for x in body)[len(body) * 3 // 4] < 0.6 * (right - left):
        return None
    top, foot = min(x[0] for x in body), max(x[1] for x in body)
    names = [r'references|bibliography'] if 'references' in skip else []
    if True in parts:
        names.append(re.escape(plain(heads[parts.index(True)][0])))
    end = re.compile(r'\s*(?:(?:\d+|[A-Z])\.?\s+)?(?:' + '|'.join(names) + r')\s*$', re.I) if names else None
    last = pages.get(n, [])
    stop = next((x[0] for x in last if end and end.match(plain(x[4]))), None)
    if stop is None:
        if not last:
            return None
        stop = max(x[1] for x in last)
    return round(n - 1 + min(1, max(0, (stop - top) / (foot - top))), 1)


# ----------------------------------------------------------------- the PDF

def tool(*cmd):
    try:
        return subprocess.run(cmd, capture_output=True, timeout=60).stdout.decode('utf-8', 'replace')
    except (OSError, subprocess.TimeoutExpired):
        return ''


def of_pdf(fn):
    """fn(pdf), read again only when the file changed."""
    kept = functools.lru_cache(maxsize=8)(lambda pdf, stamp: fn(pdf))

    def ask(pdf):
        st = os.stat(pdf)
        return kept(pdf, (st.st_mtime_ns, st.st_size))
    return ask


@of_pdf
def pdf_texts(pdf):
    """The text of each page."""
    t = unicodedata.normalize('NFKC', tool('pdftotext', '-enc', 'UTF-8', pdf, '-'))
    pages = t.split('\f')
    return pages[:-1] if len(pages) > 1 else pages


@of_pdf
def pdf_info(pdf):
    return dict((k.strip(), v.strip()) for k, _, v in (l.partition(':') for l in tool('pdfinfo', '-enc', 'UTF-8', pdf).split('\n')) if v.strip())


@of_pdf
def pdf_strings(pdf):
    """What a PDF says besides its text: [(kind, value)] with the paths of
    included figures, their authors and the addresses of links."""
    try:
        with open(pdf, 'rb') as f:
            data = f.read(80_000_000)
    except OSError:
        return []
    parts = [data]
    for m in re.finditer(rb'/Type\s*/ObjStm\b.{0,400}?stream\r?\n', data, re.S):
        try:
            parts.append(zlib.decompressobj().decompress(data[m.end():], 20_000_000))
        except zlib.error:
            pass
    out, room = [], 200_000_000
    for m in re.finditer(rb'(?<!end)stream\r?\n', data):       # a path anywhere else, also in what is compressed
        try:
            s = zlib.decompressobj().decompress(data[m.end():m.end() + 40_000_000], 20_000_000)
        except zlib.error:
            continue
        room -= len(s)
        parts.append(s)
        if room < 0:
            break
    for p in parts:
        for m in re.finditer(rb'/(PTEX\.FileName|Author|URI)\s*(\((?:[^()\\]|\\.)*\)|<[0-9A-Fa-f\s]*>)', p):
            s = m.group(2)
            if s[:1] == b'<':
                try:
                    s = bytes.fromhex(re.sub(rb'\s', b'', s[1:-1]).decode())
                except ValueError:
                    continue
            else:
                s = re.sub(rb'\\([0-7]{1,3})', lambda x: bytes([int(x.group(1), 8) & 255]), s[1:-1])
                s = re.sub(rb'\\(.)', rb'\1', s)
            v = s[2:].decode('utf-16-be', 'replace') if s[:2] == b'\xfe\xff' else s.decode('utf-8', 'replace')
            if v.strip():
                out.append((m.group(1).decode(), v.strip()))
    named = ' '.join(v for _, v in out)
    for p in parts:
        for s in (p, p.replace(b'\0', b'')):             # (the second: text in UTF-16)
            out += [('path', m.group(0)) for m in HOME_PATH.finditer(s.decode('latin-1')) if m.group(0) not in named]
    return list(dict.fromkeys(out))


@of_pdf
def pdf_fonts(pdf):
    """[(name, type, embedded)]"""
    out = []
    for line in tool('pdffonts', pdf).split('\n')[2:]:
        m = re.match(r'(.*?)\s+(Type 1C?|Type 1C? \(OT\)|Type 3|TrueType(?: \(OT\))?|CID [^ ]+(?: ?[^ ]*)?)\s.*?\s(yes|no)\s+(yes|no)\s+(yes|no)\s+\d+\s+\d+\s*$', line)
        if m:
            out.append((m.group(1).strip() or '[none]', m.group(2), m.group(3) == 'yes'))
    return out


def plain(t):
    """Letters only, without accents and case, one space between words."""
    t = unicodedata.normalize('NFKD', t)
    t = ''.join(c for c in t if not unicodedata.combining(c))
    return re.sub(r'[\W_]+', ' ', t).strip().lower()


# ------------------------------------------------------------- the findings

HOME_PATH = re.compile(r'(?:/home/|/Users/|[A-Za-z]:[\\/]+Users[\\/]+)([\w.-]+)'
                       + (r'|' + re.escape(os.path.expanduser('~')) + r'(?![\w.-])' if len(os.path.expanduser('~')) > 5 else ''))
MARGIN_LENGTHS = ('textheight textwidth topmargin oddsidemargin evensidemargin headheight headsep footskip columnsep marginparwidth '
                  'hoffset voffset baselineskip parskip parindent topskip').split()
SPACE_LENGTHS = ('textfloatsep floatsep intextsep dbltextfloatsep dblfloatsep abovecaptionskip belowcaptionskip abovedisplayskip '
                 'belowdisplayskip abovedisplayshortskip belowdisplayshortskip itemsep parsep topsep partopsep tabcolsep').split()
LAYOUT = set(convert.LAYOUT_PACKAGES) | {'titlesec', 'setspace', 'layaureo', 'typearea', 'compactenum', 'compacttitle', 'mdwlist'}
FONTS = set(convert.USENIX_FONTS) | set(convert.ACMART_FONTS) | {'times', 'mathptmx', 'txfonts', 'pxfonts', 'helvet', 'courier', 'cmbright', 'kpfonts', 'stix', 'stix2', 'fourier'}
REPO = re.compile(r'(?:https?://)?(?:www\.)?(?:(?:github|gitlab|bitbucket|codeberg)\.(?:com|org)/[\w.-]+|gist\.github\.com/[\w.-]+|[\w-]+\.github\.io|'
                  r'(?:drive|docs|sites)\.google\.com|(?:www\.)?dropbox\.com|(?:www\.)?overleaf\.com|orcid\.org/[\dX-]+|[\w.-]+/~[\w.-]+)[^\s{}\\,;)]*', re.I)
WORKS = r'(?:works?|papers?|results?|constructions?|schemes?|articles?|analys[ie]s|proofs?|publications?|implementations?|protocols?|attacks?|reports?)'
SHOWED = r'(?:showed|proved|introduced|proposed|presented|gave|described|studied|constructed|designed|published|developed|initiated|observed)'
SELF = [rf'\b(?:our|my)\s+(?:own\s+)?(?:previous|prior|earlier|former|preceding|companion|preliminary|past|recent|concurrent)\s+(?:\w+\s+)?{WORKS}\b',
        rf'\b(?:our|my)\s+(?:\w+\s+)?{WORKS}\s*(?:in|of|from|at)?[\s~]*\\(?:\w*cite\w*)',
        rf'\b(?:we|I)\s+(?:have\s+|had\s+)?(?:previously|earlier|already|recently)\s+{SHOWED}\b',
        rf'\b(?:we|I)\s+{SHOWED}\b[^.\\]{{0,60}}?\bin[\s~]*\\\w*cite',
        rf'\\\w*cite\w*(?:\[[^\]]*\])*\{{[^}}]*\}}\s*,?\s*(?:we|I)\s+{SHOWED}\b',
        r'\b(?:full|extended|preliminary|earlier|conference|journal|eprint)\s+version\s+of\s+(?:this|our)\s+(?:paper|work|article)[^.\\]{0,60}\\\w*cite']
GRANT = [r'\b(?:grant|award|contract)\s*(?:agreement\s*)?(?:s?\s*(?:no|nos|number|numbers|nr)\b\.?|\\#|#|:)?[\s~]*[A-Z0-9][\w./-]*\d[\w./-]*',
         r'\b(?:funded|supported|sponsored|financed)\s+(?:in\s+part\s+|partially\s+|partly\s+)?(?:by|through|under)\s+(?:an?\s+|the\s+)?[^.]{0,80}?(?:\b(?:grant|fellowship|scholarship|council|foundation|agency|programme|ministry)\b|\b[A-Z]{3,}\b)']
TODO = r'\\(todo|missingfigure|fixme|FIXME|TODO|fxnote|fxwarning|fxerror|fxfatal|listoftodos|pdfcomment|pdfmargincomment)(?![A-Za-z])'


DEFINES = re.compile(r'\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand)(?![A-Za-z])'
                     r'\s*\*?\s*(?:\{\s*\\[^{}\s]+\s*\}|\\(?:[A-Za-z@]+|.))\s*(?:\[[^\]]*\]\s*)*(?=\{)'
                     r'|\\[gex]?def\s*\\(?:[A-Za-z@]+|.)[^{}\n]*(?=\{)')


def definitions(t):
    """The ranges of the definitions of commands: what stands there is not
    printed at that place."""
    out = []
    for m in DEFINES.finditer(t):
        try:
            end = convert.group(t, m.end())[1]
            if 'DocumentCommand' in m.group(0):         # the arguments, then the body
                k = re.compile(r'\s*').match(t, end).end()
                end = convert.group(t, k)[1] if t[k:k + 1] == '{' else end
        except (IndexError, AssertionError):
            continue
        out.append((m.start(), end))
    return out


def snippet(t, a, b, more=0):
    s = re.sub(r'\s+', ' ', t[max(0, a - more):b + more]).strip()
    return s if len(s) <= 130 else s[:127] + '…'


class Report:
    def __init__(self, ignored):
        self.items, self.ids, self.ignored = [], {}, set(ignored)

    def add(self, group, kind, level, text, places=(), key='', page=None, fix=None):
        """level: 'bad' (against a rule, or broken) or 'look' (for the author
        to judge).  fix: {label, edits: [{file, at, end, was, to}]}, or {label,
        leave: [{file, at, end}]} for text that only the named version prints."""
        i = f'{kind}:{key or text}'[:380]
        if i in self.ids:           # the same again: one finding, another place
            self.ids[i]['places'] += [p for p in places if p not in self.ids[i]['places']]
            mine = self.ids[i].get('fix')
            if mine and fix and 'edits' in fix:
                mine['edits'] += fix['edits']
                mine['label'] = 'Take them out'
            else:                   # a correction is for every place, or there is none
                self.ids[i]['fix'] = None
            return
        self.ids[i] = {'id': i, 'group': group, 'kind': kind, 'level': level, 'text': text, 'places': list(places)[:200], 'page': page, 'fix': fix}
        self.items.append(self.ids[i])


def edit(paper, name, a, b, to):
    t = paper.raw[name]
    return {'file': name, 'at': units(t, a), 'end': units(t, b), 'was': t[a:b], 'to': to}


def one_edit(label, paper, name, a, b, to):
    return {'label': label, 'edits': [edit(paper, name, a, b, to)]}


def before_document(paper, line):
    """The correction that puts a line of its own before \\begin{document}."""
    m = next(paper.find(r'^[ \t]*\\begin\s*\{document\}', flags=re.M), None)
    return m and one_edit('Add it', paper, m[0], m[1].start(), m[1].start(), line + '\n')


def who():
    return anonymous.who()


def name_pattern(name):
    """A name in LaTeX or plain text: words apart by spaces, ~ or a newline."""
    words = [re.escape(w) for w in re.split(r'[\s~]+', name) if w]
    return r'(?<![\w@])' + r'(?:[\s~]|\\,|\\ )+'.join(words) + r'(?!\w)' if words else r'(?!)'


def heading_page(texts, r):
    for p, t in enumerate(texts, 1):
        if re.search(r'^\s*(?:[\dA-Z]+\.?\d*\.?\s+)?(?:' + r + r')\b[\s.:]*', t, re.I | re.M):
            return p
    return None


def check_format(rep, paper, v, info, count, heads, after):
    unsure = lambda k: ' (this rule is not confirmed)' if k in v.get('unconfirmed', []) else ''

    def with_option(o):
        if not m:
            return None
        if m[1].group(1) is not None:
            a = m[1].end(1)
            while a > m[1].start(1) and paper.raw[m[0]][a - 1] in ', \t\r\n':
                a -= 1
            if '%' in paper.raw[m[0]][m[1].start(1):m[1].end(1)]:
                return None                 # a comment among the options: the author sees to it
            return one_edit('Add it', paper, m[0], a, a, (',' if m[1].group(1).strip(', \t\r\n') else '') + o)
        a = paper.raw[m[0]].index('{', m[1].start())
        return one_edit('Add it', paper, m[0], a, a, f'[{o}]')
    limit, total = v.get('pages'), v.get('total_pages')
    if count and limit and count['counted'] > limit:
        extra = count['pages'][limit]
        at = count['first'].get(extra)
        places = []
        if at and at[0] in paper.raw:
            t = paper.raw[at[0]]
            i = len(''.join(t.splitlines(True)[:at[1] - 1]))
            places = [paper.place(at[0], i)]
        n = count['counted'] - limit
        rep.add('format', 'pages', 'bad', f'{"About " if count["about"] else ""}{n} page{"" if n == 1 else "s"} too many: {count["counted"]} counted, {limit} allowed{unsure("pages")}',
                places, 'limit', extra)
    if count and total and count['total'] > total:
        rep.add('format', 'pages-total', 'bad', f'{count["total"]} pages in all, {total} allowed{unsure("total_pages")}', (), 'total', total + 1)
    if after and 'appendices' in v.get('not_counted', []):
        rep.add('format', 'after', 'look', f'“{after[0]}” comes after the references and is taken for an appendix, which is not counted: mark it with \\appendix',
                [paper.place(after[1], after[2])], 'after', fix=one_edit('Add \\appendix', paper, after[1], after[2], after[2], '\\appendix\n'))
    cls, _, opts = server.docclass().partition('/')
    lines = list(paper.find(r'\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}'))
    # (of the classes of two editions, the one that this document uses)
    m = next((x for x in lines if x[1].group(2).strip() == cls and (x[1].group(1) or '') == opts), None) \
        or next((x for x in lines if x[1].group(2).strip() == cls), None) or (lines[0] if lines else None)
    if m:           # with the edits not saved yet
        cls, opts = m[1].group(2).strip(), m[1].group(1) or ''
    here = [paper.place(m[0], m[1].start(), m[1].end())] if m else []
    given = [o.strip().replace(' ', '') for o in opts.split(',') if o.strip()]
    if v.get('classes') and cls not in v['classes']:
        rep.add('format', 'class', 'bad', f'The class is {cls}, and the venue uses {" or ".join(v["classes"])}{unsure("classes")}. “Convert to another venue…” in the menu makes a version for it', here, 'class')
    else:
        for o in v.get('options', []):
            if o.replace(' ', '') not in given:
                rep.add('format', 'option', 'bad', f'The class option {o} is missing{unsure("options")}', here, o, fix=with_option(o))
    if v.get('style') and not next(paper.find(r'\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\b' + re.escape(v['style'])), None):
        rep.add('format', 'style', 'bad', f'The style {v["style"]} is not loaded{unsure("style")}', here, 'style')
    size = re.match(r'([\d.]+) x ([\d.]+)', info.get('Page size', ''))
    if size and v.get('paper'):
        w, h = float(size.group(1)), float(size.group(2))
        want = {'a4': (595.3, 841.9), 'letter': (612, 792)}[v['paper']]
        if abs(w - want[0]) > 2 or abs(h - want[1]) > 2:
            rep.add('format', 'paper', 'bad', f'The pages are {w / 72:.2f} × {h / 72:.2f} inches, and the venue wants {"A4" if v["paper"] == "a4" else "US letter"}{unsure("paper")}', here, 'paper')
    if v.get('page_numbers') and cls == 'llncs' and 'runningheads' not in given \
            and not next(paper.find(r'\\pagestyle\s*\{(?:plain|headings|myheadings|fancy)\}'), None):
        rep.add('format', 'numbers', 'bad', f'The pages have no numbers{unsure("page_numbers")}: add \\pagestyle{{plain}} to the preamble', here, 'numbers', fix=before_document(paper, '\\pagestyle{plain}'))
    if v.get('line_numbers') and not next(paper.find(r'\\linenumbers(?![A-Za-z])'), None):
        rep.add('format', 'lines', 'bad', f'The lines have no numbers{unsure("line_numbers")}: load lineno and write \\linenumbers', here, 'lines',
                fix=before_document(paper, '\\linenumbers' if next(paper.find(r'\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\blineno\b'), None) else '\\usepackage{lineno}\n\\linenumbers'))
    for need, level in [(s, 'bad') for s in v.get('sections', [])] + [(s, 'look') for s in v.get('recommended_sections', [])]:
        r = re.compile(r'\b' + re.escape(need).replace(r'\ ', r'[\s-]*'), re.I if need.upper() != need else 0)
        if not any(r.search(h[0]) for h in heads):
            rep.add('format', 'section', level, f'No section “{need}”, which the venue {"requires" if level == "bad" else "recommends"}{unsure("sections")}', (), need)


def without_space(paper, n, m):
    """The correction that takes out a \\vspace{-…}, with its line if it has one
    to itself, so that no empty line ends a paragraph there; None for \\vskip."""
    t = paper.raw[n]
    whole = re.compile(r'\\vspace\s*\*?\s*\{[^{}]*\}').match(t, m.start())
    if not whole:
        return None
    a, b = whole.span()
    start, end = t.rfind('\n', 0, a) + 1, t.find('\n', b)
    if end >= 0 and not t[start:a].strip() and not t[b:end].strip():
        a, b = start, end + 1
    elif t[a - 1:a] in (' ', '\t'):
        b += len(re.compile(r'[ \t]*').match(t, b).group(0))
    return one_edit('Take it out', paper, n, a, b, '')


def check_layout(rep, paper, v):
    level = 'bad' if v.get('strict_layout') else 'look'
    for n in paper.files:
        t = paper.tex[n]
        put = lambda kind, text, m, lv=level, key='': rep.add('layout', kind, lv, text, [paper.place(n, m.start(), m.end())], key)
        for m in re.finditer(r'\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}', t):
            for p in (x.strip() for x in m.group(2).split(',')):
                if p in LAYOUT:
                    put('package', f'The package {p} changes the margins or the spacing', m, key=p)
                elif p in FONTS and v.get('strict_layout') and v.get('classes') and 'article' not in v['classes']:
                    put('font', f'The package {p} changes the font', m, key=p)
        for m in re.finditer(r'\\(vspace|vskip|hspace|kern)\s*\*?\s*\{?\s*-\s*[\d.]*\s*(?:\\?[A-Za-z]+)?', t):
            if m.group(1) in ('vspace', 'vskip'):
                rep.add('layout', 'negative', level, 'Negative vertical space', [paper.place(n, m.start(), m.end())], 'vspace', fix=without_space(paper, n, m))
        names = '|'.join(MARGIN_LENGTHS + SPACE_LENGTHS)
        for m in re.finditer(r'\\(?:setlength|addtolength)\s*\{?\s*\\(' + names + r')\s*\}?\s*\{([^{}]*)\}'
                             r'|(?<![A-Za-z{])\\(' + names + r')\s*=?\s*(-?[\d.]+\s*(?:pt|mm|cm|in|em|ex|bp|\\[A-Za-z]+))', t):
            k = m.group(1) or m.group(3)
            before = t[max(0, m.start() - 40):m.start()]
            if re.search(r'\\(?:the|setlength\s*\{?|addtolength\s*\{?|advance|dimexpr|hskip|vskip)\s*$', before):
                continue
            put('length', f'\\{k} is changed', m, level if k in MARGIN_LENGTHS else 'look', k)
        for m in re.finditer(r'\\(linespread|enlargethispage|setstretch|singlespacing|renewcommand\s*\*?\s*\{?\\baselinestretch)\b[^\n]{0,20}', t):
            what = 'baselinestretch' if 'baselinestretch' in m.group(1) else m.group(1)
            put('stretch', f'\\{what} changes the {"length of a page" if what == "enlargethispage" else "line spacing"}', m, key=what)
        for m in re.finditer(r'\bnosep\b|\bnoitemsep\b|\\(?:small|footnotesize|scriptsize)\s*(?=\\(?:bibliography|printbibliography|begin\s*\{thebibliography\}))', t):
            put('tight', 'A smaller font for the references' if m.group(0)[0] == '\\' else 'Lists without space between the items', m, 'look', 'references' if m.group(0)[0] == '\\' else 'lists')


HEAD_OF_REFERENCES = re.compile(r'^\s*(?:\d+\.?\s*)?(?:References|Bibliography)\s*$', re.M | re.I)


def before_references(texts, inside=False):
    """The text of each page without the list of references, which may name
    anybody (inside: that list alone).  Words cut at the end of a line are whole."""
    refs = next((p for p, t in enumerate(texts) if HEAD_OF_REFERENCES.search(t)), None)
    out = []
    for p, t in enumerate(texts):
        cited = ''
        if p == refs:
            t, cited = HEAD_OF_REFERENCES.split(t, maxsplit=1)
        elif refs is not None and p > refs and not re.search(r'^\s*(?:Appendix|Supplementary|A\.?\s+[A-Z])', t, re.M):
            t, cited = '', t
        out.append(re.sub(r'-\n', '', cited if inside else t))
    return out


def check_parts(rep, paper, texts, names, old):
    """First names and surnames alone, in the text, in the names of commands
    and in the PDF.  What may be a word, or somebody's work, the author judges."""
    alone = lambda t: [x for x in anonymous.find_names(t, names) if x[2].startswith(('the first', 'the surname'))]
    places, pages = {}, {}
    for n in paper.files:
        for a, b, what in alone(paper.live[n]):
            places.setdefault(what, []).append(paper.place(n, a, b))
    for p, t in enumerate(before_references(texts), 1):
        for _, _, what in alone(t):
            pages.setdefault(what, {})[p] = 1
    for what in dict.fromkeys([*places, *pages]):
        name, ps = re.search('“(.*)”', what)[1], list(pages.get(what, {}))
        word = what.startswith('the first') and anonymous.ordinary(name, paper.live.values())
        said = f'“{name}”, {anonymous.A_WORD},' if word else what[0].upper() + what[1:]
        where = f'is printed on page {", ".join(map(str, ps[:6]))}{"…" if len(ps) > 6 else ""}' if ps else 'is in the text' if old or not texts else 'is in the source, not in the PDF'
        surname = what.startswith('the surname')
        rep.add('anonymity', 'name-part', 'look' if word or surname or not ps and texts and not old else 'bad',
                f'{said} {where}' + (': fine where you cite the work as anybody else\'s' if surname else ''), places.get(what, []), what, ps[0] if ps else None)
    called = anonymous.named_commands(paper.raw.values(), names)
    for n in paper.files:
        for a, b, c in anonymous.uses(paper.live[n], called):
            rep.add('anonymity', 'macro-name', 'look', f'The command \\{c} has the name “{called[c]}” in it, for a reader of the source', [paper.place(n, a, b)], c)
    cited = dict.fromkeys(re.search('“.*”', x[2])[0] for t in before_references(texts, True) for x in anonymous.find_names(t, names))
    if cited:
        rep.add('anonymity', 'name-cited', 'look', f'The references have {", ".join(cited)}: fine where the work is cited as anybody else\'s', (), 'cited', next((p for p, t in enumerate(before_references(texts, True), 1) if t), None))


def check_anonymity(rep, paper, v, texts, info, strings, count, names, old=False):
    body = [(p, plain(t), t) for p, t in enumerate(before_references(texts), 1)]
    label = {'author': 'The author name', 'email': 'The address', 'orcid': 'The ORCID', 'affiliation': 'The affiliation', 'own': 'The name'}
    front = []                         # on the first page only: one finding, with one way out
    for kind, name in names:
        word = re.compile(r'(?<![^\W\d])' + re.escape(plain(name)) + r'(?![^\W\d])')      # (Ann Smith1: the number of an affiliation)
        pages = [p for p, t, _ in body if word.search(t)]
        places = [paper.place(n, m.start(), m.end()) for n, m in paper.find(name_pattern(name), 'live', re.I)]
        if pages == [1] and places:
            front.append((kind, name, places))
        elif pages:
            rep.add('anonymity', 'name', 'bad', f'{label[kind]} “{name}” is printed on page {", ".join(map(str, pages[:6]))}{"…" if len(pages) > 6 else ""}', places, name, pages[0])
        elif places:
            rep.add('anonymity', 'name-source', 'look', f'{label[kind]} “{name}” is in the source, not in the PDF', places, name)
    if front:
        said = [f'“{n}”' for _, n, _ in front]
        rep.add('anonymity', 'name', 'bad', (f'{label[front[0][0]]} {said[0]} is' if len(front) == 1 else f'{", ".join(said[:-1])} and {said[-1]} are') + ' printed on page 1',
                [p for i, (_, _, ps) in enumerate(front) for p in ps if p not in [q for _, _, qs in front[:i] for q in qs]], 'front ' + ', '.join(n for _, n, _ in front), 1)
    check_parts(rep, paper, texts, names, old)
    # every one of them, in whichever file it stands
    page, thanked = heading_page(texts, r'Acknowledge?ments?|Funding'), []
    resolve = lambda arg: paper.raw.get(paper.resolve(arg.strip()) or '')
    for n in paper.files:
        for a, b, what in convert.acknowledgements(paper.raw[n], resolve):
            if not paper.tex[n][a:b].strip() or what == 'the acknowledgements' and texts and not page and not old:
                continue                    # not in this version, or the class does not print them
            thanked.append((n, a, b))
            if what != 'the acknowledgements':
                rep.add('anonymity', 'thanks', 'bad', f'\\thanks is printed: “{snippet(paper.raw[n], a, b)}”', [paper.place(n, a, b)])
                continue
            has = lambda rs: any(re.search(r, paper.tex[n][a:b], re.I) for r in rs)
            said = ' name a grant' if has(GRANT[:-1]) else ' name who paid' if has(GRANT) else ' are printed'
            rep.add('anonymity', 'acknowledgements', 'bad', f'The acknowledgements{said}', [paper.place(n, a, b)], f'ack {n}', page,
                    fix={'label': 'Leave it out', 'leave': [{'file': n, 'at': units(paper.raw[n], a), 'end': units(paper.raw[n], b)}]})
    if page and not old and not any(k.startswith('acknowledgements:') for k in rep.ids):
        rep.add('anonymity', 'acknowledgements', 'bad', 'The acknowledgements are printed', (), 'ack', page)
    for n, m in paper.find(anonymous.THANKS[-1][0]):
        if not any(n == f and a <= m.start() < b for f, a, b in thanked):
            rep.add('anonymity', 'thanks', 'look', f'Thanks: “{snippet(paper.raw[n], m.start(), m.end() + 40)}”', [paper.place(n, m.start(), m.end())])
    all_plain = plain(' '.join(t for _, _, t in body))
    printed = lambda s: not texts or old or plain(s)[:40] in all_plain
    grants = list(thanked)              # (what goes with the acknowledgements is not listed again)
    for r in GRANT[::-1]:
        for n, m in paper.find(r, flags=0 if 'funded' in r else re.I):
            if any(n == f and m.start() < b + 40 and m.end() > a for f, a, b in grants):
                continue
            if re.search(r'\d{3}|funded|support|sponsor|financ', m.group(0), re.I) and printed(re.sub(r'\\\w+|[{}~]', ' ', m.group(0))):
                grants.append((n, m.start(), m.end()))
                known = re.search(r'\d{3}|grant|fellowship|scholarship|council|foundation|agency|programme|ministry', m.group(0), re.I)
                rep.add('anonymity', 'grant', 'bad' if known else 'look', f'Funding: “{snippet(paper.raw[n], m.start(), m.end() + 40)}”', [paper.place(n, m.start(), m.end())])
    selves = []
    for r in SELF:
        for n, m in paper.find(r, flags=re.I):
            if any(n == f and m.start() < b and m.end() > a for f, a, b in selves):
                continue
            selves.append((n, m.start(), m.end()))
            rep.add('anonymity', 'self', 'look', f'Work cited as your own: “{snippet(paper.raw[n], m.start(), m.end())}”', [paper.place(n, m.start(), m.end())])
    for n, m in paper.find(REPO.pattern, 'live', re.I):
        rep.add('anonymity', 'link', 'look', f'A link that may name you: {m.group(0)[:120]}', [paper.place(n, m.start(), m.end())], m.group(0))
    for n, m in paper.find(r'[\w.+-]+@[\w-]+(?:\.[\w-]+)+', 'live'):
        if not re.search(r'example\.|anonym|@(?:article|book|misc|in\w+)', m.group(0), re.I) and m.group(0) not in [x for _, x in names]:
            shown = any(m.group(0).lower() in t.lower() for _, _, t in body)
            if shown or old or not texts:
                rep.add('anonymity', 'mail', 'bad', f'The address {m.group(0)} is printed', [paper.place(n, m.start(), m.end())], m.group(0))
    where = [paper.place(n, m.start(), m.end()) for n, m in paper.find(r'pdf(?:author|title|subject|keywords)\s*=|\\pdfinfo(?![A-Za-z])')][:1]
    if info.get('Author') and not re.search(r'anonym', info['Author'], re.I):
        rep.add('anonymity', 'pdf-author', 'bad', f'The PDF names its author: “{info["Author"][:200]}”', where, 'Author')
    for k in ('Title', 'Subject', 'Keywords', 'Creator'):
        for _, name in names:
            if plain(name) in plain(info.get(k, '')):
                rep.add('anonymity', 'pdf-info', 'bad', f'The field {k} of the PDF has “{name}”', where, k + name)
    # (a figure of the TeX distribution has a full path too, which names nobody)
    paths = [v for k, v in strings if k == 'PTEX.FileName' and (HOME_PATH.search(v) or os.path.isabs(v) and not v.startswith(tex_trees()) or any(plain(n) in plain(v) for _, n in names))]
    if paths:
        full = [v for v in paths if os.path.isabs(v)]
        written = [paper.place(n, m.start(), m.end()) for d in dict.fromkeys(os.path.dirname(v) for v in full) for n, m in paper.find(re.escape(d), 'live')]
        rep.add('anonymity', 'pdf-path', 'bad', f'The PDF has the path of {"a figure" if len(paths) == 1 else f"{len(paths)} figures"}: {paths[0][:200]}', written, 'figures',
                fix={'label': 'Build again', 'build': True} if full and not written else None)
    for kind, value in strings:
        if kind == 'path':
            if not any(value in t for t in texts):          # (what is printed is found in the source)
                rep.add('anonymity', 'pdf-path', 'bad', f'The PDF has a path with a user name: {value[:200]}', (), value)
        elif kind == 'Author' and value != info.get('Author', '') and not re.search(r'anonym', value, re.I):
            rep.add('anonymity', 'figure-author', 'bad', f'A figure in the PDF names its author: “{value[:120]}”', (), value)
        elif kind == 'URI' and value.startswith('mailto:') and not re.search(r'example\.|anonym', value):
            rep.add('anonymity', 'pdf-mail', 'bad', f'The PDF links to {value[:120]}', (), value)
    for n, m in paper.find(HOME_PATH.pattern, 'live'):
        rep.add('anonymity', 'path', 'bad', f'A path with a user name: {snippet(paper.raw[n], m.start(), m.end())}', [paper.place(n, m.start(), m.end())], m.group(0))


def check_others(rep, names):
    """What the build read beside the .tex files of the paper: figures, styles,
    data.  How many were looked at, or None before the first build."""
    base = os.path.join(server.PAPER, server.stem())
    if not os.path.isfile(base + '.fls'):
        return None
    texts, files = set(server.paper_files()), {}
    root = os.path.realpath(server.source_root())
    for p in read_inputs(base + '.fls', server.PAPER)[0]:
        real = os.path.realpath(p)
        name = os.path.relpath(real, root)
        if real.startswith(root + os.sep) and os.path.isfile(real) and os.path.relpath(real, os.path.realpath(server.PAPER)) not in texts \
                and not name.startswith(('.paper-editor' + os.sep, '.git' + os.sep)) and not real.startswith(tex_trees()) \
                and not re.search(r'\.(?:aux|out|toc|lof|lot|fls|log|bcf|bbl|bib|run\.xml|fdb_latexmk|synctex\.gz)$', real):
            files[name] = real
    for x in anonymous.look(files, names)[0]:
        rep.add('anonymity', 'other-file', 'look' if anonymous.A_WORD in x['text'] else 'bad', f'{x["file"]}{", line " + str(x["line"]) if x["line"] else ""}: {x["text"]}', (), f'{x["file"]} {x["text"]}')
    return len(files)


def to_do(t, m):
    """The words after TODO, to the end of the sentence or of the paragraph."""
    end = re.compile(r'(?<=[.?!])\s|\n[ \t]*\n|[}\]]|\\end(?![A-Za-z])').search(t, m.end())
    return snippet(t, m.end(), min(end.start() if end else len(t), m.end() + 90)).lstrip(': ')


def check_build(rep, paper, texts, fonts, marks):
    try:
        with open(os.path.join(server.PAPER, server.stem() + '.log'), encoding='utf-8', errors='replace') as f:
            log = f.read()
    except OSError:
        log = ''
    log = re.sub(r'(?<=.{79})\n', '', log)           # lines are cut at 79 characters
    said = {'Citation': set(), 'Reference': set()}
    for kind, key in re.findall(r"(Citation|Reference) [`']([^']*)'[^\n]{0,80}?undefined", log):
        said[kind].add(key)
    # biber: Package biblatex Warning: The following entry could not be found ... : key
    for m in re.finditer(r'The following entry could not be found[^:]*:\s*\n?\(biblatex\)\s+(\S+)', log):
        said['Citation'].add(m.group(1))
    for kind, keys in said.items():
        for key in sorted(keys):
            cmd = r'\\\w*cite\w*' if kind == 'Citation' else r'\\\w*ref\w*'
            places = [paper.place(n, m.start(), m.end()) for n, m in
                      paper.find(cmd + r'\*?\s*(?:\[[^\]]*\]\s*)*\{[^}]*(?<![\w:.-])' + re.escape(key) + r'(?![\w:.-])[^}]*\}')]
            rep.add('build', 'undefined', 'bad', f'{"Undefined citation" if kind == "Citation" else "Undefined reference"} {key}', places, f'{kind} {key}')
    asks = [p for p, t in enumerate(texts, 1) if '??' in t]
    if asks and not any(said.values()):
        rep.add('build', 'marks', 'bad', f'?? on page {", ".join(map(str, asks[:8]))}', (), '??', asks[0])
    small = 0
    for b in server.box_warnings():
        amount = re.match(r'([\d.]+)pt too', b['amount'] or '')
        if b['kind'] != 'overfull' or not amount:
            continue
        if float(amount.group(1)) < 2:
            small += 1
            continue
        places = []
        if b['file'] in paper.raw and b['from']:
            places = [paper.place(b['file'], len(''.join(paper.raw[b['file']].splitlines(True)[:b['from'] - 1])))]
        what = widths.what(paper.raw[b['file']], b['from'], b['to'] or b['from'])[0] if places else ''
        far = b['box'] == 'hbox' and float(amount.group(1)) >= widths.FAR       # it stands in the next column or in the margin
        rep.add('build', 'overfull', 'bad' if far else 'look', (what + ' is ' if what else '') + f'{float(amount.group(1)):.0f}pt too {"wide" if b["box"] == "hbox" else "high"}'
                + (f': {b["file"]}, line {b["from"]}' if b['file'] and b['from'] else ''), places, f'{b["file"]}:{b["from"]}:{amount.group(1)}')
    if small:
        rep.add('build', 'overfull-small', 'look', f'{small} overfull box{"" if small == 1 else "es"} of less than 2pt', (), 'small')
    for name, _, emb in fonts:
        if not emb:
            rep.add('build', 'font', 'bad', f'The font {name} is not embedded in the PDF', (), name)
    three = [n for n, t, _ in fonts if t == 'Type 3']
    if three:
        rep.add('build', 'type3', 'look', f'{len(three)} Type 3 font{"" if len(three) == 1 else "s"}, often from a figure or from missing outline fonts', (), 'type3')
    defined = {n: definitions(paper.tex[n]) for n in paper.files}
    own = anonymous.note_commands(paper.live.values())
    mine = r'|\\(' + '|'.join(sorted(map(re.escape, own), key=len, reverse=True)) + r')(?![A-Za-z@])' if own else ''
    for n, m in paper.find(TODO + mine):
        t = paper.tex[n]
        if any(x <= m.start() < y for x, y in defined[n]):
            continue
        a = re.compile(r'\s*(?:\[[^\]]*\]\s*)?(?=\{)').match(t, m.end())
        try:
            said = convert.group(t, a.end())[0] if a else ''
        except (IndexError, AssertionError):
            said = ''
        rep.add('build', 'todo', 'bad', f'To do: {snippet(said, 0, len(said))}' if said.strip() else f'{m.group(0)} is in the text', [paper.place(n, m.start(), m.end())])
    for n, m in paper.find(r'\b(?:TODO|FIXME|XXX|TBD)\b'):
        if paper.tex[n][m.start() - 1:m.start()] != '\\' and not any(x <= m.start() < y for x, y in defined[n]) and part_at(marks[n], paper.tex[n].count('\n', 0, m.start()) + 1):    # (not in a macro of the preamble)
            rep.add('build', 'todo', 'bad', f'To do: {to_do(paper.raw[n], m)}' if to_do(paper.raw[n], m) else f'{m.group(0)} in the text', [paper.place(n, m.start(), m.end())])


def check_comments(rep, paper, names, hides):
    """What a reader of the source would find that the PDF does not show."""
    some, files = 0, []
    for n in paper.files:
        t = paper.raw[n]
        i = t.rfind('\n' + convert.ORIGIN_TAG)
        if i >= 0:
            rep.add('source', 'origin', 'bad' if hides else 'look', f'{n} ends with the paper it was converted from, names included. The source archive leaves it out',
                    [paper.place(n, i + 1)], n)
        said = [(a, b) for a, b in paper.comments[n] if (i < 0 or a < i) and re.search(r'\w', t[a:b])]
        if said:
            some += len(said)
            files.append(paper.place(n, *said[0]))
        for x, _, what in anonymous.find_names(t, names) if said and names else ():
            for a, b in said:
                if a <= x < b:
                    name = re.search('“(.*)”', what)[1]
                    rep.add('source', 'comment-name', 'look', f'“{name}” in a comment', [paper.place(n, a, b)], name)
        for a, b in said:
            if HOME_PATH.search(t[a:b]):
                rep.add('source', 'comment-path', 'look', f'A path in a comment: {HOME_PATH.search(t[a:b]).group(0)}', [paper.place(n, a, b)])
        rest = t[after_end(t):i if i >= 0 else len(t)]
        if rest.strip():
            rep.add('source', 'after-end', 'look', f'Text after \\end{{document}} in {n}', [paper.place(n, after_end(t) + len(rest) - len(rest.lstrip()))], n)
        for m in re.finditer(r'\\iffalse(?![A-Za-z])', blank(t, paper.comments[n])):
            rep.add('source', 'iffalse', 'look', 'Text in \\iffalse … \\fi goes in the source archive', [paper.place(n, m.start(), m.end())], 'iffalse')
    if some:
        rep.add('source', 'comments', 'look', f'{some} comment{"" if some == 1 else "s"} in {len(files)} file{"" if len(files) == 1 else "s"}. The source archive can leave them out', files, 'comments')


def request_texts(req):
    """(changed files, left out ranges) of a request; ValueError if malformed."""
    changed, out = req.get('files', {}), req.get('out', {})
    if not isinstance(changed, dict) or not all(isinstance(t, str) for t in changed.values()) or not isinstance(out, dict):
        raise ValueError('bad texts')
    known = set(server.paper_files())
    root = os.path.realpath(server.PAPER)
    for n in changed:
        full = os.path.realpath(os.path.join(root, n))
        if n not in known and (not n.endswith('.tex') or not full.startswith(root + os.sep)):
            raise ValueError(f'{n} is not a file of the paper')
    ranges = {}
    for n, rs in out.items():
        if not isinstance(rs, list) or not all(isinstance(r, list) and len(r) == 2 and all(isinstance(x, int) and x >= 0 for x in r) for r in rs):
            raise ValueError('bad ranges')
        ranges[n] = [tuple(r) for r in rs]
    return changed, ranges


def pick_venue(req):
    return next((v for v in venues() if v['id'] == req.get('venue')), None)


def pdf_state(paper):
    """(path or '', whether the PDF is older than the texts)"""
    pdf = os.path.join(server.PAPER, server.stem() + '.pdf')
    if not os.path.isfile(pdf):
        return '', False
    made = os.path.getmtime(pdf)
    old = bool(paper.changed) or any(os.path.getmtime(p) > made + 1 for p in (os.path.join(server.PAPER, n) for n in paper.files) if os.path.isfile(p))
    return pdf, old


def check(handler, req):
    v = pick_venue(req)
    if not v:
        return handler.send(400, {'error': 'no such venue'})
    try:
        paper = Paper(*request_texts(req))
    except ValueError as e:
        return handler.send(400, {'error': str(e)})
    own, key = settings(), (server.STATE, server.MAIN)
    rep, hides = Report(own['ignored']), bool(v.get('anonymous'))
    steps = 6 if hides else 5

    def step(k):
        CHECKING[key] = [k, steps]
    try:
        step(1)                         # what the PDF holds
        pdf, old = pdf_state(paper)
        texts = pdf_texts(pdf) if pdf else []
        info = pdf_info(pdf) if pdf else {}
        fonts = pdf_fonts(pdf) if pdf else []
        step(2)                         # the pages and the format
        skip = set(v.get('not_counted', []))
        count, heads, after = count_pages(paper, texts, skip) if pdf else (None, *outline(paper)[1:])
        fill = filled(pdf, count, heads, skip) if count else None
        found = who()
        names = found + [('own', n) for n in own['names'] if n not in [x for _, x in found]]
        check_format(rep, paper, v, info, count, heads, after)
        others = None
        if hides:
            step(3)
            check_anonymity(rep, paper, v, texts, info, pdf_strings(pdf) if pdf else [], count, names, old)
            others = check_others(rep, names)
        step(steps - 2)
        check_layout(rep, paper, v)
        step(steps - 1)
        check_build(rep, paper, texts, fonts, outline(paper)[0])
        step(steps)
        check_comments(rep, paper, names if hides else [], hides)
    finally:
        CHECKING.pop(key, None)
    lost = [t for t in ('pdfinfo', 'pdffonts', 'pdftotext') if not shutil.which(t)]
    return handler.send(200, {'venue': v, 'findings': rep.items, 'pdf': bool(pdf), 'old': old, 'tools': lost, 'others': others,
                       'pages': {**{k: count[k] for k in ('total', 'counted', 'about')}, 'filled': fill} if count else None,
                       'size': info.get('Page size', ''), 'fonts': len(fonts), 'names': [n for _, n in found]})


def get_progress(handler, query):
    """How far a check that runs is: [step, of how many], or null."""
    return handler.send(200, {'at': CHECKING.get((server.STATE, server.MAIN))})


# ------------------------------------------------------- the source archive

def strip_comments(text):
    """The text without its comments, which prints the same.  A line that is
    only a comment goes; after other text the % stays, since it also hides the
    end of the line.  Code listings and % !TeX lines stay as they are."""
    text = text[:after_end(text)] + '\n' if text[after_end(text):].strip() else text
    out, at = [], 0
    for kind, a, b in pieces(text):
        if kind == 'code' or a < at:
            continue
        start = text.rfind('\n', 0, a) + 1
        alone = not text[start:a].strip() and start >= at
        if kind == 'hidden':
            if not alone or text[b:text.find('\n', b) if '\n' in text[b:] else len(text)].strip():
                continue                   # not on lines of its own: left as it is
            out.append(text[at:start])
            at = b + 1 if text[b:b + 1] == '\n' else b
            if b < len(text) and text[b] != '\n':
                at = text.find('\n', b) + 1 or len(text)
        elif re.match(r'%\s*!\s*TeX\b', text[a:b], re.I):
            continue
        elif alone:
            out.append(text[at:start])
            at = min(b + 1, len(text))
        else:
            out.append(text[at:a + 1])
            at = b - 1 if text[b - 1:b] == '\r' else b
    return ''.join(out) + text[at:]


def without_origin(text):
    """The text without the record of the paper it was converted from, also
    when the record is damaged."""
    i = text.rfind('\n' + convert.ORIGIN_TAG)
    return text[:i + 1] if i >= 0 else text


def unprinted(text, ranges):
    """The text without what this version does not print: [(start, end)]
    between \\ifanon and its \\else or \\fi.  The marks stay, on their lines."""
    out, at = [], 0
    for a, b in sorted(ranges):
        if a < at:
            continue                # within one that goes already
        out += [text[at:a], '\n' if '\n' in text[a:b] else '']
        at = b
    return ''.join(out) + text[at:]


@functools.lru_cache(maxsize=1)
def tex_trees():
    """The folders of the TeX distribution, whose files every venue has."""
    out = []
    for var in ('TEXMFDIST', 'TEXMFLOCAL', 'TEXMFSYSVAR', 'TEXMFSYSCONFIG', 'TEXMFVAR', 'TEXMFCONFIG', 'TEXMFMAIN'):
        for p in re.split(r'[:,{}]+', tool('kpsewhich', '-var-value', var).strip()):
            if p.strip('!').startswith('/'):
                out.append(os.path.realpath(p.strip('!')) + os.sep)
    return tuple(set(out))


def read_inputs(fls, cwd):
    """The files a LaTeX run read, those it wrote, and those it read by a name
    that starts with ../ (above the folder of the paper)."""
    got, made, above = [], set(), set()
    with open(fls, encoding='utf-8', errors='replace') as f:
        for line in f:
            kind, _, name = line.rstrip('\n').partition(' ')
            if kind == 'PWD':
                cwd = name
            elif kind == 'INPUT':
                got.append(os.path.normpath(os.path.join(cwd, name)))
                if os.path.normpath(name).startswith('..' + os.sep):
                    above.add(got[-1])
            elif kind == 'OUTPUT':
                made.add(os.path.normpath(os.path.join(cwd, name)))
    if os.path.normpath(fls) == os.path.normpath(os.path.join(server.PAPER, server.stem() + '.fls')):       # (not of a run in the cache)
        here = server.moved_here(next((p for p in got if os.path.basename(p) == os.path.basename(server.MAIN)), ''))
        got, made, above = [here(p) for p in got], {here(p) for p in made}, {here(p) for p in above}
    return [p for p in dict.fromkeys(got) if p not in made], made, above


def kpse(name, env, cwd=''):
    cwd = cwd or server.PAPER
    try:
        r = subprocess.run(['kpsewhich', name], capture_output=True, text=True, errors='replace', timeout=30, env=env, cwd=cwd)
        p = r.stdout.strip().split('\n')[0]
        return os.path.normpath(os.path.join(cwd, p)) if p else ''
    except (OSError, subprocess.TimeoutExpired):
        return ''


def source_dir():
    return os.path.normpath(os.path.join(server.PAPER, os.path.dirname(server.MAIN)))


def bibs_from_paper(text):
    """\\bibliography{../x} with the full path: BibTeX runs in another folder,
    and looks for a name with ../ from there only."""
    def full(name):
        path = os.path.normpath(os.path.join(source_dir(), name.strip()))
        return path if name.strip().startswith('../') and not re.search(r'[\s,{}%#]', path) else name
    return re.sub(r'(\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{)([^}]*)(?=\})', lambda m: m.group(1) + ','.join(full(n) for n in m.group(2).split(',')), text)


def build_runs():
    b = server.BUILDER
    return bool(b) and ((getattr(b, 'state', None) or {}).get('state') == 'running' or b.wanted.is_set())


def stamp(base):
    try:
        return os.stat(base + '.fls').st_mtime_ns
    except OSError:
        return 0


def last_run(job, work):
    """The base path of a finished run (.fls, .aux, .bbl): the paper's own
    build when nothing changed since, else one made in the cache.  LaTeX writes
    the .fls while it works: in the middle of a build it is new, and the files
    that are read later are not in it yet.  The PDF is closed at the end."""
    base, until = os.path.join(server.PAPER, server.stem()), time.time() + TIMEOUT
    while not job['old'] and build_runs() and time.time() < until:
        job['step'] = 'Waiting for the build to end…'
        time.sleep(.2)
    if not job['old'] and all(os.path.isfile(base + e) for e in ('.fls', '.aux', '.pdf')) and not build_runs() \
            and os.path.getmtime(base + '.pdf') >= os.path.getmtime(base + '.fls') - 2 \
            and os.path.getmtime(base + '.fls') >= max(os.path.getmtime(os.path.join(server.PAPER, n)) for n in job['texts'] if os.path.isfile(os.path.join(server.PAPER, n))) - 1:
        return base
    job['step'] = 'Building the paper to see which files it needs…'
    src, out = os.path.join(work, 'src'), os.path.join(work, 'out')
    os.makedirs(out)
    for name, text in job['texts'].items():
        path = os.path.normpath(os.path.join(src, name))
        if not path.startswith(src + os.sep):
            if name in job['changed']:
                raise ValueError(f'{name} is outside the folder of the paper: save it first')
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as f:
            f.write(textfiles.encode(bibs_from_paper(server.INPUT_RE.sub(lambda m: m.group(0).replace('{./', '{'), text)),
                                     textfiles.of_copy(job['texts'].values(), os.path.join(server.PAPER, name))))
        os.makedirs(os.path.join(out, os.path.dirname(name)), exist_ok=True)
    env = server.build_env()
    env['TEXINPUTS'] = src + ':' + env.get('TEXINPUTS', '')
    r = server.run_tex([*server.latexmk(), '-interaction=nonstopmode', '-halt-on-error', '-outdir=' + out, os.path.join(src, server.MAIN)], TIMEOUT, env)
    base = os.path.join(out, os.path.basename(server.stem()))
    if not os.path.isfile(base + '.pdf') or not os.path.isfile(base + '.fls'):
        raise ValueError('The paper does not build: ' + server.build_error(r, out))
    return base


def needed_files(job, base, work):
    """{name in the archive: source path or text}, and what was noticed."""
    paper, main = os.path.realpath(server.PAPER), server.MAIN
    root = os.path.realpath(server.source_root())
    src = os.path.join(work, 'src')
    trees, env = tex_trees(), server.build_env()
    files, notes = {}, []
    inputs, made, above = read_inputs(base + '.fls', server.PAPER)
    aux = ''
    for p in {base + '.aux', *[m for m in made if m.endswith('.aux')]}:
        aux += server.read_path(p) + '\n'
    biber = os.path.isfile(base + '.bcf')
    if job['bib']:
        bibs = [b for m in re.finditer(r'\\bibdata\{([^}]*)\}', aux) for b in m.group(1).split(',')]
        if biber:
            bibs += re.findall(r'<bcf:datasource[^>]*datatype="bibtex"[^>]*>([^<]+)<', server.read_path(base + '.bcf'))
        for b in dict.fromkeys(b.strip() for b in bibs):
            if b.endswith('-blx'):
                continue
            bib = b if b.endswith('.bib') else b + '.bib'
            p = kpse(bib, env) or kpse(bib, env, source_dir())        # (BibTeX ran beside a main file in a subfolder: ../../refs.bib is named from there)
            if p and (os.path.isabs(b) or os.path.normpath(b).startswith('..' + os.sep)) and not os.path.realpath(p).startswith((paper + os.sep, root + os.sep)):
                notes.append(f'{os.path.relpath(p, server.PAPER)} is outside the folder of the paper and not in the archive: the .bbl has its references')
            elif p:
                inputs.append(p)
            else:
                notes.append(f'{b}.bib was not found')
    for m in re.finditer(r'\\bibstyle\{([^}]*)\}', aux):
        p = kpse(m.group(1) + '.bst', env)
        if p and job['bib']:
            inputs.append(p)

    def put(name, what):
        if name in files and files[name] != what:
            raise ValueError(f'two files would be {name} in the archive')
        files[name] = what
    for p in inputs:
        # put below; a build in the cache can also read the older one of the paper
        if p in (os.path.normpath(base + '.bbl'), os.path.normpath(os.path.join(server.PAPER, server.stem() + '.bbl'))) and os.path.isfile(base + '.bbl'):
            continue
        real = os.path.realpath(p)
        if p.startswith(src + os.sep):                       # a text of the page
            name = os.path.relpath(p, src)
            real = os.path.realpath(os.path.join(paper, name))
        if not os.path.isfile(real) and os.path.relpath(p, src) not in job['texts']:
            continue
        rel = os.path.relpath(real, paper)
        if os.path.basename(real) in PRIVATE or real.startswith(trees) or re.search(r'\.(?:aux|out|toc|lof|lot|fls|log|bcf|run\.xml|fdb_latexmk|synctex\.gz)$', real):
            continue
        if rel == main:
            put(os.path.basename(main), rel)
        elif root != paper and real.startswith(paper + os.sep) and re.search(r'\{' + re.escape(os.path.splitext(os.path.relpath(real, root))[0]) + r'(?:\.\w+)?\}', ' '.join(job['texts'].values())):
            put(os.path.relpath(real, root), rel)       # named from the folder of the paper (a copy for the anonymous version)
        elif real.startswith(paper + os.sep) and not rel.startswith(('.paper-editor' + os.sep, '.git' + os.sep)):
            put(rel, rel)
        elif real.startswith(root + os.sep) and os.sep + '.paper-editor' + os.sep not in real:
            put(os.path.relpath(real, root), rel)
        elif p in above or real.startswith(os.path.realpath(server.ROOT) + os.sep) and not real.startswith(os.path.realpath(server.CLASSES) + os.sep) \
                or '..' + os.sep + os.path.splitext(os.path.basename(real))[0] in ' '.join(job['texts'].values()):
            raise ValueError(f'The paper reads {rel}, which is outside its folder. Copy it into the folder first')
        elif os.path.dirname(real).startswith(os.path.realpath(server.CACHE)) or real.startswith(('/etc/', '/usr/', '/var/')):
            continue
        else:                       # a class of the editor or of the user's own TeX folder
            put(os.path.basename(real), real)
            notes.append(f'{os.path.basename(real)} comes from {os.path.dirname(real).replace(os.path.expanduser("~"), "~", 1)}')
    if os.path.isfile(base + '.bbl'):
        put(os.path.splitext(os.path.basename(main))[0] + '.bbl', base + '.bbl')
    if os.path.basename(main) not in files:
        put(os.path.basename(main), main)
    return files, notes


def same_text(a, b):
    """'' when two PDFs have the same pages, else how they differ."""
    x, y = pdf_texts(a), pdf_texts(b)
    if len(x) != len(y):
        return f'{len(y)} pages, and the PDF of the paper has {len(x)}'
    for p, (s, t) in enumerate(zip(x, y), 1):
        if re.sub(r'\s+', '', s) != re.sub(r'\s+', '', t):
            return f'the text of page {p} is not that of the PDF of the paper'
    return ''


def make(job):
    work = job['work']
    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work)
    base = last_run(job, work)
    job['step'] = 'Collecting the files…'
    was = stamp(base)
    files, notes = needed_files(job, base, work)
    if base == os.path.join(server.PAPER, server.stem()) and (build_runs() or stamp(base) != was):
        job['old'] = True          # a build began while its files were read: one of our own, then
        base = last_run(job, work)
        files, notes = needed_files(job, base, work)
    pack, stripped, named = os.path.join(work, 'pack'), 0, 0
    for name, source in files.items():
        path = os.path.normpath(os.path.join(pack, name))
        if not path.startswith(pack + os.sep):
            raise ValueError(f'{name} would leave the archive')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        full = source if os.path.isabs(source) else os.path.join(server.PAPER, source)
        text = job['texts'].get(source)
        if text is None and name.endswith(('.tex', '.tikz', '.pgf')):
            try:
                text = textfiles.read(full)
            except OSError:
                text = None
        if text is None or '�' in text:
            shutil.copyfile(full, path)
            continue
        gone = [(units_to(text, a), units_to(text, b)) for a, b in job.get('out', {}).get(source, [])]
        new = without_origin(unprinted(text, gone))
        named += new != without_origin(text)
        if job['strip']:
            cut = strip_comments(new)
            stripped += cut != new
            new = cut
        with open(path, 'wb') as f:
            f.write(textfiles.encode(new, textfiles.of_copy(job['texts'].values(), full)))
    if job['strip'] and any(n.endswith(('.sty', '.cls')) for n, s in files.items() if not os.path.isabs(s)):
        notes.append('the comments of .sty and .cls files stay')
    if named:
        notes.append('what only the other version of the paper prints is left out')
    zipped = os.path.join(work, 'archive.zip')
    with zipfile.ZipFile(zipped, 'w', zipfile.ZIP_DEFLATED) as z:
        for name in sorted(files):              # no dates and no owners
            info = zipfile.ZipInfo(name.replace(os.sep, '/'), (1980, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            with open(os.path.join(pack, name), 'rb') as f:
                z.writestr(info, f.read())
    # the proof: unpacked in a new folder, built with nothing but the TeX installation
    job['step'] = 'Building the archive in a new folder…'
    proof = os.path.join(work, 'proof')
    with zipfile.ZipFile(zipped) as z:
        z.extractall(proof)
    env = {k: v for k, v in os.environ.items() if k not in ('TEXINPUTS', 'BIBINPUTS', 'BSTINPUTS')}
    env['TEXMFHOME'] = os.path.join(work, 'no-texmf')
    main = os.path.basename(server.MAIN)
    engine = {'pdf': '-pdf', 'xe': '-pdfxe', 'lua': '-pdflua'}[job['engine']]
    r = server.run_tex(['latexmk', '-norc', '-cd', engine, *([] if job['bib'] else ['-bibtex-']), '-interaction=nonstopmode', '-halt-on-error', os.path.join(proof, main)], TIMEOUT, env)
    pdf = os.path.join(proof, os.path.splitext(main)[0] + '.pdf')
    if not os.path.isfile(pdf):
        job['proof'] = 'error'
        own = getattr(server.BUILDER, 'state', None) or {}
        job['message'] = ('The paper does not build, and neither does the archive: ' if own.get('state') == 'error' else 'The archive does not build on its own: ') + server.build_error(r, proof)
    else:
        differs = same_text(base + '.pdf', pdf)
        job['proof'] = 'differs' if differs else 'ok'
        job['message'] = differs and f'The archive builds, but not to the same PDF: {differs}'
        job['pages'] = len(pdf_texts(pdf))
    os.makedirs(job['folder'], exist_ok=True)
    shutil.copyfile(zipped, job['path'] + '.tmp')
    os.replace(job['path'] + '.tmp', job['path'])
    job['files'] = [{'name': n, 'size': os.path.getsize(os.path.join(pack, n))} for n in sorted(files)]
    if job['anonymous']:
        job['leaks'], job['unseen'] = anonymous.look({n: os.path.join(pack, n) for n in files}, job['names'])
        job['searched'] = [n for _, n in job['names']]
    else:
        job['leaks'] = []
    job.update(notes=list(dict.fromkeys(notes)), stripped=stripped, size=os.path.getsize(zipped), at=datetime.datetime.now().strftime('%H:%M'))


def run(job):
    try:
        make(job)
        job['state'] = 'done'
    except server.features.loops.Endless as e:
        job.update(state='error', message=str(e))
    except subprocess.TimeoutExpired:
        job.update(state='error', message=f'the build took more than {TIMEOUT} seconds')
    except Exception as e:
        job.update(state='error', message=str(e) or type(e).__name__)
    finally:
        shutil.rmtree(job['work'], ignore_errors=True)


def archive(handler, req):
    v = pick_venue(req)
    if not v:
        return handler.send(400, {'error': 'no such venue'})
    try:
        changed, out = request_texts(req)
        paper = Paper(changed)
    except ValueError as e:
        return handler.send(400, {'error': str(e)})
    own, key = settings(), (server.STATE, server.MAIN)
    folder = os.path.join(server.STATE, 'submission')
    name = f'{os.path.basename(server.stem())}-{v["id"]}.zip'
    job = {'state': 'running', 'step': 'Starting…', 'message': '', 'proof': '', 'texts': paper.raw, 'out': out if v.get('anonymous') else {}, 'changed': set(changed), 'old': pdf_state(paper)[1],
           'strip': own['strip'], 'bib': own['bib'], 'anonymous': bool(v.get('anonymous')), 'names': who() + [('own', n) for n in own['names']],
           'engine': server.tex_engine(), 'work': os.path.join(server.CACHE, 'submission-' + hashlib.sha1('\0'.join(key).encode()).hexdigest()[:12]), 'folder': folder, 'name': name, 'path': os.path.join(folder, name)}
    with LOCK:
        if (JOBS.get(key) or {}).get('state') == 'running':
            return handler.send(409, {'error': 'the archive is being made already'})
        JOBS[key] = job
    server.ensure_state()
    threading.Thread(target=run, args=(job,), daemon=True).start()
    return handler.send(200, {'ok': True})


def shown_job():
    job = JOBS.get((server.STATE, server.MAIN))
    return {k: job[k] for k in ('state', 'step', 'message', 'proof', 'pages', 'files', 'leaks', 'unseen', 'searched', 'notes', 'stripped', 'size', 'at', 'name', 'path', 'strip') if k in job} if job else None


def get(handler, query):
    return handler.send(200, {'venues': venues(), 'settings': settings(), 'archive': shown_job(), 'rules': own_file()})


def get_archive(handler, query):
    return handler.send(200, {'archive': shown_job()})


def get_zip(handler, query):
    job = JOBS.get((server.STATE, server.MAIN))
    if not job or job['state'] != 'done' or not os.path.isfile(job['path']):
        return handler.send(404, {'error': 'no archive'})
    with open(job['path'], 'rb') as f:
        return handler.send(200, f.read(), 'application/zip')


def show(handler, req):
    """The folder of the archive, in the user's own file manager."""
    job = JOBS.get((server.STATE, server.MAIN))
    if not job or job['state'] != 'done' or not os.path.isfile(job['path']):
        return handler.send(404, {'error': 'the archive is no longer there: make it again'})
    cmd = shutil.which('xdg-open' if sys.platform.startswith('linux') else 'open')
    if not cmd or os.environ.get('PE_NO_FILE_DIALOG'):
        return handler.send(200, {'shown': False, 'path': job['path']})
    subprocess.Popen([cmd, job['folder']], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return handler.send(200, {'shown': True, 'path': job['path']})


GET = {'/api/submit': get, '/api/submit/archive': get_archive, '/api/submit/progress': get_progress, '/api/submit/zip': get_zip}
POST = {'/api/submit/check': check, '/api/submit/settings': post_settings, '/api/submit/venue': post_venue, '/api/submit/make': archive, '/api/submit/show': show}
