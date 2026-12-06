// Экраны: выбор отряда (заглушка с правилами фракций), пауза, итоги миссии.
import { HEROES, FACTION_NAMES, SQUAD_SIZE, canAdd, validateSquad, heroAllowedFor, type Faction, type HeroDef } from '../data/heroes';
import { HINTS_HTML, TOUCH_HINTS_HTML } from './hud';
import type { Quality } from '../render/post';

const coarse = () => matchMedia('(pointer: coarse)').matches;
const hintsHtml = () => (coarse() ? TOUCH_HINTS_HTML : HINTS_HTML);
const Q_NAMES: Record<Quality, string> = { low: 'Низкое', medium: 'Среднее', high: 'Высокое' };

/** Почему героя нельзя добавить (для подсказки на карточке). */
function lockReason(f: Faction, squad: HeroDef[], h: HeroDef): string {
  if (squad.some((s) => s.id === h.id)) return '';
  if (!heroAllowedFor(h, f)) {
    if (f === 'indians') return 'Ковбоев в отряд индейцев не берут';
    return 'К ковбоям из индейцев идёт только скаут-пауни';
  }
  if (f === 'cowboys' && h.faction === 'indians' && squad.some((s) => s.faction === 'indians')) return 'В отряде уже есть индеец';
  if (squad.length >= SQUAD_SIZE) return 'Отряд укомплектован';
  return '';
}

export function showSquadSelect(root: HTMLElement, quality: { get: () => Quality; set: (q: Quality) => void }, onStart: (squad: HeroDef[]) => void) {
  let faction: Faction = 'cowboys';
  let squad: HeroDef[] = HEROES.filter((h) => h.implemented);
  root.classList.remove('hidden');

  const render = () => {
    const errors = validateSquad(faction, squad);
    const playable = faction === 'cowboys' && squad.length === SQUAD_SIZE && squad.every((h) => h.implemented) && !errors.length;
    const why = faction === 'indians' ? 'Кампания за индейцев появится позже — в прототипе играем за ковбоев.'
      : squad.length < SQUAD_SIZE ? `Выберите ${SQUAD_SIZE} героев.`
      : squad.some((h) => !h.implemented) ? 'В прототипе играбельны только Стрелок, Подрывник и Следопыт.'
      : errors.join('; ');
    root.innerHTML = `<div class="card">
      <h1><small>ОПЕРАЦИЯ · ДИКИЙ ЗАПАД · 1878</small>Три выстрела</h1>
      <p>Пыльный городок на закате. Банда из 14 бандитов держит пленника на складе. Освободите его и уйдите через мост на восток.
      Провал — пленник погиб или погибли все три героя.</p>
      <h2>Отряд</h2>
      <div class="tabs">${(['cowboys', 'indians'] as Faction[]).map((f) => `<button data-f="${f}" class="${f === faction ? '' : 'off'}">${FACTION_NAMES[f]}</button>`).join('')}</div>
      <p style="font-size:14px">Правила: в отряд ковбоев можно взять не больше одного индейца — только скаута-пауни. Отряд индейцев — только из индейцев.</p>
      <div class="heroes">${HEROES.map((h) => {
        const picked = squad.some((s) => s.id === h.id);
        const lock = lockReason(faction, squad, h);
        return `<div class="hcard ${picked ? 'picked' : ''} ${lock ? 'locked' : ''}" data-id="${h.id}">
          <b>${h.name}</b><div class="t">${h.title} · ${FACTION_NAMES[h.faction]}${h.implemented ? '' : ' · не в v1'}</div>
          <div style="font-size:13px;margin-top:4px">${h.implemented ? h.ability : 'Заглушка'}</div>
          ${lock ? `<div class="why">${lock}</div>` : ''}</div>`;
      }).join('')}</div>
      <div class="err">${playable ? '' : why}</div>
      <div class="row2"><button id="go" ${playable ? '' : 'disabled'}>В бой</button>
        <div><h2 style="margin:0 0 2px">Графика</h2><div class="qual">${(['low', 'medium', 'high'] as Quality[]).map((q) => `<button data-q="${q}" class="${q === quality.get() ? '' : 'off'}">${Q_NAMES[q]}</button>`).join('')}</div></div></div>
      <h2>Управление</h2><div style="font-size:13px;line-height:1.6" class="hintsbox">${hintsHtml()}</div>
    </div>`;
    root.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.addEventListener('click', () => {
      faction = b.dataset.f as Faction;
      squad = squad.filter((h) => heroAllowedFor(h, faction));
      if (faction === 'cowboys' && !squad.length) squad = HEROES.filter((h) => h.implemented);
      render();
    }));
    root.querySelectorAll<HTMLElement>('.hcard').forEach((c) => c.addEventListener('click', () => {
      const h = HEROES.find((x) => x.id === c.dataset.id)!;
      if (squad.some((s) => s.id === h.id)) squad = squad.filter((s) => s.id !== h.id);
      else if (canAdd(faction, squad, h)) squad = [...squad, h];
      render();
    }));
    root.querySelectorAll<HTMLButtonElement>('.qual button').forEach((b) => b.addEventListener('click', () => { quality.set(b.dataset.q as Quality); render(); }));
    root.querySelector('#go')?.addEventListener('click', () => {
      // Порядок: Стрелок, Подрывник, Следопыт — соответствует клавишам 1/2/3.
      const order = ['gunslinger', 'demolition', 'scout'];
      const sorted = [...squad].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      root.classList.add('hidden');
      onStart(sorted);
    });
  };
  render();
}

