// Камера сверху под углом (как в изометрических шутерах): следует за героем с небольшим
// упреждением по прицелу, поворачивается шагами по 90°, в планировании поднимается выше.
import * as THREE from 'three';
import type { World } from '../world/collision';
import type { Character } from '../entities/character';

export class TopDownCamera {
  /** Направление взгляда камеры по горизонтали (π — на север, к салуну). */
  yaw = Math.PI;
  private targetYaw = Math.PI;
  planBlend = 0;
  readonly planPan = new THREE.Vector3();
  /** Точка, на которую смотрит камера. */
  readonly focus = new THREE.Vector3();
  /** Упреждение (смещение к точке прицела). */
  readonly lead = new THREE.Vector3();
  private readonly smoothFocus = new THREE.Vector3();
  private init = false;
  /** Отдаление (1 — обычное). */
  zoom = 1;

  constructor(readonly cam: THREE.PerspectiveCamera) {}

  flatForward(): THREE.Vector3 { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  right(): THREE.Vector3 { return new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw)); }

  /** Повернуть вид на 90° (dir = ±1). */
  rotate(dir: number) { this.targetYaw += (Math.PI / 2) * dir; }

  update(dt: number, target: Character, _world: World, aiming: boolean, planning: boolean) {
    this.planBlend = THREE.MathUtils.damp(this.planBlend, planning ? 1 : 0, 6, dt);
    if (!planning) this.planPan.multiplyScalar(Math.max(0, 1 - dt * 4));
    this.yaw = THREE.MathUtils.damp(this.yaw, this.targetYaw, 8, dt);

    const goal = new THREE.Vector3(target.pos.x, target.pos.y * 0.6, target.pos.z)
      .addScaledVector(this.lead, aiming ? 0.2 : 0.1)
      .add(this.planPan);
    if (!this.init) { this.smoothFocus.copy(goal); this.init = true; }
    const s = this.smoothFocus;
    s.set(THREE.MathUtils.damp(s.x, goal.x, 7, dt), THREE.MathUtils.damp(s.y, goal.y, 7, dt), THREE.MathUtils.damp(s.z, goal.z, 7, dt));
    this.focus.copy(s);

    const k = this.planBlend;
    const narrow = this.cam.aspect < 1.4 ? 1.3 : 1; // узкий экран — чуть дальше
    const h = THREE.MathUtils.lerp(15.5, 34, k) * this.zoom * narrow;
    const back = THREE.MathUtils.lerp(11, 20, k) * this.zoom * narrow;
    const f = this.flatForward();
    this.cam.position.copy(this.focus).addScaledVector(f, -back);
    this.cam.position.y += h;
    this.cam.lookAt(this.focus.x, this.focus.y + 0.6, this.focus.z);
    if (Math.abs(this.cam.fov - 40) > 0.01) { this.cam.fov = 40; this.cam.updateProjectionMatrix(); }
  }
}
