"""Explicit local LAN client; TLS verification is never disabled."""
from __future__ import annotations

import json
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any

from .codec import MAX_CAPSULE, HandoffError, b64d, b64e, fail, key_bytes, strict_json
from .state import Handoff, Preview


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request: urllib.request.Request, fp: Any, code: int,
                         msg: str, headers: Any, newurl: str) -> None:
        raise HandoffError('RELAY_REJECTED')


_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())


def _endpoint(base: str) -> str:
    try:
        url = urllib.parse.urlsplit(base)
        if url.username or url.password or not url.hostname or not url.port or url.path not in ('','/') or url.query or url.fragment:
            fail()
        if url.scheme != 'https' and not (url.scheme == 'http' and url.hostname in ('localhost','127.0.0.1','::1')):
            fail('TRANSPORT_UNAVAILABLE')
    except ValueError:
        fail()
    return url.scheme+'://'+url.netloc


def _request(base: str, method: str, path: str, token: str | None = None,
             body: bytes | None = None, content_type: str | None = None,
             limit: int = 4096) -> tuple[int, bytes]:
    headers = {'Cache-Control':'no-store'}
    if token:
        headers['Authorization'] = 'Bearer '+token
    if content_type:
        headers['Content-Type'] = content_type
    req = urllib.request.Request(base+path, data=body, headers=headers, method=method)
    try:
        with _opener.open(req, timeout=15) as response:
            data = response.read(limit+1)
            if len(data)>limit:
                fail('LIMIT_EXCEEDED')
            return response.status, data
    except urllib.error.HTTPError as error:
        error.close()
        if error.code == 410:fail('SLOT_GONE')
        if error.code == 409:fail('CONFLICT')
        if error.code == 413:fail('LIMIT_EXCEEDED')
        if error.code == 429:fail('RELAY_FULL')
        if error.code in (408,503):fail('TRANSPORT_UNAVAILABLE')
        fail('RELAY_REJECTED')
    except (urllib.error.URLError, TimeoutError, OSError):
        fail('TRANSPORT_UNAVAILABLE')


def _canonical(value: Any, size: int) -> bool:
    return isinstance(value,str) and len(value)==(22 if size==16 else 43) and len(b64d(value))==size


def parse_offer(text: str) -> dict[str, Any]:
    if not isinstance(text,str) or len(text)>4096 or not text.startswith('aho1:') or not text.isascii() or any(ord(c)<33 or ord(c)>126 for c in text):
        fail()
    raw=b64d(text[5:])
    if len(raw)>4096:fail('LIMIT_EXCEEDED')
    value=strict_json(raw,4096)
    if not isinstance(value,dict) or set(value)!={'v','slot_id','upload_token','key','expires_at'}:
        fail()
    if type(value['v']) is not int or value['v']!=1:fail('UNSUPPORTED_VERSION')
    if not _canonical(value['slot_id'],16) or not _canonical(value['upload_token'],32):fail()
    key_bytes(value['key'])
    now=int(time.time())
    if type(value['expires_at']) is not int or not now-120<=value['expires_at']<=now+1020:fail('EXPIRED')
    return value


@dataclass(repr=False)
class ReceiverSession:
    _base: str
    _slot: str
    _read: str
    _key: str
    _offer: dict[str, Any]

    def __repr__(self) -> str:
        return '<ReceiverSession redacted>'

    @property
    def slot_id(self) -> str:
        return self._slot

    def offer_text(self) -> str:
        return 'aho1:'+b64e(json.dumps(self._offer,separators=(',',':')).encode('utf-8'))

    def fetch_capsule(self) -> str | None:
        status,data=_request(self._base,'GET','/ah/v1/slots/'+self._slot+'/capsule',self._read,limit=MAX_CAPSULE)
        if status==204:return None
        if status!=200:fail('RELAY_REJECTED')
        try:return data.decode('ascii')
        except UnicodeError:fail()

    def inspect(self,handoff:Handoff,state_id:str) -> Preview | None:
        capsule=self.fetch_capsule()
        if capsule is None:return None
        return handoff.inspect(capsule=capsule,key=self._key,expected_state_id=state_id,expected_slot_id=self._slot)

    def apply_and_ack(self,handoff:Handoff,handle:str,policy:str,confirmed:bool) -> dict[str,Any]:
        receipt=handoff.apply(handle,confirmed=confirmed,conflict_policy=policy)
        for attempt in range(4):
            try:
                status,_=_request(self._base,'POST','/ah/v1/slots/'+self._slot+'/ack',self._read,body=b'',limit=0)
                if status==204:return {'receipt':receipt,'acknowledged':True}
            except HandoffError as error:
                if error.code not in ('TRANSPORT_UNAVAILABLE',):break
            if attempt<3:time.sleep((250,500,1000)[attempt]/1000+secrets.randbelow(100)/1000)
        return {'receipt':receipt,'acknowledged':False}

    def cancel(self) -> None:
        status,_=_request(self._base,'DELETE','/ah/v1/slots/'+self._slot,self._read,limit=0)
        if status!=204:fail('RELAY_REJECTED')


def create_receiver_offer(base_url:str,ttl_seconds:int=900) -> ReceiverSession:
    base=_endpoint(base_url)
    if type(ttl_seconds) is not int or not 1<=ttl_seconds<=900:fail()
    key='ahk1:'+b64e(secrets.token_bytes(32))
    status,data=_request(base,'POST','/ah/v1/slots',body=json.dumps({'ttl_seconds':ttl_seconds}).encode(),content_type='application/json')
    if status!=201:fail('RELAY_REJECTED')
    value=strict_json(data,4096)
    if not isinstance(value,dict) or set(value)!={'slot_id','upload_token','read_token','expires_at'}:fail()
    if not _canonical(value['read_token'],32):fail()
    offer={'v':1,'slot_id':value['slot_id'],'upload_token':value['upload_token'],'key':key,'expires_at':value['expires_at']}
    parse_offer('aho1:'+b64e(json.dumps(offer,separators=(',',':')).encode()))
    return ReceiverSession(base,value['slot_id'],value['read_token'],key,offer)


def send_lan(handoff:Handoff,captured_handle:str,offer_text:str,base_url:str,approved:bool) -> str:
    offer=parse_offer(offer_text)
    base=_endpoint(base_url)
    capsule,_=handoff.seal(captured_handle,approved=approved,offer={'slot_id':offer['slot_id'],'key':offer['key'],'expires_at':offer['expires_at']})
    for attempt in range(4):
        if offer['expires_at']<int(time.time())-120:fail('EXPIRED')
        try:
            status,_=_request(base,'PUT','/ah/v1/slots/'+offer['slot_id']+'/capsule',offer['upload_token'],body=capsule.encode('ascii'),content_type='application/vnd.apphandoff+jwe',limit=0)
            if status in (200,201):return 'uploaded'
            fail('RELAY_REJECTED')
        except HandoffError as error:
            if error.code!='TRANSPORT_UNAVAILABLE' or attempt==3:raise
        time.sleep((250,500,1000)[attempt]/1000+secrets.randbelow(100)/1000)
    fail('TRANSPORT_UNAVAILABLE')
