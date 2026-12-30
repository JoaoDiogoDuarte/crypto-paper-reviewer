r"""The card of a symbol (static/features/inview.js): the sentences of the paper
that say what a symbol is.  They are found by the index of the paper
(paperindex.py), with no model; where nothing says it, the list is empty.
"""
import bisect
import re

import features

server = None
BREAK = re.compile(r'\n[ \t]*\n|[.;?!:](?=\s)|\\(?:begin|end)\s*\{[^{}]*\}(?:\s*\[[^\]]*\])?|\\item(?![A-Za-z])|\\(?:sub)*section\*?\s*\{[^{}]*\}|\\label\s*\{[^{}]*\}|\\par(?![A-Za-z])')


def name_in(ix, name):
    """The name the index has for a symbol: q_{\\mathsf{enc}} is q_enc, and a
    macro is what it stands for."""
    got = []
    ix.scan(name, 0, len(name), lambda sym, full, a, b: got.append((sym, full)))
    for sym, full in got[:1]:
        return full if full in ix.uses or '_' in name else sym
    return name


def sentence(ix, use):
    """The start and end of the sentence a formula stands in."""
    start, end = use[2][0], use[2][3]
    k = bisect.bisect_left(ix.forms, (start,))
    lo, hi = start, end
    # (a full stop in a formula ends nothing)
    i = k
    while True:
        prev = ix.forms[i - 1][3] if i > 0 else ix.body
        cut = [m.end() for m in BREAK.finditer(ix.text, max(prev, ix.body), lo)]
        if cut:
            lo = cut[-1]
            break
        if i == 0 or end - ix.forms[i - 1][0] > 260:
            lo = max(prev, ix.body)
            break
        i -= 1
        lo = ix.forms[i][0]
    i = k
    while True:
        nxt = ix.forms[i + 1][0] if i + 1 < len(ix.forms) else len(ix.text)
        m = BREAK.search(ix.text, hi, nxt)
        if m:
            hi = m.start() + (1 if m.group(0)[0] in '.;?!:' else 0)
            break
        if i + 1 >= len(ix.forms) or ix.forms[i + 1][3] - start > 300:
            hi = min(nxt, hi + 200)
            break
        i += 1
        hi = ix.forms[i][3]
    return lo, hi


APPLIED = re.compile(r"\s*(?:[_^]\s*(?:\w|\\[A-Za-z]+|\{[^{}]*\})\s*)*(?=[{(]|\\(?:left|[bB]ig+[lr]?)\s*\()")
BOUND = re.compile(r"[\s'})]*(?:\\[lg]eq?(?![A-Za-z])|\\[lg]eqslant|[<>≤≥])")
MANY = re.compile(r'[\s~]+(?:[\w-]+\s+)?[a-z-]{2,}s\b')
MAKES = re.compile(r'\b(?:mak(?:es|ing|e)|ask(?:s|ing)?|issu(?:es|ing|e)|perform(?:s|ing)?|at most|exactly|up to|total of|consists? of|of length)[\s~]+(?:at most[\s~]+)?$')
IS = re.compile(r'\s*(?::=|=|&\s*:?=|\\(?:coloneqq|triangleq|equiv|stackrel|overset|mathrel)(?![A-Za-z]))')


def score(ix, use):
    """How likely a use says what the symbol is.  Of what takes arguments, such
    as an advantage, only an equation says it: a bound on it does not, though it
    may stand after "for every adversary"."""
    x, y, (start, a, b, end) = use
    t = ix.text
    m = APPLIED.match(t, y, b)
    if not m:
        # (that it is at most something does not say what it is)
        said = ix.says(use) - (1 if BOUND.match(t, y, b) else 0)
        # "makes at most $q$ queries" says as much, though not in so many words
        if said < 2 and not ix.off(x) and not t[a:x].strip() and not t[y:b].strip() and MANY.match(t, end) and MAKES.search(t, max(ix.body, start - 40), start):
            return 2
        return said
    i = y
    while i < b:
        k = re.compile(r'\s*[_^]\s*(?:\w|\\[A-Za-z]+)').match(t, i, b)
        g = None if k else features.paperindex.group_at(t, re.compile(r'\s*[_^]?').match(t, i, b).end())
        r = None if k or g else re.compile(r'\s*\\?(?:left|[bB]ig+[lr]?)?\([^()]*(?:\([^()]*\)[^()]*)*\)').match(t, i, b)
        if not (k or g or r):
            break
        i = k.end() if k else g[2] if g else r.end()
    if t[a:x].strip(' \t\n{&') or not IS.match(t, i, b):
        return 0
    inside = any(d['start'] <= x < d['end'] and re.search('defin|notation', d['kind'], re.I) for d in ix.statements)
    return (3 if inside else 2) - (4 if ix.off(x) else 0)


def definitions(ix, name, at=None):
    """[(use, score)]: the places that say what the symbol is, one for each
    meaning that they give it.  The one that holds at the place `at` comes
    first, then the one that says it best."""
    words, scope = features.rename.words, features.rename.scope
    uses = [u for u in ix.uses.get(name) or [] if not ix.off(u[0])]
    good = [(score(ix, u), u) for u in uses]
    good = [(s, u) for s, u in good if s >= 2]
    if not good:
        return []
    best = max(s for s, _ in good)

    def near(u):
        """2 in the statement or proof of the place, 1 in its section."""
        if at is None or u[0] > at:
            return 0
        if any(d['start'] <= u[0] and at <= d['end'] for d in ix.statements + ix.proofs):
            return 2
        h, a, b = scope(ix, at)
        return 1 if h and a <= u[0] < b else 0
    good.sort(key=lambda x: (-x[0], x[1][0]))
    kinds = []            # [words, [(score, use)]]
    for s, u in good:
        lo, hi = sentence(ix, u)
        mine = words(ix.text[lo:hi])
        same = next((k for k in kinds if not mine or not k[0] or mine & k[0]), None)
        if same:
            same[0] |= mine
            same[1].append((s, u))
        elif not kinds or s >= max(3, best - 1):     # (a second meaning has to be said plainly)
            kinds.append([mine, [(s, u)]])
    out = []
    for _, all_ in kinds:
        top = all_[0][0]
        out.append(max(((near(u), s, -u[0], u) for s, u in all_ if s >= top - 1), key=lambda x: x[:3]))
    out.sort(key=lambda x: (-x[0], -x[1], -x[2]))
    return [(x[3], x[1]) for x in out]


def says(handler, body):
    texts, names, at = body.get('texts'), body.get('symbols'), body.get('at')
    if not isinstance(texts, dict) or not all(isinstance(t, str) for t in texts.values()) or server.MAIN not in texts:
        return handler.send(400, {'error': 'no texts'})
    if not isinstance(names, list) or not all(isinstance(n, str) and len(n) < 200 for n in names):
        return handler.send(400, {'error': 'no symbols'})
    ix = features.paperindex.of_paper(texts)
    pos = None
    if isinstance(at, dict) and isinstance(at.get('off'), int) and at.get('file') in texts:
        pos = ix.flat(at['file'], at['off'])
    out = {}
    for n in names[:20]:
        name, defs = name_in(ix, n), []
        for u, how in definitions(ix, name, pos)[:6]:
            lo, hi = sentence(ix, u)
            file, off = ix.place(u[2][0])
            defs.append({'file': file, 'off': off, 'quote': ix.text[lo:hi].strip()[:600], 'sure': how >= 3})
        out[n] = {'defs': defs, 'others': features.rename.other_spans(ix, n)}
    handler.send(200, {'symbols': out})


GET = {}
POST = {'/api/symbol/says': says}
