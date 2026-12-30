"""The panel EasyCrypt: which claims of the paper have a formal counterpart in
the .ec files of its project, and what is known about each of them.

Three things are kept apart, because EasyCrypt does not say them together:
what a file says (read here, from its text: axioms, admits, what a proof
names), what a replay by easycrypt accepted, and which file it was given.
`easycrypt compile F.ec` replays the proofs of F.ec only.  It skips those of
the files F.ec requires, and it accepts a file that ends inside a proof or
right after a `clone ... proof *`.  So a check runs on a copy of the files,
with two lines added at the end of the copy: a theory, which EasyCrypt refuses
while something is left to prove, and `print axiom`.

The links are in easycrypt-links.json in the paper's folder, the results of
the checks in .paper-editor/easycrypt-checks.json.  No .ec file is written.
"""
import atexit
import bisect
import configparser
import difflib
import glob
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import threading
import time

server = None
LINKS = 'easycrypt-links.json'
SKIP = {'node_modules', '_build', '_opam', '__pycache__', 'converted'}
MAX_FILES, MAX_SIZE = 3000, 4_000_000
LOCK = threading.RLock()


# ------------------------------------------------------------- reading .ec

def blank(text):
    """The text with its comments (they nest) as spaces and the full stops of
    its strings as another sign, at the same offsets; and the comments' spans."""
    out, spans, depth, start, at = [], [], 0, 0, 0
    for m in re.finditer(r'\(\*\)|\(\*|\*\)|"[^"\n]*"', text):
        t = m.group()
        if t == '(*)' and not depth:      # the operator, not a comment
            continue
        if t[0] == '"':
            if not depth and '.' in t:
                out += [text[at:m.start()], t.replace('.', '\x01')]
                at = m.end()
        elif t[:2] == '(*':
            if not depth:
                start = m.start()
            depth += 1
        elif depth:
            depth -= 1
            if not depth:
                out += [text[at:start], re.sub(r'[^\n]', ' ', text[start:m.end()])]
                at = m.end()
                spans.append((start, at))
    if depth:
        out += [text[at:start], re.sub(r'[^\n]', ' ', text[start:])]
        spans.append((start, len(text)))
    else:
        out.append(text[at:])
    return ''.join(out), spans


STOP = re.compile(r'(?<!\.)\.(?=\s|\Z)')
LEAD = re.compile(r'\s*((?:(?:local|declare|abstract|global)\s+)*)([a-z]\w*)')
NAME = re.compile(r"[A-Za-z_][\w']*(?:\.[A-Za-z_][\w']*)*")
# a sentence that starts with one of these is no tactic
TOP = {'lemma', 'axiom', 'op', 'const', 'abbrev', 'pred', 'inductive', 'type', 'module', 'theory', 'section',
       'end', 'clone', 'require', 'from', 'realize', 'instance', 'subtype', 'notation'}
LOGIC = {'lemma', 'equiv', 'hoare', 'phoare', 'ehoare'}
DEFS = {'op', 'const', 'abbrev', 'pred', 'inductive', 'type', 'module', 'module type', 'subtype'}
TAGS = {'lossless': 'll', 'uniform': 'uni', 'full': 'fu', 'funiform': 'funi'}


def digest(clean):
    return hashlib.sha1(' '.join(clean.split()).encode()).hexdigest()[:12]


def _equals(s):
    """Whether a declaration has a definition: an = outside brackets."""
    depth = 0
    for m in re.finditer(r'[(\[{]|[)\]}]|[=<>!+*/\\&|^~-]+', s):
        t = m.group()
        if t in '([{':
            depth += 1
        elif t in ')]}':
            depth -= 1
        elif t == '=' and depth <= 0:
            return True
    return False


def _names(kind, rest):
    """The names a declaration gives, and its tags ([lossless])."""
    tags = []
    while True:
        m = re.match(r'\s*(?:nosmt\b|\[([^\]]*)\])', rest)
        if not m or (m.group(1) is None and not m.group().strip()):
            break
        tags += re.findall(r'\w+', m.group(1) or '')
        rest = rest[m.end():]
    if kind == 'type':
        rest = re.sub(r"^\s*(?:\([^)]*\)|'\w+)", '', rest)
    if kind == 'module':                  # module (M : T) = ..., module (M (A : Adv) : T) (O : Oracle) = ...
        rest = re.sub(r'^\s*\(', '', rest)
    m = re.match(r"\s*(?:([A-Za-z_][\w']*)|\(\s*([^\s\w()]+)\s*\)|\"([^\"]*)\")", rest)
    if not m:
        return [], tags
    names = [m.group(1) or m.group(2) or m.group(3).replace('\x01', '.')]
    if kind in ('op', 'const', 'type', 'pred'):
        more = re.match(r"(?:\s*,\s*[A-Za-z_][\w']*)+", rest[m.end():])
        if more:
            names += re.findall(r"[A-Za-z_][\w']*", more.group())
    return names, tags


def _clone(s):
    """clone import T as X with ... proof ...: its parts."""
    m = re.match(r"\s*(?:local\s+)?clone\s+(?:(import|export|include)\s+)?([A-Za-z_][\w'.]*)(?:\s+as\s+([A-Za-z_][\w']*))?", s)
    if not m:
        return None
    c = {'mode': m.group(1), 'base': m.group(2), 'name': m.group(3) or m.group(2).split('.')[-1],
         'all': False, 'left': [], 'by': [], 'subst': {}}
    rest = s[m.end():]
    p = re.search(r'\bproof\b', rest)
    for a, b in re.findall(r"\b(?:axiom|lemma)\s+([\w'.]+)\s*(?:<-|=|<=)\s*([\w'.]+)", rest[:p.start()] if p else rest):
        c['subst'][a] = b
    if p:
        clause = re.split(r'\b(?:rename|remove|with)\b', rest[p.end():])[0]
        depth, part, parts = 0, '', []
        for ch in clause:
            depth += (ch in '([{') - (ch in ')]}')
            if ch == ',' and depth <= 0:
                parts.append(part)
                part = ''
            else:
                part += ch
        for part in parts + [part]:
            q = re.match(r"\s*(\*|[A-Za-z_][\w'.]*)\s*(by\b)?", part)
            if q and q.group(1) == '*':
                c['all'] = 'by' if q.group(2) else 'left'
            elif q:
                c['by' if q.group(2) else 'left'].append(q.group(1))
    return c


