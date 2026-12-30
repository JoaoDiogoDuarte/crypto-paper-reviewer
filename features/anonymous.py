r"""What can name the authors in an anonymous paper, in every file of it.

convert.cut_acknowledgements takes the acknowledgements out of a text.  A
conversion leaves the files of the paper as they are, so a file that has them
gets an anonymous copy, in a folder beside the new main file, and the new main
file reads the copy (copies).  look() then searches the files for names,
addresses, grants and thanks, and also says what it could not search, so that
"nothing was found" is never said of a file that nobody looked at.  The archive
of a submission (submit.py) uses the same look().
"""
import functools
import os
import re
import unicodedata

import convert

server = None           # set by features.load
TEXT = ('.tex', '.ltx', '.sty', '.cls', '.bst', '.def', '.cfg', '.clo', '.tikz', '.pgf', '.txt', '.csv', '.dat', '.eps', '.svg', '.ps', '.ist', '.lst', '.bbx', '.cbx')
REFERENCES = ('.bbl', '.bib')
MARK = '% Anonymous copy of '
LABEL = {'author': 'the author', 'email': 'the address', 'orcid': 'the ORCID', 'affiliation': 'the affiliation', 'own': 'the name'}
# what a template or an anonymous front matter has where a name would be
PLACEHOLDER = re.compile(r'(?:(?:the|your|first|second|third|some|another|an)\s+)*(?:anonym\w*.*|redacted.*|blind(?:ed)?(?: .*)?|'
                         r'(?:author(?:.?s)?|corresponding author|affiliations?|institut(?:e|ion)|university|department|name)(?:\s+(?:names?|affiliations?|institut(?:e|ion)|one|two|three|\w|\d+))*)', re.I)


# ----------------------------------------------- names, however they are written

LETTERS = {'ss': 'ss', 'o': 'o', 'O': 'O', 'l': 'l', 'L': 'L', 'ae': 'ae', 'AE': 'AE', 'oe': 'oe', 'OE': 'OE', 'aa': 'a', 'AA': 'A', 'i': 'i', 'j': 'j', 'dj': 'd', 'DJ': 'D', 'dh': 'd', 'th': 'th'}
SINGLE = {'ø': 'o', 'Ø': 'O', 'ł': 'l', 'Ł': 'L', 'ß': 'ss', 'æ': 'ae', 'Æ': 'AE', 'œ': 'oe', 'Œ': 'OE', 'đ': 'd', 'Đ': 'D', 'ı': 'i', 'ð': 'd', 'þ': 'th'}
TOKEN = re.compile(r'''\\[`'^"~=.]\s*(?:\{\s*\\?(?P<a>[A-Za-z])\s*\}|\\?(?P<b>[A-Za-z])(?![A-Za-z]*\{))'''
                   r'''|\\[cvuHkrbdt](?:\s*\{\s*\\?(?P<c>[A-Za-z])\s*\}|\s+(?P<d>[A-Za-z]))'''
                   r'''|\\(?P<l>ss|ae|AE|oe|OE|aa|AA|dj|DJ|dh|th|[oOlLij])(?![A-Za-z])\s*'''
                   r'''|(?P<none>\\(?:text(?:sc|bf|it|sf|rm|tt|up|normal)|emph|mbox)\s*\{|[{}\u00ad]|\\-)|(?P<gap>\\[A-Za-z@]+\*?|\\.)|(?P<one>.)''', re.S)


@functools.lru_cache(maxsize=48)        # (asked for the text, the comments and the names of commands)
def fold(text):
    r"""(letters without accents, case kept, one space for all else; for each
    letter, where it is in the text).  Jo\~{a}o, João and JO{\~A}O are alike
    but for their case."""
    out, at = [], []

    def put(s, i):
        for c in s:
            if c == ' ' and (not out or out[-1] == ' '):
                continue
            out.append(c)
            at.append(i)
    for m in TOKEN.finditer(text):
        i = m.start()
        letter = m['a'] or m['b'] or m['c'] or m['d']
        if letter:
            put(letter, i)
        elif m['l']:
            put(LETTERS[m['l']], i)
        elif m['gap']:
            put(' ', i)
        elif m['one']:
            for c in unicodedata.normalize('NFKD', SINGLE.get(m['one'], m['one'])):
                if not unicodedata.combining(c):
                    put(c if c.isalnum() else ' ', i)
    return ''.join(out), at


