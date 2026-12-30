"""The links, the outline and the page labels of a PDF, read from the file
itself: poppler's tools print the text and draw the pages, and leave these out.

A small reader, for files that LaTeX and its like write.  It reads the objects
one after the other (no xref table is trusted), those in compressed object
streams too.  A PDF is untrusted: sizes, depths and time are bounded, and
whatever does not parse is left out, so the answer is at worst empty.
"""
import re
import time
import zlib

SPACE = b' \t\r\n\x0c\x00'
DELIM = b'()<>[]{}/%'
OBJ = re.compile(rb'(?<![0-9])(\d{1,10})[ \t\r\n]+(\d{1,5})[ \t\r\n]+obj\b')
NUM = re.compile(rb'[+-]?(?:\d+\.?\d*|\.\d+)')
REF = re.compile(rb'(\d{1,10})[ \t\r\n]+(\d{1,5})[ \t\r\n]+R(?![A-Za-z0-9])')
ESC = {0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12}


class Name(str):
    pass


class Ref(int):
    pass


class Bad(Exception):
    pass


def skip(b, i):
    while i < len(b):
        c = b[i]
        if c in SPACE:
            i += 1
        elif c == 0x25:         # a comment
            while i < len(b) and b[i] not in b'\r\n':
                i += 1
        else:
            break
    return i


def parse(b, i, depth=0):
    """(value, where it ends) of the object that starts at i."""
    if depth > 40:
        raise Bad('too deep')
    i = skip(b, i)
    if i >= len(b):
        raise Bad('end')
    c = b[i:i + 1]
    if b[i:i + 2] == b'<<':
        out, i = {}, i + 2
        while True:
            i = skip(b, i)
            if b[i:i + 2] == b'>>':
                return out, i + 2
            k, i = parse(b, i, depth + 1)
            if not isinstance(k, Name):
                raise Bad('key')
            out[str(k)], i = parse(b, i, depth + 1)
    if c == b'[':
        out, i = [], i + 1
        while True:
            i = skip(b, i)
            if b[i:i + 1] == b']':
                return out, i + 1
            v, i = parse(b, i, depth + 1)
            out.append(v)
    if c == b'/':
        j = i + 1
        while j < len(b) and b[j] not in SPACE and b[j] not in DELIM:
            j += 1
        raw = re.sub(rb'#([0-9A-Fa-f]{2})', lambda m: bytes([int(m[1], 16)]), b[i + 1:j])
        return Name(raw.decode('latin-1')), j
    if c == b'(':
        return string(b, i + 1)
    if c == b'<':
        j = b.find(b'>', i)
        if j < 0:
            raise Bad('hex')
        h = re.sub(rb'[^0-9A-Fa-f]', b'', b[i + 1:j])
        return bytes.fromhex((h + b'0' * (len(h) % 2)).decode()), j + 1
    m = REF.match(b, i)
    if m:
        return Ref(int(m[1])), m.end()
    m = NUM.match(b, i)
    if m:
        return float(m[0]) if b'.' in m[0] else int(m[0]), m.end()
    for word, v in ((b'true', True), (b'false', False), (b'null', None)):
        if b.startswith(word, i):
            return v, i + len(word)
    raise Bad('token')


def string(b, i):
    out, open_ = bytearray(), 1
    while i < len(b):
        c = b[i]
        if c == 0x5c and i + 1 < len(b):
            i += 1
            c = b[i]
            m = re.compile(rb'[0-7]{1,3}').match(b, i)
            if m:
                out.append(int(m[0], 8) & 255)
                i = m.end()
                continue
            if c in b'\r\n':     # the string goes on on the next line
                i += 2 if b[i:i + 2] == b'\r\n' else 1
                continue
            out.append(ESC.get(c, c))
        elif c == 0x28:
            open_ += 1
            out.append(c)
        elif c == 0x29:
            open_ -= 1
            if not open_:
                return bytes(out), i + 1
            out.append(c)
        else:
            out.append(c)
        i += 1
    raise Bad('string')


def text(s):
    """A text string of the PDF as a str, one line."""
    if not isinstance(s, bytes):
        return ''
    if s[:2] in (b'\xfe\xff', b'\xff\xfe'):
        t = s.decode('utf-16', 'replace')
    elif s[:3] == b'\xef\xbb\xbf':
        t = s[3:].decode('utf-8', 'replace')
    else:
        t = s.decode('latin-1')
    return ' '.join(''.join(c if c.isprintable() else ' ' for c in t).split())


