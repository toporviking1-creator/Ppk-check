// Управление бандитами: создание, обновление, конусы зрения, значки над головой.
import * as THREE from 'three';
import type { Game } from '../game';
import { Enemy, STATE_LEVEL, DIFFICULTY } from '../entities/enemy';

const SEG = 22;
const CONE_COLORS = { patrol: 0xfff0a0, suspicious: 0xffc23a, search: 0xff8a2a, combat: 0xff3a2a };

export class EnemySystem {
  readonly list: Enemy[] = [];
  private cones = new Map<Enemy, THREE.Mesh>();
  private conesVisible = false;
  private coneFrame = 0;

  constructor(private game: Game) {
    game.town.enemies.forEach((s, i) => {
      const e = new Enemy(s, i, game.scene);
      this.list.push(e);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 2) * 3), 3));
      const idx: number[] = [];
      for (let k = 0; k < SEG; k++) idx.push(0, k + 1, k + 2);
      geo.setIndex(idx);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: CONE_COLORS.patrol, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }));
      m.frustumCulled = false;
      m.visible = false;
      m.renderOrder = 2;
      game.scene.add(m);
      this.cones.set(e, m);
    });
  }

  update(dt: number) {
    const g = this.game;
    for (const e of this.list) e.update(g, dt);
    // Звуки этого кадра.
    for (const ev of g.noise.events) for (const e of this.list) if (e.active && !e.trapped) e.hear(g, ev);
  }

  alarmLevel(): 0 | 1 | 2 | 3 {
    let lv: 0 | 1 | 2 | 3 = 0;
    for (const e of this.list) if (e.active) lv = Math.max(lv, STATE_LEVEL[e.state]) as 0 | 1 | 2 | 3;
    return lv;
  }

  /** Обнаружен ли отряд: кто-то из врагов в бою и недавно видел героя. */
  playerDetected(): boolean {
    return this.list.some((e) => e.active && e.state === 'combat' && this.game.time - e.lastSeen < 3);
  }

  /** Конусы зрения с обрезкой стенами (видны в планировании или по X). */
  drawCones(show: boolean) {
    if (show !== this.conesVisible) {
      this.conesVisible = show;
      for (const m of this.cones.values()) m.visible = false;
    }
    if (!show) return;
    this.coneFrame++;
    const w = this.game.world;
    for (const e of this.list) {
      const m = this.cones.get(e)!;
      m.visible = e.active;
      if (!e.active) continue;
      (m.material as THREE.MeshBasicMaterial).color.setHex(CONE_COLORS[e.state]);
      if ((this.coneFrame + e.id) % 2 && m.userData.done) continue;
      m.userData.done = true;
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
      const range = e.viewRange * (e.state !== 'patrol' ? 1.2 : 1);
      const ox = e.pos.x, oz = e.pos.z;
      const eyeY = e.elevated ? e.pos.y + 1.6 : 1.3;
      pos.setXYZ(0, ox, 0.07, oz);
      for (let k = 0; k <= SEG; k++) {
        const a = e.yaw - DIFFICULTY.fovHalf + (2 * DIFFICULTY.fovHalf * k) / SEG;
        const dx = Math.sin(a), dz = Math.cos(a);
        let r = range;
        if (!e.elevated) {
          const t = w.raycast({ x: ox, y: eyeY, z: oz }, { x: dx, y: 0, z: dz }, range, (b) => b.blocksSight && b.maxY > 1.4 && b.tag !== 'roof');
          if (t < r) r = t;
        }
        pos.setXYZ(k + 1, ox + dx * r, 0.07, oz + dz * r);
      }
      pos.needsUpdate = true;
    }
  }

  drawLabels(showAll: boolean) {
    const g = this.game;
    for (const e of this.list) {
      if (e.life === 'dead') continue;
      const h = e.elevated ? 2.3 : 2.2;
      if (e.life === 'stunned') { if (showAll) g.hud.label(g, e, 0.8, 'оглушён', ''); continue; }
      if (e.bubble && e.bubble.until > performance.now() / 1000 && e.bubble.text.length > 1) {
        g.hud.label(g, e, h + 0.45, escapeHtml(e.bubble.text), e.bubble.kind === 'fail' ? 'state-a' : 'warn');
      }
      if (e.trapped) { g.hud.label(g, e, h, 'в силке', 'warn'); continue; }
      if (e.state === 'combat') g.hud.label(g, e, h, '!', 'state-a');
      else if (e.state === 'search') g.hud.label(g, e, h, '?!', 'state-s');
      else if (e.state === 'suspicious' || e.awareness > 0.05)
        g.hud.label(g, e, h, `?<span class="meter"><i style="width:${Math.round(e.awareness * 100)}%"></i></span>`, 'state-s');
    }
  }
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}
