import type { FilterValue } from '@gridsay/core';
import { describe, expect, test } from 'vitest';
import { type AssistantFilterValue, type ColumnType, OPERATORS } from './filter';
import { column, makeTable, type Row, shown } from './test-table';

// Expected rows follow the MUI X Data Grid's own filter operators (9.18): case and accents,
// trimming, empty cells, '' in a number column, dates to the day or the minute.

/** The ids a real table shows with one filter on the column `v`. */
function keep(type: ColumnType, data: Row[], operator: string, value: FilterValue) {
  const table = makeTable(data, [column('v', { meta: { assistant: { type } } })]);
  const filter: AssistantFilterValue = {
    logic: 'and',
    filters: [{ column: 'v', operator, value, type }],
  };
  table.setColumnFilters([{ id: 'v', value: filter }]);
  return shown(table);
}

const rows = (cells: Record<string, unknown>): Row[] =>
  Object.entries(cells).map(([id, v]) => (v === undefined ? { id } : { id, v }));

describe('string', () => {
  const data = rows({
    a: 'Alice',
    b: 'alice smith',
    c: 'ÁLICE',
    d: '',
    e: null,
    f: undefined,
    g: '  Bob ',
    h: 42,
    i: 'Bobby',
  });
  const cases: [string, FilterValue, string[]][] = [
    ['contains', 'ali', ['a', 'b']],
    ['contains', ' ali ', ['a', 'b']],
    ['contains', '4', ['h']],
    ['doesNotContain', 'ali', ['c', 'd', 'e', 'f', 'g', 'h', 'i']],
    ['equals', 'alice', ['a', 'c']],
    ['equals', 'ALICE ', ['a', 'c']],
    ['doesNotEqual', 'alice', ['b', 'd', 'e', 'f', 'g', 'h', 'i']],
    ['startsWith', 'bo', ['i']],
    ['endsWith', 'ICE', ['a', 'c']],
    ['isEmpty', '', ['d', 'e', 'f']],
    ['isNotEmpty', '', ['a', 'b', 'c', 'g', 'h', 'i']],
    ['isAnyOf', ['alice', ' bobby '], ['a', 'c', 'i']],
    ['isAnyOf', ['42'], ['h']],
  ];
  test.each(cases)('%s %p', (operator, value, expected) => {
    expect(keep('string', data, operator, value)).toEqual(expected);
  });

  test('an empty value filters nothing', () => {
    const all = data.map((row) => row.id);
    for (const operator of ['contains', 'doesNotContain', 'equals', 'startsWith', 'endsWith']) {
      expect(keep('string', data, operator, '')).toEqual(all);
    }
    expect(keep('string', data, 'isAnyOf', [])).toEqual(all);
  });
});

describe('number', () => {
  const data = rows({ a: 10, b: -5, c: 0, d: null, e: '42', f: '', g: undefined, h: 3.5 });
  const cases: [string, FilterValue, string[]][] = [
    ['=', 10, ['a']],
    ['=', '10', ['a']],
    ['=', 42, ['e']],
    // The grid reads an empty cell as 0 when it compares.
    ['=', 0, ['c', 'f']],
    ['!=', 10, ['b', 'c', 'd', 'e', 'f', 'g', 'h']],
    ['>', 0, ['a', 'e', 'h']],
    ['>', '0', ['a', 'e', 'h']],
    ['>=', 0, ['a', 'c', 'e', 'f', 'h']],
    ['<', 0, ['b']],
    ['<=', 0, ['b', 'c', 'f']],
    ['isEmpty', '', ['d', 'g']],
    ['isNotEmpty', '', ['a', 'b', 'c', 'e', 'f', 'h']],
    ['isAnyOf', [10, 42], ['a', 'e']],
    ['isAnyOf', ['10', '3.5'], ['a', 'h']],
  ];
  test.each(cases)('%s %p', (operator, value, expected) => {
    expect(keep('number', data, operator, value)).toEqual(expected);
  });

  test('a missing or unreadable value filters nothing', () => {
    const all = data.map((row) => row.id);
    expect(keep('number', data, '>', '')).toEqual(all);
    expect(keep('number', data, '>', 'abc')).toEqual(all);
    expect(keep('number', data, 'isAnyOf', [])).toEqual(all);
  });
});

describe('date', () => {
  const data = rows({
    a: new Date(2025, 0, 1),
    b: new Date(2025, 0, 1, 23, 59),
    c: new Date(2025, 0, 2),
    d: new Date(2024, 11, 31, 23, 59, 59),
    e: null,
    f: '2025-01-01',
    g: undefined,
  });
  const cases: [string, string[]][] = [
    ['is', ['a', 'b', 'f']],
    ['not', ['c', 'd']],
    ['after', ['c']],
    ['onOrAfter', ['a', 'b', 'c', 'f']],
    // `before` compares to the instant, local midnight of the day.
    ['before', ['d']],
    ['onOrBefore', ['a', 'b', 'd', 'f']],
  ];
  test.each(cases)('%s 2025-01-01', (operator, expected) => {
    expect(keep('date', data, operator, '2025-01-01')).toEqual(expected);
  });

  test('isEmpty and isNotEmpty', () => {
    expect(keep('date', data, 'isEmpty', '')).toEqual(['e', 'g']);
    expect(keep('date', data, 'isNotEmpty', '')).toEqual(['a', 'b', 'c', 'd', 'f']);
  });

  test('an empty value filters nothing', () => {
    expect(keep('date', data, 'after', '')).toEqual(data.map((row) => row.id));
  });
});

