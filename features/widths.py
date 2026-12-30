"""What runs out of its column in the PDF: LaTeX says it only in its log.

runs(boxes, read) names each place by the figure, table or formula that is
there; used by the conversion to another class and by the Submission check.
"""
import re

import convert

FAR = 12        # pt: from here on it stands in the next column, or well in the margin
FLOAT = re.compile(r'\\begin\s*\{(figure|table|algorithm|algorithm2e|wrapfigure|wraptable)(\*?)\}')
FORMULA = re.compile(r'\\begin\s*\{((?:equation|align|gather|multline|eqnarray|flalign|displaymath|IEEEeqnarray)\*?)\}|(?<!\\)(\\\[|\$\$)')


def line_start(text, n):
    at = 0
    for _ in range(n - 1):
        at = text.find('\n', at) + 1
        if not at:
            return len(text)
    return at


def open_at(text, r, a, b):
    """The last environment of r that is open somewhere in text[a:b]."""
    last = None
    for m in r.finditer(text, 0, b):
        name = m.group(1)
        end = '\\end{' + name + (m.group(2) if r is FLOAT else '') + '}' if name else {'\\[': '\\]', '$$': '$$'}[m.group(2)]
        close = text.find(end, m.end())
        if close < 0 or close >= a:
            last = (m, close if close >= 0 else len(text))
    return last


def what(text, first, last):
    """('Figure “its caption”', whether it is a float of one column) for lines of a source."""
    a = line_start(text, first)
    b = line_start(text, last + 1)
    f = open_at(text, FLOAT, a, b)
    if f:
        m, end = f
        kind = {'wrapfigure': 'figure', 'wraptable': 'table', 'algorithm2e': 'algorithm'}.get(m.group(1), m.group(1)).capitalize()
        c = re.compile(r'\\caption(?:of\s*\{\w+\})?\*?\s*(?:\[[^\]]*\]\s*)?(?=\{)').search(text, m.end(), end)
        said = ''
        if c:
            try:
                said = convert.group(text, c.end())[0]
            except IndexError:
                pass
            said = re.sub(r'\\label\s*\{[^{}]*\}|(?<!\\)%.*|\\[A-Za-z]+\*?|[{}~]', ' ', said)
            said = re.sub(r'\s+', ' ', said).strip()
            said = said if len(said) <= 50 else said[:48].rsplit(' ', 1)[0] + '…'
        return kind + (f' “{said}”' if said else ''), not m.group(2) and not m.group(1).startswith('wrap')
    return ('A formula' if open_at(text, FORMULA, a, b) else ''), False


def runs(boxes, read, far=FAR):
    """[{what, file, line, pt, float}] of the boxes that run out by `far` or more, the widest of each place, in their order."""
    out = {}
    for b in boxes:
        m = re.match(r'([\d.]+)pt too wide', b['amount'] or '')
        if b['kind'] != 'overfull' or not m or float(m.group(1)) < far or not b['file'] or not b['from']:
            continue
        name, single = what(read(b['file']) or '', b['from'], b['to'] or b['from'])
        key = (b['file'], name or b['from'])
        x = out.setdefault(key, {'what': name, 'file': b['file'], 'line': b['from'], 'pt': 0, 'float': single})
        x['pt'] = max(x['pt'], round(float(m.group(1))))
    return list(out.values())


def two_columns(tex):
    m = re.search(r'(?m)^[^%\n]*?\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}', tex)
    if not m:
        return False
    given = [o.strip() for o in (m.group(1) or '').split(',')]
    if m.group(2).strip() == 'IEEEtran':
        return not {'onecolumn', 'draftcls', 'draftclsnofoot'} & set(given)
    return bool({'twocolumn', 'sigconf', 'sigplan'} & set(given))


def said(x, two):
    """One line for the author."""
    return (f'{x["what"] or "Text"} ({x["file"]}, line {x["line"]}) is {x["pt"]}pt too wide'
            + (f': {x["what"].split(" ")[0].lower()}* instead of {x["what"].split(" ")[0].lower()} gives it both columns' if two and x['float'] else ''))
