// Навигационная сетка 1×1 м и поиск пути A* со сглаживанием.
import type { World } from './collision';

export interface P2 { x: number; z: number }

export class NavGrid {
  readonly w: number;
  readonly h: number;
  readonly blocked: Uint8Array;

  constructor(readonly minX: number, readonly minZ: number, maxX: number, maxZ: number, readonly cell = 1) {
    this.w = Math.ceil((maxX - minX) / cell);
    this.h = Math.ceil((maxZ - minZ) / cell);
    this.blocked = new Uint8Array(this.w * this.h);
  }

  bake(world: World, radius: number) {
    this.blocked.fill(0);
    for (const b of world.boxes) {
      if (!b.blocksMove || b.minY > 1.0) continue;
      const x0 = Math.floor((b.minX - radius - this.minX) / this.cell);
      const x1 = Math.floor((b.maxX + radius - this.minX) / this.cell);
      const z0 = Math.floor((b.minZ - radius - this.minZ) / this.cell);
      const z1 = Math.floor((b.maxZ + radius - this.minZ) / this.cell);
      for (let z = Math.max(0, z0); z <= Math.min(this.h - 1, z1); z++)
        for (let x = Math.max(0, x0); x <= Math.min(this.w - 1, x1); x++) {
          // Клетка блокируется, если её центр внутри раздутой коробки.
          const cx = this.minX + (x + 0.5) * this.cell, cz = this.minZ + (z + 0.5) * this.cell;
          if (cx > b.minX - radius && cx < b.maxX + radius && cz > b.minZ - radius && cz < b.maxZ + radius)
            this.blocked[z * this.w + x] = 1;
        }
    }
  }

  toCell(p: P2): [number, number] {
    return [Math.floor((p.x - this.minX) / this.cell), Math.floor((p.z - this.minZ) / this.cell)];
  }
  center(x: number, z: number): P2 {
    return { x: this.minX + (x + 0.5) * this.cell, z: this.minZ + (z + 0.5) * this.cell };
  }
  isFree(x: number, z: number) {
    return x >= 0 && z >= 0 && x < this.w && z < this.h && !this.blocked[z * this.w + x];
  }
  isFreeAt(p: P2) {
    const [x, z] = this.toCell(p);
    return this.isFree(x, z);
  }

  /** Ближайшая свободная клетка (поиск по спирали). */
  nearestFree(p: P2): [number, number] | null {
    const [cx, cz] = this.toCell(p);
    if (this.isFree(cx, cz)) return [cx, cz];
    for (let r = 1; r < 12; r++)
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          if (this.isFree(cx + dx, cz + dz)) return [cx + dx, cz + dz];
        }
    return null;
  }

  /** Прямая проходимость по сетке (для сглаживания пути). */
  lineFree(a: P2, b: P2): boolean {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.ceil(d / (this.cell * 0.5));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (!this.isFreeAt({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false;
    }
    return true;
  }

  findPath(from: P2, to: P2, maxNodes = 6000): P2[] | null {
    const s = this.nearestFree(from), g = this.nearestFree(to);
    if (!s || !g) return null;
    const W = this.w;
    const start = s[1] * W + s[0], goal = g[1] * W + g[0];
    if (start === goal) return [to];
    const gScore = new Map<number, number>([[start, 0]]);
    const came = new Map<number, number>();
    const open = new MinHeap();
    const hz = (i: number) => {
      const dx = Math.abs((i % W) - g[0]), dz = Math.abs(Math.floor(i / W) - g[1]);
      return Math.max(dx, dz) + 0.414 * Math.min(dx, dz);
    };
    open.push(start, hz(start));
    const closed = new Set<number>();
    let expanded = 0;
    while (open.size) {
      const cur = open.pop();
      if (cur === goal) break;
      if (closed.has(cur)) continue;
      closed.add(cur);
      if (++expanded > maxNodes) return null;
      const cx = cur % W, cz = Math.floor(cur / W);
      const gc = gScore.get(cur)!;
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = cx + dx, nz = cz + dz;
          if (!this.isFree(nx, nz)) continue;
          if (dx && dz && (!this.isFree(cx + dx, cz) || !this.isFree(cx, cz + dz))) continue;
          const ni = nz * W + nx;
          const ng = gc + (dx && dz ? 1.414 : 1);
          if (ng < (gScore.get(ni) ?? Infinity)) {
            gScore.set(ni, ng);
            came.set(ni, cur);
            open.push(ni, ng + hz(ni));
          }
        }
    }
    if (!came.has(goal)) return null;
    const cells: P2[] = [];
    for (let c = goal; c !== start; c = came.get(c)!) cells.push(this.center(c % W, Math.floor(c / W)));
    cells.reverse();
    cells[cells.length - 1] = this.isFreeAt(to) ? { x: to.x, z: to.z } : cells[cells.length - 1];
    // Сглаживание: выкидываем промежуточные точки, если видна дальняя.
    const out: P2[] = [];
    let anchor: P2 = from;
    let i = 0;
    while (i < cells.length) {
      let j = cells.length - 1;
      while (j > i && !this.lineFree(anchor, cells[j])) j--;
      out.push(cells[j]);
      anchor = cells[j];
      i = j + 1;
    }
    return out;
  }
}

class MinHeap {
  private a: number[] = [];
  private p: number[] = [];
  get size() { return this.a.length; }
  push(v: number, pr: number) {
    const a = this.a, p = this.p;
    a.push(v); p.push(pr);
    let i = a.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (p[j] <= p[i]) break;
      [a[i], a[j]] = [a[j], a[i]]; [p[i], p[j]] = [p[j], p[i]];
      i = j;
    }
  }
  pop(): number {
    const a = this.a, p = this.p;
    const top = a[0];
    const lv = a.pop()!, lp = p.pop()!;
    if (a.length) {
      a[0] = lv; p[0] = lp;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && p[l] < p[m]) m = l;
        if (r < a.length && p[r] < p[m]) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]]; [p[i], p[m]] = [p[m], p[i]];
        i = m;
      }
    }
    return top;
  }
}
