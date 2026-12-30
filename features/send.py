"""Sending the paper to the co-authors, and getting what they sent, through the
Git repository of the paper (static/features/send.js).

A send is one commit of the files the user ticked, with the reason they wrote,
and a push.  The server of the repository is asked first: when a co-author was
quicker, nothing is committed, and their commits are got first.  Nothing is
ever forced."""
import os
import re
import shutil
import tempfile
import time

from . import bothsides, coauthors, settle, textfiles
from .coauthors import NAME, base, changed, comments_pending, dirty, forked, git, git_line, in_git, log, rel, under_way

server = None

# new files that can belong to a paper; others are never offered
KINDS = ('.tex', '.bib', '.sty', '.cls', '.bst', '.png', '.jpg', '.jpeg', '.pdf', '.eps', '.svg', '.tikz', '.pgf', '.csv', '.dat')
ADDRESS = re.compile(r'(?:https?://|ssh://|file://|~?/|[\w.-]+@[\w.-]+:)[^\s]+')


def branch():
    return git_line('symbolic-ref', '--quiet', '--short', 'HEAD')


def follows():
    return git_line('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}')


def target():
    """(remote, branch there) that a send goes to, or None.  Without a branch
    that is followed: the one of the same name at origin, or at the only remote."""
    b = branch()
    if not b:
        return None
    remote, to = git_line('config', f'branch.{b}.remote'), git_line('config', f'branch.{b}.merge')
    remotes = git_line('remote').split('\n')
    if remote in remotes and to.startswith('refs/heads/'):
        return remote, to[len('refs/heads/'):]
    names = [r for r in remotes if r]
    if 'origin' in names or len(names) == 1:
        return ('origin' if 'origin' in names else names[0]), b
    return None


def reason_of(err):
    """What went wrong with the server, from the words of Git."""
    for state, words in (
            ('password', r'Authentication failed|could not read (?:Username|Password)|Permission denied|terminal prompts disabled|access denied|Host key verification failed|error: 40[13]\b'),
            ('behind', r'non-fast-forward|\(fetch first\)|cannot lock ref'),
            ('missing', r'not found|does not appear to be a git repository|does not exist'),
            ('offline', r'Could not resolve|Could ?n.t connect|unable to connect|Failed to connect|Connection (?:refused|timed out|reset|closed)|Network is unreachable|No route to host|took longer|timed out|unable to access')):
        if re.search(words, err, re.I):
            return state
    return 'refused'


def failure(err):
    if err == coauthors.STOPPED:
        return {'state': 'stopped'}
    return {'state': reason_of(err), 'detail': err[-600:]}


# ------------------------------------------------------- what would be sent

def start():
    """The commit the co-authors have: where this branch left theirs."""
    return git_line('merge-base', 'HEAD', '@{u}') if follows() else ''


def lines(ref, name):
    """The lines of a file, as it is now, that differ from the commit."""
    out = []
    for m in re.finditer(r'^@@ -\S+ \+(\d+)(?:,(\d+))? @@', git('diff', '-U0', '--no-color', '--no-ext-diff', ref, '--', name)[1], re.M):
        a, n = int(m[1]), int(m[2] if m[2] is not None else 1)
        out.append([a, a + max(n, 1) - 1])
    return out[:400]


def new_files():
    """Files Git does not have yet, and whether the paper reads them."""
    ok, out, _ = git('ls-files', '--others', '--exclude-standard', '-z', '--', '.')
    own = os.path.splitext(server.MAIN)[0] + '.pdf'
    names = [n for n in rel(out) if ok and n != own and (n == '.gitignore' or n.lower().endswith(KINDS) and not any(p.startswith('.') for p in n.split('/')))]
    if not names:
        return []
    text = '\n'.join(server.read_path(os.path.join(server.PAPER, n)) for n in server.source_files() if n.endswith('.tex'))
    said = {x.strip() for m in re.finditer(r'\{([^{}]{1,300})\}', text) for x in m[1].split(',')}
    said |= {os.path.basename(x) for x in said}

    def used(n):
        return n in (server.MAIN, '.gitignore') or bool({n, os.path.splitext(n)[0], os.path.basename(n), os.path.splitext(os.path.basename(n))[0]} & said)
    return [{'name': n, 'state': 'new', 'used': used(n), 'lines': []} for n in names[:200]]


