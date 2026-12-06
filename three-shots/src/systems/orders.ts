// Приказы через каналы связи: жест, свист, крик, выстрел в воздух.
// Здесь же — метки зон, разгадка свиста и проверка доставки.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Hero } from '../entities/hero';
import type { Enemy } from '../entities/enemy';
import { dist } from '../entities/character';
import { RadialMenu, ACTIONS, type OrderAction, type TriggerCond, CONDS } from '../ui/radial';
import { sfx } from '../core/audio';
import type { World } from '../world/collision';

export type Channel = 'gesture' | 'whistle' | 'shout' | 'plan';

export const CHANNELS: Record<Exclude<Channel, 'plan'>, { label: string; range: number; enemyRadius: number }> = {
  gesture: { label: 'Жест', range: 40, enemyRadius: 0 },
  whistle: { label: 'Свист', range: 60, enemyRadius: 30 },
  shout: { label: 'Крик', range: 100, enemyRadius: 60 },
};

export interface Order {
  action: OrderAction;
  point: THREE.Vector3;
  target: Enemy | null;
  issuer: Hero;
  channel: Channel;
}

export interface Zone { id: number; pos: THREE.Vector3; radius: number; mesh: THREE.Mesh; used: boolean }

export interface TriggerOrder { cond: Exclude<TriggerCond, 'now'>; zone: Zone | null; order: Order }

/** Чистая проверка доставки приказа по каналу (вынесена для тестов). */
export function deliveryCheck(
  world: World, channel: Channel,
  from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number },
): { ok: boolean; reason: string } {
  if (channel === 'plan') return { ok: true, reason: '' };
  const d = Math.hypot(to.x - from.x, to.z - from.z);
  if (channel === 'gesture') {
    if (d > CHANNELS.gesture.range) return { ok: false, reason: `слишком далеко для жеста (${d.toFixed(0)} м > 40)` };
    if (world.segmentBlocked(from, to)) return { ok: false, reason: 'не видит жеста — нет прямой видимости' };
    return { ok: true, reason: '' };
  }
  if (channel === 'whistle') {
    const walls = world.wallsBetween({ x: from.x, y: 1.4, z: from.z }, { x: to.x, y: 1.4, z: to.z });
    const reach = CHANNELS.whistle.range * Math.pow(0.55, walls);
    if (d > reach) return { ok: false, reason: walls ? `свист заглушён стенами (${walls}), не долетел` : `свист не долетел (${d.toFixed(0)} м > 60)` };
    return { ok: true, reason: '' };
  }
  if (d > CHANNELS.shout.range) return { ok: false, reason: `крик не долетел (${d.toFixed(0)} м > 100)` };
  return { ok: true, reason: '' };
}

/** Задержка реакции бота по доверию: 1.5 с при 0, 0.2 с при 100. */
export function reactionDelay(trust: number) {
  return 1.5 - (1.3 * Math.max(0, Math.min(100, trust))) / 100;
}

const KEYS: { action: 'gesture' | 'whistle' | 'shout'; ch: Exclude<Channel, 'plan'> }[] = [
  { action: 'gesture', ch: 'gesture' }, { action: 'whistle', ch: 'whistle' }, { action: 'shout', ch: 'shout' },
];

export class OrderController {
  readonly radial: RadialMenu;
  private openChannel: Exclude<Channel, 'plan'> | null = null;
  private target: { point: THREE.Vector3; enemy: Enemy | null } | null = null;
  readonly zones: Zone[] = [];
  private zoneId = 0;
  /** Сколько раз прозвучал каждый вид свиста. */
  readonly whistleCount: Record<string, number> = {};
  private zoneMat = new THREE.MeshBasicMaterial({ color: 0x6fe0ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });

  constructor(private game: Game) {
    this.radial = new RadialMenu(game.hud.radial);
  }

  /** Меню открыто — ввод камеры и цифры перехватываются. */
  get capturing() { return this.radial.open; }

