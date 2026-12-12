// 資料存取介面：Edge Function 用 Supabase（PostgREST），測試用 PGlite（同一份資料表 SQL）。
// 條件只支援「等於」與「在清單中」（值是陣列）、null（is null）、{ gte: 值 }（大於等於）、{ neq: 值 }（不等於），
// 夠 API 使用，也容易在兩邊實作得一模一樣。

export type Where = Record<string, unknown>;
export const isOp = (v: unknown): v is { gte?: unknown; neq?: unknown } =>
  !!v && typeof v === 'object' && !Array.isArray(v) && ('gte' in (v as object) || 'neq' in (v as object));
export type Row = Record<string, any>;
export interface SelectOpts { order?: [string, 'asc' | 'desc'][]; limit?: number; columns?: string }

export interface Db {
  select<T = Row>(table: string, where?: Where, opts?: SelectOpts): Promise<T[]>;
  insert(table: string, rows: Row[]): Promise<void>;
  /** 主鍵／唯一鍵相同就更新 */
  upsert(table: string, rows: Row[], conflict: string[]): Promise<void>;
  /** 回傳更新的筆數 */
  update(table: string, where: Where, patch: Row): Promise<number>;
  /** 回傳被刪除的資料（交卷時用「刪得到」判斷這份卷還沒交過） */
  delete(table: string, where: Where): Promise<Row[]>;
}

/** insert 撞到主鍵或唯一鍵時丟這個錯誤（重複交卷、同時開卷用來判斷） */
export class DuplicateError extends Error {}

const PAGE = 1000;   // PostgREST 一次最多回 1000 筆

/** Supabase 版：client＝用 secret key 建立的 supabase-js client（繞過 RLS，只在伺服器端用） */
export function supabaseDb(client: any): Db {
  const apply = (q: any, where: Where = {}) => {
    for (const [k, v] of Object.entries(where)) {
      if (v === null) q = q.is(k, null);
      else if (isOp(v)) { if ('gte' in v) q = q.gte(k, v.gte); if ('neq' in v) q = q.neq(k, v.neq); }
      else if (Array.isArray(v)) q = q.in(k, v);
      else q = q.eq(k, v);
    }
    return q;
  };
  const fail = (error: any, what: string) => {
    if (!error) return;
    if (error.code === '23505') throw new DuplicateError(error.message);
    throw new Error(what + '：' + error.message);
  };
  return {
    async select(table, where = {}, opts = {}) {
      if (Object.values(where).some(v => Array.isArray(v) && !v.length)) return [];
      const out: any[] = [];
      for (let from = 0; ; from += PAGE) {
        let q = apply(client.from(table).select(opts.columns || '*'), where);
        for (const [col, dir] of opts.order || []) q = q.order(col, { ascending: dir === 'asc' });
        const to = opts.limit ? Math.min(from + PAGE, opts.limit) - 1 : from + PAGE - 1;
        const { data, error } = await q.range(from, to);
        fail(error, '讀取 ' + table);
        out.push(...data);
        if (data.length < to - from + 1 || (opts.limit && out.length >= opts.limit)) break;
      }
      return out;
    },
    async insert(table, rows) {
      if (!rows.length) return;
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await client.from(table).insert(rows.slice(i, i + 500));
        fail(error, '寫入 ' + table);
      }
    },
    async upsert(table, rows, conflict) {
      if (!rows.length) return;
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await client.from(table).upsert(rows.slice(i, i + 500), { onConflict: conflict.join(',') });
        fail(error, '寫入 ' + table);
      }
    },
    async update(table, where, patch) {
      const { data, error } = await apply(client.from(table).update(patch), where).select();
      fail(error, '更新 ' + table);
      return data.length;
    },
    async delete(table, where) {
      const { data, error } = await apply(client.from(table).delete(), where).select();
      fail(error, '刪除 ' + table);
      return data;
    },
  };
}
