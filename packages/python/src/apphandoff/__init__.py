"""Registered application handoff API.

The low-level codec is an implementation detail; applications use ``Handoff``
so capture, authorization, preview, and durable apply cannot be skipped by the
normal package entry point.
"""
from .codec import HandoffError
from .state import Handoff, Preview, create_handoff

__all__ = [
    'Handoff',
    'HandoffError',
    'Preview',
    'create_handoff',
]