def files():
    ref = 'HEAD' if git_line('rev-parse', '--verify', '--quiet', 'HEAD') else ''
    since, out = start() or ref, []
    skip = set(comments_pending()) | {NAME}
    for n in dirty() if ref else []:
        if n not in skip:
            there = os.path.exists(os.path.join(server.PAPER, n))
            out.append({'name': n, 'state': 'changed' if there else 'gone', 'used': True, 'lines': lines(since, n) if there and n.endswith('.tex') else []})
    return out + [f for f in new_files() if f['name'] not in skip]


def state(**more):
    if not in_git():
        return {'repo': False, 'files': [], **more}
    at, head = target(), bool(git_line('rev-parse', '--verify', '--quiet', 'HEAD'))
    out = coauthors.status()
    if not head:
        out.update(ahead=0, behind=0, outgoing=[])
    elif not out['upstream']:
        out['outgoing'] = log('HEAD')
        out['ahead'] = len(out['outgoing'])
    return {**out, 'branch': branch(), 'to': '/'.join(at) if at else '', 'busy': under_way(), 'files': files(), 'signs': bothsides.half_done() if head else [],
            'withdrawn': coauthors.withdrawn() if head and out['upstream'] else [],
            'coming': log('HEAD..@{u}')[:30] if out['behind'] else [],
            'talk': [{'by': str(e.get('by', '')), 't': e.get('t'), 'do': e['do'], 'text': str(e.get('text') or e.get('new') or '')[:300]} for e in coauthors.new_talk('@{u}')[:100]] if out['behind'] else [], **more}


def status(h, req):
    try:
        return h.send(200, state())
    except (OSError, ValueError) as e:
        return h.send(500, {'error': str(e)})


# ------------------------------------------------------- the server is asked

def look():
    """Fetch.  None, or what stopped it."""
    at, begun = target(), time.monotonic()
    if not at:
        return {'state': 'alone'}
    ok, _, err = git('fetch', '--quiet', at[0], timeout=60)
    if not ok:
        return failure(err)
    now = renamed(*at) if follows() else ''
    if coauthors.STOP['at'] > begun:
        return {'state': 'stopped'}
    if now:
        return {'state': 'renamed', 'detail': now}
    if not follows() and git_line('rev-parse', '--verify', '--quiet', f'refs/remotes/{at[0]}/{at[1]}') and git_line('rev-parse', '--verify', '--quiet', 'HEAD'):
        if not git_line('merge-base', 'HEAD', f'{at[0]}/{at[1]}'):
            return {'state': 'other'}
        git('branch', '--quiet', '--set-upstream-to', f'{at[0]}/{at[1]}')
    return None


def renamed(remote, to):
    """The branch the others are on, when the one this paper follows is no
    longer on the server and it has another main branch with the same history."""
    ok, out, _ = git('ls-remote', '--symref', remote, 'HEAD', f'refs/heads/{to}', timeout=60)
    head = re.search(r'^ref: refs/heads/(\S+)\s+HEAD$', out, re.M)
    heads = [head[1]] if head else []
    if not ok or re.search(rf'\trefs/heads/{re.escape(to)}$', out, re.M):
        return ''
    if not heads or not git_line('rev-parse', '--verify', '--quiet', f'refs/remotes/{remote}/{heads[0]}'):
        # its HEAD still names the old branch: the only other one
        heads = re.findall(r'\trefs/heads/(\S+)$', git('ls-remote', '--heads', remote, timeout=60)[1], re.M)
    if len(heads) != 1 or not git_line('merge-base', 'HEAD', f'refs/remotes/{remote}/{heads[0]}'):
        return ''
    return heads[0]


