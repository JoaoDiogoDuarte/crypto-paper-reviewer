"""Reading aloud, what one paper is asked and told: how its macros are said
(speech.macros in its .paper-editor/config.json), and whether its text may go
to an online voice.  That answer is the user's and not the paper's, so it is
kept with the user's own settings and never in the folder."""
import json
import os
import re

server = None
ONLINE = {'azure': 'Microsoft', 'edge': 'Microsoft', 'google': 'Google'}      # the engines that get the text sent
PLACES = ('Microsoft', 'Google', 'the maker of the browser')
WORDS = 300              # characters of the words of one macro


def _file():
    return os.path.join(os.path.dirname(server.RECENT_FILE), 'online-voices.json')


def _answers():
    try:
        with open(_file(), encoding='utf-8') as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _paper():
    return os.path.realpath(os.path.join(server.PAPER, server.MAIN))


def allowed():
    """Where the text of this paper may go: ['Microsoft']."""
    a = _answers().get(_paper())
    return [p for p in PLACES if p in a] if isinstance(a, list) else []


def refused(query):
    """Why /api/tts does not read this: the user did not say yes.  A phrase
    typed in Settings (try=1) is not the paper's."""
    to = ONLINE.get(query.get('engine', [''])[0])
    if not to or query.get('try') == ['1'] or to in allowed():
        return ''
    return f'the text of this paper may not be sent to {to}'


def online(handler, req):
    to, allow = req.get('to'), req.get('allow')
    if to not in PLACES or not isinstance(allow, bool):
        return handler.send(400, {'error': 'to is a place and allow is true or false'})
    data, here = _answers(), [p for p in allowed() if p != to]
    if allow:
        here.append(to)
    data.pop(_paper(), None)
    if here:
        data[_paper()] = here
    os.makedirs(os.path.dirname(_file()), exist_ok=True)
    tmp = _file() + '.new'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp, _file())
    return handler.send(200, {'online': allowed()})


def macro(handler, req):
    """The words of one macro; empty words: as the rules say it."""
    name, words = req.get('name'), req.get('words')
    if not isinstance(name, str) or not re.fullmatch(r'\\[A-Za-z@]+', name) or not isinstance(words, str) or len(words) > WORDS:
        return handler.send(400, {'error': 'name is a macro and words are what is said'})
    words = ' '.join(words.split())

    def change(data):
        speech = data.get('speech') if isinstance(data.get('speech'), dict) else {}
        macros = dict(speech['macros']) if isinstance(speech.get('macros'), dict) else {}
        macros.pop(name, None)
        if words:
            macros[name] = words
        data['speech'] = {**speech, 'macros': macros}
        if not macros:
            del data['speech']['macros']
        if not data['speech']:
            del data['speech']
    return server.features.houserules.keep(handler, change, {'name': name, 'words': words})


POST = {'/api/speech-macro': macro, '/api/speech-online': online}
