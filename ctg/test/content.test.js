// Целостность учебного контента: поля паттернов, ссылки на источники,
// вопросы с одним верным ответом, клинические случаи совпадают со своими лентами.
import { describe, expect, it, vi } from 'vitest';
import { PATTERN_IDS, generateStrip } from '../src/ctg.js';
import {
  ALGO,
  CASES,
  COMPARE_COLS,
  COMPARE_PAIRS,
  COMPARE_ROWS,
  DEFAULT_SEEDS,
  GLOSSARY,
  ORDER,
  PAIR_TIPS,
  PATTERNS,
  READING,
  SOURCES,
  TACTIC_Q,
  pairTip,
} from '../src/content.js';

vi.setConfig({ testTimeout: 120000 });

// Все строки внутри значения (рекурсивно), функции пропускаются.
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}

const citeKeys = (s) => [...s.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]);

describe('паттерны', () => {
  it('порядок: шесть паттернов таблицы 19.2 и норма', () => {
    expect(ORDER).toEqual([...PATTERN_IDS, 'normal']);
    for (const id of ORDER) expect(PATTERNS[id], id).toBeTruthy();
    for (const id of ORDER) expect(Number.isInteger(DEFAULT_SEEDS[id]), id).toBe(true);
  });

  it('у каждого паттерна заполнены учебные разделы', () => {
    const text = ['name', 'short', 'tagline', 'look', 'key', 'physiology', 'paper', 'alarm'];
    const lists = ['chips', 'criteria', 'signs', 'tactics', 'pitfalls', 'sources'];
    for (const id of PATTERN_IDS) {
      const p = PATTERNS[id];
      for (const f of text) expect(typeof p[f] === 'string' && p[f].trim().length > 0, `${id}.${f}`).toBe(true);
      for (const f of lists) expect(Array.isArray(p[f]) && p[f].length > 0, `${id}.${f}`).toBe(true);
      expect(p.causes.danger.length + p.causes.benign.length, `${id}.causes`).toBeGreaterThan(0);
      expect(['critical', 'high', 'watch', 'check'], `${id}.level`).toContain(p.level);
      for (const other of Object.keys(p.differ ?? {})) expect(ORDER, `${id}.differ.${other}`).toContain(other);
    }
    expect(PATTERNS.normal.level).toBe('ok');
  });
});

describe('источники', () => {
  it('каждая ссылка [[ключ]] и каждый список sources ведут на существующий источник', () => {
    const all = strings([PATTERNS, CASES.map(({ story, steps, debrief, title }) => ({ story, steps, debrief, title })), GLOSSARY, READING, ALGO, PAIR_TIPS]);
    const used = new Set(all.flatMap(citeKeys));
    for (const id of ORDER) for (const k of PATTERNS[id].sources ?? []) used.add(k);
    for (const k of used) expect(SOURCES[k], `источник ${k}`).toBeTruthy();
  });

  it('у источников есть короткая подпись и полная ссылка; DOI в правильном формате', () => {
    for (const [k, s] of Object.entries(SOURCES)) {
      expect(s.short?.length, k).toBeGreaterThan(2);
      expect(s.text?.length, k).toBeGreaterThan(30);
      if (s.doi) expect(s.doi, k).toMatch(/^10\.\d{4,9}\/\S+$/);
    }
    expect(SOURCES.handbook.text).toMatch(/Handbook of CTG Interpretation/);
  });
});

describe('вопросы о тактике', () => {
  it('в каждом вопросе ровно один верный ответ и у каждого ответа есть пояснение', () => {
    for (const [id, qs] of Object.entries(TACTIC_Q)) {
      expect(ORDER, id).toContain(id);
      for (const q of qs) {
        expect(q.options.filter((o) => o.ok).length, `${id}: ${q.q}`).toBe(1);
        for (const o of q.options) expect(o.why?.length, `${id}: ${o.t}`).toBeGreaterThan(10);
      }
    }
  });

  it('для любой ленты тренажёра находится вопрос о тактике', () => {
    for (const id of ORDER) {
      for (let seed = 1; seed <= 12; seed++) {
        const strip = generateStrip(id, seed, { variant: true });
        const qs = (TACTIC_Q[id] ?? []).filter((q) => q.when(strip));
        expect(qs.length, `${id} seed ${seed} (${strip.ctx.setting})`).toBeGreaterThan(0);
      }
    }
  });
});

describe('клинические случаи', () => {
  it('уникальные id, известный паттерн, в каждом шаге один верный ответ', () => {
    const ids = CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CASES) {
      expect(ORDER, c.id).toContain(c.kind);
      expect(c.steps.length, c.id).toBeGreaterThan(0);
      for (const s of c.steps) {
        expect(s.options.filter((o) => o.ok).length, `${c.id}: ${s.q}`).toBe(1);
        for (const o of s.options) expect(o.why?.length, `${c.id}: ${o.t}`).toBeGreaterThan(10);
      }
      expect(c.debrief.length, c.id).toBeGreaterThan(20);
    }
  });

  it('каждый паттерн встречается хотя бы в одном случае', () => {
    for (const id of ORDER) expect(CASES.some((c) => c.kind === id), id).toBe(true);
  });

  it('лента случая совпадает с историей: срок беременности и период родов', () => {
    for (const c of CASES) {
      const strip = generateStrip(c.kind, c.seed, c.opts);
      expect(strip.kind).toBe(c.kind);
      const ga = c.story.match(/(\d+)\s*нед/);
      if (ga) expect(strip.ctx.ga, c.id).toBe(`${ga[1]} нед`);
      if (/II период/.test(c.story)) expect(strip.ctx.setting, c.id).toBe('labor2');
      else if (/I период/.test(c.story)) expect(strip.ctx.setting, c.id).toBe('labor1');
      if (/НСТ/.test(c.story)) expect(strip.ctx.setting, c.id).toBe('antenatal');
    }
  });

  it('атипичная синусоида в случаях — на фоне настоящей тахикардии (> 160)', () => {
    for (const c of CASES.filter((x) => x.kind === 'atypical')) {
      const strip = generateStrip(c.kind, c.seed, c.opts);
      expect(strip.facts.baseline, c.id).toBeGreaterThan(160);
      const base = strip.marks.find((m) => m.k === 'base');
      expect(base.label, c.id).toMatch(/^Тахикардия/);
    }
  });
});

describe('алгоритм и сравнение', () => {
  it('алгоритм приводит ко всем семи вариантам и только к ним', () => {
    const results = [];
    const walk = (node) => {
      for (const o of node.options) {
        if (o.result) results.push(o.result);
        else walk(o.next);
      }
    };
    walk(ALGO);
    expect([...results].sort()).toEqual([...ORDER].sort());
  });

  it('в сводной таблице строка на каждый паттерн, по ячейке на каждую колонку', () => {
    for (const id of ORDER) expect(COMPARE_ROWS[id]?.length, id).toBe(COMPARE_COLS.length);
  });

  it('для каждой пары сравнения есть подсказка «как отличить»', () => {
    for (const [a, b] of COMPARE_PAIRS) {
      expect(ORDER).toContain(a);
      expect(ORDER).toContain(b);
      expect(pairTip(a, b), `${a}|${b}`).toBeTruthy();
      expect(pairTip(b, a), `${b}|${a}`).toBe(pairTip(a, b));
    }
  });
});
