// Пакетная сборка статической геометрии: всё, что не двигается, сливается в несколько
// мешей на материал и ячейку карты. Это держит число draw call'ов низким на телефоне
// и сохраняет отсечение по пирамиде видимости.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface PieceOpts {
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
  /** Перестроить UV по мировым координатам (шаг текстуры в метрах). */
  worldUV?: number;
  /** Масштаб исходных UV. */
  uvScale?: [number, number];
  cast?: boolean;
  receive?: boolean;
}

const CELL = 48;
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();

export class Batch {
  private groups = new Map<string, { mat: THREE.Material; cast: boolean; receive: boolean; geos: THREE.BufferGeometry[] }>();
  private matIds = new Map<THREE.Material, number>();

  add(src: THREE.BufferGeometry, mat: THREE.Material, o: PieceOpts = {}) {
    const geo = src.index ? src.toNonIndexed() : src.clone();
    for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
    tmpE.set(...(o.rot ?? [0, 0, 0]));
    tmpQ.setFromEuler(tmpE);
    tmpV.set(...(o.pos ?? [0, 0, 0]));
    tmpS.set(...(o.scale ?? [1, 1, 1]));
    tmpM.compose(tmpV, tmpQ, tmpS);
    geo.applyMatrix4(tmpM);
    if (o.worldUV) boxUV(geo, o.worldUV);
    else if (o.uvScale) {
      const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * o.uvScale[0], uv.getY(i) * o.uvScale[1]);
    }
    if (!geo.getAttribute('uv')) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2));
    const cx = Math.floor(tmpV.x / CELL), cz = Math.floor(tmpV.z / CELL);
    let id = this.matIds.get(mat);
    if (id === undefined) { id = this.matIds.size; this.matIds.set(mat, id); }
    const cast = o.cast ?? true, receive = o.receive ?? true;
    const key = `${id}|${cx}|${cz}|${cast}|${receive}`;
    let g = this.groups.get(key);
    if (!g) { g = { mat, cast, receive, geos: [] }; this.groups.set(key, g); }
    g.geos.push(geo);
  }

  /** Слить и добавить в родителя. Возвращает созданные меши. */
  flush(parent: THREE.Object3D): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const g of this.groups.values()) {
      const merged = mergeGeometries(g.geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const m = new THREE.Mesh(merged, g.mat);
      m.castShadow = g.cast;
      m.receiveShadow = g.receive;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      parent.add(m);
      out.push(m);
      for (const s of g.geos) s.dispose();
    }
    this.groups.clear();
    return out;
  }
}

/** Коробочная проекция UV по мировым координатам (для стен, пола, ящиков). */
export function boxUV(geo: THREE.BufferGeometry, scale: number) {
  const p = geo.getAttribute('position');
  const n = geo.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u: number, v: number;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i) * Math.sign(n.getX(i) || 1); v = p.getY(i); }
    else { u = -p.getX(i) * Math.sign(n.getZ(i) || 1); v = p.getY(i); }
    uv[i * 2] = u / scale;
    uv[i * 2 + 1] = v / scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
