// Процедурные PBR-текстуры на canvas: доски, песок, грунт улицы, камень, кровля, штукатурка.
// Каждая текстура — цветовая карта + карта нормалей, выведенная из высот.
import * as THREE from 'three';

type Painter = (g: CanvasRenderingContext2D, h: CanvasRenderingContext2D, size: number, rnd: () => number) => void;

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Карта нормалей из карты высот (оператор Собеля). */
function normalFromHeight(hc: HTMLCanvasElement, strength: number): HTMLCanvasElement {
  const s = hc.width;
  const src = hc.getContext('2d')!.getImageData(0, 0, s, s).data;
  const out = document.createElement('canvas');
  out.width = out.height = s;
  const og = out.getContext('2d')!;
  const img = og.createImageData(s, s);
  const H = (x: number, y: number) => src[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255;
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const dx = (H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x - 1, y) + H(x - 1, y + 1));
      const dy = (H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x, y - 1) + H(x + 1, y - 1));
      let nx = -dx * strength, ny = -dy * strength;
      const nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l;
      const i = (y * s + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz / l * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  og.putImageData(img, 0, 0);
  return out;
}

export interface PbrTex { map: THREE.Texture; normalMap: THREE.Texture }

const cache = new Map<string, PbrTex>();

function make(key: string, size: number, normalStrength: number, paint: Painter, seed = 1): PbrTex {
  const c = cache.get(key);
  if (c) return c;
  const color = document.createElement('canvas');
  const height = document.createElement('canvas');
  color.width = color.height = height.width = height.height = size;
  const g = color.getContext('2d')!;
  const h = height.getContext('2d')!;
  h.fillStyle = '#808080';
  h.fillRect(0, 0, size, size);
  paint(g, h, size, rng(seed));
  const map = new THREE.CanvasTexture(color);
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = new THREE.CanvasTexture(normalFromHeight(height, normalStrength));
  for (const t of [map, normalMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    t.generateMipmaps = true;
  }
  const res = { map, normalMap };
  cache.set(key, res);
  return res;
}

function noise(g: CanvasRenderingContext2D, size: number, rnd: () => number, n: number, rMin: number, rMax: number, colorFn: () => string) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colorFn();
    const r = rMin + rnd() * (rMax - rMin);
    const x = rnd() * size, y = rnd() * size;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    // Бесшовность: дублируем у краёв.
    if (x < r) { g.beginPath(); g.arc(x + size, y, r, 0, Math.PI * 2); g.fill(); }
    if (y < r) { g.beginPath(); g.arc(x, y + size, r, 0, Math.PI * 2); g.fill(); }
    if (x > size - r) { g.beginPath(); g.arc(x - size, y, r, 0, Math.PI * 2); g.fill(); }
    if (y > size - r) { g.beginPath(); g.arc(x, y - size, r, 0, Math.PI * 2); g.fill(); }
  }
}

const rgba = (r: number, g: number, b: number, a: number) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

/** Доски: вертикальные (стены) с текстурой волокон, щелями и гвоздями. base — RGB. */
export function planks(key: string, base: [number, number, number], weathered = 0.5, boards = 6): PbrTex {
  return make('planks:' + key, 512, 3.5, (g, h, s, rnd) => {
    const bw = s / boards;
    for (let i = 0; i < boards; i++) {
      const tint = 0.82 + rnd() * 0.3;
      g.fillStyle = rgba(base[0] * tint, base[1] * tint, base[2] * tint, 1);
      g.fillRect(i * bw, 0, bw, s);
      // волокна
      for (let k = 0; k < 70; k++) {
        const x = i * bw + rnd() * bw;
        const dark = rnd() < 0.5;
        g.strokeStyle = dark ? rgba(0, 0, 0, 0.08 + rnd() * 0.1) : rgba(255, 230, 200, 0.05 + rnd() * 0.06);
        g.lineWidth = 0.6 + rnd() * 1.4;
        g.beginPath();
        g.moveTo(x, 0);
        for (let y = 0; y <= s; y += 32) g.lineTo(x + Math.sin(y * 0.02 + k) * 1.5, y);
        g.stroke();
        h.strokeStyle = rgba(dark ? 110 : 140, dark ? 110 : 140, dark ? 110 : 140, 0.5);
        h.lineWidth = 1;
        h.beginPath(); h.moveTo(x, 0); h.lineTo(x, s); h.stroke();
      }
      // выветривание: светлые пятна
      for (let k = 0; k < 18 * weathered; k++) {
        g.fillStyle = rgba(220, 200, 170, 0.06 + rnd() * 0.08);
        g.fillRect(i * bw + rnd() * bw, rnd() * s, 2 + rnd() * bw * 0.6, 10 + rnd() * 60);
      }
      // сучки
      if (rnd() < 0.6) {
        const kx = i * bw + bw * (0.3 + rnd() * 0.4), ky = rnd() * s;
        g.fillStyle = rgba(40, 22, 10, 0.55);
        g.beginPath(); g.ellipse(kx, ky, 3 + rnd() * 3, 6 + rnd() * 6, 0, 0, Math.PI * 2); g.fill();
        h.fillStyle = '#5a5a5a';
        h.beginPath(); h.ellipse(kx, ky, 4, 8, 0, 0, Math.PI * 2); h.fill();
      }
      // щель
      g.fillStyle = 'rgba(15,8,4,0.85)';
      g.fillRect(i * bw, 0, 2.5, s);
      h.fillStyle = '#101010';
      h.fillRect(i * bw, 0, 3, s);
      // гвозди
      for (const y of [s * 0.12, s * 0.62]) {
        g.fillStyle = 'rgba(30,30,32,0.9)';
        g.fillRect(i * bw + 6, y, 3, 3);
        g.fillRect(i * bw + bw - 9, y, 3, 3);
      }
    }
  }, key.length * 7);
}

