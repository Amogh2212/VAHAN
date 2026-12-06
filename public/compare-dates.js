(() => {
  const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
  const monthNumber = (value) => Number(value.slice(5));
  const monthKey = (year, month) => `${year}-${String(month).padStart(2,"0")}`;
  function matchPeriods(a, b) {
    if (!a || !b || ![a.from,a.to,b.from,b.to].every(value=>typeof value==="string" && monthPattern.test(value))
      || a.from>a.to || b.from>b.to || (a.from===b.from && a.to===b.to)) return null;
    const [aYear,bYear]=[a.from.slice(0,4),b.from.slice(0,4)];
    if (aYear!==bYear && a.to.startsWith(aYear+"-") && b.to.startsWith(bYear+"-")) {
      const start=Math.max(monthNumber(a.from),monthNumber(b.from));
      const end=Math.min(monthNumber(a.to),monthNumber(b.to));
      if (start>end || (monthNumber(a.from)===monthNumber(b.from) && monthNumber(a.to)===monthNumber(b.to))) return null;
      return { a:{from:monthKey(aYear,start),to:monthKey(aYear,end)}, b:{from:monthKey(bYear,start),to:monthKey(bYear,end)}, calendar:true };
    }
    const from=a.from>b.from?a.from:b.from, to=a.to<b.to?a.to:b.to;
    return from<=to ? {a:{from,to},b:{from,to},calendar:false} : null;
  }
  globalThis.CompareDates={matchPeriods};
})();
