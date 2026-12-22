// Составитель приказов — база данных (SQLite, встроена в Node.js).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, login TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL,
  sections TEXT NOT NULL DEFAULT '[]', pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orders(
  id TEXT PRIMARY KEY, type TEXT NOT NULL, cat TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
  number TEXT NOT NULL DEFAULT '', year INTEGER NOT NULL DEFAULT 0, date TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '', who TEXT NOT NULL DEFAULT '', search TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL, html TEXT NOT NULL DEFAULT '', rev INTEGER NOT NULL DEFAULT 1,
  author INTEGER NOT NULL REFERENCES users(id), comment TEXT NOT NULL DEFAULT '',
  signed_at TEXT NOT NULL DEFAULT '', annulled_by TEXT NOT NULL DEFAULT '',
  scan_name TEXT NOT NULL DEFAULT '', scan_type TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS orders_number ON orders(cat, year, number) WHERE status = 'signed';
CREATE INDEX IF NOT EXISTS orders_list ON orders(updated);
CREATE TABLE IF NOT EXISTS students(
  id INTEGER PRIMARY KEY, code TEXT NOT NULL DEFAULT '', fio TEXT NOT NULL, fio_lc TEXT NOT NULL,
  g TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT '', course TEXT NOT NULL DEFAULT '',
  grp TEXT NOT NULL DEFAULT '', program TEXT NOT NULL DEFAULT '', form TEXT NOT NULL DEFAULT '',
  funding TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active',
  until TEXT NOT NULL DEFAULT '', updated TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS students_fio ON students(fio_lc);
CREATE UNIQUE INDEX IF NOT EXISTS students_code ON students(code) WHERE code <> '';
CREATE TABLE IF NOT EXISTS order_students(order_id TEXT NOT NULL, student_id INTEGER NOT NULL, PRIMARY KEY(order_id, student_id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS order_students_s ON order_students(student_id);
CREATE TABLE IF NOT EXISTS student_events(
  id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL, order_id TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL, who TEXT NOT NULL, before TEXT NOT NULL DEFAULT '', after TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS student_events_s ON student_events(student_id);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL, user_id INTEGER, who TEXT NOT NULL,
  action TEXT NOT NULL, entity TEXT NOT NULL DEFAULT '', info TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS audit_e ON audit(entity);
`;

export function openDb(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'scans'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'prikazy.db'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(SCHEMA);
  const cache = new Map();
  const prep = sql => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  let depth = 0;
  return {
    get: (sql, ...a) => prep(sql).get(...a),
    all: (sql, ...a) => prep(sql).all(...a),
    run: (sql, ...a) => prep(sql).run(...a),
    // Всё или ничего: при ошибке внутри изменения откатываются.
    tx(fn) {
      if (depth) return fn();
      db.exec('BEGIN IMMEDIATE'); depth = 1;
      try { const r = fn(); db.exec('COMMIT'); return r; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      finally { depth = 0; }
    },
    // Согласованная копия базы одним файлом.
    copyTo(file) { fs.rmSync(file, { force: true }); db.prepare('VACUUM INTO ?').run(file); },
    close() { cache.clear(); db.close(); }
  };
}

// Ежедневная копия, хранятся последние 30.
export function dailyBackup(db, dataDir) {
  const dir = path.join(dataDir, 'backups'), d = new Date();
  const name = `prikazy-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.db`;
  if (!fs.existsSync(path.join(dir, name))) db.copyTo(path.join(dir, name));
  const old = fs.readdirSync(dir).filter(f => /^prikazy-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -30);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
}
