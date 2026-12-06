// Бандит: патруль/пост → подозрение → поиск → тревога (бой).
import * as THREE from 'three';
import { Character, dist } from './character';
import { Navigator } from './navigator';
import type { Hero } from './hero';
import type { Game } from '../game';
import type { EnemySpawn } from '../world/town';
import type { P2 } from '../world/nav';
import type { NoiseEvent } from '../systems/noise';
import { effectiveRadius } from '../systems/noise';
import { sfx } from '../core/audio';

export type EState = 'patrol' | 'suspicious' | 'search' | 'combat';
export const STATE_LEVEL: Record<EState, 0 | 1 | 2 | 3> = { patrol: 0, suspicious: 1, search: 2, combat: 3 };

const LOOKS: import('./character').Look[] = [
  { shirt: 0x4a4636, pants: 0x262420, skin: 0xcf9a72, hat: 0x2c2620, bandana: 0x1c1c1e, vest: 0x3a2e24, weapon: 'rifle' },
  { shirt: 0x6a5a44, pants: 0x2c2c28, skin: 0xbf8a62, hat: 0x4a3c2c, bandana: 0x6a1e18, weapon: 'revolver' },
  { shirt: 0x3c3a3e, pants: 0x1e1e20, skin: 0xd9a47c, hat: 0x141210, bandana: 0x2a2a2a, vest: 0x5a2420, weapon: 'rifle' },
  { shirt: 0x5c4a3a, pants: 0x34302a, skin: 0xc48e66, hat: 0x6a5640, bandana: 0x24303a, weapon: 'revolver' },
]

/** Параметры «средней» сложности. */
export const DIFFICULTY = {
  viewRange: 26,
  fovHalf: THREE.MathUtils.degToRad(52),
  damage: 28,
  fireInterval: 1.35,
  speedWalk: 1.7,
  speedSearch: 2.7,
  speedRun: 4.6,
};

export class Enemy extends Character {
  state: EState = 'patrol';
  awareness = 0;
  awareOf: Hero | null = null;
  interest: P2 | null = null;
  stateTime = 0;
  routeIdx = 0;
  readonly navi = new Navigator();
  readonly home: P2;
  readonly homeYaw: number;
  readonly elevated: boolean;
  readonly viewRange: number;
  target: Hero | null = null;
  lastKnown: P2 | null = null;
  lastSeen = -100;
  fireCd = 1;
  searchPts: P2[] = [];
  searchIdx = 0;
  lookTimer = 0;
  seenBodies = new Set<number>();
  flankSide: number;
  /** Пойман силком (обездвижен). */
  trapped = false;
  /** Идёт казнить пленника. */
  executing = false;
  /** Пауза до следующей реакции на звук (чтобы не дёргался). */
  private hearCd = 0;

  constructor(readonly spawn: EnemySpawn, idx: number, scene: THREE.Scene) {
    super(spawn.name, 'enemy', 100, LOOKS[idx % LOOKS.length], scene);
    const start = spawn.pos ?? spawn.route![0];
    this.home = { x: start.x, z: start.z };
    this.homeYaw = spawn.yaw ?? 0;
    this.yaw = this.homeYaw;
    this.elevated = (spawn.y ?? 0) > 1;
    this.viewRange = spawn.viewRange ?? DIFFICULTY.viewRange;
    this.pos.set(start.x, spawn.y ?? 0, start.z);
    this.flankSide = idx % 2 ? 1 : -1;
    if (spawn.route && spawn.phase) {
      // Сдвиг по фазе: стартуем с другой точки маршрута.
      this.routeIdx = Math.floor(spawn.phase * spawn.route.length) % spawn.route.length;
      const p = spawn.route[this.routeIdx];
      this.pos.set(p.x, 0, p.z);
    }
  }

  // ---------- Восприятие ----------

  /** Видит ли бандит точку на высоте y (линия видимости, дальность, конус). */
  canSeePoint(game: Game, p: { x: number; y: number; z: number }, range: number, ignoreCone = false): boolean {
    const d = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
    if (d > range) return false;
    if (!ignoreCone && d > 2.2) {
      const ang = Math.atan2(p.x - this.pos.x, p.z - this.pos.z);
      let da = ang - this.yaw;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      if (Math.abs(da) > DIFFICULTY.fovHalf) return false;
    }
    return !game.world.segmentBlocked(this.eye(), p);
  }

