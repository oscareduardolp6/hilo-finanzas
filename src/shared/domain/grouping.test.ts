import { describe, it, expect } from 'vitest';
import { groupByDate } from './grouping';

const list = [
  { id: 'viejo', date: '2020-01-01', createdAt: 9 },
  { id: 'b', date: '2020-01-03', createdAt: 1 },
  { id: 'a', date: '2020-01-03', createdAt: 2 },
  { id: 'c', date: '2020-01-02', createdAt: 1 },
];

const ids = (groups: ReturnType<typeof groupByDate<(typeof list)[number]>>) =>
  groups.map(([, items]) => items.map(t => t.id));

describe('groupByDate con límite', () => {
  it('se queda con los más nuevos, no con los primeros de la lista', () => {
    expect(ids(groupByDate(list, 3))).toEqual([['a', 'b'], ['c']]);
  });

  it('puede cortar a mitad de un día', () => {
    expect(ids(groupByDate(list, 1))).toEqual([['a']]);
  });

  it('sin límite van todos', () => {
    expect(ids(groupByDate(list))).toEqual([['a', 'b'], ['c'], ['viejo']]);
  });
});
