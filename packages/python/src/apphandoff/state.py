"""Explicit adapter workflow with durable SQLite reservation and receipt reconciliation."""
from __future__ import annotations

import hashlib
import json
import secrets
import sqlite3
import time
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from .codec import (
    _seal,
    capsule_digest,
    fail,
    key_bytes,
    make_envelope,
    open_capsule,
    seal_envelope,
    strict_json,
    validate_envelope,
)


class Adapter(Protocol):
    state_id: str
    schema_version: int
    @property
    def allowed_paths(self) -> Sequence[str]: ...
    def capture(self) -> dict[str, Any]: ...
    def current(self) -> dict[str, Any]: ...
    def validate(self, state: Any, version: int) -> None: ...
    def authorize(self, operation: str, subject: str | None) -> bool: ...
    def summarize(self, state: Any) -> dict[str, Any]: ...
    def apply(self, state: Any, transfer_id: str, expected_revision: str | None,
              subject: str | None, policy: str) -> dict[str, str]: ...
    def lookup(self, transfer_id: str, subject: str | None) -> dict[str, str]: ...


@dataclass(frozen=True)
class Preview:
    handle: str
    label: str
    fields: tuple[str, ...]
    expires_at: int
    target_exists: bool
    target_revision: str | None
    migrated: bool


def _clone(value: Any) -> Any:
    """Reject host objects, accessors and cycles before JSON serialization."""
    seen: set[int] = set()
    def check(item: Any, depth: int = 1) -> None:
        if depth > 32:
            fail('LIMIT_EXCEEDED')
        if item is None or type(item) in (str, bool, int, float):
            return
        if type(item) not in (dict, list) or id(item) in seen:
            fail()
        seen.add(id(item))
        if type(item) is dict:
            if len(item) > 4096 or any(type(k) is not str for k in item):
                fail('LIMIT_EXCEEDED')
            for child in item.values():
                check(child, depth + 1)
        else:
            if len(item) > 10000:
                fail('LIMIT_EXCEEDED')
            for child in item:
                check(child, depth + 1)
    check(value)
    try:
        raw = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')
    except (TypeError, ValueError, UnicodeError, OverflowError):
        fail()
    return strict_json(raw)


def _paths(value: Any, path: str = '') -> set[str]:
    if isinstance(value, dict) and value:
        found: set[str] = set()
        for key, child in value.items():
            lowered = ''.join(c for c in key.lower() if c.isalnum())
            if lowered in {'password','accesstoken','refreshtoken','authorization','cookie','session','privatekey','apikey','cvv','cardnumber','paymentcard'}:
                fail('SENSITIVE_FIELD')
            found |= _paths(child, path + '/' + key.replace('~', '~0').replace('/', '~1'))
        return found
    if isinstance(value, list) and value:
        found = set()
        for i, child in enumerate(value):
            found |= _paths(child, path + '/' + str(i))
        return found
    return {path}


def _check_allowed(state: Any, allowed: tuple[str, ...]) -> None:
    paths = _paths(state)
    if not paths <= set(allowed):
        fail('VALIDATION_FAILED')