def parse(text):
    """What the text of an .ec file declares, in order."""
    clean, comments = blank(text)
    starts = [0] + [m.end() for m in re.finditer('\n', text)]
    line = lambda at: bisect.bisect_right(starts, at)
    items, clones, requires, scopes, hints = [], [], [], [], set()
    proof = None        # the item whose proof is being read
    pending = None      # the clone whose axioms are being realised
    nsec, last = 0, ''
    ends = {b: a for a, b in comments}
    ends_at = sorted(ends)

    def theories():
        return [n for k, n, _ in scopes if k == 'theory']

    def add(name, kind, a, b, s, **more):
        i = bisect.bisect_right(ends_at, a) - 1       # the comment right above
        doc = ''
        if i >= 0 and not clean[ends_at[i]:a].strip() and text.count('\n', ends_at[i], a) <= 1:
            doc = text[ends[ends_at[i]]:ends_at[i]].strip('(* )\n\t')
        it = {'name': name, 'kind': kind, 'path': '.'.join(theories() + [name]), 'line': line(a), 'to': line(b), 'last': line(b),
              'a': a, 'b': b, 'own': 'defined', 'says': set(NAME.findall(s)), 'names': set(), 'doc': doc, 'smt': False,
              'section': next((n for k, _, n in reversed(scopes) if k == 'section'), None),
              'abstract': [i for i, (k, _, ab) in enumerate(scopes) if k == 'theory' and ab] != []}
        it.update(more)
        items.append(it)
        return it

    def close(own):
        nonlocal proof
        if proof is not None and proof['own'] != 'admitted':
            proof['own'] = own
        proof = None

    def feed(s, b):
        proof['names'].update(NAME.findall(s))
        proof['last'] = line(b)
        if re.search(r'\badmit(?:ted)?\b', s):
            proof['own'] = 'admitted'
        if re.search(r'\bsmt\b|/#', s):
            proof['smt'] = True

    at = 0
    for m in STOP.finditer(clean):
        a, b = at, m.end()
        at = b
        s = clean[a:m.start()]
        a += len(s) - len(s.lstrip())
        s = s.strip()
        if not s:
            continue
        h = LEAD.match(s)
        mods, word = (h.group(1).split(), h.group(2)) if h else ([], '')
        if proof is not None and (word in TOP or mods):
            close('open')
        if proof is not None:
            feed(s, b)
            if word in ('qed', 'admitted'):
                close('proof')
            elif word == 'abort':
                items.remove(proof)
                proof = None
            continue
        last = word
        if word not in ('realize', 'proof', 'qed', ''):
            pending = None if word in TOP else pending
        rest = s[h.end():] if h else ''
        if word == 'require' or word == 'from':
            r = re.match(r"(?:from\s+(\w+)\s+)?require\s+(?:import\s+|export\s+)?(.*)", s, re.S)
            if r:
                requires += [(r.group(1), n) for n in re.findall(r"[A-Za-z_][\w']*", r.group(2))]
        elif word == 'theory':
            n = NAME.findall(rest)
            scopes.append(('theory', n[-1] if n else '?', 'abstract' in mods))
        elif word == 'section':
            nsec += 1
            scopes.append(('section', '', nsec))
        elif word == 'end':
            kind = 'section' if re.match(r'\s*section\b', rest) else 'theory'
            for i in range(len(scopes) - 1, -1, -1):
                if scopes[i][0] == kind:
                    del scopes[i:]
                    break
        elif word == 'clone':
            c = _clone(s)
            if c:
                c.update(says=set(NAME.findall(s)), smt=bool(re.search(r'\bsmt\b', s)), line=line(a), path='.'.join(theories() + ([] if c['mode'] == 'include' else [c['name']])), done=[], at=len(items))
                clones.append(c)
                pending = c if c['all'] == 'left' or c['left'] else None
                last = 'clone' if pending else ''
        elif word == 'realize':
            r = re.match(r"\s*([A-Za-z_][\w'.]*)", rest)
            if not r:
                continue
            name, by = r.group(1), re.search(r'\bby\b', rest)
            it = add(name.split('.')[-1], 'realize', a, b, s, own='proof')
            if pending:
                pending['done'].append(name)
                it['path'] = (pending['path'] + '.' if pending['path'] else '') + name
            proof = it
            if by:
                feed(rest[by.end():], b)
                close('proof')
        elif word == 'hint':
            hints.update(NAME.findall(rest))
        elif word == 'axiom':
            for n in _names(word, rest)[0]:
                add(n, 'hypothesis' if 'declare' in mods else 'axiom', a, b, s, own='axiom')
        elif word in LOGIC:
            names = _names(word, rest)[0]
            if not names:
                continue
            by = re.search(r'\bby\b', s)
            it = add(names[0], word, a, a + len(s[:by.start()].rstrip()) if by else b, s[:by.start()] if by else s, own='proof', local='local' in mods)
            proof = it
            if by:
                feed(s[by.end():], b)
                close('proof')
        elif word in DEFS or word == 'notation':
            kind = word
            if word == 'module':
                t = re.match(r'\s*type\b', rest)
                if t:
                    kind, rest = 'module type', rest[t.end():]
            names, tags = _names(kind, rest)
            made = kind in ('module', 'module type', 'inductive', 'abbrev', 'subtype') and 'declare' not in mods or _equals(rest)
            for n in names:
                add(n, kind, a, b, s, own='defined' if made else 'declared', local='local' in mods, declare='declare' in mods)
                for t in tags:
                    if t in TAGS and not made:
                        add(f'{n}_{TAGS[t]}', 'axiom', a, b, s, own='axiom', made=True)
            g = re.search(r"\}\s*as\s+([A-Za-z_][\w']*)\s*$", rest)
            if g and word in ('op', 'const') and not made:
                add(g.group(1), 'axiom', a, b, s, own='axiom', made=True)
    if proof is not None:
        close('open')
    return {'text': text, 'clean': clean, 'hash': digest(clean), 'items': items, 'clones': clones, 'requires': requires, 'hints': hints,
            'lines': len(starts), 'starts': starts, 'comments': comments,
            'ends_open': last == 'clone', 'unclosed': [k for k, _, _ in scopes]}


# ------------------------------------------------------------- the files

_PARSED = {}       # real path -> (mtime, size, parsed)


def load(path):
    try:
        st = os.stat(path)
        old = _PARSED.get(path)
        if old and old[:2] == (st.st_mtime_ns, st.st_size):
            return old[2]
        if st.st_size > MAX_SIZE:
            return None
        with open(path, encoding='utf-8', errors='replace') as f:
            p = parse(f.read())
    except OSError:
        return None
    _PARSED[path] = (st.st_mtime_ns, st.st_size, p)
    return p


def bound():
    """No .ec file outside this folder is read: the project's work tree, or
    the folder above the paper, as for its listings."""
    return server.listing_root()


def within(path, root):
    return path == root or path.startswith(root.rstrip(os.sep) + os.sep)


def walk(top, limit=MAX_FILES):
    out, seen, own = [], 0, os.path.realpath(server.STATE)      # (the copy a check runs on is in there)
    for d, dirs, names in os.walk(top):
        seen += 1
        dirs[:] = sorted(x for x in dirs if not x.startswith('.') and x not in SKIP and os.path.join(d, x) != own) if d.count(os.sep) - top.count(os.sep) < 9 and seen < 6000 else []
        out += [os.path.join(d, n) for n in sorted(names) if n.endswith(('.ec', '.eca'))]
        if len(out) > limit:
            return out[:limit]
    return out


def read_links():
    try:
        with open(os.path.join(server.PAPER, LINKS), encoding='utf-8') as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = {}
    d = d if isinstance(d, dict) else {}
    good = []
    for x in d['links'] if isinstance(d.get('links'), list) else []:
        if isinstance(x, dict) and isinstance(x.get('paper'), dict):
            ec = x['ec'] if isinstance(x.get('ec'), list) else []
            good.append(dict(x, ec=[e for e in ec if isinstance(e, dict) and isinstance(e.get('file'), str) and isinstance(e.get('name'), str)]))
    lst = [x for x in d.get('listings', []) if isinstance(x, dict) and isinstance(x.get('src'), str) and isinstance(x.get('text'), str)] \
        if isinstance(d.get('listings'), list) else []
    return {'folder': d.get('folder') if isinstance(d.get('folder'), str) else None, 'links': good, 'listings': lst}


def write_links(d):
    path = os.path.join(server.PAPER, LINKS)
    if not d['links'] and not d['listings'] and not d['folder'] and not os.path.exists(path):
        return
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump({k: v for k, v in d.items() if v}, f, indent=1, ensure_ascii=False)
        f.write('\n')
    os.replace(path + '.tmp', path)


def project_file(d):
    """The easycrypt.project that EasyCrypt would use for a file of folder d."""
    top = bound()
    while within(d, top):
        p = os.path.join(d, 'easycrypt.project')
        if os.path.isfile(p):
            return p
        if os.path.dirname(d) == d:
            break
        d = os.path.dirname(d)
    return None


class _Many(dict):
    """idirs may stand several times in one section."""
    def __setitem__(self, k, v):
        if isinstance(v, list) and isinstance(self.get(k), list):
            v = self[k] + v
        super().__setitem__(k, v)


def project(path):
    """The settings of an easycrypt.project: include folders and provers."""
    out = {'idirs': [], 'rdirs': [], 'keep': [], 'why3': False}
    if not path:
        return out
    cp = configparser.RawConfigParser(strict=False, dict_type=_Many, empty_lines_in_values=False)
    try:
        with open(path, encoding='utf-8', errors='replace') as f:
            cp.read_file(f)
        vals = dict(cp.items('general')) if cp.has_section('general') else {}
    except (OSError, configparser.Error):
        return out
    for k, v in vals.items():
        lines = [x.strip().strip('"') for x in str(v).split('\n') if x.strip()]
        if k in ('idirs', 'rdirs'):
            out[k] = lines
        elif k in ('provers', 'timeout', 'quorum', 'pragmas'):
            out['keep'] += [(k, x) for x in lines]
        elif k == 'why3':
            out['why3'] = True
    return out


