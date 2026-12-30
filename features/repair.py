"""Builds that fail, in plain words, and one build of a folder at a time.

- alone(): the lock around a build of the paper.  Two builds at once write the
  same .aux and .bbl, and the mixed file stops every build after.
- done(): keeps the texts of the last build that worked (<state>/cache/good.json),
  which the page compares with what is there now.
- HINTS, explain(): what LaTeX's commonest errors mean, and a small correction
  where one is safe.  The page shows it (static/features/repair.js).
"""
import contextlib
import difflib
import json
import os
import re
import signal
import time

try:
    import fcntl
except ImportError:          # Windows: no lock, the scan of /proc is missing too
    fcntl = None

server = None

# ------------------------------------------------------------ one build at a time

ENGINES = {'pdflatex', 'xelatex', 'lualatex', 'latex', 'pdftex', 'xetex', 'luatex', 'luahbtex', 'bibtex', 'bibtex8', 'biber', 'latexmk', 'tectonic'}
WAIT = 600


def builds_in(folder):
    """[(pid, name)] of the LaTeX runs that write in `folder` (Linux)."""
    out = []
    try:
        pids = [p for p in os.listdir('/proc') if p.isdigit()]
    except OSError:
        return out
    here = os.path.realpath(folder)
    for pid in pids:
        try:
            with open(f'/proc/{pid}/cmdline', 'rb') as f:
                argv = f.read().decode(errors='replace').split('\0')
            name = next((os.path.basename(a) for a in argv[:2] if os.path.basename(a) in ENGINES), None)
            if not name or os.path.realpath(os.readlink(f'/proc/{pid}/cwd')) != here:
                continue
        except OSError:      # ended meanwhile, or another user's
            continue
        if name == 'latexmk' and ('-pvc' in argv or '--pvc' in argv):
            continue         # it only waits; the LaTeX it starts counts
        to = next((a.split('=', 1)[1] for a in argv if re.match(r'--?(outdir|output-directory|auxdir)=', a)), None)
        if to and not os.path.realpath(os.path.join(here, to)).startswith(here):
            continue         # the editor's own pictures, made in a temporary folder
        out.append((int(pid), name))
    return out


@contextlib.contextmanager
def alone(builder):
    """Wait until no other build of the paper runs, then hold the lock.  The
    LaTeX processes inherit it (pass_fds): it lasts as long as they do, even
    when this server is stopped in the middle of a build."""
    fd = None
    if fcntl:
        os.makedirs(server.CACHE, exist_ok=True)
        fd = os.open(os.path.join(server.CACHE, 'build.lock'), os.O_RDWR | os.O_CREAT, 0o600)
    try:
        until, said, quiet = time.time() + WAIT, False, 0
        while time.time() < until:
            busy = None
            if fd is not None:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except OSError:
                    busy = 'another build by the editor'
            other = None if busy else next(iter(builds_in(server.PAPER)), None)
            if other:
                busy = f'{other[1]}, process {other[0]}'
            if not busy:
                quiet += 1
                if not said or quiet > 2:      # (between two runs of a latexmk there is a moment without one)
                    break
            else:
                quiet = 0
                if not said:
                    builder.log(f'build: waiting for another build in this folder ({busy})')
                    said = True
                builder.state = {'state': 'running', 'message': f'waiting for another build in this folder ({busy})', 'at': time.time()}
            time.sleep(0.3)
        yield (fd,) if fd is not None else ()
    finally:
        if fd is not None:
            os.close(fd)


def stop_strays():
    """After a build that ran out of time: subprocess stops make or latexmk,
    not the LaTeX that it started."""
    for pid, _ in builds_in(server.PAPER):
        try:
            with open(f'/proc/{pid}/environ', 'rb') as f:
                if f'PE_BUILD={os.getpid()}'.encode() in f.read().split(b'\0'):
                    os.kill(pid, signal.SIGTERM)
        except OSError:
            continue


# ------------------------------------------------------------ the last version that built

def good_path():
    return os.path.join(server.CACHE, 'good.json')


def good():
    try:
        with open(good_path(), encoding='utf-8') as f:
            g = json.load(f)
        return g if g.get('main') == server.MAIN and isinstance(g.get('files'), dict) else None
    except (OSError, ValueError, AttributeError):
        return None


def done(builder, sources):
    if builder.state.get('state') != 'ok':
        return
    os.makedirs(server.CACHE, exist_ok=True)
    tmp = good_path() + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump({'main': server.MAIN, 'at': time.time(), 'files': sources}, f)
    os.replace(tmp, good_path())


# ------------------------------------------------------------ what an error means

