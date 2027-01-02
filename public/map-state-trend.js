(() => {
  const svgNamespace = "http://www.w3.org/2000/svg";
  const monthsFormatter = new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
  const count = new Intl.NumberFormat("en-IN");
  const share = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });
  const monthKey = /^\d{4}-(?:0[1-9]|1[0-2])$/;

  function text(tag, content, className) {
    const node = document.createElement(tag);
    node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  function svgNode(tag, attributes) {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  function formatMonth(month) {
    return monthsFormatter.format(new Date(`${month}-01T00:00:00Z`));
  }

  const monthOrdinal = month => monthKey.test(month??"") ? Number(month.slice(0,4))*12+Number(month.slice(5))-1 : null;
  function shiftMonth(month,offset) {
    const index=monthOrdinal(month);
    if(index===null)return null;
    const target=index+offset;
    return `${Math.floor(target/12)}-${String(target%12+1).padStart(2,"0")}`;
  }
  const lists=["fuelFilters","selectedFuelTypes","vehicleCategories","vehicleClasses","norms",
    "selectedVehicleGroups","selectedVehicleCategories","selectedVehicleClasses","selectedNorms",
    "excludedFuelTypes","excludedVehicleGroups","excludedVehicleClasses","excludedVehicleCategories","excludedNorms"];
  const scalars=["metric","fuelSegment","fuelType","vehicleSegment","rto","rtoSearch"];
  function normalizedLabels(value){
    if(value==null)return [];
    return Array.isArray(value)&&value.every(label=>typeof label==="string"&&label.trim())&&new Set(value).size===value.length ? [...value].sort() : null;
  }
  function sameScope(actual,expected){
    return actual&&expected&&scalars.every(key=>(actual[key]??"")===(expected[key]??""))&&lists.every(key=>{
      const a=normalizedLabels(actual[key]),b=normalizedLabels(expected[key]);
      return a!==null&&b!==null&&JSON.stringify(a)===JSON.stringify(b);
    });
  }
  function validPayload(data,expected){
    if(!data||typeof data.state!=="string"||!data.state.trim()||!monthKey.test(data.from??"")||
      !monthKey.test(data.to??"")||shiftMonth(data.to,-11)!==data.from||
      !Array.isArray(data.months)||data.months.length!==12||
      !data.months.every((entry,index)=>entry?.month===shiftMonth(data.from,index)))return false;
    if(!expected)return true;
    const {state,filters,currentMonth}=expected;
    if(!filters||filters.metric!=="ev_share"||!monthKey.test(currentMonth??"")||!monthKey.test(filters.to??"")||
      filters.state&&filters.state!==state||state!==data.state)return false;
    const end=filters.to<currentMonth?filters.to:shiftMonth(currentMonth,-1);
    return data.to===end&&data.from===shiftMonth(end,-11)&&data.filters?.state===state&&
      data.filters?.from===data.from&&data.filters?.to===data.to&&sameScope(data.filters,filters);
  }

  function normalizeMonth(entry) {
    const { month, status, evTotal, total } = entry;
    const validCounts = Number.isSafeInteger(evTotal) && evTotal >= 0 &&
      Number.isSafeInteger(total) && total >= evTotal;
    if (status === "complete" && validCounts && total > 0) return { month, status, evTotal, total, value: evTotal / total };
    if (status === "no_registrations" && validCounts && total === 0) return { month, status, evTotal: 0, total: 0, value: null };
    return { month, status: "missing", evTotal: null, total: null, value: null };
  }

  function chart(months, maximum) {
    const left = 38, right = 314, top = 13, bottom = 98;
    const x = index => left + index * (right - left) / 11;
    const y = fraction => bottom - (bottom - top) * fraction / maximum;
    const svg = svgNode("svg", {
      viewBox: "0 0 330 122", "aria-hidden": "true", focusable: "false", class: "map-state-trend-chart",
    });
    for (const fraction of [0, maximum / 2, maximum]) {
      const position = y(fraction);
      svg.append(svgNode("line", { x1: left, x2: right, y1: position, y2: position }));
      const label = svgNode("text", { x: left - 5, y: position + 4, "text-anchor": "end" });
      label.textContent = share.format(fraction);
      svg.append(label);
    }
    for (const [index, anchor] of [[0, "start"], [11, "end"]]) {
      const label = svgNode("text", { x: x(index), y: 116, "text-anchor": anchor });
      label.textContent = formatMonth(months[index].month);
      svg.append(label);
    }
    let previous = null;
    for (const [index, month] of months.entries()) {
      if (month.value == null) { previous = null; continue; }
      const point = { x: x(index), y: y(month.value) };
      if (previous) svg.append(svgNode("line", {
        class: "map-state-trend-line", x1: previous.x, y1: previous.y, x2: point.x, y2: point.y,
      }));
      const dot = svgNode("circle", { cx: point.x, cy: point.y, r: 3 });
      const title = svgNode("title", {});
      title.textContent = `${formatMonth(month.month)}: ${share.format(month.value)}`;
      dot.append(title);
      svg.append(dot);
      previous = point;
    }
    return svg;
  }

  function monthlyData(months, state) {
    const details = document.createElement("details");
    details.append(text("summary", "View monthly figures"));
    const table = document.createElement("table");
    table.append(text("caption", `${state} monthly EV share and registrations`));
    const head = document.createElement("thead");
    const header = document.createElement("tr");
    for (const label of ["Month", "EV share", "EVs", "Total"]) {
      const cell = text("th", label);
      cell.scope = "col";
      header.append(cell);
    }
    head.append(header);
    const body = document.createElement("tbody");
    for (const entry of months) {
      const row = document.createElement("tr");
      const monthCell = text("th", formatMonth(entry.month));
      monthCell.scope = "row";
      row.append(monthCell);
      const value = entry.value !== null ? share.format(entry.value)
        : entry.status === "no_registrations" ? "No registrations" : "Missing";
      row.append(text("td", value), text("td", entry.evTotal === null ? "—" : count.format(entry.evTotal)),
        text("td", entry.total === null ? "—" : count.format(entry.total)));
      body.append(row);
    }
    table.append(head, body);
    details.append(table);
    return details;
  }

  function render(container, data, expected=null) {
    container.replaceChildren();
    if (!validPayload(data,expected)) {
      container.append(text("p", "A 12-month EV share trend is not available for this selection.", "map-rank-note"));
      return;
    }
    const state = data.state;
    const months = data.months.map(normalizeMonth);
    const present = months.filter(entry => entry.value !== null);
    const unavailable = months.filter(entry => entry.status === "missing").length;
    const zero = months.length - unavailable - present.length;
    const coverage = [
      `${present.length} of 12 months with EV share`,
      ...(unavailable ? [`${unavailable} missing`] : []),
      ...(zero ? [`${zero} without registrations`] : []),
    ].join(" · ");
    const firstMonth = formatMonth(months[0].month);
    const lastMonth = formatMonth(months.at(-1).month);
    const latest = present.at(-1);
    const summary = latest ? `Latest verified share: ${share.format(latest.value)} in ${formatMonth(latest.month)}.`
      : "No monthly EV shares can be plotted for this selection.";
    const card = text("section", "", "map-state-trend-card");
    card.append(text("p", `${firstMonth} to ${lastMonth} · ${coverage}`, "map-rank-note"),
      text("p", summary, "map-rank-note"));
    if (present.length) {
      const peak = Math.max(...present.map(entry => entry.value));
      const step = peak > .1 ? .1 : .02;
      card.append(chart(months, Math.min(1, Math.max(step, Math.ceil(peak / step) * step))));
    }
    card.append(monthlyData(months, state));
    container.append(card);
  }

  window.VahanMapStateTrend = Object.freeze({ render, validPayload });
})();
