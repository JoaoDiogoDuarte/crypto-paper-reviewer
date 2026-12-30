"""Metadata of a paper and conversion between venue classes.

The converted paper is a new main file (by default under converted/<venue>/): the target
class's front matter written from the metadata, the old preamble with what
the target cannot take removed or shimmed, and the old body (its \\input
files unchanged).  See docs/styles.md for the differences handled here.
"""
import difflib
import hashlib
import json
import os
import re
import unicodedata

TARGETS = {
    # name: (label, \documentclass line, anonymous variant, bibliography style or None to keep)
    'ieee': ('IEEEtran conference (S&P, CSF, EuroS&P)', r'\documentclass[conference]{IEEEtran}',
             r'\documentclass[conference]{IEEEtran}', 'IEEEtran'),
    'llncs': ('LNCS (Eurocrypt, Crypto, Asiacrypt, TCC, PKC)', r'\documentclass[runningheads]{llncs}',
              r'\documentclass[runningheads]{llncs}', 'splncs04'),
    'iacrj': ('IACR journals, iacrj (CiC, ToSC, TCHES)',
              '% The journal is cic, tosc or tches.\n\\documentclass[journal=cic,version=preprint]{iacrj}',
              '% The journal is cic, tosc or tches.\n\\documentclass[journal=cic,version=submission]{iacrj}', None),
    'iacrcc': ('IACR Communications in Cryptology (older class iacrcc)', r'\documentclass[version=preprint]{iacrcc}',
               r'\documentclass[version=submission]{iacrcc}', None),
    'iacrtrans': ('IACR Transactions (ToSC, TCHES; older class iacrtrans)', r'\documentclass[journal=tosc,final]{iacrtrans}',
                  r'\documentclass[journal=tosc,submission]{iacrtrans}', 'alpha'),
    'usenix': ('USENIX Security', '\\documentclass[letterpaper,twocolumn,10pt]{article}\n\\usepackage{usenix}',
               '\\documentclass[letterpaper,twocolumn,10pt]{article}\n\\usepackage{usenix}', 'plainurl'),
    'springer': ('Springer Nature journals, sn-jnl (JoC, DCC)', r'\documentclass[pdflatex,sn-mathphys-num]{sn-jnl}',
                 r'\documentclass[pdflatex,sn-mathphys-num]{sn-jnl}', None),   # the class option sets the style
    'acmart': ('ACM sigconf (CCS)', r'\documentclass[sigconf]{acmart}',
               r'\documentclass[sigconf,anonymous,review]{acmart}', 'ACM-Reference-Format'),
    'lipics': ('LIPIcs (ITP)', r'\documentclass[a4paper,UKenglish,cleveref,autoref,thm-restate]{lipics-v2021}',
               r'\documentclass[a4paper,UKenglish,cleveref,autoref,thm-restate,anonymous]{lipics-v2021}', 'plainurl'),
    'article': ('Plain article (preprint)', r'\documentclass[11pt]{article}',
                r'\documentclass[11pt]{article}', 'alpha'),
}

# Fields each target needs (author-level and paper-level); the editor asks for them.
REQUIRED = {
    'ieee': {'author': ['name'], 'affiliation': ['name'], 'paper': ['title']},
    'llncs': {'author': ['name'], 'affiliation': ['name'], 'paper': ['title']},
    'iacrj': {'author': ['name', 'email'], 'affiliation': ['name', 'city', 'country'], 'paper': ['title', 'license']},
    'usenix': {'author': ['name'], 'affiliation': ['name'], 'paper': ['title']},
    'springer': {'author': ['name', 'email'], 'affiliation': ['name'], 'paper': ['title']},
    'iacrcc': {'author': ['name', 'email'], 'affiliation': ['name', 'country'], 'paper': ['title', 'license']},
    'iacrtrans': {'author': ['name'], 'affiliation': ['name'], 'paper': ['title']},
    'acmart': {'author': ['name', 'email'], 'affiliation': ['name', 'city', 'country'], 'paper': ['title']},
    'lipics': {'author': ['name'], 'affiliation': ['name'], 'paper': ['title', 'license']},
    'article': {'author': ['name'], 'affiliation': [], 'paper': ['title']},
}

# The file TeX must find for a target, and where to get one that is neither in
# TeX Live nor in classes/.
CLASS_FILES = {'ieee': 'IEEEtran.cls', 'llncs': 'llncs.cls', 'iacrj': 'iacrj.cls', 'iacrcc': 'iacrcc.cls',
               'iacrtrans': 'iacrtrans.cls', 'usenix': 'usenix.sty', 'springer': 'sn-jnl.cls', 'acmart': 'acmart.cls',
               'lipics': 'lipics-v2021.cls', 'article': 'article.cls'}
USENIX_TEMPLATE = 'https://www.usenix.org/sites/default/files/conference-files/usenixsecurity2026_latex_templates.zip'
INSTALL = {
    'usenix': f'Its licence is not stated, so it does not come with the editor. Get usenix.sty from the USENIX Security '
              f'template ({USENIX_TEMPLATE}) and put it in the folder of the paper, or in '
              f'~/texmf/tex/latex/usenix/ for every paper.',
}


def install_hint(target):
    """What to do when TeX does not find the file of the target."""
    f = CLASS_FILES[target]
    return f'{f} is not installed. ' + INSTALL.get(
        target, f'Install that LaTeX class (check with `kpsewhich {f}`), then try again.')


IACR_THEOREMS = {'theorem', 'lemma', 'corollary', 'proposition', 'definition', 'example', 'remark', 'proof', 'claim',
                 'conjecture', 'exercise', 'problem', 'property', 'question', 'solution', 'note', 'case'}
# Theorem environments each class predefines (redefining them is an error).
PREDEFINED_THEOREMS = {
    'llncs': {'theorem', 'lemma', 'corollary', 'proposition', 'definition', 'example', 'remark', 'note',
              'claim', 'conjecture', 'exercise', 'problem', 'property', 'question', 'solution', 'case', 'proof'},
    'iacrj': IACR_THEOREMS, 'iacrcc': IACR_THEOREMS, 'iacrtrans': IACR_THEOREMS,
    'lipics': {'theorem', 'lemma', 'corollary', 'proposition', 'definition', 'example', 'remark', 'proof',
               'claim', 'conjecture', 'observation', 'exercise', 'note'},
    'acmart': {'theorem', 'lemma', 'corollary', 'proposition', 'definition', 'example', 'conjecture', 'proof'},
}
# of those, the ones a class prints without a number: a paper that numbers them keeps its own
UNNUMBERED = {t: {'claim'} for t in ('llncs', 'iacrj', 'iacrcc', 'iacrtrans')}
# hyperref is loaded by these classes at the end of the preamble, and cleveref must come after it
LATE_HYPERREF = {'iacrj', 'iacrcc', 'iacrtrans'}
THEOREM_STYLES = {'definition': {'definition', 'assumption', 'example', 'exercise', 'problem', 'property', 'question', 'solution', 'construction'},
                  'remark': {'remark', 'note', 'case', 'claim'}}        # the rest is plain
CREF_KNOWS = {'theorem', 'lemma', 'corollary', 'proposition', 'definition', 'example', 'remark', 'note', 'proof'}
# what the class or style loads: loading it again with options is an option clash
CLASS_PACKAGES = {
    'iacrj': {'xcolor', 'microtype', 'graphicx', 'url', 'xurl', 'mathtools', 'amsmath', 'fontenc', 'float'},
    'iacrcc': {'xcolor', 'microtype', 'graphicx', 'url', 'xurl', 'mathtools', 'amsmath', 'fontenc', 'float'},
    'iacrtrans': {'xcolor', 'microtype', 'graphicx', 'url', 'mathtools', 'amsmath', 'fontenc', 'float'},
    'usenix': {'xcolor', 'microtype', 'url', 'cite'},
    'springer': {'xcolor', 'graphicx', 'url', 'appendix'},
    'acmart': {'xcolor', 'microtype', 'graphicx', 'url', 'amsmath', 'caption', 'float', 'fancyhdr'},
    'lipics': {'xcolor', 'microtype', 'graphicx', 'url', 'amsmath', 'caption', 'babel', 'enumitem'},
}
# the venue sets the page: these would change its margins
LAYOUT_PACKAGES = ('geometry', 'fullpage', 'savetrees', 'a4wide', 'vmargin', 'anysize')


def group(t, i):
    depth, k = 0, i
    while True:
        c = t[k]
        if c == '\\':
            k += 2
            continue
        depth += {'{': 1, '}': -1}.get(c, 0)
        k += 1
        if depth == 0:
            return t[i + 1:k - 1], k


def args_after(t, m_end, n):
    """n brace groups (skipping an optional [..]) after position m_end."""
    out, k = [], m_end
    for _ in range(n):
        while k < len(t) and t[k] in ' \n\t':
            k += 1
        if k < len(t) and t[k] == '[':
            k = t.index(']', k) + 1
            while t[k] in ' \n\t':
                k += 1
        if k >= len(t) or t[k] != '{':
            break
        a, k = group(t, k)
        out.append(a)
    return out, k


def strip_comments(t):
    return re.sub(r'(?<!\\)%.*', '', t)


def without(t, names):
    """t without these commands of one argument, whatever braces are in it."""
    pat = re.compile(r'\\(?:' + '|'.join(names) + r')(?![A-Za-z])\s*(?:\[[^\]]*\]\s*)?(?=\{)')
    m = pat.search(t)
    while m:
        try:
            _, end = group(t, m.end())
        except IndexError:      # a brace without its partner
            break
        t = t[:m.start()] + t[end:]
        m = pat.search(t, m.start())
    return t


def name_of(t):
    """An author or affiliation as LaTeX, without the structural commands
    around it (\\inst, \\orcidID, \\thanks, line breaks); accents and
    other LaTeX in the name are kept, since it goes back into LaTeX."""
    t = without(t, ['thanks', 'footnote', 'orcidID', 'inst', 'IEEEauthorrefmark', 'email'])
    t = re.sub(r'(?:\\protect\s*)?\\footnotemark(?:\s*\[[^\]]*\])?', '', t)
    t = re.sub(r'\\\\(\[[^\]]*\])?', ' ', t)
    t = re.sub(r'\{\\rm(?![A-Za-z])\s*([^{}]*)\}', r'\1', t)      # {\rm Name}, as USENIX writes authors
    return re.sub(r'\s+', ' ', t).strip(' ,;')


def clean(t):
    """LaTeX to plain text, for metadata fields."""
    t = without(t, ['thanks', 'footnote', 'orcidID', 'inst', 'IEEEauthorrefmark'])
    t = re.sub(r'\\(textbf|textit|emph|textsc|mbox)\{([^{}]*)\}', r'\2', t)
    t = t.replace('\\\\', ' ').replace('~', ' ')
    t = re.sub(r'\\[a-zA-Z]+\*?', ' ', t)
    return re.sub(r'\s+', ' ', t.replace('{', '').replace('}', '')).strip(' ,;')


def opt_fields(opts):
    return {k.strip(): v.strip().strip('{}') for k, v in re.findall(r'(\w+)\s*=\s*(\{[^}]*\}|[^,]+)', opts or '')}


USENIX_STY = re.compile(r'\\usepackage\s*(?:\[[^\]]*\])?\s*\{usenix[\w.-]*\}[ \t]*\n?')


# LIPIcs and the series of its publisher that write their front matter alike
DAGSTUHL = re.compile(r'(?:lipics|oasics|lites|darts|tgdk|dagman|socg-lipics)(?:-|$)')


def doc_class(text):
    t = active_tex(strip_comments(text))
    m = re.search(r'^[^%\n]*\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}', t, re.M)
    cls = m.group(1) if m else 'article'
    # USENIX has no class: a style on top of article
    return 'usenix' if cls == 'article' and USENIX_STY.search(t) else cls


def whole_class(text, resolve):
    """doc_class of a main file whose \\documentclass may stand in a file that it
    reads (resolve(name) gives the text of that file, or None)."""
    cut = text.find('\\begin{document}')
    return doc_class(inline_inputs(text[:cut] if cut >= 0 else text, resolve) if resolve else text)


# TeX conditionals whose outcome a static reading cannot know: both branches
# are kept.  (\ifthenelse and friends are macros with braces, not ended by \fi.)
UNKNOWN_IFS = {'if', 'ifcat', 'ifnum', 'ifdim', 'ifodd', 'ifvmode', 'ifhmode', 'ifmmode', 'ifinner', 'ifvoid',
               'ifhbox', 'ifvbox', 'ifeof', 'ifcase', 'ifcsname', 'iffontchar', 'ifincsname', 'ifpdf',
               'ifxetex', 'ifluatex', 'ifPDFTeX', 'ifXeTeX', 'ifLuaTeX', 'ifpdftex', 'ifabsnum', 'ifabsdim'}
DEFINERS = {'def', 'gdef', 'edef', 'xdef', 'let', 'newcommand', 'renewcommand', 'providecommand',
            'DeclareRobustCommand', 'NewDocumentCommand', 'DeclareMathOperator'}


def active_tex(text):
    """The text without the branches TeX would skip (see skipped_parts)."""
    for a, b in reversed(skipped_parts(text)):
        text = text[:a] + text[b:]
    return text


def skipped_parts(text):
    r"""The branches TeX would skip, as [(start, end)], for the
    conditionals a reading can decide: \newif flags set by \footrue or
    \foofalse, \ifdefined\x and \ifx\x\undefined (\x defined by \def,
    \newcommand, \let... earlier in the text), \iftrue and \iffalse.
    Other conditionals keep both branches.  Comments must be gone already."""
    flags, defined = {}, set()
    stack = []      # per open conditional: [value: True/False/None, in_else]
    cut, start = [], None     # skipped ranges; start of the current one
    tok = re.compile(r'\\([A-Za-z@]+|.)', re.S)

    def active():
        return all(v is None or v != e for v, e in stack)

    def next_cs(pos):
        m = re.compile(r'\s*\*?\s*\{?\s*\\([A-Za-z@]+)').match(text, pos)
        return (m.group(1), m.end()) if m else (None, pos)

    pos = 0
    while True:
        m = tok.search(text, pos)
        if not m:
            break
        name, pos = m.group(1), m.end()
        was = active()
        if name == 'newif':
            cs, pos = next_cs(pos)
            if was and cs and cs.startswith('if'):
                flags[cs[2:]] = False
        elif name in DEFINERS:
            cs, pos = next_cs(pos)
            if was and cs:
                defined.add(cs)
        elif name == 'ifdefined':
            cs, pos = next_cs(pos)
            stack.append([cs in defined if cs else None, False])
        elif name == 'ifx':
            m2 = re.compile(r'\s*\\([A-Za-z@]+)\s*\\(undefined|relax)\b').match(text, pos)
            if m2:
                pos = m2.end()
                stack.append([m2.group(1) not in defined, False])
            else:
                stack.append([None, False])
        elif name in ('iftrue', 'iffalse'):
            stack.append([name == 'iftrue', False])
        elif name.startswith('if') and name[2:] in flags:
            stack.append([flags[name[2:]], False])
        elif name in UNKNOWN_IFS:
            stack.append([None, False])
        elif name == 'else' and stack:
            stack[-1][1] = True
        elif name == 'fi' and stack:
            stack.pop()
        elif was and (name.endswith('true') or name.endswith('false')):
            base = name[:-4] if name.endswith('true') else name[:-5]
            if base in flags:
                flags[base] = name.endswith('true')
        now = active()
        if was and not now:
            start = pos
        elif not was and now and start is not None:
            cut.append((start, m.start()))
            start = None
    if start is not None:
        cut.append((start, len(text)))
    return cut


