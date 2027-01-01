/* Shared-scale charts. Missing observations are deliberately never zero-filled. */
window.ComparisonChart = (() => {
  const number = new Intl.NumberFormat('en-IN');
  const compactNumber = new Intl.NumberFormat('en-GB',{notation:'compact',maximumFractionDigits:1});
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const escape = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  let saved = null;
  let mode = 'bar';
  let selectedKey = null;
  const available = data => !['missing','fetch_failed'].includes(data.dataStatus) && !(data.dataStatus === 'refreshing' && !data.rows?.length);
  function observations(data) {
    return available(data) ? (data.trend ?? []).filter(item => /^\d{4}-(0[1-9]|1[0-2])$/.test(item.month) && Number.isFinite(item.count) && item.count >= 0) : [];
  }
  const validMonth = (key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key ?? '');
  const monthIndex = (key) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5)) - 1;
  function model(left, right) {
    const trends = [observations(left), observations(right)];
    const extents = [left, right].map(({filters}, i) => {
      const dates = [...trends[i].map(item => item.month), ...[filters?.from, filters?.to].filter(validMonth)].sort();
      return dates.length ? [dates[0], dates.at(-1)] : null;
    });
    const singleYears = extents.map(extent => {
      const [from, to] = extent ?? [];
      return from?.slice(0, 4) === to?.slice(0, 4) ? from?.slice(0, 4) : null;
    });
    const comparableMonths = extents.every(Boolean)
      && extents[0][0].slice(5) <= extents[1][1].slice(5) && extents[1][0].slice(5) <= extents[0][1].slice(5);
    // Pair like calendar months across years, not consecutive periods such as December and January.
    const aligned = singleYears.every(Boolean) && singleYears[0] !== singleYears[1] && comparableMonths;
    const years = singleYears.map(year => year ? [year] : []);
    const maps = trends.map(items => new Map(items.map(item => [aligned ? item.month.slice(5) : item.month, item.count])));
    const bounds = extents.filter(Boolean).flat().sort();
    let keys = [], observationsOnly = false;
    if (aligned) {
      const selected = bounds.map(key => Number(key.slice(5)));
      const start = Math.min(...selected), end = Math.max(...selected);
      keys = Array.from({ length:end-start+1 }, (_, i) => String(start+i).padStart(2,'0'));
    } else if (bounds.length) {
      const start = monthIndex(bounds[0]), end = monthIndex(bounds.at(-1));
      observationsOnly = end - start >= 600;
      // Limit the plotted grid for exceptionally long ranges without cutting off newer observations.
      keys = observationsOnly ? [...new Set(maps.flatMap(map => [...map.keys()]))].sort()
        : Array.from({ length:end-start+1 }, (_, i) => `${Math.floor((start+i)/12)}-${String((start+i)%12+1).padStart(2,'0')}`);
    }
    return {aligned,years,maps,keys,observationsOnly};
  }
  function clear() { saved = null; selectedKey = null; }
  function scopeLabel(data, fallback) {
    const filters = data.filters ?? {};
    const office = filters.rto && !/^all\b/i.test(filters.rto) ? filters.rto : "";
    const geography = office || filters.state || "";
    const vehicle = filters.selectedVehicleClasses?.length ? filters.selectedVehicleClasses
      : filters.selectedVehicleCategories ?? [];
    const fuel = filters.selectedFuelTypes ?? [];
    return [geography, ...vehicle, ...fuel].filter(Boolean).join(" · ") || fallback;
  }

  function plotWidth(targetWidth, count) {
    return targetWidth <= 620
      ? Math.max(280, targetWidth, count * 22 + 56)
      : Math.max(640, targetWidth, count * 54 + 90);
  }
  function biggestPairedDifference(sides, rows) {
    if (rows.length < 2 || sides.some(data => !['complete','live'].includes(data.dataStatus)
        || (data.liveRefresh && data.liveRefresh.status !== 'complete'))) return null;
    // Only rank a difference when every plotted month is present on both sides
    // and those observations reconcile to the two displayed totals.
    if (!rows.every(({a,b}) => [a,b].every(value => Number.isSafeInteger(value) && value >= 0))) return null;
    if (rows.reduce((sum,row)=>sum+row.a,0) !== sides[0].summary?.total
        || rows.reduce((sum,row)=>sum+row.b,0) !== sides[1].summary?.total) return null;
    return rows.reduce((best,row) => {
      const difference = Math.abs(row.b-row.a);
      return difference && (!best || difference > Math.abs(best.b-best.a)) ? row : best;
    },null);
  }

  function render(left, right, leftQuery, rightQuery) {
    const dataChanged = saved?.[0] !== left || saved?.[1] !== right;
    saved = [left,right,leftQuery,rightQuery];
    const target = document.querySelector('#doubleBarChart');
    const focusedKey = target.contains(document.activeElement) ? document.activeElement.dataset.monthKey : null;
    const tableOpen = Boolean(target.querySelector('.comparison-data')?.open);
    const tableHadFocus = document.activeElement === target.querySelector('.comparison-data > summary');
    const tableScrollHadFocus = document.activeElement === target.querySelector('.comparison-table-scroll');
    const plotScroll = target.querySelector('.comparison-plot-scroll')?.scrollLeft ?? 0;
    const tableScroll = target.querySelector('.comparison-table-scroll')?.scrollLeft ?? 0;
    const {aligned,years,maps,keys,observationsOnly} = model(left,right);
    if (!keys.includes(selectedKey)) selectedKey = null;
    if (!keys.length || maps.every(map => map.size === 0)) { target.innerHTML = '<p class="compare-empty">No monthly comparison data is available for these queries.</p>'; return; }
    const labels = [scopeLabel(left,leftQuery || 'Baseline'),scopeLabel(right,rightQuery || 'Comparison')];
    const sameScopeLabel = labels[0] === labels[1];
    const legendItems = labels.map((label, i) => `<span>${mode==='difference'?'':`<i aria-hidden="true" class="legend-swatch ${i ? 'right' : 'left'}"></i>`}<strong>${i ? 'B' : 'A'}${aligned ? ` · ${years[i][0]}` : ''}</strong>${sameScopeLabel ? '' : ` ${escape(label)}`}</span>`).join('');
    const differenceMode = mode === 'difference';
    // Never turn stale, provisional or incomplete comparison evidence into a
    // formal monthly difference. Both returned totals must reconcile.
    const differenceReady = [left,right].every(data => {
      const coverage = window.VahanAnswerCoverage?.model(data);
      return ['complete','live'].includes(data.dataStatus) && (!data.liveRefresh || data.liveRefresh.status === 'complete')
        && coverage && coverage.returned === coverage.requested && !coverage.counts.provisional
        && !coverage.counts.conflict && !coverage.displayMalformed && !coverage.proofMalformed && !coverage.totalConflict
        && Number.isSafeInteger(data.summary?.total) && data.summary.total >= 0;
    });
    const narrow = target.clientWidth <= 620;
    const width = plotWidth(target.clientWidth, keys.length), height = 260;
    const x0 = narrow ? (differenceMode ? 52 : 42) : 70, endPadding = narrow ? 12 : 20, y0 = 26, bottom = 218;
    const step = (width-x0-endPadding)/keys.length;
    const x = i => x0+step*(i+.5);
    const monthLabel = key => aligned ? months[Number(key)-1] : `${months[Number(key.slice(5))-1]} ${key.slice(0,4)}`;
    const valueText = (value, data, month) => {
      if (value !== undefined) return number.format(value);
      const {from, to} = data.filters ?? {};
      return validMonth(from) && validMonth(to) && from <= to && (month < from || month > to)
        ? 'Outside period' : 'Unavailable';
    };
    const rows = keys.map(key => {
      const a = maps[0].get(key), b = maps[1].get(key);
      const [aMonth, bMonth] = aligned ? [`${years[0][0]}-${key}`, `${years[1][0]}-${key}`] : [key, key];
      const dates = aligned ? `A: ${aMonth}; B: ${bMonth}` : key;
      const delta = a === undefined || b === undefined ? null : b-a;
      const gap = delta === null ? 'Unavailable' : differenceMode && !differenceReady ? 'Withheld' : `${delta>0?'+':''}${number.format(delta)}`;
      const aLabel = valueText(a, left, aMonth), bLabel = valueText(b, right, bMonth);
      return {key,a,b,aMonth,bMonth,aLabel,bLabel,gap,delta:differenceReady?delta:null,label:monthLabel(key),detail:`${dates} · A: ${aLabel} · B: ${bLabel} · Difference (B − A): ${gap}`};
    });
    const deltas = rows.filter(row => row.delta !== null);
    const max = differenceMode ? Math.max(2,...deltas.map(row=>Math.abs(row.delta))) : Math.max(1,...maps.flatMap(map => [...map.values()]));
    const divisions = differenceMode ? 2 : 4;
    const magnitude = 10 ** Math.floor(Math.log10(max/divisions));
    const ceiling = Math.ceil(max/divisions/magnitude)*magnitude*divisions;
    const y = differenceMode ? value => (y0+bottom)/2-value/ceiling*(bottom-y0)/2 : value => bottom-value/ceiling*(bottom-y0);
    const biggest = observationsOnly || (differenceMode && !differenceReady) ? null : biggestPairedDifference([left,right], rows);
    const prompt = biggest
      ? `Largest monthly difference: ${biggest.label} · B ${number.format(Math.abs(biggest.b-biggest.a))} ${biggest.b > biggest.a ? "higher" : "lower"} than A.`
      : "Select a month to see exact counts.";
    let svg = Array.from({length:5},(_,i) => {
      const value=differenceMode ? ceiling*(i-2)/2 : ceiling*i/4, pos=y(value);
      return `<line class="comparison-grid${differenceMode && value===0?' comparison-zero':''}" x1="${x0}" x2="${width-endPadding}" y1="${pos}" y2="${pos}"/><text class="comparison-axis" x="${x0-10}" y="${pos+4}" text-anchor="end">${narrow ? compactNumber.format(value) : number.format(value)}</text>`;
    }).join('');
    if (mode === 'line' && !observationsOnly) maps.forEach((map,side) => {
      let segment=[];
      const flush=()=> { if(segment.length>1) svg+=`<polyline class="comparison-series ${side ? 'right':'left'}" points="${segment.join(' ')}"/>`; segment=[]; };
      keys.forEach((key,i) => { const value=map.get(key); if(value === undefined) flush(); else segment.push(`${x(i)},${y(value)}`); }); flush();
    });
    rows.forEach((row,i) => {
      svg += `<g tabindex="${row.key === (selectedKey ?? keys[0]) ? 0 : -1}" role="button" class="comparison-month" aria-pressed="${row.key === selectedKey}" aria-label="${escape(row.detail)}" data-month-key="${escape(row.key)}"><rect class="comparison-hit" x="${x0+step*i}" y="${y0}" width="${step}" height="${bottom-y0+40}"/>`;
      if (differenceMode) {
        if (row.delta !== null) {
          const size = Math.min(30,step*.6), pos = y(row.delta), zero = y(0);
          const color = row.delta>0?'positive':row.delta<0?'negative':'zero';
          svg+=`<rect class="comparison-delta-mark ${color}" x="${x(i)-size/2}" y="${Math.min(pos,zero)}" width="${size}" height="${Math.max(row.delta===0?2:0,Math.abs(pos-zero))}" rx="2"/>`;
        }
      } else [row.a,row.b].forEach((value,side) => {
        if(value === undefined) return;
        const color=side?'right':'left';
        if(mode === 'bar') { const barWidth=Math.min(17,step*.28); svg+=`<rect class="comparison-mark ${color}" x="${x(i)+(side?2:-barWidth-2)}" y="${y(value)}" width="${barWidth}" height="${Math.max(value===0?1:0,bottom-y(value))}" rx="2"/>`; }
        else if (side) svg+=`<rect class="comparison-mark right comparison-diamond" x="${x(i)-3}" y="${y(value)-3}" width="6" height="6" transform="rotate(45 ${x(i)} ${y(value)})"/>`;
        else svg+=`<circle class="comparison-mark ${color}" cx="${x(i)}" cy="${y(value)}" r="4"/>`;
      });
      if (!differenceMode && row === biggest) {
        svg += `<circle class="comparison-peak-mark" cx="${x(i)}" cy="${Math.max(19, Math.min(y(row.a),y(row.b))-8)}" r="3" aria-hidden="true"/>`;
      }
      if (!narrow || rows.length <= 4 || (aligned && step >= 26) || i % 2 === 0) {
        const shortLabel = narrow && !aligned && rows.length > 4
          ? row.label.replace(/ (\d{2})(\d{2})$/, " ’$2") : row.label;
        svg+=`<text class="comparison-axis" x="${x(i)}" y="${bottom+25}" text-anchor="middle">${escape(shortLabel)}</text>`;
      }
      svg+="</g>";
    });
    const incomplete = [left,right].some(data => !available(data) || ['partial','refreshing','stale'].includes(data.dataStatus));
    const axisNote = aligned ? 'Calendar months aligned across years.' : '';
    const coverageNote = incomplete || rows.some(row => row.a === undefined || row.b === undefined) ? 'Blank months aren’t zeros.' : '';
    const differenceNote = differenceMode ? !differenceReady
      ? 'Differences withheld: both sides need complete, reconciled closed-month data.'
      : deltas.length ? 'B minus A in registrations. Green is higher, red is lower; no bar means no matched observation.'
        : 'No matched calendar months. Use comparable date ranges to plot a difference.' : '';
    const chartNote = [sameScopeLabel ? `${labels[0]}.` : '', axisNote, coverageNote, differenceNote, observationsOnly ? 'Long range: showing observed months only.' : '', 'Select a month to open its breakdown.'].filter(Boolean).join(' ');
    target.innerHTML = `<div class="comparison-legend${sameScopeLabel ? ' is-shared' : ''}" data-chart-mode="${mode}">${legendItems}</div>${chartNote ? `<p class="comparison-note">${escape(chartNote)}</p>` : ""}<div class="comparison-plot-scroll"><svg class="comparison-plot" viewBox="0 0 ${width} ${height}" style="min-width:${width}px" role="group" aria-label="${differenceMode?'Diverging difference':mode === 'bar'?'Grouped bar':'Two-line'} chart of monthly registrations"><defs><pattern id="compareBPattern" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" class="compare-b-base"/><path d="M-1 1L1 -1M0 5L5 0M4 6L6 4" class="compare-b-stripe"/></pattern></defs><text class="comparison-axis" x="${x0}" y="14">${differenceMode?'Difference (B − A)':'Registrations'}</text>${svg}</svg></div><p class="comparison-detail" aria-live="polite">Select a month to see exact counts.</p><details class="comparison-data"><summary>Monthly values</summary><div class="comparison-table-scroll" tabindex="0" role="region" aria-label="Scroll monthly values"><table><caption>Monthly comparison${aligned?` · A ${years[0][0]}, B ${years[1][0]}`:''}</caption><thead><tr><th scope="col">Month</th><th scope="col">A</th><th scope="col">B</th><th scope="col">Difference (B − A)</th></tr></thead><tbody>${rows.map(row=>`<tr><th scope="row">${escape(row.label)}</th><td>${row.aLabel}</td><td>${row.bLabel}</td><td>${row.gap}</td></tr>`).join('')}</tbody></table></div></details>`;
    const table = target.querySelector('.comparison-data');
    table.open = tableOpen;
    target.querySelector('.comparison-plot-scroll').scrollLeft = plotScroll;
    if (tableOpen) {
      const scroller = target.querySelector('.comparison-table-scroll');
      scroller.scrollLeft = tableScroll;
      if (tableScrollHadFocus) scroller.focus({ preventScroll: true });
    }
    if (tableHadFocus) table.querySelector('summary').focus({ preventScroll: true });
    const detail=target.querySelector('.comparison-detail');
    const monthControls = [...target.querySelectorAll('.comparison-month')];
    const byKey = new Map(rows.map(row => [row.key, row]));
    const selected = monthControls.find(item => item.dataset.monthKey === selectedKey);
    const show = (item) => {
      const row = byKey.get(item?.dataset.monthKey);
      const key = row?.key ?? "";
      if (detail.dataset.key === key) return;
      detail.dataset.key = key;
      for (const control of monthControls) control.classList.toggle("is-active", control === item);
      detail.classList.toggle('is-month', Boolean(row));
      detail.innerHTML = row
        ? `<strong class="comparison-detail-month">${escape(row.label)}</strong><span class="comparison-value left">A: <strong>${escape(row.aLabel)}</strong></span><span class="comparison-value right">B: <strong>${escape(row.bLabel)}</strong></span><span class="comparison-value gap">Difference (B − A): <strong>${escape(row.gap)}</strong></span>`
        : escape(prompt);
    };
    const publishSelection = (item) => {
      const row = byKey.get(item?.dataset.monthKey);
      if (row) document.dispatchEvent(new CustomEvent('vahan:compare-month-selected', {
        detail: { aMonth: row.aMonth, bMonth: row.bMonth },
      }));
    };
    const select = item => {
      selectedKey = item.dataset.monthKey;
      for (const control of monthControls) {
        control.tabIndex = control === item ? 0 : -1;
        control.setAttribute("aria-pressed", String(control === item));
      }
      show(item);
      publishSelection(item);
    };
    show(selected);
    if (dataChanged && selected) publishSelection(selected);
    monthControls.forEach((item,index) => {
      ['mouseenter','focus'].forEach(event => item.addEventListener(event,()=>show(item)));
      ['mouseleave','blur'].forEach(event => item.addEventListener(event,()=>show(monthControls.find(control => control.dataset.monthKey === selectedKey))));
      item.addEventListener('click',()=>select(item));
      item.addEventListener('keydown',event=> {
        if(['Enter',' '].includes(event.key)){ event.preventDefault(); select(item); return; }
        const next = { ArrowLeft:index-1, ArrowRight:index+1, Home:0, End:monthControls.length-1 }[event.key];
        if(next === undefined) return;
        event.preventDefault();
        const nextControl = monthControls[Math.min(monthControls.length-1,Math.max(0,next))];
        const previousTabStop = monthControls.find(control => control.tabIndex === 0);
        if (previousTabStop) previousTabStop.tabIndex = -1;
        nextControl.tabIndex = 0;
        nextControl.focus();
      });
    });
    if (focusedKey) {
      const restored = monthControls.find(item => item.dataset.monthKey === focusedKey);
      if (restored) {
        const previousTabStop = monthControls.find(control => control.tabIndex === 0);
        if (previousTabStop) previousTabStop.tabIndex = -1;
        restored.tabIndex = 0;
        restored.focus({ preventScroll: true });
      }
    }
  }
  function setMode(next) {
    mode=next;
    for(const kind of ['bar','line','difference']) {const button=document.querySelector(`#${kind}ChartMode`);button.classList.toggle('active',mode===kind);button.setAttribute('aria-pressed',String(mode===kind));}
    if(saved) render(...saved);
  }
  // Refit the axes to the panel width while keeping a compact, fixed plot height.
  let lastWidth = 0;
  new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width);
    if (width === lastWidth) return;
    lastWidth = width;
    if (saved) render(...saved);
  }).observe(document.querySelector('#doubleBarChart'));
  return {render,clear,setMode,model};
})();
