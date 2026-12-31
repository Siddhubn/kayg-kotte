#!/usr/bin/env bash
set -euo pipefail
npm run build
node node_modules/typescript/bin/tsc -p examples/vanilla-web/tsconfig.json
node node_modules/typescript/bin/tsc -p examples/react-next/tsconfig.json
node scripts/build-demo.mjs
node --test packages/js/test/*.test.mjs
PYTHONPATH=packages/python/src python -m unittest discover -s packages/python/tests -v
PYTHONPATH=packages/python/src:examples/django python examples/django/manage.py test handoff_demo -v 1
ruff check packages/python/src/apphandoff examples/django/handoff_demo
PYTHONPATH=packages/python/src mypy --strict packages/python/src/apphandoff