def plain_words(t):
    """The words of a piece of front matter, without accents, to see what a new one lacks."""
    t = re.sub(r'\\\\(?:\[[^\]]*\])?|~|https?://orcid\.org/|mailto:', ' ', t)
    t = re.sub(r'\\(?:inst|IEEEauthorrefmark|textsuperscript|footnotemark|footnotetext)(?![A-Za-z])\s*(?:\[\d*\])?\s*(?:\{[\d,\s*]*\})?', ' ', t)
    for a, b in (r'\\ss(?![A-Za-z])', 'ss'), (r'\\(ae|oe|AE|OE|o|O|l|L|i|j)(?![A-Za-z])\s*(?:\{\})?', r'\1'), \
            (r'\\[cvHukrdbt]\s*(?:\{([A-Za-z])\}|\s([A-Za-z]))', r'\1\2'), (r'\\[\'"`^~=.]\s*', ''), (r'\\[A-Za-z@]+\*?', ' '), (r'[{}]', ''):
        t = re.sub(a, b, t)
    t = ''.join(c for c in unicodedata.normalize('NFD', t) if not unicodedata.combining(c))
    for a, b in ('ø', 'o'), ('Ø', 'O'), ('ł', 'l'), ('Ł', 'L'), ('ß', 'ss'), ('æ', 'ae'), ('œ', 'oe'), ('ı', 'i'):
        t = t.replace(a, b)
    return [w for w in re.findall(r'[^\W_]+', t) if w != 'and' and not re.fullmatch(r'\d{1,2}', w)]


NOBODY = {'anonymous', 'anonymized', 'anonymised', 'author', 'authors', 'blinded', 'submission', 'submitted', 'for', 'review', 'to', 'the'}


def named(md):
    """Whether the authors are people, not the placeholder of an anonymous version."""
    return any({w.lower() for w in plain_words(a['name'])} - NOBODY for a in md['authors'])


def extract_named(text, whole):
    r"""extract(text), what LaTeX reads of a paper; when that version is the
    anonymous one, the authors are those that whole, the paper with every
    branch, has beside it."""
    md = extract(text)
    if named(md):
        return md
    t = strip_comments(whole)
    for a, b, _, args in reversed(find_cmds(t, ['author', 'institute', 'authorrunning', 'shortauthors', 'affil', 'affiliation'])):
        if not {w.lower() for w in plain_words(' '.join(args))} - NOBODY:
            t = t[:a] + t[b:]
    other = extract(t)
    return dict(md, **{k: other[k] for k in ('authors', 'affiliations', 'running_authors')}) if named(other) else md


def authblk(t, md, aff):
    r"""The authors as the package authblk has them, \author[1]{..} and
    \affil[1]{..}: joined by their marks, or an \affil belongs to the \author
    commands before it.  One command may hold several, marked by \textsuperscript."""
    marks = r'\\textsuperscript\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}'
    by_mark, waiting, people = {}, [], []
    for _, _, name, args in find_cmds(t, ['author', 'affil']):
        opts, body = args[0][1:-1] if args[0][0] == '[' else '', args[-1][1:-1]
        if name == 'author':
            new = []
            for part in re.split(r'\\and\b|\\And\b|\\AND\b' + (r'|,|(?<![A-Za-z])and(?![A-Za-z])' if '\\textsuperscript' in body else ''), body):
                own = ','.join(re.findall(marks, part)) or opts
                orcid = re.search(r'\d{4}-\d{4}-\d{4}-\d{3}[\dX]', part)
                bare = name_of(re.sub(r'\\orcidlink\s*\{[^{}]*\}', '', re.sub(marks, '', part)))
                if clean(bare):
                    new.append(({'name': bare, 'email': '', 'orcid': orcid.group(0) if orcid else '', 'affiliations': []},
                                re.findall(r'[\w*]+', re.sub(r'\\orcidlink\s*\{[^{}]*\}', '', own))))
            waiting = [] if waiting and waiting[-1] is None else waiting
            waiting += new
            people += new
            continue
        parts = re.split(marks, body)
        each = list(zip(parts[1::2], parts[2::2])) if len(parts) > 1 and not clean(parts[0]) else [(opts, body)]
        for mark, text in each:
            mark = mark.strip()
            mine = [a for a, ms in people if mark and mark in ms]
            if not mark:
                mine = [w[0] for w in waiting if w]
            mail = re.findall(r'[\w.+-]+@[\w.-]*\w', text)
            if len(mail) == 1 and len(mine) == 1:
                mine[0]['email'] = mail[0]
                text = re.sub(r'\\(?:email|url|texttt)\s*\{\s*' + re.escape(mail[0]) + r'\s*\}|' + re.escape(mail[0]), '', text)
            lines = [name_of(re.sub(r'\\email\s*(?=\{)', r'\\texttt', x)) for x in re.split(r'\\\\(?:\[[^\]]*\])?', text)]
            i = aff(', '.join(x for x in lines if x))
            by_mark[mark] = i
            for a in mine:
                a['affiliations'].append(i)
        waiting.append(None)
    md['authors'] = [a for a, _ in people]


def extract(text):
    """Metadata from the front matter of a main file, whatever its class.
    A paper with an \\ifanon switch is read as its named version."""
    t = strip_comments(text)
    if re.search(r'\\newif\s*\\ifanon\b', t):
        t = active_tex(re.sub(r'\\anontrue\b', r'\\anonfalse', t))
    cls = doc_class(t)
    md = {'title': '', 'running_title': '', 'authors': [], 'affiliations': [], 'keywords': [],
          'abstract': '', 'acknowledgements': '', 'license': '', 'source_class': cls, 'subtitle': '', 'textabstract': '', 'running_authors': ''}
    m = re.search(r'\\title\s*(?=[\[{])', t)
    if m:
        k, opts = m.end(), ''
        try:
            if t[k] == '[':
                k = option_end(t, k)
                opts = t[m.end() + 1:k - 1].strip()
            args = args_after(t, k, 1)[0]
        except (IndexError, ValueError):
            args = []
        md['title'] = re.sub(r'^\s*(?:\\(?:bf|bfseries|rm|Large|LARGE|large|huge|Huge)(?![A-Za-z])\s*)+|\\(?:Large|LARGE|large|huge|Huge)(?![A-Za-z])\s*', '',
                             re.sub(r'\\\\(\[[^\]]*\])?\s*', ' ', args[0] if args else '')).strip()
        f = opt_fields(opts)
        md['running_title'] = f.get('running', opts if '=' not in opts else '')
        md['subtitle'] = f.get('subtitle', '')
    m = re.search(r'\\subtitle\s*(?=\{)', t)
    if m:
        md['subtitle'] = re.sub(r'\s+', ' ', group(t, m.end())[0]).strip()
    m = re.search(r'\\(?:authorrunning|shortauthors)\s*(?=\{)', t)
    if m:
        md['running_authors'] = group(t, m.end())[0].strip()
    m = re.search(r'\\(?:titlenote|artnote|genericfootnote)\s*(?=\{)', t)       # the note of a title, in the classes with a command for it
    if m and md['title'] and '\\thanks' not in md['title']:
        md['title'] = f"{without(md['title'], ['titlenote'])}\\thanks{{{group(t, m.end())[0]}}}"
    m = re.search(r'\\titlerunning\s*\{', t)
    if m:
        md['running_title'] = group(t, m.end() - 1)[0]
    affs = []

    def aff(name, **kw):
        name = name_of(name)
        for i, a in enumerate(affs):
            if a['name'] == name:
                return i
        affs.append({'name': name, 'department': kw.get('department', ''), 'city': kw.get('city', ''), 'country': kw.get('country', ''),
                     'ror': kw.get('ror', '')})
        return len(affs) - 1

    if cls in ('iacrcc', 'iacrj'):
        for m in re.finditer(r'\\addaffiliation\s*(\[[^\]]*\])?\s*\{', t):
            f = opt_fields((m.group(1) or '')[1:-1])
            aff(group(t, m.end() - 1)[0], city=f.get('city', ''), country=f.get('country', ''),
                ror=f.get('ror', ''), department=f.get('department', ''))
        for m in re.finditer(r'\\addauthor\s*(\[[^\]]*\])?\s*\{', t):
            f = opt_fields((m.group(1) or '')[1:-1])
            insts = [int(x) - 1 for x in re.findall(r'\d+', f.get('inst', ''))]
            md['authors'].append({'name': name_of(group(t, m.end() - 1)[0]), 'email': f.get('email', ''),
                                  'orcid': f.get('orcid', ''), 'affiliations': insts})
        m = re.search(r'\\license\s*\{([^}]*)\}', t)
        md['license'] = m.group(1) if m else ''
    elif cls == 'sn-jnl':
        labels = {}
        for m in re.finditer(r'\\affil\*?\s*(?:\[([^\]]*)\])?\s*\{', t):
            body = group(t, m.end() - 1)[0]
            part = {k: name_of(v[0]) for k in ('orgdiv', 'orgname', 'city', 'country')
                    for v in [args_after(body, x.end(), 1)[0] for x in re.finditer(r'\\' + k + r'\s*(?=\{)', body)] if v}
            i = aff(part.get('orgname') or re.sub(r'\\(orgdiv|orgaddress|street|postcode|city|state|country)\s*\{([^{}]*)\}', r'\2', body),
                    city=part.get('city', ''), country=part.get('country', ''), department=part.get('orgdiv', ''))
            labels[(m.group(1) or str(len(labels) + 1)).strip()] = i
        found = list(re.finditer(r'\\author\*?\s*(?:\[([^\]]*)\])?\s*\{', t))
        for k, m in enumerate(found):
            name, end = group(t, m.end() - 1)
            rest = t[end:found[k + 1].start() if k + 1 < len(found) else len(t)]
            email = re.match(r'(?:\s*\\equalcont\s*\{[^{}]*\})?\s*\\email\s*\{([^{}]*)\}', rest)
            name = name_of(re.sub(r'\\(?:fnm|sur|spfx|pfx|sfx|tanm|dgr)\s*\{((?:[^{}]|\{[^{}]*\})*)\}', r'\1', name))
            if name.lower().startswith('anonymous'):
                continue
            md['authors'].append({'name': name, 'email': email.group(1).strip() if email else '', 'orcid': '',
                                  'affiliations': [labels[x.strip()] for x in (m.group(1) or '').split(',') if x.strip() in labels]})
    elif cls == 'IEEEtran':
        # Metadata must use real authors even when the anonymous review branch
        # is active. Parse all \author blocks, ignoring anonymous placeholders.
        for m in re.finditer(r'\\author\s*\{', t):
            body = group(t, m.end() - 1)[0]
            names = [name_of(group(body, x.end() - 1)[0])
                     for x in re.finditer(r'\\IEEEauthorblockN\s*\{', body)]
            addrs = [group(body, x.end() - 1)[0]
                     for x in re.finditer(r'\\IEEEauthorblockA\s*\{', body)]
            if not names and clean(body):
                names = [name_of(body)]
            for i, n in enumerate(names):
                if not n or n.lower().startswith(('anonymous', 'blinded')):
                    continue
                a = addrs[i] if i < len(addrs) else ''
                email = re.search(r'[\w.+-]+@[\w.-]+', a)
                lines = [clean(x) for x in re.split(r'\\\\', a) if clean(x) and '@' not in x]
                city, country = '', ''
                if len(lines) > 1 and ',' in lines[-1]:   # (a line alone is the affiliation, "Uni, Country")
                    city, country = [v.strip() for v in lines.pop().rsplit(',', 1)]
                organization = ', '.join(lines)
                ids = [aff(organization, city=city, country=country)] if organization else []
                md['authors'].append({'name': n, 'email': email.group(0) if email else '',
                                      'orcid': '', 'affiliations': ids})
    elif cls == 'acmart':
        found = list(re.finditer(r'\\author\s*\{', t))
        for n, m in enumerate(found):
            name, k = group(t, m.end() - 1)
            rest = t[k:found[n + 1].start() if n + 1 < len(found) else re.compile(r'\\begin\s*\{abstract\}|\\maketitle|\Z').search(t, k).start()]
            of = lambda text, *names: ', '.join(name_of(group(text, x.end())[0]) for c in names for x in [re.search(r'\\' + c + r'\s*(?=\{)', text)] if x)
            email, orcid = of(rest, 'email'), re.search(r'\\orcid\s*\{([^{}]*)\}', rest)
            where = []
            for a in re.finditer(r'\\affiliation\s*(?=\{)', rest):
                af = group(rest, a.end())[0]
                if '\\institution' in af:
                    where.append(aff(of(af, 'institution'), department=of(af, 'department'), city=of(af, 'city', 'state'), country=of(af, 'country')))
            md['authors'].append({'name': name_of(name), 'email': email, 'orcid': orcid.group(1).strip() if orcid else '', 'affiliations': where})
    elif DAGSTUHL.match(cls):
        for m in re.finditer(r'\\author\s*\{', t):
            args, _ = args_after(t, m.end() - 1, 5)
            if len(args) >= 2:
                orcid = re.search(r'\d{4}-\d{4}-\d{4}-\d{3}[\dX]', args[3] if len(args) > 3 else '')
                md['authors'].append({'name': name_of(args[0]), 'email': args[2] if len(args) > 2 else '',
                                      'orcid': orcid.group(0) if orcid else '',
                                      'affiliations': [aff(args[1])]})
        md['license'] = 'CC-BY-4.0' if re.search(r'\\Copyright\s*\{', t) else ''
    elif re.search(r'\\affil\s*[\[{]', t):
        authblk(t, md, aff)
    else:   # llncs, iacrtrans, svjour3, article: \author{A\inst{1} \and B}, \institute{X \and Y}
        m = re.search(r'\\author\s*(\[[^\]]*\])?\s*\{', t)
        inst = re.search(r'\\institute\s*\{', t)
        institutes = []
        if inst:
            for part in re.split(r'\\and\b', group(t, inst.end() - 1)[0]):
                if re.search(r'\\at\b', part):          # svjour3: Author \at Institution
                    part = re.split(r'\\at\b', part, maxsplit=1)[1]
                email = re.search(r'\\email\s*(?=\{)', part)
                institutes.append((aff(without(part, ['email'])), group(part, email.end())[0].strip() if email else ''))
        if m:
            body = group(t, m.end() - 1)[0]
            for k, part in enumerate(re.split(r'\\and\b', body)):
                if not clean(part):
                    continue
                insts = [int(x) - 1 for x in re.findall(r'\\inst\{([\d,\s]+)\}', part) for x in x.split(',') if x.strip()]
                if not insts and k < len(institutes) and not re.search(r'\\inst\b', body):
                    insts = [k]
                orcid = re.search(r'\\orcidID\{([^}]*)\}', part)
                if not inst and re.search(r'\\\\', part):   # article: Name \\ Affiliation \\ email
                    part, *rest = re.split(r'\\\\(?:\[[^\]]*\])?', part)
                    mail = re.search(r'[\w.+-]+@[\w.-]*\w', ' '.join(rest))
                    # (a line of several addresses stays whole)
                    lines = [x for x in (name_of(re.sub(r'(?:\\(?:email|texttt)\s*\{\s*)?' + re.escape(mail.group(0)) + r'(?:\s*\})?', '', x) if mail else x) for x in rest) if re.search(r'\w', re.sub(r'\\[A-Za-z]+', '', x))]
                    md['authors'].append({'name': name_of(part), 'email': mail.group(0) if mail else '',
                                          'orcid': orcid.group(1) if orcid else '',
                                          'affiliations': [aff(', '.join(lines))] if lines else []})
                    continue
                emails = [institutes[i][1] for i in insts if i < len(institutes) and institutes[i][1]]
                md['authors'].append({'name': name_of(part), 'email': emails[0] if emails else '',
                                      'orcid': orcid.group(1) if orcid else '',
                                      'affiliations': [institutes[i][0] for i in insts if i < len(institutes)]})
    md['affiliations'] = affs

    # Generic fields, including keywords in either preamble or document body.
    kw = re.search(r'\\(?:add)?keywords\s*(?:\[[^\]]*\])?\s*\{', t)
    if kw:
        body = group(t, kw.end() - 1)[0]
        md['keywords'] = [clean(v) for v in re.split(r'\\and\b|,', body) if clean(v)]
    kw = re.search(r'\\begin\{(?:IEEEkeywords|keywords)\}(.*?)\\end\{(?:IEEEkeywords|keywords)\}', t, re.S)
    if kw:
        md['keywords'] = [clean(v) for v in kw.group(1).split(',') if clean(v)]
    # (an IACR paper may have both: textabstract is the plain copy for the web page)
    abstract = re.search(r'\\begin\{(abstract)\}(.*?)\\end\{\1\}', t, re.S) or \
        re.search(r'\\begin\{(textabstract)\}(.*?)\\end\{\1\}', t, re.S)
    command = re.search(r'\\abstract\s*(?=\{)', t)
    plain = re.search(r'\\begin\{textabstract\}(.*?)\\end\{textabstract\}', t, re.S)
    if plain and abstract and abstract.group(1) == 'abstract':
        md['textabstract'] = plain.group(1).strip()
    if command:
        md['abstract'] = args_after(t, command.end(), 1)[0][0].strip()
    elif abstract:
        md['abstract'] = without(abstract.group(2), ['keywords']).strip()
    ack = re.search(r'\\begin\{(acks|acknowledgements?)\}(.*?)\\end\{\1\}', t, re.S) or \
          re.search(r'\\(?:section|bmhead)\*?\{Acknowledge?ments?[^}]*\}(.*?)(?=\\section|\\bmhead|\\begin\{appendices\}|\\bibliography|\\printbibliography|\\appendix|\\end\{document\})', t, re.S)
    if ack:
        md['acknowledgements'] = re.sub(r'\\(?:fi|else)\s*$', '', ack.group(ack.lastindex).strip()).strip()
    lic = re.search(r'\\(?:license|licence)\s*\{', t)
    if lic and not md['license']:
        md['license'] = group(t, lic.end() - 1)[0].strip()
    if not md['running_title']:
        short = re.search(r'\\(?:shorttitle|runningtitle|markboth)\s*\{', t)
        if short:
            md['running_title'] = clean(group(t, short.end() - 1)[0])
    return md


