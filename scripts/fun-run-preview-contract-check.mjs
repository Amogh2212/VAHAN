import assert from 'node:assert/strict';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const server=createFixtureServer({reviewMode:true});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port;
try{
 const page=await fetch(url);assert.match(page.headers.get('content-security-policy'),/connect-src 'self'/);const home=await page.text();assert.match(home,/PRIVATE REVIEW/);
 const send=body=>fetch(url+'/api/query',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const request=query=>send({query});
 for(const [query,count] of [['Vehicle registrations across India in October 2026',3216119],['EV registrations across India in November 2026',348333],['EV registrations across India in October 2026',359227],['Vehicle registrations across India in November 2026',4206971]]){
  const response=await request(query);assert.equal(response.status,200);const data=await response.json();
  assert.equal(data.summary.total,count);assert.equal(data.trend[0].count,count);assert.deepEqual(data.rows,[]);
  assert.match(data.freshness.source,/offline reproduction/);assert.equal(data.liveRefresh,null);
 }
 const nov={state:null,rto:null,from:'2026-11',to:'2026-11'};
 for(const [filters,count] of [[nov,4206971],[{...nov,fuelSegment:'EV'},348333],[{...nov,selectedFuelTypes:['PURE EV','ELECTRIC(BOV)'],selectedVehicleGroups:[]},348333]]){
  const response=await send({filters});assert.equal(response.status,200);assert.equal((await response.json()).summary.total,count);
 }
 for(const filters of [{...nov,selectedFuelTypes:['PURE EV']},{...nov,selectedFuelTypes:['PETROL']},{...nov,selectedVehicleClasses:['MOTOR CAR']},{...nov,other:[]},{...nov,from:'2026-10 yoga'},{...nov,from:'2026-10'},{...nov,state:'Delhi'}]){
  assert.equal((await send({filters})).status,422);
 }
 assert.equal((await send({query:'Vehicle registrations across India in November 2026',filters:{...nov,state:'Delhi'}})).status,400);
 const unrelated=await request('EV registrations in Delhi in January 2027');assert.equal(unrelated.status,422);
 assert.match((await unrelated.json()).error,/no matching saved example/);
 const readiness=await fetch(url+'/api/rto-reports/readiness').then(r=>r.json());
 assert.equal(readiness.completeRtos,2);assert.equal(readiness.previousDayEligibleRtos,97);assert.equal(readiness.dailyRegistrationEligible,false);
 assert.equal((await fetch(url+'/assets/branding/vahan-query-bot.webp')).headers.get('content-type'),'image/webp');
 console.log('Private preview server: verified historical totals, no arbitrary-scope answers, January readiness and asset types pass.');
}finally{await new Promise(resolve=>server.close(resolve));}