def include_dirs(proj):
    """[(namespace or None, folder, below too)] of an easycrypt.project."""
    p, out = project(proj), []
    for key in ('idirs', 'rdirs'):
        for v in p[key]:
            m = re.match(r'([A-Za-z_]\w*):(.*)', v)
            ns, d = (m.group(1), m.group(2)) if m else (None, v)
            out.append((ns, os.path.realpath(os.path.join(os.path.dirname(proj), os.path.expanduser(d))), key == 'rdirs'))
    return out


_DEV = {}


def develop(folder):
    """The Dev of a folder, kept while none of the files changed."""
    new = Dev(folder)
    for n in new.order:
        new.dirs(n)
    projects = tuple(sorted({(p, os.path.getmtime(p)) for p, _ in new.projects.values() if p}))
    key = (new.folder, projects, tuple((n, id(new.files[n])) for n in new.order))
    if _DEV.get('key') != key or _DEV['dev'].named != folder:
        _DEV.update(key=key, dev=new)
        new.link()
    return _DEV['dev']


class Dev:
    """The .ec files of the paper's project, read again where they changed."""

    def __init__(self, folder=None):
        paper, top = os.path.realpath(server.PAPER), bound()
        found = []
        self.named = folder
        if folder is not None:
            d = os.path.realpath(os.path.join(paper, folder))
            found = walk(d) if within(d, top) and os.path.isdir(d) else []
            self.folder = d if within(d, top) else paper
        else:
            for d in dict.fromkeys((paper, top)):
                found = walk(d)
                if found:
                    break
            self.folder = os.path.commonpath([os.path.dirname(f) for f in found]) if found else paper
        self.files, self.order, self.projects = {}, [], {}
        for f in found:
            self._add(f, top)
        for f in list(self.order):       # the include folders of the project
            for _, d, below in self.dirs(f):
                if within(d, top) and not within(d, self.folder):
                    for g in (walk(d) if below else sorted(glob.glob(os.path.join(glob.escape(d), '*.ec*')))):
                        if g.endswith(('.ec', '.eca')):
                            self._add(g, top)
        self.by_base = {}
        for n in self.order:
            self.by_base.setdefault(os.path.splitext(os.path.basename(n))[0], []).append(n)

    def link(self):
        """The tables of names (some work for a large development)."""
        self.item_named, self.clone_named, self.clone_open = {}, {}, []
        for n in self.order:
            for i, it in enumerate(self.files[n]['items']):
                self.item_named.setdefault(it['name'].split('.')[-1], []).append((n, i, it))
            for i, c in enumerate(self.files[n]['clones']):
                self.clone_named.setdefault(c['name'], []).append((n, i, c))
                if c['mode']:
                    self.clone_open.append((n, i, c))
        self._closure, self._rank, self._base, self._edges = {}, {}, {}, {}

    def _add(self, path, top):
        real = os.path.realpath(path)
        name = os.path.relpath(path, self.folder)
        if name in self.files or not within(real, top):
            return
        p = load(real)
        if p:
            self.files[name] = p
            self.order.append(name)

    def path(self, name):
        return os.path.normpath(os.path.join(self.folder, name))

    def dirs(self, name):
        d = os.path.dirname(self.path(name))
        if d not in self.projects:
            pf = project_file(d)
            self.projects[d] = (pf, include_dirs(pf) if pf else [])
        return self.projects[d][1]

    def resolve(self, name, ns, req):
        """The project's file that `require req` in file `name` loads, or None
        (EasyCrypt's library, or a folder that is not read)."""
        bases = self.by_base.get(req, []) + self.by_base.get(req[0].lower() + req[1:], [])
        if not bases:
            return None
        inc = self.dirs(name)
        if ns:
            return next((b for b in bases if any(n == ns and os.path.dirname(self.path(b)) == d for n, d, _ in inc)), None)
        here = os.path.dirname(self.path(name))
        for d, below in [(here, False)] + [(d, below) for n, d, below in inc if n is None]:
            for b in bases:
                bd = os.path.dirname(self.path(b))
                if bd == d or below and within(bd, d):
                    return b
        return bases[0] if len(bases) == 1 else None

    def uses(self, name):
        """(files of the project it requires, names of the others)."""
        own, other = [], []
        for ns, r in self.files[name]['requires']:
            f = self.resolve(name, ns, r)
            if f and f != name:
                own.append(f)
            elif not f:
                other.append(r)
        return list(dict.fromkeys(own)), list(dict.fromkeys(other))

    def closure(self, name):
        """Every file of the project that `name` loads, each after its own."""
        if name not in self._closure:
            out, seen = [], {name}

            def visit(n):
                for f in self.uses(n)[0]:
                    if f not in seen:
                        seen.add(f)
                        visit(f)
                        out.append(f)
            visit(name)
            self._closure[name] = out
        return self._closure[name]

    # ---- names

    def rank(self, name):
        """The files whose items `name` sees: itself, then those it loads, the
        last one first."""
        if name not in self._rank:
            self._rank[name] = {f: k for k, f in enumerate([name] + self.closure(name)[::-1])}
        return self._rank[name]

    def seen(self, table, name, key):
        """What a table has under a key and a file sees, the nearest first."""
        rank = self.rank(name)
        return sorted((x for x in table.get(key, []) if x[0] in rank), key=lambda x: (rank[x[0]], -x[1]))

    def base_of(self, name, qual):
        """The theory a qualifier stands for: a clone's name is its base."""
        if (name, qual) not in self._base:
            now = qual
            for _ in range(8):
                c = next((c for _, _, c in self.seen(self.clone_named, name, now) if c['base'].split('.')[-1] != now), None)
                if not c:
                    break
                now = c['base'].split('.')[-1]
            self._base[(name, qual)] = now
        return self._base[(name, qual)]

    def find(self, name, before, ref, kinds):
        """The item that `ref` names, for item number `before` of a file."""
        *quals, last = ref.split('.')
        if last not in self.item_named:
            return None
        for f, i, it in self.seen(self.item_named, name, last):
            if f == name and i >= before or it['kind'] not in kinds:
                continue
            if quals:
                stem = os.path.splitext(os.path.basename(f))[0]
                chain = [stem[0].upper() + stem[1:]] + it['path'].split('.')[:-1]
                if quals[-1] not in chain and self.base_of(name, quals[-1]) not in chain:
                    continue
            elif it['kind'] == 'realize' and f != name:
                continue
            return f, i, it
        return None

    def item(self, name, path, want=None):
        """(number, item) of a file by its name; of several, the one that says `want`."""
        f = self.files.get(name)
        all_ = [(i, it) for i, it in enumerate(f['items']) if it['path'] == path and it['kind'] != 'realize'] if f else []
        for i, it in all_:
            if want and self.said(name, it) == want:
                return i, it
        return all_[0] if all_ else (None, None)

    def said(self, name, it):
        return digest(self.files[name]['clean'][it['a']:it['b']])

    def statement(self, name, it):
        f = self.files[name]
        return f['text'][it['a']:it['b']]

    def hypotheses(self, name, i, it):
        """What the section of a lemma declares before it: once the section is
        closed, these are premises of the lemma."""
        if it['section'] is None:
            return []
        return [x for x in self.files[name]['items'][:i] if x['section'] == it['section'] and (x['kind'] == 'hypothesis' or x.get('declare'))]

    def meaning(self, name, i, it):
        """The definitions a statement rests on, each with a digest of its
        text: file -> {name: digest}."""
        out, todo, seen = {}, [(name, i, it)] + [(name, i, h) for h in self.hypotheses(name, i, it)], set()
        for _, _, h in todo[1:]:
            out.setdefault(name, {})[h['path']] = self.said(name, h)[:8]
        while todo and len(seen) < 3000:
            f, k, x = todo.pop()
            for ref in x['says']:
                while True:
                    hit = self.find(f, k, ref, DEFS)
                    if hit or '.' not in ref:
                        break
                    ref = ref.rsplit('.', 1)[0]          # M.main -> M
                if not hit or (hit[0], hit[1]) in seen or hit[2] is it:
                    continue
                seen.add((hit[0], hit[1]))
                out.setdefault(hit[0], {})[hit[2]['path']] = self.said(hit[0], hit[2])[:8]
                todo.append(hit)
        return {f: dict(sorted(v.items())) for f, v in sorted(out.items())}

    def rests(self, name, i, it):
        """What the proof names, and the proofs it names in turn: admits,
        unfinished proofs and axioms, each once."""
        out = {'admitted': [], 'open': [], 'axioms': [], 'smt': it['smt']}
        todo, seen = [(name, i, it)], {(name, i)}
        while todo:
            f, k, x = todo.pop()
            for hit, by_clone in self.named_by(f, k, x):
                if (hit[0], hit[1]) in seen or by_clone:
                    continue
                seen.add((hit[0], hit[1]))
                y = hit[2]
                if y['kind'] == 'axiom':
                    out['axioms'].append(hit)
                    continue
                if y['own'] in ('admitted', 'open'):
                    out[y['own']].append(hit)
                out['smt'] = out['smt'] or y['smt']
                todo.append(hit)
        for k in ('admitted', 'open', 'axioms'):
            out[k].sort(key=lambda h: (self.order.index(h[0]), h[1]))
        return out

    def named_by(self, f, k, x):
        """[(item, whether it is an axiom that a clone proves)] of a proof."""
        if (f, k) not in self._edges:
            hits = [(self.find(f, k, ref, LOGIC | {'axiom', 'hypothesis', 'realize'}), ref) for ref in x['names']]
            self._edges[(f, k)] = [(h, h[2]['kind'] == 'axiom' and self.realised(f, ref, h)) for h, ref in hits if h]
        return self._edges[(f, k)]

    def realised(self, name, ref, hit):
        """Whether the clone that `ref` goes through proves the axiom."""
        quals, ax = ref.split('.')[:-1], hit[2]
        stem = os.path.splitext(os.path.basename(hit[0]))[0]
        chain, rank = ax['path'].split('.')[:-1] + [stem[0].upper() + stem[1:]], self.rank(name)
        for f, _, c in self.seen(self.clone_named, name, quals[-1]) if quals else [x for x in self.clone_open if x[0] in rank]:
            if (c['all'] or ax['name'] in c['by'] + c['left'] or ax['name'] in c['subst']) and self.base_of(f, c['base'].split('.')[-1]) in chain:
                return True
        return False

    def may_reach(self, name, near, smt):
        """Whether a proof that does not name these admits could still rest on
        one: through smt, a hint, or an axiom that a clone proves with it."""
        files = [self.files[f] for f in self.closure(name) + [name]]
        clones = [c for f in files for c in f['clones']]
        quiet = set().union(*(f['hints'] for f in files), *(c['says'] for c in clones))
        last = {n.split('.')[-1] for n in quiet}
        return smt or any(c['smt'] for c in clones) or any(x['kind'] == 'realize' or x['name'] in last for _, _, x in near)

    def around(self, name, i):
        """Admits and unfinished proofs that stand before an item, in its file
        or in the files it loads: smt may use them without naming them."""
        out = []
        for f in self.closure(name) + [name]:
            for k, x in enumerate(self.files[f]['items']):
                if (f != name or k < i) and x['own'] in ('admitted', 'open'):
                    out.append((f, k, x))
        return out


