// Синтез реалистичных КТГ-лент: ЧСС плода (4 Гц), токограмма, пульс матери,
// отметки шевелений, потери сигнала и режим датчика (УЗ / скальп-электрод).
// Модуль чистый: работает и в Node (сборка, тесты), и в браузере.

export const FS = 4; // Гц — с такой частотой фетальный монитор выдаёт значения ЧСС
export const SPM = 60 * FS; // отсчётов в минуту

export const PATTERN_IDS = ['typical', 'atypical', 'pseudo', 'zigzag', 'saltatory', 'porcupine'];
export const ALL_IDS = [...PATTERN_IDS, 'normal'];

// ---------------------------------------------------------------- случайные числа

export function createRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  const norm = () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u, v, s;
    do {
      u = next() * 2 - 1;
      v = next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const m = Math.sqrt((-2 * Math.log(s)) / s);
    spare = v * m;
    return u * m;
  };
  return {
    next,
    norm,
    uni: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => Math.floor(lo + (hi - lo + 1) * next()),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
  };
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------- обработка сигналов

const smoothstep = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Нуль-фазовый ФНЧ: каскад однополюсных фильтров вперёд-назад.
function lowpass(x, fc, passes = 2) {
  const n = x.length;
  const a = Math.exp((-2 * Math.PI * fc) / FS);
  const b = 1 - a;
  const y = Float64Array.from(x);
  for (let p = 0; p < passes; p++) {
    let s = y[0];
    for (let i = 0; i < n; i++) y[i] = s = a * s + b * y[i];
    s = y[n - 1];
    for (let i = n - 1; i >= 0; i--) y[i] = s = a * s + b * y[i];
  }
  return y;
}

function normalize(x) {
  const n = x.length;
  let m = 0;
  for (let i = 0; i < n; i++) m += x[i];
  m /= n;
  let v = 0;
  for (let i = 0; i < n; i++) v += (x[i] - m) ** 2;
  const sd = Math.sqrt(v / n) || 1;
  for (let i = 0; i < n; i++) x[i] = (x[i] - m) / sd;
  return x;
}

function whiteNoise(rng, n) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = rng.norm();
  return w;
}

// Полосовой шум с единичным СКО (fLo = 0 — только ФНЧ).
function bandNoise(rng, n, fLo, fHi) {
  const hi = lowpass(whiteNoise(rng, n), fHi);
  if (fLo > 0) {
    const lo = lowpass(hi, fLo);
    for (let i = 0; i < n; i++) hi[i] -= lo[i];
  }
  return normalize(hi);
}

function movingAvg(x, w) {
  const n = x.length;
  const h = (w - 1) >> 1;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let j = i - h; j <= i + h; j++) {
      if (j >= 0 && j < n) {
        s += x[j];
        c++;
      }
    }
    y[i] = s / c;
  }
  return y;
}

// Кусочно-гладкая огибающая по ключевым точкам [[t (с), значение], ...].
function envelope(n, keys) {
  const e = new Float64Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = i / FS;
    while (k < keys.length - 1 && t > keys[k + 1][0]) k++;
    if (k >= keys.length - 1) {
      e[i] = keys[keys.length - 1][1];
      continue;
    }
    const [t0, v0] = keys[k];
    const [t1, v1] = keys[k + 1];
    e[i] = t <= t0 ? v0 : v0 + (v1 - v0) * smoothstep((t - t0) / (t1 - t0));
  }
  return e;
}

// Колокол: подъём, плато, спад (секунды), амплитуда amp.
function addBump(arr, tStart, rise, plateau, fall, amp) {
  const i0 = Math.max(0, Math.floor(tStart * FS));
  const i1 = Math.min(arr.length, Math.ceil((tStart + rise + plateau + fall) * FS));
  for (let i = i0; i < i1; i++) {
    const t = i / FS - tStart;
    arr[i] += amp * smoothstep(t / rise) * (1 - smoothstep((t - rise - plateau) / fall));
  }
}

// ---------------------------------------------------------------- анализ (тесты, подписи)

export function finiteValues(x, i0 = 0, i1 = x.length) {
  const out = [];
  for (let i = Math.max(0, i0); i < Math.min(i1, x.length); i++) if (x[i] === x[i]) out.push(x[i]);
  return out;
}

export function median(arr) {
  const a = arr.filter((v) => v === v).sort((p, q) => p - q);
  if (!a.length) return NaN;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

// Амплитуда (ширина полосы) по минутам: max − min в каждом минутном отрезке.
export function minuteRanges(x, i0 = 0, i1 = x.length, win = SPM) {
  const out = [];
  for (let s = Math.max(0, i0); s + win <= Math.min(i1, x.length); s += win) {
    let mn = Infinity;
    let mx = -Infinity;
    let cnt = 0;
    for (let i = s; i < s + win; i++) {
      const v = x[i];
      if (v === v) {
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        cnt++;
      }
    }
    out.push(cnt > win * 0.6 ? mx - mn : NaN);
  }
  return out;
}

export function bandwidth(x, i0, i1) {
  return median(minuteRanges(x, i0, i1));
}

// Доминирующая частота колебаний (циклов/мин) по автокорреляции в диапазоне 1.5–8 цикл/мин.
export function dominantCpm(x, i0, i1) {
  const seg = [];
  for (let i = i0; i < i1; i++) seg.push(x[i] === x[i] ? x[i] : NaN);
  // заполнить пропуски линейно
  for (let i = 0; i < seg.length; i++) {
    if (seg[i] !== seg[i]) {
      let j = i;
      while (j < seg.length && seg[j] !== seg[j]) j++;
      const a = i > 0 ? seg[i - 1] : seg[j] ?? 0;
      const b = j < seg.length ? seg[j] : a;
      for (let k = i; k < j; k++) seg[k] = a + ((b - a) * (k - i + 1)) / (j - i + 1);
      i = j;
    }
  }
  const trend = lowpass(seg, 0.012);
  const d = seg.map((v, i) => v - trend[i]);
  const n = d.length;
  const lagMin = Math.round((60 / 8) * FS);
  const lagMax = Math.round((60 / 1.5) * FS);
  const acf = [];
  let best = -Infinity;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += d[i] * d[i + lag];
    s /= n - lag;
    acf.push(s);
    if (s > best) best = s;
  }
  // первый локальный максимум, близкий к глобальному (а не кратный период)
  let bestLag = lagMin + acf.indexOf(best);
  for (let k = 1; k < acf.length - 1; k++) {
    if (acf[k] >= acf[k - 1] && acf[k] >= acf[k + 1] && acf[k] >= 0.85 * best) {
      bestLag = lagMin + k;
      best = acf[k];
      break;
    }
  }
  let e = 0;
  for (let i = 0; i < n; i++) e += d[i] * d[i];
  e /= n;
  return { cpm: (60 * FS) / bestLag, strength: best / (e || 1) };
}