export function sand(): PbrTex {
  return make('sand', 1024, 2.2, (g, h, s, rnd) => {
    g.fillStyle = '#c99c68';
    g.fillRect(0, 0, s, s);
    noise(g, s, rnd, 700, 8, 60, () => rgba(180 + rnd() * 40, 130 + rnd() * 30, 80 + rnd() * 25, 0.12));
    noise(g, s, rnd, 9000, 0.6, 1.8, () => (rnd() < 0.5 ? rgba(90, 60, 35, 0.35) : rgba(240, 215, 170, 0.35)));
    // ветровая рябь
    for (let y = 0; y < s; y += 6) {
      h.strokeStyle = rgba(150, 150, 150, 0.35);
      h.lineWidth = 2;
      h.beginPath();
      for (let x = 0; x <= s; x += 16) h.lineTo(x, y + Math.sin(x * 0.012 + y * 0.05) * 4 + Math.sin(x * 0.05) * 1.5);
      h.stroke();
    }
    noise(h, s, rnd, 4000, 0.5, 2, () => (rnd() < 0.5 ? '#606060' : '#a0a0a0'));
    // мелкие камешки
    for (let i = 0; i < 260; i++) {
      const x = rnd() * s, y = rnd() * s, r = 1 + rnd() * 3;
      g.fillStyle = rgba(110 + rnd() * 50, 90 + rnd() * 30, 70, 0.9);
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      h.fillStyle = '#d0d0d0';
      h.beginPath(); h.arc(x, y, r, 0, Math.PI * 2); h.fill();
    }
  }, 11);
}

export function dirtRoad(): PbrTex {
  return make('road', 1024, 2.6, (g, h, s, rnd) => {
    g.fillStyle = '#9d7650';
    g.fillRect(0, 0, s, s);
    noise(g, s, rnd, 900, 6, 50, () => rgba(120 + rnd() * 40, 85 + rnd() * 25, 55 + rnd() * 20, 0.14));
    noise(g, s, rnd, 12000, 0.6, 2, () => (rnd() < 0.5 ? rgba(60, 40, 25, 0.35) : rgba(220, 190, 150, 0.3)));
    // колеи вдоль U
    for (const v of [0.28, 0.36, 0.64, 0.72]) {
      for (let k = 0; k < 3; k++) {
        g.strokeStyle = rgba(70, 48, 30, 0.12);
        g.lineWidth = 10 + rnd() * 8;
        h.strokeStyle = rgba(70, 70, 70, 0.25);
        h.lineWidth = 12;
        const y0 = v * s + (rnd() - 0.5) * 6;
        for (const ctx of [g, h]) {
          ctx.beginPath();
          for (let x = 0; x <= s; x += 32) ctx.lineTo(x, y0 + Math.sin(x * 0.01 + k) * 3);
          ctx.stroke();
        }
      }
    }
    // следы копыт
    for (let i = 0; i < 300; i++) {
      const x = rnd() * s, y = s * (0.42 + rnd() * 0.16);
      g.fillStyle = rgba(60, 40, 25, 0.25);
      g.beginPath(); g.ellipse(x, y, 4, 5, 0, 0, Math.PI * 2); g.fill();
      h.fillStyle = '#505050';
      h.beginPath(); h.ellipse(x, y, 4, 5, 0, 0, Math.PI * 2); h.fill();
    }
    noise(h, s, rnd, 5000, 0.5, 2.5, () => (rnd() < 0.5 ? '#5a5a5a' : '#a8a8a8'));
  }, 23);
}