MARKS = {'`': '\u0300', "'": '\u0301', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', '"': '\u0308', 'c': '\u0327', 'v': '\u030c', 'u': '\u0306',
         'H': '\u030b', 'k': '\u0328', 'r': '\u030a', 'b': '\u0331', 'd': '\u0323'}
WHOLE = {'ss': 'ß', 'o': 'ø', 'O': 'Ø', 'l': 'ł', 'L': 'Ł', 'ae': 'æ', 'AE': 'Æ', 'oe': 'œ', 'OE': 'Œ', 'aa': 'å', 'AA': 'Å', 'i': 'i', 'j': 'j', 'dj': 'đ', 'DJ': 'Đ'}


def spelt(name):
    r"""A name of the front matter as it prints: Jo\~{a}o is João."""
    def one(m):
        letter = m['a'] or m['b'] or m['c'] or m['d']
        if letter and m[0][1] in MARKS:
            return unicodedata.normalize('NFC', letter + MARKS[m[0][1]])
        return WHOLE.get(m['l'], m[0]) if m['l'] else m[0]
    return convert.clean(TOKEN.sub(one, name))


def folded(name):
    return fold(name)[0].strip()


PARTICLES = set('van von der den de di da do dos du del della la le el al bin ibn ben ter ten und'.split())
# first names that are words too, and the people of every protocol
WORDS = set("""alice bob charlie carol dave eve mallory trent victor peggy an abel amber angel april art august autumn basil bill bishop brook buck cash chance
    chase chip chuck clay cliff crystal daisy dawn dean dick don drew duke earl faith frank gene ginger grace grant guy hazel heather holly hope iris ivy jack
    jade joy june ken kit lance laurel lee lily long mark mason max may melody mercy miles nick norm olive opal pat pearl penny pepper pierce poppy ray reed
    rich rob robin rod rose ruby rusty sage sandy scarlet skip sky so stew sue summer sunny trinity tucker van viola violet wade ward will winter wolf young""".split())


def firsts_of(names):
    """The first names of the authors, one by one, without initials."""
    return list(dict.fromkeys(p for kind, n in names if kind == 'author' for p in folded(n).split()[:-1] if len(p) > 1 and p.lower() not in PARTICLES))


def ordinary(first, texts):
    """Whether a first name may as well be a word: the author decides then."""
    return first.lower() in WORDS or any(re.search(r'(?<![\\\w])' + re.escape(first.lower()) + r'(?!\w)', t) for t in texts)


def variants(kind, name):
    """[(pattern on a folded text, what it is, whether the case counts)]"""
    full = folded(name)
    if len(full) < 2:
        return []
    word = lambda s: r'(?<![^\W_])' + re.escape(s) + r'(?![^\W_])'
    out = [(word(full), f'{LABEL[kind]} “{name}”', False)]
    parts = full.split()
    if kind == 'author' and len(parts) > 1:
        last = parts[-1]
        firsts = parts[:-1]
        initials = r' ?'.join(re.escape(p[0]) + r'(?:' + re.escape(p[1:]) + r')?' for p in firsts)
        out.append((r'(?<![^\W_])' + initials + ' ' + re.escape(last) + r'(?![^\W_])', f'{LABEL[kind]} “{name}”', False))
        out.append((r'(?<![^\W_])' + re.escape(last) + ' ' + initials + r'(?![^\W_])', f'{LABEL[kind]} “{name}”', False))
        if len(last) > 1:
            out.append((r'(?<![^\W_])(?:' + re.escape(last) + '|' + re.escape(last.upper()) + r')(?![^\W_])', f'the surname “{last}”', True))
        for p in firsts_of([(kind, name)]):
            out.append((r'(?<![^\W_])(?:' + re.escape(p) + '|' + re.escape(p.upper()) + r')(?![^\W_])', f'the first name “{p}”', True))
    return out


def find_names(text, names):
    """[(start, end, what)], a place once, under the longest name found there."""
    flat, at = fold(text)
    out = []
    for kind, name in names:
        for r, what, case in variants(kind, name):
            for m in re.finditer(r, flat, 0 if case else re.I):
                a, b = at[m.start()], at[m.end() - 1] + 1
                if not any(a < y and b > x for x, y, _ in out):
                    out.append((a, b, what))
    return sorted(out)


