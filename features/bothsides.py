"""What a merge of my changes and a co-author's cannot decide by itself, beside
two versions of one sentence (features/settle.py): a file one of us took out and
the other changed, a picture or another file that is no text of the paper, and a
passage both moved, which Git would put in twice.  Each is one question with two
answers; nothing is written before all are answered.  And the signs of a merge
that somebody left half done, which must never be sent."""
import base64
import bisect
import difflib
import os
import re
import subprocess
import tempfile

from . import coauthors, settle, textfiles
from .coauthors import NAME, changed, dirty, git, git_line, rel

server = None

PICTURES = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml'}
SHOWN = 3_000_000          # a picture larger than this is named and not shown
SIGNS = re.compile(r'^<{7}(?: [^\n]*)?$.*?^={7}\r?$.*?^>{7}(?: [^\n]*)?$', re.M | re.S)


# ------------------------------------------------------- a merge left half done

def unmerged():
    return sorted(set(rel(git('diff', '--name-only', '-z', '--relative', '--diff-filter=U', '--', '.')[1])))


def signs(names):
    """[{name, line}]: the files with Git's signs of a clash in them, and those
    Git holds as not merged that are no text.  A file the others have with the
    same signs (a paper can print them) is no such file."""
    open_, out = set(unmerged()), []
    for n in sorted(set(names) | open_):
        data = on_disk(n)
        if data is None:
            if n in open_:
                out.append({'name': n, 'line': 0})
            continue
        if b'\0' in data[:8000]:
            if n in open_:
                out.append({'name': n, 'line': 0})
            continue
        text = textfiles.decode(data)
        m = SIGNS.search(text)
        if m and len(SIGNS.findall(text)) > len(SIGNS.findall(git('show', f'@{{u}}:./{n}')[1])):
            out.append({'name': n, 'line': text.count('\n', 0, m.start()) + 1})
    return out


def half_done():
    """The same for all that a send would take: what is changed, and what my
    commits hold that the others do not have."""
    names = set(dirty()) | set(server.source_files())
    if git_line('rev-parse', '--verify', '--quiet', '@{u}'):
        names |= set(changed('@{u}...HEAD'))
    return signs(names)


def let_go():
    """Files that were put in order by hand after a clash: Git still holds them
    as not merged, and would refuse every commit.  Their text stays as it is."""
    names = unmerged()
    if names:
        git('reset', '--quiet', '--', *names)


# ------------------------------------------------------- bytes, for any file

def on_disk(name):
    try:
        with open(os.path.join(server.PAPER, name), 'rb') as f:
            return f.read()
    except OSError:
        return None


def in_git(ref, name):
    if not ref:
        return None
    r = subprocess.run(['git', 'cat-file', 'blob', f'{ref}:./{name}'], cwd=server.PAPER, capture_output=True, timeout=60)
    return r.stdout if r.returncode == 0 else None


def put(name, data):
    """data: bytes, a text of the paper, or None: no such file."""
    p = os.path.join(server.PAPER, name)
    if data is None:
        if os.path.lexists(p):
            os.unlink(p)
    elif isinstance(data, str):
        os.makedirs(os.path.dirname(p), exist_ok=True)
        textfiles.write(p, data)
    else:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'wb') as f:
            f.write(data)


def beside(name):
    """A free name for my version of a file, next to theirs."""
    stem, ext = os.path.splitext(name)
    k = 1
    while os.path.lexists(os.path.join(server.PAPER, f'{stem}-mine{k if k > 1 else ""}{ext}')):
        k += 1
    return f'{stem}-mine{k if k > 1 else ""}{ext}'


def key(*versions):
    return server.sha('\n'.join('-' if v is None else server.sha(v if isinstance(v, str) else v.hex()) for v in versions))


def no_text(*versions):
    return any(v is not None and b'\0' in v[:8000] for v in versions)


def picture(name, data):
    kind = PICTURES.get(os.path.splitext(name)[1].lower())
    return f'data:{kind};base64,' + base64.b64encode(data).decode() if kind and data and len(data) <= SHOWN else ''


