// DOM-интерфейс поверх канваса.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Character } from '../entities/character';
import type { Hero } from '../entities/hero';
import { ICONS } from './icons';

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
<kbd>Space</kbd>укрытие у стены <kbd>Q</kbd>повернуть камеру<br>
<kbd>E</kbd>взаимодействие: нести тело, поднять, освободить
<h4>Бой</h4>
Мышь — куда смотреть · <kbd>ПКМ</kbd>прицел с лучом · <kbd>ЛКМ</kbd>выстрел<br>
<kbd>V</kbd>ближняя атака <kbd>B</kbd>оглушить<br>
<kbd>R</kbd>способность <kbd>T</kbd>силок (Следопыт)
<h4>Отряд</h4>
<kbd>1</kbd><kbd>2</kbd><kbd>3</kbd>сменить героя<br>
Держать <kbd>G</kbd>жест · <kbd>F</kbd>свист · <kbd>H</kbd>крик — меню приказа<br>
Коротко <kbd>F</kbd>сигнальный свист · <kbd>H</kbd>окрик<br>
<kbd>Y</kbd>выстрел в воздух — «Начали!»<br>
<kbd>Z</kbd>метка зоны · <kbd>Tab</kbd>«Затаив дыхание»
<h4>Прочее</h4>
<kbd>X</kbd>(держать) конусы зрения <kbd>Esc</kbd>пауза <kbd>I</kbd>скрыть подсказки`;

export const TOUCH_HINTS_HTML = `
<h4>Движение</h4>
Левый палец — стик (дальше от центра — быстрее) · кнопки рядом: бег и присед
<h4>Бой</h4>
Большая кнопка с оружием — <b>веди палец</b>, чтобы навести красный луч, <b>отпусти</b> — выстрел.
Короткий тап по ней — выстрел в ближайшего видимого врага<br>
Свободное ведение пальцем справа — просто прицелиться<br>
Кулак, звезда, рука появляются рядом, когда можно ударить, оглушить или взаимодействовать
<h4>Отряд</h4>
Тап по медальону героя — сменить героя<br>
Держать жест / свист / крик (справа) и вести палец — меню приказа<br>
Песочные часы — «Затаив дыхание»: стик — сдвиг карты, касание карты — приказ<br>
<b>•••</b> — зона, выстрел в воздух, обзор, поворот камеры
<h4>Прочее</h4>
Тап по миникарте — крупная карта · домик — пауза`;

export class Hud {
  readonly root: HTMLElement;
  private portraits: HTMLElement;
  private portraitEls: HTMLElement[] = [];
  private noiseBar: HTMLElement;
  private noiseText: HTMLElement;
  private alarm: HTMLElement;
  private hpVal!: HTMLElement;
  private timeVal!: HTMLElement;
  private killVal!: HTMLElement;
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
    const top = el('div', '', this.root);
    top.id = 'topcenter';
    this.alarm = el('div', 'calm', top, 'СПОКОЙНО');
    this.alarm.id = 'alarm';
    this.compassSlot = el('div', '', top);
    this.compassSlot.id = 'compassSlot';
    this.objective = el('div', '', this.root);
    this.objective.id = 'objective';
    // Нижняя деревянная панель: здоровье, время, шум, счёт.
    const bar = el('div', 'plank', this.root);
    bar.id = 'bottombar';
    const cell = (cls: string, icon: keyof typeof ICONS) => { const c = el('div', 'cell ' + cls, bar); el('span', 'bi', c, ICONS[icon]); return el('span', 'bv', c); };
    this.hpVal = cell('c-hp', 'heart');
    this.timeVal = cell('c-time', 'hourglass');
    const noise = el('div', 'cell c-noise', bar);
    noise.id = 'noise';
    el('span', 'bi', noise, ICONS.shout);
    const nb = el('div', 'nbox', noise);
    this.noiseText = el('div', 'nt', nb, 'ТИХО');
    this.noiseBar = el('i', '', el('div', 'bar', nb));
    this.killVal = cell('c-kill', 'skull');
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
    const word = radius <= 0.1 ? 'ТИХО' : radius < 2 ? 'ЕЛЕ СЛЫШНО' : radius < 6 ? `СЛЫШНО ${radius.toFixed(0)} М` : `ГРОМКО ${radius.toFixed(0)} М`;
    if (this.noiseText.textContent !== word) this.noiseText.textContent = word;
    this.noiseBar.closest('#noise')!.classList.toggle('loud', radius >= 6);
  }

  setBar(h: Hero, time: number, kills: number, left: number) {
    const set = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };
    set(this.hpVal, h.life === 'downed' ? `${Math.ceil(h.downedTimer)} С` : `${Math.max(0, Math.ceil(h.hp))}`);
    this.hpVal.parentElement!.classList.toggle('low', h.hp / h.maxHp < 0.35 || h.life !== 'ok');
    const t = Math.floor(time);
    set(this.timeVal, `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
    set(this.killVal, `${kills} / ${kills + left}`);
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
      const ic = h.def.role === 'gunslinger' ? ICONS.revolver : h.def.role === 'demolition' ? ICONS.dynamite : ICONS.bow;
      p.innerHTML = `<div class="pic wood">${ic}<span class="key">${i + 1}</span><svg class="ring" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18"/></svg></div><div class="top"><span class="role"></span><span class="status"></span></div>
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
      const hpK = Math.max(0, h.hp) / h.maxHp;
      (p.querySelector('.hp > i') as HTMLElement).style.width = `${hpK * 100}%`;
      (p.querySelector('.ring circle') as SVGCircleElement).style.strokeDashoffset = `${113.1 * (1 - hpK)}`;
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