# ------------------------------------------------ the commands of the paper

DEFINED = re.compile(r'\\(?:(?:re)?newcommandx?|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand|(?:re)?newenvironment)(?![A-Za-z])\*?\s*'
                     r'\{?\s*\\?([A-Za-z@]+)\s*\}?\s*(?:\[(\d)\])?(\[[^\]]*\])?|\\[gex]?def\s*\\([A-Za-z@]+)((?:#\d)*)|\\let\s*\\([A-Za-z@]+)|\\FXRegisterAuthor\s*\{([A-Za-z]+)\}')
NOTES = ('todo', 'missingfigure', 'fixme', 'FIXME', 'TODO', 'fxnote', 'fxwarning', 'fxerror', 'fxfatal', 'marginnote', 'marginpar', 'pdfcomment', 'pdfmargincomment')
BESIDE = re.compile(r'(?:to-?do|note|comment|remark|fix(?:me)?|says?|asks?|edit|change|new|add|del|rm|text|color|colour|inline|margin|review|reply|s)+', re.I)


# as in static/features/notedgames.js
GAME_BUILDS = re.compile(r'\\(?:procedure|pseudocode|gameprocedure|createprocedurecommand|createpseudocodecommand|pccomment|pclinecomment|pcln|State|Statex|Procedure|Function)[A-Za-z]*(?![A-Za-z@])'
                         r'|\\begin\s*\{(?:algorithmic|algorithm|gameenv|pc[hv]stack|pcimage|pseudocode|games?|experiment)\*?\}')
GAME_ENV = re.compile(r'\\begin\s*\{(algorithmic|algorithm|gameenv|pc[hv]stack|pcimage|pseudocode|games?|experiment)(\*?)\}')
GAME_DEFINED = re.compile(r'\\(?:(?:re)?newcommandx?|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand)\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))\s*(?:\[[^\]]*\]\s*){0,2}(?=\{)'
                          r'|\\[gex]?def\s*\\([A-Za-z@]+)[^{}\n]*(?=\{)')
SIZES = re.compile(r'\\(?:framebox|makebox|parbox|raisebox|rule|\\)\s*(?:\[[^\]]*\]\s*)+')
TO_DO = re.compile(r'\b(?:to-?do|fix ?me|xxx|note to self)\b', re.I)
CAPITAL = re.compile(r"[^\W\d_][\w'-]*")


def _group_end(t, i):
    try:
        return convert.group(t, i)[1]
    except (IndexError, AssertionError):
        return -1


def _bracket_end(t, i):
    if t[i] == '{':
        return _group_end(t, i)
    depth = 0
    for k in range(i, min(len(t), i + 5000)):
        if t[k] == '{':
            depth += 1
        elif t[k] == '}':
            depth -= 1
        elif t[k] == ']' and depth == 0:
            return k + 1
    return -1


def _signs(texts):
    """The names in \\author, and their initials."""
    out = set()
    for t in texts:
        for m in re.finditer(r'\\(?:author|name|givenname|surname|authorrunning)[a-z]*\s*(?:\[[^\]]*\]\s*)*(?=\{)', t):
            e = _group_end(t, m.end())
            if e < 0:
                continue
            ws = [w for w in CAPITAL.findall(re.sub(r'\\[A-Za-z@]+|[{}~]', ' ', t[m.end():e])) if w[0].isupper()]
            for i, w in enumerate(ws):
                if len(w) > 1:
                    out.add(w.lower())
                out.update(''.join(x[0] for x in ws[i:i + k]).lower() for k in range(2, 5) if i + k <= len(ws))
    return out


