"""Working with co-authors through Git: comments and suggestions, what changed
since the reader last read the paper, and the commits that wait upstream.

Comments and suggestions are kept in comments.jsonl in the paper's folder: one
JSON object a line, only ever added to, so that Git can merge the file by
keeping the lines of both sides (`merge=union` in .gitattributes).  An event is
    {"id", "t", "by", "do", ...}
where do is comment or suggest (a thread; its id names it), or, with "re" the
thread's id: reply, edit, revise, delete, resolve, reopen, accept, reject,
anchor.  The page folds the events into threads; a line it cannot read is left
alone.  Nothing here writes a .tex file, except a pull that was asked for.
"who" beside "by" is a random number of the person who wrote (person.json in the
program's own settings), which tells two people of the same name apart; a line
without it, of an older version, is known by the name alone.
"""
import getpass
import json
import math
import os
import re
import secrets
import subprocess
import threading
import time

from . import textfiles

server = None          # the running server's module (features/__init__.py)
NAME = 'comments.jsonl'
RULE = NAME + ' merge=union'
LOCK = threading.Lock()
MAX = 400_000          # characters in one text of an event

THREADS = {'comment': ('text', 'at'), 'suggest': ('text', 'at', 'old', 'new')}
FOLLOW = {'reply': ('text',), 'edit': ('text',), 'revise': ('new',), 'anchor': ('at',),
          'delete': (), 'resolve': (), 'reopen': (), 'accept': (), 'reject': ()}
# ('commit' and 'why': the change a comment answers, and its first line)
AT = {'file': str, 'kind': str, 'quote': str, 'from': int, 'before': str, 'after': str, 'block': str, 'commit': str, 'why': str}


# ------------------------------------------------------------------ Git

ASKING = set()          # the runs of git that wait for a server and can be stopped (stop_asking)
STOPPED = 'stopped by you'
STOP = {'at': 0}          # when that was asked last


def stop_asking():
    """Stops what only reads from the server.  A push is let finish: the others
    may have it already.  True when there was something to stop."""
    runs, STOP['at'] = list(ASKING), time.monotonic()
    for p in runs:
        p.stopped = True
        server.stop_group(p)
    return bool(runs)


def ask_server(args, timeout, env):
    """git fetch or ls-remote, which stop_asking can end."""
    with subprocess.Popen(['git', '-c', 'core.quotePath=false', *args], cwd=server.PAPER, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, env=env, start_new_session=True) as p:
        p.stopped = False
        ASKING.add(p)
        try:
            out, err = p.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            server.stop_group(p)
            p.communicate()
            raise
        finally:
            ASKING.discard(p)
    if p.stopped:
        return False, '', STOPPED
    return p.returncode == 0, textfiles.decode(out), err.decode('utf-8', 'replace').strip()


def git(*args, timeout=20, data=None, more=None):
    """(ok, output, error) of a git command in the paper's folder.  It can ask
    nothing on the terminal the editor was started from."""
    env = {**os.environ, 'GIT_TERMINAL_PROMPT': '0', 'LC_ALL': 'C.UTF-8', 'GIT_EDITOR': 'true', **(more or {})}
    try:
        if args[0] in ('fetch', 'ls-remote'):
            return ask_server(args, timeout, env)
        kw = {'stdin': subprocess.DEVNULL} if data is None else {'input': data.encode('utf-8')}
        r = subprocess.run(['git', '-c', 'core.quotePath=false', *args], cwd=server.PAPER, capture_output=True,
                           timeout=timeout, env=env, start_new_session=True, **kw)
    except subprocess.TimeoutExpired:
        return False, '', f'git {args[0]} took longer than {timeout} s and was stopped'
    except OSError as e:
        return False, '', str(e)
    return r.returncode == 0, textfiles.decode(r.stdout), r.stderr.decode('utf-8', 'replace').strip()


def git_line(*args):
    ok, out, _ = git(*args)
    return out.strip() if ok else ''


