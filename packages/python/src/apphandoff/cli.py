"""Explicit local demo and diagnostic CLI. Secrets require an interactive terminal."""
from __future__ import annotations

import argparse
import getpass
import os
import secrets
import sys
from pathlib import Path

from . import HandoffError, create_handoff
from .codec import MAX_CAPSULE
from .demo import DraftAdapter


def _write_exclusive(path: Path, data: bytes) -> None:
    if len(data) > MAX_CAPSULE:
        raise HandoffError('LIMIT_EXCEEDED')
    temp = path.with_name('.'+path.name+'.'+secrets.token_hex(12)+'.tmp')
    try:
        with temp.open('xb') as file:
            os.chmod(temp,0o600)
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        os.link(temp,path)
        directory = os.open(path.parent,os.O_RDONLY)
        try: os.fsync(directory)
        finally: os.close(directory)
    except (OSError, FileExistsError):
        raise HandoffError('IO_FAILED') from None
    finally:
        temp.unlink(missing_ok=True)


def _read_bounded(path: Path) -> bytes:
    try:
        with path.open('rb') as file:
            data = file.read(MAX_CAPSULE+1)
    except OSError:
        raise HandoffError('IO_FAILED') from None
    if len(data)>MAX_CAPSULE:
        raise HandoffError('LIMIT_EXCEEDED')
    return data


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog='apphandoff',description='Local-first encrypted checkpoint transfer (development build)')
    sub = parser.add_subparsers(dest='command',required=True)
    sub.add_parser('doctor',help='Report local runtime capability; no network probe')
    demo = sub.add_parser('demo',help='Synthetic local SQLite draft')
    demos = demo.add_subparsers(dest='action',required=True)
    for name in ('init','export','import'):
        cmd = demos.add_parser(name)
        cmd.add_argument('--store',type=Path,required=True)
        if name=='export':cmd.add_argument('--out',type=Path,required=True)
        if name=='import':cmd.add_argument('--in',dest='source',type=Path,required=True)
    args = parser.parse_args(argv)
    if args.command=='doctor':
        import cryptography
        print('AppHandoff development build; Python '+sys.version.split()[0]+'; cryptography '+cryptography.__version__+'; offline codec available; durable apply requires writable SQLite journal')
        return 0
    adapter = DraftAdapter(args.store)
    if args.action=='init':
        adapter.init()
        print('Local synthetic draft initialized (existing draft retained).')
        return 0
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        print('Interactive terminal required for secret and approval.',file=sys.stderr)
        return 2
    handoff = create_handoff(app_id='org.example.notes',journal_path=args.store.with_suffix('.journal.db'))
    handoff.register(adapter)
    try:
        if args.action=='export':
            preview = handoff.capture('draft')
            print(preview.label+', '+', '.join(preview.fields),file=sys.stderr)
            if input('Export encrypted draft? [yes/no] ').strip().lower()!='yes':
                handoff.cancel(preview.handle);return 1
            capsule,key = handoff.seal(preview.handle,approved=True)
            _write_exclusive(args.out,capsule.encode('ascii')+b'\n')
            print('Encrypted file written. Transfer key separately; anyone holding both can decrypt it.',file=sys.stderr)
            print(key,file=sys.stderr)
            return 0
        file_capsule = _read_bounded(args.source)
        key = getpass.getpass('Separate transfer key: ')
        preview = handoff.inspect(capsule=file_capsule,key=key,expected_state_id='draft')
        print(preview.label+', '+', '.join(preview.fields),file=sys.stderr)
        print('Current target exists: '+str(preview.target_exists),file=sys.stderr)
        choice = input('Choose create or replace, then type yes to confirm (e.g. create yes): ').strip().lower().split()
        if len(choice)!=2 or choice[1]!='yes':
            handoff.cancel(preview.handle);return 1
        receipt = handoff.apply(preview.handle,confirmed=True,conflict_policy=choice[0])
        print('Committed receipt status: '+receipt['status'],file=sys.stderr)
        return 0
    except HandoffError as error:
        print('AppHandoff error: '+error.code,file=sys.stderr)
        return 1


if __name__=='__main__':
    raise SystemExit(main())
