// DOM-интерфейс поверх канваса.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Character } from '../entities/character';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', parent?: HTMLElement, html = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
};

export const HINTS_HTML = `
<h4>Движение</h4>
<kbd>WASD</kbd>ходьба <kbd>Shift</kbd>бег <kbd>C</kbd>присед<br>
<kbd>Space</kbd>укрытие у стены <kbd>Q</kbd>сменить плечо<br>
<kbd>E</kbd>взаимодействие: нести тело, поднять, освободить
<h4>Бой</h4>
<kbd>ПКМ</kbd>прицел <kbd>ЛКМ</kbd>выстрел<br>
<kbd>V</kbd>ближняя атака <kbd>B</kbd>оглушить<br>
<kbd>R</kbd>способность <kbd>T</kbd>силок (Следопыт)
<h4>Отряд</h4>
<kbd>1</kbd><kbd>2</kbd><kbd>3</kbd>сменить героя<br>
Держать <kbd>G</kbd>жест · <kbd>F</kbd>свист · <kbd>H</kbd>крик — меню приказа<br>
Коротко <kbd>F</kbd>сигнальный свист · <kbd>H</kbd>окрик<br>
<kbd>Y</kbd>выстрел в воздух — «Начали!»<br>
<kbd>Z</kbd>метка зоны · <kbd>Tab</kbd>«Затаив дыхание»
<h4>Прочее</h4>
<kbd>X</kbd>(держать) конусы зрения <kbd>I</kbd>скрыть подсказки`;

export const TOUCH_HINTS_HTML = `
<h4>Движение</h4>
Левый палец — стик (дальше от центра — бег) · правый — свайп камеры
<h4>Бой</h4>
<kbd>ОГОНЬ</kbd>выстрел (можно вести пальцем) <kbd>ПРИЦЕЛ</kbd>вкл/выкл<br>
<kbd>УДАР</kbd><kbd>ОГЛУШИТЬ</kbd><kbd>ДЕЙСТВИЕ</kbd>появляются по ситуации
<h4>Отряд</h4>
Тап по портрету — сменить героя<br>
Держать <kbd>ЖЕСТ</kbd><kbd>СВИСТ</kbd><kbd>КРИК</kbd> и вести палец — меню приказа; в меню тап по «Когда» и по героям<br>
Коротко <kbd>СВИСТ</kbd>сигнал · <kbd>КРИК</kbd>окрик · <kbd>В ВОЗДУХ</kbd>«Начали!»<br>
<kbd>ДЫХАНИЕ</kbd>«Затаив дыхание»: стик — сдвиг карты, касание карты — приказ
<h4>Прочее</h4>
Тап по миникарте — крупная карта · <kbd>ОБЗОР</kbd>конусы зрения`;

export class Hud {
  readonly root: HTMLElement;
  private portraits: HTMLElement;
  private portraitEls: HTMLElement[] = [];
  private noiseBar: HTMLElement;
  private noiseText: HTMLElement;
  private alarm: HTMLElement;
  readonly objective: HTMLElement;
  readonly info: HTMLElement;
  readonly hints: HTMLElement;
  readonly crosshair: HTMLElement;
  readonly prompt: HTMLElement;
  private toasts: HTMLElement;
  private labels: HTMLElement;
  private labelPool: HTMLElement[] = [];
  private labelUsed = 0;
  readonly radial: HTMLElement;
  readonly planbar: HTMLElement;

  /** Слоты для миникарты и компаса (заполняет Minimap). */
  readonly mapSlot: HTMLElement;
  readonly compassSlot: HTMLElement;

  constructor() {
    this.root = document.getElementById('hud')!;
    this.root.innerHTML = '';
    this.labels = el('div', '', this.root);
    this.labels.id = 'labels';
    this.portraits = el('div', '', this.root);
    this.portraits.id = 'portraits';
    const noise = el('div', 'panel', this.root);
    noise.id = 'noise';
    this.noiseText = el('div', 'nt', noise, 'ШУМ: ТИХО');
    this.noiseBar = el('i', '', el('div', 'bar', noise));
    const top = el('div', '', this.root);
    top.id = 'topcenter';
    this.alarm = el('div', 'calm', top, 'СПОКОЙНО');
    this.alarm.id = 'alarm';
    this.compassSlot = el('div', '', top);
    this.compassSlot.id = 'compassSlot';
    this.objective = el('div', 'panel', this.root);
    this.objective.id = 'objective';
    const right = el('div', '', this.root);
    right.id = 'topright';
    this.mapSlot = el('div', '', right);
    this.info = el('div', '', right);
    this.info.id = 'info';
    this.hints = el('div', 'panel', this.root, HINTS_HTML);
    this.hints.id = 'hints';
    this.crosshair = el('div', 'small', this.root, '<i></i><i></i><i></i><i></i><b></b>');
    this.crosshair.id = 'crosshair';
    this.prompt = el('div', 'panel', this.root);
    this.prompt.id = 'prompt';
    this.toasts = el('div', '', this.root);
    this.toasts.id = 'toasts';
    this.radial = el('div', 'hidden', this.root);
    this.radial.id = 'radial';
    this.planbar = el('div', 'panel hidden', this.root);
    this.planbar.id = 'planbar';
  }

