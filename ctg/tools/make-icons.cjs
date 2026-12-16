// Одноразовая генерация PNG-иконок из ctg/src/icon.js (нужен Playwright с Chromium).
// Запуск: node ctg/tools/make-icons.cjs
const path = require('node:path');
const { chromium } = require('playwright');

const OUT = path.join(__dirname, '..', 'assets', 'icons');
const ICONS = [
  ['icon-192.png', { size: 192 }],
  ['icon-512.png', { size: 512 }],
  ['icon-maskable-512.png', { size: 512, maskable: true }],
  ['apple-touch-icon.png', { size: 180, rounded: false }],
];

(async () => {
  const { iconSVG } = await import(path.join(__dirname, '..', 'src', 'icon.js'));
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const [name, opt] of ICONS) {
    const svg = iconSVG(opt);
    await page.setViewportSize({ width: opt.size, height: opt.size });
    await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`);
    await page.locator('svg').screenshot({ path: path.join(OUT, name), omitBackground: true });
    console.log('ok', name);
  }
  await browser.close();
})();
