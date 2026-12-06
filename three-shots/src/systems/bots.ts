// Боты-напарники (заглушка этапа 1: стоят на месте).
import type { Game } from '../game';
import type { Hero } from '../entities/hero';

export class BotSystem {
  constructor(private game: Game) {}
  trustOf(_h: Hero) { return 50; }
  portraitLine(_h: Hero) { return ''; }
  onControlChanged(_old: Hero, _now: Hero) {}
  update(dt: number) {
    for (const h of this.game.heroes) if (!h.isPlayer) { h.speed = 0; void dt; }
  }
  drawLabels() {}
  onHeroEvent(_k: string, _h: Hero) {}
  onHeroDead(_h: Hero) {}
  onAlarm() {}
}
