// Конвейер рендера: свет заката (HDRI + солнце), постобработка (bloom, цветокор, виньетка,
// тактические режимы) и адаптивное разрешение под целевые 30–45 FPS на телефоне.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { getAssets } from './assets';

export type Quality = 'low' | 'medium' | 'high';

export const isTouch = () => matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

export function defaultQuality(): Quality {
  const saved = localStorage.getItem('ts-quality') as Quality | null;
  if (saved === 'low' || saved === 'medium' || saved === 'high') return saved;
  return isTouch() ? 'medium' : 'high';
}

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    vignette: { value: 0.75 },
    hurt: { value: 0 },
    plan: { value: 0 },
    slow: { value: 0 },
    time: { value: 0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float vignette, hurt, plan, slow, time;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // мягкая S-кривая
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.18);
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      // тёплый «вестерн»-тон: тени в коричневый, света в золото
      c += mix(vec3(0.01, -0.004, -0.02), vec3(0.03, 0.012, -0.025), smoothstep(0.15, 0.85, l));
      c = mix(vec3(l), c, 1.14);
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      // тактический режим (планирование): холодный монохром + сетка-скан
      if (plan > 0.0) {
        vec3 tac = vec3(l * 0.75, l * 0.95, l * 1.05) + vec3(0.0, 0.02, 0.04);
        float scan = 0.94 + 0.06 * sin(vUv.y * 900.0);
        c = mix(c, tac * scan, plan * 0.75);
      }
      // замедление (Веер): лёгкая десатурация к краям
      if (slow > 0.0) c = mix(c, vec3(l) * vec3(1.05, 0.95, 0.85), slow * smoothstep(0.05, 0.35, r2) * 0.8);
      c *= 1.0 - r2 * vignette;
      // ранение: красный край
      c = mix(c, vec3(0.55, 0.02, 0.0), hurt * smoothstep(0.08, 0.4, r2));
      c += (hash(vUv * 1000.0 + time) - 0.5) * 0.018;
      gl_FragColor = vec4(c, 1.0);
    }`,
};

export class RenderPipeline {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  quality: Quality;
  dpr = 1;
  private maxDpr = 1;
  private minDpr = 0.6;
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private grade: ShaderPass | null = null;
  private frameAcc = 0;
  private frames = 0;
  private lowStreak = 0;
  hurt = 0;
  plan = 0;
  slow = 0;
  /** Направление на солнце (от земли). */
  static readonly SUN_DIR = new THREE.Vector3(0.62, 1.15, 0.42).normalize();
  private shadowExtent = 34;

  constructor(readonly renderer: THREE.WebGLRenderer, readonly scene: THREE.Scene, readonly camera: THREE.PerspectiveCamera, quality: Quality) {
    this.quality = quality;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    // Окружение из HDRI — мягкое заполнение и отражения на PBR-материалах.
    const pm = new THREE.PMREMGenerator(renderer);
    const env = pm.fromEquirectangular(getAssets().hdr).texture;
    pm.dispose();
    scene.environment = env;
    scene.environmentIntensity = 0.32;
    scene.background = null;
    scene.fog = new THREE.Fog(0xe9cfa4, 70, 300);
    scene.add(makeSky());

    // Яркий тёплый день: высокое солнце, голубоватое небо, тёплый отражённый свет от песка.
    this.hemi = new THREE.HemisphereLight(0xc4dcff, 0xc0935f, 1.05);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffeccc, 3.1);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);
    this.applyQuality();
  }

  setQuality(q: Quality) {
    this.quality = q;
    localStorage.setItem('ts-quality', q);
    this.applyQuality();
  }

  private applyQuality() {
    const q = this.quality;
    const dev = window.devicePixelRatio || 1;
    this.maxDpr = q === 'high' ? Math.min(dev, 2) : q === 'medium' ? Math.min(dev, 1.5) : 1;
    this.minDpr = q === 'low' ? 0.6 : 0.75;
    this.dpr = Math.min(this.maxDpr, q === 'medium' ? 1.25 : this.maxDpr);
    const size = q === 'high' ? 2048 : 1024;
    this.shadowExtent = q === 'high' ? 34 : 28;
    const sc = this.sun.shadow.camera;
    sc.left = -this.shadowExtent; sc.right = this.shadowExtent; sc.top = this.shadowExtent; sc.bottom = -this.shadowExtent;
    sc.near = 1; sc.far = 220;
    sc.updateProjectionMatrix();
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.composer?.dispose();
    this.composer = null; this.bloom = null; this.grade = null;
    if (q !== 'low') {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: q === 'high' ? 4 : 2 });
      const comp = new EffectComposer(this.renderer, rt);
      comp.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.28, 0.45, 0.95);
      comp.addPass(this.bloom);
      comp.addPass(new OutputPass());
      this.grade = new ShaderPass(GradeShader);
      comp.addPass(this.grade);
      this.composer = comp;
    }
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) {
      this.composer.setPixelRatio(this.dpr);
      this.composer.setSize(w, h);
      // bloom на четверти разрешения — дёшево и мягко
      this.bloom?.setSize(Math.max(64, (w * this.dpr) / 2), Math.max(64, (h * this.dpr) / 2));
    }
  }

  /** Тень и солнце следуют за точкой фокуса; привязка к текселю убирает мерцание. */
  follow(p: THREE.Vector3) {
    const ext = this.shadowExtent, texel = (ext * 2) / this.sun.shadow.mapSize.x;
    const x = Math.round(p.x / texel) * texel, z = Math.round(p.z / texel) * texel;
    const d = RenderPipeline.SUN_DIR;
    this.sun.position.set(x + d.x * 100, d.y * 100, z + d.z * 100);
    this.sun.target.position.set(x, 0, z);
  }

  render(realDt: number) {
    // адаптивное разрешение
    this.frameAcc += realDt; this.frames++;
    if (this.frameAcc > 1.5) {
      const fps = this.frames / this.frameAcc;
      this.frameAcc = 0; this.frames = 0;
      if (fps < 29 && this.dpr > this.minDpr) { this.dpr = Math.max(this.minDpr, this.dpr - 0.15); this.resize(); }
      else if (fps > 52 && this.dpr < this.maxDpr) { this.dpr = Math.min(this.maxDpr, this.dpr + 0.1); this.resize(); }
      if (fps < 24 && this.dpr <= this.minDpr) { if (++this.lowStreak >= 3 && this.bloom?.enabled) this.bloom.enabled = false; }
      else this.lowStreak = 0;
    }
    if (this.composer && this.grade) {
      const u = this.grade.uniforms;
      u.hurt.value = this.hurt;
      u.plan.value = this.plan;
      u.slow.value = this.slow;
      u.time.value = (u.time.value + realDt) % 100;
      this.composer.render(realDt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}

function makeSky(): THREE.Mesh {
  const R = 380;
  const geo = new THREE.SphereGeometry(R, 32, 16);
  const top = new THREE.Color(0x5d93cf), mid = new THREE.Color(0xa9c7e6), hor = new THREE.Color(0xf2dcb4), low = new THREE.Color(0xd9b98a);
  const sunC = new THREE.Color(0xfff2d6);
  const sd = RenderPipeline.SUN_DIR;
  const pos = geo.getAttribute('position');
  const colors: number[] = [];
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
    const y = v.y;
    if (y < 0) c.copy(hor).lerp(low, Math.min(1, -y * 4));
    else if (y > 0.22) c.copy(mid).lerp(top, Math.min(1, (y - 0.22) / 0.6));
    else c.copy(hor).lerp(mid, y / 0.22);
    const s = Math.max(0, v.dot(sd));
    c.lerp(sunC, Math.pow(s, 6) * 0.8 * (1 - Math.min(1, Math.abs(y) * 1.5)));
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  // солнечный диск с HDR-яркостью — его подхватывает bloom
  const discMat = new THREE.MeshBasicMaterial({ fog: false, depthWrite: false });
  discMat.color.setRGB(7, 4.6, 2.4);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(11, 32), discMat);
  disc.position.copy(sd).multiplyScalar(R * 0.95);
  disc.lookAt(0, 0, 0);
  void disc; // днём солнце высоко и в кадр не попадает
  // гало
  const hc = document.createElement('canvas');
  hc.width = hc.height = 128;
  const g = hc.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,200,130,0.9)'); grd.addColorStop(0.25, 'rgba(255,160,90,0.35)'); grd.addColorStop(1, 'rgba(255,120,60,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(150, 150), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(hc), transparent: true, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.position.copy(sd).multiplyScalar(R * 0.94);
  halo.lookAt(0, 0, 0);
  void halo;
  m.renderOrder = -1;
  m.frustumCulled = false;
  m.onBeforeRender = (_r, _s, cam) => { m.position.copy(cam.position); };
  return m;
}

/** Пылинки в лучах заката вокруг камеры. */
export class Dust {
  readonly points: THREE.Points;
  private vel: Float32Array;
  private readonly N = 220;
  private readonly S = 36;
  constructor(scene: THREE.Scene) {
    const pos = new Float32Array(this.N * 3);
    this.vel = new Float32Array(this.N * 3);
    for (let i = 0; i < this.N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.S;
      pos[i * 3 + 1] = Math.random() * 8;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this.S;
      this.vel[i * 3] = 0.3 + Math.random() * 0.5;
      this.vel[i * 3 + 1] = (Math.random() - 0.5) * 0.1;
      this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const x = c.getContext('2d')!;
    const grd = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = grd; x.fillRect(0, 0, 32, 32);
    const m = new THREE.PointsMaterial({ size: 0.09, map: new THREE.CanvasTexture(c), color: 0xffd6a0, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  update(dt: number, center: THREE.Vector3) {
    const p = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const a = p.array as Float32Array, h = this.S / 2;
    for (let i = 0; i < this.N; i++) {
      const k = i * 3;
      a[k] += this.vel[k] * dt; a[k + 1] += this.vel[k + 1] * dt; a[k + 2] += this.vel[k + 2] * dt;
      // держим облако вокруг камеры
      if (a[k] - center.x > h) a[k] -= this.S; else if (a[k] - center.x < -h) a[k] += this.S;
      if (a[k + 2] - center.z > h) a[k + 2] -= this.S; else if (a[k + 2] - center.z < -h) a[k + 2] += this.S;
      if (a[k + 1] > 8) a[k + 1] = 0.2; else if (a[k + 1] < 0.1) a[k + 1] = 7.8;
    }
    p.needsUpdate = true;
  }
}
