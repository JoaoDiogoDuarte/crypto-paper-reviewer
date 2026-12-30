"""Which of the changes an assistant made belong together (for chat.py).

A comparison line by line cuts one change into pieces: a row moved in a table is
lines added here and lines taken out there.  Accepted by halves it doubles or
loses the row.  So pieces that are one change become one proposal when they stand
near each other, and otherwise need each other: they are decided together.

    together(files)     files: {name: (old lines, new lines, [(i1, i2, j1, j2)])}
                        gives [(name, (i1, i2, j1, j2), [numbers of those it needs])]
"""
import difflib
import re

NEAR = 12           # lines between two pieces that are still shown as one
RUN = 6             # words in a row that went from one piece to another: moved
MOST = 300          # pieces compared with each other, at most
TABLE = re.compile(r'\\(begin|end)\s*\{(tabular[xy*]?|tabulary|longtable|array|tblr|[a-zA-Z]*matrix|align(?:ed|at)?\*?|cases)\}')
COMMENT = re.compile(r'(?<!\\)((?:\\\\)*)%.*')
PAIR = re.compile(r'\\(begin|end)\s*\{([^{}]*)\}|\\([()\[\]])|\\(left|right)(?![A-Za-z])|\\.|(\$\$?)|([{}])', re.S)
DEFINES = [(re.compile(r'\\label\s*\{\s*([^{}]+?)\s*\}'), 'label'),
           (re.compile(r'\\(?:(?:re)?newcommand|providecommand|DeclareMathOperator|DeclareRobustCommand|NewDocumentCommand|DeclarePairedDelimiter)\*?\s*\{?\s*\\([A-Za-z@]+)'), 'macro'),
           (re.compile(r'\\def\s*\\([A-Za-z@]+)'), 'macro'),
           (re.compile(r'\\(?:newtheorem|newenvironment|declaretheorem(?:\[[^\]]*\])?)\*?\s*\{([^{}]+)\}'), 'env'),
           (re.compile(r'^\s*@\w+\s*[{(]\s*([^\s,{}]+)\s*,', re.M), 'cite'),
           (re.compile(r'\\bibitem(?:\[[^\]]*\])?\s*\{([^{}]+)\}'), 'cite')]
USES = [(re.compile(r'\\(?:[a-zA-Z]*ref|crefrange|Crefrange)\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}'), 'label'),
        (re.compile(r'\\[a-zA-Z]*cite[a-zA-Z]*\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^{}]+)\}'), 'cite'),
        (re.compile(r'\\begin\s*\{([^{}]+)\}'), 'env'),
        (re.compile(r'\\(?:input|include|subfile)\s*\{\s*([^{}]+?)\s*\}'), 'file')]
MACRO = re.compile(r'\\([A-Za-z@]+)')


def plain(text):
    return COMMENT.sub(r'\1', text)


def pairs(text):
    """What a text opens and does not close (or the other way round)."""
    n = {}
    for m in PAIR.finditer(plain(text)):
        way, env, sign, side, dollar, brace = m.groups()
        if way:
            key, by = 'env ' + env, 1 if way == 'begin' else -1
        elif sign:
            key, by = '()' if sign in '()' else '[]', 1 if sign in '([' else -1
        elif side:
            key, by = 'left', 1 if side == 'left' else -1
        elif dollar:
            key, by = dollar, 1
        elif brace:
            key, by = '{}', 1 if brace == '{' else -1
        else:
            continue
        n[key] = n.get(key, 0) + by
    return {k: v % 2 if k[0] == '$' else v for k, v in n.items()}


def ampersands(lines):
    return [n for n in (len(re.findall(r'(?<!\\)&', plain(x))) for x in lines) if n]


def tables(lines):
    """The lines of each table, of the outer one where two are nested."""
    out, open_ = [], []
    for i, x in enumerate(lines):
        for m in TABLE.finditer(plain(x)):
            if m.group(1) == 'begin':
                open_.append(i)
            elif open_:
                from_ = open_.pop()
                if not open_:
                    out.append((from_, i + 1))
    return out


def names_of(text, what):
    text, got = plain(text), {}
    for rx, kind in what:
        for m in rx.finditer(text):
            for x in m.group(1).split(','):
                x = x.strip()
                if kind == 'file':
                    x = re.sub(r'^\./|\.tex$', '', x)
                got[(kind, x)] = got.get((kind, x), 0) + 1
    if what is USES:
        for m in MACRO.finditer(text):
            got[('macro', m.group(1))] = got.get(('macro', m.group(1)), 0) + 1
    return got