def game_content(texts):
    r"""A test (name, body) of the paper's own commands: true for one that is the
    content of a game and no note.  It builds a game (\gproc, with a \procedure
    in it), or it is used in games only and nobody signs it."""
    texts, defs = list(texts), []
    for k, t in enumerate(texts):
        for m in GAME_DEFINED.finditer(t):
            a, e = m.end(), _group_end(t, m.end())
            if 'DocumentCommand' in m[0] and e > 0:
                a = e + len(t[e:]) - len(t[e:].lstrip())
                e = _group_end(t, a) if t[a:a + 1] == '{' else -1
            if e > 0:
                defs.append((k, m[1] or m[2] or m[3], m.start(), e, t[a + 1:e - 1]))
    builds, more = set(), True
    while more:
        more = False
        for _, name, _, _, body in defs:
            if name not in builds and (GAME_BUILDS.search(body) or any(x != name and x in builds for x in re.findall(r'\\([A-Za-z@]+)', body))):
                builds.add(name)
                more = True
    call = re.compile(r'\\(?:(?:procedure|pseudocode|gameprocedure)[A-Za-z]*' + ''.join('|' + re.escape(n) for n in sorted(builds)) + r')(?![A-Za-z@])\*?')
    games = []
    for t in texts:
        spans = []
        for m in GAME_ENV.finditer(t):
            spans.append((m.start(), max(m.start(), t.find('\\end{' + m[1] + m[2] + '}', m.start()))))
        for m in call.finditer(t):
            i = m.end()
            while True:
                s = re.compile(r'\s*(?=[\[{])').match(t, i)
                e = _bracket_end(t, s.end()) if s else -1
                if e < 0:
                    break
                i = e
            spans.append((m.start(), i))
        games.append(spans)

    def only_there(name):
        n = 0
        for k, t in enumerate(texts):
            for m in re.finditer(r'\\' + re.escape(name) + r'(?![A-Za-z@])', t):
                if any(d[0] == k and d[2] <= m.start() < d[3] for d in defs):
                    continue
                if not any(a < m.start() < b for a, b in games[k]):
                    return False
                n += 1
        return n > 0
    names = _signs(texts)

    def signed(body):
        left = re.sub(r'\\(?:textcolor|color|colorbox|definecolor)\s*(?:\[[^\]]*\])?\s*\{[^}]*\}', ' ', body)
        left = re.sub(r'\\[A-Za-z@]+\*?', ' ', left)
        return bool(TO_DO.search(left)) or any(m[1].lower() in names for m in re.finditer(r'([^\W\d_]+)(?:(?![#])[\W\d_])*?[:.\]]', left))
    return lambda name, body: name in builds or (only_there(name) and not signed(body))


def note_commands(texts):
    r"""{name: arguments} of the paper's own commands that print a note: they use
    a command of a package for notes, or print brackets or a name in colour
    (as noteCommands in static/features/coauthors.js)."""
    texts = list(texts)
    out, own, content = dict.fromkeys(NOTES, 1), [], game_content(texts)
    for t in texts:
        for m in DEFINED.finditer(t):
            if m[7]:
                out.update({m[7] + k: 1 for k in ('note', 'warning', 'error', 'fatal')})
                continue
            at = re.compile(r'\s*(?=\{)').match(t, m.end())
            args = int(m[2] or 0) - bool(m[3]) if m[1] else len(m[5] or '') // 2
            if at and args > 0:
                try:
                    own.append((m[1] or m[4], args, convert.group(t, at.end())[0]))
                except (IndexError, AssertionError):
                    pass

    def says(b, name):
        if any(x in out for x in re.findall(r'\\([A-Za-z@]+)', b)):
            return True
        if content(name, b):
            return False
        if not re.search(r'\\(?:textcolor|color|colorbox|fcolorbox|fbox|framebox|sethlcolor|hl|footnotesize)\b', b):
            return False
        left = re.sub(r'\\(?:textcolor|color|colorbox|definecolor)\s*(?:\[[^\]]*\])?\s*\{[^}]*\}|\\fcolorbox\s*\{[^}]*\}\s*\{[^}]*\}', '', b)
        return bool(re.search(r'\[|<<|[^\W\d_]{2,}[^#]*[:.]', re.sub(r'\\[A-Za-z@]+\*?', ' ', SIZES.sub(' ', left))))
    for _ in range(2):
        for name, args, b in own:
            if name not in out and says(b, name):
                out[name] = args
    return {n: k for n, k in out.items() if n not in NOTES}