def in_git():
    return git_line('rev-parse', '--is-inside-work-tree') == 'true'


def is_commit(ref):
    return isinstance(ref, str) and bool(re.fullmatch(r'[0-9a-f]{7,40}', ref)) and git('cat-file', '-e', ref + '^{commit}')[0]


# ------------------------------------------------------------- the file

def path():
    p = os.path.join(server.PAPER, NAME)
    root = os.path.realpath(server.PAPER)
    if os.path.dirname(os.path.realpath(p)) != root:
        raise ValueError(f'{NAME} is a link to a place outside the paper\'s folder')
    return p


def number(x):
    """JSON has no NaN and no Infinity: a line with one would make the whole
    answer unreadable for the page."""
    v = float(x)
    if not math.isfinite(v):
        raise ValueError('not a number of JSON')
    return v


def event(line):
    return json.loads(line, parse_constant=number, parse_float=number)


def load():
    """The events, and how many lines are none (a conflict left by Git)."""
    try:
        with open(path(), encoding='utf-8-sig', errors='replace', newline='') as f:
            text = f.read()
    except FileNotFoundError:
        return [], 0
    out, bad, seen = [], 0, set()
    for line in text.split('\n'):
        if not line.strip():
            continue
        try:
            e = event(line)
            if not all(isinstance(e.get(k), str) for k in ('id', 't', 'by', 'do')):
                raise ValueError
        except (ValueError, AttributeError, RecursionError):
            bad += 1
            continue
        if e['id'] not in seen:      # the same line on both sides of a merge
            seen.add(e['id'])
            out.append(e)
    return out, bad


def stamp():
    try:
        s = os.stat(path())
        return f'{s.st_mtime_ns}-{s.st_size}'
    except (OSError, ValueError):
        return '0'


def payload(**more):
    s = stamp()
    events, bad = load()
    return {'events': events, 'ids': ids(), 'bad': bad, 'stamp': s, 'file': NAME, 'paper': os.path.join(server.PAPER, server.MAIN), **more}


def clean(e):
    """An event as it is written, from one the page sent; ValueError if it is none."""
    if not isinstance(e, dict):
        raise ValueError('expected an event')
    do = e.get('do')
    if do in THREADS:
        keys, out = THREADS[do], {'do': do}
    elif do in FOLLOW and isinstance(e.get('re'), str) and re.fullmatch(r'[\w.-]{1,40}', e['re']):
        keys, out = FOLLOW[do], {'do': do, 're': e['re']}
    else:
        raise ValueError('unknown event')
    for k in keys:
        v = e.get(k)
        if k == 'at':
            if not isinstance(v, dict) or not isinstance(v.get('file'), str):
                raise ValueError('an anchor names its file')
            v = {a: v[a] for a, t in AT.items() if isinstance(v.get(a), t) and not isinstance(v.get(a), bool)}
            if any(isinstance(x, str) and len(x) > MAX for x in v.values()):
                raise ValueError('too long')
        elif k == 'text' and do == 'suggest' and not v:
            continue
        elif not isinstance(v, str) or len(v) > MAX or (k == 'text' and not v.strip()):
            raise ValueError(f'{k}: expected a text')
        out[k] = v
    return out


def union_rule():
    """Git merges the file by keeping the lines of both sides.  True when the
    rule was added to .gitattributes now."""
    if not in_git() or git_line('check-attr', 'merge', '--', NAME).endswith(': union'):
        return False
    p = os.path.join(server.PAPER, '.gitattributes')
    if os.path.islink(p):
        return False
    old = ''
    if os.path.exists(p):
        with open(p, encoding='utf-8', errors='surrogateescape', newline='') as f:
            old = f.read()
    with open(p, 'a', encoding='utf-8', newline='') as f:
        f.write(('\n' if old and not old.endswith('\n') else '') + RULE + '\n')
    return True


