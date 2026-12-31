/** Public v1 package entry point. */
export {HandoffError} from './codec.js';
export type {Json} from './codec.js';
export {createHandoff, Handoff} from './state.js';
export type {Adapter, Journal, JournalRecord, Preview, Receipt, Lookup, Snapshot, Current} from './state.js';
export {IndexedDBJournal, createIndexedDBJournal} from './indexeddb-journal.js';
