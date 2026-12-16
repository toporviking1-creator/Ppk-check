// Интерактивная часть: просмотр лент (скорость, лупа, линейка), тренажёр, случаи, сравнение.
// Без JS страница остаётся рабочим атласом — этот модуль только расширяет её.
import { generateStrip, FS } from './ctg.js';
import { renderStrip, renderMinimap, CM } from './render.js';
import { PATTERNS, ORDER, DEFAULT_SEEDS, TACTIC_Q, CASES, COMPARE_PAIRS, pairTip } from './content.js';
import { fmt, factsHTML, ctxLine, mmss, SECTIONS, plink } from './ui.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const h = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const randSeed = () => 1000 + Math.floor(Math.random() * 900000);
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const num = (v, d = 1) => v.toFixed(d).replace('.', ',');

// ---------------------------------------------------------------- хранилище
const store = {
  get(key, def) {
    try {
      const v = localStorage.getItem('ctg5:' + key);
      return v === null ? def : JSON.parse(v);
    } catch (e) {
      return def;
    }
  },
  set(key, val) {
    try {
      localStorage.setItem('ctg5:' + key, JSON.stringify(val));
    } catch (e) {
      /* приватный режим или запрет хранилища — работаем без сохранения */
    }
  },
};

// ---------------------------------------------------------------- масштаб лент
const K_STEPS = [0.5, 0.6, 0.74, 0.85, 1, 1.2, 1.45];
let kUser = store.get('k', null);
const viewers = new Set();

function applyK() {
  if (kUser) document.documentElement.style.setProperty('--k', String(kUser));
  else document.documentElement.style.removeProperty('--k');
}

function currentK() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k')) || 0.85;
}

function zoom(dir) {
  const k = currentK();
  let i = 0;
  K_STEPS.forEach((v, j) => {
    if (Math.abs(v - k) < Math.abs(K_STEPS[i] - k)) i = j;
  });
  kUser = K_STEPS[clampN(i + dir, 0, K_STEPS.length - 1)];
  store.set('k', kUser);
  applyK();
  viewers.forEach((v) => v.refreshMini());
}

// ---------------------------------------------------------------- просмотр ленты
function fhrAt(strip, t) {
  const i = Math.round(t * FS);
  for (let d = 0; d < 10; d++) {
    const a = strip.fhr[i + d];
    if (a === a && a !== undefined) return a;
    const b = strip.fhr[i - d];
    if (b === b && b !== undefined) return b;
  }
  return NaN;
}

function tocoAt(strip, t) {
  const v = strip.toco[Math.round(t * FS)];
  return v === undefined ? NaN : v;
}

function shellHTML(id) {
  return `<div class="viewer" id="${id}">
<p class="v-ctx"></p>
<div class="v-tools" hidden></div>
<p class="v-hint-line" hidden></p>
<div class="v-mini" hidden></div>
<figure class="v-fig v-ov"><figcaption><span class="v-cap">Вся запись · <span class="v-speed">1</span> см/мин</span><span class="v-hint">Нажмите на ленту, чтобы перенести лупу</span></figcaption><div class="scroller" tabindex="0" role="region" aria-label="Лента целиком, прокрутка по горизонтали"></div></figure>
<figure class="v-fig v-lu"><figcaption><span class="v-cap">Лупа · 3 см/мин · <span class="v-range"></span></span></figcaption><div class="scroller" tabindex="0" role="region" aria-label="Фрагмент при 3 см/мин"></div></figure>
<div class="v-facts" hidden></div>
</div>`;
}

function svgEl(name, attrs, parent) {
  const el = document.createElementNS(SVGNS, name);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(el);
  return el;
}

// Координаты указателя в единицах SVG и соответствующие время и значения.
function pointerInfo(svg, res, ev) {
  const r = svg.getBoundingClientRect();
  const x = (ev.clientX - r.left) * (res.W / r.width);
  const y = (ev.clientY - r.top) * (res.H / r.height);
  const g = res.geom;
  const t = res.t0 + (x - g.LEFT) / res.pxs;
  let area = null;
  let v = NaN;
  if (y >= g.TOP - 4 && y <= g.TOP + g.FHR_H + 4) {
    area = 'fhr';
    v = g.FHR_MAX - ((y - g.TOP) * g.BPM_PER_CM) / CM;
  } else if (y >= g.Y_T0 - 4 && y <= g.Y_T0 + g.TOCO_H + 4) {
    area = 'toco';
    v = 100 - ((y - g.Y_T0) * g.TOCO_PER_CM) / CM;
  }
  return { x, y, t, area, v };
}

