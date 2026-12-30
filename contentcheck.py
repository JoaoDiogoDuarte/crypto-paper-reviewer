r"""No content is lost or altered: a check of a conversion between two classes.

compare(original, result) says whether the new main file of a paper has the
content of the old one.  It knows nothing of how convert.py works and shares
no code with it, so that a fault there cannot hide itself.  Everything here is
a function of text alone: no file is read, and nothing is remembered.

A main file is its preamble and its body.  A few commands belong to the class
(title, authors, abstract, keywords, where the bibliography stands); they are
listed in KIND.  The promise, checked piece by piece:

 1. The body without the commands of the class is the same, byte for byte.
    Only white space beside a command that went may differ, and never so that
    a paragraph ends where none did.
 2. The title and the abstract have the same symbols in the same order, and
    every word of the authors, the keywords and the other commands of the class
    is in the new file.
 3. The authors stand in the same order.
 4. Every definition of the preamble is there unchanged, in the same order, and
    every kind of statement prints the same name.
 5. The labels, references, citations and bibliography files are the same.
 6. The original is kept, byte for byte, at the end of the new file.

What a conversion leaves out must be said by the caller (left_out), with its
exact text; it is then listed in the answer, and all the rest is still checked.
"""
import re
import unicodedata
from collections import Counter

# The commands of a class, by what they hold, and how many {..} they take.
KIND = {}
for _kind, _names in {
        'title': 'title subtitle',
        'short': 'titlerunning authorrunning shorttitle shortauthors runningtitle runningauthor',
        'note': 'thanks titlenote artnote genericfootnote equalcont addfunding presentaddress funding authornote subtitlenote additionalaffiliation',
        'authors': 'author institute addauthor addaffiliation affiliation affil email orcidID orcid authorsaddresses',
        'keywords': 'keywords addkeywords',
        'other': 'date ccsdesc pacs license Copyright articletype journalname documentdate EventEditors EventNoEds '
                 'EventLongTitle EventShortTitle EventAcronym EventYear EventDate EventLocation EventLogo SeriesVolume ArticleNo setcopyright copyrightyear acmYear acmDOI acmISBN acmPrice acmConference acmBooktitle '
                 'acmJournal acmVolume acmNumber acmArticle acmMonth acmSubmissionID received category relatedversion relatedversiondetails supplement supplementdetails',
        'bib': 'bibliography addbibresource',
        'layout': 'maketitle smartqed bibliographystyle printbibliography pagestyle pagenumbering authornotemark'}.items():
    KIND.update(dict.fromkeys(_names.split(), _kind))
NO_ARGUMENT = {'maketitle', 'smartqed', 'printbibliography', 'authornotemark'}
ENVIRONMENTS = {'abstract': 'abstract', 'textabstract': 'plain', 'keywords': 'keywords', 'IEEEkeywords': 'keywords'}
CODE = ('verbatim', 'verbatim*', 'Verbatim', 'Verbatim*', 'lstlisting', 'minted', 'comment', 'filecontents', 'filecontents*')
RECORD = '%@paper-editor origin '
NOBODY = {'anonymous', 'anonymized', 'anonymised', 'author', 'authors', 'blinded', 'submission', 'submitted', 'for', 'review', 'to', 'the'}


# ------------------------------------------------------------ reading LaTeX

def live(text):
    """The text with its comments and its code as spaces; every offset stays."""
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if c == '\\':
            m = re.compile(r'\\begin\s*\{([A-Za-z*]+)\}').match(text, i)
            if m and m.group(1) in CODE:
                j = text.find('\\end{' + m.group(1) + '}', m.end())
                j = n if j < 0 else j
                out.append(re.sub(r'[^\n]', ' ', text[i:j]))
                i = j
                continue
            m = re.compile(r'\\(?:verb|lstinline)\*?([^A-Za-z\s*{\[])').match(text, i)
            j = text.find(m.group(1), m.end()) if m else -1
            if j >= 0 and '\n' not in text[i:j]:
                out.append(' ' * (j + 1 - i))
                i = j + 1
                continue
            out.append(text[i:i + 2])
            i += 2
        elif c == '%':
            # a comment takes the end of its line with it, unless a paragraph ends there
            j = re.compile(r'[^\n]*(?:\n(?![ \t]*\n)[ \t]*)?').match(text, i).end()
            out.append(' ' * (j - i))
            i = j
        else:
            out.append(c)
            i += 1
    return ''.join(out)


