// Действия героев, общие для игрока и ботов: выстрел, ближняя атака, оглушение,
// перенос тела, подъём раненого.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Hero } from '../entities/hero';
import type { Enemy } from '../entities/enemy';
import type { Character } from '../entities/character';
import { dist } from '../entities/character';
import { traceShot, spreadDir } from './combat';
import { sfx } from '../core/audio';

export const FIRE_INTERVAL: Record<string, number> = { gunslinger: 0.45, demolition: 0.6, scout: 0.9 };

/** Выстрел героя из основного оружия по направлению (от груди). */
export function heroShoot(game: Game, h: Hero, target: THREE.Vector3, opts: { airshot?: boolean; free?: boolean } = {}): boolean {
  if (!h.active || h.carrying) return false;
  if (!opts.free && game.time - h.lastShot < FIRE_INTERVAL[h.def.role]) return false;
  if (h.ammo <= 0) {
    if (h.isPlayer) { sfx.fail(); game.hud.toast('Нет патронов', 'warn', 1.5); }
    return false;
  }
  h.ammo--;
  h.lastShot = game.time;
  const w = h.def.weapon;
  const from = new THREE.Vector3(h.pos.x, h.pos.y + (h.crouched ? 1.0 : 1.45), h.pos.z);
  h.model.trigger('shoot');
  if (opts.airshot) {
    const up = new THREE.Vector3(h.pos.x + Math.sin(h.yaw) * 2, h.pos.y + 25, h.pos.z + Math.cos(h.yaw) * 2);
    game.effects.tracer(from, up);
    sfx.shot();
    game.noise.emit({ pos: h.pos.clone(), radius: 999, kind: 'airshot', reaction: 'alarm', muffled: false, source: h });
    return true;
  }
  const dir = spreadDir(target.clone().sub(from).normalize(), w.spread * (h.aiming || !h.isPlayer ? 1 : 2));
  const res = traceShot(game, from, dir, w.range, h);
  game.effects.tracer(from, res.point, w.silent ? 0xd9c9a0 : 0xfff1a8);
  if (!w.silent) game.effects.flash(from);
  if (w.silent) sfx.bow(); else sfx.shot();
  if (res.hit) {
    game.damage(res.hit, w.damage, h);
    sfx.hit();
  }
  if (w.silent) {
    game.noise.emit({ pos: res.point.clone(), radius: 5, kind: 'impact', reaction: 'suspicious', muffled: true, source: h });
  } else {
    game.noise.emit({ pos: h.pos.clone(), radius: 45, kind: 'shot', reaction: 'alarm', muffled: true, source: h });
  }
  game.heroEvent('shot', h);
  return true;
}

/** Враг перед героем в пределах ближнего удара. */
export function meleeTarget(game: Game, h: Hero): Enemy | null {
  let best: Enemy | null = null;
  let bd = 2.0;
  for (const e of game.enemies) {
    if (!e.active) continue;
    if (Math.abs(e.pos.y - h.pos.y) > 1) continue;
    const d = dist(e.pos, h.pos);
    if (d > bd) continue;
    const ang = Math.atan2(e.pos.x - h.pos.x, e.pos.z - h.pos.z) - h.yaw;
    if (Math.abs(Math.atan2(Math.sin(ang), Math.cos(ang))) > 1.3 && d > 1.0) continue;
    best = e; bd = d;
  }
  return best;
}

/** Ближняя атака (kill) или оглушение (stun). */
export function heroMelee(game: Game, h: Hero, kind: 'kill' | 'stun', target?: Enemy | null): boolean {
  if (!h.active || h.carrying) return false;
  const e = target ?? meleeTarget(game, h);
  if (!e) return false;
  // Бандит в бою, смотрящий на героя, успевает ударить в ответ.
  const facing = Math.abs(Math.atan2(Math.sin(e.faceYawTo(h.pos) - e.yaw), Math.cos(e.faceYawTo(h.pos) - e.yaw))) < 0.8;
  if (e.state === 'combat' && facing) game.damage(h, 15, e);
  h.yaw = h.faceYawTo(e.pos);
  h.model.trigger('melee');
  sfx.melee();
  if (kind === 'kill') { game.damage(e, 999, h, true); game.stats.kills++; }
  else { e.life = 'stunned'; e.speed = 0; game.stats.stuns++; }
  e.trapped = false;
  game.noise.emit({ pos: e.pos.clone(), radius: kind === 'kill' ? 3 : 2, kind: 'melee', reaction: 'suspicious', muffled: true, source: h });
  game.heroEvent('melee', h);
  return true;
}

/** Ближайшее тело (убитый или оглушённый бандит). */
export function nearestBody(game: Game, h: Hero, maxD = 1.8): Enemy | null {
  let best: Enemy | null = null, bd = maxD;
  for (const e of game.enemies) {
    if (e.life === 'ok' || e.carriedBy) continue;
    const d = dist(e.pos, h.pos);
    if (d < bd) { best = e; bd = d; }
  }
  return best;
}

export function nearestDownedAlly(game: Game, h: Hero, maxD = 1.8): Hero | null {
  let best: Hero | null = null, bd = maxD;
  for (const o of game.heroes) {
    if (o === h || o.life !== 'downed') continue;
    const d = dist(o.pos, h.pos);
    if (d < bd) { best = o; bd = d; }
  }
  return best;
}

export function pickUp(h: Hero, body: Character) {
  h.carrying = body;
  body.carriedBy = h;
  h.cover = null;
  h.crouched = false;
}

export function dropBody(game: Game, h: Hero) {
  const b = h.carrying;
  if (!b) return;
  b.carriedBy = null;
  h.carrying = null;
  b.pos.set(h.pos.x + Math.sin(h.yaw) * 0.9, h.pos.y, h.pos.z + Math.cos(h.yaw) * 0.9);
  game.world.resolveCircle(b.pos, 0.3);
  b.model.root.rotation.set(0, h.yaw, 0);
}

export function revive(game: Game, h: Hero, ally: Hero) {
  ally.life = 'ok';
  ally.hp = 40;
  ally.downedTimer = 0;
  ally.say('Спасибо!', 'ok');
  game.hud.toast(`${h.def.name} поднял(а) ${ally.def.name}`, 'ok');
  game.heroEvent('revive', h);
}

/** Подсказка взаимодействия для игрока. */
export function interactionHint(game: Game, h: Hero): string {
  if (!h.active) return '';
  if (h.carrying) return '[E] положить тело';
  if (nearestDownedAlly(game, h)) return '[E] поднять товарища';
  if (game.prisonerInteractable(h)) return '[E] освободить пленника';
  const m = meleeTarget(game, h);
  if (m) return '[V] ближняя атака · [B] оглушить';
  if (nearestBody(game, h)) return '[E] взять тело';
  return '';
}

export function heroInteract(game: Game, h: Hero): boolean {
  if (!h.active) return false;
  h.model.trigger('interact');
  if (h.carrying) { dropBody(game, h); return true; }
  const ally = nearestDownedAlly(game, h);
  if (ally) { revive(game, h, ally); return true; }
  if (game.prisonerInteractable(h)) { game.freePrisoner(h); return true; }
  const body = nearestBody(game, h);
  if (body) { pickUp(h, body); return true; }
  return false;
}
