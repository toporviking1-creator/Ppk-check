// Сборка офлайн-приложения: файлы в ctg/app соответствуют исходникам,
// встроенный скрипт компилируется, страница работает без внешних ресурсов.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ICONS, build, staleFiles } from '../build.mjs';

vi.setConfig({ testTimeout: 180000 });

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');
const files = build();
const html = files['index.html'];

describe('сборка ctg/app', () => {
  it('ctg/app совпадает со сборкой из исходников (node ctg/build.mjs)', () => {
    expect(staleFiles(APP)).toEqual([]);
  });

  it('встроенный скрипт — корректный JavaScript', () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBe(1);
    expect(() => new Function(scripts[0])).not.toThrow();
  });

  it('страница самодостаточна: нет внешних скриптов, стилей и шрифтов', () => {
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/);
    expect(html).not.toMatch(/https?:\/\/fonts\./);
    expect(html).toMatch(/@font-face/);
  });

  it('без JavaScript атлас работает на радиокнопках: семь паттернов и семь панелей', () => {
    expect(html).toMatch(/<html lang="ru" class="no-js">/);
    const page = html.slice(0, html.indexOf('<script>'));
    expect(page.match(/<input type="radio" name="pat" class="pr"/g)?.length).toBe(7);
    for (const id of ['typical', 'atypical', 'pseudo', 'zigzag', 'saltatory', 'porcupine', 'normal']) {
      expect(html).toContain(`id="p-${id}"`);
      expect(html).toContain(`#r-${id}:checked ~ .panels #p-${id}`);
    }
  });

  it('PWA: манифест, иконки и service worker с версией кэша', () => {
    const manifest = JSON.parse(files['manifest.webmanifest']);
    expect(manifest.start_url).toBe('./index.html');
    expect(manifest.scope).toBe('./');
    const sizes = manifest.icons.map((i) => i.src);
    for (const src of sizes) expect(ICONS).toContain(src);
    const sw = files['sw.js'];
    expect(sw).toContain("const PREFIX = 'ctg-patterns-';");
    expect(sw).toMatch(/const CACHE = PREFIX \+ '\d+\.\d+\.\d+-[0-9a-f]{10}';/);
    expect(sw).not.toContain('__HASH__');
    expect(sw).toContain('./index.html');
    for (const f of ICONS) expect(readFileSync(join(APP, f)).length).toBeGreaterThan(500);
  });
});