class Pdf:
    def __init__(self, data, seconds=6):
        self.data, self.end = data, time.monotonic() + seconds
        self.objs, self.budget = {}, 300 << 20
        self.root = self.info = None
        self.encrypted = False
        packed, i = [], 0
        while True:
            m = OBJ.search(data, i)
            if not m:
                break
            self.clock()
            i = m.end()
            try:
                v, i = parse(data, i)
            except (Bad, ValueError, RecursionError):
                continue
            self.objs[int(m[1])] = v
            j = skip(data, i)
            if isinstance(v, dict) and data.startswith(b'stream', j):
                j += 6
                j += 2 if data[j:j + 2] == b'\r\n' else 1
                n = v.get('Length')
                n = n if isinstance(n, int) and not isinstance(n, Ref) and 0 <= n <= len(data) - j else None
                if n is None or not data.startswith(b'endstream', skip(data, j + n)):
                    e = data.find(b'endstream', j)
                    n = (e if e >= 0 else len(data)) - j
                i = j + n
                if v.get('Type') == 'ObjStm':
                    packed.append((v, j, n))
                elif v.get('Type') == 'XRef':
                    self.trailer(v)
        for m in re.finditer(rb'\btrailer\b', data):
            try:
                self.trailer(parse(data, m.end())[0])
            except (Bad, ValueError, RecursionError):
                pass
        if self.encrypted:
            return
        for v, j, n in packed:
            self.unpack(v, data[j:j + n])

    def clock(self):
        if time.monotonic() > self.end:
            raise Bad('took too long')

    def trailer(self, d):
        if isinstance(d, dict):
            self.encrypted = self.encrypted or 'Encrypt' in d
            self.root = d['Root'] if isinstance(d.get('Root'), Ref) else self.root
            self.info = d['Info'] if isinstance(d.get('Info'), Ref) else self.info

    def unpack(self, v, raw):
        flt = v.get('Filter')
        flt = flt[0] if isinstance(flt, list) and len(flt) == 1 else flt
        if v.get('DecodeParms') or flt not in (None, 'FlateDecode'):
            return
        if flt:
            try:
                raw = zlib.decompressobj().decompress(raw, min(self.budget, 64 << 20))
            except zlib.error:
                return
            self.budget -= len(raw)
            if self.budget <= 0:
                raise Bad('too large')
        first, count = v.get('First'), v.get('N')
        if not isinstance(first, int) or not isinstance(count, int):
            return
        head = raw[:first].split()
        for k in range(0, min(2 * count, len(head) - 1), 2):
            self.clock()
            try:
                self.objs[int(head[k])] = parse(raw, first + int(head[k + 1]))[0]
            except (Bad, ValueError, RecursionError):
                continue

    def get(self, v):
        for _ in range(20):
            if not isinstance(v, Ref):
                return v
            v = self.objs.get(int(v))
        return None

    def dict(self, v):
        v = self.get(v)
        return v if isinstance(v, dict) else {}

    def list(self, v):
        v = self.get(v)
        return v if isinstance(v, list) else []

    # ------------------------------------------------------------- pages

    def pages(self):
        """[(object number, the page's own dict)], in order."""
        out, seen = [], set()
        todo = [(self.dict(self.root).get('Pages'), {})]
        while todo and len(out) < 5000:
            self.clock()
            ref, above = todo.pop()
            if not isinstance(ref, Ref) or int(ref) in seen:
                continue
            seen.add(int(ref))
            d = self.dict(ref)
            own = {**above, **{k: d[k] for k in ('MediaBox', 'Rotate') if k in d}}
            if 'Kids' in d:
                todo += [(k, own) for k in reversed(self.list(d['Kids']))]
            else:
                out.append((int(ref), {**d, **own}))
        return out

    def numbers(self, v):
        v = [self.get(x) for x in self.list(v)]
        return v if all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v) else []

    def tree(self, node, leaf):
        """The pairs of a name or number tree."""
        out, todo, seen = [], [node], set()
        while todo and len(out) < 200000:
            self.clock()
            n = todo.pop()
            if isinstance(n, Ref):
                if int(n) in seen:
                    continue
                seen.add(int(n))
            d = self.dict(n)
            v = self.list(d.get(leaf))
            out += zip(v[::2], v[1::2])
            todo += reversed(self.list(d.get('Kids')))
        return out


def roman(n):
    out = ''
    for v, r in ((1000, 'm'), (900, 'cm'), (500, 'd'), (400, 'cd'), (100, 'c'), (90, 'xc'), (50, 'l'), (40, 'xl'), (10, 'x'), (9, 'ix'), (5, 'v'), (4, 'iv'), (1, 'i')):
        while n >= v:
            out, n = out + r, n - v
    return out


