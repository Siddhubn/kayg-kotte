import unittest
from apphandoff.qr import qr_text, render_svg
from apphandoff import HandoffError

class QrTests(unittest.TestCase):
    def test_limits_and_render(self):
        self.assertEqual(len(qr_text('ah1:'+'A'*896)),900)
        with self.assertRaises(HandoffError) as error:qr_text('ah1:'+'A'*897)
        self.assertEqual(error.exception.code,'QR_TOO_LARGE')
        svg=render_svg('ah1:'+'A'*200)
        self.assertTrue(svg.startswith(b'<?xml') or svg.startswith(b'<svg'))
        self.assertIn(b'<svg',svg)

if __name__=='__main__':unittest.main()
