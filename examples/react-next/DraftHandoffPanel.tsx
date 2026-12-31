'use client';
/** SSR-safe React integration: host provides a real app-owned adapter. */
import {useEffect,useRef,useState} from 'react';
import {createHandoff,createIndexedDBJournal,HandoffError} from '../../packages/js/src/index.js';
import type {Adapter,Handoff,Preview} from '../../packages/js/src/index.js';

type Props={appId:string;adapter:Adapter};
export function DraftHandoffPanel({appId,adapter}:Props){
  const instance=useRef<Handoff|null>(null);
  const [enabled,setEnabled]=useState(false),[status,setStatus]=useState('Transfer is off.');
  const [captured,setCaptured]=useState<Preview|null>(null),[prepared,setPrepared]=useState<Preview|null>(null);
  const [capsule,setCapsule]=useState(''),[key,setKey]=useState(''),[incoming,setIncoming]=useState(''),[incomingKey,setIncomingKey]=useState('');
  const [showSecret,setShowSecret]=useState(false),[policy,setPolicy]=useState<'keep'|'create'|'replace'>('keep');
  useEffect(()=>{
    if(!enabled)return;
    const handoff=createHandoff({appId,journal:createIndexedDBJournal()});
    handoff.register(adapter);instance.current=handoff;
    return ()=>{handoff.dispose();instance.current=null;};
  },[enabled,appId,adapter]);
  const run=(task:()=>Promise<void>)=>task().catch(error=>setStatus('Transfer error: '+(error instanceof HandoffError?error.code:'INTERNAL_ERROR')));
  return <section aria-label="Draft handoff">
    <h2>Move this draft</h2><p role="status" aria-live="polite">{status}</p>
    {!enabled?<button onClick={()=>setEnabled(true)}>Enable handoff</button>:<>
      <button onClick={()=>run(async()=>{const next=await instance.current!.capture(adapter.stateId);setCaptured(next);setStatus('Review capture before export.');})}>Capture</button>
      {captured&&<><p>{captured.label}: {captured.fields.join(', ')}</p><button onClick={()=>run(async()=>{const result=await instance.current!.seal(captured.handle,true);setCapsule(result.capsule);setKey(result.key??'');setCaptured(null);setStatus('Encrypted export ready. Key is separate.');})}>Approve export</button><button onClick={()=>{instance.current?.cancel(captured.handle);setCaptured(null);setStatus('Export cancelled.');}}>Cancel</button></>}
      {capsule&&<><label htmlFor="out-capsule">Encrypted text</label><textarea id="out-capsule" readOnly value={showSecret?'':capsule}/><button onClick={()=>setShowSecret(false)}>Show encrypted text</button><button onClick={()=>setShowSecret(true)}>Show separate key</button>{showSecret&&<output aria-label="Transfer key">{key}</output>}</>}
      <label htmlFor="in-capsule">Received encrypted text</label><textarea id="in-capsule" value={incoming} onChange={e=>setIncoming(e.target.value)}/>
      <label htmlFor="in-key">Separate key</label><input id="in-key" autoComplete="off" value={incomingKey} onChange={e=>setIncomingKey(e.target.value)}/>
      <button onClick={()=>run(async()=>{const next=await instance.current!.inspect(incoming,incomingKey,adapter.stateId);setPrepared(next);setStatus('Validated preview; no local write yet.');})}>Inspect</button>
      {prepared&&<><p>{prepared.label}; current state exists: {String(prepared.targetExists)}</p><label htmlFor="conflict">Target choice</label><select id="conflict" value={policy} onChange={e=>setPolicy(e.target.value as typeof policy)}><option value="keep">Keep current</option><option value="create">Create when empty</option><option value="replace">Replace existing</option></select><button onClick={()=>run(async()=>{const result=await instance.current!.apply(prepared.handle,true,policy);setPrepared(null);setStatus('Commit status: '+result.status);})}>Confirm apply</button><button onClick={()=>{instance.current?.cancel(prepared.handle);setPrepared(null);setStatus('Preview cancelled.');}}>Cancel preview</button></>}
    </>}
  </section>;
}