def missing(md, target):
    """The fields the target needs that the metadata lacks: [(where, field)]."""
    req = REQUIRED[target]
    out = [('paper', f) for f in req['paper'] if not md.get(f)]
    for i, a in enumerate(md['authors']):
        out += [(f'author {i + 1} ({a.get("name") or "?"})', f) for f in req['author'] if not a.get(f)]
        if req['affiliation'] and not a.get('affiliations'):
            out.append((f'author {i + 1} ({a.get("name") or "?"})', 'affiliation'))
    for i, af in enumerate(md['affiliations']):
        out += [(f'affiliation {i + 1} ({af.get("name") or "?"})', f) for f in req['affiliation'] if not af.get(f)]
    if not md['authors']:
        out.append(('paper', 'authors'))
    return out

# ---------------------------------------------------------------- writing

def place(af):
    """An affiliation on one line."""
    return ', '.join(x for x in (af.get('department'), af['name'], af.get('city'), af.get('country')) if x)


def sn_name(name):
    r"""A name as sn-jnl has it, \\fnm{Ada} \\sur{de Lovelace}; whole when it is not
    two plain words or more."""
    words = re.split(r'(?<!\\)\s+', name)        # (not at the space of "N.\\ Author")
    if len(words) < 2 or re.search(r'\{[^{}]*\s[^{}]*\}', name):
        return name
    k = len(words) - 1
    while k > 1 and words[k - 1][0].islower():
        k -= 1
    return f"\\fnm{{{' '.join(words[:k])}}} \\sur{{{' '.join(words[k:])}}}"


def plain_title(t):
    r"""A title as plain text, which the classes of the IACR want beside one with commands."""
    t = re.sub(r'\\(?:left|right|mathsf|mathrm|mathcal|mathbb|mathbf|textsf|textsc|textbf|textit|emph|texttt|bf|it|sf|sc|tt|rm|bfseries|itshape|sffamily|scshape|protect)(?![A-Za-z])', '', without(t, ['thanks', 'footnote']))
    return re.sub(r'\s+', ' ', re.sub(r'[\\${}^_#~]', ' ', re.sub(r'\\([A-Za-z]+)', r'\1', t))).strip()


KEYWORDS_LINE = '\\providecommand{\\keywords}[1]{\\par\\smallskip\\noindent\\textbf{Keywords:} #1\\par}'


def no_place(md, target, anonymous):
    """What the front matter of a class has no place for: [(what, text)]."""
    out = []
    short = md.get('named_running') if anonymous else target in ('ieee', 'usenix', 'article') and md.get('running_title')
    if short:
        out.append(('the running title' if not anonymous else 'the running title, which may name the authors', short))
    if not anonymous and target not in ('llncs', 'lipics') and md.get('running_authors'):
        out.append(('the short list of the authors', md['running_authors']))
    if target not in ('iacrcc', 'iacrj') and md.get('textabstract'):
        out.append(('the plain abstract of the web page', md['textabstract']))
    if not anonymous and target in ('ieee', 'usenix', 'article', 'springer', 'iacrtrans'):
        out += [('the ORCID of ' + a['name'], a['orcid']) for a in md['authors'] if a.get('orcid')]
    return out


def front_matter(md, target, anonymous):
    """(before \\begin{document}, after it) for the target class."""
    title = md['title'] or 'Untitled'
    authors, affs = md['authors'], md['affiliations']
    kws = md['keywords']
    abstract = md['abstract']
    pre, post = [], []
    title_note, notes = '', []
    for m in reversed(list(re.finditer(r'\\thanks\s*(?=\{)', title))):
        if target in ('iacrj', 'iacrcc', 'acmart', 'springer'):       # where \thanks in a title stops the build or loses its text
            note, end = group(title, m.end())
            notes.insert(0, note.strip())
            title = (title[:m.start()] + title[end:]).strip()
    title_note = ' '.join(notes)
    subtitle = md.get('subtitle') or ''
    if subtitle and target not in ('acmart', 'llncs', 'iacrcc', 'iacrj'):
        k = title.find('\\thanks')
        k = len(title) if k < 0 else k
        title = title[:k].rstrip() + (' ' if re.search(r'[:?!.]\s*$', title[:k]) else ': ') + subtitle + title[k:]
    if target == 'ieee':
        if '\\thanks' in title:      # not printed in conference mode without this
            pre.append('\\IEEEoverridecommandlockouts')
        post.append(f'\\title{{{title}}}')
        if anonymous:
            post.append('\\author{\\IEEEauthorblockN{Anonymous submission}}')
        else:
            blocks = []
            for a in authors:
                addr = ' \\\\ '.join(place(affs[i]) if not affs[i].get('city') else
                                     place(dict(affs[i], city='', country='')) + f" \\\\ {affs[i]['city']}, {affs[i].get('country') or ''}".rstrip(', ')
                                     for i in a['affiliations'] if i < len(affs))
                email = f" \\\\ {a['email']}" if a.get('email') else ''
                blocks.append(f"\\IEEEauthorblockN{{{a['name']}}}\n\\IEEEauthorblockA{{{addr}{email}}}")
            post.append('\\author{' + '\n\\and\n'.join(blocks) + '}')
        post.append('\\maketitle')
        post.append(f'\\begin{{abstract}}\n{abstract}\n\\end{{abstract}}')
        if kws:
            post.append('\\begin{IEEEkeywords}\n' + ', '.join(kws) + '\n\\end{IEEEkeywords}')
    elif target in ('llncs', 'iacrtrans'):
        if target == 'iacrtrans':
            # (without a short title the class reads the title as a name, and stops at a command in it)
            short = md.get('running_title') or (plain_title(title) if re.search(r'\\(?!thanks)[A-Za-z]|\$', without(title, ['thanks'])) else '')
            pre.append('\\title' + (f'[{short}]' if short else '') + f'{{{title}}}')
        else:
            post.append(f'\\title{{{title}}}')
            if subtitle:
                post.append(f'\\subtitle{{{subtitle}}}')
            if md.get('running_title'):
                post.append(f"\\titlerunning{{{md['running_title']}}}")
            if md.get('running_authors') and not anonymous:
                post.append(f"\\authorrunning{{{md['running_authors']}}}")
        if anonymous and target == 'llncs':
            names, insts = 'Anonymous Submission', 'Anonymous'
        else:
            names = ' \\and '.join(a['name'] + (f"\\inst{{{','.join(str(i + 1) for i in a['affiliations'])}}}" if a['affiliations'] else '')
                                   + (f"\\orcidID{{{a['orcid']}}}" if a.get('orcid') and target == 'llncs' else '') for a in authors)
            insts = ' \\and '.join(place(af) +
                                   ''.join(f" \\email{{{a['email']}}}" for a in authors if a.get('email') and a['affiliations'][:1] == [i])
                                   for i, af in enumerate(affs))
        (pre if target == 'iacrtrans' else post).append(f'\\author{{{names}}}\n\\institute{{{insts}}}')
        post.append('\\maketitle')
        if target == 'iacrtrans' and kws:
            post.append('\\keywords{' + ' \\and '.join(kws) + '}')
        kw = ('\n\\keywords{' + ' \\and '.join(kws) + '}') if kws and target == 'llncs' else ''
        post.append(f'\\begin{{abstract}}\n{abstract}{kw}\n\\end{{abstract}}')
    elif target in ('iacrcc', 'iacrj'):
        lic = md.get('license') or 'CC-by'
        if re.match(r'(?i)cc[- ]?by(?!-?(nc|nd|sa))', lic):
            lic = 'CC-by' if target == 'iacrcc' else 'CC-BY-4.0'     # the spelling each accepts
        if title_note:
            pre.append(f'\\genericfootnote{{{title_note}}}')
        pre.append(f"\\license{{{lic}}}")
        plain = plain_title(title) if re.search(r'\\[A-Za-z]|\$', title) else ''
        # (without a running title these classes measure the title, and stop at a command in it)
        rt = ', '.join(f'{k} = {{{v}}}' for k, v in (('running', md.get('running_title') or plain), ('subtitle', subtitle), ('plaintext', plain)) if v)
        rt = f'[{rt}]' if rt else ''
        pre.append(f'\\title{rt}{{{title}}}')
        for a in authors:
            opts = [f"inst = {{{','.join(str(i + 1) for i in a['affiliations'])}}}"] if a['affiliations'] else []
            opts += [f"email = {{{a['email']}}}"] if a.get('email') else []
            opts += [f"orcid = {{{a['orcid']}}}"] if a.get('orcid') else []
            pre.append(f"\\addauthor[{', '.join(opts)}]{{{a['name']}}}")
        for af in affs:
            opts = [f"{k} = {{{af[k]}}}" for k in ('department', 'city', 'country') if af.get(k)]
            opts += [f"ror = {{{af['ror']}}}"] if af.get('ror') else []
            pre.append(f"\\addaffiliation[{', '.join(opts)}]{{{af['name']}}}")
        post.append('\\maketitle')
        if kws:
            post.append('\\keywords{' + ', '.join(kws) + '}')
        post.append(f'\\begin{{abstract}}\n{abstract}\n\\end{{abstract}}')
        if md.get('textabstract'):          # only for the web page
            post.append(f"\\begin{{textabstract}}\n{md['textabstract']}\n\\end{{textabstract}}")
    elif target == 'springer':
        if title_note:      # the class prints the mark of a \thanks without its text
            pre.append('\\providecommand{\\footnoteA}[1]{\\begingroup\\renewcommand{\\thefootnote}{}\\footnotetext{#1}\\endgroup}   % for the note of the title')
            post.append(f'\\artnote{{{title_note}}}')
        post.append('\\title' + (f"[{md['running_title']}]" if md.get('running_title') else '') + f'{{{title}}}')
        if anonymous:
            post.append('\\author{Anonymous submission}')
        else:
            first = next((k for k, a in enumerate(authors) if a.get('email')), None)    # the corresponding author
            for k, a in enumerate(authors):
                insts = [i for i in a['affiliations'] if i < len(affs)]
                post.append('\\author' + ('*' if k == first else '') +
                            (f"[{','.join(str(i + 1) for i in insts)}]" if insts else '') + f"{{{sn_name(a['name'])}}}" +
                            (f"\\email{{{a['email']}}}" if a.get('email') else ''))
            for i, af in enumerate(affs):
                parts = ([f"\\orgdiv{{{af['department']}}}"] if af.get('department') else []) + [f"\\orgname{{{af['name']}}}"]
                where = [f'\\{k}{{{af[k]}}}' for k in ('city', 'country') if af.get(k)]
                parts += [f"\\orgaddress{{{', '.join(where)}}}"] if where else []
                post.append(f"\\affil[{i + 1}]{{{', '.join(parts)}}}")
        post.append(f'\\abstract{{{abstract}}}')
        if kws:
            line = ', '.join(kws)
            # (the class compares the first two letters: \relax keeps "AAD" apart from an empty list)
            post.append('\\keywords{' + ('\\relax ' if line[:1] == line[1:2] else '') + line + '}')
        post.append('\\maketitle')
    elif target == 'usenix':
        post.append(f'\\date{{}}\n\\title{{{title}}}')
        blocks = ['{\\rm Anonymous submission}'] if anonymous else [
            ' \\\\\n'.join([f"{{\\rm {a['name']}}}"] + [place(affs[i]) for i in a['affiliations'] if i < len(affs)] +
                          ([a['email']] if a.get('email') else [])) for a in authors]
        post.append('\\author{' + '\n\\and\n'.join(blocks) + '}')
        post.append('\\maketitle')
        post.append(f'\\begin{{abstract}}\n{abstract}\n\\end{{abstract}}')
        if kws:
            pre.append(KEYWORDS_LINE)
            post.append('\\keywords{' + ', '.join(kws) + '}')
    elif target == 'acmart':
        post.append('\\title' + (f"[{md['running_title']}]" if md.get('running_title') else '') + f'{{{title}}}')
        if subtitle:
            post.append(f'\\subtitle{{{subtitle}}}')
        if title_note:
            post.append(f'\\titlenote{{{title_note}}}')
        for a in authors:
            post.append(f"\\author{{{a['name']}}}")
            for i in a['affiliations']:
                af = affs[i]
                post.append(f"\\affiliation{{" + (f"\\department{{{af['department']}}}" if af.get('department') else '') +
                            f"\\institution{{{af['name']}}}\\city{{{af.get('city') or ''}}}\\country{{{af.get('country') or ''}}}}}")
            if a.get('email'):
                post.append(f"\\email{{{a['email']}}}")
            if a.get('orcid'):
                post.append(f"\\orcid{{{a['orcid']}}}")
        post.append(f'\\begin{{abstract}}\n{abstract}\n\\end{{abstract}}')
        if kws:
            post.append('\\keywords{' + ', '.join(kws) + '}')
        post += md.get('ccsdesc') or []
        post.append('\\maketitle')
    elif target == 'lipics':
        pre.append(f'\\title{{{title}}}')
        if md.get('running_title'):
            pre.append(f"\\titlerunning{{{md['running_title']}}}")
        for a in authors:
            aff = '; '.join(place(affs[i]) for i in a['affiliations'])
            orcid = f"https://orcid.org/{a['orcid']}" if a.get('orcid') else ''
            pre.append(f"\\author{{{a['name']}}}{{{aff}}}{{{a.get('email', '')}}}{{{orcid}}}{{}}")
        pre.append('\\authorrunning{' + ((not anonymous and md.get('running_authors')) or ', '.join(a['name'] for a in authors)) + '}')
        pre.append('\\Copyright{' + ', '.join(a['name'] for a in authors) + '}')
        pre += md.get('ccsdesc') or []          # (without one the class prints a reminder)
        pre.append('\\keywords{' + ', '.join(kws) + '}')
        post.append('\\maketitle')
        post.append(f'\\begin{{abstract}}\n{abstract}\n\\end{{abstract}}')
    else:   # article
        if md.get('date') and not anonymous:
            post.append(md['date'])
        post.append(f'\\title{{{title}}}')
        post.append('\\author{' + ('Anonymous' if anonymous else ' \\and '.join(
            a['name'] + ''.join(f" \\\\ {place(affs[i])}" for i in a['affiliations'] if i < len(affs)) + (f" \\\\ {a['email']}" if a.get('email') else '') for a in authors)) + '}')
        post.append('\\maketitle')
        post.append(f'\\begin{{abstract}}\n{abstract}\n\\end{{abstract}}')
        if kws:
            pre.append(KEYWORDS_LINE)
            post.append('\\keywords{' + ', '.join(kws) + '}')
    return '\n'.join(pre), '\n'.join(post)