PACKAGE_OF = {
    'cleveref': 'cref Cref crefrange crefname Crefname', 'hyperref': 'href url hypersetup autoref texorpdfstring nolinkurl',
    'amssymb': 'mathbb mathfrak lesssim gtrsim nmid varnothing blacksquare leqslant geqslant triangleq nsubseteq trianglelefteq',
    'amsmath': 'text dfrac tfrac binom eqref operatorname DeclareMathOperator intertext substack overset underset boxed pmod tag',
    'amsthm': 'theoremstyle newtheoremstyle qedhere qedsymbol', 'graphicx': 'includegraphics scalebox resizebox rotatebox graphicspath',
    'xcolor': 'textcolor color definecolor colorbox', 'natbib': 'citet citep citeauthor citeyear', 'booktabs': 'toprule midrule bottomrule cmidrule',
    'mathtools': 'coloneqq eqqcolon DeclarePairedDelimiter mathclap prescript', 'multirow': 'multirow', 'xspace': 'xspace', 'listings': 'lstset lstinline lstinputlisting',
    'stmaryrd': 'llbracket rrbracket', 'subcaption': 'subcaption subcaptionbox', 'bm': 'bm', 'tikz': 'tikz usetikzlibrary tikzset',
    'siunitx': 'SI num si qty', 'enumitem': 'setlist newlist', 'algorithm2e': 'KwIn KwOut SetKwInOut', 'soul': 'hl ul st', 'ulem': 'sout uline',
}
PACKAGE = {n: p for p, names in PACKAGE_OF.items() for n in names.split()}
ENV_PACKAGE = {**dict.fromkeys(('align', 'align*', 'gather', 'gather*', 'multline', 'multline*', 'cases', 'aligned', 'pmatrix', 'bmatrix', 'split', 'equation*', 'alignat'), 'amsmath'),
               'proof': 'amsthm', 'tikzpicture': 'tikz', 'lstlisting': 'listings', 'subfigure': 'subcaption', 'tabularx': 'tabularx', 'longtable': 'longtable',
               'algorithm': 'algorithm', 'algorithmic': 'algpseudocode', 'dcases': 'mathtools', 'minted': 'minted', 'comment': 'comment', 'multicols': 'multicol'}
COMMON = ('emph textbf textit texttt textsc section subsection paragraph label ref eqref cite footnote begin end item caption centering noindent '
          'frac sqrt sum prod left right alpha beta gamma delta epsilon varepsilon lambda sigma theta omega mathcal mathsf mathrm mathbf mathit '
          'leq geq neq approx equiv cdot cdots ldots dots times infty forall exists subset subseteq setminus rightarrow leftarrow Rightarrow '
          'mapsto quad qquad hline vspace hspace input include includegraphics maketitle hat bar tilde overline underline bigl bigr langle rangle').split()
FORMULA = r'(?:align|gather|multline|equation|flalign|alignat|eqnarray|split|math|displaymath)\*?'


def _ended(m, cs):
    name = m.group(1)
    if re.fullmatch(r'\\' + FORMULA, name) or name in ('\\]', '\\['):
        return 'there is an empty line inside a formula, or its end is missing: a formula has no empty lines'
    empty = ', or there is an empty line inside its braces' if m.group(0).startswith('Paragraph') else ''
    return ('a closing brace } is missing' if '@' in name else f'a closing brace }} is missing after {name}') + empty