  update() {
    const g = this.game, inp = g.input, p = g.player;
    if (g.planning.active) return;
    if (!p.active) { if (this.radial.open) { this.radial.cancel(); this.openChannel = null; } return; }

    for (const k of KEYS) {
      if (inp.wasPressed(k.action) && !this.openChannel) {
        this.openChannel = k.ch;
        this.target = this.pickTarget();
      }
      if (this.openChannel === k.ch && inp.isDown(k.action) && !this.radial.open && inp.heldFor(k.action) > 0.22) {
        this.openMenu(k.ch);
      }
      if (inp.wasReleased(k.action) && this.openChannel === k.ch) {
        if (this.radial.open) {
          const res = this.radial.close();
          if (res && this.target) this.issue(res.action, res.cond, res.recipients, this.target, k.ch);
        } else {
          this.tap(k.ch);
        }
        this.openChannel = null;
      }
    }
    if (this.radial.open) {
      if (inp.touchActive) this.radial.moveBy(inp.look.dx, inp.look.dy);
      else this.radial.setPointer(((inp.pointer.x + 1) / 2) * window.innerWidth, ((1 - inp.pointer.y) / 2) * window.innerHeight);
      if (inp.wheel) this.radial.cycleCond(inp.wheel);
      if (inp.wasPressed('hero1')) this.radial.pickRecipient(0);
      if (inp.wasPressed('hero2')) this.radial.pickRecipient(1);
      if (inp.wasPressed('hero3')) this.radial.pickRecipient(2);
    }
    if (inp.wasPressed('airshot')) this.airshot();
    if (inp.wasPressed('zone')) this.placeZone(g.aimPoint(60));
  }

  /** Точка прицела и враг под прицелом (или рядом с точкой). */
  pickTarget(): { point: THREE.Vector3; enemy: Enemy | null } {
    const g = this.game;
    const point = g.aimPoint(120);
    return { point, enemy: this.enemyNear(point, 2.5) };
  }

  enemyNear(point: THREE.Vector3, r: number): Enemy | null {
    let best: Enemy | null = null, bd = r;
    for (const e of this.game.enemies) {
      if (!e.active) continue;
      const d = Math.hypot(e.pos.x - point.x, e.pos.z - point.z);
      if (d < bd) { best = e; bd = d; }
    }
    return best;
  }

  private openMenu(ch: Exclude<Channel, 'plan'>) {
    const g = this.game;
    const bots = g.heroes.map((h, i) => (h.isPlayer || h.life !== 'ok' ? -1 : i)).filter((i) => i >= 0);
    const t = this.target!;
    const tt = t.enemy ? `Цель: ${t.enemy.name}` : `Точка: ${dist(g.player.pos, t.point).toFixed(0)} м`;
    const extra = ch === 'whistle' ? '<br><span style="font-size:12px">свист слышат бандиты в 30 м</span>'
      : ch === 'shout' ? '<br><span style="font-size:12px">на крик сбегутся бандиты в 60 м</span>' : '';
    const inp = g.input;
    const cx = inp.touchActive ? window.innerWidth / 2 : ((inp.pointer.x + 1) / 2) * window.innerWidth;
    const cy = inp.touchActive ? window.innerHeight / 2 : ((1 - inp.pointer.y) / 2) * window.innerHeight;
    this.radial.show(cx, cy, CHANNELS[ch].label, tt + extra +
      (g.input.touchActive ? '' : '<br><span style="font-size:12px">колесо — когда · 1/2/3 — кому</span>'), bots, g.heroes.map((h) => h.def.title), this.activeZone() !== null);
  }

  /** Короткое нажатие: сигнальный свист / окрик. */
  private tap(ch: Exclude<Channel, 'plan'>) {
    const g = this.game, p = g.player;
    if (ch === 'whistle') {
      this.emitWhistle(p, 'signal');
      g.hud.toast('Сигнальный свист', '', 1.5);
      g.heroEvent('whistle', p);
    } else if (ch === 'shout') {
      sfx.shout();
      p.say('Эй, сюда!', 'warn');
      g.noise.emit({ pos: p.pos.clone(), radius: CHANNELS.shout.enemyRadius, kind: 'shout', reaction: 'investigate', muffled: true, source: p });
      g.effects.ring(p.pos, CHANNELS.shout.enemyRadius, 0xff8a5a);
    }
  }

  /** Свист: бандиты рядом настораживаются; разгаданный свист — тревога. */
  emitWhistle(h: Hero, tune: string) {
    const g = this.game;
    sfx.whistle(tune);
    const n = (this.whistleCount[tune] = (this.whistleCount[tune] ?? 0) + 1);
    const decoded = n > 3;
    g.noise.emit({ pos: h.pos.clone(), radius: CHANNELS.whistle.enemyRadius, kind: 'whistle', reaction: decoded ? 'alarm' : 'suspicious', muffled: true, source: h, tag: tune });
    g.effects.ring(h.pos, CHANNELS.whistle.enemyRadius, decoded ? 0xff4a3a : 0xffe08a);
    const name = tune === 'signal' ? 'сигнальный' : `«${ACTIONS.find((a) => a.id === tune)?.label ?? tune}»`;
    if (n === 3) g.hud.toast(`Бандиты запомнили свист ${name}: в следующий раз — тревога`, 'warn', 4);
    else if (decoded) g.hud.toast(`Свист ${name} разгадан — бандиты поднимают тревогу!`, 'bad', 3);
    else if (n === 2) g.hud.toast(`Свист ${name} прозвучал 2 раза из 3`, '', 2.5);
  }

