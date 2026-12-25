import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {seal,unseal,envelopeLines,readEnvelopeLines,validateBundle} from '../lib/insights-private-delivery.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const meta={kind:'monthly-draft',month:'2026-10',runId:'1234',commit:'a'.repeat(40)};
const edition=JSON.stringify({month:meta.month,publishable:false,status:'draft-only'}),html='<html>Fictional private draft</html>';
const payload={kind:'monthly-draft',month:meta.month,edition,html,receipt:{month:meta.month,publishable:false,status:'ready-for-review',editionSha256:sha(edition),htmlSha256:sha(html)}};
assert.equal(validateBundle(payload,meta.month).status,'draft-only');
const e=seal(payload,publicKey,meta);const log=envelopeLines(e).join('\n');
assert(!log.includes('Fictional')&&!log.includes(payload.receipt.htmlSha256));assert.deepEqual(unseal(readEnvelopeLines(log),privateKey,meta),payload);
assert.throws(()=>unseal(e,privateKey,{...meta,month:'2026-11'}),/identity/);
const c=Buffer.from(e.ciphertext,'base64');c[0]^=1;assert.throws(()=>unseal({...e,ciphertext:c.toString('base64')},privateKey,meta));
const wrong=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey;assert.throws(()=>unseal(e,wrong,meta));
assert.throws(()=>validateBundle({...payload,html:'modified'},meta.month),/hash/);
assert.throws(()=>readEnvelopeLines(log+'\n'+log),/sequence/);assert.throws(()=>readEnvelopeLines(''),/Incomplete/);
console.log('Private delivery: authenticated encryption, wrong key, tampering, run identity, missing/duplicate chunks and receipt hashes passed.');
if(process.argv.includes('--rehearsal')){
 const pub=await fs.readFile(new URL('../config/insights-monthly-review-public.pem',import.meta.url));
 const m={kind:'rehearsal',month:'2026-10',runId:process.env.GITHUB_RUN_ID,commit:process.env.GITHUB_SHA};
 const example={kind:'rehearsal',month:m.month,message:'Fictional owner-only review transport canary; no real collection.'};
 for(const l of envelopeLines(seal(example,pub,m)))console.log(l);
}
