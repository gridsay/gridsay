import type { ColumnContext, PromptData, PromptRequest } from '@gridsay/core';
import {
  type ColumnVisibilityState,
  columnFilteringFeature,
  columnGroupingFeature,
  constructTable,
  createColumnHelper,
  createFilteredRowModel,
  createGroupedRowModel,
  createSortedRowModel,
  functionalUpdate,
  rowSortingFeature,
  type SortingState,
  tableFeatures,
} from '@tanstack/table-core';
import { storeReactivityBindings } from '@tanstack/table-core/store-reactivity-bindings';
import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from 'vitest';
import { isAssistantFilterValue } from './filter';
import * as api from './index';
import {
  type AssistantTable,
  assistantColumn,
  CANNOT_APPLY,
  CANNOT_APPLY_CODE,
  CONNECTION_FAILED,
  createTableAssistant,
  GridsayError,
  INVALID_ANSWER,
  NOT_JSON,
  RESET,
  RESET_CODE,
  type TableAssistant,
  type TableAssistantOptions,
  UNAUTHENTICATED_USER,
  UNAUTHENTICATED_USER_CODE,
  UNEXPECTED_ERROR_CODE,
} from './index';
import { inferType } from './infer';
import { column, features, makeTable, type Row, shown, withoutHiding } from './test-table';

const DATA: Row[] = [
  {
    id: 'p1',
    name: 'Laptop Pro',
    category: 'LT',
    price: 1500,
    released: new Date(2025, 2, 1),
    inStock: true,
    brand: 'Acme',
  },
  {
    id: 'p2',
    name: 'Phone X',
    category: 'PH',
    price: 900,
    released: new Date(2025, 5, 10),
    inStock: false,
    brand: 'Acme',
  },
  {
    id: 'p3',
    name: 'Phone Mini',
    category: 'PH',
    price: 400,
    released: new Date(2024, 10, 5),
    inStock: true,
    brand: 'Bolt',
  },
  {
    id: 'p4',
    name: 'Laptop Air',
    category: 'LT',
    price: 1100,
    released: new Date(2024, 0, 20),
    inStock: true,
    brand: 'Bolt',
  },
  {
    id: 'p5',
    name: 'Cable',
    category: null,
    price: 15,
    released: null,
    inStock: true,
    brand: 'Acme',
  },
];

const OPTIONS = [
  { value: 'LT', label: 'Laptops' },
  { value: 'PH', label: 'Phones' },
];

const COLUMNS = [
  column('name', { header: 'Name' }),
  column('category', {
    meta: { assistant: { type: 'singleSelect', options: OPTIONS, description: 'Kind of product' } },
  }),
  column('price', { header: 'Price', meta: { assistant: { examples: true } } }),
  column('released'),
  column('inStock'),
  column('brand'),
];

const answer = (patch: Partial<PromptData> = {}): PromptData => ({
  conversationId: 'c1',
  select: -1,
  filters: [],
  aggregation: {},
  sorting: [],
  grouping: [],
  pivoting: {},
  chart: null,
  ...patch,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const sent: { url: string; init: RequestInit }[] = [];
let reply: (index: number) => Response | Promise<Response> = () =>
  json({ ok: true, data: answer() });

type Fetch = typeof fetch;
let fetchSpy: MockInstance<typeof fetch> | undefined;

beforeEach(() => {
  sent.length = 0;
  const impl = async (url: Parameters<Fetch>[0], init?: Parameters<Fetch>[1]) => {
    sent.push({ url: String(url), init: init ?? {} });
    return reply(sent.length - 1);
  };
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(impl);
});

afterEach(() => {
  fetchSpy?.mockRestore();
  reply = () => json({ ok: true, data: answer() });
});

const bodyOf = (index = 0): PromptRequest => JSON.parse(String(sent[index]?.init.body));
const contextOf = (index = 0): ColumnContext[] => JSON.parse(bodyOf(index).context);
const headersOf = (index = 0) => new Headers(sent[index]?.init.headers);
const replyWith = (...answers: PromptData[]) => {
  reply = (index) => json({ ok: true, data: answers[Math.min(index, answers.length - 1)] });
};
const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const rejection = (promise: Promise<unknown>) => promise.catch((caught: unknown) => caught);
/** A reply the test sends when it chooses. */
function held() {
  let send: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => {
    send = resolve;
  });
  return { response, send };
}

function setup(
  options: Partial<TableAssistantOptions> = {},
  table: ReturnType<typeof makeTable> = makeTable(DATA, COLUMNS),
) {
  return { table, ...createTableAssistant(table, { url: '/api/prompt', ...options }) };
}

describe('describing the table', () => {
  test('sends each data column with its type, header and operators', async () => {
    const { ask } = setup();
    await ask('anything');
    expect(sent[0]?.url).toBe('/api/prompt');
    expect(sent[0]?.init.method).toBe('POST');
    expect(headersOf().get('content-type')).toBe('application/json');
    const context = contextOf();
    expect(context.map((c) => [c.field, c.type])).toEqual([
      ['name', 'string'],
      ['category', 'singleSelect'],
      ['price', 'number'],
      ['released', 'date'],
      ['inStock', 'boolean'],
      ['brand', 'string'],
    ]);
    expect(context[0]).toEqual({
      field: 'name',
      type: 'string',
      headerName: 'Name',
      allowedOperators: [
        'contains',
        'doesNotContain',
        'equals',
        'doesNotEqual',
        'startsWith',
        'endsWith',
        'isEmpty',
        'isNotEmpty',
        'isAnyOf',
      ],
    });
    expect(context[1]?.description).toBe('Kind of product');
    expect(context[1]?.allowedOperators).toEqual(['is', 'not', 'isAnyOf']);
    expect(context[4]?.allowedOperators).toEqual(['is']);
  });

  test('names the table on every request, after a reset too', async () => {
    const { ask, reset } = setup();
    await ask('one');
    reset();
    await ask('two');
    expect(sent.map((_, index) => bodyOf(index).grid?.table)).toEqual([
      'tanstack-table',
      'tanstack-table',
    ]);
  });

  test('sends examples only for columns that ask for them', async () => {
    const { ask } = setup();
    await ask('q');
    const context = contextOf();
    expect(context.find((c) => c.field === 'price')?.examples).toEqual([1500, 900, 400, 1100, 15]);
    expect(context.filter((c) => c.examples !== undefined).map((c) => c.field)).toEqual(['price']);
  });

  test('a type in meta wins over the type the values suggest', async () => {
    const table = makeTable(
      [{ id: 'r', code: '0042', at: new Date(2025, 0, 1) }],
      [
        column('code', { meta: { assistant: { type: 'number' } } }),
        column('at', { meta: { assistant: { type: 'dateTime' } } }),
      ],
    );
    const { ask } = setup({}, table);
    await ask('q');
    expect(contextOf().map((c) => c.type)).toEqual(['number', 'dateTime']);
  });

  test('infers types from the values', () => {
    expect(inferType([1, null, 2.5])).toBe('number');
    expect(inferType([true, false, undefined])).toBe('boolean');
    expect(inferType([new Date(2025, 0, 1), new Date(2025, 0, 2)])).toBe('date');
    expect(inferType([new Date(2025, 0, 1), new Date(2025, 0, 2, 9, 30)])).toBe('dateTime');
    expect(inferType(['2025-01-01', '2025-02-03'])).toBe('date');
    expect(inferType(['2025-01-01T10:00:00Z', '2025-01-01'])).toBe('dateTime');
    expect(inferType(['2025-01-01', 'soon'])).toBe('string');
    expect(inferType([1, '2'])).toBe('string');
    expect(inferType([null, undefined])).toBe('string');
  });

  test('declares off what TanStack cannot change, and sends the options and the empty view', async () => {
    const { ask } = setup();
    await ask('q');
    expect(bodyOf().grid).toEqual({
      table: 'tanstack-table',
      disabled: ['aggregation', 'pivoting', 'charts'],
      columns: { category: { options: OPTIONS } },
      state: {},
    });
  });

  test('a column without the filter function, or that cannot sort or group, is marked', async () => {
    const table = makeTable(DATA, [
      column('name', { filterFn: 'includesString' }),
      column('price', { enableSorting: false, enableGrouping: false }),
      column('brand', { enableColumnFilter: false }),
    ]);
    const { ask } = setup({}, table);
    await ask('q');
    expect(contextOf().map((c) => c.allowedOperators?.length)).toEqual([0, 9, 0]);
    expect(bodyOf().grid?.columns).toEqual({
      name: { filterable: false },
      price: { sortable: false, groupable: false },
      brand: { filterable: false },
    });
  });

  test('a table without grouping or selection says so', async () => {
    const lean = tableFeatures({
      coreReactivityFeature: storeReactivityBindings(),
      columnFilteringFeature,
      filteredRowModel: createFilteredRowModel(),
      rowSortingFeature,
      sortedRowModel: createSortedRowModel(),
    });
    const table = constructTable({
      features: lean,
      data: DATA,
      columns: [{ id: 'name', accessorFn: (row: Row) => row.name, ...assistantColumn }],
      getRowId: (row) => row.id,
    });
    const assistant = createTableAssistant(table, { url: '/api/prompt' });
    await assistant.ask('q');
    expect(bodyOf().grid?.disabled).toEqual([
      'grouping',
      'aggregation',
      'pivoting',
      'selection',
      'charts',
    ]);
    replyWith(answer({ grouping: [{ column: 'name' }] }));
    expect(await rejection(assistant.ask('by name'))).toMatchObject({
      message: CANNOT_APPLY,
      detail: 'grouping: column "name" cannot be grouped',
    });
    replyWith(answer({ select: 2 }));
    expect(await rejection(assistant.ask('top two'))).toMatchObject({
      message: CANNOT_APPLY,
      detail: 'select: row selection is off',
    });
  });

  test("sorts and groups only with the plugin's sort function and grouped rows", async () => {
    const native = tableFeatures({
      coreReactivityFeature: storeReactivityBindings(),
      columnFilteringFeature,
      filteredRowModel: createFilteredRowModel(),
      rowSortingFeature,
      sortedRowModel: createSortedRowModel(),
      columnGroupingFeature,
      groupedRowModel: createGroupedRowModel(),
    });
    const table = constructTable({
      features: native,
      data: DATA,
      columns: [
        { id: 'name', accessorFn: (row: Row) => row.name, ...assistantColumn },
        { id: 'brand', accessorFn: (row: Row) => row.brand, filterFn: assistantColumn.filterFn },
      ],
      getRowId: (row) => row.id,
    });
    const assistant = createTableAssistant(table, { url: '/api/prompt' });
    await assistant.ask('q');
    // TanStack's own grouping and sorting would show other rows than the grid for the same answer.
    expect(bodyOf().grid?.disabled).toContain('grouping');
    expect(bodyOf().grid?.columns).toEqual({ brand: { sortable: false } });
    replyWith(answer({ sorting: [{ column: 'brand', direction: 'asc' }] }));
    expect(await rejection(assistant.ask('by brand'))).toMatchObject({
      message: CANNOT_APPLY,
      detail: 'sorting: column "brand" cannot be sorted',
    });
  });

  test('warns once when no column has the filter function', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const table = makeTable(DATA, [column('name'), column('price')], { defaultColumn: {} });
    const { ask } = setup({}, table);
    await ask('one');
    await ask('two');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('defaultColumn: assistantColumn');
    expect(bodyOf().grid?.disabled).toContain('filtering');
    warn.mockRestore();
  });
});