export function skewness(x, i0, i1) {
  const v = finiteValues(x, i0, i1);
  const trend = lowpass(v, 0.012);
  const d = v.map((y, i) => y - trend[i]);
  const n = d.length;
  const m = d.reduce((s, y) => s + y, 0) / n;
  let m2 = 0;
  let m3 = 0;
  for (const y of d) {
    m2 += (y - m) ** 2;
    m3 += (y - m) ** 3;
  }
  m2 /= n;
  m3 /= n;
  return m3 / Math.pow(m2, 1.5);
}

// Ширина полосы по FIGO — без минут, где есть акцелерации или децелерации
// (отклонение от базального ритма ≥ 15 уд/мин дольше 15 с).
export function quietBandwidth(x, base, i0 = 0, i1 = x.length) {
  const ev = [...excursions(x, base, 15, 15, i0, i1), ...excursions(x.map((v) => -v), -base, 15, 15, i0, i1)];
  const r = [];
  for (let s = i0; s + SPM <= i1; s += SPM) {
    const t0 = s / FS;
    const t1 = (s + SPM) / FS;
    if (ev.some((e) => e.t0 < t1 && e.t1 > t0)) continue;
    r.push(minuteRanges(x, s, s + SPM)[0]);
  }
  return median(r);
}

// Эпизоды подъёма над уровнем base ≥ minRise уд/мин длительностью ≥ minDur с.
export function excursions(x, base, minRise = 15, minDur = 15, i0 = 0, i1 = x.length) {
  const out = [];
  let start = -1;
  for (let i = i0; i <= i1; i++) {
    const v = i < i1 ? x[i] : NaN;
    const b = typeof base === 'number' ? base : base[i];
    const up = v === v && v - b >= minRise;
    if (up && start < 0) start = i;
    if (!up && start >= 0 && (v === v || i === i1)) {
      if ((i - start) / FS >= minDur) out.push({ t0: start / FS, t1: i / FS });
      start = -1;
    }
  }
  return out;
}

// ---------------------------------------------------------------- строительные блоки

function baselineDrift(rng, n, level, amp) {
  const d = bandNoise(rng, n, 0, 0.003);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = level + amp * d[i];
  return out;
}

// Нормальная вариабельность: долгосрочные колебания (1–6 цикл/мин),
// «зубчатость» (0,1–0,5 Гц) и межударная (STV). Калибруется по ширине полосы
// после сглаживания, как её покажет УЗ-канал.
function variability(rng, n, bw, { jag = 0.35, stv = 0.9 } = {}) {
  const ltv = bandNoise(rng, n, 0.012, 0.085);
  const mid = bandNoise(rng, n, 0.09, 0.45);
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) v[i] = ltv[i] + jag * mid[i];
  const sm = movingAvg(v, 3);
  const k = bw / bandwidth(sm, 0, n);
  for (let i = 0; i < n; i++) v[i] = v[i] * k + stv * rng.norm();
  return v;
}

// Генератор регулярных волн. shape: 'sine' — гладкая синусоида,
// 'shark' — острые вершины и округлые основания («зубы акулы»),
// 'saw' — асимметричная зубчатая волна (быстрый подъём, медленный спуск).
function oscillator(rng, n, o) {
  const { cpm, p2p, fJit = 0.03, aJit = 0.08, shape = 'sine', rise = 0.38, t0 = 0, t1 = n / FS } = o;
  const fn = bandNoise(rng, n, 0, 0.01);
  const an = bandNoise(rng, n, 0, 0.008);
  const out = new Float64Array(n);
  const peaks = [];
  const peakU = shape === 'saw' ? rise : 0.5;
  let ph = rng.uni(0, 1);
  for (let i = Math.floor(t0 * FS); i < Math.min(n, Math.ceil(t1 * FS)); i++) {
    const prev = ph;
    ph += ((cpm / 60) * (1 + fJit * fn[i])) / FS;
    if (Math.floor(prev - peakU) !== Math.floor(ph - peakU)) peaks.push(i / FS);
    const u = ph - Math.floor(ph);
    let w;
    if (shape === 'shark') w = 1 - 2 * Math.pow(Math.abs(Math.cos(Math.PI * u)), 0.85);
    else if (shape === 'saw') {
      const v = u < rise ? (0.5 * u) / rise : 0.5 + (0.5 * (u - rise)) / (1 - rise);
      w = -Math.cos(2 * Math.PI * v);
    } else w = -Math.cos(2 * Math.PI * u);
    out[i] = 0.5 * p2p * (1 + aJit * an[i]) * w;
  }
  return { sig: out, peaks };
}

// ZigZag: резкие нерегулярные скачки вверх-вниз через базальный ритм:
// быстрый переход (2–7 с), короткое «зависание» у экстремума, снова скачок.
function zigzagComp(rng, n, t0, t1, { half = [14, 30] } = {}) {
  const pts = [[t0, 0]];
  let t = t0 + rng.uni(3, 7);
  let sign = rng.chance(0.5) ? 1 : -1;
  const ext = [];
  while (t < t1 - 10) {
    let h = rng.uni(half[0], half[1]);
    if (rng.chance(0.12)) h *= 0.55;
    const ramp = rng.uni(2, 6.5);
    const hold = rng.chance(0.7) ? rng.uni(0.3, 2) : rng.uni(2, 5.5);
    const v = sign * h;
    pts.push([t + ramp, v]);
    pts.push([t + ramp + hold, v + rng.uni(-5, 5)]);
    ext.push({ t: t + ramp + hold / 2, v });
    t += ramp + hold;
    sign = rng.chance(0.86) ? -sign : sign;
  }
  pts.push([t1, 0]);
  const out = new Float64Array(n);
  let k = 0;
  for (let i = Math.floor(t0 * FS); i < Math.min(n, Math.ceil(t1 * FS)); i++) {
    const tt = i / FS;
    while (k < pts.length - 2 && tt > pts[k + 1][0]) k++;
    const [ta, va] = pts[k];
    const [tb, vb] = pts[k + 1];
    const u = clamp((tt - ta) / (tb - ta), 0, 1);
    out[i] = va + (vb - va) * (0.8 * u + 0.2 * smoothstep(u));
  }
  return { sig: out, pts: ext };
}

// Эктопические комплексы и электрические помехи (видны только при прямой ЭКГ плода).
function ectopyComp(rng, n, t0, t1, perMin) {
  const sig = new Float64Array(n);
  const times = [];
  let t = t0 + rng.uni(1, 4);
  while (t < t1 - 1) {
    const i = Math.round(t * FS);
    if (rng.chance(0.82)) {
      // преждевременный удар (короткий RR) → компенсаторная пауза (длинный RR)
      sig[i] += rng.uni(24, 58);
      sig[i + 1] -= rng.uni(18, 46);
      if (rng.chance(0.25)) sig[i + 2] -= rng.uni(4, 12);
    } else {
      sig[i] += (rng.chance(0.55) ? 1 : -1) * rng.uni(28, 70);
    }
    times.push(t);
    const gap = rng.chance(0.18) ? rng.uni(0.8, 2.2) : (-Math.log(1 - rng.next()) * 60) / perMin;
    t += Math.max(0.8, gap);
  }
  return { sig, times };
}

