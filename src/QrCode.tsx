// 登入網址的 QR Code：老師投影或學生互相掃描。圖直接寫在程式裡，不用另外下載。
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Btn, Modal } from './ui.tsx';

const SITE = 'https://spmspm5566-source.github.io/science-quest/';
/** 上面網址的 QR Code（和 系統/部署資料/自然科闖關_QRcode.png 相同）；網址改了要重新產生 */
const SIZE = 33;
const PATH = 'M0 0h7v1h-7zM10 0h3v1h-3zM14 0h1v1h-1zM21 0h2v1h-2zM26 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM8 1h3v1h-3zM12 1h3v1h-3zM17 1h1v1h-1zM20 1h1v1h-1zM24 1h1v1h-1zM26 1h1v1h-1zM32 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM8 2h1v1h-1zM10 2h2v1h-2zM13 2h1v1h-1zM15 2h8v1h-8zM24 2h1v1h-1zM26 2h1v1h-1zM28 2h3v1h-3zM32 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM8 3h5v1h-5zM19 3h1v1h-1zM21 3h1v1h-1zM26 3h1v1h-1zM28 3h3v1h-3zM32 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM12 4h2v1h-2zM15 4h1v1h-1zM18 4h1v1h-1zM22 4h2v1h-2zM26 4h1v1h-1zM28 4h3v1h-3zM32 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM9 5h2v1h-2zM16 5h1v1h-1zM20 5h1v1h-1zM22 5h1v1h-1zM26 5h1v1h-1zM32 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h1v1h-1zM20 6h1v1h-1zM22 6h1v1h-1zM24 6h1v1h-1zM26 6h7v1h-7zM8 7h2v1h-2zM11 7h1v1h-1zM22 7h1v1h-1zM0 8h1v1h-1zM6 8h1v1h-1zM8 8h2v1h-2zM11 8h1v1h-1zM13 8h5v1h-5zM23 8h1v1h-1zM25 8h2v1h-2zM29 8h3v1h-3zM0 9h1v1h-1zM2 9h2v1h-2zM8 9h4v1h-4zM15 9h1v1h-1zM19 9h1v1h-1zM23 9h1v1h-1zM28 9h3v1h-3zM3 10h5v1h-5zM10 10h2v1h-2zM15 10h2v1h-2zM18 10h1v1h-1zM20 10h3v1h-3zM26 10h1v1h-1zM28 10h1v1h-1zM30 10h2v1h-2zM1 11h1v1h-1zM3 11h1v1h-1zM7 11h6v1h-6zM14 11h1v1h-1zM19 11h1v1h-1zM22 11h4v1h-4zM27 11h4v1h-4zM32 11h1v1h-1zM0 12h5v1h-5zM6 12h3v1h-3zM10 12h1v1h-1zM12 12h3v1h-3zM16 12h5v1h-5zM23 12h2v1h-2zM26 12h2v1h-2zM0 13h2v1h-2zM3 13h3v1h-3zM7 13h1v1h-1zM9 13h1v1h-1zM12 13h1v1h-1zM14 13h1v1h-1zM16 13h1v1h-1zM20 13h1v1h-1zM23 13h2v1h-2zM26 13h2v1h-2zM31 13h2v1h-2zM0 14h1v1h-1zM4 14h1v1h-1zM6 14h5v1h-5zM17 14h3v1h-3zM21 14h2v1h-2zM25 14h2v1h-2zM28 14h4v1h-4zM2 15h1v1h-1zM4 15h2v1h-2zM7 15h3v1h-3zM11 15h1v1h-1zM13 15h3v1h-3zM18 15h2v1h-2zM25 15h1v1h-1zM28 15h3v1h-3zM32 15h1v1h-1zM1 16h1v1h-1zM3 16h1v1h-1zM6 16h2v1h-2zM9 16h1v1h-1zM12 16h1v1h-1zM14 16h1v1h-1zM17 16h1v1h-1zM19 16h2v1h-2zM25 16h1v1h-1zM27 16h2v1h-2zM32 16h1v1h-1zM0 17h4v1h-4zM8 17h1v1h-1zM10 17h2v1h-2zM13 17h8v1h-8zM22 17h2v1h-2zM25 17h2v1h-2zM29 17h2v1h-2zM32 17h1v1h-1zM0 18h1v1h-1zM4 18h1v1h-1zM6 18h2v1h-2zM11 18h2v1h-2zM15 18h1v1h-1zM19 18h1v1h-1zM21 18h1v1h-1zM23 18h1v1h-1zM26 18h2v1h-2zM29 18h4v1h-4zM1 19h2v1h-2zM4 19h2v1h-2zM7 19h1v1h-1zM12 19h1v1h-1zM15 19h4v1h-4zM20 19h1v1h-1zM22 19h1v1h-1zM25 19h1v1h-1zM28 19h3v1h-3zM32 19h1v1h-1zM0 20h2v1h-2zM5 20h2v1h-2zM10 20h1v1h-1zM12 20h2v1h-2zM15 20h2v1h-2zM19 20h1v1h-1zM22 20h4v1h-4zM27 20h3v1h-3zM0 21h1v1h-1zM9 21h1v1h-1zM11 21h1v1h-1zM13 21h1v1h-1zM16 21h1v1h-1zM18 21h1v1h-1zM20 21h1v1h-1zM23 21h1v1h-1zM27 21h3v1h-3zM0 22h1v1h-1zM5 22h2v1h-2zM10 22h3v1h-3zM14 22h5v1h-5zM20 22h3v1h-3zM28 22h2v1h-2zM31 22h1v1h-1zM0 23h1v1h-1zM3 23h2v1h-2zM10 23h3v1h-3zM14 23h1v1h-1zM19 23h2v1h-2zM22 23h5v1h-5zM30 23h1v1h-1zM32 23h1v1h-1zM0 24h5v1h-5zM6 24h2v1h-2zM9 24h1v1h-1zM11 24h2v1h-2zM15 24h2v1h-2zM20 24h1v1h-1zM22 24h8v1h-8zM31 24h2v1h-2zM8 25h1v1h-1zM13 25h4v1h-4zM18 25h2v1h-2zM22 25h1v1h-1zM24 25h1v1h-1zM28 25h1v1h-1zM30 25h1v1h-1zM32 25h1v1h-1zM0 26h7v1h-7zM10 26h1v1h-1zM13 26h1v1h-1zM15 26h1v1h-1zM18 26h1v1h-1zM23 26h2v1h-2zM26 26h1v1h-1zM28 26h1v1h-1zM30 26h2v1h-2zM0 27h1v1h-1zM6 27h1v1h-1zM9 27h2v1h-2zM14 27h2v1h-2zM19 27h1v1h-1zM23 27h2v1h-2zM28 27h5v1h-5zM0 28h1v1h-1zM2 28h3v1h-3zM6 28h1v1h-1zM9 28h2v1h-2zM12 28h2v1h-2zM18 28h1v1h-1zM22 28h1v1h-1zM24 28h6v1h-6zM31 28h1v1h-1zM0 29h1v1h-1zM2 29h3v1h-3zM6 29h1v1h-1zM10 29h2v1h-2zM13 29h2v1h-2zM16 29h1v1h-1zM19 29h1v1h-1zM22 29h1v1h-1zM24 29h2v1h-2zM27 29h3v1h-3zM31 29h2v1h-2zM0 30h1v1h-1zM2 30h3v1h-3zM6 30h1v1h-1zM9 30h4v1h-4zM16 30h2v1h-2zM19 30h2v1h-2zM23 30h2v1h-2zM27 30h2v1h-2zM31 30h2v1h-2zM0 31h1v1h-1zM6 31h1v1h-1zM10 31h1v1h-1zM15 31h2v1h-2zM20 31h1v1h-1zM25 31h6v1h-6zM0 32h7v1h-7zM8 32h1v1h-1zM10 32h2v1h-2zM17 32h2v1h-2zM20 32h1v1h-1zM23 32h2v1h-2zM26 32h2v1h-2zM29 32h1v1h-1zM31 32h1v1h-1z';

