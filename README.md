# kayg-kotte / AppHandoff

An experimental, local-first checkpoint handoff library and CLI. A compatible app explicitly registers a task state, captures a checkpoint, encrypts it, and lets a receiver preview and confirm a guarded restore. The source stays intact. The v1 wire profile is public in [docs/protocol/v1.md](docs/protocol/v1.md); independent review and release gates remain open. **No registry package or stable release is claimed.**

## Local build and install

Prerequisites for this tested development environment: Node 24, npm, Python 3.12, and a C compiler or platform wheel for Python `cryptography`. From this repository:

```sh
npm ci --ignore-scripts
npm run build
node scripts/build-demo.mjs
npm pack --workspace packages/js --pack-destination /tmp
python3 -m venv .venv
.venv/bin/python -m pip install build
(cd packages/python && ../../.venv/bin/python -m build --outdir ../../artifacts/local)
.venv/bin/python -m pip install artifacts/local/kayg_kotte-0.1.0-py3-none-any.whl
```

The npm package is `kayg-kotte` locally; its CLI binary is `apphandoff`. The Python distribution is also `kayg-kotte`, imported as `apphandoff`. These registry names are **provisional and unverified**. Install local artifacts using `npm install /path/to/kayg-kotte-0.1.0.tgz` and `pip install /path/to/kayg_kotte-0.1.0-py3-none-any.whl`. No install hooks start a service. Browser demo dependencies are development only. The JavaScript core has no required runtime package dependency; `qrcode` and `jsqr` are optional QR peers.

For offline installation, download all matching wheel dependencies for the target Python/ABI first: `pip download -d wheelhouse 'cryptography>=46.0.7,<52' 'qrcode>=8.3.1,<9'`. Install with `pip install --no-index --find-links wheelhouse /path/to/wheel`. Mirror the npm tarball and optional QR peer tarballs, then install them from local paths with npm's `--offline --ignore-scripts` option. Build from source after obtaining pinned development dependencies once. The protocol never requires npm, PyPI, GitHub, a hosted relay, an account or telemetry at runtime.

## Run the tested synthetic draft

```sh
.venv/bin/apphandoff --help
.venv/bin/apphandoff doctor
.venv/bin/apphandoff demo init --store ./source.db
.venv/bin/apphandoff demo export --store ./source.db --out ./draft.ahandoff
.venv/bin/apphandoff demo import --store ./target.db --in ./draft.ahandoff
```

Export and import require a terminal for approval and the separate secret key. The key is never accepted on the command line. The demo stores its own draft in SQLite; the SDK journal stores only transaction metadata. Existing target work is kept by default; the importer asks for explicit `create` or `replace`. A lost key cannot be recovered. Do not put file and key in the same message, screenshot or URL.

JavaScript applications use `createHandoff({appId, journal})`, register an adapter with `capture`, `current`, `validate`, `authorize`, `summarize`, atomic `apply`, and authoritative `lookup`, then call `capture` → user approval → `seal`, or `inspect` → preview → user confirmation → `apply`. See the [real browser draft adapter](examples/vanilla-web/app.ts) and [React client component](examples/react-next/DraftHandoffPanel.tsx). Python offers the equivalent `create_handoff(app_id=..., journal_path=...)`; see the [SQLite demo adapter](packages/python/src/apphandoff/demo.py) and [Django transaction adapter](examples/django/handoff_demo/adapter.py). Only exact registered JSON leaf paths are eligible; apps supply their own schema and authorization. A setter or callback without atomic CAS and a durable receipt is not a safe apply adapter.

## Browser, QR and LAN

Run `node scripts/build-demo.mjs`, then `node scripts/serve-demo.mjs` and open the printed loopback URL. The demo uses local IndexedDB for its **app-owned** draft and SDK receipt metadata. It supports encrypted text/file import, QR canvas rendering and image decoding without remote assets, preview/cancel/confirm, and the optional LAN relay. QR data is capped at 900 ASCII bytes; larger checkpoints use encrypted file or LAN. Camera scanning is not implemented; import a QR image or paste text.

Start a separate relay explicitly: `node packages/js/dist/cli.js relay --host 127.0.0.1 --port 8765 --origin http://127.0.0.1:DEMO_PORT`. Enter the configured relay origin in both demo pages. The receiver creates an `aho1:` offer, shares it intentionally with the sender, and keeps the read capability. Upload reports only “uploaded”; the receiver must inspect, confirm a domain commit, and then ACK. The relay stores ciphertext in bounded memory and loses slots on restart. No idle polling or automatic discovery runs.

For two physical devices, serve both the demo and relay on a chosen private address over HTTPS with a certificate trusted by both devices: `node scripts/serve-demo.mjs --host PRIVATE_IP --port 8443 --cert cert.pem --key key.pem` and `apphandoff relay --host PRIVATE_IP --port 8765 --cert cert.pem --key key.pem --origin https://PRIVATE_IP:8443`. Configure the same exact relay URL in each app. The relay refuses non-loopback plaintext HTTP and wildcard/public binding. Certificate setup and firewall admission belong to the user; do not disable TLS verification. Private Wi-Fi isolation, browser private-network rules, CORS, or an untrusted certificate may block LAN; use encrypted file/QR fallback. Browser storage denial blocks apply; it must never be treated as a successful restore.

## Development checks and limits

Run `npm run build`, `node --test packages/js/test/*.test.mjs`, `PYTHONPATH=packages/python/src .venv/bin/python -m unittest discover -s packages/python/tests -v`, and `PYTHONPATH=packages/python/src:examples/django .venv/bin/python examples/django/manage.py test handoff_demo`. Browser and relay tests bind loopback and need local socket permission. [Status and test mapping](docs/engineering/status.md) distinguish actual passes from blocked release gates.

This is a one-shot business-state transfer, not account/session cloning or live sync. An app must authorize the target subject and enforce schema, CAS, and idempotency in its own domain transaction. Managed runtimes cannot guarantee secret memory erasure; copied ciphertext plus its key can be decrypted after the UI expiry. Browser storage may be evicted. See [SECURITY.md](SECURITY.md) and [support limitations](docs/support.md).
