// Сенсорное управление (телефон, горизонтально): левый стик — движение, кнопка-стик выстрела —
// прицел с лучом (отпустил — выстрел), свободное ведение пальцем справа — прицел без выстрела.
// Пишет в тот же Input, что и клавиатура с мышью.
import type { Action, Input } from './input';
import { ICONS, type IconName } from '../ui/icons';

/** Как трактовать свободное касание правой части экрана. */
export type FreeTouchMode = 'aim' | 'pointer';

interface BtnDef {
  act: Action;
  label: string;
  cls: string;
  /** hold — держится, пока палец на кнопке; toggle — нажал/отжал; tap — одно нажатие; stick — стик прицела. */
  kind: 'hold' | 'toggle' | 'tap' | 'stick';
  /** Палец на кнопке ведёт курсор радиального меню. */
  drag?: boolean;
  icon: IconName;
}

const BUTTONS: BtnDef[] = [
  { act: 'fire', label: '', cls: 'b-fire', kind: 'stick', icon: 'revolver' },
  { act: 'sprint', label: '', cls: 'b-run', kind: 'toggle', icon: 'run' },
  { act: 'crouch', label: '', cls: 'b-crouch', kind: 'tap', icon: 'crouch' },
  { act: 'cover', label: '', cls: 'b-cover', kind: 'tap', icon: 'cover' },
  { act: 'ability', label: '', cls: 'b-ability', kind: 'tap', icon: 'dynamite' },
  { act: 'ability2', label: 'СИЛОК', cls: 'b-ability2', kind: 'tap', icon: 'snare' },
  { act: 'interact', label: 'ДЕЙСТВИЕ', cls: 'b-pill b-interact', kind: 'tap', icon: 'hand' },
  { act: 'melee', label: 'УДАР', cls: 'b-pill b-melee', kind: 'tap', icon: 'fist' },
  { act: 'stun', label: 'ОГЛУШИТЬ', cls: 'b-pill b-stun', kind: 'tap', icon: 'stun' },
  { act: 'gesture', label: 'ЖЕСТ', cls: 'b-ch b-gesture', kind: 'hold', drag: true, icon: 'gesture' },
  { act: 'whistle', label: 'СВИСТ', cls: 'b-ch b-whistle', kind: 'hold', drag: true, icon: 'whistle' },
  { act: 'shout', label: 'КРИК', cls: 'b-ch b-shout', kind: 'hold', drag: true, icon: 'shout' },
  { act: 'plan', label: 'ДЫХАНИЕ', cls: 'b-plan', kind: 'tap', icon: 'hourglass' },
  { act: 'zone', label: 'ЗОНА', cls: 'b-util b-zone', kind: 'tap', icon: 'zone' },
  { act: 'airshot', label: 'В ВОЗДУХ', cls: 'b-util b-airshot', kind: 'tap', icon: 'airshot' },
  { act: 'inspect', label: 'ОБЗОР', cls: 'b-util b-inspect', kind: 'hold', icon: 'eye' },
  { act: 'shoulder', label: 'ПОВОРОТ', cls: 'b-util b-rotate', kind: 'tap', icon: 'rotate' },
  { act: 'pause', label: '', cls: 'b-home', kind: 'tap', icon: 'home' },
];

export class TouchProvider {
  readonly root: HTMLElement;
  readonly buttons = new Map<Action, HTMLElement>();
  private stickBase: HTMLElement;
  private stickKnob: HTMLElement;
  private stickId = -1;
  private stickOrigin = { x: 0, y: 0 };
  private freeIds = new Map<number, { x: number; y: number; t0: number; x0: number; y0: number; moved: number }>();
  private btnIds = new Map<number, { def: BtnDef; x: number; y: number; x0: number; y0: number; el: HTMLElement }>();
  private toggled = new Set<Action>();
  private fuseBtns: HTMLElement;
  private drawer: HTMLElement;
  private dotsBtn: HTMLElement;
  private aimRing: HTMLElement;
  /** Режим свободного касания задаёт игра. */
  freeMode: () => FreeTouchMode = () => 'aim';
  /** Короткий тап по экрану (не по кнопке): x, y в пикселях. */
  onTap: ((x: number, y: number) => void) | null = null;
  private readonly R = 58;

