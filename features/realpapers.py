"""Papers from other people: what their folder may run.

make runs any command of a Makefile, latexmk runs a latexmkrc of the folder as
a Perl program, and a .paper-editor.json can name a build command or an editor
to start.  A paper that was downloaded brings all of these with it, so they
run only once the user has allowed them, one answer for each folder.  Until
then, and after a no, the paper is built by plain latexmk with the user's own
latexmkrc.  The answers are kept beside the list of recent papers, never in
the folder, which could bring its own answer.
"""
import json
import os
import re

server = None            # the running server's module, set by features.load
RC = ('latexmkrc', '.latexmkrc')
SHOWN = 20000            # characters of a file shown in the question


def _file():
    return os.path.join(os.path.dirname(server.RECENT_FILE), 'trusted.json')


def _answers():
    try:
        with open(_file(), encoding='utf-8') as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _configs():
    """The settings files that came with the folder (not a --state elsewhere)."""
    s = server
    main = os.path.dirname(os.path.join(s.PAPER, s.MAIN))
    out = [os.path.join(main, '.paper-editor.json')]
    if os.path.normpath(s.STATE) == os.path.normpath(os.path.join(main, '.paper-editor')):
        out.append(os.path.join(s.STATE, 'config.json'))
    return out


def recipes():
    """What the folder would run: [{name, text}]."""
    out = []

    def add(name, text):
        out.append({'name': name, 'text': text[:SHOWN] + ('\n…' if len(text) > SHOWN else '')})
    for name in ('Makefile', *RC, *server.LATEXINDENT_SETTINGS):
        path = os.path.join(server.PAPER, name)
        if os.path.isfile(path):
            add(name, server.read_path(path))
    for path in _configs():
        try:
            with open(path, encoding='utf-8') as f:
                data = json.load(f)
        except (OSError, ValueError):
            continue
        own = {k: data[k] for k in ('build', 'external_editor') if isinstance(data, dict) and data.get(k)}
        if own:
            add(os.path.relpath(path, server.PAPER), json.dumps(own, indent=2))
    return out


def shipped_config():
    """Whether the build command or the editor is set by a file of the folder."""
    names = {r['name'] for r in recipes()}
    return any(os.path.relpath(p, server.PAPER) in names for p in _configs())


def answer(found=None):
    """True or False as the user answered; None: not asked, or the folder has
    something to run now that it did not have then."""
    a = _answers().get(os.path.realpath(server.PAPER))
    if not isinstance(a, dict) or not isinstance(a.get('use'), bool):
        return None
    names = {r['name'] for r in (recipes() if found is None else found)}
    return a['use'] if names <= set(a.get('files') or []) else None


def allowed():
    return answer() is True


def undecided():
    found = recipes()
    return bool(found) and answer(found) is None


def latexmk_args():
    """Arguments that keep latexmk from running the folder's latexmkrc; the
    user's own is still read."""
    if allowed() or not any(os.path.isfile(os.path.join(server.PAPER, n)) for n in RC):
        return []
    home = os.path.expanduser('~')
    config = os.environ.get('XDG_CONFIG_HOME') or os.path.join(home, '.config')
    own = next((p for p in (os.path.join(config, 'latexmk', 'latexmkrc'), os.path.join(home, '.latexmkrc')) if os.path.isfile(p)), None)
    return ['-norc', *(['-r', own] if own else [])]


def get(handler, query):
    found = recipes()
    handler.send(200, {'folder': server.PAPER, 'files': found, 'use': answer(found)})


def post(handler, request):
    use = request.get('use') if isinstance(request, dict) else None
    if not isinstance(use, bool):
        return handler.send(400, {'error': 'expected {"use": true or false}'})
    # the answer is for what was shown, not for a file that came since
    found = {r['name'] for r in recipes()}
    shown = request.get('files')
    if not isinstance(shown, list) or not found <= {str(n) for n in shown}:
        return handler.send(409, {'error': 'the folder has changed: look again'})
    data = _answers()
    data[os.path.realpath(server.PAPER)] = {'use': use, 'files': sorted(found)}
    path = _file()
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path + '.tmp', 'w', encoding='utf-8') as f:
            json.dump(data, f, indent=1)
        os.replace(path + '.tmp', path)
    except OSError as e:
        return handler.send(500, {'error': f'could not keep the answer: {e.strerror or e}'})
    server.BUILDER.request()
    handler.send(200, {'use': use})


GET = {'/api/trust': get}
POST = {'/api/trust': post}