// ---------------------------------------------------------------- матка и мать

function contraction(t0, dur, amp, rng) {
  return { t0, dur, amp, riseFrac: rng.uni(0.42, 0.52), sharp: rng.uni(1.0, 1.3), pushes: [] };
}

function contractionShape(t, c) {
  const u = t - c.t0;
  if (u <= 0 || u >= c.dur) return 0;
  const tr = c.dur * c.riseFrac;
  const v = u < tr ? 0.5 * (1 - Math.cos((Math.PI * u) / tr)) : 0.5 * (1 + Math.cos((Math.PI * (u - tr)) / (c.dur - tr)));
  return Math.pow(v, c.sharp);
}

const peakTime = (c) => c.t0 + c.dur * c.riseFrac;

// Схватки на отрезке [tA, tB): интервалы между началами схваток, длительность, амплитуда.
function contractions(rng, tA, tB, { every, dur = [60, 90], amp = [35, 60], first }) {
  const out = [];
  let t = first ?? tA + rng.uni(10, every[1] * 0.6);
  while (t < tB - 20) {
    const d = rng.uni(dur[0], dur[1]);
    out.push(contraction(t, d, rng.uni(amp[0], amp[1]), rng));
    t += rng.uni(every[0], every[1]);
  }
  return out;
}

function addPushes(rng, cons, count = [2, 4]) {
  for (const c of cons) {
    const k = rng.int(count[0], count[1]);
    let t = c.t0 + c.dur * rng.uni(0.18, 0.28);
    for (let j = 0; j < k && t < c.t0 + c.dur - 8; j++) {
      const d = rng.uni(6, 11);
      c.pushes.push({ t, d, amp: rng.uni(20, 40) });
      t += d + rng.uni(2, 5);
    }
  }
}

function buildToco(rng, n, cons, { tone = 12, breath = 0.9, moves = 3, noise = 0.35 } = {}) {
  const toco = new Float64Array(n);
  const drift = bandNoise(rng, n, 0, 0.004);
  const wob = bandNoise(rng, n, 0.02, 0.12);
  const bslow = bandNoise(rng, n, 0, 0.02);
  const bamp = bandNoise(rng, n, 0, 0.01);
  let ph = rng.uni(0, 2 * Math.PI);
  for (let i = 0; i < n; i++) {
    ph += (2 * Math.PI * (0.27 + 0.03 * bslow[i])) / FS;
    toco[i] = tone + 2.2 * drift[i] + breath * (0.75 + 0.25 * bamp[i]) * Math.sin(ph) + noise * rng.norm();
  }
  for (const c of cons) {
    const i0 = Math.max(0, Math.floor(c.t0 * FS));
    const i1 = Math.min(n, Math.ceil((c.t0 + c.dur) * FS));
    for (let i = i0; i < i1; i++) {
      const s = contractionShape(i / FS, c);
      toco[i] += c.amp * s * (1 + 0.06 * wob[i]);
    }
    for (const p of c.pushes) addBump(toco, p.t, 1.6, Math.max(1, p.d - 4), 2.2, p.amp);
  }
  // движения матери, кашель, смена положения — короткие пики
  for (let k = 0; k < moves; k++) {
    const t = rng.uni(20, n / FS - 20);
    addBump(toco, t, rng.uni(0.6, 1.5), rng.uni(0, 2.5), rng.uni(1, 3), rng.uni(8, 32));
  }
  for (let i = 0; i < n; i++) toco[i] = clamp(Math.round(toco[i] * 2) / 2, 0, 100);
  return toco;
}

function buildMhr(rng, n, cons, { base = 86 } = {}) {
  const drift = baselineDrift(rng, n, base, 2);
  const v = variability(rng, n, 7, { jag: 0.25, stv: 0.5 });
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = drift[i] + v[i];
  for (const c of cons) {
    const i0 = Math.max(0, Math.floor(c.t0 * FS));
    const i1 = Math.min(n, Math.ceil((c.t0 + c.dur) * FS));
    for (let i = i0; i < i1; i++) m[i] += 6 * contractionShape(i / FS, c);
    for (const p of c.pushes) addBump(m, p.t, 3, p.d - 2, 5, rng.uni(7, 14));
  }
  return movingAvg(m, 3);
}

// Потери сигнала: пуассоновский поток коротких разрывов + разрывы во время потуг.
function makeGaps(rng, durSec, { rate = 0.1, len = [2, 9], pushes = [], pushProb = 0.3 } = {}) {
  const gaps = [];
  let t = (-Math.log(1 - rng.next()) * 60) / rate;
  while (t < durSec - 5) {
    const d = rng.chance(0.12) ? rng.uni(12, 28) : rng.uni(len[0], len[1]);
    gaps.push({ t0: t, t1: t + d });
    t += d + (-Math.log(1 - rng.next()) * 60) / rate;
  }
  if (!gaps.length) {
    const s = rng.uni(60, durSec - 60);
    gaps.push({ t0: s, t1: s + rng.uni(2, 6) });
  }
  for (const p of pushes) {
    if (rng.chance(pushProb)) {
      const s = p.t + rng.uni(0, p.d * 0.5);
      gaps.push({ t0: s, t1: s + rng.uni(2, 7) });
    }
  }
  return gaps;
}

function decelEarly(ev, c, depth) {
  const i0 = Math.max(0, Math.floor(c.t0 * FS));
  const i1 = Math.min(ev.length, Math.ceil((c.t0 + c.dur) * FS));
  for (let i = i0; i < i1; i++) ev[i] -= depth * contractionShape(i / FS, c);
}

function decelLate(ev, c, depth, lag) {
  const s = { ...c, t0: c.t0 + lag, dur: c.dur * 1.1 };
  const i0 = Math.max(0, Math.floor(s.t0 * FS));
  const i1 = Math.min(ev.length, Math.ceil((s.t0 + s.dur) * FS));
  for (let i = i0; i < i1; i++) ev[i] -= depth * contractionShape(i / FS, s);
}

function decelVariable(ev, rng, t, depth) {
  const fall = rng.uni(6, 14);
  const hold = rng.uni(4, 22);
  const rec = rng.uni(8, 18);
  if (rng.chance(0.55)) addBump(ev, t - 14, 5, 3, 5, rng.uni(5, 9));
  addBump(ev, t, fall, hold, rec, -depth);
  if (rng.chance(0.5)) addBump(ev, t + fall + hold + rec - 3, 4, 3, 7, rng.uni(5, 10));
  return t + fall + hold + rec;
}