def closing(t, i):
    """Just after the bracket that closes the one at i, or -1."""
    end, depth, k = {'{': '}', '[': ']'}[t[i]], 0, i
    while k < len(t):
        c = t[k]
        if c == '\\':
            k += 2
            continue
        if c == '{' and k > i:
            depth += 1
        elif c == '}' and depth:
            depth -= 1
        elif c == end and not depth and k > i:
            return k + 1
        k += 1
    return -1


def arguments(t, k, count):
    """(the arguments after k: [(start, end)], where they end): count of {..}, and the [..] before each."""
    found = []
    while True:
        j = k
        while j < len(t) and t[j] in ' \t\n':
            j += 1
        if '\n\n' in t[k:j].replace(' ', '').replace('\t', '') or j >= len(t):
            return found, k
        if t[j] == '{' and count > 0 or t[j] == '[' and (count > 0 or not found) and '\n' not in t[k:j]:
            e = closing(t, j)
            if e < 0:
                return found, k
            count -= t[j] == '{'
            found.append((j, e))
            k = e
        else:
            return found, k


def class_pieces(text, files=None):
    r"""The commands of the class in a text: [(start, end, kind, content)], in
    order.  The \author of LIPIcs takes five arguments."""
    t, out, at = live(text), [], 0
    pat = re.compile(r'\\begin\s*\{(' + '|'.join(ENVIRONMENTS) + r')\}|\\(abstract)\s*(?=\{)|\\(?:input|include)\s*\{([^{}]*)\}|\\(' +
                     '|'.join(sorted(KIND, key=len, reverse=True)) + r')(?![A-Za-z@])\*?')
    for m in pat.finditer(t):
        if m.start() < at:
            continue
        env, command, name, word = m.groups()
        if env:
            e = re.compile(r'\\end\s*\{' + env + r'\}').search(t, m.end())
            if not e:
                continue
            out.append((m.start(), e.end(), ENVIRONMENTS[env], t[m.end():e.start()]))
        elif command:
            args, e = arguments(t, m.end(), 1)
            if not args:
                continue
            out.append((m.start(), e, 'abstract', t[args[0][0] + 1:e - 1]))
        elif name is not None:
            # a file that holds nothing but commands of the class is one itself
            inner = (files or {}).get(name.strip())
            if inner is None or not class_pieces(inner) or live(without(inner, class_pieces(inner))).strip():
                continue
            out.append((m.start(), m.end(), 'file', ''))
        else:
            # being defined, not used
            if re.search(r'(?:command\*?\s*\{?|\\def|\\let|\\csname)\s*$', t[max(0, m.start() - 40):m.start()]):
                continue
            count = 0 if word in NO_ARGUMENT else 5 if word == 'author' and len(arguments(t, m.end(), 5)[0]) == 5 else 3 if word == 'acmConference' else 1
            args, e = arguments(t, m.end(), count)
            if count and not args:
                continue
            out.append((m.start(), e, KIND[word], ' '.join(t[a:b] for a, b in args)))
        at = out[-1][1]
    return out


def without(text, pieces):
    out, at = [], 0
    for p in pieces:
        out.append(text[at:p[0]])
        at = p[1]
    return ''.join(out) + text[at:]


def expanded(text, files, depth=0):
    r"""The text with the files it reads by \input in their places."""
    t, out, at = live(text), [], 0
    for m in re.finditer(r'\\(?:input|include)\s*\{([^{}]*)\}', t):
        inner = files.get(m.group(1).strip())
        if inner is not None and depth < 8:
            out += [text[at:m.start()], expanded(inner, files, depth + 1), '\n']
            at = m.end()
    return ''.join(out) + text[at:]


