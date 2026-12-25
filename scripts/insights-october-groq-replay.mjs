import assert from 'node:assert/strict';
import {writeNarrative} from '../lib/monthly-insights-pilot.mjs';
// Only already published October facts; never collect, save evidence or disclose credentials.
const facts=[{"section":"brief","id":"total","text":"Official VAHAN national monthly table recorded 32,15,887 registrations in October 2026."},{"section":"brief","id":"mom","text":"Registrations rose by 24.7% compared with September 2026."},{"section":"brief","id":"yoy","text":"Registrations fell by 21.86% compared with October 2025."},{"section":"electric","id":"all-ev","text":"Battery-electric registrations were 3,59,187 (11.17% of the national total)."},{"section":"electric","id":"ev-mom","text":"Battery-electric registrations rose by 20,626 from the previous month."},{"section":"categories","id":"group-leader","text":"Two Wheeler led with 23,36,698 registrations (72.66% of the national total)."},{"section":"categories","id":"overlap","text":"The official group filters overlap. Individual group totals must not be added together."},{"section":"categories","id":"pie-scope","text":"The pie uses the four largest groups proven mutually exclusive, plus the national remainder."},{"section":"electric","id":"three-ev","text":"Three-wheelers recorded 89,276 battery-electric registrations (61.85%)."},{"section":"drivers","id":"driver","text":"Two Wheeler had the largest absolute year-on-year group change: −9,03,815 registrations."},{"section":"drivers","id":"overlap-driver","text":"Official group changes are not additive. The national net change uses the official national totals."},{"section":"outlook","id":"seasonality","text":"The middle of three official historical seasonal ratios gives a November 2026 benchmark of 36,63,653 registrations. This is a seasonal scenario, not a validated forecast."},{"section":"state","id":"state-scope","text":"State rankings use a separate saved state snapshot (32,15,571 registrations), not the fresh direct national total (32,15,887)."},{"section":"state","id":"state-leader","text":"Maharashtra led that saved snapshot with 3,73,238 registrations."},{"section":"manufacturers","id":"maker-leader","text":"HONDA MOTORCYCLE AND SCOOTER INDIA (P) LTD led the verified selected-maker set with 6,40,640 registrations."},{"section":"manufacturers","id":"maker-share","text":"Its share of the direct national total was 19.92%."},{"section":"watch","id":"next","text":"Compare the next closed month using matching coverage and examine whether vehicle volume and electric share changes persist."}];
assert.ok(process.env.GROQ_API_KEY, 'Groq API key not configured');
const result=await writeNarrative({facts,manufacturers:{available:true}});
let accepted=0;
const receipt={};
for(const [section,n] of Object.entries(result.narrative)){
 const f=facts.filter(x=>x.section===section);
 assert.deepEqual([...n.ids].sort(),f.map(x=>x.id).sort());
 assert.equal(n.text,n.ids.map(id=>f.find(x=>x.id===id).text).join(' '));
 if(n.source==='groq-selected')accepted++;
 receipt[section]={source:n.source,ids:n.ids};
}
console.log('OCTOBER_GROQ_REPLAY '+JSON.stringify({accepted,eligible:6,sections:receipt}));
assert.equal(accepted,6,'Not all eligible sections returned verified Groq order');
