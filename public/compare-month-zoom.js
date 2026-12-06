/* Selected-month detail uses the same saved-only verifier as the full-period breakdown. */
window.CompareMonthZoom = (() => {
  const number = new Intl.NumberFormat("en-IN");
  const monthLabel = new Intl.DateTimeFormat("en", {month:"short", year:"numeric", timeZone:"UTC"});
  const validMonth = month => typeof month === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month);
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const changeText = value => `${value > 0 ? "+" : ""}${number.format(value)}`;
  const formatMonth = month => monthLabel.format(new Date(`${month}-01T00:00:00Z`));

  function observation(result, month) {
    if (!Array.isArray(result?.trend) || !validMonth(month) || !validMonth(result.filters?.from)
      || !validMonth(result.filters?.to) || month < result.filters.from || month > result.filters.to
      || ["missing","fetch_failed"].includes(result.dataStatus)) return null;
    const rows = result.trend.filter(item => item?.month === month);
    return rows.length === 1 && count(rows[0].count) ? rows[0].count : null;
  }

  function verifiedRows(payload, sums) {
    const rows = payload?.rows;
    if (payload?.status !== "ready" || !Array.isArray(rows) || rows.length !== 4
      || rows.some(row => typeof row?.label !== "string" || !row.label.trim() || !count(row.a) || !count(row.b))
      || new Set(rows.map(row => row.label)).size !== rows.length
      || ["a","b"].some((key,i) => rows.reduce((sum,row) => sum + row[key],0) !== sums[i])) return null;
    return rows.map(row => ({...row, change:row.b-row.a})).sort((a,b) => Math.abs(b.change)-Math.abs(a.change));
  }

  function bind(panel, {getSides, buildScope}) {
    panel.innerHTML = `<div class="compare-drivers-head">
      <h2 id="compareMonthZoomTitle">Zoom into one month</h2>
      <span class="compare-drivers-badge" data-zoom-sample hidden>Sample data</span>
      <button type="button" data-zoom-load hidden>Load monthly breakdown</button>
    </div>
    <p class="compare-drivers-note" data-zoom-note></p>
    <p class="compare-drivers-note" data-zoom-status role="status"></p>
    <div class="compare-fuel-scroll" tabindex="0" role="region" aria-label="Scroll monthly vehicle breakdown">
      <table class="compare-drivers-table" aria-label="Selected month changes by vehicle segment" data-zoom-table hidden>
        <thead><tr><th scope="col">Vehicle segment</th><th scope="col" data-zoom-a>A</th><th scope="col" data-zoom-b>B</th><th scope="col">Change (B − A)</th></tr></thead>
        <tbody></tbody><tfoot></tfoot>
      </table>
    </div>
    <p class="compare-drivers-note compare-drivers-basis" data-zoom-basis hidden>Other is the remainder. Light 4-wheelers include light motor and light passenger vehicles.</p>`;
    panel.setAttribute("aria-labelledby", "compareMonthZoomTitle");
    const note = panel.querySelector("[data-zoom-note]");
    const status = panel.querySelector("[data-zoom-status]");
    const button = panel.querySelector("[data-zoom-load]");
    const sample = panel.querySelector("[data-zoom-sample]");
    const table = panel.querySelector("[data-zoom-table]");
    const basis = panel.querySelector("[data-zoom-basis]");
    let selected = null, controller = null;
    function reset() {
      controller?.abort();
      controller = null;
      selected = null;
      panel.hidden = table.hidden = basis.hidden = sample.hidden = button.hidden = true;
      button.disabled = false;
      button.textContent = "Load monthly breakdown";
      status.textContent = "";
    }

    function select(event) {
      const dates = [event.detail?.aMonth,event.detail?.bMonth];
      const results = getSides();
      if (dates.some(month => !validMonth(month)) || !Array.isArray(results) || !results[0] || !results[1]) {
        reset();
        return;
      }
      // Chart resize, style, and clicking the same month needn't discard the rendered result.
      if (selected && dates.every((date,i) => date === selected.dates[i] && results[i] === selected.results[i])) return;
      reset();
      const totals = dates.map((month,i) => observation(results[i],month));
      const sides = dates.map((month,i) => {
        if (!count(totals[i])) return null;
        const scope = buildScope(results[i]);
        return scope ? {scope:{...scope,from:month,to:month},total:totals[i],trend:[{month,count:totals[i]}]} : null;
      });
      selected = {dates,results,totals,sides};
      panel.hidden = false;
      panel.querySelector("[data-zoom-a]").textContent = `A · ${formatMonth(dates[0])}`;
      panel.querySelector("[data-zoom-b]").textContent = `B · ${formatMonth(dates[1])}`;
      const [a,b] = totals.map(total => count(total) ? number.format(total) : "Unavailable");
      note.textContent = `A · ${formatMonth(dates[0])}: ${a} · B · ${formatMonth(dates[1])}: ${b}${totals.every(count) ? ` · Difference: ${changeText(totals[1]-totals[0])}` : ""}`;
      if (!totals.every(count)) status.textContent = "A segment breakdown needs counts from both sides for the selected month.";
      else if (!sides.every(Boolean)) status.textContent = "A segment breakdown needs two complete results without vehicle segment filters.";
      else button.hidden = false;
    }

    function render(rows, totals) {
      table.tBodies[0].replaceChildren();
      table.tFoot.replaceChildren();
      function add(section,{label,a,b,change}) {
        const row = section.insertRow();
        const heading = document.createElement("th");
        heading.scope = "row";
        heading.textContent = label;
        row.append(heading);
        row.insertCell().textContent = number.format(a);
        row.insertCell().textContent = number.format(b);
        const cell = row.insertCell();
        cell.textContent = changeText(change);
        cell.className = change < 0 ? "drivers-down" : change > 0 ? "drivers-up" : "";
      }
      for (const row of rows) add(table.tBodies[0],row);
      add(table.tFoot,{label:"Total",a:totals[0],b:totals[1],change:totals[1]-totals[0]});
      table.hidden = basis.hidden = false;
      button.hidden = true;
    }

    button.addEventListener("click", async () => {
      const selection = selected;
      if (!selection?.sides.every(Boolean) || controller) return;
      const task = new AbortController();
      controller = task;
      button.disabled = true;
      status.textContent = "Checking saved registrations for the selected month…";
      try {
        const response = await fetch("/api/compare/segment-drivers", {
          method:"POST", cache:"no-store", headers:{"content-type":"application/json"},
          body:JSON.stringify({sides:selection.sides}), signal:task.signal,
        });
        if (!response.ok) throw new Error("Breakdown unavailable");
        const data = await response.json();
        if (controller !== task || getSides().some((side,i) => side !== selection.results[i])) return;
        const rows = verifiedRows(data,selection.totals);
        if (!rows) {
          status.textContent = "No saved segment breakdown matches both totals for the selected month.";
          button.hidden = true;
          return;
        }
        render(rows,selection.totals);
        sample.hidden = data.basis !== "fixture";
        status.textContent = "Vehicle segment breakdown loaded.";
      } catch {
        if (controller !== task) return;
        status.textContent = "Couldn’t load the monthly breakdown. Try again.";
        button.textContent = "Try again";
      } finally {
        if (controller === task) { controller = null; button.disabled = false; }
      }
    });
    document.addEventListener("vahan:compare-month-selected",select);
    reset();
    return {reset};
  }

  return {bind};
})();