class Handoff:
    """One app instance. Registration and construction perform no disk/network I/O."""
    def __init__(self, *, app_id: str, journal_path: str | Path):
        if not isinstance(app_id, str) or not isinstance(journal_path, (str, Path)):
            fail()
        self.app_id = app_id
        self.journal_path = Path(journal_path)
        self.adapters: dict[str, Adapter] = {}
        self._captured: dict[str, tuple[Adapter, dict[str, Any], int]] = {}
        self._prepared: dict[str, tuple[Adapter, dict[str, Any], Any, dict[str, Any], str, int]] = {}

    def register(self, adapter: Adapter) -> None:
        state_id = adapter.state_id
        if state_id in self.adapters or not isinstance(adapter.allowed_paths, (tuple, list)) or not adapter.allowed_paths:
            fail()
        if len(set(adapter.allowed_paths)) != len(adapter.allowed_paths) or any(not isinstance(p, str) or not p.startswith('/') or '*' in p for p in adapter.allowed_paths):
            fail()
        # Validate identity and schema without touching host state.
        make = {'v':1,'transfer_id':'AAECAwQFBgcICQoLDA0ODw','app_id':self.app_id,'state_id':state_id,
                'schema_version':adapter.schema_version,'created_at':1,'expires_at':2,'source_revision':'r',
                'subject':None,'delivery':{'kind':'portable'},'state':{}}
        validate_envelope(make, now=1)
        self.adapters[state_id] = adapter

    def capture(self, state_id: str, *, ttl_seconds: int = 900) -> Preview:
        adapter = self.adapters.get(state_id)
        if adapter is None:
            fail('STATE_MISMATCH')
        snap = adapter.capture()
        if not isinstance(snap, dict) or set(snap) != {'state', 'revision', 'subject'}:
            fail()
        if not adapter.authorize('capture', snap['subject']):
            fail('DENIED')
        state = _clone(snap['state'])
        _check_allowed(state, tuple(adapter.allowed_paths))
        adapter.validate(state, adapter.schema_version)
        env = make_envelope(app_id=self.app_id, state_id=state_id, schema_version=adapter.schema_version,
                            revision=snap['revision'], subject=snap['subject'], state=state, ttl_seconds=ttl_seconds)
        summary = adapter.summarize(state)
        if not isinstance(summary, dict) or not isinstance(summary.get('label'), str) or not isinstance(summary.get('fields'), (list, tuple)):
            fail()
        handle = secrets.token_urlsafe(24)
        self._captured[handle] = (adapter, env, min(env['expires_at'], int(time.time())+300))
        return Preview(handle, summary['label'], tuple(summary['fields']), env['expires_at'], False, None, False)

    def seal(self, handle: str, *, approved: bool, offer: dict[str, Any] | None = None) -> tuple[str, str | None]:
        item = self._captured.pop(handle, None)
        if item is None or not approved:
            fail('CANCELLED' if not approved else 'INVALID_INPUT')
        _, env, deadline = item
        if time.time() > deadline:
            fail('EXPIRED')
        if offer is None:
            return seal_envelope(env)
        if not isinstance(offer, dict) or set(offer) != {'slot_id','key','expires_at'}:
            fail()
        now = int(time.time())
        if type(offer['expires_at']) is not int or not now-120 <= offer['expires_at'] <= now+1020:
            fail('EXPIRED')
        modified = {**env, 'expires_at':min(env['expires_at'], offer['expires_at']),
                    'delivery':{'kind':'lan','slot_id':offer['slot_id']}}
        return _seal(modified, key_bytes(offer['key']), secrets.token_bytes(12), now=now, max_plain=1048576), None

    def inspect(self, *, capsule: str | bytes, key: str, expected_state_id: str,
                expected_slot_id: str | None = None) -> Preview:
        adapter = self.adapters.get(expected_state_id)
        if adapter is None:
            fail('STATE_MISMATCH')
        env = open_capsule(capsule, key, expected_app=self.app_id, expected_state=expected_state_id,
                           expected_slot=expected_slot_id)
        subject = env['subject']
        if not adapter.authorize('inspect', subject):
            fail('DENIED')
        state = _clone(env['state'])
        version = env['schema_version']
        if version > adapter.schema_version:
            fail('SCHEMA_MISMATCH')
        adapter.validate(state, version)
        migrated = False
        while version < adapter.schema_version:
            migration = getattr(adapter, 'migrations', {}).get(version)
            if migration is None or adapter.schema_version - version > 16:
                fail('SCHEMA_MISMATCH')
            state = _clone(migration(state))
            version += 1
            adapter.validate(state, version)
            migrated = True
        _check_allowed(state, tuple(adapter.allowed_paths))
        current = adapter.current()
        if not isinstance(current, dict) or set(current) != {'exists','revision','subject'}:
            fail()
        if current['subject'] != subject:
            fail('SUBJECT_MISMATCH')
        summary = adapter.summarize(state)
        handle = secrets.token_urlsafe(24)
        if len(self._prepared) >= 8:
            fail('QUOTA_EXCEEDED')
        self._prepared[handle] = (adapter, env, state, current, capsule_digest(capsule), min(env['expires_at'], int(time.time())+300))
        return Preview(handle, summary['label'], tuple(summary['fields']), env['expires_at'], bool(current['exists']), current['revision'], migrated)

    def cancel(self, handle: str) -> None:
        self._captured.pop(handle, None)
        self._prepared.pop(handle, None)

    def _db(self) -> sqlite3.Connection:
        try:
            db = sqlite3.connect(self.journal_path, timeout=5, isolation_level=None)
            db.execute('PRAGMA synchronous=FULL')
            db.execute('CREATE TABLE IF NOT EXISTS journal (transfer_id TEXT PRIMARY KEY, digest TEXT NOT NULL, scope TEXT NOT NULL, status TEXT NOT NULL, expires_at INTEGER NOT NULL, receipt_ref TEXT, revision TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)')
            return db
        except sqlite3.Error:
            fail('STORAGE_UNAVAILABLE')

    def apply(self, handle: str, *, confirmed: bool, conflict_policy: str = 'keep') -> dict[str, str]:
        item = self._prepared.pop(handle, None)
        if item is None or not confirmed:
            fail('CANCELLED' if not confirmed else 'INVALID_INPUT')
        adapter, env, state, preview_current, digest, deadline = item
        if time.time() > deadline or env['expires_at'] < int(time.time()) - 120:
            fail('EXPIRED')
        if not adapter.authorize('apply', env['subject']):
            fail('DENIED')
        if conflict_policy not in ('create','replace'):
            fail('CONFLICT')
        if bool(preview_current['exists']) != (conflict_policy == 'replace'):
            fail('CONFLICT')
        current = adapter.current()
        if current != preview_current:
            fail('CONFLICT')
        transfer_id = env['transfer_id']
        scope = hashlib.sha256(json.dumps([self.app_id,adapter.state_id,env['subject']], separators=(',', ':')).encode()).hexdigest()
        db = self._db()
        try:
            db.execute('BEGIN IMMEDIATE')
            observed = int(time.time())
            last = db.execute('SELECT value FROM meta WHERE key="last_now"').fetchone()
            if last and observed < last[0] - 120:
                db.execute('ROLLBACK')
                fail('CLOCK_UNSAFE')
            db.execute('INSERT INTO meta(key,value) VALUES ("last_now",?) ON CONFLICT(key) DO UPDATE SET value=max(value,excluded.value)', (observed,))
            db.execute('DELETE FROM journal WHERE status IN ("APPLIED","FAILED") AND expires_at<?', (observed-120,))
            row = db.execute('SELECT digest,scope,status,receipt_ref,revision FROM journal WHERE transfer_id=?', (transfer_id,)).fetchone()
            if row:
                if row[0] != digest or row[1] != scope:
                    db.execute('ROLLBACK')
                    fail('REPLAY_CONFLICT')
                if row[2] == 'APPLIED':
                    db.execute('COMMIT')
                    return {'status':'already_applied','receipt_ref':row[3], 'revision':row[4]}
                if row[2] == 'FAILED' and adapter.lookup(transfer_id, env['subject']).get('status') == 'not_applied':
                    db.execute('UPDATE journal SET status="PENDING" WHERE transfer_id=? AND status="FAILED"', (transfer_id,))
                    db.execute('COMMIT')
                else:
                    db.execute('ROLLBACK')
                    fail('PENDING_RECONCILIATION')
            else:
                if db.execute('SELECT count(*) FROM journal WHERE status="PENDING" OR expires_at>=?', (observed-120,)).fetchone()[0] >= 10000:
                    db.execute('ROLLBACK')
                    fail('QUOTA_EXCEEDED')
                db.execute('INSERT INTO journal VALUES (?,?,?,?,?,?,?)', (transfer_id,digest,scope,'PENDING',env['expires_at'],None,None))
                db.execute('COMMIT')
        except sqlite3.Error:
            try: db.execute('ROLLBACK')
            except sqlite3.Error: pass
            fail('STORAGE_UNAVAILABLE')
        finally:
            db.close()
        try:
            result = adapter.apply(_clone(state), transfer_id, preview_current['revision'], env['subject'], conflict_policy)
        except Exception:  # noqa: BLE001 - adapter failure requires authoritative lookup
            result = adapter.lookup(transfer_id, env['subject'])
            if result.get('status') != 'applied':
                fail('COMMIT_UNCERTAIN')
        if result.get('status') == 'not_applied':
            db = self._db()
            try:
                db.execute('UPDATE journal SET status="FAILED" WHERE transfer_id=? AND digest=? AND scope=? AND status="PENDING"', (transfer_id,digest,scope))
            except sqlite3.Error:
                fail('STORAGE_UNAVAILABLE')
            finally:
                db.close()
            fail('CONFLICT')
        if result.get('status') != 'applied' or not isinstance(result.get('receipt_ref'), str) or not isinstance(result.get('revision'), str):
            fail('COMMIT_UNCERTAIN')
        db = self._db()
        try:
            db.execute('BEGIN IMMEDIATE')
            db.execute('UPDATE journal SET status="APPLIED",receipt_ref=?,revision=? WHERE transfer_id=? AND digest=? AND scope=? AND status="PENDING"',
                       (result['receipt_ref'],result['revision'],transfer_id,digest,scope))
            if db.total_changes != 1:
                fail('COMMIT_UNCERTAIN')
            db.execute('COMMIT')
        except sqlite3.Error:
            fail('COMMIT_UNCERTAIN')
        finally:
            db.close()
        return {'status':'applied','receipt_ref':result['receipt_ref'],'revision':result['revision']}

    def reconcile(self, transfer_id: str, state_id: str, subject: str | None) -> dict[str, str]:
        adapter = self.adapters.get(state_id)
        if adapter is None or not adapter.authorize('apply', subject):
            fail('DENIED')
        db = self._db()
        try:
            row = db.execute('SELECT scope,status,receipt_ref,revision FROM journal WHERE transfer_id=?',(transfer_id,)).fetchone()
            scope = hashlib.sha256(json.dumps([self.app_id,state_id,subject], separators=(',', ':')).encode()).hexdigest()
            if row is None or row[0] != scope:
                fail('DENIED')
            if row[1] == 'APPLIED':
                return {'status':'applied','receipt_ref':row[2],'revision':row[3]}
            lookup = adapter.lookup(transfer_id, subject)
            if lookup.get('status') == 'applied':
                db.execute('UPDATE journal SET status="APPLIED",receipt_ref=?,revision=? WHERE transfer_id=? AND status="PENDING"',
                           (lookup['receipt_ref'],lookup['revision'],transfer_id))
                return lookup
            return {'status':'not_applied' if lookup.get('status') == 'not_applied' else 'unknown'}
        except sqlite3.Error:
            fail('STORAGE_UNAVAILABLE')
        finally:
            db.close()


def create_handoff(*, app_id: str, journal_path: str | Path) -> Handoff:
    return Handoff(app_id=app_id, journal_path=journal_path)
