// Звуковые события мира. Враги обрабатывают их в том же кадре.
import type { V3 } from '../world/collision';
import type { Character } from '../entities/character';
import type { World } from '../world/collision';

export type NoiseKind = 'shot' | 'bow' | 'whistle' | 'shout' | 'explosion' | 'melee' | 'airshot' | 'impact' | 'trap';
/** Как враги реагируют: насторожиться, пойти проверить, поднять тревогу. */
export type NoiseReaction = 'suspicious' | 'investigate' | 'alarm';

export interface NoiseEvent {
  pos: V3;
  radius: number;
  kind: NoiseKind;
  reaction: NoiseReaction;
  /** Затухает ли сквозь стены. */
  muffled: boolean;
  source?: Character;
  /** Доп. метка: тип мелодии свиста. */
  tag?: string;
}

/** Затухание звука: каждая стена «съедает» часть дальности. */
export function effectiveRadius(world: World, ev: { pos: V3; radius: number; muffled: boolean }, listener: V3): number {
  if (!ev.muffled) return ev.radius;
  const walls = world.wallsBetween({ x: ev.pos.x, y: 1.4, z: ev.pos.z }, { x: listener.x, y: 1.4, z: listener.z });
  return ev.radius * Math.pow(0.55, walls);
}

export class NoiseSystem {
  events: NoiseEvent[] = [];
  /** Кольца-визуализации последних звуков (для режима планирования). */
  emit(ev: NoiseEvent) { this.events.push(ev); }
  clear() { this.events.length = 0; }
}