function createViewer(root, o) {
  const tools = o.tools ?? ['speed', 'marks', 'ruler', 'zoom', 'new'];
  const st = {
    strip: o.strip,
    seed: o.seed,
    speed: o.speed ?? 1,
    marks: o.marks ?? true,
    locked: !!o.marksLocked,
    win: [...o.strip.lupa],
    ruler: false,
    pts: [],
    rulerSvg: null,
    res: null,
    resL: null,
    changed: false,
  };
  const ovScroller = $('.v-ov .scroller', root);
  const luScroller = $('.v-lu .scroller', root);
  const toolsEl = $('.v-tools', root);
  const hintEl = $('.v-hint-line', root);
  const miniEl = $('.v-mini', root);
  const factsEl = $('.v-facts', root);
  const ctxEl = $('.v-ctx', root);
  let showFacts = o.facts !== false;

  function toolsHTML() {
    const parts = [];
    if (tools.includes('speed')) {
      parts.push(
        `<div class="seg" role="group" aria-label="Скорость бумаги">${[1, 2, 3]
          .map((s) => `<button type="button" data-speed="${s}" aria-pressed="${s === st.speed}" aria-label="${s} см/мин">${s}${s === 1 ? ' см/мин' : ''}</button>`)
          .join('')}</div>`,
      );
    }
    if (tools.includes('marks')) parts.push(`<button type="button" class="tog" data-act="marks" aria-pressed="${st.marks}"${st.locked ? ' disabled title="Разметка откроется после ответа"' : ''}>Разметка</button>`);
    if (tools.includes('ruler')) parts.push(`<button type="button" class="tog" data-act="ruler" aria-pressed="${st.ruler}">Линейка</button>`);
    if (tools.includes('zoom')) parts.push('<div class="seg" role="group" aria-label="Масштаб ленты"><button type="button" data-act="zoom-out" aria-label="Мельче">−</button><button type="button" data-act="zoom-in" aria-label="Крупнее">+</button></div>');
    if (tools.includes('new')) {
      parts.push('<span class="tools-sep"></span>');
      parts.push(`<button type="button" class="btn btn-quiet" data-act="reset"${st.changed ? '' : ' hidden'}>Исходная лента</button>`);
      parts.push('<button type="button" class="btn" data-act="new">Другая лента</button>');
    }
    return parts.join('');
  }

  function renderTools() {
    toolsEl.innerHTML = toolsHTML();
    toolsEl.hidden = false;
  }

  function renderOv() {
    const res = renderStrip(st.strip, { speed: st.speed, marks: st.marks, view: 'overview', window: o.lupa === false ? null : st.win });
    ovScroller.innerHTML = res.svg;
    st.res = res;
    const svg = ovScroller.firstElementChild;
    svg.classList.add('clickable');
    $('.v-speed', root).textContent = String(st.speed);
    if (st.rulerSvg === 'ov') st.pts = [];
  }

  function renderLu() {
    if (o.lupa === false) return;
    const res = renderStrip(st.strip, { speed: 3, t0: st.win[0], t1: st.win[1], marks: st.marks, view: 'lupa' });
    luScroller.innerHTML = res.svg;
    st.resL = res;
    luScroller.firstElementChild.classList.add('clickable');
    $('.v-range', root).textContent = `${mmss(st.win[0])}–${mmss(st.win[1])}`;
    if (st.rulerSvg === 'lu') st.pts = [];
  }

  function renderFacts() {
    if (!factsEl) return;
    factsEl.innerHTML = `<p class="v-facts-h">Параметры этой ленты</p>${factsHTML(st.strip)}`;
    factsEl.hidden = !showFacts;
  }

  function renderCtx() {
    if (ctxEl) ctxEl.textContent = `${ctxLine(st.strip)}${o.showSeed === false ? '' : ` · вариант ${st.seed}`}`;
  }

  function renderMini() {
    if (o.mini === false) return;
    miniEl.innerHTML = `<div class="mini-box" role="slider" tabindex="0" aria-label="Положение лупы на записи" aria-valuemin="0" aria-valuemax="${Math.round(st.strip.durSec / 60)}">${renderMinimap(st.strip, 600, 54)}<div class="mini-view"></div><div class="mini-win"></div></div>`;
    miniEl.hidden = false;
    refreshMini();
  }

  function refreshMini() {
    if (o.mini === false || !st.res) return;
    const box = $('.mini-box', miniEl);
    if (!box) return;
    const T = st.strip.durSec;
    const win = $('.mini-win', box);
    win.style.left = `${(st.win[0] / T) * 100}%`;
    win.style.width = `${((st.win[1] - st.win[0]) / T) * 100}%`;
    box.setAttribute('aria-valuenow', String(Math.round(st.win[0] / 60)));
    const svg = ovScroller.firstElementChild;
    if (!svg) return;
    const k = svg.getBoundingClientRect().width / st.res.W || 1;
    const t0 = (ovScroller.scrollLeft / k - st.res.geom.LEFT) / st.res.pxs;
    const t1 = ((ovScroller.scrollLeft + ovScroller.clientWidth) / k - st.res.geom.LEFT) / st.res.pxs;
    const view = $('.mini-view', box);
    const a = clampN(t0, 0, T);
    const b = clampN(t1, 0, T);
    view.style.left = `${(a / T) * 100}%`;
    view.style.width = `${Math.max(0.5, ((b - a) / T) * 100)}%`;
    view.hidden = b - a >= T - 1;
  }

  function scrollToTime(t, align = 'center') {
    const svg = ovScroller.firstElementChild;
    if (!svg || !st.res) return;
    const k = svg.getBoundingClientRect().width / st.res.W || 1;
    const x = (st.res.geom.LEFT + (t - st.res.t0) * st.res.pxs) * k;
    ovScroller.scrollLeft = align === 'center' ? x - ovScroller.clientWidth / 2 : x - 24;
  }

  function setWin(tc) {
    const T = st.strip.durSec;
    const dur = st.win[1] - st.win[0];
    const a = clampN(tc - dur / 2, 0, Math.max(0, T - dur));
    st.win = [a, a + dur];
    const rect = ovScroller.querySelector('.win');
    if (rect && st.res) {
      rect.setAttribute('x', String(Math.round((st.res.geom.LEFT + (a - st.res.t0) * st.res.pxs) * 10) / 10));
    }
    renderLu();
    refreshMini();
  }

  // Прокрутить общую ленту так, чтобы окно лупы было видно (с запасом слева).
  function revealWin() {
    const svg = ovScroller.firstElementChild;
    if (!svg || !st.res || !ovScroller.clientWidth) return;
    const k = svg.getBoundingClientRect().width / st.res.W || 1;
    const xa = (st.res.geom.LEFT + (st.win[0] - st.res.t0) * st.res.pxs) * k;
    const xb = (st.res.geom.LEFT + (st.win[1] - st.res.t0) * st.res.pxs) * k;
    const L = ovScroller.scrollLeft;
    const W = ovScroller.clientWidth;
    if (xa >= L && xb <= L + W) return;
    ovScroller.scrollLeft = xb - xa < W ? Math.max(0, xa - (W - (xb - xa)) * 0.35) : xa - 24;
  }

  function setStrip(strip, seed) {
    st.strip = strip;
    st.seed = seed;
    st.win = [...strip.lupa];
    st.pts = [];
    renderCtx();
    renderOv();
    renderLu();
    renderFacts();
    renderMini();
    requestAnimationFrame(() => {
      ovScroller.scrollLeft = 0;
      revealWin();
      refreshMini();
    });
  }

  // ---- линейка и перекрестие
  function clearOverlay(svg, cls) {
    const g = svg && svg.querySelector(`g.${cls}`);
    if (g) g.remove();
  }

  function labelBox(g, x, y, lines, res) {
    const w = Math.max(...lines.map((s) => s.length)) * 6.6 + 14;
    const hgt = lines.length * 15 + 8;
    let bx = x + 10;
    if (bx + w > res.W - 4) bx = x - 10 - w;
    let by = y - hgt - 8;
    if (by < 2) by = y + 10;
    svgEl('rect', { x: bx, y: by, width: w, height: hgt, rx: 5 }, g);
    lines.forEach((s, i) => {
      const tx = svgEl('text', { x: bx + 7, y: by + 16 + i * 15 }, g);
      tx.textContent = s;
    });
  }

  function valueText(p) {
    if (p.area === 'fhr') return `${Math.round(p.v)} уд/мин`;
    if (p.area === 'toco') return `TOCO ${Math.round(p.v)}`;
    return '';
  }

  function drawRuler(svg, res) {
    clearOverlay(svg, 'rul');
    if (!st.pts.length) return;
    const g = svgEl('g', { class: 'rul' }, svg);
    st.pts.forEach((p) => svgEl('circle', { cx: p.x, cy: p.y, r: 3.6 }, g));
    if (st.pts.length === 1) {
      const p = st.pts[0];
      labelBox(g, p.x, p.y, [`${mmss(p.t)} · ${valueText(p)}`], res);
      return;
    }
    const [a, b] = st.pts;
    svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y }, g);
    svgEl('path', { d: `M${a.x} ${a.y - 6}v12M${b.x} ${b.y - 6}v12` }, g);
    const dt = Math.abs(b.t - a.t);
    const lines = [`Δt ${dt < 100 ? num(dt, 1) : Math.round(dt)} с`];
    if (a.area && a.area === b.area) lines[0] += a.area === 'fhr' ? ` · Δ ${Math.round(Math.abs(b.v - a.v))} уд/мин` : ` · Δ TOCO ${Math.round(Math.abs(b.v - a.v))}`;
    if (dt >= 8 && dt <= 45) lines.push(`если это 1 период: ${num(60 / dt, 1)} цикл/мин`);
    labelBox(g, (a.x + b.x) / 2, Math.min(a.y, b.y), lines, res);
  }

  function onStripClick(which, ev) {
    const scroller = which === 'ov' ? ovScroller : luScroller;
    const svg = scroller.firstElementChild;
    const res = which === 'ov' ? st.res : st.resL;
    if (!svg || !res) return;
    const p = pointerInfo(svg, res, ev);
    if (st.ruler) {
      if (st.rulerSvg !== which || st.pts.length >= 2) {
        const other = which === 'ov' ? luScroller : ovScroller;
        clearOverlay(other.firstElementChild, 'rul');
        st.pts = [];
      }
      st.rulerSvg = which;
      st.pts.push(p);
      drawRuler(svg, res);
      return;
    }
    if (which === 'ov' && o.lupa !== false) setWin(clampN(p.t, 0, st.strip.durSec));
  }

  function onHover(which, ev) {
    if (ev.pointerType && ev.pointerType !== 'mouse') return;
    const scroller = which === 'ov' ? ovScroller : luScroller;
    const svg = scroller.firstElementChild;
    const res = which === 'ov' ? st.res : st.resL;
    if (!svg || !res) return;
    const p = pointerInfo(svg, res, ev);
    clearOverlay(svg, 'hair');
    if (p.t < res.t0 || p.t > res.t1) return;
    const g = svgEl('g', { class: 'hair' }, svg);
    const X = Math.round(p.x * 10) / 10;
    svgEl('line', { x1: X, y1: res.geom.TOP, x2: X, y2: res.geom.Y_T0 + res.geom.TOCO_H }, g);
    const f = fhrAt(st.strip, p.t);
    const tc = tocoAt(st.strip, p.t);
    const txt = `${mmss(p.t)} · ЧСС ${f === f ? Math.round(f) : '—'} · TOCO ${tc === tc ? Math.round(tc) : '—'}`;
    const w = txt.length * 6.1 + 12;
    let bx = X + 8;
    if (bx + w > res.W - 2) bx = X - 8 - w;
    svgEl('rect', { x: bx, y: res.geom.TOP + 2, width: w, height: 18, rx: 4 }, g);
    const t = svgEl('text', { x: bx + 6, y: res.geom.TOP + 15 }, g);
    t.textContent = txt;
  }

  function onLeave(which) {
    const scroller = which === 'ov' ? ovScroller : luScroller;
    clearOverlay(scroller.firstElementChild, 'hair');
  }

  for (const [which, sc] of [
    ['ov', ovScroller],
    ['lu', luScroller],
  ]) {
    sc.addEventListener('click', (ev) => onStripClick(which, ev));
    sc.addEventListener('pointermove', (ev) => onHover(which, ev));
    sc.addEventListener('pointerleave', () => onLeave(which));
  }
  let raf = 0;
  ovScroller.addEventListener(
    'scroll',
    () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        refreshMini();
      });
    },
    { passive: true },
  );

  // миникарта: нажатие или перетаскивание переносит лупу
  let dragging = false;
  const miniMove = (ev) => {
    const box = $('.mini-box', miniEl);
    if (!box) return;
    const r = box.getBoundingClientRect();
    const t = clampN(((ev.clientX - r.left) / r.width) * st.strip.durSec, 0, st.strip.durSec);
    setWin(t);
    scrollToTime(t);
  };
  miniEl.addEventListener('pointerdown', (ev) => {
    if (!ev.target.closest('.mini-box')) return;
    dragging = true;
    try {
      ev.target.closest('.mini-box').setPointerCapture(ev.pointerId);
    } catch (e) {
      /* необязательно */
    }
    miniMove(ev);
  });
  miniEl.addEventListener('pointermove', (ev) => {
    if (dragging) miniMove(ev);
  });
  const stop = () => {
    dragging = false;
  };
  miniEl.addEventListener('pointerup', stop);
  miniEl.addEventListener('pointercancel', stop);
  miniEl.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    const c = (st.win[0] + st.win[1]) / 2 + (ev.key === 'ArrowRight' ? 60 : -60);
    setWin(c);
    scrollToTime(c);
  });

  toolsEl.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.speed) {
      const tCenter = (st.win[0] + st.win[1]) / 2;
      st.speed = +b.dataset.speed;
      renderOv();
      renderTools();
      requestAnimationFrame(() => {
        scrollToTime(tCenter);
        refreshMini();
      });
      return;
    }
    const act = b.dataset.act;
    if (act === 'marks') {
      st.marks = !st.marks;
      renderOv();
      renderLu();
      b.setAttribute('aria-pressed', String(st.marks));
    } else if (act === 'ruler') {
      st.ruler = !st.ruler;
      b.setAttribute('aria-pressed', String(st.ruler));
      if (hintEl) hintEl.hidden = !st.ruler;
      if (hintEl) hintEl.textContent = 'Линейка: нажмите на две точки ленты — покажу время между ними и разницу ЧСС. Третье нажатие начинает новое измерение.';
      if (!st.ruler) {
        st.pts = [];
        clearOverlay(ovScroller.firstElementChild, 'rul');
        clearOverlay(luScroller.firstElementChild, 'rul');
      }
    } else if (act === 'zoom-in' || act === 'zoom-out') {
      zoom(act === 'zoom-in' ? 1 : -1);
    } else if (act === 'new') {
      const seed = randSeed();
      st.changed = true;
      setStrip(o.make ? o.make(seed) : generateStrip(st.strip.kind, seed, { variant: true }), seed);
      renderTools();
    } else if (act === 'reset' && o.reset) {
      st.changed = false;
      const r = o.reset();
      setStrip(r.strip, r.seed);
      renderTools();
    }
  });

  const api = {
    root,
    get strip() {
      return st.strip;
    },
    setStrip,
    refreshMini,
    shown() {
      revealWin();
      refreshMini();
    },
    load(strip, seed, opt = {}) {
      if (opt.marks !== undefined) st.marks = opt.marks;
      if (opt.locked !== undefined) st.locked = opt.locked;
      if (opt.facts !== undefined) showFacts = opt.facts;
      setStrip(strip, seed);
      renderTools();
    },
    unlockMarks(show = true) {
      st.locked = false;
      if (show && !st.marks) {
        st.marks = true;
        renderOv();
        renderLu();
      }
      renderTools();
    },
    revealFacts() {
      showFacts = true;
      renderFacts();
    },
    destroy() {
      viewers.delete(api);
    },
  };

  renderTools();
  renderCtx();
  renderOv();
  renderLu();
  renderFacts();
  renderMini();
  if (o.lupa === false) {
    const lu = $('.v-lu', root);
    if (lu) lu.hidden = true;
    const hint = $('.v-ov .v-hint', root);
    if (hint) hint.hidden = true;
  }
  requestAnimationFrame(() => {
    revealWin();
    refreshMini();
  });
  viewers.add(api);
  return api;
}

