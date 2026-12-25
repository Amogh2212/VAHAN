import fs from 'node:fs/promises';
import {createCipheriv,createDecipheriv,randomBytes,publicEncrypt,privateDecrypt,constants,createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
const sha=x=>createHash('sha256').update(x).digest('hex');
const LIMIT=2_000_000;
const asJson=x=>JSON.stringify(x);
const metadata=m=>{
 if(!['rehearsal','monthly-draft'].includes(m.kind)||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(m.month)||!/^\d+$/.test(String(m.runId))||!(/^[0-9a-f]{40}$/.test(m.commit)))throw Error('Invalid envelope metadata');
 return {version:1,kind:m.kind,month:m.month,runId:String(m.runId),commit:m.commit};
};
export function seal(payload,publicKey,meta){
 const m=metadata(meta),plain=Buffer.from(asJson(payload));
 if(plain.length>LIMIT)throw Error('Private payload too large');
 const key=randomBytes(32),nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
 cipher.setAAD(Buffer.from(asJson(m)));
 const data=Buffer.concat([cipher.update(gzipSync(plain)),cipher.final()]);
 const wrapped=publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},key);
 return {...m,wrappedKey:wrapped.toString('base64'),nonce:nonce.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:data.toString('base64')};
}
export function unseal(envelope,privateKey,expected){
 const m=metadata(envelope);
 if(envelope.version!==1||asJson(m)!==asJson(metadata(expected)))throw Error('Delivery run identity mismatch');
 const enc=Buffer.from(envelope.ciphertext,'base64');
 if(enc.length>LIMIT)throw Error('Encrypted payload too large');
 const key=privateDecrypt({key:privateKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(envelope.wrappedKey,'base64'));
 const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(envelope.nonce,'base64'));
 decipher.setAAD(Buffer.from(asJson(m)));decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));
 const plain=gunzipSync(Buffer.concat([decipher.update(enc),decipher.final()]),{maxOutputLength:LIMIT});
 return JSON.parse(plain.toString('utf8'));
}
export function validateBundle(payload,month){
 if(payload?.kind!=='monthly-draft'||payload.month!==month||typeof payload.edition!=='string'||typeof payload.html!=='string')throw Error('Invalid private draft bundle');
 const r=payload.receipt;
 if(!r||r.month!==month||r.publishable!==false||!['ready-for-review','held-for-review'].includes(r.status)||sha(payload.edition)!==r.editionSha256||sha(payload.html)!==r.htmlSha256)throw Error('Invalid draft receipt or content hash');
 const e=JSON.parse(payload.edition);
 if(e.month!==month||e.publishable!==false||e.status!=='draft-only')throw Error('Invalid draft-only edition');
 return e;
}
export async function loadBundle(dir,month){
 const path=(await import('node:path')).default;
 const read=f=>fs.readFile(path.join(dir,f),'utf8');
 const payload={kind:'monthly-draft',month,receipt:JSON.parse(await read('receipt.json')),edition:await read('edition.json'),html:await read('draft.html')};
 validateBundle(payload,month);return payload;
}
export function envelopeLines(e){
 const b=Buffer.from(asJson(e)).toString('base64'),parts=b.match(/.{1,6000}/g)??[];
 if(parts.length<1||parts.length>500)throw Error('Unexpected encrypted transfer length');
 return parts.map((s,i)=>'VAHAN_PRIVATE_ENVELOPE '+(i+1)+'/'+parts.length+' '+s);
}
export function readEnvelopeLines(log){
 const parts=new Map();let expected=0;
 for(const line of log.split('\n')){const m=line.match(/VAHAN_PRIVATE_ENVELOPE (\d+)\/(\d+) ([A-Za-z0-9+/=]+)\s*$/);if(!m)continue;const i=Number(m[1]),n=Number(m[2]);if(n<1||n>500||i<1||i>n||(expected&&expected!==n)||parts.has(i))throw Error('Invalid encrypted transfer sequence');expected=n;parts.set(i,m[3]);}
 if(!expected||parts.size!==expected)throw Error('Incomplete encrypted transfer');
 return JSON.parse(Buffer.from(Array.from({length:expected},(_,i)=>parts.get(i+1)).join(''),'base64').toString('utf8'));
}
