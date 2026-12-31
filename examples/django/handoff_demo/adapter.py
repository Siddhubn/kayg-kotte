"""Bind this adapter to request.user after Django login and CSRF checks."""
from apphandoff.codec import HandoffError
from django.db import transaction

from .models import Draft, Receipt


class DjangoDraftAdapter:
    state_id='draft'
    schema_version=1
    allowed_paths=('/text','/cursor')
    def __init__(self,user):
        if not user.is_authenticated:raise HandoffError('DENIED')
        self.user=user
    def _draft(self):
        return Draft.objects.filter(owner=self.user).first()
    def authorize(self,operation,subject):
        draft=self._draft()
        return operation in ('capture','inspect','apply') and draft is not None and draft.subject==subject
    def capture(self):
        draft=self._draft()
        if draft is None:raise HandoffError('DENIED')
        return {'state':{'text':draft.text,'cursor':draft.cursor},'revision':str(draft.revision),'subject':draft.subject}
    def current(self):
        draft=self._draft()
        return {'exists':draft is not None,'revision':str(draft.revision) if draft else None,'subject':draft.subject if draft else None}
    def validate(self,state,version):
        if version!=1 or not isinstance(state,dict) or set(state)!={'text','cursor'} or type(state['text']) is not str or len(state['text'])>10000 or type(state['cursor']) is not int or not 0<=state['cursor']<=len(state['text']):
            raise HandoffError('VALIDATION_FAILED')
    def summarize(self,state):
        return {'label':'Authorized draft','fields':['Text length: '+str(len(state['text'])),'Cursor position']}
    def apply(self,state,transfer_id,expected_revision,subject,policy):
        self.validate(state,1)
        if policy!='replace' or not self.authorize('apply',subject):raise HandoffError('DENIED')
        with transaction.atomic():
            existing=Receipt.objects.select_for_update().filter(transfer_id=transfer_id).first()
            if existing:
                if existing.owner_id!=self.user.pk:raise HandoffError('DENIED')
                return {'status':'applied','receipt_ref':transfer_id,'revision':str(existing.revision)}
            draft=Draft.objects.select_for_update().filter(owner=self.user,subject=subject).first()
            if not draft or str(draft.revision)!=expected_revision:return {'status':'not_applied','reason':'conflict'}
            revision=draft.revision+1
            changed=Draft.objects.filter(pk=draft.pk,revision=draft.revision,owner=self.user).update(text=state['text'],cursor=state['cursor'],revision=revision)
            if changed!=1:return {'status':'not_applied','reason':'conflict'}
            Receipt.objects.create(transfer_id=transfer_id,owner=self.user,draft=draft,revision=revision)
            return {'status':'applied','receipt_ref':transfer_id,'revision':str(revision)}
    def lookup(self,transfer_id,subject):
        if not self.authorize('apply',subject):raise HandoffError('DENIED')
        receipt=Receipt.objects.filter(transfer_id=transfer_id,owner=self.user).first()
        return {'status':'applied','receipt_ref':transfer_id,'revision':str(receipt.revision)} if receipt else {'status':'not_applied'}
