import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {validateReviewMapData,reviewMapResponse,reviewStateRegistrationResponse,exactStateReviewQuery,reviewStateTrendResponse} from './fixtures/review-map.mjs';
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
const evMap=reviewMapResponse(review,params('2026-10','2026-11','EV registrations across all states'));
assert.equal(evMap.status,200);assert.equal(evMap.data.states[0].total,40);assert.equal(evMap.data.states[0].evTotal,40);assert.equal(evMap.data.states[0].evShare,null);assert.equal(evMap.data.states[0].registrationEvidence,true);
assert.deepEqual(evMap.data.filters.selectedFuelTypes,['ELECTRIC(BOV)','PURE EV']);
const allMap=reviewMapResponse(review,params('2026-11','2026-11','matching registrations'));
assert.equal(allMap.data.states[0].total,200);assert.equal(allMap.data.states[0].evTotal,null);assert.equal(allMap.data.states[0].evShare,null);assert.equal(allMap.data.states[0].registrationEvidence,true);
assert.equal(reviewMapResponse(review,params('2026-11','2026-11','pure EV registrations across all states')).status,400);

const reviewScope=exactStateReviewQuery('Vehicle registrations in Delhi in November 2026');
assert.equal(reviewStateRegistrationResponse(review,reviewScope).summary.total,200);
const evScope=exactStateReviewQuery('EV registrations in Delhi in November 2026');
assert.equal(reviewStateRegistrationResponse(review,evScope).summary.total,30);
assert.deepEqual(reviewStateRegistrationResponse(review,evScope).rows,[]);
assert.equal(reviewStateRegistrationResponse(review,{...reviewScope,selectedFuelTypes:['PURE EV','ELECTRIC(BOV)']}).summary.total,30);
assert.equal(reviewStateRegistrationResponse(review,{...reviewScope,selectedFuelTypes:['PURE EV']}),null);
assert.equal(reviewStateRegistrationResponse(review,{...reviewScope,unknown:[]}),null);
assert.equal(exactStateReviewQuery('EV registrations in Jammu and Kashmir in October 2026').state,'Jammu & Kashmir');
for(const bad of ['Petrol registrations in Delhi in November 2026','EV registrations in Delhi in November 2026 please','EV registrations in Noida in November 2026','Vehicle registrations in Delhi and UP in November 2026'])assert.equal(exactStateReviewQuery(bad),null);
assert.equal(reviewStateRegistrationResponse(review,{...evScope,from:'2026-09',to:'2026-09'}),null);
assert.equal(reviewStateRegistrationResponse(review,{...evScope,fuelSegment:'NON_EV'}),null);
assert.equal(reviewStateRegistrationResponse(review,{...evScope,selectedVehicleClasses:['MOTOR CAR']}),null);
for(const query of ['Vehicle registrations in Delhi from October to November 2026','Vehicle registrations in Delhi from October 2026 to November 2026']){
 const scope=exactStateReviewQuery(query);
 assert.equal(reviewStateRegistrationResponse(review,scope).summary.total,300);
}
assert.equal(exactStateReviewQuery('Vehicle registrations in Delhi from November to October 2026'),null);
assert.equal(exactStateReviewQuery('EV registrations in Delhi from September to November 2026 please'),null);
const trend=reviewStateTrendResponse(review,'Delhi',params('2026-11','2026-11'));
assert.equal(trend.status,200);assert.equal(trend.data.months.length,12);
assert.equal(trend.data.months.filter(m=>m.status==='missing').length,10);
assert.deepEqual(trend.data.months.at(-1),{month:'2026-11',status:'complete',evShare:.15,evTotal:30,total:200});
assert.equal(reviewStateTrendResponse(review,'Delhi',params('2026-11','2026-11','matching registrations')).status,400);
const unsupported=params('2026-11','2026-11');unsupported.set('fuel','diesel');assert.equal(reviewMapResponse(review,unsupported).status,400);
const explicitControls=params('2026-11','2026-11');explicitControls.set('dateSource','controls');assert.equal(reviewMapResponse(review,explicitControls).status,200);
explicitControls.append('dateSource','controls');assert.equal(reviewMapResponse(review,explicitControls).status,400);
const duplicatePeriod=params('2026-11','2026-11');duplicatePeriod.append('to','2026-10');assert.equal(reviewMapResponse(review,duplicatePeriod).status,400);

const bad=structuredClone(fixture);bad.editions[0].states[0].total+=1;assert.throws(()=>validateReviewMapData(bad),/sums/);
const duplicate=structuredClone(fixture);duplicate.editions[0].states[1].state=duplicate.editions[0].states[0].state;assert.throws(()=>validateReviewMapData(duplicate),/invalid state/);
const server=createFixtureServer({reviewMode:true,reviewMapData:fixture});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;
try{
 const html=await fetch(url+'/map.html').then(r=>r.text());
 assert.match(html,/Captured state aggregates/);
 assert.match(html,/map-period\.js/);
 assert.equal((await fetch(url+'/insights-editions.json').then(r=>r.json())).latest,'2026-11');
 const res=await fetch(url+'/api/map/state/Delhi/rtos?'+params('2026-11','2026-11')).then(r=>r.json());assert.equal(res.state.total,200);assert.equal(res.rtoEvidenceStatus,'not_included');assert.equal(res.state.rtoCount,null);
 const httpTrend=await fetch(url+'/api/map/state/Delhi/trend?'+params('2026-11','2026-11')).then(r=>r.json());
 assert.equal(httpTrend.months.length,12);assert.equal(httpTrend.months[0].total,null);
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
    const onlyEv=reviewMapResponse(actual,params(month,month,'EV registrations across all states'));
    assert.equal(onlyEv.data.states.reduce((sum,r)=>sum+r.total,0),ev);
    assert.ok(onlyEv.data.states.every(r=>r.evShare===null&&r.registrationEvidence));

  }
  if(actual.editions.has('2026-09')){
   const sept=reviewMapResponse(actual,params('2026-09','2026-09'));
   assert.equal(sept.data.states.reduce((sum,r)=>sum+r.total,0),2579140);
   assert.equal(sept.data.states.reduce((sum,r)=>sum+r.evTotal,0),338585);
   const three=reviewStateRegistrationResponse(actual,exactStateReviewQuery('Vehicle registrations in Delhi from September to November 2026'));
   assert.equal(three.trend.length,3);
   assert.equal(three.summary.total,['2026-09','2026-10','2026-11'].reduce((sum,m)=>sum+actual.editions.get(m).rows.get('Delhi').total,0));
   assert.equal(reviewStateTrendResponse(actual,'Delhi',params('2026-11','2026-11')).data.months.filter(m=>m.status==='missing').length,9);
  }
  console.log('Actual private state aggregate derivative: 36 states reconcile in all included months.');
 }
 console.log('Review Map strict scope, invalid data, aggregate integrity, no RTO/refresh and date defaults passed.');
}finally{await new Promise(r=>server.close(r));}