# (pattern of TeX's message, what it means), the first that fits; m: the match, cs: the command before which TeX stopped
HINTS = (
    (r'Undefined control sequence', lambda m, cs: (cs or 'a command') + ' is not defined: a typing slip, or its package is not loaded'),
    (r'Missing \$ inserted', lambda m, cs: 'a $ is missing: a formula is not closed, or _ , ^ or a maths command stands outside a formula'),
    (r'(?:File ended while scanning use of|Paragraph ended before) (\\\S+)', _ended),
    (r"Too many \}'s", lambda m, cs: 'there is a closing brace } too many'),
    (r"Missing \{ inserted", lambda m, cs: 'an opening brace { is missing'),
    (r"Missing \} inserted|Extra \}, or forgotten", lambda m, cs: 'the braces { } do not match'),
    (r'LaTeX Error: (\\begin\{.*?\}) (?:on input line \d+ )?ended by (\\end\{.*?\})', lambda m, cs: f'{m.group(1)} is not closed before {m.group(2)}'),
    (r"File [`'\"](.+?)\.sty['\"] not found", lambda m, cs: f'the package {m.group(1)} is not installed on this computer, or its name is misspelt'),
    (r"File [`'\"](.+?)\.cls['\"] not found", lambda m, cs: f'the document class {m.group(1)} is not installed on this computer, or its name is misspelt'),
    (r"File [`'\"](.+?)['\"] not found", lambda m, cs: f'the file {m.group(1)} was not found'),
    (r'Environment (\S+) undefined', lambda m, cs: f'the environment {m.group(1)} is not defined: a typing slip, or its package is not loaded'),
    (r'Misplaced alignment tab character &', lambda m, cs: 'an & stands outside a table: in the text it is written \\&'),
    (r'Extra alignment tab', lambda m, cs: 'a row has more cells (more &) than the table has columns, or the \\\\ of the row before is missing'),
    (r'Misplaced \\(noalign|omit|cr)', lambda m, cs: 'a line of the table (\\hline, \\midrule) or a \\multicolumn is not at the start of a row: the \\\\ before it is missing'),
    (r'Double (sub|super)script', lambda m, cs: f'a symbol has two {m.group(1)}scripts in a row, as in {"x_a_b" if m.group(1) == "sub" else "x^a^b"}: braces say which is meant, x{"_{a_b}" if m.group(1) == "sub" else "^{a^b}"}'),
    (r"Something's wrong--perhaps a missing \\item", lambda m, cs: 'a list has text before its first \\item, or no \\item at all'),
    (r'Lonely \\item', lambda m, cs: 'an \\item stands outside a list'),
    (r'Missing \\begin\{document\}', lambda m, cs: 'there is text before \\begin{document}'),
    (r'Command (\\\S+) already defined', lambda m, cs: f'{m.group(1)} is defined twice: \\renewcommand changes a command that exists'),
    (r'Extra \\(else|or|fi)', lambda m, cs: f'there is a \\{m.group(1)} without its \\if... before it'),
    (r'Incomplete (\\if\S*); all text was ignored after line (\d+)', lambda m, cs: f'{m.group(1)} is never closed: its \\fi is missing, and LaTeX skipped the text after line {m.group(2)}'),
    (r'Extra \\right|Missing \\(?:left|right)\b', lambda m, cs: '\\left and \\right do not match in a formula'),
    (r'Missing delimiter', lambda m, cs: 'a bracket is missing after \\left, \\right or \\big'),
    (r'Display math should end with \$\$|Bad math environment delimiter', lambda m, cs: 'the start and the end of a formula do not match ($, $$, \\[ \\], \\( \\))'),
    (r'Missing \\endcsname inserted', lambda m, cs: 'a command stands inside the name of a \\label, a \\ref or a \\cite: only plain characters go there'),
    (r"You can't use `macro parameter character #'", lambda m, cs: 'a # stands in the text: it is written \\#'),
    (r'(?:Unicode character|Unicode char) (\S+)', lambda m, cs: f'the character {m.group(1)} cannot be printed with this font and engine'),
    (r'Invalid UTF-8', lambda m, cs: 'the file is not saved as UTF-8'),
    (r'Option clash for package (\S+?)\.?$', lambda m, cs: f'the package {m.group(1)} is loaded twice, with different options'),
    (r'Not in outer par mode', lambda m, cs: 'a figure or a table stands inside another one, a box or a footnote'),
    (r'Too many unprocessed floats', lambda m, cs: 'too many figures and tables wait for a place: a \\clearpage lets LaTeX print them'),
    (r"There's no line here to end", lambda m, cs: 'a \\\\ stands where there is no line to end, such as after an empty line'),
    (r'\\verb (?:ended by end of line|illegal)', lambda m, cs: '\\verb is not closed on its line, or stands inside another command, where it does not work'),
    (r'Missing number, treated as zero|Illegal unit of measure', lambda m, cs: 'LaTeX expects a number or a length (3em, 2pt) here'),
    (r'Can be used only in preamble', lambda m, cs: 'this command goes before \\begin{document}'),
    (r"Undefined color [`'\"]?([^'\"`]+)", lambda m, cs: f'the colour {m.group(1)} is not defined'),
    (r'Illegal pream-token|Missing # inserted in alignment preamble', lambda m, cs: 'the columns of a table, as in {l|cr}, are not written right'),
    (r'Unknown graphics extension|Cannot determine size of graphic', lambda m, cs: 'an image has a format that LaTeX cannot read here (PDF, PNG and JPG work)'),
    (r'TeX capacity exceeded', lambda m, cs: 'LaTeX ran out of memory: a command that calls itself, most often'),
    (r'Emergency stop|no legal \\end found', lambda m, cs: 'the paper ends too early: \\end{document} is missing, or a part before it is never closed'),
)


def _usepackage(files, package):
    main = files.get(server.MAIN, '')
    at = main.find('\\begin{document}')
    if at < 0 or re.search(r'\\usepackage(?:\[[^\]]*\])?\{[^}]*\b' + re.escape(package) + r'\b', main):
        return None
    return {'label': f'Load the package {package}', 'file': server.MAIN, 'line': main.count('\n', 0, at) + 1,
            'from': '\\begin{document}', 'to': f'\\usepackage{{{package}}}\n\\begin{{document}}'}


