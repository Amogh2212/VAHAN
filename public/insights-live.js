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