def append(events):
    now = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    by, who = me()['name'], my_id()
    lines = [{'id': secrets.token_hex(5), 't': now, 'by': by, **({'who': who} if who else {}), **e} for e in events]
    with LOCK:
        p = path()
        ends = True
        if os.path.exists(p) and os.path.getsize(p):
            with open(p, 'rb') as f:
                f.seek(-1, os.SEEK_END)
                ends = f.read(1) == b'\n'
        with open(p, 'a', encoding='utf-8', newline='') as f:
            f.write(('' if ends else '\n') + ''.join(json.dumps(x, ensure_ascii=False) + '\n' for x in lines))
            f.flush()
            os.fsync(f.fileno())
    return [x['id'] for x in lines]


# ----------------------------------------------- who I am, what I have read

def own(name):
    return os.path.join(os.path.dirname(server.KEYS_FILE), name)


def own_read(name):
    try:
        with open(own(name), encoding='utf-8') as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def own_write(name, data):
    os.makedirs(os.path.dirname(own(name)), exist_ok=True)
    tmp = own(name) + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp, own(name))


def me():
    name = own_read('author.json').get('name')
    if isinstance(name, str) and name.strip():
        return {'name': name, 'git': False}
    name = git_line('config', 'user.name')
    if name:
        return {'name': name, 'git': True}
    try:
        return {'name': getpass.getuser(), 'git': False}
    except (KeyError, OSError):
        return {'name': 'me', 'git': False}


ID = re.compile(r'[0-9a-f]{16}')


def ids():
    """The numbers that stand for the reader: the own one, made with the first
    comment, and those of their other computers, which they said are theirs."""
    d = own_read('person.json')
    also = d.get('also') if isinstance(d.get('also'), list) else []
    return [x for x in [d.get('id'), *also] if isinstance(x, str) and ID.fullmatch(x)]


def my_id():
    """The reader's number, made once, from nothing but chance.  None where it
    cannot be kept: a comment is then known by its name, as before."""
    d = own_read('person.json')
    if isinstance(d.get('id'), str) and ID.fullmatch(d['id']):
        return d['id']
    d['id'] = secrets.token_hex(8)
    try:
        own_write('person.json', d)
    except OSError:
        return None
    return d['id']


def same_person(h, req):
    """Comments under the reader's name with other numbers are theirs too (they
    wrote them on another computer), or are not."""
    who, yes = req.get('who'), req.get('yes')
    if not isinstance(who, list) or not 0 < len(who) <= 200 or not all(isinstance(x, str) and ID.fullmatch(x) for x in who) or not isinstance(yes, bool):
        return h.send(400, {'error': 'expected numbers of persons'})
    my_id()
    d = own_read('person.json')
    also = [x for x in (d.get('also') if isinstance(d.get('also'), list) else []) if x not in who]
    d['also'] = also + who if yes else also
    try:
        own_write('person.json', d)
        return h.send(200, payload())
    except (OSError, ValueError) as e:
        return h.send(500, {'error': str(e)})


def paper_key():
    return os.path.realpath(os.path.join(server.PAPER, server.MAIN))


# ------------------------------------------------------------- requests

def comments(h, query):
    try:
        if query.get('have') and query['have'] == stamp():
            return h.send(200, {'same': True})
        return h.send(200, payload())
    except (OSError, ValueError) as e:
        return h.send(500, {'error': str(e)})


def add(h, req):
    events = req.get('events')
    try:
        if not isinstance(events, list) or not 0 < len(events) <= 2000:
            raise ValueError('expected events')
        if req.get('paper') != os.path.join(server.PAPER, server.MAIN):
            return h.send(409, {'error': 'another paper is open now'})
        events = [clean(e) for e in events]
        ids = append(events)
    except ValueError as e:
        return h.send(400, {'error': str(e)})
    except OSError as e:
        return h.send(500, {'error': f'could not write {NAME}: {e.strerror or e}'})
    try:
        rule = union_rule()
    except OSError:
        rule = False
    return h.send(200, payload(added=ids, rule=rule))


