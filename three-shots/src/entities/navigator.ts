// Следование по пути навигационной сетки для ботов и бандитов.
import type { Game } from '../game';
import type { Character } from './character';
import type { P2 } from '../world/nav';

export class Navigator {
  path: P2[] = [];
  idx = 0;
  goal: P2 | null = null;
  private failedAt = -10;
  arrived = false;

  clear() { this.path = []; this.idx = 0; this.goal = null; this.arrived = false; }

  /** Задать цель; путь пересчитывается, если цель заметно сместилась. */
  setGoal(game: Game, c: Character, goal: P2, tolerance = 1.2): boolean {
    if (this.goal && Math.hypot(goal.x - this.goal.x, goal.z - this.goal.z) < tolerance && (this.path.length || this.arrived)) return true;
    if (game.time - this.failedAt < 0.5) return false;
    if (game.pathBudget <= 0) return false;
    game.pathBudget--;
    // Прямой путь, если сетка позволяет.
    if (game.nav.lineFree(c.pos, goal)) {
      this.path = [{ x: goal.x, z: goal.z }];
    } else {
      const p = game.nav.findPath(c.pos, goal);
      if (!p) { this.failedAt = game.time; this.path = []; this.goal = null; return false; }
      this.path = p;
    }
    this.idx = 0;
    this.arrived = false;
    this.goal = { x: goal.x, z: goal.z };
    return true;
  }

  /** Шаг по пути. Возвращает true, когда цель достигнута. */
  step(game: Game, c: Character, speed: number, dt: number, arriveDist = 0.5): boolean {
    if (!this.path.length) { c.speed = 0; return this.arrived; }
    let wp = this.path[this.idx];
    let dx = wp.x - c.pos.x, dz = wp.z - c.pos.z;
    let d = Math.hypot(dx, dz);
    while (d < (this.idx === this.path.length - 1 ? arriveDist : 0.6)) {
      this.idx++;
      if (this.idx >= this.path.length) { this.path = []; c.speed = 0; this.arrived = true; return true; }
      wp = this.path[this.idx];
      dx = wp.x - c.pos.x; dz = wp.z - c.pos.z;
      d = Math.hypot(dx, dz);
    }
    const s = Math.min(speed * dt, d);
    c.move((dx / d) * s, (dz / d) * s, game.world);
    c.speed = speed;
    c.turnTo(Math.atan2(dx, dz), dt, 8);
    return false;
  }

  get moving() { return this.path.length > 0; }
}