# ------------------------------------------------------------- the checks

RUN = {'on': False, 'queue': [], 'file': None, 'line': 0, 'lines': 0, 'since': 0, 'stop': False, 'proc': None, 'done': 0, 'error': None}


def _stop_running():
    p = RUN['proc']
    if p is not None and p.poll() is None:
        server.stop_group(p)


atexit.register(_stop_running)


def tool():
    """The easycrypt command: PE_EASYCRYPT, the one on the PATH, or the newest
    one of an opam switch (a window started from the desktop has no opam PATH)."""
    own = os.environ.get('PE_EASYCRYPT')
    if own is not None:
        return shutil.which(own)
    return shutil.which('easycrypt') or max(glob.glob(os.path.expanduser('~/.opam/*/bin/easycrypt')), key=os.path.getmtime, default=None)


_VERSION = {}


def version(exe):
    if not exe:
        return None
    key = (exe, os.path.getmtime(exe))
    if key not in _VERSION:
        try:
            r = subprocess.run([exe, 'config'], capture_output=True, text=True, errors='replace', timeout=20, stdin=subprocess.DEVNULL)
            m = re.search(r'^git-hash:\s*(\S+)', r.stdout + r.stderr, re.M)
            _VERSION[key] = m.group(1) if m else 'unknown version'
        except (OSError, subprocess.TimeoutExpired):
            _VERSION[key] = 'unknown version'
    return _VERSION[key]


def results_file():
    return os.path.join(server.STATE, 'easycrypt-checks.json')


def results():
    try:
        with open(results_file(), encoding='utf-8') as f:
            d = json.load(f)
        return {k: v for k, v in d.items() if isinstance(v, dict) and isinstance(v.get('deps'), dict) and v.get('result') in ('ok', 'open', 'failed')}
    except (OSError, ValueError, AttributeError):
        return {}


def key_of(dev, name):
    """A file's name in the results: from the paper's folder, so that another
    choice of the .ec folder keeps them."""
    return os.path.relpath(dev.path(name), os.path.realpath(server.PAPER))


END = '\n\n\ntheory PaperEditorEnd. end PaperEditorEnd.\nprint axiom.\n'


def read_axioms(out, dev, name):
    """The answer of `print axiom`: the axioms in the project's own files, and
    how many the library has."""
    own = {os.path.splitext(os.path.basename(f))[0] for f in dev.closure(name) + [name]}
    own |= {s[0].upper() + s[1:] for s in own}
    mine, library, theory = [], 0, ''
    for m in re.finditer(r'^=+ ([\w\'.]+) =+$|^axiom\s+(\S+?)(?=[:\s]).*(?:\n[ \t]+.*)*', out, re.M):
        if m.group(1):
            theory = m.group(1)
        elif theory.split('.')[0] in own:
            mine.append({'name': theory + '.' + m.group(2), 'text': m.group(0)[:2000]})
        else:
            library += 1
    return mine[:2000], library


def copy_out(dev, name, to):
    """The copy a check runs on: the project's files as read, without .eco
    files (with one, EasyCrypt replays nothing), and an easycrypt.project with
    the include folders and prover settings only.  One could name a why3
    configuration, which says what programs to run."""
    top = os.path.commonpath([os.path.dirname(dev.path(f)) for f in dev.order] + [dev.folder])
    files = dict.fromkeys(dev.closure(name) + [name] + dev.order)
    for f in files:
        p = os.path.join(to, os.path.relpath(dev.path(f), top))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'w', encoding='utf-8') as o:
            o.write(dev.files[f]['text'] + (END if f == name else ''))
    dev.dirs(name)
    pf, dirs = dev.projects[os.path.dirname(dev.path(name))]
    lines = ['[general]']
    given = [(n, d) for n, d, below in dirs if not below] + [(n, x) for n, d, below in dirs if below for x in sorted({d} | {os.path.dirname(dev.path(f)) for f in dev.order if within(dev.path(f), d)})]
    if not pf:       # no include folders given: those of the files it loads
        given = [(None, d) for d in dict.fromkeys(os.path.dirname(dev.path(f)) for f in dev.closure(name))]
    given = given or [(None, os.path.dirname(dev.path(name)))]       # (EasyCrypt cannot read an empty section)
    for ns, d in given:
        d = os.path.join(to, os.path.relpath(d, top)) if within(d, top) else d
        lines.append(f'idirs = {ns + ":" if ns else ""}{d}')
    lines += [f'{k} = {v}' for k, v in project(pf)['keep']]
    with open(os.path.join(to, 'easycrypt.project'), 'w', encoding='utf-8') as o:
        o.write('\n'.join(lines) + '\n')
    return os.path.relpath(dev.path(name), top)