def halves(text):
    r"""(preamble, body): the body from after \begin{document} on."""
    m = re.search(r'\\begin\s*\{document\}', live(text))
    return (text[:m.start()], text[m.end():]) if m else (text, '')


def line_of(text, i):
    return text.count('\n', 0, i) + 1


# ------------------------------------------------------------ 1. the body

def gap(left, right):
    """The white space where a command stood: a paragraph, a space or nothing."""
    return '\n\n' if any(s.count('\n') > 1 for s in (left, right)) else ' ' if left or right else ''


def items(text, pieces):
    """The text without the pieces: [(string, is it white space beside a piece?, offset)],
    words and the white space between them by turns."""
    out = []

    def put(s, seam, i):
        if out and s.isspace() == out[-1][0].isspace():
            if s.isspace():
                out[-1] = (gap(out[-1][0], s), True, out[-1][2])
            elif re.search(r'\\[A-Za-z@]+$', out[-1][0]) and re.match(r'[A-Za-z@]', s):
                out.extend([(' ', True, i), (s, False, i)])         # \foo and bar are not \foobar
            else:
                out[-1] = (out[-1][0] + s, out[-1][1], out[-1][2])
        else:
            out.append((s, seam, i))

    at = 0
    for start, end in [(p[0], p[1]) for p in pieces] + [(len(text), len(text))]:
        parts = [(m.group(0), m.start()) for m in re.compile(r'\s+|\S+').finditer(text, at, start)]
        for k, (s, i) in enumerate(parts):
            beside = s.isspace() and (k == 0 and at > 0 or k == len(parts) - 1 and end > start)
            put(s, beside, i)
        at = end
    while out and out[0][0].isspace():
        out.pop(0)
    while out and out[-1][0].isspace():
        out.pop()
    return out


def same(a, b):
    """Whether two items are the same content."""
    if a[0] == b[0]:
        return True
    return a[0].isspace() and b[0].isspace() and (a[1] or b[1]) and gap(a[0], '') == gap(b[0], '')


def body_differences(a, b):
    """The places where two lists of items differ: [(item of a, item of b)], None where one has none."""
    if len(a) == len(b) and all(same(x, y) for x, y in zip(a, b)):
        return []
    # not the same: only now look for where, for the author's eyes
    import difflib
    key = lambda x: gap(x[0], '') if x[0].isspace() else x[0]
    out = []
    lo = 0
    while lo < min(len(a), len(b)) and same(a[lo], b[lo]):
        lo += 1
    hi = 0
    while hi < min(len(a), len(b)) - lo and same(a[-1 - hi], b[-1 - hi]):
        hi += 1
    x, y = a[lo:len(a) - hi], b[lo:len(b) - hi]
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, [key(i) for i in x], [key(i) for i in y], autojunk=False).get_opcodes():
        if tag != 'equal':
            out.append((x[i1:i2], y[j1:j2]))
    return out or [(x[:1], y[:1])]


# ------------------------------------------------------- 2. words of the front

STYLING = {'\\' + w for w in 'Large LARGE large huge Huge bf bfseries rm sf sc it em normalfont small vspace hspace and sep relax newline linebreak protect'.split()} | {'\\\\', '\\ ', '\\,'}
LETTERS = {'o': 'o', 'O': 'O', 'l': 'l', 'L': 'L', 'ss': 'ss', 'ae': 'ae', 'AE': 'AE', 'oe': 'oe', 'OE': 'OE', 'aa': 'a', 'AA': 'A', 'i': 'i', 'j': 'j'}


def symbols(t):
    """Every symbol of a text in order, without white space, braces and commands that only set the look."""
    t = re.sub(r'\\\\(?:\[[^\]]*\])?', ' ', t)
    return [s for s in re.findall(r'\\[A-Za-z@]+|\\.|[^\W_]+|[^\s{}~]', t, re.S) if s not in STYLING]


