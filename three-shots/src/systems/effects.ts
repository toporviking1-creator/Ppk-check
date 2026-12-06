// Визуальные эффекты: трассеры, вспышки, взрывы, кольца звука, маркеры.
import * as THREE from 'three';
import type { V3 } from '../world/collision';

interface Fx { obj: THREE.Object3D; life: number; max: number; kind: 'tracer' | 'flash' | 'ring' | 'boom' }

export class Effects {
  private list: Fx[] = [];
  private tracerMat = new THREE.LineBasicMaterial({ color: 0xfff1a8, transparent: true });
  private ringGeo = new THREE.RingGeometry(0.92, 1, 48);

  private bloodTex: THREE.CanvasTexture | null = null;
  private decals: THREE.Mesh[] = [];
  constructor(private scene: THREE.Scene) {}

  /** Пятно крови на земле (остаётся). */
  blood(p: V3) {
    if (!this.bloodTex) {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const x = c.getContext('2d')!;
      for (let i = 0; i < 26; i++) {
        const r = i === 0 ? 30 : 4 + Math.random() * 12;
        const a = Math.random() * Math.PI * 2, d = i === 0 ? 0 : 14 + Math.random() * 38;
        x.fillStyle = `rgba(${90 + Math.random() * 40},${8 + Math.random() * 10},${6},${0.85})`;
        x.beginPath(); x.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0, Math.PI * 2); x.fill();
      }
      this.bloodTex = new THREE.CanvasTexture(c);
      this.bloodTex.colorSpace = THREE.SRGBColorSpace;
    }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ map: this.bloodTex, transparent: true, roughness: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
    const s = 1.3 + Math.random() * 0.6;
    m.scale.set(s, s, 1);
    m.position.set(p.x, (p.y ?? 0) + 0.03, p.z);
    m.receiveShadow = true;
    this.scene.add(m);
    this.decals.push(m);
    if (this.decals.length > 30) { const o = this.decals.shift()!; this.scene.remove(o); o.geometry.dispose(); }
  }

  tracer(a: V3, b: V3, color = 0xfff1a8) {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z)]);
    const m = this.tracerMat.clone();
    m.color.setHex(color);
    const l = new THREE.Line(g, m);
    this.scene.add(l);
    this.list.push({ obj: l, life: 0.15, max: 0.15, kind: 'tracer' });
  }

  flash(p: V3, color = 0xffd27a, size = 0.25) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 6), new THREE.MeshBasicMaterial({ color, transparent: true }));
    m.position.set(p.x, p.y, p.z);
    this.scene.add(m);
    this.list.push({ obj: m, life: 0.08, max: 0.08, kind: 'flash' });
  }

  /** Расходящееся кольцо звука (видно в режиме планирования). */
  ring(p: V3, radius: number, color: number) {
    const m = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(p.x, 0.15, p.z);
    m.userData.radius = radius;
    this.scene.add(m);
    this.list.push({ obj: m, life: 0.9, max: 0.9, kind: 'ring' });
  }

  explosion(p: V3, radius: number) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true }));
    m.position.set(p.x, p.y + 0.5, p.z);
    m.userData.radius = radius;
    this.scene.add(m);
    this.list.push({ obj: m, life: 0.6, max: 0.6, kind: 'boom' });
    const light = new THREE.PointLight(0xffa040, 40, radius * 4);
    light.position.set(p.x, p.y + 2, p.z);
    this.scene.add(light);
    this.list.push({ obj: light, life: 0.4, max: 0.4, kind: 'flash' });
  }

  update(dt: number) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const f = this.list[i];
      f.life -= dt;
      const k = Math.max(0, f.life / f.max);
      const o = f.obj as THREE.Mesh;
      const mat = o.material as THREE.Material & { opacity: number } | undefined;
      if (f.kind === 'ring') o.scale.setScalar(Math.max(0.1, (1 - k) * (o.userData.radius as number)));
      if (f.kind === 'boom') o.scale.setScalar(0.5 + (1 - k) * (o.userData.radius as number));
      if (mat && 'opacity' in mat) mat.opacity = k * (f.kind === 'ring' ? 0.8 : 1);
      if (f.life <= 0) {
        this.scene.remove(f.obj);
        if (o.geometry && o.geometry !== this.ringGeo) o.geometry.dispose();
        if (mat) mat.dispose();
        this.list.splice(i, 1);
      }
    }
  }
}