def check_one(exe, dev, name, state):
    f = dev.files[name]
    to = os.path.join(server.CACHE, 'easycrypt-check')
    shutil.rmtree(to, ignore_errors=True)
    os.makedirs(to)
    began = time.time()
    n = f['text'].count('\n') + 1       # lines after these are ours
    out, crit, fatal = [], None, ''
    try:
        rel = copy_out(dev, name, to)
        cmd = [exe, 'compile', '-script', '-no-eco', rel]
        if shutil.which('nice'):
            cmd = ['nice', '-n', '10'] + cmd
        with LOCK:
            if state['stop']:
                return None
            p = state['proc'] = subprocess.Popen(cmd, cwd=to, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                                 text=True, errors='replace', start_new_session=True)
        for ln in p.stdout:
            m = re.match(r'P (\d+) ', ln)
            if m:
                state['line'] = min(int(m.group(1)), n)
                continue
            m = re.match(r'E critical .*?: line (\d+)(?: \([^)]*\))?(?: to line \d+ \([^)]*\))?\s*(.*)', ln)
            if m:
                crit = crit or (int(m.group(1)), m.group(2).replace('\\n', '\n').strip())
            elif ln.startswith('E '):
                if not ln.startswith('E warning'):
                    fatal = fatal or ln[2:].strip()
            else:
                if ln.startswith('Fatal error'):
                    fatal = ln.strip()
                out.append(ln)
        code = p.wait()
    finally:
        state['proc'] = None
        shutil.rmtree(to, ignore_errors=True)
    if state['stop']:
        return None
    r = {'hash': f['hash'], 'at': int(time.time()), 'seconds': round(time.time() - began, 1), 'version': version(exe),
         'deps': {key_of(dev, d): dev.files[d]['hash'] for d in dev.closure(name)}, 'library': dev.uses(name)[1], 'result': 'ok'}
    if crit and crit[0] >= n and '[theory] inside a proof' in crit[1]:       # (it may name the line before ours)
        r['result'] = 'open'
    elif crit and crit[0] <= n:
        r.update(result='failed', line=crit[0], error=crit[1][:2000].replace(to + os.sep, ''))
    elif not crit and code != 0:
        r.update(result='failed', line=0, error=(fatal or ''.join(out)[-600:] or f'easycrypt stopped with code {code}').replace(to + os.sep, ''))
    elif not crit:
        r['axioms'], r['library_axioms'] = read_axioms(''.join(out), dev, name)
    return r


def run_checks(exe, folder, names):
    try:
        for name in names:
            with LOCK:
                if RUN['stop']:
                    break
                dev = develop(folder)          # the files as they are now
                if name not in dev.files:
                    RUN['queue'].remove(name)
                    continue
                RUN.update(file=name, line=0, lines=dev.files[name]['lines'], since=time.time())
            r = check_one(exe, dev, name, RUN)
            if r is None:
                break
            with LOCK:
                all_ = results()
                all_[key_of(dev, name)] = r
                server.ensure_state()
                with open(results_file() + '.tmp', 'w', encoding='utf-8') as f:
                    json.dump(all_, f, indent=1, ensure_ascii=False)
                    f.write('\n')
                os.replace(results_file() + '.tmp', results_file())
                RUN['queue'].remove(name)
                RUN['done'] += 1
    except Exception as e:                 # the page must learn that it ended
        RUN['error'] = f'{type(e).__name__}: {e}'
    finally:
        with LOCK:
            RUN.update(on=False, queue=[], file=None, proc=None)


def standing(dev, name, res):
    """What the last check says about a file as it is now:
    none, ok, open, failed, changed (the file), deps (a file it loads)."""
    r = res.get(key_of(dev, name))
    if not r:
        return 'none', None
    if r['hash'] != dev.files[name]['hash']:
        return 'changed', r
    if r['deps'] != {key_of(dev, d): dev.files[d]['hash'] for d in dev.closure(name)}:
        return 'deps', r
    return r['result'], r


# ------------------------------------------------------------- what is known

def day(t):
    return time.strftime('%-d %B %Y, %H:%M', time.localtime(t))


def listed(xs, n=4):
    xs = list(xs)
    return ', '.join(xs[:n]) + (f' and {len(xs) - n} more' if len(xs) > n else '')


def where(h):
    return f"`{h[2]['path']}` ({h[0]}, line {h[2]['line']})"


def count(n, one, many=None):
    return f'{n} {one if n == 1 else many or one + "s"}'


def state_of(dev, name, i, it, res):
    """(state, what is known, in sentences).  The states: axiom, admitted,
    open, failed, unchecked, partly, proved, defined, declared."""
    st, r = standing(dev, name, res)
    say = []
    if it['own'] in ('defined', 'declared'):
        kind = it['kind']
        if it['own'] == 'declared':
            say.append(f'A {kind} that is declared and has no definition here, so it is a parameter of the development.')
        else:
            say.append(f'A definition ({kind}). There is nothing to prove.')
        say += check_said(dev, name, st, r)
        return it['own'], say
    if it['own'] == 'axiom':
        say.append('It is a hypothesis of a section: declared, not proved, and a premise of the lemmas of the section.' if it['kind'] == 'hypothesis'
                   else 'It is declared as an axiom, so nothing proves it.')
        return 'axiom', say
    rests, own = dev.rests(name, i, it), it['own']
    state = 'unchecked'
    if own == 'admitted':
        state = 'admitted'
        say.append('Its proof uses admit.')
    elif own == 'open':
        state = 'open'
        say.append('Its proof has no qed.')
    if rests['admitted']:
        state = 'admitted' if state == 'unchecked' else state
        say.append('Its proof uses ' + listed(map(where, rests['admitted'])) + ', admitted.' if own == 'proof' else 'It also uses ' + listed(map(where, rests['admitted'])) + ', admitted.')
    if rests['open']:
        state = 'open' if state == 'unchecked' else state
        say.append('Its proof uses ' + listed(map(where, rests['open'])) + ', whose proof is not finished.')
    near = [h for h in dev.around(name, i) if h[2] is not it and not any(h[2] is x[2] for x in rests['admitted'] + rests['open'])]
    others = [(d, standing(dev, d, res)[0]) for d in dev.closure(name)]
    unseen = [d for d, s in others if s != 'ok']
    if state == 'unchecked':
        if st in ('ok', 'open') or st == 'failed' and r['line'] > it['last']:
            state = 'partly' if unseen or st != 'ok' or near and dev.may_reach(name, near, rests['smt']) else 'proved'
        elif st == 'failed':
            state = 'failed'
    say += check_said(dev, name, st, r, it)
    if state in ('partly', 'proved', 'unchecked') and others:
        if not unseen and st in ('ok', 'open'):
            say.append(f'{count(len(others), "file")} of the project that it loads {"was" if len(others) == 1 else "were"} replayed too.')
        elif unseen and st not in ('none', 'changed'):
            bad = [d for d, s in others if s == 'failed']
            say.append(f'EasyCrypt does not replay the files that {name} loads. {len(unseen)} of {len(others)} have no check of their present text that passed: {listed(unseen)}.'
                       + (f' The check of {listed(bad)} failed.' if bad else ''))
    if near:
        say.append(('Admitted or unfinished in the files it uses, and not named by its proof: ' if state != 'admitted' else 'Also admitted or unfinished in the files it uses: ')
                   + listed(map(where, near)) + '.' + (' A call of smt may use them without naming them.' if rests['smt'] else ''))
    hyps = [h for h in dev.hypotheses(name, i, it) if h['kind'] == 'hypothesis']
    if hyps:
        say.append('Hypotheses of its section, premises of the lemma outside: ' + listed([f"`{h['name']}`" for h in hyps], 8) + '.')
    if rests['axioms']:
        say.append(f'Axioms that its proofs name: {listed(map(where, rests["axioms"]), 8)}.')
    if it['abstract']:
        say.append('It stands in an abstract theory, so the axioms of the theory are assumed until a clone realises them.')
    if it.get('local'):
        say.append('It is local to its section and cannot be used outside.')
    return state, say