def named_commands(texts, names):
    """{command: the name in it} for the commands of the paper that are called
    after an author: \\ada, \\todoada, \\AdaSays; not \\adapt."""
    parts = {p.lower(): p for kind, n in names if kind == 'author' for p in folded(n).split() if len(p) > 2 and p.lower() not in PARTICLES}
    notes, out = note_commands(texts), {}
    for t in texts:
        for m in DEFINED.finditer(t):
            for c in ([m[7] + k for k in ('note', 'warning', 'error', 'fatal')] if m[7] else [m[1] or m[4] or m[6]]):
                for low, p in parts.items():
                    k = c.lower().find(low)
                    if k < 0 or c in out:
                        continue
                    a, b = c[:k].replace('@', ''), c[k + len(low):].replace('@', '')
                    apart = (not a or c[k].isupper()) and (not b or b[0].isupper())
                    if apart or c in notes or all(not x or BESIDE.fullmatch(x) for x in (a, b)):
                        out[c] = p
    return out


def uses(text, commands):
    """[(start, end, command)] for each place that has one of the commands."""
    if not commands:
        return []
    return [(m.start(), m.end(), m.group(1)) for m in re.finditer(r'\\(' + '|'.join(sorted(map(re.escape, commands), key=len, reverse=True)) + r')(?![A-Za-z@])', text)]


def who():
    """The names, addresses and institutions to look for: [(kind, name)], of
    the metadata, of the front matter, and of the front matter with every
    switch turned the other way (\\ifanon hides the names in one branch)."""
    try:
        info = server.metadata()
        mds = [info['metadata'], info['extracted']]
    except (IndexError, AssertionError, OSError, ValueError, KeyError):
        mds = []
    try:
        whole = convert.restore(server.read(server.MAIN)) or server.spliced_preamble(whole=True)
        flip = {'true': 'false', 'false': 'true'}
        other = re.sub(r'(\\[A-Za-z@]+)(true|false)(?![A-Za-z@])', lambda m: m.group(1) + flip[m.group(2)], whole)
        if other != whole:
            end = re.search(r'\\maketitle(?![A-Za-z])|\\begin\s*\{document\}', other)
            cut = end.start() if end else len(other)
            mds.append(convert.extract(convert.active_tex(other[:cut]) + other[cut:]))
    except (IndexError, AssertionError, OSError, ValueError, KeyError):
        pass
    out = []
    for md in mds:
        for a in md.get('authors') or []:
            out += [('author', spelt(a.get('name') or '')), ('email', (a.get('email') or '').strip()), ('orcid', (a.get('orcid') or '').strip())]
        for a in md.get('affiliations') or []:
            out.append(('affiliation', spelt(a.get('name') or '')))
    return [(k, n) for k, n in dict.fromkeys(out)
            if len(folded(n)) > 1 and not PLACEHOLDER.fullmatch(n.strip()) and not re.search(r'@example\.(?:org|com|net)$|^anonym\w*@', n, re.I)]


# ------------------------------------------------------- a look at the files

A_WORD = 'a first name or the word'      # the author decides which

THANKS = [(r'\\(?:sub)*section\s*\*?\s*\{\s*(?:Acknowledge?ments?|Funding|\\ackname)[^{}]*\}|\\(?:sub)?paragraph\s*\*?\s*\{\s*(?:Acknowledge?ments?|Funding|\\ackname)[^{}]*\}'
           r'|\\begin\s*\{(?:acks|credits|acknowledge?ments?)\}|\\(?:ack|acks|acknowledge?ments?)(?![A-Za-z])', 'acknowledgements'),
          (r'\\thanks(?![A-Za-z])\s*\{', 'a \\thanks'),
          (r'\b(?:We|we|I|authors?)\s+(?:(?:would|also|further|gratefully|warmly|sincerely|wish|want|like|are|am|very|to|is)\s+){0,4}(?:thanks?|acknowledges?|grateful|indebted)\b', 'thanks')]


def why_text(path):
    try:
        with open(path, 'rb') as f:
            data = f.read(30_000_000)
    except OSError:
        return None
    try:
        return data.decode('utf-8')
    except UnicodeDecodeError:
        return data.decode('latin-1')


