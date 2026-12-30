"""One picture of the paper typeset alone, for the figure window
(static/features/diagrams.js): its image, where its nodes are, and the errors
with their lines.

    POST /api/diagram {src, plain, settings, extra}
        -> {ok, png, w, h, at, errors: [{line, text, tex}]}

src is typeset with the paper's preamble and the definitions in `settings`
before it.  The page puts marks into src (\\petell, \\peat) that make LaTeX
write where the nodes stand; they share the lines of the picture, so the line
of an error is that of the source.  plain, when given, is the same without the
marks: an error is looked for there, so that a mark is never blamed.
"""
import base64
import collections
import os
import re
import subprocess
import tempfile
import threading

server = None

LOCK = threading.Lock()          # one LaTeX run at a time
DONE = collections.OrderedDict()  # the last pictures: key -> answer
KEEP = 40
LIMIT = 40                       # seconds a picture may take
LATEST = {'n': 0}

MARKS = r'''\makeatletter
\def\peat#1#2{\ifcsname pgf@sh@ns@#1\endcsname{\pgftransformreset\pgfpointanchor{#1}{#2}\typeout{PE-AT #1 #2 \the\pgf@x\space\the\pgf@y}}\fi}
\def\petell#1{#1\typeout{PE-BOX \the\pgf@picminx\space\the\pgf@picminy\space\the\pgf@picmaxx\space\the\pgf@picmaxy}}
\makeatother'''


def command(folder):
    engine = {'pdf': 'pdflatex', 'xe': 'xelatex', 'lua': 'lualatex'}[server.tex_engine()]
    return [engine, '-interaction=nonstopmode', '-no-shell-escape', '-output-directory=' + folder, os.path.join(folder, 'diagram.tex')]


def document(preamble, settings, src):
    """The text of the run, and the line of it that src starts on."""
    head = '\n'.join([
        preamble, MARKS, r'\makeatletter', *server.aux_label_lines(), r'\makeatother',
        server.preview_package(), r'\setlength\PreviewBorder{2pt}',
        r'\makeatletter\ps@empty\makeatother', r'\begin{document}',
        r'\makeatletter\@ifpackageloaded{lineno}{\nolinenumbers}{}\makeatother',
        *server.body_definitions(), r'\typeout{PE-EM=\the\fontdimen6\font}',
        settings.replace('\n', ' ') + '%', r'\typeout{PE-ITEM=0}', r'\begin{preview}%']) + '\n'
    return head + src + '%\n\\end{preview}\n\\typeout{PE-ITEM=-1}\n\\end{document}\n', head.count('\n') + 1


def run(preamble, settings, src, folder):
    text, first = document(preamble, settings, src)
    with open(os.path.join(folder, 'diagram.tex'), 'w', encoding='utf-8') as f:
        f.write(text)
    env = server.tex_env(server.PAPER, server.source_root(), above=os.path.dirname(server.PAPER))
    env['max_print_line'] = '1000'
    late = False
    try:
        server.run_tex(command(folder), LIMIT, env)
    except subprocess.TimeoutExpired:
        late = True
    try:
        with open(os.path.join(folder, 'diagram.log'), encoding='utf-8', errors='replace') as f:
            log = f.read()
    except OSError:
        log = ''
    found = errors(log, first, src)
    if late:
        found.append({'line': None, 'text': 'LaTeX did not finish: is there a loop without an end?', 'tex': ''})
    return log, found


def errors(log, first, src):
    """The errors of a run: the line in the picture (None: outside it), what
    it means and how TeX says it."""
    out, lines, item = [], log.split('\n'), False
    rows = src.split('\n')
    count = len(rows)
    for i, line in enumerate(lines):
        if line.startswith('PE-ITEM='):
            item = line.strip() == 'PE-ITEM=0'
        if not line.startswith('!') or '==>' in line:
            continue
        tex = line[1:].strip()
        at = next((m for m in (re.match(r'l\.(\d+) ?(.*)', x) for x in lines[i + 1:i + 40]) if m), None)
        number = int(at.group(1)) - first + 1 if at and item else None
        cs = re.search(r'(\\(?:[A-Za-z@]+|.))\s*$', at.group(2)) if at else None
        # in a cell of an alignment TeX stops at its end: the command itself is
        # the last thing in the first line of the context
        name = re.search(r'(\\[A-Za-z@]+)\s*$', lines[i + 1]) if tex.startswith('Undefined control') and i + 1 < len(lines) else None
        if name:
            cs = name
            use = [n for n, row in enumerate(rows, 1) if re.search(re.escape(name.group(1)) + r'(?![A-Za-z@])', row)]
            if use and number is not None and number not in use:
                number = use[0]
        text = re.sub(r'^(?:LaTeX|Package \w+) Error: ', '', tex)
        for pattern, say in server.TEX_HINTS:
            m = re.search(pattern, tex)
            if m:
                text = say(m, cs.group(1) if cs else '')
                break
        node = re.match(r"No shape named [`'](.+?)' is known", text)
        if node:
            text = f'there is no node named {node.group(1)}'
        if number is not None and not 1 <= number <= count:
            number = count if number > count else None
        # one slip brings others on its line: the first says it
        if not any(e['line'] == number and number is not None for e in out):
            out.append({'line': number, 'text': text, 'tex': tex, 'preamble': not item})
    return out[:8]


