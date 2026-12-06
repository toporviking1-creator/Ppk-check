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

  constructor() {
    this.root = document.getElementById('hud')!;
    this.labels = el('div', '', this.root);
    this.labels.id = 'labels';
    this.portraits = el('div', '', this.root);
    this.portraits.id = 'portraits';
    const noise = el('div', 'panel', this.root);
    noise.id = 'noise';
    this.noiseText = el('div', '', noise, 'Шум: тихо');
    this.noiseBar = el('i', '', el('div', 'bar', noise));
    this.alarm = el('div', 'panel calm', this.root, 'Спокойно');
    this.alarm.id = 'alarm';
    this.objective = el('div', 'panel', this.root);
    this.objective.id = 'objective';
    this.info = el('div', 'panel', this.root);
    this.info.id = 'info';
    this.hints = el('div', 'panel', this.root, HINTS_HTML);
    this.hints.id = 'hints';
    this.crosshair = el('div', 'small', this.root);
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
    const word = radius <= 0.1 ? 'тихо' : radius < 2 ? 'еле слышно' : radius < 6 ? 'слышно рядом' : 'громко';
    this.noiseText.textContent = `Шум: ${word} (${radius.toFixed(0)} м)`;
  }

  setAlarm(level: 0 | 1 | 2 | 3, extra = '') {
    const cls = ['calm', 'suspicious', 'search', 'alarm'][level];
    const txt = ['Спокойно', 'Подозрение', 'Поиск', 'ТРЕВОГА'][level];
    this.alarm.className = 'panel ' + cls;
    this.alarm.textContent = txt + extra;
  }

  buildPortraits(game: Game) {
    this.portraits.innerHTML = '';
    this.portraitEls = game.heroes.map((h, i) => {
      const p = el('div', 'portrait panel', this.portraits);
      p.innerHTML = `<div class="top"><span class="key">${i + 1}</span><span class="name"></span></div>
        <div class="row"><span class="role"></span><span class="status"></span></div>
        <div class="bar hp"><i></i></div>
        <div class="row"><span>Доверие</span><span class="tv"></span></div>
        <div class="bar trust"><i></i></div>
        <div class="row abil"></div>
        <div class="trig"></div>`;
      p.querySelector('.name')!.textContent = h.def.name;
      p.querySelector('.role')!.textContent = h.def.title;
      p.addEventListener('mousedown', (e) => { e.stopPropagation(); game.onPortraitClick(i); });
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
      p.querySelector('.tv')!.textContent = active ? 'игрок' : `${Math.round(trust)}`;
      const st = h.life === 'dead' ? 'ПОГИБ' : h.life === 'downed' ? `РАНЕН ${Math.ceil(h.downedTimer)} с` : '';
      p.querySelector('.status')!.textContent = st;
      p.querySelector('.trig')!.textContent = game.bots.portraitLine(h);
      p.querySelector('.abil')!.textContent = game.abilities.line(h);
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
