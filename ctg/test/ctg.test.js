// Проверка, что синтетические ленты соответствуют определениям паттернов
// (FIGO 2015; Tarvonen 2020, 2021; табл. 19.2 Handbook of CTG Interpretation).
import { describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 120000 });
import { FS, ALL_IDS, PATTERN_IDS, generateStrip, minuteRanges, bandwidth, quietBandwidth, dominantCpm, skewness, excursions, median, finiteValues } from '../src/ctg.js';
import { renderStrip, renderMinimap } from '../src/render.js';

// CTG_SEEDS=200 npx vitest run ctg — расширенная проверка на большем числе вариантов
const SEEDS = process.env.CTG_SEEDS ? Array.from({ length: +process.env.CTG_SEEDS }, (_, i) => i + 1) : [1, 2, 3, 5, 8, 13, 21, 34, 55, 89];
// каждая проверка — и для атласа, и для случайного клинического контекста тренажёра
const VARIANTS = [{}, { variant: true }];
const idx = (t) => Math.round(t * FS);
const share = (arr, pred) => arr.filter((v) => v === v).filter(pred).length / arr.filter((v) => v === v).length;

describe('общие свойства', () => {
  it('детерминированность: одинаковый seed — одинаковая лента', () => {
    for (const k of ALL_IDS) {
      const a = generateStrip(k, 7);
      const b = generateStrip(k, 7);
      expect(Array.from(a.fhr)).toEqual(Array.from(b.fhr));
      expect(Array.from(a.toco)).toEqual(Array.from(b.toco));
    }
  });

  it('разные seed — разные ленты', () => {
    for (const k of ALL_IDS) {
      const a = generateStrip(k, 1);
      const b = generateStrip(k, 2);
      expect(Array.from(a.fhr.slice(0, 400))).not.toEqual(Array.from(b.fhr.slice(0, 400)));
    }
  });

  it('частота 4 Гц, значения в шкале бумаги, есть потери сигнала, TOCO 0–100', () => {
    for (const k of ALL_IDS) {
      for (const seed of SEEDS.slice(0, 4)) {
        const s = generateStrip(k, seed, { variant: true });
        expect(s.fhr.length).toBe(s.durMin * 60 * FS);
        const v = finiteValues(s.fhr);
        expect(Math.min(...v)).toBeGreaterThanOrEqual(50);
        expect(Math.max(...v)).toBeLessThanOrEqual(210);
        expect(v.length).toBeLessThan(s.fhr.length); // разрывы записи
        expect(v.length / s.fhr.length).toBeGreaterThan(0.85);
        expect(Math.min(...s.toco)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...s.toco)).toBeLessThanOrEqual(100);
      }
    }
  });

  it('учебные метки ссылаются на время внутри ленты', () => {
    for (const k of ALL_IDS) {
      const s = generateStrip(k, 3);
      for (const m of s.marks) {
        const t = m.t ?? m.t0;
        expect(Number.isFinite(t)).toBe(true);
        expect(t).toBeGreaterThanOrEqual(-1);
        expect(t).toBeLessThanOrEqual(s.durSec + 1);
      }
      expect(s.lupa[1] - s.lupa[0]).toBeGreaterThan(300);
    }
  });
});

describe('типичный синусоидальный', () => {
  it('3–5 циклов/мин, амплитуда 5–15, ≥ 30 мин, без акцелераций, гладкий', () => {
    for (const seed of SEEDS) for (const o of VARIANTS) {
      const s = generateStrip('typical', seed, o);
      const n = s.fhr.length;
      expect(s.durMin).toBeGreaterThanOrEqual(30);
      const { cpm, strength } = dominantCpm(s.fhr, 0, n);
      expect(cpm).toBeGreaterThanOrEqual(3);
      expect(cpm).toBeLessThanOrEqual(5);
      expect(strength).toBeGreaterThan(0.6); // регулярность
      const bw = bandwidth(s.fhr, 0, n);
      expect(bw).toBeGreaterThanOrEqual(5);
      expect(bw).toBeLessThanOrEqual(15.5);
      expect(excursions(s.fhr, s.facts.baseline, 15, 15)).toHaveLength(0);
      expect(Math.abs(skewness(s.fhr, 0, n))).toBeLessThan(0.3);
    }
  });
});

