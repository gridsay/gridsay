import type { ColumnContext, PromptData, PromptRequest } from '@gridsay/core';
import {
  columnFilteringFeature,
  columnGroupingFeature,
  constructTable,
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
import {
  assistantColumn,
  CONNECTION_FAILED,
  createTableAssistant,
  GridsayError,
  INVALID_ANSWER,
  NOT_JSON,
  SIGN_IN,
  type TableAssistantOptions,
} from './index';
import { inferType } from './infer';
import { column, makeTable, type Row, shown } from './test-table';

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
    await expect(assistant.ask('by name')).rejects.toThrow(INVALID_ANSWER);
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
    await expect(assistant.ask('by brand')).rejects.toThrow(INVALID_ANSWER);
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
  const rejected: [string, Partial<PromptData>][] = [
    [
      'a filter on a column without the filter function',
      {
        filters: [{ column: 'name', operator: 'contains', value: 'x' }],
      },
    ],
    [
      'a filter on an unknown column',
      {
        filters: [{ column: 'colour', operator: 'contains', value: 'x' }],
      },
    ],
    [
      'an operator the type does not have',
      {
        filters: [{ column: 'price', operator: 'contains', value: '1' }],
      },
    ],
    [
      'a value the grid could not apply',
      {
        filters: [{ column: 'brand', operator: 'contains', value: 5 }],
      },
    ],
    ['a sort on a column that cannot sort', { sorting: [{ column: 'price', direction: 'asc' }] }],
    ['aggregation', { aggregation: { price: 'sum' } }],
    ['pivoting', { pivoting: { rows: ['brand'], columns: [], values: [] } }],
    ['a chart', { chart: { dimensions: ['brand'], values: ['price'] } }],
  ];
  test.each(rejected)('rejects %s and keeps the previous view', async (_, patch) => {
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
    await expect(ask('then this')).rejects.toThrow(INVALID_ANSWER);
    await wait();
    expect(table.store.get().columnFilters).toEqual(before.columnFilters);
    expect(table.store.get().sorting).toEqual(before.sorting);
    expect(shown(table)).toEqual(['p1', 'p2', 'p5']);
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
    await expect(ask('bolt, cheapest first')).rejects.toThrow(INVALID_ANSWER);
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

  test('has nothing to undo before an answer, or after a refused one', async () => {
    reply = () => json({ ok: false, message: 'That column does not exist.' }, 422);
    const { ask, undo } = setup();
    expect(undo()).toBe(false);
    await expect(ask('by colour')).rejects.toThrow('That column does not exist.');
    await wait();
    expect(undo()).toBe(false);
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
    await expect(ask('q')).rejects.toThrow(SIGN_IN);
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
