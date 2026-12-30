import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

// Each entry runs once, in order. Never edit a released entry: add a new one.
const MIGRATIONS = [
  `CREATE TABLE organisation (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL) STRICT;
   CREATE TABLE users (
     id INTEGER PRIMARY KEY,
     email TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     role TEXT NOT NULL CHECK (role IN ('staff','technician','admin')),
     password_hash TEXT,
     active INTEGER NOT NULL DEFAULT 1
   ) STRICT;
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id),
     expires_at INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE password_links (
     user_id INTEGER PRIMARY KEY REFERENCES users(id),
     token_hash TEXT NOT NULL UNIQUE,
     expires_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE locations (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE) STRICT;
   CREATE TABLE devices (
     id INTEGER PRIMARY KEY,
     code TEXT NOT NULL UNIQUE,
     inventory_no TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     manufacturer TEXT NOT NULL,
     model TEXT NOT NULL,
     serial TEXT NOT NULL,
     location_id INTEGER NOT NULL REFERENCES locations(id),
     purchased_on TEXT,
     notes TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'in_use' CHECK (status IN ('in_use','out_of_service','retired')),
     version INTEGER NOT NULL DEFAULT 1
   ) STRICT;
   CREATE INDEX devices_location ON devices(location_id);
   CREATE INDEX devices_status ON devices(status);
   CREATE TABLE plans (
     device_id INTEGER NOT NULL REFERENCES devices(id),
     kind TEXT NOT NULL CHECK (kind IN ('STK','MTK','DGUV','service')),
     interval_months INTEGER NOT NULL CHECK (interval_months BETWEEN 1 AND 120),
     next_due_on TEXT NOT NULL,
     PRIMARY KEY (device_id, kind)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX plans_due ON plans(next_due_on);
   CREATE TABLE inspections (
     id INTEGER PRIMARY KEY,
     device_id INTEGER NOT NULL REFERENCES devices(id),
     kind TEXT NOT NULL CHECK (kind IN ('STK','MTK','DGUV','service')),
     performed_on TEXT NOT NULL,
     passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
     note TEXT NOT NULL,
     user_id INTEGER NOT NULL REFERENCES users(id)
   ) STRICT;
   CREATE INDEX inspections_device ON inspections(device_id, kind, performed_on);
   CREATE INDEX inspections_date ON inspections(performed_on);
   CREATE TABLE faults (
     id INTEGER PRIMARY KEY,
     device_id INTEGER NOT NULL REFERENCES devices(id),
     title TEXT NOT NULL,
     description TEXT NOT NULL,
     severity TEXT NOT NULL CHECK (severity IN ('safety','limited','minor')),
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
     reporter_id INTEGER NOT NULL REFERENCES users(id),
     assignee_id INTEGER REFERENCES users(id),
     created_at INTEGER NOT NULL,
     resolved_at INTEGER,
     resolution TEXT NOT NULL DEFAULT ''
   ) STRICT;
   CREATE INDEX faults_device ON faults(device_id, status);
   CREATE INDEX faults_status ON faults(status, created_at);
   CREATE TABLE history (
     id INTEGER PRIMARY KEY,
     device_id INTEGER NOT NULL REFERENCES devices(id),
     user_id INTEGER NOT NULL REFERENCES users(id),
     at INTEGER NOT NULL,
     text TEXT NOT NULL
   ) STRICT;
   CREATE INDEX history_device ON history(device_id, id);
   CREATE TRIGGER history_no_update BEFORE UPDATE ON history BEGIN SELECT RAISE(ABORT, 'history is permanent'); END;
   CREATE TRIGGER history_no_delete BEFORE DELETE ON history BEGIN SELECT RAISE(ABORT, 'history is permanent'); END;
   CREATE TRIGGER inspections_no_update BEFORE UPDATE ON inspections BEGIN SELECT RAISE(ABORT, 'inspections are permanent'); END;
   CREATE TRIGGER inspections_no_delete BEFORE DELETE ON inspections BEGIN SELECT RAISE(ABORT, 'inspections are permanent'); END;
   CREATE TRIGGER devices_no_delete BEFORE DELETE ON devices BEGIN SELECT RAISE(ABORT, 'devices are retired, not deleted'); END;`,
];

type Values = SQLInputValue[];

/** A thin layer over SQLite that reuses prepared statements. */
export class Database {
  readonly raw: DatabaseSync;
  #statements = new Map<string, StatementSync>();

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.raw = new DatabaseSync(path);
    this.raw.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;");
    this.transaction(() => {
      const { user_version: version } = this.raw.prepare("PRAGMA user_version").get() as { user_version: number };
      if (version > MIGRATIONS.length) throw new Error("The database was created by a newer version of this app");
      for (const sql of MIGRATIONS.slice(version)) this.raw.exec(sql);
      this.raw.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
    });
  }
  #prepare(sql: string) {
    let statement = this.#statements.get(sql);
    if (!statement) this.#statements.set(sql, statement = this.raw.prepare(sql));
    return statement;
  }
  all<T>(sql: string, ...values: Values) { return this.#prepare(sql).all(...values) as T[]; }
  get<T>(sql: string, ...values: Values) { return this.#prepare(sql).get(...values) as T | undefined; }
  count(sql: string, ...values: Values) { return this.get<{ n: number }>(sql, ...values)!.n; }
  run(sql: string, ...values: Values) {
    const r = this.#prepare(sql).run(...values);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }
  /** Runs synchronous work atomically. */
  transaction<T>(work: () => T): T {
    this.raw.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.raw.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.raw.isTransaction) this.raw.exec("ROLLBACK");
      throw error;
    }
  }
  close() { this.#statements.clear(); this.raw.close(); }
}
