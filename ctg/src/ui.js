// HTML-разметка страницы. Используется и при сборке (статичная версия без JS),
// и в браузере (динамические части).
import { PATTERNS, ORDER, SOURCES, ALGO, COMPARE_COLS, COMPARE_ROWS, COMPARE_PAIRS, GLOSSARY, READING, DISCLAIMER, SETTINGS, APP_VERSION, pairTip } from './content.js';
import { esc } from './render.js';

export const SECTIONS = [
  ['atlas', 'Атлас', false],
  ['quiz', 'Тренажёр', true],
  ['cases', 'Случаи', true],
  ['compare', 'Сравнение', false],
  ['algo', 'Алгоритм', false],
  ['ref', 'Справка', false],
];

// [[key]] → ссылка на источник.
export function fmt(s) {
  return String(s).replace(/\[\[(\w+)\]\]/g, (_, k) => cite(k));
}

export function cite(k) {
  const src = SOURCES[k];
  if (!src) throw new Error('Нет источника: ' + k);
  return `<a class="cite" href="#src-${k}">${esc(src.short)}</a>`;
}

// Мягкие переносы в длинных словах: узкие карточки и ячейки таблицы.
const SHY = [
  ['Псевдосинусоидальный', 'Псевдо\u00ADсинусоидальный'],
  ['псевдосинусоидальный', 'псевдо\u00ADсинусоидальный'],
  ['родоразрешение', 'родо\u00ADразрешение'],
  ['вариабельность', 'вариа\u00ADбельность'],
];
export const shy = (s) => SHY.reduce((a, [k, v]) => a.split(k).join(v), s);

const ul = (items, cls = '') => (items.length ? `<ul${cls ? ` class="${cls}"` : ''}>${items.map((t) => `<li>${fmt(t)}</li>`).join('')}</ul>` : '');
const ol = (items, cls = '') => `<ol${cls ? ` class="${cls}"` : ''}>${items.map((t) => `<li>${fmt(t)}</li>`).join('')}</ol>`;

export const mmss = (sec) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const minTxt = (sec) => `${Math.round(sec / 60)}`;

// Подпись к ленте: ситуация, срок, длительность.
export function ctxLine(strip) {
  const parts = [SETTINGS[strip.ctx.setting] ?? '', strip.ctx.ga ?? '', `${strip.durMin} мин записи`];
  return parts.filter(Boolean).join(' · ');
}

// Окно для миниатюры во вкладке — участок, где паттерн выражен лучше всего.
export function thumbWindow(strip) {
  const f = strip.facts;
  switch (strip.kind) {
    case 'typical':
      return [6 * 60, 9 * 60];
    case 'atypical':
    case 'pseudo':
    case 'zigzag':
      return [f.patternFrom + 150, f.patternFrom + 330];
    case 'saltatory':
      return [10 * 60, 13 * 60];
    case 'porcupine':
      return [strip.lupa[0] + 20, strip.lupa[0] + 200];
    default:
      return [4 * 60, 10 * 60];
  }
}

