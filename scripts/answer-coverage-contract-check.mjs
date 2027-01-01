import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const context=vm.createContext({window:{},Intl,Date});
vm.runInContext(await fs.readFile(new URL('../public/answer-coverage.js',import.meta.url),'utf8'),context);
const {model}=context.window.VahanAnswerCoverage;
const sample={filters:{from:'2026-09',to:'2027-01'},trend:[
 {month:'2026-09',count:0},{month:'2026-10',count:17},{month:'2026-12',count:4},{month:'2027-01',count:3}],
 comparisonEvidence:{months:['2026-09','2026-10','2026-11','2026-12','2027-01'],trend:[{month:'2026-09',count:0},{month:'2026-10',count:17}]},
 liveRefresh:{status:'pending',requiredMonths:['2026-11','2027-01','outside']}};
const result=model(sample,'2027-01');
assert.equal(result.requested,5);assert.equal(result.returned,4);assert.equal(result.updating,2);
assert.equal(result.months[0].status,'verified');assert.equal(result.months[0].count,0);
assert.equal(result.months[2].status,'missing');assert.equal(result.months[2].count,null);assert.equal(result.months[2].updating,true);
assert.equal(result.months[3].status,'reported');assert.equal(result.months[4].status,'provisional');
assert.equal(model({...sample,comparisonEvidence:null},'2027-01').counts.verified,0);
const mismatch=structuredClone(sample);mismatch.comparisonEvidence.trend[1].count=16;
assert.equal(model(mismatch,'2027-01').months[1].status,'conflict');
const duplicates=structuredClone(sample);duplicates.trend.push({month:'2026-10',count:17});
assert.equal(model(duplicates,'2027-01').months[1].status,'conflict');
const fakeProof=structuredClone(sample);fakeProof.comparisonEvidence.months.reverse();
assert.equal(model(fakeProof,'2027-01').counts.verified,0);
assert.equal(model({...sample,filters:{from:'2000-01',to:'2027-01'}},'2027-01'),null);
assert.equal(model({...sample,filters:{from:'2026-13',to:'2027-01'}},'2027-01'),null);
assert.equal(model(sample,'2026-12').months.at(-1).status,'conflict');
console.log('Coverage model: closed verified, reported-only, provisional, missing and conflict; explicit zero, pending, malformed proof and bounds passed.');

assert.equal(context.window.VahanAnswerCoverage.hasConflict({...sample,summary:{total:999}}),true);
