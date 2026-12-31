import json
import platform
import resource
import statistics
import sys
import time
from apphandoff.codec import make_envelope,seal_envelope,open_capsule

state={k:v*250000 for k,v in [('a','x'),('b','y'),('c','z'),('d','w')]}
samples=[]
for i in range(35):
    env=make_envelope(app_id='org.example.notes',state_id='draft',schema_version=1,revision='r1',subject=None,state=state)
    begin=time.perf_counter()
    capsule,key=seal_envelope(env)
    open_capsule(capsule,key,expected_app='org.example.notes',expected_state='draft')
    if i>=5:samples.append((time.perf_counter()-begin)*1000)
samples.sort()
print(json.dumps({'date':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'platform':platform.platform(),
                  'python':sys.version.split()[0],'cpu':platform.processor(),'samples':30,
                  'p50Ms':samples[14],'p95Ms':samples[28],'maxMs':samples[29],
                  'maxRssKiB':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss},indent=2))
