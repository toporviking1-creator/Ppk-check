// Городок из примитивов: салун, конюшня, водонапорная башня, мост через овраг, склад.
// Здесь же — игровые точки миссии: старт, маршруты патрулей, посты, пленник, выход.
import * as THREE from 'three';
import { World, makeBox, type Box } from './collision';
import type { P2 } from './nav';

export interface EnemySpawn {
  name: string;
  route?: P2[];
  pos?: P2;
  y?: number;
  yaw?: number;
  viewRange?: number;
  /** Охраняет пленника: при тревоге идёт его убить. */
  prisonerGuard?: boolean;
  /** Сдвиг по фазе маршрута (0..1). */
  phase?: number;
}

export interface TownData {
  spawn: P2[];
  enemies: EnemySpawn[];
  prisoner: P2;
  exit: { minX: number; maxX: number; minZ: number; maxZ: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Крыши, которые прячем, когда герой внутри здания. */
  roofs: { mesh: THREE.Object3D; minX: number; maxX: number; minZ: number; maxZ: number }[];
  /** Пол-точки, куда можно навести прицел (земля). */
  groundMeshes: THREE.Object3D[];
}

const M = {
  ground: new THREE.MeshLambertMaterial({ color: 0xd2a571 }),
  street: new THREE.MeshLambertMaterial({ color: 0xa97a4a }),
  wood: new THREE.MeshLambertMaterial({ color: 0x8a5a33 }),
  woodDark: new THREE.MeshLambertMaterial({ color: 0x5e3b22 }),
  woodLight: new THREE.MeshLambertMaterial({ color: 0xb07a45 }),
  plank: new THREE.MeshLambertMaterial({ color: 0x9c6a3c }),
  red: new THREE.MeshLambertMaterial({ color: 0x8e3b2a }),
  roof: new THREE.MeshLambertMaterial({ color: 0x4c3426 }),
  rock: new THREE.MeshLambertMaterial({ color: 0x9a6a4a }),
  cliff: new THREE.MeshLambertMaterial({ color: 0xa06a48 }),
  dark: new THREE.MeshLambertMaterial({ color: 0x2a1a10 }),
  water: new THREE.MeshLambertMaterial({ color: 0x35607a }),
  cactus: new THREE.MeshLambertMaterial({ color: 0x5f7d3a }),
  metal: new THREE.MeshLambertMaterial({ color: 0x6b6b70 }),
  window: new THREE.MeshBasicMaterial({ color: 0xffc56e }),
  sign: new THREE.MeshLambertMaterial({ color: 0xe0c48a }),
};

export function buildTown(scene: THREE.Scene, world: World): TownData {
  const roofs: TownData['roofs'] = [];
  const groundMeshes: THREE.Object3D[] = [];

  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, cast = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = cast;
    m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  /** Визуальная коробка + коллайдер. */
  const block = (x0: number, z0: number, x1: number, z1: number, h: number, mat: THREE.Material,
    opts: Parameters<typeof makeBox>[5] = {}, collide = true): Box | null => {
    const y0 = opts.y0 ?? 0;
    mesh(new THREE.BoxGeometry(Math.abs(x1 - x0), h, Math.abs(z1 - z0)), mat, (x0 + x1) / 2, y0 + h / 2, (z0 + z1) / 2);
    return collide ? world.add(makeBox(x0, z0, x1, z1, h, opts)) : null;
  };
  const invisible = (x0: number, z0: number, x1: number, z1: number, h: number, opts: Parameters<typeof makeBox>[5] = {}) =>
    world.add(makeBox(x0, z0, x1, z1, h, opts));

  // --- Земля (разрезана оврагом x∈[42,50]) ---
  const g1 = mesh(new THREE.PlaneGeometry(130, 120), M.ground, -23, 0, 0, false);
  g1.rotation.x = -Math.PI / 2;
  const g2 = mesh(new THREE.PlaneGeometry(40, 120), M.ground, 70, 0, 0, false);
  g2.rotation.x = -Math.PI / 2;
  const st = mesh(new THREE.PlaneGeometry(108, 9), M.street, -12, 0.01, 0, false);
  st.rotation.x = -Math.PI / 2;
  const st2 = mesh(new THREE.PlaneGeometry(30, 6), M.street, 65, 0.01, 0, false);
  st2.rotation.x = -Math.PI / 2;
  groundMeshes.push(g1, g2, st, st2);

  // --- Овраг ---
  const rw1 = mesh(new THREE.PlaneGeometry(120, 16), M.cliff, 42, -8, 0, false);
  rw1.rotation.y = Math.PI / 2;
  const rw2 = mesh(new THREE.PlaneGeometry(120, 16), M.cliff, 50, -8, 0, false);
  rw2.rotation.y = -Math.PI / 2;
  const river = mesh(new THREE.PlaneGeometry(8, 120), M.water, 46, -14, 0, false);
  river.rotation.x = -Math.PI / 2;
  invisible(42, -60, 50, -2.6, 1.2, { blocksSight: false, cover: false });
  invisible(42, 2.6, 50, 60, 1.2, { blocksSight: false, cover: false });

  // --- Мост ---
  block(41, -2.6, 51, 2.6, 0.3, M.plank, { y0: -0.3 }, false);
  for (const z of [-2.5, 2.5]) {
    block(41, z - 0.1, 51, z + 0.1, 0.9, M.woodDark, { blocksSight: false, cover: false });
    for (let x = 41; x <= 51; x += 2.5) block(x - 0.15, z - 0.15, x + 0.15, z + 0.15, 1.1, M.woodDark, {}, false);
  }
  for (const z of [-2, 2]) block(45.6, z - 0.3, 46.4, z + 0.3, 14, M.woodDark, { y0: -14.3 }, false);

  // --- Края карты: скалы ---
  const B = { minX: -75, maxX: 78, minZ: -42, maxZ: 42 };
  invisible(B.minX - 2, B.minZ - 2, B.maxX + 2, B.minZ, 10, { cover: false });
  invisible(B.minX - 2, B.maxZ, B.maxX + 2, B.maxZ + 2, 10, { cover: false });
  invisible(B.minX - 2, B.minZ, B.minX, B.maxZ, 10, { cover: false });
  invisible(B.maxX, B.minZ, B.maxX + 2, B.maxZ, 10, { cover: false });
  const rnd = mulberry(7);
  for (let i = 0; i < 60; i++) {
    const t = i / 60;
    const side = i % 4;
    const h = 6 + rnd() * 10, s = 6 + rnd() * 8;
    let x = 0, z = 0;
    if (side === 0) { x = B.minX + t * (B.maxX - B.minX) * 4 % (B.maxX - B.minX); z = B.minZ - 3 - rnd() * 3; }
    if (side === 1) { x = B.minX + t * (B.maxX - B.minX) * 4 % (B.maxX - B.minX); z = B.maxZ + 3 + rnd() * 3; }
    if (side === 2) { z = B.minZ + t * (B.maxZ - B.minZ) * 4 % (B.maxZ - B.minZ); x = B.minX - 3 - rnd() * 3; }
    if (side === 3) { z = B.minZ + t * (B.maxZ - B.minZ) * 4 % (B.maxZ - B.minZ); x = B.maxX + 3 + rnd() * 3; }
    if (x > 40 && x < 52) continue;
    const r = mesh(new THREE.BoxGeometry(s, h, s * 0.8), M.cliff, x, h / 2 - 1, z, false);
    r.rotation.y = rnd() * Math.PI;
  }

  // --- Здания ---
  const building = (x0: number, z0: number, x1: number, z1: number, h: number, mat: THREE.Material, front: 'n' | 's' | 'e' | 'w', sign?: string) => {
    block(x0, z0, x1, z1, h, mat, { wall: true });
    // Крыша-козырёк
    block(x0 - 0.3, z0 - 0.3, x1 + 0.3, z1 + 0.3, 0.3, M.roof, { y0: h }, false);
    // Окна и дверь на фасаде
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const w = front === 'n' || front === 's' ? x1 - x0 : z1 - z0;
    const fz = front === 's' ? z1 + 0.03 : front === 'n' ? z0 - 0.03 : 0;
    const fx = front === 'e' ? x1 + 0.03 : front === 'w' ? x0 - 0.03 : 0;
    const winGeo = new THREE.PlaneGeometry(1.0, 0.9);
    const doorGeo = new THREE.PlaneGeometry(1.4, 2.3);
    const place = (geo: THREE.BufferGeometry, mat: THREE.Material, along: number, y: number) => {
      const m = new THREE.Mesh(geo, mat);
      if (front === 's' || front === 'n') { m.position.set(cx + along, y, fz); m.rotation.y = front === 's' ? 0 : Math.PI; }
      else { m.position.set(fx, y, cz + along); m.rotation.y = front === 'e' ? Math.PI / 2 : -Math.PI / 2; }
      scene.add(m);
    };
    place(doorGeo, M.dark, 0, 1.15);
    for (let a = -w / 2 + 2; a < w / 2 - 1.5; a += 3) if (Math.abs(a) > 1.5) {
      place(winGeo, M.window, a, 1.7);
      if (h > 6) place(winGeo, M.window, a, 4.6);
    }
    if (sign) {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 96;
      const g = c.getContext('2d')!;
      g.fillStyle = '#e8d3a0'; g.fillRect(0, 0, 512, 96);
      g.strokeStyle = '#3a2412'; g.lineWidth = 8; g.strokeRect(4, 4, 504, 88);
      g.fillStyle = '#3a2412'; g.font = 'bold 60px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(sign, 256, 52);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sm = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(w - 1, 8), 1.5), new THREE.MeshBasicMaterial({ map: tex }));
      const y = Math.min(h - 1, 4.2);
      if (front === 's' || front === 'n') { sm.position.set(cx, y, fz + (front === 's' ? 0.02 : -0.02)); sm.rotation.y = front === 's' ? 0 : Math.PI; }
      else { sm.position.set(fx + (front === 'e' ? 0.02 : -0.02), y, cz); sm.rotation.y = front === 'e' ? Math.PI / 2 : -Math.PI / 2; }
      scene.add(sm);
    }
  };
  /** Крыльцо-навес с перилами вдоль фасада (визуально, столбы — препятствия). */
  const porch = (x0: number, x1: number, z: number, depth: number, h: number) => {
    block(x0, z, x1, z + depth, 0.25, M.plank, {}, false);
    block(x0, z, x1, z + depth, 0.2, M.roof, { y0: h }, false);
    for (let x = x0 + 0.2; x <= x1; x += (x1 - x0 - 0.4) / 4) block(x - 0.12, z + depth - 0.3, x + 0.12, z + depth - 0.06, h, M.woodDark, { cover: false });
  };

  building(-34, -24, -18, -10, 7.5, M.red, 's', 'SALOON');
  porch(-34, -18, -10, 3, 3.2);
  building(-12, -22, -2, -12, 5, M.wood, 's', 'STORE');
  building(-52, -20, -42, -11, 4.5, M.woodLight, 's', 'SHERIFF');
  building(20, -24, 32, -12, 6, M.woodLight, 's', 'HOTEL');
  building(-36, 10, -20, 22, 5.5, M.woodDark, 'n', 'STABLE');
  building(-8, 11, 4, 20, 4.5, M.wood, 'n');
  building(-60, 9, -52, 17, 4, M.woodLight, 'n');

  // Загон у конюшни: низкий забор с проходом
  const fence = (x0: number, z0: number, x1: number, z1: number) => block(x0, z0, x1, z1, 1.1, M.woodLight, { blocksSight: false });
  fence(-18, 10, -9, 10.2);
  fence(-18, 22, -8, 22.2);
  fence(-8.2, 13.5, -8, 22.2);
  fence(-18, 10, -17.8, 22);

  // --- Водонапорная башня ---
  for (const [dx, dz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]])
    block(2 + dx - 0.2, -18 + dz - 0.2, 2 + dx + 0.2, -18 + dz + 0.2, 7, M.woodDark, { cover: false });
  block(-0.5, -20.5, 4.5, -15.5, 0.25, M.plank, { y0: 7, blocksMove: false }, false);
  const tank = mesh(new THREE.CylinderGeometry(2.2, 2.2, 3.2, 12), M.wood, 2, 8.9, -18.6);
  tank.castShadow = true;
  world.add(makeBox(-0.2, -20.8, 4.2, -16.6, 3.2, { y0: 7.3, blocksMove: false }));
  mesh(new THREE.ConeGeometry(2.5, 1.2, 12), M.roof, 2, 11.1, -18.6);

