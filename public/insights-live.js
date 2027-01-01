// Isolated interaction for the monthly Insights lead chart.
(() => {
  const chart = document.querySelector('.hero-chart[data-series-chart]');
  if (!chart) return;
  const controls = [...chart.querySelectorAll('[data-series]')];
  const bars = [...chart.querySelectorAll('.bar[data-series]')];
  const status = chart.querySelector('[data-series-status]');
  let selected = '';
  function setSeries(series) {
    selected = series;
    chart.dataset.activeSeries = series;
    for (const control of controls) {
      const active = control.dataset.series === series;
      control.setAttribute('aria-pressed', String(active));
      if (bars.includes(control)) {
        const hidden = Boolean(series && !active);
        control.tabIndex = hidden ? -1 : 0;
        if (hidden) control.setAttribute('aria-hidden', 'true');
        else control.removeAttribute('aria-hidden');
      }
    }
    status.textContent = series === 'total' ? 'Showing all registrations · click outside or press Esc to reset' :
      series === 'two' ? 'Showing two-wheelers · click outside or press Esc to reset' :
      'Click either series to focus · click outside to reset';
  }
  chart.addEventListener('click', event => {
    const control = event.target.closest('[data-series]');
    if (!control || !chart.contains(control)) return;
    const series = control.dataset.series;
    setSeries(series === selected ? '' : series);
  });
  document.addEventListener('pointerdown', event => {
    if (selected && !chart.contains(event.target)) setSeries('');
  });
  document.addEventListener('keydown', event => {
    if (selected && event.key === 'Escape') setSeries('');
  });
  setSeries('');
})();

// Every article chart toggles its own view without changing the evidence.
(() => {
  for (const section of document.querySelectorAll('[data-category-chart]')) {
    const buttons = [...section.querySelectorAll('[data-category-view]')];
    const views = [...section.querySelectorAll('[data-category-panel]')];
    function selectView(view) {
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.categoryView === view));
      for (const panel of views) panel.hidden = panel.dataset.categoryPanel !== view;
    }
    section.addEventListener('click', event => {
      const button = event.target.closest('[data-category-view]');
      if (button && section.contains(button)) selectView(button.dataset.categoryView);
    });
    selectView('bar');
  }
})();


