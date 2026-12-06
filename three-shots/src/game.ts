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
  playerIndex = 0;
  /** Игровое время (с замедлением) и реальное время миссии. */
  time = 0;
  realTime = 0;
  /** Множитель времени: 1 — норма; меньше — замедление. */
  timeScale = 1;
  running = false;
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

    this.bots = new BotSystem(this);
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
    if (this.running) this.update(realDt);
    this.render(realDt);
    this.input.endFrame();
  }

  private update(realDt: number) {
    const inp = this.input;
    this.realTime += realDt;

    if (inp.wasPressed('hints')) this.hud.hints.classList.toggle('hidden');
    this.planning.updateInput(realDt);
    if (!this.planning.active) {
      if (inp.wasPressed('hero1')) this.switchTo(0);
      if (inp.wasPressed('hero2')) this.switchTo(1);
      if (inp.wasPressed('hero3')) this.switchTo(2);
      if (inp.wasPressed('shoulder')) this.tpc.shoulder *= -1;
      if (inp.pointerLocked) this.tpc.look(inp.look.dx, inp.look.dy);
    }

    this.timeScale = this.planning.active ? 0.05 : 1;
    const dt = realDt * this.timeScale;
    this.time += dt;

    if (!this.planning.active) updatePlayer(this, this.player, dt);
    else { this.player.speed = 0; this.player.noise = 0; }
    this.bots.update(dt);

    for (const h of this.heroes) h.syncModel(dt);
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
    this.hud.info.textContent = `${Math.round(this.fps)} FPS`;
    this.hud.beginLabels();
    this.bots.drawLabels();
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