def who_am_i(h, req):
    if 'name' in req:
        name = req['name']
        if not isinstance(name, str) or len(name) > 100:
            return h.send(400, {'error': 'expected a name'})
        name = ' '.join(name.split())
        try:
            own_write('author.json', {'name': name} if name else {})
        except OSError as e:
            return h.send(500, {'error': str(e)})
    return h.send(200, {**me(), 'repo': in_git(), 'known': known()})


WORDS = re.compile(r'(?:\\[A-Za-z@]+\*?|\w+|[^\w\s])\s*|\s+')


def merge_words(mine, base, now):
    """merge3 word by word instead of line by line: a paragraph is often one
    line.  None when both changed the same words."""
    def lines(t):
        return ''.join(json.dumps(w) + '\n' for w in WORDS.findall(t))
    merged, _ = server.merge3(lines(mine), lines(base), lines(now))
    return None if merged is None else ''.join(json.loads(x) for x in merged.split('\n') if x)


def merge(h, req):
    texts = [req.get(k) for k in ('mine', 'base', 'now')]
    if not all(isinstance(t, str) and len(t) <= MAX for t in texts):
        return h.send(400, {'error': 'expected three texts'})
    try:
        return h.send(200, {'merged': merge_words(*texts)})
    except (OSError, RuntimeError) as e:
        return h.send(500, {'error': str(e)})


def read_mark(h, req):
    """The commit up to which the reader read, and the single changes since that
    were read (seen: names the page gives them).  With mark, a commit (the one
    the page showed; none: that of now) becomes that; with seen, the list."""
    marks = own_read('read.json')
    head = git_line('rev-parse', '--verify', 'HEAD')
    old = marks.get(paper_key())
    m = dict(old) if isinstance(old, dict) else {}
    if req.get('mark'):
        if not head:
            return h.send(400, {'error': 'the paper\'s folder has no Git commit to remember'})
        commit = req.get('commit') or head
        if not is_commit(commit):
            return h.send(400, {'error': 'expected a commit'})
        t = req.get('t')
        m = {'commit': commit, 't': t if type(t) is int else int(time.time())}
    if 'seen' in req:
        seen = req['seen']
        if not isinstance(seen, list) or len(seen) > 2000 or not all(isinstance(x, str) and len(x) <= 40 for x in seen):
            return h.send(400, {'error': 'expected a list'})
        m['seen'] = seen
    if m and m != old:
        marks[paper_key()] = m
        try:
            own_write('read.json', marks)
        except OSError as e:
            return h.send(500, {'error': str(e)})
    seen = m.get('seen') if isinstance(m.get('seen'), list) else []
    mark = {'commit': m['commit'], 't': m.get('t', 0)} if is_commit(m.get('commit')) else None
    new = sum(not c['own'] for c in log(mark['commit'] + '..HEAD', f':(exclude){NAME}')) if mark and mark['commit'] != head else 0
    return h.send(200, {'mark': mark, 'head': head, 'seen': seen, 'new': new, 'people': people(), 'known': known()})


def first_mark(commit):
    """Never marked as read, and changes of others come in: the list of what is
    new begins at the paper as it was here."""
    marks = own_read('read.json')
    old = marks.get(paper_key())
    if is_commit(commit) and not (isinstance(old, dict) and is_commit(old.get('commit'))):       # (none, or one the history no longer has)
        marks[paper_key()] = {'commit': commit, 't': int(time.time())}
        try:
            own_write('read.json', marks)
        except OSError:
            pass            # the changes are in; the list then asks where to begin


