// A count must appear explicitly in the source. Never interpret a blank,
// omitted row, dash, prose, decimal fraction or negative value as zero.
export function publicRegistrationCountOrNull(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  // Plain digits, Western grouping or Indian grouping, with optional .0s.
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.0+)?$/.test(text)) return null;
  const numeric = Number(text.replaceAll(",", ""));
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : null;
}

const calendarMonths = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const monthLabels = new Map(calendarMonths.flatMap((label,index)=>[[label.toLowerCase(),index+1],[label.slice(0,3).toLowerCase(),index+1]]));
monthLabels.set("sept",9);
export function publicRegistrationMonth(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{4})[-\s]+([A-Za-z]+)$/);
  const month = match ? monthLabels.get(match[2].toLowerCase()) : undefined;
  return month ? {year:Number(match[1]),month} : null;
}
