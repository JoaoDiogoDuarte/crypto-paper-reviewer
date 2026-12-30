"""Settings of one paper, kept in its .paper-editor/config.json: whether a save
tidies the LaTeX of what was written (house_rules.on_save: ask, always or
never), and the language of the spelling check (spell_lang)."""
import json
import os
import re

server = None
CHOICES = ('ask', 'always', 'never')


def keep(handler, change, answer):
    """config.json with change(data) made to it; the file keeps what else it has."""
    path = os.path.join(server.STATE, 'config.json')
    data = {}
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except FileNotFoundError:
        pass
    except (OSError, ValueError) as e:
        return handler.send(400, {'error': f'config.json cannot be read: {e}'})
    if not isinstance(data, dict):
        return handler.send(400, {'error': 'config.json is not a JSON object'})
    change(data)
    server.ensure_state()
    tmp = path + '.new'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write('\n')
    os.replace(tmp, path)
    change(server.CONFIG)
    return handler.send(200, answer)


def choose(handler, req):
    choice = req.get('on_save') if isinstance(req, dict) else None
    if choice not in CHOICES:
        return handler.send(400, {'error': 'on_save is ask, always or never'})

    def change(data):
        rules = data.get('house_rules')
        data['house_rules'] = {**(rules if isinstance(rules, dict) else {}), 'on_save': choice}
    return keep(handler, change, {'on_save': choice})


def paper_config(handler, req):
    lang = req.get('spell_lang')
    if not isinstance(lang, str) or not re.fullmatch(r'[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*', lang):
        return handler.send(400, {'error': 'spell_lang is a language such as en-GB'})
    return keep(handler, lambda data: data.__setitem__('spell_lang', lang), {'spell_lang': lang})


POST = {'/api/house_rules': choose, '/api/paper-config': paper_config}