def check_said(dev, name, st, r, it=None):
    if st == 'none':
        return [f'{name} has not been checked from here.']
    when = f'{day(r["at"])}, with EasyCrypt {r["version"]}'
    if st == 'changed':
        return [f'{name} changed since its last check ({when}).']
    if st == 'deps':
        d = {key_of(dev, x): dev.files[x]['hash'] for x in dev.closure(name)}
        moved = [k for k in d if r['deps'].get(k) != d[k]] or [k for k in r['deps'] if k not in d]
        return [f'{name} was checked on {when}, and {listed(moved)}, which it uses, changed since.']
    if st == 'ok':
        return [f'EasyCrypt {r["version"]} replayed every proof of {name} on {day(r["at"])}, in {r["seconds"]:g} s.']
    if st == 'open':
        return [f'EasyCrypt {r["version"]} accepted {name} on {day(r["at"])}, but the file ends before something is proved: a lemma without qed, or a clone whose axioms (proof *) are not all realised. EasyCrypt says nothing about this by itself.']
    at = f' at line {r["line"]}' if r.get('line') else ''
    out = [f'The check of {name} on {when} failed{at}: {r["error"]}']
    if it and r.get('line') and r['line'] > it['last']:
        out.append('This proof stands before that line and was replayed.')
    return out


def changed(dev, ec, i, it):
    """What differs from the statement that was confirmed: None, or
    {'was': text or None, 'defs': [names]}."""
    was = ec.get('hash') != dev.said(ec['file'], it)
    old = ec.get('uses') if isinstance(ec.get('uses'), dict) else {}
    now = dev.meaning(ec['file'], i, it)
    defs = []
    for f in dict.fromkeys(list(old) + list(now)):
        a, b = old.get(f) if isinstance(old.get(f), dict) else {}, now.get(f, {})
        for n in dict.fromkeys(list(a) + list(b)):
            if a.get(n) != b.get(n):
                defs.append({'name': n, 'file': f, 'how': 'changed' if n in a and n in b else 'new' if n in b else 'gone'})
    if was:           # a new statement names other things
        defs = [d for d in defs if d['how'] == 'changed']
    return {'was': str(ec.get('statement') or '') if was else None, 'defs': defs} if was or defs else None


# ------------------------------------------------------------- suggestions

PREFIX = {'thm', 'theorem', 'lem', 'lemma', 'def', 'definition', 'prop', 'proposition', 'cor', 'corollary', 'clm', 'claim', 'fig', 'game', 'games',
          'the', 'and', 'for', 'with', 'let', 'that', 'then', 'there', 'any', 'all', 'every', 'be', 'is', 'of', 'to', 'in', 'an', 'at', 'on', 'by', 'if', 'it',
          'begin', 'end', 'left', 'right', 'label', 'mathsf', 'mathcal', 'mathbf', 'mathrm', 'text', 'ref', 'cref', 'forall', 'exists', 'fun', 'res', 'int', 'real', 'bool', 'true', 'false',
          'le', 'leq', 'ge', 'geq', 'frac', 'cdot', 'quad', 'which', 'we', 'have', 'such', 'local', 'nosmt', 'equiv', 'hoare', 'phoare', 'module', 'type', 'proc', 'var', 'return', 'op', 'axiom', 'pred', 'has', 'this', 'its'}


def tokens(s):
    out = []
    for w in re.findall(r'[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+', s):
        w = w.lower()
        if w not in PREFIX and (len(w) > 1 or w.isdigit()):
            out.append(w[:4])
    return out


def fits(what, kind):
    if what in ('definition', 'game', 'construction', 'assumption'):
        return 1 if kind in DEFS or kind == 'axiom' and what == 'assumption' else 0
    return 1 if kind in LOGIC else .7 if kind == 'axiom' else 0


def suggest(dev, claims, taken):
    """For each claim, the formal items most like it: by the label written in
    a comment, by a name the paper writes, by the words of name and statement."""
    if not hasattr(dev, 'words'):
        dev.words, dev.suggested = item_words(dev), {}
    items, named, said, weight, sums = dev.words
    if not items or not claims:
        return {}
    w = lambda t: weight.get(t, math.log(2))
    out = {}
    for c in claims:
        key = (c['label'], c['title'], c['what'], c['text'], c['near'])
        if key not in dev.suggested:
            if len(dev.suggested) > 3000:
                dev.suggested.clear()
            dev.suggested[key] = best_items(c, items, named, said, w, sums)
        got = [(s * (.3 if (g['file'], g['name']) in taken else 1), k, g) for s, k, g in dev.suggested[key]]
        got.sort(key=lambda g: g[:2], reverse=True)
        out[c['key']] = [dict(g[2], sure=round(g[0], 1)) for g in got[:3]]
    return out


def item_words(dev):
    """The words of every formal item, and how rare each word is."""
    items = [(f, i, it) for f in dev.order for i, it in enumerate(dev.files[f]['items']) if it['kind'] in LOGIC | DEFS | {'axiom'} and not it.get('declare') and not it.get('made')]
    named = [set(tokens(it['name'])) for _, _, it in items]
    said = [set(tokens(' '.join(it['says']))) if it['b'] - it['a'] < 20000 else set() for _, _, it in items]
    freq = {}
    for a, b in zip(named, said):
        for t in a | b:
            freq[t] = freq.get(t, 0) + 1
    weight = {t: math.log(1 + len(items) / n) for t, n in freq.items()}
    return items, named, said, weight, [sum(weight[t] for t in x) for x in said]


def best_items(c, items, named, said, w, sums):
    """The items most like one claim, as (score, order, item)."""
    head = set(tokens((c['label'].split(':', 1)[-1]) + ' ' + c['title']))
    body = set(tokens(c['text'][:6000]))
    plain = c['text'].replace('\\_', '_') + ' ' + c['near'].replace('\\_', '_')
    written = set(NAME.findall(plain))
    bodysum = sum(map(w, body))
    named_here = re.compile(re.escape(c['label']) + r'(?![\w:-])')
    flat = re.sub(r'[^a-z0-9]', '', (c['label'].split(':', 1)[-1]).lower())
    got = []
    for k, (f, i, it) in enumerate(items):
        fit = fits(c['what'], it['kind'])
        if not fit:
            continue
        why, s = '', 0
        if c['label'] and it['doc'] and named_here.search(it['doc']):
            s, why = 100, f'the comment above it names {c["label"]}'
        elif len(it['name']) > 3 and it['name'] in written and ('_' in it['name'] or re.search(r'[a-z][A-Z]|\d', it['name'])):
            s, why = 60, 'the paper writes its name'
        else:
            both, name = head & named[k], re.sub(r'[^a-z0-9]', '', it['name'].lower())
            if flat and flat == name and len(flat) > 2:
                s, why = 40, 'same name as the label'
            top = sum(map(w, both)) / (sum(map(w, head | named[k])) or 1)
            words = body & said[k]
            rest = sum(map(w, words)) / math.sqrt((bodysum or 1) * (sums[k] or 1))
            s += 20 * top + 8 * rest
            why = why or ('like its label or title' if both else 'like its statement')
            if s < 5:
                continue
        s *= fit * (.8 if it.get('local') else 1) * (.7 if it['path'] != it['name'] else 1)
        got.append((s, -k, {'file': f, 'name': it['path'], 'kind': it['kind'], 'line': it['line'], 'why': why}))
    got.sort(key=lambda g: g[:2], reverse=True)
    return got[:12]


# ------------------------------------------------------------- the listings

def read_listings(dev, sources, kept):
    """What is wrong with each listing command of the page."""
    out = []
    pre = server.strip_comments(server.preamble_text())
    kept = {k['src']: k['text'] for k in kept}
    for src in sources:
        facts = []
        got = server.expand_listing(src, pre, facts)
        problems, moved, lines, code = [], None, None, '\n'.join(g.get('code', '') for g in got)
        for g in got:
            if g.get('error') and not facts:
                problems.append(g['error'][:300])
        for x in facts:
            problems += listing_problems(x)
        numbers = [x for x in facts if x['path'] and any(p['how'] == 'lines' for p in x['parts'])]
        if numbers and not problems:
            x = numbers[0]
            text = '\n'.join('\n'.join(x['lines'][p['lo'] - 1:p['hi']]) for p in x['parts'])
            lines = [x['parts'][0]['lo'], x['parts'][0]['hi']] if len(x['parts']) == 1 else None
            if src in kept and kept[src] != text:
                problems.append(f'{x["name"]} changed: the lines printed now are not those you confirmed.')
                want = kept[src].split('\n')
                if len(x['parts']) == 1:
                    hits = [k + 1 for k in range(len(x['lines']) - len(want) + 1) if x['lines'][k:k + len(want)] == want]
                    if len(hits) == 1:
                        moved = [hits[0], hits[0] + len(want) - 1]
                        problems[-1] += f' The confirmed text is at lines {moved[0]} to {moved[1]}.'
            cut = cuts(x) if src not in kept or kept[src] != text else []
            problems += cut
        out.append({'src': src, 'problems': list(dict.fromkeys(problems)), 'files': list(dict.fromkeys(x['name'] for x in facts)),
                    'numbers': bool(numbers), 'kept': src in kept, 'was': kept.get(src), 'now': code[:20000], 'moved': moved, 'lines': lines,
                    'what': ', '.join(part_said(x) for x in facts) or src[:80]})
    return out