def look(files, names, printed=False, limit=100):
    """({file, line, text} for each place that may name somebody, what was not
    searched as [sentence]).  files: {name: its path, or its text as (text,)}.
    printed: only what LaTeX prints, not the comments."""
    from . import submit            # its patterns; it uses this module too
    out, pictures, scans, unread, cited, texts = [], [], [], [], [], {}
    for f in files:                 # the commands are defined in one file and used in another
        if f.lower().endswith(('.tex', '.ltx', '.tikz', '.pgf', '.sty', '.cls', '.def')) or isinstance(files[f], tuple):
            texts[f] = files[f][0] if isinstance(files[f], tuple) else why_text(files[f]) or ''
    called, notes = named_commands(texts.values(), names), note_commands(texts.values())
    for f in sorted(files):
        text = files[f][0] if isinstance(files[f], tuple) else None
        path = files[f] if text is None else None
        for _, _, what in find_names(f, names) or find_names(f.title(), names):
            out.append({'file': f, 'line': 0, 'text': f'{what} in the name of the file'})
        ext = os.path.splitext(f)[1].lower()
        if ext == '.pdf':
            info = submit.pdf_info(path)
            for key in ('Author', 'Title', 'Subject', 'Keywords', 'Creator'):
                v = info.get(key, '')
                if key == 'Author' and v and not re.search('anonym', v, re.I):
                    out.append({'file': f, 'line': 0, 'text': f'its author is given as “{v[:80]}”'})
                elif find_names(v, names):
                    out.append({'file': f, 'line': 0, 'text': f'its field {key} is “{v[:80]}”'})
            for kind, v in submit.pdf_strings(path):
                if kind != 'Author' and (submit.HOME_PATH.search(v) or find_names(v, names)):
                    out.append({'file': f, 'line': 0, 'text': f'“{v[:120]}” in the PDF'})
            pages = submit.pdf_texts(path)
            for p, t in enumerate(pages, 1):
                for a, b, what in find_names(t, names)[:5]:
                    out.append({'file': f, 'line': 0, 'text': f'{what} on page {p}: “{submit.snippet(t, a, b)}”'})
            if not ''.join(pages).strip():
                pictures.append(f)
            continue
        if text is None:
            text = why_text(path)
        if text is None:
            unread.append(f)
            continue
        found = []
        if ext in TEXT or ext in REFERENCES or isinstance(files[f], tuple):
            tex = ext in ('.tex', '.ltx', '.tikz', '.pgf')
            live = text
            if printed and tex:
                live = submit.blank(text, [(submit.after_end(text), len(text))] + [(a, b) for k, a, b in submit.pieces(text) if k != 'code'])
            found += [(m.start(), m.end(), 'a path with a user name') for m in submit.HOME_PATH.finditer(live)]
            if ext in REFERENCES:
                scans.append(f)
                cited += [re.search('“.*”', x[2])[0] for x in find_names(text, names)]
            else:
                found += find_names(live, names)
                found += [(a, b, f'a command named after “{called[c]}”') for a, b, c in uses(live, called)]
            if tex:
                inside = submit.definitions(live)
                found += [(a, b, 'a note that is printed') for a, b, c in uses(live, notes) if not any(x <= a < y for x, y in inside)]
                for r in submit.GRANT:
                    found += [(m.start(), m.end(), 'funding') for m in re.finditer(r, live, 0 if 'funded' in r else re.I) if re.search(r'\d{3}|funded|support|sponsor|financ', m.group(0), re.I)]
                for r, what in THANKS:
                    found += [(m.start(), m.end(), what) for m in re.finditer(r, live, 0 if what == 'thanks' else re.I)]
                found += [(m.start(), m.end(), 'a link that may name you') for m in submit.REPO.finditer(live)]
        else:                       # a picture: its metadata is searched, not what it shows
            pictures.append(f)
            names_here = re.sub(r'[^\x20-\x7e\xa0-\xff]+', '\n', text)
            found += [(m.start(), m.end(), 'a path with a user name') for m in submit.HOME_PATH.finditer(names_here)]
            found += [x for x in find_names(names_here, [n for n in names if len(folded(n[1])) > 6]) if not x[2].startswith(('the surname', 'the first name'))]
            text = names_here
        seen, each = [], {}
        for a, b, what in found:            # one place, one finding
            line = text.count('\n', 0, a) + 1
            if any(a < y and b > x for x, y in seen) or each.get(what, 0) > 9:
                continue
            seen.append((a, b))
            each[what] = each.get(what, 0) + 1
            out.append({'file': f, 'line': 0 if f in pictures else line, 'text': f'{what}: “{submit.snippet(text, a, b, 30 if what.startswith("the first") or what.startswith("a note") else 0)}”'})
    for p in firsts_of(names):
        if ordinary(p, texts.values()):
            for x in out:
                x['text'] = x['text'].replace(f'the first name “{p}”', f'“{p}”, {A_WORD}')
    some = lambda fs: ', '.join(fs[:6]) + (f' and {len(fs) - 6} more' if len(fs) > 6 else '')
    unseen = []
    if pictures:
        unseen.append(f'what can be seen in the pictures ({some(pictures)})')
    if scans:
        unseen.append(f'names in the references ({some(scans)}), which may cite you' + (f'. They have {", ".join(dict.fromkeys(cited))}: fine where the work is cited as anybody else\'s' if cited else ''))
    if unread:
        unseen.append(f'{some(unread)}, which could not be read')
    if not names:
        unseen.insert(0, 'the names of the authors, since none were found in the front matter')
    out.sort(key=lambda x: (x['file'], x['line']))
    if len(out) > limit:
        unseen.append(f'{len(out) - limit} more places, not listed')
    return out[:limit], unseen