def follow(h, req):
    """Go over to the branch the others are on now."""
    with server.PROJECT_LOCK:
        at = target()
        now = renamed(*at) if at and follows() else ''
        if not now or req.get('branch') != now:
            return h.send(200, state(**(look() or {'state': 'looked'})))
        ok, _, err = git('branch', '--quiet', '--set-upstream-to', f'{at[0]}/{now}')
    return h.send(200, state(**(look() or {'state': 'looked'}) if ok else {'state': 'refused', 'detail': err[-600:]}))


def stop(h, req):
    return h.send(200, {'stopped': coauthors.stop_asking()})


def fetch(h, req):
    return h.send(200, state(**(look() or {'state': 'looked'})))


def send(h, req):
    names, why = req.get('files'), req.get('why')
    if not isinstance(names, list) or not all(isinstance(n, str) for n in names) or not isinstance(why, str) or len(why) > 20000:
        return h.send(400, {'error': 'expected the names of the files and the reason'})
    if in_git() and under_way():
        return h.send(200, state(state='busy'))
    bad = look()
    if bad:
        return h.send(200, state(**bad))
    with server.PROJECT_LOCK:
        now = state()
        if now['signs']:
            return h.send(200, {**now, 'state': 'signs'})
        if now['behind']:
            return h.send(200, {**now, 'state': 'behind'})
        if now['withdrawn'] and req.get('again') != [x['hash'] for x in now['withdrawn']]:
            return h.send(200, {**now, 'state': 'withdrawn'})
        offered = {f['name']: f for f in now['files']}
        names = [n for n in dict.fromkeys(names) if n in offered]
        paths = names + now['pending']
        bothsides.let_go()
        if paths:
            why = why.replace('\r\n', '\n').strip() or ('Changes to ' + ', '.join(names) if names else 'Comments on the paper')
            bad = commit(paths, [n for n in paths if n in now['pending'] or offered[n]['state'] == 'new'], why)
            if bad:
                return h.send(200, state(**bad))
    if not paths and not now['ahead']:
        return h.send(200, state(state='nothing'))
    remote, to = target()
    ok, out, err = git('push', '--quiet', '--set-upstream', remote, f'HEAD:refs/heads/{to}', timeout=90)
    if not ok:
        bad = failure(err or out.strip())
        if bad['state'] == 'behind':
            bad = look() or bad
        return h.send(200, state(**{**bad, 'kept': True}))
    return h.send(200, state(state='sent'))


def commit(paths, new, why):
    """These files alone, whatever else is staged.  None, or what stopped it."""
    ok, _, err = git('add', '--', *new) if new else (True, '', '')
    if ok:
        ok, out, err = git('commit', '--quiet', '--cleanup=whitespace', '-F', '-', '--', *paths, timeout=60, data=why + '\n')
        err = err or out.strip()
    if ok:
        return None
    if new:
        git('rm', '--cached', '--quiet', '--ignore-unmatch', '--', *[n for n in new if not git('cat-file', '-e', f'HEAD:./{n}')[0]])
    return {'state': 'identity' if re.search(r'tell me who you are|empty ident|user\.email', err) else 'commit', 'detail': err[-600:]}


# ------------------------------------------------------- getting theirs

def show(ref, name):
    """The text of a file in a commit, or None: not there, or not UTF-8."""
    ok, out, _ = git('show', f'{ref}:./{name}')
    return out if ok else None


def disk(name):
    try:
        return textfiles.read(os.path.join(server.PAPER, name))
    except OSError:
        return None


def write(name, text):
    textfiles.write(os.path.join(server.PAPER, name), text)


def untracked(names):
    return {n for n in rel(git('ls-files', '--others', '--exclude-standard', '-z', '--', '.')[1]) if n in names}