  canSeeHero(game: Game, h: Hero): boolean {
    if (!h.active && !(h.life === 'downed')) return false;
    let range = this.viewRange;
    if (h.crouched) range *= 0.62;
    if (h.cover) range *= 0.85;
    if (this.state !== 'patrol') range *= 1.2;
    if (h.life === 'downed') range *= 0.5;
    const head = h.eye();
    if (this.canSeePoint(game, head, range)) return true;
    return this.canSeePoint(game, h.chest(), range);
  }

  perceive(game: Game, dt: number) {
    this.hearCd -= dt;
    // Зрение: герои.
    let seen: Hero | null = null;
    let seenD = Infinity;
    for (const h of game.heroes) {
      if (h.life !== 'ok' || h.carriedBy) continue;
      if (!this.canSeeHero(game, h)) continue;
      const d = dist(this.pos, h.pos);
      if (d < seenD) { seen = h; seenD = d; }
    }
    if (seen) {
      if (this.state === 'combat') {
        this.target = seen;
        this.lastKnown = { x: seen.pos.x, z: seen.pos.z };
        this.lastSeen = game.time;
      } else {
        let rate = 1 / (0.25 + seenD * 0.065);
        if (seen.crouched) rate *= 0.6;
        if (seen.speed > 4) rate *= 1.4;
        if (seen.carrying) rate *= 1.5;
        if (this.state !== 'patrol') rate *= 1.6;
        if (seenD < 3) rate *= 3;
        this.awareness = Math.min(1, this.awareness + rate * dt);
        this.awareOf = seen;
        this.interest = { x: seen.pos.x, z: seen.pos.z };
        if (this.awareness >= 1) this.enterCombat(game, seen, true);
        else if (this.awareness > 0.3 && this.state === 'patrol') this.enterSuspicious(game, this.interest);
        else if (this.state === 'suspicious' || this.state === 'search') this.lastKnown = this.interest;
      }
    } else if (this.state !== 'combat') {
      this.awareness = Math.max(0, this.awareness - 0.18 * dt);
    }

    // Тела товарищей.
    if (this.state !== 'combat') {
      for (const e of game.enemies) {
        if (e === this || e.life === 'ok' || e.carriedBy || this.seenBodies.has(e.id)) continue;
        if (!this.canSeePoint(game, { x: e.pos.x, y: e.pos.y + 0.3, z: e.pos.z }, this.viewRange * 0.8)) continue;
        this.seenBodies.add(e.id);
        game.stats.bodiesFound++;
        this.say('Тело!', 'warn');
        game.hud.toast(`${this.name}: нашёл тело — бандиты ищут`, 'warn');
        this.enterSearch(game, { x: e.pos.x, z: e.pos.z }, true);
        // Зовёт ближайших.
        for (const o of game.enemies) if (o !== this && o.active && o.state === 'patrol' && dist(o.pos, this.pos) < 20) {
          o.seenBodies.add(e.id);
          o.enterSearch(game, { x: e.pos.x + (Math.random() - 0.5) * 6, z: e.pos.z + (Math.random() - 0.5) * 6 }, true);
        }
      }
    }

    // Слух: шаги героев.
    if (this.state !== 'combat' && this.hearCd <= 0) {
      for (const h of game.heroes) {
        if (h.noise <= 0.1 || h.life !== 'ok') continue;
        const r = effectiveRadius(game.world, { pos: h.pos, radius: h.noise, muffled: true }, this.pos);
        if (dist(this.pos, h.pos) < r) {
          this.hearCd = 1;
          const p = { x: h.pos.x, z: h.pos.z };
          if (this.state === 'patrol') this.enterSuspicious(game, p);
          else this.interest = this.lastKnown = p;
          break;
        }
      }
    }
  }

  hear(game: Game, ev: NoiseEvent) {
    if (ev.source === this) return;
    const r = effectiveRadius(game.world, ev, this.pos);
    if (dist(this.pos, ev.pos) > r) return;
    const p = { x: ev.pos.x, z: ev.pos.z };
    if (this.state === 'combat') {
      if (!this.target || game.time - this.lastSeen > 2) this.lastKnown = p;
      return;
    }
    // Выстрел своего в бою — значит, тревога: берём его цель.
    if (ev.source && ev.source.team === 'enemy') {
      const src = ev.source as Enemy;
      if (src.state === 'combat' && src.target) { this.enterCombat(game, src.target, false, src.lastKnown ?? p); return; }
    }
    if (ev.reaction === 'alarm') {
      this.enterSearch(game, p, true);
      this.say('Тревога!', 'warn');
    } else if (ev.reaction === 'investigate') {
      this.enterSearch(game, p, false);
      this.say('Кто там?', 'warn');
    } else if (this.state === 'patrol') {
      this.enterSuspicious(game, p);
    } else {
      this.interest = this.lastKnown = p;
    }
  }

