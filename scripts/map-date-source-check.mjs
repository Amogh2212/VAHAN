import assert from 'node:assert/strict';
process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2027-01';process.env.DATABASE_URL='';process.env.VAHAN_DISABLE_LIVE_REFRESH='1';
const {mapFiltersFromQuery,mapFiltersFromUrl}=await import('../server.mjs');
const from='2026-09',to='2026-10',query='EV share across all states in November 2026';
assert.equal(mapFiltersFromQuery(query,{from,to}).from,'2026-11');
const selected=mapFiltersFromQuery(query,{from,to},{dateSource:'controls'});
assert.equal(selected.from,from);assert.equal(selected.to,to);assert.equal(selected.metric,'ev_share');
const url=new URL('http://localhost/api/map/summary?'+new URLSearchParams({query,from,to,dateSource:'controls',vehicleSegment:'2w'}));
const actual=mapFiltersFromUrl(url);
assert.equal(actual.from,from);assert.equal(actual.to,to);assert.equal(actual.vehicleSegment,'2w');
url.searchParams.append('dateSource','controls');
assert.throws(()=>mapFiltersFromUrl(url),e=>e.statusCode===400);
for(const [start,end,mode] of [['2026-09','2026-10','unknown'],['2026-9','2026-10','controls'],['2026-12','2026-11','controls'],['2026-11','2027-02','controls'],[null,null,'controls']]){
 assert.throws(()=>mapFiltersFromQuery(query,{from:start,to:end},{dateSource:mode}),e=>e.statusCode===400);
}
for(const invalid of ['EV share in Delhi on November 15, 2026','EV share across India January and November 2026']){
 assert.throws(()=>mapFiltersFromQuery(invalid,{from,to},{dateSource:'controls'}),e=>e.statusCode===400);
}
console.log('Map explicit date-control precedence, invalid modes/ranges/days and retained vehicle scope passed.');
