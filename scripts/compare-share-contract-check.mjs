import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const context=vm.createContext({window:{},URLSearchParams});
vm.runInContext(await fs.readFile(new URL('../public/compare-share.js',import.meta.url),'utf8'),context);
const {read,build}=context.window.VahanCompareShare;
const a={state:'Uttar Pradesh',rto:'Noida - UP16',from:'2026-10',to:'2026-11',selectedVehicleCategories:['TWO WHEELER(T)','TWO WHEELER(NT)'],selectedFuelTypes:['PETROL'],excludedNorms:['NOT APPLICABLE']};
const b={state:'Delhi',rto:null,from:'2025-10',to:'2025-11',fuelSegment:'NON_EV'};
const href=build(a,b,'location');assert.ok(href.startsWith('/compare.html?'));
const readBack=read(href.split('?')[1]);assert.equal(readBack.left.rto,'Noida - UP16');assert.equal(readBack.right.fuelSegment,'NON_EV');
assert.equal(readBack.mode,'location');assert.equal(JSON.stringify(readBack.left.selectedVehicleCategories),JSON.stringify(['TWO WHEELER(NT)','TWO WHEELER(T)']));
assert.ok(!href.includes('count'));assert.ok(href.length<600,'omit empty default arrays from share URL');assert.equal(read(href.split('?')[1]+'&query=run'),null);assert.equal(read(href.split('?')[1]+'&from=share'),null);
for(const invalid of [{...a,state:'Unknown'},{...a,rto:'Bad\nRTO'},{...a,state:null},{...a,total:42},{...a,from:'2026-13'},{...a,from:'2027-10'},
 {...a,excludedFuelTypes:['petrol']},{...a,fuelSegment:'EV'},{...a,selectedVehicleGroups:['TWO WHEELER']}]){
 assert.equal(build(invalid,b,'month'),null);
}
assert.equal(build(a,b,'bad'),null);
console.log('Compare setup sharing: exact scopes, mode and no data; invalid/duplicate/unsafe/conflicting fields held.');