// Параметры ленты (синтетические «истинные» значения генератора).
export function factsHTML(strip) {
  const f = strip.facts;
  const rows = [];
  const add = (k, v) => rows.push(`<div><dt>${k}</dt><dd>${v}</dd></div>`);
  const cpm = (v) => `≈ ${v.toFixed(1).replace('.', ',')} цикл/мин`;
  switch (strip.kind) {
    case 'typical':
      add('Базальный ритм', `≈ ${f.baseline} уд/мин`);
      add('Частота волн', cpm(f.cpm));
      add('Амплитуда', `≈ ${Math.round(f.p2p)} уд/мин`);
      add('Длительность', `вся запись, ${strip.durMin} мин`);
      break;
    case 'atypical':
      add('Базальный ритм', `${f.baselineBefore ? `${f.baselineBefore} → ${f.baseline}` : `≈ ${f.baseline}`} уд/мин${f.baseline > 160 ? ' (тахикардия)' : ''}`);
      add('Частота волн', cpm(f.cpm));
      add('Амплитуда', `≈ ${Math.round(f.p2p)} уд/мин`);
      add('Паттерн', f.event !== null && f.event !== undefined ? `с ${minTxt(f.patternFrom)}-й мин, после события` : `вся запись, ${strip.durMin} мин`);
      break;
    case 'pseudo':
      add('Базальный ритм', `≈ ${f.baseline} уд/мин`);
      add('Эпизод', `${minTxt(f.patternFrom)}–${minTxt(f.patternTo)} мин (${Math.round((f.patternTo - f.patternFrom) / 60)} мин)`);
      add('Частота волн', cpm(f.cpm));
      add('Акцелераций вне эпизода', String(f.accels));
      break;
    case 'zigzag':
      add('Базальный ритм', `≈ ${f.baseline} уд/мин`);
      add('ZigZag', `${minTxt(f.patternFrom)}–${minTxt(f.patternTo)} мин (${Math.round((f.patternTo - f.patternFrom) / 60)} мин)`);
      add('Схваток за 10 мин', `${f.tach}${f.tach > 5 ? ' — тахисистолия' : ''}`);
      add('Окситоцин остановлен', `на ${minTxt(f.stop)}-й мин`);
      break;
    case 'saltatory':
      add('Базальный ритм', `≈ ${f.baseline} уд/мин`);
      add('Ширина полосы', `≈ ${Math.round(f.bw)} уд/мин`);
      add('Длительность', `${strip.durMin} мин без перерыва`);
      break;
    case 'porcupine':
      add('Истинный базальный ритм', `≈ ${f.baseline} уд/мин`);
      add('Скальп-электрод', f.switchAt ? `0–${minTxt(f.switchAt)} мин, затем наружный датчик` : 'вся запись');
      add('Эктопических комплексов', `${f.spikes} (≈ ${(f.spikes / ((f.switchAt ?? strip.durSec) / 60)).toFixed(1).replace('.', ',')} в мин)`);
      break;
    default:
      add('Базальный ритм', `≈ ${f.baseline} уд/мин`);
      add('Вариабельность', `≈ ${f.bw} уд/мин`);
      add('Акцелераций', String(f.accels));
  }
  return `<dl class="facts">${rows.join('')}</dl>`;
}

// Блок просмотра ленты. Статичная часть; инструменты добавляет app.js.
export function viewerHTML({ strip, seed, overview, lupa, idPrefix }) {
  const [a, b] = strip.lupa;
  return `<div class="viewer" data-kind="${strip.kind}" data-seed="${seed}" id="${idPrefix}-viewer">
<p class="v-ctx">${esc(ctxLine(strip))}</p>
<div class="v-tools" hidden></div>
<p class="v-hint-line" hidden></p>
<div class="v-mini" hidden></div>
<figure class="v-fig v-ov">
<figcaption><span class="v-cap">Вся запись · <span class="v-speed">1</span> см/мин</span><span class="v-hint">Нажмите на ленту, чтобы перенести лупу</span></figcaption>
<div class="scroller" tabindex="0" role="region" aria-label="Лента целиком, прокрутка по горизонтали">${overview}</div>
</figure>
<figure class="v-fig v-lu">
<figcaption><span class="v-cap">Лупа · 3 см/мин · <span class="v-range">${mmss(a)}–${mmss(b)}</span></span></figcaption>
<div class="scroller" tabindex="0" role="region" aria-label="Фрагмент при 3 см/мин">${lupa}</div>
</figure>
<div class="v-facts"><p class="v-facts-h">Параметры этой ленты</p>${factsHTML(strip)}</div>
</div>`;
}

export function tabsHTML(thumbs, current = ORDER[0]) {
  const radios = ORDER.map((id) => `<input type="radio" name="pat" class="pr" id="r-${id}" value="${id}"${id === current ? ' checked' : ''}>`).join('');
  const labels = ORDER.map((id) => {
    const p = PATTERNS[id];
    return `<label for="r-${id}" class="ptab${id === 'normal' ? ' ptab-norm' : ''}" data-id="${id}">${thumbs[id] ?? ''}<span class="ptab-name">${shy(esc(p.short))}</span><span class="ptab-tag">${esc(p.tagline)}</span></label>`;
  }).join('');
  return `${radios}<div class="ptabs" role="presentation">${labels}</div>`;
}

