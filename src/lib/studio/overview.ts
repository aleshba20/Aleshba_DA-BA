import { aggregate, isMissing, profile, type Dataset } from './data';

type Metric = { label: string; value: string; detail: string };
type OverviewChart = { title: string; note: string; type: 'bar' | 'line'; labels: string[]; values: number[]; measure: string };
export type Overview = { metrics: Metric[]; charts: OverviewChart[]; findings: { title: string; detail: string }[] };
const nf = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
const format = (n: number) => nf.format(n);
const short = (s: string, size = 85) => s.length > size ? s.slice(0, size - 1) + '…' : s;
const human = (s: string) => short(s.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim());
const key = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const isId = (s: string) => /\b(id|identifier|code|number|no|zip|postal|phone|sku|year|month|date|time|index)\b/.test(key(s));
const isNonAdditive = (s: string) => /\b(rate|ratio|percent|percentage|pct|price|rating|score|average|mean|margin|per|balance|unit price|unit cost)\b/.test(key(s)) || /%/.test(s);
function monthValue(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])(?:$|-\d{2}(?:T.*)?$)/.test(value)) return null;
  if (value.length > 7) {
    const date = Date.parse(value.length === 10 ? value + 'T00:00:00Z' : value);
    if (!Number.isFinite(date)) return null;
  }
  return value.slice(0, 7);
}
export function createOverview(dataset: Dataset, stats = profile(dataset)): Overview {
  const { rows, columns } = dataset;
  const count = rows.length, cells = count * columns.length;
  const complete = cells ? 100 * (cells - stats.missing) / cells : null;
  const metrics: Metric[] = [
    { label: 'Total records', value: format(count), detail: format(columns.length) + ' data fields' },
    { label: 'Data completeness', value: complete === null ? '—' : format(complete) + '%', detail: format(stats.missing) + ' empty cells' }
  ];
  const findings: Overview['findings'] = [], charts: OverviewChart[] = [];
  const candidates = stats.columns.map((c, i) => ({ ...c, i })).filter(c => c.kind === 'Number' && !isId(c.name));
  const additive = candidates.filter(c => !isNonAdditive(c.name) && /\b(revenue|sales|turnover|profit|cost|quantity|qty|units|expense|expenses|income|amount|total|spend|volume|count)\b/.test(key(c.name)));
  const ranked = additive.sort((a, b) => {
    const score = (s: string) => /\b(revenue|sales|turnover)\b/.test(key(s)) ? 0 : /\b(profit|income|amount|total)\b/.test(key(s)) ? 1 : 2;
    return score(a.name) - score(b.name) || a.i - b.i;
  });
  const selected = ranked[0] ?? candidates[0];
  const method = !selected ? 'count' : ranked.length ? 'sum' : 'average';
  const measure = selected ? human(selected.name) : 'Records';
  const label = method === 'count' ? 'Records' : method === 'sum' ? 'Total ' + measure : 'Average ' + measure;
  const values = selected ? rows.map(r => r[selected.i]).filter((v): v is number => typeof v === 'number') : [];
  const sum = values.reduce((a, b) => a + b, 0);
  if (selected && values.length && Number.isFinite(sum)) {
    metrics.push({ label, value: format(method === 'sum' ? sum : sum / values.length), detail: format(values.length) + ' recorded values' });
    const secondary = ranked.find(c => c.i !== selected.i && /\bprofit\b/.test(key(c.name)));
    if (method === 'sum' && secondary) {
      const v = rows.map(r => r[secondary.i]).filter((v): v is number => typeof v === 'number');
      const total = v.reduce((a, b) => a + b, 0);
      metrics.push({ label: 'Total ' + human(secondary.name), value: Number.isFinite(total) ? format(total) : '—', detail: format(v.length) + ' recorded values' });
    } else {
      metrics.push({ label: method === 'sum' ? 'Average ' + measure : 'Highest ' + measure, value: format(method === 'sum' ? sum / values.length : selected.max!), detail: 'Across non-empty values' });
    }
  } else {
    metrics.push({ label: 'Data fields', value: format(columns.length), detail: format(stats.columns.filter(c => c.kind === 'Number').length) + ' numeric fields' });
    metrics.push({ label: 'Duplicate records', value: format(stats.duplicates), detail: 'Exact matches' });
  }
  // Use the first appropriate date field, preferring an explicit month. ISO dates
  // are grouped by calendar month to keep long datasets readable.
  const timeCols = columns.map((name, i) => ({name, i})).filter(c => {
    const v = rows.map(r => r[c.i]).filter(v => !isMissing(v));
    return v.length && v.every(x => monthValue(x) !== null) && new Set(v.map(monthValue)).size > 1;
  }).sort((a, b) => Number(!/\bmonth\b/.test(key(a.name))) - Number(!/\bmonth\b/.test(key(b.name))));
  const time = timeCols[0];
  if (time) {
    const groups = new Map<string, { sum: number; count: number }>();
    for (const row of rows) {
      const month = monthValue(row[time.i]); if (!month) continue;
      const val = selected ? row[selected.i] : 1;
      if (typeof val !== 'number') continue;
      const g = groups.get(month) ?? {sum:0,count:0}; g.sum += val; g.count++; groups.set(month,g);
    }
    const valid = [...groups].sort(([a],[b]) => a.localeCompare(b)).map(([month,g]) => ({label:month,value:method === 'average' ? g.sum/g.count : g.sum})).filter(g => Number.isFinite(g.value));
    const plotted = valid.slice(-24);
    if (plotted.length > 1) {
      charts.push({ type: 'line', title: label + ' over time', note: 'Monthly values · ' + plotted.length + ' observed months' + (valid.length > 24 ? ' · most recent 24' : ''), labels: plotted.map(g => g.label), values: plotted.map(g => g.value), measure: label });
      const first = plotted[0], last = plotted.at(-1)!;
      const diff = last.value - first.value;
      const direction = diff > 0 ? 'increased' : diff < 0 ? 'decreased' : 'was unchanged';
      const change = first.value > 0 && diff !== 0 ? ' by ' + format(Math.abs(diff / first.value * 100)) + '%' : '';
      findings.push({ title: 'Change over time', detail: label + ' ' + direction + change + ' from ' + format(first.value) + ' in ' + first.label + ' to ' + format(last.value) + ' in ' + last.label + '.' });
    }
  }
  // Prefer small categorical dimensions such as region/category; avoid identifiers.
  const dimensions = stats.columns.map((c,i) => ({...c,i})).filter(c => (c.kind === 'Text' || c.kind === 'Boolean') && c.i !== time?.i && !isId(c.name) && c.distinct > 1 && c.distinct <= 30).sort((a,b) => {
    const score = (s: string) => /\b(region|location|country|city|category|department|sector|channel|type|group|status)\b/.test(key(s)) ? 0 : 1;
    return score(a.name) - score(b.name) || a.i - b.i;
  });
  for (const dimension of dimensions.slice(0, 2-charts.length)) {
    const groups = aggregate(dataset, dimension.i, selected?.i ?? 0, method).filter(g => Number.isFinite(g.value)).sort((a,b) => b.value-a.value);
    const top = groups.slice(0,8);
    if (!top.length) continue;
    charts.push({type:'bar', title: label + ' by ' + human(dimension.name), note: groups.length > top.length ? 'Top ' + top.length + ' of ' + groups.length + ' groups' : top.length + ' groups · highest to lowest', labels: top.map(g => short(g.label,55)), values:top.map(g => g.value),measure:label});
    const leader = top[0];
    if (leader.label !== '(Missing)') {
      findings.push({title: 'Highest ' + human(dimension.name).toLowerCase(), detail: short(leader.label,75) + ' has the highest ' + label.toLowerCase() + ' (' + format(leader.value) + ') among the ' + groups.length + ' groups.'});
    }
  }
  // Fallback for datasets with no dates or categories: distribution of a
  // genuine numeric measurement or field completeness (never fake a trend).
  if (charts.length < 2 && selected && values.length && selected.min !== null && selected.max !== null && selected.max > selected.min) {
    const min = selected.min, max = selected.max, width = (max-min)/8;
    if (Number.isFinite(width) && width > 0) {
      const frequencies = Array(8).fill(0);
      values.forEach(v => {frequencies[Math.max(0,Math.min(7,Math.floor((v-min)/width)))]++;});
      charts.push({type:'bar',title:measure + ' distribution',note:'Number of records in each value range',labels:frequencies.map((_,i) => format(min+i*width) + '–' + format(i===7?max:min+(i+1)*width)),values:frequencies,measure:'Records'});
      findings.push({title:'Value range',detail: measure + ' ranges from ' + format(min) + ' to ' + format(max) + ' across ' + format(values.length) + ' recorded values.'});
    }
  }
  if (charts.length < 2 && count && columns.length) {
    const quality = stats.columns.map((c,i) => ({ label:human(columns[i]),value:100 * (1-c.missing/count) })).sort((a,b)=>a.value-b.value).slice(0,8);
    charts.push({type:'bar',title:'Completeness by field',note:'Percentage of filled cells' + (columns.length > quality.length ? ' · 8 least complete fields' : ''),labels:quality.map(g=>g.label),values:quality.map(g=>g.value),measure:'Completeness (%)'});
  }
  findings.push({ title: 'Data quality', detail: !count ? 'This file contains headers but no data records.' : (stats.missing || stats.duplicates ? format(stats.missing) + ' empty cells and ' + format(stats.duplicates) + ' exact duplicate records were found. Review them before drawing conclusions.' : 'No missing cells or exactly duplicated records were detected.') });
  return {metrics,charts,findings:findings.slice(0,4)};
}
