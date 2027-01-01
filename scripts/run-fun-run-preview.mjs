// User-owned offline review only. No environment keys; no network calls to
// government VAHAN, Render, Neon or AI. Bind loopback only.
import { createFixtureServer } from './fixtures/e-dashboard.mjs';
const port=Number(process.argv[2]??8475);
if(!Number.isSafeInteger(port)||port<1024||port>65535)throw new Error('Choose a valid local port (1024–65535).');
const server=createFixtureServer({reviewMode:true});
server.listen(port,'127.0.0.1',()=>console.log('VAHAN private offline review: http://127.0.0.1:'+port+'\nLeave this window open while reviewing. Ctrl+C stops it.'));
