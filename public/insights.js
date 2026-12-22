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
