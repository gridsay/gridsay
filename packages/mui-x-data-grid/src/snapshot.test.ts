import { describe, expect, test } from 'vitest';
import { Grid } from './boundary';
import { column, fakeGrid, keepAside } from './fake-grid';
import type { Column, GridApi } from './grid';
import { boundedContext, readSnapshot } from './snapshot';
import { gridSnapshotSchema } from './snapshot-schema';

/** `context`: what the request posts, given only when showing and hiding columns is switched on. */
const snapshotOf = (api: GridApi, context?: string) => {
  const grid = new Grid(api, (failure) => {
    throw failure.error;
  });
  return readSnapshot(grid, grid.columns(), grid.switches(), context).snapshot;
};
const contextOf = (...fields: string[]) => JSON.stringify(fields.map((field) => ({ field })));

test('an unrestricted grid with charts sends only its empty state', () => {
  const { api, grid } = fakeGrid();
  api.state.chartsIntegration.activeChartId = 'main';
  grid.columns = [column('name'), column('salary', { type: 'number' })];
  expect(snapshotOf(api)).toEqual({ state: {} });
  // Switched on, it also says that answers may show and hide columns.
  expect(snapshotOf(api, contextOf('name', 'salary'))).toEqual({
    accepts: ['hiddenColumns'],
    state: {},
  });
});

test('locked columns and the described columns hidden now, in column order', () => {
  const { api, grid } = fakeGrid();
  api.state.chartsIntegration.activeChartId = 'main';
  grid.columns = [
    column('__check__', { hideable: false }),
    column('name', { hideable: true }),
    column('salary'),
    column('id', { hideable: false, sortable: false }),
    column('email', { hideable: false }),
  ];
  // Model entries for the grid's own columns, and for columns it no longer has, stay out.
  api.state.columns = {
    columnVisibilityModel: { id: false, __check__: false, gone: false, name: true, salary: false },
  };
  const snapshot = snapshotOf(api, contextOf('__check__', 'name', 'salary', 'id', 'email'));
  expect(snapshot).toEqual({
    accepts: ['hiddenColumns'],
    columns: { id: { sortable: false, hideable: false }, email: { hideable: false } },
    state: { hiddenColumns: ['salary', 'id'] },
  });
  expect(gridSnapshotSchema.safeParse(snapshot).success).toBe(true);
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
  keepAside(api, new Map());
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
  keepAside(api, new Map([['amount', column('amount', { aggregable: false })]]));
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

test('a pivot column named after cell values is left out of filters too', () => {
  const { api, grid } = fakeGrid();
  grid.columns = [column('amount'), column('ROWID0>->amount')];
  api.state.pivoting.active = true;
  api.state.pivoting.model = {
    columns: [{ field: 'id' }],
    rows: [],
    values: [{ field: 'amount', aggFunc: 'sum' }],
  } as never;
  api.state.filter.filterModel = {
    items: [{ field: 'ROWID0>->amount', operator: '>', value: 5 }],
  } as never;
  expect(JSON.stringify(snapshotOf(api))).not.toContain('ROWID0');
});

test('no column name with the pivot separator is written anywhere in the description', () => {
  const { api, grid } = fakeGrid();
  grid.columns = [column('name'), column('a>->b', { filterable: false })];
  api.state.filter.filterModel = {
    items: [{ field: 'a>->b', operator: 'is', value: 'x' }],
  } as never;
  api.state.sorting.sortModel = [{ field: 'a>->b', sort: 'asc' }] as never;
  api.state.rowGrouping.model = ['a>->b'];
  api.state.aggregation.model = { 'a>->b': 'sum' };
  expect(JSON.stringify(snapshotOf(api))).not.toContain('>->');
  api.state.pivoting.active = true;
  api.state.pivoting.model = {
    columns: [{ field: 'a>->b' }],
    rows: [{ field: 'a>->b' }],
    values: [{ field: 'a>->b', aggFunc: 'sum' }],
  } as never;
  expect(JSON.stringify(snapshotOf(api))).not.toContain('>->');
});

test("an option in MUI's context leaves only when its value is text, a number or a boolean", () => {
  const context = JSON.stringify([
    {
      field: 'region',
      valueOptions: [
        { value: { code: 'C0', hidden: 'H0' }, label: 'Object value' },
        { value: 'v1', label: 'Kept', extra: 'x' },
        { value: true, label: 'Yes' },
      ],
    },
  ]);
  const [region] = JSON.parse(boundedContext(context)) as { valueOptions: unknown[] }[];
  expect(region?.valueOptions).toEqual([
    { value: 'v1', label: 'Kept' },
    { value: true, label: 'Yes' },
  ]);
});

describe('while pivoting', () => {
  /** As the grid shows them while pivoting: every column with its own overrides. */
  const pivoted = (columns: Column[]) =>
    columns.map((c) => ({ ...c, groupable: false, aggregable: false, hideable: false }));
  const APP = [
    column('country'),
    column('amount', { type: 'number', availableAggregationFunctions: ['sum', 'avg'] }),
    column('quantity', { type: 'number' }),
    column('paid', { type: 'boolean', sortable: false }),
    column('note', { aggregable: false, groupable: false, filterable: false }),
  ];
  const pivotGrid = () => {
    const { api, grid } = fakeGrid();
    api.state.chartsIntegration.activeChartId = 'main';
    grid.columns = [...pivoted(APP), column('open>->amount', { aggregable: false })];
    api.state.pivoting = {
      active: true,
      model: {
        rows: [{ field: 'country' }],
        columns: [],
        values: [{ field: 'amount', aggFunc: 'sum' }],
      },
    };
    keepAside(api, new Map(APP.map((c) => [c.field, c])));
    return api;
  };

  test("groupable and aggregable are the app's, not the grid's pivot-mode false", () => {
    expect(snapshotOf(pivotGrid()).columns).toEqual({
      amount: { aggregationFunctions: ['sum', 'avg'] },
      paid: { sortable: false },
      note: { filterable: false, groupable: false, aggregable: false },
    });
    // Out of pivot mode, the same columns as the app wrote them describe the same limits.
    const { api, grid } = fakeGrid();
    api.state.chartsIntegration.activeChartId = 'main';
    grid.columns = APP;
    expect(snapshotOf(api).columns).toEqual(snapshotOf(pivotGrid()).columns);
  });

  test('a column added during the pivot, which the grid did not keep aside, gives its own limits', () => {
    const api = pivotGrid();
    // As `updateColumns` adds it while pivoting: shown with its own flags, not kept aside.
    const added = column('added', {
      type: 'number',
      sortable: false,
      groupable: false,
      aggregable: false,
    });
    api.getAllColumns = () => [...pivoted(APP), added];
    expect(snapshotOf(api).columns?.added).toEqual({
      sortable: false,
      groupable: false,
      aggregable: false,
    });
  });

  test("with the app's definitions unreadable, those two are left out and the rest is sent", () => {
    const api = pivotGrid();
    keepAside(api, 'moved');
    const failures: string[] = [];
    const grid = new Grid(api, (failure) => failures.push(failure.member));
    const snapshot = readSnapshot(grid, grid.columns(), grid.switches()).snapshot;
    expect(snapshot.columns).toEqual({
      amount: { aggregationFunctions: ['sum', 'avg'] },
      paid: { sortable: false },
      note: { filterable: false },
    });
    expect(snapshot.state?.pivoting).toBeDefined();
    expect(failures).toEqual(['state.pivoting.initialColumns']);
  });
});