def carried(names, start):
    """{file: text}: where Git puts my changes in files that they renamed, by
    a merge that writes no file and moves no branch.  None when it cannot."""
    d = tempfile.mkdtemp()
    try:
        mine = {'GIT_INDEX_FILE': os.path.join(d, 'index')}
        if not git('read-tree', 'HEAD', more=mine)[0] or not git('update-index', '--', *names, more=mine)[0]:
            return None
        tree = git('write-tree', more=mine)[1].strip()
        me = [x for k in ('AUTHOR', 'COMMITTER') for x in ((f'GIT_{k}_NAME', 'me'), (f'GIT_{k}_EMAIL', 'me@localhost'))]
        tip = git('commit-tree', tree, '-p', 'HEAD', '-m', 'mine', more=dict(me))[1].strip()
        got = []
        for t in ('HEAD', tip):
            ok, out, _ = git('merge-tree', '--write-tree', '--name-only', f'--merge-base={start}', t, '@{u}', timeout=60)
            if not ok:
                return None
            got.append(out.split('\n')[0].strip())
    finally:
        shutil.rmtree(d, ignore_errors=True)
    ok, out, _ = git('diff', '--name-only', '-z', '--relative', '--no-renames', *got, '--', '.')
    texts = {n: show(got[1], n) for n in rel(out)} if ok else {}
    return texts if texts and None not in texts.values() else None


