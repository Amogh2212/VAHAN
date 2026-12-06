import assert from 'node:assert/strict';
import { createMakerComparison, makerSide } from '../lib/compare-makers.mjs';
import { fetchPublicMakerYear, searchPublicMakerCatalog } from '../lib/public-dashboard-client.mjs';
const bmw='BMW INDIA PVT LTD';
const date=new Date('2026-12-02Z');
const scope={state:'Uttar Pradesh',rto:'NOIDA - UP16',from:'2024-01',to:'2024-12'};
const a=makerSide(scope,157868,date);
const b=makerSide({...scope,from:'2023-02',to:'2023-02',selectedFuelTypes:['PURE EV','ELECTRIC(BOV)']},50,date);
for(const invalid of [{rto:'NOIDA - MH16'},{to:'2026-12'},{to:'2026-02'},{excludedFuelTypes:['PETROL']},{selectedFuelTypes:['x,y']}]){
  assert.throws(()=>makerSide({...scope,...invalid},12,date),{statusCode:400});
}
assert.equal(makerSide({...scope,rto:'All Vahan4 Running Office'},0,date).scope.rto,'');
const requests=[];
let failB=true, marketFailure=false;
const client=createMakerComparison({resolveRto:async()=> '16',search:async term=>term.includes('BMW')?[bmw]:[],fetchYear:async input=>{
  requests.push(input);
  if(input.year===2023 && input.maker && failB)throw Error('transient');
  if(!input.maker && marketFailure)throw Error('market unavailable');
  if(input.year===2024)return {total:input.maker?441:157868,months:new Map()};
  return {total:input.maker?10:500,months:new Map([[2, input.maker?0:50]])};
}});
assert.deepEqual(await client.searchMakers('BMW'),[bmw]);
await assert.rejects(client.lookup('BMW',[a,b]),{statusCode:400});
const result=await client.lookup(bmw,[a,b]);
assert.deepEqual(result.sides,[{status:'ready',count:441,share:441/157868*100},{status:'unavailable',count:null,share:null}]);
failB=false; marketFailure=true;
const retry=await client.lookup(bmw,[a,b]);
assert.equal(retry.sides[0].share,441/157868*100);
assert.deepEqual(retry.sides[1],{status:'ready',count:0,share:null});
marketFailure=false;
assert.deepEqual((await client.lookup(bmw,[a,b])).sides[1],{status:'ready',count:0,share:0});
assert.equal(requests.filter(q=>q.year===2024).length,2);
assert.deepEqual(requests.find(q=>q.year===2023).fuels,['ELECTRIC(BOV)','PURE EV']);
const mismatch=await client.lookup(bmw,[{...a,total:157867},b]);
assert.deepEqual(mismatch.sides[0],{status:'ready',count:441,share:null});
const filtered=await client.lookup(bmw,[a,{...b,firstMonth:3,lastMonth:3}]);
assert.deepEqual(filtered.sides[1],{status:'unavailable',count:null,share:null});

const seen=[];
const response=(body)=>new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
const src={fetchImpl:async url=>{
  const u=new URL(url);
  seen.push(u);
  if(u.pathname.endsWith('vehicle-makers'))return response([bmw,'Others','Unrelated']);
  if(u.pathname.endsWith('dashboardcount'))return response({totalTransactions:'12'});
  return response([{yearAsString:'2024-February',registeredVehicleCount:12}]);
}};
assert.deepEqual(await searchPublicMakerCatalog('BMW',src),[bmw]);
const verified=await fetchPublicMakerYear({...b.scope,year:2024,maker:bmw},src);
assert.equal(verified.total,12);
assert.equal(verified.months.get(2),12);
assert.deepEqual(seen[1].searchParams.getAll('vehicleMakers[]'),[bmw]);
assert.deepEqual(seen[1].searchParams.getAll('vehicleFuels[]'),['ELECTRIC(BOV)','PURE EV']);
assert.equal(seen[1].searchParams.get('rtoCode'),'16');
assert.equal(seen[2].searchParams.get('vehicleMakers'),bmw);
await assert.rejects(fetchPublicMakerYear({...a.scope,year:2024,maker:bmw},{fetchImpl:async u=>response(u.includes('dashboardcount')?{totalTransactions:20}:[])}),/do not match/);
console.log('Maker checks passed: official catalog, exact dates and filters, reconciled counts, cache, partial failure, missing vs zero, and share checks.');
