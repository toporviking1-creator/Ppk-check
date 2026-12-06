// Простая геометрия мира: набор AABB-коробок. Используется для движения,
// линии видимости, выстрелов, затухания звука сквозь стены и камеры.

export interface Box {
  minX: number; maxX: number;
  minY: number; maxY: number;
  minZ: number; maxZ: number;
  /** Мешает ходьбе. */
  blocksMove: boolean;
  /** Мешает взгляду и пулям. */
  blocksSight: boolean;
  /** Сплошная стена здания — глушит звук. */
  wall: boolean;
  /** Можно прижаться как к укрытию. */
  cover: boolean;
  /** Отключаемая коробка (например, крыша, которую прячем). */
  tag?: string;
}

export interface V3 { x: number; y: number; z: number }

export function makeBox(
  x0: number, z0: number, x1: number, z1: number, h: number,
  opts: Partial<Pick<Box, 'blocksMove' | 'blocksSight' | 'wall' | 'cover' | 'tag'>> & { y0?: number } = {},
): Box {
  return {
    minX: Math.min(x0, x1), maxX: Math.max(x0, x1),
    minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1),
    minY: opts.y0 ?? 0, maxY: (opts.y0 ?? 0) + h,
    blocksMove: opts.blocksMove ?? true,
    blocksSight: opts.blocksSight ?? true,
    wall: opts.wall ?? false,
    cover: opts.cover ?? true,
    tag: opts.tag,
  };
}

export class World {
  boxes: Box[] = [];

  add(b: Box) { this.boxes.push(b); return b; }

  /**
   * Луч от origin по направлению dir (не обязательно единичному) на длину maxT
   * (в единицах dir). Возвращает t ближайшего пересечения или Infinity.
   */
  raycast(o: V3, d: V3, maxT: number, filter: (b: Box) => boolean = (b) => b.blocksSight): number {
    let best = Infinity;
    for (const b of this.boxes) {
      if (!filter(b)) continue;
      const t = rayBox(o, d, b);
      if (t >= 0 && t < maxT && t < best) best = t;
    }
    return best;
  }

  /** Есть ли препятствие на отрезке a→b. */
  segmentBlocked(a: V3, b: V3, filter?: (b: Box) => boolean): boolean {
    const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    return this.raycast(a, d, 1, filter) < 1;
  }

  /** Сколько сплошных стен пересекает отрезок (для затухания звука). */
  wallsBetween(a: V3, b: V3): number {
    const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    let n = 0;
    for (const bx of this.boxes) {
      if (!bx.wall) continue;
      const t = rayBox(a, d, bx);
      if (t >= 0 && t < 1) n++;
    }
    return n;
  }

  /** Выталкивает круг (персонажа) из коробок. y — уровень ног. */
  resolveCircle(p: V3, r: number) {
    for (let iter = 0; iter < 2; iter++) {
      for (const b of this.boxes) {
        if (!b.blocksMove) continue;
        if (b.maxY < p.y + 0.3 || b.minY > p.y + 1.6) continue;
        const cx = clamp(p.x, b.minX, b.maxX);
        const cz = clamp(p.z, b.minZ, b.maxZ);
        let dx = p.x - cx, dz = p.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 < 1e-8) {
          // Центр внутри коробки — выталкиваем по кратчайшей оси.
          const pushes = [
            [p.x - b.minX, -1, 0], [b.maxX - p.x, 1, 0],
            [p.z - b.minZ, 0, -1], [b.maxZ - p.z, 0, 1],
          ];
          pushes.sort((u, v) => u[0] - v[0]);
          const [dist, nx, nz] = pushes[0];
          p.x += nx * (dist + r);
          p.z += nz * (dist + r);
        } else {
          const d = Math.sqrt(d2);
          dx /= d; dz /= d;
          p.x = cx + dx * r;
          p.z = cz + dz * r;
        }
      }
    }
  }

  /** Ближайшая коробка-укрытие и точка на её контуре в радиусе maxDist. */
  nearestCover(p: V3, maxDist: number): { box: Box; point: { x: number; z: number }; nx: number; nz: number; dist: number } | null {
    let best: ReturnType<World['nearestCover']> = null;
    for (const b of this.boxes) {
      if (!b.cover || !b.blocksMove) continue;
      if (b.maxY - b.minY < 0.8 || b.minY > p.y + 0.5) continue;
      const cx = clamp(p.x, b.minX, b.maxX);
      const cz = clamp(p.z, b.minZ, b.maxZ);
      const dx = p.x - cx, dz = p.z - cz;
      const d = Math.hypot(dx, dz);
      if (d < 1e-4 || d > maxDist) continue;
      if (!best || d < best.dist) best = { box: b, point: { x: cx, z: cz }, nx: dx / d, nz: dz / d, dist: d };
    }
    return best;
  }
}

export function clamp(v: number, a: number, b: number) { return v < a ? a : v > b ? b : v; }

/** Пересечение луча с AABB (метод плит). Возвращает t входа (>=0) или -1. */
export function rayBox(o: V3, d: V3, b: Box): number {
  let tmin = -Infinity, tmax = Infinity;
  const axes: [number, number, number, number][] = [
    [o.x, d.x, b.minX, b.maxX], [o.y, d.y, b.minY, b.maxY], [o.z, d.z, b.minZ, b.maxZ],
  ];
  for (const [oo, dd, mn, mx] of axes) {
    if (Math.abs(dd) < 1e-9) {
      if (oo < mn || oo > mx) return -1;
    } else {
      let t1 = (mn - oo) / dd, t2 = (mx - oo) / dd;
      if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
  }
  if (tmax < 0) return -1;
  return tmin >= 0 ? tmin : 0;
}