# ------------------------------------------- the files of an anonymous version

def tree(text):
    r"""{\input argument: file} and the files, in the order LaTeX reads them, from the text of a main file."""
    args, order = {}, []

    def visit(t):
        for m in server.INPUT_RE.finditer(server.strip_comments(t)):
            f = server.resolve_input(m.group(1))
            if f and f.endswith('.tex'):
                args[m.group(1).strip()] = f
                if f not in order:
                    order.append(f)
                    visit(server.read(f))
    visit(text)
    return args, order


def rewrite(text, moved):
    r"""The text with the arguments of its \input commands changed as moved says, comments left alone."""
    def one(line):
        k = re.search(r'(?<!\\)%', line)
        k = k.start() if k else len(line)
        return server.INPUT_RE.sub(lambda m: m.group(0).replace('{' + m.group(1) + '}', '{' + moved[m.group(1).strip()] + '}')
                                   if m.group(1).strip() in moved else m.group(0), line[:k]) + line[k:]
    return ''.join(one(x) for x in text.splitlines(True)) if moved else text


def copies(main_text, base_dir, folder):
    r"""The files to write for an anonymous version of main_text, which reads
    its files from base_dir: ({path in folder: text}, {\input argument: new
    argument}, [(file, what was taken out)], [(text of a file, text of its copy, the exact
    texts left out)] for the check of the content).  A file without anything to take
    out, and that reads no such file, stays as it is."""
    args, order = tree(main_text)
    resolve = lambda item: server.read(args[item.strip()]) if item.strip() in args else None
    texts = {f: [] for f in order}
    cut = {f: convert.cut_acknowledgements(server.read(f), resolve, authors=True, texts=texts[f]) for f in order}
    reads = {f: {args[m.group(1).strip()] for m in server.INPUT_RE.finditer(server.strip_comments(cut[f][0])) if m.group(1).strip() in args} for f in order}
    changed = {f for f in order if cut[f][1]}
    while True:
        more = {f for f in order if f not in changed and reads[f] & changed}
        if not more:
            break
        changed |= more
    if not changed:
        return {}, {}, [], []
    new = {}
    for f in changed:
        rel = os.path.relpath(os.path.normpath(os.path.join(server.PAPER, f)), base_dir)
        new[f] = '/'.join(p for p in rel.split(os.sep) if p != '..')
    # named from the folder of the paper: LaTeX and the page find it there, from
    # that folder as well as from converted/<venue>/
    place = os.path.relpath(folder, base_dir).replace(os.sep, '/')
    moved = {a: f'{place}/{new[f][:-4]}' for a, f in args.items() if f in changed}
    files = {new[f]: f'{MARK}{new[f]}: the anonymous version reads this file, and what is written here does not go back to the paper\n' + rewrite(cut[f][0], moved)
             for f in changed}
    return files, moved, [(new[f], cut[f][1]) for f in order if cut[f][1]], [(server.read(f), files[new[f]].split('\n', 1)[1], texts[f]) for f in order if f in changed]


