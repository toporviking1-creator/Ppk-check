// SVG-рендер КТГ-ленты в геометрии реальной бумаги: ЧСС 50–210 уд/мин при 20 уд/мин на см,
// токограмма 0–100 при 25 ед. на см, скорость 1–3 см/мин. 1 мм = 4 единицы SVG.
import { FS, clockText } from './ctg.js';

export const CM = 40;
const FHR_MIN = 50;
const FHR_MAX = 210;
const BPM_PER_CM = 20;
const TOCO_PER_CM = 25;
const TOP = 16;
const GAP = 46;
const BOTTOM = 18;
const LEFT = 4;
const RIGHT = 6;
const FHR_H = ((FHR_MAX - FHR_MIN) / BPM_PER_CM) * CM;
const TOCO_H = (100 / TOCO_PER_CM) * CM;
export const PAPER_H = TOP + FHR_H + GAP + TOCO_H + BOTTOM;

const yF = (bpm) => TOP + ((FHR_MAX - bpm) * CM) / BPM_PER_CM;
const Y_T0 = TOP + FHR_H + GAP;
const yT = (v) => Y_T0 + ((100 - v) * CM) / TOCO_PER_CM;
const r1 = (v) => Math.round(v * 10) / 10;

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Кривая в стиле термопринтера: в каждом «столбце» шириной colW — минимум и максимум
// в порядке следования, разрывы при потере сигнала. Координаты — целые числа в полуединицах
// (путь рисуется внутри группы scale(.5)): так путь вдвое короче, а точность — 0,125 мм.
const HALF = 'transform="scale(.5)"';
function tracePath(arr, t0, t1, x, y, colW) {
  const i0 = Math.max(0, Math.floor(t0 * FS));
  const i1 = Math.min(arr.length, Math.ceil(t1 * FS) + 1);
  let d = '';
  let pen = false;
  let first = true;
  let lx = 0;
  let ly = 0;
  let col = null;
  let mn = 0;
  let mx = 0;
  let mnI = 0;
  let mxI = 0;
  const emit = (i, v) => {
    const xr = Math.round(x(i / FS) * 2);
    const yr = Math.round(y(v) * 2);
    if (!pen) {
      d += `M${xr} ${yr}`;
      pen = true;
      first = true;
    } else if (xr !== lx || yr !== ly) {
      const dx = xr - lx;
      const dy = yr - ly;
      d += `${first ? 'l' : dx < 0 ? '' : ' '}${dx}${dy < 0 ? '' : ' '}${dy}`;
      first = false;
    }
    lx = xr;
    ly = yr;
  };
  const flush = () => {
    if (col === null) return;
    if (mnI === mxI) emit(mnI, mn);
    else if (mnI < mxI) {
      emit(mnI, mn);
      emit(mxI, mx);
    } else {
      emit(mxI, mx);
      emit(mnI, mn);
    }
    col = null;
  };
  for (let i = i0; i < i1; i++) {
    const v = arr[i];
    if (v !== v) {
      flush();
      pen = false;
      continue;
    }
    const c = Math.floor(x(i / FS) / colW);
    if (c !== col) {
      flush();
      col = c;
      mn = mx = v;
      mnI = mxI = i;
    } else {
      if (v < mn) {
        mn = v;
        mnI = i;
      }
      if (v > mx) {
        mx = v;
        mxI = i;
      }
    }
  }
  flush();
  return d;
}

function valueNear(arr, t) {
  const i = Math.round(t * FS);
  for (let d = 0; d < 16; d++) {
    if (arr[i + d] === arr[i + d] && arr[i + d] !== undefined) return arr[i + d];
    if (arr[i - d] === arr[i - d] && arr[i - d] !== undefined) return arr[i - d];
  }
  return NaN;
}

function rangeMinMax(arr, ta, tb) {
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = Math.max(0, Math.floor(ta * FS)); i < Math.min(arr.length, Math.ceil(tb * FS)); i++) {
    const v = arr[i];
    if (v === v) {
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
  }
  return [mn, mx];
}

