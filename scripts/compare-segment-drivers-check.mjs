import assert from 'node:assert/strict';
import { buildSegmentDrivers } from '../lib/compare-segment-drivers.mjs';
const now=new Date('2026-01-10T00:00:00Z');
const side=(year,total)=>({filters:{state:"Uttar Pradesh",rto:"Noida - UP16",from:`${year}-01`,to:`${year}-02`},total,
  trend:[{month:`${year}-01`,count:total/2},{month:`${year}-02`,count:total/2}]});
const sides=[side(2024,120000),side(2025,100000)];
const counts={2024:[60000,35000,2500,21000],2025:[50000,36500,2000,10000]};
const read=(filters,alter)=>{
  const year=Number(filters.from.slice(0,4)), key=filters.vehicleCategories?.[0];
  const index=!key?0:key.startsWith('TWO')?1:key.startsWith('THREE')?2:3;
  return [1,2].map(month=>({year,month,fuel_type:'ALL',vehicle_count:counts[year][index],scraped_at:'2026-01-02T00:00:00Z'}))
    .flatMap(row=>alter?alter(row,index):[row]);
};
const output=await buildSegmentDrivers(sides,read,now);
assert.equal(output.status,'ready');
assert.deepEqual(output.rows.map(row=>row.b-row.a),[3000,-1000,-22000,0]);
assert.equal(output.rows.reduce((sum,row)=>sum+row.b-row.a,0),-20000);
assert.equal((await buildSegmentDrivers(sides,scope=>read(scope,(row,index)=>index===1&&row.month===2?[]:[row]),now)).status,'unavailable');
assert.equal((await buildSegmentDrivers(sides,scope=>read(scope,(row,index)=>[{...row,vehicle_count:index===1?row.vehicle_count+30000:row.vehicle_count}]),now)).status,'unavailable');
assert.equal((await buildSegmentDrivers(sides,scope=>read(scope,(row,index)=>[{...row,vehicle_count:index===0?row.vehicle_count+1:row.vehicle_count}]),now)).status,'unavailable');
assert.equal((await buildSegmentDrivers(sides,scope=>read(scope,(row,index)=>[{...row,scraped_at:index===1?'2024-01-13T00:00:00Z':row.scraped_at}]),now)).status,'unavailable');
assert.equal((await buildSegmentDrivers([side(2024,120000),side(2026,100000)],()=>assert.fail('open month queried'),now)).status,'unavailable');
assert.equal((await buildSegmentDrivers([sides[0],{ ...sides[1], filters: {...sides[1].filters, vehicleCategories:['TWO WHEELER(T)']} }],()=>assert.fail('filtered scope queried'),now)).status,'unavailable');
console.log('Segment driver evidence checks passed.');