export interface Summary {
  won: boolean;
  reason: string;
  time: number;
  alarms: number;
  maxAlarm: string;
  trust: { name: string; value: number }[];
  kills: number;
  stuns: number;
  bodiesFound: number;
  orders: number;
  ordersFailed: number;
  refusals: number;
  heroes: { name: string; state: string }[];
}

export function showSummary(root: HTMLElement, s: Summary, onRestart: () => void) {
  const mm = Math.floor(s.time / 60), ss = Math.floor(s.time % 60);
  root.classList.remove('hidden');
  root.innerHTML = `<div class="card">
    <h1 style="color:${s.won ? '#7dff9a' : '#ff6b5b'}">${s.won ? 'Миссия выполнена' : 'Провал'}</h1>
    <p style="font-size:18px">${s.reason}</p>
    <table class="sum">
      <tr><td>Время</td><td>${mm}:${String(ss).padStart(2, '0')}</td></tr>
      <tr><td>Тревог поднято</td><td>${s.alarms}</td></tr>
      <tr><td>Наивысший уровень тревоги</td><td>${s.maxAlarm}</td></tr>
      ${s.trust.map((t) => `<tr><td>Доверие: ${t.name}</td><td>${Math.round(t.value)}</td></tr>`).join('')}
      <tr><td>Герои</td><td>${s.heroes.map((h) => `${h.name} — ${h.state}`).join('<br>')}</td></tr>
      <tr><td>Убито / оглушено бандитов</td><td>${s.kills} / ${s.stuns}</td></tr>
      <tr><td>Найдено тел бандитами</td><td>${s.bodiesFound}</td></tr>
      <tr><td>Приказов отдано / не дошло / отказов</td><td>${s.orders} / ${s.ordersFailed} / ${s.refusals}</td></tr>
    </table>
    <button id="again">Ещё раз</button>
  </div>`;
  root.querySelector('#again')!.addEventListener('click', onRestart);
}

export function showPause(root: HTMLElement, onResume: () => void) {
  root.classList.remove('hidden');
  root.innerHTML = `<div class="card"><h1>Пауза</h1><p>Нажмите «Продолжить», чтобы вернуться в игру.</p>
    <button id="resume">Продолжить</button>
    <h2>Управление</h2><div style="font-size:13px;line-height:1.6">${hintsHtml()}</div></div>`;
  root.querySelector('#resume')!.addEventListener('click', () => { root.classList.add('hidden'); onResume(); });
}