  // --- Склад (внутрь можно войти: дверь на западе и боковая на севере) ---
  const WX0 = 16, WX1 = 34, WZ0 = 8, WZ1 = 24, WH = 5, T = 0.4;
  const wall = (x0: number, z0: number, x1: number, z1: number) => block(x0, z0, x1, z1, WH, M.woodDark, { wall: true });
  wall(WX0, WZ0, WX0 + T, 13.5); wall(WX0, 18.5, WX0 + T, WZ1);           // запад, проём z∈[13.5,18.5]
  wall(WX1 - T, WZ0, WX1, WZ1);                                              // восток
  wall(WX0, WZ1 - T, WX1, WZ1);                                              // юг
  wall(WX0, WZ0, 27.5, WZ0 + T); wall(30.5, WZ0, WX1, WZ0 + T);              // север, проём x∈[27.5,30.5]
  const roof = new THREE.Mesh(new THREE.BoxGeometry(WX1 - WX0 + 0.6, 0.35, WZ1 - WZ0 + 0.6), M.roof);
  roof.position.set((WX0 + WX1) / 2, WH + 0.17, (WZ0 + WZ1) / 2);
  roof.castShadow = true;
  scene.add(roof);
  roofs.push({ mesh: roof, minX: WX0, maxX: WX1, minZ: WZ0, maxZ: WZ1 });
  const roofBox = world.add(makeBox(WX0, WZ0, WX1, WZ1, 0.35, { y0: WH, blocksMove: false, tag: 'roof' }));
  void roofBox;
  // Вывеска склада
  block(15.6, 11, 15.9, 13, 1, M.sign, { y0: 3.2 }, false);
  // Ящики внутри склада
  for (const [x, z, s] of [[20, 10, 1.4], [22, 10, 1.4], [32, 11, 1.4], [32, 13, 1.4], [24.5, 15.2, 1.2], [21, 21.5, 1.4], [27, 21, 1.2], [32, 18, 1.4]] as const)
    crate(x, z, s);
  // Столб для пленника
  block(30.8, 19.8, 31.2, 20.2, 2.4, M.woodDark, { cover: false });

