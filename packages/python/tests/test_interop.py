import json
import pathlib
import subprocess
import unittest

from apphandoff import codec

ROOT = pathlib.Path(__file__).resolve().parents[3]
BRIDGE = ROOT/'packages/js/test/bridge.mjs'


def node(request):
    result = subprocess.run(['node', str(BRIDGE)], input=json.dumps(request,ensure_ascii=False),
                            text=True, capture_output=True, timeout=15, check=True)
    return json.loads(result.stdout)


class InteropTests(unittest.TestCase):
    def test_both_directions_unicode(self):
        state = {'text':'ನಮಸ್ಕಾರ 👋 — résumé','cursor':3}
        env = codec.make_envelope(app_id='org.example.notes',state_id='draft',schema_version=1,
                                  revision='r1',subject=None,state=state)
        capsule,key = codec.seal_envelope(env)
        self.assertEqual(node({'action':'open','capsule':capsule,'key':key})['state'],state)
        made = node({'action':'seal','state':state})
        opened = codec.open_capsule(made['capsule'],made['key'],expected_app='org.example.notes',expected_state='draft')
        self.assertEqual(opened['state'],state)


if __name__=='__main__':unittest.main()