def label(style, prefix, n):
    if style in ('r', 'R'):
        s = roman(min(n, 4000))
    elif style in ('a', 'A'):
        s = chr(97 + (n - 1) % 26) * min(20, 1 + (n - 1) // 26)
    else:
        s = str(n) if style == 'D' else ''
    return prefix + (s.upper() if style in ('R', 'A') else s)


def read(data):
    """{pages: [{links: [[x0, y0, x1, y1, page, top] or [x0, y0, x1, y1, url]],
    label}], outline: [[depth, title, page, top]], title}, with y counted from
    the top of the page as drawn, in points, and pages from 0."""
    out = {'pages': [], 'outline': [], 'title': ''}
    try:
        pdf = Pdf(data)
        if pdf.encrypted:
            return out
        out['title'] = text(pdf.get(pdf.dict(pdf.info).get('Title')))[:300]
        fill(pdf, out)
    except (Bad, RecursionError, ValueError, TypeError, OverflowError):
        pass
    return out


def fill(pdf, out):
    pages = pdf.pages()
    index = {ref: i for i, (ref, _) in enumerate(pages)}
    boxes = []
    for _, d in pages:
        b = pdf.numbers(d.get('MediaBox'))
        b = b if len(b) == 4 else [0, 0, 612, 792]
        r = pdf.get(d.get('Rotate'))
        boxes.append((min(b[0], b[2]), min(b[1], b[3]), max(b[0], b[2]), max(b[1], b[3]), r % 360 if isinstance(r, int) else 0))

    def place(i, x, y):
        """A point of page i as it is drawn: from its top left corner."""
        x0, y0, x1, y1, r = boxes[i]
        return {90: (y - y0, x - x0), 180: (x1 - x, y - y0), 270: (y1 - y, x1 - x)}.get(r, (x - x0, y1 - y))

    root = pdf.dict(pdf.root)
    names = {k: v for k, v in pdf.dict(root.get('Dests')).items()}
    for k, v in pdf.tree(pdf.dict(root.get('Names')).get('Dests'), 'Names'):
        k = pdf.get(k)
        if isinstance(k, bytes):
            names[k.decode('latin-1')] = v

    def goal(d):
        """[page, top] of a destination, or None."""
        d = pdf.get(d)
        if isinstance(d, (Name, bytes)):
            d = pdf.get(names.get(str(d) if isinstance(d, Name) else d.decode('latin-1')))
        if isinstance(d, dict):
            d = pdf.get(d.get('D'))
        if not isinstance(d, list) or not d:
            return None
        i = index.get(int(d[0])) if isinstance(d[0], Ref) else d[0] if isinstance(d[0], int) and not isinstance(d[0], bool) else None
        if i is None or not 0 <= i < len(pages):
            return None
        kind = d[1] if len(d) > 1 else 'Fit'
        at = {'XYZ': (2, 3), 'FitH': (None, 2), 'FitBH': (None, 2), 'FitR': (2, 5)}.get(str(kind))
        if not at:
            return [i, 0]
        num = [pdf.get(d[k]) if k is not None and k < len(d) else None for k in at]
        x, y = [v if isinstance(v, (int, float)) and not isinstance(v, bool) else None for v in num]
        if y is None:
            return [i, 0]
        return [i, round(max(0, place(i, x if x is not None else boxes[i][0], y)[1]), 1)]

    def target(d):
        a = pdf.dict(d.get('A'))
        if a.get('S') == 'URI':
            u = pdf.get(a.get('URI'))
            u = u.decode('utf-8', 'replace') if isinstance(u, bytes) else ''
            return [u[:2000]] if re.match(r'(?i)https?://[^\s]+$|mailto:[^\s]+$', u) else None
        return goal(d.get('Dest') if 'Dest' in d else a.get('D') if a.get('S') == 'GoTo' else None)

    for i, (_, d) in enumerate(pages):
        links = []
        for ref in pdf.list(d.get('Annots'))[:5000]:
            pdf.clock()
            an = pdf.dict(ref)
            r = pdf.numbers(an.get('Rect'))
            if an.get('Subtype') != 'Link' or len(r) != 4:
                continue
            to = target(an)
            if to:
                (xa, ya), (xb, yb) = place(i, r[0], r[1]), place(i, r[2], r[3])
                links.append([round(v, 1) for v in (min(xa, xb), min(ya, yb), max(xa, xb), max(ya, yb))] + to)
        out['pages'].append({'links': links})

    labels = sorted(((k, pdf.dict(v)) for k, v in pdf.tree(root.get('PageLabels'), 'Nums') if isinstance(k, int)), key=lambda x: x[0])
    for (at, d), nxt in zip(labels, [k for k, _ in labels[1:]] + [len(pages)]):
        start = d.get('St') if isinstance(d.get('St'), int) else 1
        for i in range(max(0, at), min(nxt, len(pages))):
            out['pages'][i]['label'] = label(d.get('S'), text(d.get('P')), start + i - at)[:20]

    todo, seen = [(pdf.dict(root.get('Outlines')).get('First'), 0)], set()
    while todo and len(out['outline']) < 3000:
        pdf.clock()
        ref, depth = todo.pop()
        if not isinstance(ref, Ref) or int(ref) in seen or depth > 12:
            continue
        seen.add(int(ref))
        d = pdf.dict(ref)
        to = target(d)
        if to and len(to) == 2:
            out['outline'].append([depth, text(pdf.get(d.get('Title')))[:300], *to])
        todo.append((d.get('Next'), depth))
        todo.append((d.get('First'), depth + 1))
