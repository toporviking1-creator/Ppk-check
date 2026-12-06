// Пленник: связан у столба на складе; после освобождения идёт за героем.
import * as THREE from 'three';
import { Character, dist } from './character';
import { Navigator } from './navigator';
import type { Game } from '../game';
import type { Hero } from './hero';

export class Prisoner extends Character {
  tied = true;
  leader: Hero | null = null;
  readonly navi = new Navigator();

  constructor(scene: THREE.Scene, x: number, z: number) {
    super('Пленник', 'neutral', 60, { shirt: 0xd8d0b8, pants: 0x4a4a5a, skin: 0xd7a27a, hair: 0x6a5a4a, weapon: 'none' }, scene);
    this.pos.set(x, 0, z);
    this.yaw = -Math.PI / 2;
    this.crouched = true;
  }

  update(game: Game, dt: number) {
    if (this.life !== 'ok' || this.tied) { this.speed = 0; return; }
    // Ведущий — ближайший живой герой (предпочтительно игрок).
    if (!this.leader || this.leader.life !== 'ok') {
      const alive = game.heroes.filter((h) => h.life === 'ok');
      this.leader = alive.includes(game.player) ? game.player : alive[0] ?? null;
    }
    const L = this.leader;
    if (!L) { this.speed = 0; return; }
    this.crouched = L.crouched;
    const d = dist(this.pos, L.pos);
    if (d > 2.4) {
      const behind = { x: L.pos.x - Math.sin(L.yaw) * 1.6, z: L.pos.z - Math.cos(L.yaw) * 1.6 };
      const goal = game.nav.isFreeAt(behind) ? behind : L.pos;
      this.navi.setGoal(game, this, goal, 1.5);
      const speed = d > 6 ? 6 : L.speed > 0.1 ? Math.max(L.speed, 2) : 2.5;
      this.navi.step(game, this, speed, dt, 0.8);
    } else {
      this.speed = 0;
      this.navi.clear();
    }
  }
}
