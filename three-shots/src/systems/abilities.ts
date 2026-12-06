// Способности героев (заглушка до этапа 7).
import type { Game } from '../game';
import type { BotBrain } from './bots';
import type { Order } from './orders';

export class AbilitySystem {
  constructor(private game: Game) {}
  botAbility(b: BotBrain, _o: Order, _dt: number) {
    b.hero.say('Способности — на этапе 7', 'info');
    this.game.bots.finish(b, true, true);
  }
  update(_dt: number) {}
}
