import assert from 'node:assert/strict';
import '../public/compare-dates.js';
const {matchPeriods}=globalThis.CompareDates;
const scope=(from,to)=>({from,to});
assert.deepEqual(matchPeriods(scope('2024-01','2024-12'),scope('2023-01','2023-11')),
  {a:scope('2024-01','2024-11'),b:scope('2023-01','2023-11'),calendar:true});
assert.deepEqual(matchPeriods(scope('2024-01','2024-06'),scope('2024-03','2024-12')),
  {a:scope('2024-03','2024-06'),b:scope('2024-03','2024-06'),calendar:false});
assert.deepEqual(matchPeriods(scope('2023-12','2024-06'),scope('2024-03','2025-02')),
  {a:scope('2024-03','2024-06'),b:scope('2024-03','2024-06'),calendar:false});
for (const [a,b] of [
  [scope('2024-01','2024-12'),scope('2023-01','2023-12')],
  [scope('2024-01','2024-02'),scope('2023-03','2023-04')],
  [scope('2024-02','2024-01'),scope('2024-01','2024-12')],
  [scope('2024-12','2025-02'),scope('2022-01','2022-10')],
  [null,scope('2024-01','2024-12')],
]) assert.equal(matchPeriods(a,b),null);
console.log('Date matching checks passed.');
