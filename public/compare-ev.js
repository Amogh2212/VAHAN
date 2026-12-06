"use strict";

(() => {
  // Same battery-EV definition as lib/map-evidence.mjs. Hybrids and other
  // labels belong to the all-other-fuels bucket, not to battery EVs.
  const evLabels = new Set(["ELECTRIC(BOV)", "PURE EV"]);
  const aggregateLabels = new Set(["ALL", "ALL FUELS", "TOTAL", "GRAND TOTAL"]);
  const numbers = new Intl.NumberFormat("en-IN");
  const shareNumbers = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const present = value => Array.isArray(value) ? value.length > 0 : Boolean(value);
  const signed = count => `${count > 0 ? "+" : ""}${numbers.format(count)}`;

  function evidence(data) {
    const filters = data?.filters;
    if (!filters || filters.unresolvedLocation || filters.ambiguousRtos?.length || (!filters.rto && filters.rtoSearch)
      || !["complete", "live"].includes(data.dataStatus) || (data.liveRefresh && data.liveRefresh.status !== "complete")
      || ["selectedFuelTypes", "fuelFilters", "fuelSegment", "excludedFuelTypes"].some(key => present(filters[key]))
      || (present(filters.fuelType) && !["ALL", "ALL FUELS"].includes(String(filters.fuelType).trim().toUpperCase()))) return null;
    const total = data.summary?.total;
    const breakdown = data.fuelBreakdown;
    if (!Number.isSafeInteger(total) || total <= 0 || !Array.isArray(breakdown) || !breakdown.length) return null;

    let sum = 0, ev = 0;
    const seen = new Set();
    for (const row of breakdown) {
      const key = typeof row?.fuelType === "string" ? row.fuelType.trim().toUpperCase() : "";
      if (!key || aggregateLabels.has(key) || seen.has(key) || !Number.isSafeInteger(row?.count) || row.count < 0) return null;
      seen.add(key);
      sum += row.count;
      if (!Number.isSafeInteger(sum) || sum > total) return null;
      if (evLabels.has(key)) ev += row.count;
    }
    return sum === total ? { ev, other: total - ev, share: 100 * ev / total } : null;
  }

  function changeExplanation(ev, other, direction) {
    if (!direction) {
      if (ev && other) return "EV and non-EV registrations changed in the same proportion, so EV share stayed flat.";
      return "EV share stayed flat.";
    }
    if (ev > 0 && other < 0) return "More EV registrations and fewer non-EV registrations both pushed EV share up.";
    if (ev < 0 && other > 0) return "Fewer EV registrations and more non-EV registrations both pushed EV share down.";
    if (ev > 0 && other > 0) return direction > 0
      ? "Both grew, but EV registrations grew faster than non-EV registrations."
      : "EV registrations grew, but non-EV registrations grew faster, pulling EV share down.";
    if (ev < 0 && other < 0) return direction > 0
      ? "EV registrations fell, but non-EV registrations fell faster, so EV share still rose."
      : "Both fell, but EV registrations fell faster than non-EV registrations.";
    if (ev) return `EV registrations ${ev > 0 ? "rose" : "fell"} while non-EV registrations stayed flat.`;
    return `Non-EV registrations ${other > 0 ? "rose" : "fell"} while EV registrations stayed flat.`;
  }

  function render(panel, left, right) {
    if (!panel) return;
    panel.replaceChildren();
    panel.hidden = !left || !right;
    if (panel.hidden) return;
    const doc = panel.ownerDocument;
    const add = (parent, tag, value, className) => {
      const element = doc.createElement(tag);
      if (value != null) element.textContent = value;
      if (className) element.className = className;
      parent.append(element);
      return element;
    };

    const heading = add(panel, "h2", "What changed EV share?");
    heading.id = `${panel.id || "compareEv"}Heading`;
    panel.setAttribute("aria-labelledby", heading.id);
    const a = evidence(left), b = evidence(right);
    if (!a || !b) {
      add(panel, "p", "Compare two complete, all-fuel results with verified fuel breakdowns to explain the EV share change.", "compare-empty");
      return;
    }

    const ev = b.ev - a.ev, other = b.other - a.other;
    // Compare exact fractions before rounding the display to one decimal.
    const directionValue = BigInt(b.ev) * BigInt(a.ev + a.other) - BigInt(a.ev) * BigInt(b.ev + b.other);
    const direction = directionValue > 0n ? 1 : directionValue < 0n ? -1 : 0;
    const delta = b.share - a.share;
    const absPP = shareNumbers.format(Math.abs(delta));
    const pp = !direction ? "0.0 pp" : absPP === "0.0"
      ? `${direction > 0 ? "+" : "−"}<0.1 pp`
      : `${direction > 0 ? "+" : "−"}${absPP} pp`;
    add(panel, "p", changeExplanation(ev, other, direction), "compare-drivers-note");
    const scroller = add(panel, "div", null, "compare-fuel-scroll");
    scroller.tabIndex = 0;
    scroller.setAttribute("role", "region");
    scroller.setAttribute("aria-label", "Scroll EV share breakdown");
    const table = add(scroller, "table", null, "compare-drivers-table");
    table.setAttribute("aria-label", "Battery-electric registration counts and share");
    const headers = add(add(table, "thead"), "tr");
    for (const label of ["Measure", "A · Baseline", "B · Comparison", "Change (B − A)"]) add(headers, "th", label).scope = "col";
    const body = add(table, "tbody");
    for (const values of [
      ["EV share", `${shareNumbers.format(a.share)}%`, `${shareNumbers.format(b.share)}%`, pp],
      ["Battery EV registrations", numbers.format(a.ev), numbers.format(b.ev), signed(ev)],
      ["Non-EV registrations", numbers.format(a.other), numbers.format(b.other), signed(other)],
    ]) {
      const row = add(body, "tr");
      add(row, "th", values[0]).scope = "row";
      for (const value of values.slice(1)) add(row, "td", value);
    }
    add(panel, "p", "Battery EV includes Electric (BOV) and Pure EV. All other fuel labels are counted as non-EV.", "compare-drivers-note compare-drivers-basis");
    const monthCount = filters => {
      const index = value => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value ?? "") ? Number(value.slice(0, 4))*12 + Number(value.slice(5)) : NaN;
      return index(filters.to) - index(filters.from) + 1;
    };
    const [monthsA, monthsB] = [monthCount(left.filters), monthCount(right.filters)];
    if (monthsA > 0 && monthsB > 0 && monthsA !== monthsB) {
      add(panel, "p", "These periods differ in length. Match the dates before interpreting changes in registration counts.", "compare-drivers-note");
    }
  }

  window.CompareEV = { render };
})();