// Verified manufacturer editions supplied by the monthly report.
(() => {
  const card = document.querySelector('#makers');
  const dialog = document.querySelector('#maker-mix-dialog');
  if (!card || !dialog) return;
  const data=JSON.parse(document.querySelector("#maker-data")?.textContent||"null");if(!data)return;
  const byYear=data.editions;
  const categories=data.categories;
  const colors = ['#4f46b8','#b6673e','#177c71','#7382a3','#b5a9dc','#a67a36','#d9d6e3'];
  const catColors = ['#4f46b8','#177c71','#b6673e','#7382a3','#b5a9dc','#a67a36'];
  const fmt = new Intl.NumberFormat('en-IN');
  const pct = (count,total) => (100*count/total).toFixed(2)+'%';
  const previousYear=Math.min(...byYear.map(x=>x.year)), currentYear=Math.max(...byYear.map(x=>x.year));let year=currentYear, trigger=null;
  const years = [...card.querySelectorAll('[data-maker-year]')];
  const rows = card.querySelector('#combined-maker-rows');
  const legend = card.querySelector('#combined-maker-legend');
  const pie = card.querySelector('#combined-maker-pie');
  const table = card.querySelector('#combined-maker-table');
  function make(tag, className, value) {
    const n=document.createElement(tag); if(className)n.className=className;if(value!==undefined)n.textContent=value;return n;
  }
  function open(entry, current, source) {
    trigger=source;
    dialog.querySelector('#maker-mix-period').textContent='Manufacturer mix · '+current.period;
    dialog.querySelector('#maker-mix-title').textContent=entry.name;
    dialog.querySelector('#maker-mix-total').textContent=fmt.format(entry.total)+' reported registrations';
    dialog.querySelector('#maker-mix-share').textContent=pct(entry.total,current.total);
    dialog.querySelector(':scope > p.source').textContent=entry.detailScope||'Only reconciled category figures are shown. Missing categories are not assumed to be zero.';
    const list=dialog.querySelector('#maker-mix-list');list.replaceChildren();
    let end=0;const stops=[];
    const counts=Array.isArray(entry.counts)&&entry.counts.length===categories.length&&entry.counts.every(v=>Number.isSafeInteger(v)&&v>=0)&&entry.counts.reduce((s,v)=>s+v,0)===entry.total?entry.counts:null;
    if(!counts)list.append(make('p','','Category breakdown unavailable until all official group figures reconcile.'));
    (counts??[]).forEach((value,i)=>{
      if (value===null||value===0) return;
      const row=make('div','fuel-row');
      const swatch=make('i');swatch.style.background=catColors[i%catColors.length];
      const label=make('span','',categories[i]);
      const share=make('strong','',pct(value,entry.total));
      const count=make('small','',fmt.format(value)+' registrations');
      row.append(swatch,label,share,count);list.append(row);
      if(value>0){const start=end;end+=100*value/entry.total;stops.push(catColors[i]+' '+start+'% '+end+'%');}
    });
    dialog.querySelector('.fuel-donut').style.background=stops.length?'conic-gradient('+stops.join(',')+')':'#e4e3ed';
    dialog.showModal();dialog.querySelector('.fuel-close').focus();
  }
  function render() {
    const current=byYear.find(x=>x.year===year);
    years.forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.makerYear)===year)));
    rows.replaceChildren();legend.replaceChildren();pie.replaceChildren();table.replaceChildren();
    const entries=[...current.top,current.others];
    const ns='http://www.w3.org/2000/svg';const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 200 200');svg.setAttribute('role','img');svg.setAttribute('aria-label','Combined '+current.period+' manufacturer market shares. Use the legend to view category details.');
    let angle=-Math.PI/2;
    entries.forEach((entry,i)=>{
      const share=entry.total/current.total, end=angle+share*2*Math.PI;
      const x=a=>100+96*Math.cos(a),y=a=>100+96*Math.sin(a);
      const wedge=document.createElementNS(ns,'path');wedge.setAttribute('d','M100 100 L'+x(angle)+' '+y(angle)+' A96 96 0 '+(share>.5?1:0)+' 1 '+x(end)+' '+y(end)+' Z');wedge.setAttribute('fill',colors[i]);
      const title=document.createElementNS(ns,'title');title.textContent=entry.name+' '+pct(entry.total,current.total);wedge.append(title);if(share>0)svg.append(wedge);angle=end;
      const l=make('button','');l.type='button';l.setAttribute('aria-haspopup','dialog');const dot=make('i');dot.style.background=colors[i];l.append(dot,make('span','',entry.name),make('strong','',pct(entry.total,current.total)));l.addEventListener('click',()=>open(entry,current,l));legend.append(l);wedge.addEventListener('click',()=>open(entry,current,l));
      if(i<6){
        const row=make('button','maker-chart-row combined-maker-row');row.type='button';row.setAttribute('aria-haspopup','dialog');
        const label=make('span','',entry.name);label.append(make('small','',fmt.format(entry.total)+' registrations'));
        const track=make('span','track');const bar=make('i');bar.style.setProperty('--w',pct(entry.total,current.total));bar.style.background=colors[i];track.append(bar);
        row.append(label,track,make('strong','',pct(entry.total,current.total)));row.addEventListener('click',()=>open(entry,current,row));rows.append(row);
        const prior=byYear.find(x=>x.year===previousYear);const now=byYear.find(x=>x.year===currentYear);const a=(prior.allCandidates||prior.top).find(x=>x.name===entry.name),b=(now.allCandidates||now.top).find(x=>x.name===entry.name);
        const tr=make('tr');const d=a&&b?100*(b.total/now.total-a.total/prior.total):null;
        [entry.name,a?fmt.format(a.total):'—',b?fmt.format(b.total):'—',d===null?'—':(d>0?'+':'')+d.toFixed(2)+' pp'].forEach((v,k)=>tr.append(make('td',k===3&&d!==null?(d>=0?'positive':'negative'):'',v)));table.append(tr);
      }
    });
    pie.append(svg);
  }
  years.forEach(b=>b.addEventListener('click',()=>{year=Number(b.dataset.makerYear);render()}));
  dialog.querySelector('.fuel-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();});
  dialog.addEventListener('close',()=>trigger?.focus());render();
})();

