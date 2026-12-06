// Данные героев и правила фракций для состава отряда.
import type { Look } from '../entities/character';

export type Faction = 'cowboys' | 'indians';
export type Role = 'gunslinger' | 'demolition' | 'scout';

export interface HeroDef {
  id: string;
  name: string;
  title: string;
  role: Role;
  /** Фракция, к которой герой принадлежит. */
  faction: Faction;
  /** Фракции, за чей отряд герой может выступать. */
  availableFor: Faction[];
  /** Пауни-скаут: единственный индеец, которого можно взять к ковбоям. */
  scoutForCowboys?: boolean;
  /** Доступен в прототипе. */
  implemented: boolean;
  maxHp: number;
  look: Look;
  weapon: { name: string; ammo: number; silent: boolean; damage: number; spread: number; range: number };
  ability: string;
  temperament: string;
}

export const FACTION_NAMES: Record<Faction, string> = { cowboys: 'Ковбои', indians: 'Индейцы' };

export const HEROES: HeroDef[] = [
  {
    id: 'gunslinger', name: 'Джед «Три Выстрела»', title: 'Стрелок', role: 'gunslinger',
    faction: 'cowboys', availableFor: ['cowboys'], implemented: true, maxHp: 100,
    look: { shirt: 0x5a2a20, pants: 0x2e2a30, skin: 0xd7a27a, hat: 0x1e1712, vest: 0x24262a, hair: 0x2a1a10, weapon: 'revolver', pack: true },
    weapon: { name: 'Револьвер', ammo: 18, silent: false, damage: 100, spread: 0.006, range: 60 },
    ability: 'Веер: замедление, отметить до 4 целей, выстрелить по всем',
    temperament: 'Держит позицию и при тревоге стреляет первым',
  },
  {
    id: 'demolition', name: 'Молли Динамит', title: 'Подрывник', role: 'demolition',
    faction: 'cowboys', availableFor: ['cowboys'], implemented: true, maxHp: 100,
    look: { shirt: 0x3a4a52, pants: 0x2a2622, skin: 0xe2b08c, vest: 0x5a4632, body: 'female', weapon: 'pistol', dynamite: true, hair: 0x8a3a1a },
    weapon: { name: 'Карманный пистолет', ammo: 10, silent: false, damage: 60, spread: 0.02, range: 30 },
    ability: 'Динамит: фитиль 2–8 с, бросок по дуге',
    temperament: 'Держится рядом и прячется за укрытиями',
  },
  {
    id: 'scout', name: 'Быстрый Сокол', title: 'Следопыт-пауни', role: 'scout',
    faction: 'indians', availableFor: ['indians', 'cowboys'], scoutForCowboys: true, implemented: true, maxHp: 90,
    look: { shirt: 0x8a5e36, pants: 0x4a3420, skin: 0xa86a48, feather: true, hair: 0x101010, vest: 0x5a3a22, weapon: 'bow', pack: true },
    weapon: { name: 'Лук', ammo: 12, silent: true, damage: 100, spread: 0.004, range: 45 },
    ability: 'Следы и маршруты патрулей, силок',
    temperament: 'Уходит во фланг и скрывается',
  },
  // Заглушки для экрана выбора: показывают правила фракций, в v1 не играбельны.
  {
    id: 'doc', name: 'Док Холлоуэй', title: 'Лекарь', role: 'gunslinger',
    faction: 'cowboys', availableFor: ['cowboys'], implemented: false, maxHp: 90,
    look: { shirt: 0xdddddd, pants: 0x333333, skin: 0xd7a27a, hat: 0x111111 },
    weapon: { name: 'Дерринджер', ammo: 6, silent: false, damage: 60, spread: 0.02, range: 25 },
    ability: '—', temperament: '—',
  },
  {
    id: 'lakota', name: 'Красное Облако', title: 'Воин лакота', role: 'scout',
    faction: 'indians', availableFor: ['indians'], implemented: false, maxHp: 110,
    look: { shirt: 0x7a4a2a, pants: 0x5b4127, skin: 0xb07650, feather: true },
    weapon: { name: 'Томагавк', ammo: 4, silent: true, damage: 100, spread: 0.01, range: 15 },
    ability: '—', temperament: '—',
  },
  {
    id: 'cheyenne', name: 'Тихая Вода', title: 'Шаман шайенов', role: 'scout',
    faction: 'indians', availableFor: ['indians'], implemented: false, maxHp: 80,
    look: { shirt: 0x5a6a3a, pants: 0x5b4127, skin: 0xb07650, feather: true },
    weapon: { name: 'Нож', ammo: 0, silent: true, damage: 100, spread: 0, range: 2 },
    ability: '—', temperament: '—',
  },
];

export const SQUAD_SIZE = 3;

/** Может ли герой войти в отряд данной фракции (без учёта остальных участников). */
export function heroAllowedFor(h: HeroDef, f: Faction): boolean {
  if (!h.availableFor.includes(f)) return false;
  // В отряд ковбоев индеец допускается только как скаут-пауни.
  if (f === 'cowboys' && h.faction === 'indians' && !h.scoutForCowboys) return false;
  // В отряд индейцев ковбоев не берут.
  if (f === 'indians' && h.faction !== 'indians') return false;
  return true;
}

/** Проверка состава отряда. Возвращает список нарушений (пустой — состав допустим). */
export function validateSquad(faction: Faction, squad: HeroDef[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const h of squad) {
    if (ids.has(h.id)) errors.push(`${h.name} уже в отряде`);
    ids.add(h.id);
    if (!heroAllowedFor(h, faction)) errors.push(`${h.name} не может выступать за фракцию «${FACTION_NAMES[faction]}»`);
  }
  if (faction === 'cowboys') {
    const indians = squad.filter((h) => h.faction === 'indians');
    if (indians.length > 1) errors.push('В отряде ковбоев может быть не больше одного индейца');
  }
  if (squad.length > SQUAD_SIZE) errors.push(`В отряде не больше ${SQUAD_SIZE} героев`);
  return errors;
}

/** Можно ли добавить героя к уже выбранным. */
export function canAdd(faction: Faction, squad: HeroDef[], h: HeroDef): boolean {
  if (squad.length >= SQUAD_SIZE || squad.some((s) => s.id === h.id)) return false;
  return validateSquad(faction, [...squad, h]).length === 0;
}
