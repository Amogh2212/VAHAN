/* Shared navigation and staged scope editor. No query runs on editor changes. */
(() => {
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const header = document.querySelector('#systemHeader');
  const route = location.pathname === '/index.html' ? '/' : location.pathname;
  // Reviewed edition publication is a separate explicit release step.
  const SHOW_INSIGHTS_NAV = true;
  const link = (href, label) => `<a href="${href}"${(route === href.split("?")[0] || href === '/insights.html' && /^\/insights-20\d{2}-(0[1-9]|1[0-2])\.html$/.test(route)) ? ' aria-current="page"' : ''}>${label}</a>`;
  if (header) {
    // Daily Trends and Local Insights remain implemented at their direct routes for a future RTO-product phase.
    // They are intentionally not exposed in the current navigation; do not classify them as dead code.
    header.innerHTML = `<a class="system-brand" href="/" aria-label="Vahan Analyst overview"><span class="system-mark" aria-hidden="true"><svg viewBox="0 0 32 32" width="22" height="22" fill="none" aria-hidden="true"><path d="M6 6L11.5 6L15.5 19.5L13.5 25L9.5 25Z" fill="#182139"/><path d="M15 25L17.5 18.5L21.5 18.5L19 25Z" fill="#4f46b8"/><path d="M18.8 16.5L21.8 7.5L25.2 7.5L22.2 16.5Z" fill="#6f65ec"/><path d="M23 4.5L25.6 4.5C26.5 4.5 27 5.1 26.8 6L26.2 7.2L23.2 7.2Z" fill="#f27d52"/><path d="M16.5 16L18 11.5L19.5 16L18 15Z" fill="#f6bea5"/></svg></span>Vahan Analyst</a><button type="button" class="nav-toggle" aria-expanded="false" aria-controls="systemNav">Menu</button><nav id="systemNav" class="system-nav" aria-label="Main navigation">${link('/','Overview')}${link('/compare.html?from=nav','Compare')}${link('/map.html','Map')}${link('/rto-reports.html','RTO reports')}${SHOW_INSIGHTS_NAV || route === '/insights.html' ? link('/insights.html','Insights') : ''}<details class="system-account"><summary>Account ▾</summary><div class="system-menu">${link('/account.html','Account')}<a href="https://t.me/Vahan_bot" target="_blank" rel="noopener noreferrer">Telegram bot ↗</a>${link('/#queryInput','Ask Vahan')}</div></details></nav>`;
    const toggle = header.querySelector('.nav-toggle');
    toggle.addEventListener('click', () => toggle.setAttribute('aria-expanded', String(header.querySelector('nav').classList.toggle('is-open'))));
    header.querySelectorAll('details').forEach((menu) => menu.addEventListener('toggle', () => {
      if (menu.open) header.querySelectorAll('details').forEach((other) => { if (other !== menu) other.open = false; });
    }));
    document.addEventListener('click', (event) => { if (!header.contains(event.target)) header.querySelectorAll('details').forEach((m) => { m.open = false; }); });
    header.addEventListener('keydown', (event) => { if (event.key === 'Escape') { const menu = event.target.closest('details'); if (menu) { menu.open = false; menu.querySelector('summary').focus(); } else { toggle.setAttribute('aria-expanded','false'); header.querySelector('nav').classList.remove('is-open'); toggle.focus(); } } });
  }
  const fields = [
    ['selectedVehicleGroups','Vehicle group','vehicleGroups'],['selectedVehicleClasses','Vehicle classes','vehicleClasses'],['selectedVehicleCategories','Vehicle categories','vehicleCategories'],
    ['selectedFuelTypes','Fuel labels','fuelTypes'],['selectedNorms','Emission norms','norms'],
    ['excludedFuelTypes','Exclude fuel labels','fuelTypes'],['excludedVehicleClasses','Exclude vehicle classes','vehicleClasses'],['excludedVehicleCategories','Exclude categories','vehicleCategories'],['excludedNorms','Exclude norms','norms'],
  ];
  function editableScope(filters = {}) {
    const scope = Object.fromEntries(['state','rto','from','to','fuelSegment'].map((key) => [key, filters[key] ?? null]));
    for (const [key] of fields) scope[key] = [...(filters[key] ?? [])];
    if (!scope.selectedFuelTypes.length) scope.selectedFuelTypes = [...(filters.fuelFilters?.length ? filters.fuelFilters : filters.fuelType ? [filters.fuelType] : filters.fuelSegment === 'EV' ? ['ELECTRIC(BOV)','PURE EV'] : [])];
    if (scope.selectedFuelTypes.length) scope.fuelSegment = null;
    if (scope.selectedVehicleGroups.length) scope.selectedVehicleCategories = [];
    else if (!scope.selectedVehicleCategories.length) scope.selectedVehicleCategories = [...(filters.vehicleCategories ?? [])];
    if (!scope.selectedVehicleClasses.length) scope.selectedVehicleClasses = [...(filters.vehicleClasses ?? [])];
    if (!scope.selectedNorms.length) scope.selectedNorms = [...(filters.norms ?? [])];
    return scope;
  }
  function describeScope(filters = {}) {
    const scope = editableScope(filters);
    return [scope.fuelSegment === 'NON_EV' ? 'Non-EV fuels' : '', scope.state || 'All India', scope.rto && scope.rto !== 'ALL RTO' ? scope.rto : 'All RTOs', scope.from && scope.to ? `${scope.from} – ${scope.to}` : 'Choose months', ...fields.flatMap(([key,label]) => scope[key].length ? [`${label}: ${scope[key].join(', ')}`] : [])].filter(Boolean).join(' · ');
  }
  let metadataPromise;
  const json = async (url) => { const response = await fetch(url, {cache:'no-store'}); const body = await response.json(); if (!response.ok) throw new Error(body.error || 'Could not load filter options. Close and reopen Filters to retry.'); return body; };
  const metadata = () => metadataPromise ??= json('/api/metadata/query-filters').catch((error) => { metadataPromise = null; throw error; });
  async function openFilters({filters = {}, onApply, title = 'Edit registration scope', section} = {}) {
    if (document.querySelector('.filter-sheet')) return;
    const opener = document.activeElement;
    const dialog = document.createElement('dialog'); dialog.className = 'filter-sheet'; dialog.setAttribute('aria-labelledby','filterTitle');
    dialog.innerHTML = `<form><header class="filter-header"><div><h2 id="filterTitle">${esc(title)}</h2><span class="panel-kicker">Changes apply together</span></div><button type="button" data-close aria-label="Close filters">✕</button></header><div class="filter-body"><p role="status">Loading filter options…</p></div><footer class="filter-footer"><p class="filter-draft-problem" role="status" hidden></p><button type="button" data-clear>Clear selections</button><div><button type="button" data-close>Cancel</button> <button type="submit" disabled>Apply filters</button></div></footer></form>`;
    document.body.append(dialog); dialog.showModal();
    dialog.addEventListener('close', () => { dialog.remove(); if (opener?.isConnected) opener.focus(); });
    dialog.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dialog.close()));
    let options, rtoRequest = 0;
    try { options = await metadata(); } catch (error) { dialog.querySelector('.filter-body').textContent = error.message; return; }
    if (!dialog.open) return;
    const scope = editableScope(filters);
    const month = new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}).slice(0,7);
    scope.from ||= `${month.slice(0,4)}-01`; scope.to ||= month;
    const select = (name, label, values, all) => `<label>${label}<select name="${name}"><option value="">${all}</option>${[...new Set([...values,...(scope[name]?[scope[name]]:[])])].map((v) => `<option value="${esc(v)}"${scope[name] === v ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`;
    const multi = ([name,label,key]) => `<div class="filter-multi" data-filter-group="${name}"><div class="filter-multi-heading"><p class="filter-help" id="label-${name}">${label}</p><span class="filter-selected-count" data-count aria-live="polite"></span></div><input class="filter-search" type="search" aria-label="Search ${label.toLowerCase()}" data-search="${name}" placeholder="Find ${label.toLowerCase()}"><div class="filter-selection-actions" hidden><button type="button" data-selected-only aria-pressed="false" aria-label="Show selected ${label.toLowerCase()} only">Selected only</button><button type="button" data-clear-group aria-label="Clear ${label.toLowerCase()}">Clear group</button></div><div class="filter-options" role="group" aria-labelledby="label-${name}">${[...new Set([...options[key], ...scope[name]])].map((v) => `<label><input type="checkbox" name="${name}" value="${esc(v)}"${scope[name].includes(v)?' checked':''}>${esc(v)}</label>`).join('')}</div><p class="filter-no-match" data-no-match role="status" hidden>No matching options. Change the search or show all options.</p></div>`;
    dialog.querySelector('.filter-body').innerHTML = `<p class="filter-help">Leave selections empty for all values. Choose a broad vehicle group or exact classes and categories. Exclusions support one vehicle/category/norm dimension at a time.</p><p class="filter-error" role="alert" hidden></p><fieldset id="filter-geography"><legend>Geography & time</legend><div class="filter-fields">${select('state','State',options.states,'All India')}${select('rto','RTO',scope.rto ? [scope.rto] : [],'All RTOs')}<label>From month<input type="month" name="from" required max="${month}" value="${esc(scope.from)}"></label><label>To month<input type="month" name="to" required max="${month}" value="${esc(scope.to)}"></label></div><p class="filter-help" id="rtoNotice" role="status"></p><button type="button" class="filter-retry" id="retryFilterRtos" hidden>Retry RTO options</button></fieldset><fieldset id="filter-vehicle"><legend>Vehicle context</legend><div class="filter-fields">${fields.slice(0,3).map(multi).join('')}</div></fieldset><fieldset id="filter-fuel"><legend>Fuel & norms</legend><div class="filter-fields"><label>Fuel family<select name="fuelSegment"><option value="">All fuels / selected labels</option><option value="EV"${scope.fuelSegment === 'EV' ? ' selected' : ''}>Battery electric (BOV + Pure EV)</option><option value="NON_EV"${scope.fuelSegment === 'NON_EV' ? ' selected' : ''}>Non-EV fuels</option></select></label>${fields.slice(3,5).map(multi).join('')}</div></fieldset><fieldset><legend>Exclusions</legend><div class="filter-fields">${fields.slice(5).map(multi).join('')}</div></fieldset>`;
    const form = dialog.querySelector('form'), apply = form.querySelector('[type=submit]'), errorBox = form.querySelector('.filter-error');
    const problemBox = form.querySelector('.filter-draft-problem');
    const retryRtos = form.querySelector('#retryFilterRtos');
    let loadingRtos = true, rtoFailed = false, submitting = false;
    const showError = (message) => { errorBox.textContent = message; errorBox.hidden = !message; if (message) errorBox.scrollIntoView({block:'nearest'}); };
    const readDraft = () => {
      const data = new FormData(form), draft = Object.fromEntries(['state','rto','from','to','fuelSegment'].map((k) => [k, data.get(k) || null]));
      for (const [key] of fields) draft[key] = data.getAll(key);
      return draft;
    };
    const draftProblem = (draft) => {
      const validMonth = v => typeof v === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(v);
      if (!validMonth(draft.from) || !validMonth(draft.to)) return 'Choose both a start and end month.';
      if (draft.from > draft.to) return 'The start month must be before or equal to the end month.';
      if (draft.to > month) return 'Choose dates no later than the current month.';
      if (draft.selectedVehicleGroups.length && (draft.selectedVehicleClasses.length || draft.selectedVehicleCategories.length)) return 'Choose a broad vehicle group or exact classes/categories, not both.';
      if (['excludedVehicleClasses','excludedVehicleCategories','excludedNorms'].filter(k=>draft[k].length).length>1) return 'Exclude vehicle classes, categories or norms in one dimension only.';
      const normalize = v => String(v).trim().toUpperCase();
      for (const [key,label] of fields.filter(([k]) => k.startsWith('excluded'))) {
        const selected = new Set((draft[key.replace('excluded','selected')]??[]).map(normalize));
        if (draft[key].some(v=>selected.has(normalize(v)))) return 'The same value cannot be included and excluded: '+label.toLowerCase()+'.';
      }
      const battery = new Set(['ELECTRIC(BOV)','PURE EV']);
      const fuels = draft.selectedFuelTypes.map(normalize);
      const hasBattery=fuels.some(v=>battery.has(v)), hasOther=fuels.some(v=>!battery.has(v));
      if (hasBattery && hasOther) return 'Choose battery-electric or other fuel labels in a single query, not both.';
      if (draft.fuelSegment==='EV' && hasOther || draft.fuelSegment==='NON_EV' && hasBattery) return 'The selected fuel labels must match the chosen fuel family.';
      if (draft.fuelSegment==='EV' && !fuels.length && draft.excludedFuelTypes.some(v=>battery.has(normalize(v)))) return 'Battery electric includes BOV and Pure EV. Select exact fuel labels instead of excluding one from the family.';
      return '';
    };
    const groupUi = [...form.querySelectorAll('[data-filter-group]')].map(group => {
      const search=group.querySelector('[data-search]'), only=group.querySelector('[data-selected-only]'), clear=group.querySelector('[data-clear-group]');
      const inputs=[...group.querySelectorAll('input[type=checkbox]')], count=group.querySelector('[data-count]');
      const actions=group.querySelector('.filter-selection-actions'), noMatch=group.querySelector('[data-no-match]');
      const update=()=>{
        const n=inputs.filter(input=>input.checked).length;
        const label=n?`${n} selected`:'No selection';
        if(count.textContent!==label)count.textContent=label;
        if(!n)only.setAttribute('aria-pressed','false');
        actions.hidden=!n;
        const selectedOnly=only.getAttribute('aria-pressed')==='true', needle=search.value.trim().toLowerCase();
        let visible=0;
        for(const input of inputs){
          const show=(!selectedOnly||input.checked)&&input.parentElement.textContent.toLowerCase().includes(needle);
          input.parentElement.hidden=!show;
          if(show)visible++;
        }
        noMatch.hidden=visible>0;
        group.querySelector('.filter-options').hidden=visible===0;
      };
      search.addEventListener('input',update);
      only.addEventListener('click',()=>{
        only.setAttribute('aria-pressed',String(only.getAttribute('aria-pressed')!=='true'));search.value='';update();
      });
      clear.addEventListener('click',()=>{
        inputs.forEach(input=>{input.checked=false;});
        search.value='';update();search.focus();showError('');syncDraft();
      });
      return {update,reset(){search.value='';only.setAttribute('aria-pressed','false');update();}};
    });
    const syncDraft=()=>{
      const message=loadingRtos?'Loading RTO options…':rtoFailed?'Retry the RTO list before applying.':draftProblem(readDraft());
      if(problemBox.textContent!==(message||''))problemBox.textContent=message||'';
      problemBox.hidden=!message;
      apply.disabled=Boolean(message)||submitting;
    };
    const loadRtos = async (clear = false) => {
      const id = ++rtoRequest, rto = form.elements.rto, current = clear ? '' : rto.value;
      loadingRtos=true;rtoFailed=false;retryRtos.hidden=true;rto.disabled = true;
      if (clear) {
        rto.value='';
        form.querySelector('#rtoNotice').textContent = 'RTO selection cleared for the new state.';
      }
      syncDraft();
      try {
        const result = await json(`/api/metadata/rtos?state=${encodeURIComponent(form.elements.state.value)}`);
        if (id !== rtoRequest || !dialog.open) return;
        if (!Array.isArray(result.rtos) || result.rtos.some(v=>typeof v!=='string')) throw Error('Could not verify RTO options.');
        rto.innerHTML = '<option value="">All RTOs</option>' + result.rtos.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
        if (result.rtos.includes(current)) rto.value = current;
        else if (current && current !== 'ALL RTO') {
          const matching=result.rtos.filter(v=>v.trim().toLowerCase()===current.trim().toLowerCase());
          if(matching.length===1)rto.value=matching[0];
          else {const old = new Option(current,current,true,true); rto.add(old);}
        }
        form.querySelector('#rtoNotice').textContent=current&&!result.rtos.includes(rto.value)&&rto.value?'Previously selected RTO is not listed in current options; it will be checked on Apply.':clear?'Choose an RTO in the selected state or leave all RTOs.':'';
        rto.disabled = false;loadingRtos=false;syncDraft();return true;
      } catch (error) {
        if (id === rtoRequest && dialog.open) {
          loadingRtos=false;rtoFailed=true;retryRtos.hidden=false;
          form.querySelector('#rtoNotice').textContent='RTO options unavailable. Retry to continue.';
          syncDraft();
        }
      }
    };
    retryRtos.addEventListener('click',async()=>{if(await loadRtos()&&dialog.open)form.elements.rto.focus();});
    form.elements.state.addEventListener('change', () => { showError(''); loadRtos(true); });
    form.addEventListener('change', event=>{
      if(event.target.matches('[data-search]'))return;
      if(event.target.type==='checkbox'){
        const focused=document.activeElement===event.target;
        groupUi.forEach(group=>group.update());
        if(focused&&event.target.parentElement.hidden)event.target.closest('[data-filter-group]').querySelector('[data-selected-only]').focus();
      }
      showError('');syncDraft();
    });
    for(const name of ['from','to'])form.elements[name].addEventListener('input',()=>{showError('');syncDraft();});
    form.querySelector('[data-clear]').addEventListener('click', () => {
      form.querySelectorAll('[type=checkbox]').forEach((c) => { c.checked = false; });
      groupUi.forEach(group=>group.reset());
      form.elements.state.value = ''; form.elements.fuelSegment.value = ''; showError(''); loadRtos(true);
    });
    groupUi.forEach(group=>group.update());
    form.addEventListener('submit', async (event) => {
      event.preventDefault();if(apply.disabled||submitting||loadingRtos||rtoFailed)return;
      const draft=readDraft(), problem=draftProblem(draft);
      if(problem){showError(problem);syncDraft();return;}
      submitting=true;apply.disabled=true;apply.textContent='Applying…';showError('');
      form.querySelectorAll('fieldset').forEach(field=>field.disabled=true);
      form.querySelector('[data-clear]').disabled=true;
      try { await onApply(draft); if (dialog.open) dialog.close(); }
      catch (error) { if (dialog.open) showError(error.message); }
      finally {
        submitting=false;form.querySelectorAll('fieldset').forEach(field=>field.disabled=false);
        form.querySelector('[data-clear]').disabled=false;
        apply.textContent='Apply filters';if(dialog.open)syncDraft();
      }
    });
    await loadRtos();
    if (section && dialog.open) dialog.querySelector(`#filter-${section}`)?.scrollIntoView({block:'start'});
  }
  function parseDraftNavigation(search) {
    const params = new URLSearchParams(search);
    const draftRequested = params.has("draft");
    const draft = params.get("draft");
    return {
      draftRequested,
      draft: typeof draft === "string" && draft.length <= 1000 ? draft.trim() : "",
      query: draftRequested ? null : params.get("query"),
    };
  }

  function buildEditionDraftLinks(month) {
    if (typeof month !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return [];
    const dateLabel = new Intl.DateTimeFormat("en-GB", {month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(month+"-01T00:00:00Z"));
    return [["All registrations","Vehicle registrations"],["Electric registrations","EV registrations"]].map(([label,subject])=>({
      label: label+" →",
      href: "/?"+new URLSearchParams({draft:subject+" across India in "+dateLabel}),
    }));
  }

  // Source timestamps are UTC/offset observations, not the visitor's clock.
  // Reject ambiguous local timestamps and calendar rollovers rather than implying freshness.
  function observationMillis(value) {
    if (typeof value !== "string") return null;
    const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
    if(!match)return null;
    const [,y,m,d,h,min,sec]=match.map(Number);
    if(y<2000||m<1||m>12||d<1||d>new Date(Date.UTC(y,m,0)).getUTCDate()||h>23||min>59||sec>59)return null;
    const stamp=Date.parse(value);return Number.isFinite(stamp)?stamp:null;
  }
  const observationFormatter=new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit",second:"2-digit",timeZone:"Asia/Kolkata"});
  function formatObservation(value) {
    const stamp=observationMillis(value);return stamp===null?null:observationFormatter.format(stamp)+" IST";
  }
  function formatObservationWindow(from,to) {
    const a=observationMillis(from),b=observationMillis(to);
    if(a===null||b===null||a>b)return null;
    return a===b?formatObservation(from):formatObservation(from)+" to "+formatObservation(to);
  }
  window.VahanUI = { openFilters, editableScope, describeScope, escapeHtml:esc, parseDraftNavigation, buildEditionDraftLinks, observationMillis, formatObservation, formatObservationWindow };
})();