def explain(place, sources, near=''):
    """A correction for an error that tex_error_place found, or None:
    {label, file, line, from, to}, one piece of text on one line."""
    tex, name, line = place.get('tex') or '', place.get('file'), place.get('line')
    rows = sources.get(name, '').split('\n') if name and line else []
    row = rows[line - 1] if rows and line <= len(rows) else ''

    def swap(label, a, b):
        return {'label': label, 'file': name, 'line': line, 'from': a, 'to': b} if row.count(a) == 1 else None

    if tex.startswith('Undefined control sequence'):
        cs = re.search(r'(\\[A-Za-z@]+)\s*$', near)
        if not cs:
            return None
        cs = cs.group(1)
        text = '\n'.join(sources.values())
        flags = ['\\if' + f for f in re.findall(r'\\newif\s*\\if([A-Za-z@]+)', text)]
        own = set(re.findall(r'\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|[gex]?def)\*?\s*\{?\s*(\\[A-Za-z@]+)', text)) | set(flags)
        if row.count(cs) == 1:
            glued = next((f for f in [*flags, '\\else', '\\fi', '\\item', '\\noindent', '\\centering'] if cs.startswith(f) and cs != f), None)
            if glued:
                return swap(f'Write {glued} and {cs[len(glued):]} apart', cs, glued + ('\n' if glued.startswith(('\\if', '\\else', '\\fi')) else ' ') + cs[len(glued):])
            if cs[1:] not in PACKAGE:
                like = difflib.get_close_matches(cs, [*own, *('\\' + c for c in COMMON)], 1, 0.8)
                if like:
                    return swap(f'Change {cs} to {like[0]}', cs, like[0])
        return _usepackage(sources, PACKAGE[cs[1:]]) if cs[1:] in PACKAGE else None
    m = re.search(r'Environment (\S+) undefined', tex)
    if m:
        env = m.group(1)
        if env in ENV_PACKAGE:
            return _usepackage(sources, ENV_PACKAGE[env])
        own = re.findall(r'\\(?:newtheorem\*?|(?:re)?newenvironment|spnewtheorem\*?)\s*\{([^{}]+)\}', '\n'.join(sources.values()))
        like = difflib.get_close_matches(env, [*own, *ENV_PACKAGE, 'itemize', 'enumerate', 'description', 'equation', 'figure', 'table', 'tabular', 'center', 'quote', 'abstract'], 1, 0.75)
        return swap(f'Change {env} to {like[0]}', '\\begin{' + env + '}', '\\begin{' + like[0] + '}') if like else None
    for pattern, c in ((r'Misplaced alignment tab character &', '&'), (r"macro parameter character #'", '#')):
        if re.search(pattern, tex) and len(re.findall(r'(?<!\\)' + c, row)) == 1:
            at = re.search(r'(?<!\\)' + c, row).start()
            a = row[max(0, at - 12):at + 13]
            return swap(f'Write it as \\{c}', a, re.sub(r'(?<!\\)' + c, lambda _: '\\' + c, a))
    if tex.startswith('Missing $ inserted') and re.search(r'[A-Za-z0-9]_$', near):
        word = re.search(r'[A-Za-z0-9]+_$', near).group(0)
        if '$' not in row and '\\' not in row:
            return swap(f'Write the _ as text, \\_', word, word[:-1] + '\\_')
    return None


def bib_entry(line):
    """The entry of the .bib that a line of the .bbl comes from: (key, file, line)."""
    try:
        with open(os.path.join(server.PAPER, server.stem() + '.bbl'), encoding='utf-8', errors='replace') as f:
            rows = f.read().split('\n')[:line]
    except OSError:
        return None
    keys = re.findall(r'\\bibitem(?:\[(?:[^\[\]{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\])?\s*\{([^{}]+)\}|\\entry\{([^{}]+)\}', '\n'.join(rows))
    if not keys:
        return None
    key = keys[-1][0] or keys[-1][1]
    for name in sorted(os.listdir(server.PAPER)):
        if name.endswith('.bib'):
            with open(os.path.join(server.PAPER, name), encoding='utf-8', errors='replace') as f:
                text = f.read()
            for _, k, at, _, _ in server.bib_scan(text):
                if k == key:
                    return key, name, text.count('\n', 0, at) + 1
    return key, None, None


# ------------------------------------------------------------ requests

def get_good(handler, query):
    g = good()
    handler.send(200, {'at': g['at'], 'files': g['files']} if g else {'files': None})


GET = {'/api/repair/good': get_good}


def setup():
    server.BUILD_ALONE = alone
    server.BUILD_DONE.append(done)
