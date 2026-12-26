import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const configuredPath = process.env.DB_PATH || './database/meridian_erp.db';
export const dbPath = path.resolve(process.cwd(), configuredPath);
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

export function initializeSchema(): void {
  const schemaPath = path.resolve(process.cwd(), 'database/schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schemaSql);

  // Safe lightweight migrations if an older DB file already exists
  const ensureColumn = (table: string, col: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
    }
  };
  ensureColumn('companies', 'workspace_type', `TEXT NOT NULL DEFAULT 'standard'`);
  ensureColumn('sales_orders', 'source_doc_id', `TEXT REFERENCES sales_orders(id)`);
  ensureColumn('purchase_orders', 'source_doc_id', `TEXT REFERENCES purchase_orders(id)`);
  checkpointDatabase();
}

export function checkpointDatabase(): void {
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // Non-fatal if another connection is momentarily busy
  }
}

export function checkDatabaseIntegrity(): string {
  try {
    const row = db.pragma('integrity_check', { simple: true });
    return String(row);
  } catch {
    return 'unknown';
  }
}