  toast(text: string, kind: '' | 'ok' | 'bad' | 'warn' = '', dur = 3) {
    const t = el('div', `toast panel ${kind}`, this.toasts, '');
    t.textContent = text;
    while (this.toasts.children.length > 4) this.toasts.firstElementChild?.remove();
    setTimeout(() => t.remove(), dur * 1000);
  }

  setNoise(radius: number) {
    const pct = Math.min(100, (radius / 12) * 100);
    this.noiseBar.style.width = pct + '%';
    const word = radius <= 0.1 ? 'ТИХО' : radius < 2 ? 'ЕЛЕ СЛЫШНО' : radius < 6 ? 'СЛЫШНО РЯДОМ' : 'ГРОМКО';
    const txt = `ШУМ · ${word} · ${radius.toFixed(0)} М`;
    if (this.noiseText.textContent !== txt) this.noiseText.textContent = txt;
    this.noiseBar.parentElement!.parentElement!.classList.toggle('loud', radius >= 6);
  }

  setAlarm(level: 0 | 1 | 2 | 3, extra = '') {
    const cls = ['calm', 'suspicious', 'search', 'alarm'][level];
    const txt = ['СПОКОЙНО', 'ПОДОЗРЕНИЕ', 'ПОИСК', 'ТРЕВОГА'][level] + extra;
    if (this.alarm.className !== cls) this.alarm.className = cls;
    if (this.alarm.textContent !== txt) this.alarm.textContent = txt;
  }

  buildPortraits(game: Game) {
    this.portraits.innerHTML = '';
    this.portraitEls = game.heroes.map((h, i) => {
      const p = el('div', 'portrait panel', this.portraits);
      p.innerHTML = `<div class="top"><span class="key">${i + 1}</span><span class="role"></span><span class="status"></span></div>
        <div class="name"></div>
        <div class="bar hp"><i></i></div>
        <div class="row tr"><span>ДОВЕРИЕ</span><span class="tv"></span></div>
        <div class="bar trust"><i></i></div>
        <div class="row abil"></div>
        <div class="trig"></div>`;
      p.querySelector('.name')!.textContent = h.def.name;
      p.querySelector('.role')!.textContent = h.def.title.toUpperCase();
      p.addEventListener('mousedown', (e) => { e.stopPropagation(); game.onPortraitClick(i); });
      p.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { e.stopPropagation(); e.preventDefault(); game.onPortraitTap(i); } });
      return p;
    });
  }

  updatePortraits(game: Game) {
    game.heroes.forEach((h, i) => {
      const p = this.portraitEls[i];
      if (!p) return;
      const active = i === game.playerIndex;
      p.classList.toggle('active', active);
      p.classList.toggle('selected', game.planning.active && game.planning.selected === i);
      p.classList.toggle('down', h.life !== 'ok');
      (p.querySelector('.hp > i') as HTMLElement).style.width = `${(Math.max(0, h.hp) / h.maxHp) * 100}%`;
      const trust = game.bots.trustOf(h);
      (p.querySelector('.trust > i') as HTMLElement).style.width = `${trust}%`;
      const set = (sel: string, t: string) => { const e = p.querySelector(sel)!; if (e.textContent !== t) e.textContent = t; };
      set('.tv', active ? 'ИГРОК' : `${Math.round(trust)}`);
      set('.status', h.life === 'dead' ? 'ПОГИБ' : h.life === 'downed' ? `РАНЕН ${Math.ceil(h.downedTimer)} С` : '');
      set('.trig', game.bots.portraitLine(h));
      set('.abil', game.abilities.line(h));
    });
  }

  /** Подписи над персонажами — пул DOM-элементов, перерисовка каждый кадр. */
  beginLabels() { this.labelUsed = 0; }
  label(game: Game, c: Character | THREE.Vector3, height: number, html: string, cls: string) {
    const p = c instanceof THREE.Vector3 ? c.clone() : new THREE.Vector3(c.pos.x, c.pos.y + height, c.pos.z);
    if (!(c instanceof THREE.Vector3)) p.y = c.pos.y + height;
    p.project(game.camera);
    if (p.z > 1 || p.z < -1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) return;
    let e = this.labelPool[this.labelUsed];
    if (!e) { e = el('div', 'label', this.labels); this.labelPool.push(e); }
    this.labelUsed++;
    e.style.display = '';
    e.className = 'label ' + cls;
    if (e.innerHTML !== html) e.innerHTML = html;
    e.style.left = `${((p.x + 1) / 2) * window.innerWidth}px`;
    e.style.top = `${((1 - p.y) / 2) * window.innerHeight}px`;
  }
  endLabels() {
    for (let i = this.labelUsed; i < this.labelPool.length; i++) this.labelPool[i].style.display = 'none';
  }
}
