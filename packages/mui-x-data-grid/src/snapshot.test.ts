import { expect, test } from 'vitest';
import { Grid } from './boundary';
import { column, fakeGrid } from './fake-grid';
import type { GridApi } from './grid';
import { readSnapshot } from './snapshot';
import { gridSnapshotSchema } from './snapshot-schema';

const snapshotOf = (api: GridApi) => {
  const grid = new Grid(api, (failure) => {
    throw failure.error;
  });
  return readSnapshot(grid, grid.columns(), grid.switches());
};

test('an unrestricted grid with charts sends only its empty state', () => {
  const { api, grid } = fakeGrid();
  api.state.chartsIntegration.activeChartId = 'main';
  grid.columns = [column('name'), column('salary', { type: 'number' })];
  expect(snapshotOf(api)).toEqual({ state: {} });
});

test('lists switched-off features', () => {
  const { api } = fakeGrid({
    disableColumnFilter: true,
    disableColumnSorting: true,
    disableRowGrouping: true,
    disableAggregation: true,
    disablePivoting: true,
    rowSelection: false,
  });
  expect(snapshotOf(api).disabled).toEqual([
    'filtering',
    'sorting',
    'grouping',
    'aggregation',
    'pivoting',
    'selection',
    'charts',
  ]);
});

test('lists only columns with a restriction or options', () => {
  const { api, grid } = fakeGrid();
  grid.columns = [
    column('__check__', { filterable: false, sortable: false }),
    column('name'),
    column('secret', { filterable: false, groupable: false }),
    column('customer', { pivotable: false, aggregable: false, sortable: false }),
    column('restricted', { type: 'number', availableAggregationFunctions: ['sum'] }),
    column('status', {
      type: 'singleSelect',
      valueOptions: [
        { value: 'OP', label: 'Open' },
        { value: 'CL', label: 'Closed' },
      ],
    }),
    column('department', { type: 'singleSelect', valueOptions: ['Sales', 'Support'] }),
    column('code', {
      type: 'singleSelect',
      valueOptions: () => [{ id: 1, name: 'One' }],
      getOptionValue: (option) =>
        typeof option === 'object' && 'id' in option ? option.id : option,
      getOptionLabel: (option) =>
        typeof option === 'object' && 'name' in option ? String(option.name) : String(option),
    }),
    column('tags', { type: 'multiSelect', valueOptions: ['red', { value: 'b', label: 'Blue' }] }),
    // Options on a column of another type mean nothing to the grid, and are not sent.
    column('note', { valueOptions: ['ignored'] }),
  ];
  const snapshot = snapshotOf(api);
  expect(snapshot.columns).toEqual({
    secret: { filterable: false, groupable: false },
    customer: { sortable: false, pivotable: false, aggregable: false },
    restricted: { aggregationFunctions: ['sum'] },
    status: {
      options: [
        { value: 'OP', label: 'Open' },
        { value: 'CL', label: 'Closed' },
      ],
    },
    department: {
      options: [
        { value: 'Sales', label: 'Sales' },
        { value: 'Support', label: 'Support' },
      ],
    },
    code: { options: [{ value: 1, label: 'One' }] },
    tags: {
      options: [
        { value: 'red', label: 'red' },
        { value: 'b', label: 'Blue' },
      ],
    },
  });
  expect(gridSnapshotSchema.safeParse(snapshot).success).toBe(true);
});