def copies_edited(main_text, original):
    """The anonymous copies that main_text reads and that were edited since they were made."""
    _, order = tree(main_text)
    mine = [f for f in order if server.read(f).startswith(MARK)]
    if not mine:
        return []
    m = re.match(r'(?:.*/)?[^/]*-files(?=/)', mine[0])
    if not m:
        return []
    made, *_ = copies(original, server.source_root(), os.path.normpath(os.path.join(server.PAPER, m.group(0))))
    return [f for f in mine if made.get(f[len(m.group(0)) + 1:]) != server.read(f)]


def read_by_build(out_dir, stem, base_dir):
    """The files of the paper that the build read, whatever command read them: {name from base_dir: path}."""
    from . import submit
    fls = os.path.join(out_dir, stem + '.fls')
    if not os.path.isfile(fls):
        return {}
    inputs, _, _ = submit.read_inputs(fls, out_dir)
    root = os.path.realpath(base_dir) + os.sep
    out = {}
    for p in inputs:
        real = os.path.realpath(p)
        rel = os.path.relpath(real, base_dir)
        if real.startswith(root) and os.path.isfile(real) and not rel.startswith(('.paper-editor' + os.sep, '.git' + os.sep)) \
                and not re.search(r'\.(?:aux|out|toc|lof|lot|fls|log|bcf|run\.xml|fdb_latexmk|blg)$', real):
            out[rel] = real
    return out


def report(out_dir, name, base_dir, head):
    """The sentences for the author after an anonymous conversion."""
    rel = lambda p: os.path.relpath(p, base_dir)
    main = os.path.join(out_dir, name)
    files = {rel(main): (head,)}
    _, order = tree(head)
    for f in order:
        full = os.path.normpath(os.path.join(server.PAPER, f))
        files[rel(full)] = full
    built = read_by_build(out_dir, name[:-4], base_dir)
    files = {**built, **files}
    names = who()
    found, unseen = look(files, names, printed=True, limit=40)
    from . import submit
    shown, texts = {}, [server.read_path(p) if not isinstance(p, tuple) else p[0] for n, p in files.items() if n.endswith('.tex')]
    for p, t in enumerate(submit.before_references(submit.pdf_texts(main[:-4] + '.pdf') if os.path.isfile(main[:-4] + '.pdf') else []), 1):
        for _, _, what in find_names(t, names):
            shown.setdefault(what, []).append(p)
    for what, pages in shown.items():
        first = next((p for p in firsts_of(names) if what == f'the first name “{p}”' and ordinary(p, texts)), None)
        found.append({'file': rel(main)[:-4] + '.pdf', 'line': 0, 'text': (f'“{first}”, {A_WORD},' if first else what) + ' on page ' + ', '.join(map(str, dict.fromkeys(pages)))})
    out, quiet = [], []
    for f in files:
        if f.endswith('.tex'):
            t = files[f][0] if isinstance(files[f], tuple) else why_text(files[f]) or ''
            hidden = [(a, b) for k, a, b in submit.pieces(t) if k != 'code']
            quiet += [f'{re.search("“.*”", what)[0]} ({f}, line {t.count(chr(10), 0, a) + 1})' for a, _, what in find_names(t, names) if any(x <= a < y for x, y in hidden)]
    if found:
        out.append(f'{len(found)} place{"" if len(found) == 1 else "s"} may still name you. Look at each one:')
        out += [x['file'] + (f':{x["line"]}' if x['line'] else '') + ' has ' + x['text'] for x in found]
    else:
        out.append(f'No name, address, grant or thanks was found in the {len(files)} files searched.')
    if quiet:
        out.append('In comments, which the PDF does not show and the source archive can leave out: ' + ', '.join(quiet[:8]) + (f' and {len(quiet) - 8} more' if len(quiet) > 8 else '') + '.')
    if names:
        out.append('Looked for: ' + ', '.join(n for _, n in names) + '; first names and surnames also alone, and in the names of commands.')
    if unseen:
        out.append('Not searched: ' + '; '.join(unseen) + '.')
    if not built:
        out.append('The build gave no list of the files it read, so only the files that \\input names were searched.')
    return out
