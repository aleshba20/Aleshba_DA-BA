import initSqlJs from 'sql.js/dist/sql-wasm-browser.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { columnKind, LIMITS, quoteSql, type Dataset, type Cell } from './data';

let engine: ReturnType<typeof initSqlJs> | null = null;
self.onmessage = async event => {
  const { dataset, query } = event.data as { dataset: Dataset; query: string };
  let db: any = null;
  let stmt: any = null;
  try {
    if (!/^\s*(SELECT\b|WITH\b|EXPLAIN\s+QUERY\s+PLAN\b)/i.test(query)) throw Error('Enter one read-only SELECT, WITH or EXPLAIN QUERY PLAN statement.');
    engine ||= initSqlJs({ locateFile: () => wasmUrl });
    const SQL = await engine;
    db = new SQL.Database();
    db.run('CREATE TABLE data (' + dataset.columns.map((name, i) => quoteSql(name) + ' ' + (columnKind(dataset, i) === 'Number' ? 'REAL' : columnKind(dataset, i) === 'Boolean' ? 'INTEGER' : 'TEXT')).join(', ') + ')');
    const insert = db.prepare('INSERT INTO data VALUES (' + dataset.columns.map(() => '?').join(',') + ')');
    try {
      db.run('BEGIN');
      for (const row of dataset.rows) insert.run(row.map(value => typeof value === 'boolean' ? Number(value) : value));
      db.run('COMMIT');
    } finally { insert.free(); }
    db.run('PRAGMA query_only = ON');
    stmt = db.prepare(query);
    const columns = stmt.getColumnNames() as string[];
    if (!columns.length) throw Error('The statement must return a result table.');
    if (columns.length > LIMITS.columns) throw Error('The result has too many columns (maximum 100).');
    const rows: Cell[][] = [];
    let truncated = false;
    while (stmt.step()) {
      if (rows.length >= LIMITS.queryRows) { truncated = true; break; }
      rows.push(stmt.get().map((value: any) => value instanceof Uint8Array ? '[BLOB: ' + value.length + ' bytes]' : typeof value === 'string' && value.length > 10000 ? value.slice(0, 10000) + '…' : value));
    }
    self.postMessage({ ok: true, columns, rows, truncated });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  } finally {
    stmt?.free();
    db?.close();
  }
};
