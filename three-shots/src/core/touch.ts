// Сенсорное управление (телефон, горизонтально): левый динамический стик — движение,
// свайп справа — камера, кнопки действий справа. Пишет в тот же Input, что и клавиатура.
import type { Action, Input } from './input';

/** Как трактовать свободное касание правой половины экрана. */
export type FreeTouchMode = 'look' | 'pointer';

interface BtnDef {
  act: Action;
  label: string;
  cls: string;
  /** hold — держится, пока палец на кнопке; toggle — нажал/отжал; tap — одно нажатие. */
  kind: 'hold' | 'toggle' | 'tap';
  /** Палец на кнопке крутит камеру / ведёт курсор радиального меню. */
  drag?: boolean;
  /** Подпись-иконка (символ). */
  icon?: string;
}

const BUTTONS: BtnDef[] = [
  { act: 'fire', label: 'ОГОНЬ', cls: 'b-fire', kind: 'hold', drag: true, icon: '◎' },
  { act: 'aim', label: 'ПРИЦЕЛ', cls: 'b-aim', kind: 'toggle', icon: '⌖' },
  { act: 'crouch', label: 'ПРИСЕД', cls: 'b-crouch', kind: 'tap', icon: '▼' },
  { act: 'cover', label: 'УКРЫТИЕ', cls: 'b-cover', kind: 'tap', icon: '▮' },
  { act: 'interact', label: 'ДЕЙСТВИЕ', cls: 'b-interact ctx', kind: 'tap', icon: '✋' },
  { act: 'melee', label: 'УДАР', cls: 'b-melee ctx', kind: 'tap', icon: '✖' },
  { act: 'stun', label: 'ОГЛУШИТЬ', cls: 'b-stun ctx', kind: 'tap', icon: '✱' },
  { act: 'ability', label: 'СПОСОБН.', cls: 'b-ability', kind: 'tap', icon: '★' },
  { act: 'ability2', label: 'СИЛОК', cls: 'b-ability2 ctx', kind: 'tap', icon: '⊗' },
  { act: 'gesture', label: 'ЖЕСТ', cls: 'b-ch b-gesture', kind: 'hold', drag: true, icon: '☝' },
  { act: 'whistle', label: 'СВИСТ', cls: 'b-ch b-whistle', kind: 'hold', drag: true, icon: '♪' },
  { act: 'shout', label: 'КРИК', cls: 'b-ch b-shout', kind: 'hold', drag: true, icon: '!' },
  { act: 'plan', label: 'ДЫХАНИЕ', cls: 'b-top b-plan', kind: 'tap', icon: '⏸' },
  { act: 'zone', label: 'ЗОНА', cls: 'b-top b-zone', kind: 'tap', icon: '◇' },
  { act: 'airshot', label: 'В ВОЗДУХ', cls: 'b-top b-airshot', kind: 'tap', icon: '↑' },
  { act: 'inspect', label: 'ОБЗОР', cls: 'b-top b-inspect', kind: 'hold', icon: '◐' },
  { act: 'shoulder', label: 'ПЛЕЧО', cls: 'b-top b-shoulder', kind: 'tap', icon: '⇄' },
  { act: 'pause', label: '', cls: 'b-pause', kind: 'tap', icon: 'II' },
];

export class TouchProvider {
  readonly root: HTMLElement;
  readonly buttons = new Map<Action, HTMLElement>();
  private stickBase: HTMLElement;
  private stickKnob: HTMLElement;
  private stickId = -1;
  private stickOrigin = { x: 0, y: 0 };
  private lookIds = new Map<number, { x: number; y: number; t0: number; x0: number; y0: number; moved: number }>();
  private btnIds = new Map<number, { def: BtnDef; x: number; y: number }>();
  private toggled = new Set<Action>();
  private fuseBtns: HTMLElement;
  /** Режим свободного касания задаёт игра. */
  freeMode: () => FreeTouchMode = () => 'look';
  /** Короткий тап по экрану (не по кнопке): x, y в пикселях. */
  onTap: ((x: number, y: number) => void) | null = null;
  private readonly R = 56;

  constructor(private input: Input) {
    this.root = document.createElement('div');
    this.root.id = 'touch';
    document.body.appendChild(this.root);
    this.stickBase = document.createElement('div');
    this.stickBase.className = 'stick-base';
    this.stickKnob = document.createElement('div');
    this.stickKnob.className = 'stick-knob';
    this.stickBase.appendChild(this.stickKnob);
    this.root.appendChild(this.stickBase);
    for (const d of BUTTONS) {
      const b = document.createElement('div');
      b.className = `tbtn ${d.cls}`;
      b.dataset.act = d.act;
      b.innerHTML = `<span class="ic">${d.icon ?? ''}</span>${d.label ? `<span class="lb">${d.label}</span>` : ''}`;
      this.root.appendChild(b);
      this.buttons.set(d.act, b);
    }
    this.fuseBtns = document.createElement('div');
    this.fuseBtns.className = 'fuse hidden';
    this.fuseBtns.innerHTML = '<div class="tbtn" data-fuse="-1"><span class="ic">−</span></div><div class="fuse-v"></div><div class="tbtn" data-fuse="1"><span class="ic">+</span></div>';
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
    this.stickKnob.style.transform = 'translate(-50%, -50%)';
    this.input.move.x = 0; this.input.move.y = 0;
    this.input.release('sprint');
  }