// ---------------------------------------------------------------- атлас
const atlasViewers = {};

function ensurePanel(id) {
  if (atlasViewers[id]) return;
  const root = $(`#p-${id} .viewer`);
  if (!root) return;
  const seed = +root.dataset.seed || DEFAULT_SEEDS[id];
  atlasViewers[id] = createViewer(root, {
    strip: generateStrip(id, seed),
    seed,
    reset: () => ({ strip: generateStrip(id, DEFAULT_SEEDS[id]), seed: DEFAULT_SEEDS[id] }),
  });
}

function currentPattern() {
  const r = $('.pr:checked');
  return r ? r.value : ORDER[0];
}

function selectPattern(id) {
  const r = $(`#r-${id}`);
  if (r && !r.checked) r.checked = true;
  ensurePanel(id);
  const tab = $(`.ptab[data-id="${id}"]`);
  const box = tab && tab.parentElement;
  if (box && box.scrollWidth > box.clientWidth + 4) {
    const r = tab.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (r.left < b.left || r.right > b.right) box.scrollLeft += r.left - b.left - 16;
  }
  if (atlasViewers[id]) requestAnimationFrame(() => atlasViewers[id].shown());
}

// ---------------------------------------------------------------- тренажёр
const NAMES = Object.fromEntries(ORDER.map((id) => [id, PATTERNS[id].short]));