def renamed(span):
    ok, out, _ = git('diff', '--name-status', '-z', '--relative', '-M', '--diff-filter=R', span, '--', '.')
    f = rel(out) if ok else []
    return {f[i + 1] for i in range(0, len(f) - 2, 3)}


# ------------------------------------------------------- moved by both

def lines_of(text):
    return text.splitlines(keepends=True)


def tells(line):
    """A line that says which passage it is: not \\end{proof}, not an empty one."""
    s = line.strip()
    return len(s) >= 12 and not re.fullmatch(r'\\(begin|end)\s*\{[^{}]*\}(\[[^\]]*\])?', s)


def like(x, y):
    return x.strip() == y.strip() or difflib.SequenceMatcher(None, x.strip(), y.strip(), autojunk=False).ratio() > 0.5


def longest(order):
    """The length of the longest rising part of a list of numbers."""
    ends = []
    for x in order:
        k = bisect.bisect_left(ends, x)
        ends[k:k + 1] = [x]
    return len(ends)


def title(block):
    for x in block:
        m = re.search(r'\\(?:part|chapter|(?:sub)*section|paragraph|caption)\*?(?:\[[^\]]*\])?\{(.+?)\}\s*(?:\\label\{[^}]*\})?\s*$', x)
        if m:
            return m[1][:80]
    x = next((x.strip() for x in block if tells(x)), '')
    m = re.fullmatch(r'\\(?:input|include)\s*\{([^{}]+)\}', x)
    return m[1] if m else x[:60] + ('\u2026' if len(x) > 60 else '')


def moved_by_both(mine, base, theirs):
    """The passages that both took from one place and put into another, each
    into its own.  mine, base, theirs: {file: text}.  Each: {title, block, mine:
    (file, from, to), theirs: ..., text}, by line numbers; text is the passage
    with the changes of both, or None when they clash or its ends are not clear.

    Git can see a move in two ways (this passage down, or the next one up), so
    the order of the passages is compared and not what Git took out."""
    sides = []
    for texts in (mine, base, theirs):
        flat = []
        for n in sorted(base):
            flat += [(n, -1, '\0' + n)] + [(n, i, x.strip()) for i, x in enumerate(lines_of(texts.get(n, ''))) if x.strip()]
        sides.append(flat)
    counts = []
    for flat in sides:
        c = {}
        for _, _, x in flat:
            c[x] = c.get(x, 0) + 1
        counts.append(c)
    once = {x for x, k in counts[1].items() if k == 1 and counts[0].get(x) == counts[2].get(x) == 1}
    order = [[x for _, _, x in flat if x in once] for flat in sides]
    after = [dict(zip(o, o[1:])) for o in order]
    # runs of lines that stand behind one another in all three
    runs, run_of = [], {}
    for x in order[1]:
        if not (runs and all(a.get(runs[-1][-1]) == x for a in after)) or x[0] == '\0' or runs[-1][-1][0] == '\0':
            runs.append([])
        runs[-1].append(x)
        run_of[x] = len(runs) - 1
    if not 3 < len(runs) < 300:
        return []
    orders = []
    for o in order:
        got = []
        for x in o:
            if not got or got[-1] != run_of[x]:
                got.append(run_of[x])
        orders.append(got)
    pairs = [(orders[i], orders[k]) for i, k in ((0, 1), (2, 1), (0, 2))]

    def same(p, q, but=None):
        at = {r: i for i, r in enumerate(q)}
        return longest([at[r] for r in p if r != but])
    whole, out = [same(p, q) for p, q in pairs], []
    for r, run in enumerate(runs):
        if run[0][0] == '\0' or not any(tells(x) for x in run) or any(same(p, q, r) != w for (p, q), w in zip(pairs, whole)):
            continue
        out.append(passage(run, sides, (mine, base, theirs), once))
    return out


