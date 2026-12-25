import Chart from 'chart.js/auto';
import type { ChartOptions, Plugin } from 'chart.js';
import history from '../data/apple-history.json';
import trace from '../data/apple-requirements.json';

const usd = (value: number | null) => value === null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
const signed = (value: number) => (value >= 0 ? '+' : '−') + Math.abs(value).toFixed(2) + '%';
const dateLabel = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));

export function initializeAppleWorkspace() {
  const root = document.getElementById('apple-workspace');
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = 'true';
  const get = <T extends HTMLElement>(id: string) => root.querySelector<T>('#' + id)!;
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-aw-tab]'));
  const panels = Array.from(root.querySelectorAll<HTMLElement>('[data-aw-panel]'));
  const start = get<HTMLInputElement>('aw-start'), end = get<HTMLInputElement>('aw-end');
  const slider = get<HTMLInputElement>('aw-session');
  const rangeButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-aw-range]'));
  const series = Array.from(root.querySelectorAll<HTMLInputElement>('[data-aw-series]'));
  const filters = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-aw-filter]'));
  const matrixRows = Array.from(root.querySelectorAll<HTMLTableRowElement>('[data-aw-requirement]'));
  const sums = [0];
  const rows = history.records.map(([date, close, volume], i) => {
    const price = Number(close);
    sums.push(sums[i] + price);
    return { date: String(date), close: price, volume: Number(volume), ma20: i >= 19 ? (sums[i + 1] - sums[i - 19]) / 20 : null, ma50: i >= 49 ? (sums[i + 1] - sums[i - 49]) / 50 : null };
  });
  let activeRows = rows.slice(0, 1);
  let selected = 0;
  let selectedFilter: string | null = null;
  const matrixResults = get('aw-matrix-results');
  let pie: Chart<'pie'> | undefined;
  const text = (id: string, value: string) => { get(id).textContent = value; };
  const axisColor = '#a99ba8';
  const gridColor = '#332a35';
  const common = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false as const,
    interaction: { mode: 'index' as const, intersect: false },
    plugins: { legend: { display: false }, tooltip: { backgroundColor: '#2b202b', titleColor: '#fff0f6', bodyColor: '#f6dce8', borderColor: '#a35b75', borderWidth: 1, padding: 10, displayColors: true } },
    scales: {
      x: { grid: { display: false }, ticks: { color: axisColor, maxTicksLimit: 7, maxRotation: 0, callback(this: any, value: string | number) { return String(this.getLabelForValue(Number(value))).slice(0, 10); } } },
      y: { grid: { color: gridColor }, ticks: { color: axisColor, maxTicksLimit: 6 } },
    },
  };
  const cursor: Plugin<'line' | 'bar'> = {
    id: 'apple-selected-session',
    afterDatasetsDraw(chart) {
      if (!chart.chartArea || activeRows.length < 1) return;
      const x = chart.scales.x.getPixelForValue(selected);
      if (!Number.isFinite(x)) return;
      const ctx = chart.ctx;
      ctx.save();
      ctx.beginPath(); ctx.setLineDash([4, 4]); ctx.strokeStyle = '#ffb4c7b0'; ctx.lineWidth = 1;
      ctx.moveTo(x, chart.chartArea.top); ctx.lineTo(x, chart.chartArea.bottom); ctx.stroke(); ctx.restore();
    },
  };
  const priceChart = new Chart(get<HTMLCanvasElement>('aw-price'), {
    type: 'line',
    data: { labels: [], datasets: [
      { label: 'Close', data: [], borderColor: '#ff91a8', backgroundColor: '#ff91a8', borderWidth: 2.3, pointRadius: 0, pointHoverRadius: 4, tension: 0.12 },
      { label: '20-day MA', data: [], borderColor: '#e35a79', backgroundColor: '#e35a79', borderWidth: 2, borderDash: [6, 3], pointRadius: 0, pointHoverRadius: 3, tension: 0.12 },
      { label: '50-day MA', data: [], borderColor: '#bd8cab', backgroundColor: '#bd8cab', borderWidth: 2, borderDash: [2, 3], pointRadius: 0, pointHoverRadius: 3, tension: 0.12 },
    ] },
    options: {
      ...common, scales: { ...common.scales, y: { ...common.scales.y, ticks: { ...common.scales.y.ticks, callback: (value: string | number) => '$' + value } } },
      plugins: { ...common.plugins, tooltip: { ...common.plugins.tooltip, callbacks: { label: (item) => item.dataset.label + ': ' + usd(item.parsed.y) } } },
      onClick: (_event, elements) => { if (elements.length) selectSession(elements[0].index); },
    } satisfies ChartOptions<'line'>,
    plugins: [cursor],
  });
  const volumeChart = new Chart(get<HTMLCanvasElement>('aw-volume'), {
    type: 'bar',
    data: { labels: [], datasets: [{ label: 'Trading volume (M shares)', data: [], backgroundColor: '#a95071a6', borderColor: '#e47c9a', borderWidth: 0, maxBarThickness: 12 }] },
    options: {
      ...common,
      scales: { ...common.scales, y: { ...common.scales.y, beginAtZero: true, ticks: { ...common.scales.y.ticks, maxTicksLimit: 4, callback: (value: string | number) => value + 'M' } } },
      plugins: { ...common.plugins, tooltip: { ...common.plugins.tooltip, callbacks: { label: (item) => (item.parsed.y ?? 0).toFixed(2) + 'M shares' } } },
      onClick: (_event, elements) => { if (elements.length) selectSession(elements[0].index); },
    } satisfies ChartOptions<'bar'>,
    plugins: [cursor],
  });
  function selectSession(index: number) {
    selected = Math.min(activeRows.length - 1, Math.max(0, index));
    const r = activeRows[selected];
    slider.value = String(selected);
    slider.setAttribute('aria-valuetext', dateLabel(r.date));
    text('aw-close', usd(r.close)); text('aw-date', dateLabel(r.date));
    text('aw-ma20', usd(r.ma20)); text('aw-ma50', usd(r.ma50));
    text('aw-session-date', dateLabel(r.date));
    const comparison = r.ma50 !== null ? ' · Close vs 50-day MA: ' + signed((r.close / r.ma50 - 1) * 100) : '';
    text('aw-session-detail', dateLabel(r.date) + ' · ' + (r.volume / 1e6).toFixed(2) + 'M shares traded' + comparison);
    priceChart.draw(); volumeChart.draw();
  }
  function renderRange(from: string, to: string, preset?: string) {
    const status = get('aw-range-status');
    const next = rows.filter(r => r.date >= from && r.date <= to);
    if (!from || !to || from > to || !next.length) {
      status.dataset.error = 'true';
      status.textContent = 'Choose an ordered date range containing a trading session. Last valid charts retained.';
      return;
    }
    delete status.dataset.error;
    activeRows = next;
    start.value = from; end.value = to;
    const count = next.length;
    const label = count + (count === 1 ? ' trading session' : ' trading sessions');
    text('aw-range-status', label); text('aw-sessions', label);
    text('aw-change', signed((next[count - 1].close / next[0].close - 1) * 100));
    slider.max = String(count - 1); slider.disabled = count === 1;
    rangeButtons.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.awRange === preset)));
    selected = count - 1;
    priceChart.data.labels = next.map(r => r.date);
    priceChart.data.datasets[0].data = next.map(r => r.close);
    priceChart.data.datasets[1].data = next.map(r => r.ma20);
    priceChart.data.datasets[2].data = next.map(r => r.ma50);
    volumeChart.data.labels = next.map(r => r.date);
    volumeChart.data.datasets[0].data = next.map(r => r.volume / 1e6);
    priceChart.update('none'); volumeChart.update('none');
    selectSession(selected);
  }
  function applyPreset(preset: string, anchor = '2026-10-29') {
    if (preset === 'all') { renderRange(rows[0].date, rows.at(-1)!.date, preset); return; }
    let anchorIndex = rows.findLastIndex(r => r.date <= anchor);
    if (anchorIndex < 0) anchorIndex = rows.findLastIndex(r => r.date <= '2026-10-29');
    renderRange(rows[Math.max(0, anchorIndex - Number(preset) + 1)].date, rows[anchorIndex].date, preset);
  }
  rangeButtons.forEach(btn => btn.addEventListener('click', () => applyPreset(btn.dataset.awRange!, end.value || '2026-10-29')));
  [start, end].forEach(input => input.addEventListener('change', () => renderRange(start.value, end.value)));
  slider.addEventListener('input', () => selectSession(Number(slider.value)));
  series.forEach(input => input.addEventListener('change', () => {
    priceChart.setDatasetVisibility(Number(input.dataset.awSeries), input.checked);
    priceChart.update('none');
  }));
  function renderFilter(category: string | null, animate = true) {
    selectedFilter = category;
    const wasHidden = matrixResults.hidden;
    let shown = 0;
    matrixRows.forEach(row => {
      row.hidden = category === null || (category !== 'all' && row.dataset.awRequirement !== category);
      if (!row.hidden) shown++;
    });
    filters.forEach(button => {
      const active = button.dataset.awFilter === category;
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-expanded', String(active));
    });
    matrixResults.hidden = category === null;
    text('aw-matrix-count', category === null ? '' : category === 'all' ? 'Showing all ' + shown + ' requirements' : 'Showing ' + shown + ' of ' + matrixRows.length + ' requirements');
    if (category !== null && animate) {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduceMotion && typeof matrixResults.animate === 'function') {
        matrixResults.getAnimations().forEach(animation => animation.cancel());
        matrixResults.animate([{ opacity: 0.35, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 260, easing: 'ease-out' });
      }
      if (wasHidden && matrixResults.getBoundingClientRect().top > window.innerHeight - 100) {
        matrixResults.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'start' });
      }
    }
    if (pie) { pie.data.datasets[0].offset = trace.categories.map(category => selectedFilter === category.id ? 10 : 0); pie.update('none'); }
  }
  function setFilter(category: string) {
    renderFilter(selectedFilter === category ? null : category);
  }
  filters.forEach(button => button.addEventListener('click', () => setFilter(button.dataset.awFilter!)));
  function makePie() {
    if (pie) { pie.resize(); return; }
    const counts = trace.categories.map(category => matrixRows.filter(row => row.dataset.awRequirement === category.id).length);
    const categoryLabels: Plugin<'pie'> = {
      id: 'apple-category-counts',
      afterDatasetsDraw(chart) {
        const ctx = chart.ctx;
        ctx.save();
        chart.getDatasetMeta(0).data.forEach((element, index) => {
          const position = element.tooltipPosition(true);
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillStyle = trace.categories[index].textColor;
          ctx.font = '600 25px "Geist Variable", system-ui, sans-serif';
          ctx.fillText(String(counts[index]), position.x, position.y - 5);
          ctx.font = '500 10px "Geist Variable", system-ui, sans-serif';
          ctx.fillText(counts[index] === 1 ? 'requirement' : 'requirements', position.x, position.y + 15);
        });
        ctx.restore();
      },
    };
    pie = new Chart(get<HTMLCanvasElement>('aw-pie'), {
      type: 'pie',
      data: { labels: trace.categories.map(category => category.name), datasets: [{ data: counts, backgroundColor: trace.categories.map(category => category.color), borderColor: '#171419', borderWidth: 3, hoverOffset: 7, offset: trace.categories.map(category => selectedFilter === category.id ? 10 : 0) }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: false }, tooltip: { ...common.plugins.tooltip, callbacks: { label: (item) => item.raw + (Number(item.raw) === 1 ? ' requirement' : ' requirements') } } },
        onClick: (_event, elements) => { if (elements.length) setFilter(trace.categories[elements[0].index].id); },
        onHover: (_event, elements, chart) => { chart.canvas.style.cursor = elements.length ? 'pointer' : 'default'; },
      },
      plugins: [categoryLabels],
    });
  }
  function showTab(tab: HTMLButtonElement, focus = false) {
    if (tab.dataset.awTab !== 'trace' && selectedFilter !== null) renderFilter(null, false);
    tabs.forEach(item => { item.setAttribute('aria-selected', String(item === tab)); item.tabIndex = item === tab ? 0 : -1; });
    panels.forEach(panel => { panel.hidden = panel.dataset.awPanel !== tab.dataset.awTab; });
    if (focus) tab.focus();
    requestAnimationFrame(() => {
      if (tab.dataset.awTab === 'trace') makePie();
      if (tab.dataset.awTab === 'dashboard') { priceChart.resize(); volumeChart.resize(); }
    });
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => showTab(tab));
    tab.addEventListener('keydown', event => {
      let next: number | undefined;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next !== undefined) { event.preventDefault(); showTab(tabs[next], true); }
    });
  });
  applyPreset('63');
}
