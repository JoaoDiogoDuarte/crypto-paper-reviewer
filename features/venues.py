"""What to know about a venue before converting to it or starting a paper for
it: whether TeX finds its class, and what is left to the author."""
import convert

server = None      # set by features.load

NOTES = {
    'iacrj': 'The journal is an option in the first lines of the file: journal=cic, tosc or tches. The final version '
             'also needs a textabstract, the abstract as plain text.',
    'iacrcc': 'IACR now recommends iacrj for this journal.',
    'iacrtrans': 'IACR now recommends iacrj for these journals.',
    'usenix': 'USENIX Security requires two appendices before the references, with exactly these titles: Ethical '
              'Considerations and Open Science.',
    'acmart': 'If a reference to a figure stays undefined after the build, add the class option balance=false: acmart can '
              'lose a figure of the last page.',
    'springer': 'The class has no anonymous option: the anonymous version leaves the authors out. The first author with an '
                'email is the corresponding author.',
}


def note(h, q):
    target = q.get('venue', '')
    if target not in convert.TARGETS:
        return h.send(400, {'error': 'unknown venue'})
    folders = (server.PAPER, server.source_root()) if server.PAPER and not q.get('new') else ()
    found = server.class_installed(target, *folders)
    return h.send(200, {'installed': found, 'note': NOTES.get(target, ''),
                        'install': '' if found else convert.install_hint(target)})


GET = {'/api/venue-note': note}
