"""What comes from outside is sent as JSON that a browser reads, and written as
UTF-8: no NaN, no Infinity, no lone half of a sign.  python3 tests/test_plain_json.py"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import server  # noqa: E402


def strict(x):
    raise ValueError(x)


class PlainJson(unittest.TestCase):
    def test_what_is_sent_can_be_read(self):
        data = {'cost': float('nan'), 'list': [float('inf'), -float('inf'), 1.5, 2, True, None], 'half': '\ud83e', 'ok': 'é \U0001f955'}
        got = json.loads(server.as_json(data), parse_constant=strict)
        assert got['cost'] is None and got['list'] == [None, None, 1.5, 2, True, None] and got['ok'] == data['ok'], got
        assert server.as_json({'a': [1, 'é']}) == json.dumps({'a': [1, 'é']})
        assert server.joined('a\ud83e' + '\udd55b') == 'a\U0001f955b'
        assert server.joined('a\ud83e') == 'a\ud83e'
        assert server.plain({'x\ud83e': ('\ud83e\udd55', 'b\udd55')}) == {'x\ufffd': ['\U0001f955', 'b\ufffd']}
        assert len(server.sha('\ud83e')) == 40


if __name__ == '__main__':
    unittest.main()