def people():
    """Who committed to the paper, the most frequent first: [{names, you, t,
    did}].  Commits from one address are one person, whatever name each has; the
    name used most comes first.  The address itself is not given."""
    ok, out, _ = git('log', '-n', '1000', '--format=%aN%x1f%aE%x1f%ct%x1f%s', 'HEAD', '--', '.')
    own, by = is_mine(), {}
    for row in out.split('\n') if ok else []:
        name, mail, t, did = (row.split('\x1f', 3) + [''] * 4)[:4]
        if not name.strip():
            continue
        p = by.setdefault(mail.strip().lower() or name, {'names': [], 'you': False, 't': int(t or 0), 'did': did[:200]})
        p['names'].append(' '.join(name.split()))
        p['you'] = p['you'] or own(name, mail)
    out = sorted(by.values(), key=lambda p: -len(p['names']))[:12]
    for p in out:
        p['names'] = sorted(set(p['names']), key=lambda n: (-p['names'].count(n), n))
    return out


def known():
    """What the reader said of the persons of this paper: names that are their
    own, pairs of names of one person, and names of somebody else."""
    d = own_read('persons.json').get(paper_key())
    d = d if isinstance(d, dict) else {}
    texts = lambda k: [x for x in d.get(k) or [] if isinstance(x, str)] if isinstance(d.get(k), list) else []
    pairs = d.get('same') if isinstance(d.get('same'), list) else []
    return {'own': texts('own'), 'apart': texts('apart'),
            'same': [p for p in pairs if isinstance(p, list) and len(p) == 2 and all(isinstance(x, str) for x in p)]}


def persons(h, req):
    """POST {name, is: {you} | {apart} | {same: name} | null}: who somebody is, kept for this paper."""
    name, what = req.get('name'), req.get('is')
    if not isinstance(name, str) or not 0 < len(name) <= 200 or not (what is None or isinstance(what, dict)) \
            or what and 'same' in what and (not isinstance(what['same'], str) or not 0 < len(what['same']) <= 200):
        return h.send(400, {'error': 'expected a name and who it is'})
    d = known()
    d = {'own': [n for n in d['own'] if n != name], 'apart': [n for n in d['apart'] if n != name], 'same': [p for p in d['same'] if p[0] != name]}
    if what and what.get('you'):
        d['own'].append(name)
    elif what and what.get('apart'):
        d['apart'].append(name)
    elif what and 'same' in what:
        d['same'].append([name, what['same']])
    try:
        own_write('persons.json', {**own_read('persons.json'), paper_key(): d})
    except OSError as e:
        return h.send(500, {'error': str(e)})
    return h.send(200, {'known': known(), 'people': people()})


def mine():
    """The names under which the reader comments and commits."""
    return {n for n in (me()['name'], git_line('config', 'user.name')) if n}


def is_mine():
    """A function (name, address) -> whether a commit is the reader's.  Two people
    may have one name: where Git knows the reader's address, it decides.  The
    addresses are compared here, and neither kept nor shown."""
    names, mail = mine(), git_line('config', 'user.email')
    if mail:
        m = re.search(r'<([^<>]*)>\s*$', git_line('check-mailmap', f'x <{mail}>'))      # (as .mailmap has it, like those of the log)
        mail = (m.group(1) if m else mail).lower()
    said = set(known()['own'])         # (names that the reader said are theirs too)
    return lambda name, address: name in said or (address.strip('<> ').lower() == mail if mail and address.strip('<> ') else name in names)


def log(span, *but):
    ok, out, _ = git('log', '-n', '300', '--format=%x1e%H%x1f%h%x1f%ct%x1f%aN%x1f%aE%x1f%s%x1f%b', span, '--', '.', *but)
    rows = [x.split('\x1f', 6) for x in out.split('\x1e') if x.count('\x1f') >= 6] if ok else []
    own = is_mine()
    return [{'hash': r[0], 'short': r[1], 't': int(r[2]), 'author': r[3], 'own': own(r[3], r[4]), 'subject': r[5], 'body': reason(r[6])} for r in rows]


