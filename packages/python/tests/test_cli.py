import os
import pathlib
import sys
import tempfile
import unittest

import pexpect
from apphandoff.demo import DraftAdapter

class CliTests(unittest.TestCase):
    def test_interactive_file_export_import_and_no_clobber(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=pathlib.Path(temporary);source=root/'source.db';target=root/'target.db';file=root/'draft.ahandoff'
            DraftAdapter(source).init('CLI transfer')
            env={**os.environ,'PYTHONPATH':str(pathlib.Path(__file__).resolve().parents[1]/'src')}
            export=pexpect.spawn(sys.executable,['-m','apphandoff.cli','demo','export','--store',str(source),'--out',str(file)],env=env,encoding='utf8',timeout=10)
            export.expect('Export encrypted draft?');export.sendline('yes')
            export.expect(r'ahk1:[A-Za-z0-9_-]{43}');key=export.after
            export.expect(pexpect.EOF);export.close();self.assertEqual(export.exitstatus,0)
            self.assertTrue(file.read_bytes().startswith(b'ah1:'))
            self.assertNotIn(key.encode(),file.read_bytes())
            attempt=pexpect.spawn(sys.executable,['-m','apphandoff.cli','demo','export','--store',str(source),'--out',str(file)],env=env,encoding='utf8',timeout=10)
            attempt.expect('Export encrypted draft?');attempt.sendline('yes');attempt.expect('IO_FAILED');attempt.expect(pexpect.EOF);attempt.close()
            self.assertNotEqual(attempt.exitstatus,0)
            import_process=pexpect.spawn(sys.executable,['-m','apphandoff.cli','demo','import','--store',str(target),'--in',str(file)],env=env,encoding='utf8',timeout=10)
            import_process.expect('Separate transfer key:');import_process.sendline(key)
            import_process.expect('Choose create or replace');import_process.sendline('create yes')
            import_process.expect('Committed receipt status: applied');import_process.expect(pexpect.EOF);import_process.close()
            self.assertEqual(import_process.exitstatus,0)
            self.assertEqual(DraftAdapter(target).capture()['state']['text'],'CLI transfer')
            self.assertEqual(DraftAdapter(source).capture()['state']['text'],'CLI transfer')

if __name__=='__main__':unittest.main()
