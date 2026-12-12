/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** npm run dev:mock：在 dev server 上提供 /__mock/api（PGlite＋真實 handle()），不用部署 Edge Function 就能看畫面 */
function mockApi(): Plugin {
  return {
    name: 'mock-api',
    apply: 'serve',
    configureServer(server) {
      interface Mod {
        init(): Promise<void>
        api(email: string, call: unknown): Promise<unknown>
        imageFile(name: string): string | null
        ACCOUNTS: { email: string; label: string }[]
      }
      let mod: Promise<Mod> | null = null
      // 用 Node 原生載入（不經 Vite 打包），題庫與名單只在這台電腦上
      const load = () => (mod ||= import(/* @vite-ignore */ pathToFileURL(path.resolve(import.meta.dirname, 'scripts/mock-server.ts')).href) as Promise<Mod>)
      load().then(m => m.init()).catch(e => console.error('[mock]', e))
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || ''
        try {
          if (url === '/__mock/api' && req.method === 'POST') {
            const chunks: Buffer[] = []
            for await (const c of req) chunks.push(c as Buffer)
            const { email, call } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            const out = await (await load()).api(email, call)
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify(out))
            return
          }
          if (url === '/__mock/accounts') {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify((await load()).ACCOUNTS))
            return
          }
          if (url.startsWith('/__mock/img/')) {
            const f = (await load()).imageFile(decodeURIComponent(url.slice('/__mock/img/'.length)))
            if (!f) { res.statusCode = 404; res.end(); return }
            res.setHeader('Content-Type', /\.png$/i.test(f) ? 'image/png' : /\.gif$/i.test(f) ? 'image/gif' : 'image/jpeg')
            fs.createReadStream(f).pipe(res)
            return
          }
        } catch (e) {
          res.statusCode = 500
          res.end(JSON.stringify({ ok: false, error: '假資料伺服器錯誤：' + (e instanceof Error ? e.message : String(e)) }))
          return
        }
        next()
      })
    },
  }
}

// GitHub Pages 會放在 https://<帳號>.github.io/<repo>/，用相對路徑最省事
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), tailwindcss(), ...(mode === 'mock' ? [mockApi()] : [])],
  define: { 'import.meta.env.VITE_MOCK': JSON.stringify(mode === 'mock' ? '1' : '') },
  test: { include: ['tests/**/*.test.ts'] },
}))
