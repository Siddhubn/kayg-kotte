"""App-owned domain tables. The SDK journal contains only transaction metadata."""
import uuid

from django.conf import settings
from django.db import models


def new_subject():
    return uuid.uuid4().hex

class Draft(models.Model):
    owner = models.OneToOneField(settings.AUTH_USER_MODEL,on_delete=models.CASCADE)
    subject = models.CharField(max_length=32,default=new_subject,unique=True)
    revision = models.PositiveIntegerField(default=1)
    text = models.TextField()
    cursor = models.PositiveIntegerField()

class Receipt(models.Model):
    transfer_id = models.CharField(max_length=22,primary_key=True)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL,on_delete=models.CASCADE)
    draft = models.ForeignKey(Draft,on_delete=models.CASCADE)
    revision = models.PositiveIntegerField()