// Ширина подписи «от руки» (шрифт Caveat) в единицах SVG.
const ANN_FS = 17;
const annW = (s) => s.length * ANN_FS * 0.43 + 8;
const DEV_FS = 10.5;
// Ширина служебной надписи по метрикам Arial (запасной шрифт шире узкого).
const devW = (s) => {
  let w = 0;
  for (const ch of s) {
    if (ch === '\u2003') w += 1;
    else if (/[A-ZА-ЯЁ]/.test(ch)) w += 0.68;
    else if (/[0-9]/.test(ch)) w += 0.56;
    else if (/[\s.,:;·]/.test(ch)) w += 0.28;
    else w += 0.52;
  }
  return w * DEV_FS;
};

export function renderStrip(strip, o = {}) {
  const speed = o.speed ?? 1;
  const t0 = o.t0 ?? 0;
  const t1 = Math.min(o.t1 ?? strip.durSec, strip.durSec);
  const view = o.view ?? 'overview';
  const pxs = (speed * CM) / 60;
  const W = Math.ceil(LEFT + (t1 - t0) * pxs + RIGHT);
  const H = PAPER_H;
  const x = (t) => LEFT + (t - t0) * pxs;
  const xr = (t) => r1(x(t));
  const out = [];
  const label = o.label ?? `КТГ-лента ${strip.durMin} мин, ${speed} см/мин`;
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" class="ctg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="--w:${W};--h:${H}" role="img" aria-label="${esc(label)}">`);
  out.push(`<rect class="pp" width="${W}" height="${H}"/>`);
  out.push(`<rect class="nb" x="${LEFT}" y="${yF(160)}" width="${W - LEFT - RIGHT}" height="${yF(110) - yF(160)}"/>`);

  // ---- сетка
  const xa = LEFT;
  const xb = W - RIGHT;
  const minorSec = 30 / speed;
  let gMin = '';
  let gMaj = '';
  for (let k = Math.ceil(t0 / minorSec - 1e-9); k * minorSec <= t1 + 1e-9; k++) {
    const t = k * minorSec;
    const X = xr(t);
    const major = Math.abs(t / 60 - Math.round(t / 60)) < 1e-6;
    const seg = `M${X} ${TOP}V${TOP + FHR_H}M${X} ${Y_T0}V${Y_T0 + TOCO_H}`;
    if (major) gMaj += seg;
    else gMin += seg;
  }
  for (let b = FHR_MIN; b <= FHR_MAX; b += 10) {
    const seg = `M${xa} ${yF(b)}H${xb}`;
    if (b % 20 === 0 || b === FHR_MIN || b === FHR_MAX) gMaj += seg;
    else gMin += seg;
  }
  for (let v = 0; v <= 100; v += 12.5) {
    const seg = `M${xa} ${r1(yT(v))}H${xb}`;
    if (v % 25 === 0) gMaj += seg;
    else gMin += seg;
  }
  out.push(`<path class="gm" d="${gMin}"/><path class="gM" d="${gMaj}"/>`);

  // ---- оцифровка шкал (повторяется примерно каждые 10 см)
  let lbl = '';
  const every = Math.round(10 / speed) * 60;
  const labelTimes = [t0];
  for (let t = Math.ceil((t0 + 1) / every) * every; t < t1 - 60 / speed; t += every) if (t - t0 >= every * 0.6) labelTimes.push(t);
  for (const t of labelTimes) {
    const X = r1(x(t) + (t === t0 ? 3 : 2.5));
    for (let b = 60; b <= 200; b += 20) lbl += `<text x="${X}" y="${r1(yF(b) - 2.5)}">${b}</text>`;
    for (const v of [25, 50, 75, 100]) lbl += `<text x="${X}" y="${r1(yT(v) + (v === 100 ? 10 : -2.5))}">${v}</text>`;
  }
  out.push(`<g class="gl">${lbl}</g>`);
  out.push(`<text class="gu" x="${r1(x(t0) + 26)}" y="${r1(yF(200) - 2.5)}">уд/мин</text>`);
  out.push(`<text class="gu" x="${r1(x(t0) + 26)}" y="${r1(yT(100) + 10)}">TOCO</text>`);

  // ---- перфорация фальцованной бумаги и номера страниц (каждые 15 см)
  if (view === 'overview') {
    let perf = '';
    let pg = '';
    const pageSec = (15 * 60) / speed;
    for (let k = 1; k * pageSec < t1; k++) {
      const t = k * pageSec;
      if (t <= t0) continue;
      perf += `M${xr(t)} 2V${TOP - 3}M${xr(t)} ${H - BOTTOM + 3}V${H - 2}`;
      pg += `<text x="${r1(x(t) + 3)}" y="${H - 5}">${String(4800 + k).padStart(5, '0')}</text>`;
    }
    out.push(`<path class="pf" d="${perf}"/><g class="pg">${pg}</g>`);
  }

  // ---- служебные надписи монитора (дата, время, режимы)
  const ya = TOP + FHR_H + 12.5;
  const yb = TOP + FHR_H + 26;
  let dev = '';
  const modeTxt = (m) => (m === 'FECG' ? 'FHR1 FECG' : 'FHR1 US');
  const occupied = [];
  const startMode = strip.modes.filter((m) => m.t <= t0).pop() ?? strip.modes[0];
  const sp = '\u2003';
  const head = [strip.ctx.date, clockText(strip.ctx.clock + t0), `${speed} см/мин`, modeTxt(startMode.fhr), 'TOCO', strip.mhr ? 'MHR' : ''].filter(Boolean).join(sp);
  dev += `<text x="${r1(x(t0) + 4)}" y="${ya}">${esc(head)}</text>`;
  occupied.push([x(t0), x(t0) + devW(head) + 12]);
  for (const m of strip.modes) {
    if (m.t <= t0 || m.t >= t1) continue;
    const X = x(m.t);
    dev += `<path class="tk" d="M${r1(X)} ${TOP + FHR_H}v6"/><text x="${r1(X + 3)}" y="${ya}" class="b">${modeTxt(m.fhr)}</text>`;
    occupied.push([X, X + devW(modeTxt(m.fhr)) + 10]);
  }
  const stampSec = speed === 1 ? 600 : 300;
  const c0 = strip.ctx.clock;
  for (let c = Math.ceil((c0 + t0) / stampSec) * stampSec; c - c0 < t1 - 5; c += stampSec) {
    const t = c - c0;
    const X = x(t);
    if (occupied.some(([a, b]) => X + 34 > a && X - 2 < b)) continue;
    dev += `<path class="tk" d="M${r1(X)} ${TOP + FHR_H}v6"/><text x="${r1(X + 3)}" y="${ya}">${clockText(c)}</text>`;
  }
  let nlast = -Infinity;
  for (const n of strip.notes) {
    if (n.t < t0 - 1 || n.t >= t1) continue;
    const X = x(Math.max(n.t, t0));
    const txt = `▸ ${n.text}`;
    const xx = Math.max(X, nlast + 8);
    dev += `<path class="nl" d="M${r1(X)} ${TOP}V${TOP + FHR_H}"/><text x="${r1(xx + 2)}" y="${yb}">${esc(txt)}</text>`;
    nlast = xx + devW(txt);
  }
  out.push(`<g class="dv">${dev}</g>`);

  // ---- отметки шевелений плода (FMP)
  let fm = '';
  for (const f of strip.fm) {
    if (f.t + f.d < t0 || f.t > t1) continue;
    const a = Math.max(x(f.t), x(t0));
    const w = Math.max(1.6, Math.min(x(f.t + f.d), x(t1)) - a);
    fm += `M${r1(a)} ${Y_T0 - 11}h${r1(w)}v6h${r1(-w)}z`;
  }
  if (fm) out.push(`<path class="fm" d="${fm}"/>`);

  // ---- кривые
  out.push(`<g ${HALF}>`);
  if (strip.mhr && o.mhr !== false) out.push(`<path class="mh" d="${tracePath(strip.mhr, t0, t1, x, yF, 2)}"/>`);
  out.push(`<path class="fh" d="${tracePath(strip.fhr, t0, t1, x, yF, 1)}"/>`);
  out.push(`<path class="to" d="${tracePath(strip.toco, t0, t1, x, yT, 2.5)}"/>`);
  out.push('</g>');

  // ---- учебная разметка
  if (o.marks !== false) out.push(renderMarks(strip, { t0, t1, x, view, W }));
  if (o.window) {
    const [wa, wb] = o.window;
    out.push(`<rect class="win" x="${xr(wa)}" y="${TOP - 6}" width="${r1(x(wb) - x(wa))}" height="${FHR_H + GAP + TOCO_H + 12}" rx="3"/>`);
  }
  out.push('</svg>');
  return { svg: out.join(''), W, H, t0, t1, speed, pxs, geom: { LEFT, TOP, FHR_H, GAP, TOCO_H, Y_T0, FHR_MIN, FHR_MAX, BPM_PER_CM, TOCO_PER_CM } };
}

function renderMarks(strip, { t0, t1, x, view, W }) {
  const fhr = strip.fhr;
  const g = [];
  const boxes = [];
  const lo = (t) => Math.max(t, t0);
  const hi = (t) => Math.min(t, t1);
  const visible = (m) => !m.view || m.view === view;
  const free = (b) => !boxes.some((q) => b.x < q.x + q.w && b.x + b.w > q.x && b.y < q.y + q.h && b.y + b.h > q.y);
  const textAt = (X, Y, s, anchor = 'start') => `<text x="${r1(X)}" y="${r1(Y)}" text-anchor="${anchor}">${esc(s)}</text>`;
  const clampX = (X, w) => Math.min(Math.max(X, LEFT + 4), W - RIGHT - w - 2);

  // Подпись с выноской: ищем ближайшее свободное место над/под кривой.
  const pxs = (x(t0 + 60) - x(t0)) / 60;
  const tOf = (X) => t0 + (X - LEFT) / pxs;
  const callout = (tA, yA, s, side, kind = 'fhr') => {
    const series = kind === 'mhr' ? strip.mhr : fhr;
    const w = annW(s);
    const XA = x(tA);
    const YA = yF(yA);
    const xs = [XA - w * 0.25, XA + 14, XA - w + 14, XA - w * 0.5, XA + w * 0.45, XA - w * 1.05];
    let pick = null;
    for (const sd of [side, side === 'up' ? 'down' : 'up']) {
      for (let step = 0; step < 9 && !pick; step++) {
        for (const cx of xs) {
          const X = clampX(cx, w);
          const [mn, mx] = rangeMinMax(series, tOf(X - 4), tOf(X + w + 4));
          const Y = sd === 'up' ? Math.min(yF(Math.max(mx, yA)), YA) - 14 - step * 19 : Math.max(yF(Math.min(mn, yA)), YA) + 24 + step * 19;
          if (Y < TOP + 15 || Y > TOP + FHR_H - 5) continue;
          const b = { x: X - 3, y: Y - 15, w: w + 6, h: 20 };
          if (free(b)) {
            pick = { X, Y, b, sd };
            break;
          }
        }
      }
      if (pick) break;
    }
    if (!pick) {
      const X = clampX(XA - w * 0.25, w);
      const Y = side === 'up' ? TOP + 16 : TOP + FHR_H - 8;
      pick = { X, Y, b: { x: X - 3, y: Y - 15, w: w + 6, h: 20 } };
    }
    const { X, Y, b } = pick;
    boxes.push(b);
    const yEdge = (pick.sd ?? side) === 'up' ? Y + 4 : Y - 15;
    const lx = Math.min(Math.max(XA, X + 6), X + w - 6);
    return `<path class="ld" d="M${r1(XA)} ${r1(YA)}L${r1(lx)} ${r1(yEdge)}"/><circle cx="${r1(XA)}" cy="${r1(YA)}" r="2.6"/><rect class="bx" x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.w)}" height="${b.h}" rx="4"/>${textAt(X, Y, s)}`;
  };

  const order = { span: 0, cyc: 1, base: 2, amp: 3, band: 4, toco: 5, pt: 6, mhr: 7 };
  const marks = strip.marks.filter(visible).sort((a, b) => (order[a.k] ?? 9) - (order[b.k] ?? 9));
  for (const m of marks) {
    if (m.k === 'base') {
      if (m.t1 <= t0 || m.t0 >= t1) continue;
      g.push(`<path class="bl" d="M${r1(x(lo(m.t0)))} ${r1(yF(m.y))}H${r1(x(hi(m.t1)))}"/>`);
      const ta = lo(m.t0) + 25 / ((x(t0 + 60) - x(t0)) / 60);
      g.push(callout(ta, m.y, m.label, 'down'));
    } else if (m.k === 'span') {
      const a = lo(m.t0);
      const b = hi(m.t1);
      if (b - a < 20) continue;
      const [, mx] = rangeMinMax(fhr, a, b);
      let Y = Math.max(TOP + 22, yF(Math.min(mx + 4, 206)) - 14 - (m.row || 0) * 22);
      const w = annW(m.label);
      const Xa = x(a) + (m.t0 < t0 ? 0 : 2);
      const Xb = x(b) - (m.t1 > t1 ? 0 : 2);
      let Xt = Math.min(Math.max((Xa + Xb) / 2 - w / 2, LEFT + 4), W - RIGHT - w - 2);
      let bx = { x: Xt - 3, y: Y - 17, w: w + 6, h: 21 };
      for (let k = 0; k < 4 && !free(bx); k++) {
        Y = Math.max(TOP + 16, Y - 22);
        bx = { x: Xt - 3, y: Y - 17, w: w + 6, h: 21 };
      }
      boxes.push(bx);
      boxes.push({ x: Xa, y: Y - 2, w: Xb - Xa, h: 9 });
      const tick = 6;
      const left = m.t0 < t0 ? `M${r1(Xa)} ${r1(Y)}` : `M${r1(Xa)} ${r1(Y + tick)}V${r1(Y)}`;
      const right = m.t1 > t1 ? '' : `V${r1(Y + tick)}`;
      g.push(`<path class="sp" d="${left}H${r1(Xb)}${right}"/><rect class="bx" x="${r1(bx.x)}" y="${r1(bx.y + 1)}" width="${r1(bx.w)}" height="${bx.h - 3}" rx="4"/>${textAt(Xt, Y - 3, m.label)}`);
    } else if (m.k === 'pt') {
      if (!(m.t >= t0 && m.t <= t1)) continue;
      const v = m.y ?? valueNear(fhr, m.t);
      if (v !== v) continue;
      g.push(callout(m.t, v, m.label, m.side || 'up'));
    } else if (m.k === 'mhr') {
      if (!strip.mhr || !(m.t >= t0 && m.t <= t1)) continue;
      const v = valueNear(strip.mhr, m.t);
      if (v === v) g.push(callout(m.t, v, m.label, 'down', 'mhr'));
    } else if (m.k === 'cyc') {
      if (m.t0 < t0 || m.t1 > t1) continue;
      let dots = '';
      m.ts.forEach((t, i) => {
        dots += `<circle cx="${r1(x(t))}" cy="${r1(yF(m.ys[i]))}" r="2.8"/>`;
        if (x(m.t1) - x(m.t0) > 100) dots += textAt(x(t), yF(m.ys[i]) - 7, String(i + 1), 'middle').replace('<text', '<text class="n"');
      });
      const [, mx] = rangeMinMax(fhr, m.t0, m.t1);
      const Y = yF(mx) - 18;
      const w = annW(m.label);
      let Xt = Math.min(Math.max((x(m.t0) + x(m.t1)) / 2 - w / 2, LEFT + 4), W - RIGHT - w - 2);
      let Yt = Y - 8;
      let bx = { x: Xt - 3, y: Yt - 15, w: w + 6, h: 20 };
      for (let k = 0; k < 4 && !free(bx); k++) {
        Yt -= 20;
        bx = { x: Xt - 3, y: Yt - 15, w: w + 6, h: 20 };
      }
      boxes.push(bx);
      boxes.push({ x: x(m.t0), y: Y - 2, w: x(m.t1) - x(m.t0), h: 9 });
      g.push(`<path class="sp" d="M${r1(x(m.t0))} ${r1(Y + 5)}V${r1(Y)}H${r1(x(m.t1))}V${r1(Y + 5)}"/>${dots}<rect class="bx" x="${r1(bx.x)}" y="${r1(bx.y)}" width="${r1(bx.w)}" height="${bx.h}" rx="4"/>${textAt(Xt, Yt, m.label)}`);
    } else if (m.k === 'amp') {
      if (!(m.t >= t0 && m.t <= t1)) continue;
      const X = x(m.t);
      const ya = yF(m.hi);
      const yb = yF(m.lo);
      const w = annW(m.label);
      let Xt = X + 9;
      if (Xt + w > W - RIGHT) Xt = X - 9 - w;
      let Yt = (ya + yb) / 2 + 5;
      let bx = { x: Xt - 3, y: Yt - 15, w: w + 6, h: 20 };
      for (let k = 0; k < 5 && !free(bx); k++) {
        Yt += 20;
        bx = { x: Xt - 3, y: Yt - 15, w: w + 6, h: 20 };
      }
      boxes.push(bx);
      g.push(`<path class="am" d="M${r1(X - 5)} ${r1(ya)}h10M${r1(X - 5)} ${r1(yb)}h10M${r1(X)} ${r1(ya + 1)}V${r1(yb - 1)}M${r1(X - 3)} ${r1(ya + 5)}l3 -4l3 4M${r1(X - 3)} ${r1(yb - 5)}l3 4l3 -4"/><rect class="bx" x="${r1(bx.x)}" y="${r1(bx.y)}" width="${r1(bx.w)}" height="${bx.h}" rx="4"/>${textAt(Xt, Yt, m.label)}`);
    } else if (m.k === 'band') {
      if (m.t1 <= t0 || m.t0 >= t1) continue;
      const a = x(lo(m.t0));
      const b = x(hi(m.t1));
      g.push(`<rect class="bd" x="${r1(a)}" y="${r1(yF(m.hi))}" width="${r1(b - a)}" height="${r1(yF(m.lo) - yF(m.hi))}"/>`);
      g.push(callout((lo(m.t0) + hi(m.t1)) / 2, m.lo, m.label, 'down'));
    } else if (m.k === 'toco') {
      const a = lo(m.t0);
      const b = hi(m.t1);
      if (b - a < 30) continue;
      const Y = yT(2.5);
      const w = annW(m.label);
      const Xt = Math.min(Math.max((x(a) + x(b)) / 2 - w / 2, LEFT + 4), W - RIGHT - w - 2);
      g.push(`<path class="sp" d="M${r1(x(a))} ${r1(Y - 22)}v5H${r1(x(b))}v-5"/><rect class="bx" x="${r1(Xt - 3)}" y="${r1(Y - 14)}" width="${r1(w + 6)}" height="19" rx="4"/>${textAt(Xt, Y, m.label)}`);
    }
  }
  return `<g class="ann">${g.join('')}</g>`;
}

