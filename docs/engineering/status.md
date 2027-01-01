# Execution ledger

Updated 2027-01-01, Asia/Kolkata. Project: `kayg-kotte` / AppHandoff. Public source: https://github.com/Siddhubn/kayg-kotte. Baseline source commit: `892bf59db2d8310042962d3cffc92621daeaf2f7` on `main`. Local evidence branch: `fix/public-api-release-evidence`. No tag, registry version or public package release exists. Local task IDs AH-001 through AH-010 follow `context/release/IMPLEMENTATION-ROADMAP.md`; GitHub roadmap issues are #1–#6. The [categorized issue backlog](issue-backlog.md) records 110 granular issues and verified labels.

## Inventory and decisions

- The selected folder initially contained only user-supplied `AGENTS.md`, `prd.md`, `context/`, and its ZIP. It was not a Git repository. The 18 context manifest entries verified. These input files remain unchanged and are excluded from Git/package content. Public v1 fixture/schema copies are under `protocol/`; protocol text is under `docs/protocol/v1.md`.
- Initialized a local Git repository without overwriting prior history. Connected GitHub login and local `gh` login both identified `Siddhubn`; `Siddhubn/kayg-kotte` returned 404 before creation. Created the public repository, pushed `main`, and confirmed its public visibility and default branch. No supplied input file is tracked.
- Public roadmap: [#1 protocol/auth/crash](https://github.com/Siddhubn/kayg-kotte/issues/1), [#2 browser/QR/device](https://github.com/Siddhubn/kayg-kotte/issues/2), [#3 LAN/interop/load](https://github.com/Siddhubn/kayg-kotte/issues/3), [#4 matrix/artifacts](https://github.com/Siddhubn/kayg-kotte/issues/4), [#5 independent security review](https://github.com/Siddhubn/kayg-kotte/issues/5), [#6 release coordination](https://github.com/Siddhubn/kayg-kotte/issues/6). Initial CI [run 52964992684](https://github.com/Siddhubn/kayg-kotte/actions/runs/52964992684) had a failed Linux full gate (browser test clicked capture before asynchronous save completed, 14/15 JS tests); a focused regression fix is on this branch. Matrix jobs were still queued at last check. Branch protection GET returned 404 (not configured/verified).
- Direct npm lookup returned E404 and PyPI index returned no distribution for `kayg-kotte` on 2026-12-31. This is only an availability signal, not namespace ownership or publishing authorization. Exact publish destinations and trusted publisher configuration remain unverified.
- ADR-0001 covers strict JWE, parser, provisional package name; ADR-0002 covers app atomic receipts, journal, relay. Local package metadata is `0.1.0` development, never represented as stable 1.0.

## Requirements and test mapping

The full FR/NFR-to-T01..T26 mapping is in `docs/quality/traceability.csv`. “Partial” means a real implemented slice exists but the complete P0 gate is not met.

| Requirement | State | Implemented evidence | Missing release evidence |
|---|---|---|---|
| FR-01..02 | Partial | JS/Python explicit adapters, allowlisted state, strict JSON; JS tests and Python tests | import side-effect probes, broader malformed host-object and schema matrix |
| FR-03, FR-14 | Partial | `protocol/`, shared fixtures, codec tests, randomized JS↔Python | independent JOSE review, complete boundary/property corpus |
| FR-04..06 | Partial | Python SQLite and JS IndexedDB journal paths, explicit preview/CAS/replay tests | multi-process/tab, storage eviction, crash fault matrix, migration gaps/merge policy |
| FR-07 | Partial | Python TTY CLI file import/export, browser file/text demo, pack smoke | Windows/macOS file safety, browser file race/quota faults |
| FR-08 | Partial | optional local JS QR render/decode and Python SVG render, Chrome image-import E2E | physical devices, camera optional UX decision, broader QR scanner matrix |
| FR-09 | Partial | Node relay, JS/Python clients, four JS/Python sender/receiver pair directions, loopback TLS and Chrome CORS LAN E2E | private LAN physical devices, quota/load/soak/fault tests |
| FR-10..12 | Partial | expiry/size/scope/authorization/error/replay cases in local suites | exhaustive timeout/cancel/clock/restart/privacy negative matrix |
| FR-13 | Partial | no core runtime service; clean local tarball/wheel offline install performed | isolated no-DNS test and all claimed platforms |
| FR-15 | Partial | vanilla browser, React SSR, Python CLI, Django transaction samples; docs | accessibility/manual mobile QA and quickstart usability measurement |
| FR-16 | Partial | local artifacts, audit/SBOM prototypes, README/security/support docs | exact commit artifact gate, independent review, full scans, CI/PR/provenance/publish |
| FR-17 | P1 excluded | none | after P0 |
| NFR-01..03 | Partial | local-only design and bounded codec/relay tests | network namespace/denied storage and hard-bound matrix |
| NFR-04 | Partial | 30-sample desktop codec benchmark and core bundle sizing in evidence | 100-client/30-min relay load, mobile measurements, install footprint |
| NFR-05..08 | Partial | Linux Node 24/Python 3.12/Chrome, strict TS/mypy/Ruff, actual examples | Node 22, Python 3.11/13/14, Windows/macOS, Firefox/WebKit, devices, full concurrency |
| NFR-09 | Partial | threat model input, npm/Python advisory snapshots, license/SBOM draft | full secret scan, independent competent review, fresh exact-commit audit |

## Actual local checks

- `PATH="$PWD/.venv/bin:$PATH" bash scripts/check-local.sh` on 2026-12-31: PASS, JS 15/15, Python 11/11, Django 3/3, TypeScript + demo type checks + Ruff + mypy. `scripts/check-local.sh` builds the browser demo and runs Chrome, TLS and local sockets. Log (ephemeral): `/tmp/kayg-check.log`. Tests: `packages/js/test/`, `packages/python/tests/`, `examples/django/handoff_demo/tests.py`.
- After the Python root API restriction, browser test timing fix, and four-direction LAN test, the same complete gate passed locally: JS 15/15, Python 12/12, Django 3/3, types, Ruff and mypy. Ephemeral log: `/tmp/kayg-check-lan4.log`. The first sandboxed attempt without socket permissions failed 5 socket/browser tests; rerunning with local socket permissions passed. This does not replace remote CI.
- Both runtimes passed all supplied positive/negative known-answer fixtures and a seeded 10,000 valid plus 10,000 hostile JSON input run per runtime. Cross-runtime randomized portable transfer passed both directions. JS→JS, JS→Python, Python→Python, and Python→JS LAN via Node relay all passed locally.
- Browser E2E: headless Google Chrome on Linux passed file/text preview/cancel/apply, real QR PNG decode, and two isolated-context LAN offer/upload/commit/ACK. React SSR rendering and Django ORM transaction tests passed. No physical device evidence.
- Exact-commit `892bf59` npm tarball and Python wheel/sdist were built and installed from local artifacts with registry access disabled in clean Node/Python environments. At `eeb54cc`, all three were rebuilt and the npm tarball and Python wheel were installed in new isolated offline environments; CLI doctor and imports passed. Hashes and filenames for both builds are in `docs/quality/release-evidence/0.1.0/artifact-manifest.json`; artifact bytes are in ignored `artifacts/892bf59/` and `artifacts/eeb54cc/`. Neither build is approved for publication. The Python build emits a setuptools warning for legacy `license = {text = "MIT"}` metadata that must be modernized before stable packaging.
- Draft [PR #7](https://github.com/Siddhubn/kayg-kotte/pull/7) contains the browser CI race fix, Python entry-point restriction, four-direction LAN test and evidence. Its `309b7af` CI run had a passing Linux full gate; the later `eeb54cc` run completed successfully. This is not independent review or a complete release gate.
- Subsequent CI results: the `eeb54cc` run completed successfully; the `3fab2d8` run completed with 24 successful jobs and one cancelled macOS Node 22/Python 3.13 smoke job, so GitHub concluded failure. Granular issue #88 tracks obtaining an actual pass. On 2027-01-01 the remote issue list contained 116 unique issues: six roadmap issues plus 110 granular items in 11 categories, with no missing category/type/P0 labels or granular acceptance text.
- `npm audit` snapshot in `docs/quality/release-evidence/0.1.0/npm-audit.json`: 0 findings on 2026-12-31. Python installed-package audit after updating isolated pip to 26.3.1 recorded 0 known dependency advisories on 2026-12-31; the unpublished first-party `kayg-kotte` package is marked skipped by the advisory service, and the optional QR extra was absent from this particular clean environment. These snapshots are not independent review or guarantees. SPDX draft lists 74 development/installed packages with declared licenses; direct runtime JS core has no package dependency.
- Desktop 30-sample codec benchmark evidence: `docs/quality/release-evidence/0.1.0/benchmark-js.json` and `benchmark-python.json`. JS p95 129.2 ms; Python p95 142.8 ms; JS core gzip 5,434 bytes. Hardware and RSS are in JSON. Relay 100-client target and 30-minute soak not measured.

## Release blockers and next work

Stable 1.0 is blocked by incomplete P0/fault/security/performance matrix; no independent security reviewer; no actual Android/iOS two-device QA; no full OS/runtime/browser matrix; no verified passing CI/PR protections; and no trusted publisher/registry ownership verification. No source tag, provenance, registry publication or GitHub release exists. Do not use `latest`/stable language for this build. Next: resolve CI results, finish crash/concurrency/limits and browser cross-engine tests, rebuild and re-smoke packaging on a reviewed commit, arrange independent security and real-device review, verify owned public destination and publishing setup, then follow `context/release/RELEASE-GATES.md` without bypasses.
