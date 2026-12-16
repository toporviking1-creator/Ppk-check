// Сборка офлайн-приложения КТГ-тренажёра.
//   node ctg/build.mjs            — собрать в ctg/app/
//   node ctg/build.mjs --out DIR  — собрать в другую папку
//   node ctg/build.mjs --check    — проверить, что ctg/app/ соответствует исходникам
// Результат — один самодостаточный index.html (ленты, тексты, стили, скрипт и шрифт внутри)
// плюс service worker, манифест и иконки.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { generateStrip } from './src/ctg.js';
import { renderStrip, renderThumb } from './src/render.js';
import { ORDER, DEFAULT_SEEDS, APP_VERSION } from './src/content.js';
import { tabsHTML, viewerHTML, panelHTML, pageHTML, thumbWindow } from './src/ui.js';
import { iconSVG } from './src/icon.js';

// Минификатор из Rolldown (входит в Vite 8). Если его нет — собираем без минификации.
let minifySync = null;
try {
  ({ minifySync } = await import('rolldown/utils'));
} catch (e) {
  console.warn('rolldown/utils недоступен — скрипт не минифицируется');
}

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, 'src');
const ASSETS = join(HERE, 'assets');
export const ICONS = ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];
// Порядок важен: модуль может импортировать только уже объявленные.
const MODULES = ['ctg', 'render', 'content', 'ui', 'app'];

// Простейший сборщик ES-модулей проекта в один IIFE: каждый модуль — в своей области
// видимости, импорты превращаются в деструктуризацию объекта модуля.
export function bundle(names = MODULES) {
  let out = '';
  for (const name of names) {
    let code = readFileSync(join(SRC, `${name}.js`), 'utf8');
    const exported = [];
    code = code.replace(/^import\s*\{([^}]+)\}\s*from\s*'\.\/(\w+)\.js';?[ \t]*$/gm, (m, list, mod) => {
      if (!names.includes(mod)) throw new Error(`${name}.js: неизвестный модуль ${mod}`);
      return `const {${list.replace(/\s+as\s+/g, ': ')}} = M_${mod};`;
    });
    code = code.replace(/^export\s+(async\s+)?(function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm, (m, a, kw, id) => {
      exported.push(id);
      return `${a ?? ''}${kw} ${id}`;
    });
    if (/^\s*(import|export)\s/m.test(code)) throw new Error(`${name}.js: неподдерживаемый import/export`);
    out += `const M_${name} = (() => {\n${code}\nreturn { ${exported.join(', ')} };\n})();\n`;
  }
  return `(() => {\n'use strict';\n${out}})();\n`;
}

// «</» внутри строк превратило бы скрипт в обрывок HTML — экранируем.
const safeScript = (js) => js.replace(/<\//g, '<\\/');

export function bundleMin() {
  const js = bundle();
  if (!minifySync) return safeScript(js);
  const r = minifySync('ctg-app.js', js, { compress: true, mangle: true });
  if (r.errors && r.errors.length) throw new Error('Минификация: ' + r.errors.map((e) => e.message).join('; '));
  return safeScript(r.code);
}

function minifyCSS(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,>])\s*/g, '$1')
    .replace(/:\s+/g, ':')
    .replace(/;}/g, '}')
    .trim();
}

