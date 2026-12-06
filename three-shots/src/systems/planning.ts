// Режим «Затаив дыхание» (заглушка этапа 1).
import type { Game } from '../game';

export class PlanningMode {
  active = false;
  selected = 1;
  constructor(private game: Game) { void this.game; }
  updateInput(_realDt: number) {}
  select(i: number) { this.selected = i; }
}
