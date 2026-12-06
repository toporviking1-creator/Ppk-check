// Растительность и мелочь на земле: золотая сухая трава, серо-зелёная полынь, перекати-поле, камешки.
// Всё — инстансы (несколько draw call'ов на всю карту), трава колышется от ветра в вершинном шейдере.
import * as THREE from 'three';
import type { World } from './collision';

type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };

/** Общий таймер ветра — обновляет игра. */
export const windTime = { value: 0 };

function sway(mat: THREE.Material, amp: number) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = windTime;
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'uniform float uTime;\nvoid main() {')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec4 ip = instanceMatrix[3];
          float hh = max(0.0, position.y);
          transformed.x += sin(uTime * 1.6 + ip.x * 0.37 + ip.z * 0.21) * ${amp.toFixed(3)} * hh;
          transformed.z += cos(uTime * 1.2 + ip.z * 0.33) * ${(amp * 0.6).toFixed(3)} * hh;
        #endif`);
  };
}

function canvasTex(size: number, paint: (g: CanvasRenderingContext2D, s: number) => void, bleed = '#c99a55') {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  // Почти прозрачная подложка нужного цвета: иначе мип-уровни темнеют по краям (чёрная бахрома).
  g.globalAlpha = 0.03; g.fillStyle = bleed; g.fillRect(0, 0, size, size); g.globalAlpha = 1;
  paint(g, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Пучок из n перекрещённых плоскостей, низ на y=0. */
function starGeo(n: number, w = 1, h = 1): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI;
    const cx = Math.cos(a) * w / 2, cz = Math.sin(a) * w / 2;
    const b = pos.length / 3;
    pos.push(-cx, 0, -cz, cx, 0, cz, cx, h, cz, -cx, h, -cz);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    for (let k = 0; k < 4; k++) nor.push(0, 1, 0); // нормаль вверх — ровное освещение пучка
    // обе стороны отдельными треугольниками с той же нормалью вверх (DoubleSide перевернул бы её)
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3, b, b + 2, b + 1, b, b + 3, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export function vegetation(scene: THREE.Scene, world: World, B: Bounds, rnd: () => number) {
  const blocked = (x: number, z: number, pad: number) =>
    (x > 40.5 && x < 51.5) ||
    world.boxes.some((b) => b.blocksMove && b.maxY > 0.3 && b.minY < 1 && (b.maxX - b.minX) < 60 && x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad);
  const onRoad = (z: number, x: number) => Math.abs(z) < 3.6 && x < 42;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();

  // Центры зарослей — трава растёт куртинами, как в настоящей прерии.
  const clusters: { x: number; z: number; r: number }[] = [];
  for (let i = 0; i < 140; i++) {
    const x = B.minX + 2 + rnd() * (B.maxX - B.minX - 4), z = B.minZ + 2 + rnd() * (B.maxZ - B.minZ - 4);
    if (onRoad(z, x) || blocked(x, z, 1.5)) continue;
    clusters.push({ x, z, r: 1.5 + rnd() * 3.5 });
  }
  const scatter = (N: number, pad: number, fill: (i: number, x: number, z: number) => void, roadOk = false) => {
    let n = 0;
    for (let t = 0; t < N * 6 && n < N; t++) {
      let x: number, z: number;
      if (rnd() < 0.8 && clusters.length) {
        const c = clusters[Math.floor(rnd() * clusters.length)];
        const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * c.r;
        x = c.x + Math.cos(a) * r; z = c.z + Math.sin(a) * r;
      } else { x = B.minX + rnd() * (B.maxX - B.minX); z = B.minZ + rnd() * (B.maxZ - B.minZ); }
      if ((!roadOk && onRoad(z, x)) || blocked(x, z, pad)) continue;
      fill(n++, x, z);
    }
    return n;
  };

  // --- Золотая трава ---
  const grassTex = canvasTex(256, (g, s) => {
    for (let i = 0; i < 160; i++) {
      const x = s / 2 + (rnd() - 0.5) * s * 0.5, top = s * (0.05 + rnd() * 0.5);
      const t = rnd();
      g.strokeStyle = t < 0.65 ? `rgb(${215 + rnd() * 35},${170 + rnd() * 40},${85 + rnd() * 40})` : t < 0.9 ? `rgb(${170 + rnd() * 30},${120 + rnd() * 20},${60 + rnd() * 20})` : `rgb(${140},${130},${80})`;
      g.lineWidth = 1.5 + rnd() * 2.5;
      g.beginPath(); g.moveTo(x, s);
      g.quadraticCurveTo(x + (rnd() - 0.5) * 40, s * 0.55, x + (rnd() - 0.5) * s * 0.7, top);
      g.stroke();
    }
  });
  const grassMat = new THREE.MeshStandardMaterial({ map: grassTex, alphaTest: 0.45, roughness: 1 });
  sway(grassMat, 0.09);
  const GN = 1500;
  const grass = new THREE.InstancedMesh(starGeo(3, 1.1, 0.85), grassMat, GN);
  grass.count = scatter(GN, 0.5, (i, x, z) => {
    const k = 0.55 + rnd() * 0.9;
    q.setFromAxisAngle(up, rnd() * Math.PI);
    m4.compose(v.set(x, 0, z), q, sc.set(k * (1 + rnd() * 0.5), k, k));
    grass.setMatrixAt(i, m4);
    grass.setColorAt(i, col.setHSL(0.1 + rnd() * 0.03, 0.45 + rnd() * 0.2, 0.62 + rnd() * 0.25));
  });
  grass.receiveShadow = true;
  scene.add(grass);

  // --- Полынь (серо-зелёные кусты) ---
  const sageTex = canvasTex(256, (g, s) => {
    for (let i = 0; i < 420; i++) {
      const a = rnd() * Math.PI, r = Math.sqrt(rnd());
      const x = s / 2 + Math.cos(a * 2) * r * s * 0.42, y = s - Math.sin(a) * r * s * 0.85 - 6;
      g.fillStyle = `rgb(${120 + rnd() * 50},${135 + rnd() * 45},${115 + rnd() * 40})`;
      g.beginPath(); g.ellipse(x, y, 3 + rnd() * 5, 2 + rnd() * 3, rnd() * 3, 0, Math.PI * 2); g.fill();
    }
    g.strokeStyle = 'rgba(80,60,40,0.9)'; g.lineWidth = 2;
    for (let i = 0; i < 12; i++) { g.beginPath(); g.moveTo(s / 2 + (rnd() - 0.5) * 20, s); g.lineTo(s / 2 + (rnd() - 0.5) * s * 0.6, s * (0.4 + rnd() * 0.4)); g.stroke(); }
  }, "#8f9a80");
  const sageMat = new THREE.MeshStandardMaterial({ map: sageTex, alphaTest: 0.5, roughness: 0.95 });
  sway(sageMat, 0.03);
  const SN = 380;
  const sage = new THREE.InstancedMesh(starGeo(4, 1.5, 1.05), sageMat, SN);
  sage.count = scatter(SN, 0.7, (i, x, z) => {
    const k = 0.7 + rnd() * 0.7;
    q.setFromAxisAngle(up, rnd() * Math.PI);
    m4.compose(v.set(x, 0, z), q, sc.set(k, k * (0.8 + rnd() * 0.4), k));
    sage.setMatrixAt(i, m4);
    sage.setColorAt(i, col.setHSL(0.22 + rnd() * 0.08, 0.12 + rnd() * 0.1, 0.62 + rnd() * 0.2));
  });
  sage.receiveShadow = true;
  sage.castShadow = true;
  scene.add(sage);

  // --- Перекати-поле ---
  const twigTex = canvasTex(256, (g, s) => {
    g.lineCap = 'round';
    for (let i = 0; i < 260; i++) {
      g.strokeStyle = `rgba(${130 + rnd() * 50},${95 + rnd() * 35},${55 + rnd() * 25},1)`;
      g.lineWidth = 1 + rnd() * 2;
      const x = rnd() * s, y = rnd() * s;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + (rnd() - 0.5) * 70, y + (rnd() - 0.5) * 70, x + (rnd() - 0.5) * 90, y + (rnd() - 0.5) * 90); g.stroke();
    }
  }, "#7a5a34");
  const twigMat = new THREE.MeshStandardMaterial({ map: twigTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1 });
  const TN = 36;
  const tumble = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 1), twigMat, TN);
  tumble.count = scatter(TN, 0.6, (i, x, z) => {
    const k = 0.7 + rnd() * 0.7;
    q.setFromEuler(new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6));
    m4.compose(v.set(x, 0.42 * k, z), q, sc.set(k, k * 0.9, k));
    tumble.setMatrixAt(i, m4);
  }, true);
  tumble.castShadow = true;
  tumble.receiveShadow = true;
  scene.add(tumble);

  // --- Камешки ---
  const pebMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const PN = 1100;
  const peb = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), pebMat, PN);
  let pn = 0;
  for (let t = 0; t < PN * 3 && pn < PN; t++) {
    const x = B.minX + rnd() * (B.maxX - B.minX), z = B.minZ + rnd() * (B.maxZ - B.minZ);
    if (blocked(x, z, 0.2)) continue;
    const k = 0.05 + rnd() * rnd() * 0.22;
    q.setFromEuler(new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6));
    m4.compose(v.set(x, k * 0.3, z), q, sc.set(k * (1 + rnd()), k * 0.6, k));
    peb.setMatrixAt(pn, m4);
    peb.setColorAt(pn, col.setHSL(0.07 + rnd() * 0.04, 0.15 + rnd() * 0.2, 0.42 + rnd() * 0.3));
    pn++;
  }
  peb.count = pn;
  peb.receiveShadow = true;
  scene.add(peb);
}
