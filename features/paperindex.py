r"""An index of the paper, for the chat: made by the program, with no model.

It reads the texts it is given (the page's, unsaved edits included), so it is
never older than them.  It knows the sections, the statements with their
labels, what each proof refers to, the macros, the figures with games, and for
each symbol every place where it is used and the place that most likely says
what it is.  Comments, verbatim text and \iffalse parts are left out; a branch
that this version of the paper does not print is marked.

along() chooses what goes with a question: the text around the selection (or
around a sentence quoted in the message), the statements it refers to, and the
other uses of its symbols, within a limit.

Reused: convert.skipped_parts (branches TeX skips), server.macros_in,
server.load_theorems, server.input_map and server.load_aux.  The reading of
statements, proofs and formulas follows static/features/checks-core.js.
"""
import bisect
import re
import threading

import convert

BLANK = re.compile(r'[^\n]')
HIDE = re.compile(r'\\verb\*?([^A-Za-z\s*])[^\n]*?\1|\\.|%[^\n]*', re.S)
HIDE_ENV = re.compile(r'\\begin\{(comment|verbatim\*?|lstlisting|minted|filecontents\*?)\}.*?\\end\{\1\}', re.S)
IFFALSE = re.compile(r'\\iffalse(?![A-Za-z]).*?\\fi(?![A-Za-z])', re.S)
INPUT = re.compile(r'\\(?:input|include|subfile)\s*\{([^{}]*)\}|\\input\s+([^\s{}\\]+)')
HEAD = re.compile(r'\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\]\s*)?(?=\{)|\\(appendix)(?![A-Za-z])|\\begin\{(abstract)\}')
LABEL = re.compile(r'\\label\s*\{([^{}]*)\}')
CITE_OR_LABEL = re.compile(r'^(?:label|begin|end|bibitem|input|include|[A-Za-z]*cite[A-Za-z]*)$')
CALL = re.compile(r'\\([A-Za-z@]+)\*?\s*(?:\[[^\]]*\]\s*)*((?:\{[^{}]*\}\s*){1,3})')
FLOAT = re.compile(r'^(?:figure|table|algorithm|wrapfigure|gamefigure|sidewaystable)\*?$')
MATH_ENV = r'(?:equation|align|alignat|gather|multline|flalign|eqnarray|displaymath|math|dmath|IEEEeqnarray)\*?'
MATH = re.compile(r'\\begin\{(' + MATH_ENV + r')\}|\\\[|\\\(|\\(?:procedure|pseudocode|game|experiment|oracle)[A-Za-z]*\*?\s*(?=[\[{])|\\.|\$\$?', re.S)
DEFINES = re.compile(r'\\(?:(?:re)?newcommandx?|providecommand|DeclareRobustCommand|DeclareMathOperator|DeclarePairedDelimiter|(?:New|Renew|Provide|Declare)DocumentCommand)\*?\s*\{?\s*(\\[A-Za-z@]+)|\\(?:[gex]?def|let)\s*(\\[A-Za-z@]+)')
FONT = re.compile(r'^\\(?:math(?:cal|sf|rm|bf|bb|tt|frak|scr|it|normal|ds|bbm)|operatorname|boldsymbol|bm|pmb)$')
WORDS = re.compile(r'^\\(?:text(?:sf|sc|rm|tt|bf|it|normal|up)?|mbox|hbox|textnormal)$')
GREEK = set(('alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta kappa lambda mu nu xi pi varpi rho varrho sigma varsigma tau phi varphi chi psi omega '
             'Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega upsilon iota ell hbar').split())
SKIP_ARG = re.compile(r'^\\(?:label|tag|begin|end|hspace|vspace|color|textcolor|[A-Za-z]*ref|[A-Za-z]*cite[A-Za-z]*)$')
SYMBOL_BEFORE = re.compile(r'\b(?:(let|define|denote[sd]?|denoting|writ(?:e|ing)|call(?:ed)?)|(set|fix|take|given|consider|suppose|assume|choose|for (?:any|every|all|each|some|an?)|where|with|there (?:exists?|is)|parameters?|integers?|samples?|receives?|on input|inputs?))\b[^.;$]{0,50}(?:\$[^$]{1,80}\$\s*(?:,\s*and|,|and)\s*(?:(?:an?|the|any|every|some) (?:[\w-]+ ){0,3})?){0,4}$', re.I)
SYMBOL_NOUN = re.compile(r'\b(an?|the|any|every|each) (?:[\w-]+ ){1,4}$', re.I)
SYMBOL_AFTER = re.compile(r'^\s*,?\s*(?:be\b|denotes?\b|is (?:an?|the|defined|called)\b|are (?:the|defined)\b|stands? for\b)', re.I)
MAX_TEXT = 6000            # one piece that goes along
CHARS = 3.1                # characters of LaTeX in a token, about


def blank(m):
    return BLANK.sub(' ', m.group(0))


