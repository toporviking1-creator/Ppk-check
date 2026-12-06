// Слой ввода. Игра читает только абстрактные «действия» и оси, а не клавиши.
// Клавиатура+мышь и сенсорный экран — два провайдера, пишущих в один объект Input.

export type Action =
  | 'sprint' | 'crouch' | 'cover' | 'interact' | 'aim' | 'fire' | 'shoulder'
  | 'gesture' | 'whistle' | 'shout' | 'airshot' | 'plan'
  | 'hero1' | 'hero2' | 'hero3'
  | 'ability' | 'ability2' | 'inspect' | 'zone' | 'melee' | 'stun'
  | 'hints' | 'pause';

export class Input {
  readonly down = new Set<Action>();
  readonly pressed = new Set<Action>();
  readonly released = new Set<Action>();
  /** Ось движения: x — вправо, y — вперёд. */
  move = { x: 0, y: 0 };
  /** Смещение взгляда за кадр (пиксели мыши). */
  look = { dx: 0, dy: 0 };
  /** Прокрутка колеса за кадр: +1 / -1. */
  wheel = 0;
  /** Указатель в нормализованных координатах экрана (-1..1), для режима планирования. */
  pointer = { x: 0, y: 0 };
  /** Указатель захвачен (обычный режим) или свободен (меню, планирование). */
  pointerLocked = false;
  /**
   * Прицел-стик (телефон): вектор на экране (x вправо, y вниз), длина 0..1.
   * active — палец на стике прицела или ведёт прицел по свободной части экрана.
   */
  aim = { x: 0, y: 0, active: false };
  /** Выстрел со стика: направление в момент отпускания (dragged=false — просто тап, автоприцел). */
  aimShot: { x: number; y: number; dragged: boolean } | null = null;
  /** Последний ввод был с сенсорного экрана (раскладка, чувствительность, подсказки). */
  touchActive = false;
  /** Действия, нажатые «тапом»: отпускаются сами после одного кадра. */
  private tapQueue = new Set<Action>();
  /** Время удержания действий (с реального времени). */
  private holdStart = new Map<Action, number>();

  isDown(a: Action) { return this.down.has(a); }
  wasPressed(a: Action) { return this.pressed.has(a); }
  wasReleased(a: Action) { return this.released.has(a); }
  heldFor(a: Action): number {
    const t = this.holdStart.get(a);
    return t === undefined ? 0 : (performance.now() - t) / 1000;
  }

  press(a: Action) {
    if (this.down.has(a)) return;
    this.down.add(a);
    this.pressed.add(a);
    this.holdStart.set(a, performance.now());
  }
  release(a: Action) {
    if (!this.down.has(a)) return;
    this.down.delete(a);
    this.released.add(a);
  }
  /** Длительность удержания на момент отпускания (вызывать в кадре released). */
  releasedHold(a: Action): number {
    const t = this.holdStart.get(a);
    return t === undefined ? 0 : (performance.now() - t) / 1000;
  }
  /** Короткое нажатие: press сейчас, release — в следующем кадре. */
  tap(a: Action) {
    if (this.down.has(a)) return;
    this.press(a);
    this.tapQueue.add(a);
  }
  releaseAll() {
    for (const a of [...this.down]) this.release(a);
  }

  endFrame() {
    this.pressed.clear();
    this.released.clear();
    for (const a of this.tapQueue) this.release(a);
    this.tapQueue.clear();
    this.look.dx = 0;
    this.look.dy = 0;
    this.wheel = 0;
    this.aimShot = null;
  }
}

const KEYMAP: Record<string, Action> = {
  ShiftLeft: 'sprint', ShiftRight: 'sprint',
  KeyC: 'crouch', Space: 'cover', KeyE: 'interact', KeyQ: 'shoulder',
  KeyG: 'gesture', KeyF: 'whistle', KeyH: 'shout', KeyY: 'airshot',
  Tab: 'plan', Digit1: 'hero1', Digit2: 'hero2', Digit3: 'hero3',
  KeyR: 'ability', KeyT: 'ability2', KeyX: 'inspect', KeyZ: 'zone',
  KeyV: 'melee', KeyB: 'stun', KeyI: 'hints', Escape: 'pause',
};

/** Провайдер клавиатуры и мыши. */
export class KeyboardMouseProvider {
  private keys = new Set<string>();
  private lastTouch = -1e9;

  constructor(private input: Input, private canvas: HTMLElement) {
    const mark = () => { this.lastTouch = performance.now(); };
    for (const t of ['touchstart', 'touchend', 'touchcancel']) window.addEventListener(t, mark, { capture: true, passive: true });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.repeat) return;
      input.touchActive = false;
      this.keys.add(e.code);
      const a = KEYMAP[e.code];
      if (a) input.press(a);
      this.updateAxes();
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      const a = KEYMAP[e.code];
      if (a) input.release(a);
      this.updateAxes();
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      input.releaseAll();
      this.updateAxes();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousedown', (e) => {
      if (this.fromTouch(e)) return; // эмуляция мыши после касания
      input.touchActive = false;
      if (e.button === 0) input.press('fire');
      if (e.button === 2) input.press('aim');
    });
    window.addEventListener('mouseup', (e) => {
      if (this.fromTouch(e)) return;
      if (e.button === 0) input.release('fire');
      if (e.button === 2) input.release('aim');
    });
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === canvas) {
        input.look.dx += e.movementX;
        input.look.dy += e.movementY;
      }
      input.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      input.pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    });
    window.addEventListener('wheel', (e) => {
      input.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      input.pointerLocked = document.pointerLockElement === canvas;
    });
  }

  private fromTouch(e: MouseEvent): boolean {
    const caps = (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities;
    return !!caps?.firesTouchEvents || performance.now() - this.lastTouch < 1000;
  }

  private updateAxes() {
    const k = this.keys;
    this.input.move.x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    this.input.move.y = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
  }

  lock() {
    if (document.pointerLockElement !== this.canvas) {
      // В некоторых браузерах requestPointerLock возвращает Promise с отказом — глушим его.
      const r = (this.canvas as HTMLCanvasElement).requestPointerLock?.() as unknown;
      if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {});
    }
  }
  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }
}