// A print-friendly report keeps the article's full market comparison and
// sources together, without changing chart selections in the live article.
(() => {
  const issue=document.querySelector('.issue-head');
  if(!issue)return;
  const actions=document.createElement('div');actions.className='insights-issue-actions';
  const button=document.createElement('button');button.type='button';button.className='insights-print-trigger';button.textContent='Print / Save PDF';
  actions.append(button);issue.append(actions);
  let currentPrint=null;
  function prepare() {
    if(currentPrint)return;
    const controls=[...document.querySelectorAll('[data-category-view][aria-pressed="true"],[data-ev-mode][aria-pressed="true"],[data-maker-year][aria-pressed="true"]')];
    const sources=[...document.querySelectorAll('.insights details')].map(el=>({el,open:el.open}));
    const chart=document.querySelector('.hero-chart[data-series-chart]');
    const focused=chart?.dataset.activeSeries??'';
    currentPrint={controls,sources,chart,focused};
    if(focused)chart.querySelector('[data-series="'+CSS.escape(focused)+'"]')?.click();
    for(const section of document.querySelectorAll('[data-category-chart]')){
      const control=section.querySelector('[data-category-view="bar"]');
      if(control&&control.getAttribute('aria-pressed')!=='true')control.click();
    }
    const ev=document.querySelector('[data-ev-mode="bars"]');
    if(ev&&ev.getAttribute('aria-pressed')!=='true')ev.click();
    const years=[...document.querySelectorAll('[data-maker-year]')].sort((a,b)=>Number(b.dataset.makerYear)-Number(a.dataset.makerYear));
    if(years[0]&&years[0].getAttribute('aria-pressed')!=='true')years[0].click();
    for(const {el} of sources)el.open=true;
    document.documentElement.classList.add('insights-print-ready');
  }
  function restore() {
    if(!currentPrint)return;
    const state=currentPrint;currentPrint=null;
    for(const control of state.controls)if(control.isConnected&&control.getAttribute('aria-pressed')!=='true')control.click();
    if(state.focused&&state.chart?.dataset.activeSeries!==state.focused)state.chart.querySelector('[data-series="'+CSS.escape(state.focused)+'"]')?.click();
    for(const {el,open} of state.sources)el.open=open;
    document.documentElement.classList.remove('insights-print-ready');
  }
  window.addEventListener('beforeprint',prepare);
  window.addEventListener('afterprint',restore);
  button.addEventListener('click',()=>window.print());
})();

