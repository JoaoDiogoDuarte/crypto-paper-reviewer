"""No text goes to a voice on the network when PE_LOCAL_VOICES is set, as in every test of the page."""
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CODE = '''
import sys, tempfile, socket
sys.path.insert(0, sys.argv.pop())
import server
def no(*a, **k): raise AssertionError('a connection was opened')
socket.socket.connect = no
server.CACHE = tempfile.mkdtemp()
print([v for v in server.server_voices() if v['engine'] in ('edge', 'azure', 'google')])
for engine in ('edge', 'azure', 'google'):
    try: server.speak(engine, 'en-US-X', 'A sentence.'); print('spoke')
    except server.TTSError as e: print(e)
'''


class LocalVoices(unittest.TestCase):
    def test_online_voices_are_neither_listed_nor_used(self):
        env = {**os.environ, 'HOME': tempfile.mkdtemp(), 'PE_LOCAL_VOICES': '1', 'AZURE_SPEECH_KEY': 'k', 'AZURE_SPEECH_REGION': 'r', 'GOOGLE_TTS_API_KEY': 'g'}
        out = subprocess.run([sys.executable, '-c', CODE, ROOT], env=env, capture_output=True, text=True)
        self.assertEqual(out.stdout.split('\n')[-5:-1] if out.returncode == 0 else out.stderr, ['[]'] + ['online voices are off'] * 3)


if __name__ == '__main__':
    unittest.main()
