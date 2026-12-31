"""Strict AppHandoff v1 portable envelope codec. No I/O at import time."""
from __future__ import annotations

import base64
import binascii
import hashlib
import json
import math
import re
import secrets
import time
from typing import Any, NoReturn, cast

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

HEADER = b'{"alg":"dir","enc":"A256GCM","typ":"apphandoff+jwe"}'
PROTECTED = base64.urlsafe_b64encode(HEADER).decode('ascii').rstrip('=')
AAD = PROTECTED.encode('ascii')
MAX_PLAIN = 8_388_608
DEFAULT_PLAIN = 1_048_576
MAX_CAPSULE = 11_185_024
B64 = re.compile(r'^[A-Za-z0-9_-]+$')
APP = re.compile(r'^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$')
STATE = re.compile(r'^[a-z][a-z0-9_-]{0,63}$')
FORBIDDEN = {'__proto__', 'prototype', 'constructor'}
ENVELOPE_KEYS = {'v', 'transfer_id', 'app_id', 'state_id', 'schema_version', 'created_at', 'expires_at', 'source_revision', 'subject', 'delivery', 'state'}


class HandoffError(Exception):
    """A safe error code. Raw untrusted input is never included in messages."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


def fail(code: str = 'INVALID_INPUT') -> NoReturn:
    raise HandoffError(code)


def b64e(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode('ascii').rstrip('=')


def b64d(value: str, expected: int | None = None) -> bytes:
    if not isinstance(value, str) or not value or not B64.fullmatch(value) or len(value) % 4 == 1:
        fail()
    try:
        data = base64.urlsafe_b64decode(value + '=' * (-len(value) % 4))
    except (ValueError, binascii.Error):
        fail()
    if b64e(data) != value or (expected is not None and len(data) != expected):
        fail()
    return data


def key_bytes(key: str) -> bytes:
    if not isinstance(key, str) or not key.startswith('ahk1:') or len(key) != 48:
        fail()
    return b64d(key[5:], 32)


def _bounds_scan(data: bytes) -> None:
    """Pre-bound containers and tokens before json.loads can recurse or allocate freely."""
    depth = nodes = 0
    quoted = escaped = False
    for byte in data:
        if quoted:
            if escaped:
                escaped = False
            elif byte == 92:
                escaped = True
            elif byte == 34:
                quoted = False
        elif byte == 34:
            quoted = True
        elif byte in (123, 91):
            depth += 1
            nodes += 1
            if depth > 32 or nodes > 100_000:
                fail('LIMIT_EXCEEDED')
        elif byte in (125, 93):
            depth -= 1
            if depth < 0:
                fail()
        elif byte in (44, 58):
            nodes += 1
            if nodes > 200_000:
                fail('LIMIT_EXCEEDED')
    if depth or quoted:
        fail()


def _pairs(items: list[tuple[str, Any]]) -> dict[str, Any]:
    if len(items) > 4096:
        fail('LIMIT_EXCEEDED')
    result: dict[str, Any] = {}
    for key, value in items:
        if key in result or key in FORBIDDEN:
            fail()
        if len(key.encode('utf-8')) > 256:
            fail('LIMIT_EXCEEDED')
        result[key] = value
    return result


def _number(token: str) -> int | float:
    try:
        value = float(token)
    except (OverflowError, ValueError):
        fail()
    if not math.isfinite(value) or (value == 0 and (token.startswith('-') or any(c in token for c in '123456789'))):
        fail()
    if value.is_integer() and abs(value) > 9007199254740991:
        fail()
    if not any(c in token for c in '.eE'):
        return int(token)
    return value


def strict_json(data: bytes, max_bytes: int = DEFAULT_PLAIN) -> Any:
    if not isinstance(data, bytes) or not 0 < len(data) <= min(max_bytes, MAX_PLAIN):
        fail('LIMIT_EXCEEDED')
    if data.startswith(b'\xef\xbb\xbf'):
        fail()
    _bounds_scan(data)
    try:
        source = data.decode('utf-8', 'strict')
        value = json.loads(source, object_pairs_hook=_pairs, parse_int=_number, parse_float=_number,
                           parse_constant=lambda _: fail())
    except (UnicodeError, ValueError, RecursionError):
        fail()
    count = 0
    def check(item: Any, depth: int) -> None:
        nonlocal count
        count += 1
        if count > 100_000 or depth > 32:
            fail('LIMIT_EXCEEDED')
        if isinstance(item, str):
            if len(item.encode('utf-8', 'surrogatepass')) > 262_144:
                fail('LIMIT_EXCEEDED')
            if any(0xD800 <= ord(c) <= 0xDFFF for c in item):
                fail()
        elif isinstance(item, list):
            if len(item) > 10_000:
                fail('LIMIT_EXCEEDED')
            for child in item:
                check(child, depth + 1 if isinstance(child, (dict, list)) else depth)
        elif isinstance(item, dict):
            for key, child in item.items():
                if any(0xD800 <= ord(c) <= 0xDFFF for c in key):
                    fail()
                check(child, depth + 1 if isinstance(child, (dict, list)) else depth)
    check(value, 1)
    return value


def _safe_text(value: Any, limit: int) -> bool:
    return isinstance(value, str) and 0 < len(value.encode('utf-8')) <= limit and not any(ord(c) < 32 or ord(c) == 127 for c in value)


def _id(value: Any, size: int) -> bool:
    return isinstance(value, str) and len(value) == (22 if size == 16 else 43) and len(b64d(value)) == size


def validate_envelope(env: Any, *, now: int, expected_app: str | None = None,
                      expected_state: str | None = None, expected_slot: str | None = None) -> dict[str, Any]:
    if not isinstance(env, dict) or set(env) != ENVELOPE_KEYS:
        fail()
    if type(env['v']) is not int or env['v'] != 1:
        fail('UNSUPPORTED_VERSION')
    if not _id(env['transfer_id'], 16):
        fail()
    if not isinstance(env['app_id'], str) or not 3 <= len(env['app_id']) <= 128 or not APP.fullmatch(env['app_id']):
        fail()
    if not isinstance(env['state_id'], str) or not STATE.fullmatch(env['state_id']):
        fail()
    if type(env['schema_version']) is not int or not 1 <= env['schema_version'] <= 2147483647:
        fail()
    created, expires = env['created_at'], env['expires_at']
    if any(type(x) is not int or not 0 <= x <= 9007199254740991 for x in (created, expires)) or not 1 <= expires-created <= 604800:
        fail()
    if not _safe_text(env['source_revision'], 128) or (env['subject'] is not None and not _safe_text(env['subject'], 128)):
        fail()
    delivery = env['delivery']
    if not isinstance(delivery, dict) or delivery not in ({'kind': 'portable'},) and (set(delivery) != {'kind', 'slot_id'} or delivery.get('kind') != 'lan' or not _id(delivery.get('slot_id'), 16)):
        fail()
    if not isinstance(env['state'], (dict, list)):
        fail()
    if created > now + 120 or expires < now - 120:
        fail('EXPIRED')
    if expected_app is not None and env['app_id'] != expected_app:
        fail('APP_MISMATCH')
    if expected_state is not None and env['state_id'] != expected_state:
        fail('STATE_MISMATCH')
    if expected_slot is None and delivery['kind'] != 'portable' or expected_slot is not None and delivery.get('slot_id') != expected_slot:
        fail('STATE_MISMATCH')
    return cast(dict[str, Any], env)


def _normal_capsule(capsule: str | bytes) -> str:
    if isinstance(capsule, bytes):
        if len(capsule) > MAX_CAPSULE:
            fail('LIMIT_EXCEEDED')
        try:
            text = capsule.decode('ascii')
        except UnicodeError:
            fail()
    else:
        text = capsule
    if not isinstance(text, str) or len(text) > MAX_CAPSULE:
        fail('LIMIT_EXCEEDED')
    if text.endswith('\r\n'):
        text = text[:-2]
    elif text.endswith('\n'):
        text = text[:-1]
    if not text.startswith('ah1:'):
        fail('UNSUPPORTED_VERSION' if text.startswith('ah') else 'INVALID_INPUT')
    if not text.isascii() or any(ord(c) < 33 or ord(c) > 126 for c in text):
        fail()
    return text


def _open(capsule: str | bytes, key: str, *, now: int, expected_app: str | None,
          expected_state: str | None, expected_slot: str | None, max_plain: int) -> dict[str, Any]:
    capsule = _normal_capsule(capsule)
    parts = capsule[4:].split('.')
    if len(parts) != 5 or parts[0] != PROTECTED or parts[1] != '' or len(parts[2]) != 16 or len(parts[4]) != 22:
        fail()
    if not 1 <= len(parts[3]) <= (max_plain * 4 + 2) // 3 + 4:
        fail('LIMIT_EXCEEDED')
    iv, ciphertext, tag = b64d(parts[2], 12), b64d(parts[3]), b64d(parts[4], 16)
    if not 0 < len(ciphertext) <= min(max_plain, MAX_PLAIN):
        fail('LIMIT_EXCEEDED')
    cek = key_bytes(key)
    try:
        plain = AESGCM(cek).decrypt(iv, ciphertext + tag, AAD)
    except Exception:  # noqa: BLE001 - redact every crypto backend failure
        fail('AUTH_FAILED')
    env = strict_json(plain, max_plain)
    return validate_envelope(env, now=now, expected_app=expected_app,
                             expected_state=expected_state, expected_slot=expected_slot)


def open_capsule(capsule: str | bytes, key: str, *, expected_app: str,
                 expected_state: str, expected_slot: str | None = None,
                 max_plain: int = DEFAULT_PLAIN) -> dict[str, Any]:
    """Authenticate and validate a capsule; does not authorize or mutate app state."""
    return _open(capsule, key, now=int(time.time()), expected_app=expected_app,
                 expected_state=expected_state, expected_slot=expected_slot, max_plain=max_plain)


def _seal(env: dict[str, Any], cek: bytes, iv: bytes, *, now: int, max_plain: int) -> str:
    validate_envelope(env, now=now, expected_slot=env.get('delivery', {}).get('slot_id'))
    if len(cek) != 32 or len(iv) != 12:
        fail()
    try:
        plain = json.dumps(env, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')
    except (TypeError, ValueError, UnicodeError):
        fail()
    strict_json(plain, max_plain)
    encrypted = AESGCM(cek).encrypt(iv, plain, AAD)
    return 'ah1:' + PROTECTED + '..' + b64e(iv) + '.' + b64e(encrypted[:-16]) + '.' + b64e(encrypted[-16:])


def seal_envelope(env: dict[str, Any], *, max_plain: int = DEFAULT_PLAIN) -> tuple[str, str]:
    """Encrypt a validated envelope with a fresh independent portable key."""
    now = int(time.time())
    cek = secrets.token_bytes(32)
    capsule = _seal(env, cek, secrets.token_bytes(12), now=now, max_plain=max_plain)
    return capsule, 'ahk1:' + b64e(cek)


def make_envelope(*, app_id: str, state_id: str, schema_version: int, revision: str,
                  subject: str | None, state: dict[str, Any] | list[Any], ttl_seconds: int = 900) -> dict[str, Any]:
    if type(ttl_seconds) is not int or not 1 <= ttl_seconds <= 604800:
        fail()
    now = int(time.time())
    env = {'v':1, 'transfer_id':b64e(secrets.token_bytes(16)), 'app_id':app_id,
           'state_id':state_id, 'schema_version':schema_version, 'created_at':now,
           'expires_at':now+ttl_seconds, 'source_revision':revision, 'subject':subject,
           'delivery':{'kind':'portable'}, 'state':state}
    validate_envelope(env, now=now)
    return env


def capsule_digest(capsule: str | bytes) -> str:
    return hashlib.sha256(_normal_capsule(capsule).encode('ascii')).hexdigest()