def mask(t):
    """Comments, verbatim text and \\iffalse parts as spaces: same length."""
    t = HIDE.sub(lambda m: blank(m) if m.group(0)[0] == '%' or m.group(0).startswith('\\verb') and m.group(1) else m.group(0), t)
    return IFFALSE.sub(blank, HIDE_ENV.sub(blank, t))


def group_at(t, i, op='{', cl='}'):
    """(content start, content end, index after) of the group at i, or None."""
    while i < len(t) and t[i].isspace():
        i += 1
    if t[i:i + 1] != op:
        return None
    depth, k = 0, i
    while k < len(t):
        c = t[k]
        if c == '\\':
            k += 2
            continue
        if c == op:
            depth += 1
        elif c == cl:
            depth -= 1
            if not depth:
                return i + 1, k, k + 1
        k += 1
    return None


def env_end(t, i, env):
    """Where the environment that begins at i ends (after its \\end), or -1."""
    depth = 0
    for m in re.compile(r'\\(begin|end)\s*\{' + re.escape(env) + r'\}').finditer(t, i):
        depth += 1 if m.group(1) == 'begin' else -1
        if not depth:
            return m.end()
    return -1


TOKEN = re.compile(r'\\[A-Za-z@]+|\\.|\S', re.S)


class Index:
    def __init__(self, texts, main, resolve=None, theorems=None, macros_in=None):
        self.texts, self.main = texts, main
        self.flatten(resolve or {})
        t = self.text
        self.skipped = convert.skipped_parts(t)
        b = re.search(r'\\begin\s*\{document\}', t)
        self.body = b.end() if b else 0
        self.lines = {}
        bodies = {}
        if macros_in:
            try:
                bodies = macros_in(t)
            except (IndexError, ValueError, AssertionError):
                pass
        self.macros = {}
        for m in DEFINES.finditer(t):
            name = m.group(1) or m.group(2)
            got = bodies.get(name)
            if name not in self.macros or self.off(self.macros[name]['pos']):
                self.macros[name] = {'pos': m.start(), 'body': got['body'] if isinstance(got, dict) else got}
        self.alias, self.busy = {}, set()
        self.read_heads()
        self.read_statements(dict(theorems or {}))
        self.read_labels()
        self.read_symbols()

    # ---- places

    def flatten(self, resolve):
        self.parts, out, seen, size = [], [], set(), 0
        masked = {}

        def visit(name):
            nonlocal size
            seen.add(name)
            t = masked[name] = mask(self.texts[name])
            at = 0

            def push(a, b):
                nonlocal size
                self.parts.append((size, name, a))
                out.append(t[a:b])
                size += b - a
            for m in INPUT.finditer(t):
                arg = (m.group(1) or m.group(2)).strip()
                f = next((n for n in (resolve.get(arg), arg, arg + '.tex') if n in self.texts), None)
                if not f or f in seen or not f.endswith('.tex'):
                    continue
                push(at, m.start())
                visit(f)
                at = m.end()
            push(at, len(t))
        visit(self.main)
        self.files = list(seen)
        self.text = ''.join(out)
        e = self.text.find('\\end{document}')
        if e >= 0:
            self.text = self.text[:e]
        self.starts = [p[0] for p in self.parts]

    def place(self, pos):
        """(file, offset) of a position in the whole text."""
        start, name, off = self.parts[bisect.bisect_right(self.starts, pos) - 1]
        return name, off + pos - start

    def where(self, pos):
        """(file, line) of a position."""
        name, off = self.place(pos)
        return name, self.line_of(name, off)

    def line_of(self, name, off):
        if name not in self.lines:
            self.lines[name] = [m.start() for m in re.finditer('\n', self.texts[name])]
        return bisect.bisect_left(self.lines[name], off) + 1

    def flat(self, name, off):
        """The position in the whole text of an offset in a file, or None."""
        for k, (start, n, o) in enumerate(self.parts):
            end = self.starts[k + 1] if k + 1 < len(self.parts) else start + len(self.texts[n]) + 1
            if n == name and o <= off <= o + end - start and start + off - o <= len(self.text):
                return start + off - o
        return None

    def off(self, pos):
        """Is this in a branch the paper does not print?"""
        k = bisect.bisect_right(self.skipped, (pos, float('inf'))) - 1
        return k >= 0 and self.skipped[k][0] <= pos < self.skipped[k][1]

    # ---- structure

    def read_heads(self):
        self.heads = []
        appendix = False
        for m in HEAD.finditer(self.text, self.body):
            if m.group(2):
                appendix = True
                continue
            g = group_at(self.text, m.end()) if m.group(1) else None
            title = ' '.join(self.text[g[0]:g[1]].split()) if g else 'Abstract'
            self.heads.append({'level': m.group(1) or 'section', 'title': title, 'pos': m.start(), 'appendix': appendix, 'off': self.off(m.start())})

    def section_of(self, pos):
        k = bisect.bisect_right([h['pos'] for h in self.heads], pos) - 1
        return self.heads[k] if k >= 0 else None

    def read_statements(self, theorems):
        t = self.text
        for m in re.finditer(r'\\(?:sp)?newtheorem\*?\s*\{([^{}]*)\}\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}', t):
            theorems[m.group(1).strip()] = {'name': m.group(2)}
        self.statements, self.proofs, self.floats = [], [], []
        for m in re.compile(r'\\begin\s*\{([A-Za-z*]+)\}').finditer(t, self.body):
            env, a = m.group(1), m.end()
            if FLOAT.match(env):
                end = env_end(t, m.start(), env)
                if end > 0:
                    c = re.search(r'\\caption(?:of\s*\{[^{}]*\})?\s*(?:\[[^\]]*\])?\s*(?=\{)', t[m.start():end])
                    g = c and group_at(t, m.start() + c.end())
                    self.floats.append({'env': env, 'start': m.start(), 'end': end, 'caption': ' '.join(LABEL.sub('', t[g[0]:g[1]]).split()) if g else ''})
                continue
            if re.search('proof', env, re.I):
                end = env_end(t, m.start(), env)
                if end > 0:
                    o = group_at(t, a, '[', ']') if t[a:a + 1] == '[' else None
                    g = group_at(t, a) if re.search('of$', env, re.I) else None
                    self.proofs.append({'start': m.start(), 'end': end, 'head': ''.join(t[x[0]:x[1]] for x in (o, g) if x)})
                continue
            name = env
            if re.match(r'restatable\*?$', env):
                o = group_at(t, a, '[', ']') if t[a:a + 1] == '[' else None
                g = group_at(t, o[2] if o else a)
                if not g:
                    continue
                name = t[g[0]:g[1]].strip()
            known = theorems.get(name) or theorems.get(name.rstrip('*'))
            if not known:
                continue
            end = env_end(t, m.start(), env)
            if end < 0:
                continue
            o = group_at(t, a, '[', ']') if name == env and t[a:a + 1] == '[' else None
            self.statements.append({'kind': re.sub(r'\\[A-Za-z]+\s*|[{}]', '', str(known.get('name') or name)) or name, 'title': t[o[0]:o[1]].strip() if o else '',
                                    'start': m.start(), 'end': end, 'off': self.off(m.start())})
        for s in self.statements + self.floats:
            m = LABEL.search(t, s['start'], s['end']) or LABEL.match(t, s['end'] + len(t[s['end']:s['end'] + 40]) - len(t[s['end']:s['end'] + 40].lstrip()))
            s['label'] = m.group(1).strip() if m else None

    def read_labels(self):
        t = self.text
        self.labels = {}
        for m in LABEL.finditer(t):
            self.labels.setdefault(m.group(1).strip(), []).append(m.start())
        for s in self.statements + self.proofs:
            s['refs'] = [r for r in self.refs(s['start'], s['end']) if r != s.get('label')]
        for p in self.proofs:
            named = [s for s in self.statements if s['label'] and re.search(r'[{,]\s*' + re.escape(s['label']) + r'\s*[},]', p['head'])]
            before = [s for s in self.statements if s['end'] <= p['start']]
            p['of'] = named or (before[-1:] if '\\' not in p['head'] else [])

    def refs(self, a, b):
        """The labels named between a and b, by \\ref or a macro of the paper."""
        out = {}
        for m in CALL.finditer(self.text, a, b):
            if CITE_OR_LABEL.match(m.group(1)):
                continue
            for g in re.findall(r'\{([^{}]*)\}', m.group(2)):
                for k in g.split(','):
                    if k.strip() in self.labels:
                        out[k.strip()] = 1
        return list(out)

    def target(self, label):
        """What a label is on: a statement, a figure, a heading, or its line."""
        pos = self.labels[label][0]
        for s in self.statements + self.floats:
            if s['label'] == label or s['start'] <= pos < s['end']:
                return s
        return None

    # ---- symbols

    def formulas(self):
        t, pos, out = self.text, self.body, []
        while True:
            m = MATH.search(t, pos)
            if not m:
                return out
            k, a = m.group(0), m.end()
            b = end = -1
            if m.group(1):
                end = env_end(t, m.start(), m.group(1))
                b = end - len(m.group(1)) - 6
            elif k in ('\\[', '\\('):
                b = t.find('\\]' if k == '\\[' else '\\)', a)
                end = b + 2 if b >= 0 else -1
            elif k[0] == '$':
                b = a
                while b < len(t) and t[b] != '$':
                    b += 2 if t[b] == '\\' else 1
                end = b + len(k) if b < len(t) else -1
                if b - a > 3000 or re.search(r'\n\s*\n', t[a:b]):
                    end = -1
            elif len(k) > 2 and k.rstrip().lstrip('\\').rstrip('*') not in self_names(self.macros):
                # \procedure[opts]{title}{lines}: the last group is formulas
                g, i = None, a
                o = group_at(t, i, '[', ']') if t[i:i + 1] == '[' else None
                i = o[2] if o else i
                while t[i:i + 1] == '{':
                    x = group_at(t, i)
                    if not x:
                        break
                    g, i = x, x[2]
                if g and g[1] - g[0] > 10:
                    a, b, end = g
            if end < 0:
                pos = m.end()
                continue
            out.append((m.start(), a, b, end))
            pos = end

    def canon(self, name):
        """What a macro without arguments stands for, as a symbol, or itself."""
        if name in self.alias:
            return self.alias[name]
        self.alias[name] = name
        d = self.macros.get(name)
        body = d and d['body']
        if isinstance(body, str) and len(body) < 80 and '#' not in body:
            body = re.sub(r'\\(?:ensuremath|xspace|protect|relax)(?![A-Za-z])', '', body).strip()
            while body[:1] == '{' and body[-1:] == '}':
                body = body[1:-1].strip()
            got = []
            self.scan(body, 0, len(body), lambda s, full, a, b: got.append((full, a, b)))
            if got and got[0][1] == 0 and got[0][2] >= len(body):
                self.alias[name] = got[0][0]
        return self.alias[name]

    def scan(self, t, a, b, tell):
        """Tell each symbol between a and b: (symbol, symbol with its name in
        the subscript, start, end)."""
        i = a
        while i < b:
            m = TOKEN.search(t, i, b)
            if not m:
                return
            s, at, i = m.group(0), m.start(), m.end()
            sym = None
            if s[0] == '\\' and len(s) > 1 and s[1].isalpha():
                if SKIP_ARG.match(s):
                    g = group_at(t, i)
                    if g and g[2] <= b:
                        i = g[2]
                    continue
                if WORDS.match(s):
                    g = group_at(t, i)
                    if g and g[2] <= b:
                        for d in re.finditer(r'\$([^$]*)\$', t[g[0]:g[1]]):
                            self.scan(t, g[0] + d.start(1), g[0] + d.end(1), tell)
                        i = g[2]
                    continue
                if FONT.match(s):
                    g = group_at(t, i)
                    if g and g[2] <= b:
                        inner = ' '.join(t[g[0]:g[1]].split())
                        if re.fullmatch(r"[\w' -]{1,30}|\\[A-Za-z]+", inner):
                            sym, i = f'{s}{{{inner}}}', g[2]
                    else:
                        x = TOKEN.match(t, i + len(t[i:i + 3]) - len(t[i:i + 3].lstrip()), b)
                        if x and x.group(0).isalnum():
                            sym, i = f'{s}{{{x.group(0)}}}', x.end()
                    if not sym:
                        continue
                elif s in self.macros:
                    sym = self.canon(s)
                elif s[1:] in GREEK:
                    sym = s
                else:
                    continue
            elif s.isalpha():
                sym = s
            else:
                continue
            full, j = sym, i
            while t[j:j + 1] == "'":
                j += 1
            m = re.compile(r'\s*_\s*').match(t, j, b)
            if m and '_' not in sym:
                g = group_at(t, m.end())
                sub = ' '.join(t[g[0]:g[1]].split()) if g and g[2] <= b else t[m.end():m.end() + 1]
                sub = re.sub(r'\\(?:text|math)[a-z]*\s*\{([^{}]*)\}', r'\1', sub).replace('\\', '')
                if re.fullmatch(r'[A-Za-z][\w-]+|\d+', sub):
                    full = f'{sym}_{sub}'
                    j = g[2] if g and g[2] <= b else m.end() + 1
                    i = j
            tell(sym, full, at, max(i, j))

    def read_symbols(self):
        self.uses, self.forms = {}, self.formulas()
        for start, a, b, end in self.forms:
            def tell(sym, full, x, y, at=(start, a, b, end)):
                for s in dict.fromkeys((sym, full)):
                    self.uses.setdefault(s, []).append((x, y, at))
            self.scan(self.text, a, b, tell)

    def says(self, use):
        """How likely this use says what the symbol is."""
        x, y, (start, a, b, end) = use
        t, score = self.text, 0
        lead = not t[a:x].strip(' \t\n{')
        before = re.sub(r'\s+', ' ', re.split(r'\n\s*\n|(?<=[.;])\s', t[max(self.body, start - 140):start])[-1])
        rel = re.match(r"[\s'})]*(?:\^\s*\{[^{}]*\}|\([^()]{0,60}\))?\s*(:=|\\coloneqq|\\triangleq|\\gets|\\leftarrow|\\sample|\\getsr?|=|\\in(?![A-Za-z])|\\colon|:|\\subseteq|\\leq?(?![A-Za-z])|\\geq?(?![A-Za-z])|<|>)", t[y:min(b, y + 200)])
        m = SYMBOL_BEFORE.search(before)
        if lead or re.fullmatch(r'\s*[\d\s\\leq<,]*\s*', t[a:x]):
            if m:
                score += 3 if m.group(1) else 2
            elif SYMBOL_NOUN.search(before):
                score += 1
            if not t[y:b].strip(" \t\n}'") and SYMBOL_AFTER.match(t[end:end + 40]):
                score += 3
            if rel:
                score += 1
        if rel and rel.group(1) in (':=', '\\coloneqq', '\\triangleq'):
            score += 3
        elif rel and rel.group(1) in ('\\gets', '\\leftarrow', '\\sample', '\\getsr') and lead:
            score += 1
        s = self.section_of(x)
        if s and re.search(r'notation|preliminar|defini', s['title'], re.I):
            score += 0.5
        if any(d['start'] <= x < d['end'] and re.search('defin|notation', d['kind'], re.I) for d in self.statements):
            score += 0.5
        return score - (2 if self.off(x) else 0)

    def definition(self, sym):
        """The place that most likely says what a symbol is, or None."""
        uses = self.uses.get(sym) or []
        best = max(((self.says(u), -k) for k, u in enumerate(uses)), default=(0, 0))
        return uses[-best[1]] if best[0] >= 2 else None

    def symbols_in(self, a, b):
        """The symbols used between a and b, the most particular name of each."""
        out = {}
        for start, x, y, end in self.forms:
            if end > a and start < b:
                self.scan(self.text, max(a, x), min(b, y), lambda s, full, i, j: out.setdefault(full, i))
        return list(out)

    def symbols_of(self, latex):
        """The symbols of a piece of LaTeX that the paper uses too."""
        out = {}
        for m in re.finditer(r'\$([^$]+)\$|\\\((.+?)\\\)', latex, re.S):
            s = m.group(1) or m.group(2)
            self.scan(s, 0, len(s), lambda sym, full, i, j: out.setdefault(full if full in self.uses else sym, 1))
        return [s for s in out if s in self.uses]

    # ---- text for the reader

    def source(self, name, first, last):
        return '\n'.join(self.texts[name].split('\n')[first - 1:last]).replace('\r', '')

    def snippet(self, x, width=230):
        """The line of the source with a use in it, cut around it."""
        name, off = self.place(x)
        t = self.texts[name]
        a, b = t.rfind('\n', 0, off) + 1, t.find('\n', off)
        b = len(t) if b < 0 else b
        if b - a > width:
            lo, hi = max(a, off - width // 2), min(b, off + width // 2)
            return ('…' if lo > a else '') + t[lo:hi].strip() + ('…' if hi < b else '')
        return t[a:b].strip()

    def outline(self, limit=4500):
        """Sections and statements with their places, and what each proof
        refers to, one per line."""
        uses, on = {}, {s['label'] for s in self.statements if s['label']}
        for p in self.proofs:
            for s in p['of']:
                uses.setdefault(s['start'], []).extend(r for r in p['refs'] if r in on and r != s['label'] and r not in uses.get(s['start'], []))
        rows = [(h['pos'], '  ' * {'subsection': 1, 'subsubsection': 2, 'paragraph': 3}.get(h['level'], 0) + h['title'][:90] + (' (appendix)' if h['appendix'] and h['level'] == 'section' else ''), h['off'], h['level']) for h in self.heads]
        rows += [(s['start'], '    ' + s['kind'] + (f' ({s["title"][:60]})' if s['title'] else '') + (f' [{s["label"]}]' if s['label'] else '') + (f', proof uses {", ".join(uses[s["start"]][:12])}' if uses.get(s['start']) else ''), s['off'], 'statement') for s in self.statements]
        rows += [(f['start'], f'    {f["env"].rstrip("*")}: {f["caption"][:70]}' + (f' [{f["label"]}]' if f['label'] else ''), self.off(f['start']), 'float') for f in self.floats]
        rows.sort(key=lambda r: r[0])
        for drop in ((), ('paragraph',), ('paragraph', 'float'), ('paragraph', 'float', 'subsubsection'), ('paragraph', 'float', 'subsubsection', 'statement')):
            out, last = [], None
            for pos, text, off, kind in rows:
                if kind in drop:
                    continue
                name, line = self.where(pos)
                out.append((f'{name}\n' if name != last else '') + f'{line}: {text}' + (' (not printed)' if off else ''))
                last = name
            text = '\n'.join(out)
            if len(text) <= limit:
                break
        return text[:limit], bool(drop) or len(text) > limit

    # ---- finding what the author points at

    def find(self, quote):
        """The places of a quoted piece of text: [(start, end)] in the whole
        text.  Spaces, ~ and thin spaces do not count, nor does LaTeX that a
        copy from the page loses, if the words are enough."""
        for how in (lambda s: re.sub(r'\\[,;:! ]|[\s~]', '', s), lambda s: re.sub(r'\\[A-Za-z]+|[^A-Za-z0-9]', '', s)):
            want = how(quote)
            if len(want) < 12:
                continue
            flat, at = self.squeezed(how)
            out, k = [], flat.find(want)
            while k >= 0 and len(out) < 4:
                out.append((at[k], at[k + len(want) - 1] + 1))
                k = flat.find(want, k + 1)
            if out:
                return out if len(out) < 4 else []
        return []

    def squeezed(self, how):
        out, at = [], []
        # (a line at a time: a command never goes over its end)
        for m in re.finditer(r'\\[A-Za-z]+|\\.|[^\\]', self.text[self.body:], re.S):
            s = how(m.group(0))
            for c in s:
                out.append(c)
                at.append(self.body + m.start())
        return ''.join(out), at


def self_names(macros):
    return {n.lstrip('\\') for n in macros}


# ------------------------------------------------------------------ what goes along

def quotes_of(message):
    """The pieces of the paper a message quotes: lines after >, and text in
    quotation marks or alone on a line with a formula."""
    out = []
    for m in re.finditer(r'(?:^[ \t]*>.*(?:\n|$))+', message, re.M):
        out.append(re.sub(r'^[ \t]*>[ \t]?', '', m.group(0), flags=re.M).strip())
    for m in re.finditer(r'["\u201c]([^"\u201c\u201d]{15,600})["\u201d]|``(.{15,600}?)\'\'|`([^`\n]{15,600})`', message, re.S):
        out.append(next(g for g in m.groups() if g))
    return [q for q in out if q]


NAMED = re.compile(r'\b(Theorem|Lemma|Proposition|Corollary|Definition|Claim|Remark|Figure|Table|Section|Appendix|Equation|Game)[ ~]\(?([A-Z]?\d*(?:\.\d+)*)\)?', re.I)


def along(ix, message, context=(), numbers=None, limit=18000):
    """What goes with a message: {'parts': [...], 'cut': [sentences]}.
    context: [{file, from, to}], what the author added already.
    numbers: label -> the number LaTeX printed, to find “Lemma 4”.
    A part is {id, label, file, from, to, text, why, size (tokens, about)}."""
    parts, cut, anchors, given = [], [], [], []
    size = lambda: sum(len(p['text']) for p in parts)

    def part(id, label, text, why, file='', first=0, last=0):
        parts.append({'id': id, 'label': label, 'file': file, 'from': first, 'to': last, 'text': text, 'why': why, 'size': round(len(text) / CHARS)})

    for c in context:
        name, first = c.get('file'), c.get('from')
        if name not in ix.texts or not first:
            continue
        lines = ix.texts[name].split('\n')
        last = min(c.get('to') or first, len(lines))
        a = sum(len(x) + 1 for x in lines[:first - 1])
        b = a + sum(len(x) + 1 for x in lines[first - 1:last]) - 1
        fa, fb = ix.flat(name, a), ix.flat(name, b)
        given.append((name, first, last))
        if fa is not None and fb is not None and fb >= fa:
            anchors.append((fa, fb))
    for q in quotes_of(message):
        found = ix.find(q)
        if len(found) > 1:
            cut.append(f'The quoted text stands in {len(found)} places; the text around each goes along.')
        anchors += found
    for m in re.finditer(r'([\w./-]+\.tex)(?::|, line )(\d+)', message):
        name = next((n for n in ix.files if n == m.group(1) or n.endswith('/' + m.group(1))), None)
        if name:
            lines = ix.texts[name].split('\n')
            n = min(int(m.group(2)), len(lines))
            p = ix.flat(name, sum(len(x) + 1 for x in lines[:n - 1]))
            if p is not None:
                anchors.append((p, p + len(lines[n - 1])))
    named = [l for l in ix.labels if len(l) > 3 and re.search(r'(?<![\w:-])' + re.escape(l) + r'(?![\w:-])', message)]
    for s in ix.statements:
        if s['label'] and len(s['title'].split()) > 1 and plain_words(s['title']) in plain_words(message):
            named.append(s['label'])
    if numbers:
        for m in NAMED.finditer(message):
            for label, (kind, v) in numbers.items():
                if m.group(2) and v == m.group(2) and label in ix.labels and same_kind(m.group(1), kind):
                    named.append(label)

    # 1. the text around
    shown = {}          # file -> [(first, last)]
    in_shown = lambda name, line: any(a <= line <= b for a, b in shown.get(name, [])) or any(n == name and a <= line <= b for n, a, b in given)
    spans = []
    for a, b in anchors:
        for name, first, last in around(ix, a, b):
            spans.append((name, first, last))
    for k, (name, first, last) in enumerate(join(spans)):
        text = ix.source(name, first, last)
        if size() + len(text) > limit * 0.6:
            text = text[:max(0, int(limit * 0.6) - size())]
            last = first + text.count('\n')
            cut.append(f'The text around the selection in {name} was cut after line {last}.')
            if len(text) < 80:
                break
        part(f'around-{k + 1}', 'The text around it', text, 'around', name, first, last)
        shown.setdefault(name, []).append((first, last))

    # 2. the statements it refers to, and the one a proof is of
    want = dict.fromkeys(named)
    for a, b in anchors:
        for r in ix.refs(*paragraph(ix, a, b)):
            want[r] = None
        for p in ix.proofs:
            if p['start'] <= a < p['end']:
                for s in p['of']:
                    if s['label']:
                        want[s['label']] = None
    left_out = []
    for label in want:
        s = ix.target(label)
        name, first = ix.where(s['start'] if s else ix.labels[label][0])
        if in_shown(name, first):
            continue
        if s:
            last = ix.where(s['end'] - 1)[1]
            text = ix.source(name, first, last) if ix.where(s['end'] - 1)[0] == name else ix.text[s['start']:s['end']]
        else:
            a = b = ix.labels[label][0]
            name, first, last = around(ix, a, b, more=0)[0]
            text = ix.source(name, first, last)
            if ix.section_of(a) and re.match(r'\\(?:sub)*section|\\chapter', text.strip()):
                continue        # (a section: the outline has it)
        if len(text) > MAX_TEXT / 2 or size() + len(text) > limit * 0.75:
            left_out.append(f'{label} ({name}:{first})')
            continue
        part(f'ref-{label}', f'{(s or {}).get("kind") or (s or {}).get("env") or "What stands at"} {label}', text, 'refers', name, first, last)
        shown.setdefault(name, []).append((first, last))
    if left_out:
        cut.append('Too long to send, referred to here: ' + ', '.join(left_out[:12]) + '.')

    # 3. the other uses of its symbols, the rare ones first
    mine = ix.symbols_of(message)
    near = {}
    for a, b in anchors:
        for s in ix.symbols_in(*paragraph(ix, a, b)):
            near[s] = None
    pointed = set(mine)
    for a, b in anchors:
        pointed.update(ix.symbols_in(a, b))
    order = sorted(dict.fromkeys(mine + list(near)), key=lambda s: (s not in mine, s not in pointed, len(ix.uses.get(s, ()))))
    rows, room, short, none = [], max(2500, limit - size() - 4500), [], []
    for s in order:
        uses = ix.uses.get(s) or []
        # one row for a line
        lines = {}
        for u in uses:
            lines.setdefault(ix.where(u[0]), u)
        d = ix.definition(s)
        dplace = ix.where(d[0]) if d else None
        m = next((n for n, v in ix.macros.items() if ix.alias.get(n) == s), s if s in ix.macros else None)
        head = f'{s}: on {len(lines)} line{"s" if len(lines) != 1 else ""}' + (f', macro {m}' if m and m != s else '')
        first = next(iter(lines), None)
        head += f'; first at {first[0]}:{first[1]}' if first else ''
        head += f'; most likely defined at {dplace[0]}:{dplace[1]}' if dplace else '; no place found that defines it'
        head += ', after its first use' if dplace and dplace != first and min(u[0] for u in uses if ix.where(u[0]) == dplace) > uses[0][0] else ''
        most = 14 if s in mine else 6 if s in pointed else 3
        rest = [p for p in lines if not in_shown(*p)]
        if len(lines) > 60 and s not in mine:
            most = 0
        rest.sort(key=lambda p: (p != dplace, p != first))
        pick = sorted(rest[:most], key=lambda p: list(lines).index(p))
        if dplace and dplace in rest and dplace not in pick:
            pick.insert(0, dplace)
        block = head + ''.join(f'\n  {p[0]}:{p[1]}{" (not printed)" if ix.off(lines[p][0]) else ""}: {ix.snippet(lines[p][0])}' for p in pick)
        if len(block) > room:
            block = head
        if len(block) > room or len(rows) >= 30:
            none.append(s)
            continue
        room -= len(block)
        rows.append(block)
        more = [p for p in rest if p not in pick]
        if more:
            short.append(s)
            if s in pointed and len(more) <= 120:      # (the lines alone, for those pointed at)
                by = {}
                for name, line in more:
                    by.setdefault(name, []).append(str(line))
                rows[-1] += '\n  also: ' + '; '.join(f'{n}:{",".join(x)}' for n, x in by.items())
                room -= len(rows[-1]) - len(block)
    # who refers to a statement or formula pointed at
    back = []
    for a, b in anchors:
        for s in ix.statements + ix.floats:
            if s['label'] and s['start'] <= a < s['end']:
                back.append(s['label'])
        back += [m.group(1).strip() for m in LABEL.finditer(ix.text, *paragraph(ix, a, b))]
    refs = []
    for label in dict.fromkeys(back + named):
        for m in re.finditer(r'[{,]\s*' + re.escape(label) + r'\s*[,}]', ix.text):
            if ix.text[max(0, m.start() - 6):m.start()] != '\\label':
                refs.append(f'{label}: {":".join(map(str, ix.where(m.start())))}: {ix.snippet(m.start())}')
    if refs:
        part('back', 'Where the text refers to it', '\n'.join(refs[:14]), 'back')
        if len(refs) > 14:
            cut.append(f'{len(refs) - 14} more references to it are not listed.')
    if rows:
        part('symbols', 'Symbols used there, and where else', '\n'.join(rows), 'symbols')
    if short:
        cut.append('Not every use is listed for: ' + ', '.join(short[:20]) + ('…' if len(short) > 20 else '') + '.')
    if none:
        cut.append('Left out, for lack of room: ' + ', '.join(none[:20]) + ('…' if len(none) > 20 else '') + '.')

    # 4. the map of the paper
    text, less = ix.outline(max(1500, min(6000, limit - size())))
    if text:
        part('outline', 'Sections and statements of the paper', text, 'outline')
        if less:
            cut.append('The list of sections and statements is shortened.')
    return {'parts': parts, 'cut': cut, 'found': len(anchors)}


def plain_words(t):
    return ' '.join(re.findall(r'[a-z0-9]+', re.sub(r'\\[A-Za-z]+', ' ', t).lower()))


def same_kind(word, kind):
    word, kind = word.lower(), str(kind or '').lower()
    if word in ('section', 'appendix'):
        return 'section' in kind or kind == 'appendix'
    return kind.startswith(word) or word in ('theorem', 'lemma', 'proposition', 'corollary', 'definition', 'claim', 'remark') and kind in ('theorem', 'lemma', 'thm', '')


def paragraph(ix, a, b):
    """The paragraph around a stretch of the whole text."""
    t = ix.text
    x = max((m.end() for m in re.finditer(r'\n[ \t]*\n', t[max(0, a - 5000):a])), default=None)
    x = max(0, a - 5000) + x if x is not None else max(0, a - 5000)
    m = re.compile(r'\n[ \t]*\n').search(t, b, b + 5000)
    return x, m.start() if m else min(len(t), b + 5000)


def around(ix, a, b, more=1):
    """The paragraphs around a stretch, with one before and one after, and the
    whole of a statement or figure it is in: [(file, first line, last line)]."""
    name, off = ix.place(a)
    other, end = ix.place(max(a, b - 1))
    if other != name:
        end = off
    t = ix.texts[name]
    lines = t.split('\n')
    first, last = ix.line_of(name, off), ix.line_of(name, end)
    for s in ix.statements + ix.floats:
        if s['start'] <= a < s['end'] and s['end'] - s['start'] < MAX_TEXT:
            (n1, l1), (n2, l2) = ix.where(s['start']), ix.where(s['end'] - 1)
            if n1 == n2 == name:
                first, last = min(first, l1), max(last, l2)
    empty = lambda k: not lines[k - 1].strip()
    for k in range(more + 1):
        if k:
            while first > 1 and empty(first - 1):
                first -= 1
            while last < len(lines) and empty(last + 1):
                last += 1
        x, y = first, last
        while first > 1 and not empty(first - 1) and x - first < 40:
            first -= 1
        while last < len(lines) and not empty(last + 1) and last - y < 40:
            last += 1
    while first < last and empty(first):
        first += 1
    while last > first and empty(last):
        last -= 1
    return [(name, first, last)]


def join(spans):
    """Stretches of lines in the same file that touch become one."""
    out = []
    for name, a, b in spans:
        for s in out:
            if s[0] == name and a <= s[2] + 1 and b >= s[1] - 1:
                s[1], s[2] = min(a, s[1]), max(b, s[2])
                break
        else:
            out.append([name, a, b])
    return out


def as_text(got):
    """The parts as they stand in the prompt."""
    out = []
    for p in got['parts']:
        where = f' ({p["file"]}, lines {p["from"]} to {p["to"]})' if p['file'] else ''
        fence = '`' * max(3, 1 + max([len(x) for x in re.findall('`+', p['text'])] or [0]))
        out.append(f'{p["label"]}{where}:\n{fence}\n{p["text"].rstrip()}\n{fence}')
    if got['cut']:
        out.append('What was cut: ' + ' '.join(got['cut']))
    return '\n\n'.join(out)


# ------------------------------------------------------------------ of the open paper

_last, _lock = {}, threading.Lock()


def of_paper(texts):
    """The index of the paper that is open, from these texts of its files.
    Kept until one of them changes."""
    main = server.MAIN
    key = (server.PAPER, main, server.sha('\0'.join(f'{n}\0{t}' for n, t in sorted(texts.items()))))
    with _lock:
        if _last.get('key') != key:
            _last['index'] = Index(texts, main, server.input_map(), server.load_theorems(), server.macros_in)
            _last['key'] = key
        return _last['index']


def numbers():
    """label -> (kind, number) of the last build."""
    try:
        return {k: (v.get('type'), v.get('v')) for k, v in server.load_aux()['labels'].items()}
    except (KeyError, TypeError, OSError):
        return {}
