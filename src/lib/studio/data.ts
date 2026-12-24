export type Cell = string | number | boolean | null;
export type ColumnKind = 'Number' | 'Date' | 'Boolean' | 'Text' | 'Empty';
export type Dataset = { columns: string[]; rows: Cell[][]; name: string; sample: boolean };
export const LIMITS = { fileBytes: 10 * 1024 * 1024, rows: 20000, columns: 100, cells: 500000, queryRows: 1000 };

export function isMissing(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}
function normalize(value: unknown): Cell {
  if (isMissing(value)) return null;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    const iso = value.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  return String(value);
}
function numericValue(value: Cell): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const s = value.trim();
  // Preserve identifiers such as 00125 instead of silently converting them.
  if (!/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$|^[+-]?\.\d+(?:[eE][+-]?\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && (Math.abs(n) < Number.MAX_SAFE_INTEGER || !Number.isInteger(n)) ? n : null;
}
function uniqueHeader(raw: unknown, index: number, used: Set<string>): string {
  const base = String(raw ?? '').trim() || 'Column_' + (index + 1);
  let name = base;
  let suffix = 2;
  while (used.has(name.toLowerCase())) name = base + '_' + suffix++;
  used.add(name.toLowerCase());
  return name;
}
export function makeDataset(table: unknown[][], name: string, sample = false): Dataset {
  if (!table.length) throw Error('The file is empty. Include a header row.');
  let width = table[0].length;
  for (const row of table) width = Math.max(width, row.length);
  if (!width) throw Error('No columns were found.');
  if (table.length - 1 > LIMITS.rows || width > LIMITS.columns || (table.length - 1) * width > LIMITS.cells) {
    throw Error('Dataset exceeds the local limit: 20,000 rows, 100 columns or 500,000 cells.');
  }
  const used = new Set<string>();
  const columns = Array.from({ length: width }, (_, i) => uniqueHeader(table[0][i], i, used));
  const rows = table.slice(1).map(row => Array.from({ length: width }, (_, i) => normalize(row[i])));
  // Numeric coercion only if every nonmissing value is a genuine number.
  columns.forEach((_, i) => {
    const values = rows.map(row => row[i]).filter(value => !isMissing(value));
    if (values.length && values.every(value => numericValue(value) !== null)) {
      rows.forEach(row => { if (!isMissing(row[i])) row[i] = numericValue(row[i]); });
    }
  });
  return { columns, rows, name, sample };
}
export function cloneDataset(dataset: Dataset): Dataset {
  return { ...dataset, columns: [...dataset.columns], rows: dataset.rows.map(row => [...row]) };
}
export function columnKind(dataset: Dataset, index: number): ColumnKind {
  const values = dataset.rows.map(row => row[index]).filter(value => !isMissing(value));
  if (!values.length) return 'Empty';
  if (values.every(value => typeof value === 'number')) return 'Number';
  if (values.every(value => typeof value === 'boolean')) return 'Boolean';
  if (values.every(value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/.test(value) && Number.isFinite(Date.parse(value)))) return 'Date';
  return 'Text';
}
export function rowKey(row: Cell[]): string { return JSON.stringify(row); }
export function duplicateCount(dataset: Dataset): number {
  const seen = new Set<string>();
  let count = 0;
  for (const row of dataset.rows) {
    const key = rowKey(row);
    if (seen.has(key)) count++;
    else seen.add(key);
  }
  return count;
}
export function profile(dataset: Dataset) {
  const columns = dataset.columns.map((name, index) => {
    const values = dataset.rows.map(row => row[index]);
    const present = values.filter(v => !isMissing(v));
    const numbers = present.filter((v): v is number => typeof v === 'number');
    const kind = columnKind(dataset, index);
    let min: number | null = null, max: number | null = null, mean: number | null = null;
    if (kind === 'Number' && numbers.length) {
      let sum = 0;
      for (const n of numbers) { min = min === null ? n : Math.min(min, n); max = max === null ? n : Math.max(max, n); sum += n; }
      mean = sum / numbers.length;
    }
    return { name, kind, missing: values.length - present.length, distinct: new Set(present.map(v => JSON.stringify(v))).size, min, max, mean };
  });
  return { columns, missing: columns.reduce((n, col) => n + col.missing, 0), duplicates: duplicateCount(dataset) };
}
export function removeDuplicates(dataset: Dataset): Dataset {
  const seen = new Set<string>();
  return { ...dataset, rows: dataset.rows.filter(row => {
    const key = rowKey(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }) };
}
export function dropMissing(dataset: Dataset, index: number): Dataset {
  return { ...dataset, rows: dataset.rows.filter(row => index < 0 ? row.every(v => !isMissing(v)) : !isMissing(row[index])) };
}
export function fillMissing(dataset: Dataset, index: number, raw: string): Dataset {
  if (!raw.trim()) throw Error('Enter a replacement value.');
  const kind = columnKind(dataset, index);
  let value: Cell = raw;
  if (kind === 'Number') {
    value = numericValue(raw);
    if (value === null) throw Error('Enter a valid number for this numeric column.');
  }
  if (kind === 'Boolean') {
    if (!/^(true|false)$/i.test(raw.trim())) throw Error('Enter true or false.');
    value = raw.trim().toLowerCase() === 'true';
  }
  return { ...dataset, rows: dataset.rows.map(row => row.map((cell, i) => i === index && isMissing(cell) ? value : cell)) };
}
export function trimText(dataset: Dataset): Dataset {
  return { ...dataset, rows: dataset.rows.map(row => row.map(value => typeof value === 'string' ? normalize(value.trim()) : value)) };
}
export function renameColumn(dataset: Dataset, index: number, next: string): Dataset {
  const name = next.trim();
  if (!name) throw Error('A column name cannot be empty.');
  if (dataset.columns.some((col, i) => i !== index && col.toLowerCase() === name.toLowerCase())) throw Error('That column name already exists.');
  return { ...dataset, columns: dataset.columns.map((col, i) => i === index ? name : col) };
}
export function sampleDataset(): Dataset {
  const table: unknown[][] = [['Month', 'Region', 'Category', 'Units', 'Revenue', 'Cost', 'Profit', 'Satisfaction']];
  const regions = ['Doha', 'Al Rayyan', 'Al Wakrah'];
  const categories = ['Electronics', 'Home', 'Accessories'];
  for (let month = 1; month <= 6; month++) for (let region = 0; region < 3; region++) for (let cat = 0; cat < 3; cat++) {
    const units = 18 + month * 4 + region * 7 + cat * 5;
    const revenue = units * [220, 145, 85][cat];
    const cost = Math.round(revenue * ([.71, .63, .56][cat] + region * .015));
    table.push([`2026-${String(month).padStart(2, '0')}-01`, regions[region], categories[cat], units, revenue, cost, revenue - cost, (month === 2 && cat === 1 && region === 0) || (month === 5 && cat === 2 && region === 2) ? null : 3.5 + ((month + cat + region) % 15) / 10]);
  }
  table.push([...table[7]]); // deliberate duplicate for the example quality workflow
  return makeDataset(table, 'Sample retail dataset (synthetic)', true);
}
export function quoteSql(name: string): string { return '"' + name.replace(/"/g, '""') + '"'; }
export function csvText(columns: string[], rows: Cell[][]): string {
  const encode = (value: Cell) => {
    let text = value === null ? '' : String(value);
    // Text starting with spreadsheet formula characters is escaped on export;
    // actual numeric values, including negative numbers, remain numeric.
    if (typeof value === 'string' && /^[\s]*[=+@\-]|^[\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return [columns.map(encode).join(','), ...rows.map(row => row.map(encode).join(','))].join('\r\n');
}
export function aggregate(dataset: Dataset, group: number, measure: number, method: 'count' | 'sum' | 'average') {
  const groups = new Map<string, { label: string; sum: number; count: number }>();
  for (const row of dataset.rows) {
    const value = row[group];
    const key = JSON.stringify(value);
    const label = isMissing(value) ? '(Missing)' : String(value);
    let entry = groups.get(key);
    if (!entry) { entry = { label, sum: 0, count: 0 }; groups.set(key, entry); }
    if (method === 'count') entry.count++;
    else if (typeof row[measure] === 'number') { entry.sum += row[measure] as number; entry.count++; }
  }
  return [...groups.values()].filter(g => method === 'count' || g.count > 0).map(g => ({ label: g.label, value: method === 'count' ? g.count : method === 'sum' ? g.sum : g.sum / g.count }));
}
