// Управление героем игрока: движение, бег, присед, укрытие у стены, шум шагов.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Hero } from '../entities/hero';

export const SPEED = { walk: 3.3, run: 6.2, crouch: 1.9, carry: 2.3, cover: 1.8 };
export const NOISE = { walk: 4, run: 10, crouch: 1.2, carry: 5 };

export function updatePlayer(game: Game, h: Hero, dt: number) {
  const inp = game.input;
  if (!h.active) { h.speed = 0; h.noise = 0; return; }

  if (inp.wasPressed('crouch')) h.crouched = !h.crouched;
  const sprint = inp.isDown('sprint') && !h.carrying;
  if (sprint && h.crouched && !h.cover?.low) h.crouched = false;

  // Желаемое направление относительно камеры.
  const f = game.tpc.flatForward();
  const r = game.tpc.right();
  const dir = new THREE.Vector3()
    .addScaledVector(f, inp.move.y)
    .addScaledVector(r, inp.move.x);
  if (dir.lengthSq() > 1) dir.normalize();

  // Укрытие: Space — прижаться/отлипнуть.
  if (inp.wasPressed('cover')) {
    if (h.cover) leaveCover(h);
    else tryEnterCover(game, h);
  }

  let speed = h.carrying ? SPEED.carry : h.crouched ? SPEED.crouch : sprint ? SPEED.run : SPEED.walk;
  if (h.cover) {
    const c = h.cover;
    // Движение вдоль стены; резкий шаг от стены — выйти из укрытия.
    const away = dir.x * c.nx + dir.z * c.nz;
    if (away > 0.7 || sprint) {
      leaveCover(h);
    } else {
      const tx = -c.nz, tz = c.nx;
      const along = dir.x * tx + dir.z * tz;
      dir.set(tx * along, 0, tz * along);
      speed = SPEED.cover;
    }
  }

  const aiming = inp.isDown('aim') && !h.carrying;
  h.aiming = aiming;
  if (aiming) speed = Math.min(speed, SPEED.walk * 0.6);

  const moving = dir.lengthSq() > 0.01;
  if (moving) h.move(dir.x * speed * dt, dir.z * speed * dt, game.world);
  h.speed = moving ? speed * dir.length() : 0;

  if (h.cover) stickToCover(game, h);

  // Поворот модели.
  if (aiming) h.turnTo(game.tpc.yaw, dt, 20);
  else if (h.cover && !moving) h.turnTo(Math.atan2(h.cover.nx, h.cover.nz), dt, 8);
  else if (moving) h.turnTo(Math.atan2(dir.x, dir.z), dt, 12);

  // Шум.
  let noise = 0;
  if (moving) noise = h.carrying ? NOISE.carry : h.crouched ? NOISE.crouch : sprint ? NOISE.run : NOISE.walk;
  if (h.cover) noise *= 0.6;
  h.noise = noise * Math.min(1, dir.length() + 0.2);
}

export function tryEnterCover(game: Game, h: Hero): boolean {
  const c = game.world.nearestCover(h.pos, 1.3);
  if (!c) return false;
  const low = c.box.maxY - c.box.minY < 1.45;
  h.cover = { box: c.box, nx: c.nx, nz: c.nz, low };
  if (low) h.crouched = true;
  h.pos.x = c.point.x + c.nx * (h.radius + 0.04);
  h.pos.z = c.point.z + c.nz * (h.radius + 0.04);
  return true;
}

export function leaveCover(h: Hero) {
  h.cover = null;
}

/** Держит героя прижатым к ближайшему укрытию (переходит на соседние ящики, огибает углы). */
function stickToCover(game: Game, h: Hero) {
  const c = game.world.nearestCover(h.pos, 1.0);
  if (!c) { leaveCover(h); return; }
  h.cover = { box: c.box, nx: c.nx, nz: c.nz, low: c.box.maxY - c.box.minY < 1.45 };
  if (h.cover.low) h.crouched = true;
  h.pos.x = c.point.x + c.nx * (h.radius + 0.04);
  h.pos.z = c.point.z + c.nz * (h.radius + 0.04);
}
