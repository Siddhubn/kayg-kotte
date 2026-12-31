import sqlite3
import tempfile
import unittest
from pathlib import Path

from apphandoff import HandoffError, create_handoff
from apphandoff.demo import DraftAdapter


class StateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.source = DraftAdapter(root/'source.db')
        self.target = DraftAdapter(root/'target.db')
        self.source.init('Source text')
        self.sender = create_handoff(app_id='org.example.notes',journal_path=root/'send-journal.db')
        self.receiver = create_handoff(app_id='org.example.notes',journal_path=root/'receive-journal.db')
        self.sender.register(self.source)
        self.receiver.register(self.target)

    def transfer(self):
        preview = self.sender.capture('draft')
        return self.sender.seal(preview.handle,approved=True)

    def test_create_cancel_replay_source_retained(self):
        capsule,key = self.transfer()
        preview = self.receiver.inspect(capsule=capsule,key=key,expected_state_id='draft')
        self.receiver.cancel(preview.handle)
        self.assertFalse(self.target.current()['exists'])
        preview = self.receiver.inspect(capsule=capsule,key=key,expected_state_id='draft')
        result = self.receiver.apply(preview.handle,confirmed=True,conflict_policy='create')
        self.assertEqual(result['status'],'applied')
        self.assertEqual(self.target.capture()['state'],self.source.capture()['state'])
        preview = self.receiver.inspect(capsule=capsule,key=key,expected_state_id='draft')
        result = self.receiver.apply(preview.handle,confirmed=True,conflict_policy='replace')
        self.assertEqual(result['status'],'already_applied')
        self.assertEqual(self.target.current()['revision'],'1')
        self.assertEqual(self.source.current()['revision'],'1')

    def test_wrong_key_and_conflict_no_write(self):
        capsule,key = self.transfer()
        with self.assertRaises(HandoffError) as error:
            self.receiver.inspect(capsule=capsule,key='ahk1:'+'_'*42+'8',expected_state_id='draft')
        self.assertEqual(error.exception.code,'AUTH_FAILED')
        self.assertFalse(self.target.current()['exists'])
        preview = self.receiver.inspect(capsule=capsule,key=key,expected_state_id='draft')
        self.target.init('Local work')
        with self.assertRaises(HandoffError) as error:
            self.receiver.apply(preview.handle,confirmed=True,conflict_policy='create')
        self.assertEqual(error.exception.code,'CONFLICT')
        self.assertEqual(self.target.capture()['state']['text'],'Local work')

    def test_unknown_after_adapter_entry_blocks_replay(self):
        capsule,key = self.transfer()
        original = self.target.apply
        def failed(*args,**kwargs):
            raise RuntimeError('fault after reservation')
        self.target.apply = failed
        preview = self.receiver.inspect(capsule=capsule,key=key,expected_state_id='draft')
        with self.assertRaises(HandoffError) as error:
            self.receiver.apply(preview.handle,confirmed=True,conflict_policy='create')
        self.assertEqual(error.exception.code,'COMMIT_UNCERTAIN')
        self.target.apply = original
        preview = self.receiver.inspect(capsule=capsule,key=key,expected_state_id='draft')
        with self.assertRaises(HandoffError) as error:
            self.receiver.apply(preview.handle,confirmed=True,conflict_policy='create')
        self.assertEqual(error.exception.code,'PENDING_RECONCILIATION')
        self.assertFalse(self.target.current()['exists'])


if __name__ == '__main__':unittest.main()