const LEVEL_LABEL = { critical: 'Срочно', high: 'Высокий риск', watch: 'Наблюдать', check: 'Проверить сигнал', ok: 'Норма' };

export function plink(id, text) {
  return `<label for="r-${id}" class="plink" data-go="${id}">${esc(text ?? PATTERNS[id].short)}</label>`;
}

export function panelHTML(id, viewer) {
  const p = PATTERNS[id];
  const cards = [];
  cards.push(`<section class="card"><h4>Как выглядит</h4><p>${fmt(p.look)}</p><h5>Признаки на ленте</h5>${ul(p.signs, 'checks')}</section>`);
  cards.push(`<section class="card"><h4>Критерии</h4>${ul(p.criteria)}</section>`);
  if (p.causes.benign.length || p.causes.danger.length) {
    const cols = [];
    if (p.causes.benign.length) cols.push(`<div class="cause cause-b"><h5>Доброкачественные</h5>${ul(p.causes.benign)}</div>`);
    if (p.causes.danger.length) cols.push(`<div class="cause cause-d"><h5>${p.causes.benign.length ? 'Патологические' : 'Причины'}</h5>${ul(p.causes.danger)}</div>`);
    cards.push(`<section class="card"><h4>Возможные причины</h4><div class="causes">${cols.join('')}</div>${p.risk ? `<p class="risk">${fmt(p.risk)}</p>` : ''}</section>`);
  }
  cards.push(`<section class="card card-tactic"><h4>Рекомендуемая тактика</h4>${ol(p.tactics, 'steps')}</section>`);
  const differ = Object.entries(p.differ);
  cards.push(`<section class="card card-key"><h4>Главное отличие</h4><p class="key">${fmt(p.key)}</p>${differ.length ? `<h5>Как отличить</h5><dl class="differ">${differ.map(([k, t]) => `<div><dt>${plink(k)}</dt><dd>${fmt(t)}</dd></div>`).join('')}</dl>` : ''}</section>`);
  cards.push(`<section class="card"><h4>Почему так выглядит</h4><p>${fmt(p.physiology)}</p></section>`);
  if (p.evidence.length) cards.push(`<section class="card"><h4>Данные исследований</h4>${ul(p.evidence)}</section>`);
  cards.push(`<section class="card"><h4>Ловушки</h4>${ul(p.pitfalls, 'warns')}</section>`);
  cards.push(`<section class="card card-paper"><h4>Как измерить на бумаге</h4><p>${fmt(p.paper)}</p></section>`);
  return `<article class="panel" id="p-${id}" aria-labelledby="h-${id}">
<header class="p-head">
<div><h3 id="h-${id}">${esc(p.name)}</h3><p class="p-alias">${esc(p.alias)}</p></div>
<p class="alarm lv-${p.level}"><span class="alarm-lv">${LEVEL_LABEL[p.level]}</span>${esc(p.alarm)}</p>
</header>
<ul class="chips">${p.chips.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
${viewer}
<div class="p-grid">${cards.join('')}</div>
<p class="p-src">Источники: ${p.sources.map(cite).join(' ')}</p>
</article>`;
}

export function compareTableHTML() {
  const head = `<tr><th scope="col">Паттерн</th>${COMPARE_COLS.map((c) => `<th scope="col">${shy(esc(c))}</th>`).join('')}</tr>`;
  const rows = ORDER.map((id) => `<tr${id === 'normal' ? ' class="row-norm"' : ''}><th scope="row">${shy(plink(id))}</th>${COMPARE_ROWS[id].map((c) => `<td>${shy(esc(c))}</td>`).join('')}</tr>`).join('');
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="Сводная таблица"><table class="cmp"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
}

export function pairTipsHTML() {
  return `<dl class="pairs">${COMPARE_PAIRS.map(([a, b]) => `<div><dt>${plink(a)} <span class="vs">или</span> ${plink(b)}</dt><dd>${fmt(pairTip(a, b))}</dd></div>`).join('')}</dl>`;
}