describe('атипичный синусоидальный («зубы акулы»)', () => {
  it('регулярные волны с острыми вершинами: положительная асимметрия, 3–5 цикл/мин', () => {
    for (const seed of SEEDS) for (const o of VARIANTS) {
      const s = generateStrip('atypical', seed, o);
      const a = idx(s.facts.patternFrom + 120);
      const b = s.fhr.length;
      const { cpm, strength } = dominantCpm(s.fhr, a, b);
      expect(cpm).toBeGreaterThanOrEqual(2.8);
      expect(cpm).toBeLessThanOrEqual(4.6);
      expect(strength).toBeGreaterThan(0.5);
      // острые вершины и округлые основания дают «хвост» вверх
      expect(skewness(s.fhr, a, b)).toBeGreaterThan(0.25);
      const typ = generateStrip('typical', seed);
      expect(skewness(s.fhr, a, b)).toBeGreaterThan(Math.abs(skewness(typ.fhr, 0, typ.fhr.length)) + 0.15);
      // после события — тахикардия
      if (s.facts.baselineBefore) expect(median(finiteValues(s.fhr, a, b))).toBeGreaterThan(s.facts.baselineBefore + 7);
    }
  });

  it('вариант без события: паттерн с начала записи', () => {
    const s = generateStrip('atypical', 4, { persistent: true });
    expect(s.facts.patternFrom).toBe(0);
    expect(skewness(s.fhr, idx(60), s.fhr.length)).toBeGreaterThan(0.25);
  });
});

describe('псевдосинусоидальный', () => {
  it('эпизод < 30 мин, до и после — нормальная вариабельность и акцелерации', () => {
    for (const seed of SEEDS) for (const o of VARIANTS) {
      const s = generateStrip('pseudo', seed, o);
      const { patternFrom: e0, patternTo: e1, baseline: B } = s.facts;
      expect(e1 - e0).toBeLessThan(30 * 60);
      expect(e1 - e0).toBeGreaterThanOrEqual(8 * 60);
      const before = quietBandwidth(s.fhr, B, 0, idx(e0 - 60));
      const after = quietBandwidth(s.fhr, B, idx(e1 + 60), s.fhr.length);
      for (const bw of [before, after]) {
        expect(bw).toBeGreaterThanOrEqual(5);
        expect(bw).toBeLessThanOrEqual(25);
      }
      const { cpm } = dominantCpm(s.fhr, idx(e0 + 60), idx(e1 - 60));
      expect(cpm).toBeGreaterThanOrEqual(2.8);
      expect(cpm).toBeLessThanOrEqual(5.2);
      expect(excursions(s.fhr, B, 15, 15, 0, idx(e0)).length + excursions(s.fhr, B, 15, 15, idx(e1), s.fhr.length).length).toBeGreaterThanOrEqual(2);
      expect(excursions(s.fhr, B, 15, 15, idx(e0 + 60), idx(e1 - 60))).toHaveLength(0);
    }
  });
});

describe('ZigZag', () => {
  it('амплитуда > 25 уд/мин в течение 2–30 мин, до эпизода — норма', () => {
    for (const seed of SEEDS) for (const o of VARIANTS) {
      const s = generateStrip('zigzag', seed, o);
      const { patternFrom: z0, patternTo: z1 } = s.facts;
      expect(z1 - z0).toBeGreaterThanOrEqual(2 * 60);
      expect(z1 - z0).toBeLessThanOrEqual(30 * 60);
      const inside = minuteRanges(s.fhr, idx(z0 + 60), idx(s.facts.stop));
      expect(share(inside, (r) => r > 25)).toBeGreaterThanOrEqual(0.9);
      expect(quietBandwidth(s.fhr, s.facts.baseline, 0, idx(z0 - 30))).toBeLessThanOrEqual(25);
      expect(s.facts.tach).toBeGreaterThanOrEqual(6); // тахисистолия на фоне окситоцина
    }
  });

  it('нерегулярнее сальтаторного: разброс амплитуды по минутам больше', () => {
    const cv = (arr) => {
      const a = arr.filter((v) => v === v);
      const m = a.reduce((p, q) => p + q, 0) / a.length;
      return Math.sqrt(a.reduce((p, q) => p + (q - m) ** 2, 0) / a.length) / m;
    };
    let zz = 0;
    let sal = 0;
    for (const seed of SEEDS) {
      const z = generateStrip('zigzag', seed);
      zz += dominantCpm(z.fhr, idx(z.facts.patternFrom + 60), idx(z.facts.stop)).strength;
      const s = generateStrip('saltatory', seed);
      sal += cv(minuteRanges(s.fhr, 0, s.fhr.length));
    }
    expect(zz / SEEDS.length).toBeLessThan(0.6); // нет устойчивого ритма
    expect(sal / SEEDS.length).toBeLessThan(0.2); // полоса равномерная
  });
});