  /** Выстрел в воздух: общий сигнал «Начали» на всю карту + тревога. */
  airshot() {
    const g = this.game, p = g.player;
    if (!p.active || p.carrying) return;
    if (p.ammo <= 0) { sfx.fail(); g.hud.toast('Нет патронов для сигнала', 'warn'); return; }
    p.ammo--;
    const from = new THREE.Vector3(p.pos.x, p.pos.y + 1.5, p.pos.z);
    g.effects.tracer(from, from.clone().add(new THREE.Vector3(0, 30, 0)));
    g.effects.flash(from);
    sfx.shot();
    g.hud.toast('Выстрел в воздух: «НАЧАЛИ!»', 'warn', 3);
    g.noise.emit({ pos: p.pos.clone(), radius: 999, kind: 'airshot', reaction: 'alarm', muffled: false, source: p });
    g.bots.onGoSignal(p);
    g.heroEvent('shot', p);
  }

  placeZone(point: THREE.Vector3) {
    const g = this.game;
    // Не больше 3 меток; самая старая удаляется.
    if (this.zones.length >= 3) this.removeZone(this.zones[0]);
    const r = 3.5;
    const mesh = new THREE.Mesh(new THREE.RingGeometry(r - 0.25, r, 40), this.zoneMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(point.x, 0.08, point.z);
    g.scene.add(mesh);
    const z: Zone = { id: ++this.zoneId, pos: new THREE.Vector3(point.x, 0, point.z), radius: r, mesh, used: false };
    this.zones.push(z);
    sfx.click();
    g.hud.toast(`Метка зоны ${zoneName(z)} поставлена`, '', 2);
    return z;
  }

  removeZone(z: Zone) {
    this.game.scene.remove(z.mesh);
    z.mesh.geometry.dispose();
    const i = this.zones.indexOf(z);
    if (i >= 0) this.zones.splice(i, 1);
  }

  activeZone(): Zone | null { return this.zones[this.zones.length - 1] ?? null; }

  /**
   * Отдать приказ ботам по каналу. Для канала 'plan' проверка доставки не делается
   * («договорились заранее»).
   */
  issue(action: OrderAction, cond: TriggerCond, recipients: number[], target: { point: THREE.Vector3; enemy: Enemy | null }, ch: Channel) {
    const g = this.game, p = g.player;
    if (cond === 'zone' && !this.activeZone()) {
      sfx.fail();
      g.hud.toast('Сначала поставьте метку зоны (Z)', 'warn');
      return;
    }
    // Побочные эффекты канала.
    if (ch === 'whistle') this.emitWhistle(p, action);
    if (ch === 'shout') {
      sfx.shout();
      p.say(cond === 'now' ? 'Вперёд!' : 'Ждать сигнала!', 'warn');
      g.noise.emit({ pos: p.pos.clone(), radius: CHANNELS.shout.enemyRadius, kind: 'shout', reaction: 'investigate', muffled: true, source: p });
      g.effects.ring(p.pos, CHANNELS.shout.enemyRadius, 0xff8a5a);
    }
    if (ch === 'gesture') sfx.gesture();

    for (const i of recipients) {
      const bot = g.heroes[i];
      if (!bot || bot.isPlayer || bot.life !== 'ok') continue;
      g.stats.ordersGiven++;
      const chk = deliveryCheck(g.world, ch, p.eye(), bot.eye());
      if (!chk.ok) {
        g.stats.ordersFailed++;
        bot.say('?', 'fail', 2.5);
        sfx.fail();
        g.hud.toast(`${bot.def.title}: ${chk.reason}`, 'bad', 3);
        continue;
      }
      const order: Order = { action, point: target.point.clone(), target: target.enemy, issuer: p, channel: ch };
      if (cond === 'now') g.bots.give(bot, order);
      else g.bots.addTrigger(bot, { cond, zone: cond === 'zone' ? this.activeZone() : null, order });
    }
  }

  /** Проверка входа героев в зоны — для триггеров «когда я войду в зону». */
  updateZones() {
    const g = this.game;
    for (const z of [...this.zones]) {
      for (const h of g.heroes) {
        if (h.life !== 'ok') continue;
        if (Math.hypot(h.pos.x - z.pos.x, h.pos.z - z.pos.z) < z.radius) {
          if (g.bots.onZoneEntered(h, z)) {
            z.used = true;
            this.removeZone(z);
            break;
          }
        }
      }
    }
  }
}

export function zoneName(z: Zone) { return String.fromCharCode(64 + ((z.id - 1) % 26) + 1); }
export function condLabel(c: TriggerCond) { return CONDS.find((x) => x.id === c)!.short; }
