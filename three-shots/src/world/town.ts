// Городок на закате: салун, лавка, шериф, отель, конюшня, водонапорная башня, склад, мост через овраг.
// Визуал строится из процедурных PBR-материалов и сливается пакетами (Batch) ради телефона.
// Коллайдеры заданы отдельно и совпадают с раскладкой прототипа. Здесь же — игровые точки миссии.
import * as THREE from 'three';
import { World, makeBox, type Box } from './collision';
import type { P2 } from './nav';
import { Batch } from '../render/batch';
import * as T from '../render/textures';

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
  /** Кольцо выхода (анимируется). */
  exitMarker: THREE.Object3D;
}

type Mat = THREE.MeshStandardMaterial;

function std(tex: T.PbrTex | null, color: number, rough = 0.9, extra: THREE.MeshStandardMaterialParameters = {}): Mat {
  return new THREE.MeshStandardMaterial({
    color, roughness: rough, metalness: 0,
    map: tex?.map ?? null, normalMap: tex?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.9, 0.9),
    ...extra,
  });
}

function materials() {
  return {
    sand: std(T.sand(), 0xffffff, 0.97, { vertexColors: true }),
    road: std(T.dirtRoad(), 0xffffff, 0.96, { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    wallRed: std(T.planks('red', [150, 62, 45], 0.7), 0xffffff),
    wallWood: std(T.planks('wood', [146, 100, 62], 0.6), 0xffffff),
    wallLight: std(T.planks('light', [190, 156, 114], 0.8), 0xffffff),
    wallDark: std(T.planks('dark', [98, 68, 44], 0.5), 0xffffff),
    wallBlue: std(T.planks('blue', [96, 116, 124], 0.9), 0xffffff),
    wallGreen: std(T.planks('green', [92, 112, 80], 0.9), 0xffffff),
    trim: std(T.planks('trim', [72, 46, 28], 0.3, 4), 0xffffff, 0.85),
    trimWhite: std(T.planks('white', [214, 204, 184], 0.9, 4), 0xffffff, 0.85),
    deck: std(T.planks('deck', [128, 88, 54], 0.8, 8), 0xffffff),
    crate: std(T.planks('crate', [176, 134, 84], 0.5, 5), 0xffffff),
    door: std(T.planks('door', [84, 52, 30], 0.4, 5), 0xffffff, 0.8),
    shingle: std(T.shingles(), 0xffffff, 0.9),
    tin: std(T.tin(), 0xffffff, 0.55, { metalness: 0.45 }),
    rock: std(T.rock(), 0xffffff, 0.95),
    cloth: std(T.canvasCloth(), 0xf2e6cc, 0.95, { side: THREE.DoubleSide }),
    glassLit: new THREE.MeshStandardMaterial({ color: 0x3a2410, emissive: 0xffa040, emissiveIntensity: 1.6, roughness: 0.3 }),
    glassDark: new THREE.MeshStandardMaterial({ color: 0x14100c, roughness: 0.12, metalness: 0.3 }),
    lantern: new THREE.MeshStandardMaterial({ color: 0x302010, emissive: 0xffb060, emissiveIntensity: 3.2 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x3c3a38, roughness: 0.45, metalness: 0.8 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1a120c, roughness: 1 }),
    water: new THREE.MeshStandardMaterial({ color: 0x23404c, roughness: 0.06, metalness: 0.15 }),
    cactus: new THREE.MeshStandardMaterial({ color: 0x5d7a3e, roughness: 0.8 }),
    hay: new THREE.MeshStandardMaterial({ color: 0xc9a85a, roughness: 1 }),
  };
}

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function buildTown(scene: THREE.Scene, world: World): TownData {
  const roofs: TownData['roofs'] = [];
  const groundMeshes: THREE.Object3D[] = [];
  const M = materials();
  const bt = new Batch();
  const rnd = mulberry(7);
  const B = { minX: -75, maxX: 78, minZ: -42, maxZ: 42 };

  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  /** Визуальная коробка по углам (без коллайдера). */
  const vbox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: Mat, uv = 2.4, cast = true) =>
    bt.add(box(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)), mat,
      { pos: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], worldUV: uv, cast });
  const collider = (x0: number, z0: number, x1: number, z1: number, h: number, opts: Parameters<typeof makeBox>[5] = {}): Box =>
    world.add(makeBox(x0, z0, x1, z1, h, opts));

  // ---------- Рельеф ----------
  const terrainH = (x: number, z: number) => {
    const dx = Math.max(B.minX - x, x - B.maxX, 0), dz = Math.max(B.minZ - z, z - B.maxZ, 0);
    const d = Math.hypot(dx, dz);
    if (d <= 0) return 0;
    const n = Math.sin(x * 0.045 + 1.3) * Math.sin(z * 0.052) * 0.5 + Math.sin(x * 0.11 + z * 0.07) * 0.25 + 0.5;
    return smooth(0, 45, d) * (5 + 14 * n) + smooth(0, 6, d) * 0.6;
  };
  const groundPatch = (x0: number, x1: number) => {
    const w = x1 - x0, depth = 640;
    const g = new THREE.PlaneGeometry(w, depth, Math.ceil(w / 4), 160);
    g.rotateX(-Math.PI / 2);
    g.translate((x0 + x1) / 2, 0, 0);
    const p = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      p.setY(i, terrainH(x, z));
      uv.setXY(i, x / 7, z / 7);
      // крупные пятна цвета, чтобы скрыть повтор текстуры
      const v = 0.86 + 0.14 * (Math.sin(x * 0.07 + Math.cos(z * 0.05) * 2) * 0.5 + 0.5) - 0.06 * (Math.sin(z * 0.13 + x * 0.02) * 0.5 + 0.5);
      col[i * 3] = v * 1.02; col[i * 3 + 1] = v * 0.98; col[i * 3 + 2] = v * 0.94;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, M.sand);
    m.receiveShadow = true;
    scene.add(m);
    groundMeshes.push(m);
  };
  groundPatch(-330, 42);
  groundPatch(50, 330);

  // Дорога с мягкими краями (alpha по ширине).
  const roadAlpha = (() => {
    const c = document.createElement('canvas');
    c.width = 4; c.height = 64;
    const g = c.getContext('2d')!;
    const grd = g.createLinearGradient(0, 0, 0, 64);
    grd.addColorStop(0, '#000'); grd.addColorStop(0.18, '#fff'); grd.addColorStop(0.82, '#fff'); grd.addColorStop(1, '#000');
    g.fillStyle = grd; g.fillRect(0, 0, 4, 64);
    return new THREE.CanvasTexture(c);
  })();
  M.road.alphaMap = roadAlpha;
  const road = (x0: number, x1: number, width: number) => {
    const g = new THREE.PlaneGeometry(x1 - x0, width, Math.ceil((x1 - x0) / 6), 1);
    g.rotateX(-Math.PI / 2);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (x1 - x0) / 11, uv.getY(i));
    const m = new THREE.Mesh(g, M.road);
    m.position.set((x0 + x1) / 2, 0.02, 0);
    m.receiveShadow = true;
    m.renderOrder = 1;
    scene.add(m);
    groundMeshes.push(m);
  };
  road(-74, 42, 10);
  road(50, 120, 7);

  // ---------- Овраг ----------
  const ravineWall = (x: number, side: 1 | -1) => {
    const len = 640;
    const g = new THREE.PlaneGeometry(len, 18, 160, 10);
    const p = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), v = p.getY(i); // u вдоль оврага, v — высота (−9..9)
      const t = (v + 9) / 18; // 0 низ, 1 верх
      const z = -u * side;
      const top = terrainH(x - side * 0.01, z);
      const y = -16 + t * (16 + top);
      const bulge = (Math.sin(z * 0.31) * 0.5 + Math.sin(z * 0.9 + y * 0.5) * 0.25 + Math.sin(y * 1.3) * 0.2) * Math.sin(t * Math.PI) * 1.1;
      p.setXYZ(i, u, y, bulge);
      uv.setXY(i, z / 9, y / 9);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, M.rock);
    m.rotation.y = side === 1 ? Math.PI / 2 : -Math.PI / 2;
    m.position.set(x, 0, 0);
    m.receiveShadow = true;
    scene.add(m);
  };
  ravineWall(42, 1);
  ravineWall(50, -1);
  {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 640), M.sand);
    floor.rotation.x = -Math.PI / 2; floor.position.set(46, -15.6, 0);
    scene.add(floor);
    const river = new THREE.Mesh(new THREE.PlaneGeometry(5, 640), M.water);
    river.rotation.x = -Math.PI / 2; river.position.set(46, -15.3, 0);
    scene.add(river);
    for (let i = 0; i < 40; i++) {
      const z = (rnd() - 0.5) * 300, s = 0.6 + rnd() * 1.4;
      bt.add(rockGeo(s, rnd), M.rock, { pos: [rnd() < 0.5 ? 43.4 + rnd() : 47.6 + rnd(), -15.4, z], rot: [0, rnd() * 6, 0], scale: [1, 0.6, 1], cast: false, worldUV: 3 });
    }
  }
  collider(42, -60, 50, -2.6, 1.2, { blocksSight: false, cover: false });
  collider(42, 2.6, 50, 60, 1.2, { blocksSight: false, cover: false });

  // ---------- Мост ----------
  vbox(40.5, -0.3, -2.6, 51.5, 0, 2.6, M.deck, 2.0);
  for (const z of [-2.5, 2.5]) {
    collider(41, z - 0.1, 51, z + 0.1, 0.9, { blocksSight: false, cover: false });
    vbox(40.5, 0.82, z - 0.07, 51.5, 0.96, z + 0.07, M.trim, 2);
    vbox(40.5, 0.42, z - 0.05, 51.5, 0.52, z + 0.05, M.trim, 2);
    for (let x = 41; x <= 51; x += 2.5) vbox(x - 0.13, 0, z - 0.13, x + 0.13, 1.1, z + 0.13, M.trim, 1.5);
    // фермы под настилом
    for (let x = 41; x < 51; x += 2.5) {
      const len = Math.hypot(2.5, 1.6);
      bt.add(box(len, 0.16, 0.16), M.trim, { pos: [x + 1.25, -1.1, z * 0.92], rot: [0, 0, Math.atan2(1.6, 2.5)], worldUV: 1.5 });
    }
    vbox(40.5, -2, z * 0.92 - 0.1, 51.5, -1.8, z * 0.92 + 0.1, M.trim, 2);
  }
  for (const zs of [-2, 2]) {
    vbox(45.6, -15.5, zs - 0.3, 46.4, -0.3, zs + 0.3, M.trim, 2);
    for (let y = -14; y < -1; y += 3) {
      const len = Math.hypot(4, 3);
      bt.add(box(0.14, len, 0.14), M.trim, { pos: [46, y + 1.5, zs * 0.85], rot: [Math.atan2(4, 3) * (y % 2 ? 1 : -1), 0, 0], worldUV: 1.5 });
    }
  }
  for (const xs of [42.6, 49.4]) vbox(xs - 0.25, -6, -2.2, xs + 0.25, -0.3, 2.2, M.trim, 2);

  // ---------- Края карты: скалы и далёкие месы ----------
  collider(B.minX - 2, B.minZ - 2, B.maxX + 2, B.minZ, 10, { cover: false });
  collider(B.minX - 2, B.maxZ, B.maxX + 2, B.maxZ + 2, 10, { cover: false });
  collider(B.minX - 2, B.minZ, B.minX, B.maxZ, 10, { cover: false });
  collider(B.maxX, B.minZ, B.maxX + 2, B.maxZ, 10, { cover: false });
  for (let i = 0; i < 90; i++) {
    const side = i % 4, t = rnd();
    let x = 0, z = 0;
    if (side === 0) { x = B.minX + t * (B.maxX - B.minX); z = B.minZ - 3 - rnd() * 6; }
    if (side === 1) { x = B.minX + t * (B.maxX - B.minX); z = B.maxZ + 3 + rnd() * 6; }
    if (side === 2) { z = B.minZ + t * (B.maxZ - B.minZ); x = B.minX - 3 - rnd() * 6; }
    if (side === 3) { z = B.minZ + t * (B.maxZ - B.minZ); x = B.maxX + 3 + rnd() * 6; }
    if (x > 39 && x < 53) continue;
    const s = 2 + rnd() * 3.5;
    bt.add(rockGeo(s, rnd), M.rock, { pos: [x, terrainH(x, z) + s * 0.25, z], rot: [rnd() * 0.4, rnd() * 6, rnd() * 0.4], scale: [1.2, 0.6 + rnd() * 0.9, 1], worldUV: 4 });
  }
  const far = new THREE.Group();
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + rnd() * 0.25;
    const r = 175 + rnd() * 90;
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.9;
    const rad = 18 + rnd() * 30, h = 22 + rnd() * 45;
    far.add(mesa(rad, h, rnd, M.rock, x, terrainH(x, z) - 2, z));
  }
  scene.add(far);

  // ---------- Здания ----------
  type Front = 's' | 'n';
  interface Style {
    wall: Mat; trimMat?: Mat; sign?: string; signColor?: string; falseFront?: number; stepped?: boolean;
    porch?: { depth: number; h: number; balcony?: boolean }; roof?: Mat; barn?: boolean; chimney?: boolean;
    batwing?: boolean; litChance?: number;
  }
  const signTex = (text: string, bg: string) => {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 192;
    const g = c.getContext('2d')!;
    g.fillStyle = bg; g.fillRect(0, 0, 1024, 192);
    for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,240,210'},${rnd() * 0.08})`; g.fillRect(rnd() * 1024, rnd() * 192, 2 + rnd() * 60, 1 + rnd() * 3); }
    g.strokeStyle = '#2a170a'; g.lineWidth = 10; g.strokeRect(10, 10, 1004, 172);
    g.fillStyle = '#2a170a'; g.font = 'bold 118px "Rockwell", "Georgia", serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.save(); g.scale(1, 1.15); g.fillText(text, 512, 96 / 1.15 + 6, 960); g.restore();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };

  /** Окно на стене: центр (x,y,z), нормаль наружу (nx,nz). */
  const windowAt = (x: number, y: number, z: number, nx: number, nz: number, lit: boolean, trimMat: Mat) => {
    const along: [number, number] = [-nz, nx];
    const rotY = Math.atan2(nx, nz);
    const put = (geo: THREE.BufferGeometry, mat: Mat, off: number, a = 0, dy = 0, uv?: number) =>
      bt.add(geo, mat, { pos: [x + nx * off + along[0] * a, y + dy, z + nz * off + along[1] * a], rot: [0, rotY, 0], worldUV: uv, cast: false });
    put(box(1.25, 1.55, 0.1), trimMat, 0.04, 0, 0, 1.2);
    put(new THREE.PlaneGeometry(1.0, 1.3), lit ? M.glassLit : M.glassDark, 0.1);
    put(box(0.06, 1.3, 0.05), trimMat, 0.12, 0, 0, 1);
    put(box(1.0, 0.06, 0.05), trimMat, 0.12, 0, 0.1, 1);
    put(box(1.45, 0.1, 0.28), trimMat, 0.14, 0, -0.82, 1);
    // ставни
    if (!lit && rnd() < 0.5) { put(box(0.5, 1.4, 0.05), trimMat, 0.1, -0.9, 0, 1); put(box(0.5, 1.4, 0.05), trimMat, 0.1, 0.9, 0, 1); }
  };

  const building = (x0: number, z0: number, x1: number, z1: number, h: number, front: Front, st: Style) => {
    collider(x0, z0, x1, z1, h, { wall: true });
    const trim = st.trimMat ?? M.trim;
    const roofM = st.roof ?? M.shingle;
    const f = front === 's' ? 1 : -1;
    const fz = front === 's' ? z1 : z0;
    const bz = front === 's' ? z0 : z1;
    const cx = (x0 + x1) / 2, w = x1 - x0, d = z1 - z0;
    // стены и цоколь
    vbox(x0, 0, z0, x1, h, z1, st.wall, 2.4);
    vbox(x0 - 0.08, 0, z0 - 0.08, x1 + 0.08, 0.4, z1 + 0.08, M.dark, 1.5);
    for (const [cx0, cz0] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) vbox(cx0 - 0.13, 0, cz0 - 0.13, cx0 + 0.13, h, cz0 + 0.13, trim, 1.5);
    // двускатная крыша вдоль оси z
    const hw = w / 2 + 0.4, pitch = st.barn ? 0.55 : 0.4;
    const rise = (w / 2) * Math.tan(pitch);
    const slabW = hw / Math.cos(pitch) + 0.05;
    for (const s of [-1, 1]) {
      bt.add(box(slabW, 0.2, d + 0.8), roofM, { pos: [cx + s * hw / 2, h + rise / 2 + 0.12, (z0 + z1) / 2], rot: [0, 0, -s * pitch], worldUV: 3 });
    }
    vbox(cx - 0.12, h + rise, z0 - 0.4, cx + 0.12, h + rise + 0.25, z1 + 0.4, trim, 2);
    // фронтоны (треугольники)
    const gable = (z: number) => {
      const sh = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, rise)]);
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.2, bevelEnabled: false });
      bt.add(g, st.wall, { pos: [cx, h, z - 0.1], worldUV: 2.4 });
    };
    gable(bz);
    if (!st.falseFront) gable(fz);
    if (st.chimney) vbox(x0 + w * 0.25, h, bz - f * 2.2, x0 + w * 0.25 + 0.8, h + rise + 1.4, bz - f * 1.4, M.rock, 1.5);
    // фальшфасад
    let signY = Math.min(h - 1, 4.2);
    if (st.falseFront) {
      const top = h + st.falseFront;
      vbox(x0 - 0.2, 0, fz, x1 + 0.2, top, fz + f * 0.3, st.wall, 2.4);
      vbox(x0 - 0.35, top - 0.05, fz - f * 0.1, x1 + 0.35, top + 0.3, fz + f * 0.55, trim, 2);
      vbox(x0 - 0.3, top - 0.5, fz + f * 0.2, x1 + 0.3, top - 0.35, fz + f * 0.4, trim, 2);
      if (st.stepped) {
        vbox(cx - w * 0.2, top, fz, cx + w * 0.2, top + 0.9, fz + f * 0.3, st.wall, 2.4);
        vbox(cx - w * 0.2 - 0.15, top + 0.85, fz - f * 0.1, cx + w * 0.2 + 0.15, top + 1.1, fz + f * 0.5, trim, 2);
      }
      signY = top - 1.45;
    }
    const faceZ = fz + f * (st.falseFront ? 0.31 : 0.01);
    // вывеска
    if (st.sign) {
      const sw = Math.min(w - 1.2, 9), sm = new THREE.MeshStandardMaterial({ map: signTex(st.sign, st.signColor ?? '#e3cc98'), roughness: 0.85 });
      vbox(cx - sw / 2 - 0.12, signY - 0.85, faceZ, cx + sw / 2 + 0.12, signY + 0.85, faceZ + f * 0.08, trim, 1);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(sw, 1.5), sm);
      p.position.set(cx, signY, faceZ + f * 0.09);
      p.rotation.y = front === 's' ? 0 : Math.PI;
      scene.add(p);
    }
    // дверь
    const doorZ = faceZ;
    vbox(cx - 0.95, 0, doorZ - f * 0.02, cx + 0.95, 2.75, doorZ + f * 0.08, trim, 1.2);
    if (st.barn) {
      vbox(cx - 1.8, 0, doorZ, cx + 1.8, 3.4, doorZ + f * 0.1, M.door, 2);
      for (const s of [-1, 1]) bt.add(box(0.14, 4.6, 0.06), trim, { pos: [cx + s * 0.9, 1.7, doorZ + f * 0.13], rot: [0, 0, s * 0.62], worldUV: 1 });
      vbox(cx - 1.85, 3.4, doorZ, cx + 1.85, 3.55, doorZ + f * 0.16, trim, 1);
      vbox(cx - 0.7, h - 0.2, doorZ, cx + 0.7, h + rise * 0.6, doorZ + f * 0.1, M.door, 1.5);
    } else {
      vbox(cx - 0.75, 0, doorZ, cx + 0.75, 2.5, doorZ + f * 0.04, st.batwing ? M.dark : M.door, 1.2);
      if (st.batwing) for (const s of [-1, 1]) vbox(cx + s * 0.02, 0.8, doorZ + f * 0.05, cx + s * 0.72, 1.9, doorZ + f * 0.1, M.door, 1);
      // фонари у двери
      for (const s of [-1, 1]) {
        vbox(cx + s * 1.25 - 0.12, 2.15, doorZ, cx + s * 1.25 + 0.12, 2.55, doorZ + f * 0.25, M.lantern, 1, false);
        vbox(cx + s * 1.25 - 0.15, 2.55, doorZ, cx + s * 1.25 + 0.15, 2.62, doorZ + f * 0.28, M.iron, 1, false);
      }
    }
    // окна фасада и боковые
    const lit = st.litChance ?? 0.45;
    for (let a = -w / 2 + 1.6; a <= w / 2 - 1.5; a += 2.7) if (Math.abs(a) > 1.7) {
      windowAt(cx + a, 1.65, faceZ, 0, f, rnd() < lit, trim);
      if (h > 5.6) windowAt(cx + a, 4.7, faceZ, 0, f, rnd() < lit, trim);
    }
    if (h > 5.6 && st.porch?.balcony) windowAt(cx, 4.7, faceZ, 0, f, true, trim);
    for (const sx of [-1, 1]) for (let a = z0 + 2; a <= z1 - 2; a += 3.5) {
      windowAt(sx < 0 ? x0 - 0.01 : x1 + 0.01, 1.65, a, sx, 0, rnd() < lit * 0.7, trim);
      if (h > 5.6) windowAt(sx < 0 ? x0 - 0.01 : x1 + 0.01, 4.7, a, sx, 0, rnd() < lit * 0.7, trim);
    }
    // крыльцо-навес с перилами
    if (st.porch) {
      const { depth, h: ph, balcony } = st.porch;
      const pz0 = faceZ, pz1 = faceZ + f * depth;
      vbox(x0, 0, pz0, x1, 0.28, pz1, M.deck, 2);
      vbox(x0, 0.28, pz1 - f * 0.25, x1, 0.4, pz1, M.deck, 2);
      const n = Math.max(3, Math.round(w / 3.4));
      for (let i = 0; i <= n; i++) {
        const x = x0 + 0.2 + (i * (w - 0.4)) / n;
        const zc = pz1 - f * 0.18;
        collider(x - 0.12, zc - 0.12, x + 0.12, zc + 0.12, ph, { cover: false });
        vbox(x - 0.11, 0.28, zc - 0.11, x + 0.11, ph, zc + 0.11, trim, 1.2);
        if (i < n) for (const s of [-1, 1]) bt.add(box(0.08, 0.7, 0.08), trim, { pos: [x + (w - 0.4) / n * (0.5 + s * 0.4), ph - 0.35, zc], rot: [0, 0, s * 0.8], worldUV: 1, cast: false });
      }
      if (balcony) {
        vbox(x0 - 0.1, ph, pz0, x1 + 0.1, ph + 0.25, pz1 + f * 0.1, M.deck, 2);
        vbox(x0, ph + 1.0, pz1 - f * 0.05, x1, ph + 1.12, pz1 + f * 0.05, trim, 1.5);
        for (let x = x0 + 0.2; x < x1; x += 0.5) vbox(x - 0.03, ph + 0.25, pz1 - f * 0.03, x + 0.03, ph + 1.0, pz1 + f * 0.03, trim, 1, false);
        // навес над балконом
        for (let i = 0; i <= n; i++) { const x = x0 + 0.2 + (i * (w - 0.4)) / n; vbox(x - 0.08, ph + 0.25, pz1 - f * 0.26, x + 0.08, ph + 2.6, pz1 - f * 0.1, trim, 1.2); }
        bt.add(box(w + 0.4, 0.12, depth + 0.4), M.tin, { pos: [cx, ph + 2.75, (pz0 + pz1) / 2], rot: [f * 0.12, 0, 0], worldUV: 2 });
      } else {
        bt.add(box(w + 0.4, 0.14, depth + 0.5), roofM === M.shingle ? M.tin : roofM, { pos: [cx, ph + 0.15, (pz0 + pz1) / 2 + f * 0.1], rot: [f * 0.14, 0, 0], worldUV: 2 });
        vbox(x0, ph - 0.1, pz1 - f * 0.28, x1, ph + 0.05, pz1 - f * 0.08, trim, 1.5);
      }
      // коновязь
      if (rnd() < 0.8) {
        const hz = pz1 + f * 1.2, hx = cx + (rnd() - 0.5) * w * 0.4;
        vbox(hx - 1.4, 0.95, hz - 0.05, hx + 1.4, 1.05, hz + 0.05, trim, 1.5);
        for (const s of [-1, 1]) vbox(hx + s * 1.3 - 0.07, 0, hz - 0.07, hx + s * 1.3 + 0.07, 1.05, hz + 0.07, trim, 1.2);
      }
    }
  };

  building(-34, -24, -18, -10, 7.5, 's', { wall: M.wallRed, sign: 'SALOON', falseFront: 1.8, stepped: true, porch: { depth: 3, h: 3.2, balcony: true }, batwing: true, litChance: 0.75 });
  building(-12, -22, -2, -12, 5, 's', { wall: M.wallBlue, trimMat: M.trimWhite, sign: 'GENERAL STORE', signColor: '#eadcb8', falseFront: 1.6, porch: { depth: 2.3, h: 3 } });
  building(-52, -20, -42, -11, 4.5, 's', { wall: M.wallLight, sign: 'SHERIFF', signColor: '#d8c088', falseFront: 1.2, porch: { depth: 2.2, h: 2.9 }, litChance: 0.7 });
  building(20, -24, 32, -12, 6, 's', { wall: M.wallGreen, trimMat: M.trimWhite, sign: 'HOTEL', falseFront: 1.4, stepped: true, porch: { depth: 2.4, h: 3.1, balcony: true }, litChance: 0.6 });
  building(-36, 10, -20, 22, 5.5, 'n', { wall: M.wallRed, trimMat: M.trimWhite, sign: 'STABLE', barn: true, litChance: 0.15 });
  building(-8, 11, 4, 20, 4.5, 'n', { wall: M.wallWood, chimney: true, porch: { depth: 2, h: 2.8 } });
  building(-60, 9, -52, 17, 4, 'n', { wall: M.wallLight, chimney: true });

  // Загон у конюшни: жердевой забор с проходом (коллайдеры как в прототипе)
  const fence = (x0: number, z0: number, x1: number, z1: number) => {
    collider(x0, z0, x1, z1, 1.1, { blocksSight: false });
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    for (const y of [0.45, 0.95]) bt.add(box(alongX ? len : 0.08, 0.12, alongX ? 0.08 : len), M.trim, { pos: [cx, y, cz], worldUV: 2 });
    for (let t = 0; t <= len; t += 2.2) {
      const x = alongX ? Math.min(x0, x1) + t : cx, z = alongX ? cz : Math.min(z0, z1) + t;
      vbox(x - 0.09, 0, z - 0.09, x + 0.09, 1.2, z + 0.09, M.trim, 1.2);
    }
  };
  fence(-18, 10, -9, 10.2);
  fence(-18, 22, -8, 22.2);
  fence(-8.2, 13.5, -8, 22.2);
  fence(-18, 10, -17.8, 22);
  for (const [x, z] of [[-14, 18], [-12.5, 19.6], [-15.5, 13]]) bt.add(new THREE.CylinderGeometry(0.6, 0.6, 1.1, 10), M.hay, { pos: [x, 0.55, z], rot: [0, 0, Math.PI / 2] });

  // ---------- Водонапорная башня ----------
  for (const [dx, dz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) {
    collider(2 + dx - 0.2, -18 + dz - 0.2, 2 + dx + 0.2, -18 + dz + 0.2, 7, { cover: false });
    vbox(2 + dx - 0.18, 0, -18 + dz - 0.18, 2 + dx + 0.18, 7, -18 + dz + 0.18, M.trim, 1.5);
  }
  for (const y of [1.5, 4.3]) for (const s of [-1, 1]) {
    const len = Math.hypot(3.2, 2.6);
    bt.add(box(len, 0.12, 0.12), M.trim, { pos: [2, y + 1.3, -18 + s * 1.6], rot: [0, 0, s * Math.atan2(2.6, 3.2)], worldUV: 1.5 });
    bt.add(box(0.12, 0.12, len), M.trim, { pos: [2 + s * 1.6, y + 1.3, -18], rot: [s * Math.atan2(2.6, 3.2), 0, 0], worldUV: 1.5 });
  }
  vbox(-0.5, 7, -20.5, 4.5, 7.25, -15.5, M.deck, 2);
  vbox(-0.5, 7.25, -15.55, 4.5, 8.2, -15.45, M.trim, 1);
  for (let x = -0.4; x <= 4.4; x += 1.2) vbox(x - 0.05, 7.25, -15.55, x + 0.05, 8.2, -15.45, M.trim, 1);
  for (let y = 0.3; y < 7; y += 0.45) vbox(4.25, y - 0.03, -16.2, 4.75, y + 0.03, -16.1, M.iron, 1, false);
  vbox(4.25, 0, -16.25, 4.33, 7.2, -16.15, M.iron, 1);
  vbox(4.67, 0, -16.25, 4.75, 7.2, -16.15, M.iron, 1);
  bt.add(new THREE.CylinderGeometry(2.2, 2.25, 3.2, 20, 1), M.wallDark, { pos: [2, 8.9, -18.6], uvScale: [5, 1.3] });
  for (const y of [7.7, 8.9, 10.1]) bt.add(new THREE.TorusGeometry(2.27, 0.05, 6, 28), M.iron, { pos: [2, y, -18.6], rot: [Math.PI / 2, 0, 0] });
  bt.add(new THREE.ConeGeometry(2.55, 1.3, 20), M.shingle, { pos: [2, 11.15, -18.6], uvScale: [4, 1] });
  collider(-0.2, -20.8, 4.2, -16.6, 3.2, { y0: 7.3, blocksMove: false });

  // ---------- Склад (вход: запад и север) ----------
  const WX0 = 16, WX1 = 34, WZ0 = 8, WZ1 = 24, WH = 5, TT = 0.4;
  const wall = (x0: number, z0: number, x1: number, z1: number) => {
    collider(x0, z0, x1, z1, WH, { wall: true });
    vbox(x0, 0, z0, x1, WH, z1, M.tin, 4);
  };
  wall(WX0, WZ0, WX0 + TT, 13.5); wall(WX0, 18.5, WX0 + TT, WZ1);
  wall(WX1 - TT, WZ0, WX1, WZ1);
  wall(WX0, WZ1 - TT, WX1, WZ1);
  wall(WX0, WZ0, 27.5, WZ0 + TT); wall(30.5, WZ0, WX1, WZ0 + TT);
  // каркас: столбы по углам и у проёмов
  for (const [x, z] of [[WX0, WZ0], [WX1, WZ0], [WX0, WZ1], [WX1, WZ1], [WX0, 13.5], [WX0, 18.5], [27.5, WZ0], [30.5, WZ0]])
    vbox(x - 0.18, 0, z - 0.18, x + 0.18, WH + 0.1, z + 0.18, M.trim, 1.5);
  vbox(WX0 - 0.15, 3.6, 13.5, WX0 + 0.5, 3.9, 18.5, M.trim, 1.5);
  vbox(27.5, 3.4, WZ0 - 0.15, 30.5, 3.7, WZ0 + 0.5, M.trim, 1.5);
  vbox(WX0 + 0.42, 0, WZ0 + 0.42, WX1 - 0.42, 0.04, WZ1 - 0.42, M.deck, 2.2, false);
  // крыша — отдельная группа (прячется, когда герой внутри)
  const roofGroup = new THREE.Group();
  {
    const rb = new Batch();
    const w = WX1 - WX0, d = WZ1 - WZ0, pitch = 0.22, hd = d / 2 + 0.5;
    const rise = (d / 2) * Math.tan(pitch);
    for (const s of [-1, 1]) rb.add(box(w + 0.8, 0.12, hd / Math.cos(pitch)), M.tin, { pos: [(WX0 + WX1) / 2, WH + rise / 2 + 0.1, (WZ0 + WZ1) / 2 + s * hd / 2], rot: [s * pitch, 0, 0], worldUV: 2.2 });
    for (const x of [WX0, WX1]) {
      const sh = new THREE.Shape([new THREE.Vector2(-d / 2, 0), new THREE.Vector2(d / 2, 0), new THREE.Vector2(0, rise)]);
      rb.add(new THREE.ExtrudeGeometry(sh, { depth: 0.25, bevelEnabled: false }), M.tin, { pos: [x - 0.12, WH, (WZ0 + WZ1) / 2], rot: [0, Math.PI / 2, 0], worldUV: 2.2 });
    }
    rb.flush(roofGroup);
    scene.add(roofGroup);
  }
  roofs.push({ mesh: roofGroup, minX: WX0, maxX: WX1, minZ: WZ0, maxZ: WZ1 });
  collider(WX0, WZ0, WX1, WZ1, 0.35, { y0: WH, blocksMove: false, tag: 'roof' });
  // вывеска склада (запад)
  {
    const sm = new THREE.MeshStandardMaterial({ map: signTex('WAREHOUSE', '#d9c79b'), roughness: 0.85 });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.8), sm);
    p.position.set(15.55, 4.4, 16); p.rotation.y = -Math.PI / 2;
    scene.add(p);
    vbox(15.5, 3.95, 13.8, 15.6, 4.85, 18.2, M.trim, 1);
    vbox(15.4, 3.2, 11.2, 15.7, 3.5, 12.8, M.lantern, 1, false);
  }
  // ящики внутри
  for (const [x, z, s] of [[20, 10, 1.4], [22, 10, 1.4], [32, 11, 1.4], [32, 13, 1.4], [24.5, 15.2, 1.2], [21, 21.5, 1.4], [27, 21, 1.2], [32, 18, 1.4]] as const)
    crate(x, z, s);
  // столб для пленника
  collider(30.8, 19.8, 31.2, 20.2, 2.4, { cover: false });
  vbox(30.82, 0, 19.82, 31.18, 2.4, 20.18, M.trim, 1.2);
  vbox(30.4, 0, 18.5, 33.6, 0.5, 21.5, M.hay, 2, false);
  // подвесной фонарь внутри склада
  vbox(25.8, 3.6, 15.8, 26.2, 4.0, 16.2, M.lantern, 1, false);

  // ---------- Пропсы-укрытия ----------
  function crate(x: number, z: number, s = 1.2) {
    collider(x - s / 2, z - s / 2, x + s / 2, z + s / 2, 1.1, { cover: true });
    const h = 1.1, r = rnd() * 0.25 - 0.12;
    bt.add(box(s - 0.04, h - 0.02, s - 0.04), M.crate, { pos: [x, h / 2, z], rot: [0, r, 0], worldUV: 1.2 });
    const c = Math.cos(r), sn = Math.sin(r);
    for (const [ax, az] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const ox = (ax * s) / 2 - ax * 0.05, oz = (az * s) / 2 - az * 0.05;
      bt.add(box(0.12, h, 0.12), M.trim, { pos: [x + ox * c + oz * sn, h / 2, z - ox * sn + oz * c], rot: [0, r, 0], worldUV: 1 });
    }
    bt.add(box(s + 0.02, 0.1, s + 0.02), M.trim, { pos: [x, h - 0.05, z], rot: [0, r, 0], worldUV: 1 });
    bt.add(box(s + 0.02, 0.1, s + 0.02), M.trim, { pos: [x, 0.08, z], rot: [0, r, 0], worldUV: 1 });
  }
  const barrelGeo = (() => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push(new THREE.Vector2(0.36 + Math.sin(t * Math.PI) * 0.06, t * 1.1)); }
    return new THREE.LatheGeometry(pts, 14);
  })();
  const barrel = (x: number, z: number) => {
    bt.add(barrelGeo, M.wallWood, { pos: [x, 0, z], rot: [0, rnd() * 6, 0], uvScale: [2.5, 0.45] });
    bt.add(new THREE.CircleGeometry(0.37, 14), M.door, { pos: [x, 1.09, z], rot: [-Math.PI / 2, 0, 0], cast: false });
    for (const y of [0.18, 0.92]) bt.add(new THREE.TorusGeometry(0.385, 0.025, 4, 16), M.iron, { pos: [x, y, z], rot: [Math.PI / 2, 0, 0], cast: false });
    collider(x - 0.4, z - 0.4, x + 0.4, z + 0.4, 1.1);
  };
  const wheel = (x: number, y: number, z: number, rotY: number) => {
    bt.add(new THREE.TorusGeometry(0.58, 0.05, 5, 18), M.trim, { pos: [x, y, z], rot: [0, rotY, 0], uvScale: [4, 1] });
    bt.add(new THREE.CylinderGeometry(0.1, 0.1, 0.2, 8), M.iron, { pos: [x, y, z], rot: rotY === 0 ? [Math.PI / 2, 0, 0] : [0, 0, Math.PI / 2] });
    for (let i = 0; i < 6; i++) bt.add(box(0.04, 1.12, 0.04), M.trim, { pos: [x, y, z], rot: [0, rotY, (i * Math.PI) / 6], cast: false });
  };
  const wagon = (x: number, z: number, alongX: boolean, covered: boolean) => {
    const [w, d] = alongX ? [4, 1.8] : [1.8, 4];
    collider(x - w / 2, z - d / 2, x + w / 2, z + d / 2, 1.4);
    const rotY = alongX ? 0 : Math.PI / 2;
    const L = 3.7, W = 1.6;
    const P = (lx: number, lz: number): [number, number, number] => alongX ? [x + lx, 0, z + lz] : [x + lz, 0, z + lx];
    const at = (lx: number, y: number, lz: number): [number, number, number] => { const p = P(lx, lz); p[1] = y; return p; };
    bt.add(box(L, 0.12, W), M.deck, { pos: at(0, 0.8, 0), rot: [0, rotY, 0], worldUV: 1.5 });
    for (const s of [-1, 1]) bt.add(box(L, 0.55, 0.08), M.wallWood, { pos: at(0, 1.1, s * W / 2), rot: [0, rotY, 0], worldUV: 1.5 });
    for (const s of [-1, 1]) bt.add(box(0.08, 0.55, W), M.wallWood, { pos: at(s * L / 2, 1.1, 0), rot: [0, rotY, 0], worldUV: 1.5 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) wheel(...at(sx * 1.35, 0.6, sz * 0.98), rotY);
    bt.add(box(1.8, 0.07, 0.07), M.trim, { pos: at(L / 2 + 0.9, 0.6, 0), rot: [0, rotY, -0.25], worldUV: 1 });
    if (covered) {
      const g = new THREE.CylinderGeometry(0.95, 0.95, L * 0.85, 14, 1, true, 0, Math.PI);
      bt.add(g, M.cloth, { pos: at(0, 1.35, 0), rot: alongX ? [0, 0, Math.PI / 2] : [0, Math.PI / 2, Math.PI / 2], uvScale: [3, 2] });
      // дуги стали частью брезента; изнутри — тёмно
    }
  };
  const trough = (x: number, z: number) => {
    collider(x - 1.2, z - 0.4, x + 1.2, z + 0.4, 0.9);
    vbox(x - 1.2, 0.1, z - 0.4, x + 1.2, 0.85, z + 0.4, M.wallDark, 1.5);
    bt.add(new THREE.PlaneGeometry(2.2, 0.6), M.water, { pos: [x, 0.78, z], rot: [-Math.PI / 2, 0, 0], cast: false });
    for (const s of [-1, 1]) vbox(x + s * 1.05 - 0.08, 0, z - 0.45, x + s * 1.05 + 0.08, 0.2, z + 0.45, M.trim, 1);
  };

  wagon(-44, 4.5, true, true);
  wagon(-12, -6.5, true, false);
  wagon(10, 6, false, true);
  wagon(36, -8, true, false);
  [[-56, -4], [-36, 5.5], [-24, -6.2], [-6, 6], [4, -5.5], [14, -7], [24, 5], [30, -6], [38, 8], [37, -2.5]]
    .forEach(([x, z]) => crate(x, z));
  [[-55.2, -4], [-35, 6.4], [-16, -7], [6, -6], [13, 3.5], [26, 5.6], [36.5, 10]].forEach(([x, z]) => barrel(x, z));
  trough(-27, 8);
  trough(-46, -8);
  crate(-62, 3); crate(-60.8, 3); crate(-63, -5);

  // камни и кактусы
  const rockC = (x: number, z: number, s: number) => {
    bt.add(rockGeo(s, rnd), M.rock, { pos: [x, s * 0.32, z], rot: [0, rnd() * 6, 0], scale: [1, 0.72, 1], worldUV: 2.5 });
    collider(x - s * 0.8, z - s * 0.8, x + s * 0.8, z + s * 0.8, s * 1.1);
  };
  rockC(-66, 12, 1.5); rockC(-68, -14, 2); rockC(55, -10, 1.6); rockC(62, 14, 1.8); rockC(-30, 32, 2); rockC(10, 32, 1.7);
  rockC(10, -32, 1.8); rockC(-40, -33, 2.2); rockC(38, 30, 1.5); rockC(54, 6, 1.2);
  const cactusPart = (r: number, len: number) => {
    const g = new THREE.CapsuleGeometry(r, len, 4, 14);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const k = 1 + Math.cos(a * 10) * 0.07;
      p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
    }
    g.computeVertexNormals();
    return g;
  };
  const cactus = (x: number, z: number) => {
    const H = 3 + rnd() * 1.4;
    bt.add(cactusPart(0.28, H - 0.5), M.cactus, { pos: [x, H / 2, z] });
    const arms = 1 + Math.floor(rnd() * 2);
    for (let i = 0; i < arms; i++) {
      const a = rnd() * Math.PI * 2, y = 1.2 + rnd() * 1.0, ah = 0.8 + rnd() * 0.8;
      const ox = Math.cos(a), oz = Math.sin(a);
      bt.add(cactusPart(0.17, 0.5), M.cactus, { pos: [x + ox * 0.45, y, z + oz * 0.45], rot: [oz * 1.4, 0, -ox * 1.4] });
      bt.add(cactusPart(0.17, ah), M.cactus, { pos: [x + ox * 0.75, y + ah / 2 + 0.15, z + oz * 0.75] });
    }
    collider(x - 0.3, z - 0.3, x + 0.3, z + 0.3, 2.6, { cover: false });
  };
  [[-64, 22], [-58, -28], [60, -22], [66, 26], [-14, 34], [28, -34], [-70, 0.5]].forEach(([x, z]) => cactus(x, z));
  // декоративные кактусы за пределами карты
  for (let i = 0; i < 40; i++) {
    const a = rnd() * Math.PI * 2, r = 95 + rnd() * 70;
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.7;
    if (x > 38 && x < 54) continue;
    const H = 3 + rnd() * 2;
    bt.add(cactusPart(0.3, H), M.cactus, { pos: [x, terrainH(x, z) + H / 2, z], cast: false });
  }

  // телеграфная линия вдоль северного края
  {
    const tops: THREE.Vector3[] = [];
    for (let x = -72; x <= 76; x += 18) {
      if (x > 38 && x < 54) continue;
      const z = -36.5;
      collider(x - 0.15, z - 0.15, x + 0.15, z + 0.15, 7, { cover: false });
      vbox(x - 0.12, 0, z - 0.12, x + 0.12, 7.4, z + 0.12, M.trim, 1.5);
      vbox(x - 0.9, 6.7, z - 0.07, x + 0.9, 6.85, z + 0.07, M.trim, 1);
      tops.push(new THREE.Vector3(x, 6.95, z));
    }
    const pts: number[] = [];
    for (let i = 0; i + 1 < tops.length; i++) for (const off of [-0.75, 0.75]) {
      const a = tops[i], b = tops[i + 1];
      for (let k = 0; k < 8; k++) {
        const t0 = k / 8, t1 = (k + 1) / 8;
        const sag = (t: number) => -Math.sin(t * Math.PI) * 0.7;
        pts.push(a.x + off + (b.x - a.x) * t0, a.y + sag(t0), a.z, a.x + off + (b.x - a.x) * t1, a.y + sag(t1), a.z);
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    scene.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x1a1410 })));
  }

  bt.flush(scene);

  // сухие кусты и трава (инстансы, без коллайдеров)
  scene.add(shrubs(world, B, rnd));

  // ---------- Маркер выхода за мостом ----------
  const exit = { minX: 60, maxX: 74, minZ: -7, maxZ: 7 };
  const exitMarker = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x5fe3ff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(5.6, 6.0, 64), ringMat);
  ring.rotation.x = -Math.PI / 2;
  exitMarker.add(ring);
  for (let i = 0; i < 4; i++) {
    const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 1.4), ringMat);
    const a = (i * Math.PI) / 2;
    tick.rotation.set(-Math.PI / 2, 0, -a);
    tick.position.set(Math.cos(a) * 6.8, 0, Math.sin(a) * 6.8);
    exitMarker.add(tick);
  }
  const beamMat = new THREE.MeshBasicMaterial({ color: 0x5fe3ff, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 5.8, 3, 48, 1, true), beamMat);
  beam.position.y = 1.5;
  exitMarker.add(beam);
  exitMarker.position.set(67, 0.06, 0);
  scene.add(exitMarker);

  // ---------- Бандиты (14): патрули и посты ----------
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
    exitMarker,
  };
}

