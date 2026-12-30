"""The bytes of the files of a paper.  Most are UTF-8; an older paper may be
Latin-1 (\\usepackage[latin1]{inputenc}), and one stray byte in a UTF-8 file is
common.  Whatever a file holds, what one did not touch is written back as the
same bytes: a file is read and written in its own encoding, and a letter that
the encoding does not have is refused, never replaced."""
import difflib
import hashlib
import json
import os
import re
import stat
import tempfile

try:
    import fcntl
except ImportError:      # (Windows)
    fcntl = None

server = None          # the running server's module (features/__init__.py)

# the names of inputenc
NAMED = {'latin1': 'cp1252', 'ansinew': 'cp1252', 'cp1252': 'cp1252', 'latin2': 'iso8859-2', 'latin3': 'iso8859-3', 'latin4': 'iso8859-4', 'latin5': 'iso8859-9',
         'latin9': 'iso8859-15', 'latin10': 'iso8859-16', 'cp1250': 'cp1250', 'cp1251': 'cp1251', 'cp1257': 'cp1257', 'koi8-r': 'koi8-r', 'applemac': 'mac-roman'}
SAID = {'cp1252': 'Latin-1', 'latin-1': 'Latin-1', 'iso8859-2': 'Latin-2', 'iso8859-15': 'Latin-9', 'mac-roman': 'the old Mac encoding'}
MIXED = 'mixed'          # UTF-8 with bytes that are not: each of those is one character from here on
STRAY = 0xED00          # (a corner of the private use area that no font is known to use)
_stray = re.compile('[%s-%s]' % (chr(STRAY + 0x80), chr(STRAY + 0xFF)))
_several = re.compile(rb'[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3}')


def declared(text):
    """The encoding that \\usepackage[...]{inputenc} names in this text, or None."""
    for line in text.splitlines():
        m = re.search(r'\\(?:usepackage|RequirePackage)\s*\[([^\]]*)\]\s*\{[^}]*\binputenc\b[^}]*\}|\\inputencoding\s*\{([^}]*)\}', re.sub(r'(?<!\\)%.*', '', line))
        if m:
            return NAMED.get((m.group(1) or m.group(2)).split(',')[-1].strip().lower())
    return None


def of_paper():
    """What the preamble of the open paper names, also in a file it reads."""
    try:
        with open(os.path.join(server.PAPER, server.MAIN), 'rb') as f:
            head = f.read().decode('latin-1').split('\\begin{document}')[0]
    except (OSError, TypeError, AttributeError):       # (no paper is open)
        return None
    found = declared(head)
    for m in re.finditer(r'^[^%\n]*\\input\s*\{?\s*([^\s}]+)', head, re.M):
        if found:
            break
        p = os.path.join(server.PAPER, m.group(1))
        try:
            with open(p if os.path.isfile(p) else p + '.tex', 'rb') as f:
                found = declared(f.read(2_000_000).decode('latin-1'))
        except (OSError, ValueError):
            continue
    return found


def _own(name):
    return os.path.join(server.STATE, name) if server is not None and getattr(server, 'STATE', None) else None


def last_named():
    """The encoding that the preamble named last.  When the author changes that
    line to utf8, or takes it out, the sections still hold the old bytes: they are
    read as before, not as some other encoding ("Erd\u00f5s" for "Erd\u0151s")."""
    now, p = of_paper(), _own('history/encoding.json')
    if not p:
        return now
    try:
        with open(p, encoding='utf-8') as f:
            was = json.load(f)['named']
        was = was if was in NAMED.values() else None
    except (OSError, ValueError, TypeError, KeyError):
        was = None
    if now and now != was and os.path.isdir(server.STATE):
        try:
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with tempfile.NamedTemporaryFile('w', dir=os.path.dirname(p), prefix='encoding-', delete=False, encoding='utf-8') as f:
                json.dump({'named': now}, f)
            os.replace(f.name, p)
        except OSError:
            pass
    return now or was


def _strays(data):
    return data.decode('utf-8', 'surrogateescape').translate({0xDC00 + b: STRAY + b for b in range(0x80, 0x100)})


def _exact(data, how):
    try:
        return data.decode(how).encode(how) == data
    except UnicodeError:
        return False


def how(data):
    """The encoding of a file with these bytes."""
    try:
        data.decode('utf-8')
        return 'utf-8' if not data.isascii() else of_paper() or 'utf-8'
    except UnicodeDecodeError:
        pass
    if _several.search(data) and encode(_strays(data), MIXED) == data:
        return MIXED
    return next(x for x in (last_named(), 'cp1252', 'latin-1') if x and _exact(data, x))


def decode(data):
    try:
        return data.decode('utf-8')
    except UnicodeDecodeError:
        h = how(data)
        return _strays(data) if h == MIXED else data.decode(h)


