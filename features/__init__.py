"""Server parts of the features that live in files of their own.

Each module of this package may define
    GET  = {'/api/x': fn(handler, query)}     query: {name: first value}
    POST = {'/api/x': fn(handler, request)}   request: the JSON body, a dict
and answers with handler.send(status, body). The token of a POST is checked
before the function is called; a GET that changes something or starts a process
must be a POST instead. `server` in the module is the running server's module
(PAPER, MAIN, STATE, read, ...); read its names when called, since opening
another paper changes them.

static/features/*.js and *.css are put in the page after app.js, by name.
"""
import importlib
import os
import pkgutil

GET, POST = {}, {}


def load(server):
    for info in sorted(pkgutil.iter_modules(__path__), key=lambda m: m.name):
        mod = importlib.import_module(f'{__name__}.{info.name}')
        mod.server = server
        if hasattr(mod, 'setup'):     # once `server` is there
            mod.setup()
        for table, own in ((GET, getattr(mod, 'GET', {})), (POST, getattr(mod, 'POST', {}))):
            for path, fn in own.items():
                if path in table:
                    raise RuntimeError(f'{path}: two features answer it')
                table[path] = fn


def tags(static):
    """The <link> and <script> elements of static/features, in name order."""
    folder = os.path.join(static, 'features')
    names = sorted(os.listdir(folder)) if os.path.isdir(folder) else []
    return ''.join([f'<link rel="stylesheet" href="/static/features/{n}">\n' for n in names if n.endswith('.css')]
                   + [f'<script src="/static/features/{n}"></script>\n' for n in names if n.endswith('.js')])