describe('applying an answer', () => {
  test('filters with AND, mapping an option label to its value', async () => {
    replyWith(
      answer({
        filters: [
          { column: 'category', operator: 'is', value: 'Phones' },
          { column: 'price', operator: '<', value: 1000 },
        ],
      }),
    );
    const { ask, table } = setup();
    await ask('phones under 1000');
    expect(shown(table)).toEqual(['p2', 'p3']);
    expect(table.atoms.columnFilters.get().map((f) => f.id)).toEqual(['category', 'price']);
  });

  test('filters with OR across columns', async () => {
    replyWith(
      answer({
        filters: [
          { column: 'brand', operator: 'equals', value: 'bolt' },
          { column: 'price', operator: '>', value: 1000 },
        ],
        filterOperator: 'or',
      }),
    );
    const { ask, table } = setup();
    await ask('bolt or over 1000');
    expect(shown(table)).toEqual(['p1', 'p3', 'p4']);
  });

  test('filters dates and booleans', async () => {
    replyWith(
      answer({
        filters: [
          { column: 'released', operator: 'onOrAfter', value: '2025-01-01' },
          { column: 'inStock', operator: 'is', value: 'true' },
        ],
      }),
    );
    const { ask, table } = setup();
    await ask('in stock, released this year');
    expect(shown(table)).toEqual(['p1']);
  });

  test('sorts, and selects the first rows in the order shown', async () => {
    replyWith(answer({ sorting: [{ column: 'price', direction: 'desc' }], select: 2 }));
    const { ask, table } = setup();
    await ask('two most expensive');
    expect(shown(table)).toEqual(['p1', 'p4', 'p2', 'p3', 'p5']);
    expect(table.atoms.rowSelection.get()).toEqual({ p1: true, p4: true });
  });

  test('groups, and selects data rows inside the groups', async () => {
    replyWith(
      answer({
        grouping: [{ column: 'brand' }],
        sorting: [{ column: 'price', direction: 'asc' }],
        select: 2,
      }),
    );
    const { ask, table } = setup();
    await ask('by brand, cheapest first');
    expect(shown(table)).toEqual(['brand:Acme', 'brand:Bolt']);
    expect(table.atoms.rowSelection.get()).toEqual({ p5: true, p2: true });
  });

  test('clears the search box, as the grid clears its quick filter', async () => {
    const { ask, table } = setup();
    table.setGlobalFilter('phone');
    await ask('everything');
    expect(table.atoms.globalFilter.get()).toBeUndefined();
  });

  test('leaves the selection alone when the answer selects nothing', async () => {
    const { ask, table } = setup();
    table.setRowSelection({ p3: true });
    await ask('sort');
    expect(table.atoms.rowSelection.get()).toEqual({ p3: true });
  });

  test('describes the current view in the next request', async () => {
    replyWith(
      answer({
        filters: [
          { column: 'price', operator: '>', value: 100 },
          { column: 'brand', operator: 'equals', value: 'Acme' },
        ],
        filterOperator: 'or',
        sorting: [{ column: 'name', direction: 'asc' }],
        grouping: [{ column: 'category' }],
      }),
      answer({ conversationId: 'c1' }),
    );
    const { ask } = setup();
    await ask('one');
    await ask('two');
    expect(bodyOf(1).conversationId).toBe('c1');
    expect(bodyOf(1).grid?.state).toEqual({
      filters: [
        { column: 'price', operator: '>', value: 100 },
        { column: 'brand', operator: 'equals', value: 'Acme' },
      ],
      filterOperator: 'or',
      sorting: [{ column: 'name', direction: 'asc' }],
      grouping: [{ column: 'category' }],
    });
  });
});

