import { describe, it, expect } from 'vitest';
import { HEROES, validateSquad, canAdd, heroAllowedFor } from '../src/data/heroes';
import { World, makeBox } from '../src/world/collision';
import { deliveryCheck, reactionDelay } from '../src/systems/orders';

const byId = (id: string) => HEROES.find((h) => h.id === id)!;

describe('правила фракций', () => {
  it('стандартный отряд ковбоев с пауни допустим', () => {
    expect(validateSquad('cowboys', [byId('gunslinger'), byId('demolition'), byId('scout')])).toEqual([]);
  });
  it('в отряд ковбоев можно взять только пауни-скаута', () => {
    expect(heroAllowedFor(byId('scout'), 'cowboys')).toBe(true);
    expect(heroAllowedFor(byId('lakota'), 'cowboys')).toBe(false);
  });
  it('не больше одного индейца у ковбоев', () => {
    expect(validateSquad('cowboys', [byId('scout'), byId('lakota')]).length).toBeGreaterThan(0);
  });
  it('в отряд индейцев ковбоев не берут', () => {
    expect(heroAllowedFor(byId('gunslinger'), 'indians')).toBe(false);
    expect(validateSquad('indians', [byId('scout'), byId('lakota'), byId('cheyenne')])).toEqual([]);
    expect(canAdd('indians', [byId('scout')], byId('demolition'))).toBe(false);
  });
  it('у каждого героя есть фракция и список доступных фракций', () => {
    for (const h of HEROES) {
      expect(['cowboys', 'indians']).toContain(h.faction);
      expect(h.availableFor.length).toBeGreaterThan(0);
    }
  });
});

describe('каналы связи', () => {
  const w = new World();
  w.add(makeBox(10, -5, 11, 5, 5, { wall: true }));
  const a = { x: 0, y: 1.6, z: 0 };
  it('жест: нужна прямая видимость и до 40 м', () => {
    expect(deliveryCheck(w, 'gesture', a, { x: 5, y: 1.6, z: 0 }).ok).toBe(true);
    expect(deliveryCheck(w, 'gesture', a, { x: 15, y: 1.6, z: 0 }).ok).toBe(false);
    expect(deliveryCheck(w, 'gesture', a, { x: 0, y: 1.6, z: 41 }).ok).toBe(false);
  });
  it('свист: 60 м, через стену дальность падает', () => {
    expect(deliveryCheck(w, 'whistle', a, { x: 0, y: 1.6, z: 59 }).ok).toBe(true);
    expect(deliveryCheck(w, 'whistle', a, { x: 0, y: 1.6, z: 61 }).ok).toBe(false);
    expect(deliveryCheck(w, 'whistle', a, { x: 30, y: 1.6, z: 0 }).ok).toBe(true);
    expect(deliveryCheck(w, 'whistle', a, { x: 40, y: 1.6, z: 0 }).ok).toBe(false);
  });
  it('крик: 100 м сквозь стены', () => {
    expect(deliveryCheck(w, 'shout', a, { x: 90, y: 1.6, z: 0 }).ok).toBe(true);
    expect(deliveryCheck(w, 'shout', a, { x: 101, y: 1.6, z: 0 }).ok).toBe(false);
  });
  it('планирование не проверяет канал', () => {
    expect(deliveryCheck(w, 'plan', a, { x: 500, y: 1.6, z: 0 }).ok).toBe(true);
  });
});

describe('доверие', () => {
  it('задержка реакции 1.5 с при низком и 0.2 с при высоком доверии', () => {
    expect(reactionDelay(0)).toBeCloseTo(1.5);
    expect(reactionDelay(100)).toBeCloseTo(0.2);
  });
});
