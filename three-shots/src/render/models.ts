// Анимированные персонажи на основе CC0-моделей Quaternius: перекраска одежды,
// процедурные шляпы, повязки, оружие, присед поверх анимаций, LOD обновления.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getAssets } from './assets';

export type Life = 'ok' | 'downed' | 'dead' | 'stunned';
export type Weapon = 'revolver' | 'rifle' | 'bow' | 'pistol' | 'none';

export interface Look {
  shirt: number;
  pants: number;
  skin: number;
  hat?: number;
  /** Повязка с пером вместо шляпы (скаут). */
  feather?: boolean;
  /** Платок-маска на лице. */
  bandana?: number;
  vest?: number;
  hair?: number;
  body?: 'male' | 'female';
  weapon?: Weapon;
  /** Тактический рюкзак/подсумки (у героев). */
  pack?: boolean;
  /** Связка динамита на поясе. */
  dynamite?: boolean;
}

// ---------- общие материалы и геометрия аксессуаров ----------

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function stdMat(color: number, rough = 0.8, metal = 0): THREE.MeshStandardMaterial {
  const k = `${color}|${rough}|${metal}`;
  let m = matCache.get(k);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }); matCache.set(k, m); }
  return m;
}

function hatGeometry(): THREE.BufferGeometry {
  // Тулья с заломом и поля с подгибом — одна поверхность вращения.
  const pts = [
    [0.0, 0.17], [0.07, 0.165], [0.11, 0.15], [0.125, 0.09], [0.13, 0.02], [0.14, 0.005],
    [0.2, 0.0], [0.26, 0.012], [0.3, 0.04], [0.305, 0.05], [0.29, 0.035], [0.22, 0.012], [0.14, 0.0],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 28);
  // Залом сверху и овальность.
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const dent = y > 0.13 ? Math.max(0, 0.03 - Math.abs(x) * 0.25) : 0;
    // Поля загнуты по бокам вверх.
    const r = Math.hypot(x, z);
    const curl = r > 0.18 ? Math.pow(Math.abs(x) / 0.3, 2) * 0.05 : 0;
    p.setXYZ(i, x * 1.0, y - dent + curl, z * 1.12);
  }
  g.computeVertexNormals();
  return g;
}

let GEO: Record<string, THREE.BufferGeometry> | null = null;
function geo() {
  if (GEO) return GEO;
  GEO = {
    hat: hatGeometry(),
    band: new THREE.CylinderGeometry(0.135, 0.13, 0.03, 20, 1, true),
    feather: (() => { const s = new THREE.Shape(); s.moveTo(0, 0); s.quadraticCurveTo(0.04, 0.15, 0, 0.3); s.quadraticCurveTo(-0.03, 0.15, 0, 0); return new THREE.ShapeGeometry(s); })(),
    mask: new THREE.CylinderGeometry(0.115, 0.13, 0.12, 16, 1, true, -Math.PI * 0.55, Math.PI * 1.1),
    barrel: new THREE.CylinderGeometry(0.012, 0.012, 0.2, 8).rotateX(Math.PI / 2).translate(0, 0.025, 0.12),
    drum: new THREE.CylinderGeometry(0.024, 0.024, 0.045, 8).rotateX(Math.PI / 2).translate(0, 0.02, 0.02),
    grip: new THREE.BoxGeometry(0.03, 0.09, 0.035).translate(0, -0.03, -0.025),
    frame: new THREE.BoxGeometry(0.022, 0.035, 0.08).translate(0, 0.022, 0.0),
    rBarrel: new THREE.CylinderGeometry(0.011, 0.011, 0.55, 8).rotateX(Math.PI / 2).translate(0, 0.03, 0.35),
    rBody: new THREE.BoxGeometry(0.035, 0.05, 0.16).translate(0, 0.02, 0.06),
    rStock: new THREE.BoxGeometry(0.035, 0.07, 0.3).translate(0, -0.005, -0.16),
    rTube: new THREE.CylinderGeometry(0.008, 0.008, 0.42, 6).rotateX(Math.PI / 2).translate(0, 0.008, 0.3),
    bow: new THREE.TorusGeometry(0.42, 0.012, 6, 24, Math.PI * 0.9).rotateZ(Math.PI / 2 - Math.PI * 0.45),
    dyn: new THREE.CylinderGeometry(0.018, 0.018, 0.16, 8),
  };
  return GEO;
}

