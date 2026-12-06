// Боты-напарники: следование за игроком, выполнение приказов, триггер-приказы,
// доверие и характер.
import * as THREE from 'three';
import type { Game, HeroEventKind } from '../game';
import type { Hero } from '../entities/hero';
import type { Enemy } from '../entities/enemy';
import { Navigator } from '../entities/navigator';
import { dist } from '../entities/character';
import { heroShoot, heroMelee, FIRE_INTERVAL, revive } from './actions';
import { reactionDelay, condLabel, zoneName, type Order, type TriggerOrder, type Zone } from './orders';
import { ACTIONS } from '../ui/radial';
import { ballistic } from './abilities';
import { sfx } from '../core/audio';
import { SPEED } from './player';
import { escapeHtml } from './enemies';

export const MAX_TRIGGERS = 2;
/** Изменения доверия. */
export const TRUST = { success: 6, survived: 4, hurt: -10, failed: -15, spotted: -8 };
export const REFUSE_BELOW = 20;
const REFUSALS = ['Туда? Без меня.', 'Я ещё жить хочу.', 'Опять под пули? Нет.', 'Сам иди, начальник.'];

interface Running {
  order: Order;
  startHp: number;
  /** Был ли бот ранен во время приказа. */
  hurt: boolean;
  arrived: boolean;
}

export class BotBrain {
  trust = 50;
  /** Приказ, ожидающий реакции (задержка по доверию). */
  queued: { order: Order; at: number } | null = null;
  running: Running | null = null;
  triggers: TriggerOrder[] = [];
  /** Приказы, сработавшие одновременно: выполняются по очереди. */
  after: Order[] = [];
  mode: 'follow' | 'hold' = 'follow';
  holdPos: { x: number; z: number } | null = null;
  readonly navi = new Navigator();
  /** Свободный бой после сигнала «Начали». */
  freeFire = false;
  /** Цель самообороны / свободного боя. */
  engage: Enemy | null = null;
  nextShot = 0;
  /** Всплывающее изменение доверия. */
  trustFx: { text: string; until: number; good: boolean } | null = null;
  /** Следующий самостоятельный бросок динамита (характер). */
  nextDyn = 0;
  /** Позицию заняли по характеру при тревоге — после тревоги вернуться к игроку. */
  temperHold = false;
  /** Позиция для фланга (характер скаута). */
  flankPos: { x: number; z: number } | null = null;
  constructor(readonly hero: Hero) {}
}

export class BotSystem {
  private brains = new Map<Hero, BotBrain>();
  private lines: THREE.LineSegments;
  private lineMat = new THREE.LineBasicMaterial({ color: 0x8fd8ff, transparent: true, opacity: 0.95, depthTest: false });