function emptyStats() {
  return { n: 0, ok: 0, streak: 0, best: 0, tn: 0, tok: 0, per: {}, conf: {} };
}

function initQuiz() {
  const root = $('#quiz-root');
  let stats = store.get('quiz', emptyStats());
  let viewer = null;
  let round = null;
  let lastKind = null;

  root.innerHTML = `<div class="q-top"><div class="score" aria-live="polite"></div><button type="button" class="btn" data-q="skip">Пропустить ленту</button></div>
${shellHTML('q-viewer')}
<div class="q-box" id="q-box"></div>
<details class="stats card"><summary>Статистика по паттернам</summary><div class="q-stats"></div></details>`;

  const scoreEl = $('.score', root);
  const box = $('#q-box', root);
  const statsEl = $('.q-stats', root);

  function renderScore() {
    const pct = stats.n ? Math.round((stats.ok / stats.n) * 100) : 0;
    scoreEl.innerHTML = `<span>Верно: ${stats.ok} из ${stats.n}${stats.n ? ` (${pct} %)` : ''}</span><span>Серия: ${stats.streak}</span><span>Лучшая серия: ${stats.best}</span><span>Тактика: ${stats.tok} из ${stats.tn}</span>`;
  }

  function renderStats() {
    const bars = ORDER.map((id) => {
      const p = stats.per[id] || { n: 0, ok: 0 };
      const pct = p.n ? Math.round((p.ok / p.n) * 100) : 0;
      return `<div class="bar"><span>${h(NAMES[id])}</span><span class="bar-track"><span class="bar-fill" style="width:${pct}%"></span></span><span>${p.n ? `${p.ok}/${p.n}` : '—'}</span></div>`;
    }).join('');
    const conf = Object.entries(stats.conf)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k, n]) => {
        const [real, chosen] = k.split('>');
        return `<li>${h(NAMES[real])} → ответ «${h(NAMES[chosen])}»: ${n} раз(а)</li>`;
      })
      .join('');
    statsEl.innerHTML = `<div class="bars">${bars}</div>${conf ? `<p><b>Чаще всего путаете</b></p><ul>${conf}</ul>` : '<p class="algo-hint">Ошибок пока нет.</p>'}<div class="actions"><button type="button" class="btn" data-q="reset">Сбросить статистику</button></div>`;
  }

  function pickKind() {
    const w = ORDER.map((id) => (id === 'normal' ? 0.7 : 1) * (id === lastKind ? 0.25 : 1));
    let r = Math.random() * w.reduce((s, v) => s + v, 0);
    for (let i = 0; i < ORDER.length; i++) {
      r -= w[i];
      if (r <= 0) return ORDER[i];
    }
    return ORDER[0];
  }

  function newRound() {
    const kind = pickKind();
    lastKind = kind;
    const seed = randSeed();
    const strip = generateStrip(kind, seed, { variant: true });
    round = { kind, seed, strip, answered: false };
    if (!viewer) {
      viewer = createViewer($('#q-viewer', root), {
        strip,
        seed,
        marks: false,
        marksLocked: true,
        facts: false,
        showSeed: false,
        tools: ['speed', 'marks', 'ruler', 'zoom'],
      });
    } else {
      viewer.load(strip, seed, { marks: false, locked: true, facts: false });
    }
    box.innerHTML = `<p class="q-title">Какой паттерн на ленте?</p><div class="opts">${ORDER.map((id) => `<button type="button" class="opt" data-ans="${id}">${h(NAMES[id])}</button>`).join('')}</div>`;
  }

  function answer(chosen) {
    if (!round || round.answered) return;
    round.answered = true;
    const ok = chosen === round.kind;
    stats.n++;
    const per = (stats.per[round.kind] = stats.per[round.kind] || { n: 0, ok: 0 });
    per.n++;
    if (ok) {
      stats.ok++;
      per.ok++;
      stats.streak++;
      stats.best = Math.max(stats.best, stats.streak);
    } else {
      stats.streak = 0;
      const key = `${round.kind}>${chosen}`;
      stats.conf[key] = (stats.conf[key] || 0) + 1;
    }
    store.set('quiz', stats);
    renderScore();
    renderStats();
    $$('.opt', box).forEach((b) => {
      b.disabled = true;
      if (b.dataset.ans === round.kind) b.classList.add('is-ok');
      else if (b.dataset.ans === chosen) b.classList.add('is-bad');
      else b.classList.add('is-dim');
    });
    viewer.unlockMarks(true);
    viewer.revealFacts();
    const P = PATTERNS[round.kind];
    const tip = ok ? null : pairTip(round.kind, chosen);
    const fb = ok
      ? `<div class="fb ok" role="status"><p class="fb-h">Верно: ${h(P.name)}</p><p>${fmt(P.key)}</p><p class="algo-hint">${h(P.chips.join(' · '))}</p></div>`
      : `<div class="fb bad" role="status"><p class="fb-h">На ленте: ${h(P.name)}. Ваш ответ: ${h(NAMES[chosen])}</p><p>${fmt(tip ?? P.key)}</p><p class="algo-hint">Признаки: ${h(P.chips.join(' · '))}</p></div>`;
    const tq = (TACTIC_Q[round.kind] || []).find((q) => q.when(round.strip));
    const opts = tq ? shuffle(tq.options.map((x) => ({ ...x }))) : [];
    round.topts = opts;
    box.insertAdjacentHTML(
      'beforeend',
      `${fb}${tq ? `<div class="q-box"><p class="q-title">Тактика: ${h(tq.q)}</p><div class="opts long">${opts.map((x, i) => `<button type="button" class="opt" data-tac="${i}">${h(x.t)}</button>`).join('')}</div></div>` : ''}<div class="actions" data-next hidden><button type="button" class="btn btn-primary" data-q="next">Следующая лента</button>${plink(round.kind, 'Открыть в атласе')}</div>`,
    );
    if (!tq) $('[data-next]', box).hidden = false;
  }

  function tactic(i) {
    if (!round || round.tdone) return;
    round.tdone = true;
    const ok = !!round.topts[i].ok;
    stats.tn++;
    if (ok) stats.tok++;
    store.set('quiz', stats);
    renderScore();
    $$('[data-tac]', box).forEach((b) => {
      const x = round.topts[+b.dataset.tac];
      b.disabled = true;
      b.classList.add(x.ok ? 'is-ok' : +b.dataset.tac === i ? 'is-bad' : 'is-dim');
      b.insertAdjacentHTML('beforeend', `<span class="why">${fmt(x.why)}</span>`);
    });
    const nx = $('[data-next]', box);
    nx.hidden = false;
    $('[data-q="next"]', nx).focus({ preventScroll: true });
  }

  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.ans) answer(b.dataset.ans);
    else if (b.dataset.tac !== undefined) tactic(+b.dataset.tac);
    else if (b.dataset.q === 'next' || b.dataset.q === 'skip') {
      newRound();
      const v = $('#q-viewer', root);
      if (b.dataset.q === 'next' && v.getBoundingClientRect().top < 0) v.scrollIntoView({ block: 'start' });
    } else if (b.dataset.q === 'reset') {
      stats = emptyStats();
      store.set('quiz', stats);
      renderScore();
      renderStats();
    }
  });

  renderScore();
  renderStats();
  newRound();
}

