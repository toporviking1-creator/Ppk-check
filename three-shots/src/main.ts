import './style.css';
import { Game } from './game';
import { sfx } from './core/audio';
import { showSquadSelect, showSummary, showPause } from './ui/screens';
import { loadAssets } from './render/assets';
import { CharacterModel } from './render/models';
import { defaultQuality, type Quality } from './render/post';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const screen = document.getElementById('start')!;
let game: Game | null = null;
let wasLocked = false;


const assetsReady = loadAssets();
assetsReady.catch((e) => { console.error(e); alert('Не удалось загрузить модели: ' + e); });

let quality: Quality = defaultQuality();
const coarse = matchMedia('(pointer: coarse)').matches;

/** На телефоне: полный экран и фиксация горизонтальной ориентации (нужен жест пользователя). */
function goFullscreen() {
  if (!coarse) return;
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  const p = el.requestFullscreen?.({ navigationUI: 'hide' }) ?? el.webkitRequestFullscreen?.();
  Promise.resolve(p).then(() => (window.screen as unknown as { orientation?: { lock?: (o: string) => Promise<void> } }).orientation?.lock?.('landscape')).catch(() => {});
}

showSquadSelect(screen, { get: () => quality, set: (q) => { quality = q; localStorage.setItem('ts-quality', q); } }, async (squad) => {
  sfx.unlock();
  goFullscreen();
  await assetsReady;
  game = new Game(canvas, squad);
  (window as unknown as { game: Game }).game = game;
  (window as unknown as { CM: typeof CharacterModel }).CM = CharacterModel;
  game.onEnd = (won, reason) => {
    const g = game!;
    showSummary(screen, {
      won, reason,
      time: g.realTime,
      alarms: g.stats.alarms,
      maxAlarm: ['спокойно', 'подозрение', 'поиск', 'тревога'][g.maxAlarm],
      trust: g.heroes.filter((h) => !h.isPlayer).map((h) => ({ name: h.def.title, value: g.bots.trustOf(h) })),
      kills: g.stats.kills, stuns: g.stats.stuns, bodiesFound: g.stats.bodiesFound,
      orders: g.stats.ordersGiven, ordersFailed: g.stats.ordersFailed, refusals: g.stats.refusals,
      heroes: g.heroes.map((h) => ({ name: h.def.title, state: h.life === 'ok' ? 'в строю' : h.life === 'downed' ? 'ранен' : 'погиб' })),
    }, () => location.reload());
  };
  game.onPauseRequest = () => {
    const g = game!;
    g.paused = true;
    g.input.releaseAll();
    showPause(screen, () => { g.paused = false; goFullscreen(); });
  };
  game.start();
  if (!coarse) game.kbm.lock();
});

canvas.addEventListener('mousedown', () => {
  if (game && game.running && !game.paused && !game.input.pointerLocked && !game.planning.active) game.kbm.lock();
});

// Пауза при потере захвата мыши (Esc), кроме режима планирования.
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (locked) { wasLocked = true; return; }
  const g = game;
  if (!g || !wasLocked || !g.running || g.ended || g.planning.active || g.paused) return;
  g.paused = true;
  g.input.releaseAll();
  showPause(screen, () => { g.paused = false; g.kbm.lock(); });
});