  // ---------- Переходы ----------

  enterSuspicious(game: Game, p: P2) {
    if (this.state === 'combat') return;
    this.state = 'suspicious';
    this.stateTime = 0;
    this.interest = p;
    this.lastKnown = p;
    this.navi.clear();
    this.say('?', 'warn', 1.2);
    void game;
  }

  /** Пойти проверить точку. alarmed — бегом и дольше. */
  enterSearch(game: Game, p: P2, alarmed: boolean) {
    if (this.state === 'combat') return;
    this.state = 'search';
    this.stateTime = alarmed ? -10 : 0;
    this.interest = p;
    this.lastKnown = p;
    this.searchPts = [];
    this.searchIdx = 0;
    this.lookTimer = 0;
    this.navi.clear();
    this.awareness = Math.max(this.awareness, 0.4);
    void game;
  }

  enterCombat(game: Game, h: Hero, spotted: boolean, at?: P2) {
    if (!this.active) return;
    const was = this.state;
    this.state = 'combat';
    this.awareness = 1;
    this.target = h;
    this.lastKnown = at ?? { x: h.pos.x, z: h.pos.z };
    this.lastSeen = spotted ? game.time : game.time - 3;
    this.fireCd = 0.6 + Math.random() * 0.6;
    this.navi.clear();
    if (was !== 'combat') {
      this.say('!', 'fail', 1.5);
      game.onEnemyAlarm(this, h, spotted);
      // Заметивший сам зовёт товарищей поблизости (позванные дальше не зовут).
      if (spotted) for (const o of game.enemies) {
        if (o === this || !o.active || o.state === 'combat') continue;
        if (dist(o.pos, this.pos) < 30) o.enterCombat(game, h, false, this.lastKnown);
      }
    }
  }

  // ---------- Поведение ----------

  update(game: Game, dt: number) {
    if (!this.active) { this.speed = 0; return; }
    if (this.trapped) { this.speed = 0; return; }
    this.stateTime += dt;
    this.perceive(game, dt);
    if (this.executing) { this.doExecute(game, dt); return; }
    switch (this.state) {
      case 'patrol': this.doPatrol(game, dt); break;
      case 'suspicious': this.doSuspicious(game, dt); break;
      case 'search': this.doSearch(game, dt); break;
      case 'combat': this.doCombat(game, dt); break;
    }
  }

  private doPatrol(game: Game, dt: number) {
    this.crouched = false;
    const route = this.spawn.route;
    if (route && !this.elevated) {
      const wp = route[this.routeIdx];
      this.navi.setGoal(game, this, wp, 0.5);
      if (this.navi.step(game, this, DIFFICULTY.speedWalk, dt, 0.6)) {
        this.routeIdx = (this.routeIdx + 1) % route.length;
        this.navi.clear();
      }
      return;
    }
    if (!this.elevated && dist(this.pos, this.home) > 0.8) {
      this.navi.setGoal(game, this, this.home, 0.5);
      this.navi.step(game, this, DIFFICULTY.speedWalk, dt, 0.3);
      return;
    }
    this.speed = 0;
    this.turnTo(this.homeYaw + Math.sin(game.time * 0.35 + this.id) * 0.55, dt, 2);
  }

  private doSuspicious(game: Game, dt: number) {
    this.speed = 0;
    if (this.interest) this.turnTo(this.faceYawTo(this.interest), dt, 4);
    if (this.stateTime > 2.2) {
      if (this.awareness > 0.05 || this.interest) this.enterSearch(game, this.interest ?? this.home, false);
      else this.backToPatrol();
    }
  }