def pull(h, req):
    """Merge what was fetched, with the changes here that are saved and not
    committed put on top.  Where both changed the same lines, nothing is done:
    the paper never has Git's conflict marks in it.  settled: {file: {text, mine,
    theirs}}, the text the author made of the two versions with these hashes.
    aside: my file stays beside theirs where the two cannot be put together."""
    given = req.get('settled') if isinstance(req.get('settled'), dict) else {}
    with server.PROJECT_LOCK:
        if under_way():
            return h.send(200, state(state='busy'))
        if not follows():
            return h.send(400, {'error': 'this branch follows no branch of a remote'})
        if bothsides.half_done():
            return h.send(200, state(state='signs'))
        bothsides.let_go()
        start, old = base(), forked()
        if not start:
            return h.send(200, state(state='begun'))
        coming, was = set(changed(start + '..@{u}')), git_line('rev-parse', '--verify', 'HEAD')
        if NAME in coming and comments_pending():
            bad = commit(comments_pending(), comments_pending(), 'Comments on the paper')
            if bad:
                return h.send(200, state(**bad))
        staged = set(rel(git('diff', '--cached', '--name-only', '-z', '--relative', '--', '.')[1]))
        unstaged = set(rel(git('diff', '--name-only', '-z', '--relative', '--', '.')[1]))
        both, clash = sorted(coming & set(dirty())), []
        mine, merged, settled, theirs_of = {}, {}, {}, {}
        batch = req.get('batch') or settle.secrets.token_hex(6)
        asked = bothsides.Asked(start, coming, req.get('answers'), batch, settled)
        if asked.ask:
            return h.send(200, state(state='ask', ask=asked.ask))
        coming, both = coming - set(asked.final), [n for n in both if n not in asked.final]
        for n, x in given.items():
            here, there = disk(n) if n in coming else None, show('@{u}', n)
            if here is None or there is None or not isinstance(x, dict) or not isinstance(x.get('text'), str) \
                    or [x.get('mine'), x.get('theirs')] != [server.sha(here), server.sha(there)]:
                clash.append(n)        # it changed since: looked at again
            else:
                settled[n], mine[n], theirs_of[n] = x['text'], here, there
        if clash:
            return h.send(200, state(state='clash', clash=clash))
        # changed there and here, committed or not: all that has to be settled is asked at once
        for n in sorted(coming & (set(changed(f'{start}..HEAD')) | set(both)) - set(settled) - {NAME}):
            texts = [disk(n), show(start, n), show('@{u}', n)]
            if None not in texts and server.merge3(*texts)[0] is None:
                clash.append(n)
        # a file they renamed or took out, with words here that are in no commit;
        # and a new file of the same name on both sides
        away = [n for n in both if n not in staged & unstaged and show('@{u}', n) is None and show('HEAD', n) is not None and disk(n) is not None]
        put, keep, fresh = (carried(away, start) if away else {}), [], untracked(coming)
        if put is None or set(put) & (set(both) | fresh | set(asked.final)):
            put, keep = {}, []
            for n in away:
                whole = show('HEAD', n).strip()
                into = [c for c in sorted(coming - set(both) - fresh) if c.endswith('.tex') and whole and (put.get(c) or show('@{u}', c) or '').count(whole) == 1]
                if len(into) == 1:       # its text stands in another file now
                    put[into[0]] = (put.get(into[0]) or show('@{u}', into[0])).replace(whole, disk(n).strip())
                else:
                    keep.append(n)
        if not req.get('aside') and (keep or fresh):
            return h.send(200, state(state='both', detail=(keep or sorted(fresh))[0], how='away' if keep else 'new'))
        both = [n for n in both if n not in away]
        for n in both:
            mine[n], texts = disk(n), [show(r, n) for r in ('HEAD', start, '@{u}')]
            if n in settled and n not in staged & unstaged:
                merged[n] = settled[n]
                continue
            if mine[n] is None or None in texts or n in staged & unstaged:
                return h.send(200, state(state='both', detail=n))
            theirs = server.merge3(*texts)[0]
            merged[n] = server.merge3(mine[n], texts[0], theirs)[0] if theirs is not None else None
            if merged[n] is None:
                clash.append(n)
        if clash:
            return h.send(200, state(state='clash', clash=sorted(set(clash))))
        # kept in History before anything is written
        together = settle.secrets.token_hex(6)
        asked.record()
        for n in settled:
            settle.keep(together, n, mine[n], theirs_of[n], str(req.get('who') or '')[:80])
            server.history_record(batch, n, mine[n], settled[n])
        for n in both:
            if n not in settled:
                server.history_record(batch, n, mine[n], merged[n])
        # those with commits on both sides: what was settled is in the merge
        inside = [n for n in settled if show('HEAD', n) != show(start, n)]
        for n in away:
            mine[n] = disk(n)
            server.history_record(batch, n, mine[n], show('HEAD', n))
        moved = {n: bothsides.beside(n) for n in fresh}
        for n, to in moved.items():
            os.rename(os.path.join(server.PAPER, n), os.path.join(server.PAPER, to))
        asked.away()
        ok, out, err = git('checkout', '--quiet', 'HEAD', '--', *both, *away) if both or away else (True, '', '')
        if ok and old:      # what they withdrew goes; my own commits stand on theirs
            held = inside or asked.inside
            ok, out, err = git('rebase', '--quiet', '--autostash', *(['-X', 'theirs'] if held else []), '--onto', '@{u}', old, timeout=120)
            if not ok and under_way():
                git('rebase', '--abort')
            if ok and held:       # what was settled, on top: no merge, which would keep the withdrawn commit
                for n in inside:
                    write(n, settled[n])
                ok, out, err = git('add', '--', *inside) if inside else (True, '', '')
                if ok:
                    ok, out, err = asked.commit()
                if ok and not git('diff', '--cached', '--quiet')[0]:
                    ok, out, err = git('commit', '--quiet', '-m', 'Put together with the changes of the co-authors', '--', *inside, *asked.inside, timeout=60)
                if not ok:
                    # back, with every other file that is changed here left as it is
                    git('reset', '--quiet')
                    git('checkout', '--quiet', 'HEAD', '--', *[n for n in [*inside, *asked.inside] if git('cat-file', '-e', f'HEAD:./{n}')[0]])
                    git('reset', '--quiet', '--keep', was)
        elif ok:
            ok, out, err = git('merge', '--no-edit', '--quiet', *(['--no-commit', '--no-ff'] if inside or asked.inside else []), '@{u}', timeout=120)
        if (inside or asked.inside) and under_way() and not set(bothsides.unmerged()) - set(inside) - set(asked.inside):
            for n in inside:
                write(n, settled[n])
            ok, out, err = git('add', '--', *inside) if inside else (True, '', '')
            if ok:
                ok, out, err = asked.commit()
            if ok:
                ok, out, err = git('commit', '--no-edit', '--quiet', timeout=60)
        if not ok:
            clash = rel(git('diff', '--name-only', '-z', '--relative', '--diff-filter=U')[1])
            if under_way():
                git('merge', '--abort')
        asked.end(ok)
        for n in both:
            write(n, merged[n] if ok else mine[n])
        for n in away if not ok else keep:
            write(n, mine[n])
        for n, text in put.items() if ok else ():
            now = disk(n)
            if now is not None and '\r\n' in now and '\r\n' not in text:
                text = text.replace('\n', '\r\n')
            server.history_record(batch, n, now or '', text)
            write(n, text)
        for n, to in moved.items():
            if not ok:
                os.rename(os.path.join(server.PAPER, to), os.path.join(server.PAPER, n))
        for n in set(settled) - set(both) if ok else ():
            write(n, settled[n])
        if clash:
            return h.send(200, state(state='clash', clash=clash))
        if not ok:
            return h.send(200, state(state='merge', detail=(err or out.strip())[-600:]))
    coauthors.first_mark(was)
    return h.send(200, state(state='got', twice=asked.twice, aside=sorted(asked.aside)))


