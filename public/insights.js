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
