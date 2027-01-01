// Pure interpretation of the saved fixed-cohort readiness response.
// Never infer zero from absent fields, or today's coverage from yesterday's comparison.
(() => {
 function summarize(readiness) {
  if (!readiness || !readiness.run) return {hasCoverage:false,status:'unknown',note:'No latest collection snapshot available.'};
  const expected=readiness.expectedRtos, complete=readiness.completeRtos;
  const rawDate=readiness.run.snapshotDate;
  const validDate=typeof rawDate==='string'&&/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(rawDate);
  const date=validDate?new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(rawDate+'T00:00:00Z')):null;
  const prefix=date?'Snapshot '+date+' · ':'Latest snapshot · ';
  if(!Number.isInteger(expected)||expected<=0||!Number.isInteger(complete)||complete<0||complete>expected)
    return {hasCoverage:false,status:'unknown',note:prefix+'Coverage unavailable; no complete report verified.'};
  const result={hasCoverage:true,expected,complete,missing:expected-complete};
  if(complete<expected) {
    return {...result,status:'partial',note:prefix+(expected-complete)+' RTO'+(expected-complete===1?' is':'s are')+' awaiting complete source evidence. Daily report held.'};
  }
  if(readiness.collectionEligible===true&&readiness.dailyRegistrationEligible===true) {
    return {...result,status:'ready',note:prefix+'All six source scopes verified. Daily report eligible.'};
  }
  if(readiness.collectionEligible===true&&readiness.dailyRegistrationEligible===false) {
    return {...result,status:'partial',note:prefix+'Collection complete; Daily comparison not verified.'};
  }
  return {...result,status:'unknown',note:prefix+'All RTOs counted; Daily report readiness not verified.'};
 }
 window.VahanRtoReadiness=Object.freeze({summarize});
})();