// An edition switch is populated only from the static reviewed archive index.
// It never runs a query or uses a URL supplied by a visitor.
(async () => {
  const issue = document.querySelector('.issue-head');
  if (!issue) return;
  const sources=document.querySelector('#sources details');
  if(sources){
    const line=document.createElement('p');line.className='insights-health-link';
    const link=document.createElement('a');link.href='/data-health.html';link.textContent='Check consistency across saved views →';line.append(link);sources.append(line);
  }
  const validMonth = m => typeof m==='string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(m);
  try {
    const response=await fetch('/insights-editions.json',{credentials:'same-origin',cache:'no-cache'});
    if(!response.ok)return;
    const d=await response.json();
    if(d.version!==1||!validMonth(d.latest)||!Array.isArray(d.editions)||d.editions.length>120)return;
    const editions=d.editions;
    if(!editions.every(e=>validMonth(e.month)&&e.path===(e.month===d.latest?'/insights.html':'/insights-'+e.month+'.html')&&(e.status==='published'||d.preview===true&&e.status==='draft'))||new Set(editions.map(e=>e.month)).size!==editions.length||!editions.some(e=>e.month===d.latest&&e.status==='published'))return;
    const current=editions.find(e=>e.path===location.pathname);
    if(!current)return;
    // Keep the immutable report separate from the current live query. The
    // target only stages a question and waits for an explicit Search.
    const heroCopy=document.querySelector('.hero-copy');
    if(heroCopy && current.status==='published') {
      const draftLinks=window.VahanUI?.buildEditionDraftLinks(current.month)??[];
      const actions=document.createElement('div');actions.className='insights-explore';
      const heading=document.createElement('p');heading.className='insights-explore-heading';heading.textContent='Explore this month in Dashboard';
      const links=document.createElement('div');links.className='insights-explore-links';
      for(const item of draftLinks) {
        const link=document.createElement('a');
        link.textContent=item.label;
        link.href=item.href;
        links.append(link);
      }
      const note=document.createElement('small');note.textContent='Opens an editable question. New VAHAN figures may differ from this report.';
      if(draftLinks.length){actions.append(heading,links,note);heroCopy.append(actions);}
      // Published state rankings can open editable exact-scope questions too.
      // Keep the chart intact when the optional enhancement is unavailable.
      import('./insights-state-explore.js').then(module=>module.setupStateExplore(current.month)).catch(()=>{});

    }
    if(editions.length<2)return;
    const make=(tag,cls,label)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(label!==undefined)el.textContent=label;return el;};
    const full=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'});
    const monthName=new Intl.DateTimeFormat('en-GB',{month:'long',timeZone:'UTC'});
    const date=m=>new Date(m+'-01T00:00:00Z');
    const trigger=make('button','insights-archive-trigger');trigger.type='button';trigger.setAttribute('aria-haspopup','dialog');
    trigger.append(make('span','archive-trigger-label','Browse reports'),make('span','archive-trigger-current',full.format(date(current.month))),make('span','archive-trigger-arrow','▾'));(issue.querySelector('.insights-issue-actions')??issue).append(trigger);
    const dialog=make('dialog','insights-archive-dialog');dialog.setAttribute('aria-labelledby','archive-title');
    const top=make('header','archive-top');const heading=make('div');const title=make('h2','','Report archive');title.id='archive-title';heading.append(make('span','archive-kicker','VAHAN INSIGHTS'),title,make('p','','Choose a month to read its registration report.'));
    const close=make('button','archive-close','×');close.type='button';close.setAttribute('aria-label','Close report archive');top.append(heading,close);
    const toolbar=make('div','archive-toolbar');const yearLabel=make('label','archive-year-label','Year');const yearSelect=make('select','archive-year');yearSelect.setAttribute('aria-label','Report year');
    const years=[...new Set(editions.map(e=>e.month.slice(0,4)))].sort().reverse();for(const y of years){const opt=make('option','',y);opt.value=y;yearSelect.append(opt);}yearLabel.append(yearSelect);
    const count=make('span','archive-count');toolbar.append(yearLabel,count);
    const grid=make('div','archive-grid');const foot=make('footer','archive-footer','Only available editions can be opened. New reports appear here after release.');
    dialog.append(top,toolbar,grid,foot);document.body.append(dialog);
    function render(year){
      grid.replaceChildren();
      const available=editions.filter(e=>e.month.startsWith(year+'-')).length;
      count.textContent=available+' of 12 editions available';
      for(let i=1;i<=12;i++){
        const key=year+'-'+String(i).padStart(2,'0');const entry=editions.find(e=>e.month===key);
        const card=make(entry?'a':'div','archive-month'+(entry?' is-available':' is-unavailable')+(key===current.month?' is-current':''));
        card.append(make('span','archive-month-name',monthName.format(date(key))));
        if(entry){
          card.href=entry.path;
          if(key===current.month)card.setAttribute('aria-current','page');
          const status=entry.status==='draft'?'Preview':key===d.latest?'Latest edition':'Published';
          card.append(make('span','archive-month-status',status),make('span','archive-month-action',key===current.month?'Currently reading':'Read report →'));
          card.addEventListener('click',e=>{if(key===current.month){e.preventDefault();dialog.close();}});
        }else{card.append(make('span','archive-month-status','Not available'));}
        grid.append(card);
      }
    }
    yearSelect.addEventListener('change',()=>render(yearSelect.value));
    trigger.addEventListener('click',()=>{yearSelect.value=current.month.slice(0,4);render(yearSelect.value);dialog.showModal();close.focus();});
    close.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
    dialog.addEventListener('close',()=>trigger.focus());
  }catch{/* The article remains usable if the archive index is unavailable. */}
})();