class Piece:
    def __init__(self, name, a, b, at):
        self.name, self.at = name, at
        self.a, self.b = a[at[0]:at[1]], b[at[2]:at[3]]
        old, new = ''.join(self.a), ''.join(self.b)
        x, y = pairs(old), pairs(new)
        self.open = {k: v for k, v in ((k, y.get(k, 0) - x.get(k, 0)) for k in {**x, **y}) if v}
        self.words()
        self.defs, self.uses = [{k: q.get(k, 0) - p.get(k, 0) for k in {**p, **q} if q.get(k, 0) != p.get(k, 0)}
                                for p, q in ((names_of(old, w), names_of(new, w)) for w in (DEFINES, USES))]

    def words(self):
        """What went and what came: whole lines, and runs of words."""
        def key(x):
            x = ' '.join(x.split())
            return x if len(re.findall(r'\w', x)) > 2 and not re.fullmatch(r'\\[A-Za-z]+\*?(\{[^{}]*\})?(\[[^\]]*\])?', x) else ''
        p, q = {key(x) for x in self.a} - {''}, {key(x) for x in self.b} - {''}
        self.went, self.came = p - q, q - p
        a, b = ''.join(self.a).split(), ''.join(self.b).split()
        self.out, self.new = [], []
        if not a or not b:
            self.out, self.new = [a] if a else [], [b] if b else []
        elif len(a) + len(b) < 4000:
            for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
                if op != 'equal':
                    self.out += [a[i1:i2]] if i2 - i1 >= RUN else []
                    self.new += [b[j1:j2]] if j2 - j1 >= RUN else []

    def runs(self, which):
        return {tuple(x[i:i + RUN]) for x in which for i in range(len(x) - RUN + 1)}


def moved(p, q):
    """Did something go from p to q?"""
    if p.went & q.came:
        return True
    return any(len(x) >= RUN for x in p.out) and bool(p.gone & q.got)


def together(files):
    pieces, of = [], {}
    for name, (a, b, blocks) in files.items():
        for at in blocks:
            of.setdefault(name, []).append(len(pieces))
            pieces.append(Piece(name, a, b, at))
    n = len(pieces)
    needs = [set() for _ in pieces]
    one = set()             # pairs that are one change
    if 1 < n <= MOST:
        for p in pieces:
            p.gone, p.got = p.runs(p.out), p.runs(p.new)
        for i in range(n):
            for j in range(i + 1, n):
                if moved(pieces[i], pieces[j]) or moved(pieces[j], pieces[i]):
                    one.add((i, j))
    for name, mine in of.items():
        # what one opens and another closes
        for key in {k for i in mine for k in pieces[i].open}:
            group, left = [], 0
            for i in mine:
                by = pieces[i].open.get(key, 0)
                if not by:
                    continue
                group.append(i)
                left = (left + by) % 2 if key[0] == '$' else left + by
                if not left:
                    one |= set(zip(group, group[1:]))
                    group = []
        # a table that gets other columns
        a = files[name][0]
        for from_, to in tables(a):
            usual, group = set(ampersands(a[from_:to])), []
            for i in mine:
                p = pieces[i]
                if p.at[0] < from_ or p.at[1] > to:
                    continue
                x, y = ampersands(p.a), ampersands(p.b)
                if (x != y if len(p.a) == len(p.b) else not set(y) <= usual) or p.at[0] == from_ and p.at[1] > from_:
                    group.append(i)
            if len(group) > 1 and any(ampersands(pieces[i].a) != ampersands(pieces[i].b) for i in group):
                one |= set(zip(group, group[1:]))
    # near ones are joined, with what stands between them
    whole = list(range(n))          # number of the piece it is in
    boxes = {i: list(p.at) for i, p in enumerate(pieces)}
    for i, j in sorted(one, key=lambda x: (x[0], x[1])):
        p, q = pieces[i], pieces[j]
        if p.name == q.name:
            a = files[p.name][0]
            table = any(f <= p.at[0] and p.at[1] <= t and f <= q.at[0] and q.at[1] <= t for f, t in tables(a))
            if table or q.at[0] - p.at[1] <= NEAR and q.at[2] - p.at[3] <= NEAR:
                into, rest = whole[i], {whole[k] for k in range(i, j + 1)}
                into = min(rest | {into})
                for k in range(n):
                    if whole[k] in rest:
                        whole[k] = into
    for k in range(n):
        box, at = boxes[whole[k]], pieces[k].at
        boxes[whole[k]] = [min(box[0], at[0]), max(box[1], at[1]), min(box[2], at[2]), max(box[3], at[3])]
    for i, j in one:
        needs[i].add(j)
        needs[j].add(i)
    # what one defines and another uses
    if n <= MOST:
        old = {}
        for name, (a, _, _) in files.items():
            for k, v in names_of(''.join(a), DEFINES).items():
                old[k] = old.get(k, 0) + v
            if name.endswith('.tex') and a:
                old[('file', name[:-4])] = 1
        for i, p in enumerate(pieces):
            made = {k for k, v in p.defs.items() if v > 0 and not old.get(k)}
            if not files[p.name][0] and p.name.endswith('.tex'):
                made.add(('file', p.name[:-4]))
            gone = {k for k, v in p.defs.items() if v < 0 and old.get(k, 0) + v <= 0}
            for j, q in enumerate(pieces):
                if i == j:
                    continue
                if any(q.uses.get(k, 0) > 0 for k in made):
                    needs[j].add(i)
                if any(q.uses.get(k, 0) < 0 for k in gone):
                    needs[i].add(j)
    heads = [k for k in range(n) if whole[k] == k]
    number = {k: x for x, k in enumerate(heads)}
    out = []
    for k in heads:
        want = {number[whole[y]] for x in range(n) if whole[x] == k for y in needs[x]} - {number[k]}
        out.append((pieces[k].name, tuple(boxes[k]), sorted(want)))
    return out
