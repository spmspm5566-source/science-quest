// 測試用：PGlite（記憶體中的 Postgres）實作同一個 Db 介面，套用正式的 migration SQL
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DuplicateError, isOp, type Db, type Row, type Where } from '../../supabase/functions/_shared/db.ts';

// 用 import.meta.url：vitest 和原生 Node（本機假資料伺服器）都能用
const MIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../supabase/migrations');

export async function newPg() {
  const pg = new PGlite();
  await pg.exec(`create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as 'select null::uuid';
    create schema storage; create table storage.buckets(id text primary key, name text, public boolean);`);
  for (const f of fs.readdirSync(MIG).sort()) await pg.exec(fs.readFileSync(path.join(MIG, f), 'utf8'));
  return pg;
}

const id = (s: string) => '"' + s.replace(/"/g, '""') + '"';

export function pgliteDb(pg: PGlite): Db {
  const cols: Record<string, Record<string, string>> = {};
  async function types(table: string) {
    if (!cols[table]) {
      const r = await pg.query<{ column_name: string; data_type: string }>(
        `select column_name, data_type from information_schema.columns where table_schema='public' and table_name=$1`, [table]);
      cols[table] = Object.fromEntries(r.rows.map(x => [x.column_name, x.data_type]));
    }
    return cols[table];
  }
  const val = (t: string, v: unknown) => (t === 'jsonb' && v !== null && v !== undefined ? JSON.stringify(v) : v);
  function where(w: Where = {}, params: unknown[], ty: Record<string, string>) {
    const parts = Object.entries(w).map(([k, v]) => {
      if (v === null) return id(k) + ' is null';
      if (isOp(v)) {
        const c: string[] = [];
        if ('gte' in v) { params.push(v.gte); c.push(id(k) + ' >= $' + params.length); }
        if ('neq' in v) { params.push(v.neq); c.push(id(k) + ' <> $' + params.length); }
        return c.join(' and ');
      }
      if (Array.isArray(v)) { if (!v.length) return 'false'; params.push(v); return id(k) + ' = any($' + params.length + ')'; }
      params.push(val(ty[k], v)); return id(k) + ' = $' + params.length;
    });
    return parts.length ? ' where ' + parts.join(' and ') : '';
  }
  const run = async (sql: string, params: unknown[]) => {
    try { return await pg.query<Row>(sql, params); } catch (e: any) {
      if (e.code === '23505') throw new DuplicateError(e.message);
      throw e;
    }
  };
  const fix = (rows: Row[]) => rows.map(r => {
    const o: Row = {};
    for (const [k, v] of Object.entries(r)) o[k] = v instanceof Date ? v.toISOString() : v;
    return o;
  });
  async function insertSql(table: string, rows: Row[], tail: (keys: string[]) => string) {
    const ty = await types(table);
    for (const r of rows) {
      const keys = Object.keys(r).filter(k => r[k] !== undefined);
      const params = keys.map(k => val(ty[k], r[k]));
      await run(`insert into ${id(table)} (${keys.map(id).join(',')}) values (${keys.map((_, i) => '$' + (i + 1)).join(',')})${tail(keys)}`, params);
    }
  }
  return {
    async select(table, w = {}, opts = {}) {
      const ty = await types(table), params: unknown[] = [];
      let sql = `select ${opts.columns ? opts.columns.split(',').map(c => id(c.trim())).join(',') : '*'} from ${id(table)}` + where(w, params, ty);
      if (opts.order?.length) sql += ' order by ' + opts.order.map(([c, d]) => id(c) + ' ' + d).join(',');
      if (opts.limit) sql += ' limit ' + opts.limit;
      return fix((await run(sql, params)).rows) as any;
    },
    async insert(table, rows) { await insertSql(table, rows, () => ''); },
    async upsert(table, rows, conflict) {
      await insertSql(table, rows, keys => {
        const set = keys.filter(k => !conflict.includes(k));
        return ` on conflict (${conflict.map(id).join(',')}) do ` + (set.length ? 'update set ' + set.map(k => id(k) + '=excluded.' + id(k)).join(',') : 'nothing');
      });
    },
    async update(table, w, patch) {
      const ty = await types(table), params: unknown[] = [];
      const set = Object.entries(patch).map(([k, v]) => { params.push(val(ty[k], v)); return id(k) + '=$' + params.length; }).join(',');
      return (await run(`update ${id(table)} set ${set}` + where(w, params, ty) + ' returning 1', params)).rows.length;
    },
    async delete(table, w) {
      const ty = await types(table), params: unknown[] = [];
      return fix((await run(`delete from ${id(table)}` + where(w, params, ty) + ' returning *', params)).rows);
    },
  };
}