// Акцелерации на отрезке; большинство сопровождается шевелением плода.
function placeAccels(rng, ev, fm, tA, tB, { every = [200, 420], amp = [18, 28], dur = [28, 75], first } = {}) {
  const list = [];
  let t = first ?? tA + rng.uni(40, every[0]);
  while (t < tB - 50) {
    const d = rng.uni(dur[0], dur[1]);
    const a = rng.uni(amp[0], amp[1]);
    const rise = clamp(d * 0.3, 7, 18);
    const fall = clamp(d * 0.35, 8, 24);
    const plat = Math.max(2, d - rise - fall);
    addBump(ev, t, rise, plat, fall, a);
    if (rng.chance(0.4)) addBump(ev, t + rise, plat * 0.5, 1, plat * 0.5, rng.uni(3, 6));
    list.push({ t0: t, t1: t + d, amp: a });
    if (rng.chance(0.85)) fm.push({ t: t + rng.uni(-6, 4), d: rng.uni(4, 16) });
    if (rng.chance(0.35)) fm.push({ t: t + rng.uni(12, 30), d: rng.uni(3, 8) });
    t += d + rng.uni(every[0], every[1]);
  }
  return list;
}

function randomMoves(rng, fm, tA, tB, perMin) {
  let t = tA + (-Math.log(1 - rng.next()) * 60) / perMin;
  while (t < tB) {
    fm.push({ t, d: rng.uni(2, 9) });
    t += (-Math.log(1 - rng.next()) * 60) / perMin;
  }
}

function modeAt(modes, t) {
  let m = modes[0].fhr;
  for (const x of modes) if (x.t <= t) m = x.fhr;
  return m;
}

// Модель регистрации: УЗ-канал усредняет (автокорреляция), прямая ЭКГ — нет.
function observe(trueFhr, { modes, ectopy, gaps }) {
  const n = trueFhr.length;
  const us = movingAvg(trueFhr, 3);
  const ectUS = ectopy ? movingAvg(ectopy.map((v) => v * 0.1), 7) : null;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const fecg = modeAt(modes, i / FS) === 'FECG';
    let v = fecg ? trueFhr[i] + (ectopy ? ectopy[i] : 0) : us[i] + (ectUS ? ectUS[i] : 0);
    v = Math.round(v * 4) / 4;
    out[i] = v < 50 || v > 210 ? NaN : v;
  }
  for (const g of gaps) {
    for (let i = Math.max(0, Math.floor(g.t0 * FS)); i < Math.min(n, Math.ceil(g.t1 * FS)); i++) out[i] = NaN;
  }
  return out;
}

const pad2 = (v) => String(v).padStart(2, '0');

function context(rng, setting, extra = {}) {
  return {
    setting,
    date: `${pad2(rng.int(1, 28))}.${pad2(rng.int(1, 12))}.${rng.pick(['25', '26'])}`,
    clock: rng.int(7, 21) * 3600 + rng.int(0, 59) * 60 + rng.int(0, 59),
    ...extra,
  };
}

// Метки разметки (учебная «ручка»): точки на кривой и вершины циклов.
function valueAt(arr, t) {
  const i = Math.round(t * FS);
  for (let d = 0; d < 12; d++) {
    if (arr[i + d] === arr[i + d]) return arr[i + d];
    if (arr[i - d] === arr[i - d]) return arr[i - d];
  }
  return NaN;
}

function localExtreme(arr, t, win, dir) {
  const i0 = Math.max(0, Math.round((t - win) * FS));
  const i1 = Math.min(arr.length, Math.round((t + win) * FS));
  let best = NaN;
  let bt = t;
  for (let i = i0; i < i1; i++) {
    const v = arr[i];
    if (v === v && (best !== best || (dir > 0 ? v > best : v < best))) {
      best = v;
      bt = i / FS;
    }
  }
  return { t: bt, v: best };
}

function cycleMark(fhr, peaks, tFrom) {
  const ps = peaks.filter((p) => p >= tFrom);
  if (ps.length < 3) return null;
  const w0 = ps[0] - 2;
  const inMin = ps.filter((p) => p >= w0 && p < w0 + 60);
  const ts = inMin.map((p) => localExtreme(fhr, p, 2.5, 1));
  return { k: 'cyc', t0: w0, t1: w0 + 60, ts: ts.map((x) => x.t), ys: ts.map((x) => x.v), label: `${inMin.length} ${plural(inMin.length, 'цикл', 'цикла', 'циклов')} за 1 мин` };
}

export function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function ampMark(fhr, peaks, tFrom, label) {
  const p = peaks.find((x) => x >= tFrom);
  if (p === undefined) return null;
  const hi = localExtreme(fhr, p, 3, 1);
  const lo = localExtreme(fhr, hi.t + 6, 6, -1);
  const a = Math.round(hi.v - lo.v);
  return { k: 'amp', t: hi.t + 1.5, lo: lo.v, hi: hi.v, label: label ? label(a) : `≈ ${a} уд/мин` };
}

// ---------------------------------------------------------------- сценарии

function genTypical(rng, o) {
  const setting = o.setting ?? (o.variant && rng.chance(0.3) ? 'labor1' : 'antenatal');
  const durMin = o.durMin ?? 40;
  const n = durMin * SPM;
  const T = durMin * 60;
  const B = Math.round(rng.uni(138, 152));
  const cpm = rng.uni(3.3, 4.5);
  const p2p = rng.uni(9, 13);
  const base = baselineDrift(rng, n, B, 0.8);
  const osc = oscillator(rng, n, { cpm, p2p, fJit: 0.045, aJit: 0.13, shape: 'sine' });
  const tiny = variability(rng, n, 2, { jag: 0.15, stv: 0.25 });
  const fhrTrue = new Float64Array(n);
  for (let i = 0; i < n; i++) fhrTrue[i] = base[i] + osc.sig[i] + tiny[i];

  const cons =
    setting === 'antenatal'
      ? contractions(rng, 0, T, { every: [480, 900], dur: [40, 75], amp: [8, 22] })
      : contractions(rng, 0, T, { every: [170, 260], dur: [55, 85], amp: [30, 55] });
  const toco = buildToco(rng, n, cons, { tone: rng.uni(8, 14), breath: rng.uni(0.5, 1.1), moves: rng.int(2, 5) });
  const fm = [];
  randomMoves(rng, fm, 30, T - 30, 0.05);
  const modes = [{ t: 0, fhr: 'US' }];
  const gaps = makeGaps(rng, T, { rate: 0.07 });
  const fhr = observe(fhrTrue, { modes, gaps });

  const pk = osc.peaks;
  const marks = [
    { k: 'base', t0: 0, t1: T, y: B, label: `Базальный ритм ≈ ${B}` },
    { k: 'span', t0: 0, t1: T, label: `Волны без перерыва ${durMin} мин · акцелераций нет`, row: 0 },
    cycleMark(fhr, pk, 6.2 * 60),
    ampMark(fhr, pk, 9 * 60),
    cycleMark(fhr, pk, 21 * 60),
    { k: 'pt', t: localExtreme(fhr, pk.find((p) => p > 8 * 60 + 40), 3, 1).t, label: 'Гладкая округлая вершина', side: 'up', view: 'lupa' },
    { k: 'pt', t: pk.find((p) => p > 11 * 60) + 30 / cpm, label: 'Нет мелкой «зубчатости»', side: 'down', view: 'lupa' },
  ];
  return {
    durMin,
    fhr,
    toco,
    mhr: null,
    fm,
    modes,
    gaps,
    notes: setting === 'antenatal' ? [{ t: 20, text: 'НСТ' }] : [],
    cons,
    marks,
    ctx: context(rng, setting, { ga: setting === 'antenatal' ? `${rng.int(30, 36)} нед` : `${rng.int(37, 40)} нед` }),
    facts: { baseline: B, cpm, p2p, patternFrom: 0, patternTo: T, peaks: pk },
    lupa: [6 * 60, 13 * 60],
  };
}

