"""Every version of the paper (full, short, anonymous...) into a PDF of its own.

The page sends, for each version, the files whose text differs from the disk:
the one with the switch, and those with edits not saved yet.  They are written
to a copy of the paper's .tex files in the cache, which LaTeX searches first,
so nothing in the paper's folder is written.  The PDFs go to
.paper-editor/versions/.
"""
import os
import re
import shutil
import subprocess
import threading
import time

from . import textfiles

server = None           # set by features.load
LOCK = threading.Lock()
STATUS = {}             # state folder -> {'running': bool, 'items': {slug: {...}}}
SLUG = re.compile(r'[a-z0-9][a-z0-9-]{0,80}')
TIMEOUT = 600


def folder():
    return os.path.join(server.STATE, 'versions')


def pdf_name(slug):
    return os.path.basename(server.stem()) + '-' + slug + '.pdf'


def status():
    return STATUS.setdefault((server.STATE, server.MAIN), {'running': False, 'items': {}})


def pages_of(pdf):
    try:
        r = subprocess.run(['pdfinfo', pdf], capture_output=True, text=True, errors='replace', timeout=30)
        m = re.search(r'^Pages:\s*(\d+)', r.stdout, re.M)
        return int(m.group(1)) if m else 0
    except (OSError, subprocess.TimeoutExpired):
        return 0


def inside(root, name):
    """The path of `name` in root, or None when it would leave it."""
    path = os.path.normpath(os.path.join(root, name))
    return path if path.startswith(root + os.sep) else None


def engine():
    """-xelatex or -lualatex, if the paper's own build uses one."""
    build = server.CONFIG.get('build') or ''
    text = ' '.join(build) if isinstance(build, list) else str(build)
    if not build:
        try:
            with open(os.path.join(server.PAPER, 'Makefile'), encoding='utf-8', errors='replace') as f:
                text = f.read()
        except OSError:
            pass
    m = re.search(r'\b(xelatex|lualatex)\b', text)
    return '-' + m.group(1) if m else '-pdf'


def build_one(job, item):
    """One version: (state, message, undefined references)."""
    slug, main = job['slug'], job['main']
    work = os.path.join(job['cache'], 'versions', slug)
    src, out = os.path.join(work, 'src'), os.path.join(work, 'out')
    shutil.rmtree(src, ignore_errors=True)
    how = textfiles.of_copy(job['texts'].values())
    for name, text in job['texts'].items():
        path = inside(src, name)
        if not path:                # a file above the paper's folder is read where it is
            if name in job['changed']:
                raise ValueError(f'{name} is outside the paper\'s folder: save it first')
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        # (LaTeX looks for ./x only in the folder it runs in, not among the copies)
        text = server.INPUT_RE.sub(lambda m: m.group(0).replace('{./', '{'), text)
        with open(path, 'wb') as f:
            f.write(textfiles.encode(text, how))
        if os.path.dirname(name):   # \include writes sections/x.aux
            os.makedirs(os.path.join(out, os.path.dirname(name)), exist_ok=True)
    os.makedirs(out, exist_ok=True)
    env = dict(job['env'])
    env['TEXINPUTS'] = src + ':' + env.get('TEXINPUTS', '')
    base = os.path.splitext(os.path.basename(main))[0]
    pdf, log = os.path.join(out, base + '.pdf'), os.path.join(out, base + '.log')
    cmd = ['latexmk', job['engine'], '-interaction=nonstopmode', '-halt-on-error', '-outdir=' + out, os.path.join(src, main)]
    started = time.time()
    r = server.run_tex(cmd, TIMEOUT, env, cwd=job['paper'])
    try:
        with open(log, encoding='utf-8', errors='replace') as f:
            said = f.read()
    except OSError:
        said = ''
    undefined = len(set(re.findall(r"(?:Citation|Reference) [`']([^']*)'[^\n]*\n?[^\n]*undefined", said)))
    # latexmk also fails over an undefined citation, with the PDF made
    failed = r.returncode != 0 and (re.search(r'^!', said, re.M) or not undefined or not os.path.isfile(pdf)
                                    or os.path.getmtime(pdf) < started - 2)
    if failed or not os.path.isfile(pdf):
        return 'error', server.build_error(r, out), 0
    # a copy LaTeX did not read would print another version than its name says
    try:
        with open(os.path.join(out, base + '.fls'), encoding='utf-8', errors='replace') as f:
            read = {os.path.normpath(os.path.join(job['paper'], l[6:].strip())) for l in f if l.startswith('INPUT ')}
        for name in job['changed']:
            own = os.path.normpath(os.path.join(job['paper'], name))
            if own in read and inside(src, name) not in read:
                return 'error', f'LaTeX read {name} from the paper\'s folder, not the copy for this version', 0
    except OSError:
        pass
    os.makedirs(job['folder'], exist_ok=True)
    target = os.path.join(job['folder'], job['pdf'])
    shutil.copyfile(pdf, target + '.tmp')
    os.replace(target + '.tmp', target)
    item['pages'] = pages_of(target)
    item['stamp'] = job['stamp']
    return 'ok', '', undefined


