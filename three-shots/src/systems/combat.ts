// Выстрелы (хитскан), попадания по персонажам, урон.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Character } from '../entities/character';
import type { V3 } from '../world/collision';

/** Пересечение луча с вертикальным цилиндром персонажа. */
export function rayCharacter(o: V3, d: V3, c: Character): number {
  const h = c.life === 'ok' ? (c.crouched ? 1.25 : 1.85) : 0.45;
  const r = c.life === 'ok' ? 0.36 : 0.6;
  const ox = o.x - c.pos.x, oz = o.z - c.pos.z;
  const a = d.x * d.x + d.z * d.z;
  const b = 2 * (ox * d.x + oz * d.z);
  const cc = ox * ox + oz * oz - r * r;
  let t: number;
  if (a < 1e-9) {
    if (cc > 0) return -1;
    t = 0;
  } else {
    const disc = b * b - 4 * a * cc;
    if (disc < 0) return -1;
    t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t < 0) t = (-b + Math.sqrt(disc)) / (2 * a);
    if (t < 0) return -1;
  }
  const y = o.y + d.y * t;
  if (y < c.pos.y || y > c.pos.y + h) return -1;
  return t;
}

export interface ShotResult { hit: Character | null; point: THREE.Vector3; t: number }

/** Трассировка луча по миру и персонажам. dir — единичный вектор. */
export function traceShot(game: Game, from: V3, dir: V3, range: number, ignore: Character | null, includeDown = false): ShotResult {
  const tw = game.world.raycast(from, dir, range);
  let best = Math.min(tw, range);
  // Земля (y = 0) вне оврага.
  if (dir.y < -1e-4) {
    const tg = -from.y / dir.y;
    const gx = from.x + dir.x * tg;
    if (tg > 0 && tg < best && !(gx > 42 && gx < 50)) best = tg;
  }
  let hit: Character | null = null;
  for (const c of game.allCharacters()) {
    if (c === ignore || c.carriedBy) continue;
    if (c.life === 'dead' && !includeDown) continue;
    if ((c.life === 'stunned' || c.life === 'downed') && !includeDown) continue;
    const t = rayCharacter(from, dir, c);
    if (t >= 0 && t < best) { best = t; hit = c; }
  }
  const point = new THREE.Vector3(from.x + dir.x * best, from.y + dir.y * best, from.z + dir.z * best);
  return { hit, point, t: best };
}

/** Небольшой случайный разброс направления. */
export function spreadDir(dir: THREE.Vector3, spread: number): THREE.Vector3 {
  if (spread <= 0) return dir.clone();
  const r = new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2).multiplyScalar(spread);
  return dir.clone().add(r).normalize();
}