function genAtypical(rng, o) {
  const persistent = o.persistent ?? (o.variant ? rng.chance(0.45) : false);
  const durMin = o.durMin ?? (persistent ? 34 : 26);
  const n = durMin * SPM;
  const T = durMin * 60;
  const tEv = persistent ? -600 : Math.round(rng.uni(7.2, 8.8) * 60);
  const B0 = Math.round(rng.uni(132, 142));
  // Острая кровопотеря: компенсаторная тахикардия выше 160 уд/мин.
  const B1 = Math.round(rng.uni(163, 174));
  const pStart = persistent ? 0 : tEv + 100;
  const cpm = rng.uni(3.0, 4.2);
  const p2p = rng.uni(13, 19);

  const base = persistent ? baselineDrift(rng, n, B1, 0.8) : baselineDrift(rng, n, 0, 0.8);
  if (!persistent) {
    const be = envelope(n, [[0, B0], [tEv + 20, B0], [tEv + 200, B1], [T, B1]]);
    for (let i = 0; i < n; i++) base[i] += be[i];
  }
  const nv = variability(rng, n, rng.uni(11, 15));
  const nvEnv = persistent ? null : envelope(n, [[0, 1], [tEv + 10, 1], [tEv + 110, 0.12], [T, 0.12]]);
  const tiny = variability(rng, n, 2.4, { jag: 0.2, stv: 0.3 });
  const osc = oscillator(rng, n, { cpm, p2p, fJit: 0.03, aJit: 0.08, shape: 'shark', t0: Math.max(0, pStart - 60) });
  const oEnv = persistent ? null : envelope(n, [[0, 0], [pStart - 60, 0], [pStart + 120, 1], [T, 1]]);
  const ev = new Float64Array(n);
  const fm = [];
  const accels = persistent ? [] : placeAccels(rng, ev, fm, 30, tEv - 60, { every: [150, 260], first: rng.uni(60, 150) });

  const fhrTrue = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const nvw = nvEnv ? nvEnv[i] : 0.12;
    const ow = oEnv ? oEnv[i] : 1;
    fhrTrue[i] = base[i] + nv[i] * nvw + tiny[i] + osc.sig[i] * ow + ev[i];
  }
  const setting = persistent ? 'antenatal' : 'labor1';
  const cons = persistent
    ? contractions(rng, 0, T, { every: [420, 800], dur: [40, 70], amp: [8, 20] })
    : contractions(rng, 0, T, { every: [170, 240], dur: [60, 90], amp: [35, 58] });
  const toco = buildToco(rng, n, cons, { tone: rng.uni(10, 16), moves: rng.int(2, 4) });
  if (!persistent) randomMoves(rng, fm, 30, tEv, 0.08);
  const modes = [{ t: 0, fhr: 'US' }];
  const gaps = makeGaps(rng, T, { rate: 0.1 });
  const fhr = observe(fhrTrue, { modes, gaps });
  const mhr = persistent ? null : buildMhr(rng, n, cons, { base: rng.uni(84, 96) });

  const pk = osc.peaks.filter((p) => p > pStart + 60);
  const tPeakL = localExtreme(fhr, pk.find((p) => p > (persistent ? 9 * 60 : tEv + 240)), 3, 1).t;
  const marks = [
    { k: 'base', t0: persistent ? 0 : pStart + 60, t1: T, y: B1, label: `${B1 > 160 ? 'Тахикардия' : 'Базальный ритм'} ≈ ${B1}` },
    { k: 'span', t0: Math.max(pStart, 0), t1: T, label: 'Регулярные волны с острыми вершинами', row: 0 },
    cycleMark(fhr, pk, persistent ? 5 * 60 : tEv + 300),
    ampMark(fhr, pk, persistent ? 12 * 60 : tEv + 420),
    { k: 'pt', t: tPeakL, label: 'Острая вершина — «зуб акулы»', side: 'up', view: 'lupa' },
    { k: 'pt', t: tPeakL + 30 / cpm, label: 'Округлое основание', side: 'down', view: 'lupa' },
  ];
  if (!persistent) {
    marks.push({ k: 'span', t0: 0, t1: tEv, label: 'Норма: вариабельность, акцелерации', row: 1 });
    marks.push({ k: 'pt', t: tEv + 140, label: 'Резкая смена картины', side: 'down', view: 'overview' });
  }
  const notes = persistent
    ? [{ t: 30, text: 'Не ощущает шевелений 12 ч' }]
    : [
        { t: tEv, text: 'Амниотомия: воды с кровью' },
        { t: Math.min(T - 200, tEv + rng.uni(6, 8) * 60), text: 'Решение: экстренное КС' },
      ];
  return {
    durMin,
    fhr,
    toco,
    mhr,
    fm,
    modes,
    gaps,
    notes,
    cons,
    marks: marks.filter(Boolean),
    ctx: context(rng, setting, { ga: `${rng.int(37, 40)} нед`, persistent }),
    facts: { baseline: B1, baselineBefore: persistent ? null : B0, cpm, p2p, patternFrom: Math.max(0, pStart), patternTo: T, event: persistent ? null : tEv, peaks: pk },
    lupa: persistent ? [8 * 60, 15 * 60] : [tEv - 120, tEv + 300],
  };
}