def run(jobs, now):
    try:
        for job in jobs:
            item = now['items'][job['slug']]
            item['state'] = 'running'
            try:
                state, message, undefined = build_one(job, item)
            except server.features.loops.Endless as e:
                state, message, undefined = 'error', str(e), 0
            except subprocess.TimeoutExpired:
                state, message, undefined = 'error', f'the build took more than {TIMEOUT} seconds', 0
            except Exception as e:
                state, message, undefined = 'error', str(e), 0
            item.update(state=state, message=message, undefined=undefined, at=time.time())
    finally:
        now['running'] = False


def build(handler, req):
    versions = req.get('versions')
    files = server.paper_files()
    if not isinstance(versions, list) or not 0 < len(versions) <= 16:
        return handler.send(400, {'error': 'no versions'})
    disk = {n: server.read(n) for n in files}
    jobs = []
    for v in versions:
        changed = v.get('files') if isinstance(v, dict) else None
        if not isinstance(changed, dict) or not SLUG.fullmatch(str(v.get('slug'))) \
                or not all(isinstance(t, str) for t in changed.values()):
            return handler.send(400, {'error': 'bad version'})
        # a file made in the editor and not saved yet is only among the changed ones
        bad = [n for n in changed if n not in disk and (not n.endswith('.tex') or not inside(server.PAPER, n))]
        if bad:
            return handler.send(400, {'error': f'{bad[0]} is not a file of the paper'})
        jobs.append({'slug': v['slug'], 'stamp': str(v.get('stamp', ''))[:40], 'texts': {**disk, **changed}, 'changed': set(changed),
                     'main': server.MAIN, 'paper': server.PAPER, 'cache': server.CACHE, 'folder': folder(), 'pdf': pdf_name(v['slug']),
                     'env': server.build_env(), 'engine': engine()})
    with LOCK:
        now = status()
        if now['running']:
            return handler.send(409, {'error': 'the versions are being built already'})
        now['running'] = True
        for job in jobs:
            now['items'].setdefault(job['slug'], {}).update(state='queued', message='', undefined=0)
    threading.Thread(target=run, args=(jobs, now), daemon=True).start()
    return handler.send(200, {'ok': True})


def state(handler, query):
    now = status()
    items = {}
    # the PDFs of an earlier run of the editor are still there
    prefix = os.path.basename(server.stem()) + '-'
    if os.path.isdir(folder()):
        for n in sorted(os.listdir(folder())):
            slug = n[len(prefix):-4]
            if n.startswith(prefix) and n.endswith('.pdf') and SLUG.fullmatch(slug):
                path = os.path.join(folder(), n)
                it = now['items'].setdefault(slug, {'state': 'ok', 'message': '', 'undefined': 0, 'stamp': '', 'at': os.path.getmtime(path)})
                if 'pages' not in it:
                    it['pages'] = pages_of(path)
    for slug, it in list(now['items'].items()):
        items[slug] = {**it, 'path': os.path.join(folder(), pdf_name(slug))}
    return handler.send(200, {'running': now['running'], 'items': items})


def pdf(handler, query):
    slug = query.get('name', '')
    path = os.path.join(folder(), pdf_name(slug)) if SLUG.fullmatch(slug) else ''
    if not path or not os.path.isfile(path):
        return handler.send(404, {'error': 'no PDF of this version'})
    with open(path, 'rb') as f:
        return handler.send(200, f.read(), 'application/pdf')


GET = {'/api/versions': state, '/api/versions/pdf': pdf}
POST = {'/api/versions/build': build}
