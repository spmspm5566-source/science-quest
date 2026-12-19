// 密室逃脫的本機假資料伺服器：PGlite 套正式 migration、匯入專案外的真實題庫與名單，跑同一份 escape handle()。
// 用法（在 新版 資料夾）：node scripts/escape-mock.ts [密室網頁資料夾]，再開 http://localhost:5180/
// 題庫、名單、圖片都從 ../系統/部署資料 讀，只在自己電腦上用。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { newPg, pgliteDb } from '../tests/api/pgliteDb.ts';
import { importAll, type ImportData } from './import-lib.ts';
import { handle, type Call } from '../supabase/functions/escape/handler.ts';
import type { Db } from '../supabase/functions/_shared/db.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.resolve(ROOT, '../系統/部署資料/新版匯入');
const IMG = path.resolve(ROOT, '../系統/部署資料/images');
const WEB = path.resolve(process.argv[2] || 'F:/自然密室逃脫系統');
const PORT = Number(process.env.PORT || 5180);
const DOMAIN = 'school.test';
const TEACHER = 'teacher@' + DOMAIN;
const ACCOUNTS = [
  { email: TEACHER, label: '老師' },
  { email: 's1@' + DOMAIN, label: '303 班 1 號' },
  { email: 's2@' + DOMAIN, label: '303 班 2 號' },
  { email: 's3@' + DOMAIN, label: '303 班 3 號' },
  { email: 'new@' + DOMAIN, label: '還沒綁定的新學生' },
];

let db: Db;
const images = async (names: string[]) => Object.fromEntries(names.map(n => [n, '/__mock/img/' + encodeURIComponent(n)]));

async function init() {
  const t0 = Date.now();
  db = pgliteDb(await newPg());
  const read = (n: string) => JSON.parse(fs.readFileSync(path.join(DATA, n + '.json'), 'utf8'));
  const data: ImportData = {
    units: read('units'), unit_stages: read('unit_stages'), review_members: read('review_members'),
    concepts: read('concepts'), misconceptions: read('misconceptions'),
    questions: read('questions'), question_templates: read('question_templates'), roster: read('roster'),
  };
  const orgId = await importAll(db, data, { name: '測試國中', domain: DOMAIN, ownerEmail: TEACHER, ownerName: '測試老師' });
  for (const seat of ['1', '2', '3']) await db.update('roster', { org_id: orgId, cls: '303', seat, graduated: '' }, { email: 's' + seat + '@' + DOMAIN });
  console.log('[escape-mock] 題庫 ' + data.questions.length + ' 題就緒（' + Math.round((Date.now() - t0) / 1000) + ' 秒）');
}

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif' };
const ready = init();

http.createServer(async (req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  try {
    if (url === '/__mock/escape' && req.method === 'POST') {
      await ready;
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const { email, call } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const out = await handle({ db, now: Date.now(), images }, String(email || ''), call as Call);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify(out));
    }
    if (url === '/__mock/accounts') { res.setHeader('Content-Type', 'application/json; charset=utf-8'); return res.end(JSON.stringify(ACCOUNTS)); }
    if (url === '/config.js') { res.setHeader('Content-Type', MIME['.js']); return res.end('window.ESC_CONFIG={mock:true};'); }
    if (url.startsWith('/__mock/img/')) {
      const f = path.resolve(IMG, url.slice('/__mock/img/'.length));
      if (path.dirname(f) !== IMG || !fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
      res.setHeader('Content-Type', MIME[path.extname(f).toLowerCase()] || 'image/jpeg');
      return fs.createReadStream(f).pipe(res);
    }
    const f = path.resolve(WEB, '.' + (url === '/' ? '/index.html' : url));
    if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('Content-Type', MIME[path.extname(f).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    res.statusCode = 500;
    res.end(JSON.stringify({ ok: false, error: '假資料伺服器錯誤：' + (e instanceof Error ? e.message : String(e)) }));
  }
}).listen(PORT, () => console.log('[escape-mock] http://localhost:' + PORT + '/  （網頁：' + WEB + '）'));
