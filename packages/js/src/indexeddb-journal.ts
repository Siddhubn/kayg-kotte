/** Browser receipt metadata journal. The host adapter still owns atomic domain receipts. */
import {HandoffError} from './codec.js';
import type {Journal,JournalRecord,Receipt} from './state.js';

const unavailable=():never=>{throw new HandoffError('STORAGE_UNAVAILABLE');};
export class IndexedDBJournal implements Journal {
  private db?:Promise<IDBDatabase>;
  constructor(readonly name='apphandoff-journal-v1') {if(!/^[a-zA-Z0-9._-]{1,128}$/.test(name))throw new HandoffError('INVALID_INPUT');}
  private open():Promise<IDBDatabase>{
    if(!this.db){
      this.db=new Promise<IDBDatabase>((resolve,reject)=>{
        if(typeof indexedDB==='undefined'){reject(new HandoffError('STORAGE_UNAVAILABLE'));return;}
        const request=indexedDB.open(this.name,1);
        request.onupgradeneeded=()=>{request.result.createObjectStore('records',{keyPath:'transferId'});};
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(new HandoffError('STORAGE_UNAVAILABLE'));
        request.onblocked=()=>reject(new HandoffError('STORAGE_UNAVAILABLE'));
      });
    }
    return this.db;
  }
  async reserve(record:JournalRecord):Promise<JournalRecord|null>{
    const db=await this.open();
    return new Promise<JournalRecord|null>((resolve,reject)=>{
      const tx=db.transaction('records','readwrite'),store=tx.objectStore('records');
      let prior:JournalRecord|null=null;
      tx.oncomplete=()=>resolve(prior);
      tx.onerror=()=>reject(new HandoffError('STORAGE_UNAVAILABLE'));
      tx.onabort=()=>reject(new HandoffError('STORAGE_UNAVAILABLE'));
      const get=store.get(record.transferId);
      get.onsuccess=()=>{
        if(get.result){prior=get.result as JournalRecord;return;}
        const count=store.count();
        count.onsuccess=()=>{if(count.result>=10000){tx.abort();return;}store.add(record);};
      };
    });
  }
  async complete(transferId:string,digest:string,scope:string,receipt:Receipt):Promise<void>{
    const db=await this.open();
    return new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('records','readwrite'),store=tx.objectStore('records');
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(new HandoffError('STORAGE_UNAVAILABLE'));
      tx.onabort=()=>reject(new HandoffError('STORAGE_UNAVAILABLE'));
      const get=store.get(transferId);
      get.onsuccess=()=>{
        const old=get.result as JournalRecord|undefined;
        if(!old||old.digest!==digest||old.scope!==scope||old.status!=='PENDING'){tx.abort();return;}
        store.put({...old,status:'APPLIED',receiptRef:receipt.receiptRef,revision:receipt.revision});
      };
    });
  }
  async get(transferId:string):Promise<JournalRecord|null>{
    const db=await this.open();
    return new Promise<JournalRecord|null>((resolve,reject)=>{
      const tx=db.transaction('records','readonly'),request=tx.objectStore('records').get(transferId);
      request.onsuccess=()=>resolve((request.result as JournalRecord|undefined)??null);
      request.onerror=()=>reject(new HandoffError('STORAGE_UNAVAILABLE'));
    });
  }
  dispose():void{this.db?.then(db=>db.close()).catch(()=>{});this.db=undefined;}
}
export function createIndexedDBJournal(name?:string):Journal{return new IndexedDBJournal(name);}
