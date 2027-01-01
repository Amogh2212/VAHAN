import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const context=vm.createContext({window:{},Intl,Date});
vm.runInContext(await fs.readFile(new URL('../public/rto-readiness.js',import.meta.url),'utf8'),context);
const summarize=context.window.VahanRtoReadiness.summarize;
const run={snapshotDate:'2027-01-01'};
const partial=summarize({run,expectedRtos:100,completeRtos:2,previousDayEligibleRtos:97,dailyRegistrationCoverage:97,dailyRegistrationEligible:false,collectionEligible:false});
assert.equal(partial.complete,2);
assert.equal(partial.missing,98);assert.match(partial.note,/98 RTOs/);assert.doesNotMatch(partial.note,/97/);assert.match(partial.note,/Daily report held/);
const blank=summarize({run,expectedRtos:100,completeRtos:null});assert.equal(blank.hasCoverage,false);assert.doesNotMatch(blank.note,/0 RTO/);
const zero=summarize({run,expectedRtos:100,completeRtos:0});assert.equal(zero.complete,0);assert.equal(zero.missing,100);
for(const malformed of [-1,101,2.5,"2",undefined])assert.equal(summarize({run,expectedRtos:100,completeRtos:malformed}).hasCoverage,false);
const comparison=summarize({run,expectedRtos:100,completeRtos:100,collectionEligible:true,dailyRegistrationEligible:false});
assert.match(comparison.note,/Daily comparison not verified/);assert.equal(comparison.status,'partial');
const ready=summarize({run,expectedRtos:100,completeRtos:100,collectionEligible:true,dailyRegistrationEligible:true});
assert.equal(ready.status,'ready');assert.match(ready.note,/eligible/);
assert.equal(summarize({run:null,expectedRtos:100,completeRtos:0}).hasCoverage,false);
assert.equal(summarize({run,expectedRtos:100,completeRtos:100,dailyRegistrationEligible:true}).status,'unknown');
console.log('RTO readiness UI: January rollover, partial, missing, zero, malformed, comparison and ready gates passed.');

const details=context.window.VahanRtoReadiness.coverageDetails;
const fixture={run,expectedRtos:4,completeRtos:2,collectionEligible:false,dailyRegistrationEligible:false,
 missingRtos:[{state:'Delhi',rto:'DL9',validReports:2,missingReports:4,validOemRows:0,expectedOemRows:5,missingOemRows:5}],
 currentCycleEvidence:[{state:'Delhi',rto:'DL9',verifiedScopes:2,scopes:[{fuelGroup:'EV',vehicleCategory:'2W',total:0},{fuelGroup:'ICE',vehicleCategory:'2W',total:34}],daily:{reason:'Needs six compatible previous-day registration scopes.'}}],
 partialEvidence:[]};
const result=details(fixture);
assert.equal(result.missing,2);assert.equal(result.named.length,1);assert.equal(result.unlisted,1);
assert.equal(result.named[0].cells.find(c=>c.category==='2W'&&c.fuel==='EV').total,0);
assert.equal(result.named[0].cells.find(c=>c.category==='2W'&&c.fuel==='EV').status,'verified');
assert.equal(result.named[0].cells.find(c=>c.category==='3W'&&c.fuel==='EV').total,null);
assert.equal(result.named[0].cells.find(c=>c.category==='3W'&&c.fuel==='EV').status,'unavailable');
const duplicate=structuredClone(fixture);duplicate.currentCycleEvidence[0].scopes.push({fuelGroup:'EV',vehicleCategory:'2W',total:0});assert.equal(details(duplicate).named[0].conflict,true);assert.ok(details(duplicate).named[0].cells.every(c=>c.total===null));
const invalid=structuredClone(fixture);invalid.missingRtos.push(invalid.missingRtos[0]);assert.equal(details(invalid).detailsConflict,true);assert.equal(details(invalid).named.length,0);
const missingNames=details({run,expectedRtos:100,completeRtos:2,previousDayEligibleRtos:97});assert.equal(missingNames.named.length,0);assert.equal(missingNames.unlisted,98);
console.log('RTO coverage detail contract: explicit verified zero, missing scope, unlisted offices and duplicate withholding passed.');
