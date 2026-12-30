"""Commands of a paper that call themselves for ever: \\newcommand{\\a}{\\b} and
\\newcommand{\\b}{\\a}.  LaTeX never ends at one and writes nothing about it, so a
run that is busy and writes nothing is stopped, and what is wrong is said."""
import os
import re
import subprocess

server = None          # the running server's module (features/__init__.py)

DEF = re.compile(r'\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand)\*?\s*(?:\{\s*(\\[A-Za-z@]+)\s*\}|(\\[A-Za-z@]+))\s*(?:\[[^\]]*\]\s*){0,2}(?=\{)|\\[gex]?def\s*(\\[A-Za-z@]+)[^{}\n]*(?=\{)')
# seconds of work without a word: with a command that calls itself in the text, without one, and for small pieces
KNOWN, UNKNOWN, PIECE = 10, 120, 60
TEX = re.compile(r'(?:pdf|xe|lua|p|up)?(?:la)?tex$|luahbtex$|pdftex-dev$')


def definitions(texts):
    """{command: the commands its body uses}, of those that are defined once and
    ask nothing (an \\if may end what looks endless)."""
    found = {}
    for text in texts:
        text = server.strip_comments(text)
        for m in DEF.finditer(text):
            name = m.group(1) or m.group(2) or m.group(3)
            try:
                body, _ = server.group(text, m.end())
            except IndexError:
                continue
            found.setdefault(name, []).append(body)
    return {n: re.findall(r'\\[A-Za-z@]+', b[0]) for n, b in found.items() if len(set(b)) == 1 and not re.search(r'\\if|\\else|\\let\b|\\futurelet|\\@ifnextchar', b[0])}


def circle(text, defs):
    """The commands of a circle that this text runs into, first the one it is
    entered by, or []."""
    done = set()

    def visit(name, way):
        if name in way:
            return way[way.index(name):]
        if name in done or name not in defs or len(way) > 300:
            return []
        for x in defs[name]:
            found = visit(x, way + [name])
            if found:
                return found
        done.add(name)
        return []
    return next(filter(None, (visit(x, []) for x in dict.fromkeys(re.findall(r'\\[A-Za-z@]+', text)))), [])


def said(way):
    return f'{way[0]} calls itself' + (f' through {way[1]}' if len(way) > 1 else '') + ' and never ends'


def of_text():
    """The definitions of the open paper, and its texts."""
    texts = {}
    for n in server.paper_files():
        try:
            texts[n] = server.read(n)
        except OSError:
            pass
    return definitions([server.preamble_text(), *texts.values()]), texts


def of_paper():
    """The first place in the text of the paper that runs into a circle:
    (the circle, file, line), or None."""
    defs, texts = of_text()
    for n, t in texts.items():
        t = server.strip_comments(t)
        begin = max(0, t.find('\\begin{document}')) if n == server.MAIN else 0
        for k, line in enumerate(t.split('\n'), 1):
            begin -= len(line) + 1
            if begin >= 0 or DEF.search(line) or '\\' not in line:
                continue
            way = circle(line, defs)
            if way:
                return way, n, k
    return None


class Endless(subprocess.TimeoutExpired):
    """Stopped because it worked and wrote nothing.  output: what it had printed."""

    def __str__(self):
        at = of_paper()
        return 'LaTeX was stopped: ' + (said(at[0]) if at else f'it worked for {int(self.timeout)} seconds and wrote nothing, as with a command that never ends')


class Watch:
    """Looks at a run every now and then: how long has LaTeX worked since the
    run last wrote something?"""

    def __init__(self, group, folders, limit=None):
        self.group, self.folders, self.limit = group, folders, limit
        self.last, self.at = None, 0

    def work(self):
        """{process: seconds of work} of the TeX processes of the run."""
        out = {}
        for pid in os.listdir('/proc'):
            if not pid.isdigit():
                continue
            try:
                with open(f'/proc/{pid}/stat') as f:
                    name, rest = f.read().split('(', 1)[1].rsplit(')', 1)
            except (OSError, IndexError):
                continue
            rest = rest.split()
            if int(rest[2]) == self.group and TEX.match(name):
                out[pid] = (int(rest[11]) + int(rest[12])) / os.sysconf('SC_CLK_TCK')
        return out

    def endless(self):
        try:
            work = self.work()
        except OSError:            # (no /proc: only the time limit of the run)
            return False
        folders, wrote = set(self.folders), []
        for pid in work:
            try:
                folders.add(os.readlink(f'/proc/{pid}/cwd'))
            except OSError:
                pass
        for folder in folders:
            try:
                for f in os.scandir(folder):
                    if f.is_file():
                        st = f.stat()
                        wrote.append((f.path, st.st_size, st.st_mtime_ns))
            except OSError:
                pass
        now, sum_ = (sorted(work), sorted(wrote)), sum(work.values())
        if now != self.last:
            self.last, self.at = now, sum_
            return False
        if not work or sum_ - self.at <= KNOWN:
            return False
        if self.limit is None:
            try:
                self.limit = KNOWN if of_paper() else UNKNOWN
            except Exception:      # (a paper that cannot be read: the longer time)
                self.limit = UNKNOWN
        return sum_ - self.at > self.limit