function genPseudo(rng, o) {
  const opioid = o.opioid ?? (o.variant ? rng.chance(0.4) : false);
  const setting = opioid ? 'labor1' : 'antenatal';
  const durMin = o.durMin ?? 40;
  const n = durMin * SPM;
  const T = durMin * 60;
  const B = Math.round(rng.uni(130, 145));
  const e0 = Math.round(rng.uni(11, 14.5) * 60);
  const e1 = e0 + Math.round(rng.uni(9, 14) * 60);
  const cpm = rng.uni(3.2, 4.6);
  const p2p = rng.uni(9, 14);

  const base = baselineDrift(rng, n, B, 1.2);
  const nv = variability(rng, n, rng.uni(11, 16));
  const nvEnv = envelope(n, [[0, 1], [e0 - 30, 1], [e0 + 60, 0.4], [e1 - 60, 0.4], [e1 + 30, 1], [T, 1]]);
  const osc = oscillator(rng, n, { cpm, p2p, fJit: 0.07, aJit: 0.2, shape: 'saw', rise: rng.uni(0.33, 0.42), t0: e0 - 60, t1: e1 + 60 });
  const oEnv = envelope(n, [[0, 0], [e0 - 40, 0], [e0 + 50, 1], [e1 - 50, 1], [e1 + 40, 0], [T, 0]]);
  const ev = new Float64Array(n);
  const fm = [];
  const a1 = placeAccels(rng, ev, fm, 0, e0 - 40, { every: [140, 260], first: rng.uni(60, 160) });
  const a2 = placeAccels(rng, ev, fm, e1 + 60, T, { every: [140, 240], first: e1 + rng.uni(70, 160) });
  randomMoves(rng, fm, e0 + 30, e1 - 30, 0.25);
  const fhrTrue = new Float64Array(n);
  for (let i = 0; i < n; i++) fhrTrue[i] = base[i] + nv[i] * nvEnv[i] + osc.sig[i] * oEnv[i] + ev[i];

  const cons = opioid
    ? contractions(rng, 0, T, { every: [190, 300], dur: [55, 85], amp: [30, 50] })
    : contractions(rng, 0, T, { every: [500, 900], dur: [40, 70], amp: [8, 20] });
  const toco = buildToco(rng, n, cons, { tone: rng.uni(8, 14), moves: rng.int(3, 6) });
  const modes = [{ t: 0, fhr: 'US' }];
  const gaps = makeGaps(rng, T, { rate: 0.08 });
  const fhr = observe(fhrTrue, { modes, gaps });
  const mhr = opioid ? buildMhr(rng, n, cons, { base: rng.uni(80, 92) }) : null;

  const pk = osc.peaks.filter((p) => p > e0 + 40 && p < e1 - 40);
  const epMin = Math.round((e1 - e0) / 60);
  const marks = [
    { k: 'span', t0: 0, t1: e0, label: 'Норма: акцелерации', row: 1 },
    { k: 'span', t0: e0, t1: e1, label: `Эпизод ≈ ${epMin} мин (< 30 мин)`, row: 0 },
    { k: 'span', t0: e1, t1: T, label: 'Возврат вариабельности и акцелераций', row: 1 },
    cycleMark(fhr, pk, e0 + 90),
    { k: 'pt', t: localExtreme(fhr, pk[Math.min(pk.length - 1, 3)], 3, 1).t, label: 'Зубчатые волны, мелкая вариабельность есть', side: 'up', view: 'lupa' },
    a2[0] ? { k: 'pt', t: (a2[0].t0 + a2[0].t1) / 2, label: 'Акцелерация', side: 'up', view: 'overview' } : null,
  ];
  return {
    durMin,
    fhr,
    toco,
    mhr,
    fm,
    modes,
    gaps,
    notes: opioid ? [{ t: 40, text: 'Тримеперидин 20 мг в/м (40 мин назад)' }] : [{ t: 20, text: 'НСТ' }],
    cons,
    marks: marks.filter(Boolean),
    ctx: context(rng, setting, { ga: opioid ? `${rng.int(38, 41)} нед` : `${rng.int(34, 39)} нед`, opioid }),
    facts: { baseline: B, cpm, p2p, patternFrom: e0, patternTo: e1, accels: a1.length + a2.length, peaks: pk },
    lupa: [e0 - 150, e0 + 270],
  };
}

function genZigzag(rng, o) {
  const second = o.second ?? (o.variant ? rng.chance(0.75) : true);
  const durMin = o.durMin ?? 32;
  const n = durMin * SPM;
  const T = durMin * 60;
  const z0 = Math.round(rng.uni(8, 10) * 60);
  const zLen = Math.round(rng.uni(12, 16) * 60);
  const tStop = z0 + zLen - Math.round(rng.uni(60, 100));
  const z1 = z0 + zLen;
  const B0 = Math.round(rng.uni(134, 146));
  const B1 = B0 + Math.round(rng.uni(2, 8));

  const base = baselineDrift(rng, n, 0, 1.2);
  const be = envelope(n, [[0, B0], [z0, B0], [z1, B1], [T, B1]]);
  for (let i = 0; i < n; i++) base[i] += be[i];
  const nv = variability(rng, n, rng.uni(9, 14));
  const nvEnv = envelope(n, [[0, 1], [z0, 1], [z0 + 60, 0.8], [z1 - 60, 0.8], [z1 + 60, 1], [T, 1]]);
  const zz = zigzagComp(rng, n, z0, z1);
  const zEnv = envelope(n, [[0, 0], [z0, 0], [z0 + 40, 1], [tStop + 30, 1], [z1, 0.25], [z1 + 30, 0], [T, 0]]);

  const cons = [
    ...contractions(rng, 0, z0 - 30, { every: [140, 175], dur: [60, 85], amp: [40, 62], first: rng.uni(20, 60) }),
    ...contractions(rng, z0 - 30, tStop + 40, { every: [80, 96], dur: [52, 72], amp: [40, 62], first: z0 - 10 }),
    ...contractions(rng, tStop + 60, T, { every: [190, 250], dur: [55, 80], amp: [35, 55], first: tStop + rng.uni(100, 150) }),
  ];
  if (second) addPushes(rng, cons.filter((c) => c.t0 < tStop));
  const ev = new Float64Array(n);
  for (const c of cons) {
    if (c.t0 < z0 - 20) {
      if (rng.chance(0.7)) decelEarly(ev, c, rng.uni(8, 15));
    } else if (c.t0 < tStop + 30) {
      if (rng.chance(0.55)) decelVariable(ev, rng, peakTime(c) - rng.uni(8, 18), rng.uni(18, 40));
    }
  }
  const fm = [];
  const acc = placeAccels(rng, ev, fm, tStop + 180, T, { every: [180, 300], amp: [17, 24], first: tStop + rng.uni(200, 280) });
  randomMoves(rng, fm, 20, T - 20, 0.12);
  const fhrTrue = new Float64Array(n);
  for (let i = 0; i < n; i++) fhrTrue[i] = base[i] + nv[i] * nvEnv[i] + zz.sig[i] * zEnv[i] + ev[i];

  const toco = buildToco(rng, n, cons, { tone: rng.uni(12, 18), moves: rng.int(2, 4), breath: 1.2 });
  const modes = [{ t: 0, fhr: 'US' }];
  const pushes = cons.flatMap((c) => c.pushes);
  const gaps = makeGaps(rng, T, { rate: 0.18, pushes, pushProb: 0.35 });
  const fhr = observe(fhrTrue, { modes, gaps });
  const mhr = buildMhr(rng, n, cons, { base: rng.uni(88, 100) });

  // самый крупный размах внутри эпизода — для подписи амплитуды
  let big = null;
  for (let k = 0; k < zz.pts.length - 1; k++) {
    const a = zz.pts[k];
    const b = zz.pts[k + 1];
    if (a.t > z0 + 90 && b.t < tStop && a.v * b.v < 0 && (!big || Math.abs(a.v - b.v) > big.d)) big = { ta: a.t, tb: b.t, d: Math.abs(a.v - b.v) };
  }
  const tach = cons.filter((c) => c.t0 >= z0 && c.t0 < z0 + 600).length;
  const marks = [
    { k: 'span', t0: 0, t1: z0, label: 'Нормальная вариабельность', row: 1 },
    { k: 'span', t0: z0, t1: z1, label: `ZigZag ≈ ${Math.round(zLen / 60)} мин (< 30 мин)`, row: 0 },
    { k: 'span', t0: z1, t1: T, label: 'После остановки окситоцина', row: 1 },
    big
      ? (() => {
          const hi = localExtreme(fhr, (big.ta + big.tb) / 2, Math.abs(big.tb - big.ta) / 2 + 3, 1);
          const lo = localExtreme(fhr, (big.ta + big.tb) / 2, Math.abs(big.tb - big.ta) / 2 + 3, -1);
          return { k: 'amp', t: Math.max(hi.t, lo.t) + 2, lo: lo.v, hi: hi.v, label: `${Math.round(hi.v - lo.v)} уд/мин (> 25)` };
        })()
      : null,
    { k: 'pt', t: z0 + 150, label: 'Хаотичные скачки вверх-вниз', side: 'up', view: 'lupa' },
    { k: 'toco', t0: z0, t1: z0 + 600, label: tach > 5 ? `Тахисистолия: ${tach} схваток за 10 мин` : `${tach} схваток за 10 мин` },
  ];
  if (acc[0]) marks.push({ k: 'pt', t: (acc[0].t0 + acc[0].t1) / 2, label: 'Акцелерация', side: 'up', view: 'overview' });
  return {
    durMin,
    fhr,
    toco,
    mhr,
    fm,
    modes,
    gaps,
    notes: [
      { t: 25, text: second ? 'II период · окситоцин 8 мЕд/мин · потуги' : 'Окситоцин 8 мЕд/мин' },
      { t: z0 - 100, text: 'Окситоцин ↑ 12 мЕд/мин' },
      { t: tStop, text: second ? 'Окситоцин стоп · потуги прекращены' : 'Окситоцин остановлен' },
    ],
    cons,
    marks: marks.filter(Boolean),
    ctx: context(rng, second ? 'labor2' : 'labor1', { ga: `${rng.int(39, 41)} нед`, second }),
    facts: { baseline: B0, patternFrom: z0, patternTo: z1, stop: tStop, tach, zz: zz.pts },
    lupa: [z0 - 150, z0 + 270],
  };
}