test('sends the current state in the shape of the answer', () => {
  const { api, grid } = fakeGrid();
  api.state.chartsIntegration.activeChartId = 'main';
  grid.columns = [
    column('country'),
    column('note', {
      filterOperators: [{ value: 'isEmpty', requiresFilterValue: false }, { value: 'contains' }],
    }),
  ];
  api.state.filter.filterModel = {
    items: [
      { id: 1, field: 'country', operator: 'isAnyOf', value: ['Germany', 'France'] },
      { id: 2, field: 'salary', operator: '>', value: 90000 },
      { id: 3, field: 'note', operator: 'isEmpty' },
      { id: 4, field: 'note', operator: 'contains' },
      { id: 5, field: 'startDate', operator: 'after', value: new Date('2024-01-01T00:00:00Z') },
    ],
    logicOperator: 'or',
  };
  api.state.sorting.sortModel = [
    { field: '__row_group_by_columns_group__', sort: 'desc' },
    { field: 'salary', sort: 'asc' },
    { field: 'name', sort: null },
  ];
  api.state.rowGrouping.model = ['region'];
  api.state.aggregation.model = { salary: 'sum', rating: 'median' };
  const snapshot = snapshotOf(api);
  expect(snapshot.state).toEqual({
    filters: [
      { column: 'country', operator: 'isAnyOf', value: ['Germany', 'France'] },
      { column: 'salary', operator: '>', value: 90000 },
      { column: 'note', operator: 'isEmpty', value: '' },
      { column: 'startDate', operator: 'after', value: '2024-01-01T00:00:00.000Z' },
    ],
    filterOperator: 'or',
    sorting: [
      { column: 'region', direction: 'desc' },
      { column: 'salary', direction: 'asc' },
    ],
    grouping: [{ column: 'region' }],
    aggregation: { salary: 'sum' },
  });
  expect(gridSnapshotSchema.safeParse(snapshot).success).toBe(true);
});

test('sends an active pivot instead of its grouping', () => {
  const { api } = fakeGrid({ rowGroupingColumnMode: 'multiple' });
  api.state.chartsIntegration.activeChartId = 'main';
  api.state.pivoting = {
    active: true,
    model: {
      rows: [{ field: 'country' }, { field: 'hidden', hidden: true }],
      columns: [{ field: 'orderDate-year', sort: 'desc' }],
      values: [{ field: 'revenue', aggFunc: 'sum' }],
    },
  };
  api.state.rowGrouping.model = ['country'];
  api.state.aggregation.model = { revenue: 'sum' };
  api.state.sorting.sortModel = [{ field: '__row_group_by_columns_group_country__', sort: 'asc' }];
  expect(snapshotOf(api).state).toEqual({
    sorting: [{ column: 'country', direction: 'asc' }],
    pivoting: {
      rows: ['country'],
      columns: [{ column: 'orderDate-year', direction: 'desc' }],
      values: [{ revenue: 'sum' }],
    },
  });
});

test('columns and sorts the grid names after cell values when pivoting are not described', () => {
  const { api, grid } = fakeGrid();
  grid.columns = [
    column('amount', { aggregable: false }),
    column('row-alpha>->amount', { sortable: false }),
    column('row-beta>->amount', { sortable: false }),
  ];
  api.state.pivoting.active = true;
  api.state.pivoting.model = {
    columns: [{ field: 'id' }],
    rows: [],
    values: [{ field: 'amount', aggFunc: 'sum' }],
  } as never;
  api.state.sorting.sortModel = [{ field: 'row-alpha>->amount', sort: 'desc' }] as never;
  const snapshot = snapshotOf(api);
  expect(JSON.stringify(snapshot)).not.toContain('row-');
  expect(snapshot.columns).toEqual({ amount: { aggregable: false } });
});

test('a filter value holding objects or null is left out, not sent as text', () => {
  const { api } = fakeGrid();
  api.state.filter.filterModel = {
    items: [
      { field: 'name', operator: 'custom', value: [null, { id: 1 }] },
      { field: 'name', operator: 'isAnyOf', value: ['a', 2] },
    ],
  } as never;
  const snapshot = snapshotOf(api);
  expect(JSON.stringify(snapshot)).not.toMatch(/object Object|null/);
  expect(snapshot.state?.filters).toEqual([
    { column: 'name', operator: 'isAnyOf', value: ['a', '2'] },
  ]);
});
