// 匯入題庫、名單、圖片到 Supabase。金鑰只從環境變數讀，不寫進檔案、不放進 GitHub。
//
// 用法（在 新版 資料夾，PowerShell）：
//   $env:SUPABASE_SECRET_KEY = "<到 Supabase 後台 API Keys 複製 secret key，不要貼給任何人>"
//   node scripts/import.ts --owner 老師的學校email [--images] [--only-images]
//
// --images       同時上傳圖片（約 1,260 張，第一次要上傳；之後只有新增圖片時才需要）
// --only-images  只上傳圖片
// 專案網址從 .env.local 的 VITE_SUPABASE_URL 讀。
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';
import { supabaseDb } from '../supabase/functions/_shared/db.ts';
import { imageKey } from '../supabase/functions/_shared/imageKey.ts';
import { importAll, type ImportData } from './import-lib.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.resolve(ROOT, '../系統/部署資料/新版匯入');
const IMAGES = path.resolve(ROOT, '../系統/部署資料/images');
const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };

const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)
  .map(l => l.match(/^\s*([\w]+)\s*=\s*(.*)\s*$/)).filter(Boolean).map(m => [m![1], m![2]]));
const url = env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url) throw new Error('.env.local 沒有 VITE_SUPABASE_URL');
if (!key) throw new Error('請先在 PowerShell 設定 $env:SUPABASE_SECRET_KEY（Supabase 後台 → Project Settings → API Keys → Secret keys）');

const client = createClient(url, key, { auth: { persistSession: false } });

async function uploadImages() {
  const files = fs.readdirSync(IMAGES).filter(f => /\.(png|jpe?g|gif|webp|svg)$/i.test(f));
  const exist = new Map<string, number>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await client.storage.from('question-images').list('', { limit: 1000, offset });
    if (error) throw new Error('讀取已上傳的圖片：' + error.message);
    data.forEach((f: any) => exist.set(f.name, f.metadata?.size));
    if (data.length < 1000) break;
  }
  const todo = files.filter(f => exist.get(imageKey(f)) !== fs.statSync(path.join(IMAGES, f)).size);
  console.log(`圖片 ${files.length} 張，要上傳 ${todo.length} 張`);
  const type = (f: string) => ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' } as Record<string, string>)[f.split('.').pop()!.toLowerCase()];
  let done = 0;
  for (let i = 0; i < todo.length; i += 8) {
    await Promise.all(todo.slice(i, i + 8).map(async f => {
      const { error } = await client.storage.from('question-images').upload(imageKey(f), fs.readFileSync(path.join(IMAGES, f)), { contentType: type(f), upsert: true });
      if (error) console.log('  失敗', f, error.message);
      done++;
    }));
    if (done % 80 < 8) console.log(`  ${done}/${todo.length}`);
  }
}

if (!args.includes('--only-images')) {
  const owner = opt('--owner');
  if (!owner || !owner.includes('@')) throw new Error('請用 --owner 指定老師的學校 email（老師後台的管理者）');
  const read = (n: string) => JSON.parse(fs.readFileSync(path.join(DATA, n + '.json'), 'utf8'));
  const data: ImportData = {
    units: read('units'), unit_stages: read('unit_stages'), review_members: fs.existsSync(path.join(DATA, 'review_members.json')) ? read('review_members') : [], concepts: read('concepts'), misconceptions: read('misconceptions'),
    questions: read('questions'), question_templates: read('question_templates'),
    roster: fs.existsSync(path.join(DATA, 'roster.json')) ? read('roster') : [],
  };
  await importAll(supabaseDb(client), data, { name: opt('--name') || '學校', domain: owner.split('@')[1].toLowerCase(), ownerEmail: owner }, console.log);
}
if (args.includes('--images') || args.includes('--only-images')) await uploadImages();
console.log('完成');
