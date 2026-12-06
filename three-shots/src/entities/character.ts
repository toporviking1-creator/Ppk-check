// Базовый персонаж: позиция, здоровье, присед, перенос тела и low-poly модель.
import * as THREE from 'three';
import type { World, V3 } from '../world/collision';

export type Team = 'hero' | 'enemy' | 'neutral';
export type Life = 'ok' | 'downed' | 'dead' | 'stunned';

export interface Look {
  shirt: number;
  pants: number;
  skin: number;
  hat?: number;
  /** Повязка с пером вместо шляпы (скаут). */
  feather?: boolean;
  bandana?: number;
  vest?: number;
}

const matCache = new Map<number, THREE.MeshLambertMaterial>();
const mat = (c: number) => {
  let m = matCache.get(c);
  if (!m) { m = new THREE.MeshLambertMaterial({ color: c }); matCache.set(c, m); }
  return m;
};

const G = {
  leg: new THREE.BoxGeometry(0.17, 0.82, 0.2).translate(0, -0.41, 0),
  torso: new THREE.BoxGeometry(0.5, 0.62, 0.28),
  arm: new THREE.BoxGeometry(0.13, 0.62, 0.15).translate(0, -0.3, 0),
  head: new THREE.SphereGeometry(0.15, 10, 8),
  brim: new THREE.CylinderGeometry(0.34, 0.34, 0.03, 14),
  crown: new THREE.CylinderGeometry(0.15, 0.18, 0.2, 10),
  band: new THREE.CylinderGeometry(0.16, 0.16, 0.06, 10),
  feather: new THREE.BoxGeometry(0.03, 0.32, 0.07),
  gun: new THREE.BoxGeometry(0.06, 0.1, 0.32),
  vest: new THREE.BoxGeometry(0.52, 0.5, 0.3),
  bandana: new THREE.BoxGeometry(0.31, 0.12, 0.31),
};

export class CharacterModel {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  private legL: THREE.Mesh;
  private legR: THREE.Mesh;
  private armL: THREE.Mesh;
  private armR: THREE.Mesh;
  readonly gun: THREE.Mesh;
  private phase = 0;

  constructor(look: Look) {
    const shadow = (m: THREE.Mesh) => { m.castShadow = true; return m; };
    this.root.add(this.body);
    this.legL = shadow(new THREE.Mesh(G.leg, mat(look.pants)));
    this.legR = shadow(new THREE.Mesh(G.leg, mat(look.pants)));
    this.legL.position.set(-0.11, 0.85, 0);
    this.legR.position.set(0.11, 0.85, 0);
    const torso = shadow(new THREE.Mesh(G.torso, mat(look.shirt)));
    torso.position.y = 1.16;
    this.armL = shadow(new THREE.Mesh(G.arm, mat(look.shirt)));
    this.armR = shadow(new THREE.Mesh(G.arm, mat(look.shirt)));
    this.armL.position.set(-0.32, 1.44, 0);
    this.armR.position.set(0.32, 1.44, 0);
    const head = shadow(new THREE.Mesh(G.head, mat(look.skin)));
    head.position.y = 1.62;
    this.body.add(this.legL, this.legR, torso, this.armL, this.armR, head);
    if (look.vest !== undefined) {
      const v = new THREE.Mesh(G.vest, mat(look.vest));
      v.position.y = 1.2;
      this.body.add(v);
    }
    if (look.bandana !== undefined) {
      const b = new THREE.Mesh(G.bandana, mat(look.bandana));
      b.position.set(0, 1.55, 0.01);
      this.body.add(b);
    }
    if (look.feather) {
      const band = new THREE.Mesh(G.band, mat(0xb8322a));
      band.position.y = 1.68;
      const f = new THREE.Mesh(G.feather, mat(0xf2ecdc));
      f.position.set(0, 1.86, -0.14);
      f.rotation.x = -0.3;
      this.body.add(band, f);
    } else if (look.hat !== undefined) {
      const brim = shadow(new THREE.Mesh(G.brim, mat(look.hat)));
      brim.position.y = 1.74;
      const crown = shadow(new THREE.Mesh(G.crown, mat(look.hat)));
      crown.position.y = 1.85;
      this.body.add(brim, crown);
    }
    this.gun = new THREE.Mesh(G.gun, mat(0x222222));
    this.gun.position.set(0, -0.6, 0.12);
    this.armR.add(this.gun);
  }

  animate(dt: number, speed: number, crouched: boolean, aiming: boolean, life: Life) {
    const b = this.body;
    if (life !== 'ok') {
      // Лежит на боку.
      b.rotation.x = THREE.MathUtils.damp(b.rotation.x, -Math.PI / 2, 10, dt);
      b.position.y = THREE.MathUtils.damp(b.position.y, 0.2, 10, dt);
      this.legL.rotation.x = this.legR.rotation.x = 0;
      return;
    }
    b.rotation.x = THREE.MathUtils.damp(b.rotation.x, crouched ? 0.25 : 0, 12, dt);
    b.position.y = THREE.MathUtils.damp(b.position.y, crouched ? -0.42 : 0, 12, dt);
    this.phase += dt * (speed > 0.1 ? 3 + speed * 1.6 : 0);
    const swing = Math.min(1, speed / 3) * 0.7;
    const s = Math.sin(this.phase);
    const crouchBend = crouched ? -0.9 : 0;
    this.legL.rotation.x = crouchBend + s * swing;
    this.legR.rotation.x = crouchBend - s * swing;
    this.armL.rotation.x = -s * swing * 0.8;
    this.armR.rotation.x = aiming ? -Math.PI / 2 : s * swing * 0.8;
  }
}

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
      this.model.body.rotation.x = -Math.PI / 2;
      this.model.body.position.y = 0;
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
