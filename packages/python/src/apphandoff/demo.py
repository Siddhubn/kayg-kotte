"""App-owned transactional synthetic draft used by the local CLI demo."""
from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any

from .codec import fail


class DraftAdapter:
    state_id = 'draft'
    schema_version = 1
    allowed_paths = ('/text', '/cursor')

    def __init__(self, path: str | Path):
        self.path = Path(path)

    def _db(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, timeout=5, isolation_level=None)
        db.execute('PRAGMA synchronous=FULL')
        db.execute('CREATE TABLE IF NOT EXISTS draft (id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,text TEXT NOT NULL,cursor INTEGER NOT NULL)')
        db.execute('CREATE TABLE IF NOT EXISTS receipt (transfer_id TEXT PRIMARY KEY,revision INTEGER NOT NULL)')
        return db

    def init(self, text: str = 'A local draft') -> None:
        db = self._db()
        try:
            db.execute('INSERT OR IGNORE INTO draft VALUES (1,1,?,?)', (text,len(text)))
        finally:
            db.close()

    def capture(self) -> dict[str, Any]:
        db = self._db()
        try:
            row = db.execute('SELECT revision,text,cursor FROM draft WHERE id=1').fetchone()
        finally:
            db.close()
        if row is None:
            fail('VALIDATION_FAILED')
        return {'state':{'text':row[1],'cursor':row[2]},'revision':str(row[0]),'subject':None}

    def current(self) -> dict[str, Any]:
        db = self._db()
        try:
            row = db.execute('SELECT revision FROM draft WHERE id=1').fetchone()
        finally:
            db.close()
        return {'exists':row is not None,'revision':str(row[0]) if row else None,'subject':None}

    def validate(self, state: Any, version: int) -> None:
        if version != 1 or not isinstance(state, dict) or set(state) != {'text','cursor'} or type(state['text']) is not str or len(state['text']) > 10000 or type(state['cursor']) is not int or not 0 <= state['cursor'] <= len(state['text']):
            fail('VALIDATION_FAILED')

    def authorize(self, operation: str, subject: str | None) -> bool:
        return subject is None and operation in ('capture','inspect','apply')

    def summarize(self, state: Any) -> dict[str, Any]:
        return {'label':'Local draft', 'fields':['Text length: '+str(len(state['text'])),'Cursor position']}

    def apply(self, state: Any, transfer_id: str, expected_revision: str | None,
              subject: str | None, policy: str) -> dict[str, str]:
        self.validate(state,1)
        if subject is not None:
            fail('DENIED')
        db = self._db()
        try:
            db.execute('BEGIN IMMEDIATE')
            prior = db.execute('SELECT revision FROM receipt WHERE transfer_id=?',(transfer_id,)).fetchone()
            if prior:
                db.execute('COMMIT')
                return {'status':'applied','receipt_ref':transfer_id,'revision':str(prior[0])}
            row = db.execute('SELECT revision FROM draft WHERE id=1').fetchone()
            if policy == 'create' and row is None and expected_revision is None:
                new_revision = 1
                db.execute('INSERT INTO draft VALUES (1,?,?,?)',(new_revision,state['text'],state['cursor']))
            elif policy == 'replace' and row is not None and expected_revision == str(row[0]):
                new_revision = row[0]+1
                db.execute('UPDATE draft SET revision=?,text=?,cursor=? WHERE id=1 AND revision=?',
                           (new_revision,state['text'],state['cursor'],row[0]))
            else:
                db.execute('ROLLBACK')
                return {'status':'not_applied','reason':'conflict'}
            db.execute('INSERT INTO receipt VALUES (?,?)',(transfer_id,new_revision))
            db.execute('COMMIT')
            return {'status':'applied','receipt_ref':transfer_id,'revision':str(new_revision)}
        except sqlite3.Error:
            try: db.execute('ROLLBACK')
            except sqlite3.Error: pass
            fail('STORAGE_UNAVAILABLE')
        finally:
            db.close()

    def lookup(self, transfer_id: str, subject: str | None) -> dict[str, str]:
        if subject is not None:
            fail('DENIED')
        db = self._db()
        try:
            row = db.execute('SELECT revision FROM receipt WHERE transfer_id=?',(transfer_id,)).fetchone()
            return {'status':'applied','receipt_ref':transfer_id,'revision':str(row[0])} if row else {'status':'not_applied'}
        finally:
            db.close()