FRONT_CMDS = ['title', 'titlerunning', 'author', 'authorrunning', 'institute', 'addauthor', 'addaffiliation',
              'affiliation', 'email', 'orcidID', 'license', 'keywords', 'Copyright', 'ccsdesc', 'date',
              'journalname', 'thanks', 'EventEditors', 'EventNoEds', 'EventLongTitle', 'EventShortTitle',
              'EventAcronym', 'EventYear', 'EventDate', 'EventLocation', 'EventLogo', 'SeriesVolume',
              'ArticleNo', 'smartqed', 'subtitle', 'affil', 'equalcont', 'pacs', 'articletype', 'presentaddress',
              'addkeywords', 'addfunding', 'genericfootnote', 'titlenote', 'artnote', 'documentdate',
              'authornote', 'authornotemark', 'subtitlenote', 'orcid', 'additionalaffiliation', 'authorsaddresses', 'shortauthors', 'shorttitle',
              'setcopyright', 'copyrightyear', 'acmYear', 'acmDOI', 'acmISBN', 'acmPrice', 'acmConference', 'acmBooktitle', 'acmJournal',
              'acmVolume', 'acmNumber', 'acmArticle', 'acmMonth', 'acmSubmissionID', 'received',
              'category', 'relatedversion', 'relatedversiondetails', 'supplement', 'supplementdetails', 'funding']


ARGUMENTS = {'maketitle': 0, 'smartqed': 0, 'EventLogo': 1, 'acmConference': 3, 'authornotemark': 0}
FIVE = re.compile(r'(?:\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}){5}')


def find_cmds(text, names):
    r"""The commands \name[opt]{...} of a text: [(start, end, name, arguments)],
    where it is LaTeX that runs: not in a comment, in code or where the command
    is defined.  The \author of LIPIcs takes five arguments."""
    # a comment takes the end of its line with it, so an argument may follow
    seen = _hidden(text)
    seen = re.sub(r'%[^\n]*\n(?![ \t]*\n)', lambda m: ' ' * len(m.group(0)) if seen[m.start()] == ' ' else seen[m.start():m.end()], text) if '%' in text else seen
    seen = ''.join(b if a == '\n' and b == ' ' else a for a, b in zip(_hidden(text), seen)) if '%' in text else seen
    out, at = [], 0
    for m in re.compile(r'\\(' + '|'.join(names) + r')(?![A-Za-z@])\*?').finditer(seen):
        if m.start() < at or re.search(r'(?:command\*?\s*\{?|\\def|\\let|\\csname)\s*$', seen[max(0, m.start() - 40):m.start()]):
            continue
        k, left, args = m.end(), ARGUMENTS.get(m.group(1), 1), []
        if m.group(1) == 'author' and FIVE.match(seen, k):
            left = 5
        while True:
            j = re.compile(r'[ \t]*(?:\n[ \t]*)?').match(seen, k).end()
            c = seen[j:j + 1]
            try:
                if c == '[' and (left or k == m.end() and '\n' not in seen[k:j]):
                    k = option_end(seen, j)
                elif c == '{' and left:
                    k, left = group(seen, j)[1], left - 1
                else:
                    break
            except (IndexError, ValueError):
                break
            args.append(text[j:k])
        if left and not args:
            continue                    # \email without an argument is not the command of a class
        out.append((m.start(), k, m.group(1), args))
        at = k
    return out


def option_end(t, i):
    """Just after the ] of the [ at i, whatever is in braces between."""
    k = i + 1
    while t[k] != ']':
        k = group(t, k)[1] if t[k] == '{' else k + (2 if t[k] == '\\' else 1)
    return k + 1


def remove_cmds(text, names):
    r"""The text without these commands (find_cmds).  One alone on its lines goes
    with the end of its line, so that no paragraph ends there."""
    out, at = [], 0
    for a, b, _, _ in find_cmds(text, names):
        end = re.compile(r'[ \t]*\n').match(text, b)
        if end and not text[text.rfind('\n', 0, a) + 1:a].strip():
            b = end.end()
        out.append(text[at:a])
        at = b
    return ''.join(out) + text[at:]


def remove_env(text, env):
    """The text without its first environment of this name that LaTeX reads."""
    m = re.search(r'\\begin\s*\{' + env + r'\}.*?\\end\s*\{' + env + r'\}[ \t]*\n?', _hidden(text), re.S)
    return text[:m.start()] + text[m.end():] if m else text


HIDDEN = re.compile(r'\\begin\s*\{(lstlisting|verbatim\*?|Verbatim\*?|minted|comment|filecontents\*?)\}.*?\\end\s*\{\1\}'
                    r'|\\(?:verb\*?|lstinline)(?P<d>[^\sA-Za-z{*])[^\n]*?(?P=d)|\\%|(?P<c>%[^\n]*)', re.S)
ACK_TITLE = r'(?:\\(?:small|bf|normalfont|bfseries|itshape)\s*)*(?:acknowledge?ments?|funding|\\ackname|\\acknowledgmentsname)(?:\s*(?:and|&|\\&|,|/)\s*[A-Za-z ]+)?[\s.:]*'
ACK = re.compile(r'\\begin\s*\{(?P<env>acks|credits|acknowledge?ments?)\}'
                 r'|\\(?P<head>chapter|section|bmhead|subsection|subsubsection|paragraph|subparagraph)\s*\*?\s*(?:\[[^\]]*\]\s*)?\{\s*' + ACK_TITLE + r'\}'
                 r'|(?P<bold>(?:\\noindent\s*|\\(?:med|small|big)skip\s*)*(?:\\text(?:bf|it|sc|sf)\s*\{\s*' + ACK_TITLE + r'\}|\{\s*\\(?:bf|bfseries|it|itshape|em)\s+' + ACK_TITLE + r'\}))'
                 r'|\\(?P<cmd>acks?|acknowledge?ments?|thanks)(?![A-Za-z])', re.I)
ACK_LEVEL = {'chapter': 0, 'section': 1, 'bmhead': 1, 'subsection': 2, 'subsubsection': 3, 'paragraph': 4, 'subparagraph': 5}
ACK_STOP = re.compile(r'\\(?P<head>chapter|section|bmhead|subsection|subsubsection|paragraph|subparagraph)(?![A-Za-z])'
                      r'|\\(?P<end>bibliography|bibliographystyle|printbibliography|appendix|appendices|clearpage|newpage|fi|else|endinput)(?![A-Za-z])'
                      r'|\\(?P<be>begin|end)\s*\{(?P<env>[^{}]*)\}|\\(?:input|include|subfile)\s*\{(?P<file>[^{}]*)\}|\\.|(?P<b>[{}])|\\?\n[ \t]*(?P<blank>\n)', re.S)
AUTHOR_CMDS = ['author', 'authorrunning', 'institute', 'addauthor', 'addaffiliation', 'affiliation', 'affil', 'email', 'orcidID', 'addfunding', 'thanks', 'presentaddress']


def _hidden(text):
    """The text with its comments and its code as spaces: every offset stays."""
    return HIDDEN.sub(lambda m: m.group(0) if m.group(0) == '\\%' else re.sub(r'[^\n]', ' ', m.group(0)), text)


def acknowledgements(text, resolve=None):
    r"""[(start, end, what)] of the acknowledgements and every \thanks.  They
    are an environment, or go from their heading to the next one of its level.
    A file they \input goes with them, unless it starts a section itself."""
    seen, cuts, at = _hidden(text), [], 0
    while True:
        m = ACK.search(seen, at)
        if not m:
            break
        a, at = m.start(), m.end()
        what = 'the acknowledgements'
        if m.group('env'):
            e = re.compile(r'\\end\s*\{' + re.escape(m.group('env')) + r'\}').search(seen, at)
            if not e:
                continue
            b = e.end()
        elif m.group('cmd') and re.match(r'\s*\{', seen[at:]):
            if seen[max(0, a - 40):a].rstrip().endswith(('newcommand{', 'newcommand', 'providecommand{', 'providecommand', '\\def')) or seen[at:at + 1] == '}':
                continue
            try:
                b = group(seen, seen.index('{', at))[1]
            except IndexError:
                continue
            what = '\\thanks' if m.group('cmd').lower() == 'thanks' else what
        elif m.group('cmd') and (m.group('cmd').lower() == 'thanks' or re.match(r'\s*[}\]]', seen[at:]) or re.search(r'(?:command\*?\s*\{?|def|let)\s*$', seen[:a])):
            continue
        else:
            if m.group('bold') and re.search(r'\S[^\n]*$', seen[:a][seen[:a].rfind('\n') + 1:] or ''):
                continue                    # bold words within a sentence
            level = ACK_LEVEL.get((m.group('head') or '').lower(), 1)
            b, envs, braces = len(text), 0, 0
            for s in ACK_STOP.finditer(seen, at):
                if s.group('head') and not envs and (m.group('bold') or ACK_LEVEL[s.group('head')] <= level) or s.group('end') and not envs \
                        or s.group('blank') and m.group('bold') and not envs and seen[at:s.start()].strip(' \n.:~\\'):
                    b = s.start()
                    break
                if s.group('be') == 'begin':
                    if s.group('env') in ('appendices', 'appendix', 'thebibliography') and not envs:
                        b = s.start()
                        break
                    envs += 1
                elif s.group('be') == 'end':
                    envs -= 1
                elif s.group('b'):
                    braces += 1 if s.group('b') == '{' else -1
                elif s.group('file') is not None and not envs:
                    inner = _hidden((resolve and resolve(s.group('file'))) or '\\section')
                    if re.search(r'\\(?:chapter|(?:sub)*section|bmhead|appendix|bibliography|printbibliography|begin\s*\{(?:thebibliography|appendices))(?![A-Za-z])', inner):
                        b = s.start()
                        break
                if envs < 0 or braces < 0:              # the end of what they stand in
                    b = s.start()
                    break
        cuts.append((a, b, what))
        at = b
    return cuts


def cut_acknowledgements(text, resolve=None, authors=False, texts=None):
    r"""(the text without its acknowledgements and \thanks, and without its
    author commands if authors; [what was taken out, with its lines]).  Their
    exact text is added to the list texts."""
    cuts = acknowledgements(text, resolve)
    # one alone on its lines goes with the end of its line: no paragraph ends there that did not
    for k, (a, b, what) in enumerate(cuts):
        end = re.compile(r'[ \t]*\n(?![ \t]*\n)').match(text, b)
        if end and text[a:b].strip() and text[b - 1] != '\n' and not text[text.rfind('\n', 0, a) + 1:a].strip():
            cuts[k] = (a, end.end(), what)
    line = lambda i: text.count('\n', 0, i) + 1
    said, out, at = [], [], 0
    for a, b, what in cuts:
        last = line(max(a, len(text[:b].rstrip()) - 1))
        said.append(f'{what} (line {line(a)})' if last == line(a) else f'{what} (lines {line(a)} to {last})')
        if texts is not None:
            texts.append(text[a:b])
        out.append(text[at:a])
        at = b
    text = ''.join(out) + text[at:]
    if authors:
        live = _hidden(text)
        if re.search(r'\\(?:' + '|'.join(AUTHOR_CMDS) + r')\s*(?:\[[^\]]*\]\s*)?\{', live) and '\\newcommand' not in live:
            fewer = remove_cmds(text, AUTHOR_CMDS)
            if fewer != text:
                text = fewer
                said.append('the commands that name the authors')
    return text, said


CLASS_LOADS_HYPERREF = {'lipics', 'iacrj', 'iacrcc', 'iacrtrans', 'acmart', 'usenix', 'springer'}
CITE_SHIMS = '\n'.join(rf'\ProvideDocumentCommand{{\{c}}}{{s o o m}}{{\IfNoValueTF{{#2}}{{\cite{{#4}}}}'
                       rf'{{\IfNoValueTF{{#3}}{{\cite[#2]{{#4}}}}{{#2 \cite[#3]{{#4}}}}}}}}'
                       for c in ('citep', 'citet', 'citealt', 'citealp', 'Citet', 'Citep')) + \
    '\n\\ProvideDocumentCommand{\\citeauthor}{s m}{\\cite{#2}}\\ProvideDocumentCommand{\\citeyear}{m}{\\cite{#1}}' + \
    '\\ProvideDocumentCommand{\\citeyearpar}{m}{\\cite{#1}}'