export function algoHTML(node = ALGO, depth = 0) {
  const opts = node.options
    .map((o) => {
      if (o.result) {
        const p = PATTERNS[o.result];
        return `<li class="algo-res"><p class="algo-a">${fmt(o.a)}</p><p class="algo-out"><span class="algo-arrow" aria-hidden="true">→</span> ${plink(o.result, p.name)} <span class="algo-act">${esc(p.alarm)}</span></p></li>`;
      }
      return `<li><details class="algo-d"${depth === 0 ? '' : ''}><summary>${fmt(o.a)}</summary>${algoHTML(o.next, depth + 1)}</details></li>`;
    })
    .join('');
  return `<div class="algo-node"><p class="algo-q">${esc(node.q)}</p>${node.hint ? `<p class="algo-hint">${fmt(node.hint)}</p>` : ''}<ul class="algo-opts">${opts}</ul></div>`;
}

export function sourcesHTML() {
  return `<ol class="sources">${Object.entries(SOURCES)
    .map(([k, s]) => `<li id="src-${k}"><span class="src-short">${esc(s.short)}</span> ${esc(s.text)}${s.doi ? ` <a href="https://doi.org/${esc(s.doi)}" rel="noopener" target="_blank">doi:${esc(s.doi)}</a>` : ''}</li>`)
    .join('')}</ol>`;
}

export function refHTML(speedDemo) {
  return `<div class="ref-grid">
<section class="card"><h3>Как читать ленту</h3><dl class="reading">${READING.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${fmt(v)}</dd></div>`).join('')}</dl></section>
<section class="card card-wide"><h3>Одна запись — две скорости</h3><p>Один и тот же 6-минутный фрагмент типичной синусоиды. При 1 см/мин правильные волны сжаты и похожи на обычную вариабельность; при 3 см/мин форма волны видна сразу.</p>
<figure class="v-fig"><figcaption><span class="v-cap">1 см/мин</span></figcaption><div class="scroller">${speedDemo[0]}</div></figure>
<figure class="v-fig"><figcaption><span class="v-cap">3 см/мин</span></figcaption><div class="scroller">${speedDemo[1]}</div></figure></section>
<section class="card card-wide"><h3>Словарь</h3><dl class="gloss">${GLOSSARY.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${fmt(v)}</dd></div>`).join('')}</dl></section>
<section class="card card-wide"><h3>Источники</h3>${sourcesHTML()}</section>
<section class="card card-wide" id="about"><h3>О приложении</h3>
<p>Версия ${APP_VERSION}. Все ленты синтетические: генератор моделирует базальный ритм, вариабельность, акцелерации и децелерации, схватки, потуги, пульс матери, отметки шевелений, потери сигнала и разницу между наружным датчиком и скальп-электродом. Каждая лента воспроизводима по номеру варианта.</p>
<p>Приложение работает офлайн. Установка: iPhone — Safari → «Поделиться» → «На экран „Домой“»; Android и компьютер — кнопка установки в браузере<span class="needs-js"> или кнопка «Установить» вверху страницы, если она появилась</span>.</p></section>
</div>`;
}

const LOGO = '<svg class="logo" viewBox="0 0 40 40" aria-hidden="true" focusable="false"><rect width="40" height="40" rx="10" fill="#0f172a"/><rect x="6" y="10" width="28" height="20" rx="3" fill="#fffdfa"/><path d="M6 20h28M13 10v20M20 10v20M27 10v20" stroke="#f0b4a5" stroke-width="1"/><path d="M8 20c2-6 4-6 6 0s4 6 6 0 4-6 6 0 4 6 6 0" fill="none" stroke="#111" stroke-width="2.2" stroke-linecap="round"/></svg>';

