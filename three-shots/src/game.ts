// Главный объект игры: сцена, мир, сущности, системы и игровой цикл.
import * as THREE from 'three';
import { Input, KeyboardMouseProvider } from './core/input';
import { ThirdPersonCamera } from './core/camera';
import { sfx } from './core/audio';
import { World } from './world/collision';
import { NavGrid } from './world/nav';
import { buildTown, type TownData } from './world/town';
import { Hero } from './entities/hero';
import { updatePlayer } from './systems/player';
import { Hud } from './ui/hud';
import { BotSystem } from './systems/bots';
import { PlanningMode } from './systems/planning';
import type { HeroDef } from './data/heroes';
import { EnemySystem } from './systems/enemies';
import { Enemy, DIFFICULTY } from './entities/enemy';
import { Prisoner } from './entities/prisoner';
import { NoiseSystem } from './systems/noise';
import { Effects } from './systems/effects';
import { traceShot } from './systems/combat';
import { OrderController, zoneName } from './systems/orders';
import { AbilitySystem } from './systems/abilities';
import { heroShoot, heroMelee, heroInteract, interactionHint } from './systems/actions';
import type { Character } from './entities/character';
import { dist } from './entities/character';

export type HeroEventKind = 'shot' | 'damaged' | 'downed' | 'whistle' | 'zone' | 'melee' | 'revive';

