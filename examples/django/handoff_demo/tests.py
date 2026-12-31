import tempfile

from apphandoff import HandoffError, create_handoff
from django.contrib.auth import get_user_model
from django.test import TestCase

from .adapter import DjangoDraftAdapter
from .models import Draft, Receipt


class TransactionTests(TestCase):
    def setUp(self):
        self.user=get_user_model().objects.create_user(username='synthetic')
        self.other=get_user_model().objects.create_user(username='other')
        self.draft=Draft.objects.create(owner=self.user,text='Django draft',cursor=3)
        Draft.objects.create(owner=self.other,text='Other draft',cursor=2)
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.handoff=create_handoff(app_id='org.example.notes',journal_path=self.temp.name+'/journal.db')
        self.handoff.register(DjangoDraftAdapter(self.user))
    def test_authorized_atomic_receipt_and_replay(self):
        captured=self.handoff.capture('draft');capsule,key=self.handoff.seal(captured.handle,approved=True)
        preview=self.handoff.inspect(capsule=capsule,key=key,expected_state_id='draft')
        receipt=self.handoff.apply(preview.handle,confirmed=True,conflict_policy='replace')
        self.assertEqual(receipt['status'],'applied')
        self.draft.refresh_from_db();self.assertEqual(self.draft.revision,2)
        self.assertEqual(Receipt.objects.count(),1)
        preview=self.handoff.inspect(capsule=capsule,key=key,expected_state_id='draft')
        self.assertEqual(self.handoff.apply(preview.handle,confirmed=True,conflict_policy='replace')['status'],'already_applied')
        self.draft.refresh_from_db();self.assertEqual(self.draft.revision,2)
    def test_other_user_cannot_inspect(self):
        captured=self.handoff.capture('draft');capsule,key=self.handoff.seal(captured.handle,approved=True)
        another=create_handoff(app_id='org.example.notes',journal_path=self.temp.name+'/other-journal.db')
        another.register(DjangoDraftAdapter(self.other))
        with self.assertRaises(HandoffError) as error:another.inspect(capsule=capsule,key=key,expected_state_id='draft')
        self.assertEqual(error.exception.code,'DENIED')
    def test_changed_target_conflicts(self):
        captured=self.handoff.capture('draft');capsule,key=self.handoff.seal(captured.handle,approved=True)
        preview=self.handoff.inspect(capsule=capsule,key=key,expected_state_id='draft')
        Draft.objects.filter(pk=self.draft.pk).update(revision=2,text='Concurrent work')
        with self.assertRaises(HandoffError) as error:self.handoff.apply(preview.handle,confirmed=True,conflict_policy='replace')
        self.assertEqual(error.exception.code,'CONFLICT')
        self.draft.refresh_from_db();self.assertEqual(self.draft.text,'Concurrent work')
        self.assertEqual(Receipt.objects.count(),0)
