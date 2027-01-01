import assert from 'node:assert/strict';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const server=createFixtureServer({reviewMode:true});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port;
try{
 const page=await fetch(url);assert.match(page.headers.get('content-security-policy'),/connect-src 'self'/);const home=await page.text();assert.match(home,/PRIVATE REVIEW/);
 const request=query=>fetch(url+'/api/query',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query})});
 for(const [query,count] of [['Vehicle registrations across India in October 2026',3216119],['EV registrations across India in November 2026',348333],['EV registrations across India in October 2026',359227],['Vehicle registrations across India in November 2026',4206971]]){
  const response=await request(query);assert.equal(response.status,200);const data=await response.json();
  assert.equal(data.summary.total,count);assert.equal(data.trend[0].count,count);assert.deepEqual(data.rows,[]);
  assert.match(data.freshness.source,/offline reproduction/);assert.equal(data.liveRefresh,null);
 }
 const unrelated=await request('EV registrations in Delhi in January 2027');assert.equal(unrelated.status,422);
 assert.match((await unrelated.json()).error,/no matching saved example/);
 const readiness=await fetch(url+'/api/rto-reports/readiness').then(r=>r.json());
 assert.equal(readiness.completeRtos,2);assert.equal(readiness.previousDayEligibleRtos,97);assert.equal(readiness.dailyRegistrationEligible,false);
 assert.equal((await fetch(url+'/assets/branding/vahan-query-bot.webp')).headers.get('content-type'),'image/webp');
 console.log('Private preview server: verified historical totals, no arbitrary-scope answers, January readiness and asset types pass.');
}finally{await new Promise(resolve=>server.close(resolve));}
