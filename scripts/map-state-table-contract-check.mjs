import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const context=vm.createContext({window:{}});
vm.runInContext(await fs.readFile(new URL('../public/map-state-table.js',import.meta.url),'utf8'),context);
const build=context.window.VahanMapStateTable.buildRows;
const names=['Delhi','Rajasthan','Goa','Kerala','Ladakh','Bihar','Assam','Mizoram'];
const states=[
 {state:'Delhi',status:'complete',rowCount:3,total:100,evTotal:20,evShare:99},
 {state:'Rajasthan',status:'complete',rowCount:3,total:80,evTotal:0},
 {state:'Goa',status:'complete',rowCount:3,total:0,evTotal:0},
 {state:'Kerala',status:'incomplete',rowCount:1,total:100,evTotal:10},
 {state:'Ladakh',status:'complete',rowCount:0,total:0,evTotal:0},
 {state:'Bihar',status:'complete',rowCount:3,total:20,evTotal:21},
 {state:'Assam',status:'complete',rowCount:3,total:50,evTotal:10},
 {state:'Assam',status:'complete',rowCount:3,total:50,evTotal:10}
];
const result=build(names,states,{metricValue:item=>item.evShare,selectedState:'Delhi'});
assert.equal(result.completeCount,3);assert.equal(result.totalCount,8);
assert.equal(result.rows[0].state,'Delhi');assert.equal(result.rows[0].metric,.2);assert.equal(result.rows[0].selected,true);
assert.equal(result.rows[1].state,'Rajasthan');assert.equal(result.rows[1].ev,0);assert.equal(result.rows[1].metric,0);
const goa=result.rows.find(x=>x.state==='Goa');assert.equal(goa.status,'Verified zero');assert.equal(goa.metric,null);assert.equal(goa.total,0);
for(const name of ['Kerala','Ladakh','Bihar','Assam','Mizoram']){
 const row=result.rows.find(x=>x.state===name);assert.equal(row.total,null);assert.equal(row.ev,null);assert.equal(row.metric,null);
}
assert.equal(build(names,states,{query:'goa'}).shownCount,1);assert.equal(build(names,states,{query:'not here'}).shownCount,0);
const sorted=build(names,states,{sort:'total'});assert.equal(sorted.rows[0].state,'Delhi');assert.equal(sorted.rows[2].state,'Goa');
console.log('Map state table: all names, counts, verified zero, partial/duplicate/invalid, sorting/search and ratio checks passed.');