def encode(text, h):
    if h not in (MIXED, 'utf-8'):        # a stray byte that came with its text from another file: the letter it is here
        text = _stray.sub(lambda m: bytes([ord(m.group()) - STRAY]).decode(h, 'replace'), text)
    if h == MIXED:
        return text.translate({STRAY + b: 0xDC00 + b for b in range(0x80, 0x100)}).encode('utf-8', 'surrogateescape')
    try:
        return text.encode(h)
    except UnicodeEncodeError:
        lacks = [c for c in dict.fromkeys(text) if not c.encode(h, 'ignore')]
        said = ', '.join(f'“{c}”' for c in lacks[:8]) + (f' and {len(lacks) - 8} more' if len(lacks) > 8 else '')
        raise ValueError(f'the file is written in {SAID.get(h, h)}, which has no {said}: write {"it as a LaTeX command" if len(lacks) == 1 else "them as LaTeX commands"}') from None


def read(path, universal=False):
    with open(path, 'rb') as f:
        text = decode(f.read())
    return text.replace('\r\n', '\n').replace('\r', '\n') if universal else text


def how_of(path):
    """The encoding a text gets that is written to this file."""
    try:
        with open(path, 'rb') as f:
            return how(f.read())
    except OSError:
        return of_paper() or 'utf-8'


def how_for(path, text):
    """The same for this text: a stray byte that comes with it (from another
    file, or back by undo) stays a byte, unless the file has that very character."""
    h = how_of(path)
    if h == 'utf-8' and _stray.search(text):
        try:
            with open(path, 'rb') as f:
                own = _stray.search(f.read().decode('utf-8'))
        except (OSError, UnicodeDecodeError):
            own = None
        return h if own else MIXED
    return h


def of_copy(texts, path=None):
    """The encoding for a copy: as the file it is a copy of, else as the paper of these texts says."""
    if path and os.path.isfile(path):
        return how_for(path, '\n'.join(texts))
    texts = list(texts)
    return next((d for d in map(declared, texts) if d), MIXED if any(_stray.search(t) for t in texts) else 'utf-8')


def reading(path, is_it):
    """(text, encoding) of a file in the reading for which is_it(text) is true, or
    None.  A page has a file as it was read before the line in the preamble that
    names the encoding was changed: nobody changed the file."""
    with open(path, 'rb') as f:
        data = f.read()
    try:
        data.decode('utf-8')
        return None                    # (it has one reading only)
    except UnicodeDecodeError:
        pass
    for h in dict.fromkeys(NAMED.values()):
        if _exact(data, h) and is_it(data.decode(h)):
            return data.decode(h), h
    return None


def carried(data, was, text, now):
    """The bytes of a file whose page has another reading of it (`was`): what was
    not edited keeps its bytes, and what was typed is written in the encoding
    that the paper names `now`."""
    old, out, at = data.decode(was), [], 0
    a, b = old.splitlines(True), text.splitlines(True)
    head = 0
    while head < min(len(a), len(b)) and a[head] == b[head]:
        head += 1
    tail = 0
    while tail < min(len(a), len(b)) - head and a[-1 - tail] == b[-1 - tail]:
        tail += 1
    out.append(''.join(a[:head]).encode(was))
    old, new = ''.join(a[head:len(a) - tail]), ''.join(b[head:len(b) - tail])
    # (words, so that a changed file of any size is compared at once)
    x, y = re.findall(r'\s+|[^\s\w]|\w+', old), re.findall(r'\s+|[^\s\w]|\w+', new)
    for tag, i, j, k, m in difflib.SequenceMatcher(None, x, y, autojunk=False).get_opcodes():
        if tag == 'equal':
            out.append(''.join(x[i:j]).encode(was))
            continue
        # a word that was changed: its own letters stay the bytes they are
        p, q = ''.join(x[i:j]), ''.join(y[k:m])
        for t, i1, i2, j1, j2 in difflib.SequenceMatcher(None, p, q, autojunk=False).get_opcodes():
            out.append(p[i1:i2].encode(was) if t == 'equal' else encode(q[j1:j2], now))
    out.append(''.join(a[len(a) - tail:]).encode(was))
    return b''.join(out)


def write(path, text):
    """In one step, in the file's own encoding; a link stays a link, and the
    file it names gets the text."""
    path = os.path.realpath(path)
    write_bytes(path, encode(text, how_for(path, text)))


def write_bytes(path, data):
    path = os.path.realpath(path)
    try:
        shared = os.stat(path).st_nlink > 1
    except OSError:
        shared = False
    if shared and _in_place(path, data):
        return
    tmp = None
    try:
        with tempfile.NamedTemporaryFile('wb', dir=os.path.dirname(path), prefix='.editor-', suffix='.tmp', delete=False) as f:
            tmp = f.name
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        if os.path.exists(path):          # the temporary file is private (0600): give it the file's own mode
            os.chmod(tmp, stat.S_IMODE(os.stat(path).st_mode))
        else:
            mask = os.umask(0)
            os.umask(mask)
            os.chmod(tmp, 0o666 & ~mask)
        os.replace(tmp, path)
    finally:
        if tmp and os.path.exists(tmp):
            os.unlink(tmp)