// ---------------------------------------------------------------- клинические случаи
function initCases() {
  const root = $('#cases-root');
  let done = store.get('cases', {});
  let viewer = null;

  function list() {
    if (viewer) viewer.destroy();
    viewer = null;
    root.innerHTML = `<div class="case-list">${CASES.map((c) => {
      const d = done[c.id];
      const s = c.story.length > 120 ? `${c.story.slice(0, 117).replace(/\s+\S*$/, '')}…` : c.story;
      return `<button type="button" class="card case-card" data-case="${c.id}"><span class="case-t">${h(c.title)}</span><span class="case-s">${h(s)}</span>${d ? `<span class="case-st">Пройден: ${d.ok} из ${d.n}</span>` : ''}</button>`;
    }).join('')}</div>`;
  }

  function open(id) {
    const c = CASES.find((x) => x.id === id);
    if (!c) return list();
    let step = 0;
    let okCount = 0;
    root.innerHTML = `<div class="actions" style="margin-top:0"><button type="button" class="btn" data-c="list">Все случаи</button></div>
<h3 class="sub-h" style="margin-top:14px">${h(c.title)}</h3>
<p class="story">${h(c.story)}</p>
${shellHTML('c-viewer')}
<div id="c-box"></div>`;
    const strip = generateStrip(c.kind, c.seed, c.opts);
    if (viewer) viewer.destroy();
    viewer = createViewer($('#c-viewer', root), { strip, seed: c.seed, marks: false, marksLocked: true, facts: false, showSeed: false, tools: ['speed', 'marks', 'ruler', 'zoom'] });
    const boxEl = $('#c-box', root);

    function renderStep() {
      const s = c.steps[step];
      const opts = shuffle(s.options.map((x) => ({ ...x })));
      boxEl.insertAdjacentHTML(
        'beforeend',
        `<div class="q-box" data-step="${step}"><p class="progress">Вопрос ${step + 1} из ${c.steps.length}</p><p class="q-title">${h(s.q)}</p><div class="opts long">${opts.map((x, i) => `<button type="button" class="opt" data-opt="${i}">${h(x.t)}</button>`).join('')}</div></div>`,
      );
      const qb = boxEl.lastElementChild;
      qb.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-opt]');
        if (!b || b.disabled) return;
        const pick = +b.dataset.opt;
        if (opts[pick].ok) okCount++;
        $$('[data-opt]', qb).forEach((bb) => {
          const x = opts[+bb.dataset.opt];
          bb.disabled = true;
          bb.classList.add(x.ok ? 'is-ok' : +bb.dataset.opt === pick ? 'is-bad' : 'is-dim');
          bb.insertAdjacentHTML('beforeend', `<span class="why">${fmt(x.why)}</span>`);
        });
        if (step === 0) viewer.unlockMarks(true);
        step++;
        if (step < c.steps.length) {
          qb.insertAdjacentHTML('beforeend', '<div class="actions"><button type="button" class="btn btn-primary" data-c="next">Дальше</button></div>');
        } else {
          done = { ...done, [c.id]: { ok: okCount, n: c.steps.length } };
          store.set('cases', done);
          viewer.revealFacts();
          const idx = CASES.findIndex((x) => x.id === c.id);
          const nextC = CASES[(idx + 1) % CASES.length];
          qb.insertAdjacentHTML(
            'beforeend',
            `<div class="fb ${okCount === c.steps.length ? 'ok' : ''}" role="status"><p class="fb-h">Итог: ${okCount} из ${c.steps.length}</p><p>${fmt(c.debrief)}</p></div><div class="actions"><button type="button" class="btn btn-primary" data-case="${nextC.id}">Следующий случай</button><button type="button" class="btn" data-c="list">Все случаи</button>${plink(c.kind, 'Паттерн в атласе')}</div>`,
          );
        }
      });
    }

    boxEl.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-c="next"]');
      if (!b) return;
      b.parentElement.remove();
      renderStep();
      boxEl.lastElementChild.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    renderStep();
    $('#cases').scrollIntoView({ block: 'start' });
  }

  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.case) open(b.dataset.case);
    else if (b.dataset.c === 'list') {
      list();
      $('#cases').scrollIntoView({ block: 'start' });
    }
  });
  list();
}