def words(t):
    r"""The words of names and places, without accents: Jos\'e, Jos\'{e} and José are one."""
    t = re.sub(r'\\\\\s*\[[^\]]*\]|https?://orcid\.org/|mailto:', ' ', t)
    t = re.sub(r'\\(?:inst|IEEEauthorrefmark|textsuperscript|vspace|hspace\*?|label|ref|includegraphics|href|url)\s*\{([^{}]*)\}',
               lambda m: ' ' if len(m.group(1)) < 4 or 'space' in m.group(0) else ' ' + m.group(1) + ' ', t)
    t = re.sub(r'\\[cvHukrdbt]\s*(?:\{([A-Za-z])\}|\s([A-Za-z]))', lambda m: m.group(1) or m.group(2), t)
    t = re.sub(r'\\(' + '|'.join(LETTERS) + r')(?![A-Za-z])\s*(?:\{\})?', lambda m: LETTERS[m.group(1)], t)
    t = re.sub(r'\\[\'"`^~=.]\s*', '', t)
    t = re.sub(r'\\[A-Za-z@]+\*?', ' ', t)
    t = re.sub(r'[{}]', '', t)
    t = ''.join(c for c in unicodedata.normalize('NFD', t) if not unicodedata.combining(c))
    for a, b in ('ø', 'o'), ('Ø', 'O'), ('ł', 'l'), ('Ł', 'L'), ('ß', 'ss'), ('æ', 'ae'), ('œ', 'oe'), ('ı', 'i'):
        t = t.replace(a, b)
    return [w for w in re.findall(r'[^\W_]+', t) if w != 'and' and not re.fullmatch(r'\d{1,2}', w)]


def option_words(t):
    """The words of an argument, without the names of its options (inst = {1})."""
    return words(re.sub(r'([\[,]\s*)[A-Za-z]+\s*=', r'\1 ', t))


def contains(whole, part):
    """Whether the list part stands in the list whole, in one piece."""
    n = len(part)
    return not n or any(whole[i] == part[0] and whole[i:i + n] == part for i in range(len(whole) - n + 1))


def split_notes(t):
    r"""(a title without its \thanks and \footnote, those)."""
    out, notes, at = [], [], 0
    for m in re.finditer(r'\\(?:thanks|footnote|footnotemark|titlenote)(?![A-Za-z])', t):
        if m.start() < at:
            continue
        args, e = arguments(t, m.end(), 1)
        out.append(t[at:m.start()])
        notes += [t[a + 1:b - 1] for a, b in args]
        at = e
    return ''.join(out) + t[at:], notes


# ------------------------------------------------------------ 4. definitions

DEFINE = re.compile(r'\\(?:(?:re|provide)?newcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|DeclarePairedDelimiter[A-Za-z]*|'
                    r'(?:New|Renew|Provide|Declare)DocumentCommand|(?:re)?newenvironment|newcommandx|[gex]?def|let|newif)(?![A-Za-z@])\*?')
THEOREM = re.compile(r'\\(?:sp)?newtheorem(?![A-Za-z])\*?\s*\{([^{}]*)\}\s*(?:\[[^\]]*\]\s*)?(?=\{)')


def definitions(text):
    """The definitions of a preamble: [(their text with single spaces, offset)]."""
    t, out, at = live(text), [], 0
    for m in DEFINE.finditer(t):
        if m.start() < at:
            continue
        name = m.group(0)
        if re.match(r'\\[gex]?def', name):
            j = t.find('{', m.end())
            e = closing(t, j) if j >= 0 else -1
        elif name.startswith(('\\let', '\\newif')):
            x = re.compile(r'\s*\{?\s*\\(?:[A-Za-z@]+|.)\s*\}?(?:\s*=?\s*\\(?:[A-Za-z@]+|.))?' if name == '\\let' else r'\s*\\[A-Za-z@]+').match(t, m.end())
            e = x.end() if x else -1
        else:
            x = re.compile(r'\s*\\(?:[A-Za-z@]+|.)').match(t, m.end())       # \newcommand\foo{..}
            count = 3 if 'environment' in name or 'Paired' in name or 'Document' in name else 2
            e = arguments(t, x.end() if x else m.end(), count - bool(x))[1]
        if e > m.end():
            out.append((' '.join(t[m.start():e].split()), m.start()))
            at = e
    return out


