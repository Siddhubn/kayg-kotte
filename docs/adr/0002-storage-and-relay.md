# ADR 0002: Host atomic receipts, local journals and ephemeral relay

Status: development decision, pending independent review. Date: 2026-12-31.

The SDK reserves a globally unique transfer ID in a durable journal before calling an app adapter. Python uses SQLite with synchronous writes; browsers may use IndexedDB. The app adapter must atomically CAS its target and record an authoritative receipt in its own domain transaction. A pending or uncertain outcome is reconciled by app lookup; the SDK does not blindly retry. This avoids claiming exactly-once external effects. Journal eviction/corruption and clock rollback remain release risks requiring more tests.

The optional Node relay uses fixed paths, split random bearer capabilities, bounded memory and ciphertext-only slots. Loopback HTTP is permitted for local development; non-loopback requires TLS and a private bind address. No discovery, public server, key upload or background start is allowed. Slots are ephemeral, so restart requires a fresh offer or portable fallback. Browser CORS is opt-in by exact origin.

Alternatives considered: a hosted relay or mandatory database would violate offline/self-owned operation; an in-memory SDK dedupe Map would not survive crashes; auto retrying app mutation would risk duplicate effects. Required follow-up: independent review, browser storage eviction/multi-tab faults, TLS device QA, rate/load/soak tests, and documented operational limits.