# A file with a second name (a hard link) is one file only as long as it is
# written where it is; a new file put in its place cuts the two apart.  Before
# that both texts, the old and the new, are kept whole in <state>/history/unfinished, so
# that a save which was broken off (a crash, no power) is taken back at the next start.

def _put(fd, data):
    """These bytes from the start of the file: room for them first, and nothing
    of the file is given back before they are all there."""
    size = os.fstat(fd).st_size
    if len(data) > size:
        try:
            if hasattr(os, 'posix_fallocate'):
                os.posix_fallocate(fd, 0, len(data))
        except OSError:
            os.ftruncate(fd, size)
            raise
    os.lseek(fd, 0, os.SEEK_SET)
    view = memoryview(data)
    while view:
        view = view[os.write(fd, view):]
    os.ftruncate(fd, len(data))
    os.fsync(fd)


def _in_place(path, data):
    """Written into the file itself; False when that cannot be done here."""
    folder = _own('history/unfinished') or os.path.dirname(path)
    mode = stat.S_IMODE(os.stat(path).st_mode)
    locked = not os.access(path, os.W_OK)
    try:
        if locked:                 # (the author said: save all the same)
            os.chmod(path, mode | stat.S_IWUSR)
        fd = os.open(path, os.O_RDWR | getattr(os, 'O_BINARY', 0))
    except OSError:                # somebody else's file: the folder may still take a new one
        if locked and os.stat(path).st_uid == getattr(os, 'getuid', lambda: -1)():
            os.chmod(path, mode)
        return False
    kept = None
    try:
        with open(path, 'rb') as f:
            old = f.read()
        os.makedirs(folder, exist_ok=True)
        keep = tempfile.NamedTemporaryFile('wb', dir=folder, prefix='.editor-', suffix='.part', delete=False)
        with keep:
            kept = keep.name
            if fcntl:              # (another window of the program that starts now leaves it alone)
                fcntl.flock(keep.fileno(), fcntl.LOCK_EX)
            keep.write(json.dumps({'path': path, 'old': len(old), 'new': len(data), 'sum': hashlib.sha1(old + data).hexdigest()}).encode() + b'\n' + old + data)
            keep.flush()
            os.fsync(keep.fileno())
            os.replace(kept, kept[:-5] + '.kept')
            kept = kept[:-5] + '.kept'
            _sync_folder(folder)
            try:
                _put(fd, data)
            except BaseException:
                try:
                    _put(fd, old)
                except OSError:
                    kept = None    # the copy stays, and is brought back at the next start
                raise
    finally:
        os.close(fd)
        if locked:
            os.chmod(path, mode)
        if kept and os.path.exists(kept):
            os.unlink(kept)
    return True


def _sync_folder(folder):
    try:
        fd = os.open(folder, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _broken_off(now, old, new):
    """Is this what a write of `new` over `old` leaves when it is broken off?  Then
    every byte is of one of the two (or 0, where the disk had only made room)."""
    if now in (old, new) or not min(len(old), len(new)) <= len(now) <= max(len(old), len(new)):
        return False
    return all(c == 0 or (i < len(old) and c == old[i]) or (i < len(new) and c == new[i]) for i, c in enumerate(now))


def bring_back(log=print):
    """At the start: a file whose save was broken off gets its old text again.
    Only a file of this paper, and only when nobody wrote it since."""
    folder, done = _own('history/unfinished'), []
    if not folder or not os.path.isdir(folder):
        return done
    mine = None
    for name in sorted(os.listdir(folder)):
        p = os.path.join(folder, name)
        if not name.endswith(('.part', '.kept')) or os.path.islink(p) or not os.path.isfile(p):
            continue
        try:
            with open(p, 'rb') as f:
                if fcntl:
                    fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                if name.endswith('.part'):       # broken off before the file was touched
                    os.unlink(p)
                    continue
                head, _, body = f.read().partition(b'\n')
                head = json.loads(head)
                path, old, new = head['path'], body[:head['old']], body[head['old']:]
                if hashlib.sha1(body).hexdigest() != head['sum'] or len(new) != head['new']:
                    raise ValueError('the copy is not whole')
                if mine is None:
                    mine = {os.path.realpath(os.path.join(server.PAPER, n)) for n in server.source_files()}
                if path in mine and path.endswith(('.tex', '.bib')):
                    with open(path, 'r+b') as g:
                        if _broken_off(g.read(), old, new):
                            _put(g.fileno(), old)
                            done.append(path)
                            log(f'{os.path.basename(path)}: its last save was broken off; the text from before it is back')
                    os.unlink(p)
        except BlockingIOError:
            continue
        except (OSError, ValueError, KeyError, TypeError) as e:
            log(f'unfinished save {name}: {e}')
    return done