describe('all or nothing', () => {
  const rejected: [string, Partial<PromptData>, string][] = [
    [
      'a filter on a column without the filter function',
      { filters: [{ column: 'name', operator: 'contains', value: 'x' }] },
      'filters: column "name" cannot be filtered',
    ],
    [
      'a filter on an unknown column',
      { filters: [{ column: 'colour', operator: 'contains', value: 'x' }] },
      'filters: no column "colour"',
    ],
    [
      'an operator the type does not have',
      { filters: [{ column: 'price', operator: 'contains', value: '1' }] },
      'filters: column "price" (number) has no operator "contains"',
    ],
    [
      'a value the grid could not apply',
      { filters: [{ column: 'brand', operator: 'contains', value: 5 }] },
      'filters: column "brand" (string) cannot take that value for "contains"',
    ],
    [
      'a sort on a column that cannot sort',
      { sorting: [{ column: 'price', direction: 'asc' }] },
      'sorting: column "price" cannot be sorted',
    ],
    [
      'a sort on an unknown column',
      { sorting: [{ column: 'amount', direction: 'asc' }] },
      'sorting: no column "amount"',
    ],
    ['aggregation', { aggregation: { price: 'sum' } }, 'aggregation: not supported'],
    [
      'pivoting',
      { pivoting: { rows: ['brand'], columns: [], values: [] } },
      'pivoting: not supported',
    ],
    ['a chart', { chart: { dimensions: ['brand'], values: ['price'] } }, 'chart: not supported'],
  ];
  test.each(rejected)(
    'rejects %s, saying so, and keeps the previous view',
    async (_, patch, detail) => {
      const table = makeTable(DATA, [
        column('name', { filterFn: 'includesString' }),
        column('price', { enableSorting: false }),
        column('brand'),
      ]);
      replyWith(
        answer({
          filters: [{ column: 'brand', operator: 'equals', value: 'Acme' }],
          sorting: [{ column: 'brand', direction: 'desc' }],
        }),
        answer({
          ...patch,
          sorting: [{ column: 'name', direction: 'asc' }, ...(patch.sorting ?? [])],
        }),
      );
      const { ask } = setup({}, table);
      await ask('acme');
      const before = table.store.get();
      const error = await rejection(ask('then this'));
      expect(error).toBeInstanceOf(GridsayError);
      expect(error).toMatchObject({ message: CANNOT_APPLY, code: CANNOT_APPLY_CODE, detail });
      expect(error).toMatchObject({ status: undefined, retryAfter: undefined });
      expect(CANNOT_APPLY).not.toContain('Try again');
      await wait();
      expect(table.store.get().columnFilters).toEqual(before.columnFilters);
      expect(table.store.get().sorting).toEqual(before.sorting);
      expect(shown(table)).toEqual(['p1', 'p2', 'p5']);
    },
  );

  test("a detail never carries the answer's value", async () => {
    replyWith(
      answer({ filters: [{ column: 'brand', operator: 'equals', value: ['jane@example.com'] }] }),
    );
    const { ask } = setup();
    const error = await rejection(ask('jane'));
    expect(error).toMatchObject({ code: CANNOT_APPLY_CODE });
    expect(JSON.stringify(error)).not.toContain('jane');
    expect((error as GridsayError).detail).not.toContain('jane');
  });

  test('puts the view back when the table does not take the answer', async () => {
    const table = makeTable(DATA, COLUMNS, {
      state: { sorting: [] },
      onSortingChange: () => {},
    });
    replyWith(
      answer({
        filters: [{ column: 'brand', operator: 'equals', value: 'Bolt' }],
        sorting: [{ column: 'price', direction: 'asc' }],
      }),
    );
    const { ask } = setup({}, table);
    expect(await rejection(ask('bolt, cheapest first'))).toMatchObject({
      message: CANNOT_APPLY,
      detail: 'state: the table did not show the answer within 1 second',
    });
    await wait(1_200);
    expect(table.atoms.columnFilters.get()).toEqual([]);
    expect(shown(table)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
  });

  test('waits for a table whose state is held outside it, then selects', async () => {
    let sorting: SortingState = [];
    const table = makeTable(DATA, COLUMNS, {
      state: { sorting },
      onSortingChange: (updater) => {
        // Like React state: the new value reaches the table on a later render.
        setTimeout(() => {
          sorting = functionalUpdate(updater, sorting);
          table.setOptions((prev) => ({ ...prev, state: { ...prev.state, sorting } }));
        }, 20);
      },
    });
    replyWith(answer({ sorting: [{ column: 'price', direction: 'asc' }], select: 1 }));
    const { ask } = setup({}, table);
    await ask('cheapest');
    expect(shown(table)).toEqual(['p5', 'p3', 'p2', 'p4', 'p1']);
    expect(table.atoms.rowSelection.get()).toEqual({ p5: true });
  });
});

describe('undo', () => {
  test('canUndo reads the saved answer, preserving it across refusals', async () => {
    const assistant = createTableAssistant(makeTable(DATA, COLUMNS), { url: '/api/prompt' });
    expect(assistant.canUndo).toBe(false);
    await assistant.ask('all');
    expect(assistant.canUndo).toBe(true);
    await assistant.ask('all again');
    expect(assistant.canUndo).toBe(true);
    reply = () => json({ ok: false, message: 'That column does not exist.' }, 422);
    await expect(assistant.ask('by colour')).rejects.toThrow('That column does not exist.');
    expect(assistant.canUndo).toBe(true);
    expect(assistant.undo()).toBe(true);
    expect(assistant.canUndo).toBe(false);
    expect(assistant.undo()).toBe(false);
  });

  test('puts back filters, sorting, grouping and selection, then the page and the open groups', async () => {
    const table = makeTable(DATA, COLUMNS, {
      initialState: {
        pagination: { pageIndex: 1, pageSize: 1 },
        grouping: ['brand'],
        sorting: [{ id: 'name', desc: false }],
        rowSelection: { p4: true },
      },
    });
    replyWith(
      answer({
        filters: [{ column: 'price', operator: '>', value: 100 }],
        sorting: [{ column: 'price', direction: 'desc' }],
        select: 1,
      }),
    );
    const { ask, undo } = setup({}, table);
    // As a rendered table would have; TanStack resets nothing on a row model's first run.
    table.getRowModel();
    // Opened by the user: a reset goes back to `initialState`, where it is closed.
    table.setExpanded({ 'brand:Acme': true });
    const before = table.store.get();
    await ask('dearest');
    table.getRowModel();
    await wait();
    expect(table.atoms.pagination.get().pageIndex).toBe(0);
    expect(table.atoms.expanded.get()).toEqual({});
    expect(table.atoms.grouping.get()).toEqual([]);

    expect(undo()).toBe(true);
    await wait();
    const after = table.store.get();
    for (const key of [
      'columnFilters',
      'sorting',
      'grouping',
      'rowSelection',
      'pagination',
      'expanded',
    ] as const) {
      expect(after[key]).toEqual(before[key]);
    }
    expect(undo()).toBe(false);
  });

  test('does nothing while a question is pending, so it never overwrites a later answer', async () => {
    const late = held();
    reply = (index) =>
      index === 0
        ? json({ ok: true, data: answer({ sorting: [{ column: 'price', direction: 'asc' }] }) })
        : late.response;
    const table = makeTable(DATA, COLUMNS);
    const assistant = createTableAssistant(table, { url: '/api/prompt' });
    await assistant.ask('cheapest first');
    expect(assistant.canUndo).toBe(true);

    const second = assistant.ask('dearest first');
    expect(assistant.canUndo).toBe(false);
    expect(assistant.undo()).toBe(false);
    late.send(
      json({ ok: true, data: answer({ sorting: [{ column: 'price', direction: 'desc' }] }) }),
    );
    await second;
    expect(assistant.canUndo).toBe(true);
    await wait();
    expect(table.store.get().sorting).toEqual([{ id: 'price', desc: true }]);
  });

  test('is possible again once a pending question is refused', async () => {
    replyWith(answer({ sorting: [{ column: 'price', direction: 'asc' }] }));
    const assistant = createTableAssistant(makeTable(DATA, COLUMNS), { url: '/api/prompt' });
    await assistant.ask('cheapest first');
    reply = () => json({ ok: false, message: 'There is no colour column.' }, 422);
    const refused = rejection(assistant.ask('by colour'));
    expect(assistant.canUndo).toBe(false);
    await refused;
    expect(assistant.canUndo).toBe(true);
    expect(assistant.undo()).toBe(true);
  });

  test('has nothing to undo before an answer, or after a refused one', async () => {
    reply = () => json({ ok: false, message: 'That column does not exist.' }, 422);
    const { ask, undo } = setup();
    expect(undo()).toBe(false);
    await expect(ask('by colour')).rejects.toThrow('That column does not exist.');
    await wait();
    expect(undo()).toBe(false);
  });
});

describe('showing and hiding columns', () => {
  // The option that switches it on; without it every table sends what 0.1.1 sent.
  const ON = { features: { columnVisibility: true } };
  const LEGACY_COLUMNS = [
    { id: 'name', header: 'Name', accessorFn: (row: Row) => row.name, enableHiding: false },
    {
      id: 'category',
      accessorFn: (row: Row) => row.category,
      meta: {
        assistant: {
          type: 'singleSelect' as const,
          options: OPTIONS,
          description: 'Kind of product',
        },
      },
    },
    { id: 'price', accessorFn: (row: Row) => row.price, enableSorting: false },
    { id: 'brand', accessorFn: (row: Row) => row.brand },
  ];
  const CONTEXT = [
    '{"query":"hide the brand column","context":"[',
    String.raw`{\"field\":\"brand\",\"type\":\"string\",\"allowedOperators\":[\"contains\",\"doesNotContain\",\"equals\",\"doesNotEqual\",\"startsWith\",\"endsWith\",\"isEmpty\",\"isNotEmpty\",\"isAnyOf\"]},`,
    String.raw`{\"field\":\"name\",\"type\":\"string\",\"allowedOperators\":[\"contains\",\"doesNotContain\",\"equals\",\"doesNotEqual\",\"startsWith\",\"endsWith\",\"isEmpty\",\"isNotEmpty\",\"isAnyOf\"],\"headerName\":\"Name\"},`,
    String.raw`{\"field\":\"category\",\"type\":\"singleSelect\",\"allowedOperators\":[\"is\",\"not\",\"isAnyOf\"],\"description\":\"Kind of product\"},`,
    String.raw`{\"field\":\"price\",\"type\":\"number\",\"allowedOperators\":[\"=\",\"!=\",\">\",\">=\",\"<\",\"<=\",\"isEmpty\",\"isNotEmpty\",\"isAnyOf\"]}]",`,
    '"options":{},"grid":{"table":"tanstack-table","disabled":["aggregation","pivoting","charts"],',
  ];
  // What 0.1.1 sends for that table, sorted by name and grouped by brand.
  const LEGACY_BODY = [
    ...CONTEXT,
    '"columns":{"category":{"options":[{"value":"LT","label":"Laptops"},{"value":"PH","label":"Phones"}]},"price":{"sortable":false}},',
    '"state":{"sorting":[{"column":"name","direction":"desc"}],"grouping":[{"column":"brand"}]}}}',
  ].join('');
  // What the same table sends with the option, `name` and `price` hidden.
  const OFFERED_BODY = [
    ...CONTEXT,
    '"accepts":["hiddenColumns"],',
    '"columns":{"name":{"hideable":false},"category":{"options":[{"value":"LT","label":"Laptops"},{"value":"PH","label":"Phones"}]},"price":{"sortable":false}},',
    '"state":{"sorting":[{"column":"name","direction":"desc"}],"grouping":[{"column":"brand"}],"hiddenColumns":["name","price"]}}}',
  ].join('');
  const legacy = {
    columns: LEGACY_COLUMNS,
    data: DATA,
    getRowId: (row: Row) => row.id,
    defaultColumn: assistantColumn,
  };
  const initialState = {
    sorting: [{ id: 'name', desc: true }],
    grouping: ['brand'],
    columnVisibility: { name: false, price: false },
  };

  /** `body` as 0.2.0 sent it, with only `options.features` added. */
  const withFeatures = (body: string, features: string) =>
    body.replace('"options":{}', `"options":{"features":${features}}`);

  test('is off unless switched on, and a table that cannot sends what 0.1.1 sent, byte for byte', async () => {
    const asked: [AssistantTable, Partial<TableAssistantOptions>, string][] = [
      [constructTable({ features, ...legacy, initialState }), {}, LEGACY_BODY],
      [constructTable({ features, ...legacy, initialState }), { features: {} }, LEGACY_BODY],
      [
        constructTable({ features, ...legacy, initialState }),
        { features: { columnVisibility: undefined } },
        LEGACY_BODY,
      ],
      [
        constructTable({ features, ...legacy, initialState }),
        { features: { columnVisibility: false } },
        withFeatures(LEGACY_BODY, '{"columnVisibility":false}'),
      ],
      [
        constructTable({ features: withoutHiding, ...legacy, initialState }),
        ON,
        withFeatures(LEGACY_BODY, '{"columnVisibility":true}'),
      ],
      // Registered, but no column may hide: a hidden one is not sent either.
      [
        constructTable({ features, ...legacy, enableHiding: false, initialState }),
        ON,
        withFeatures(LEGACY_BODY, '{"columnVisibility":true}'),
      ],
    ];
    for (const [table, options] of asked) {
      await createTableAssistant(table, { url: '/x', ...options }).ask('hide the brand column');
    }
    expect(sent.map((request) => request.init.body)).toEqual(asked.map(([, , body]) => body));
  });

  test('switched on, sends the columns that are hidden and those that cannot hide', async () => {
    const table = constructTable({ features, ...legacy, initialState });
    await createTableAssistant(table, { url: '/x', ...ON }).ask('hide the brand column');
    expect(sent[0]?.init.body).toBe(withFeatures(OFFERED_BODY, '{"columnVisibility":true}'));
  });

  test('a visibility getter on the prototype sends the same offer', async () => {
    class PageFeatures {
      get columnVisibility() {
        return true;
      }
    }
    const table = constructTable({ features, ...legacy, initialState });
    await createTableAssistant(table, { url: '/x', features: new PageFeatures() }).ask(
      'hide the brand column',
    );
    expect(sent[0]?.init.body).toBe(withFeatures(OFFERED_BODY, '{"columnVisibility":true}'));
  });

  test('a question’s columnVisibility over the page’s offers it, or not, for that question only', async () => {
    const table = constructTable({ features, ...legacy, initialState });
    const assistant = createTableAssistant(table, { url: '/x' });
    await assistant.ask('hide the brand column', { features: { columnVisibility: true } });
    expect(sent[0]?.init.body).toBe(withFeatures(OFFERED_BODY, '{"columnVisibility":true}'));
    await assistant.ask('and the name column');
    expect(bodyOf(1).grid?.accepts).toBeUndefined();
    expect(bodyOf(1).options).toEqual({});
    const on = createTableAssistant(constructTable({ features, ...legacy, initialState }), {
      url: '/x',
      ...ON,
    });
    await on.ask('hide the brand column', { features: { columnVisibility: false } });
    expect(sent[2]?.init.body).toBe(withFeatures(LEGACY_BODY, '{"columnVisibility":false}'));
  });

  test('an answer that shows or hides columns on a question that did not offer it is not applied', async () => {
    replyWith(answer({ sorting: [{ column: 'name', direction: 'asc' }], hiddenColumns: [] }));
    const asked: [AssistantTable, Partial<TableAssistantOptions>][] = [
      [constructTable({ features, ...legacy }), {}],
      [constructTable({ features: withoutHiding, ...legacy }), ON],
      [constructTable({ features, ...legacy, enableHiding: false }), ON],
    ];
    for (const [table, options] of asked) {
      const assistant = createTableAssistant(table, { url: '/x', ...options });
      expect(await rejection(assistant.ask('show all'))).toMatchObject({
        code: CANNOT_APPLY_CODE,
        detail: 'hiddenColumns: column visibility is off',
      });
      expect(table.store.get().sorting).toEqual([]);
    }
  });

  const helper = createColumnHelper<typeof features, Row>();
  const columnsWith = (category = 'category') => [
    helper.accessor((row) => row.name, { id: 'name', enableHiding: false }),
    helper.accessor((row) => row.category, { id: category }),
    helper.accessor((row) => row.price, { id: 'price' }),
    helper.accessor((row) => row.brand, { id: 'brand' }),
    helper.accessor((row) => row.inStock, { id: 'inStock', enableHiding: false }),
    helper.display({ id: 'actions' }),
  ];
  // `name` and `inStock` are locked; `actions` is not data, so it is never described.
  const tableOf = (
    options: Partial<Parameters<typeof constructTable<typeof features, Row>>[0]> = {},
  ) =>
    constructTable({
      features,
      columns: columnsWith(),
      data: DATA,
      getRowId: (row) => row.id,
      defaultColumn: assistantColumn,
      initialState: {
        columnVisibility: { brand: false, actions: false, name: false, inStock: true },
      },
      ...options,
    });
  type TableOptions = Partial<Parameters<typeof constructTable<typeof features, Row>>[0]>;
  /** Column visibility held outside the table, like React state: a change shows a render later. */
  function heldOutside(
    initial: ColumnVisibilityState,
    {
      keep = (next: ColumnVisibilityState) => next,
      first = () => {},
      ...options
    }: TableOptions & {
      keep?: (next: ColumnVisibilityState) => ColumnVisibilityState;
      first?: () => void;
    } = {},
  ) {
    let columnVisibility = initial;
    const table: ReturnType<typeof tableOf> = tableOf({
      ...options,
      state: { columnVisibility },
      onColumnVisibilityChange: (updater) => {
        setTimeout(() => {
          first();
          columnVisibility = keep(functionalUpdate(updater, columnVisibility));
          table.setOptions((prev) => ({ ...prev, state: { ...prev.state, columnVisibility } }));
        }, 20);
      },
    });
    return table;
  }
  const visibilityOf = (table: { store: { get: () => { columnVisibility?: object } } }) =>
    table.store.get().columnVisibility;
  const visible = (table: ReturnType<typeof tableOf>) =>
    table.getVisibleLeafColumns().map((column) => column.id);
  const hiddenIn = (table: ReturnType<typeof tableOf>) =>
    Object.entries(table.store.get().columnVisibility ?? {})
      .filter(([, shows]) => shows === false)
      .map(([id]) => id)
      .sort();

  test('offers it, with the locked columns and the hidden ones in column order', async () => {
    const { ask } = setup(ON, tableOf());
    await ask('q');
    const { grid } = bodyOf();
    expect(grid?.accepts).toEqual(['hiddenColumns']);
    expect(grid?.columns).toEqual({ name: { hideable: false }, inStock: { hideable: false } });
    expect(grid?.state).toEqual({ hiddenColumns: ['name', 'brand'] });
  });

  test('does not offer it past 500 hidden columns, more than Gridsay reads', async () => {
    const ids = Array.from({ length: 501 }, (_, index) => `c${index}`);
    const table = makeTable(
      DATA,
      ids.map((id) => column(id)),
      {
        initialState: { columnVisibility: Object.fromEntries(ids.map((id) => [id, false])) },
      },
    );
    await setup(ON, table).ask('q');
    expect(bodyOf().grid).toEqual({
      table: 'tanstack-table',
      disabled: ['aggregation', 'pivoting', 'charts'],
      state: {},
    });
  });

  test('does not offer it when a locked column is named __proto__, a lock that cannot be sent', async () => {
    const table = constructTable({
      features,
      columns: [
        helper.accessor((row) => row.name, { id: '__proto__', enableHiding: false }),
        helper.accessor((row) => row.price, { id: 'price' }),
      ],
      data: DATA,
      getRowId: (row) => row.id,
      defaultColumn: assistantColumn,
      initialState: { columnVisibility: { price: false } },
    });
    await setup(ON, table).ask('q');
    expect(bodyOf().grid?.accepts).toBeUndefined();
    expect(bodyOf().grid?.state).toEqual({});
  });

  test('changes only the columns the answer hid or showed, then sends the new set', async () => {
    replyWith(answer({ hiddenColumns: ['name', 'price'] }));
    const table = tableOf();
    const { ask } = setup(ON, table);
    await ask('show brand, hide price');
    // `brand` shown is no entry, as TanStack has it; the locked, true and display entries stay.
    expect(visibilityOf(table)).toEqual({
      actions: false,
      name: false,
      inStock: true,
      price: false,
    });
    expect(visible(table)).toEqual(['category', 'brand', 'inStock']);
    await ask('and then');
    expect(bodyOf(1).grid?.state?.hiddenColumns).toEqual(['name', 'price']);
  });

  test('shows every column that can hide, and a locked hidden column stays hidden', async () => {
    replyWith(answer({ hiddenColumns: ['name'] }));
    const table = tableOf();
    await setup(ON, table).ask('show all columns');
    expect(visibilityOf(table)).toEqual({ actions: false, name: false, inStock: true });
    expect(visible(table)).toEqual(['category', 'price', 'brand', 'inStock']);
  });

  test('may hide every column that can hide', async () => {
    replyWith(answer({ hiddenColumns: ['name', 'category', 'price', 'brand'] }));
    const table = tableOf();
    await setup(ON, table).ask('hide them all');
    expect(visible(table)).toEqual(['inStock']);
  });

  test('writes through an external atom', async () => {
    const owner = tableOf();
    const table = tableOf({ atoms: { columnVisibility: owner.baseAtoms.columnVisibility } });
    replyWith(answer({ hiddenColumns: ['name', 'brand', 'category'] }));
    await setup(ON, table).ask('hide category');
    expect(owner.baseAtoms.columnVisibility.get()).toMatchObject({ category: false, brand: false });
    expect(visible(table)).toEqual(['price', 'inStock']);
  });

  test('waits for state held outside the table, and undo puts it back', async () => {
    const table = heldOutside({ name: false, brand: false });
    replyWith(
      answer({ hiddenColumns: ['name'], sorting: [{ column: 'price', direction: 'asc' }] }),
    );
    const { ask, undo } = setup(ON, table);
    await ask('show brand, cheapest first');
    expect(visibilityOf(table)).toEqual({ name: false });
    expect(shown(table)).toEqual(['p5', 'p3', 'p2', 'p4', 'p1']);
    expect(undo()).toBe(true);
    await wait(60);
    expect(visibilityOf(table)).toEqual({ name: false, brand: false });
    expect(table.store.get().sorting).toEqual([]);
  });

  test('an owner that keeps the map in its own order, with explicit true, takes the answer and the undo', async () => {
    const ids = ['name', 'category', 'price', 'brand', 'inStock', 'actions'].sort();
    const table = heldOutside(
      { name: false, brand: false },
      { keep: (next) => Object.fromEntries(ids.map((id) => [id, next[id] ?? true])) },
    );
    replyWith(answer({ hiddenColumns: ['name', 'price'] }));
    const { ask, undo } = setup(ON, table);
    await ask('show brand, hide price');
    expect(hiddenIn(table)).toEqual(['name', 'price']);
    expect(undo()).toBe(true);
    await wait(60);
    expect(hiddenIn(table)).toEqual(['brand', 'name']);
  });

  test('a column the user toggles while the question waits keeps the toggle', async () => {
    const late = held();
    reply = () => late.response;
    const table = tableOf();
    const asked = setup(ON, table).ask('hide category');
    await wait();
    table.getColumn('brand')?.toggleVisibility(true);
    table.getColumn('price')?.toggleVisibility(false);
    // The answer lists `brand` as hidden because it was when the question was sent.
    late.send(json({ ok: true, data: answer({ hiddenColumns: ['name', 'brand', 'category'] }) }));
    await asked;
    expect(visible(table)).toEqual(['brand', 'inStock']);
    expect(visibilityOf(table)).toMatchObject({ brand: true, price: false, category: false });
  });

  test('a column the user hides as the answer lands, in state held outside the table, stays hidden', async () => {
    const late = held();
    reply = () => late.response;
    const table = heldOutside({ name: false, brand: false });
    const asked = setup(ON, table).ask('hide price');
    await wait();
    // Reaches the table a render later, after the answer has read it.
    table.getColumn('category')?.toggleVisibility(false);
    late.send(json({ ok: true, data: answer({ hiddenColumns: ['name', 'brand', 'price'] }) }));
    await asked;
    await wait(60);
    expect(hiddenIn(table)).toEqual(['brand', 'category', 'name', 'price']);
  });

  test('refuses a column locked while the question waited, and changes nothing', async () => {
    const late = held();
    reply = () => late.response;
    const table = tableOf();
    const asked = rejection(setup(ON, table).ask('show all, cheapest first'));
    await wait();
    table.setOptions((prev) => ({ ...prev, enableHiding: false }));
    const data = answer({
      hiddenColumns: ['name'],
      sorting: [{ column: 'price', direction: 'asc' }],
    });
    late.send(json({ ok: true, data }));
    expect(await asked).toMatchObject({
      code: CANNOT_APPLY_CODE,
      detail: 'hiddenColumns: column "brand" cannot be shown',
    });
    expect(hiddenIn(table)).toEqual(['actions', 'brand', 'name']);
    expect(table.store.get().sorting).toEqual([]);
  });

  test('refuses a column renamed while the question waited, and writes nothing under the old id', async () => {
    const late = held();
    reply = () => late.response;
    const table = tableOf();
    const asked = rejection(setup(ON, table).ask('hide category'));
    await wait();
    table.setOptions((prev) => ({ ...prev, columns: columnsWith('kind') }));
    late.send(json({ ok: true, data: answer({ hiddenColumns: ['name', 'brand', 'category'] }) }));
    expect(await asked).toMatchObject({
      code: CANNOT_APPLY_CODE,
      detail: 'hiddenColumns: no column "category"',
    });
    expect(visibilityOf(table)).not.toHaveProperty('category');
  });

  test('undo puts back the columns and the sorting together', async () => {
    replyWith(
      answer({
        hiddenColumns: ['name', 'brand', 'price'],
        sorting: [{ column: 'price', direction: 'desc' }],
      }),
    );
    const table = tableOf();
    const before = table.store.get().columnVisibility;
    const { ask, undo } = setup(ON, table);
    await ask('hide price, dearest first');
    expect(visible(table)).toEqual(['category', 'inStock']);
    expect(undo()).toBe(true);
    await wait();
    expect(visibilityOf(table)).toEqual(before);
    expect(table.store.get().sorting).toEqual([]);
  });

  test('an answer that leaves the columns alone, and its undo, keep what the user toggled', async () => {
    replyWith(answer({ sorting: [{ column: 'price', direction: 'asc' }] }));
    const table = tableOf();
    const { ask, undo } = setup(ON, table);
    table.getColumn('brand')?.toggleVisibility(true);
    await ask('cheapest first');
    table.getColumn('category')?.toggleVisibility(false);
    expect(undo()).toBe(true);
    await wait();
    expect(table.store.get().sorting).toEqual([]);
    expect(visible(table)).toEqual(['price', 'brand', 'inStock']);
  });

  test('undo leaves the columns alone when the answer found them as it asked', async () => {
    const late = held();
    reply = () => late.response;
    const table = tableOf();
    const { ask, undo } = setup(ON, table);
    const asked = ask('hide price, dearest first');
    await wait();
    table.getColumn('price')?.toggleVisibility(false);
    const data = answer({
      hiddenColumns: ['name', 'brand', 'price'],
      sorting: [{ column: 'price', direction: 'desc' }],
    });
    late.send(json({ ok: true, data }));
    await asked;
    table.getColumn('category')?.toggleVisibility(false);
    expect(undo()).toBe(true);
    await wait();
    expect(table.store.get().sorting).toEqual([]);
    expect(hiddenIn(table)).toEqual(['actions', 'brand', 'category', 'name', 'price']);
  });

  test("an answer that groups by a column and shows it, under 'remove' grouping, is not applied", async () => {
    const table = tableOf({ groupedColumnMode: 'remove' });
    replyWith(answer({ grouping: [{ column: 'brand' }], hiddenColumns: ['name'] }));
    expect(await rejection(setup(ON, table).ask('group by brand, show it'))).toMatchObject({
      detail: 'state: the table did not show the answer within 1 second',
    });
    expect(table.store.get().grouping).toEqual([]);
    expect(hiddenIn(table)).toEqual(['actions', 'brand', 'name']);
  });

  test('a column that grouping takes out of the table is not described, nor changed', async () => {
    const table = tableOf({
      groupedColumnMode: 'remove',
      initialState: { grouping: ['brand'], columnVisibility: { brand: false, price: false } },
    });
    replyWith(answer({ grouping: [], hiddenColumns: [] }));
    await setup(ON, table).ask('ungroup, show all columns');
    expect(contextOf().map((c) => c.field)).not.toContain('brand');
    expect(bodyOf().grid?.state).toEqual({
      grouping: [{ column: 'brand' }],
      hiddenColumns: ['price'],
    });
    expect(visibilityOf(table)).toEqual({ brand: false });
    expect(visible(table)).toEqual(['name', 'category', 'price', 'inStock', 'actions']);
  });

  const refused: [string, string[], string][] = [
    ['an unknown column', ['name', 'brand', 'colour'], 'hiddenColumns: no column "colour"'],
    [
      'a column that is not data',
      ['name', 'brand', 'actions'],
      'hiddenColumns: no column "actions"',
    ],
    [
      'hiding a locked column',
      ['name', 'brand', 'inStock'],
      'hiddenColumns: column "inStock" cannot be hidden',
    ],
    ['showing a locked column', [], 'hiddenColumns: column "name" cannot be shown'],
  ];
  test.each(refused)('refuses %s and changes nothing, undo included', async (_, hidden, detail) => {
    replyWith(
      answer({ sorting: [{ column: 'price', direction: 'asc' }] }),
      answer({ hiddenColumns: hidden, sorting: [{ column: 'price', direction: 'desc' }] }),
    );
    const table = tableOf();
    const assistant = createTableAssistant(table, { url: '/x', ...ON });
    await assistant.ask('cheapest first');
    const before = table.store.get();
    expect(await rejection(assistant.ask('then this'))).toMatchObject({
      message: CANNOT_APPLY,
      code: CANNOT_APPLY_CODE,
      detail,
    });
    expect(table.store.get().columnVisibility).toBe(before.columnVisibility);
    expect(table.store.get().sorting).toEqual(before.sorting);
    expect(assistant.canUndo).toBe(true);
    expect(assistant.undo()).toBe(true);
    await wait();
    expect(table.store.get().sorting).toEqual([]);
  });

  test('puts the columns back when the table does not take another part of the answer', async () => {
    const table = tableOf({ state: { sorting: [] }, onSortingChange: () => {} });
    const before = table.store.get().columnVisibility;
    replyWith(
      answer({
        hiddenColumns: ['name', 'brand', 'price'],
        sorting: [{ column: 'price', direction: 'asc' }],
      }),
    );
    expect(await rejection(setup(ON, table).ask('hide price, cheapest first'))).toMatchObject({
      detail: 'state: the table did not show the answer within 1 second',
    });
    expect(visibilityOf(table)).toEqual(before);
  });

  test('a setter that throws while the answer is put back stops none of the others', async () => {
    const table = tableOf({
      onRowSelectionChange: () => {
        throw new Error('mine');
      },
    });
    const before = table.store.get().columnVisibility;
    replyWith(
      answer({
        hiddenColumns: ['name', 'brand', 'price'],
        sorting: [{ column: 'price', direction: 'asc' }],
        select: 1,
      }),
    );
    expect(await rejection(setup(ON, table).ask('hide price, the cheapest'))).toMatchObject({
      code: CANNOT_APPLY_CODE,
      detail: 'state: the table threw on the answer',
    });
    expect(visibilityOf(table)).toEqual(before);
    expect(table.store.get().sorting).toEqual([]);
  });

  test('a reset from inside a setter stops the answer before the columns change', async () => {
    let assistant: TableAssistant | undefined;
    const table = tableOf({ onSortingChange: () => assistant?.reset() });
    const before = table.store.get().columnVisibility;
    assistant = createTableAssistant(table, { url: '/x', ...ON });
    replyWith(
      answer({
        hiddenColumns: ['name', 'brand', 'price'],
        sorting: [{ column: 'price', direction: 'asc' }],
      }),
    );
    expect(await rejection(assistant.ask('hide price, cheapest first'))).toMatchObject({
      code: RESET_CODE,
    });
    await wait();
    expect(visibilityOf(table)).toEqual(before);
  });
  test('a column a sort callback locks after the check is left as it is, and the answer is refused', async () => {
    let sorting: SortingState = [];
    const table: ReturnType<typeof tableOf> = tableOf({
      state: { sorting },
      onSortingChange: (updater) => {
        sorting = functionalUpdate(updater, sorting);
        // The app locks every column once the table is sorted.
        table.setOptions((prev) => ({
          ...prev,
          enableHiding: false,
          state: { ...prev.state, sorting },
        }));
      },
    });
    replyWith(
      answer({ hiddenColumns: ['name'], sorting: [{ column: 'price', direction: 'asc' }] }),
    );
    expect(await rejection(setup(ON, table).ask('show all, cheapest first'))).toMatchObject({
      code: CANNOT_APPLY_CODE,
      detail: 'state: the table did not show the answer within 1 second',
    });
    expect(hiddenIn(table)).toEqual(['actions', 'brand', 'name']);
    expect(table.store.get().sorting).toEqual([]);
  });

  test('a column locked before a late owner takes the change is left as it is, and the answer is refused', async () => {
    const table: ReturnType<typeof tableOf> = heldOutside(
      { name: false, brand: false },
      { first: () => table.setOptions((prev) => ({ ...prev, enableHiding: false })) },
    );
    replyWith(
      answer({ hiddenColumns: ['name'], sorting: [{ column: 'price', direction: 'asc' }] }),
    );
    expect(await rejection(setup(ON, table).ask('show all, cheapest first'))).toMatchObject({
      detail: 'state: the table did not show the answer within 1 second',
    });
    expect(hiddenIn(table)).toEqual(['brand', 'name']);
    expect(table.store.get().sorting).toEqual([]);
  });

  test('hides every column the answer hides, one the user showed again meanwhile too', async () => {
    const late = held();
    reply = () => late.response;
    const table = heldOutside({ name: false, brand: false });
    const asked = setup(ON, table).ask('hide price and category');
    await wait();
    table.getColumn('price')?.toggleVisibility(false);
    await wait(40);
    // Still on its way to the table when the answer comes.
    table.getColumn('price')?.toggleVisibility(true);
    late.send(
      json({ ok: true, data: answer({ hiddenColumns: ['name', 'brand', 'price', 'category'] }) }),
    );
    await asked;
    await wait(60);
    expect(hiddenIn(table)).toEqual(['brand', 'category', 'name', 'price']);
  });

  test('undo keeps a column the user hid just before the answer reached the table', async () => {
    const late = held();
    reply = () => late.response;
    const table = heldOutside({ name: false, brand: false });
    const { ask, undo } = setup(ON, table);
    const asked = ask('hide price, dearest first');
    await wait();
    table.getColumn('category')?.toggleVisibility(false);
    table.getColumn('price')?.toggleVisibility(false);
    const data = answer({
      hiddenColumns: ['name', 'brand', 'price'],
      sorting: [{ column: 'price', direction: 'desc' }],
    });
    late.send(json({ ok: true, data }));
    await asked;
    expect(undo()).toBe(true);
    await wait(60);
    expect(table.store.get().sorting).toEqual([]);
    expect(hiddenIn(table)).toEqual(['brand', 'category', 'name', 'price']);
  });

  test('a rollback keeps a column the user hid just before the answer reached the table', async () => {
    const late = held();
    reply = () => late.response;
    const table = heldOutside(
      { name: false, brand: false },
      {
        onRowSelectionChange: () => {
          throw new Error('mine');
        },
      },
    );
    const asked = rejection(setup(ON, table).ask('hide price, the cheapest'));
    await wait();
    table.getColumn('category')?.toggleVisibility(false);
    const data = answer({
      hiddenColumns: ['name', 'brand', 'price'],
      sorting: [{ column: 'price', direction: 'asc' }],
      select: 1,
    });
    late.send(json({ ok: true, data }));
    expect(await asked).toMatchObject({ detail: 'state: the table threw on the answer' });
    await wait(60);
    expect(hiddenIn(table)).toEqual(['brand', 'category', 'name']);
    expect(table.store.get().sorting).toEqual([]);
  });

  test('undo tries every setter, throws the first error and can be tried again', async () => {
    let failing = false;
    const table: ReturnType<typeof tableOf> = tableOf({
      onSortingChange: (updater) => {
        if (failing) throw new Error('mine');
        table.baseAtoms.sorting.set((old) => functionalUpdate(updater, old));
      },
    });
    replyWith(
      answer({
        hiddenColumns: ['name', 'brand', 'price'],
        sorting: [{ column: 'price', direction: 'asc' }],
      }),
    );
    const assistant = createTableAssistant(table, { url: '/x', ...ON });
    await assistant.ask('hide price, cheapest first');
    failing = true;
    expect(() => assistant.undo()).toThrow('mine');
    expect(hiddenIn(table)).toEqual(['actions', 'brand', 'name']);
    expect(assistant.canUndo).toBe(true);
    failing = false;
    expect(assistant.undo()).toBe(true);
    await wait();
    expect(table.store.get().sorting).toEqual([]);
  });

  test('a reset from one of undo’s setters stops the others', async () => {
    let assistant: TableAssistant | undefined;
    let resetting = false;
    const table: ReturnType<typeof tableOf> = tableOf({
      onSortingChange: (updater) => {
        if (resetting) assistant?.reset();
        table.baseAtoms.sorting.set((old) => functionalUpdate(updater, old));
      },
    });
    replyWith(
      answer({
        hiddenColumns: ['name', 'brand', 'price'],
        sorting: [{ column: 'price', direction: 'asc' }],
      }),
    );
    assistant = createTableAssistant(table, { url: '/x', ...ON });
    await assistant.ask('hide price, cheapest first');
    resetting = true;
    assistant.undo();
    await wait();
    expect(hiddenIn(table)).toEqual(['actions', 'brand', 'name', 'price']);
  });
});

describe('putting the page and the open groups back', () => {
  /** The table of the undo test above, its paging owned outside so that a test can make it throw. */
  function pagedTable(onPage: () => void) {
    const table: ReturnType<typeof makeTable> = makeTable(DATA, COLUMNS, {
      initialState: {
        pagination: { pageIndex: 1, pageSize: 1 },
        grouping: ['brand'],
        sorting: [{ id: 'name', desc: false }],
      },
      onPaginationChange: (updater) => {
        onPage();
        table.baseAtoms.pagination.set((old) => functionalUpdate(updater, old));
      },
    });
    table.getRowModel();
    table.setExpanded({ 'brand:Acme': true });
    return table;
  }

  test('a page setter that throws does not keep the open groups from coming back', async () => {
    let failing = false;
    const table = pagedTable(() => {
      if (failing) throw new Error('mine');
    });
    replyWith(answer({ sorting: [{ column: 'price', direction: 'desc' }] }));
    const { ask, undo } = setup({}, table);
    await ask('dearest');
    table.getRowModel();
    await wait();
    expect(table.atoms.expanded.get()).toEqual({});
    failing = true;
    expect(undo()).toBe(true);
    await wait();
    expect(table.atoms.expanded.get()).toEqual({ 'brand:Acme': true });
  });

  test('a reset from the page setter keeps the open groups from being written', async () => {
    let assistant: TableAssistant | undefined;
    let resetting = false;
    const table = pagedTable(() => {
      if (resetting) assistant?.reset();
    });
    replyWith(answer({ sorting: [{ column: 'price', direction: 'desc' }] }));
    assistant = createTableAssistant(table, { url: '/api/prompt' });
    await assistant.ask('dearest');
    table.getRowModel();
    await wait();
    resetting = true;
    expect(assistant.undo()).toBe(true);
    await wait();
    expect(table.atoms.expanded.get()).toEqual({});
  });
});

describe('choosing what questions may change', () => {
  test('ask works as an array callback and ignores the index', async () => {
    const { ask } = setup();
    await Promise.all(['first', 'second'].map(ask));
    expect([bodyOf(0), bodyOf(1)].map(({ query, options }) => [query, options])).toEqual([
      ['first', {}],
      ['second', {}],
    ]);
  });

  test('each queued question keeps the entries it had when asked', async () => {
    const { ask } = setup();
    const features = { grouping: false };
    const first = ask('one', { features });
    features.grouping = true;
    await Promise.all([first, ask('two', { features })]);
    expect([bodyOf(0).options?.features, bodyOf(1).options?.features]).toEqual([
      { grouping: false },
      { grouping: true },
    ]);
  });

  test.each(['grouping', 'columnVisibility'])(
    'an unreadable %s rejects before fetch',
    async (name) => {
      const cause = new Error('not ready');
      const features = Object.defineProperty({ charts: false }, name, {
        get() {
          throw cause;
        },
      });
      const { ask } = setup();
      const error = await rejection(ask('q', { features }));
      expect(error).toBeInstanceOf(GridsayError);
      expect(error).toMatchObject({ code: UNEXPECTED_ERROR_CODE, cause });
      expect(sent).toHaveLength(0);
    },
  );

  test('sends the entries set, the question’s over the page’s, and reports the table as it is', async () => {
    const { ask } = setup({ features: { charts: false, grouping: false, sorting: undefined } });
    await ask('one');
    await ask('two', { features: { grouping: true, filtering: false } });
    await ask('three');
    await setup().ask('four');
    expect(bodyOf(0).options).toEqual({ features: { charts: false, grouping: false } });
    expect(bodyOf(1).options).toEqual({
      features: { charts: false, grouping: true, filtering: false },
    });
    expect(bodyOf(2).options).toEqual({ features: { charts: false, grouping: false } });
    expect(bodyOf(3).options).toEqual({});
    for (const index of [0, 1, 2]) expect(bodyOf(index).grid).toEqual(bodyOf(3).grid);
  });

  test('sends each of the eight names as it is', async () => {
    const all = {
      filtering: true,
      sorting: false,
      grouping: true,
      aggregation: false,
      pivoting: true,
      selection: false,
      charts: true,
      columnVisibility: false,
    };
    await setup().ask('q', { features: all });
    expect(bodyOf().options).toEqual({ features: all });
  });

  test('a map Gridsay would refuse fails the question, page or question, and sends nothing', async () => {
    const page = setup({ features: JSON.parse('{"chart":false}') });
    expect(await rejection(page.ask('q'))).toMatchObject({
      message: INVALID_ANSWER,
      code: UNEXPECTED_ERROR_CODE,
      detail: 'features: unknown name "chart"',
    });
    const { ask } = setup();
    const wrong = rejection(ask('q', { features: JSON.parse('{"charts":"no"}') }));
    expect(await wrong).toBeInstanceOf(GridsayError);
    expect(await wrong).toMatchObject({
      code: UNEXPECTED_ERROR_CODE,
      detail: 'features.charts: not true or false',
    });
    expect(sent).toHaveLength(0);
    await ask('q');
    expect(sent).toHaveLength(1);
  });
});

describe('request', () => {
  test('sends the key, the token, the options and the conversation', async () => {
    replyWith(answer({ conversationId: 'c9' }));
    const { ask } = setup({
      publishableKey: 'pk_test',
      getToken: () => 'tok',
      headers: () => ({ 'x-extra': '1' }),
      additionalContext: 'Prices are in EUR',
      referenceId: 'u1',
    });
    await ask('one');
    await ask('two');
    expect(headersOf().get('x-api-key')).toBe('pk_test');
    expect(headersOf().get('authorization')).toBe('Bearer tok');
    expect(headersOf().get('x-extra')).toBe('1');
    expect(bodyOf().options).toEqual({
      additionalContext: 'Prices are in EUR',
      metadata: { referenceId: 'u1' },
    });
    expect(bodyOf(0).conversationId).toBeUndefined();
    expect(bodyOf(1).conversationId).toBe('c9');
  });

  test('asks one question at a time, each from the view the last answer left', async () => {
    replyWith(
      answer({ conversationId: 'c2', sorting: [{ column: 'price', direction: 'asc' }] }),
      answer({ conversationId: 'c2' }),
    );
    const { ask } = setup();
    const first = ask('cheapest first');
    const second = ask('and then');
    await Promise.all([first, second]);
    expect(bodyOf(1).conversationId).toBe('c2');
    expect(bodyOf(1).grid?.state?.sorting).toEqual([{ column: 'price', direction: 'asc' }]);
  });

  test('rejects with a sentence for the user', async () => {
    const { ask } = setup({ getToken: () => '' });
    await expect(ask('q')).rejects.toThrow(UNAUTHENTICATED_USER);
    await wait();
    // A signed-out user's `null`, as auth libraries return it, compiles and is refused the same way.
    const signedOut = setup({ getToken: async (): Promise<string | null> => null });
    await expect(signedOut.ask('q')).rejects.toMatchObject({ code: UNAUTHENTICATED_USER_CODE });
    await wait();

    const plain = setup();
    reply = () => Promise.reject(new TypeError('offline'));
    await expect(plain.ask('q')).rejects.toThrow(CONNECTION_FAILED);
    await wait();
    reply = () => new Response('<html>', { status: 502 });
    await expect(plain.ask('q')).rejects.toThrow(NOT_JSON);
    await wait();
    reply = () => json({ ok: true, data: { conversationId: 'c1' } });
    await expect(plain.ask('q')).rejects.toThrow(INVALID_ANSWER);
  });

  test("rejects with a GridsayError that keeps the gateway's code and status", async () => {
    reply = () =>
      json(
        { ok: false, message: 'No questions left.', code: 'quota_exceeded', statusCode: 402 },
        402,
      );
    const { ask } = setup();
    const error = await ask('q').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({
      message: 'No questions left.',
      code: 'quota_exceeded',
      status: 402,
    });
  });
});

describe('answer size', () => {
  const over = { column: 'price', operator: '>', value: 0 };

  test('refuses more filters than the gateway would ever send, and leaves the table alone', async () => {
    replyWith(answer({ filters: Array.from({ length: 30_000 }, () => over) }));
    const { ask, table } = setup();
    await expect(ask('everything')).rejects.toThrow(INVALID_ANSWER);
    expect(table.atoms.columnFilters.get()).toEqual([]);
    expect(shown(table)).toEqual(DATA.map((row) => row.id));
  });

  test('keeps many filters on one column in one entry, in order', async () => {
    replyWith(answer({ filters: Array.from({ length: 500 }, (_, value) => ({ ...over, value })) }));
    const { ask, table } = setup();
    await ask('over 499');
    const entries = table.atoms.columnFilters.get();
    expect(entries.map((entry) => entry.id)).toEqual(['price']);
    const value = entries[0]?.value;
    expect(isAssistantFilterValue(value) && value.logic).toBe('and');
    expect(
      isAssistantFilterValue(value) ? value.filters.map((filter) => filter.value) : [],
    ).toEqual(Array.from({ length: 500 }, (_, index) => index));
  });
});

describe('columns', () => {
  const helper = createColumnHelper<typeof features, Row>();
  const tableOf = (
    columns: Parameters<typeof constructTable<typeof features, Row>>[0]['columns'],
  ) =>
    constructTable({
      features,
      columns,
      data: DATA,
      getRowId: (row) => row.id,
      defaultColumn: assistantColumn,
    });

  test('an accessor function without an id takes its string header as the id', async () => {
    const table = tableOf([helper.accessor((row) => row.price, { header: 'Unit price' })]);
    replyWith(answer({ sorting: [{ column: 'Unit price', direction: 'desc' }] }));
    const { ask } = setup({}, table);
    await ask('dearest first');
    expect(contextOf().map((c) => c.field)).toEqual(['Unit price']);
    expect(shown(table)).toEqual(['p1', 'p4', 'p2', 'p3', 'p5']);
  });

  test('an accessor function without an id or a string header is refused by TanStack itself', () => {
    // TanStack's types refuse it too; this is what a JavaScript caller gets.
    // @ts-expect-error an accessor function needs an id or a string header
    const table = tableOf([helper.accessor((row) => row.price, { header: () => 'Unit price' })]);
    expect(() => table.getAllLeafColumns()).toThrow();
  });

  test('a display column is not sent, and an answer naming it is not applied', async () => {
    const table = tableOf([
      helper.accessor((row) => row.name, { id: 'name' }),
      helper.display({ id: 'actions', header: 'Actions' }),
    ]);
    replyWith(answer({ sorting: [{ column: 'actions', direction: 'asc' }] }));
    const { ask } = setup({}, table);
    const error = await rejection(ask('by actions'));
    expect(contextOf().map((c) => c.field)).toEqual(['name']);
    expect(bodyOf().grid?.columns).toBeUndefined();
    expect(error).toMatchObject({ message: CANNOT_APPLY, detail: 'sorting: no column "actions"' });
    expect(table.store.get().sorting).toEqual([]);
  });
});

describe('reset', () => {
  test('forgets the conversation and the undo, and leaves the table as it is', async () => {
    replyWith(answer({ conversationId: 'c7', sorting: [{ column: 'price', direction: 'asc' }] }));
    const table = makeTable(DATA, COLUMNS);
    const assistant = createTableAssistant(table, { url: '/api/prompt' });
    await assistant.ask('cheapest first');
    const view = shown(table);
    expect(assistant.canUndo).toBe(true);

    assistant.reset();
    expect(assistant.canUndo).toBe(false);
    expect(assistant.undo()).toBe(false);
    await wait();
    expect(shown(table)).toEqual(view);
    expect(table.store.get().sorting).toEqual([{ id: 'price', desc: false }]);

    await assistant.ask('and then');
    expect(bodyOf(1).conversationId).toBeUndefined();
    expect(bodyOf(1).grid?.state?.sorting).toEqual([{ column: 'price', direction: 'asc' }]);
  });

  test('an answer that arrives after a reset changes nothing', async () => {
    const late = held();
    reply = (index) =>
      index === 0 ? late.response : json({ ok: true, data: answer({ conversationId: 'c2' }) });
    const { ask, reset, table, undo } = setup();
    const asked = rejection(ask('cheapest first'));
    await wait();
    reset();
    // Rejected at once, before the answer comes.
    const error = await asked;
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({ message: RESET, code: RESET_CODE });

    late.send(
      json({
        ok: true,
        data: answer({ conversationId: 'c1', sorting: [{ column: 'price', direction: 'asc' }] }),
      }),
    );
    await wait();
    expect(table.store.get().sorting).toEqual([]);
    expect(undo()).toBe(false);
    await ask('next');
    expect(bodyOf(1).conversationId).toBeUndefined();
  });

  test('a question waiting its turn is never sent, and a new one does not wait for the old', async () => {
    const late = held();
    reply = (index) => (index === 0 ? late.response : json({ ok: true, data: answer() }));
    const { ask, reset } = setup();
    const first = rejection(ask('one'));
    const second = rejection(ask('two'));
    await wait();
    reset();
    expect(await first).toMatchObject({ message: RESET });
    expect(await second).toMatchObject({ message: RESET });
    await ask('three');
    expect(sent.map((_, index) => bodyOf(index).query)).toEqual(['one', 'three']);
    late.send(json({ ok: true, data: answer() }));
    await wait();
    expect(sent).toHaveLength(2);
  });

  test('an answer being applied when the reset comes is not saved for undo or put back', async () => {
    let sorting: SortingState = [];
    let written = () => {};
    const writing = new Promise<void>((resolve) => {
      written = resolve;
    });
    const table = makeTable(DATA, COLUMNS, {
      state: { sorting },
      onSortingChange: (updater) => {
        written();
        // The owner shows the answer on a later render, after the reset.
        setTimeout(() => {
          sorting = functionalUpdate(updater, sorting);
          table.setOptions((prev) => ({ ...prev, state: { ...prev.state, sorting } }));
        }, 50);
      },
    });
    replyWith(answer({ sorting: [{ column: 'price', direction: 'asc' }] }));
    const { ask, reset, undo } = setup({}, table);
    const asked = rejection(ask('cheapest'));
    await writing;
    reset();
    expect(await asked).toMatchObject({ message: RESET });
    await wait(100);
    expect(table.store.get().sorting).toEqual([{ id: 'price', desc: false }]);
    expect(undo()).toBe(false);
  });
});

describe('nothing is written after a reset', () => {
  /** Records every page write, and whether it came after `reset()`. */
  function watchPages(table: ReturnType<typeof makeTable>) {
    const log: string[] = [];
    let after = false;
    const setPagination = table.setPagination.bind(table);
    table.setPagination = ((updater: Parameters<typeof setPagination>[0]) => {
      log.push(after ? 'after reset' : 'before reset');
      setPagination(updater);
    }) as typeof table.setPagination;
    return { log, resetNow: () => (after = true) };
  }

  test('an undo waiting for the table does not write the page onto the next answer', async () => {
    let sorting: SortingState = [];
    let calls = 0;
    const table = makeTable(DATA, COLUMNS, {
      initialState: { pagination: { pageIndex: 2, pageSize: 1 } },
      state: { sorting },
      onSortingChange: (updater) => {
        // The owner takes the first change only, so the undo waits for it in vain.
        if (calls++ > 0) return;
        setTimeout(() => {
          sorting = functionalUpdate(updater, sorting);
          table.setOptions((prev) => ({ ...prev, state: { ...prev.state, sorting } }));
        }, 20);
      },
    });
    const pages = watchPages(table);
    replyWith(answer({ sorting: [{ column: 'price', direction: 'asc' }] }));
    const { ask, undo, reset } = setup({}, table);
    await ask('cheapest');
    expect(undo()).toBe(true);
    await wait(50);
    pages.resetNow();
    reset();
    await ask('again');
    await wait(1_200);
    expect(pages.log).not.toContain('after reset');
  });

  test('a rollback waiting for the table writes nothing once reset', async () => {
    let sorting: SortingState = [];
    const table = makeTable(DATA, COLUMNS, {
      initialState: { pagination: { pageIndex: 2, pageSize: 1 } },
      state: { sorting, grouping: [] },
      // Never shows grouping, so the answer times out and is rolled back.
      onGroupingChange: () => {},
      onSortingChange: (updater) => {
        setTimeout(() => {
          sorting = functionalUpdate(updater, sorting);
          table.setOptions((prev) => ({ ...prev, state: { ...prev.state, sorting } }));
        }, 300);
      },
    });
    const pages = watchPages(table);
    replyWith(
      answer({ sorting: [{ column: 'price', direction: 'asc' }], grouping: [{ column: 'brand' }] }),
    );
    const { ask, reset } = setup({}, table);
    const asked = rejection(ask('by brand, cheapest'));
    // The answer timed out at 1 s; the rollback waits for the sorting to come back.
    await wait(1_100);
    pages.resetNow();
    reset();
    expect(await asked).toMatchObject({ code: RESET_CODE });
    await wait(500);
    expect(pages.log).not.toContain('after reset');
  });

  test('a table that times out after a reset is not rolled back', async () => {
    let changes = 0;
    let written = () => {};
    const writing = new Promise<void>((resolve) => {
      written = resolve;
    });
    const table = makeTable(DATA, COLUMNS, {
      state: { sorting: [] },
      onSortingChange: () => {
        changes += 1;
        written();
      },
    });
    replyWith(answer({ sorting: [{ column: 'price', direction: 'asc' }] }));
    const { ask, reset } = setup({}, table);
    const asked = rejection(ask('cheapest'));
    await writing;
    reset();
    expect(await asked).toMatchObject({ code: RESET_CODE });
    await wait(1_200);
    expect(changes).toBe(1);
  });

  test('a reset while the undo waits for the table stops it before TanStack resets the page', async () => {
    let sorting: SortingState = [];
    let pagination = { pageIndex: 0, pageSize: 1 };
    const log: string[] = [];
    let after = false;
    const table = makeTable(DATA, COLUMNS, {
      state: { sorting, pagination },
      onSortingChange: (updater) => {
        setTimeout(() => {
          sorting = functionalUpdate(updater, sorting);
          table.setOptions((prev) => ({ ...prev, state: { ...prev.state, sorting } }));
        }, 50);
      },
      onPaginationChange: (updater) => {
        log.push(after ? 'after reset' : 'before reset');
        pagination = functionalUpdate(updater, pagination);
        table.setOptions((prev) => ({ ...prev, state: { ...prev.state, pagination } }));
      },
    });
    table.getRowModel();
    replyWith(answer({ sorting: [{ column: 'price', direction: 'asc' }] }));
    const assistant = createTableAssistant(table, { url: '/api/prompt' });
    await assistant.ask('cheapest');
    table.getRowModel();
    expect(assistant.undo()).toBe(true);
    await wait(20);
    // While the undo waits for the sorting, the user turns to page three, then starts afresh.
    table.setPagination({ pageIndex: 2, pageSize: 1 });
    after = true;
    assistant.reset();
    await wait(150);
    // Reading the rows after the sorting changed back would send the table to its first page.
    expect(log).not.toContain('after reset');
    expect(pagination.pageIndex).toBe(2);
  });

  test('a reset just after an undo began stops it before it puts the page back', async () => {
    const table = makeTable(DATA, COLUMNS, {
      initialState: { pagination: { pageIndex: 1, pageSize: 2 } },
    });
    table.getRowModel();
    const pages = watchPages(table);
    replyWith(answer({ sorting: [{ column: 'price', direction: 'asc' }] }));
    const assistant = createTableAssistant(table, { url: '/api/prompt' });
    await assistant.ask('cheapest');
    table.getRowModel();
    expect(assistant.undo()).toBe(true);
    // Runs before the undo's last wait ends.
    setTimeout(() => {
      pages.resetNow();
      assistant.reset();
    }, 0);
    await wait();
    expect(pages.log).not.toContain('after reset');
  });

  test('an undo followed at once by a reset writes nothing after it', async () => {
    const table = makeTable(DATA, COLUMNS, {
      initialState: { pagination: { pageIndex: 1, pageSize: 2 } },
    });
    const pages = watchPages(table);
    replyWith(answer({ sorting: [{ column: 'price', direction: 'asc' }] }));
    const assistant = createTableAssistant(table, { url: '/api/prompt' });
    table.getRowModel();
    await assistant.ask('cheapest');
    expect(assistant.undo()).toBe(true);
    pages.resetNow();
    assistant.reset();
    await wait();
    // The undo's own change happened before the reset; its page step, which would follow, does not.
    expect(table.store.get().sorting).toEqual([]);
    expect(pages.log).not.toContain('after reset');
    expect(assistant.canUndo).toBe(false);
  });

  test.each([
    ['getToken', (gate: Promise<void>) => ({ getToken: () => gate.then(() => 'tok') })],
    ['headers', (gate: Promise<void>) => ({ headers: () => gate.then(() => ({ 'x-a': '1' })) })],
  ] as const)('a reset during a slow %s sends nothing', async (_, options) => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { ask, reset } = setup(options(gate));
    const asked = rejection(ask('q'));
    reset();
    expect(await asked).toMatchObject({ code: RESET_CODE });
    open();
    await wait();
    expect(sent).toHaveLength(0);
  });
});

