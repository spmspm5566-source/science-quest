// 本機假資料伺服器（npm run dev:mock）：種資料流程跟 API 一起改時要能跑通
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasData } from './harness.ts';

describe.skipIf(!hasData)('假資料伺服器', () => {
  it('種好示範資料：組長看得到地圖、老師看得到待共學', async () => {
    const m = await import('../../scripts/mock-server.ts');
    await m.init();
    const s1 = await m.api('s1@' + m.DOMAIN, { action: 'init' });
    expect(s1.ok).toBe(true);
    expect((s1 as any).data.units.length).toBeGreaterThan(0);
    const d = await m.api(m.TEACHER, { action: 'dashboard', args: { view: '原班|303', unit: '0401' } });
    expect((d as any).data.pendingCoop.length).toBe(2);   // s2 概念理解、s5 基礎概念都低於 60 分
    expect((await m.api('new@' + m.DOMAIN, { action: 'init' }) as any).data.bind).toBeTruthy();
    expect(m.imageFile('../secret.txt')).toBe(null);   // 只能讀圖片資料夾
  }, 120_000);

  it('打包後的網頁不含假資料伺服器', () => {
    const dist = path.resolve(import.meta.dirname, '../../dist/assets');
    if (!fs.existsSync(dist)) return;
    const js = fs.readdirSync(dist).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(path.join(dist, f), 'utf8')).join('\n');
    expect(js).not.toMatch(/__mock\/api|pglite/i);
  });
});