function buildWeapon(w: Weapon): THREE.Group {
  const g = geo();
  const grp = new THREE.Group();
  const metal = stdMat(0x2a2b2e, 0.35, 0.85);
  const wood = stdMat(0x6a3e1e, 0.7, 0);
  if (w === 'revolver' || w === 'pistol') {
    const s = w === 'pistol' ? 0.8 : 1;
    for (const [gg, m] of [[g.barrel, metal], [g.drum, metal], [g.frame, metal], [g.grip, wood]] as const) grp.add(new THREE.Mesh(gg, m));
    grp.scale.setScalar(s);
  } else if (w === 'rifle') {
    for (const [gg, m] of [[g.rBarrel, metal], [g.rTube, metal], [g.rBody, stdMat(0x8a6a2a, 0.4, 0.8)], [g.rStock, wood]] as const) grp.add(new THREE.Mesh(gg, m));
  } else if (w === 'bow') {
    const b = new THREE.Mesh(g.bow, stdMat(0x5a3a1a, 0.6));
    const str = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.82, 3), stdMat(0xeeeeee, 0.9));
    str.position.z = -0.06;
    b.position.z = 0.0;
    grp.add(b, str);
    grp.rotation.set(0, 0, 0);
  }
  grp.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return grp;
}

// ---------- калибровка креплений (один раз на модель) ----------

interface Calib {
  hat: THREE.Matrix4;   // в пространстве кости Head
  mask: THREE.Matrix4;
  gun: THREE.Matrix4;   // в пространстве кости WristR
  hips: THREE.Matrix4;  // динамит на поясе (в пространстве Hips)
  height: number;
}
const calibs = new Map<GLTF, Calib>();

function clipName(n: string) { return n.split('|').filter(Boolean).pop() ?? n; }