def passage(run, sides, texts, once):
    """The lines of a moved run in the three versions, with the changed lines at
    its ends that went with it."""
    at = []
    for flat in sides:
        k = next(i for i, (_, _, x) in enumerate(flat) if x == run[0])
        z = next(i for i, (_, _, x) in enumerate(flat) if x == run[-1])
        at.append([k, z])
    clear = True
    for step, end in ((-1, 0), (1, 1)):
        while True:
            next_ = [flat[p[end] + step] if 0 <= p[end] + step < len(flat) and flat[p[end] + step][1] >= 0 and flat[p[end] + step][0] == flat[p[end]][0] else None
                     for flat, p in zip(sides, at)]
            if None not in next_ and not once & {x[2] for x in next_} and like(next_[1][2], next_[0][2]) and like(next_[1][2], next_[2][2]):
                for p in at:
                    p[end] += step
                continue
            break
        # a line of its own there now, in the place of one of the base: which passage was it?
        if next_[1] and any(x and sum(1 for f in sides for y in f if y[2] == x[2]) == 1 for x in (next_[0], next_[2])) and sum(1 for f in sides for y in f if y[2] == next_[1][2]) < 3:
            clear = False
    cut = [(flat[k][0], flat[k][1], flat[z][1] + 1) for flat, (k, z) in zip(sides, at)]
    m, b, t = (lines_of(d[n])[i:j] for d, (n, i, j) in zip(texts, cut))
    plain = lambda q: ''.join(q).rstrip('\r\n') + '\n'
    return {'title': title(b), 'block': b, 'mine': cut[0], 'base': cut[1], 'theirs': cut[2], 'text': server.merge3(plain(m), plain(b), plain(t))[0] if clear else None}


def twice(block, base, merged):
    """Does a passage that stood once in the base stand twice in the merge?"""
    n = lambda texts, x: sum(1 for t in texts.values() for y in t.splitlines() if y.strip() == x)
    return any(n(base, x.strip()) == 1 and n(merged, x.strip()) > 1 for x in block if tells(x))


def one_place(p, take, texts):
    """mine, base and theirs with the passage in the place that was chosen, in
    all three: what is left to merge is no move any more."""
    texts = [dict(t) for t in texts]
    win, at = texts[0 if take == 'mine' else 2], p[take]
    lines = lines_of(win[at[0]])
    # between which lines it stands there
    full = lambda ls: [i for i, x in enumerate(ls) if x.strip()]
    behind, before = [lines[i].strip() for i in full(lines) if i < at[1]], [lines[i].strip() for i in full(lines) if i >= at[2]]
    gap = 0
    while at[2] + gap < len(lines) and not lines[at[2] + gap].strip():
        gap += 1
    space = lines[at[2]:at[2] + gap]
    for t, cut in zip(texts, (p['mine'], p['base'], p['theirs'])):
        if t is win:
            continue
        ls = lines_of(t[cut[0]])
        block, z = ls[cut[1]:cut[2]], cut[2]
        while z < len(ls) and not ls[z].strip():        # the empty lines behind it go with it
            z += 1
        del ls[cut[1]:z]
        t[cut[0]] = ''.join(ls)
        to = lines_of(t.get(at[0], ''))
        flat, where = [to[i].strip() for i in full(to)], full(to) + [len(to)]
        spot = None
        for near in range(6):          # the nearest line that both have, once
            if near < len(before) and flat.count(before[near]) == 1:
                spot = max(0, flat.index(before[near]) - near)
            elif near < len(behind) and flat.count(behind[-1 - near]) == 1:
                spot = min(len(flat), flat.index(behind[-1 - near]) + 1 + near)
            if spot is not None:
                break
        if spot is None:
            return None
        if block and not block[-1].endswith('\n'):
            block[-1] += '\n'
        to[where[spot]:where[spot]] = block + (space or ['\n'] if where[spot] < len(to) else [])
        t[at[0]] = ''.join(to)
    return texts


# ------------------------------------------------------- the questions

