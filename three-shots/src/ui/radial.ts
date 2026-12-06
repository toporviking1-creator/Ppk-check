// Маленькое радиальное меню приказа. Работает и с захваченной мышью (виртуальный
// курсор из смещений), и со свободным указателем (режим планирования).

export type OrderAction = 'move' | 'attack' | 'wait' | 'cover' | 'ability' | 'follow';
export type TriggerCond = 'now' | 'shot' | 'zone' | 'damaged' | 'whistle';

export const ACTIONS: { id: OrderAction; label: string }[] = [
  { id: 'move', label: 'Идти сюда' },
  { id: 'attack', label: 'Атаковать цель' },
  { id: 'cover', label: 'Прикрывать' },
  { id: 'ability', label: 'Способность' },
  { id: 'wait', label: 'Ждать' },
  { id: 'follow', label: 'За мной' },
];

export const CONDS: { id: TriggerCond; label: string; short: string }[] = [
  { id: 'now', label: 'Сразу', short: 'сразу' },
  { id: 'shot', label: 'Когда я выстрелю', short: 'по выстрелу' },
  { id: 'zone', label: 'Когда я войду в зону', short: 'по зоне' },
  { id: 'damaged', label: 'Когда меня ранят', short: 'по ранению' },
  { id: 'whistle', label: 'Когда я свистну', short: 'по свисту' },
];

export interface RadialResult { action: OrderAction; cond: TriggerCond; recipients: number[] }

export class RadialMenu {
  open = false;
  private cx = 0;
  private cy = 0;
  private vx = 0;
  private vy = 0;
  condIdx = 0;
  recipients: number[] = [];
  private sectors: HTMLElement[] = [];
  private center: HTMLElement;
  private title = '';
  private targetText = '';
  private names: string[] = [];
  private allBots: number[] = [];
  private hasZone = false;

  constructor(private root: HTMLElement) {
    this.root.innerHTML = '';
    const R = 152;
    ACTIONS.forEach((a, i) => {
      const s = document.createElement('div');
      s.className = 'sector panel';
      const ang = -Math.PI / 2 + (i / ACTIONS.length) * Math.PI * 2;
      s.style.left = `${180 + Math.cos(ang) * R}px`;
      s.style.top = `${180 + Math.sin(ang) * R}px`;
      s.textContent = a.label;
      this.root.appendChild(s);
      this.sectors.push(s);
    });
    this.center = document.createElement('div');
    this.center.className = 'center panel';
    this.root.appendChild(this.center);
  }

  /**
   * Открыть меню. x,y — центр в пикселях экрана (или центр экрана).
   * bots — индексы героев-ботов, names — имена всех героев по индексу.
   */
  show(x: number, y: number, title: string, targetText: string, bots: number[], names: string[], hasZone: boolean, defaultRecipients?: number[]) {
    this.open = true;
    this.cx = x; this.cy = y; this.vx = 0; this.vy = 0;
    this.title = title;
    this.targetText = targetText;
    this.allBots = bots;
    this.names = names;
    this.hasZone = hasZone;
    this.recipients = defaultRecipients ?? [...bots];
    this.condIdx = 0;
    this.root.style.left = `${x}px`;
    this.root.style.top = `${y}px`;
    this.root.style.marginLeft = '-180px';
    this.root.style.marginTop = '-180px';
    this.root.classList.remove('hidden');
    this.render();
  }

  moveBy(dx: number, dy: number) {
    this.vx += dx; this.vy += dy;
    const l = Math.hypot(this.vx, this.vy);
    if (l > 140) { this.vx *= 140 / l; this.vy *= 140 / l; }
    this.render();
  }
  setPointer(px: number, py: number) {
    this.vx = px - this.cx; this.vy = py - this.cy;
    this.render();
  }
  cycleCond(dir: number) {
    this.condIdx = (this.condIdx + (dir > 0 ? 1 : CONDS.length - 1)) % CONDS.length;
    this.render();
  }
  /** Нажатие цифры героя: выбрать одного бота или вернуть «всех». */
  pickRecipient(i: number) {
    if (this.allBots.includes(i)) this.recipients = this.recipients.length === 1 && this.recipients[0] === i ? [...this.allBots] : [i];
    else this.recipients = [...this.allBots];
    this.render();
  }

  hovered(): OrderAction | null {
    if (Math.hypot(this.vx, this.vy) < 32) return null;
    let ang = Math.atan2(this.vy, this.vx) + Math.PI / 2;
    if (ang < 0) ang += Math.PI * 2;
    const n = ACTIONS.length;
    const i = Math.round((ang / (Math.PI * 2)) * n) % n;
    return ACTIONS[i].id;
  }

  close(): RadialResult | null {
    if (!this.open) return null;
    this.open = false;
    this.root.classList.add('hidden');
    const a = this.hovered();
    if (!a || !this.recipients.length) return null;
    return { action: a, cond: CONDS[this.condIdx].id, recipients: [...this.recipients] };
  }
  cancel() {
    this.open = false;
    this.root.classList.add('hidden');
  }

  private render() {
    const h = this.hovered();
    ACTIONS.forEach((a, i) => this.sectors[i].classList.toggle('hot', a.id === h));
    const cond = CONDS[this.condIdx];
    const who = this.recipients.length === this.allBots.length && this.allBots.length > 1
      ? 'все' : this.recipients.map((i) => this.names[i]).join(', ') || '—';
    const zoneWarn = cond.id === 'zone' && !this.hasZone ? '<br><span style="color:#ffb3a8">нет метки зоны (Z)</span>' : '';
    this.center.innerHTML = `<b>${this.title}</b><br>Кому: ${who}<br>Когда: <b>${cond.label}</b>${zoneWarn}<br>${this.targetText}`;
  }
}