# ------------------------------------------------------- a repository to share

def link(h, req):
    """The address of an empty repository, or of the one this paper came from."""
    url = str(req.get('url') or '').strip()
    if not ADDRESS.fullmatch(url) or len(url) > 500:
        return h.send(400, {'error': 'That is not the address of a repository. It looks like https://github.com/ana/paper.git or git@github.com:ana/paper.git.'})
    if url.startswith('~'):
        url = os.path.expanduser(url)
    with server.PROJECT_LOCK:
        if in_git() and target():
            return h.send(409, {'error': 'The paper has a shared repository already.'})
        made = not in_git()
        if not made and 'origin' in git_line('remote').split('\n'):
            return h.send(409, {'error': 'The repository has a remote named origin already.'})
        if not made and not branch():
            return h.send(409, {'error': 'No branch is checked out in this repository. Choose one in a terminal first.'})
        ok, out, err = git('ls-remote', '--symref', '--', url, timeout=60)      # before anything is made here
        if not ok:
            return h.send(200, state(**failure(err)))
        head = re.search(r'^ref: refs/heads/(\S+)\s+HEAD$', out, re.M)
        refs = re.findall(r'\trefs/heads/(\S+)$', out, re.M)
        if refs and (made or not git_line('rev-parse', '--verify', '--quiet', 'HEAD')):
            return h.send(200, state(state='other'))
        if made:
            ok, _, err = git('init', '--quiet', '-b', 'main')
            if not ok:
                return h.send(500, {'error': 'Git could not make a repository: ' + err})
            if not os.path.exists(os.path.join(server.PAPER, '.gitignore')):
                write('.gitignore', server.NEW_GITIGNORE)
        ok, _, err = git('remote', 'add', 'origin', url)
        if ok and refs:
            ok, _, err = git('fetch', '--quiet', 'origin', timeout=60)
            b = next((b for b in dict.fromkeys([branch(), head and head[1]]) if b in refs and ok and git_line('merge-base', 'HEAD', f'origin/{b}')), None)
            if ok and not b:
                git('remote', 'remove', 'origin')
                return h.send(200, state(state='other'))
            if ok:
                git('branch', '--quiet', '--set-upstream-to', f'origin/{b}')
        if not ok:
            return h.send(500, {'error': 'Git could not keep the address: ' + err})
    return h.send(200, state(state='linked'))


POST = {'/api/coauthors/status': status, '/api/coauthors/fetch': fetch, '/api/coauthors/send': send,
        '/api/coauthors/pull': pull, '/api/coauthors/link': link,
        '/api/coauthors/follow': follow, '/api/coauthors/stop-asking': stop}
