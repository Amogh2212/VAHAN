// RTO rankings consume the Map server's exact-range EV evidence, not matching-row subtotals.
(() => {
  const smallSample = 100;
  const numbers = new Intl.NumberFormat("en-IN");
  const shares = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });
  const rememberedSort = new WeakMap();

  function monthIndex(value) {
    if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return null;
    return Number(value.slice(0, 4)) * 12 + Number(value.slice(5)) - 1;
  }

  function evidenceFor(rto, range, duplicate=false) {
    const first = monthIndex(range?.from);
    const last = monthIndex(range?.to);
    const expected = first !== null && last !== null && first <= last ? last - first + 1 : null;
    const months = new Set((Array.isArray(rto.months) ? rto.months : []).filter(month => {
      const index = monthIndex(month);
      return index !== null && (expected === null || (index >= first && index <= last));
    }));
    const total = rto.total;
    const ev = rto.evTotal;
    const complete = !duplicate && expected !== null && months.size === expected && rto.months.length === expected && rto.status === "complete"
      && (rto.missingMonths==null||Array.isArray(rto.missingMonths)&&!rto.missingMonths.length)
      && Number.isSafeInteger(total) && total >= 0
      && Number.isSafeInteger(ev) && ev >= 0 && ev <= total;
    return {
      name: rto.rto,
      expected,
      covered: months.size,
      duplicate,
      hasAuditedStatus: rto.status === "complete" || rto.status === "incomplete",
      complete,
      total: complete ? total : null,
      ev: complete ? ev : null,
      share: complete && total > 0 ? ev / total : null,
      small: complete && total < smallSample,
    };
  }

  function buildRanking(rtos, range, sort) {
    const identity = name => {
      const label=String(name).trim().replace(/\(\s*\d{1,2}-[a-z]{3}-\d{4}\s*\)\s*$/i,"").trim();
      const code=label.match(/(?:^|[-\s])([a-z]{2})\s*(\d{1,3})$/i);
      return code?code[1].toUpperCase()+Number(code[2]):label.toLowerCase().replace(/\s+/g," ");
    };
    const groups=new Map();
    for(const row of rtos){
      const key=identity(row.rto);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(row);
    }
    const prepared=[...groups.values()].map(group=>evidenceFor(group[0],range,group.length>1));
    const eligible = item => sort === "share"
      ? item.share !== null && !item.small
      : item.complete;
    const ordered = prepared.filter(eligible).sort((a, b) =>
      (sort === "share" ? b.share - a.share : b.ev - a.ev)
      || (sort === "share" ? b.ev - a.ev : (b.share ?? -1) - (a.share ?? -1))
      || a.name.localeCompare(b.name));
    const unranked = prepared.filter(item => !eligible(item)).sort((a, b) =>
      Number(b.complete) - Number(a.complete) || (b.total ?? -1) - (a.total ?? -1)
      || a.name.localeCompare(b.name));
    return { ordered, unranked };
  }

  /**
   * Render into the state's existing RTO panel.
   * range is the applied response filters ({ from, to }); queryFor receives the RTO name.
   */
  function render(container, rtos, { range, queryFor, hrefFor } = {}) {
    const doc = container.ownerDocument;
    function el(tag, className, text) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }
    const rows = (Array.isArray(rtos) ? rtos : []).filter(row => row && typeof row.rto === "string" && row.rto.trim());
    if (!rows.length) {
      container.replaceChildren(el("p", "compare-empty", "No RTO-level data is saved for these filters."));
      return;
    }

    const heading = el("h3", "", "RTO hotspots");
    const controls = el("div", "map-hotspot-controls");
    const label = el("label", "map-hotspot-sort", "Rank by");
    const select = el("select");
    for (const [value, title] of [["registrations", "EV registrations"], ["share", "EV share"]]) {
      const option = el("option", "", title);
      option.value = value;
      select.append(option);
    }
    select.value = rememberedSort.get(container) ?? "registrations";
    label.append(select);
    const explanation = el("p", "map-rank-note",
      `Only RTOs with verified figures for the full date range are ranked. EV share rankings require at least ${smallSample} total registrations.`);
    controls.append(heading, label, explanation);

    const results = el("div", "map-rto-list");
    const announcement = el("p", "map-rank-note");
    announcement.setAttribute("role", "status");
    const cards = el("div", "map-rto-list");
    results.append(announcement, cards);
    container.replaceChildren(controls, results);

    function addCard(item, rank) {
      const card = el("article", "rto-card");
      const title = el("div");
      title.append(el("strong", "", rank === null ? item.name : `${rank}. ${item.name}`));
      if (item.small) {
        title.append(el("span", "map-hotspot-badge", `Small sample: fewer than ${smallSample} total registrations`));
      } else if (!item.complete) {
        let message = "EV evidence not verified for this query";
        if (item.duplicate) message="Conflicting duplicate office rows; figures unavailable";
        else if (item.hasAuditedStatus) {
          message = item.expected !== null && item.covered < item.expected
            ? `Saved rows in ${item.covered} of ${item.expected} months; full coverage required`
            : "EV evidence incomplete";
        }
        title.append(el("span", "map-hotspot-badge", message));
      }
      const stats = el("div", "rto-card-metrics");
      stats.append(
        el("span", "", item.share === null ? "EV share unavailable" : `${shares.format(item.share)} EV share`),
        el("span", "", item.complete ? `${numbers.format(item.ev)} EV registrations / ${numbers.format(item.total)} total` : "EV registrations unavailable"),
      );
      card.append(title, stats);
      const href=hrefFor?.(item.name);
      const query = queryFor?.(item.name);
      if(typeof href==="string"&&href.startsWith("/?from=map-dashboard&")){
        const link=el("a","secondary-action map-query-link","Open Dashboard filters");
        link.href=href;link.setAttribute("aria-label",`Open Dashboard filters for ${item.name}`);card.append(link);
      }else if (typeof query === "string" && query.trim()) {
        const link = el("a", "back-link", "Run query");
        link.href = `/?query=${encodeURIComponent(query)}`;
        link.setAttribute("aria-label", `Run dashboard query for ${item.name}`);
        card.append(link);
      }
      cards.append(card);
    }

    function update() {
      const sort = select.value;
      rememberedSort.set(container, sort);
      const { ordered, unranked } = buildRanking(rows, range, sort);
      announcement.textContent = ordered.length
        ? `${numbers.format(ordered.length)} ranked RTO${ordered.length === 1 ? "" : "s"}${unranked.length ? ` · ${numbers.format(unranked.length)} not ranked` : ""}`
        : "No RTOs meet the ranking criteria for these filters.";
      cards.replaceChildren();
      ordered.forEach((item, index) => addCard(item, index + 1));
      if (unranked.length && ordered.length) cards.append(el("h4", "", "Not ranked"));
      unranked.forEach(item => addCard(item, null));
    }

    select.addEventListener("change", update);
    update();
  }

  window.VahanMapHotspots = Object.freeze({ render });
})();
