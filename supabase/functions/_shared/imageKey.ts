// 圖片檔名（例如「0401-023_圖1.jpg」）→ Storage 物件名稱。
// Supabase Storage 不接受中文檔名，所以把檔名（不含副檔名）用 UTF-8 的 base64url 編碼，副檔名保留。
// 匯入腳本上傳、Edge Function 產生網址都用這個函式，兩邊一定對得上。
export function imageKey(name: string): string {
  const m = name.match(/^(.*?)(\.[A-Za-z0-9]+)?$/)!;
  const bytes = new TextEncoder().encode(m[1]);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + (m[2] || '').toLowerCase();
}
