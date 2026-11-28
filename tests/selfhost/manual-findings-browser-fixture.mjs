// Production browser acceptance, synthetic storage only. No live connections.
import {writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {monthlyFixture} from './monthly-fixture.mjs';
const out=resolve(process.env.SOL_MANUAL_BROWSER_EVIDENCE||'.hermes/evidence/manual-findings-browser');mkdirSync(out,{recursive:true});
const f=await monthlyFixture(null,{directory:join(out,'data')});await f.start();
writeFileSync(join(out,'fixture.json'),JSON.stringify({syntheticOnly:true,base:f.base,authorization:f.authorization,directory:f.directory,siteId:f.siteId},null,2),{mode:0o600});
console.log(JSON.stringify({ready:true,base:f.base,directory:f.directory}));
let closing=false;async function stop(){if(closing)return;closing=true;await f.stop();process.exit(0);}process.on('SIGTERM',stop);process.on('SIGINT',stop);setInterval(()=>{},60000);