def reason(body):
    """What a commit says under its first line, without the lines for programs."""
    kept = [x for x in body.split('\n') if not re.match(r'(?:Signed-off-by|Co-authored-by|Change-Id|Reviewed-by):', x, re.I)]
    return '\n'.join(kept).strip()[:4000]


def blame(*args, data=None):
    """[(commit, author)] of each line of a file."""
    ok, out, _ = git('blame', '--line-porcelain', *args, timeout=60, data=data)
    rows, commit, author = [], '', ''
    for x in out.split('\n') if ok else []:
        if x.startswith('\t'):
            rows.append((commit, author))
        elif re.match(r'[0-9a-f]{40} \d', x):
            commit = x[:40]
        elif x.startswith('author '):
            author = x[7:]
    return rows


def who(h, req):
    """Who wrote what is new since a commit.  files: {name: {text, blocks:
    [[first line, last line]], gone: [text]}}; the answer has, for each block
    and each deleted text, by: the authors ('' is the reader: a commit of their
    own, or what is not committed), and the commits, the newest first."""
    ref, files = req.get('ref'), req.get('files')
    if not is_commit(ref) or not isinstance(files, dict):
        return h.send(400, {'error': 'expected a commit and files'})
    commits = log(ref + '..HEAD')
    order = {c['hash']: i for i, c in enumerate(commits)}
    own = {c['hash'] for c in commits if c['own']}
    names = set(server.paper_files())

    def told(found):
        """Who, and by which commits, the newest first."""
        hashes = sorted({c for c, _ in found if c in order}, key=order.get)
        return {'by': sorted({'' if not c.strip('0') or c in own else a for c, a in found if not c.strip('0') or c in order}), 'commits': hashes}
    out = {}
    for name, f in files.items():
        if name not in names or not isinstance(f, dict) or not isinstance(f.get('text'), str):
            continue
        lines = blame('--contents', '-', '--', name, data=f['text']) if f.get('blocks') else []
        # (a file that is not in the last commit has no lines here)
        blocks = [told(lines[max(0, int(a) - 1):int(b)] if lines else [('', '')]) for a, b in f.get('blocks') or []]
        gone = []
        head = None
        for t in (f.get('gone') or [])[:80]:
            line = max(str(t).split('\n'), key=len).strip()
            if head is None:
                head = git('show', 'HEAD:./' + name)[1]
            if line and line in head:
                gone.append(told([('', '')]))
                continue
            a = git_line('log', '-1', '--format=%H%x1f%aN', '-S' + line, ref + '..HEAD', '--', name) if line else ''
            gone.append(told([tuple(a.split('\x1f', 1))] if a else []))
        out[name] = {'blocks': blocks, 'gone': gone}
    return h.send(200, {'commits': commits, 'files': out})


# ----------------------------------------------------- commits upstream

def rel(out):
    return [x for x in out.split('\0') if x]


def changed(span):
    ok, out, _ = git('diff', '--name-only', '-z', '--relative', '--no-renames', span, '--', '.')
    return rel(out) if ok else []


def dirty():
    """Files with changes that are not committed (new ones left out)."""
    ok, out, _ = git('diff', '--name-only', '-z', '--relative', 'HEAD', '--', '.')
    return rel(out) if ok else []


def comments_pending():
    """The files of the comments that are not committed: comments.jsonl, and
    .gitattributes when the only change in it is the line for them."""
    out = []
    if not os.path.exists(path()):
        return out
    if git_line('status', '--porcelain', '--', NAME):
        out.append(NAME)
    if git_line('status', '--porcelain', '--', '.gitattributes'):
        with open(os.path.join(server.PAPER, '.gitattributes'), encoding='utf-8', errors='replace') as f:
            now = f.read().split('\n')
        was = git('show', 'HEAD:./.gitattributes')[1].split('\n')
        if [x for x in now if x and x != RULE] == [x for x in was if x and x != RULE]:
            out.append('.gitattributes')
    return out


