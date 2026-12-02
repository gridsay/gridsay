import { expect, test } from 'vitest';
import type { AssistantFilterValue } from './filter';
import { column, makeTable, type Row } from './test-table';

// Expected rows follow the MUI X Data Grid (9.18), checked row by row against a real grid.

const DATA: Row[] = [
  { id: 'r1', country: 'FR', team: 'Sales', remote: true, pay: 3 },
  { id: 'r2', country: null, team: 'Ops', remote: false, pay: 1 },
  { id: 'r3', country: 'DE', team: null, remote: true, pay: 2 },
  { id: 'r4', country: 'FR', team: 'Ops', remote: null, pay: 5 },
  { id: 'r5', country: '', team: 'Sales', remote: false, pay: 4 },
  { id: 'r6', team: 'Sales', remote: true, pay: 6 },
  { id: 'r7', country: 'DE', team: 'Ops', remote: false, pay: null },
];

function grouped(
  grouping: string[],
  setup: (table: ReturnType<typeof makeTable>) => void = () => {},
) {
  const table = makeTable(
    DATA,
    ['country', 'team', 'remote', 'pay'].map((id) => column(id)),
    {
      initialState: { expanded: true, pagination: { pageIndex: 0, pageSize: 1000 } },
      autoResetExpanded: false,
    },
  );
  table.setGrouping(grouping);
  setup(table);
  return table;
}

/** Each shown row: a data row by id, a group by its value, indented by depth. */
const view = (table: ReturnType<typeof makeTable>) =>
  table
    .getRowModel()
    .rows.map(
      (row) =>
        '  '.repeat(row.depth) +
        (row.getIsGrouped() ? `[${String(row.getValue(row.groupingColumnId ?? ''))}]` : row.id),
    );

test('a row with no value stays a row, before the groups; an empty string is a group', () => {
  expect(view(grouped(['country']))).toEqual([
    'r2',
    'r6',
    '[FR]',
    '  r1',
    '  r4',
    '[DE]',
    '  r3',
    '  r7',
    '[]',
    '  r5',
  ]);
});

test('a row with no value for one level goes on to the next', () => {
  // r2 has no country, so it sits under a top-level Ops group, placed where r2 comes in the data.
  expect(view(grouped(['country', 'team']))).toEqual([
    '[FR]',
    '  [Sales]',
    '    r1',
    '  [Ops]',
    '    r4',
    '[Ops]',
    '  r2',
    '[DE]',
    '  r3',
    '  [Ops]',
    '    r7',
    '[]',
    '  [Sales]',
    '    r5',
    '[Sales]',
    '  r6',
  ]);
});

test('groups keep the order of the whole data when the filter hides the row that opened one', () => {
  const table = grouped(['team'], (table) => {
    const value: AssistantFilterValue = {
      logic: 'and',
      filters: [{ column: 'pay', operator: '>', value: 1, type: 'number' }],
    };
    table.setColumnFilters([{ id: 'pay', value }]);
  });
  // r1 opens Sales and r2 opens Ops; r2 is filtered out, yet Ops stays second.
  expect(view(table)).toEqual(['r3', '[Sales]', '  r1', '  r5', '  r6', '[Ops]', '  r4']);
});

test('sorting orders the rows in each group but not the groups, which have no value', () => {
  const table = grouped(['team'], (table) => table.setSorting([{ id: 'pay', desc: true }]));
  expect(view(table)).toEqual([
    'r3',
    '[Sales]',
    '  r6',
    '  r5',
    '  r1',
    '[Ops]',
    '  r4',
    '  r2',
    '  r7',
  ]);
  table.setSorting([{ id: 'pay', desc: false }]);
  // Ascending, a group sorts as an empty cell would: before the rows.
  expect(view(table)).toEqual([
    '[Sales]',
    '  r1',
    '  r5',
    '  r6',
    '[Ops]',
    '  r7',
    '  r2',
    '  r4',
    'r3',
  ]);
});

test("a group's value is the cell's own value, not its text", () => {
  const table = grouped(['remote']);
  const groups = table.getRowModel().rows.filter((row) => row.getIsGrouped());
  expect(groups.map((row) => row.groupingValue)).toEqual([true, false]);
  expect(view(table)).toEqual([
    'r4',
    '[true]',
    '  r1',
    '  r3',
    '  r6',
    '[false]',
    '  r2',
    '  r5',
    '  r7',
  ]);
});
