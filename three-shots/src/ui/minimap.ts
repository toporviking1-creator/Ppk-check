// Тактическая миникарта (по курсу камеры) и полоса компаса.
// Врагов показываем, только если их видит кто-то из отряда — иначе карта ломала бы скрытность.
import type { Game } from '../game';
import type { Box } from '../world/collision';
import type { Enemy } from '../entities/enemy';

const COL = {
  bg: 'rgba(8,11,13,0.78)',
  grid: 'rgba(95,227,255,0.07)',
  building: 'rgba(214,201,176,0.30)',
  buildingEdge: 'rgba(240,230,210,0.55)',
  low: 'rgba(214,201,176,0.16)',
  hero: '#ffb547',
  bot: '#5fe3ff',
  down: '#ff4d3d',
  enemy: ['#f2efe8', '#ffd84d', '#ff9a3d', '#ff4d3d'],
  exit: '#5fe3ff',
  prisoner: '#7dff9a',
};

export class Minimap {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private compass: HTMLCanvasElement;
  private cg: CanvasRenderingContext2D;
  private statics: Box[] = [];
  private seen = new Set<Enemy>();
  private frame = 0;
  expanded = false;
  /** Метров на радиус карты. */
  private range = 34;

  constructor(parent: HTMLElement, compassParent: HTMLElement, game: Game) {
    this.el = document.createElement('div');
    this.el.id = 'minimap';
    this.canvas = document.createElement('canvas');
    this.el.appendChild(this.canvas);
    parent.appendChild(this.el);
    this.g = this.canvas.getContext('2d')!;
    this.compass = document.createElement('canvas');
    this.compass.id = 'compass';
    compassParent.appendChild(this.compass);
    this.cg = this.compass.getContext('2d')!;
    this.statics = game.world.boxes.filter((b) => b.blocksMove && b.maxY > 0.8 && b.minY < 1 && (b.maxX - b.minX) < 60 && (b.maxZ - b.minZ) < 60);
    this.el.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.expanded = !this.expanded; this.el.classList.toggle('big', this.expanded); });
  }

  /** Кого из врагов видит отряд (раз в несколько кадров). */
  private updateSeen(game: Game) {
    this.seen.clear();
    for (const e of game.enemies) {
      if (!e.alive) continue;
      for (const h of game.heroes) {
        if (h.life !== 'ok') continue;
        const dx = e.pos.x - h.pos.x, dz = e.pos.z - h.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 30 * 30) continue;
        if (d2 < 36 || !game.world.segmentBlocked(h.eye(), e.chest())) { this.seen.add(e); break; }
      }
    }
  }

  update(game: Game, planning: boolean) {
    this.frame++;
    const big = this.expanded || (planning && !game.input.touchActive);
    this.el.classList.toggle('big', big);
    const cssW = this.el.clientWidth || 140;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(cssW * dpr);
    if (this.canvas.width !== W) { this.canvas.width = this.canvas.height = W; }
    if (this.frame % 6 === 0) this.updateSeen(game);
    // Перерисовка через кадр на малой карте — экономим телефон.
    if (!big && this.frame % 2) { this.drawCompass(game); return; }
    const g = this.g;
    const range = big ? 70 : this.range;
    const s = W / 2 / range;
    const p = game.player;
    const yaw = game.tpc.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    const c = planning ? game.tpc.focus : p.pos;
    const cx = c.x, cz = c.z;
    const tx = (x: number, z: number): [number, number] => {
      const dx = x - cx, dz = z - cz;
      return [W / 2 + (dx * rx + dz * rz) * s, W / 2 - (dx * fx + dz * fz) * s];
    };
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, W);
    g.save();
    g.beginPath();
    g.rect(0, 0, W, W);
    g.clip();
    g.fillStyle = COL.bg;
    g.fillRect(0, 0, W, W);
    // сетка 10 м
    g.strokeStyle = COL.grid;
    g.lineWidth = 1;
    const step = 10;
    for (let k = -range - step; k <= range + step; k += step) {
      const gx = Math.round((cx + k) / step) * step, gz = Math.round((cz + k) / step) * step;
      let a = tx(gx, cz - range * 1.5), b = tx(gx, cz + range * 1.5);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      a = tx(cx - range * 1.5, gz); b = tx(cx + range * 1.5, gz);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    }
    // овраг
    {
      const pts = [tx(42, -60), tx(50, -60), tx(50, 60), tx(42, 60)];
      g.fillStyle = 'rgba(0,0,0,0.55)';
      g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill();
      const br = [tx(41, -2.6), tx(51, -2.6), tx(51, 2.6), tx(41, 2.6)];
      g.fillStyle = COL.low;
      g.beginPath(); br.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill();
    }
    // постройки и укрытия
    for (const b of this.statics) {
      if (b.maxX < cx - range * 1.5 || b.minX > cx + range * 1.5 || b.maxZ < cz - range * 1.5 || b.minZ > cz + range * 1.5) continue;
      const tall = b.wall || b.maxY > 2;
      const pts = [tx(b.minX, b.minZ), tx(b.maxX, b.minZ), tx(b.maxX, b.maxZ), tx(b.minX, b.maxZ)];
      g.fillStyle = tall ? COL.building : COL.low;
      g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill();
      if (tall) { g.strokeStyle = COL.buildingEdge; g.lineWidth = Math.max(1, dpr); g.stroke(); }
    }
    // выход
    const ex = game.town.exit;
    {
      const [x, y] = tx((ex.minX + ex.maxX) / 2, (ex.minZ + ex.maxZ) / 2);
      g.strokeStyle = COL.exit; g.lineWidth = 2 * dpr; g.setLineDash([4 * dpr, 3 * dpr]);
      g.beginPath(); g.arc(x, y, 6 * s, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    }
    // зоны приказов
    for (const z of game.orders.zones) {
      const [x, y] = tx(z.pos.x, z.pos.z);
      g.strokeStyle = COL.bot; g.lineWidth = 1.5 * dpr;
      g.beginPath(); g.arc(x, y, z.radius * s, 0, Math.PI * 2); g.stroke();
    }
    // пленник
    const pr = game.prisoner;
    if (pr.life !== 'dead') {
      const [x, y] = tx(pr.pos.x, pr.pos.z);
      g.fillStyle = COL.prisoner;
      g.beginPath(); g.moveTo(x, y - 6 * dpr); g.lineTo(x + 5 * dpr, y); g.lineTo(x, y + 6 * dpr); g.lineTo(x - 5 * dpr, y); g.closePath(); g.fill();
    }
    // враги в поле зрения отряда (в планировании — все, кого видели)
    for (const e of game.enemies) {
      if (!this.seen.has(e)) continue;
      const [x, y] = tx(e.pos.x, e.pos.z);
      const lvl = e.life !== 'ok' ? -1 : e.state === 'combat' ? 3 : e.state === 'search' ? 2 : e.state === 'suspicious' ? 1 : 0;
      if (lvl < 0) {
        g.strokeStyle = 'rgba(242,239,232,0.5)'; g.lineWidth = 1.5 * dpr;
        g.beginPath(); g.moveTo(x - 3 * dpr, y - 3 * dpr); g.lineTo(x + 3 * dpr, y + 3 * dpr); g.moveTo(x + 3 * dpr, y - 3 * dpr); g.lineTo(x - 3 * dpr, y + 3 * dpr); g.stroke();
        continue;
      }
      // конус взгляда
      const ang = e.yaw;
      const vx = Math.sin(ang), vz = Math.cos(ang);
      const dirx = vx * rx + vz * rz, diry = -(vx * fx + vz * fz);
      const a0 = Math.atan2(diry, dirx);
      g.fillStyle = lvl ? 'rgba(255,77,61,0.22)' : 'rgba(242,239,232,0.13)';
      g.beginPath(); g.moveTo(x, y); g.arc(x, y, 9 * s, a0 - 0.6, a0 + 0.6); g.closePath(); g.fill();
      g.fillStyle = COL.enemy[lvl];
      g.beginPath(); g.arc(x, y, 3.6 * dpr, 0, Math.PI * 2); g.fill();
    }
    // герои
    game.heroes.forEach((h) => {
      if (h.life === 'dead') return;
      const [x, y] = tx(h.pos.x, h.pos.z);
      const col = h.life !== 'ok' ? COL.down : h.isPlayer ? COL.hero : COL.bot;
      const vx = Math.sin(h.yaw), vz = Math.cos(h.yaw);
      const dx = vx * rx + vz * rz, dy = -(vx * fx + vz * fz);
      const a = Math.atan2(dy, dx), r = (h.isPlayer ? 7 : 5.5) * dpr;
      g.fillStyle = col;
      g.strokeStyle = '#000'; g.lineWidth = 1.5 * dpr;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      g.lineTo(x + Math.cos(a + 2.5) * r * 0.8, y + Math.sin(a + 2.5) * r * 0.8);
      g.lineTo(x + Math.cos(a + Math.PI) * r * 0.3, y + Math.sin(a + Math.PI) * r * 0.3);
      g.lineTo(x + Math.cos(a - 2.5) * r * 0.8, y + Math.sin(a - 2.5) * r * 0.8);
      g.closePath(); g.stroke(); g.fill();
    });
    g.restore();
    // рамка с уголками
    g.strokeStyle = 'rgba(242,239,232,0.35)'; g.lineWidth = dpr;
    g.strokeRect(0.5, 0.5, W - 1, W - 1);
    g.strokeStyle = COL.hero; g.lineWidth = 2 * dpr;
    const L = W * 0.12;
    for (const [x, y, sx, sy] of [[0, 0, 1, 1], [W, 0, -1, 1], [0, W, 1, -1], [W, W, -1, -1]]) {
      g.beginPath(); g.moveTo(x + sx * L, y + sy); g.lineTo(x + sx, y + sy); g.lineTo(x + sx, y + sy * L); g.stroke();
    }
    g.fillStyle = 'rgba(242,239,232,0.7)';
    g.font = `${10 * dpr}px Bahnschrift, 'Roboto Condensed', 'Arial Narrow', sans-serif`;
    g.fillText(`${range * 2} М`, 6 * dpr, W - 6 * dpr);
    this.drawCompass(game);
  }

  private drawCompass(game: Game) {
    const cssW = this.compass.clientWidth || 260, cssH = this.compass.clientHeight || 24;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(cssW * dpr), H = Math.round(cssH * dpr);
    if (this.compass.width !== W || this.compass.height !== H) { this.compass.width = W; this.compass.height = H; }
    const g = this.cg;
    g.clearRect(0, 0, W, H);
    const yaw = game.tpc.yaw;
    const bearing = (Math.atan2(Math.sin(yaw), -Math.cos(yaw)) * 180) / Math.PI; // 0 — север (−z)
    const span = 120; // градусов на ширину
    const pxPerDeg = W / span;
    g.font = `600 ${11 * dpr}px Bahnschrift, 'Roboto Condensed', 'Arial Narrow', sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    const names: Record<number, string> = { 0: 'С', 45: 'СВ', 90: 'В', 135: 'ЮВ', 180: 'Ю', 225: 'ЮЗ', 270: 'З', 315: 'СЗ' };
    for (let d = Math.floor((bearing - span / 2) / 15) * 15; d <= bearing + span / 2; d += 15) {
      const x = W / 2 + (d - bearing) * pxPerDeg;
      const dn = ((d % 360) + 360) % 360;
      const major = dn % 45 === 0;
      g.fillStyle = major ? 'rgba(242,239,232,0.95)' : 'rgba(242,239,232,0.45)';
      g.fillRect(x - dpr / 2, H - (major ? 7 : 4) * dpr, dpr, (major ? 7 : 4) * dpr);
      if (major) g.fillText(names[dn], x, 1 * dpr);
    }
    // метка цели: склад (пленник) или выход
    const p = game.player.pos;
    const tgt = game.prisoner.tied ? game.prisoner.pos : { x: (game.town.exit.minX + game.town.exit.maxX) / 2, z: 0 };
    const tb = (Math.atan2(tgt.x - p.x, -(tgt.z - p.z)) * 180) / Math.PI;
    let dd = tb - bearing;
    dd = ((dd + 540) % 360) - 180;
    const x = W / 2 + Math.max(-span / 2, Math.min(span / 2, dd)) * pxPerDeg;
    g.fillStyle = game.prisoner.tied ? COL.prisoner : COL.exit;
    g.beginPath(); g.moveTo(x, H - 1); g.lineTo(x - 5 * dpr, H - 9 * dpr); g.lineTo(x + 5 * dpr, H - 9 * dpr); g.closePath(); g.fill();
    // центр
    g.fillStyle = COL.hero;
    g.fillRect(W / 2 - dpr, 0, 2 * dpr, H);
  }
}