# packages a body may rely on because its old class loaded them
PACKAGE_NEEDS = [
    ('amsmath', r'\\begin\{(align|gather|multline|alignat|flalign)\*?\}|\\eqref\b|\\text\{|\\tfrac|\\dfrac|\\binom'),
    ('amssymb', r'\\mathbb\{|\\leqslant|\\geqslant|\\nleq|\\varnothing|\\blacksquare'),
    ('booktabs', r'\\(toprule|midrule|bottomrule|cmidrule)\b'),
    ('multirow', r'\\multirow\b'),
    ('graphicx', r'\\includegraphics\b|\\(rotatebox|scalebox|resizebox)\b'),
    ('caption', r'\\captionof(?![A-Za-z])'),
    ('float', r'\\begin\{(?:figure|table|algorithm)\*?\}\s*\[[^\]]*H'),
    ('xcolor', r'\\(textcolor|colorbox|color)\{'),
    ('url', r'\\url\{'),
    ('hyperref', r'\\(?:autoref|href|hyperref|nameref|texorpdfstring|phantomsection|hypersetup)(?![A-Za-z])'),
    ('etoolbox', r'\\(AtEndPreamble|AtBeginEnvironment|AtEndEnvironment|apptocmd|pretocmd|patchcmd|newtoggle|ifdefempty)\b'),
]
# sn-jnl wraps the table of LaTeX, whose end the float package sets for [H]
SN_TABLE_HERE = r"""\makeatletter
\def\pe@here#1[H]{\expandafter\let\expandafter\pe@end\csname end#1\endcsname\expandafter\let\csname end#1org\endcsname\float@endH
  \pe@float@HH{#1}[H]\expandafter\let\csname end#1\endcsname\pe@end}
\AddToHook{package/float/after}{\let\pe@float@HH\@float@HH\let\@float@HH\pe@here}
\makeatother    % paper-editor: \begin{table}[H]"""

THEOREM_GUARD = r"""% paper-editor: \newtheorem skips environments the class already defines
\makeatletter
\let\pe@newtheorem\newtheorem
\def\newtheorem{\@ifstar{\pe@nt{*}}{\pe@nt{}}}
\def\pe@nt#1#2{\@ifundefined{#2}{\pe@newtheorem#1{#2}}{\pe@skip}}
\def\pe@skip{\@ifnextchar[{\pe@skipa}{\pe@skipb}}
\def\pe@skipa[#1]#2{}
\def\pe@skipb#1{\@ifnextchar[{\pe@skipc}{}}
\def\pe@skipc[#1]{}
\makeatother"""



def llncs_starred(preamble):
    r"""llncs has no \\newtheorem*, only \\spnewtheorem* with the two fonts (upright
    after \\theoremstyle{definition} or {remark}); what the class has already stays.
    Before the first the command is made again as in the class: thmtools changes it."""
    style = ['plain']

    def one(m):
        if m.group(1):
            style[0] = m.group(1)
            return m.group(0)
        if not m.group(2):
            return m.group(0)       # (in a comment)
        font = r'\itshape' if style[0] == 'plain' else r'\normalfont'
        again = '' if len(style) > 1 else r'\makeatletter\def\spnewtheorem{\@ifstar{\@sthm}{\@Sthm}}\makeatother' + '\n'
        style.append('')
        return again + (r'\expandafter\ifx\csname ' + m.group(2) + r'\endcsname\relax\spnewtheorem*{' + m.group(2) + '}{' + m.group(3) + r'}{\bfseries}{' + font + r'}\fi')
    return re.sub(r'(?<!\\)%.*|\\theoremstyle\s*\{(\w+)\}|\\newtheorem\*\s*\{([^{}]*)\}\s*\{([^{}]*)\}', one, preamble)


def drop_class_theorems(preamble, names):
    r"""Remove theorem/counter declarations already provided by the target class.

    In particular, aliascnt's \newaliascnt defines \c@lemma *before* a
    subsequent guarded \newtheorem can skip it.  Both commands must go.
    Only declarations of class-owned environments are removed: user-defined
    theorem environments remain intact.
    """
    if not names:
        return preamble
    pattern = '|'.join(re.escape(n) for n in sorted(names, key=len, reverse=True))
    # \newaliascnt{lemma}{theorem} and \aliascntresetthe{lemma}
    preamble = re.sub(r'(?m)^([^%\n]*)\\newaliascnt\s*\{(?:' + pattern + r')\}\s*\{[^{}]*\}[ \t\r]*(?:\n|$)',
                      r'\1', preamble)
    preamble = re.sub(r'(?m)^([^%\n]*)\\aliascntresetthe\s*\{(?:' + pattern + r')\}[ \t\r]*(?:\n|$)',
                      r'\1', preamble)
    # \newtheorem{lemma}[theorem]{Lemma}, \newtheorem*{...}{...},
    # \spnewtheorem{...}{...}{\bfseries}{\itshape}, and section counters.
    decl = re.compile(r'\\(?:sp)?newtheorem\*?\s*\{(?:' + pattern + r')\}')
    out, pos, seen = [], 0, _hidden(preamble)
    for m in decl.finditer(seen):
        if m.start() < pos:
            continue
        k = m.end()
        for _ in range(5):
            while k < len(preamble) and seen[k] in ' \t\r\n':
                k += 1
            if k < len(preamble) and seen[k] == '[':
                end = seen.find(']', k + 1)
                if end < 0:
                    break
                k = end + 1
            elif k < len(preamble) and seen[k] == '{':
                try:
                    _, k = group(seen, k)
                except (IndexError, AssertionError):
                    break
            else:
                break
        # Only remove when followed by the next command, comment or newline.
        # Preserve unrelated inline text.
        out.append(preamble[pos:m.start()])
        pos = k
    out.append(preamble[pos:])
    return ''.join(out)


def inline_inputs(text, resolve, depth=0):
    r"""Replace \input{x} by the contents of x, recursively (preamble only)."""
    if depth > 6 or resolve is None:
        return text

    def sub(m):
        if text.rfind('%', text.rfind('\n', 0, m.start()) + 1, m.start()) >= 0:
            return m.group(0)
        content = resolve(m.group(1))
        if content is None:
            return m.group(0)
        # within a line there is no place for a comment: it would hide the rest of the line, a closing brace too
        after = text[m.end():].split('\n', 1)[0].strip()
        if text[text.rfind('\n', 0, m.start()) + 1:m.start()].strip() or after and after[0] != '%':
            inner = inline_inputs(content, resolve, depth + 1).rstrip()
            word = re.search(r'\\[A-Za-z@]+$', text[:m.start()]) and re.match(r'[A-Za-z@]', inner)      # \today\input{x} is not \todayMay
            return (' ' if word else '') + inner + ('\n' if after and after[0] != '%' else '')
        return f'% --- {m.group(1)} (inlined) ---\n' + inline_inputs(content, resolve, depth + 1).rstrip('\n') + \
            f'\n% --- end of {m.group(1)} ---'
    return re.sub(r'\\input\s*\{([^}]*)\}', sub, text)


USENIX_FONTS = ('lmodern', 'libertine', 'libertinus', 'newtxtext', 'newpxtext', 'mathpazo', 'palatino', 'charter', 'txfonts', 'pxfonts',
                'fourier', 'kpfonts', 'cochineal', 'ebgaramond')
ACMART_FONTS = ('inconsolata', 'zi4', 'libertine', 'libertinus', 'libertinust1math', 'newtxtext', 'newtxmath',
                'biolinum', 'mathptmx', 'times', 'txfonts', 'pxfonts', 'lmodern', 'charter', 'mathpazo', 'palatino')


def relocate_bibliography(text, rel):
    r"""\bibliography and \addbibresource entries relative to a folder rel
    (for a file written into converted/<venue>/: '../..').  BibTeX looks a
    name with a folder (cryptobib/crypto) up only from where it runs, never
    along BIBINPUTS."""
    if not rel or rel == '.':
        return text
    def fix(name):
        name = name.strip()
        # (IEEEabrv comes with LaTeX; one of the paper's own is found by its name too)
        if not name or os.path.isabs(name) or name.startswith(('~', 'http')) or name in ('IEEEabrv', 'IEEEfull'):
            return name
        return rel.rstrip('/') + '/' + name
    text = re.sub(r'(?m)^([^%\n]*\\bibliography\{)([^}]*)\}',
                  lambda m: m.group(1) + ','.join(fix(n) for n in m.group(2).split(',')) + '}', text)
    return re.sub(r'(?m)^([^%\n]*\\addbibresource(?:\[[^\]]*\])?\{)([^}]*)\}', lambda m: m.group(1) + fix(m.group(2)) + '}', text)


def drop_package(preamble, name):
    r"""Remove a package from \usepackage lines, also from lists; a line in a comment stays as it is."""
    seen = _hidden(preamble)

    def sub(m):
        if seen[m.start()] != '\\':
            return m.group(0)
        pkgs = [p.strip() for p in m.group(3).split(',')]
        keep = [p for p in pkgs if p != name]
        if len(keep) == len(pkgs):
            return m.group(0)
        return '' if not keep else f'\\{m.group(1)}{m.group(2) or ""}{{{",".join(keep)}}}{m.group(4)}'
    return re.sub(r'\\(usepackage|RequirePackage)(\[[^\]]*\])?\{([^}]*)\}([ \t]*\n?)', sub, preamble)


# iacrcc and iacrtrans give the first page a higher head and take it back with
# \afterpage, which stops the build ("You can't use \prevdepth in horizontal
# mode") when that page happens to be full just as a paragraph starts.  Only
# this use of \afterpage, the one in \maketitle, waits for the page itself.
TITLE_PAGE = r"""% paper-editor: the class changes its head after page 1, also where a paragraph starts there
\makeatletter
\let\pe@afterpage\afterpage
\def\afterpage{\ifx\maketitle\relax\global\let\afterpage\pe@afterpage\expandafter\pe@titlepage\else\expandafter\pe@afterpage\fi}
\long\def\pe@titlepage#1{\xdef\pe@baseline{\the\baselineskip}\AddToHookNext{shipout/after}{{\baselineskip=\pe@baseline\relax#1}}}
\makeatother"""
# commands of one class that set only its layout: elsewhere they do nothing
CLASS_LAYOUT = {'settopmatter': 1, 'citestyle': 1, 'setfirstpage': 1, 'setlastpage': 1, 'setvolume': 1, 'setnumber': 1, 'setDOI': 1,
                'setISSN': 1, 'startPage': 1, 'Description': 1, 'footnotetextcopyrightpermission': 1,
                'hideLIPIcs': 0, 'nolinenumbers': 0}
# set up biblatex, which a converted paper does not load
BIBLATEX_SETUP = ['DeclareFieldFormat', 'DeclareNameAlias', 'ExecuteBibliographyOptions', 'AtEveryBibitem', 'AtBeginBibliography', 'AtEveryCitekey',
                  'renewbibmacro', 'newbibmacro', 'DeclareSourcemap', 'DeclareLabelalphaTemplate', 'DeclareDelimFormat', 'DefineBibliographyStrings',
                  'DeclareBibliographyCategory', 'DeclareNameFormat', 'DeclareListFormat', 'defbibheading', 'defbibnote', 'DeclareCiteCommand', 'setcounter{bib']


def drop_setup(preamble, names):
    r"""The preamble without these commands and all their arguments."""
    seen, out, at = _hidden(preamble), [], 0
    for m in re.compile(r'\\(?:' + '|'.join(re.escape(n) for n in names) + r')(?![A-Za-z])\*?').finditer(seen):
        if m.start() >= at:
            out.append(preamble[at:m.start()])
            at = command_end(preamble, m.end())
    return ''.join(out) + preamble[at:]


def local_styles(preamble, resolve, seen=None):
    """The text of the style files of the paper's own that a preamble loads, and that those load."""
    seen, out = set() if seen is None else seen, ''
    for m in re.finditer(r'\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}', strip_comments(preamble)):
        for p in (x.strip() for x in m.group(1).split(',')):
            if p and p not in seen and resolve:
                seen.add(p)
                text = resolve(p + '.sty') or ''
                out += text + '\n' + (local_styles(text, resolve, seen) if text else '')
    return out


def own_names(preamble):
    r"""The commands that a preamble defines as new, which stops when the class has them already."""
    t = active_tex(strip_comments(preamble))
    out = re.findall(r'\\(?:newcommand|NewDocumentCommand|DeclareMathOperator|DeclareMathAccent|DeclarePairedDelimiter|newlength|newcount|newdimen|newsavebox|newcommandx)\*?\s*\{?\s*\\([A-Za-z@]+)', t)
    return [n for n in dict.fromkeys(out) if n not in ('csname', 'expandafter')]      # (\expandafter\newcommand\csname x\endcsname)


def command_end(t, k):
    """Where the arguments ([..] and {..}, on this line or the next) after k end."""
    while True:
        j = k
        while j < len(t) and t[j] in ' \t\n':
            j += 1
        if t[j:j + 1] == '[' and t.find(']', j) >= 0:
            k = t.index(']', j) + 1
        elif t[j:j + 1] == '{':
            try:
                _, k = group(t, j)
            except IndexError:
                return k
        else:
            return k


CREF_SETUP = (r'\\(?:[cC]refname|[cC]ref(?:range|multi|rangemulti)?format|crefalias|creflabelformat|crefrangelabelformat|'
              r'crefdefaultlabelformat)(?![A-Za-z])|\\(?:re)?newcommand\*?\s*\{?\s*\\cref[a-z]*conjunction\s*\}?')


def defer(preamble, late_cref, provided):
    r"""Move to the end of the preamble, in their order, the declarations that
    need what the class does only there: cleveref and its set-up when the class
    loads hyperref there (late_cref), the theorems that count with one of the
    class (provided), and every theorem after a late cleveref, which names only
    those declared after it."""
    pat = r'\\usepackage\s*(?:\[[^\]]*\])?\s*\{\s*cleveref\s*\}|' + CREF_SETUP + '|' if late_cref else ''
    out, pos, style, shared = [], 0, '', set(provided)
    for m in re.finditer(pat + r'\\theoremstyle\s*\{([^}]*)\}|\\newtheorem\s*\{([^}]*)\}(?:\s*\[([^\]]*)\])?|\\aliascntresetthe\s*\{([^}]*)\}', preamble):
        if m.start() < pos or preamble.rfind('%', preamble.rfind('\n', 0, m.start()) + 1, m.start()) >= 0:
            continue
        if m.group(1) is not None:
            style = m.group(0)
            continue
        # (the counter of a moved theorem is itself until this has run)
        if m.group(4) is not None and m.group(4).strip() not in shared - set(provided):
            continue
        if m.group(2) is not None:
            if not late_cref and (m.group(3) or '').strip() not in shared:
                continue
            shared.add(m.group(2).strip())
        end = m.end() if m.group(0).endswith('cleveref}') else command_end(preamble, m.end())
        # inside another definition (\AtBeginDocument{...}): it is not ours to move
        before = re.sub(r'\\.', '', strip_comments(preamble[:m.start()]))
        if before.count('{') != before.count('}'):
            continue
        out += [preamble[pos:m.start()], '\\AtEndPreamble{', style if m.group(2) is not None else '', preamble[m.start():end], '}']
        pos = end
    return ''.join(out) + preamble[pos:]


AUTHOR_LIKE = {'author', 'institute', 'addauthor', 'addaffiliation', 'affiliation', 'affil', 'email', 'orcid', 'orcidID', 'thanks', 'presentaddress',
               'equalcont', 'titlenote', 'artnote', 'genericfootnote', 'addfunding', 'authornote', 'subtitlenote', 'additionalaffiliation', 'authorsaddresses', 'funding'}
PLACE_PARTS = r'\\(?:position|department|institution|streetaddress|street|city|state|postcode|country|orgdiv|orgname|orgaddress)\s*(?=\{)'


