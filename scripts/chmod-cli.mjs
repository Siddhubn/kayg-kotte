import {chmodSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
chmodSync(resolve(dirname(fileURLToPath(import.meta.url)),'../packages/js/dist/cli.js'),0o755);
