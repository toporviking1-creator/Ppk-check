// Режим «Затаив дыхание»: время 5%, камера сверху-сзади, приказы ботам по карте
// без проверки канала связи. Не дольше 20 с реального времени, перезарядка 60 с.
import * as THREE from 'three';
import type { Game } from '../game';
import { sfx } from '../core/audio';
import type { Enemy } from '../entities/enemy';
import { traceShot } from './combat';
import { CONDS } from '../ui/radial';

export const PLAN_LIMIT = 20;
export const PLAN_COOLDOWN = 60;

export class PlanningMode {
  active = false;
  selected = 1;
  /** Остаток времени режима, с реального времени. */
  left = 0;
  /** Перезарядка, с реального времени. */
  cooldown = 0;
  private target: { point: THREE.Vector3; enemy: Enemy | null } | null = null;
  private raycaster = new THREE.Raycaster();

  constructor(private game: Game) {}

  canEnter(): string | null {
    const g = this.game;
    if (g.player.life !== 'ok') return 'герой ранен';
    if (g.enemySys.playerDetected()) return 'вас обнаружили';
    if (this.cooldown > 0) return `перезарядка ${Math.ceil(this.cooldown)} с`;
    if (!g.heroes.some((h) => !h.isPlayer && h.life === 'ok')) return 'некому отдавать приказы';
    return null;
  }

  enter() {
    const g = this.game;
    const why = this.canEnter();
    if (why) { sfx.fail(); g.hud.toast(`«Затаив дыхание» недоступно: ${why}`, 'warn', 2.5); return; }
    this.active = true;
    this.left = PLAN_LIMIT;
    g.input.releaseAll();
    g.player.aiming = false;
    g.kbm.unlock();
    if (g.heroes[this.selected]?.isPlayer || g.heroes[this.selected]?.life !== 'ok') this.selectFirst();
    g.hud.planbar.classList.remove('hidden');
    sfx.click();
  }

  exit(reason = '') {
    const g = this.game;
    if (!this.active) return;
    this.active = false;
    this.cooldown = PLAN_COOLDOWN;
    if (g.orders.radial.open) g.orders.radial.cancel();
    g.hud.planbar.classList.add('hidden');
    if (reason) g.hud.toast(reason, 'warn', 2.5);
    g.kbm.lock();
  }

  private selectFirst() {
    const i = this.game.heroes.findIndex((h) => !h.isPlayer && h.life === 'ok');
    if (i >= 0) this.selected = i;
  }

  select(i: number) {
    const h = this.game.heroes[i];
    if (!h || h.isPlayer || h.life !== 'ok') return;
    this.selected = i;
    sfx.click();
  }

  updateInput(realDt: number) {
    const g = this.game, inp = g.input;
    if (!this.active) {
      if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - realDt);
      if (inp.wasPressed('plan')) this.enter();
      return;
    }
    this.left -= realDt;
    if (inp.wasPressed('plan') || inp.wasPressed('pause')) { this.exit(); return; }
    if (this.left <= 0) { this.exit('Дыхание кончилось — время пошло'); return; }
    if (g.enemySys.playerDetected()) { this.exit('Вас обнаружили!'); return; }
    if (g.player.life !== 'ok') { this.exit(); return; }

    const radial = g.orders.radial;
    if (!radial.open) {
      if (inp.wasPressed('hero1')) this.select(0);
      if (inp.wasPressed('hero2')) this.select(1);
      if (inp.wasPressed('hero3')) this.select(2);
      if (g.heroes[this.selected]?.life !== 'ok') this.selectFirst();
      // Сдвиг камеры WASD.
      const f = g.tpc.flatForward(), r = g.tpc.right();
      g.tpc.planPan.addScaledVector(f, inp.move.y * 18 * realDt).addScaledVector(r, inp.move.x * 18 * realDt);
      if (g.tpc.planPan.length() > 60) g.tpc.planPan.setLength(60);
      if (inp.wasPressed('zone')) { const t = this.pick(); g.orders.placeZone(t.point); }
      if (inp.wasPressed('fire')) {
        this.target = this.pick();
        const px = ((inp.pointer.x + 1) / 2) * window.innerWidth;
        const py = ((1 - inp.pointer.y) / 2) * window.innerHeight;
        const sel = g.heroes[this.selected];
        const tt = this.target.enemy ? `Цель: ${this.target.enemy.name}` : 'Точка на карте';
        const bots = g.heroes.map((h, i) => (h.isPlayer || h.life !== 'ok' ? -1 : i)).filter((i) => i >= 0);
        radial.show(px, py, 'Договорились заранее', tt + (inp.touchActive ? '' : '<br><span style="font-size:12px">колесо — когда · 1/2/3 — кому</span>'),
          bots, g.heroes.map((h) => h.def.title), g.orders.activeZone() !== null, sel && !sel.isPlayer ? [this.selected] : undefined);
      }
    } else {
      const px = ((inp.pointer.x + 1) / 2) * window.innerWidth;
      const py = ((1 - inp.pointer.y) / 2) * window.innerHeight;
      radial.setPointer(px, py);
      if (inp.wheel) radial.cycleCond(inp.wheel);
      if (inp.wasPressed('hero1')) radial.pickRecipient(0);
      if (inp.wasPressed('hero2')) radial.pickRecipient(1);
      if (inp.wasPressed('hero3')) radial.pickRecipient(2);
      if (inp.wasReleased('fire')) {
        const res = radial.close();
        if (res && this.target) g.orders.issue(res.action, res.cond, res.recipients, this.target, 'plan');
      }
    }
    this.renderBar();
  }

  /** Точка карты и враг под курсором. */
  pick(): { point: THREE.Vector3; enemy: Enemy | null } {
    const g = this.game, inp = g.input;
    this.raycaster.setFromCamera(new THREE.Vector2(inp.pointer.x, inp.pointer.y), g.camera);
    const ray = this.raycaster.ray;
    const res = traceShot(g, ray.origin, ray.direction, 400, null);
    const enemy = res.hit && res.hit.team === 'enemy' && res.hit.life === 'ok' ? (res.hit as Enemy) : g.orders.enemyNear(res.point, 2.5);
    return { point: res.point, enemy };
  }

  private renderBar() {
    const g = this.game;
    const sel = g.heroes[this.selected];
    const cond = g.orders.radial.open ? CONDS[g.orders.radial.condIdx].label : '';
    const touch = g.input.touchActive;
    const help = touch
      ? 'Коснитесь карты и ведите палец — приказ · стик — сдвиг карты · тап по портрету — выбор героя'
      : 'Зажмите ЛКМ на карте — приказ · колесо — когда · Z — метка зоны · WASD — сдвиг камеры · Tab — выйти';
    const html = `<div class="time">ЗАТАИВ ДЫХАНИЕ · ${Math.max(0, this.left).toFixed(1)} С</div>
      Выбран: <b>${sel ? sel.def.title : '—'}</b>${touch ? '' : ' (1/2/3 или клик по портрету)'}${cond ? ' · Когда: <b>' + cond + '</b>' : ''}<br>${help}`;
    if (g.hud.planbar.innerHTML !== html) g.hud.planbar.innerHTML = html;
  }
}