// ---------------------------------------------------------------- сравнение
function compareWindow(strip, dur) {
  const f = strip.facts;
  let c;
  switch (strip.kind) {
    case 'typical':
      c = 9.5 * 60;
      break;
    case 'atypical':
      c = f.patternFrom + 330;
      break;
    case 'pseudo':
      c = (f.patternFrom + f.patternTo) / 2;
      break;
    case 'zigzag':
      c = f.patternFrom + 300;
      break;
    case 'porcupine':
      c = strip.lupa[0] + 150;
      break;
    default:
      c = (strip.lupa[0] + strip.lupa[1]) / 2;
  }
  const a = clampN(c - dur / 2, 0, strip.durSec - dur);
  return [a, a + dur];
}

function initCompare() {
  const root = $('#compare-live');
  const cache = {};
  const stripOf = (id) => (cache[id] = cache[id] || generateStrip(id, DEFAULT_SEEDS[id]));
  let pair = 0;
  let speed = 3;
  let marks = true;
  root.innerHTML = `<div class="cmp-pick" role="group" aria-label="Пара для сравнения">${COMPARE_PAIRS.map(([a, b], i) => `<button type="button" data-pair="${i}" aria-pressed="${i === pair}">${h(NAMES[a])} / ${h(NAMES[b])}</button>`).join('')}</div>
<div class="v-tools"><div class="seg" role="group" aria-label="Скорость бумаги"><button type="button" data-cs="3" aria-pressed="true">3 см/мин · 6 мин</button><button type="button" data-cs="1" aria-pressed="false">1 см/мин · 15 мин</button></div><button type="button" class="tog" data-cm aria-pressed="true">Разметка</button></div>
<div class="cmp-side" data-side="0"></div><div class="cmp-side" data-side="1"></div>
<div class="card cmp-tip"></div>`;

  function render() {
    const ids = COMPARE_PAIRS[pair];
    ids.forEach((id, i) => {
      const strip = stripOf(id);
      const dur = speed === 3 ? 360 : 900;
      const [t0, t1] = compareWindow(strip, dur);
      const res = renderStrip(strip, { speed, t0, t1, marks, view: speed === 3 ? 'lupa' : 'overview' });
      $(`[data-side="${i}"]`, root).innerHTML = `<h3>${plink(id, PATTERNS[id].name)}</h3><figure class="v-fig"><figcaption><span class="v-cap">${speed} см/мин · ${mmss(t0)}–${mmss(t1)}</span><span class="v-hint">${h(PATTERNS[id].key)}</span></figcaption><div class="scroller">${res.svg}</div></figure>`;
    });
    $('.cmp-tip', root).innerHTML = `<h4>Как отличить</h4><p>${fmt(pairTip(ids[0], ids[1]) ?? '')}</p>`;
    $$('[data-pair]', root).forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.pair === pair)));
    $$('[data-cs]', root).forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.cs === speed)));
    $('[data-cm]', root).setAttribute('aria-pressed', String(marks));
  }

  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.pair !== undefined) pair = +b.dataset.pair;
    else if (b.dataset.cs) speed = +b.dataset.cs;
    else if (b.hasAttribute('data-cm')) marks = !marks;
    else return;
    render();
  });
  render();
}