def carry(md, target, anonymous, whole, left):
    r"""What the front matter of the paper says and the new one would not: a
    note of an author, a second address, a long \date.  (the metadata with it in
    notes of the title, warnings that name each).  What is no text for the
    reader, or stands in a branch of an \if beside the version converted, is
    named and added to left['front']."""
    warnings, notes = [], []
    md = dict(md)
    cmds = find_cmds(whole, [c for c in FRONT_CMDS if c not in ('smartqed', 'keywords', 'addkeywords')])
    active = [strip_comments(whole[a:b]) for a, b, c, _ in cmds if c == 'ccsdesc']
    if active:
        md['ccsdesc'] = active
    dates = [x for x in cmds if x[2] == 'date' and plain_words(strip_comments(' '.join(x[3])))]
    if dates and target == 'article' and not anonymous:
        md['date'] = strip_comments(whole[dates[-1][0]:dates[-1][1]])
    pre, post = front_matter(md, target, anonymous)
    written = find_cmds(pre + '\n' + post, FRONT_CMDS)
    unplaced = set(plain_words(' '.join(w for _, w in no_place(md, target, anonymous))))
    have = set(plain_words(' '.join(' '.join(x[3]) for x in written))) | unplaced
    # what an author says must stand with the authors or in a note: the same word in the title does not count
    notes_in = lambda t: ' '.join(group(t, m.end())[0] for m in re.finditer(r'\\(?:thanks|footnote|titlenote)\s*(?=\{)', t) if _closed(t, m.end()))
    people = unplaced | set(plain_words(' '.join(notes_in(' '.join(x[3])) if x[2] in ('title', 'subtitle') else ' '.join(x[3])
                                                 for x in written if x[2] not in ('keywords', 'addkeywords'))))
    small = {w.lower() for w in have}
    lacks = lambda t, among=have: [w for w in plain_words(t) if w not in among]

    def branch(i):              # within an \if ... \fi, or the braces of \ifbool
        before = re.sub(r'\\.', lambda m: m.group(0) if m.group(0)[1].isalpha() else '', strip_comments(whole[:i]))
        ifs = len(re.findall(r'\\if(?!bool|thenelse|toggle|def(?:empty|string|void|macro|counter|length)|str|blank|num(?:comp|equal|greater|less|odd)|cs(?:def|undef|empty|string|void|macro)|undef)[A-Za-z@]*', re.sub(r'\\newif\s*\{?\s*\\if[A-Za-z@]+', '', before)))
        return ifs > len(re.findall(r'\\fi(?![A-Za-z@])', before)) or before.count('{') > before.count('}')

    def say(what, text):
        text = re.sub(r'\s+', ' ', text).strip()
        left['front'].append(text)
        warnings.append(f'Not carried over, {what}: “{text}”. It is only in the original.')

    def note(text, who=''):
        text = re.sub(r'\\href\s*\{([^{}]*)\}\s*\{([^{}]*)\}', lambda m: m.group(2) if m.group(1).startswith('mailto:') else f'{m.group(2)} (\\url{{{m.group(1)}}})', text)
        text = re.sub(r'\\(?:inst|IEEEauthorrefmark|label|orcidlink|textsuperscript)\s*\{[^{}]*\}|\\(?:protect|footnotemark)(?![A-Za-z])(?:\[\d*\])?', '', text)
        text = re.sub(PLACE_PARTS + r'\{([^{}]*)\}|\\(?:fnm|sur|spfx|pfx|sfx|tanm|dgr)\s*\{([^{}]*)\}', lambda m: m.group(1) or m.group(2) or '', text)
        text = re.sub(r'\\(?:email|mail)\s*(?=\{)', r'\\texttt', re.sub(r'\s+', ' ', text)).strip(' ,;')
        if text.count('{') != text.count('}') or '\\IEEEauthorblock' in text:
            text = clean(re.sub(r'\\IEEEauthorblock[NA]', ' ', text))
        who = re.sub(r'\\(?:fnm|sur|spfx|pfx|sfx|tanm|dgr)\s*\{([^{}]*)\}', r'\1', who)
        text = f'{who}: {text}' if who and set(plain_words(who)) - set(plain_words(text)) else text
        have.update(plain_words(text))
        people.update(plain_words(text))
        notes.append(text)

    changed = md.get('changed') or ()
    who = ''
    for a, _, name, args in cmds:
        args = [strip_comments(x) for x in args]
        text = ' '.join(x[1:-1] for x in args)
        braces = [x[1:-1] for x in args if x[0] == '{']
        if name == 'author' and braces:
            who = name_of(re.split(r'\\\\|\\and\b', braces[0])[0]) if len(braces) == 5 or not re.search(r'\\and\b', braces[0]) else ''
        if name in ('title', 'subtitle'):
            if name not in changed and 'title' not in changed and lacks(text) and branch(a):
                say('the title of another version of the paper', text)
            elif name == 'title' and 'title' not in changed and not anonymous:
                for m in re.finditer(r'\\(?:thanks|footnote)\s*(?=\{)', text):
                    if lacks(group(text, m.end())[0]):
                        note(group(text, m.end())[0])
            continue
        among = people if name in AUTHOR_LIKE else have
        if not lacks(text, among) or name == 'ccsdesc' and target in ('acmart', 'lipics'):
            continue
        if name in ('titlerunning', 'authorrunning', 'shorttitle', 'shortauthors'):
            if not anonymous:
                say('a short form for the head of the pages', text)
        elif name not in AUTHOR_LIKE:
            if all(w.lower() in small for w in plain_words(text)):
                continue
            long = name == 'date' and len(plain_words(text)) > 5
            if long and not anonymous:
                note(text)
            else:
                say({'date': 'the date', 'license': 'the licence', 'ccsdesc': 'a subject of the ACM'}.get(name, '\\' + name), text)
        elif anonymous or 'authors' in changed:
            continue
        elif branch(a) and named(md):
            say('the authors as another version of the paper has them', text)
        else:
            loose = []
            for x in args:
                if x[0] == '[':
                    for k, v in opt_fields(x[1:-1]).items():
                        if lacks(v, among):
                            note(v, who) if k in ('footnote', 'thanks') else say(k, v)
                    if '=' not in x and lacks(x, among):
                        say('a short form', x[1:-1])
                    continue
                for part in re.split(r'\\\\(?:\[[^\]]*\])?|\\and\b|(?=' + PLACE_PARTS + ')', x[1:-1]):
                    inner = [group(part, m.end())[0] for m in re.finditer(r'\\(?:thanks|footnote|titlenote)\s*(?=\{)', part) if _closed(part, m.end())]
                    rest = without(part, ['thanks', 'footnote', 'titlenote'])
                    at = re.match(r'(.*?)\\at(?![A-Za-z])', rest, re.S)       # svjour3: "A. Author \at Institution"
                    if at and name == 'institute':
                        rest = rest[at.end():]
                        if lacks(at.group(1), among):
                            say('the short name of an author', at.group(1))
                    for t in inner:
                        if lacks(t, among):
                            note(t, name_of(rest) if len(rest) < 80 else who)
                    if lacks(rest, among):
                        loose.append(rest.strip(' \n\t,;'))
            if loose:
                of = re.search(r'\\(?:institution|orgname)\s*(?=\{)', text)
                note(', '.join(loose), name_of(group(text, of.end())[0]) if of else
                     '' if name in ('institute', 'affil', 'addaffiliation', 'addfunding', 'titlenote', 'artnote', 'genericfootnote') else who)
    if notes:
        md['title'] = md['title'] + ''.join(f'\\thanks{{{t}}}' for t in notes)
        warnings += [f'Carried over as a note to the title: “{t}”.' for t in notes]
    return md, warnings


def _reads_abstract(text, resolve, depth=0):
    r"""Whether a file that the text reads by \input holds the abstract."""
    for _, _, _, args in find_cmds(text, ['input', 'include']):
        t = resolve(args[-1][1:-1].strip()) or ''
        if re.search(r'\\begin\s*\{abstract\}|\\abstract\s*\{', _hidden(t)) or depth < 6 and _reads_abstract(t, resolve, depth + 1):
            return True
    return False


def _closed(t, i):
    try:
        return bool(group(t, i))
    except IndexError:
        return False


