import unittest

import apphandoff


class PublicApiTests(unittest.TestCase):
    def test_normal_entry_exposes_registered_flow_only(self):
        self.assertEqual(
            set(apphandoff.__all__),
            {'Handoff', 'HandoffError', 'Preview', 'create_handoff'},
        )
        for name in ('seal_envelope', 'make_envelope', 'open_capsule'):
            self.assertFalse(hasattr(apphandoff, name))


if __name__ == '__main__':
    unittest.main()
