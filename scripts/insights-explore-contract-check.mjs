import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const scope=vm.createContext({window:{},document:{querySelector:()=>null},location:{pathname:'/'},URLSearchParams,Intl,Date});
vm.runInContext(await fs.readFile(new URL('../public/system.js',import.meta.url),'utf8'),scope);
const {parseDraftNavigation,buildEditionDraftLinks}=scope.window.VahanUI;
function simple(value){return JSON.parse(JSON.stringify(value));}
assert.deepEqual(simple(parseDraftNavigation('?query=vehicle+registrations')), {draftRequested:false,draft:'',query:'vehicle registrations'});
assert.deepEqual(simple(parseDraftNavigation('?draft=+hello+&query=bad')), {draftRequested:true,draft:'hello',query:null});
assert.deepEqual(simple(parseDraftNavigation('?draft=&query=bad')), {draftRequested:true,draft:'',query:null});
assert.deepEqual(simple(parseDraftNavigation('?draft='+'x'.repeat(1001)+'&query=bad')), {draftRequested:true,draft:'',query:null});
assert.equal(parseDraftNavigation('?draft='+encodeURIComponent('<script>not executed</script>')).draft,'<script>not executed</script>');
for(const invalid of ['','2026-13','2026-1','https://evil.example/',null]){
 assert.equal(buildEditionDraftLinks(invalid).length,0);
}
for(const [key,label] of [['2026-10','October 2026'],['2026-11','November 2026'],['2027-01','January 2027']]){
 const links=buildEditionDraftLinks(key);
 assert.equal(links.length,2);
 assert.equal(new URL(links[0].href,'https://example.test').searchParams.get('draft'),'Vehicle registrations across India in '+label);
 assert.equal(new URL(links[1].href,'https://example.test').searchParams.get('draft'),'EV registrations across India in '+label);
 assert.ok(links.every(l=>l.href.startsWith('/?draft=')&&!l.href.includes('query=')));
}
console.log('Draft link contract: safe precedence, invalid/overlong input, three exact month links passed.');