describe('every rejection is a GridsayError', () => {
  test('a headers function that throws', async () => {
    const thrown = new Error('session store unavailable');
    const { ask } = setup({
      headers: () => {
        throw thrown;
      },
    });
    const error = await rejection(ask('q'));
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({ message: INVALID_ANSWER, code: UNEXPECTED_ERROR_CODE });
    expect((error as GridsayError).cause).toBe(thrown);
  });

  test('a table TanStack cannot build', async () => {
    const helper = createColumnHelper<typeof features, Row>();
    const table = constructTable({
      features,
      // @ts-expect-error an accessor function needs an id or a string header
      columns: [helper.accessor((row) => row.price, { header: () => 'Unit price' })],
      data: DATA,
      getRowId: (row) => row.id,
      defaultColumn: assistantColumn,
    });
    const error = await rejection(createTableAssistant(table, { url: '/api/prompt' }).ask('q'));
    expect(error).toMatchObject({ message: INVALID_ANSWER, code: UNEXPECTED_ERROR_CODE });
    expect((error as GridsayError).cause).toBeInstanceOf(Error);
    expect(sent).toHaveLength(0);
  });
});

// The gateway's codes (`errorCodeSchema` on the server).
const GATEWAY = [
  'invalid_request',
  'invalid_api_key',
  'origin_not_allowed',
  'unauthorized',
  'unauthenticated_user',
  'forbidden',
  'not_found',
  'rate_limited',
  'quota_exceeded',
  'billing_limit_exceeded',
  'query_not_understood',
  'context_too_large',
  'upstream_unavailable',
  'internal_error',
  'version_conflict',
  'action_refused',
];

test("every exported code is lower snake case, and only the sign-in one is the gateway's", () => {
  const codes = Object.fromEntries(Object.entries(api).filter(([name]) => name.endsWith('_CODE')));
  expect(codes).toEqual({
    UNAUTHENTICATED_USER_CODE: 'unauthenticated_user',
    CONNECTION_FAILED_CODE: 'connection_failed',
    NOT_JSON_CODE: 'not_json',
    INVALID_ANSWER_CODE: 'invalid_answer',
    UNEXPECTED_ERROR_CODE: 'unexpected_error',
    CANNOT_APPLY_CODE: 'cannot_apply',
    RESET_CODE: 'reset',
  });
  for (const [name, code] of Object.entries(codes)) {
    expect(code).toMatch(/^[a-z]+(_[a-z]+)*$/);
    // Shared on purpose: "not signed in" is one code, whether the helper or the gateway finds it.
    if (name === 'UNAUTHENTICATED_USER_CODE') expect(GATEWAY).toContain(code);
    else expect(GATEWAY).not.toContain(code);
  }
});
