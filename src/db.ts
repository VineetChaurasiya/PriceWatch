import { createClient } from '@libsql/client';

const url = process.env.TURSO_DATABASE_URL || 'file:monitors.sqlite';
const authToken = process.env.TURSO_AUTH_TOKEN;

const db = createClient({
  url,
  authToken,
  intMode: 'number'
});

export async function initDb() {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS monitors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      target_price REAL,
      check_availability INTEGER DEFAULT 0,
      current_price REAL,
      is_available INTEGER DEFAULT 0,
      status TEXT DEFAULT 'active', -- active, alerted, paused
      last_checked DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      notify_push INTEGER DEFAULT 0,
      email TEXT
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      monitor_id INTEGER,
      message TEXT NOT NULL,
      is_read INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(monitor_id) REFERENCES monitors(id)
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS monitor_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      monitor_id INTEGER,
      price REAL,
      is_available INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(monitor_id) REFERENCES monitors(id)
    );
  `);

  try {
    await db.execute('ALTER TABLE monitors ADD COLUMN notify_push INTEGER DEFAULT 0;');
  } catch (e) {
    // Column might already exist
  }

  try {
    await db.execute('ALTER TABLE monitors ADD COLUMN email TEXT;');
  } catch (e) {
    // Column might already exist
  }
}

export default db;