describe('dateTime', () => {
  const data = rows({
    a: new Date(2025, 0, 1, 10, 30),
    b: new Date(2025, 0, 1, 10, 30, 45),
    c: new Date(2025, 0, 1, 10, 31),
    d: new Date(2025, 0, 1, 10, 29, 59),
    e: null,
    f: '2025-01-01T10:30:20',
  });
  const cases: [string, string[]][] = [
    // `is` and `not` compare to the minute; the rest compare the cell's exact time.
    ['is', ['a', 'b', 'f']],
    ['not', ['c', 'd']],
    ['after', ['b', 'c', 'f']],
    ['onOrAfter', ['a', 'b', 'c', 'f']],
    ['before', ['d']],
    ['onOrBefore', ['a', 'd']],
  ];
  test.each(cases)('%s 2025-01-01T10:30:00', (operator, expected) => {
    expect(keep('dateTime', data, operator, '2025-01-01T10:30:00')).toEqual(expected);
  });

  test('the value is read to the minute', () => {
    expect(keep('dateTime', data, 'is', '2025-01-01T10:30:59')).toEqual(['a', 'b', 'f']);
  });
});

describe('boolean', () => {
  const data = rows({ a: true, b: false, c: null, d: 'false', e: 0, f: 1 });
  const cases: [FilterValue, string[]][] = [
    // A cell counts as true when JavaScript reads it as true, as the grid does.
    ['true', ['a', 'd', 'f']],
    ['TRUE', ['a', 'd', 'f']],
    [true, ['a', 'd', 'f']],
    ['false', ['b', 'c', 'e']],
    ['', ['a', 'b', 'c', 'd', 'e', 'f']],
  ];
  test.each(cases)('is %p', (value, expected) => {
    expect(keep('boolean', data, 'is', value)).toEqual(expected);
  });
});

describe('singleSelect', () => {
  const data = rows({ a: 'OP', b: 'CL', c: null, d: 'op' });
  const cases: [string, FilterValue, string[]][] = [
    ['is', 'OP', ['a']],
    ['not', 'OP', ['b', 'c', 'd']],
    ['isAnyOf', ['OP', 'CL'], ['a', 'b']],
    ['is', '', ['a', 'b', 'c', 'd']],
  ];
  test.each(cases)('%s %p', (operator, value, expected) => {
    expect(keep('singleSelect', data, operator, value)).toEqual(expected);
  });
});

test('each type has the operators the engine answers with', () => {
  expect(OPERATORS.boolean).toEqual(['is']);
  expect(OPERATORS.singleSelect).toEqual(['is', 'not', 'isAnyOf']);
  expect(OPERATORS.date).toEqual(OPERATORS.dateTime);
  expect(OPERATORS.number).toContain('isAnyOf');
  expect(OPERATORS.string).toHaveLength(9);
});

describe('AND and OR', () => {
  const data: Row[] = [
    { id: 'a', name: 'Alice', age: 25 },
    { id: 'b', name: 'Bob', age: 35 },
    { id: 'c', name: 'Carol', age: 45 },
    { id: 'd', name: 'Dan', age: 15 },
  ];
  const run = (value: AssistantFilterValue) => {
    const table = makeTable(data, [column('name'), column('age')]);
    table.setColumnFilters([{ id: 'name', value }]);
    return shown(table);
  };

  test('two conditions on one column', () => {
    const filters: AssistantFilterValue['filters'] = [
      { column: 'age', operator: '>=', value: 20, type: 'number' },
      { column: 'age', operator: '<=', value: 40, type: 'number' },
    ];
    expect(run({ logic: 'and', filters })).toEqual(['a', 'b']);
  });

  test('alternatives across columns', () => {
    const filters: AssistantFilterValue['filters'] = [
      { column: 'name', operator: 'equals', value: 'alice', type: 'string' },
      { column: 'age', operator: '>', value: 40, type: 'number' },
    ];
    expect(run({ logic: 'or', filters })).toEqual(['a', 'c']);
  });

  test('a filter the grid ignores does not count in an OR', () => {
    const filters: AssistantFilterValue['filters'] = [
      { column: 'name', operator: 'contains', value: '', type: 'string' },
      { column: 'age', operator: '>', value: 40, type: 'number' },
    ];
    expect(run({ logic: 'or', filters })).toEqual(['c']);
  });

  test('a value the plugin did not write keeps every row', () => {
    const table = makeTable(data, [column('name')]);
    table.setColumnFilters([{ id: 'name', value: 'Bob' }]);
    expect(shown(table)).toEqual(['a', 'b', 'c', 'd']);
  });
});
