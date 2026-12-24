import Papa from 'papaparse';
import readExcelFile from 'read-excel-file/web-worker';
import { LIMITS, makeDataset, type Dataset } from './data';

self.onmessage = async event => {
  const file = event.data.file as File;
  try {
    if (!file || file.size > LIMITS.fileBytes) throw Error('Choose a CSV or XLSX file up to 10 MB.');
    let sheets: { label: string; dataset: Dataset }[] = [];
    if (/\.csv$/i.test(file.name)) {
      const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: 'greedy' });
      if (parsed.errors.some(error => error.type === 'Quotes')) throw Error('Invalid CSV: unmatched or malformed quotes.');
      sheets = [{ label: 'CSV data', dataset: makeDataset(parsed.data, file.name) }];
    } else if (/\.xlsx$/i.test(file.name)) {
      const workbook = await readExcelFile(await file.arrayBuffer());
      if (!workbook.length) throw Error('No worksheets were found in this workbook.');
      let totalCells = 0;
      for (const { sheet, data } of workbook) {
        if (!data.length || !data[0].length) continue;
        const dataset = makeDataset(data, file.name + ' · ' + sheet);
        totalCells += dataset.rows.length * dataset.columns.length;
        if (totalCells > LIMITS.cells) throw Error('Workbook exceeds the combined limit of 500,000 cells.');
        sheets.push({ label: sheet, dataset });
      }
      if (!sheets.length) throw Error('No non-empty worksheets were found.');
    } else throw Error('Unsupported file type. Use .csv or .xlsx (not legacy .xls).');
    self.postMessage({ ok: true, sheets });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