export function rock(): PbrTex {
  return make('rock', 512, 4, (g, h, s, rnd) => {
    // слоистый песчаник (страты по V)
    for (let y = 0; y < s; y++) {
      const band = Math.sin(y * 0.09) * 0.5 + Math.sin(y * 0.023 + 1) * 0.5;
      const r = 165 + band * 25, gg = 100 + band * 18, b = 70 + band * 12;
      g.fillStyle = rgba(r, gg, b, 1);
      g.fillRect(0, y, s, 1);
      const hv = 128 + band * 50;
      h.fillStyle = rgba(hv, hv, hv, 1);
      h.fillRect(0, y, s, 1);
    }
    noise(g, s, rnd, 3000, 1, 6, () => rgba(rnd() * 80 + 90, rnd() * 50 + 60, 40, 0.15));
    noise(h, s, rnd, 3000, 1, 8, () => (rnd() < 0.5 ? 'rgba(40,40,40,0.4)' : 'rgba(220,220,220,0.4)'));
    for (let i = 0; i < 40; i++) {
      h.strokeStyle = 'rgba(20,20,20,0.7)';
      g.strokeStyle = 'rgba(50,25,15,0.35)';
      const x = rnd() * s, y = rnd() * s;
      for (const ctx of [g, h]) {
        ctx.lineWidth = 1 + rnd() * 2;
        ctx.beginPath(); ctx.moveTo(x, y);
        let cx = x, cy = y;
        for (let k = 0; k < 6; k++) { cx += (rnd() - 0.5) * 30; cy += rnd() * 25; ctx.lineTo(cx, cy); }
        ctx.stroke();
      }
    }
  }, 31);
}

/** Гофрированное железо для крыш — с ржавчиной. */
export function tin(): PbrTex {
  return make('tin', 512, 5, (g, h, s, rnd) => {
    for (let x = 0; x < s; x++) {
      const w = Math.sin((x / s) * Math.PI * 2 * 16);
      const v = 120 + w * 40;
      g.fillStyle = rgba(v * 0.85 + 20, v * 0.8 + 15, v * 0.75 + 10, 1);
      g.fillRect(x, 0, 1, s);
      const hv = 128 + w * 110;
      h.fillStyle = rgba(hv, hv, hv, 1);
      h.fillRect(x, 0, 1, s);
    }
    noise(g, s, rnd, 500, 4, 40, () => rgba(130 + rnd() * 50, 60 + rnd() * 20, 25, 0.18 + rnd() * 0.2));
    noise(g, s, rnd, 4000, 0.5, 2, () => rgba(60, 30, 15, 0.3));
  }, 41);
}

/** Деревянная дранка (крыша). */
export function shingles(): PbrTex {
  return make('shingles', 512, 4, (g, h, s, rnd) => {
    const rows = 16, rh = s / rows;
    for (let r = 0; r < rows; r++) {
      let x = (r % 2) * 14 - 14;
      while (x < s) {
        const w = 18 + rnd() * 22, t = 0.6 + rnd() * 0.4;
        g.fillStyle = rgba(95 * t, 70 * t, 50 * t, 1);
        g.fillRect(x, r * rh, w - 2, rh);
        const grd = h.createLinearGradient(0, r * rh, 0, (r + 1) * rh);
        grd.addColorStop(0, '#606060'); grd.addColorStop(1, '#c0c0c0');
        h.fillStyle = grd;
        h.fillRect(x, r * rh, w - 2, rh);
        g.fillStyle = 'rgba(15,10,5,0.8)';
        g.fillRect(x + w - 2, r * rh, 2, rh);
        x += w;
      }
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(0, (r + 1) * rh - 3, s, 3);
    }
  }, 51);
}

/** Саманная штукатурка. */
export function adobe(): PbrTex {
  return make('adobe', 512, 3, (g, h, s, rnd) => {
    g.fillStyle = '#c8a07a';
    g.fillRect(0, 0, s, s);
    noise(g, s, rnd, 600, 10, 50, () => rgba(180 + rnd() * 40, 140 + rnd() * 30, 100 + rnd() * 20, 0.15));
    noise(g, s, rnd, 6000, 0.5, 2, () => rgba(100, 70, 50, 0.25));
    noise(h, s, rnd, 900, 6, 40, () => (rnd() < 0.5 ? 'rgba(90,90,90,0.25)' : 'rgba(180,180,180,0.25)'));
  }, 61);
}

/** Текстура ткани/брезента. */
export function canvasCloth(): PbrTex {
  return make('cloth', 256, 2, (g, h, s, rnd) => {
    g.fillStyle = '#d8c8a8';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < s; i += 2) {
      g.fillStyle = rgba(0, 0, 0, 0.04); g.fillRect(i, 0, 1, s); g.fillRect(0, i, s, 1);
      h.fillStyle = 'rgba(90,90,90,0.4)'; h.fillRect(i, 0, 1, s); h.fillRect(0, i, s, 1);
    }
    noise(g, s, rnd, 200, 4, 20, () => rgba(120, 90, 60, 0.08));
  }, 71);
}