function calibrate(src: GLTF): Calib {
  let c = calibs.get(src);
  if (c) return c;
  const obj = SkeletonUtils.clone(src.scene);
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const height = box.max.y - box.min.y;
  const bone = (n: string) => obj.getObjectByName(n)!;
  const mixer = new THREE.AnimationMixer(obj);
  const clip = src.animations.find((a) => clipName(a.name) === 'Idle_Gun_Pointing') ?? src.animations[0];
  mixer.clipAction(clip).play();
  mixer.update(0.3);
  obj.updateMatrixWorld(true);
  const head = bone('Head'), wrist = bone('WristR'), hips = bone('Hips');
  const headPos = head.getWorldPosition(new THREE.Vector3());
  const toLocal = (b: THREE.Object3D, world: THREE.Matrix4) => b.matrixWorld.clone().invert().multiply(world);
  const hatWorld = new THREE.Matrix4().compose(new THREE.Vector3(headPos.x, height - 0.13, headPos.z + 0.0), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
  const maskWorld = new THREE.Matrix4().compose(new THREE.Vector3(headPos.x, height - 0.33, headPos.z + 0.01), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
  const wp = wrist.getWorldPosition(new THREE.Vector3());
  const gunWorld = new THREE.Matrix4().compose(new THREE.Vector3(wp.x, wp.y - 0.02, wp.z + 0.06), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
  const hp = hips.getWorldPosition(new THREE.Vector3());
  const hipsWorld = new THREE.Matrix4().compose(new THREE.Vector3(hp.x - 0.16, hp.y - 0.02, hp.z + 0.06), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
  c = { hat: toLocal(head, hatWorld), mask: toLocal(head, maskWorld), gun: toLocal(wrist, gunWorld), hips: toLocal(hips, hipsWorld), height };
  calibs.set(src, c);
  return c;
}

function attach(parent: THREE.Object3D, child: THREE.Object3D, local: THREE.Matrix4) {
  local.decompose(child.position, child.quaternion, child.scale);
  parent.add(child);
}

// ---------- модель ----------

const MALE_MAP: Record<string, keyof Look | 'boots' | 'pants2' | 'packA' | 'packB' | 'keep'> = {
  Green: 'shirt', LightGreen: 'vest', Brown2: 'pants', Brown: 'pants2', Black: 'boots', Grey: 'boots',
  Skin: 'skin', Hair: 'hair', Eyebrows: 'keep', Eye: 'keep', Gold: 'keep',
};
const FEMALE_MAP: Record<string, keyof Look | 'boots' | 'pants2' | 'keep'> = {
  LightBrown: 'shirt', DarkBrown: 'vest', Black: 'pants', Skin: 'skin', Brown: 'hair', White: 'keep', Gold: 'keep', Metal: 'keep',
};

const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();

export class CharacterModel {
  static camPos = new THREE.Vector3();
  /** Углы приседа (рад) и опускание таза (м для роста 1.83). */
  static CROUCH = { thigh: -0.35, knee: 1.45, foot: -1.1, torso: -0.35, drop: 0.42 };
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly gun: THREE.Object3D;
  private obj: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private currentName = '';
  private oneShot: { name: string; until: number } | null = null;
  private bones: Record<string, THREE.Bone> = {};
  private crouchK = 0;
  private time = 0;
  private lodAcc = 0;
  private frame = Math.floor(Math.random() * 3);
  private armed: boolean;
  private height: number;
  /** Силуэт сквозь стены (виден, когда персонаж закрыт геометрией). */
  addXray(color: number) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.42, depthWrite: false, depthFunc: THREE.GreaterDepth });
    // Сдвигаем силуэт к камере: на открытом месте его закрывает само тело, за стеной — виден.
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n mvPosition.xyz += normalize(-mvPosition.xyz) * 0.75; gl_Position = projectionMatrix * mvPosition;');
    };
    const list: THREE.SkinnedMesh[] = [];
    this.obj.traverse((o) => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh && m.visible) list.push(m); });
    for (const m of list) {
      const x = new THREE.SkinnedMesh(m.geometry, mat);
      x.bindMode = m.bindMode;
      x.bind(m.skeleton, m.bindMatrix);
      x.frustumCulled = false;
      x.renderOrder = 6;
      x.castShadow = false;
      x.position.copy(m.position); x.quaternion.copy(m.quaternion); x.scale.copy(m.scale);
      m.parent?.add(x);
    }
  }
  /** Позы костей до приседа — восстанавливаем перед обновлением миксера. */
  private saved: { bone: THREE.Bone; p: THREE.Vector3; q: THREE.Quaternion }[] = [];

  constructor(look: Look) {
    const A = getAssets();
    const src = look.body === 'female' ? A.female : A.male;
    const cal = calibrate(src);
    this.height = cal.height;
    this.obj = SkeletonUtils.clone(src.scene);
    this.armed = (look.weapon ?? 'revolver') !== 'none';
    const map = look.body === 'female' ? FEMALE_MAP : MALE_MAP;
    const colorFor = (key: string, orig: THREE.Color): THREE.Color | null => {
      switch (key) {
        case 'shirt': return new THREE.Color(look.shirt);
        case 'vest': return new THREE.Color(look.vest ?? new THREE.Color(look.shirt).multiplyScalar(0.7).getHex());
        case 'pants': return new THREE.Color(look.pants);
        case 'pants2': return new THREE.Color(look.pants).multiplyScalar(0.75);
        case 'boots': return new THREE.Color(0x2a1d14);
        case 'skin': return new THREE.Color(look.skin);
        case 'hair': return new THREE.Color(look.hair ?? 0x2a1a10);
        default: return orig ? null : null;
      }
    };
    const recolored = new Map<string, THREE.Material>();
    this.obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.receiveShadow = false;
      m.frustumCulled = false;
      if (/^Sword/.test(m.name)) { m.visible = false; return; }
      if (/^Backpack/.test(m.name) && !look.pack) { m.visible = false; return; }
      const mat = m.material as THREE.MeshStandardMaterial;
      const isPack = /^Backpack/.test(m.name);
      const key = isPack ? (mat.name === 'Gold' ? 'keep' : 'pack') : (map[mat.name] ?? 'keep');
      const ck = `${key}|${mat.name}`;
      let nm = recolored.get(ck);
      if (!nm) {
        const c = key === 'pack' ? new THREE.Color(mat.name === 'Brown' ? 0x3a3326 : 0x4a4a3a) : colorFor(key, mat.color);
        const n = new THREE.MeshStandardMaterial({
          color: c ?? mat.color, roughness: key === 'skin' ? 0.6 : 0.85, metalness: mat.name === 'Gold' || mat.name === 'Metal' ? 0.7 : 0,
          map: mat.map ?? null,
        });
        n.name = mat.name;
        recolored.set(ck, n);
        nm = n;
      }
      m.material = nm;
    });
    this.obj.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones[o.name] = o as THREE.Bone; });
    this.body.add(this.obj);
    this.root.add(this.body);

    const g = geo();
    if (look.hat !== undefined && !look.feather) {
      const hat = new THREE.Mesh(g.hat, stdMat(look.hat, 0.9));
      hat.castShadow = true;
      attach(this.bones.Head, hat, cal.hat);
      const band = new THREE.Mesh(g.band, stdMat(0x1a1410, 0.7));
      band.position.y = 0.03;
      hat.add(band);
    }
    if (look.feather) {
      const band = new THREE.Mesh(g.band, stdMat(0xb8322a, 0.7));
      attach(this.bones.Head, band, cal.hat.clone().multiply(new THREE.Matrix4().makeTranslation(0, -0.02, 0)));
      const f = new THREE.Mesh(g.feather, new THREE.MeshStandardMaterial({ color: 0xf2ecdc, side: THREE.DoubleSide, roughness: 0.9 }));
      f.position.set(0, 0.0, -0.13);
      f.rotation.x = -0.35;
      band.add(f);
    }
    if (look.bandana !== undefined) {
      const mask = new THREE.Mesh(g.mask, new THREE.MeshStandardMaterial({ color: look.bandana, roughness: 0.95, side: THREE.DoubleSide }));
      attach(this.bones.Head, mask, cal.mask);
    }
    this.gun = buildWeapon(look.weapon ?? 'revolver');
    attach(this.bones.WristR, this.gun, cal.gun);
    if (look.dynamite) {
      const belt = new THREE.Group();
      for (let i = 0; i < 4; i++) {
        const d = new THREE.Mesh(g.dyn, stdMat(0xb8282a, 0.6));
        d.position.set(i * 0.04, 0, 0);
        belt.add(d);
      }
      attach(this.bones.Hips, belt, cal.hips);
    }

    this.mixer = new THREE.AnimationMixer(this.obj);
    for (const clip of src.animations) {
      const n = clipName(clip.name);
      if (this.actions.has(n)) continue;
      const a = this.mixer.clipAction(clip);
      if (n === 'Death') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions.set(n, a);
    }
    this.play(this.armed ? 'Idle_Gun' : 'Idle', 0);
    this.mixer.update(Math.random() * 2);
  }

  private play(name: string, fade = 0.2, timeScale = 1) {
    const a = this.actions.get(name) ?? this.actions.get('Idle')!;
    a.timeScale = timeScale;
    if (this.current === a) return;
    if (name === 'Death' || name === 'Punch_Right' || name === 'Interact' || name === 'HitRecieve' || name === 'Idle_Gun_Shoot' || name === 'Gun_Shoot') a.reset();
    a.enabled = true;
    a.setEffectiveWeight(1);
    a.play();
    if (this.current && fade > 0) this.current.crossFadeTo(a, fade, false);
    else if (this.current) this.current.stop();
    this.current = a;
    this.currentName = name;
  }

  /** Короткая анимация поверх базовой: выстрел, удар, взаимодействие, попадание. */
  trigger(kind: 'shoot' | 'melee' | 'interact' | 'hit') {
    const map = { shoot: 'Idle_Gun_Shoot', melee: 'Punch_Right', interact: 'Interact', hit: 'HitRecieve' } as const;
    const dur = { shoot: 0.35, melee: 0.55, interact: 0.8, hit: 0.4 }[kind];
    this.oneShot = { name: map[kind], until: this.time + dur };
  }

  animate(dt: number, speed: number, crouched: boolean, aiming: boolean, life: Life) {
    this.time += dt;
    // LOD: дальние персонажи анимируются реже.
    const d2 = this.root.position.distanceToSquared(CharacterModel.camPos);
    this.lodAcc += dt;
    this.frame++;
    const step = d2 > 60 * 60 ? 4 : d2 > 30 * 30 ? 2 : 1;
    if (this.frame % step !== 0) return;
    const adt = this.lodAcc;
    this.lodAcc = 0;

    if (life !== 'ok') {
      this.oneShot = null;
      this.play('Death', 0.15);
    } else if (this.oneShot && this.time < this.oneShot.until) {
      this.play(this.oneShot.name, 0.08);
    } else {
      this.oneShot = null;
      if (speed > 4.2) this.play(aiming ? 'Run_Shoot' : 'Run', 0.2, speed / 5.5);
      else if (speed > 0.15) this.play('Walk', 0.2, Math.max(0.6, speed / (crouched ? 1.6 : 2.4)));
      else if (aiming) this.play('Idle_Gun_Pointing', 0.15);
      else this.play(this.armed ? 'Idle_Gun' : 'Idle', 0.25);
    }
    for (const s of this.saved) { s.bone.position.copy(s.p); s.bone.quaternion.copy(s.q); }
    this.saved.length = 0;
    this.mixer.update(adt);
    this.crouchK = THREE.MathUtils.damp(this.crouchK, crouched && life === 'ok' ? 1 : 0, 10, adt);
    if (this.crouchK > 0.01) this.applyCrouch(this.crouchK);
    this.body.position.y = 0;
  }

  /** Присед поверх любой анимации: опустить таз, согнуть ноги, наклонить корпус. */
  private applyCrouch(k: number) {
    const b = this.bones;
    for (const n of ['Hips', 'UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR', 'FootL', 'FootR', 'Torso']) {
      const bone = b[n];
      if (bone) this.saved.push({ bone, p: bone.position.clone(), q: bone.quaternion.clone() });
    }
    this.root.updateMatrixWorld(true);
    const rightAxis = tmpV.set(1, 0, 0).applyQuaternion(this.root.getWorldQuaternion(tmpQ)).clone();
    const rotWorld = (bone: THREE.Bone, angle: number) => {
      if (!bone || !bone.parent) return;
      const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion());
      const axisLocal = rightAxis.clone().applyQuaternion(pq.invert());
      bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axisLocal, angle));
      bone.updateMatrixWorld(true);
    };
    // Опускаем таз в мировых координатах.
    const hips = b.Hips;
    if (hips && hips.parent) {
      const C = CharacterModel.CROUCH;
      const drop = C.drop * k * (this.height / 1.83);
      const parentInv = tmpM.copy(hips.parent.matrixWorld).invert();
      const wp = hips.getWorldPosition(new THREE.Vector3());
      wp.y -= drop;
      wp.applyMatrix4(parentInv);
      hips.position.copy(wp);
      hips.updateMatrixWorld(true);
    }
    const C = CharacterModel.CROUCH;
    rotWorld(b.UpperLegL, C.thigh * k);
    rotWorld(b.UpperLegR, C.thigh * k);
    rotWorld(b.LowerLegL, C.knee * k);
    rotWorld(b.LowerLegR, C.knee * k);
    rotWorld(b.FootL, C.foot * k);
    rotWorld(b.FootR, C.foot * k);
    rotWorld(b.Torso, C.torso * k);
  }

  get anim() { return this.currentName; }
}