def _convert(main_text, md, target, anonymous, theorems_used, resolve=None, all_text='', left=None, class_has=None):
    r"""The new main file, and warnings.  resolve(name) gives the text of an
    \input file (or None); all_text is every file of the paper, to scan for
    the commands the body uses."""
    warnings = []
    left = left if left is not None else {}
    left.setdefault('body', [])
    left.setdefault('front', [])
    _, cls_line, cls_anon, bibstyle = TARGETS[target]
    t = main_text
    begin = t.index('\\begin{document}')
    preamble = inline_inputs(t[:begin], resolve)
    body = t[begin + len('\\begin{document}'):]
    everything = preamble + body + all_text
    preamble_and_body = preamble + body
    # the preamble: no class line, no old front matter
    # every class line: a preamble may choose its class in an \if (two
    # editions), and the converted one has exactly one
    preamble = re.sub(r'(?m)^([^%\n]*?)\\documentclass\s*(\[[^\]]*\])?\s*\{[^}]*\}[ \t]*(\n?)',
                      lambda m: m.group(1) + ('' if not m.group(1).strip() else m.group(3)), preamble)
    preamble = USENIX_STY.sub('', preamble)
    if re.search(r'\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\bauthblk\b', preamble):       # it redefines the \author of the class
        preamble = drop_package(preamble, 'authblk')
        pre_shims_first = ['\\providecommand{\\%s}{}' % c for c in ('Authfont', 'Affilfont', 'Authsep', 'Authand', 'Authands')]
    else:
        pre_shims_first = []
    preamble = remove_cmds(preamble, FRONT_CMDS)
    preamble = re.sub(r'\\IEEEoverridecommandlockouts(?![A-Za-z])[ \t]*\n?', '', preamble)     # front_matter puts it back where it is needed
    pre_shims, shims = pre_shims_first, []
    pre_class = []
    # what the paper defines as new and the class has already: the paper's own counts
    styles = local_styles(preamble, resolve)
    clash = class_has(own_names(preamble + '\n' + styles)) if class_has else []
    if clash:
        pre_shims.append('\\makeatletter' + ''.join(f'\\let\\{n}\\undefined' for n in clash) + '\\makeatother    % this paper has its own')
    if target in ('iacrcc', 'iacrtrans'):
        pre_shims.append(TITLE_PAGE)
    if target == 'springer':
        pre_shims.append(SN_TABLE_HERE)
        if 'orcidlink' in everything + styles:       # the package and the class both make it
            pre_shims.append('\\AddToHook{package/orcidlink/before}{\\let\\orcidlogo\\relax}')
    if target == 'acmart':              # the maths fonts of the class have it, and so has amssymb
        pre_shims.append('\\let\\Bbbk\\relax')
    for c, n in CLASS_LAYOUT.items():
        if re.search(r'\\' + c + r'(?![A-Za-z])', everything):
            pre_shims.append(f'\\providecommand{{\\{c}}}' + ('[1]' if n else '') + '{}')
    for c in ('if@anonymous', 'if@submission'):
        if '\\' + c in everything and not re.search(r'\\newif\s*\\' + c, everything):
            pre_shims.append(f'\\makeatletter\\ifcsname {c}\\endcsname\\else\\expandafter\\newif\\csname {c}\\endcsname\\fi\\csname {c[2:]}{"true" if anonymous else "false"}\\endcsname\\makeatother')
    preamble = re.sub(r'(\\(?:sp)?newtheorem\*?\s*\{[^{}]*\})\s*\[\s*\]', r'\1', preamble)
    # packages the target loads, forbids or replaces
    if target in CLASS_LOADS_HYPERREF:
        # the IACR classes load hyperref at the end of the preamble: set it up after
        late = target in LATE_HYPERREF
        preamble = re.sub(r'\\usepackage\[([^\]]*)\]\{hyperref\}',
                          (r'\\AtBeginDocument{\\hypersetup{\1}}' if late else r'\\hypersetup{\1}'), preamble)
        preamble = drop_package(preamble, 'hyperref')
        if late:
            preamble = re.sub(r'(?<!\{)\\hypersetup(\{(?:[^{}]|\{[^{}]*\})*\})', r'\\AtBeginDocument{\\hypersetup\1}', preamble)
            # other hyperref commands of the preamble wait for it too
            preamble = re.sub(r'(?<!\{)\\pdfstringdefDisableCommands(\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})',
                              lambda m: '\\AtBeginDocument{\\pdfstringdefDisableCommands' + m.group(1) + '}', preamble)
    if target != 'article':
        for p in LAYOUT_PACKAGES:
            fewer = drop_package(preamble, p)
            if fewer != preamble:
                preamble = fewer
                warnings.append(f'{p} dropped: the venue sets the margins.')
        preamble = remove_cmds(preamble, ['geometry'])
    if target == 'usenix':
        for p in USENIX_FONTS:
            fewer = drop_package(preamble, p)
            if fewer != preamble:
                preamble = fewer
                warnings.append(f'{p} dropped: USENIX sets the text in Times.')
    if target in ('ieee', 'llncs'):             # the package does not load with these; \appendices is IEEEtran's own
        preamble = drop_package(preamble, 'appendix')
    # (from a style file of the paper too: hyperref is loaded by most classes)
    for m in re.finditer(r'\\(?:usepackage|RequirePackage)\s*\[([^\]]*)\]\s*\{([^{}]*)\}', strip_comments(styles)):
        for p in (x.strip() for x in m.group(2).split(',')):
            if m.group(1).strip() and (p == 'hyperref' or p in CLASS_PACKAGES.get(target, ())):
                pre_class.append(f'\\PassOptionsToPackage{{{" ".join(m.group(1).split())}}}{{{p}}}')
    if target == 'iacrj' and re.search(r'\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^{}]*\bhyperref\b[^{}]*\}', strip_comments(styles)):
        # the class loads it later, with these: known before, they are no clash
        pre_class.append('\\PassOptionsToPackage{hyperfootnotes=false,bookmarksopen=true,bookmarksopenlevel=2}{hyperref}')
    # options of a package the class has loaded already go before the class
    def pass_options(m):
        pkgs = [p.strip() for p in m.group(3).split(',')]
        mine = [p for p in pkgs if p in CLASS_PACKAGES.get(target, ())]
        if not mine:
            return m.group(0)
        pre_class.extend(f'\\PassOptionsToPackage{{{m.group(2)}}}{{{p}}}' for p in mine)
        rest = [p for p in pkgs if p not in mine]
        return m.group(1) + f'\\usepackage{{{",".join(mine)}}}' + (f'\\usepackage[{m.group(2)}]{{{",".join(rest)}}}' if rest else '')
    preamble = re.sub(r'(?m)^([^%\n]*?)\\usepackage\s*\[([^\]]+)\]\s*\{([^}]*)\}', pass_options, preamble)
    # citations: the class's own natbib, or none
    if target in ('springer', 'acmart'):
        preamble = drop_package(drop_package(preamble, 'natbib'), 'cite')       # they load natbib, with its options
    elif re.search(r'\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\bnatbib\b', preamble):
        if target == 'article':
            bibstyle = 'plainnat'
        else:       # an error in some, and with the styles of the others \citet prints "(author?) [1]"
            preamble = remove_cmds(drop_package(preamble, 'natbib'), ['setcitestyle', 'bibpunct'])
            preamble = re.sub(r'\\setlength\s*\{?\\bibsep\}?\s*\{[^{}]*\}[ \t]*\n?', '', preamble)
            if '\\bibfont' in preamble:
                pre_shims.append('\\providecommand{\\bibfont}{}')
    if target in LATE_HYPERREF:         # an error in these classes
        preamble, body = remove_cmds(preamble, ['pagestyle', 'pagenumbering']), remove_cmds(body, ['pagestyle', 'pagenumbering'])
    if target == 'acmart':
        # acmart sets its fonts (libertine, inconsolata, newtx maths): a second
        # font package redefines them ("\\zifour@default already defined")
        for p in ('amssymb', 'amsfonts') + ACMART_FONTS:
            if p not in ('amssymb', 'amsfonts') and re.search(r'\\usepackage(\[[^\]]*\])?\{[^}]*\b' + re.escape(p) + r'\b', preamble):
                warnings.append(f'{p} dropped: acmart sets its own fonts.')
            preamble = drop_package(preamble, p)
    if target == 'lipics':
        # the class loads cleveref itself (class option cleveref): its options go first
        m = re.search(r'\\usepackage\[([^\]]*)\]\{cleveref\}', preamble)
        if m:
            pre_class.append('\\PassOptionsToPackage{' + m.group(1) + '}{cleveref}')
        preamble = drop_package(re.sub(r'\\usepackage\[[^\]]*\]\{cleveref\}[ \t]*\n?', '', preamble), 'cleveref')
    # sn-jnl's theorem styles exist nowhere else
    if target != 'springer':
        for sn, ams in (('thmstyleone', 'plain'), ('thmstyletwo', 'remark'), ('thmstylethree', 'definition')):
            preamble = re.sub(r'(\\theoremstyle\s*\{)' + sn + r'\}', r'\g<1>' + ams + '}', preamble)
    if target in PREDEFINED_THEOREMS:
        said = {m.group(1): m.group(2).strip() for m in re.finditer(r'\\(?:sp)?newtheorem\s*\{([^{}]*)\}\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}', strip_comments(preamble))}
        # numbered in this paper and not in the class, or printed under another name there: the paper's own stays
        own = {e for e in PREDEFINED_THEOREMS[target] if e in said and (e in UNNUMBERED.get(target, ()) or said[e] != e.capitalize())}
        for e in sorted(own):
            pre_shims.append(f'\\let\\{e}\\relax\\expandafter\\let\\csname end{e}\\endcsname\\relax\\expandafter\\let\\csname c@{e}\\endcsname\\relax    % this paper has its own')
        preamble = drop_class_theorems(preamble, PREDEFINED_THEOREMS[target] - own)
    if target == 'llncs':
        preamble = drop_package(preamble, 'amsthm')
        # (a style file may load it all the same)
        pre_shims.append('\\AddToHook{package/amsthm/before}{\\let\\theoremstyle\\undefined\\let\\newtheoremstyle\\undefined\\let\\qedhere\\undefined\\let\\proof\\undefined\\let\\endproof\\undefined}')
        pre_shims.append('\\providecommand{\\theoremstyle}[1]{}\\providecommand{\\newtheoremstyle}[9]{}'
                         '\\providecommand{\\qedhere}{}')
    if target in PREDEFINED_THEOREMS:
        pre_shims.append(THEOREM_GUARD)
        if target == 'llncs':
            preamble = llncs_starred(preamble)
    # cross-references
    uses_cref = bool(re.search(r'\\[cC]ref\b', everything))
    if uses_cref and target != 'lipics' and not re.search(r'\\usepackage(\[[^\]]*\])?\{[^}]*cleveref', preamble):
        shims.append('\\AtEndPreamble{\\usepackage{cleveref}}' if target in LATE_HYPERREF else '\\usepackage{cleveref}')
    if target in LATE_HYPERREF:         # out of lists like {amsmath,cleveref}, to be moved alone
        preamble = re.sub(r'\\usepackage\{([^}]*,\s*cleveref|cleveref\s*,[^}]*)\}', lambda m: '\\usepackage{' + ','.join(
            p.strip() for p in m.group(1).split(',') if p.strip() != 'cleveref') + '}\n\\usepackage{cleveref}', preamble)
    if target in LATE_HYPERREF or target == 'acmart':       # (acmart defines its theorems there)
        preamble = defer(preamble, target in LATE_HYPERREF and uses_cref, PREDEFINED_THEOREMS[target])
    # a paper may itself load cleveref last, as iacrj has it: what needs cleveref comes after
    cref_last = target in LATE_HYPERREF or bool(re.search(r'AtEndPreamble\s*\{\s*\\usepackage[^{}]*\{cleveref\}', preamble))
    def after_cref(line, last=cref_last):
        shims.append(f'\\AtEndPreamble{{{line}}}' if last else line)
    # theorems the paper uses and nobody defines any more, each with its own
    # counter: cleveref calls a theorem by the name of its counter
    owned = PREDEFINED_THEOREMS.get(target, set())
    defined = set(re.findall(r'\\(?:sp)?newtheorem\*?\s*\{([^}]*)\}', strip_comments(preamble))) | owned | {'proof'}
    need = [e for e in theorems_used if e not in defined]
    for e in need:
        if target == 'llncs':
            shims.append(f'\\spnewtheorem{{{e}}}{{{e.capitalize()}}}{{\\bfseries}}{{\\itshape}}')
        else:
            kind = next((k for k, v in THEOREM_STYLES.items() if e in v), 'plain')
            if target == 'springer':
                kind = {'plain': 'thmstyleone', 'remark': 'thmstyletwo', 'definition': 'thmstylethree'}[kind]
            after_cref(f'\\theoremstyle{{{kind}}}\\newtheorem{{{e}}}{{{e.capitalize()}}}', cref_last or target == 'acmart')
    # those cleveref has no name for ("?? 1"): the class's own, and \spnewtheorem's
    if uses_cref and (target in LATE_HYPERREF or target == 'llncs'):
        capital = re.search(r'\\usepackage\s*\[[^\]]*\bcapitali[sz]e\b[^\]]*\]\s*\{cleveref\}', preamble)
        for e in theorems_used:
            if (e in owned - CREF_KNOWS or (target == 'llncs' and e in need)) and \
                    not re.search(r'\\[cC]refname\s*\{' + e + r'\}|\\newtheorem\s*\{' + e + r'\}', preamble):
                word = e.capitalize() if capital else e
                after_cref(f'\\crefname{{{e}}}{{{word}}}{{{word[:-1] + "ies" if e.endswith("y") else word + "s"}}}')
    # citations from natbib
    if target not in ('acmart', 'springer') and re.search(r'\\[cC]ite(?:[tp]|al[tp]|author|year|yearpar)\b', everything) and not re.search(r'\{[^}]*natbib', preamble):
        shims.append(CITE_SHIMS)
        warnings.append('\\citet and \\citep (natbib) become \\cite: "Author [1]" reads as "[1]".')
    # packages the old class loaded and the body relies on
    loaded = set()
    for m in re.finditer(r'\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{([^}]*)\}', strip_comments(preamble)):
        loaded |= {p.strip() for p in m.group(1).split(',')}
    for pkg, pat in PACKAGE_NEEDS:
        if pkg in loaded or (pkg == 'float' and 'floatrow' in loaded) or (pkg == 'amssymb' and target == 'acmart') or (pkg == 'hyperref' and target in CLASS_LOADS_HYPERREF):
            continue
        if re.search(pat, everything) or (pkg == 'amsmath' and target == 'springer'):       # sn-jnl does not build without it
            pre_shims.append(f'\\usepackage{{{pkg}}}')
    if target in ('ieee', 'article', 'usenix') and ('\\begin{proof}' in everything or theorems_used) and 'amsthm' not in loaded:
        pre_shims.append('\\usepackage{amsthm}')        # before any \\newtheorem
    if target != 'springer':            # there it is an environment
        shims.append('\\providecommand{\\appendices}{\\appendix}')
        # commands of sn-jnl
        for cmd, alt in (('backmatter', ''), ('bmhead', '\\paragraph'), ('botrule', '\\bottomrule')):
            if re.search(r'\\' + cmd + r'(?![A-Za-z])', everything):
                shims.append(f'\\providecommand{{\\{cmd}}}{{{alt}}}')
    if target == 'ieee' and re.search(r'\\subparagraph(?![A-Za-z])', everything):
        shims.append('\\ifdefined\\subparagraph\\else\\let\\subparagraph\\paragraph\\fi')
    if target != 'lipics' and re.search(r'\\acknowledgements\s*\{', strip_comments(everything)):        # LIPIcs has it with an argument, before the text
        pre_shims.append('\\providecommand{\\acknowledgements}[1]{\\AtEndDocument{\\section*{Acknowledgements}#1}}')
    if anonymous and find_cmds(preamble, ['acknowledgements']):
        preamble = remove_cmds(preamble, ['acknowledgements'])
        warnings.append('Taken out before the text: the acknowledgements.')
    if target != 'acmart' and '\\begin{CCSXML}' in everything:
        pre_shims.append('\\usepackage{comment}\\excludecomment{CCSXML}')
    if target == 'ieee' and '\\part' in everything:
        shims.append('\\providecommand{\\part}[1]{\\section{#1}}')
        warnings.append('\\part is mapped to \\section for IEEEtran.')
    # no target class has a working \chapter: map it to \section (star kept)
    if '\\chapter' in everything:
        shims.append('\\makeatletter\\def\\chapter{\\@ifstar{\\section*}{\\section}}\\makeatother')
        warnings.append('\\chapter is mapped to \\section (no target class has chapters).')
    # Springer-style \spnewtheorem declarations survive in the preamble; only
    # llncs defines the command, so shim it everywhere else — before the
    # preamble, because the preamble itself calls it
    if '\\spnewtheorem' in preamble and target != 'llncs':
        pre_shims.append('\\providecommand{\\spnewtheorem}[4]{\\newtheorem{#1}{#2}}')
        warnings.append('\\spnewtheorem becomes \\newtheorem (only llncs defines it).')
    # the body: old front matter out
    body = remove_cmds(body, FRONT_CMDS + ['maketitle'])
    preamble, body = remove_cmds(preamble, ['abstract']), remove_cmds(body, ['abstract'])        # \abstract{...}, as sn-jnl has it
    for env in ('abstract', 'textabstract', 'IEEEkeywords', 'keywords'):        # an IACR paper may have both abstracts
        body = remove_env(body, env)
    # bibliography: exactly one style, the target's (none for iacrcc or biblatex)
    preamble, body = remove_cmds(preamble, ['bibliographystyle']), remove_cmds(body, ['bibliographystyle'])
    biblatex = '\\printbibliography' in everything or re.search(r'\\usepackage(?:\[[^\]]*\])?\{[^}]*\bbiblatex\b', preamble)
    if biblatex:
        # a biblatex paper into a bibtex class (every target here: even iacrcc
        # defaults to bibtex and forbids setting its own style): swap the
        # machinery, keep the .bib
        res = [re.sub(r'\.bib$', '', n.strip()) for n in
               re.findall(r'\\addbibresource(?:\[[^\]]*\])?\{([^}]*)\}', preamble + body)]
        preamble = drop_setup(drop_package(preamble, 'biblatex'), BIBLATEX_SETUP)
        preamble = re.sub(r'(?m)^[^%\n]*\\addbibresource(?:\[[^\]]*\])?\{[^}]*\}[ \t]*\n?', '', preamble)
        body = re.sub(r'(?m)^[^%\n]*\\addbibresource(?:\[[^\]]*\])?\{[^}]*\}[ \t]*\n?', '', body)
        # its citations stay as they are written, and the preamble says what they mean
        used = [(c, r) for c, r in (('parencite', 'citep'), ('smartcite', 'citep'), ('textcite', 'citet'), ('autocite', 'cite'), ('footcite', 'cite'))
                if re.search(r'\\' + c + r'(?![a-zA-Z])', everything)]
        for c, r in used:
            if target in ('acmart', 'springer'):        # they have natbib
                shims.append(f'\\ProvideDocumentCommand{{\\{c}}}{{s o o m}}{{\\IfNoValueTF{{#2}}{{\\{r}{{#4}}}}{{\\IfNoValueTF{{#3}}{{\\{r}[#2]{{#4}}}}{{\\{r}[#2][#3]{{#4}}}}}}}}')
            else:
                shims.append(CITE_SHIMS.split('\n')[0].replace('citep', c))
        if used:
            warnings.append('The citations of biblatex (' + ', '.join('\\' + c for c, _ in used) + ') stay as they are written; the preamble defines them for BibTeX.')
        if res:
            names = ','.join(res)
            if re.search(r'\\printbibliography', body):
                # no \bibliographystyle here: the block below adds the target's once
                body = re.sub(r'\\printbibliography(?:\[[^\]]*\])?', '\\\\bibliography{' + names + '}', body)
            elif '\\bibliography{' not in body:
                body = body.replace('\\end{document}', '\\\\bibliography{' + names + '}\n\\end{document}')
        else:
            warnings.append('No \\addbibresource found: add a \\bibliography{...} to the converted file yourself.')
        biblatex = False          # the file now speaks bibtex
    if bibstyle and not biblatex and '\\bibliography{' in body:
        for a, *_ in find_cmds(body, ['bibliography'])[:1]:
            body = body[:a] + '\\bibliographystyle{' + bibstyle + '}\n' + body[a:]
    if '\\bibliographystyle' in all_text:
        # an \input file sets the old style: the target's counts
        shims.append('\\AtBeginDocument{' + (f'\\bibliographystyle{{{bibstyle}}}' if bibstyle and '\\bibliography{' not in body else '') +
                     '\\renewcommand{\\bibliographystyle}[1]{}}')
    if target == 'springer' and re.search(r'(?<!\{)\\appendices(?![A-Za-z])', everything) and '{appendices}' not in everything:
        shims.append('\\AtBeginDocument{\\let\\appendices\\appendix}')
    if target == 'usenix':
        absent = [n for n in ('Ethical Considerations', 'Open Science') if not re.search(r'section\*?\s*\{\s*' + n, everything, re.I)]
        if absent:
            warnings.append('USENIX Security wants an appendix with exactly this title before the references: ' + ', '.join(absent) + '.')
    if target == 'ieee':
        if '\\@noitemerr' not in preamble:
            shims.append(IEEE_EMPTY_BIB)
        if re.search(r'\\appendix(?![A-Za-z])', everything):
            shims.append('\\AtBeginDocument{\\let\\appendix\\appendices}      % each appendix gets a letter')
    # anonymous
    if anonymous:
        md = dict(md, title=without(md.get('title', ''), ['thanks', 'footnote']).strip(), running_title='', named_running=md.get('running_title'),
                  authors=[{'name': 'Anonymous', 'email': '', 'orcid': '', 'affiliations': [0]}],
                  affiliations=[{'name': 'Anonymous', 'department': '', 'city': 'Anonymous', 'country': 'Anonymous', 'ror': ''}])
        shims.append('\\AtBeginDocument{\\ifdefined\\hypersetup\\hypersetup{pdfauthor={}}\\fi}')
        body, gone = cut_acknowledgements(body, resolve, texts=left['body'])
        warnings += [f'Taken out of the main file: {what.split(" (line")[0]}.' for what in dict.fromkeys(gone)]
        warnings.append('The end of the new .tex file keeps the original, with the names, as a comment: submit the PDF, or delete '
                        'the lines from “%@paper-editor origin” on before you send the source.')
        warnings.append('Self-citations in the first person are not searched for: read the text for them.')
    # an abstract in a file of its own: into the front matter, where each class wants it
    for a, b, _, args in find_cmds(body, ['input', 'include']) if resolve else ():
        content = strip_comments(resolve(args[-1][1:-1].strip()) or '')
        inner = re.fullmatch(r'\s*\\begin\{abstract\}(.*?)\\end\{abstract\}\s*', remove_cmds(content, ['keywords']), re.S)
        if inner:
            md = dict(md, abstract=md.get('abstract') or inner.group(1).strip())
            end = re.compile(r'[ \t]*\n').match(body, b)
            body = body[:a] + body[end.end() if end else b:]
            warnings.append(f'The abstract of {args[-1][1:-1]} is copied into the main file.')
            break
    md, more = carry(md, target, anonymous, preamble_and_body, left)
    warnings += more
    pre_fm, post_fm = front_matter(md, target, anonymous)
    if resolve and _reads_abstract(body, resolve):      # in a file with other text: it is read there, and not written twice
        post_fm = re.sub(r'\\begin\{abstract\}.*?(\n\\keywords[^\n]*)?\n\\end\{abstract\}\n?|\\abstract\{' + re.escape(md.get('abstract') or '') + r'\}\n?',
                         lambda m: (m.group(1) or '').strip(), post_fm, count=1, flags=re.S)
        if target in ('acmart', 'springer'):
            warnings.append('The abstract stands in a file with other text: move it before \\maketitle, where this class wants it.')
    for what, words in no_place(md, target, anonymous):
        left['front'].append(words)
        warnings.append(f'The class has no place for {what}: “{words}” is only in the original.')
    out = ('% Converted by paper-editor from ' + md.get('source_class', '?') + (' (anonymous)' if anonymous else '') + '\n' +
           ''.join(line + '\n' for line in pre_class) + (cls_anon if anonymous else cls_line) + '\n' + '\n'.join(pre_shims) + '\n' + preamble.strip('\n') + '\n' +
           '\n'.join(shims) + '\n' + pre_fm + '\n\\begin{document}\n' + post_fm + '\n' + body.lstrip('\n'))
    return out, warnings


