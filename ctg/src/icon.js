// Иконка приложения: тёмный квадрат, «бумага» КТГ с сеткой, кривая и учебная синяя пометка.
// maskable — фон на весь квадрат и рисунок внутри безопасной зоны (80 %).
export function iconSVG({ size = 512, maskable = false, rounded = true } = {}) {
  const s = size;
  const cw = s * (maskable ? 0.62 : 0.72);
  const ch = s * (maskable ? 0.42 : 0.49);
  const cx = (s - cw) / 2;
  const cy = (s - ch) / 2;
  const r = (v) => Math.round(v * 10) / 10;
  let grid = '';
  const cols = 8;
  const rows = 6;
  for (let i = 1; i < cols; i++) grid += `M${r(cx + (cw * i) / cols)} ${r(cy)}V${r(cy + ch)}`;
  for (let j = 1; j < rows; j++) grid += `M${r(cx)} ${r(cy + (ch * j) / rows)}H${r(cx + cw)}`;
  // правильная синусоида — «типичный синусоидальный паттерн»
  let wave = '';
  const n = 120;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const x = cx + cw * 0.06 + cw * 0.88 * u;
    const y = cy + ch * 0.5 - ch * 0.2 * Math.sin(u * Math.PI * 2 * 3.5);
    wave += `${i ? 'L' : 'M'}${r(x)} ${r(y)}`;
  }
  const bg = maskable || !rounded ? `<rect width="${s}" height="${s}" fill="#0f172a"/>` : `<rect width="${s}" height="${s}" rx="${r(s * 0.22)}" fill="#0f172a"/>`;
  const sw = Math.max(1, s / 64);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}">${bg}<rect x="${r(cx)}" y="${r(cy)}" width="${r(cw)}" height="${r(ch)}" rx="${r(s * 0.035)}" fill="#fffdfa"/><rect x="${r(cx)}" y="${r(cy + ch * 0.3)}" width="${r(cw)}" height="${r(ch * 0.4)}" fill="#fbe3db"/><path d="${grid}" stroke="#eea898" stroke-width="${r(sw * 0.45)}" fill="none"/><path d="M${r(cx + cw * 0.04)} ${r(cy + ch * 0.5)}H${r(cx + cw * 0.96)}" stroke="#1d4ed8" stroke-width="${r(sw * 0.7)}" stroke-dasharray="${r(sw * 2.2)} ${r(sw * 1.6)}" fill="none"/><path d="${wave}" stroke="#111" stroke-width="${r(sw * 1.25)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
