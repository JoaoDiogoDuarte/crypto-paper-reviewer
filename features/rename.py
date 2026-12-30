r"""Renaming (static/features/rename.js): whether a symbol means something else
in another section of the paper, so that those places are not changed unasked.
What says what a symbol is comes from the index of the paper (paperindex.py).
"""
import re

import features

server = None
COMMON = set('with that this from have which where there then than such some each every other their them they when over under into only also call let set the and for any all are not be is of an as by on in to at we it its can may will take given denote denotes write consider fix'.split())


def words(t):
    """What the sentence around a symbol says of it, as rough stems."""
    t = re.sub(r'\$[^$]*\$|\\[A-Za-z]+\*?|[^A-Za-z ]', ' ', t).lower()
    return {w[:6].rstrip('s') for w in t.split() if len(w) > 3 and w not in COMMON}


def says(ix, use):
    """The words that say what the symbol is: its sentence, near it."""
    x, y, (start, a, b, end) = use
    before = re.split(r'\n\s*\n|(?<=[.;:])\s', ix.text[max(ix.body, start - 70):start])[-1]
    after = re.split(r'\n\s*\n|[.;:]\s', ix.text[end:end + 70])[0]
    return ' '.join((before + ix.text[start:end] + after).split())


def scope(ix, pos):
    """The section a place is in: (its heading, start, end)."""
    level = {'part': 0, 'chapter': 0, 'section': 1, 'subsection': 2}
    heads = [h for h in ix.heads if h['level'] in level]
    k = max((i for i, h in enumerate(heads) if h['pos'] <= pos), default=-1)
    if k < 0:
        return None, ix.body, heads[0]['pos'] if heads else len(ix.text)
    h = heads[k]
    end = next((g['pos'] for g in heads[k + 1:] if level[g['level']] <= level[h['level']]), len(ix.text))
    return h, h['pos'], end


def others(ix, sym):
    """The sections that say what the symbol is in words that no other place
    of it has: [(quote, start, end)].  "Let $q$ be a prime" in one, and "makes
    $q$ queries" everywhere else."""
    uses = [u for u in ix.uses.get(re.sub(r'\s', '', sym)) or [] if not ix.off(u[0])]
    out = []
    for u in uses:
        if ix.says(u) < 3 or any(a <= u[0] < b for _, a, b in out):
            continue
        quote = says(ix, u)
        mine, (h, a, b) = words(quote), scope(ix, u[0])
        rest = [v for v in uses if not a <= v[0] < b]
        # (where most of its places are, it means what it means)
        if not h or not mine or len(rest) * 2 < len(uses):
            continue
        else_ = set().union(*(words(says(ix, v)) for v in rest))
        if else_ and not mine & else_:
            out.append((quote, a, b))
    return out


def other_spans(ix, sym):
    """others() as places in the files: [{quote, spans: [{file, from, to}]}]"""
    out = []
    for quote, a, b in others(ix, sym):
        # (a section may go over several files)
        spans = []
        for k, (start, name, off) in enumerate(ix.parts):
            end = ix.starts[k + 1] if k + 1 < len(ix.parts) else len(ix.text)
            lo, hi = max(a, start), min(b, end)
            if lo < hi:
                spans.append({'file': name, 'from': off + lo - start, 'to': off + hi - start})
        out.append({'quote': quote[:160], 'spans': spans})
    return out


def meaning(handler, body):
    texts, sym = body.get('texts'), str(body.get('symbol') or '')
    if not isinstance(texts, dict) or not all(isinstance(t, str) for t in texts.values()) or server.MAIN not in texts:
        return handler.send(400, {'error': 'no texts'})
    handler.send(200, {'others': other_spans(features.paperindex.of_paper(texts), sym)})


GET = {}
POST = {'/api/rename/meaning': meaning}
