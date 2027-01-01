import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {validateReviewMapData,reviewMapResponse,reviewStateRegistrationResponse,exactStateReviewQuery} from './fixtures/review-map.mjs';
// A generated tiny contract fixture uses arbitrary but clearly synthetic
// counts. The real private package is checked separately against captured data.
const stateNames=['Andaman and Nicobar Islands','Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chandigarh','Chhattisgarh','Dadra and Nagar Haveli','Delhi','Goa','Gujarat','Haryana','Himachal Pradesh','Jammu & Kashmir','Jharkhand','Karnataka','Kerala','Ladakh','Lakshadweep','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Puducherry','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal'];
const edition=(month,total,ev)=>({month,observedFrom:'2026-12-31T09:50:22.116Z',observedAt:'2026-12-31T09:54:53.440Z',nationalTotal:total*36,nationalEV:ev*36,states:stateNames.map(state=>({state,total,evTotal:ev}))});
const fixture={version:1,sourceSnapshotSha256:'a'.repeat(64),source:'VAHAN Public Dashboard (verified captured state aggregates)',editions:[edition('2026-10',100,10),edition('2026-11',200,30)]};
const review=validateReviewMapData(fixture);
const params=(from,to,query='EV share across all states')=>new URLSearchParams({query,from,to});
const result=reviewMapResponse(review,params('2026-10','2026-11'));
assert.equal(result.status,200);assert.equal(result.data.coverage.availableStates,36);
assert.equal(result.data.states[0].total,300);assert.equal(result.data.states[0].evTotal,40);assert.equal(result.data.states[0].rtoCount,null);
assert.equal(reviewMapResponse(review,params('2026-09','2026-10')).status,400);
assert.equal(reviewMapResponse(review,params('2026-11','2026-11','diesel registrations')).status,400);
const reviewScope=exactStateReviewQuery('Vehicle registrations in Delhi in November 2026');
assert.equal(reviewStateRegistrationResponse(review,reviewScope).summary.total,200);
const evScope=exactStateReviewQuery('EV registrations in Delhi in November 2026');
assert.equal(reviewStateRegistrationResponse(review,evScope).summary.total,30);
assert.deepEqual(reviewStateRegistrationResponse(review,evScope).rows,[]);
assert.equal(exactStateReviewQuery('EV registrations in Jammu and Kashmir in October 2026').state,'Jammu & Kashmir');
for(const bad of ['Petrol registrations in Delhi in November 2026','EV registrations in Delhi in November 2026 please','EV registrations in Noida in November 2026','Vehicle registrations in Delhi and UP in November 2026'])assert.equal(exactStateReviewQuery(bad),null);
assert.equal(reviewStateRegistrationResponse(review,{...evScope,from:'2026-09',to:'2026-09'}),null);
assert.equal(reviewStateRegistrationResponse(review,{...evScope,fuelSegment:'NON_EV'}),null);
assert.equal(reviewStateRegistrationResponse(review,{...evScope,selectedVehicleClasses:['MOTOR CAR']}),null);

const bad=structuredClone(fixture);bad.editions[0].states[0].total+=1;assert.throws(()=>validateReviewMapData(bad),/sums/);
const duplicate=structuredClone(fixture);duplicate.editions[0].states[1].state=duplicate.editions[0].states[0].state;assert.throws(()=>validateReviewMapData(duplicate),/invalid state/);
const server=createFixtureServer({reviewMode:true,reviewMapData:fixture});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;
try{
 const html=await fetch(url+'/map.html').then(r=>r.text());
 assert.match(html,/Captured state aggregates/);
 assert.match(html,/value="2026-11"/);
 const res=await fetch(url+'/api/map/state/Delhi/rtos?'+params('2026-11','2026-11')).then(r=>r.json());assert.equal(res.state.total,200);assert.equal(res.rtoEvidenceStatus,'not_included');assert.equal(res.state.rtoCount,null);
 assert.equal((await fetch(url+'/api/map/coverage-repair',{method:'POST'})).status,403);
 // Optionally verify the actual private derivative included locally, without
 // embedding it in this repo or in test output.
 if(process.argv[2]){
  const actual=validateReviewMapData(JSON.parse(await fs.readFile(process.argv[2],'utf8')));
  for(const [month,total,ev] of [['2026-10',3216552,359293],['2026-11',4208415,348542]]){
    const response=reviewMapResponse(actual,params(month,month));
    assert.equal(response.data.states.reduce((sum,r)=>sum+r.total,0),total);
    assert.equal(response.data.states.reduce((sum,r)=>sum+r.evTotal,0),ev);
    assert.equal(response.data.coverage.availableStates,36);
  }
  console.log('Actual private state aggregate derivative: 36 states reconcile in both Oct/Nov 2026.');
 }
 console.log('Review Map strict scope, invalid data, aggregate integrity, no RTO/refresh and date defaults passed.');
}finally{await new Promise(r=>server.close(r));}