def part_said(x):
    ps = [f'lines {p["lo"]} to {p["hi"]}' if p['how'] == 'lines' else f'range {p["a"]}' for p in x['parts']]
    return x['name'] + (': ' + ', '.join(ps) if ps else '')


def listing_problems(x):
    name = x['name']
    if not x['path']:
        same = [os.path.relpath(p, server.PAPER) for p in walk(bound()) if os.path.basename(p) == os.path.basename(name)]
        return [f'{name} is not there.' + (f' A file of this name is at {listed(same, 3)}.' if same else '')]
    out, lines = [], x['lines']
    n = len(lines) - (lines[-1] == '')
    for p in x['parts']:
        if p['how'] == 'lines':
            if p['lo'] > p['hi']:
                out.append(f'Lines {p["lo"]} to {p["hi"]} are no range.')
            elif p['hi'] > n and p['given']:
                out.append(f'{name} has {count(n, "line")}, and the listing asks for lines {p["lo"]} to {p["hi"]}.')
            continue
        begin, end = p['begin'].strip(), p['end'].strip()
        at = [i for i, l in enumerate(lines) if begin in l]
        if not at:
            pat = re.escape(p['begin'].strip()).replace(re.escape(p['a']), r'([\w:.\-]+)')
            near = difflib.get_close_matches(p['a'], dict.fromkeys(m for l in lines for m in re.findall(pat, l)) if p['a'] else [], 3, .5)
            out.append(f'{name} has no line with the mark {begin}.' + (f' Marks with a similar name: {listed(near)}.' if near else ''))
            continue
        if not any(end in l for l in lines[at[0] + 1:]):
            out.append(f'After {begin} at line {at[0] + 1}, {name} has no {end}, so the rest of the file is printed.')
        if len(at) > 1 and begin != end:
            out.append(f'{name} has the mark {begin} at lines {listed(str(i + 1) for i in at)}. The first is printed.')
    return out


def cuts(x):
    """Line numbers that no longer fall between declarations of an .ec file."""
    if not x['name'].endswith(('.ec', '.eca')):
        return []
    f, out = load(x['path']), []
    if not f:
        return []
    for p in x['parts']:
        for it in f['items']:
            if it.get('made'):
                continue
            if it['line'] < p['lo'] <= it['to']:
                out.append(f'The listing starts at line {p["lo"]}, inside `{it["path"]}` (lines {it["line"]} to {it["to"]}).')
            elif it['line'] <= p['hi'] < it['to']:
                out.append(f'The listing ends at line {p["hi"]}, inside `{it["path"]}` (lines {it["line"]} to {it["to"]}).')
    return list(dict.fromkeys(out))


# ------------------------------------------------------------- requests

def text_of(v, limit=20000):
    return v[:limit] if isinstance(v, str) else ''


def claims_of(request):
    out = []
    for c in request.get('claims') if isinstance(request.get('claims'), list) else []:
        if isinstance(c, dict) and isinstance(c.get('key'), str):
            out.append({k: text_of(c.get(k)) for k in ('key', 'label', 'title', 'what', 'text', 'near', 'file')})
    return out[:2000]


def norm(tex):
    return ' '.join(tex.split())


def match(links, claims):
    """Which link belongs to which claim: by label; without one, by the text,
    by the title, then by the most similar text.  -> {claim key: link}, rest."""
    out, left = {}, list(links)

    def take(test):
        for c in claims:
            if c['key'] in out:
                continue
            k = next((l for l in left if test(c, l['paper'])), None)
            if k is not None:
                out[c['key']] = k
                left.remove(k)
    take(lambda c, p: c['label'] and p.get('label') == c['label'])
    take(lambda c, p: p.get('what') == c['what'] and norm(text_of(p.get('text'))) == norm(c['text']))
    take(lambda c, p: not c['label'] and c['title'] and p.get('what') == c['what'] and p.get('title') == c['title'])
    take(lambda c, p: p.get('what') == c['what'] and difflib.SequenceMatcher(None, norm(text_of(p.get('text'))), norm(c['text']), autojunk=False).ratio() > .8)
    return out, left


def running():
    on = RUN['on']
    return {'on': on, 'file': RUN['file'], 'line': RUN['line'], 'lines': RUN['lines'], 'left': len(RUN['queue']), 'done': RUN['done'],
            'seconds': int(time.time() - RUN['since']) if on and RUN['file'] else 0, 'error': RUN['error']}


# the state of a claim with several counterparts is the first of these
WORST = ['missing', 'changed', 'open', 'admitted', 'axiom', 'failed', 'unchecked', 'partly', 'declared', 'defined', 'proved']


def describe(dev, ec, res):
    i, it = dev.item(ec['file'], ec['name'], ec.get('hash'))
    base = {'file': ec['file'], 'name': ec['name'], 'confirmed': text_of(ec.get('confirmed'), 20)}
    if it is None:
        last = ec['name'].split('.')[-1]
        now = [{'file': f, 'name': x['path'], 'kind': x['kind'], 'line': x['line'], 'why': 'same name'} for f in dev.order for x in dev.files[f]['items']
               if x['name'] == last and x['kind'] != 'realize'][:3]
        return dict(base, state='missing', known=[f"{ec['file']} has no `{ec['name']}` any more." if ec['file'] in dev.files else f"{ec['file']} is not among the .ec files."],
                    was=text_of(ec.get('statement')), now=now)
    state, known = state_of(dev, ec['file'], i, it, res)
    return dict(base, state=state, known=known, kind=it['kind'], line=it['line'], changed=changed(dev, ec, i, it), check=standing(dev, ec['file'], res)[0])


def overview(handler, request):
    if request.get('quick') and not os.path.isfile(os.path.join(server.PAPER, LINKS)):
        return handler.send(200, {'idle': True})       # nothing linked: no .ec file is read
    with LOCK:
        d, claims = read_links(), claims_of(request)
        dev, res = develop(d['folder']), results()
        linked, lost = match(d['links'], claims)
        out = []
        for c in claims:
            l = linked.get(c['key'])
            if l is None:
                continue
            parts = [describe(dev, e, res) for e in l['ec']]
            states = {'changed' if p.get('changed') else p['state'] for p in parts}
            out.append({'key': c['key'], 'parts': parts, 'state': next((w for w in WORST if w in states), 'none'),
                        'rewritten': bool(parts) and norm(text_of(l['paper'].get('text'))) != norm(c['text'])})
        ec = {(e['file'], e['name']) for l in d['links'] for e in l['ec']}
        srcs = [s for s in request.get('listings', []) if isinstance(s, str)][:500] if isinstance(request.get('listings'), list) else []
        exe = tool()
        handler.send(200, {
            'folder': os.path.relpath(dev.folder, os.path.realpath(server.PAPER)), 'chosen': d['folder'] is not None, 'files': len(dev.order),
            'items': sum(1 for f in dev.order for x in dev.files[f]['items'] if x['kind'] != 'realize'), 'claims': out,
            'lost': [{'paper': {k: text_of(l['paper'].get(k), 400) for k in ('label', 'what', 'title', 'text')}, 'ec': [{'file': e['file'], 'name': e['name']} for e in l['ec']]} for l in lost],
            'suggest': suggest(dev, [c for c in claims if c['key'] not in linked], ec), 'listings': read_listings(dev, srcs, d['listings']),
            'tool': bool(exe), 'version': version(exe), 'run': running()})


