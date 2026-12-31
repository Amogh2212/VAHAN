import assert from 'node:assert/strict';
import {blogChoices,expandBlog,validateBlogNarrative,applyBlogResponse,writeBlogNarrative,BLOG_SECTIONS,deriveCrossLink} from '../lib/insights-blog-writer.mjs';
import {writeNarrative} from '../lib/monthly-insights-pilot.mjs';
// Both fixtures contain only the exact facts already visible on the published editions.
const fixtures=[{"month": "2026-11", "facts": [{"section": "brief", "id": "total", "text": "Official VAHAN national monthly table recorded 42,05,593 registrations in November 2026."}, {"section": "brief", "id": "mom", "text": "Registrations rose by 30.78% compared with October 2026."}, {"section": "brief", "id": "yoy", "text": "Registrations rose by 23.48% compared with November 2025."}, {"section": "electric", "id": "all-ev", "text": "Battery-electric registrations were 3,48,129 (8.28% of the national total)."}, {"section": "electric", "id": "ev-mom", "text": "Battery-electric registrations fell by 11,058 from the previous month."}, {"section": "categories", "id": "group-leader", "text": "Two Wheeler led with 33,97,573 registrations (80.79% of the national total)."}, {"section": "categories", "id": "overlap", "text": "The official group filters overlap. Individual group totals must not be added together."}, {"section": "categories", "id": "pie-scope", "text": "The pie uses the four largest groups proven mutually exclusive, plus the national remainder."}, {"section": "brief", "id": "two-wheeler-driver", "text": "Two-wheelers added 7,51,722 registrations year on year, equal to 94.01% of the national net increase."}, {"section": "electric", "id": "three-ev", "text": "Three-wheelers recorded 82,675 battery-electric registrations (63.14%)."}, {"section": "drivers", "id": "driver", "text": "Two Wheeler had the largest absolute year-on-year group change: +7,51,722 registrations."}, {"section": "drivers", "id": "overlap-driver", "text": "Official group changes are not additive. The national net change uses the official national totals."}, {"section": "outlook", "id": "seasonality", "text": "The middle of three official historical seasonal ratios gives a December 2026 benchmark of 26,43,714 registrations. This is a seasonal scenario, not a validated forecast."}, {"section": "state", "id": "state-scope", "text": "State rankings use a separate saved state snapshot (42,04,616 registrations), not the fresh direct national total (42,05,593)."}, {"section": "state", "id": "state-leader", "text": "Uttar Pradesh led that saved snapshot with 7,21,895 registrations."}, {"section": "manufacturers", "id": "maker-leader", "text": "HERO MOTOCORP LTD led the verified selected-maker set with 11,96,420 registrations."}, {"section": "manufacturers", "id": "maker-share", "text": "Its share of the direct national total was 28.45%."}, {"section": "watch", "id": "next", "text": "Compare the next closed month using matching coverage and examine whether vehicle volume and electric share changes persist."}], "manufacturers": {"available": true}}, {"month": "2026-10", "facts": [{"section": "brief", "id": "total", "text": "Official VAHAN national monthly table recorded 32,15,887 registrations in October 2026."}, {"section": "brief", "id": "mom", "text": "Registrations rose by 24.7% compared with September 2026."}, {"section": "brief", "id": "yoy", "text": "Registrations fell by 21.86% compared with October 2025."}, {"section": "electric", "id": "all-ev", "text": "Battery-electric registrations were 3,59,187 (11.17% of the national total)."}, {"section": "electric", "id": "ev-mom", "text": "Battery-electric registrations rose by 20,626 from the previous month."}, {"section": "categories", "id": "group-leader", "text": "Two Wheeler led with 23,36,698 registrations (72.66% of the national total)."}, {"section": "categories", "id": "overlap", "text": "The official group filters overlap. Individual group totals must not be added together."}, {"section": "categories", "id": "pie-scope", "text": "The pie uses the four largest groups proven mutually exclusive, plus the national remainder."}, {"section": "electric", "id": "three-ev", "text": "Three-wheelers recorded 89,276 battery-electric registrations (61.85%)."}, {"section": "drivers", "id": "driver", "text": "Two Wheeler had the largest absolute year-on-year group change: −9,03,815 registrations."}, {"section": "drivers", "id": "overlap-driver", "text": "Official group changes are not additive. The national net change uses the official national totals."}, {"section": "outlook", "id": "seasonality", "text": "The middle of three official historical seasonal ratios gives a November 2026 benchmark of 36,63,653 registrations. This is a seasonal scenario, not a validated forecast."}, {"section": "state", "id": "state-scope", "text": "State rankings use a separate saved state snapshot (32,15,571 registrations), not the fresh direct national total (32,15,887)."}, {"section": "state", "id": "state-leader", "text": "Maharashtra led that saved snapshot with 3,73,238 registrations."}, {"section": "manufacturers", "id": "maker-leader", "text": "HONDA MOTORCYCLE AND SCOOTER INDIA (P) LTD led the verified selected-maker set with 6,40,640 registrations."}, {"section": "manufacturers", "id": "maker-share", "text": "Its share of the direct national total was 19.92%."}, {"section": "watch", "id": "next", "text": "Compare the next closed month using matching coverage and examine whether vehicle volume and electric share changes persist."}], "manufacturers": {"available": true}}];
for(const e of fixtures){
 const choices=Object.fromEntries(BLOG_SECTIONS.map(s=>[s,blogChoices(e.facts,s)]));
 assert(Object.values(choices).every(x=>x?.options?.length===2));
 const selected=Object.fromEntries(Object.entries(choices).map(([s,c])=>[s,c.options[0]]));
 const result=applyBlogResponse(e,selected);
 assert.equal(Object.values(result.narrative).filter(x=>x.source==='groq-blog').length,8);
 for(const s of BLOG_SECTIONS){
  const v=result.narrative[s],c=choices[s];
  assert(validateBlogNarrative(e.facts,s,v));
  assert(!validateBlogNarrative(e.facts,s,{...v,text:v.text+' 999 registrations'}));
  assert(!validateBlogNarrative(e.facts,s,{...v,paragraph:v.paragraph+' because of subsidies',text:v.text+' because of subsidies'}));
  assert(!validateBlogNarrative(e.facts,s,{...v,paragraph:'unsupported',text:null}));
  assert.equal(expandBlog(c,c.options[0].replace(/\{\{[a-z_]+\}\}/,'999')),c.options[0].includes('{{')?null:expandBlog(c,c.options[0]));
  assert.equal(new Set(v.ids).size,e.facts.filter(f=>f.section===s).length);
  if(v.linkedIds.length){assert(!validateBlogNarrative(e.facts,s,{...v,linkedIds:[]}));if(v.text.includes('%'))assert(!validateBlogNarrative(e.facts,s,{...v,text:v.text.replace(/%/,'% wrong')}));}
 }
 assert.equal(applyBlogResponse(e,{brief:'extra numbers 99%'}).narrative.brief.source,'rules');
 const unknown={...e,facts:[...e.facts,{section:'brief',id:'unrecognised',text:'Unknown'}]};
 assert.equal(blogChoices(unknown.facts,'brief'),null);
 const reversed={...selected,brief:selected.brief.replace('previous_period','prior_year_period')};
 assert.equal(applyBlogResponse(e,reversed).narrative.brief.source,'rules');
 let calls=0;
 const first=await writeBlogNarrative(e,{env:{GROQ_API_KEY:'fictional'},fetchImpl:async()=>{calls++;return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({paragraphs:calls===1?{brief:'fabricated'}:selected})}}]})}}});
 assert.equal(calls,2);assert(Object.values(first.narrative).every(n=>n.source==='groq-blog'));
 calls=0;const fallback=await writeBlogNarrative(e,{env:{GROQ_API_KEY:'fictional'},fetchImpl:async()=>{calls++;return {ok:false}}});
 assert.equal(calls,2);assert(Object.values(fallback.narrative).every(n=>n.source==='rules'));
 assert(Object.values((await writeNarrative(e,{env:{INSIGHTS_NARRATIVE_STYLE:'blog'}})).narrative).every(n=>n.source==='rules'));
}
const nov=fixtures[0],oct=fixtures[1];
const optionReplay=await writeBlogNarrative(nov,{env:{GROQ_API_KEY:'test'},fetchImpl:async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({choices:Object.fromEntries(BLOG_SECTIONS.map(s=>[s,'option-2']))})}}]})})});
assert(Object.values(optionReplay.narrative).every(n=>n.source==='groq-blog'));
assert.match(expandBlog(blogChoices(nov.facts,'electric'),blogChoices(nov.facts,'electric').options[0]),/contrasts with the overall market, which rose by 30.78%/);
assert.match(expandBlog(blogChoices(nov.facts,'drivers'),blogChoices(nov.facts,'drivers').options[0]),/80.79% of the current market but accounted for 94.01%/);
assert.match(expandBlog(blogChoices(nov.facts,'outlook'),blogChoices(nov.facts,'outlook').options[0]),/37.14% below/);
assert.equal(deriveCrossLink(oct.facts,'electric'),null);
assert.equal(deriveCrossLink(oct.facts,'drivers'),null);
assert.match(expandBlog(blogChoices(oct.facts,'outlook'),blogChoices(oct.facts,'outlook').options[0]),/13.92% above/);
const skew=nov.facts.map(f=>f.id==='mom'?{...f,text:f.text.replace('October 2026','September 2026')}:f);
assert.equal(deriveCrossLink(skew,'electric'),null);
const mismatched=nov.facts.map(f=>f.id==='group-leader'?{...f,text:f.text.replace('80.79%','89.79%')}:f);
assert.equal(deriveCrossLink(mismatched,'drivers'),null);
assert.equal(deriveCrossLink(nov.facts.filter(f=>f.id!=='total'),'electric'),null);
assert.equal(deriveCrossLink(nov.facts,'state'),null);
const shared=structuredClone(oct);
shared.facts.find(f=>f.id==='state-scope').text='State rankings use the same reconciled snapshot of 32,15,887 registrations as the national total.';
const choice=blogChoices(shared.facts,'state');assert.equal(choice.options.length,2);assert.deepEqual(choice.linkedIds,['brief:total']);
assert.match(expandBlog(choice,choice.options[0]),/same reconciled snapshot of 32,15,887/);
const wrongShared=structuredClone(shared);wrongShared.facts.find(f=>f.id==='state-scope').text='State rankings use the same reconciled snapshot of 32,15,888 registrations as the national total.';assert.equal(blogChoices(wrongShared.facts,'state'),null);
const wrongLeader=structuredClone(shared);wrongLeader.facts.find(f=>f.id==='state-leader').text='Maharashtra led that saved snapshot with 42,00,000 registrations.';assert.equal(blogChoices(wrongLeader.facts,'state'),null);
const original=applyBlogResponse(shared,Object.fromEntries(BLOG_SECTIONS.filter(s=>s!=='state').map(s=>[s,blogChoices(shared.facts,s).options[0]])));
assert.equal(original.narrative.state.source,'rules');
let targetedCalls=0;
const repaired=await writeBlogNarrative(original,{env:{GROQ_API_KEY:'test'},onlySections:['state'],fetchImpl:async(_url,options)=>{
 targetedCalls++;const request=JSON.parse(options.body),pending=JSON.parse(request.messages[1].content);assert.deepEqual(Object.keys(pending),['state']);assert.match(request.messages[0].content,/state section only/);assert.match(request.messages[0].content,/"choice":"option-1"/);
 return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({choice:'option-2'})}}]})};
}});
assert.equal(targetedCalls,1);assert.ok(BLOG_SECTIONS.every(s=>validateBlogNarrative(shared.facts,s,repaired.narrative[s])));
for(const s of BLOG_SECTIONS.filter(s=>s!=='state'))assert.deepEqual(repaired.narrative[s],original.narrative[s]);
const invalidChoice=await writeBlogNarrative(original,{env:{GROQ_API_KEY:'test'},onlySections:['state'],fetchImpl:async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({choice:'option-3'})}}]})})});
assert.equal(invalidChoice.narrative.state.source,'rules');
for(const s of BLOG_SECTIONS.filter(s=>s!=='state'))assert.deepEqual(invalidChoice.narrative[s],original.narrative[s]);
const forged={...original,narrative:{...original.narrative,brief:{...original.narrative.brief,text:'wrong'}}};
await assert.rejects(writeBlogNarrative(forged,{onlySections:['state'],env:{}}),/Cannot preserve unverified paragraphs/);
await assert.rejects(writeBlogNarrative(original,{onlySections:['state','state'],env:{}}),/Invalid targeted blog sections/);
console.log('Shared snapshot state wording and targeted Groq replay: matched facts, unsupported mismatches, preserved seven sections and rejected tampering passed.');
console.log('Cross-section checks: matched periods, EV contrast, growth share vs volume share, scenario delta, missing and conflicting evidence, no state/national blending passed.');
console.log('Blog tests: November + October, signed changes, all 8 sections, unsupported facts, changed numeric/period slots, retry, fallback passed.');
if(process.argv.includes('--live')){
 assert(process.env.GROQ_API_KEY,'Groq key unavailable');
 for(const edition of fixtures){
  const written=await writeBlogNarrative(edition,{env:process.env,onAttempt:a=>console.log('Groq attempt '+JSON.stringify({month:edition.month,...a}))});
  const accepted=Object.entries(written.narrative).filter(([s,n])=>validateBlogNarrative(edition.facts,s,n));
  const paragraphs=Object.fromEntries(accepted.map(([s,n])=>[s,n.paragraph]));
  console.log('BLOG_EDITION_REPLAY '+JSON.stringify({month:edition.month,accepted:accepted.length,eligible:8,paragraphs}));
  assert.equal(accepted.length,8);
 }
}
