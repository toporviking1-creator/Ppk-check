import './style.css';
import { Game } from './game';
import { HEROES } from './data/heroes';
import { sfx } from './core/audio';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const squad = HEROES.filter((h) => h.implemented);
const game = new Game(canvas, squad);
(window as unknown as { game: Game }).game = game;

const start = document.getElementById('start')!;
document.getElementById('start-btn')!.addEventListener('click', () => {
  start.classList.add('hidden');
  sfx.unlock();
  game.kbm.lock();
  if (!game.running) game.start();
});
canvas.addEventListener('mousedown', () => {
  if (game.running && !game.input.pointerLocked && !game.planning.active) game.kbm.lock();
});