def statements(text):
    """{environment: the name it prints} of the theorems a preamble declares."""
    t = live(text)
    return {m.group(1).strip(): ' '.join(t[m.end() + 1:closing(t, m.end()) - 1].split()) for m in THEOREM.finditer(t)}


# ------------------------------------------------- 5. labels, references, keys

KEYED = re.compile(r'\\(label|(?!href)[A-Za-z]*ref|[cC]refrange|[A-Za-z]*[cC]ite[A-Za-z]*)\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}#]*)\}')


def keys(text):
    """How often each key is used: Counter of (label | reference | citation, key)."""
    out = Counter()
    for m in KEYED.finditer(live(text)):
        what = 'label' if m.group(1) == 'label' else 'citation' if 'cite' in m.group(1).lower() else 'reference'
        out.update((what, k.strip()) for k in m.group(2).split(',') if k.strip())
    return out


def bib_files(pieces):
    """The names of the bibliography files, without folders and ending."""
    return [re.sub(r'\.bib$', '', n.strip()).rsplit('/', 1)[-1] for p in pieces if p[2] == 'bib' for n in re.sub(r'\[[^\]]*\]', '', p[3]).strip(' {}').split(',') if n.strip()]


# -------------------------------------------------------- 6. the original kept

def record(text):
    """(the converted text, the original its record keeps, the converted text
    as it was written); None for the last two when there is no record."""
    i = text.rfind('\n' + RECORD)
    if i < 0:
        return text, None, None
    kept, made, lines = [], [], None
    for row in text[i + 1:].split('\n')[1:]:
        if row.startswith('%|'):
            kept.append(row[2:])
            continue
        if lines is None:
            lines = re.findall(r'[^\n]*\n|[^\n]+$', '\n'.join(kept))
        if row.startswith('%='):
            a, b = row[2:].split()
            made += lines[int(a):int(b)]
        elif row.startswith(('%+', '%-')):
            made.append(row[2:] + ('\n' if row[1] == '+' else ''))
    return text[:i + 1], '\n'.join(kept), ''.join(made)


# ------------------------------------------------------------------ the check

def renamed(text, moved):
    r"""The text with the files of its \input commands named as moved says."""
    return re.sub(r'(\\[A-Za-z]*(?:input|include|import)[A-Za-z]*\s*\{)([^{}]*)(\})',
                  lambda m: m.group(1) + moved.get(m.group(2).strip(), m.group(2)) + m.group(3), text) if moved else text


def left(body, texts):
    """(the spans of the texts said to be left out, those that are not in the body)."""
    spans, absent, at = [], [], 0
    for t in texts:
        i = body.find(t, at)
        if i < 0 or not t:
            absent.append(t)
        else:
            spans.append((i, i + len(t), 'left', t))
            at = i + len(t)
    return spans, absent


def compare_body(old, new, left_out=(), moved=None, files=None, new_files=None, first=0, pieces=True):
    """[(line of the old text, what the old has, what the new has)] where two
    bodies differ, and how many pieces of text were compared.  first: the lines
    before the old body.  pieces: whether commands of the class may differ."""
    old, new = renamed(old, moved), renamed(new, moved)
    gone, absent = left(old, [renamed(t, moved) for t in left_out])
    a = [p for p in class_pieces(old, files) if not any(g[0] <= p[0] < g[1] for g in gone)] if pieces else []
    b = class_pieces(new, new_files or files) if pieces else []
    x, y = items(old, sorted(a + gone)), items(new, b)
    show = lambda part: ''.join(i[0] for i in part)
    places = [(first + line_of(old, (o or [(0, 0, 0)])[0][2]), show(o), show(n)) for o, n in body_differences(x, y)]
    places += [(0, t, '(said to be left out, and not found)') for t in absent]
    return places, len(x)