function genSaltatory(rng, o) {
  const durMin = o.durMin ?? 42;
  const n = durMin * SPM;
  const T = durMin * 60;
  const B = Math.round(rng.uni(138, 150));
  const bw = rng.uni(36, 44);
  const base = baselineDrift(rng, n, B, 1.5);
  const s = bandNoise(rng, n, 0.028, 0.13);
  const sj = bandNoise(rng, n, 0.15, 0.45);
  for (let i = 0; i < n; i++) s[i] += 0.22 * sj[i];
  const rms = lowpass(s.map((v) => v * v), 0.006);
  for (let i = 0; i < n; i++) s[i] /= Math.sqrt(Math.max(rms[i], 1e-6));
  const sm = movingAvg(s, 3);
  const k = bw / bandwidth(sm, 0, n);
  const nv = variability(rng, n, 4, { jag: 0.3, stv: 0.9 });
  const fhrTrue = new Float64Array(n);
  for (let i = 0; i < n; i++) fhrTrue[i] = base[i] + s[i] * k + nv[i];

  const cons = contractions(rng, 0, T, { every: [260, 440], dur: [50, 80], amp: [25, 45] });
  const toco = buildToco(rng, n, cons, { tone: rng.uni(10, 15), moves: rng.int(3, 5) });
  const fm = [];
  randomMoves(rng, fm, 20, T - 20, 0.15);
  const modes = [{ t: 0, fhr: 'US' }];
  const gaps = makeGaps(rng, T, { rate: 0.1 });
  const fhr = observe(fhrTrue, { modes, gaps });

  const rangesS = minuteRanges(fhr, 0, n);
  let wMin = 14;
  for (let m = 12; m < rangesS.length - 2; m++) {
    if (rangesS[m] >= 28 && rangesS[m] <= bw + 6) {
      wMin = m;
      break;
    }
  }
  const w0 = wMin * 60;
  const lo = Math.min(...finiteValues(fhr, w0 * FS, (w0 + 60) * FS));
  const hi = Math.max(...finiteValues(fhr, w0 * FS, (w0 + 60) * FS));
  const marks = [
    { k: 'band', t0: w0, t1: w0 + 60, lo, hi, label: `Полоса ${Math.round(hi - lo)} уд/мин за 1 мин (> 25)` },
    { k: 'span', t0: 0, t1: T, label: `Широкая полоса без перерыва ${durMin} мин (> 30 мин)`, row: 0 },
    { k: 'base', t0: 0, t1: T, y: B, label: `Базальный ритм ≈ ${B}` },
    { k: 'pt', t: 11 * 60 + 40, label: 'Равномерная ширина, без хаотичных провалов', side: 'up', view: 'lupa' },
  ];
  return {
    durMin,
    fhr,
    toco,
    mhr: null,
    fm,
    modes,
    gaps,
    notes: [{ t: 25, text: 'Поступление · нерегулярные схватки' }],
    cons,
    marks,
    ctx: context(rng, 'labor1', { ga: `${rng.int(38, 41)} нед` }),
    facts: { baseline: B, bw, patternFrom: 0, patternTo: T },
    lupa: [w0 - 200, w0 + 220],
  };
}

