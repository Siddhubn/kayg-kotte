import json
import pathlib
import sys
import unittest

from apphandoff import codec

FIXTURE = json.loads((pathlib.Path(__file__).resolve().parents[3] / 'protocol/fixtures/known-answer-v1.json').read_text())
NOW = FIXTURE['test_now_epoch']


class CodecTests(unittest.TestCase):
    def test_vectors(self):
        for v in FIXTURE['vectors']:
            with self.subTest(v['id']):
                if v['expected'] == 'VALID':
                    actual = codec._open(v['capsule'], v['key'], now=NOW,
                                         expected_app=FIXTURE['expected_app_id'],
                                         expected_state=FIXTURE['expected_state_id'],
                                         expected_slot=v.get('expected_slot_id'), max_plain=codec.DEFAULT_PLAIN)
                    self.assertEqual(actual, v['envelope'])
                    self.assertEqual(codec.capsule_digest(v['capsule']), v['capsule_sha256'])
                    self.assertEqual(bytes.fromhex(v['plaintext_hex']).decode(), v['plaintext_utf8'])
                    self.assertEqual(codec._seal(actual, codec.key_bytes(v['key']), bytes.fromhex(v['iv_hex']), now=NOW, max_plain=codec.DEFAULT_PLAIN), v['capsule'])
                else:
                    with self.assertRaises(codec.HandoffError) as error:
                        codec._open(v['capsule'], v['key'], now=NOW,
                                    expected_app=FIXTURE['expected_app_id'],
                                    expected_state=FIXTURE['expected_state_id'], expected_slot=None, max_plain=codec.DEFAULT_PLAIN)
                    self.assertEqual(error.exception.code, v['expected'])
        for v in FIXTURE['format_or_auth_negative']:
            with self.subTest(v['id']), self.assertRaises(codec.HandoffError) as error:
                codec._open(v['capsule'], v['key'], now=NOW, expected_app=FIXTURE['expected_app_id'],
                            expected_state=FIXTURE['expected_state_id'], expected_slot=None, max_plain=codec.DEFAULT_PLAIN)
            self.assertEqual(error.exception.code, v['expected'])

    def test_strict_json(self):
        for bad in [b'{"a":1,"\\u0061":2}', b'{"constructor":1}', b'{"x":-0}', b'{"x":1e-999}', b'{"x":9007199254740992}', b'{"x":"\\uD800"}', b'[] garbage', b'\xef\xbb\xbf{}', b'[' * 33 + b']' * 33]:
            with self.subTest(bad[:25]), self.assertRaises(codec.HandoffError):
                codec.strict_json(bad)

    def test_fresh_seals(self):
        env = codec.make_envelope(app_id='org.example.notes', state_id='draft', schema_version=1,
                                  revision='r1', subject=None, state={'text': 'hello'})
        first, key1 = codec.seal_envelope(env)
        second, key2 = codec.seal_envelope(env)
        self.assertNotEqual(first, second)
        self.assertNotEqual(key1, key2)
        self.assertEqual(codec.open_capsule(first, key1, expected_app='org.example.notes', expected_state='draft'), env)


if __name__ == '__main__':
    unittest.main()