  private doSearch(game: Game, dt: number) {
    const alarmed = this.stateTime < 0;
    const speed = alarmed ? DIFFICULTY.speedRun * 0.75 : DIFFICULTY.speedSearch;
    if (this.elevated) {
      this.speed = 0;
      if (this.interest) this.turnTo(this.faceYawTo(this.interest) + Math.sin(game.time * 1.2) * 0.4, dt, 3);
      if (this.stateTime > 9) this.backToPatrol();
      return;
    }
    if (this.lookTimer > 0) {
      this.lookTimer -= dt;
      this.speed = 0;
      this.turnTo(this.yaw + 1.5, dt, 1.2);
      return;
    }
    const goal = this.searchIdx === 0 ? this.lastKnown : this.searchPts[this.searchIdx - 1];
    if (goal) {
      this.navi.setGoal(game, this, goal, 1);
      if (this.navi.step(game, this, speed, dt, 1.0) || (!this.navi.moving && this.navi.goal === null)) {
        this.lookTimer = this.searchIdx === 0 ? 2.5 : 1.6;
        this.searchIdx++;
        this.navi.clear();
        if (this.searchIdx === 1) {
          // Пара случайных точек рядом.
          for (let i = 0; i < 2; i++) {
            const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 4;
            const c = { x: goal.x + Math.cos(a) * r, z: goal.z + Math.sin(a) * r };
            if (game.nav.isFreeAt(c)) this.searchPts.push(c);
          }
        }
      }
      return;
    }
    if (this.searchIdx > this.searchPts.length) {
      this.say(alarmed ? 'Ушли, гады…' : 'Показалось…', 'info');
      this.backToPatrol();
    }
  }

  private doCombat(game: Game, dt: number) {
    const t = this.target;
    if (!t || t.life !== 'ok' || t.carriedBy) {
      // Цель выбыла — ищем другую видимую.
      const other = game.heroes.find((h) => h.life === 'ok' && !h.carriedBy && this.canSeeHero(game, h));
      if (other) { this.target = other; this.lastSeen = game.time; }
      else {
        // Раненых не добивают — ищут остальных.
        this.target = null;
        this.lastSeen = Math.min(this.lastSeen, game.time - 0.3);
        if (game.time - this.lastSeen > 4) { this.leaveCombat(game); return; }
      }
    }
    const visible = game.time - this.lastSeen < 0.25 && this.target;
    if (visible && this.target) {
      const d = dist(this.pos, this.target.pos);
      this.turnTo(this.faceYawTo(this.target.pos), dt, 8);
      this.fireCd -= dt;
      if (this.fireCd <= 0) {
        this.fireCd = DIFFICULTY.fireInterval + Math.random() * 0.5;
        game.enemyShoot(this, this.target);
      }
      if (d > 20 && !this.elevated) {
        this.navi.setGoal(game, this, this.target.pos, 2);
        this.navi.step(game, this, DIFFICULTY.speedRun * 0.6, dt, 1);
      } else this.speed = 0;
      return;
    }
    if (this.elevated) {
      this.speed = 0;
      if (this.lastKnown) this.turnTo(this.faceYawTo(this.lastKnown), dt, 4);
      if (game.time - this.lastSeen > 14) this.leaveCombat(game);
      return;
    }
    // Цели не видно: обход с фланга к последней известной точке.
    if (this.lastKnown) {
      const dx = this.lastKnown.x - this.pos.x, dz = this.lastKnown.z - this.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const off = d > 8 ? 6 * this.flankSide : 0;
      const goal = { x: this.lastKnown.x + (-dz / d) * off, z: this.lastKnown.z + (dx / d) * off };
      const g = game.nav.isFreeAt(goal) ? goal : this.lastKnown;
      this.navi.setGoal(game, this, g, 2);
      if (this.navi.step(game, this, DIFFICULTY.speedRun, dt, 1.2)) this.turnTo(this.yaw + 2, dt, 2);
    }
    if (game.time - this.lastSeen > 14) this.leaveCombat(game);
  }

  private leaveCombat(game: Game) {
    this.state = 'patrol';
    this.target = null;
    this.enterSearch(game, this.lastKnown ?? this.home, true);
    this.awareness = 0.5;
  }

  backToPatrol() {
    this.state = 'patrol';
    this.awareness = 0;
    this.interest = null;
    this.navi.clear();
  }

  /** Тюремщик при тревоге идёт убить пленника. */
  private doExecute(game: Game, dt: number) {
    const pr = game.prisoner;
    if (!pr || pr.life !== 'ok') { this.executing = false; return; }
    const d = dist(this.pos, pr.pos);
    if (d > 1.6) {
      this.navi.setGoal(game, this, pr.pos, 1);
      this.navi.step(game, this, DIFFICULTY.speedRun, dt, 1.2);
      this.stateTime = 0;
    } else {
      this.speed = 0;
      this.turnTo(this.faceYawTo(pr.pos), dt, 6);
      if (this.stateTime > 2.5) {
        sfx.shot();
        game.damage(pr, 999, this);
        this.executing = false;
      }
    }
  }
}