/** Валун: додекаэдр с шумом вершин. */
function rockGeo(s: number, rnd: () => number): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(s, 1);
  const p = g.getAttribute('position');
  const seed = rnd() * 10;
  const map = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let k = map.get(key);
    if (k === undefined) { k = 0.82 + 0.3 * (Math.sin(x * 2.1 + seed) * Math.sin(y * 2.7 + seed) * Math.sin(z * 1.9) * 0.5 + 0.5); map.set(key, k); }
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** Далёкая меса: столовая гора с осыпью. */
function mesa(rad: number, h: number, rnd: () => number, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const g = new THREE.CylinderGeometry(rad * 0.82, rad * 1.25, h, 11, 4);
  const p = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const ph = rnd() * 10;
  for (let i = 0; i < p.count; i++) {
    const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
    const a = Math.atan2(pz, px);
    const k = 1 + Math.sin(a * 3 + ph) * 0.12 + Math.sin(a * 7 + ph * 2) * 0.06 + (py < 0 ? 0.15 * (-py / h) : 0);
    p.setXYZ(i, px * k, py, pz * k);
    uv.setXY(i, uv.getX(i) * 6, (py + h / 2) / 9);
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y + h / 2, z);
  m.rotation.y = rnd() * 6;
  return m;
}

/** Пучки сухой травы и кустов: инстансы перекрещённых плоскостей с альфа-текстурой. */
function shrubs(world: World, B: { minX: number; maxX: number; minZ: number; maxZ: number }, rnd: () => number): THREE.InstancedMesh {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 70; i++) {
    const x = 64 + (rnd() - 0.5) * 40, top = 10 + rnd() * 60;
    g.strokeStyle = `rgb(${150 + rnd() * 60},${110 + rnd() * 40},${60 + rnd() * 30})`;
    g.lineWidth = 1.5 + rnd() * 2;
    g.beginPath(); g.moveTo(x, 128);
    g.quadraticCurveTo(x + (rnd() - 0.5) * 30, 70, x + (rnd() - 0.5) * 70, top);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1 });
  const p1 = new THREE.PlaneGeometry(1, 1); p1.translate(0, 0.5, 0);
  const p2 = p1.clone(); p2.rotateY(Math.PI / 2);
  const geo = mergeTwo(p1, p2);
  const N = 260;
  const im = new THREE.InstancedMesh(geo, mat, N);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3();
  let n = 0;
  for (let tries = 0; tries < 3000 && n < N; tries++) {
    const x = B.minX + rnd() * (B.maxX - B.minX), z = B.minZ + rnd() * (B.maxZ - B.minZ);
    if (x > 40 && x < 52) continue;
    if (Math.abs(z) < 4.2 && rnd() < 0.85) continue;
    if (world.boxes.some((b) => b.blocksMove && b.maxY > 0.5 && b.minY < 1 && x > b.minX - 0.6 && x < b.maxX + 0.6 && z > b.minZ - 0.6 && z < b.maxZ + 0.6)) continue;
    const k = 0.5 + rnd() * 0.9;
    q.setFromAxisAngle(v.set(0, 1, 0), rnd() * Math.PI);
    s.set(k * 1.3, k, k * 1.3);
    m.compose(v.set(x, 0, z), q, s);
    im.setMatrixAt(n++, m);
  }
  im.count = n;
  im.receiveShadow = true;
  return im;
}

function mergeTwo(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const A = a.getAttribute(name), Bb = b.getAttribute(name);
    const arr = new Float32Array(A.array.length + Bb.array.length);
    arr.set(A.array as Float32Array); arr.set(Bb.array as Float32Array, A.array.length);
    out.setAttribute(name, new THREE.BufferAttribute(arr, A.itemSize));
  }
  const ia = a.index!.array, ib = b.index!.array, off = a.getAttribute('position').count;
  const idx: number[] = [];
  for (const i of ia) idx.push(i);
  for (const i of ib) idx.push(i + off);
  out.setIndex(idx);
  return out;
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
