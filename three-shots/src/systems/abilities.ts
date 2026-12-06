// Способности героев:
//  Стрелок — «Веер»: замедление, отметить до 4 целей, выстрелить по всем.
//  Подрывник — динамит: фитиль 2–8 с, бросок по дуге с предпросмотром.
//  Следопыт — следы и маршруты патрулей (подсветка), силок.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Hero } from '../entities/hero';
import type { Enemy } from '../entities/enemy';
import type { BotBrain } from './bots';
import type { Order } from './orders';
import { dist } from '../entities/character';
import { traceShot } from './combat';
import { sfx } from '../core/audio';

export const FAN_MAX = 4;
export const FAN_REAL_TIME = 4;
export const FAN_COOLDOWN = 25;
export const FAN_SCALE = 0.15;
const GRAV = 9.8;

interface Dynamite { mesh: THREE.Mesh; pos: THREE.Vector3; vel: THREE.Vector3; fuse: number; owner: Hero; resting: boolean }
interface Snare { mesh: THREE.Group; pos: THREE.Vector3; owner: Hero; sprung: boolean }

export class AbilitySystem {
  /** Режим «Веер» активен. */
  fanActive = false;
  fanLeft = 0;
  fanMarks: Enemy[] = [];
  /** Режим броска динамита (прицел с дугой). */
  throwMode = false;
  fuse = 4;
  /** Подсветка следов (Следопыт). */
  tracking = false;
  private dynamites: Dynamite[] = [];
  private snares: Snare[] = [];
  private arc: THREE.Line;
  private arcEnd: THREE.Mesh;
  private trackGroup = new THREE.Group();
  private trails = new Map<Enemy, { x: number; z: number }[]>();
  private trailTimer = 0;
  private dynGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.32, 8);
  private dynMat = new THREE.MeshLambertMaterial({ color: 0xc8322a, emissive: 0x401010 });

  constructor(private game: Game) {
    this.arc = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0xffe08a, dashSize: 0.4, gapSize: 0.25, depthTest: false }));
    this.arc.renderOrder = 6;
    this.arc.visible = false;
    this.arc.frustumCulled = false;
    this.arcEnd = new THREE.Mesh(new THREE.RingGeometry(3.6, 4.5, 32), new THREE.MeshBasicMaterial({ color: 0xff7a3a, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthTest: false }));
    this.arcEnd.rotation.x = -Math.PI / 2;
    this.arcEnd.visible = false;
    this.arcEnd.renderOrder = 6;
    game.scene.add(this.arc, this.arcEnd, this.trackGroup);
    this.trackGroup.visible = false;
  }

  /** Множитель времени от способностей. */
  timeScale() { return this.fanActive ? FAN_SCALE : 1; }

  /** Состояние способности для портрета. */
  line(h: Hero): string {
    const cd = h.cooldowns.fan ?? 0;
    switch (h.def.role) {
      case 'gunslinger': return `Веер: ${cd > 0 ? Math.ceil(cd) + ' с' : 'готов'} · патроны ${h.ammo}`;
      case 'demolition': return `Динамит: ${h.charges.dynamite ?? 0} · патроны ${h.ammo}`;
      case 'scout': return `Силки: ${h.charges.snare ?? 0} · стрелы ${h.ammo}`;
    }
  }

  // ---------- Ввод игрока ----------

  /** Вызывается из цикла до обработки выстрела. Возвращает true, если ввод выстрела поглощён. */
  playerInput(): boolean {
    const g = this.game, inp = g.input, p = g.player;
    if (!p.active) { this.cancelModes(); return false; }
    const role = p.def.role;
    if (inp.wasPressed('ability')) {
      if (role === 'gunslinger') this.toggleFan(p);
      if (role === 'demolition') this.toggleThrow(p);
      if (role === 'scout') this.toggleTracking();
    }
    if (inp.wasPressed('ability2') && role === 'scout') {
      const pt = g.aimPoint(30);
      const target = dist(pt, p.pos) < 4.5 ? pt : p.pos.clone().add(p.forward().multiplyScalar(1.2));
      this.placeSnare(p, target);
    }
    if (this.fanActive) {
      const shot = g.aim.consumeShot();
      if (shot) {
        const e = g.orders.enemyNear(shot.target, 1.6);
        if (e) this.markEnemy(p, e); else sfx.fail();
      }
      return true;
    }
    if (this.throwMode) {
      if (inp.wheel) {
        this.fuse = Math.max(2, Math.min(8, this.fuse - inp.wheel));
        sfx.click();
      }
      if (g.aim.consumeShot()) {
        const v = this.throwVelocity(p);
        this.throwDynamite(p, v, this.fuse);
        this.throwMode = false;
      }
      return true;
    }
    return false;
  }

  cancelModes() {
    if (this.fanActive) { this.fanActive = false; this.fanMarks = []; }
    this.throwMode = false;
  }

  private toggleFan(p: Hero) {
    const g = this.game;
    if (this.fanActive) { this.fireFan(p); return; }
    if ((p.cooldowns.fan ?? 0) > 0) { sfx.fail(); g.hud.toast(`Веер: перезарядка ${Math.ceil(p.cooldowns.fan)} с`, 'warn', 1.5); return; }
    if (p.ammo <= 0) { sfx.fail(); g.hud.toast('Нет патронов', 'warn'); return; }
    this.fanActive = true;
    this.fanLeft = FAN_REAL_TIME;
    this.fanMarks = [];
    sfx.click();
    g.hud.toast(g.input.touchActive ? 'Веер: тап по врагу или «Отметить» (до 4), «Огонь!» — залп' : 'Веер: ЛКМ — отметить цель (до 4), R — огонь', '', 2.5);
  }

  /** Отметить цель Веера по точке экрана (NDC): центр — перекрестие, иначе — тап пальцем. */
  markFanAt(p: Hero, ndc: THREE.Vector2) {
    if (!this.fanActive) return;
    const g = this.game;
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, g.camera);
    const o = rc.ray.origin, d = rc.ray.direction;
    const res = traceShot(g, o, d, 200, p);
    let e: Enemy | null = res.hit && res.hit.team === 'enemy' && res.hit.life === 'ok' ? (res.hit as Enemy) : null;
    if (!e) e = g.orders.enemyNear(res.point, 1.5);
    if (!e) { sfx.fail(); return; }
    this.markEnemy(p, e);
  }

  markEnemy(p: Hero, e: Enemy) {
    if (this.fanMarks.includes(e)) { sfx.fail(); return; }
    this.fanMarks.push(e);
    sfx.click();
    if (this.fanMarks.length >= Math.min(FAN_MAX, p.ammo)) this.fireFan(p);
  }

  /** Залп по отмеченным целям. */
  fireFan(h: Hero, marks = this.fanMarks) {
    const g = this.game;
    this.fanActive = false;
    const list = [...marks];
    this.fanMarks = [];
    if (!list.length) return;
    h.cooldowns.fan = FAN_COOLDOWN;
    const from = new THREE.Vector3(h.pos.x, h.pos.y + (h.crouched ? 1.0 : 1.45), h.pos.z);
    let hits = 0;
    for (const e of list) {
      if (h.ammo <= 0) break;
      h.ammo--;
      const c = e.chest();
      const dir = new THREE.Vector3(c.x - from.x, c.y - from.y, c.z - from.z).normalize();
      const res = traceShot(g, from, dir, 80, h);
      g.effects.tracer(from, res.point);
      if (res.hit) { g.damage(res.hit, 100, h); hits++; }
    }
    h.yaw = h.faceYawTo(list[0].pos);
    g.effects.flash(from, 0xffd27a, 0.35);
    sfx.shot(); setTimeout(() => sfx.shot(), 70); setTimeout(() => sfx.shot(), 140);
    g.noise.emit({ pos: h.pos.clone(), radius: 50, kind: 'shot', reaction: 'alarm', muffled: true, source: h });
    g.hud.toast(`Веер: ${hits} из ${list.length}`, hits === list.length ? 'ok' : 'warn', 2);
    g.heroEvent('shot', h);
  }

  // ---------- Динамит ----------

  private toggleThrow(p: Hero) {
    const g = this.game;
    if (this.throwMode) { this.throwMode = false; return; }
    if ((p.charges.dynamite ?? 0) <= 0) { sfx.fail(); g.hud.toast('Динамит кончился', 'warn'); return; }
    this.throwMode = true;
    sfx.click();
  }

  /** Бросок в точку прицела на земле (не дальше 18 м). */
  private throwVelocity(p: Hero): THREE.Vector3 {
    const t = this.game.aimPoint(18 * (p.crouched ? 0.85 : 1));
    if (Math.hypot(t.x - p.pos.x, t.z - p.pos.z) < 2.5) { const f = p.forward(); t.set(p.pos.x + f.x * 2.5, 0, p.pos.z + f.z * 2.5); }
    return ballistic(this.handPos(p), t);
  }

  private handPos(h: Hero) { return new THREE.Vector3(h.pos.x, h.pos.y + (h.crouched ? 1.1 : 1.6), h.pos.z); }

  throwDynamite(h: Hero, vel: THREE.Vector3, fuse: number) {
    const g = this.game;
    if ((h.charges.dynamite ?? 0) <= 0) return false;
    h.charges.dynamite--;
    const mesh = new THREE.Mesh(this.dynGeo, this.dynMat);
    const pos = this.handPos(h);
    mesh.position.copy(pos);
    g.scene.add(mesh);
    this.dynamites.push({ mesh, pos, vel: vel.clone(), fuse, owner: h, resting: false });
    h.yaw = Math.atan2(vel.x, vel.z);
    g.hud.toast(`Динамит брошен, фитиль ${fuse} с`, '', 2);
    g.noise.emit({ pos: h.pos.clone(), radius: 3, kind: 'melee', reaction: 'suspicious', muffled: true, source: h });
    return true;
  }

  /** Симуляция полёта (для предпросмотра и физики). Возвращает точки дуги. */
  simulate(pos: THREE.Vector3, vel: THREE.Vector3, steps = 90, dt = 0.04): THREE.Vector3[] {
    const pts = [pos.clone()];
    const p = pos.clone(), v = vel.clone();
    for (let i = 0; i < steps; i++) {
      const next = this.step(p, v, dt);
      pts.push(p.clone());
      if (next) break;
    }
    return pts;
  }

  /** Шаг физики; true — касание земли/препятствия. Меняет p и v. */
  private step(p: THREE.Vector3, v: THREE.Vector3, dt: number): boolean {
    v.y -= GRAV * dt;
    const d = v.clone().multiplyScalar(dt);
    const len = d.length();
    if (len > 1e-6) {
      const t = this.game.world.raycast(p, d, 1, (b) => b.blocksMove || b.blocksSight);
      if (t < 1) {
        p.addScaledVector(d, Math.max(0, t - 0.05));
        // Отскок: гасим скорость.
        v.multiplyScalar(-0.25);
        v.y = Math.abs(v.y) * 0.5;
        return true;
      }
    }
    p.add(d);
    const ravine = p.x > 42 && p.x < 50 && Math.abs(p.z) > 2.6;
    if (p.y <= 0.08 && !ravine) {
      p.y = 0.08;
      v.y = Math.abs(v.y) * 0.25;
      v.x *= 0.5; v.z *= 0.5;
      return true;
    }
    return false;
  }

  private explode(dy: Dynamite) {
    const g = this.game, p = dy.pos;
    sfx.explosion();
    g.effects.explosion(p, 4.5);
    let kills = 0;
    for (const c of g.allCharacters()) {
      if (c.life === 'dead' || c.carriedBy) continue;
      const d = Math.hypot(c.pos.x - p.x, c.pos.z - p.z);
      if (Math.abs(c.pos.y - p.y) > 3) continue;
      const blocked = g.world.segmentBlocked({ x: p.x, y: p.y + 0.5, z: p.z }, c.chest());
      if (blocked && d > 1.5) continue;
      if (d < 4.5) {
        if (c.team === 'enemy' && c.life === 'ok') kills++;
        g.damage(c, c.team === 'hero' ? 70 : 250, dy.owner);
      } else if (d < 7.5) {
        if (c.team === 'enemy' && c.life === 'ok') { c.life = 'stunned'; g.stats.stuns++; }
        else if (c.team === 'hero') g.damage(c, 20, dy.owner);
      }
    }
    g.stats.kills += kills;
    g.noise.emit({ pos: p.clone(), radius: 80, kind: 'explosion', reaction: 'alarm', muffled: false, source: dy.owner });
  }

  // ---------- Следопыт ----------

  private toggleTracking() {
    this.tracking = !this.tracking;
    sfx.click();
    this.game.hud.toast(this.tracking ? 'Следы и маршруты патрулей: видны' : 'Следы скрыты', '', 1.5);
  }

  placeSnare(h: Hero, at: THREE.Vector3): boolean {
    const g = this.game;
    if ((h.charges.snare ?? 0) <= 0) { if (h.isPlayer) { sfx.fail(); g.hud.toast('Силки кончились', 'warn'); } return false; }
    if (!g.nav.isFreeAt(at)) { if (h.isPlayer) { sfx.fail(); g.hud.toast('Сюда силок не поставить', 'warn'); } return false; }
    h.charges.snare--;
    const grp = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.04, 6, 20), new THREE.MeshLambertMaterial({ color: 0xc9b07a }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.05;
    const peg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.4, 0.06), new THREE.MeshLambertMaterial({ color: 0x6a4a2a }));
    peg.position.set(0.5, 0.2, 0);
    grp.add(ring, peg);
    grp.position.set(at.x, 0, at.z);
    g.scene.add(grp);
    this.snares.push({ mesh: grp, pos: new THREE.Vector3(at.x, 0, at.z), owner: h, sprung: false });
    sfx.click();
    g.hud.toast('Силок поставлен', 'ok', 1.5);
    return true;
  }

  // ---------- Обновление ----------

  update(dt: number, realDt: number) {
    const g = this.game;
    for (const h of g.heroes) for (const k of Object.keys(h.cooldowns)) h.cooldowns[k] = Math.max(0, h.cooldowns[k] - dt);

    if (this.fanActive) {
      this.fanLeft -= realDt;
      if (this.fanLeft <= 0) this.fireFan(g.player);
    }
    if (g.player.def.role !== 'gunslinger') this.fanActive = false;
    if (g.player.def.role !== 'demolition') this.throwMode = false;

    // Предпросмотр дуги.
    const showArc = this.throwMode && g.player.active && !g.planning.active;
    this.arc.visible = showArc;
    this.arcEnd.visible = showArc;
    if (showArc) {
      const pts = this.simulate(this.handPos(g.player), this.throwVelocity(g.player));
      this.arc.geometry.dispose();
      this.arc.geometry = new THREE.BufferGeometry().setFromPoints(pts);
      this.arc.computeLineDistances();
      const end = pts[pts.length - 1];
      this.arcEnd.position.set(end.x, end.y + 0.1, end.z);
    }

    // Динамит в полёте.
    for (let i = this.dynamites.length - 1; i >= 0; i--) {
      const dy = this.dynamites[i];
      dy.fuse -= dt;
      if (!dy.resting) {
        const sub = 3;
        for (let k = 0; k < sub; k++) if (this.step(dy.pos, dy.vel, dt / sub) && dy.vel.length() < 1.2) { dy.resting = true; break; }
        dy.mesh.position.copy(dy.pos);
        dy.mesh.rotation.x += dt * 8;
      }
      if (Math.random() < 0.5) g.effects.flash({ x: dy.pos.x, y: dy.pos.y + 0.18, z: dy.pos.z }, 0xffe060, 0.05);
      if (dy.fuse <= 0) {
        this.explode(dy);
        g.scene.remove(dy.mesh);
        this.dynamites.splice(i, 1);
      }
    }

    // Силки.
    for (const s of this.snares) {
      if (s.sprung) continue;
      for (const e of g.enemies) {
        if (!e.active || e.elevated) continue;
        if (Math.hypot(e.pos.x - s.pos.x, e.pos.z - s.pos.z) < 0.75) {
          s.sprung = true;
          e.life = 'stunned';
          g.stats.stuns++;
          s.mesh.visible = false;
          sfx.melee();
          g.noise.emit({ pos: s.pos.clone(), radius: 4, kind: 'trap', reaction: 'suspicious', muffled: true, source: s.owner });
          g.hud.toast(`${e.name} попал в силок`, 'ok', 2);
          break;
        }
      }
    }

    // Следы: запоминаем позиции врагов раз в секунду.
    this.trailTimer -= dt;
    if (this.trailTimer <= 0) {
      this.trailTimer = 1;
      for (const e of g.enemies) {
        if (!e.active || e.elevated) continue;
        let t = this.trails.get(e);
        if (!t) { t = []; this.trails.set(e, t); }
        const last = t[t.length - 1];
        if (!last || Math.hypot(last.x - e.pos.x, last.z - e.pos.z) > 0.8) t.push({ x: e.pos.x, z: e.pos.z });
        if (t.length > 14) t.shift();
      }
    }
    const scoutAlive = g.heroes.some((h) => h.def.role === 'scout' && h.life === 'ok');
    const showTracks = this.tracking && scoutAlive && g.player.def.role === 'scout';
    this.trackGroup.visible = showTracks;
    if (showTracks) this.rebuildTracks();
  }

  private trackFrame = 0;
  private routeMat = new THREE.LineDashedMaterial({ color: 0x7dff9a, dashSize: 0.8, gapSize: 0.5, depthTest: false });
  private stepMat = new THREE.MeshBasicMaterial({ color: 0xfff1a8, depthTest: false });
  private stepGeo = new THREE.CircleGeometry(0.16, 6);

  private rebuildTracks() {
    if (this.trackFrame++ % 15) return;
    const grp = this.trackGroup;
    for (const c of [...grp.children]) {
      grp.remove(c);
      if (c instanceof THREE.Line) c.geometry.dispose();
    }
    for (const e of this.game.enemies) {
      if (!e.active) continue;
      const r = e.spawn.route;
      if (r) {
        const pts = [...r, r[0]].map((p) => new THREE.Vector3(p.x, 0.12, p.z));
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), this.routeMat);
        line.computeLineDistances();
        line.renderOrder = 4;
        grp.add(line);
      }
      const trail = this.trails.get(e) ?? [];
      trail.forEach((p, i) => {
        const m = new THREE.Mesh(this.stepGeo, this.stepMat);
        m.rotation.x = -Math.PI / 2;
        m.position.set(p.x + (i % 2 ? 0.15 : -0.15), 0.1, p.z);
        m.renderOrder = 4;
        grp.add(m);
      });
    }
  }

  // ---------- Способность по приказу (боты) ----------

  botAbility(b: BotBrain, o: Order, dt: number) {
    const g = this.game, h = b.hero;
    const run = b.running!;
    const elapsed = (run as unknown as { t?: number }).t = ((run as unknown as { t?: number }).t ?? 0) + dt;
    if (elapsed > 15) { h.say('Не выходит…', 'fail'); g.bots.finish(b, false); return; }
    switch (h.def.role) {
      case 'gunslinger': {
        // Веер по видимым врагам рядом с точкой.
        const targets = g.enemies.filter((e) => e.active && dist(e.pos, o.point) < 8 && g.bots.canShoot(h, e) && dist(e.pos, h.pos) < 45);
        if (o.target && o.target.active && !targets.includes(o.target) && g.bots.canShoot(h, o.target)) targets.unshift(o.target);
        if (targets.length) {
          if ((h.cooldowns.fan ?? 0) > 0) { h.say('Веер не готов', 'warn'); g.bots.finish(b, false, true); return; }
          this.fireFan(h, targets.slice(0, FAN_MAX));
          g.bots.finish(b, true);
        } else g.bots.goTo(b, o.point, dt);
        break;
      }
      case 'demolition': {
        const d = dist(h.pos, o.point);
        if ((h.charges.dynamite ?? 0) <= 0) { h.say('Динамит кончился', 'warn'); g.bots.finish(b, false, true); return; }
        const from = this.handPos(h);
        const clear = !g.world.segmentBlocked(from, { x: o.point.x, y: 2.5, z: o.point.z });
        if (d < 22 && clear) {
          h.speed = 0;
          this.throwDynamite(h, ballistic(from, o.point), 3);
          g.bots.finish(b, true);
        } else g.bots.goTo(b, o.point, dt);
        break;
      }
      case 'scout': {
        if (o.target && o.target.active) {
          // Бесшумная стрела.
          if (g.bots.canShoot(h, o.target) && dist(h.pos, o.target.pos) < 40) { g.bots.shootAt(b, o.target); if (!o.target.active) g.bots.finish(b, true); }
          else g.bots.goTo(b, o.target.pos, dt, true);
        } else if (dist(h.pos, o.point) < 1.2) {
          this.placeSnare(h, o.point);
          g.bots.finish(b, true);
        } else g.bots.goTo(b, o.point, dt, true);
        break;
      }
    }
  }

  /** Подписи над отмеченными целями «Веера». */
  drawLabels() {
    const g = this.game;
    this.fanMarks.forEach((e, i) => g.hud.label(g, e, 2.7, `✕ ${i + 1}`, 'state-a'));
    const tch = g.input.touchActive;
    if (this.throwMode) g.hud.prompt.textContent = tch ? `ДИНАМИТ · ФИТИЛЬ ${this.fuse} С · «БРОСОК»` : `Динамит: фитиль ${this.fuse} с (колесо) · ЛКМ — бросить · R — отмена`;
    if (this.fanActive) g.hud.prompt.textContent = tch ? `ВЕЕР · ${this.fanMarks.length}/${FAN_MAX} · ${this.fanLeft.toFixed(1)} С` : `ВЕЕР: отмечено ${this.fanMarks.length}/${FAN_MAX} · ЛКМ — отметить · R — огонь · ${this.fanLeft.toFixed(1)} с`;
  }
}

/** Начальная скорость броска в точку под углом ~40°. */
export function ballistic(from: THREE.Vector3, to: { x: number; z: number }): THREE.Vector3 {
  const dx = to.x - from.x, dz = to.z - from.z;
  const d = Math.max(0.5, Math.hypot(dx, dz));
  const theta = 0.7;
  const dy = 0.08 - from.y;
  const denom = 2 * Math.cos(theta) ** 2 * (d * Math.tan(theta) - dy);
  const v = Math.sqrt((GRAV * d * d) / Math.max(0.1, denom));
  return new THREE.Vector3((dx / d) * v * Math.cos(theta), v * Math.sin(theta), (dz / d) * v * Math.cos(theta));
}