export function build() {
  const font = readFileSync(join(ASSETS, 'fonts', 'caveat-500-subset.woff2')).toString('base64');
  const css = minifyCSS(readFileSync(join(SRC, 'styles.css'), 'utf8').replace('__CAVEAT__', `data:font/woff2;base64,${font}`));

  const thumbs = {};
  const panels = [];
  for (const id of ORDER) {
    const seed = DEFAULT_SEEDS[id];
    const strip = generateStrip(id, seed);
    const overview = renderStrip(strip, { speed: 1, marks: true, view: 'overview', window: strip.lupa }).svg;
    const lupa = renderStrip(strip, { speed: 3, t0: strip.lupa[0], t1: strip.lupa[1], marks: true, view: 'lupa' }).svg;
    const [ta, tb] = thumbWindow(strip);
    thumbs[id] = renderThumb(strip, ta, tb);
    panels.push(panelHTML(id, viewerHTML({ strip, seed, overview, lupa, idPrefix: `p-${id}` })));
  }
  const atlas = `${tabsHTML(thumbs)}<div class="panels">${panels.join('\n')}</div>`;

  const demo = generateStrip('typical', DEFAULT_SEEDS.typical);
  const refDemo = [1, 3].map((speed) => renderStrip(demo, { speed, t0: 6 * 60, t1: 12 * 60, marks: false, view: 'lupa', label: `Фрагмент типичной синусоиды, ${speed} см/мин` }).svg);

  const iconHref = `data:image/svg+xml,${encodeURIComponent(iconSVG({ size: 64 }))}`;
  const search = 'Учебный тренажёр по кардиотокографии (КТГ): атлас шести необычных паттернов ЧСС плода — типичный и атипичный синусоидальный, псевдосинусоидальный, ZigZag, сальтаторный и «дикобраз» — и норма. Ленты нарисованы как бумага фетального монитора: розовая сетка, кривая ЧСС, токограмма, рукописная учебная разметка, лупа и линейка. Пользователь распознаёт паттерн на случайной ленте, выбирает тактику, разбирает клинические случаи и сравнивает похожие паттерны. Похоже на атлас и тест по фетальному мониторингу, CTG trainer.';
  const html = pageHTML({ css, js: bundleMin(), atlas, refDemo, iconHref, search });

  const manifest = readFileSync(join(SRC, 'manifest.webmanifest'), 'utf8');
  const hash = createHash('sha256');
  hash.update(html);
  hash.update(manifest);
  for (const f of ICONS) hash.update(readFileSync(join(ASSETS, 'icons', f)));
  const sw = readFileSync(join(SRC, 'sw.js'), 'utf8').replace('__HASH__', `${APP_VERSION}-${hash.digest('hex').slice(0, 10)}`);
  const readme = readFileSync(join(SRC, 'README.txt'), 'utf8').replace('__VERSION__', APP_VERSION);
  return { 'index.html': html, 'sw.js': sw, 'manifest.webmanifest': manifest, 'README.txt': readme };
}

export function writeApp(outDir) {
  const files = build();
  mkdirSync(outDir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(outDir, name), text);
  for (const f of ICONS) copyFileSync(join(ASSETS, 'icons', f), join(outDir, f));
  return files;
}

// Отличия собранного от файлов в папке (для --check и тестов).
export function staleFiles(outDir) {
  const files = build();
  const stale = Object.entries(files)
    .filter(([name, text]) => !existsSync(join(outDir, name)) || readFileSync(join(outDir, name), 'utf8') !== text)
    .map(([name]) => name);
  for (const f of ICONS) {
    const p = join(outDir, f);
    if (!existsSync(p) || !readFileSync(p).equals(readFileSync(join(ASSETS, 'icons', f)))) stale.push(f);
  }
  return stale;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const outDir = outIdx >= 0 ? resolve(args[outIdx + 1]) : join(HERE, 'app');
  if (args.includes('--check')) {
    const stale = staleFiles(outDir);
    if (stale.length) {
      console.error(`Устарели файлы в ${outDir}: ${stale.join(', ')}. Запустите: node ctg/build.mjs`);
      process.exit(1);
    }
    console.log('ctg/app соответствует исходникам');
  } else {
    const files = writeApp(outDir);
    const kb = (s) => `${Math.round(Buffer.byteLength(s) / 1024)} КБ`;
    console.log(`Собрано в ${outDir}: index.html ${kb(files['index.html'])}, sw.js ${kb(files['sw.js'])}`);
  }
}
