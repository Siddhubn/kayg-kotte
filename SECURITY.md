# Security policy

This development build is not independently audited and is not a stable release. The v1 profile uses platform AES-256-GCM via WebCrypto and Python cryptography, but the parser, journal, relay, and application integration still require independent review before a stable release.

Do not place transfer keys, receiver offers, tokens, real user payloads, or vulnerability details in public issues. Until a verified private advisory/contact channel is configured on the intended repository, report a suspected vulnerability privately to the project owner through an already trusted channel. We will not claim a response SLA before a maintainer establishes one. Public issue reports can cover nonsensitive bugs with synthetic data.

The SDK cannot protect a compromised endpoint or malicious host adapter, replace app authorization, establish user identity from a capsule, or guarantee exactly-once external effects. The receiver must independently authorize its target account/entity and keep a durable domain receipt with CAS. JavaScript/Python managed memory cannot guarantee key erasure. The relay sees IP, timing, ciphertext size and capability traffic; it cannot decrypt without the separate offer key. Use trusted TLS for non-loopback LAN. Keep source checkpoints until an authoritative local receipt is confirmed.

The release checklist and audit state are in `docs/engineering/status.md`. No claims of zero vulnerabilities are made.
