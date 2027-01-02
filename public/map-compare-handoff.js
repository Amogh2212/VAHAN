/* Map → Compare drafts carry exact applied vehicle and registration fuel scopes. */
(() => {
  const states = new Set([
    "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam",
    "Bihar", "Chandigarh", "Chhattisgarh", "Dadra and Nagar Haveli", "Delhi", "Goa",
    "Gujarat", "Haryana", "Himachal Pradesh", "Jammu & Kashmir", "Jharkhand",
    "Karnataka", "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra",
    "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab",
    "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh",
    "Uttarakhand", "West Bengal",
  ]);
  const month = /^20\d{2}-(?:0[1-9]|1[0-2])$/;
  const dimensions = [
    ["vehicleCategories", "category", "selectedVehicleCategories"],
    ["vehicleClasses", "class", "selectedVehicleClasses"],
    ["norms", "norm", "selectedNorms"],
  ];
  const allowedParams = new Set(["from", "a", "b", "start", "end", ...dimensions.map(([, param]) => param)]);
  const singleton = (params, name) => params.getAll(name).length === 1 ? params.get(name) : null;
  const labels = values => {
    if (!Array.isArray(values) || values.length > 20 || values.some(value =>
      typeof value !== "string" || !value.trim() || value.length > 100 || /[\u0000-\u001f\u007f]/.test(value)
    )) return null;
    return [...new Set(values.map(value => value.trim()))].sort();
  };
  const dates = (from, to) => typeof from === "string" && typeof to === "string"
    && month.test(from) && month.test(to) && from <= to;
  const maxSearchLength = 3200;

  function normalMapScope(filters) {
    if (!filters || !["ev_share", "registrations"].includes(filters.metric) ||
      !dates(filters.from, filters.to) || filters.state || filters.rto || filters.rtoSearch ||
      filters.locationText || filters.unresolvedLocation || filters.ambiguousRtos?.length ||
      filters.cappedFutureDateRange || filters.dateError ||
      ["excludedFuelTypes", "selectedVehicleGroups", "excludedVehicleGroups", "excludedVehicleClasses", "excludedVehicleCategories", "excludedNorms"]
        .some(key => filters[key]?.length)) return null;
    const fuels=labels(filters.selectedFuelTypes??[]),checkbox=labels(filters.fuelFilters??[]);
    if(!fuels||!checkbox||JSON.stringify(fuels)!==JSON.stringify(checkbox))return null;
    const positive=fuels.length>0;
    // For a positive registration query both applied label lists must agree.
    // EV-share is intentionally still an all-fuel registration draft, not a
    // disguised numerator-only comparison. Never invent a scope from text.
    if(positive){
      if(filters.metric!=="registrations"||fuels.some(f=>f!==f.toUpperCase()||["ALL","EV","ICE","NON_EV"].includes(f)))return null;
      if(filters.fuelSegment&&!(filters.fuelSegment==="EV"&&fuels.every(f=>["ELECTRIC(BOV)","PURE EV"].includes(f))))return null;
      if(filters.fuelType&&(fuels.length!==1||filters.fuelType!==fuels[0]))return null;
    }else if(filters.fuelSegment||filters.fuelType)return null;
    const scope = { from: filters.from, to: filters.to, ...(positive?{selectedFuelTypes:fuels}:{}) };
    for (const [field, , selected] of dimensions) {
      const values = labels(filters[field] ?? []);
      if (!values) return null;
      // Do not silently discard an alternate shape that conflicts with the actual Map filter.
      const alternate = labels(filters[selected] ?? []);
      if (!alternate || (alternate.length && JSON.stringify(alternate) !== JSON.stringify(values))) return null;
      scope[selected] = values;
    }
    return scope;
  }

  function read(search) {
    if (typeof search !== "string" || search.length > maxSearchLength) return null;
    const params = new URLSearchParams(search);
    if (singleton(params, "from") !== "map" || [...params.keys()].some(key => !allowedParams.has(key))) return null;
    const a = singleton(params, "a"), b = singleton(params, "b");
    const from = singleton(params, "start"), to = singleton(params, "end");
    if (!states.has(a) || !states.has(b) || a === b || !dates(from, to)) return null;
    const scope = { from, to, rto: null };
    for (const [, param, selected] of dimensions) {
      const values = labels(params.getAll(param));
      if (!values) return null;
      scope[selected] = values;
    }
    return { left: { ...scope, state: a }, right: { ...scope, state: b } };
  }

  function hrefFor(pins, scope) {
    if (pins.length !== 2) return null;
    if(scope.selectedFuelTypes?.length)return window.VahanCompareShare?.build({...scope,state:pins[0],rto:null},{...scope,state:pins[1],rto:null},"location")??null;
    const params = new URLSearchParams({ from: "map", a: pins[0], b: pins[1], start: scope.from, end: scope.to });
    for (const [, param, selected] of dimensions) for (const value of scope[selected]) params.append(param, value);
    const search = params.toString();
    return read(search) ? `/compare.html?${search}` : null;
  }

  const context = new WeakMap();
  const node = (tag, content, className) => {
    const el = document.createElement(tag);
    if (content) el.textContent = content;
    if (className) el.className = className;
    return el;
  };

  function render(container, selectedState, filters) {
    if (!container) return;
    const scope = normalMapScope(filters);
    const key = scope ? JSON.stringify(scope) : null;
    const old = context.get(container);
    const pins = key && old?.key === key ? old.pins : [];
    context.set(container, { key, pins });
    container.replaceChildren();
    container.hidden = !scope || (!states.has(selectedState) && !pins.length);
    if (container.hidden) return;
    container.classList.add("map-compare-handoff");
    const caption = node("h3", "Compare states");
    const actions = node("div", null, "map-compare-actions");
    container.append(caption, actions);

    if (pins.length) {
      const list = node("ul", null, "map-compare-pins");
      list.setAttribute("aria-label", "States pinned for Compare");
      for (const [index, state] of pins.entries()) {
        const item = node("li", null, "map-compare-pin");
        const remove = node("button", `${index === 0 ? "A" : "B"} · ${state} ×`, "secondary-action");
        remove.type = "button";
        remove.setAttribute("aria-label", `Remove ${state} from Compare`);
        remove.addEventListener("click", () => {
          pins.splice(pins.indexOf(state), 1);
          render(container, selectedState, filters);
          container.querySelector("button, a")?.focus();
        });
        item.append(remove);
        list.append(item);
      }
      actions.before(list);
    }

    if (states.has(selectedState) && !pins.includes(selectedState) && pins.length < 2) {
      const pin = node("button", `Pin ${selectedState} for Compare`, "secondary-action");
      pin.type = "button";
      pin.addEventListener("click", () => {
        pins.push(selectedState);
        render(container, selectedState, filters);
        (container.querySelector("a") ?? container.querySelector("button"))?.focus();
      });
      actions.append(pin);
    }
    const href = hrefFor(pins, scope);
    if (href) {
      const link = node("a", "Open in Compare", "map-compare-open");
      link.href = href;
      link.setAttribute("aria-label", "Open in Compare");
      actions.append(link);
    }
    const note = href ? (scope.selectedFuelTypes?.length?"Both states use the same months, vehicle filters and exact fuel labels.":"Both states use the same months and vehicle filters.")
      : pins.length === 2 ? "This filter set is too large to open in Compare."
      : pins.length ? "Pick and pin one more state." : "Pin two states to compare them with the same filters.";
    actions.append(node("p", note, "map-rank-note"));
  }

  // A Dashboard draft uses the same audited all-fuel Map scope and exact
  // category/class/norm labels. It is staged for user review, never auto-run.
  const dashboardParams = new Set(["from","state","rto","start","end",...dimensions.map(([,param])=>param)]);
  function validRto(value) {
    return typeof value==="string"&&value.trim()===value&&Boolean(value)&&value.length<=160&&!/[\u0000-\u001f\u007f]/.test(value);
  }
  function readDashboard(search) {
    if(typeof search!=="string"||search.length>maxSearchLength)return null;
    const params=new URLSearchParams(search);
    if(singleton(params,"from")!=="map-dashboard"||[...params.keys()].some(k=>!dashboardParams.has(k)))return null;
    const state=singleton(params,"state"),from=singleton(params,"start"),to=singleton(params,"end");
    const rto=params.has("rto")?singleton(params,"rto"):null;
    if(!states.has(state)||!dates(from,to)||(params.has("rto")&&!validRto(rto)))return null;
    const scope={state,rto,from,to};
    for(const [,param,selected] of dimensions){
      const values=labels(params.getAll(param));if(!values)return null;scope[selected]=values;
    }
    return scope;
  }
  function dashboardHref(filters,state,rto=null) {
    if(!states.has(state)||(rto!==null&&!validRto(rto))||(filters?.state&&filters.state!==state))return null;
    const scope=normalMapScope(filters?.state===state?{...filters,state:null}:filters);
    if(!scope)return null;
    if(scope.selectedFuelTypes?.length)return window.VahanCompareShare?.buildDashboard({...scope,state,rto})??null;
    const params=new URLSearchParams({from:"map-dashboard",state,start:scope.from,end:scope.to});
    if(rto)params.set("rto",rto);
    for(const [,param,selected] of dimensions)for(const value of scope[selected])params.append(param,value);
    const search=params.toString();
    return readDashboard(search)?"/?"+search:null;
  }

  window.VahanMapCompareHandoff = { read, render, readDashboard, dashboardHref };
})();
