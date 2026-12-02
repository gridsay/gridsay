import { describe, expect, test } from 'vitest';
import type { ColumnType } from './filter';
import { column, makeTable, type Row, shown } from './test-table';

// Expected orders follow the MUI X Data Grid (9.18), checked row by row against a real grid:
// empty cells first, ties in the order of the data.

/** The ids a real table shows sorted by the column `v`. */
function order(type: ColumnType, data: Row[], desc = false) {
  const table = makeTable(data, [column('v', { meta: { assistant: { type } } })]);
  table.setSorting([{ id: 'v', desc }]);
  return shown(table);
}

const rows = (cells: Record<string, unknown>): Row[] =>
  Object.entries(cells).map(([id, v]) => (v === undefined ? { id } : { id, v }));

describe('string', () => {
  const data = rows({ a: 'b', b: null, c: 'B', d: 'a', e: undefined, f: 'á', g: '', h: 'A' });

  test('empty first, then letters with case and accents after the plain letter', () => {
    expect(order('string', data)).toEqual(['b', 'e', 'g', 'd', 'h', 'f', 'a', 'c']);
  });

  test('descending puts empty cells last', () => {
    expect(order('string', data, true)).toEqual(['c', 'a', 'f', 'h', 'd', 'g', 'b', 'e']);
  });
});

describe('number', () => {
  const data = rows({ a: 10, b: '12', c: '', d: null, e: -5, f: undefined, g: 0, h: 10 });

  test('numbers stored as text sort as numbers, and an empty string as zero', () => {
    expect(order('number', data)).toEqual(['d', 'f', 'e', 'c', 'g', 'a', 'h', 'b']);
  });

  test('descending keeps ties in the order of the data and empty cells last', () => {
    // The highest paid never include an empty salary.
    expect(order('number', data, true)).toEqual(['b', 'a', 'h', 'c', 'g', 'e', 'd', 'f']);
  });
});

test('dates sort by their time, empty first', () => {
  const data = rows({
    a: new Date(2025, 0, 2),
    b: null,
    c: new Date(2025, 0, 1, 23, 59),
    d: new Date(2025, 0, 1),
    e: undefined,
  });
  expect(order('date', data)).toEqual(['b', 'e', 'd', 'c', 'a']);
  expect(order('dateTime', data, true)).toEqual(['a', 'c', 'd', 'b', 'e']);
});

test('false before true, empty first', () => {
  const data = rows({ a: true, b: false, c: null, d: true, e: false });
  expect(order('boolean', data)).toEqual(['c', 'b', 'e', 'a', 'd']);
});

test('a later sort breaks ties of an earlier one', () => {
  const data: Row[] = [
    { id: 'a', team: 'x', score: 1 },
    { id: 'b', team: 'y', score: 3 },
    { id: 'c', team: 'x', score: 2 },
    { id: 'd', team: 'y', score: null },
  ];
  const table = makeTable(data, [column('team'), column('score')]);
  table.setSorting([
    { id: 'team', desc: false },
    { id: 'score', desc: true },
  ]);
  expect(shown(table)).toEqual(['c', 'a', 'b', 'd']);
});