def compare(original, result, files=None, new_files=None, left_out=(), front_out=(), moved=None, own=(), names=(), anonymous=False):
    r"""Compare a main file with its conversion.

    files, new_files: {argument of \input: text} of the two papers.
    left_out:   the exact texts taken out of the body, in their order.
    front_out:  the texts of the front matter that the new class has no place for.
    moved:      {argument of \input: new argument}.
    own:        the kinds (title, authors, abstract, keywords) the author wrote anew.
    names:      the authors in their order.
    anonymous:  the authors are left out on purpose.

    Returns {'places': [(what, line, old, new)], 'counts': {...}}; the content
    is the same when places is empty.  changed: the same for the kinds of own."""
    files = files or {}
    new_files = files if new_files is None else new_files
    head, kept, _ = record(result)
    places = []
    if kept is not None and kept != original:
        places.append(('the original kept at the end', 0, '', ''))
    (pre, body), (new_pre, new_body) = halves(original), halves(head)
    diffs, count = compare_body(body, new_body, left_out, moved, files, new_files, line_of(original, len(original) - len(body)) - 1)
    places += [('the text', *d) for d in diffs]

    # the front matter: of the whole paper, with the files it reads
    cut = without(body, left(body, left_out)[0])
    old_all, new_all = expanded(pre, files) + '\n' + expanded(cut, files), expanded(new_pre, new_files) + '\n' + expanded(new_body, new_files)
    a, b = [ps + [q for p in ps if p[2] == 'abstract' for q in class_pieces(p[3])] for ps in (class_pieces(old_all), class_pieces(new_all))]    # llncs has its keywords in the abstract
    new = {k: [p[3] for p in b if p[2] == k] for k in set(KIND.values()) | set(ENVIRONMENTS.values())}
    title = symbols(' '.join(split_notes(t)[0] for t in new['title']))
    notes = [n for t in new['title'] + new['authors'] for n in split_notes(t)[1]] + new['note']
    everything = set(words(' '.join(p[3] for p in b) + ' ' + ' '.join(front_out)))
    if len(new['abstract']) > max(1, sum(p[2] == 'abstract' for p in a)):
        places.append(('the abstract', 0, '', 'it stands there twice'))
    # a word of a keyword or an author must be where those stand, not anywhere
    listed = words(' '.join(new['keywords']))
    people = set(words(' '.join(new['authors'] + new['short'] + new['note'] + [n for t in new['title'] for n in split_notes(t)[1]] + [t for t in new['title'] if '[' in t] + new['other']) + ' ' + ' '.join(front_out)))
    small = {w.lower() for w in everything}
    out_symbols = [symbols(t) for t in front_out]
    title_of = lambda t: split_notes(re.sub(r'^\s*\[[^\]]*\]', '', t))
    # another version of the title, in a branch of an \\if, may be left out; the title may not
    carried = any(symbols(title_of(p[3])[0]) and contains(title, symbols(title_of(p[3])[0])) for p in a if p[2] == 'title')
    checked, changed = 0, []
    for start, _, kind, content in a:
        line = line_of(original, original.find(old_all[start:start + 60])) if old_all[start:start + 60] in original else 0
        if kind in ('layout', 'bib', 'file') or anonymous and kind in ('authors', 'short', 'note'):
            continue
        if set(w.lower() for w in words(content)) <= NOBODY and kind in ('authors', 'short', 'note'):
            continue
        lost, extra = [], []
        if kind in ('title', 'abstract', 'plain'):
            text, extra = title_of(content) if kind == 'title' else (without(content, class_pieces(content)), [])
            s = symbols(text)
            checked += len(s)
            if not (contains(title, s) if kind == 'title' else any(symbols(t) == s for t in map(lambda t: without(t, class_pieces(t)), new['abstract'] + new['plain']))) \
                    and not (s in out_symbols and (kind == 'plain' and new['abstract'] or kind == 'title' and carried)):
                lost = [' '.join(text.split())]
            short = re.match(r'\s*\[([^\]]*)\]', content)
            if kind == 'title' and short:
                lost += [w for w in option_words(short.group(0)) if w not in everything]
            if anonymous:
                extra = []
        else:
            s = option_words(content)
            checked += len(s)
            lost = [w for w in s if (w.lower() not in small if kind == 'other' else w not in (everything if kind == 'short' else people))]
            if kind == 'keywords':
                lost = [] if contains(listed, words(content)) or words(content) in [words(t) for t in front_out] else s
        lost += [w for n in extra for w in words(n) if w not in everything and w not in words(' '.join(notes))]
        if lost:
            (changed if kind in own else places).append(({'short': 'the running title', 'note': 'a note', 'other': 'the front matter', 'title': 'the title', 'authors': 'the authors',
                            'keywords': 'the keywords', 'abstract': 'the abstract', 'plain': 'the plain abstract'}[kind], line, ' '.join(lost), ''))
    if not anonymous and 'authors' not in own and len(names) > 1:
        for who, pieces in (('old', a), ('new', b)):
            seen, at = words(' '.join(p[3] for p in pieces if p[2] == 'authors')), 0
            for n in names:
                n = words(n)
                i = next((i for i in range(at, len(seen)) if n and seen[i:i + len(n)] == n), -1)
                if n and i < 0:
                    places.append(('the order of the authors', 0, ' '.join(n), f'not at its place in the {who} file'))
                    break
                at = i + len(n)

    # the preamble: its definitions and what the statements are called
    text, at = ' '.join(live(expanded(new_pre, new_files)).split()), 0
    defined = definitions(expanded(pre, files))
    for d, _ in defined:
        i = text.find(d, at)
        if i < 0:
            places.append(('a definition', line_of(pre, pre.find(d)) if d in pre else 0, d, 'at another place' if d in text else ''))
        else:
            at = i
    old_names, new_names = statements(expanded(pre, files)), statements(expanded(new_pre, new_files))
    for env, prints in old_names.items():
        if new_names.get(env, env.capitalize()) != prints and re.search(r'\\begin\s*\{' + re.escape(env) + r'\}', old_all):
            places.append(('the name of a statement', 0, f'{env}: {prints}', new_names.get(env, env.capitalize())))

    # the keys, and the files of the bibliography
    x, y = keys(old_all), keys(new_all)
    places += [(f'a {k[0]}', 0, k[1] if x[k] > y[k] else '', '' if x[k] > y[k] else k[1]) for k in sorted((x - y - keys(' '.join(front_out))) + (y - x))]
    if sorted(set(bib_files(a))) != sorted(set(bib_files(b))):
        places.append(('the bibliography files', 0, ', '.join(bib_files(a)), ', '.join(bib_files(b))))
    return {'places': places, 'changed': changed, 'counts': {
        'pieces': count, 'words': checked, 'definitions': len(defined), 'labels': sum(n for k, n in x.items() if k[0] == 'label'),
        'references': sum(n for k, n in x.items() if k[0] == 'reference'), 'citations': sum(n for k, n in x.items() if k[0] == 'citation')}}


def changes(old, new):
    """What was changed from one text to another: [(old words, new words)]."""
    show = lambda part: ''.join(i[0] for i in part)
    return [(show(o), show(n)) for o, n in body_differences(items(old, []), items(new, []))]


def compare_back(converted, original):
    r"""Compare a converted file with the original it is turned back into:
    the original it keeps, with the same changes made to it as were made to the
    converted text since.  Returns [(what, line, old, new)], as compare does."""
    head, kept, made = record(converted)
    if kept is None:
        return [('the original kept at the end', 0, '', '')]
    if head == made and original == kept:
        return []
    (_, now), (_, then) = halves(head), halves(kept)
    a, b = changes(made, head), changes(kept, original)
    front = lambda t: (halves(t)[0], [p[3] for p in class_pieces(halves(t)[1])])
    if a == b or front(kept) == front(original) and not compare_body(now, halves(original)[1])[0]:
        return []
    return [('an edit', 0, o, n) for o, n in a if (o, n) not in b] + [('an edit', 0, n, o) for o, n in b if (o, n) not in a]