function genPorcupine(rng, o) {
  const switchToUS = o.switchToUS ?? (o.variant ? rng.chance(0.65) : true);
  const durMin = o.durMin ?? 30;
  const n = durMin * SPM;
  const T = durMin * 60;
  const B = Math.round(rng.uni(128, 142));
  const tSw = switchToUS ? Math.round(rng.uni(17, 20) * 60) : T + 1;
  const base = baselineDrift(rng, n, B, 1.3);
  const nv = variability(rng, n, rng.uni(10, 15), { stv: 1.1 });
  const ev = new Float64Array(n);
  const fm = [];
  const acc = placeAccels(rng, ev, fm, 0, T, { every: [220, 420], first: rng.uni(100, 220) });
  const cons = contractions(rng, 0, T, { every: [170, 240], dur: [60, 90], amp: [35, 60] });
  for (const c of cons) if (rng.chance(0.45)) decelEarly(ev, c, rng.uni(8, 18));
  const ect = ectopyComp(rng, n, 0, Math.min(T, tSw), rng.uni(4, 7));
  const fhrTrue = new Float64Array(n);
  for (let i = 0; i < n; i++) fhrTrue[i] = base[i] + nv[i] + ev[i];
  const modes = switchToUS ? [{ t: 0, fhr: 'FECG' }, { t: tSw, fhr: 'US' }] : [{ t: 0, fhr: 'FECG' }];
  const gaps = makeGaps(rng, T, { rate: 0.05 }).filter((g) => g.t0 > tSw || rng.chance(0.4));
  if (!gaps.length) {
    const g0 = rng.uni(120, T - 120);
    gaps.push({ t0: g0, t1: g0 + rng.uni(2, 5) });
  }
  const fhr = observe(fhrTrue, { modes, ectopy: ect.sig, gaps });
  const toco = buildToco(rng, n, cons, { tone: rng.uni(10, 16), moves: rng.int(2, 4) });
  const mhr = buildMhr(rng, n, cons, { base: rng.uni(80, 92) });

  // самая заметная игла в окне лупы
  const lupa = switchToUS ? [tSw - 270, tSw + 150] : [8 * 60, 15 * 60];
  const spikeAt = (t) => {
    const i = Math.round(t * FS);
    const loc = median(finiteValues(fhr, i - 12, i + 12));
    const vals = [fhr[i], fhr[i + 1]].filter((v) => v === v);
    const v = vals.length ? Math.max(...vals) : NaN;
    return { v, d: v - loc, loc };
  };
  const good = (t) => {
    const q = spikeAt(t);
    const i = Math.round(t * FS);
    const wide = median(finiteValues(fhr, i - 120, i + 120));
    return q.d > 28 && q.v < 200 && Math.abs(q.loc - B) < 10 && Math.abs(wide - B) < 7;
  };
  const spikeT =
    ect.times.find((t) => t > lupa[0] + 100 && t < Math.min(tSw, lupa[1]) - 40 && good(t)) ??
    ect.times.find((t) => t > lupa[0] + 40 && t < Math.min(tSw, lupa[1]) - 20 && good(t)) ??
    ect.times.find((t) => t > 60 && t < Math.min(tSw, T) - 30 && good(t)) ??
    lupa[0] + 60;
  const spikeV = spikeAt(spikeT).v;
  const marks = [
    { k: 'base', t0: 0, t1: T, y: B, label: `Истинный базальный ритм ≈ ${B} — виден по центру` },
    { k: 'span', t0: 0, t1: Math.min(T, tSw), label: 'Скальп-электрод: «иглы» вверх и вниз', row: 0 },
    { k: 'pt', t: spikeT, y: spikeV === spikeV ? spikeV : undefined, label: 'Игла шириной в 1–2 удара', side: 'up', view: 'lupa' },
    { k: 'mhr', t: 4 * 60 + 30, label: 'Пульс матери (MHR) — другой уровень' },
  ];
  if (switchToUS) marks.push({ k: 'span', t0: tSw, t1: T, label: 'Наружный датчик: игл нет', row: 1 });
  const notes = [{ t: 25, text: 'Скальп-электрод (FECG)' }];
  if (switchToUS) notes.push({ t: tSw, text: 'Переход на наружный датчик (US)' });
  return {
    durMin,
    fhr,
    toco,
    mhr,
    fm,
    modes,
    gaps,
    notes,
    cons,
    marks,
    ctx: context(rng, 'labor1', { ga: `${rng.int(38, 41)} нед`, switchToUS }),
    facts: { baseline: B, patternFrom: 0, patternTo: Math.min(T, tSw), switchAt: switchToUS ? tSw : null, spikes: ect.times.length },
    lupa,
  };
}

function genNormal(rng, o) {
  const setting = o.setting ?? (rng.chance(0.5) ? 'antenatal' : 'labor1');
  const durMin = o.durMin ?? 32;
  const n = durMin * SPM;
  const T = durMin * 60;
  const B = Math.round(rng.uni(122, 150));
  const base = baselineDrift(rng, n, B, 1.5);
  const nv = variability(rng, n, rng.uni(8, 17));
  const ev = new Float64Array(n);
  const fm = [];
  const acc = placeAccels(rng, ev, fm, 0, T, { every: [150, 330], first: rng.uni(40, 200) });
  const cons =
    setting === 'antenatal'
      ? contractions(rng, 0, T, { every: [480, 900], dur: [40, 70], amp: [8, 20] })
      : contractions(rng, 0, T, { every: [170, 280], dur: [55, 85], amp: [30, 55] });
  if (setting !== 'antenatal') for (const c of cons) if (rng.chance(0.35)) decelEarly(ev, c, rng.uni(8, 16));
  randomMoves(rng, fm, 20, T - 20, 0.1);
  const fhrTrue = new Float64Array(n);
  for (let i = 0; i < n; i++) fhrTrue[i] = base[i] + nv[i] + ev[i];
  const toco = buildToco(rng, n, cons, { tone: rng.uni(8, 15), moves: rng.int(2, 6) });
  const modes = [{ t: 0, fhr: 'US' }];
  const gaps = makeGaps(rng, T, { rate: 0.09 });
  const fhr = observe(fhrTrue, { modes, gaps });
  const mhr = setting === 'antenatal' ? null : buildMhr(rng, n, cons, { base: rng.uni(78, 95) });
  const bwv = Math.round(bandwidth(fhr, 0, n));
  const marks = [
    { k: 'base', t0: 0, t1: T, y: B, label: `Базальный ритм ≈ ${B}` },
    { k: 'span', t0: 0, t1: T, label: `Вариабельность ≈ ${bwv} уд/мин · акцелерации есть`, row: 0 },
    ...acc.slice(0, 3).map((a) => ({ k: 'pt', t: (a.t0 + a.t1) / 2, label: 'Акцелерация', side: 'up', view: 'overview' })),
  ];
  return {
    durMin,
    fhr,
    toco,
    mhr,
    fm,
    modes,
    gaps,
    notes: setting === 'antenatal' ? [{ t: 20, text: 'НСТ' }] : [],
    cons,
    marks,
    ctx: context(rng, setting, { ga: setting === 'antenatal' ? `${rng.int(33, 39)} нед` : `${rng.int(38, 41)} нед` }),
    facts: { baseline: B, bw: bwv, accels: acc.length, patternFrom: 0, patternTo: T },
    lupa: [8 * 60, 15 * 60],
  };
}

const GENERATORS = {
  typical: genTypical,
  atypical: genAtypical,
  pseudo: genPseudo,
  zigzag: genZigzag,
  saltatory: genSaltatory,
  porcupine: genPorcupine,
  normal: genNormal,
};

// Сгенерировать ленту. seed — целое; одинаковый seed даёт ту же ленту.
// opts.variant = true — случайный клинический контекст (для тренажёра).
export function generateStrip(kind, seed = 1, opts = {}) {
  const gen = GENERATORS[kind];
  if (!gen) throw new Error('Неизвестный паттерн: ' + kind);
  const rng = createRng(((seed >>> 0) * 2654435761) ^ hashStr(kind));
  const s = gen(rng, opts);
  s.kind = kind;
  s.seed = seed;
  s.durSec = s.durMin * 60;
  s.toco = Float32Array.from(s.toco);
  if (s.mhr) s.mhr = Float32Array.from(s.mhr);
  s.fm.sort((a, b) => a.t - b.t);
  s.fm = s.fm.filter((f) => f.t > 0 && f.t < s.durSec);
  s.marks = s.marks.filter((m) => m && [m.t, m.t0].some((v) => Number.isFinite(v)));
  s.lupa = [Math.max(0, s.lupa[0]), Math.min(s.durSec, s.lupa[1])];
  // Срок из условия клинического случая, чтобы шапка ленты совпадала с историей.
  if (Number.isFinite(opts.ga)) s.ctx.ga = `${opts.ga} нед`;
  return s;
}

export function clockText(sec) {
  const s = ((Math.round(sec) % 86400) + 86400) % 86400;
  return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}`;
}