  constructor(private game: Game) {
    for (const h of game.heroes) this.brains.set(h, new BotBrain(h));
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), this.lineMat);
    this.lines.renderOrder = 5;
    this.lines.frustumCulled = false;
    game.scene.add(this.lines);
  }

  brain(h: Hero) { return this.brains.get(h)!; }
  trustOf(h: Hero) { return this.brain(h).trust; }

  portraitLine(h: Hero): string {
    const b = this.brain(h);
    if (h.isPlayer) return 'Под вашим управлением';
    const parts: string[] = [];
    if (b.queued) parts.push(`→ ${actionLabel(b.queued.order.action)}…`);
    else if (b.running) parts.push(`▶ ${actionLabel(b.running.order.action)}`);
    else parts.push(b.mode === 'follow' ? 'следует' : 'держит позицию');
    if (b.triggers.length) parts.push('⌛ ' + b.triggers.map((t) => `${actionLabel(t.order.action)} ${condLabel(t.cond)}${t.zone ? ' ' + zoneName(t.zone) : ''}`).join('; '));
    return parts.join(' · ');
  }

  // ---------- Приказы ----------

  /** Принять приказ к исполнению (после задержки реакции). */
  give(bot: Hero, order: Order) {
    const b = this.brain(bot);
    b.queued = { order, at: this.game.time + reactionDelay(b.trust) };
    bot.say(order.channel === 'gesture' ? '👍' : 'Понял!', 'ok', 1.4);
    if (order.channel !== 'plan') sfx.confirm();
  }

  addTrigger(bot: Hero, t: TriggerOrder) {
    const b = this.brain(bot);
    if (b.triggers.length >= MAX_TRIGGERS) {
      const old = b.triggers.shift()!;
      this.game.hud.toast(`${bot.def.title}: не больше ${MAX_TRIGGERS} триггеров — заменён «${actionLabel(old.order.action)} ${condLabel(old.cond)}»`, 'warn', 3);
    }
    b.triggers.push(t);
    bot.say(`⌛ ${condLabel(t.cond)}`, 'ok', 1.6);
    if (t.order.channel !== 'plan') sfx.confirm();
  }

  /** Событие героя: срабатывают триггеры, чей автор — этот герой. */
  onHeroEvent(kind: HeroEventKind, h: Hero) {
    const map: Partial<Record<HeroEventKind, TriggerOrder['cond']>> = { shot: 'shot', damaged: 'damaged', downed: 'damaged', whistle: 'whistle' };
    const cond = map[kind];
    if (cond) this.fire((t) => t.cond === cond && t.order.issuer === h);
    // Ранение бота во время приказа — минус доверие (учтём при завершении).
    const b = this.brains.get(h);
    if (b?.running && (kind === 'damaged' || kind === 'downed')) {
      b.running.hurt = true;
      if (kind === 'downed') this.finish(b, false);
    }
  }

  onZoneEntered(h: Hero, z: Zone): boolean {
    return this.fire((t) => t.cond === 'zone' && t.zone === z && t.order.issuer === h) > 0;
  }

  private fire(pred: (t: TriggerOrder) => boolean): number {
    let n = 0;
    for (const b of this.brains.values()) {
      if (b.hero.life !== 'ok') continue;
      const hit = b.triggers.filter(pred);
      if (!hit.length) continue;
      b.triggers = b.triggers.filter((t) => !pred(t));
      // Если сработало два — выполняем первое, второе встаёт следом.
      const t = hit[0];
      b.queued = { order: t.order, at: this.game.time + reactionDelay(b.trust) * 0.6 };
      b.after.push(...hit.slice(1).map((x) => x.order));
      b.hero.say('Есть!', 'ok', 1.2);
      n++;
    }
    return n;
  }

  /** Выстрел в воздух — «Начали»: боты бьют по видимым врагам. */
  onGoSignal(_issuer: Hero) {
    for (const b of this.brains.values()) if (!b.hero.isPlayer) b.freeFire = true;
  }

  /** Тревога. spotted — герой, которого заметили. */
  onAlarm(spotted?: Hero) {
    for (const b of this.brains.values()) {
      const h = b.hero;
      if (h.isPlayer || h.life !== 'ok') continue;
      if (spotted === h && b.running) {
        this.changeTrust(b, TRUST.spotted);
        h.say('Меня заметили!', 'fail');
      }
      if (b.running) continue;
      // Характер при тревоге (без приказа).
      if (h.def.role === 'gunslinger') {
        b.mode = 'hold';
        b.temperHold = true;
        b.holdPos = { x: h.pos.x, z: h.pos.z };
        h.crouched = true;
        h.say('Держу позицию!', 'warn');
      } else if (h.def.role === 'scout') {
        b.flankPos = this.findFlank(h);
        if (b.flankPos) { b.mode = 'hold'; b.temperHold = true; b.holdPos = b.flankPos; h.say('Ухожу во фланг', 'warn'); }
      } else {
        h.say('Прячусь!', 'warn');
      }
    }
  }

  /** Позиция сбоку от линии «враг — игрок», у укрытия. */
  private findFlank(h: Hero): { x: number; z: number } | null {
    const g = this.game;
    const foe = g.enemies.filter((e) => e.active && e.state === 'combat').sort((a, c) => dist(a.pos, h.pos) - dist(c.pos, h.pos))[0];
    if (!foe) return null;
    const dx = h.pos.x - foe.pos.x, dz = h.pos.z - foe.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    let best: { x: number; z: number } | null = null, bestScore = -Infinity;
    for (const side of [-1, 1]) for (const r of [8, 11, 14]) {
      const c = { x: h.pos.x + (-dz / d) * side * r, z: h.pos.z + (dx / d) * side * r };
      if (!g.nav.isFreeAt(c)) continue;
      const cover = g.world.nearestCover({ x: c.x, y: 0, z: c.z }, 1.6);
      const hidden = g.world.segmentBlocked(foe.eye(), { x: c.x, y: 1.0, z: c.z });
      const score = (cover ? 3 : 0) + (hidden ? 4 : 0) - r * 0.1;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    return best;
  }

  onControlChanged(old: Hero, now: Hero) {
    const bo = this.brain(old);
    bo.mode = 'follow';
    bo.running = null;
    bo.queued = null;
    bo.navi.clear();
    old.aiming = false;
    const bn = this.brain(now);
    bn.running = null;
    bn.queued = null;
    now.aiming = false;
  }

  onHeroDead(h: Hero) {
    const b = this.brain(h);
    b.triggers = [];
    b.after = [];
    b.running = null;
    b.queued = null;
  }

  // ---------- Поведение ----------

  update(dt: number) {
    const g = this.game;
    let k = 0;
    for (const h of g.heroes) {
      if (h.isPlayer) continue;
      const slot = k++;
      const b = this.brain(h);
      if (h.life !== 'ok') { h.speed = 0; h.noise = 0; h.aiming = false; continue; }
      if (b.temperHold && g.enemySys.alarmLevel() < 3) { b.temperHold = false; b.mode = 'follow'; }
      if (b.queued && g.time >= b.queued.at) this.start(b);
      if (b.running) this.runOrder(b, dt);
      else this.idle(b, slot, dt);
      this.selfDefense(b);
      // Шум шагов бота.
      h.noise = h.speed < 0.1 ? 0 : h.crouched ? 1.2 : h.speed > 4 ? 10 : 4;
    }
  }

  private start(b: BotBrain) {
    const o = b.queued!.order;
    b.queued = null;
    b.navi.clear();
    // Низкое доверие: отказ идти в опасную зону.
    if (b.trust < REFUSE_BELOW && ['move', 'attack', 'cover', 'ability'].includes(o.action) && this.dangerous(o)) {
      const line = REFUSALS[Math.floor(Math.random() * REFUSALS.length)];
      b.hero.say(line, 'fail', 3);
      sfx.fail();
      this.game.hud.toast(`${b.hero.def.title} отказывается: «${line}» (доверие ${Math.round(b.trust)})`, 'bad', 3.5);
      this.game.stats.refusals++;
      return;
    }
    b.running = { order: o, startHp: b.hero.hp, hurt: false, arrived: false };
    b.temperHold = false;
    if (o.action === 'follow') { b.mode = 'follow'; this.finish(b, true, true); return; }
    if (o.action === 'wait') { b.mode = 'hold'; b.holdPos = { x: b.hero.pos.x, z: b.hero.pos.z }; b.hero.crouched = true; this.finish(b, true, true); return; }
  }

  /** Завершение приказа. quiet — без изменения доверия. */
  finish(b: BotBrain, success: boolean, quiet = false) {
    const r = b.running;
    b.running = null;
    if (b.after.length && !b.queued) b.queued = { order: b.after.shift()!, at: this.game.time + 0.1 };
    if (quiet || !r) return;
    let delta = 0;
    if (success) delta += TRUST.success;
    if (success && !r.hurt && b.hero.life === 'ok') delta += TRUST.survived;
    if (r.hurt) delta += TRUST.hurt;
    if (!success) delta += TRUST.failed;
    this.changeTrust(b, delta);
  }

  changeTrust(b: BotBrain, delta: number) {
    if (!delta) return;
    const before = b.trust;
    b.trust = Math.max(0, Math.min(100, b.trust + delta));
    const d = Math.round(b.trust - before);
    if (d) b.trustFx = { text: `доверие ${d > 0 ? '+' : ''}${d}`, until: performance.now() / 1000 + 2, good: d > 0 };
  }

  /** Опасна ли точка приказа: в поле зрения бандита или рядом с встревоженными. */
  dangerous(o: Order): boolean {
    const g = this.game;
    const p = o.target?.active ? o.target.pos : o.point;
    const pt = { x: p.x, y: 1.2, z: p.z };
    for (const e of g.enemies) {
      if (!e.active) continue;
      const d = dist(e.pos, p);
      if ((e.state === 'combat' || e.state === 'search') && d < 14) return true;
      if (e.canSeePoint(g, pt, e.viewRange)) return true;
    }
    return false;
  }

  private runOrder(b: BotBrain, dt: number) {
    const r = b.running!, o = r.order, h = b.hero, g = this.game;
    switch (o.action) {
      case 'move':
      case 'cover': {
        const arrived = this.goTo(b, o.point, dt, o.action === 'cover');
        if (arrived) {
          b.mode = 'hold';
          b.holdPos = { x: h.pos.x, z: h.pos.z };
          if (o.action === 'cover') h.crouched = true;
          this.finish(b, true);
        }
        break;
      }
      case 'attack': {
        let t = o.target;
        if (!t || !t.active) {
          if (!r.arrived) { t = o.target = this.nearestEnemy(o.point, 6); r.arrived = true; }
          if (!t || !t.active) { b.mode = 'hold'; b.holdPos = { x: h.pos.x, z: h.pos.z }; this.finish(b, true); return; }
        }
        r.arrived = true;
        this.attack(b, t, dt);
        break;
      }
      case 'ability':
        g.abilities.botAbility(b, o, dt);
        break;
      default:
        this.finish(b, true, true);
    }
  }

  /** Идти к точке. Возвращает true по прибытии. */
  goTo(b: BotBrain, p: { x: number; z: number }, dt: number, sneak = false): boolean {
    const h = b.hero, g = this.game;
    const d = dist(h.pos, p);
    if (d < 0.7) { h.speed = 0; return true; }
    if (!b.navi.setGoal(g, h, p, 0.8) && !b.navi.moving) {
      if (b.navi.goal === null && g.pathBudget > 0) { h.speed = 0; return d < 2.5; }
    }
    const leaderCrouch = g.player.crouched;
    h.crouched = sneak || leaderCrouch;
    const alarm = g.enemySys.alarmLevel() === 3;
    const speed = h.crouched && !alarm ? SPEED.crouch * 1.1 : d > 8 || alarm ? SPEED.run : SPEED.walk;
    if (speed === SPEED.run) h.crouched = false;
    return b.navi.step(g, h, speed, dt, 0.6);
  }

  private attack(b: BotBrain, t: Enemy, dt: number) {
    const h = b.hero, g = this.game;
    const d = dist(h.pos, t.pos);
    const w = h.def.weapon;
    // Скаут и все прочие у неподозревающей цели — тихо подкрасться и ударить.
    const sneaky = t.state !== 'combat' && (h.def.role === 'scout' || d < 6) && !t.elevated;
    if (sneaky && h.def.role === 'scout' && d > 2 && this.canShoot(h, t) && d < w.range * 0.8) {
      // Лук бесшумный — стреляем сразу.
      this.shootAt(b, t);
      return;
    }
    if (sneaky) {
      if (d < 1.6) {
        h.turnTo(h.faceYawTo(t.pos), dt, 20);
        heroMelee(g, h, 'kill', t);
        this.done(b);
        return;
      }
      h.crouched = true;
      b.navi.setGoal(g, h, t.pos, 0.8);
      b.navi.step(g, h, SPEED.crouch * 1.2, dt, 1.2);
      return;
    }
    if (this.canShoot(h, t) && d < w.range * 0.85) {
      h.speed = 0;
      this.shootAt(b, t);
    } else {
      b.navi.setGoal(g, h, t.pos, 2);
      b.navi.step(g, h, g.enemySys.alarmLevel() === 3 ? SPEED.run : SPEED.walk, dt, 1.5);
    }
    if (!t.active) this.done(b);
  }

  private done(b: BotBrain) {
    b.mode = 'hold';
    b.holdPos = { x: b.hero.pos.x, z: b.hero.pos.z };
    this.finish(b, true);
  }

  canShoot(h: Hero, t: Enemy): boolean {
    const from = { x: h.pos.x, y: h.pos.y + (h.crouched ? 1.0 : 1.45), z: h.pos.z };
    return !this.game.world.segmentBlocked(from, t.chest());
  }

  shootAt(b: BotBrain, t: Enemy) {
    const h = b.hero, g = this.game;
    h.aiming = true;
    h.yaw = h.faceYawTo(t.pos);
    if (g.time < b.nextShot) return;
    b.nextShot = g.time + FIRE_INTERVAL[h.def.role] * 2.2;
    const c = t.chest();
    heroShoot(g, h, new THREE.Vector3(c.x, c.y, c.z));
  }

  nearestEnemy(p: { x: number; z: number }, r: number): Enemy | null {
    let best: Enemy | null = null, bd = r;
    for (const e of this.game.enemies) {
      if (!e.active) continue;
      const d = dist(e.pos, p);
      if (d < bd) { best = e; bd = d; }
    }
    return best;
  }

  /** Поведение без приказа: следовать или держать позицию. */
  private idle(b: BotBrain, slot: number, dt: number) {
    const h = b.hero, g = this.game, L = g.player;
    h.aiming = false;
    // Раненый товарищ рядом — поднять.
    const downed = g.heroes.find((o) => o !== h && o.life === 'downed' && dist(o.pos, h.pos) < 35);
    if (downed) {
      if (dist(h.pos, downed.pos) < 1.4) { revive(g, h, downed); b.navi.clear(); }
      else this.goTo(b, downed.pos, dt);
      return;
    }
    if (b.mode === 'hold' || L.life !== 'ok') {
      if (b.holdPos && dist(h.pos, b.holdPos) > 1.2) this.goTo(b, b.holdPos, dt);
      else h.speed = 0;
      return;
    }
    const side = slot === 0 ? -1 : 1;
    const fx = Math.sin(L.yaw), fz = Math.cos(L.yaw);
    const rx = -fz, rz = fx;
    const want = { x: L.pos.x - fx * 1.8 + rx * side * 1.5, z: L.pos.z - fz * 1.8 + rz * side * 1.5 };
    const goal = g.nav.isFreeAt(want) ? want : { x: L.pos.x, z: L.pos.z };
    const d = dist(h.pos, goal);
    if (d > (b.navi.moving ? 0.6 : 2.2)) {
      b.navi.setGoal(g, h, goal, 1.2);
      h.crouched = L.crouched;
      const speed = d > 7 ? SPEED.run : L.crouched ? SPEED.crouch * 1.1 : Math.max(SPEED.walk, Math.min(SPEED.run, L.speed + 0.5));
      if (speed === SPEED.run) h.crouched = false;
      b.navi.step(g, h, speed, dt, 0.5);
    } else {
      h.speed = 0;
      h.crouched = L.crouched;
      b.navi.clear();
      h.turnTo(L.yaw, dt, 3);
    }
  }

  /** Самооборона и свободный бой. */
  private selfDefense(b: BotBrain) {
    const h = b.hero, g = this.game;
    if (b.running?.order.action === 'attack' || b.running?.order.action === 'ability') return;
    const alarm = g.enemySys.alarmLevel() === 3;
    if (!alarm && !b.freeFire) { if (!b.running) h.aiming = false; return; }
    // Подрывник по характеру бросает динамит в кучу врагов.
    if (alarm && h.def.role === 'demolition' && !b.running && (h.charges.dynamite ?? 0) >= 2 && g.time > b.nextDyn) {
      for (const e of g.enemies) {
        if (!e.active || e.state !== 'combat' || dist(e.pos, h.pos) > 20 || dist(e.pos, h.pos) < 8) continue;
        const near = g.enemies.filter((o) => o.active && dist(o.pos, e.pos) < 4).length;
        if (near >= 2 && this.canShoot(h, e)) {
          b.nextDyn = g.time + 20;
          const from = new THREE.Vector3(h.pos.x, h.pos.y + 1.6, h.pos.z);
          g.abilities.throwDynamite(h, ballistic(from, e.pos), 2);
          h.say('Ложись!', 'warn');
          return;
        }
      }
    }
    // Цель: видимый враг в бою (или любой видимый при «Начали»).
    // Стрелок по характеру при тревоге стреляет первым — по любому видимому врагу.
    const eager = b.freeFire || (alarm && h.def.role === 'gunslinger');
    // Скаут бьёт только тех, кто на него не смотрит.
    let best: Enemy | null = null, bd = h.def.weapon.range * 0.9;
    for (const e of g.enemies) {
      if (!e.active) continue;
      if (!eager && e.state !== 'combat') continue;
      if (h.def.role === 'scout' && !b.freeFire && e.target === h && e.canSeeHero(g, h)) continue;
      const d = dist(h.pos, e.pos);
      if (d < bd && this.canShoot(h, e)) { best = e; bd = d; }
    }
    if (best) this.shootAt(b, best);
  }

  // ---------- Отрисовка ----------

  drawLabels() {
    const g = this.game, now = performance.now() / 1000;
    for (const h of g.heroes) {
      if (h.isPlayer || h.life === 'dead') continue;
      const b = this.brain(h);
      if (b.trustFx && b.trustFx.until > now) g.hud.label(g, h, 2.95, b.trustFx.text, b.trustFx.good ? 'ok' : 'warn');
      if (h.bubble && h.bubble.until > now) {
        g.hud.label(g, h, 2.45, escapeHtml(h.bubble.text), h.bubble.kind);
      } else if (b.triggers.length) {
        g.hud.label(g, h, 2.3, `⌛ ${b.triggers.length}`, 'wait');
      }
    }
    for (const h of g.heroes) if (h.isPlayer && h.bubble && h.bubble.until > now) g.hud.label(g, h, 2.3, escapeHtml(h.bubble.text), h.bubble.kind);
  }

  /** Линии от ботов к целям приказов и триггеров (только в режиме планирования). */
  drawPlanLines(show: boolean) {
    this.lines.visible = show;
    if (!show) return;
    const pts: number[] = [];
    const add = (a: THREE.Vector3, bb: { x: number; y?: number; z: number }) => {
      pts.push(a.x, a.y + 0.2, a.z, bb.x, (bb.y ?? 0) + 0.2, bb.z);
    };
    for (const b of this.brains.values()) {
      const h = b.hero;
      if (h.isPlayer || h.life !== 'ok') continue;
      const orders = [...b.triggers.map((t) => t.order)];
      if (b.queued) orders.push(b.queued.order);
      if (b.running) orders.push(b.running.order);
      for (const o of orders) add(h.pos, o.target && o.target.active ? o.target.pos : o.point);
      for (const t of b.triggers) if (t.zone) add(t.order.issuer.pos, t.zone.pos);
    }
    this.lines.geometry.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.lines.geometry = geo;
  }
}

export function actionLabel(a: string) { return ACTIONS.find((x) => x.id === a)?.label.toLowerCase() ?? a; }