  private down(e: PointerEvent) {
    if (e.pointerType === 'mouse') return;
    e.preventDefault();
    this.input.touchActive = true;
    const t = e.target as HTMLElement;
    const fuse = t.closest<HTMLElement>('[data-fuse]');
    if (fuse) { this.input.wheel -= Number(fuse.dataset.fuse); return; }
    const bEl = t.closest<HTMLElement>('.tbtn[data-act]');
    if (bEl) {
      const def = BUTTONS.find((d) => d.act === bEl.dataset.act)!;
      bEl.classList.add('on');
      if (def.kind === 'tap') { this.input.tap(def.act); setTimeout(() => bEl.classList.remove('on'), 120); return; }
      if (def.kind === 'toggle') {
        if (this.toggled.has(def.act)) { this.toggled.delete(def.act); this.input.release(def.act); bEl.classList.remove('on'); }
        else { this.toggled.add(def.act); this.input.press(def.act); }
        return;
      }
      this.input.press(def.act);
      this.btnIds.set(e.pointerId, { def, x: e.clientX, y: e.clientY });
      return;
    }
    // Левая треть экрана — стик, остальное — камера/указатель.
    if (e.clientX < window.innerWidth * 0.4 && this.stickId < 0) {
      this.stickId = e.pointerId;
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.stickBase.style.left = `${e.clientX}px`;
      this.stickBase.style.top = `${e.clientY}px`;
      this.stickBase.classList.add('live');
      return;
    }
    const mode = this.freeMode();
    this.lookIds.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: 0 });
    if (mode === 'pointer') {
      this.setPointer(e.clientX, e.clientY);
      this.input.press('fire');
    }
  }

  private setPointer(x: number, y: number) {
    this.input.pointer.x = (x / window.innerWidth) * 2 - 1;
    this.input.pointer.y = -(y / window.innerHeight) * 2 + 1;
  }

  private move(e: PointerEvent) {
    if (e.pointerType === 'mouse') return;
    if (e.pointerId === this.stickId) {
      let dx = e.clientX - this.stickOrigin.x, dy = e.clientY - this.stickOrigin.y;
      const l = Math.hypot(dx, dy);
      // Палец ушёл далеко за край — бег.
      if (l > this.R * 1.25) this.input.press('sprint'); else if (l < this.R * 1.05) this.input.release('sprint');
      // База стика догоняет палец, если тот ушёл слишком далеко.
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
      if (b.def.drag) { this.input.look.dx += e.clientX - b.x; this.input.look.dy += e.clientY - b.y; }
      b.x = e.clientX; b.y = e.clientY;
      return;
    }
    const l = this.lookIds.get(e.pointerId);
    if (l) {
      const dx = e.clientX - l.x, dy = e.clientY - l.y;
      l.moved += Math.abs(dx) + Math.abs(dy);
      l.x = e.clientX; l.y = e.clientY;
      if (this.freeMode() === 'pointer') this.setPointer(e.clientX, e.clientY);
      else { this.input.look.dx += dx; this.input.look.dy += dy; }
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
      this.buttons.get(b.def.act)?.classList.remove('on');
      return;
    }
    const l = this.lookIds.get(e.pointerId);
    if (l) {
      this.lookIds.delete(e.pointerId);
      if (this.input.isDown('fire') && this.freeMode() === 'pointer') this.input.release('fire');
      else if (l.moved < 14 && performance.now() - l.t0 < 260) this.onTap?.(e.clientX, e.clientY);
    }
  }

  /** Сбросить переключатели (например, прицел при смене героя). */
  clearToggle(a: Action) {
    if (this.toggled.delete(a)) { this.input.release(a); this.buttons.get(a)?.classList.remove('on'); }
  }

  /** Обновление вида кнопок: контекстные показываем по ситуации, подписи меняем. */
  show(a: Action, visible: boolean, label?: string, extraCls?: string) {
    const b = this.buttons.get(a);
    if (!b) return;
    b.classList.toggle('hidden', !visible);
    if (label !== undefined) {
      const lb = b.querySelector('.lb');
      if (lb && lb.textContent !== label) lb.textContent = label;
    }
    if (extraCls !== undefined) b.dataset.state = extraCls;
  }

  showFuse(visible: boolean, value: number) {
    this.fuseBtns.classList.toggle('hidden', !visible);
    const v = this.fuseBtns.querySelector('.fuse-v')!;
    const txt = `ФИТИЛЬ ${value} с`;
    if (v.textContent !== txt) v.textContent = txt;
  }
}