// ---------------------------------------------------------------- навигация
const SECS = SECTIONS.map((s) => s[0]);
const inited = {};
let currentSec = null;

function showSection(id) {
  if (!SECS.includes(id)) id = 'atlas';
  const changed = id !== currentSec;
  currentSec = id;
  $$('.sec').forEach((s) => s.classList.toggle('on', s.id === id));
  $$('.nav a').forEach((a) => {
    if (a.dataset.sec === id) {
      a.setAttribute('aria-current', 'page');
      revealNavLink(a);
    } else a.removeAttribute('aria-current');
  });
  if (!inited[id]) {
    inited[id] = true;
    if (id === 'quiz') initQuiz();
    else if (id === 'cases') initCases();
    else if (id === 'compare') initCompare();
    else if (id === 'atlas') ensurePanel(currentPattern());
  }
  if (id === 'atlas') ensurePanel(currentPattern());
  if (changed) viewers.forEach((v) => v.refreshMini());
  return changed;
}

// Меню прокручивается по горизонтали на телефоне: держим активный пункт в поле зрения
// и показываем затухание у края, за которым есть ещё пункты.
function revealNavLink(a) {
  const n = a.parentElement;
  if (!n || n.scrollWidth <= n.clientWidth) return;
  const l = a.offsetLeft;
  const r = l + a.offsetWidth;
  if (l < n.scrollLeft + 8) n.scrollLeft = Math.max(0, l - 24);
  else if (r > n.scrollLeft + n.clientWidth - 8) n.scrollLeft = r - n.clientWidth + 24;
  navFade();
}

