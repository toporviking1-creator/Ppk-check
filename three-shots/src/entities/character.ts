// Базовый персонаж: позиция, здоровье, присед, перенос тела и low-poly модель.
import * as THREE from 'three';
import type { World, V3 } from '../world/collision';

export type Team = 'hero' | 'enemy' | 'neutral';
export type { Life, Look } from '../render/models';
import { CharacterModel, type Life, type Look } from '../render/models';

let nextId = 1;

export class Character {
  readonly id = nextId++;
  readonly pos = new THREE.Vector3();
  yaw = 0;
  radius = 0.38;
  hp: number;
  life: Life = 'ok';
  crouched = false;
  aiming = false;
  /** Текущая скорость (для анимации и шума). */
  speed = 0;
  carrying: Character | null = null;
  carriedBy: Character | null = null;
  readonly model: CharacterModel;
  /** Подпись/значок над головой (DOM управляет HUD). */
  bubble: { text: string; until: number; kind: 'info' | 'fail' | 'ok' | 'warn' } | null = null;

  constructor(public name: string, public team: Team, public maxHp: number, look: Look, scene: THREE.Scene) {
    this.hp = maxHp;
    this.model = new CharacterModel(look);
    scene.add(this.model.root);
  }

  get alive() { return this.life !== 'dead'; }
  get active() { return this.life === 'ok' && !this.carriedBy; }

  eyeHeight() { return this.life === 'ok' ? (this.crouched ? 1.05 : 1.62) : 0.3; }
  eye(): V3 { return { x: this.pos.x, y: this.pos.y + this.eyeHeight(), z: this.pos.z }; }
  chest(): V3 { return { x: this.pos.x, y: this.pos.y + (this.life === 'ok' ? (this.crouched ? 0.8 : 1.2) : 0.25), z: this.pos.z }; }
  forward(): THREE.Vector3 { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }

  /** Сдвиг с учётом стен. */
  move(dx: number, dz: number, world: World) {
    this.pos.x += dx;
    this.pos.z += dz;
    world.resolveCircle(this.pos, this.radius);
  }

  /** Плавный поворот к направлению. */
  turnTo(targetYaw: number, dt: number, rate = 10) {
    let d = targetYaw - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, rate * dt);
  }
  faceYawTo(p: { x: number; z: number }) { return Math.atan2(p.x - this.pos.x, p.z - this.pos.z); }

  say(text: string, kind: 'info' | 'fail' | 'ok' | 'warn' = 'info', dur = 2.2) {
    this.bubble = { text, kind, until: performance.now() / 1000 + dur };
  }

  syncModel(dt: number) {
    const r = this.model.root;
    if (this.carriedBy) {
      const c = this.carriedBy;
      r.position.set(c.pos.x, c.pos.y + 1.15, c.pos.z);
      r.rotation.set(0, c.yaw + Math.PI / 2, 0);
      this.model.body.rotation.x = 0;
      this.model.body.position.y = 0;
      this.model.animate(dt, 0, false, false, 'dead');
      this.pos.set(c.pos.x, c.pos.y, c.pos.z);
      return;
    }
    r.position.copy(this.pos);
    r.rotation.y = this.yaw;
    this.model.animate(dt, this.speed, this.crouched, this.aiming, this.life);
  }
}

export function dist2(a: { x: number; z: number }, b: { x: number; z: number }) {
  const dx = a.x - b.x, dz = a.z - b.z;
  return dx * dx + dz * dz;
}
export function dist(a: { x: number; z: number }, b: { x: number; z: number }) {
  return Math.sqrt(dist2(a, b));
}
