import {startRelay} from '../dist/relay.js';
const relay=await startRelay({port:0});
process.stdout.write(relay.address+'\n');
process.on('SIGTERM',async()=>{await relay.close();process.exit(0);});
