// Прицел при виде сверху. ПК: курсор мыши на земле. Телефон: стик выстрела (отпустил — выстрел,
// тап — автоприцел) или ведение пальцем по правой части экрана. Красный пунктирный луч.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Hero } from '../entities/hero';
import type { Enemy } from '../entities/enemy';
import { traceShot } from './combat';
import { dist } from '../entities/character';

const ASSIST_COS = Math.cos((12 * Math.PI) / 180);

export class AimSystem {
  /** Направление прицела (единичный, горизонтальный). */
  readonly dir = new THREE.Vector3(0, 0, -1);
  /** Сила отклонения стика 0..1 (дальность броска). */
  mag = 0;
  /** Прицел активен: герой смотрит в точку, виден луч. */
  active = false;
  /** Точка на земле, куда указывает прицел (приказы, зоны, бросок). */
  readonly ground = new THREE.Vector3();
  /** Цель, на которую «прилип» автоприцел. */
  snapped: Enemy | null = null;
  private lastAimAt = -1e9;
  private readonly laser: THREE.Mesh;
  private readonly dot: THREE.Mesh;
  private readonly rc = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  constructor(private game: Game) {
    const c = document.createElement('canvas');
    c.width = 4; c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 4, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapT = THREE.RepeatWrapping;
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0xff2a14, transparent: true, opacity: 0.92, depthWrite: false, fog: false });
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, 0.5);
    this.laser = new THREE.Mesh(geo, mat);
    this.laser.renderOrder = 4;
    this.laser.visible = false;
    game.scene.add(this.laser);
    this.dot = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.26, 24), new THREE.MeshBasicMaterial({ color: 0xff3a22, transparent: true, depthWrite: false, fog: false }));
    this.dot.rotation.x = -Math.PI / 2;
    this.dot.visible = false;
    game.scene.add(this.dot);
  }

  /** Направление от экранного вектора стика (x вправо, y вниз) в мир. */
  private screenToWorld(x: number, y: number): THREE.Vector3 {
    const f = this.game.tpc.flatForward(), r = this.game.tpc.right();
    return new THREE.Vector3().addScaledVector(r, x).addScaledVector(f, -y).normalize();
  }

  /** Ближайший видимый враг в конусе вокруг направления (или во всех направлениях при cos=-1). */
  pickEnemy(h: Hero, dir: THREE.Vector3 | null, cosLimit = ASSIST_COS, range = h.def.weapon.range): Enemy | null {
    let best: Enemy | null = null, bestScore = Infinity;
    for (const e of this.game.enemies) {
      if (!e.active) continue;
      const d = dist(e.pos, h.pos);
      if (d > range || d < 0.3) continue;
      const vx = (e.pos.x - h.pos.x) / d, vz = (e.pos.z - h.pos.z) / d;
      const cos = dir ? vx * dir.x + vz * dir.z : 1;
      if (cos < cosLimit) continue;
      if (this.game.world.segmentBlocked(h.eye(), e.chest())) continue;
      const score = d * (2 - cos);
      if (score < bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  update() {
    const g = this.game, inp = g.input, p = g.player;
    this.snapped = null;
    if (inp.touchActive) {
      const a = inp.aim;
      if (a.active) {
        this.dir.copy(this.screenToWorld(a.x, a.y));
        this.mag = Math.hypot(a.x, a.y);
        this.lastAimAt = g.realTime;
      }
      this.active = a.active && p.active;
      if (this.active) {
        const e = this.pickEnemy(p, this.dir);
        if (e) { this.snapped = e; this.dir.set(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z).normalize(); }
        const d = 4 + this.mag * 22;
        this.ground.set(p.pos.x + this.dir.x * d, 0, p.pos.z + this.dir.z * d);
      } else if (g.realTime - this.lastAimAt > 4) {
        // Прицел давно не трогали — точка приказа перед героем.
        const f = p.forward();
        this.ground.set(p.pos.x + f.x * 8, 0, p.pos.z + f.z * 8);
        this.dir.copy(f);
      }
    } else {
      // Мышь: пересечение луча из камеры с землёй.
      this.rc.setFromCamera(new THREE.Vector2(inp.pointer.x, inp.pointer.y), g.camera);
      const hit = this.rc.ray.intersectPlane(this.plane, new THREE.Vector3());
      if (hit) {
        this.ground.copy(hit);
        const d = new THREE.Vector3(hit.x - p.pos.x, 0, hit.z - p.pos.z);
        if (d.lengthSq() > 0.04) this.dir.copy(d.normalize());
        this.mag = Math.min(1, Math.hypot(hit.x - p.pos.x, hit.z - p.pos.z) / 26);
      }
      this.active = (inp.isDown('aim') || inp.isDown('fire')) && p.active && !p.carrying;
      if (this.active) {
        const e = g.orders.enemyNear(this.ground, 1.3);
        if (e && !g.world.segmentBlocked(p.eye(), e.chest())) this.snapped = e;
      }
    }
    g.tpc.lead.set(this.ground.x - p.pos.x, 0, this.ground.z - p.pos.z).clampLength(0, 12);
  }

  get yaw() { return Math.atan2(this.dir.x, this.dir.z); }

  /** Точка выстрела на высоте груди для направления dir (или цели). */
  shotTarget(h: Hero, dir: THREE.Vector3, enemy: Enemy | null): THREE.Vector3 {
    if (enemy) { const c = enemy.chest(); return new THREE.Vector3(c.x, c.y, c.z); }
    const y = h.pos.y + (h.crouched ? 1.0 : 1.3);
    return new THREE.Vector3(h.pos.x + dir.x * 50, y, h.pos.z + dir.z * 50);
  }

  /**
   * Выстрел в этом кадре? Возвращает точку выстрела или null.
   * ПК — нажатие ЛКМ; телефон — отпускание стика (тап без ведения — автоприцел).
   */
  consumeShot(): { target: THREE.Vector3; aimed: boolean } | null {
    const g = this.game, inp = g.input, p = g.player;
    if (inp.touchActive) {
      const s = inp.aimShot;
      if (!s) return null;
      if (s.dragged) {
        const dir = this.screenToWorld(s.x, s.y);
        const e = this.pickEnemy(p, dir);
        if (e) dir.set(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z).normalize();
        this.dir.copy(dir);
        return { target: this.shotTarget(p, dir, e), aimed: true };
      }
      const e = this.pickEnemy(p, null, -1);
      const dir = e ? new THREE.Vector3(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z).normalize() : p.forward();
      this.dir.copy(dir);
      return { target: this.shotTarget(p, dir, e), aimed: !!e };
    }
    if (!inp.wasPressed('fire')) return null;
    return { target: this.shotTarget(p, this.dir, this.snapped), aimed: inp.isDown('aim') };
  }

  /** Отрисовка луча (вызывать после обновления персонажей). */
  draw(hide: boolean) {
    const g = this.game, p = g.player;
    const show = this.active && !hide && p.active && !g.abilities.throwMode;
    this.laser.visible = show;
    this.dot.visible = show;
    if (!show) return;
    const from = new THREE.Vector3(p.pos.x, p.pos.y + (p.crouched ? 1.0 : 1.3), p.pos.z);
    const target = this.shotTarget(p, this.dir, this.snapped);
    const d = target.clone().sub(from).normalize();
    const res = traceShot(g, from, d, p.def.weapon.range, p);
    const len = Math.max(0.5, from.distanceTo(res.point));
    this.laser.position.copy(from);
    this.laser.rotation.set(0, Math.atan2(d.x, d.z), 0);
    this.laser.scale.set(this.snapped ? 0.16 : 0.11, 1, len);
    const mat = this.laser.material as THREE.MeshBasicMaterial;
    mat.map!.repeat.set(1, len / 0.6);
    mat.map!.offset.y = -(g.realTime * 1.5) % 1;
    mat.color.setHex(this.snapped ? 0xff2010 : 0xff5a3a);
    this.dot.position.set(res.point.x, Math.max(0.06, res.point.y - 0.0), res.point.z);
    this.dot.visible = !!res.hit || res.point.y < 0.2;
  }
}