export interface Stats {
  kills: number; stuns: number; alarms: number; bodiesFound: number;
  shotsFired: number; ordersGiven: number; ordersFailed: number; refusals: number;
}

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly tpc: ThirdPersonCamera;
  readonly world = new World();
  readonly nav: NavGrid;
  readonly town: TownData;
  readonly input = new Input();
  readonly kbm: KeyboardMouseProvider;
  readonly hud = new Hud();
  readonly heroes: Hero[] = [];
  readonly bots: BotSystem;
  readonly planning: PlanningMode;
  readonly enemySys: EnemySystem;
  readonly noise = new NoiseSystem();
  readonly effects: Effects;
  readonly orders: OrderController;
  readonly abilities: AbilitySystem;
  readonly prisoner: Prisoner;
  stats: Stats = { kills: 0, stuns: 0, alarms: 0, bodiesFound: 0, shotsFired: 0, ordersGiven: 0, ordersFailed: 0, refusals: 0 };
  /** Глобальная тревога: время начала (или -1). */
  alarmSince = -1;
  private executionWarned = false;
  /** Лимит поисков пути за кадр. */
  pathBudget = 6;
  private autoSwitchAt = -1;
  playerIndex = 0;
  /** Игровое время (с замедлением) и реальное время миссии. */
  time = 0;
  realTime = 0;
  /** Множитель времени: 1 — норма; меньше — замедление. */
  timeScale = 1;
  running = false;
  paused = false;
  ended = false;
  maxAlarm: 0 | 1 | 2 | 3 = 0;
  onEnd: ((won: boolean, reason: string) => void) | null = null;
  private sun: THREE.DirectionalLight;
  private lastFrame = performance.now();
  private fpsAcc = 0;
  private fpsFrames = 0;
  fps = 60;

  constructor(readonly canvas: HTMLCanvasElement, squad: HeroDef[]) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 400);
    this.tpc = new ThirdPersonCamera(this.camera);
    this.kbm = new KeyboardMouseProvider(this.input, canvas);

    // Закат: низкое оранжевое солнце с запада, синевато-фиолетовое небо.
    this.scene.fog = new THREE.Fog(0xd9875a, 70, 240);
    this.scene.add(makeSky());
    this.scene.add(new THREE.HemisphereLight(0x9aa2e6, 0x8a5a3a, 1.35));
    this.sun = new THREE.DirectionalLight(0xffa860, 2.3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 200;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    this.town = buildTown(this.scene, this.world);
    const b = this.town.bounds;
    this.nav = new NavGrid(b.minX, b.minZ, b.maxX, b.maxZ, 1);
    this.nav.bake(this.world, 0.45);

    squad.forEach((def, i) => {
      const h = new Hero(def, this.scene);
      const s = this.town.spawn[i];
      h.pos.set(s.x, 0, s.z);
      h.yaw = Math.PI / 2;
      this.heroes.push(h);
    });
    this.heroes[0].isPlayer = true;

    this.effects = new Effects(this.scene);
    this.enemySys = new EnemySystem(this);
    this.prisoner = new Prisoner(this.scene, this.town.prisoner.x, this.town.prisoner.z);
    this.bots = new BotSystem(this);
    this.orders = new OrderController(this);
    this.abilities = new AbilitySystem(this);
    this.planning = new PlanningMode(this);
    this.hud.buildPortraits(this);
    this.hud.objective.innerHTML = '<b>Цель:</b> освободить пленника на складе и уйти через мост на восток.';

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  get player(): Hero { return this.heroes[this.playerIndex]; }
  get enemies(): Enemy[] { return this.enemySys.list; }

  *allCharacters(): Iterable<Character> {
    yield* this.heroes;
    yield* this.enemySys.list;
    yield this.prisoner;
  }

  /** События героя — для триггер-приказов (этап 5). */
  heroEvent(kind: HeroEventKind, h: Hero) {
    if (kind === 'shot') this.stats.shotsFired++;
    this.bots.onHeroEvent(kind, h);
  }

  /** Нанести урон персонажу. */
  damage(c: Character, amount: number, source: Character | null, silent = false) {
    if (c.life === 'dead') return;
    if (c instanceof Enemy) {
      if (c.life !== 'ok') { c.life = 'dead'; return; }
      c.hp -= amount;
      if (c.hp <= 0) {
        c.life = 'dead';
        c.carrying = null;
        if (source && source.team === 'hero' && !silent && amount < 999) this.stats.kills++;
      } else if (source && source.team === 'hero') {
        c.enterCombat(this, source as Hero, true);
      }
      return;
    }
    if (c instanceof Hero) {
      if (c.life === 'downed') { c.life = 'dead'; this.onHeroDead(c); return; }
      c.hp -= amount;
      this.heroEvent('damaged', c);
      if (c.isPlayer) this.flashDamage();
      if (c.hp <= 0) {
        c.hp = 0;
        c.life = 'downed';
        c.downedTimer = 30;
        c.cover = null;
        if (c.carrying) { c.carrying.carriedBy = null; c.carrying = null; }
        this.hud.toast(`${c.def.name} ранен(а)! Поднимите за 30 с`, 'bad', 4);
        this.heroEvent('downed', c);
        if (c.isPlayer) this.autoSwitchAt = this.time + 1.5;
      }
      return;
    }
    if (c === this.prisoner) {
      c.hp -= amount;
      if (c.hp <= 0) { c.life = 'dead'; this.onPrisonerDead(); }
    }
  }

  private flashDamage() {
    document.body.animate([{ boxShadow: 'inset 0 0 120px #ff0000' }, { boxShadow: 'inset 0 0 0 transparent' }], { duration: 400 });
  }

  onHeroDead(h: Hero) {
    this.hud.toast(`${h.def.name} погиб(ла)`, 'bad', 4);
    if (h.isPlayer) this.autoSwitchAt = this.time + 1;
    this.bots.onHeroDead(h);
  }
  onPrisonerDead() {
    this.hud.toast('Пленник погиб', 'bad', 5);
  }

  /** Выстрел бандита по герою. */
  enemyShoot(e: Enemy, t: Hero) {
    const from = e.eye();
    const aim = t.chest();
    if (this.world.segmentBlocked(from, aim)) return;
    const d = dist(e.pos, t.pos);
    let p = Math.max(0.12, Math.min(0.62, 0.62 - d * 0.013));
    if (t.crouched) p *= 0.75;
    if (t.speed > 4) p *= 0.75;
    if (t.cover) p *= t.cover.low ? 0.6 : 0.8;
    const hit = Math.random() < p;
    const end = hit ? aim : { x: aim.x + (Math.random() - 0.5) * 2.5, y: aim.y + (Math.random() - 0.3) * 1.5, z: aim.z + (Math.random() - 0.5) * 2.5 };
    this.effects.tracer(from, end, 0xffb07a);
    this.effects.flash(from, 0xffb07a, 0.2);
    sfx.shot();
    if (hit) this.damage(t, DIFFICULTY.damage, e);
    this.noise.emit({ pos: e.pos.clone(), radius: 40, kind: 'shot', reaction: 'alarm', muffled: true, source: e });
  }

  /** Бандит поднял тревогу. */
  onEnemyAlarm(e: Enemy, h: Hero, spotted: boolean) {
    if (this.alarmSince < 0) {
      this.alarmSince = this.time;
      this.stats.alarms++;
      sfx.alert();
      this.hud.toast(spotted ? `ТРЕВОГА! ${h.def.name} замечен(а): ${e.name}` : 'ТРЕВОГА!', 'bad', 4);
      this.bots.onAlarm(h);
    }
  }

  prisonerInteractable(h: Hero): boolean {
    return this.prisoner.tied && this.prisoner.life === 'ok' && dist(h.pos, this.prisoner.pos) < 1.8;
  }
  freePrisoner(h: Hero) {
    this.prisoner.tied = false;
    this.prisoner.leader = h;
    this.prisoner.crouched = false;
    this.prisoner.say('Спасибо! Уходим!', 'ok');
    this.hud.toast('Пленник свободен — ведите его через мост на восток', 'ok', 5);
    sfx.confirm();
  }

  start() {
    this.running = true;
    this.lastFrame = performance.now();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /** Переключить управление на героя i (остальные становятся ботами). */
  switchTo(i: number) {
    const h = this.heroes[i];
    if (!h || i === this.playerIndex || h.life === 'dead') return;
    const old = this.player;
    old.isPlayer = false;
    old.aiming = false;
    this.playerIndex = i;
    h.isPlayer = true;
    this.bots.onControlChanged(old, h);
    this.abilities.cancelModes();
    this.tpc.yaw = h.yaw;
    sfx.click();
    this.hud.toast(`Управление: ${h.def.title} — ${h.def.name}`);
  }

  onPortraitClick(i: number) {
    if (this.planning.active) this.planning.select(i);
  }

  private frame() {
    const now = performance.now();
    const realDt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.fpsAcc += realDt; this.fpsFrames++;
    if (this.fpsAcc > 0.5) { this.fps = this.fpsFrames / this.fpsAcc; this.fpsAcc = 0; this.fpsFrames = 0; }
    if (this.running && !this.paused) this.update(realDt);
    this.render(realDt);
    this.input.endFrame();
  }

  private update(realDt: number) {
    const inp = this.input;
    this.realTime += realDt;

    if (inp.wasPressed('hints')) this.hud.hints.classList.toggle('hidden');
    this.planning.updateInput(realDt);
    if (!this.planning.active) this.orders.update();
    if (!this.planning.active && !this.orders.capturing) {
      if (inp.wasPressed('hero1')) this.switchTo(0);
      if (inp.wasPressed('hero2')) this.switchTo(1);
      if (inp.wasPressed('hero3')) this.switchTo(2);
      if (inp.wasPressed('shoulder')) this.tpc.shoulder *= -1;
      if (inp.pointerLocked) this.tpc.look(inp.look.dx, inp.look.dy);
    }

    this.timeScale = this.planning.active ? 0.05 : this.abilities.timeScale();
    const dt = realDt * this.timeScale;
    this.time += dt;
    this.pathBudget = 6;

    if (!this.planning.active) {
      updatePlayer(this, this.player, dt);
      this.updatePlayerActions();
    } else { this.player.speed = 0; this.player.noise = 0; }
    this.bots.update(dt);
    this.prisoner.update(this, dt);
    this.abilities.update(dt, realDt);
    this.orders.updateZones();
    this.enemySys.update(dt);
    this.noise.clear();
    this.separate();
    this.updateHeroesLife(dt);
    this.updateAlarm();

    for (const c of this.allCharacters()) c.syncModel(dt);
    this.effects.update(realDt);
    this.checkMission();
  }

  /** Цель, победа, провал. */
  private checkMission() {
    if (this.ended) return;
    this.maxAlarm = Math.max(this.maxAlarm, this.enemySys.alarmLevel()) as 0 | 1 | 2 | 3;
    const pr = this.prisoner;
    const ex = this.town.exit;
    const inExit = (c: Character) => c.pos.x > ex.minX && c.pos.x < ex.maxX && c.pos.z > ex.minZ && c.pos.z < ex.maxZ;
    if (pr.life === 'dead') return this.end(false, 'Пленник погиб.');
    if (this.heroes.every((h) => h.life === 'dead')) return this.end(false, 'Погибли все три героя.');
    if (this.heroes.every((h) => h.life !== 'ok')) return this.end(false, 'Все герои выведены из строя — поднять некому.');
    const obj = pr.tied
      ? '<b>Цель:</b> освободить пленника на складе (подойти, E).'
      : '<b>Цель:</b> увести пленника через мост — к голубому кольцу на востоке.';
    if (this.hud.objective.innerHTML !== obj) this.hud.objective.innerHTML = obj;
    if (!pr.tied && inExit(pr) && this.heroes.some((h) => h.life === 'ok' && inExit(h))) {
      this.end(true, 'Пленник спасён, отряд ушёл за мост.');
    }
  }

  private end(won: boolean, reason: string) {
    this.ended = true;
    this.planning.exit();
    this.abilities.cancelModes();
    this.orders.radial.cancel();
    if (won) sfx.win(); else sfx.lose();
    setTimeout(() => {
      this.running = false;
      this.kbm.unlock();
      this.onEnd?.(won, reason);
    }, won ? 600 : 1800);
  }

  private updatePlayerActions() {
    const inp = this.input, p = this.player;
    if (!p.active || this.orders.capturing) return;
    if (this.abilities.playerInput()) return;
    if (inp.wasPressed('fire')) {
      const aimPt = this.aimPoint();
      heroShoot(this, p, aimPt);
    }
    if (inp.wasPressed('melee')) heroMelee(this, p, 'kill');
    if (inp.wasPressed('stun')) heroMelee(this, p, 'stun');
    if (inp.wasPressed('interact')) heroInteract(this, p);
  }

  /** Точка, на которую смотрит прицел (центр экрана). */
  aimPoint(range = 200): THREE.Vector3 {
    const o = this.camera.position;
    const d = new THREE.Vector3();
    this.camera.getWorldDirection(d);
    return traceShot(this, o, d, range, this.player).point;
  }

  /** Раздвигаем персонажей, чтобы не стояли друг в друге. */
  private separate() {
    const list: Character[] = [];
    for (const c of this.allCharacters()) if (c.life === 'ok' && !c.carriedBy && c.pos.y < 1) list.push(c);
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 0.49 || d2 < 1e-6) continue;
        const d = Math.sqrt(d2), push = (0.7 - d) / 2;
        a.pos.x -= (dx / d) * push; a.pos.z -= (dz / d) * push;
        b.pos.x += (dx / d) * push; b.pos.z += (dz / d) * push;
        this.world.resolveCircle(a.pos, a.radius);
        this.world.resolveCircle(b.pos, b.radius);
      }
  }

  private updateHeroesLife(dt: number) {
    for (const h of this.heroes) {
      if (h.life === 'downed') {
        h.downedTimer -= dt;
        if (h.downedTimer <= 0) { h.life = 'dead'; this.onHeroDead(h); }
      }
    }
    if (this.autoSwitchAt > 0 && this.time > this.autoSwitchAt) {
      this.autoSwitchAt = -1;
      if (this.player.life !== 'ok') {
        const i = this.heroes.findIndex((h) => h.life === 'ok');
        if (i >= 0) this.switchTo(i);
      }
    }
  }

  private updateAlarm() {
    const lv = this.enemySys.alarmLevel();
    if (lv < 3 && this.alarmSince >= 0) { this.alarmSince = -1; this.executionWarned = false; }
    // При затянувшейся тревоге тюремщик идёт к пленнику.
    if (lv === 3 && this.alarmSince >= 0 && this.prisoner.tied && this.prisoner.life === 'ok' && this.time - this.alarmSince > 8) {
      const g = this.enemies.find((e) => e.spawn.prisonerGuard && e.active && !e.trapped);
      if (g && !g.executing) {
        g.executing = true;
        if (!this.executionWarned) { this.executionWarned = true; this.hud.toast('Тюремщик идёт к пленнику! Спешите!', 'bad', 5); }
      }
    }
  }

  private render(realDt: number) {
    const p = this.player;
    this.tpc.update(realDt, p, this.world, p.aiming, this.planning.active);
    // Тени следуют за героем.
    this.sun.position.set(p.pos.x - 60, 32, p.pos.z + 22);
    this.sun.target.position.set(p.pos.x, 0, p.pos.z);
    // Прячем крышу склада, когда герой внутри.
    for (const r of this.town.roofs) {
      const inside = p.pos.x > r.minX && p.pos.x < r.maxX && p.pos.z > r.minZ && p.pos.z < r.maxZ;
      r.mesh.visible = !inside || this.planning.active;
      if (this.planning.active && inside) r.mesh.visible = false;
    }
    this.canvas.classList.toggle('planning', this.planning.active);
    this.hud.crosshair.className = this.planning.active ? 'hidden' : p.aiming ? '' : 'small';
    this.hud.setNoise(p.noise);
    this.hud.updatePortraits(this);
    const pl = this.planning;
    const tab = pl.active ? 'идёт' : pl.cooldown > 0 ? `${Math.ceil(pl.cooldown)} с` : this.enemySys.playerDetected() ? 'недоступно' : 'готово';
    this.hud.info.textContent = `«Затаив дыхание» [Tab]: ${tab} · ${Math.round(this.fps)} FPS`;
    const inspect = this.planning.active || this.input.isDown('inspect');
    this.enemySys.drawCones(inspect);
    this.bots.drawPlanLines(this.planning.active);
    const lv = this.enemySys.alarmLevel();
    this.hud.setAlarm(lv);
    this.hud.prompt.textContent = this.planning.active ? '' : interactionHint(this, p);
    this.hud.beginLabels();
    this.abilities.drawLabels();
    this.enemySys.drawLabels(inspect);
    this.bots.drawLabels();
    for (const z of this.orders.zones)
      this.hud.label(this, new THREE.Vector3(z.pos.x, 1.2, z.pos.z), 0, `Зона ${zoneName(z)}`, 'wait');
    if (this.prisoner.tied && this.prisoner.life === 'ok' && (inspect || dist(p.pos, this.prisoner.pos) < 12))
      this.hud.label(this, this.prisoner, 1.6, 'Пленник', 'ok');
    this.hud.endLabels();
    this.renderer.render(this.scene, this.camera);
  }
}

function makeSky(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(300, 24, 12);
  const top = new THREE.Color(0x2c3570), mid = new THREE.Color(0xc0607a), hor = new THREE.Color(0xffa04a);
  const pos = geo.getAttribute('position');
  const colors: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 300;
    if (y > 0.25) c.copy(mid).lerp(top, Math.min(1, (y - 0.25) / 0.6));
    else c.copy(hor).lerp(mid, Math.max(0, y / 0.25));
    // Ярче на западе, где солнце.
    const west = Math.max(0, -pos.getX(i) / 300);
    c.lerp(new THREE.Color(0xffc070), west * Math.max(0, 0.4 - Math.abs(y)) * 1.2);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(14, 24), new THREE.MeshBasicMaterial({ color: 0xffd9a0, fog: false }));
  sunDisc.position.set(-280, 30, 40);
  sunDisc.lookAt(0, 0, 0);
  m.add(sunDisc);
  m.renderOrder = -1;
  return m;
}