function navFade() {
  const n = $('.nav-in');
  if (!n) return;
  const max = n.scrollWidth - n.clientWidth;
  n.classList.toggle('fl', max > 2 && n.scrollLeft > 2);
  n.classList.toggle('fr', max > 2 && n.scrollLeft < max - 2);
}

function route() {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (ORDER.includes(hash)) {
    selectPattern(hash);
    showSection('atlas');
    return;
  }
  if (hash.startsWith('src-')) {
    showSection('ref');
    const el = document.getElementById(hash);
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }));
    return;
  }
  const changed = showSection(hash || 'atlas');
  if (changed && hash) window.scrollTo(0, 0);
}

// В «песочнице» встроенного просмотрщика History API может быть запрещён:
// тогда просто не меняем адрес, а интерфейс продолжает работать.
function setHash(id, push) {
  try {
    if (push) history.pushState(null, '', `#${id}`);
    else history.replaceState(null, '', `#${id}`);
  } catch (e) {
    /* адрес не меняется */
  }
}

function goPattern(id) {
  selectPattern(id);
  showSection('atlas');
  if (location.hash.slice(1) !== id) setHash(id, true);
  const panel = $(`#p-${id}`);
  if (panel) panel.scrollIntoView({ block: 'start' });
}

// ---------------------------------------------------------------- тема, установка, офлайн
const THEMES = ['auto', 'light', 'dark'];
const THEME_TXT = { auto: 'авто', light: 'светлая', dark: 'тёмная' };

function applyTheme(mode) {
  if (mode === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
  const b = $('#theme-btn');
  if (b) {
    const t = b.querySelector('.tb-t') || b;
    t.textContent = `Тема: ${THEME_TXT[mode]}`;
    b.setAttribute('aria-label', `Тема оформления: ${THEME_TXT[mode]}. Нажмите, чтобы сменить`);
  }
}

function initChrome() {
  let theme = store.get('theme', 'auto');
  if (!THEMES.includes(theme)) theme = 'auto';
  applyTheme(theme);
  const tb = $('#theme-btn');
  if (tb) {
    tb.addEventListener('click', () => {
      theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
      store.set('theme', theme);
      applyTheme(theme);
    });
  }
  let deferred = null;
  const ib = $('#install-btn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    if (ib) ib.hidden = false;
  });
  if (ib) {
    ib.addEventListener('click', async () => {
      if (!deferred) return;
      deferred.prompt();
      try {
        await deferred.userChoice;
      } catch (e) {
        /* пользователь закрыл окно */
      }
      deferred = null;
      ib.hidden = true;
    });
  }
  window.addEventListener('appinstalled', () => {
    if (ib) ib.hidden = true;
  });
  const nav = $('.nav-in');
  if (nav) {
    nav.addEventListener('scroll', navFade, { passive: true });
    window.addEventListener('resize', navFade);
    navFade();
  }
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
      try {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      } catch (e) {
        /* окружение запрещает service worker — работаем онлайн */
      }
    });
  }
}

function init() {
  const html = document.documentElement;
  html.classList.remove('no-js');
  html.classList.add('js');
  try {
    applyK();
    initChrome();
    $$('.pr').forEach((r) =>
      r.addEventListener('change', () => {
        if (!r.checked) return;
        selectPattern(r.value);
        setHash(r.value, false);
      }),
    );
    document.addEventListener('click', (ev) => {
      const l = ev.target.closest('.plink');
      if (!l) return;
      ev.preventDefault();
      goPattern(l.dataset.go);
    });
    window.addEventListener('hashchange', route);
    window.addEventListener('popstate', route);
    let rz = 0;
    window.addEventListener('resize', () => {
      clearTimeout(rz);
      rz = setTimeout(() => viewers.forEach((v) => v.refreshMini()), 120);
    });
    route();
  } catch (e) {
    // что-то пошло не так — возвращаем статичную версию, она полностью рабочая
    html.classList.remove('js');
    html.classList.add('no-js');
    if (window.console) console.error(e);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