  // --- Укрытия на улицах ---
  function crate(x: number, z: number, s = 1.2) {
    block(x - s / 2, z - s / 2, x + s / 2, z + s / 2, 1.1, M.woodLight, { cover: true });
  }
  const barrel = (x: number, z: number) => {
    mesh(new THREE.CylinderGeometry(0.4, 0.4, 1.1, 10), M.wood, x, 0.55, z);
    world.add(makeBox(x - 0.4, z - 0.4, x + 0.4, z + 0.4, 1.1));
  };
  const wagon = (x: number, z: number, alongX: boolean) => {
    const [w, d] = alongX ? [4, 1.8] : [1.8, 4];
    block(x - w / 2, z - d / 2, x + w / 2, z + d / 2, 1.4, M.plank);
    const wg = new THREE.CylinderGeometry(0.6, 0.6, 0.15, 12);
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      const wm = mesh(wg, M.woodDark, x + (alongX ? s * 1.4 : t * 1.0), 0.6, z + (alongX ? t * 1.0 : s * 1.4));
      wm.rotation.set(Math.PI / 2, 0, alongX ? 0 : Math.PI / 2);
      if (!alongX) wm.rotation.set(0, 0, Math.PI / 2);
    }
  };
  const trough = (x: number, z: number) => block(x - 1.2, z - 0.4, x + 1.2, z + 0.4, 0.9, M.woodDark);

  wagon(-44, 4.5, true);
  wagon(-12, -6.5, true);
  wagon(10, 6, false);
  wagon(36, -8, true);
  [[-56, -4], [-36, 5.5], [-24, -6.2], [-6, 6], [4, -5.5], [14, -7], [24, 5], [30, -6], [38, 8], [37, -2.5]]
    .forEach(([x, z]) => crate(x, z));
  [[-55.2, -4], [-35, 6.4], [-16, -7], [6, -6], [13, 3.5], [26, 5.6], [36.5, 10]].forEach(([x, z]) => barrel(x, z));
  trough(-27, 8);
  trough(-46, -8);
  crate(-62, 3); crate(-60.8, 3); crate(-63, -5);
  // Камни и кактусы
  const rock = (x: number, z: number, s: number) => {
    const r = mesh(new THREE.DodecahedronGeometry(s), M.rock, x, s * 0.5, z);
    r.scale.y = 0.7;
    world.add(makeBox(x - s * 0.8, z - s * 0.8, x + s * 0.8, z + s * 0.8, s * 1.1));
  };
  rock(-66, 12, 1.5); rock(-68, -14, 2); rock(55, -10, 1.6); rock(62, 14, 1.8); rock(-30, 32, 2); rock(10, 32, 1.7);
  rock(10, -32, 1.8); rock(-40, -33, 2.2); rock(38, 30, 1.5); rock(54, 6, 1.2);
  const cactus = (x: number, z: number) => {
    mesh(new THREE.CylinderGeometry(0.25, 0.3, 2.6, 8), M.cactus, x, 1.3, z);
    const arm = mesh(new THREE.CylinderGeometry(0.15, 0.15, 1, 8), M.cactus, x + 0.45, 1.6, z);
    arm.rotation.z = 0.2;
    world.add(makeBox(x - 0.3, z - 0.3, x + 0.3, z + 0.3, 2.6, { cover: false }));
  };
  [[-64, 22], [-58, -28], [60, -22], [66, 26], [-14, 34], [28, -34], [-70, 0.5]].forEach(([x, z]) => cactus(x, z));

  // --- Маркер выхода за мостом ---
  const exit = { minX: 60, maxX: 74, minZ: -7, maxZ: 7 };
  const exitRing = new THREE.Mesh(new THREE.RingGeometry(5.5, 6.2, 40), new THREE.MeshBasicMaterial({ color: 0x6fe0ff, transparent: true, opacity: 0.6 }));
  exitRing.rotation.x = -Math.PI / 2;
  exitRing.position.set(67, 0.05, 0);
  scene.add(exitRing);

  // --- Бандиты (14): патрули и посты ---
  const enemies: EnemySpawn[] = [
    { name: 'Часовой на башне', pos: { x: 2, z: -15.9 }, y: 7.25, yaw: 0, viewRange: 34 },
    { name: 'Громила у салуна', pos: { x: -29, z: -8.6 }, yaw: 0.2 },
    { name: 'Картёжник у салуна', pos: { x: -22, z: -8.6 }, yaw: -0.3 },
    { name: 'Патруль улицы А', route: [{ x: -38, z: 2 }, { x: 8, z: 2 }, { x: 8, z: -2.5 }, { x: -38, z: -2.5 }], phase: 0 },
    { name: 'Патруль улицы Б', route: [{ x: -38, z: 2 }, { x: 8, z: 2 }, { x: 8, z: -2.5 }, { x: -38, z: -2.5 }], phase: 0.5 },
    { name: 'Патруль за салуном', route: [{ x: -38, z: -7 }, { x: -38, z: -28 }, { x: -14, z: -28 }, { x: -14, z: -7 }] },
    { name: 'Конюх', route: [{ x: -40, z: 7 }, { x: -40, z: 26 }, { x: -12, z: 26 }, { x: -12, z: 7.5 }], phase: 0.3 },
    { name: 'Сторож конюшни', pos: { x: -27, z: 8.6 }, yaw: Math.PI },
    { name: 'Обходчик склада', route: [{ x: 13.5, z: 5.5 }, { x: 37, z: 5.5 }, { x: 37, z: 27 }, { x: 13.5, z: 27 }], phase: 0.2 },
    { name: 'Охранник у двери', pos: { x: 14.4, z: 12.8 }, yaw: -Math.PI / 2 - 0.3 },
    { name: 'Охранник у двери', pos: { x: 14.4, z: 19.2 }, yaw: -Math.PI / 2 + 0.3 },
    { name: 'Тюремщик', route: [{ x: 19, z: 12.5 }, { x: 19, z: 19.5 }, { x: 27, z: 19 }, { x: 27, z: 12.5 }], prisonerGuard: true },
    { name: 'Постовой моста', pos: { x: 38.6, z: -4.2 }, yaw: -Math.PI / 2 - 0.4 },
    { name: 'Постовой моста', pos: { x: 39.5, z: 4.2 }, yaw: -Math.PI / 2 + 0.4 },
  ];

  return {
    spawn: [{ x: -68, z: -27 }, { x: -69.5, z: -25.3 }, { x: -69.5, z: -28.7 }],
    enemies,
    prisoner: { x: 30.2, z: 20 },
    exit,
    bounds: B,
    roofs,
    groundMeshes,
  };
}

/** Детерминированный ГПСЧ для раскладки декора. */
export function mulberry(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export { M as townMaterials };