class Asked:
    """What stands between my version and theirs.  ask: the questions without
    an answer; final: {file: bytes, text or None} as it is to be after the merge;
    inside: those of them that belong in the merge commit; twice: passages that
    are now in the paper twice, as their ends were not clear."""

    def __init__(self, start, coming, answers, batch, settled=None):
        self.start, self.batch, self.settled = start, batch, settled or {}
        self.answers = answers if isinstance(answers, dict) else {}
        self.ask, self.final, self.was, self.aside, self.twice, self.kept = [], {}, {}, {}, [], []
        self.committed, self.changed = set(changed(f'{start}..HEAD')), set(dirty())
        self.files(coming)
        if not self.ask:
            self.moves(coming)
        self.inside = [n for n in self.final if n in self.committed]

    def answer(self, k, **q):
        """'mine', 'theirs', or None: then it is asked."""
        said = self.answers.get(k)
        if said in ('mine', 'theirs'):
            return said
        self.ask.append({'key': k, **q})
        return None

    def files(self, coming):
        both = coming & (self.committed | self.changed)
        if not both:
            return
        away = renamed(f'{self.start}..@{{u}}') | renamed(f'{self.start}..HEAD')
        known = set(server.source_files())
        for n in sorted(both):
            mine, base, theirs = on_disk(n), in_git(self.start, n), in_git('@{u}', n)
            if mine == theirs or n in away or n not in self.committed and (mine == base or theirs is None and not no_text(mine, base)):
                continue               # (a file of theirs that is gone, with words here in no commit: pull() itself)
            if n == NAME:
                self.comments(mine, base, theirs)
            elif mine is None or theirs is None:
                if theirs is None and self.carried(n, mine, base, coming):
                    continue
                k = key('gone' + n, mine, theirs)
                self.take(n, mine, theirs, self.answer(k, kind='gone', name=n, by='theirs' if theirs is None else 'mine'))
            elif no_text(mine, base, theirs) or n not in known and self.clashes(mine, base, theirs):
                self.take(n, mine, theirs, self.answer(key('file' + n, mine, theirs), kind='file', name=n, committed=n not in self.changed,
                                                       mine=picture(n, mine), theirs=picture(n, theirs)))

    def clashes(self, mine, base, theirs):
        return server.merge3(*(textfiles.decode(x or b'') for x in (mine, base, theirs)))[0] is None

    def take(self, n, mine, theirs, side):
        if not side:
            return
        self.was[n], self.final[n] = mine, mine if side == 'mine' else theirs
        if side == 'theirs' and mine is not None and n in self.changed:       # in no commit: it is kept
            if no_text(mine):
                self.aside[beside(n)] = mine
            else:
                self.kept.append((n, textfiles.decode(mine), textfiles.decode(theirs or b'')))

    def comments(self, mine, base, theirs):
        """Comments are only ever added: those of both stay."""
        rule = git('check-attr', 'merge', '--', NAME)[1].strip().endswith(': union')
        if mine is None or rule and theirs is not None:
            return
        have = mine.decode('utf-8', 'replace').splitlines()
        more = [x for x in (theirs or b'').decode('utf-8', 'replace').splitlines() if x not in set(have)]
        self.was[NAME] = mine
        self.final[NAME] = mine if not more else (mine if mine.endswith(b'\n') or not mine else mine + b'\n') + ('\n'.join(more) + '\n').encode('utf-8')

    def carried(self, n, mine, base, coming):
        """They put the text of a file into another one: my changes go there."""
        if mine is None or base is None or not n.endswith('.tex') or no_text(mine, base):
            return False
        plain = lambda b: textfiles.decode(b).replace('\r\n', '\n')
        whole, new = plain(base).strip(), plain(mine).strip()
        if len(whole) < 12:
            return False
        at = []
        for c in sorted(coming):
            t = in_git('@{u}', c) if c.endswith('.tex') and c != n and c not in self.final else None
            if t is not None and plain(t).count(whole) == 1:
                at.append((c, plain(t)))
        if len(at) != 1:
            return False
        c, text = at[0]
        text, here = text.replace(whole, new), on_disk(c)
        if here is not None:
            old = in_git(self.start, c)
            crlf = b'\r\n' in here
            text = server.merge3(plain(here), plain(old or b''), text)[0]
            if text is None:
                return False
            if crlf:
                text = text.replace('\n', '\r\n')
            self.was[c] = here
            self.kept.append((c, textfiles.decode(here), text))
        else:
            self.was[c] = None
        self.final[c] = text
        self.was[n], self.final[n] = mine, None
        self.kept.append((n, textfiles.decode(mine), ''))
        return True

    def moves(self, coming):
        """Passages both moved.  Where they are not all that clashes, the
        sentences are settled first (static/features/settle.js)."""
        names = {n for n in coming | self.committed | self.changed if n.endswith('.tex') and n not in self.final}
        if not names & coming or not names & (self.committed | self.changed):
            return
        sides, merged = ({}, {}, {}), {}
        for n in names:
            got = [on_disk(n), in_git(self.start, n), in_git('@{u}', n)]
            if no_text(*got):
                return
            texts = [textfiles.decode(x or b'') for x in got]
            for d, t in zip(sides, texts):
                d[n] = t
            merged[n] = self.settled[n] if n in self.settled else server.merge3(*texts)[0]
        mine, base, theirs = sides
        clash = None in merged.values()
        found = [p for p in moved_by_both(mine, base, theirs) if clash or twice(p['block'], base, merged)]
        if self.settled:              # chosen sentence by sentence: only looked at
            self.twice = [p['title'] for p in found]
            return
        self.twice = [p['title'] for p in found if p['text'] is None and not clash]
        found = [p for p in found if p['text'] is not None]
        def together(said):
            now = (mine, base, theirs)
            for p, take in zip(found, said):
                if len(found) > 1:         # the lines moved with the one before
                    p = next((q for q in moved_by_both(*now) if q['title'] == p['title']), None)
                now = p and one_place(p, take, now)
                if not now:
                    return None
            got = {n: server.merge3(now[0][n], now[1][n], now[2][n])[0] for n in names}
            return None if None in got.values() else got
        good = lambda: all((got := together([x] * len(found))) and not any(twice(p['block'], base, got) for p in found) for x in ('mine', 'theirs'))
        if found and not good():
            every, found = found, []          # one of them alone, when it is not clear which one it was
            for p in every:
                found = [p]
                if good():
                    break
            else:
                self.twice += [] if clash else [p['title'] for p in every[:1]]
                return
        said = [self.answer(key('moved' + ''.join(p['block']), *(''.join(d[n] for n in sorted(d)) for d in (mine, theirs))), kind='moved', name=p['title'], head=p['block'][0].lstrip().startswith(('\\section', '\\subs', '\\chapter', '\\part')),
                            mine=self.behind(mine, p['mine']), theirs=self.behind(theirs, p['theirs'])) for p in found]
        if not found or None in said:
            return
        got = together(said)
        if got is None:                # one here and one there: as Git does it, and said
            self.twice += [p['title'] for p in found]
            return
        for n in names:
            if got[n] != merged[n]:
                self.was[n], self.final[n] = on_disk(n), got[n]
                self.kept.append((n, mine[n], got[n]))

    def behind(self, texts, at):
        """What stands before a passage, for "after ...": the last heading, or
        else the last words; and the file, when it is another."""
        n, a, _ = at
        before = lines_of(texts[n])[:a]
        for x in reversed(before):
            m = re.match(r'\s*\\(?:part|chapter|(?:sub)*section)\*?(?:\[[^\]]*\])?\{(.+?)\}\s*(?:\\label\{[^}]*\})?\s*$', x)
            if m:
                return m[1][:80]
        return ''

    # ------------------------------------------------ around the merge

    def record(self):
        """In History, before anything is written."""
        for n, before, after in self.kept:
            server.history_record(self.batch, n, before, after)

    def away(self):
        """Those here that differ from HEAD, out of the way of the merge."""
        for n in self.was:
            if n in self.changed:
                git('checkout', '--quiet', 'HEAD', '--', n)

    def write(self, names):
        for n in names:
            put(n, self.final[n])

    def commit(self):
        """In the merge that is under way."""
        self.write(self.inside)
        ok, out, err = True, '', ''
        for n in self.inside:
            if ok:
                ok, out, err = git('add', '--', n) if self.final[n] is not None else git('rm', '--cached', '--quiet', '--ignore-unmatch', '--', n)
        return ok, out, err

    def end(self, ok):
        if ok:
            self.write(self.final)
            for n, data in self.aside.items():
                put(n, data)
        else:
            for n, data in self.was.items():
                put(n, data)