# ------------------------------------------------------------------ round trips
#
# A converted main file ends, after \end{document} (where LaTeX stops
# reading), with a comment record of the main file it came from:
#
#   %@paper-editor origin class=IEEEtran sha1=<of the original> (...)
#   %|<each line of the original main file>
#   %=<a> <b>           the converted text as written: lines a..b-1 of the original,
#   %+<line>            or a line of its own
#
# Converting back to the original's class gives the original byte for byte;
# edits made since in the converted text are carried over where they fall on
# lines that were copied from the original (the body), and a chain of
# conversions always starts again from the original, so shims never pile up.

ORIGIN_TAG = '%@paper-editor origin '


def _sha(t):
    return hashlib.sha1(t.encode('utf-8', 'surrogatepass')).hexdigest()


def _lines(t):
    """Lines with their ends, so that ''.join(_lines(t)) == t, for any line ends."""
    return re.findall(r'[^\n]*\n|[^\n]+$', t)


def class_of_target(target):
    return re.search(r'\{([^}]*)\}\s*$', TARGETS[target][1]).group(1)


def origin_record(origin, converted):
    """The record appended to a converted file (converted: the text before it)."""
    o, c = _lines(origin), _lines(converted)
    out = [f'{ORIGIN_TAG}class={doc_class(strip_comments(origin))} sha1={_sha(origin)} '
           f'(the main file this was converted from, so that converting back restores it exactly)\n']
    # the original, one line per line: '%|' + the line without its '\n'
    out += ['%|' + line + '\n' for line in origin.split('\n')]
    sm = difflib.SequenceMatcher(None, o, c, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == 'equal':
            out.append(f'%={i1} {i2}\n')
        elif j2 > j1:
            out += ['%+' + line.rstrip('\n') + '\n' if line.endswith('\n') else '%-' + line + '\n' for line in c[j1:j2]]
    return out


def split_origin(text):
    """(the text before the record, origin, the converted text as written,
    alignment: for each line of it, the line of the origin it copies or None);
    origin is None when there is no intact record."""
    i = text.rfind('\n' + ORIGIN_TAG)
    if i < 0:
        return text, None, None, None
    head, rec = text[:i + 1], text[i + 1:].split('\n')
    m = re.match(re.escape(ORIGIN_TAG) + r'class=\S+ sha1=([0-9a-f]{40})', rec[0])
    if not m:
        return text, None, None, None
    rows = rec[1:]
    if rows and rows[-1] == '':
        rows = rows[:-1]
    k = 0
    while k < len(rows) and rows[k].startswith('%|'):
        k += 1
    origin = '\n'.join(r[2:] for r in rows[:k])
    if _sha(origin) != m.group(1):
        return text, None, None, None
    o = _lines(origin)
    conv, align = [], []
    for r in rows[k:]:
        if r.startswith('%='):
            a, b = map(int, r[2:].split())
            if not 0 <= a <= b <= len(o):
                return text, None, None, None
            conv += o[a:b]
            align += list(range(a, b))
        elif r.startswith('%+'):
            conv.append(r[2:] + '\n')
            align.append(None)
        elif r.startswith('%-'):         # a last line without '\n'
            conv.append(r[2:])
            align.append(None)
        else:
            return text, None, None, None
    return head, origin, ''.join(conv), align


def restore(text):
    """The original main file a converted one came from, with the edits made
    to the converted text since carried over; None when there is no record or
    an edit cannot be placed in the original (front matter, preamble)."""
    head, origin, conv, align = split_origin(text)
    if origin is None:
        return None
    if head == conv:
        return origin
    o, c, h = _lines(origin), _lines(conv), _lines(head)
    edits = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, c, h, autojunk=False).get_opcodes():
        if tag == 'equal':
            continue
        if i2 > i1:
            span = align[i1:i2]
            if None in span or span != list(range(span[0], span[0] + len(span))):
                return None
            a, b = span[0], span[-1] + 1
        elif i1 > 0 and align[i1 - 1] is not None:
            a = b = align[i1 - 1] + 1
        elif i1 < len(align) and align[i1] is not None:
            a = b = align[i1]
        else:
            return None
        edits.append((a, b, h[j1:j2]))
    for a, b, new in sorted(edits, reverse=True):
        o[a:b] = new
    return ''.join(o)


def convert(main_text, md, target, anonymous, theorems_used, resolve=None, all_text='', rel=None, change=None, left=None, class_has=None):
    r"""The new main file, and warnings (rel: where the original's folder is,
    from the folder the new file goes to, e.g. '../..').  A file converted before is converted
    from the main file it came from (with the edits made since); converting it
    back to that file's class gives that file again, exactly.  change: a last
    change to the new text, before the record of the original is put after it.
    left: a dict that is given the exact texts left out: 'body', in their order,
    and 'front', what the class has no place for; and 'source', the main file
    that was converted.  class_has(names): those of these commands that the new
    class defines."""
    warnings = []
    head, origin, _, _ = split_origin(main_text)
    source = main_text
    if origin is not None:
        root = restore(main_text)
        if root is None:
            warnings.append('Edits to the converted front matter or preamble cannot be carried back to the '
                            'original; converted from this file instead.')
            source = head
        else:
            source = root
            if class_of_target(target) == whole_class(strip_comments(root), resolve) and not anonymous:
                return root, warnings + ['Restored the original main file, with the edits made since' +
                                         (': its bibliography paths are relative to the original folder.' if rel and rel != '.' else '.')]
    if left is not None:
        left['source'] = source
    md = dict(md, source_class=whole_class(strip_comments(source), resolve))
    out, more = _convert(source, md, target, anonymous, theorems_used, resolve, all_text, left, class_has)
    out = relocate_bibliography(out, rel)
    if rel and rel != '.' and re.search(r'\{\.\.?/', source + all_text):
        # "./part" is looked for from the folder of the file being built, and there only
        out = re.sub(r'(\\documentclass[^\n]*\n)', lambda m: m.group(1) + '\\makeatletter\\def\\input@path{{' + rel.rstrip('/') + '/}}\\makeatother\n', out, count=1)
    if change:
        out = change(out)
    if not out.endswith('\n'):
        out += '\n'
    return out + ''.join(origin_record(source, out)), warnings + more


# ---------------------------------------------------------------- new papers

CRYPTOBIB_URL = os.environ.get('PE_CRYPTOBIB_URL') or 'https://github.com/cryptobib/export.git'
NEW_THEOREMS = [('theorem', 'Theorem'), ('lemma', 'Lemma'), ('corollary', 'Corollary'), ('definition', 'Definition')]


def blank_metadata(md=None):
    """Metadata with every field present (what front_matter reads)."""
    md = dict(md or {})
    out = {'title': str(md.get('title') or '').strip(), 'running_title': str(md.get('running_title') or '').strip(),
           'abstract': str(md.get('abstract') or '').strip(), 'license': str(md.get('license') or '').strip(),
           'keywords': [str(k).strip() for k in (md.get('keywords') or []) if str(k).strip()],
           'acknowledgements': '', 'authors': [], 'affiliations': []}
    for a in md.get('authors') or []:
        if not isinstance(a, dict) or not str(a.get('name') or '').strip():
            continue
        idx = []
        aff = str(a.get('affiliation') or '').strip()
        if aff:
            key = (aff, str(a.get('country') or '').strip())
            names = [(f['name'], f.get('country', '')) for f in out['affiliations']]
            if key not in names:
                out['affiliations'].append({'name': key[0], 'country': key[1], 'city': str(a.get('city') or '').strip()})
                names.append(key)
            idx = [names.index(key)]
        out['authors'].append({'name': str(a['name']).strip(), 'email': str(a.get('email') or '').strip(),
                               'orcid': str(a.get('orcid') or '').strip(), 'affiliations': idx})
    return out


def _balanced(lines):
    t = re.sub(r'\\.', '', '\n'.join(lines))
    depth = 0
    for c in t:
        depth += (c == '{') - (c == '}')
        if depth < 0:
            return False
    return depth == 0


def _either(named, anon):
    """named, or the lines they share around \\ifanon anon \\else named \\fi."""
    if named == anon:
        return [named] if named else []
    a, b = named.split('\n'), anon.split('\n')
    i = 0
    while i < min(len(a), len(b)) and a[i] == b[i]:
        i += 1
    j = 0
    while j < min(len(a), len(b)) - i and a[len(a) - 1 - j] == b[len(b) - 1 - j]:
        j += 1
    mid_a, mid_b = a[i:len(a) - j], b[i:len(b) - j]
    if not (_balanced(mid_a) and _balanced(mid_b)):
        i, j, mid_a, mid_b = 0, 0, a, b
    return a[:i] + ['\\ifanon'] + mid_b + ['\\else'] + mid_a + ['\\fi'] + a[len(a) - j:]


# IEEEtran stops with "perhaps a missing \\item" on a list of references with
# nothing in it: a paper that cites nothing yet did not build.  The other
# classes give this warning themselves.
IEEE_EMPTY_BIB = ('\\makeatletter\\AddToHook{env/thebibliography/begin}'
                  '{\\def\\@noitemerr{\\@latex@warning{Nothing is cited yet}}}\\makeatother')


def new_main(md, target, anonymous, bibs=('references',)):
    """The main file of a new paper for the target class.  \\anontrue (or
    \\anonfalse) near the top switches the whole paper between the
    double-blind and the named version, as the class needs it."""
    if target not in TARGETS:
        raise ValueError(f'unknown venue {target}')
    md = blank_metadata(md)
    if not md['title']:
        md['title'] = 'Untitled'
    _, cls, cls_anon, style = TARGETS[target]
    pre_n, post_n = front_matter(md, target, False)
    pre_a, post_a = front_matter(md, target, True)
    out = ['% The main file. \\anontrue gives the anonymous version for double-blind',
           '% review, \\anonfalse the one with the authors.',
           '\\newif\\ifanon', '\\anontrue' if anonymous else '\\anonfalse']
    out += _either(cls, cls_anon)
    out.append('')
    if target != 'acmart':                 # acmart loads its own fonts, amssymb among them
        out.append('\\usepackage[T1]{fontenc}')
        out.append('\\usepackage{amsmath,amssymb,mathtools}')
    else:
        out.append('\\usepackage{mathtools}')
    if target in ('ieee', 'article', 'usenix'):
        out.append('\\usepackage{amsthm}')
    out += ['\\usepackage{xcolor}', '\\usepackage{graphicx}']
    if target not in CLASS_LOADS_HYPERREF:
        out.append('\\usepackage[hidelinks]{hyperref}')
    if target in LATE_HYPERREF:
        out += ['% (the class loads hyperref last, and cleveref must come after it)',
                '\\AtEndPreamble{\\usepackage[capitalise,nameinlink]{cleveref}}']
    elif target != 'lipics':               # lipics loads cleveref with its option
        out.append('\\usepackage[capitalise,nameinlink]{cleveref}')
    have = PREDEFINED_THEOREMS.get(target, set())
    thms = []
    for env, name in NEW_THEOREMS:
        if env in have:
            continue
        if target == 'springer' and env in ('theorem', 'definition'):
            thms.append('\\theoremstyle{thmstyleone}' if env == 'theorem' else '\\theoremstyle{thmstylethree}')
        elif env == 'definition':
            thms.append('\\theoremstyle{definition}')
        shared = '[theorem]' if env != 'theorem' else ''
        thms.append(f'\\newtheorem{{{env}}}{shared}{{{name}}}')
    if thms:
        out += [''] + thms
    pre = _either(pre_n, pre_a)
    if pre:
        out += [''] + pre
    if target == 'ieee':
        out += ['', '% (the class stops on an empty list of references)', IEEE_EMPTY_BIB]
    out += ['', '\\begin{document}', ''] + _either(post_n, post_a)
    out += ['', '\\input{sections/01-introduction}', '\\input{sections/02-conclusion}', '']
    # acknowledgments name people and grants: only in the named version
    ack = ['\\begin{acks}', '% Thanks and funding.', '\\end{acks}'] if target == 'acmart' else \
        ['\\section*{Acknowledgments}', '% Thanks and funding.']
    out += ['\\ifanon\\else'] + ack + ['\\fi', '']
    if target == 'usenix':
        out += ['% USENIX Security wants these two appendices, with exactly these titles, at most a page each.',
                '\\appendix', '\\section*{Ethical Considerations}', '% The ethics of the work.', '',
                '\\section*{Open Science}', '% The artifacts, and how the reviewers get them.', '']
    if style:
        out.append(f'\\bibliographystyle{{{style}}}')
    out.append('\\bibliography{' + ','.join(bibs) + '}')
    out += ['', '\\end{document}', '']
    return '\n'.join(out)


NEW_SECTIONS = {
    'sections/01-introduction.tex': '\\section{Introduction}\\label{sec:intro}\n\nWrite here.\n',
    'sections/02-conclusion.tex': '\\section{Conclusion}\\label{sec:conclusion}\n\nWrite here.\n',
}
