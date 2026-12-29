// A displayed result must never imply it was fetched more recently than its
// oldest included observation. Missing timestamps stay unavailable.
export function evidenceWindow(values) {
  if (!Array.isArray(values) || !values.length) return {from:null,to:null};
  const times=values.map(value=>typeof value==="string" && value.trim()?Date.parse(value):NaN);
  if(times.some(t=>!Number.isFinite(t))) return {from:null,to:null};
  return {from:new Date(Math.min(...times)).toISOString(),to:new Date(Math.max(...times)).toISOString()};
}
export function mapObservationWindow(states) {
  const complete=states.filter(s=>s.status==="complete");
  const window=evidenceWindow(complete.flatMap(s=>[s.evidenceFrom,s.evidenceThrough]));
  return {...window,completeStates:complete.length,totalStates:states.length};
}