def places(log):
    """What the marks wrote: {name: {anchor: [x, y]}} in pt, and the box."""
    at, box = {}, None
    for m in re.finditer(r'^PE-AT (\w+) (\w+) (-?[\d.]+)pt (-?[\d.]+)pt', log, re.M):
        at.setdefault(m.group(1), {})[m.group(2)] = [float(m.group(3)), float(m.group(4))]
    m = re.search(r'^PE-BOX (-?[\d.]+)pt (-?[\d.]+)pt (-?[\d.]+)pt (-?[\d.]+)pt', log, re.M)
    if m:
        box = [float(x) for x in m.groups()]
    return at, box


def typeset(src, settings, plain=None, extra=''):
    preamble = server.doc_preamble()
    if preamble is None:
        return {'ok': False, 'errors': [{'line': None, 'text': 'The main file has no \\begin{document}', 'tex': ''}]}
    # packages added on the page that are not in the file yet
    preamble += '\n' + extra
    with tempfile.TemporaryDirectory(prefix='pe-diagram-') as folder:
        log, found = run(preamble, settings, src, folder)
        marked = True
        if found and plain is not None and plain != src:
            log, found = run(preamble, settings, plain, folder)
            marked = False
        pdf, png = os.path.join(folder, 'diagram.pdf'), os.path.join(folder, 'picture')
        out = {'ok': not found, 'errors': found}
        if not os.path.exists(pdf):
            out['ok'] = False
            if not found:
                out['errors'] = [{'line': None, 'text': 'LaTeX made no picture', 'tex': ''}]
            return out
        info = subprocess.run(['pdfinfo', pdf], capture_output=True, text=True, timeout=20).stdout
        size = re.search(r'Page size:\s+([\d.]+) x ([\d.]+)', info)
        r = subprocess.run(['pdftoppm', '-r', '200', '-png', '-singlefile', '-f', '1', '-l', '1', pdf, png], capture_output=True, timeout=60)
        if r.returncode or not size or not os.path.exists(png + '.png'):
            out['ok'] = False
            return out
        with open(png + '.png', 'rb') as f:
            out['png'] = 'data:image/png;base64,' + base64.b64encode(f.read()).decode()
        # in TeX's pt, as the places are
        out['w'], out['h'] = (round(float(x) * 72.27 / 72, 3) for x in size.groups())
        em = re.search(r'^PE-EM=([\d.]+)pt', log, re.M)
        out['em'] = float(em.group(1)) if em else 10.0
        if marked:
            out['at'], out['box'] = places(log)
        return out


def diagram(handler, req):
    src, settings, plain = req.get('src'), req.get('settings') or '', req.get('plain')
    extra = req.get('extra') or ''
    if not isinstance(src, str) or not isinstance(settings, str) or not isinstance(extra, str) or not (plain is None or isinstance(plain, str)) or len(src) > 400000:
        return handler.send(400, {'error': 'no picture'})
    LATEST['n'] += 1
    mine = LATEST['n']
    key = server.sha('\0'.join([src, settings, extra, server.doc_preamble() or '', server.aux_text()]))
    with LOCK:
        if key in DONE:
            DONE.move_to_end(key)
            return handler.send(200, DONE[key])
        # typed on while this one waited: only the last is worth a run
        if mine != LATEST['n']:
            return handler.send(200, {'ok': False, 'old': True, 'errors': []})
        try:
            out = typeset(src, settings, plain, extra)
        except (OSError, subprocess.SubprocessError) as e:
            out = {'ok': False, 'errors': [{'line': None, 'text': f'LaTeX could not be run: {e}', 'tex': ''}]}
        else:
            DONE[key] = out
            while len(DONE) > KEEP:
                DONE.popitem(last=False)
    handler.send(200, out)


def packages(handler, req):
    """Which of the packages the paper does not load: {missing: [names]}.  The
    log of the last build knows those loaded by a class or another package."""
    names = [n for n in req.get('names') or [] if isinstance(n, str) and re.fullmatch(r'[\w-]+', n)]
    pre = server.strip_comments(server.preamble_text())
    asked = {n.strip() for m in re.finditer(r'\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}', pre) for n in m.group(1).split(',')}
    # what cryptocode and tikz-cd load themselves
    if 'cryptocode' in asked:
        asked |= {'tikz', 'amsmath', 'amssymb'}
    if 'tikz-cd' in asked:
        asked |= {'tikz'}
    try:
        with open(os.path.join(server.PAPER, server.stem() + '.log'), encoding='utf-8', errors='replace') as f:
            log = f.read().replace('\n', '')
    except OSError:
        log = ''
    handler.send(200, {'missing': [n for n in names if n not in asked and f'/{n}.sty' not in log]})


POST = {'/api/diagram': diagram, '/api/diagram-packages': packages}
