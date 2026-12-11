// 第 0 階段：只有首頁骨架。學生端、老師端在第 2、3 階段加入。
import { STAGES, STAGE_NAMES } from '../supabase/functions/_shared/core/types.ts';

export default function App() {
  return (
    <main className="min-h-screen bg-white text-slate-900">
      <header className="bg-[#1d2bd8] px-4 py-8 text-white">
        <div className="mx-auto max-w-3xl">
          <h1 className="text-3xl font-bold leading-tight">自然科闖關</h1>
          <p className="mt-2 text-base opacity-90">新版建置中：網頁放 GitHub、資料放 Supabase。</p>
        </div>
      </header>
      <section className="mx-auto max-w-3xl px-4 py-6">
        <h2 className="text-xl font-bold">每個單元的 5 關</h2>
        <ol className="mt-3 grid gap-2">
          {STAGES.map((s, i) => (
            <li key={s} className="flex items-center gap-3 rounded-xl border border-slate-200 px-4 py-3">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-[#1d2bd8] font-bold text-white">{i + 1}</span>
              <span className="text-lg">{STAGE_NAMES[s]}</span>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