describe('сальтаторный', () => {
  it('полоса > 25 уд/мин дольше 30 мин, относительно равномерная', () => {
    for (const seed of SEEDS) for (const o of VARIANTS) {
      const s = generateStrip('saltatory', seed, o);
      const r = minuteRanges(s.fhr, 0, s.fhr.length);
      expect(s.durMin).toBeGreaterThan(30);
      expect(share(r, (v) => v > 25)).toBeGreaterThanOrEqual(0.9);
      expect(median(r)).toBeGreaterThan(30);
    }
  });
});

describe('«дикобраз»', () => {
  it('скальп-электрод: узкие иглы при сохранённом базальном ритме; на УЗ-датчике игл нет', () => {
    for (const seed of SEEDS) for (const o of VARIANTS) {
      const s = generateStrip('porcupine', seed, o);
      const B = s.facts.baseline;
      const sw = s.facts.switchAt ? idx(s.facts.switchAt) : s.fhr.length;
      const spikes = (a, b) => {
        let c = 0;
        for (let i = a + 12; i < b - 12; i++) {
          const v = s.fhr[i];
          if (v !== v) continue;
          const loc = median(finiteValues(s.fhr, i - 12, i + 12));
          if (Math.abs(v - loc) > 20) c++;
        }
        return c;
      };
      // центральная линия совпадает с базальным ритмом
      expect(Math.abs(median(finiteValues(s.fhr, 0, sw)) - B)).toBeLessThan(6);
      const perMinFECG = spikes(0, sw) / (sw / FS / 60);
      expect(perMinFECG).toBeGreaterThan(4);
      if (s.facts.switchAt) {
        const perMinUS = spikes(sw, s.fhr.length) / ((s.fhr.length - sw) / FS / 60);
        expect(perMinUS).toBeLessThan(0.6);
        // после перехода на УЗ-датчик — обычная вариабельность
        expect(quietBandwidth(s.fhr, B, sw + 240, s.fhr.length)).toBeLessThanOrEqual(25);
      }
    }
  });
});

describe('нормальная КТГ (контроль)', () => {
  it('базальный 110–160, вариабельность 5–25, ≥ 2 акцелераций', () => {
    for (const seed of SEEDS) for (const o of VARIANTS) {
      const s = generateStrip('normal', seed, o);
      const B = s.facts.baseline;
      expect(B).toBeGreaterThanOrEqual(110);
      expect(B).toBeLessThanOrEqual(160);
      const bw = quietBandwidth(s.fhr, B);
      expect(bw).toBeGreaterThanOrEqual(5);
      expect(bw).toBeLessThanOrEqual(25);
      expect(excursions(s.fhr, B, 15, 15).length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('рендер', () => {
  it('SVG без NaN/undefined, с сеткой, кривыми и разметкой; скорость меняет ширину', () => {
    for (const k of ALL_IDS) {
      const s = generateStrip(k, 2);
      const a = renderStrip(s, { speed: 1 });
      const b = renderStrip(s, { speed: 3 });
      expect(a.svg).not.toMatch(/NaN|undefined/);
      expect(b.svg).not.toMatch(/NaN|undefined/);
      expect(a.svg).toContain('class="fh"');
      expect(a.svg).toContain('class="to"');
      expect(a.svg).toContain('class="ann"');
      expect(b.W / a.W).toBeGreaterThan(2.8);
      const lupa = renderStrip(s, { speed: 3, t0: s.lupa[0], t1: s.lupa[1], view: 'lupa' });
      expect(lupa.svg).not.toMatch(/NaN|undefined/);
      expect(renderMinimap(s)).not.toMatch(/NaN|undefined/);
    }
  });

  it('без разметки нет учебного слоя', () => {
    const s = generateStrip('zigzag', 1);
    expect(renderStrip(s, { marks: false }).svg).not.toContain('class="ann"');
  });

  it('все шесть паттернов из таблицы на месте', () => {
    expect(PATTERN_IDS).toEqual(['typical', 'atypical', 'pseudo', 'zigzag', 'saltatory', 'porcupine']);
  });
});