def items(handler, request):
    """Every formal item, for the list to choose from."""
    with LOCK:
        dev = develop(read_links()['folder'])
        handler.send(200, {'items': [{'file': f, 'name': it['path'], 'kind': it['kind'], 'line': it['line']}
                                     for f in dev.order for it in dev.files[f]['items'] if it['kind'] != 'realize' and not it.get('made')]})


def one(handler, request):
    """A formal statement, with what its section declares and what is known."""
    with LOCK:
        d = read_links()
        dev = develop(d['folder'])
        f, name = text_of(request.get('file')), text_of(request.get('name'))
        i, it = dev.item(f, name, text_of(request.get('hash')) or None)
        if it is None:
            return handler.send(404, {'error': f'{name} is not in {f}'})
        state, known = state_of(dev, f, i, it, results())
        r = results().get(key_of(dev, f)) if standing(dev, f, results())[0] == 'ok' else None
        handler.send(200, {'file': f, 'name': name, 'kind': it['kind'], 'line': it['line'], 'state': state, 'known': known,
                           'statement': dev.statement(f, it), 'section': [dev.statement(f, h) for h in dev.hypotheses(f, i, it)],
                           'uses': dev.closure(f), 'defs': [{'file': g, 'name': n} for g, v in dev.meaning(f, i, it).items() for n in v],
                           'axioms': r.get('axioms') if r else None, 'library_axioms': r.get('library_axioms') if r else None})


def claim_in(request):
    c = claims_of({'claims': [request.get('claim')]})
    return c[0] if c else None


def link(handler, request):
    """What the user says about a claim: `file` and `name` add a counterpart,
    or confirm it again; `instead` (a number) replaces that one; `drop` (a
    number) takes one away; `none` says that there is none, `clear` forgets
    the claim, and `same` says that its new text still says the same."""
    with LOCK:
        d, c = read_links(), claim_in(request)
        if not c:
            return handler.send(400, {'error': 'expected a claim of the paper'})
        dev = develop(d['folder'])
        old = match(d['links'], claims_of(request) or [c])[0].get(c['key'])
        paper = {k: c[k] for k in ('label', 'what', 'title', 'file', 'text')}
        new, ec = old or {'paper': paper, 'ec': []}, None
        if request.get('file'):
            f, name = text_of(request.get('file')), text_of(request.get('name'))
            i, it = dev.item(f, name)
            if it is None:
                return handler.send(404, {'error': f'{name} is not in {f}'})
            ec = {'file': f, 'name': name, 'kind': it['kind'], 'confirmed': time.strftime('%Y-%m-%d'), 'hash': dev.said(f, it),
                  'statement': dev.statement(f, it), 'uses': dev.meaning(f, i, it)}
        k = request.get('instead', request.get('drop'))
        k = k if isinstance(k, int) and 0 <= k < len(new['ec']) else next((n for n, e in enumerate(new['ec']) if ec and (e['file'], e['name']) == (ec['file'], ec['name'])), None)
        if ec and k is not None:
            new['ec'][k] = ec
        elif ec:
            new['ec'].append(ec)
        elif 'drop' in request and k is not None:
            del new['ec'][k]
        elif request.get('none'):
            new['ec'] = []
        # (one of several confirmed again says nothing about the paper's text)
        if ec and len(new['ec']) == 1 or request.get('same') or request.get('none') or old is None:
            new['paper'] = paper
        at = next((n for n, l in enumerate(d['links']) if l is old), len(d['links']))
        d['links'] = [l for l in d['links'] if l is not old]
        if not (request.get('clear') or 'drop' in request and not new['ec']):
            d['links'].insert(at, new)
        write_links(d)
        handler.send(200, {'ok': True})


def forget(handler, request):
    """Drop a link whose claim is no longer in the paper."""
    with LOCK:
        d = read_links()
        lost = match(d['links'], claims_of(request))[1]
        k = request.get('lost')
        if not isinstance(k, int) or not 0 <= k < len(lost):
            return handler.send(400, {'error': 'no such link'})
        d['links'] = [l for l in d['links'] if l is not lost[k]]
        write_links(d)
        handler.send(200, {'ok': True})


def folder(handler, request):
    """The folders with .ec files (no folder given), or the choice of one."""
    with LOCK:
        d, top, paper = read_links(), bound(), os.path.realpath(server.PAPER)
        if 'folder' not in request:
            dirs = {}
            for f in walk(top):
                p = os.path.dirname(f)
                while within(p, top):
                    dirs[p] = dirs.get(p, 0) + 1
                    if p == top:
                        break
                    p = os.path.dirname(p)
            return handler.send(200, {'folders': [{'folder': os.path.relpath(p, paper), 'files': n} for p, n in sorted(dirs.items())][:500]})
        want = request['folder']
        if want is not None:
            p = os.path.realpath(os.path.join(paper, text_of(want)))
            if not within(p, top) or not os.path.isdir(p):
                return handler.send(400, {'error': 'this folder is outside the project'})
            want = os.path.relpath(p, paper)
        old = develop(d['folder'])
        d['folder'] = want
        new = develop(want)
        for l in d['links']:          # the names of the files are from the folder
            for e in l['ec']:
                f = os.path.relpath(old.path(e['file']), new.folder)
                if f in new.files:
                    e['file'] = f
                    if isinstance(e.get('uses'), dict):
                        e['uses'] = {os.path.relpath(old.path(k), new.folder): v for k, v in e['uses'].items()}
        write_links(d)
        handler.send(200, {'ok': True})


def keep_listing(handler, request):
    """Remember the lines a listing prints now as the right ones.  instead: the
    command as it was before the page changed its numbers."""
    with LOCK:
        d, src = read_links(), text_of(request.get('src'))
        facts = []
        server.expand_listing(src, None, facts)
        x = next((x for x in facts if x['path'] and any(p['how'] == 'lines' for p in x['parts'])), None)
        if not x:
            return handler.send(400, {'error': 'this listing has no line numbers'})
        text = '\n'.join('\n'.join(x['lines'][p['lo'] - 1:p['hi']]) for p in x['parts'])
        d['listings'] = [l for l in d['listings'] if l['src'] not in (src, text_of(request.get('instead')))] + [{'src': src, 'text': text}]
        write_links(d)
        handler.send(200, {'ok': True})


def check(handler, request):
    """Start checking files, in the background.  with_uses: those they load
    that have no check of their present text, too."""
    exe = tool()
    if not exe:
        return handler.send(400, {'error': 'easycrypt was not found on this computer'})
    with LOCK:
        if RUN['on']:
            return handler.send(409, {'error': 'a check is running'})
        d = read_links()
        dev, res = develop(d['folder']), results()
        want = [f for f in request.get('files', []) if isinstance(f, str) and f in dev.files] if isinstance(request.get('files'), list) else []
        if not want:
            return handler.send(400, {'error': 'no such .ec file'})
        names = []
        for f in dict.fromkeys(want):
            if request.get('with_uses'):
                names += [g for g in dev.closure(f) if standing(dev, g, res)[0] != 'ok']
            names.append(f)
        names = list(dict.fromkeys(names))
        if request.get('with_uses'):
            names = [f for f in names if standing(dev, f, res)[0] != 'ok'] or want
        RUN.update(on=True, queue=list(names), file=None, line=0, lines=0, stop=False, done=0, error=None, since=time.time())
        threading.Thread(target=run_checks, args=(exe, d['folder'], names), daemon=True).start()
    handler.send(200, running())


def stop(handler, request):
    with LOCK:
        RUN['stop'] = True
        _stop_running()
    handler.send(200, running())


GET = {'/api/easycrypt/run': lambda h, q: h.send(200, running())}
POST = {'/api/easycrypt': overview, '/api/easycrypt/items': items, '/api/easycrypt/item': one, '/api/easycrypt/link': link,
        '/api/easycrypt/forget': forget, '/api/easycrypt/folder': folder, '/api/easycrypt/listing': keep_listing,
        '/api/easycrypt/check': check, '/api/easycrypt/stop': stop}
