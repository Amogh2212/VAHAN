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

// Fuel mix uses the same FADA release and period as the adoption chart.
(() => {
  const dialog = document.querySelector('#fuel-mix-dialog');
  if (!dialog) return;
  const data = {
    three: ['Three-wheelers', 128376, [['EV',63.91],['CNG/LPG',22.10],['Diesel',13.75],['Petrol/ethanol',0.24]]],
    passenger: ['Passenger vehicles',473673,[['Petrol/ethanol',43.81],['CNG/LPG',22.44],['Diesel',16.73],['Hybrid',9.70],['EV',7.34]]],
    two: ['Two-wheelers',3385408,[['Petrol/ethanol',93.35],['EV',6.61],['CNG/LPG',0.04]]],
    commercial: ['Commercial vehicles',99769,[['Diesel',82.10],['CNG/LPG',10.87],['EV',4.08],['Petrol/ethanol',2.93],['Hybrid',0.03]]]
  };
  const colors = {'EV':'#4f46b8','Petrol/ethanol':'#b6673e','Diesel':'#7382a3','CNG/LPG':'#177c71','Hybrid':'#b5a9dc'};
  const fmt = new Intl.NumberFormat('en-IN');
  const list = dialog.querySelector('#fuel-list');
  let trigger;
  function open(button) {
    const [title,total,rows] = data[button.dataset.fuelMix];
    trigger = button;
    dialog.querySelector('#fuel-title').textContent = title + ' · fuel distribution';
    dialog.querySelector('#fuel-total').textContent = fmt.format(total) + ' reported registrations';
    dialog.querySelector('#fuel-ev').textContent = rows.find(row => row[0] === 'EV')[1].toFixed(2) + '%';
    list.replaceChildren();
    const sum = rows.reduce((s,row) => s+row[1],0);
    let edge=0;
    const stops=[];
    for (const [name,share] of rows) {
      const start=edge; edge+=share/sum*100;
      stops.push(colors[name]+' '+start+'% '+edge+'%');
      const row=document.createElement('div'); row.className='fuel-row';
      const swatch=document.createElement('i'); swatch.style.background=colors[name]; swatch.setAttribute('aria-hidden','true');
      const label=document.createElement('span'); label.textContent=name;
      const value=document.createElement('strong'); value.textContent=share.toFixed(2)+'%';
      const count=document.createElement('small'); count.textContent='≈ '+fmt.format(Math.round(total*share/100))+' registrations';
      row.append(swatch,label,value,count); list.append(row);
    }
    dialog.querySelector('.fuel-donut').style.background='conic-gradient('+stops.join(',')+')';
    dialog.showModal();
    dialog.querySelector('.fuel-close').focus();
  }
  document.querySelectorAll('[data-fuel-mix]').forEach(button=>button.addEventListener('click',()=>open(button)));
  dialog.querySelector('.fuel-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',event=>{
    if(event.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();
  });
  dialog.addEventListener('close',()=>trigger?.focus());
})();

// Frozen FADA November tables, grouped once and rendered by selected issue year.
(() => {
  const card = document.querySelector('#makers');
  const dialog = document.querySelector('#maker-mix-dialog');
  if (!card || !dialog) return;
  const byYear = [{"year":2026,"total":4172236,"top":[{"name":"Hero","counts":[1194438,null,null,null,null,null],"total":1194438},{"name":"Honda","counts":[857634,null,5433,null,null,null],"total":863067},{"name":"TVS","counts":[619922,8048,null,null,null,null],"total":627970},{"name":"Bajaj","counts":[291951,45839,null,null,null,null],"total":337790},{"name":"Suzuki / Maruti","counts":[116159,null,190518,4013,null,null],"total":310690},{"name":"Mahindra","counts":[null,14724,63874,29901,32629,null],"total":141128}],"others":{"name":"Others / unallocated","counts":[305304,59765,213848,65855,45597,6784],"total":697153}},{"year":2025,"total":3441607,"top":[{"name":"Hero","counts":[899822,null,null,null,null,null],"total":899822},{"name":"Honda","counts":[639634,null,5744,null,null,null],"total":645378},{"name":"TVS","counts":[462759,5599,null,null,null,null],"total":468358},{"name":"Bajaj","counts":[270908,47198,null,null,null,null],"total":318106},{"name":"Suzuki / Maruti","counts":[111195,null,164646,4640,null,null],"total":280481},{"name":"Mahindra","counts":[null,11668,59244,29086,55184,null],"total":155182}],"others":{"name":"Others / unallocated","counts":[259912,73204,198117,62698,74491,5858],"total":674280}}];
  const categories = ["Two-wheelers","Three-wheelers","Passenger vehicles","Commercial vehicles","Tractors","Construction equipment"];
  const colors = ['#4f46b8','#b6673e','#177c71','#7382a3','#b5a9dc','#a67a36','#d9d6e3'];
  const catColors = ['#4f46b8','#177c71','#b6673e','#7382a3','#b5a9dc','#a67a36'];
  const fmt = new Intl.NumberFormat('en-IN');
  const pct = (count,total) => (100*count/total).toFixed(2)+'%';
  let year=2026, trigger=null;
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
    dialog.querySelector('#maker-mix-period').textContent='Manufacturer mix · November '+current.year;
    dialog.querySelector('#maker-mix-title').textContent=entry.name;
    dialog.querySelector('#maker-mix-total').textContent=fmt.format(entry.total)+' reported registrations';
    dialog.querySelector('#maker-mix-share').textContent=pct(entry.total,current.total);
    dialog.querySelector(':scope > p.source').textContent='Only separately reported categories are shown. Omitted categories are not assumed to be zero.';
    const list=dialog.querySelector('#maker-mix-list');list.replaceChildren();
    let end=0;const stops=[];
    entry.counts.forEach((value,i)=>{
      if (value===null) return;
      const row=make('div','fuel-row');
      const swatch=make('i');swatch.style.background=catColors[i];
      const label=make('span','',categories[i]);
      const share=make('strong','',pct(value,entry.total));
      const count=make('small','',fmt.format(value)+' registrations');
      row.append(swatch,label,share,count);list.append(row);
      if(value>0){const start=end;end+=100*value/entry.total;stops.push(catColors[i]+' '+start+'% '+end+'%');}
    });
    dialog.querySelector('.fuel-donut').style.background='conic-gradient('+stops.join(',')+')';
    dialog.showModal();dialog.querySelector('.fuel-close').focus();
  }
  function render() {
    const current=byYear.find(x=>x.year===year);
    years.forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.makerYear)===year)));
    rows.replaceChildren();legend.replaceChildren();pie.replaceChildren();table.replaceChildren();
    const entries=[...current.top,current.others];
    const ns='http://www.w3.org/2000/svg';const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 200 200');svg.setAttribute('role','img');svg.setAttribute('aria-label','Combined November '+year+' manufacturer market shares. Use the legend to view category details.');
    let angle=-Math.PI/2;
    entries.forEach((entry,i)=>{
      const share=entry.total/current.total, end=angle+share*2*Math.PI;
      const x=a=>100+96*Math.cos(a),y=a=>100+96*Math.sin(a);
      const wedge=document.createElementNS(ns,'path');wedge.setAttribute('d','M100 100 L'+x(angle)+' '+y(angle)+' A96 96 0 '+(share>.5?1:0)+' 1 '+x(end)+' '+y(end)+' Z');wedge.setAttribute('fill',colors[i]);
      const title=document.createElementNS(ns,'title');title.textContent=entry.name+' '+pct(entry.total,current.total);wedge.append(title);svg.append(wedge);angle=end;
      const l=make('button','');l.type='button';l.setAttribute('aria-haspopup','dialog');const dot=make('i');dot.style.background=colors[i];l.append(dot,make('span','',entry.name),make('strong','',pct(entry.total,current.total)));l.addEventListener('click',()=>open(entry,current,l));legend.append(l);wedge.addEventListener('click',()=>open(entry,current,l));
      if(i<6){
        const row=make('button','maker-chart-row combined-maker-row');row.type='button';row.setAttribute('aria-haspopup','dialog');
        const label=make('span','',entry.name);label.append(make('small','',fmt.format(entry.total)+' registrations'));
        const track=make('span','track');const bar=make('i');bar.style.setProperty('--w',pct(entry.total,current.total));bar.style.background=colors[i];track.append(bar);
        row.append(label,track,make('strong','',pct(entry.total,current.total)));row.addEventListener('click',()=>open(entry,current,row));rows.append(row);
        const prior=byYear.find(x=>x.year===2025);const now=byYear.find(x=>x.year===2026);const a=prior.top.find(x=>x.name===entry.name),b=now.top.find(x=>x.name===entry.name);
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
