import Chart from 'chart.js/auto';
import { type ChartConfiguration } from 'chart.js';
import { createOverview } from './overview';
import { aggregate, cloneDataset, columnKind, csvText, dropMissing, fillMissing, LIMITS, profile, quoteSql, removeDuplicates, renameColumn, sampleDataset, trimText, type Dataset, type Cell } from './data';

type Sheet = { label: string; dataset: Dataset };
type Result = { columns: string[]; rows: Cell[][] };
export function initializeStudio() {
  if (!document.getElementById('data-studio')) return;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById('studio-' + id) as T;
  const select = (id: string) => el<HTMLSelectElement>(id);
  const input = (id: string) => el<HTMLInputElement>(id);
  const button = (id: string) => el<HTMLButtonElement>(id);
  const editor = el<HTMLTextAreaElement>('query');
  const fmt = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });
  const num = (v: number | null) => v === null ? '—' : fmt.format(v);
  const status = (id: string, message: string, state = '') => { el(id).textContent = message; el(id).dataset.state = state; };
  const on = (id: string, fn: () => void) => button(id).addEventListener('click', fn);
  const change = (id: string, fn: () => void) => select(id).addEventListener('change', fn);
  let dataset = sampleDataset(), original = cloneDataset(dataset), sheets: Sheet[] = [];
  let undo: Dataset[] = [], history: string[] = [], page = 0, tab = 'profile';
  let importWorker: Worker | null = null, importTimer = 0, sqlWorker: Worker | null = null, sqlTimer = 0;
  let queryResult: Result | null = null, chartResult: Result | null = null, chart: Chart | null = null;
  let stats = profile(dataset);
  let overviewCharts: Chart[] = [];
  const advanced = el<HTMLDetailsElement>('advanced');

  function table(id: string, columns: string[], rows: (Cell | HTMLElement)[][]) {
    const host = el(id); host.replaceChildren();
    if (!columns.length) return;
    const t = document.createElement('table'); t.className = 'studio-table';
    const head = t.createTHead().insertRow();
    columns.forEach(label => { const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; head.append(th); });
    const body = t.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      for (const value of row) {
        const td = tr.insertCell();
        if (value instanceof HTMLElement) td.append(value);
        else if (value === null) { td.textContent = '—'; td.className = 'missing'; td.title = 'Missing value'; }
        else { td.textContent = String(value); td.title = String(value); }
      }
    }
    if (!rows.length) { const td = body.insertRow().insertCell(); td.colSpan = columns.length; td.textContent = 'No records.'; }
    host.append(t);
  }
  function options(id: string, entries: [string, string][], preferred?: string) {
    const s = select(id), old = s.value;
    s.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
    const target = preferred ?? old;
    if (entries.some(([value]) => value === target)) s.value = target;
    s.disabled = !entries.length;
  }
  const colEntries = () => dataset.columns.map((name, i): [string, string] => [String(i), name]);
  function preview() {
    const size = 12, pages = Math.max(1, Math.ceil(dataset.rows.length / size));
    page = Math.min(page, pages - 1);
    const start = page * size, rows = dataset.rows.slice(start, start + size);
    table('preview-table', ['#', ...dataset.columns], rows.map((row, i) => [start + i + 1, ...row]));
    el('page-info').textContent = dataset.rows.length ? (start + 1) + '–' + (start + rows.length) + ' of ' + fmt.format(dataset.rows.length) : '0 records';
    button('prev').disabled = page === 0;
    button('next').disabled = page >= pages - 1;
  }
  function renderHistory() {
    el('history').replaceChildren(...(history.length ? history.slice().reverse() : ['No changes yet.']).map(message => {
      const li = document.createElement('li'); li.textContent = message; return li;
    }));
    button('undo').disabled = !undo.length;
  }
  function stopQuery(message?: string) {
    sqlWorker?.terminate(); sqlWorker = null; window.clearTimeout(sqlTimer);
    button('run').disabled = false; button('cancel-query').disabled = true;
    if (message) status('sql-status', message);
  }
  function invalidateQuery() {
    stopQuery(); queryResult = null; button('export-query').disabled = true;
    el('query-table').replaceChildren(); status('sql-status', 'Run a query to view the current dataset.');
  }
  function renderOverview() {
    const overview = createOverview(dataset, stats);
    overviewCharts.forEach(c => c.destroy()); overviewCharts = [];
    el('overview-metrics').replaceChildren(...overview.metrics.map(metric => {
      const card = document.createElement('div'); card.className = 'studio-overview-metric';
      const label = document.createElement('span'), value = document.createElement('strong'), detail = document.createElement('small');
      label.textContent = metric.label; value.textContent = metric.value; detail.textContent = metric.detail;
      card.append(label, value, detail); return card;
    }));
    for (let i = 0; i < 2; i++) {
      const host = el('auto-chart-' + i), item = overview.charts[i];
      host.hidden = !item;
      if (!item) continue;
      host.querySelector('h3')!.textContent = item.title; host.querySelector('p')!.textContent = item.note;
      const canvas = host.querySelector('canvas')!;
      canvas.setAttribute('aria-label', item.title);
      const tableHost = host.querySelector<HTMLElement>('.studio-table-scroll')!;
      tableHost.id = 'studio-auto-data-' + i;
      table('auto-data-' + i, ['Group', item.measure], item.labels.map((label, j) => [label, num(item.values[j])]));
      const horizontal = item.type === 'bar';
      const isCompleteness = item.measure === 'Completeness (%)';
      const config: ChartConfiguration = {
        type: item.type, data: { labels: item.labels, datasets: [{
          label: item.measure, data: item.values,
          backgroundColor: horizontal ? '#e78296c9' : '#ff879820',
          borderColor:'#ff93a5', borderWidth: horizontal ? 1 : 2, borderRadius: 4,
          fill: !horizontal, tension: .2, pointRadius: 3
        }] },
        options: { indexAxis: horizontal ? 'y' : 'x', responsive: true, maintainAspectRatio: false, animation: false,
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => item.measure + ': ' + num(horizontal ? ctx.parsed.x : ctx.parsed.y) } } },
          scales: {
            x: { beginAtZero: horizontal, ...(isCompleteness ? {max:100} : {}), ticks: { color:'#bcb6c0', maxTicksLimit: horizontal ? 6 : 8 }, grid: { color:'#ffffff0c' } },
            y: { ticks: { color:'#bcb6c0', maxTicksLimit: 8, callback: function(value) { const text = horizontal ? this.getLabelForValue(Number(value)) : num(Number(value)); return text.length > 24 ? text.slice(0,23) + '…' : text; } }, grid:{ color:'#ffffff0c' } }
          }
        }
      };
      overviewCharts.push(new Chart(canvas, config));
    }
    el('overview-charts').hidden = !overview.charts.length;
    el('findings').replaceChildren(...overview.findings.map(finding => {
      const li = document.createElement('li'), title = document.createElement('strong'), detail = document.createElement('p');
      title.textContent = finding.title; detail.textContent = finding.detail; li.append(title,detail); return li;
    }));
  }
  function renderDataset(fresh = false) {
    stats = profile(dataset);
    renderOverview();
    el('source').textContent = dataset.sample ? 'SAMPLE DATASET · SYNTHETIC' : 'IMPORTED DATASET';
    el('name').textContent = dataset.name;
    el('shape').textContent = dataset.sample ? 'Explore a fictional retail business' + (history.length ? ' · Edited data' : '') : (history.length ? 'Updated working copy' : 'Your uploaded file');
    [['rows', dataset.rows.length], ['cols', dataset.columns.length], ['missing', stats.missing], ['duplicates', stats.duplicates]].forEach(([id, value]) => el(String(id)).textContent = fmt.format(Number(value)));
    table('profile-table', ['Column', 'Type', 'Unique', 'Missing', 'Completeness', 'Min', 'Max', 'Mean'], stats.columns.map(c => {
      const completeness = dataset.rows.length ? 100 * (1 - c.missing / dataset.rows.length) : 0;
      const wrap = document.createElement('span'), track = document.createElement('span'), fill = document.createElement('span');
      track.className = 'quality-track'; track.setAttribute('aria-hidden', 'true'); fill.style.width = completeness + '%'; track.append(fill); wrap.append(track, Math.round(completeness) + '%');
      return [c.name, c.kind, c.distinct, c.missing, wrap, num(c.min), num(c.max), num(c.mean)];
    }));
    preview();
    options('drop-col', [['-1','Any column'], ...colEntries()], fresh ? '-1' : undefined);
    options('fill-col', colEntries());
    options('rename-col', colEntries());
    if (fresh) {
      editor.value = 'SELECT * FROM data LIMIT 25;';
      select('template').value = '';
      select('chart-type').value = 'bar';
      select('chart-method').value = stats.columns.some(c => c.kind === 'Number') ? 'sum' : 'count';
    }
    el('schema').replaceChildren(...stats.columns.map(c => {
      const b = document.createElement('button'); b.type = 'button';
      const name = document.createElement('span'), kind = document.createElement('span');
      name.textContent = c.name; kind.textContent = c.kind; b.append(name, kind);
      b.addEventListener('click', () => { editor.setRangeText(quoteSql(c.name), editor.selectionStart, editor.selectionEnd, 'end'); editor.focus(); });
      return b;
    }));
    renderHistory(); chartControls(fresh); invalidateQuery();
    if (tab === 'chart' && advanced.open) renderChart();
  }
  function load(next: Dataset) {
    advanced.open = false;
    dataset = cloneDataset(next); original = cloneDataset(next); undo = []; history = []; page = 0;
    status('clean-status', 'No changes applied.'); renderDataset(true);
  }
  function clean(operation: () => Dataset, description: string) {
    try {
      const next = operation();
      if (JSON.stringify(next.columns) === JSON.stringify(dataset.columns) && JSON.stringify(next.rows) === JSON.stringify(dataset.rows)) { status('clean-status', 'No matching changes were needed.'); return; }
      undo.push(dataset); if (undo.length > 10) undo.shift();
      const removed = dataset.rows.length - next.rows.length;
      dataset = next; history.push(description + (removed > 0 ? ' · ' + removed + ' rows removed' : ''));
      page = 0; renderDataset(); status('clean-status', history.at(-1) || description, 'success');
    } catch (error) { status('clean-status', error instanceof Error ? error.message : String(error), 'error'); }
  }
  function stopImport() { importWorker?.terminate(); importWorker = null; window.clearTimeout(importTimer); button('choose').disabled = false; }
  function setSheets(next: Sheet[]) {
    sheets = next; options('sheet', sheets.map((s, i) => [String(i), s.label]), '0');
    el('sheet-wrap').hidden = sheets.length < 2;
  }
  function importFile(file: File) {
    stopImport();
    if (file.size > LIMITS.fileBytes || !/\.(csv|xlsx)$/i.test(file.name)) { status('message', 'Choose a CSV or XLSX file up to 10 MB.', 'error'); return; }
    status('message', 'Reading ' + file.name + ' locally…');
    button('choose').disabled = true;
    try {
      const worker = new Worker(new URL('./import-worker.ts', import.meta.url), { type: 'module' });
      importWorker = worker;
      worker.onmessage = event => {
        if (importWorker !== worker) return;
        stopImport(); const result = event.data;
        if (!result.ok) { status('message', result.error, 'error'); return; }
        setSheets(result.sheets); load(sheets[0].dataset);
        status('message', 'Imported ' + fmt.format(dataset.rows.length) + ' rows locally.', 'success');
      };
      worker.onerror = () => { if (importWorker === worker) { stopImport(); status('message', 'Unable to read this file. Check its format and try again.', 'error'); } };
      importTimer = window.setTimeout(() => { if (importWorker === worker) { stopImport(); status('message', 'Import timed out. Try a smaller file.', 'error'); } }, 20000);
      worker.postMessage({ file });
    } catch { stopImport(); status('message', 'Unable to start the local import.', 'error'); }
  }
  function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  const fileBase = () => dataset.sample ? 'sample-retail' : dataset.name.replace(/\.(csv|xlsx)\b/gi, '').replace(/[^\w.-]+/g, '-').slice(0, 80) || 'dataset';
  const downloadCSV = (result: Result, filename: string) => download(new Blob(['\uFEFF', csvText(result.columns, result.rows)], { type: 'text/csv;charset=utf-8' }), filename);
  function runQuery() {
    if (!editor.value.trim()) { status('sql-status', 'Enter a SQL query.', 'error'); return; }
    invalidateQuery(); status('sql-status', 'Running local SQLite query…');
    button('run').disabled = true; button('cancel-query').disabled = false;
    try {
      const worker = new Worker(new URL('./sql-worker.ts', import.meta.url), { type: 'module' }); sqlWorker = worker;
      worker.onmessage = event => {
        if (sqlWorker !== worker) return;
        stopQuery(); const result = event.data;
        if (!result.ok) { status('sql-status', result.error, 'error'); return; }
        queryResult = { columns: result.columns, rows: result.rows };
        table('query-table', result.columns, result.rows); button('export-query').disabled = false;
        status('sql-status', fmt.format(result.rows.length) + ' rows returned' + (result.truncated ? ' · capped at 1,000 rows' : '') + '.', 'success');
      };
      worker.onerror = () => { if (sqlWorker === worker) { stopQuery(); status('sql-status', 'SQLite could not start. Reload and try again.', 'error'); } };
      sqlTimer = window.setTimeout(() => { if (sqlWorker === worker) { stopQuery(); status('sql-status', 'Query timed out after 12 seconds.', 'error'); } }, 12000);
      worker.postMessage({ dataset, query: editor.value });
    } catch { stopQuery(); status('sql-status', 'Unable to start SQLite.', 'error'); }
  }
  function chartControls(fresh = false) {
    const scatter = select('chart-type').value === 'scatter';
    const numeric = colEntries().filter(([i]) => stats.columns[Number(i)].kind === 'Number');
    const grouping = scatter ? numeric : colEntries();
    const groupDefault = dataset.columns.indexOf('Region'), measureDefault = dataset.columns.indexOf('Revenue');
    options('chart-group', grouping, fresh ? String(groupDefault >= 0 ? groupDefault : grouping[0]?.[0] ?? '') : undefined);
    options('chart-measure', numeric, fresh ? String(measureDefault >= 0 ? measureDefault : numeric[0]?.[0] ?? '') : undefined);
    if (!scatter && !numeric.length) select('chart-method').value = 'count';
    select('chart-method').disabled = scatter || !numeric.length;
    select('chart-measure').disabled = !numeric.length || (!scatter && select('chart-method').value === 'count');
    el('chart-group-label').textContent = scatter ? 'X axis' : 'Group by';
    el('chart-measure-label').textContent = scatter ? 'Y axis' : 'Measure';
  }
  function renderChart() {
    chart?.destroy(); chart = null; chartResult = null; el('chart-table').replaceChildren();
    button('download-chart').disabled = true; button('export-chart').disabled = true;
    const type = select('chart-type').value as 'bar' | 'line' | 'scatter';
    const group = Number(select('chart-group').value), measure = Number(select('chart-measure').value);
    const method = select('chart-method').value as 'count' | 'sum' | 'average';
    let config: ChartConfiguration, label: string, note: string;
    if (type === 'scatter') {
      if (select('chart-group').disabled || select('chart-measure').disabled) { status('chart-status', 'A scatter plot requires numeric columns.', 'error'); return; }
      const pairs = dataset.rows.filter(row => typeof row[group] === 'number' && typeof row[measure] === 'number');
      const points = pairs.slice(0, 2000).map(row => ({ x: row[group] as number, y: row[measure] as number }));
      label = dataset.columns[measure] + ' by ' + dataset.columns[group];
      chartResult = { columns: [dataset.columns[group], dataset.columns[measure]], rows: points.map(p => [p.x, p.y]) };
      note = points.length + ' points' + (pairs.length > 2000 ? ' · first 2,000 complete pairs' : '');
      config = { type, data: { datasets: [{ label, data: points, backgroundColor: '#ff8798ac', pointRadius: 4 }] } };
    } else {
      if (method !== 'count' && select('chart-measure').disabled) { status('chart-status', 'Select a numeric measure or count rows.', 'error'); return; }
      const values = aggregate(dataset, group, measure, method);
      values.sort((a, b) => type === 'bar' ? b.value - a.value : a.label.localeCompare(b.label, undefined, { numeric: true }));
      const plotted = values.slice(0, 20);
      label = method === 'count' ? 'Count of rows' : (method === 'sum' ? 'Sum of ' : 'Average of ') + dataset.columns[measure];
      chartResult = { columns: [dataset.columns[group], label], rows: plotted.map(p => [p.label, p.value]) };
      note = plotted.length + ' groups' + (values.length > 20 ? ' · ' + (type === 'bar' ? 'top 20 by value' : 'first 20 in label order') : '');
      config = { type, data: { labels: plotted.map(p => p.label), datasets: [{ label, data: plotted.map(p => p.value), backgroundColor: type === 'bar' ? '#e96e84bd' : '#ff879821', borderColor: '#ff8798', borderRadius: 5, borderWidth: 2, fill: type === 'line', tension: .15, pointRadius: 4 }] } };
    }
    if (!chartResult.rows.length) { status('chart-status', 'No matching data to plot.', 'error'); return; }
    config.options = { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false }, title: { display: true, text: label, color: '#e9e4eb' } }, scales: { x: { ticks: { color: '#bcb6c0', maxTicksLimit: 12 }, grid: { color: '#ffffff0a' }, title: { display: type === 'scatter', text: dataset.columns[group], color: '#bcb6c0' } }, y: { beginAtZero: type === 'bar', ticks: { color: '#bcb6c0' }, grid: { color: '#ffffff12' }, title: { display: type === 'scatter', text: dataset.columns[measure], color: '#bcb6c0' } } } };
    config.plugins = [{ id: 'studioBackground', beforeDraw(instance) { const ctx = instance.ctx; ctx.save(); ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#101014'; ctx.fillRect(0, 0, instance.width, instance.height); ctx.restore(); } }];
    try {
      const canvas = el<HTMLCanvasElement>('chart'); canvas.setAttribute('aria-label', label);
      chart = new Chart(canvas, config);
      table('chart-table', chartResult.columns, chartResult.rows.slice(0, 100));
      status('chart-status', note + (chartResult.rows.length > 100 ? ' · table shows first 100; export includes all plotted points' : '') + '.', 'success');
      button('download-chart').disabled = false; button('export-chart').disabled = false;
    } catch (error) { status('chart-status', error instanceof Error ? error.message : 'Could not draw the chart.', 'error'); }
  }
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-studio-tab]'));
  function activate(next: string) {
    tab = next;
    tabs.forEach(b => { const active = b.dataset.studioTab === next; b.setAttribute('aria-selected', String(active)); b.tabIndex = active ? 0 : -1; });
    document.querySelectorAll<HTMLElement>('[data-studio-panel]').forEach(p => { p.hidden = p.dataset.studioPanel !== next; });
    if (next === 'chart') { chartControls(); renderChart(); }
  }
  advanced.addEventListener('toggle', () => { if (advanced.open && tab === 'chart') renderChart(); });
  tabs.forEach((b, i) => {
    b.addEventListener('click', () => activate(b.dataset.studioTab!));
    b.addEventListener('keydown', e => {
      const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
      if (j >= 0) { e.preventDefault(); tabs[j].focus(); activate(tabs[j].dataset.studioTab!); }
    });
  });
  on('choose', () => input('file').click());
  input('file').addEventListener('change', () => { const file = input('file').files?.[0]; input('file').value = ''; if (file) importFile(file); });
  el('drop').addEventListener('dragover', e => { e.preventDefault(); el('drop').classList.add('dragging'); });
  el('drop').addEventListener('dragleave', e => { if (!el('drop').contains(e.relatedTarget as Node)) el('drop').classList.remove('dragging'); });
  el('drop').addEventListener('drop', e => { e.preventDefault(); el('drop').classList.remove('dragging'); const file = e.dataTransfer?.files[0]; if (file) importFile(file); });
  on('sample', () => { stopImport(); setSheets([]); load(sampleDataset()); status('message', 'Sample report ready. Upload your own file to see new insights.', 'success'); });
  change('sheet', () => { const sheet = sheets[Number(select('sheet').value)]; if (sheet) { load(sheet.dataset); status('message', 'Loaded worksheet: ' + sheet.label + '. Previous working-copy changes cleared.', 'success'); } });
  on('prev', () => { if (page) { page--; preview(); } }); on('next', () => { page++; preview(); });
  on('dedupe', () => clean(() => removeDuplicates(dataset), 'Removed duplicate rows'));
  on('drop-missing', () => clean(() => dropMissing(dataset, Number(select('drop-col').value)), 'Dropped incomplete rows'));
  on('fill', () => clean(() => fillMissing(dataset, Number(select('fill-col').value), input('fill-value').value), 'Filled missing values in ' + dataset.columns[Number(select('fill-col').value)]));
  on('rename', () => clean(() => renameColumn(dataset, Number(select('rename-col').value), input('rename-value').value), 'Renamed column ' + dataset.columns[Number(select('rename-col').value)] + ' → ' + input('rename-value').value.trim()));
  on('trim', () => clean(() => trimText(dataset), 'Trimmed text whitespace'));
  on('undo', () => { const previous = undo.pop(); if (previous) { dataset = previous; history.pop(); page = 0; renderDataset(); status('clean-status', 'Last change undone.', 'success'); } });
  on('reset', () => { dataset = cloneDataset(original); history = []; undo = []; page = 0; renderDataset(true); status('clean-status', 'Original dataset restored.', 'success'); });
  on('export', () => downloadCSV(dataset, fileBase() + '-current.csv'));
  on('run', runQuery); on('cancel-query', () => stopQuery('Query cancelled.'));
  editor.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !button('run').disabled) { e.preventDefault(); runQuery(); } });
  change('template', () => {
    const choice = select('template').value, group = stats.columns.find(c => c.kind === 'Text' || c.kind === 'Date')?.name ?? dataset.columns[0];
    const measure = stats.columns.find(c => c.kind === 'Number')?.name;
    if (choice === 'preview') editor.value = 'SELECT * FROM data LIMIT 25;';
    else if (choice === 'count') editor.value = 'SELECT COUNT(*) AS row_count FROM data;';
    else if (choice === 'aggregate') editor.value = 'SELECT ' + quoteSql(group) + ', COUNT(*) AS records' + (measure ? ', ROUND(SUM(' + quoteSql(measure) + '), 2) AS total' : '') + '\nFROM data\nGROUP BY ' + quoteSql(group) + '\nORDER BY records DESC;';
    else if (choice === 'missing') editor.value = 'SELECT * FROM data\nWHERE ' + dataset.columns.map(c => quoteSql(c) + ' IS NULL').join(' OR ') + ';';
  });
  on('export-query', () => { if (queryResult) downloadCSV(queryResult, fileBase() + '-query.csv'); });
  ['chart-type','chart-group','chart-method','chart-measure'].forEach(id => change(id, () => { chartControls(); renderChart(); }));
  on('export-chart', () => { if (chartResult) downloadCSV(chartResult, fileBase() + '-chart.csv'); });
  on('download-chart', () => { if (chart) el<HTMLCanvasElement>('chart').toBlob(blob => { if (blob) download(blob, fileBase() + '-chart.png'); }, 'image/png'); });
  window.addEventListener('pagehide', () => { stopImport(); stopQuery(); });
  setSheets([]); renderDataset(true); status('message', 'Sample report ready. Upload your own file to see new insights.', 'success');
}
