// 用 PGlite（瀏覽器版 Postgres）檢查 migration 語法；auth、storage 先建假的
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
const db = new PGlite();
await db.exec(`create schema auth; create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql as 'select null::uuid';
  create schema storage; create table storage.buckets(id text primary key, name text, public boolean);`).catch(e => { console.log('stub', e.message); });
for (const f of fs.readdirSync('supabase/migrations').sort()) {
  const sql = fs.readFileSync('supabase/migrations/' + f, 'utf8');
  try { await db.exec(sql); } catch (e) { console.log('FAIL', f, e.message, e.position ? sql.slice(Math.max(0, e.position - 200), +e.position + 50) : ''); process.exit(1); }
  console.log('OK', f);
}
const r = await db.query(`select count(*)::int n from information_schema.tables where table_schema='public'`);
console.log('tables', r.rows[0].n);
