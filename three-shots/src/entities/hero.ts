// Герой отряда: данные, боезапас, укрытие, шум. Управляется игроком или ботом.
import * as THREE from 'three';
import { Character } from './character';
import type { HeroDef } from '../data/heroes';
import type { Box } from '../world/collision';

export interface CoverState { box: Box; nx: number; nz: number; low: boolean }

export class Hero extends Character {
  ammo: number;
  isPlayer = false;
  cover: CoverState | null = null;
  /** Текущий радиус шума шагов, м. */
  noise = 0;
  /** Время до гибели в состоянии «ранен» (с игрового времени). */
  downedTimer = 0;
  /** Прогресс подъёма раненого товарища, с. */
  reviveProgress = 0;
  /** Перезарядка способностей, с. */
  cooldowns: Record<string, number> = {};
  /** Запас расходников способностей. */
  charges: Record<string, number> = {};
  /** Время последней атаки (для темпа стрельбы). */
  lastShot = -10;

  constructor(readonly def: HeroDef, scene: THREE.Scene) {
    super(def.name, 'hero', def.maxHp, def.look, scene);
    this.ammo = def.weapon.ammo;
    if (def.role === 'demolition') this.charges.dynamite = 4;
    if (def.role === 'scout') this.charges.snare = 2;
  }
}
