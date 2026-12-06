// Камера от третьего лица за плечом + отъезд вверх-назад для режима планирования.
import * as THREE from 'three';
import type { World } from '../world/collision';
import type { Character } from '../entities/character';

export class ThirdPersonCamera {
  yaw = Math.PI / 2;
  pitch = -0.12;
  shoulder = 1;
  private shoulderBlend = 1;
  private aimBlend = 0;
  planBlend = 0;
  readonly planPan = new THREE.Vector3();
  /** Точка, на которую смотрит камера планирования. */
  readonly focus = new THREE.Vector3();
  sensitivity = 0.0024;
  private dist = 3.4;

  constructor(readonly cam: THREE.PerspectiveCamera) {}

  forward(): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    return new THREE.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }
  flatForward(): THREE.Vector3 { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  right(): THREE.Vector3 { return new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw)); }

  look(dx: number, dy: number) {
    const s = this.sensitivity * (this.aimBlend > 0.5 ? 0.55 : 1);
    this.yaw -= dx * s;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * s, -1.2, 0.9);
  }

  update(dt: number, target: Character, world: World, aiming: boolean, planning: boolean) {
    this.aimBlend = THREE.MathUtils.damp(this.aimBlend, aiming ? 1 : 0, 14, dt);
    this.shoulderBlend = THREE.MathUtils.damp(this.shoulderBlend, this.shoulder, 10, dt);
    this.planBlend = THREE.MathUtils.damp(this.planBlend, planning ? 1 : 0, 6, dt);
    if (!planning) this.planPan.multiplyScalar(Math.max(0, 1 - dt * 4));

    const pivotY = target.life === 'ok' ? (target.crouched ? 1.15 : 1.55) : 0.6;
    const pivot = new THREE.Vector3(target.pos.x, target.pos.y + pivotY, target.pos.z);
    const f = this.forward();
    const r = this.right();
    const dist = THREE.MathUtils.lerp(this.dist, 2.0, this.aimBlend);
    const side = THREE.MathUtils.lerp(0.7, 0.85, this.aimBlend) * this.shoulderBlend;
    const shoulderPt = pivot.clone().addScaledVector(r, side).add(new THREE.Vector3(0, 0.15, 0));
    const desired = shoulderPt.clone().addScaledVector(f, -dist);
    // Не пускаем камеру сквозь стены.
    const d = desired.clone().sub(shoulderPt);
    const t = world.raycast(shoulderPt, d, 1, (b) => b.blocksSight && b.tag !== 'roof');
    const tpPos = t < 1 ? shoulderPt.clone().addScaledVector(d, Math.max(0.05, t - 0.08)) : desired;
    const tpLook = shoulderPt.clone().addScaledVector(f, 10);

    // Камера планирования: выше и дальше, смотрит на героя (+ панорамирование).
    const ff = this.flatForward();
    const focus = pivot.clone().add(this.planPan);
    this.focus.copy(focus);
    const plPos = focus.clone().addScaledVector(ff, -16).add(new THREE.Vector3(0, 22, 0));
    const plLook = focus.clone().addScaledVector(ff, 6);

    const k = this.planBlend;
    this.cam.position.lerpVectors(tpPos, plPos, k);
    const lookAt = new THREE.Vector3().lerpVectors(tpLook, plLook, k);
    this.cam.lookAt(lookAt);
    const fov = THREE.MathUtils.lerp(THREE.MathUtils.lerp(65, 42, this.aimBlend), 55, k);
    if (Math.abs(this.cam.fov - fov) > 0.01) {
      this.cam.fov = fov;
      this.cam.updateProjectionMatrix();
    }
  }
}
