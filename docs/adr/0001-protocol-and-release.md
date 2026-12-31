# ADR 0001: v1 codec and local release posture

Status: accepted for local development, pending independent review. Date: 2026-12-28.

## Decision

Implement the supplied fixed JWE direct AES-256-GCM profile with WebCrypto and Python `cryptography` AESGCM. Strict bounded JSON decoding precedes semantic validation; no crypto fallback. Use only fixture keys in tests. Keep package metadata on provisional `kayg-kotte` and never publish until ownership is verified. Use an initial `0.1.0` development version rather than claim stable `1.0.0`.

## Rationale and tradeoffs

Platform AEAD removes custom cipher risk. The exact protected header, AAD, canonical base64url and known-answer fixtures constrain interoperability. A dedicated JS JSON parser is needed because `JSON.parse` discards duplicate keys; Python uses `object_pairs_hook` after a bounded pre-scan. A parser bug remains a material review risk. Managed-language memory cannot promise key erasure. No import-time I/O or external service is required.

## Obligations

Test positive/negative fixtures, malicious lengths/depth/keys/number cases, cross-runtime randomized transfer and production key/IV randomness. Independently review crypto and parser before stable release. Verify npm/PyPI name ownership, complete all P0 and release gates on exact artifacts. This ADR does not alter v1 wire semantics.
