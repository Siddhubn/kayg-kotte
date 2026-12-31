import {webcrypto} from 'node:crypto';
import {createInterface} from 'node:readline';
import {createHandoff} from '../dist/index.js';
import {createReceiverOffer} from '../dist/lan.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const records = new Map();
const journal = {
  async reserve(record) {
    const prior = records.get(record.transferId);
    if (!prior) records.set(record.transferId, record);
    return prior ?? null;
  },
  async complete(id, digest, scope, receipt) {
    records.set(id, {...records.get(id), status: 'APPLIED', receiptRef: receipt.receiptRef, revision: receipt.revision});
  },
  async get(id) { return records.get(id) ?? null; },
};
let state = null;
let receipt = null;
const handoff = createHandoff({appId: 'org.example.notes', journal});
handoff.register({
  stateId: 'draft', schemaVersion: 1, allowedPaths: ['/text', '/cursor'],
  capture() { throw Error('receiver only'); },
  current() { return {exists: false, revision: null, subject: null}; },
  validate(value) {
    if (!value || Object.keys(value).sort().join(',') !== 'cursor,text' ||
        typeof value.text !== 'string' || !Number.isInteger(value.cursor)) throw Error('schema');
  },
  authorize() { return true; },
  summarize() { return {label: 'Draft', fields: ['Text', 'Cursor']}; },
  apply(value, context) {
    if (state || context.expectedRevision !== null) return {status: 'not_applied'};
    state = value;
    receipt = {status: 'applied', receiptRef: context.transferId, revision: '1'};
    return receipt;
  },
  lookup() { return receipt ?? {status: 'not_applied'}; },
});

const session = await createReceiverOffer(process.argv[2], 60);
process.stdout.write(session.offerText() + '\n');
for await (const line of createInterface({input: process.stdin})) {
  if (line !== 'go') throw Error('unexpected command');
  const preview = await session.inspect(handoff, 'draft');
  if (!preview || preview.targetExists) throw Error('missing or wrong preview');
  const result = await session.applyAndAck(handoff, preview.handle, 'create', true);
  process.stdout.write(JSON.stringify({state, status: result.receipt.status, acknowledged: result.acknowledged}) + '\n');
  break;
}
