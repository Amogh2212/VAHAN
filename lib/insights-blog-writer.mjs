// Controlled natural prose: Groq chooses a complete paragraph with protected
// semantic slots. Only locally compiled, evidence-derived wording is accepted.
// Unsupported/missing facts and failed model responses keep deterministic text.
export const BLOG_SECTIONS=['brief','categories','electric','state','drivers','manufacturers','outlook','watch'];
const count='([0-9][0-9,]*)', pct='([0-9]+(?:\\.[0-9]+)?%)', period='([A-Z][a-z]+ 20[0-9]{2})';
const rx=s=>new RegExp('^'+s+'$','u');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Cross-section bridges are emitted only from exact official facts for one
// edition. No saved-state aggregate is mixed with fresh national totals.
const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
const periodIndex=s=>{const [m,y]=s.split(' ');return months.includes(m)&&/^20[0-9]{2}$/.test(y)?Number(y)*12+months.indexOf(m):NaN;};
const number=s=>Number(s.replaceAll(',','').replace('−','-').replace('%',''));
export function deriveCrossLink(facts,section){
 const slots={},linkedIds=[];
 const get=(s,id,pattern,names,link=true)=>{
  const matches=facts.filter(f=>f.section===s&&f.id===id);
  const m=matches.length===1&&matches[0].text.match(rx(pattern));
  if(!m)throw Error('No compatible evidence');
  if(link)linkedIds.push(s+':'+id);
  for(const [i,key] of names.entries())slots[key]=m[i+1];
  return m.slice(1);
 };
 try{
  // Verify this is the direct national monthly edition and the month matches.
  const [total,current]=get('brief','total','Official VAHAN national monthly table recorded '+count+' registrations in '+period+'\\.',['cross_total','cross_current'],section!=='brief');
  const [mom,previous]=get('brief','mom','Registrations ((?:rose|fell) by (?:[0-9.,]+%|[0-9,]+ registrations)|were unchanged) compared with '+period+'\\.',['cross_mom','cross_previous'],section!=='brief');
  if(periodIndex(current)-periodIndex(previous)!==1||!Number.isSafeInteger(number(total))||number(total)<=0)return null;
  if(section==='electric'||section==='watch'){
   // The battery-electric movement is read from this edition's same all-vehicle,
   // direct national data. Only compare directions, never equate % with counts.
   const [ev,share]=get('electric','all-ev','Battery-electric registrations were '+count+' \\('+pct+' of the national total\\)\\.',['cross_ev','cross_ev_share'],section!=='electric');
   if(number(ev)>number(total)||Math.abs(number(ev)/number(total)*100-number(share))>0.006)return null;
   const [evMove]=get('electric','ev-mom','Battery-electric registrations ((?:rose|fell) by [0-9,]+|were unchanged) from the previous month\\.',['cross_ev_movement'],section!=='electric');
   const a=mom.startsWith('rose')?1:mom.startsWith('fell')?-1:0,b=evMove.startsWith('rose')?1:evMove.startsWith('fell')?-1:0;
   if(!a||!b||a===b)return null;
   if(section==='watch'){slots.cross_market_direction=a>0?'rose':'fell';slots.cross_electric_direction=b>0?'rose':'fell';return {slots,linkedIds,tail:' In this edition overall registrations {{cross_market_direction}}, while battery-electric registrations {{cross_electric_direction}}.'};}
   // No duplicate EV count, just the cross-section context.
   return {slots,linkedIds,tail:' This contrasts with the overall market, which {{cross_mom}} compared with {{cross_previous}}.'};
  }
  if(section==='drivers'){
   const [group,gain]=get('drivers','driver','(.+) had the largest absolute year-on-year group change: ([+−]?[0-9,]+) registrations\\.',['cross_driver_group','cross_driver_delta'],false);
   const [lead,groupCount,volumeShare]=get('categories','group-leader','(.+) led with '+count+' registrations \\('+pct+' of the national total\\)\\.',['cross_group','cross_group_count','cross_volume_share']);
   if(group!=='Two Wheeler'||lead!==group||number(groupCount)>number(total)||Math.abs(number(groupCount)/number(total)*100-number(volumeShare))>0.006)return null;
   const [d,contribution]=get('brief','two-wheeler-driver','Two-wheelers added '+count+' registrations year on year, equal to '+pct+' of the national net increase\\.',['cross_gain','cross_growth_share']);
   const [annual,prior]=get('brief','yoy','Registrations ((?:rose|fell) by (?:[0-9.,]+%|[0-9,]+ registrations)|were unchanged) compared with '+period+'\\.',['cross_yoy','cross_prior_year']);
   if(periodIndex(current)-periodIndex(prior)!==12||!annual.startsWith('rose')||number(gain)!==number(d)||number(d)<=0||number(contribution)<0)return null;
   return {slots,linkedIds,tail:' Two-wheelers represented {{cross_volume_share}} of the current market but accounted for {{cross_growth_share}} of the national year-on-year net increase.'};
  }
  if(section==='outlook'){
   const [next,benchmark]=get('outlook','seasonality','The middle of three official historical seasonal ratios gives a '+period+' benchmark of '+count+' registrations\\. This is a seasonal scenario, not a validated forecast\\.',['cross_next_period','cross_benchmark'],false);
   if(periodIndex(next)-periodIndex(current)!==1||!Number.isSafeInteger(number(benchmark)))return null;
   const d=number(benchmark)-number(total);
   if(!d)return null;
   slots.cross_benchmark_difference=(Math.abs(d)/number(total)*100).toFixed(2)+'%';
   slots.cross_benchmark_direction=d>0?'above':'below';
   return {slots,linkedIds,tail:' That scenario benchmark is {{cross_benchmark_difference}} {{cross_benchmark_direction}} the actual {{cross_current}} registration total.'};
  }
 }catch{/* incompatible scopes, missing or unsupported evidence: no bridge */}
 return null;
}
export function blogChoices(facts,section){
 const f=facts.filter(x=>x.section===section),by=new Map(f.map(x=>[x.id,x.text])),used=new Set(),slots={};
 if(by.size!==f.length) return null;
 const grab=(id,pattern,names)=>{
  const v=by.get(id);const m=typeof v==='string'&&v.match(rx(pattern));
  if(!m)throw new Error('Unsupported fact');
  used.add(id);
  return m.slice(1).map((value,i)=>{const key=names[i];if(Object.hasOwn(slots,key))throw new Error('Duplicate slot');slots[key]=value;return '{{'+key+'}}';});
 };
 const exact=(id,value)=>{if(by.get(id)!==value)throw new Error('Unsupported fact');used.add(id);};
 let options;const intrinsicLinkedIds=[];
 try{
  if(section==='brief'){
   const [n,m]=grab('total','Official VAHAN national monthly table recorded '+count+' registrations in '+period+'\\.',['national_count','current_period']);
   const movement='((?:rose|fell) by (?:[0-9.,]+%|[0-9,]+ registrations)|were unchanged)';
   const [mm,prev]=grab('mom','Registrations '+movement+' compared with '+period+'\\.',['monthly_change','previous_period']);
   const [yy,prior]=grab('yoy','Registrations '+movement+' compared with '+period+'\\.',['annual_change','prior_year_period']);
   let tail='',front='';
   if(by.has('two-wheeler-driver')){
    const [d,p]=grab('two-wheeler-driver','Two-wheelers added '+count+' registrations year on year, equal to '+pct+' of the national net increase\\.',['two_wheeler_gain','share_of_net_growth']);
    tail=' Two-wheelers accounted for '+p+' of the national net increase, adding '+d+' registrations year on year.';
    front='Two-wheelers accounted for '+p+' of the national net increase, with '+d+' additional registrations year on year. ';
   }
   options=[
    'India recorded '+n+' vehicle registrations in '+m+', according to the official VAHAN national table. The total '+mm+' compared with '+prev+' and '+yy+' compared with '+prior+'.'+tail,
    front+'The official VAHAN national table puts registrations at '+n+' in '+m+'. Compared with '+prev+', the total '+mm+'; compared with '+prior+', it '+yy+'.'
   ];
  }else if(section==='categories'){
   const [g,n,p]=grab('group-leader','(.+) led with '+count+' registrations \\('+pct+' of the national total\\)\\.',['leading_group','group_count','national_share']);
   let caution='',scope='';
   if(by.has('overlap')){exact('overlap','The official group filters overlap. Individual group totals must not be added together.');caution=' Keep in mind that VAHAN’s official group filters overlap, so their individual totals cannot be added together.';}
   if(by.has('pie-scope')){exact('pie-scope','The pie uses the four largest groups proven mutually exclusive, plus the national remainder.');scope=' The pie chart uses the four largest mutually exclusive groups and the rest of the national total.';}
   options=[g+' led the market with '+n+' registrations, representing '+p+' of the national total.'+caution+scope,
    'At '+n+' registrations, '+g+' was the largest vehicle group, making up '+p+' of the national total.'+caution+scope];
  }else if(section==='electric'){
   const [n,p]=grab('all-ev','Battery-electric registrations were '+count+' \\('+pct+' of the national total\\)\\.',['ev_count','ev_national_share']);
   const [change]=grab('ev-mom','Battery-electric registrations ((?:rose|fell) by [0-9,]+|were unchanged) from the previous month\\.',['ev_monthly_change']);
   let tail='';
   if(by.has('three-ev')){const [t,s]=grab('three-ev','Three-wheelers recorded '+count+' battery-electric registrations \\('+pct+'\\)\\.',['three_wheeler_ev_count','three_wheeler_ev_share']);tail=' In three-wheelers, '+t+' registrations were battery-electric, or '+s+' of the group.';}
   options=['Battery-electric vehicles accounted for '+p+' of national registrations, with '+n+' recorded. That count '+change+' from the previous month.'+tail,
    'The month saw '+n+' battery-electric registrations, equivalent to '+p+' of all registrations. Battery-electric registrations '+change+' compared with the previous month.'+tail];
  }else if(section==='state'){
   if(by.get('state-scope')?.startsWith('State rankings use the same reconciled snapshot of ')){
    const [n]=grab('state-scope','State rankings use the same reconciled snapshot of '+count+' registrations as the national total\\.',['shared_snapshot_total']);
    const [s,c]=grab('state-leader','(.+) led that saved snapshot with '+count+' registrations\\.',['state_leader','state_leader_count']);
    const national=facts.filter(x=>x.section==='brief'&&x.id==='total');
    const exactNational=national.length===1&&national[0].text.match(rx('Official VAHAN national monthly table recorded '+count+' registrations in '+period+'\\.'));
    if(!exactNational||!Number.isSafeInteger(number(slots.shared_snapshot_total))||number(slots.shared_snapshot_total)<=0||number(exactNational[1])!==number(slots.shared_snapshot_total)||!Number.isSafeInteger(number(slots.state_leader_count))||number(slots.state_leader_count)>number(slots.shared_snapshot_total))throw Error('Shared state and national evidence disagree');
    intrinsicLinkedIds.push('brief:total');
    options=[s+' led the state rankings with '+c+' registrations. The rankings and national total use the same reconciled snapshot of '+n+' registrations.',
     'The state rankings reconcile with the national total of '+n+' registrations. '+s+' topped the rankings with '+c+' registrations.'];
   }else{
   const [saved,n]=grab('state-scope','State rankings use a separate saved state snapshot \\('+count+' registrations\\), not the fresh direct national total \\('+count+'\\)\\.',['state_snapshot_total','direct_national_total']);
   const [s,c]=grab('state-leader','(.+) led that saved snapshot with '+count+' registrations\\.',['state_leader','state_leader_count']);
   options=[s+' topped the saved state rankings with '+c+' registrations. These rankings come from a separate saved snapshot of '+saved+' registrations, rather than the fresh direct national total of '+n+'.',
    'The saved state snapshot records '+saved+' registrations, separate from the fresh national figure of '+n+'. Within that snapshot, '+s+' led with '+c+' registrations.'];
   }
  }else if(section==='drivers'){
   const [g,d]=grab('driver','(.+) had the largest absolute year-on-year group change: ([+−]?[0-9,]+) registrations\\.',['largest_change_group','signed_annual_change']);
   let caution='';
   if(by.has('overlap-driver')){exact('overlap-driver','Official group changes are not additive. The national net change uses the official national totals.');caution=' Because the official groups overlap, their changes cannot be added together; the national net change is calculated directly from national totals.';}
   options=['The largest absolute year-on-year change came from '+g+', at '+d+' registrations.'+caution,
    g+' saw the biggest year-on-year movement in absolute terms: '+d+' registrations.'+caution];
  }else if(section==='manufacturers'){
   const [m,q,n]=grab('maker-leader','(.+) led the (verified selected-maker set|verified national ranking) with '+count+' registrations\\.',['leading_maker','verified_maker_scope','maker_count']);
   const [p]=grab('maker-share','Its share of the direct national total was '+pct+'\\.',['maker_national_share']);
   options=[m+' led the '+q+' with '+n+' registrations, accounting for '+p+' of the direct national total.',
    'With '+n+' registrations, '+m+' topped the '+q+'. It accounted for '+p+' of the direct national total.'];
  }else if(section==='outlook'){
   const [m,n]=grab('seasonality','The middle of three official historical seasonal ratios gives a '+period+' benchmark of '+count+' registrations\\. This is a seasonal scenario, not a validated forecast\\.',['outlook_period','benchmark_count']);
   options=['Looking ahead to '+m+', the middle of three official historical seasonal ratios suggests a benchmark of '+n+' registrations. Treat this as a seasonal scenario, not a validated forecast.',
    'A seasonal benchmark for '+m+' is '+n+' registrations, based on the middle of three official historical seasonal ratios. This is a scenario, not a validated forecast.'];
  }else if(section==='watch'){
   exact('next','Compare the next closed month using matching coverage and examine whether vehicle volume and electric share changes persist.');
   options=['When the next month closes, compare like-for-like coverage to see whether the changes in registration volume and electric share continue.',
    'The next update should use matching coverage and check whether changes in vehicle registration volume and electric share persist.'];
  }else return null;
  if(used.size!==f.length||!f.length)return null;
  const link=deriveCrossLink(facts,section);
  if(link){Object.assign(slots,link.slots);options=options.map(x=>x+link.tail);}
  return {ids:f.map(x=>x.id),linkedIds:[...intrinsicLinkedIds,...(link?.linkedIds??[])],slots,options:[...new Set(options)]};
 }catch{return null}
}
export function expandBlog(choice,paragraph){
 if(!choice||typeof paragraph!=='string'||!choice.options.includes(paragraph))return null;
 return paragraph.replace(/\{\{([a-z_]+)\}\}/g,(_,name)=>choice.slots[name]);
}
export function validateBlogNarrative(facts,section,n){
 if(n?.source!=='groq-blog')return false;
 const choices=blogChoices(facts,section);
 return !!choices&&same(choices.ids,n.ids)&&same(choices.linkedIds,n.linkedIds)&&typeof n.text==='string'&&expandBlog(choices,n.paragraph)===n.text;
}
export function applyBlogResponse(edition,paragraphs){
 const narrative={};
 for(const section of BLOG_SECTIONS){
  const f=edition.facts.filter(x=>x.section===section),choice=blogChoices(edition.facts,section),paragraph=paragraphs?.[section];
  const text=expandBlog(choice,paragraph);
  narrative[section]=text!==null?{source:'groq-blog',ids:choice.ids,linkedIds:choice.linkedIds,paragraph,text}:f.length?{source:'rules',ids:f.map(x=>x.id),text:f.map(x=>x.text).join(' ')}:{source:'coverage',text:'Verified comparable data is unavailable for this section.'};
 }
 if(!edition.manufacturers?.available)narrative.manufacturers={source:'coverage',text:edition.manufacturers?.reason??'Verified manufacturer data unavailable.'};
 return {...edition,narrative};
}
export async function writeBlogNarrative(edition,{env=process.env,fetchImpl=fetch,onAttempt=()=>{},onlySections=null}={}){
 const sections=onlySections??BLOG_SECTIONS;
 if(!Array.isArray(sections)||!sections.length||new Set(sections).size!==sections.length||!sections.every(s=>BLOG_SECTIONS.includes(s)))throw Error("Invalid targeted blog sections");
 if(onlySections&&!BLOG_SECTIONS.filter(s=>!sections.includes(s)).every(s=>validateBlogNarrative(edition.facts,s,edition.narrative?.[s])))throw Error("Cannot preserve unverified paragraphs");
 const choices=Object.fromEntries(sections.map(section=>[section,blogChoices(edition.facts,section)]).filter(([,x])=>x));
 let accepted={};
 if(env.GROQ_API_KEY&&Object.keys(choices).length){
  for(let attempt=0;attempt<2;attempt++){
   const pending=Object.fromEntries(Object.entries(choices).filter(([s])=>!Object.hasOwn(accepted,s)).map(([s,o])=>[s,{choices:Object.fromEntries(o.options.map((p,i)=>['option-'+(i+1),p])),values:o.slots}]));
   if(!Object.keys(pending).length)break;
   try{
    const pendingNames=Object.keys(pending);
    const single=onlySections&&pendingNames.length===1?pendingNames[0]:null;
    const systemPrompt=single?
      'You are selecting the wording of the '+single+' section only. Return exactly one JSON object, either {"choice":"option-1"} or {"choice":"option-2"}, according to the supplied approved alternatives. Do not return prose, repeat numbers, or invent fields.':
      'You are the VAHAN monthly blog editor. Select the most natural, informative editorial option for each provided section from the evidence-safe alternatives. Return only JSON with exactly these section keys and one allowed option ID for each: '+JSON.stringify({choices:Object.fromEntries(pendingNames.map(s=>[s,'option-1']))})+'. Choose varied and flowing prose, preserve accurate scope and every linked fact. Do not generate numbers or substitute placeholders. The backend renders the full chosen paragraph.';
    const r=await fetchImpl('https://api.groq.com/openai/v1/chat/completions',{method:'POST',signal:AbortSignal.timeout(20000),headers:{authorization:'Bearer '+env.GROQ_API_KEY,'content-type':'application/json'},body:JSON.stringify({model:env.GROQ_REPORT_MODEL||'openai/gpt-oss-20b',temperature:0,max_tokens:2500,response_format:{type:'json_object'},messages:[{role:'system',content:systemPrompt},{role:'user',content:JSON.stringify(pending)}]})});
    if(r.ok){const b=await r.json();const parsed=JSON.parse(b.choices?.[0]?.message?.content??'{}');
     for(const [section,choice] of Object.entries(choices)){if(!Object.hasOwn(pending,section))continue;const id=single===section&&typeof parsed.choice==='string'?parsed.choice:parsed.choices?.[section];const options=pending[section]?.choices;const paragraph=typeof id==='string'&&options&&Object.hasOwn(options,id)?options[id]:parsed.paragraphs?.[section];if(expandBlog(choice,paragraph)!==null)accepted[section]=paragraph;}onAttempt({attempt:attempt+1,status:r.status??200,accepted:Object.keys(accepted).length,...(single?{singleSection:single,hasSingleChoice:typeof parsed.choice==='string',hasExpectedChoice:typeof parsed.choices?.[single]==='string'}:{})});}else onAttempt({attempt:attempt+1,status:r.status??0,accepted:Object.keys(accepted).length});
   }catch(error){onAttempt({attempt:attempt+1,error:error?.name??'Error',accepted:Object.keys(accepted).length});/* deterministic fallback */}
  }
 }
 const written=applyBlogResponse(edition,accepted);
 if(!onlySections)return written;
 return {...edition,narrative:{...edition.narrative,...Object.fromEntries(sections.map(s=>[s,written.narrative[s]]))}};
}