def forked():
    """The commit of theirs that this branch stands on, when they have replaced
    it since (amended or rebased, and pushed by force); else ''."""
    up = git_line('rev-parse', '--symbolic-full-name', '@{u}')
    old = git_line('merge-base', '--fork-point', up, 'HEAD') if up else ''
    return old if old and not git('merge-base', '--is-ancestor', old, '@{u}')[0] else ''


def base():
    """Where my changes and theirs part: a commit they withdrew is theirs too."""
    return forked() or git_line('merge-base', 'HEAD', '@{u}')


def under_way():
    d = git_line('rev-parse', '--absolute-git-dir')
    return bool(d) and any(os.path.exists(os.path.join(d, x)) for x in ('MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'))


def withdrawn():
    """The commits of the shared repository that were taken back there and are
    still in this branch: the next push would bring them again."""
    old = forked()
    return log(f'@{{u}}..{old}') if old else []


def status(**more):
    if not in_git():
        return {'repo': False, **more}
    up = git_line('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}')
    counts = git_line('rev-list', '--left-right', '--count', 'HEAD...@{u}').split() if up else []
    fetched = git_line('rev-parse', '--git-path', 'FETCH_HEAD')
    fetched = os.path.join(server.PAPER, fetched) if fetched else ''
    ignored = git('check-ignore', '-q', '--', NAME)[0]
    return {'repo': True, 'branch': git_line('rev-parse', '--abbrev-ref', 'HEAD'), 'upstream': up,
            'ahead': int(counts[0]) if len(counts) == 2 else 0, 'behind': int(counts[1]) if len(counts) == 2 else 0,
            'fetched': int(os.path.getmtime(fetched)) if fetched and os.path.exists(fetched) else None,
            'pending': [] if ignored else comments_pending(), 'ignored': ignored, 'dirty': dirty(),
            'outgoing': log('@{u}..HEAD') if up else [], **more}


def new_talk(ref):
    """The comments, suggestions and answers in a commit that are not here yet."""
    known, out = {e['id'] for e in load()[0]}, []
    for line in git('show', f'{ref}:./{NAME}')[1].lstrip('\ufeff').split('\n'):
        try:
            e = event(line)
            if e['id'] not in known and e['do'] in ('comment', 'suggest', 'reply'):      # not that one found its place again
                out.append(e)
        except (ValueError, KeyError, TypeError):
            pass
    return out


def incoming(h, req):
    """What a pull would bring: the commits, and each .tex file before and
    after with the author of each new line."""
    if not git_line('rev-parse', '--verify', '--quiet', '@{u}'):
        return h.send(400, {'error': 'this branch follows no branch of a remote'})
    start, up = base(), git_line('rev-parse', '@{u}')
    if not start:
        return h.send(400, {'error': 'the two branches have no commit in common'})
    names, files, others, talk = changed(f'{start}..{up}'), [], [], 0
    for n in names:
        if n == NAME:
            talk = len(new_talk(up))
        elif n.endswith('.tex') and len(files) < 80:
            files.append({'name': n, 'old': git('show', f'{start}:./{n}')[1], 'new': git('show', f'{up}:./{n}')[1],
                          'by': [None if c == start else a for c, a in incoming_blame(start, up, n)]})
        else:
            others.append(n)
    return h.send(200, {'commits': log('HEAD..@{u}'), 'files': files, 'others': others, 'comments': talk})


def incoming_blame(base, up, name):
    rows = blame(up, '--', name)
    new = set(git('rev-list', f'{base}..{up}')[1].split())
    return [(c if c in new else base, a) for c, a in rows]


GET = {'/api/coauthors/comments': comments}
POST = {'/api/coauthors/add': add, '/api/coauthors/me': who_am_i, '/api/coauthors/same': same_person, '/api/coauthors/persons': persons, '/api/coauthors/merge': merge,
        '/api/coauthors/read': read_mark, '/api/coauthors/who': who, '/api/coauthors/incoming': incoming}