export function pageHTML({ css, js, atlas, compareLive = '', refDemo, iconHref, search }) {
  const nav = SECTIONS.map(([id, t, js]) => `<a href="#${id}" data-sec="${id}"${js ? ' class="needs-js"' : ''}>${t}</a>`).join('');
  return `<!DOCTYPE html>
<html lang="ru" class="no-js">
<head>
<meta charset="utf-8">
<title>КТГ-тренажёр необычных паттернов</title>
<meta name="claude:search" content="${esc(search)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Офлайн-тренажёр по необычным паттернам КТГ: синусоидальный, атипичный синусоидальный, псевдосинусоидальный, ZigZag, сальтаторный, «дикобраз». Реалистичные ленты, разметка, тренажёр и клинические случаи.">
<meta name="theme-color" content="#0f172a">
<meta name="color-scheme" content="light dark">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="${iconHref}">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="КТГ-тренажёр">
<style>${css}</style>
</head>
<body>
<a class="skip" href="#main">К содержанию</a>
<header class="top"><div class="wrap top-in">
<div class="brand">${LOGO}<div><p class="brand-name">КТГ-тренажёр</p><p class="brand-sub">Необычные паттерны ЧСС плода</p></div></div>
<div class="top-act needs-js"><button type="button" class="btn btn-quiet" id="install-btn" hidden>Установить</button><button type="button" class="btn btn-quiet" id="theme-btn" aria-label="Тема оформления: авто"><svg class="ic" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 2.5a7.5 7.5 0 0 1 0 15z" fill="currentColor"/></svg><span class="tb-t">Тема: авто</span></button></div>
</div></header>
<nav class="nav" aria-label="Разделы"><div class="wrap nav-in">${nav}</div></nav>
<main id="main" class="wrap">
<noscript><p class="note">JavaScript отключён: доступны атлас, сравнение, алгоритм и справка. Тренажёр, клинические случаи и инструменты ленты (скорость, лупа, линейка) работают при включённом JavaScript.</p></noscript>
<section id="atlas" class="sec" aria-labelledby="atlas-h">
<h2 id="atlas-h">Атлас паттернов</h2>
<p class="lead">Шесть необычных паттернов ЧСС плода из таблицы 19.2 и норма для сравнения. Ленты синтетические, но устроены как настоящая запись монитора: бумажная сетка, токограмма, пульс матери, отметки шевелений, потери сигнала. Чёрное печатает монитор, синяя «ручка» — учебная разметка.</p>
<div class="atlas">${atlas}</div>
</section>
<section id="quiz" class="sec needs-js" aria-labelledby="quiz-h">
<h2 id="quiz-h">Тренажёр</h2>
<p class="lead">Случайная лента — один из шести паттернов или норма, каждый раз новый вариант. Определите паттерн, затем выберите тактику. Разметка появится после ответа.</p>
<div id="quiz-root"></div>
</section>
<section id="cases" class="sec needs-js" aria-labelledby="cases-h">
<h2 id="cases-h">Клинические случаи</h2>
<p class="lead">Короткая история, лента и несколько решений подряд — как на дежурстве.</p>
<div id="cases-root"></div>
</section>
<section id="compare" class="sec" aria-labelledby="compare-h">
<h2 id="compare-h">Сравнение</h2>
<p class="lead">Пары, которые чаще всего путают, и сводная таблица признаков.</p>
<div id="compare-live" class="needs-js">${compareLive}</div>
${compareTableHTML()}
<h3 class="sub-h">Как отличить</h3>
${pairTipsHTML()}
</section>
<section id="algo" class="sec" aria-labelledby="algo-h">
<h2 id="algo-h">Алгоритм</h2>
<p class="lead">Пошаговый разбор необычной ленты. Раскрывайте ответы, подходящие к вашей записи.</p>
<div class="algo card">${algoHTML()}</div>
</section>
<section id="ref" class="sec" aria-labelledby="ref-h">
<h2 id="ref-h">Справка</h2>
${refHTML(refDemo)}
</section>
</main>
<footer class="foot"><div class="wrap"><p>${esc(DISCLAIMER)}</p><p>Основа: таблица 19.2, Handbook of CTG Interpretation (Cambridge University Press, 2017). Версия ${APP_VERSION}.</p></div></footer>
<script>${js}</script>
</body>
</html>
`;
}