/** 第一次登入要等老師確認（登入頁、QR Code 視窗、等待確認頁共用） */
export function FirstLoginNote({ className = '' }: { className?: string }) {
  return (
    <div className={'rounded-xl bg-amber-50 p-3 leading-relaxed text-amber-900 ' + className}>
      <b>第一次登入的步驟</b>
      <ol className="mt-1 list-decimal pl-6">
        <li>選自己的班級和座號，送出。</li>
        <li>等老師確認後，按「<b>重新整理</b>」。</li>
        <li>選這次的組別和角色，開始闖關。</li>
      </ol>
    </div>
  );
}

/** brief＝窄螢幕只顯示「QR」，學生端才不會擠掉姓名 */
export function QrButton({ small, brief, className }: { small?: boolean; brief?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Btn small={small} aria-label="顯示登入 QR Code" kind="plain" className={className} onClick={() => setOpen(true)}>{small ? <>QR<span className={brief ? 'hidden sm:inline' : ''}> Code</span></> : '顯示登入 QR Code'}</Btn>
    {open && createPortal(
      <Modal title="掃描 QR Code 登入" onClose={() => setOpen(false)} wide>
        <svg viewBox={`-4 -4 ${SIZE + 8} ${SIZE + 8}`} role="img" aria-label="自然科闖關登入網址 QR Code" shapeRendering="crispEdges"
          className="mx-auto block w-full max-w-[min(100%,55dvh)] bg-white"><path d={PATH} fill="#000" /></svg>
        <p className="break-all text-center font-medium">{SITE}</p>
        <p className="mb-3 text-center">請用<b>學校的 Google 帳號</b>登入。</p>
        <FirstLoginNote className="mx-auto max-w-xl" />
      </Modal>, document.body)}
  </>;
}