  constructor(private input: Input) {
    this.root = document.createElement('div');
    this.root.id = 'touch';
    document.body.appendChild(this.root);
    this.stickBase = document.createElement('div');
    this.stickBase.className = 'stick-base';
    this.stickBase.innerHTML = '<div class="stick-ring"></div>';
    this.stickKnob = document.createElement('div');
    this.stickKnob.className = 'stick-knob wood';
    this.stickKnob.innerHTML = '<i class="ar u"></i><i class="ar d"></i><i class="ar l"></i><i class="ar r"></i>';
    this.stickBase.appendChild(this.stickKnob);
    this.root.appendChild(this.stickBase);
    this.drawer = document.createElement('div');
    this.drawer.className = 'drawer hidden';
    for (const d of BUTTONS) {
      const b = document.createElement('div');
      b.className = `tbtn wood ${d.cls}`;
      b.dataset.act = d.act;
      b.innerHTML = `<span class="ic">${ICONS[d.icon]}</span>${d.label ? `<span class="lb">${d.label}</span>` : ''}`;
      (d.cls.includes('b-util') ? this.drawer : this.root).appendChild(b);
      this.buttons.set(d.act, b);
    }
    this.root.appendChild(this.drawer);
    this.dotsBtn = document.createElement('div');
    this.dotsBtn.className = 'dots wood';
    this.dotsBtn.innerHTML = ICONS.dots;
    this.root.appendChild(this.dotsBtn);
    this.aimRing = document.createElement('div');
    this.aimRing.className = 'aim-ring hidden';
    this.root.appendChild(this.aimRing);
    this.fuseBtns = document.createElement('div');
    this.fuseBtns.className = 'fuse hidden';
    this.fuseBtns.innerHTML = '<div class="tbtn wood" data-fuse="-1"><span class="ic big">−</span></div><div class="fuse-v plank"></div><div class="tbtn wood" data-fuse="1"><span class="ic big">+</span></div>';
    this.root.appendChild(this.fuseBtns);
    this.resetStick();

    const opts = { passive: false } as AddEventListenerOptions;
    this.root.addEventListener('touchstart', (e) => e.preventDefault(), opts);
    this.root.addEventListener('pointerdown', (e) => this.down(e), opts);
    window.addEventListener('pointermove', (e) => this.move(e), opts);
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e));
  }

  setVisible(v: boolean) { this.root.classList.toggle('hidden', !v); }

  private resetStick() {
    this.stickBase.classList.remove('live');
    this.stickBase.style.left = '';
    this.stickBase.style.top = '';
    this.stickKnob.style.transform = 'translate(-50%, -50%)';
    this.input.move.x = 0; this.input.move.y = 0;
  }

  private down(e: PointerEvent) {
    if (e.pointerType === 'mouse') return;
    e.preventDefault();
    this.input.touchActive = true;
    const t = e.target as HTMLElement;
    if (t.closest('.dots')) { this.drawer.classList.toggle('hidden'); this.dotsBtn.classList.toggle('on', !this.drawer.classList.contains('hidden')); return; }
    const fuse = t.closest<HTMLElement>('[data-fuse]');
    if (fuse) { this.input.wheel -= Number(fuse.dataset.fuse); return; }
    const bEl = t.closest<HTMLElement>('.tbtn[data-act]');
    if (bEl) {
      const def = BUTTONS.find((d) => d.act === bEl.dataset.act)!;
      bEl.classList.add('on');
      if (def.kind === 'tap') { this.input.tap(def.act); setTimeout(() => bEl.classList.remove('on'), 140); return; }
      if (def.kind === 'toggle') {
        if (this.toggled.has(def.act)) { this.toggled.delete(def.act); this.input.release(def.act); bEl.classList.remove('on'); }
        else { this.toggled.add(def.act); this.input.press(def.act); }
        return;
      }
      this.input.press(def.act);
      this.btnIds.set(e.pointerId, { def, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, el: bEl });
      if (def.kind === 'stick') { this.input.aim.x = 0; this.input.aim.y = 0; this.input.aim.active = false; }
      return;
    }
    // Левые 40% экрана — стик движения, остальное — прицел/указатель.
    if (e.clientX < window.innerWidth * 0.4 && this.stickId < 0) {
      this.stickId = e.pointerId;
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.stickBase.style.left = `${e.clientX}px`;
      this.stickBase.style.top = `${e.clientY}px`;
      this.stickBase.classList.add('live');
      return;
    }
    this.freeIds.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: 0 });
    if (this.freeMode() === 'pointer') {
      this.setPointer(e.clientX, e.clientY);
      this.input.press('fire');
    } else {
      this.aimRing.style.left = `${e.clientX}px`;
      this.aimRing.style.top = `${e.clientY}px`;
    }
  }

  private setPointer(x: number, y: number) {
    this.input.pointer.x = (x / window.innerWidth) * 2 - 1;
    this.input.pointer.y = -(y / window.innerHeight) * 2 + 1;
  }

  private setAim(dx: number, dy: number, r: number) {
    const l = Math.hypot(dx, dy);
    const m = Math.min(1, l / r);
    if (l < 8) { this.input.aim.active = false; return; }
    this.input.aim.x = (dx / l) * m;
    this.input.aim.y = (dy / l) * m;
    this.input.aim.active = true;
  }

  private move(e: PointerEvent) {
    if (e.pointerType === 'mouse') return;
    if (e.pointerId === this.stickId) {
      let dx = e.clientX - this.stickOrigin.x, dy = e.clientY - this.stickOrigin.y;
      const l = Math.hypot(dx, dy);
      if (l > this.R * 1.6) {
        const k = (l - this.R * 1.6) / l;
        this.stickOrigin.x += dx * k; this.stickOrigin.y += dy * k;
        this.stickBase.style.left = `${this.stickOrigin.x}px`;
        this.stickBase.style.top = `${this.stickOrigin.y}px`;
        dx = e.clientX - this.stickOrigin.x; dy = e.clientY - this.stickOrigin.y;
      }
      const m = Math.min(1, Math.hypot(dx, dy) / this.R);
      const a = Math.atan2(dy, dx);
      const dead = 0.12;
      const mm = m < dead ? 0 : (m - dead) / (1 - dead);
      this.input.move.x = Math.cos(a) * mm;
      this.input.move.y = -Math.sin(a) * mm;
      this.stickKnob.style.transform = `translate(calc(-50% + ${Math.cos(a) * m * this.R}px), calc(-50% + ${Math.sin(a) * m * this.R}px))`;
      e.preventDefault();
      return;
    }
    const b = this.btnIds.get(e.pointerId);
    if (b) {
      if (b.def.kind === 'stick') {
        this.setAim(e.clientX - b.x0, e.clientY - b.y0, 70);
        const dx = e.clientX - b.x0, dy = e.clientY - b.y0, l = Math.hypot(dx, dy), k = Math.min(1, 40 / Math.max(1, l));
        b.el.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
      } else if (b.def.drag) { this.input.look.dx += e.clientX - b.x; this.input.look.dy += e.clientY - b.y; }
      b.x = e.clientX; b.y = e.clientY;
      return;
    }
    const f = this.freeIds.get(e.pointerId);
    if (f) {
      f.moved += Math.abs(e.clientX - f.x) + Math.abs(e.clientY - f.y);
      f.x = e.clientX; f.y = e.clientY;
      if (this.freeMode() === 'pointer') this.setPointer(e.clientX, e.clientY);
      else {
        this.setAim(e.clientX - f.x0, e.clientY - f.y0, 60);
        this.aimRing.classList.toggle('hidden', !this.input.aim.active);
      }
      e.preventDefault();
    }
  }

  private up(e: PointerEvent) {
    if (e.pointerType === 'mouse') return;
    if (e.pointerId === this.stickId) { this.stickId = -1; this.resetStick(); return; }
    const b = this.btnIds.get(e.pointerId);
    if (b) {
      this.btnIds.delete(e.pointerId);
      this.input.release(b.def.act);
      b.el.classList.remove('on');
      if (b.def.kind === 'stick') {
        b.el.style.transform = '';
        const a = this.input.aim;
        this.input.aimShot = { x: a.x, y: a.y, dragged: a.active };
        a.active = false;
      }
      return;
    }
    const f = this.freeIds.get(e.pointerId);
    if (f) {
      this.freeIds.delete(e.pointerId);
      this.aimRing.classList.add('hidden');
      if (this.freeMode() === 'pointer') { if (this.input.isDown('fire')) this.input.release('fire'); }
      else {
        this.input.aim.active = false;
        if (f.moved < 14 && performance.now() - f.t0 < 260) this.onTap?.(e.clientX, e.clientY);
      }
    }
  }

  /** Сбросить переключатель (например, бег при смене героя). */
  clearToggle(a: Action) {
    if (this.toggled.delete(a)) { this.input.release(a); this.buttons.get(a)?.classList.remove('on'); }
  }

  /** Показать/скрыть кнопку, сменить подпись, иконку и состояние. */
  show(a: Action, visible: boolean, label?: string, state?: string, icon?: IconName) {
    const b = this.buttons.get(a);
    if (!b) return;
    b.classList.toggle('hidden', !visible);
    if (label !== undefined) {
      const lb = b.querySelector('.lb');
      if (lb && lb.textContent !== label) lb.textContent = label;
    }
    if (state !== undefined && b.dataset.state !== state) b.dataset.state = state;
    if (icon && b.dataset.icon !== icon) { b.dataset.icon = icon; b.querySelector('.ic')!.innerHTML = ICONS[icon]; }
  }

  showFuse(visible: boolean, value: number) {
    this.fuseBtns.classList.toggle('hidden', !visible);
    const v = this.fuseBtns.querySelector('.fuse-v')!;
    const txt = `ФИТИЛЬ ${value} С`;
    if (v.textContent !== txt) v.textContent = txt;
  }
}