// Ленточка-миниатюра (вся запись, сжатая по ширине) для навигации.
export function renderMinimap(strip, width = 600, height = 64) {
  const T = strip.durSec;
  const x = (t) => (t / T) * width;
  const yf = (b) => 4 + ((FHR_MAX - b) / (FHR_MAX - FHR_MIN)) * (height * 0.62);
  const yt = (v) => height - 3 - (v / 100) * (height * 0.26);
  const f = tracePath(strip.fhr, 0, T, (t) => x(t), yf, 0.5);
  const tc = tracePath(strip.toco, 0, T, (t) => x(t), yt, 1);
  return `<svg xmlns="http://www.w3.org/2000/svg" class="mini" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><rect class="pp" width="${width}" height="${height}"/><rect class="nb" x="0" y="${r1(yf(160))}" width="${width}" height="${r1(yf(110) - yf(160))}"/><g ${HALF}><path class="fh" d="${f}"/><path class="to" d="${tc}"/></g></svg>`;
}

// Миниатюра формы волны (только ЧСС, без сетки) — для вкладок атласа.
export function renderThumb(strip, t0, t1, width = 150, height = 36, span = 64) {
  const i0 = Math.max(0, Math.floor(t0 * FS));
  const i1 = Math.min(strip.fhr.length, Math.ceil(t1 * FS));
  const vals = [];
  for (let i = i0; i < i1; i++) if (strip.fhr[i] === strip.fhr[i]) vals.push(strip.fhr[i]);
  vals.sort((a, b) => a - b);
  const mid = vals.length ? vals[vals.length >> 1] : 140;
  const lo = mid - span / 2;
  const x = (t) => ((t - t0) / (t1 - t0)) * width;
  const y = (b) => r1(Math.min(height - 1, Math.max(1, height - ((b - lo) / span) * height)));
  const d = tracePath(strip.fhr, t0, t1, x, y, 0.8);
  return `<svg xmlns="http://www.w3.org/2000/svg" class="thumb" viewBox="0 0 ${width} ${height}" aria-hidden="true" focusable="false"><path ${HALF} d="${d}"/></svg>`;
}
