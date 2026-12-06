/// <reference types="node" />

import { getHeapSnapshot } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { PromptData, PromptRequest } from '@gridsay/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { gate } from './boundary';
import { column, fakeGrid, keepAside } from './fake-grid';
import type { Column, GridApi } from './grid';
import * as api from './index';
import {
  CONNECTION_FAILED,
  CONNECTION_FAILED_CODE,
  createPromptResolver,
  GridsayError,
  INVALID_ANSWER,
  INVALID_ANSWER_CODE,
  NOT_JSON,
  NOT_JSON_CODE,
  type PromptResolverOptions,
  UNAUTHENTICATED_USER,
  UNAUTHENTICATED_USER_CODE,
} from './index';
import { QUEUE_WAIT_MS } from './queue';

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

const json = (body: unknown, status = 201) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const sent: { url: string; init: RequestInit }[] = [];
let reply: (index: number) => Response | Promise<Response> = () =>
  json({ ok: true, data: answer() });

type Fetch = typeof fetch;
const stubFetch = (
  impl: (url: Parameters<Fetch>[0], init?: Parameters<Fetch>[1]) => Promise<Response>,
) => vi.spyOn(globalThis, 'fetch').mockImplementation(impl);

function mockFetch() {
  sent.length = 0;
  return stubFetch(async (url, init) => {
    sent.push({ url: String(url), init: init ?? {} });
    return reply(sent.length - 1);
  });
}

const bodyOf = (index = 0): PromptRequest => JSON.parse(String(sent[index]?.init.body));
const headersOf = (index = 0) => new Headers(sent[index]?.init.headers);
const ticks = () => new Promise((resolve) => setTimeout(resolve, 10));
const resolver = (options: Partial<PromptResolverOptions> = {}) =>
  createPromptResolver({ url: '/api/ai-assistant', ...options });

afterEach(() => {
  reply = () => json({ ok: true, data: answer() });
  // Each test starts from the same place, whatever the one before it did or failed at.
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** V8's full, precise collection, which a heap snapshot runs first. */
const collect = async () => {
  for await (const _ of getHeapSnapshot()) {
    // Read to the end; only the collection matters.
  }
};

describe('request', () => {
  test('sends the stock body, and no grid without apiRef', async () => {
    const fetch = mockFetch();
    const onPrompt = resolver({
      additionalContext: 'Amounts are USD',
      privateMode: true,
      referenceId: 'u1',
    });
    await onPrompt('only Germany', '[{"field":"country"}]', 'c0');
    expect(sent[0]?.url).toBe('/api/ai-assistant');
    expect(sent[0]?.init.method).toBe('POST');
    expect(bodyOf()).toEqual({
      context: '[{"field":"country"}]',
      query: 'only Germany',
      conversationId: 'c0',
      options: {
        additionalContext: 'Amounts are USD',
        privateMode: true,
        metadata: { referenceId: 'u1' },
      },
    });
    expect(headersOf().get('content-type')).toBe('application/json');
    fetch.mockRestore();
  });

  test('adds the grid snapshot with apiRef', async () => {
    const fetch = mockFetch();
    const { api } = fakeGrid({ disableColumnSorting: true });
    await resolver({ apiRef: { current: api } })('q', '[]');
    expect(bodyOf().grid).toEqual({ disabled: ['sorting', 'charts'], state: {} });
    fetch.mockRestore();
  });

  test('sends the features set, true and false only, and describes the grid as without them', async () => {
    const fetch = mockFetch();
    const { api } = fakeGrid({ disableColumnSorting: true });
    const set = {
      filtering: true,
      sorting: true,
      grouping: false,
      aggregation: true,
      pivoting: false,
      selection: true,
      columnVisibility: false,
    };
    await resolver({ apiRef: { current: api }, features: { ...set, charts: undefined } })(
      'q',
      '[]',
    );
    await resolver({ apiRef: { current: api } })('q', '[]');
    expect(bodyOf(0).options).toEqual({ features: set });
    expect(bodyOf(1).options).toEqual({});
    expect(bodyOf(0).grid).toEqual(bodyOf(1).grid);
    fetch.mockRestore();
  });

  test.each([
    ['{"pivot":true}', 'features: unknown name "pivot"'],
    ['{"charts":"off"}', 'features.charts: not true or false'],
  ])('features %s fail every question before anything is sent', async (map, detail) => {
    const fetch = mockFetch();
    const getToken = vi.fn(() => 'tok');
    const onPrompt = resolver({ getToken, features: JSON.parse(map) });
    for (const _ of [1, 2]) {
      const error = await onPrompt('q', '[]').catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(GridsayError);
      expect(error).toMatchObject({ message: INVALID_ANSWER, code: 'unexpected_error', detail });
    }
    expect(getToken).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
    fetch.mockRestore();
  });

  test('adds headers, the publishable key and the bearer token', async () => {
    const fetch = mockFetch();
    let calls = 0;
    const onPrompt = resolver({
      headers: async () => ({ 'x-trace': 't1' }),
      publishableKey: 'pk_test',
      getToken: async () => `token-${++calls}`,
    });
    await onPrompt('q', '[]');
    await onPrompt('q', '[]');
    expect(headersOf(0).get('x-trace')).toBe('t1');
    expect(headersOf(0).get('x-api-key')).toBe('pk_test');
    expect(headersOf(0).get('authorization')).toBe('Bearer token-1');
    expect(headersOf(1).get('authorization')).toBe('Bearer token-2');
    fetch.mockRestore();
  });

  test.each(['pk_gs_', 'pk_other_'])('forwards %s publishable keys unchanged', async (prefix) => {
    const fetch = mockFetch();
    try {
      const key = `${prefix}${'a'.repeat(64)}`;
      await resolver({ publishableKey: key })('q', '[]');
      expect(headersOf().get('x-api-key')).toBe(key);
    } finally {
      fetch.mockRestore();
    }
  });

  test('asks the user to sign in and sends nothing when there is no token', async () => {
    const fetch = mockFetch();
    await expect(resolver({ getToken: () => '' })('q', '[]')).rejects.toThrow(UNAUTHENTICATED_USER);
    const throwing = resolver({
      getToken: () => {
        throw new Error('expired');
      },
    });
    await expect(throwing('q', '[]')).rejects.toMatchObject({
      message: UNAUTHENTICATED_USER,
      code: UNAUTHENTICATED_USER_CODE,
    });
    // A signed-out user's `null`, as auth libraries return it, compiles and is refused the same way.
    const signedOut = resolver({ getToken: async (): Promise<string | null> => null });
    await expect(signedOut('q', '[]')).rejects.toMatchObject({ code: UNAUTHENTICATED_USER_CODE });
    await expect(resolver({ getToken: () => undefined })('q', '[]')).rejects.toMatchObject({
      code: UNAUTHENTICATED_USER_CODE,
    });
    expect(sent).toHaveLength(0);
    fetch.mockRestore();
  });
});

describe('response', () => {
  test('rejects with the server message', async () => {
    const fetch = mockFetch();
    reply = () => json({ ok: false, message: "I can't delete rows." }, 422);
    await expect(resolver()('q', '[]')).rejects.toThrow("I can't delete rows.");
    fetch.mockRestore();
  });

  test.each([
    ['a success body with missing keys', { ok: true, data: { filters: [] } }],
    ['an unrelated body', { proxy: 'healthy' }],
    ['a wrong type', { ok: true, data: { ...answer(), select: '3' } }],
    [
      'an unknown aggregation',
      { ok: true, data: { ...answer(), aggregation: { salary: 'median' } } },
    ],
    ['a partial pivot', { ok: true, data: { ...answer(), pivoting: { rows: ['a'] } } }],
    ['an error without a message', { ok: false }],
  ])('rejects %s with a readable message', async (_name, body) => {
    const fetch = mockFetch();
    reply = () => json(body);
    await expect(resolver()('q', '[]')).rejects.toMatchObject({
      message: INVALID_ANSWER,
      code: INVALID_ANSWER_CODE,
    });
    fetch.mockRestore();
  });

  test('rejects a body that is not JSON', async () => {
    const fetch = mockFetch();
    reply = () => new Response('<!doctype html>Bad gateway', { status: 502 });
    await expect(resolver()('q', '[]')).rejects.toMatchObject({
      message: NOT_JSON,
      code: NOT_JSON_CODE,
    });
    fetch.mockRestore();
  });

  test("rejects with a GridsayError that keeps the gateway's code, status and wait", async () => {
    const fetch = mockFetch();
    reply = () =>
      json(
        { ok: false, message: 'Slow down.', code: 'rate_limited', statusCode: 429, retryAfter: 5 },
        429,
      );
    const error = await resolver()('q', '[]').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({
      message: 'Slow down.',
      code: 'rate_limited',
      status: 429,
      retryAfter: 5,
    });
    fetch.mockRestore();
  });

  test.each(['origin_not_allowed', 'table_not_available', 'a_code_this_helper_does_not_know'])(
    "a 403 with the code %s keeps the server's code, status and sentence",
    async (code) => {
      const fetch = mockFetch();
      reply = () => json({ ok: false, code, message: 'Not open to you.', statusCode: 403 }, 403);
      const error = await resolver()('q', '[]').catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(GridsayError);
      expect(error).toMatchObject({ message: 'Not open to you.', code, status: 403 });
      fetch.mockRestore();
    },
  );

  test("a 401 is unauthenticated_user with the route's sentence, unless it names a code", async () => {
    const fetch = mockFetch();
    reply = () => json({ ok: false, message: 'Your session ended.' }, 401);
    await expect(resolver()('q', '[]')).rejects.toMatchObject({
      message: 'Your session ended.',
      code: UNAUTHENTICATED_USER_CODE,
      status: 401,
    });
    reply = () => new Response('Unauthorized', { status: 401 });
    await expect(resolver()('q', '[]')).rejects.toMatchObject({
      message: UNAUTHENTICATED_USER,
      code: UNAUTHENTICATED_USER_CODE,
    });
    reply = () => json({ ok: false, code: 'invalid_api_key', message: 'Bad key.' }, 401);
    await expect(resolver()('q', '[]')).rejects.toMatchObject({
      message: 'Bad key.',
      code: 'invalid_api_key',
      status: 401,
    });
    fetch.mockRestore();
  });

  test('rejects a failed or interrupted connection', async () => {
    const failing = stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(resolver()('q', '[]')).rejects.toMatchObject({
      message: CONNECTION_FAILED,
      code: CONNECTION_FAILED_CODE,
    });
    failing.mockRestore();

    const fetch = mockFetch();
    reply = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"ok":tr'));
            controller.error(new TypeError('network error'));
          },
        }),
      );
    await expect(resolver()('q', '[]')).rejects.toThrow(CONNECTION_FAILED);
    fetch.mockRestore();
  });

  test.each([
    ['a refusal', {}, () => json({ ok: false, code: 'query_not_understood', message: 'No.' }, 422)],
    ['an invalid answer', {}, () => json({ ok: true, data: { filters: [] } })],
    ['a body that is not JSON', {}, () => new Response('<html>', { status: 502 })],
    ['a 401', {}, () => json({}, 401)],
    ['a failed connection', {}, () => Promise.reject(new TypeError('Failed to fetch'))],
    ['no token', { getToken: () => null }, () => json({ ok: true, data: answer() })],
    [
      'a headers function that throws',
      {
        headers: () => {
          throw new Error('no headers');
        },
      },
      () => json({ ok: true, data: answer() }),
    ],
  ] as const)('every rejection is a GridsayError: %s', async (_name, options, give) => {
    const fetch = mockFetch();
    reply = give;
    const error = await resolver(options)('q', '[]').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GridsayError);
    fetch.mockRestore();
  });

  test('returns a valid answer unchanged without apiRef', async () => {
    const fetch = mockFetch();
    const data = answer({ select: 3, sorting: [{ column: 'rating', direction: 'desc' }] });
    reply = () => json({ ok: true, data, meta: {} });
    expect(await resolver()('q', '[]')).toEqual(data);
    fetch.mockRestore();
  });
});

describe('one prompt at a time', () => {
  test('sends the second prompt after the first answer, with the id the grid gave it', async () => {
    const fetch = mockFetch();
    let release = () => {};
    reply = (index) =>
      index === 0
        ? new Promise((resolve) => {
            release = () => resolve(json({ ok: true, data: answer({ conversationId: 'new' }) }));
          })
        : json({ ok: true, data: answer({ conversationId: 'new' }) });
    const onPrompt = resolver();
    const first = onPrompt('only Germany', '[]');
    const second = onPrompt('only remote', '[]');
    await ticks();
    expect(sent).toHaveLength(1);
    release();
    await Promise.all([first, second]);
    expect(sent).toHaveLength(2);
    // Asked before the first answer, with no id from the grid: it starts its own conversation,
    // exactly as with MUI's own resolver.
    expect(bodyOf(1).conversationId).toBeUndefined();
    fetch.mockRestore();
  });

  test('keeps going after a failure, and starts a new conversation when asked later', async () => {
    const fetch = mockFetch();
    reply = (index) =>
      index === 0 ? json({ ok: false, message: 'Busy' }, 429) : json({ ok: true, data: answer() });
    const onPrompt = resolver();
    const first = onPrompt('a', '[]');
    const second = onPrompt('b', '[]');
    await expect(first).rejects.toThrow('Busy');
    await second;
    await onPrompt('c', '[]');
    expect(sent.map((_, i) => bodyOf(i).conversationId)).toEqual([undefined, undefined, undefined]);
    fetch.mockRestore();
  });

  test('starts a new conversation while the previous answer is still being applied', async () => {
    const fetch = mockFetch();
    const { api } = fakeGrid();
    // An answer to a chart takes the helper 500 ms to finish applying.
    api.state.chartsIntegration.activeChartId = 'main';
    reply = () =>
      json({
        ok: true,
        data: answer({
          aggregation: { salary: 'sum' },
          chart: { dimensions: ['department'], values: ['salary'] },
        }),
      });
    const onPrompt = resolver({ apiRef: { current: api } });
    await onPrompt('chart salary by department', '[]');
    await ticks();
    // The grid sends no conversation id: the user started a new conversation.
    await onPrompt('only remote', '[]');
    expect(sent.map((_, i) => bodyOf(i).conversationId)).toEqual([undefined, undefined]);
    fetch.mockRestore();
  });
});

describe('adapting answers', () => {
  test('selects the top rows that exist, across pages, once the grid has applied the answer', async () => {
    const fetch = mockFetch();
    const { api, grid } = fakeGrid();
    grid.ids = [2, 6, 8, 10];
    reply = () => json({ ok: true, data: answer({ select: 100 }) });
    const response = await resolver({ apiRef: { current: api } })('top 100', '[]');
    expect(response.select).toBe(-1);
    // What the grid does with the answer: a filter hides row 8.
    api.state.filter.filteredRowsLookup = { 8: false };
    grid.ids = [2, 6, 8, 10];
    await ticks();
    expect(grid.selected).toEqual([2, 6, 10]);
    fetch.mockRestore();
  });

  test('skips group rows and leaves selection alone when it is switched off', async () => {
    const fetch = mockFetch();
    const { api, grid } = fakeGrid();
    grid.ids = ['g1', 1, 2];
    grid.groups.add('g1');
    reply = () => json({ ok: true, data: answer({ select: 1 }) });
    await resolver({ apiRef: { current: api } })('q', '[]');
    await ticks();
    expect(grid.selected).toEqual([1]);

    const off = fakeGrid({ rowSelection: false });
    off.grid.ids = [1, 2];
    await resolver({ apiRef: { current: off.api } })('q', '[]');
    await ticks();
    expect(off.grid.selected).toBeUndefined();
    fetch.mockRestore();
  });

  test('waits for data-source rows before selecting', async () => {
    const fetch = mockFetch();
    const { api, grid } = fakeGrid({ dataSource: {} });
    reply = () => json({ ok: true, data: answer({ select: 20 }) });
    await resolver({ apiRef: { current: api } })('top 20', '[]');
    // The grid clears its rows and fetches the new page.
    api.state.rows.loading = true;
    await ticks();
    expect(grid.selected).toBeUndefined();
    grid.ids = [11, 12, 13];
    grid.emitRowsSet();
    api.state.rows.loading = false;
    await ticks();
    expect(grid.selected).toEqual([11, 12, 13]);
    fetch.mockRestore();
  });

  test('sorts a grouped column through the grouping column', async () => {
    const fetch = mockFetch();
    const data = answer({
      grouping: [{ column: 'region' }, { column: 'category' }],
      sorting: [
        { column: 'region', direction: 'asc' },
        { column: 'category', direction: 'desc' },
        { column: 'sales', direction: 'desc' },
      ],
    });
    reply = () => json({ ok: true, data });
    const single = await resolver({ apiRef: { current: fakeGrid().api } })('q', '[]');
    expect(single.sorting).toEqual([
      { column: '__row_group_by_columns_group__', direction: 'asc' },
      { column: 'sales', direction: 'desc' },
    ]);
    const multiple = fakeGrid({ rowGroupingColumnMode: 'multiple' }).api;
    expect((await resolver({ apiRef: { current: multiple } })('q', '[]')).sorting).toEqual([
      { column: '__row_group_by_columns_group_region__', direction: 'asc' },
      { column: '__row_group_by_columns_group_category__', direction: 'desc' },
      { column: 'sales', direction: 'desc' },
    ]);
    const server = fakeGrid({ dataSource: {} }).api;
    expect((await resolver({ apiRef: { current: server } })('q', '[]')).sorting).toEqual(
      data.sorting,
    );
    fetch.mockRestore();
  });

  test('leaves pivot mode before the grid applies an answer without a pivot', async () => {
    const fetch = mockFetch();
    const { api, grid } = fakeGrid();
    api.state.pivoting.active = true;
    await resolver({ apiRef: { current: api } })('individual orders', '[]');
    expect(grid.pivotChanges).toEqual([false]);

    const pivot = answer({
      pivoting: { columns: [], rows: ['country'], values: [{ revenue: 'sum' }] },
    });
    reply = () => json({ ok: true, data: pivot });
    const staying = fakeGrid();
    staying.api.state.pivoting.active = true;
    await resolver({ apiRef: { current: staying.api } })('by country', '[]');
    expect(staying.grid.pivotChanges).toEqual([]);
    fetch.mockRestore();
  });

  test('restores the requested aggregation after a chart update overwrites it', async () => {
    const fetch = mockFetch();
    const { api } = fakeGrid();
    api.state.chartsIntegration.activeChartId = 'main';
    const data = answer({
      grouping: [{ column: 'department' }],
      aggregation: { rating: 'avg' },
      chart: { dimensions: ['department'], values: ['rating'] },
    });
    reply = () => json({ ok: true, data });
    await resolver({ apiRef: { current: api } })('average rating by department', '[]');
    // The charts integration writes back a stale model after the grid applies the answer.
    api.setAggregationModel({ salary: 'sum', rating: 'sum' });
    expect(api.state.aggregation.model).toEqual({ rating: 'avg' });
    fetch.mockRestore();
  });
});

describe('showing and hiding columns', () => {
  /** Columns: one the grid generates, one locked, and `salary` hidden unless `model` says otherwise. */
  const visibilityGrid = (
    model: Record<string, boolean> = { salary: false },
    rootProps: Record<string, unknown> = {},
  ) => {
    const grid = fakeGrid(rootProps);
    grid.api.state.chartsIntegration.activeChartId = 'main';
    grid.grid.columns = [
      column('__check__'),
      column('name'),
      column('email', { hideable: false, sortable: false }),
      column('salary'),
      column('region'),
    ];
    grid.api.state.columns = { columnVisibilityModel: model };
    return grid;
  };
  /** `model` with `field: false` as an own property that `Object.keys` does not list. */
  const unlisted = (model: Record<string, boolean>, field: string) =>
    Object.defineProperty({ ...model }, field, { value: false, enumerable: false });
  /** As MUI builds it: every column, the checkbox column included. */
  const entries = (...fields: string[]) =>
    JSON.stringify(['__check__', ...fields].map((field) => ({ field })));
  const CONTEXT = entries('name', 'email', 'salary', 'region');
  const ON: Partial<PromptResolverOptions> = { features: { columnVisibility: true } };
  const ask = async (
    api: GridApi | null,
    hidden?: string[],
    patch: Partial<PromptData> = {},
    options: Partial<PromptResolverOptions> = ON,
    context = CONTEXT,
  ) => {
    const data = answer(hidden ? { ...patch, hiddenColumns: hidden } : patch);
    reply = () => json({ ok: true, data });
    return resolver({ apiRef: { current: api }, ...options })('q', context);
  };
  /** The request body, around the `grid` written out. */
  const body = (grid?: string, context = CONTEXT) =>
    `{"context":${JSON.stringify(context)},"query":"q","options":{}${grid ? `,"grid":${grid}` : ''}}`;

  /** `sent` as 1.1.0 sent it, with only `options.features` added. */
  const withFeatures = (sent: string, features = '{"columnVisibility":true}') =>
    sent.replace('"options":{}', `"options":{"features":${features}}`);

  // What 1.1.0 sends with the feature on, written out.
  const OFFERED = body(
    '{"accepts":["hiddenColumns"],"columns":{"email":{"sortable":false,"hideable":false}},"state":{"hiddenColumns":["salary"]}}',
  );
  // What 1.0.0 sends for the same grid, written out.
  const V1 = body('{"columns":{"email":{"sortable":false}},"state":{}}');
  const UNDESCRIBED = body();

  test('offered with apiRef and the feature on: accepts, the locked column and the hidden ones', async () => {
    mockFetch();
    await ask(visibilityGrid().api);
    expect(sent[0]?.init.body).toBe(withFeatures(OFFERED));
  });

  test('a visibility getter on the prototype sends the same offer', async () => {
    class PageFeatures {
      get columnVisibility() {
        return true;
      }
    }
    mockFetch();
    await ask(visibilityGrid().api, undefined, {}, { features: new PageFeatures() });
    expect(sent[0]?.init.body).toBe(withFeatures(OFFERED));
  });

  test.each<[string, Partial<PromptResolverOptions>, string]>([
    ['left out', {}, V1],
    ['given no entry', { features: {} }, V1],
    ['given only an undefined entry', { features: { columnVisibility: undefined } }, V1],
    [
      'off',
      { features: { columnVisibility: false } },
      withFeatures(V1, '{"columnVisibility":false}'),
    ],
  ])(
    'with the feature %s: the request is 1.0.0’s, plus only the entry set, and an answer’s hiddenColumns is dropped',
    async (_, options, expected) => {
      mockFetch();
      const { api, grid } = visibilityGrid();
      const response = await ask(api, ['name'], {}, options);
      expect(sent[0]?.init.body).toBe(expected);
      expect('hiddenColumns' in response).toBe(false);
      expect(grid.visibilityChanges).toEqual([]);
    },
  );

  test.each<[string, (grid: ReturnType<typeof visibilityGrid>) => void, string, string]>([
    [
      'an actions column',
      (grid) => grid.grid.columns.push(column('actions', { type: 'actions' })),
      entries('name', 'email', 'salary', 'region', 'actions'),
      '{"accepts":["hiddenColumns"],"columns":{"email":{"sortable":false,"hideable":false}},"state":{"hiddenColumns":["salary"]}}',
    ],
    [
      'a column the posted context does not list',
      (grid) => grid.grid.columns.push(column('late')),
      CONTEXT,
      '{"accepts":["hiddenColumns"],"columns":{"email":{"sortable":false,"hideable":false}},"state":{"hiddenColumns":["salary"]}}',
    ],
    [
      'a column the context lists only as derived from another',
      (grid) => grid.grid.columns.push(column('year')),
      JSON.stringify([...JSON.parse(CONTEXT), { field: 'year', derivedFrom: 'salary' }]),
      '{"accepts":["hiddenColumns"],"columns":{"email":{"sortable":false,"hideable":false}},"state":{"hiddenColumns":["salary"]}}',
    ],
    [
      'an ordinary column named with double underscores',
      (grid) => grid.grid.columns.push(column('__cost__')),
      entries('name', 'email', 'salary', 'region', '__cost__'),
      '{"accepts":["hiddenColumns"],"columns":{"email":{"sortable":false,"hideable":false}},"state":{"hiddenColumns":["salary","__cost__"]}}',
    ],
    [
      "a column named with the prefix of the grid's grouping columns",
      (grid) => grid.grid.columns.push(column('__row_group_by_columns_groupBudget')),
      entries('name', 'email', 'salary', 'region', '__row_group_by_columns_groupBudget'),
      '{"accepts":["hiddenColumns"],"columns":{"email":{"sortable":false,"hideable":false}},"state":{"hiddenColumns":["salary"]}}',
    ],
  ])(
    'hidden, %s: in the hidden columns only when the context lists it as a data column',
    async (_, add, context, grid) => {
      mockFetch();
      const fixture = visibilityGrid({
        salary: false,
        actions: false,
        late: false,
        year: false,
        __cost__: false,
        __row_group_by_columns_groupBudget: false,
      });
      add(fixture);
      await ask(fixture.api, undefined, {}, ON, context);
      expect(sent[0]?.init.body).toBe(withFeatures(body(grid, context)));
    },
  );

  test('an ordinary column named with double underscores can be hidden', async () => {
    mockFetch();
    const { api, grid } = visibilityGrid({});
    grid.columns.push(column('__cost__'));
    await ask(api, ['__cost__'], {}, ON, entries('name', 'email', 'salary', 'region', '__cost__'));
    expect(grid.visibilityChanges).toEqual([{ __cost__: false }]);
  });

  test('a column the context lists only as derived from another cannot be hidden', async () => {
    mockFetch();
    const { api, grid } = visibilityGrid({});
    grid.columns.push(column('year'));
    const context = JSON.stringify([
      ...JSON.parse(CONTEXT),
      { field: 'year', derivedFrom: 'salary' },
    ]);
    await expect(ask(api, ['year'], {}, ON, context)).rejects.toMatchObject({
      code: INVALID_ANSWER_CODE,
    });
    expect(grid.visibilityChanges).toEqual([]);
  });

  test.each<
    [string, Partial<GridApi['state']> | ((grid: ReturnType<typeof visibilityGrid>) => void)]
  >([
    [
      'every column locked',
      (grid) => {
        for (const c of grid.grid.columns) c.hideable = false;
      },
    ],
    [
      'a column whose hideable throws when read',
      (grid) => {
        Object.defineProperty(grid.grid.columns[1], 'hideable', {
          get() {
            throw new Error('not ready');
          },
        });
      },
    ],
    ['a Map for a model', { columns: { columnVisibilityModel: new Map([['salary', false]]) } }],
    [
      'a model with a hidden column it does not list',
      { columns: { columnVisibilityModel: unlisted({ salary: false }, 'email') } },
    ],
    [
      'a model with a symbol key',
      { columns: { columnVisibilityModel: { salary: false, [Symbol('note')]: false } } },
    ],
    ['a Date for a model', { columns: { columnVisibilityModel: new Date() } }],
    [
      '500 hidden data columns and the hidden checkbox column',
      (grid) => {
        const many = Array.from({ length: 499 }, (_, i) => `c${i}`);
        grid.grid.columns.push(...many.map((field) => column(field)));
        grid.api.state.columns = {
          columnVisibilityModel: {
            __check__: false,
            salary: false,
            ...Object.fromEntries(many.map((f) => [f, false])),
          },
        };
      },
    ],
  ])(
    'not offered with %s: the request is 1.0.0’s, plus only the entry set, description included',
    async (_, change) => {
      mockFetch();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const grid = visibilityGrid();
      if (typeof change === 'function') change(grid);
      else Object.assign(grid.api.state, change);
      await ask(grid.api, ['name']);
      expect(sent[0]?.init.body).toBe(withFeatures(V1));
    },
  );

  test('a plain model made in another realm: offered', async () => {
    mockFetch();
    const { api } = visibilityGrid(runInNewContext('({ salary: false })'));
    await ask(api);
    expect(sent[0]?.init.body).toBe(withFeatures(OFFERED));
  });

  test('a features flag that throws when read: the request is 1.0.0’s, description included', async () => {
    mockFetch();
    const features = {
      get columnVisibility(): boolean {
        throw new Error('not ready');
      },
    };
    await ask(visibilityGrid().api, ['name'], {}, { features });
    expect(sent[0]?.init.body).toBe(V1);
    await ask(
      visibilityGrid().api,
      undefined,
      {},
      { features: Object.assign(features, { charts: false }) },
    );
    expect(sent[1]?.init.body).toBe(withFeatures(V1, '{"charts":false}'));
  });

  test('an unreadable grouping entry rejects before sending the question', async () => {
    mockFetch();
    const cause = new Error('not ready');
    const onPrompt = resolver({
      features: {
        charts: false,
        get grouping(): boolean {
          throw cause;
        },
      },
    });
    const error = await onPrompt('q', CONTEXT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({ code: 'unexpected_error', cause });
    expect(sent).toHaveLength(0);
  });

  test('a model that cannot be copied whole when the answer comes: cannot_apply before any write', async () => {
    mockFetch();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fixture = visibilityGrid({ salary: false });
    reply = () => {
      // The locked email column, hidden by a property the model does not list.
      fixture.api.state.columns = { columnVisibilityModel: unlisted({ salary: false }, 'email') };
      return json({ ok: true, data: answer({ hiddenColumns: ['salary', 'region'] }) });
    };
    const onPrompt = resolver({ apiRef: { current: fixture.api }, ...ON });
    await expect(onPrompt('q', CONTEXT)).rejects.toMatchObject({ code: 'cannot_apply' });
    expect(fixture.grid.visibilityChanges).toEqual([]);
  });

  test.each<[string, (grid: ReturnType<typeof visibilityGrid>) => void]>([
    [
      'locked',
      (grid) => {
        grid.grid.columns = grid.grid.columns.map((c) =>
          c.field === 'salary' ? { ...c, hideable: false } : c,
        );
      },
    ],
    [
      'removed',
      (grid) => {
        grid.grid.columns = grid.grid.columns.filter((c) => c.field !== 'salary');
      },
    ],
  ])('a column %s while the question is out: cannot_apply before any write', async (_, change) => {
    mockFetch();
    const fixture = visibilityGrid({ salary: false, region: false });
    reply = () => {
      change(fixture);
      // "Show all columns": salary and region shown.
      return json({ ok: true, data: answer({ hiddenColumns: [] }) });
    };
    const onPrompt = resolver({ apiRef: { current: fixture.api }, ...ON });
    await expect(onPrompt('q', CONTEXT)).rejects.toMatchObject({ code: 'cannot_apply' });
    expect(fixture.grid.visibilityChanges).toEqual([]);
  });

  type Grid = ReturnType<typeof visibilityGrid>;
  test.each<[string, (grid: Grid) => GridApi | null | undefined, string]>([
    ['without apiRef', () => null, UNDESCRIBED],
    [
      'with the grid out of the document',
      (grid) => {
        grid.grid.unmount();
      },
      UNDESCRIBED,
    ],
    [
      'with the view unreadable, so not sent',
      (grid) => {
        grid.api.state.sorting.sortModel = 'moved' as never;
      },
      body('{"columns":{"email":{"sortable":false}}}'),
    ],
    [
      'in pivot mode',
      (grid) => {
        grid.api.state.pivoting.active = true;
      },
      body(
        '{"columns":{"email":{"sortable":false}},"state":{"pivoting":{"columns":[],"rows":[],"values":[]}}}',
      ),
    ],
    [
      'with a model that is not a record of booleans',
      (grid) => {
        grid.api.state.columns = { columnVisibilityModel: { salary: 'no' } as never };
      },
      V1,
    ],
    [
      'without a model',
      (grid) => {
        delete grid.api.state.columns;
      },
      V1,
    ],
    [
      'without setColumnVisibilityModel',
      (grid) => {
        delete grid.api.setColumnVisibilityModel;
      },
      V1,
    ],
    [
      'with the column panel off',
      () => visibilityGrid(undefined, { disableColumnSelector: true }).api,
      V1,
    ],
    ["with the grid's settings unreadable", (grid) => ({ ...grid.api }), V1],
  ])(
    'not offered %s: the request is 1.0.0’s, plus only the entry set',
    async (_, change, expected) => {
      mockFetch();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const grid = visibilityGrid();
      const replaced = change(grid);
      await ask(replaced === undefined ? grid.api : replaced, ['salary']);
      expect(sent[0]?.init.body).toBe(withFeatures(expected));
    },
  );

  test.each([
    ['hides a column', { salary: false }, ['salary', 'region'], { salary: false, region: false }],
    [
      'hides every column',
      {},
      ['name', 'salary', 'region'],
      { name: false, salary: false, region: false },
    ],
    ['shows a column', { salary: false, region: false }, ['region'], { region: false }],
  ])(
    '%s with one call, before the grid gets the answer, which has no hiddenColumns',
    async (_, model, hidden, next) => {
      mockFetch();
      const { api, grid } = visibilityGrid(model);
      const response = await ask(api, hidden);
      expect(grid.visibilityChanges).toEqual([next]);
      expect('hiddenColumns' in response).toBe(false);
      expect(response).toEqual(answer());
    },
  );

  test.each([[[]], [['email']]])(
    'showing every column keeps a locked hidden column, and model entries of other columns (reply %j)',
    async (hidden) => {
      mockFetch();
      const { api, grid } = visibilityGrid({
        email: false,
        salary: false,
        __check__: false,
        gone: false,
      });
      await ask(api, hidden);
      expect(grid.visibilityChanges).toEqual([{ email: false, __check__: false, gone: false }]);
    },
  );

  test('an answer that changes nothing, or says nothing of columns, does not call the grid', async () => {
    mockFetch();
    const { api, grid } = visibilityGrid({ salary: false, region: true });
    await ask(api, ['salary']);
    await ask(api);
    expect(grid.visibilityChanges).toEqual([]);
  });

  test('a column shown or hidden by hand while the question is out stays so', async () => {
    mockFetch();
    const { api, grid } = visibilityGrid({ salary: false });
    reply = () => {
      // By hand, while the request is out: salary shown, region hidden.
      api.state.columns = { columnVisibilityModel: { region: false } };
      return json({ ok: true, data: answer({ hiddenColumns: ['salary', 'name'] }) });
    };
    await resolver({ apiRef: { current: api }, ...ON })('q', CONTEXT);
    expect(grid.visibilityChanges).toEqual([{ region: false, name: false }]);
  });

  test('a grid in pivot mode by the time the answer comes: cannot_apply, pivot mode is not left', async () => {
    mockFetch();
    const { api, grid } = visibilityGrid();
    const onPrompt = resolver({ apiRef: { current: api }, ...ON });
    reply = () => {
      api.state.pivoting.active = true;
      return json({ ok: true, data: answer({ hiddenColumns: ['salary', 'name'] }) });
    };
    await expect(onPrompt('q', CONTEXT)).rejects.toMatchObject({
      message: INVALID_ANSWER,
      code: 'cannot_apply',
    });
    expect(grid.pivotChanges).toEqual([]);
    expect(grid.visibilityChanges).toEqual([]);
  });

  test('a grid that throws on the change: the model is put back once, then cannot_apply', async () => {
    mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { api } = visibilityGrid();
    const thrown = new Error('onColumnVisibilityModelChange failed');
    const calls: Record<string, boolean>[] = [];
    api.setColumnVisibilityModel = (model) => {
      calls.push(model);
      if (calls.length === 1) throw thrown;
    };
    await expect(ask(api, ['salary', 'name'])).rejects.toMatchObject({
      message: INVALID_ANSWER,
      code: 'cannot_apply',
      cause: thrown,
    });
    expect(calls).toEqual([{ salary: false, name: false }, { salary: false }]);
    expect(String(warn.mock.calls[0]?.[0])).toContain('(setColumnVisibilityModel)');
  });

  test.each<[string, string[], Partial<PromptData>]>([
    ['a column the question did not describe', ['salary', 'missing'], {}],
    ['a column the grid generated', ['__check__'], {}],
    ['a pivot', ['salary'], { pivoting: { columns: [], rows: ['region'], values: [] } }],
  ])('an answer that hides %s: invalid_answer before any step', async (_, hidden, patch) => {
    mockFetch();
    const { api, grid } = visibilityGrid();
    reply = () => {
      api.state.pivoting.active = true;
      return json({ ok: true, data: answer({ ...patch, hiddenColumns: hidden }) });
    };
    await expect(resolver({ apiRef: { current: api }, ...ON })('q', CONTEXT)).rejects.toMatchObject(
      {
        code: INVALID_ANSWER_CODE,
      },
    );
    expect(grid.pivotChanges).toEqual([]);
    expect(grid.visibilityChanges).toEqual([]);
  });

  test('not offered on the question: the field is dropped, the grid untouched', async () => {
    mockFetch();
    const off = visibilityGrid(undefined, { disableColumnSelector: true });
    const response = await ask(off.api, ['name']);
    expect('hiddenColumns' in response).toBe(false);
    expect(off.grid.visibilityChanges).toEqual([]);
    expect('hiddenColumns' in (await ask(null, ['name']))).toBe(false);
  });
});

describe('follow-up questions on a grid in pivot mode', () => {
  // As written by the app; `note` cannot be totalled or grouped.
  const APP: Column[] = [
    column('country'),
    column('status'),
    column('amount', { type: 'number' }),
    column('quantity', { type: 'number' }),
    column('paid', { type: 'boolean' }),
    column('note', { aggregable: false, groupable: false }),
  ];
  type Pivot = Extract<PromptData['pivoting'], { rows: string[] }>;
  const pivot = (rows: string[], across: [string, 'asc' | 'desc'], values: string[]): Pivot => ({
    rows,
    columns: [{ column: across[0], direction: across[1] }],
    values: values.map((field) => ({ [field]: 'sum' as const })),
  });
  const PAID = [{ column: 'paid', operator: 'is', value: 'true' }];
  const STEPS: [string, Partial<PromptData> & { pivoting: Pivot }][] = [
    [
      'Show total amount by country, with statuses across the top.',
      { pivoting: pivot(['country'], ['status', 'asc'], ['amount']) },
    ],
    [
      'Add total quantity beside amount.',
      { pivoting: pivot(['country'], ['status', 'asc'], ['amount', 'quantity']) },
    ],
    [
      'Keep this table and show only paid orders.',
      { pivoting: pivot(['country'], ['status', 'asc'], ['amount', 'quantity']), filters: PAID },
    ],
    [
      'Put the status headings in reverse alphabetical order.',
      { pivoting: pivot(['country'], ['status', 'desc'], ['amount', 'quantity']), filters: PAID },
    ],
    [
      'Swap the axes and keep the paid-order amounts and quantities.',
      { pivoting: pivot(['status'], ['country', 'asc'], ['amount', 'quantity']), filters: PAID },
    ],
  ];

  /** What the grid does with a pivot answer: its columns, each with its pivot-mode overrides. */
  const applyAnswer = (fixture: ReturnType<typeof fakeGrid>, step: (typeof STEPS)[number][1]) => {
    const { api, grid } = fixture;
    grid.columns = APP.map((c) => ({ ...c, groupable: false, aggregable: false, hideable: false }));
    api.state.pivoting = {
      active: true,
      model: {
        rows: step.pivoting.rows.map((field) => ({ field })),
        columns: step.pivoting.columns.map((c) => ({ field: c.column, sort: c.direction })),
        values: step.pivoting.values.flatMap((v) =>
          Object.entries(v).map(([field, aggFunc]) => ({ field, aggFunc })),
        ),
      },
    };
    keepAside(api, new Map(APP.map((c) => [c.field, c])));
    api.state.filter.filterModel = {
      items: (step.filters ?? []).map((f) => ({
        field: f.column,
        operator: f.operator,
        value: f.value,
      })),
    };
  };

  test('each question describes the app’s limits, not the grid’s pivot-mode ones', async () => {
    mockFetch();
    const fixture = fakeGrid();
    fixture.api.state.chartsIntegration.activeChartId = 'main';
    fixture.grid.columns = APP;
    const onPrompt = resolver({ apiRef: { current: fixture.api } });
    for (const [index, [question, step]] of STEPS.entries()) {
      reply = () => json({ ok: true, data: answer(step) });
      await onPrompt(question, '[]');
      const previous = STEPS[index - 1]?.[1];
      const grid = bodyOf(index).grid;
      // The measures stay ones a question may total; the app's own restriction stays.
      expect(grid?.columns, question).toEqual({ note: { groupable: false, aggregable: false } });
      expect(grid?.state, question).toEqual(
        previous
          ? {
              ...(previous.filters ? { filters: previous.filters } : {}),
              pivoting: previous.pivoting,
            }
          : {},
      );
      applyAnswer(fixture, step);
    }
  });
});

describe('what the page throws never reaches the user as it is', () => {
  const failing = (grid: ReturnType<typeof fakeGrid>) => ({
    'a getOptionLabel': () => {
      grid.grid.columns = [
        {
          field: 'status',
          type: 'singleSelect',
          valueOptions: ['open'],
          getOptionLabel: () => {
            throw new Error('label lookup failed');
          },
        },
      ];
    },
    getAllColumns: () => {
      grid.api.getAllColumns = () => {
        throw new Error('columns not ready');
      };
    },
    'a getOptionValue': () => {
      grid.grid.columns = [
        {
          field: 'status',
          type: 'singleSelect',
          valueOptions: ['open'],
          getOptionValue: () => {
            throw new Error('value lookup failed');
          },
        },
      ];
    },
  });

  test.each([
    [
      'getAllColumns that throws',
      (grid: ReturnType<typeof fakeGrid>) => failing(grid).getAllColumns(),
    ],
    [
      'a GridsayError of the app thrown from getAllColumns',
      (grid: ReturnType<typeof fakeGrid>) => {
        grid.api.getAllColumns = () => {
          throw new GridsayError('Not the helper', { code: 'app_code' as never });
        };
      },
    ],
    [
      'a throwing valueOptions',
      (grid: ReturnType<typeof fakeGrid>) => {
        grid.grid.columns = [
          {
            field: 'status',
            type: 'singleSelect',
            valueOptions: () => {
              throw new Error('needs a row');
            },
          },
        ];
      },
    ],
  ])('%s: no description, the question goes out and settles, one warning', async (_name, set) => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const grid = fakeGrid();
    set(grid);
    await expect(resolver({ apiRef: { current: grid.api } })('q', '[]')).resolves.toMatchObject({
      conversationId: 'c1',
    });
    await ticks();
    expect(sent).toHaveLength(1);
    expect(bodyOf().grid).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    fetch.mockRestore();
  });

  test('an apiRef whose current throws: a promise, no description, one warning per resolver', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const apiRef = {
      get current(): GridApi {
        throw new Error('ref read too early');
      },
    };
    const onPrompt = resolver({ apiRef });
    const first = onPrompt('one', '[]');
    expect(first).toBeInstanceOf(Promise);
    await expect(first).resolves.toMatchObject({ conversationId: 'c1' });
    await expect(onPrompt('two', '[]')).resolves.toMatchObject({ conversationId: 'c1' });
    expect(sent).toHaveLength(2);
    expect(bodyOf(0).grid).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('apiRef.current');
    fetch.mockRestore();
  });

  test.each(['a getOptionLabel', 'a getOptionValue'] as const)(
    '%s that throws: no description, the question goes out and settles, one warning with the error',
    async (name) => {
      const fetch = mockFetch();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const grid = fakeGrid();
      failing(grid)[name]();
      await expect(resolver({ apiRef: { current: grid.api } })('q', '[]')).resolves.toMatchObject({
        conversationId: 'c1',
      });
      await ticks();
      expect(sent).toHaveLength(1);
      expect(bodyOf().grid).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('column functions');
      expect(warn.mock.calls[0]?.[1]).toBeInstanceOf(Error);
      fetch.mockRestore();
    },
  );

  test('valueOptions detaches the grid and returns options that throw when read: no description, it settles', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const grid = fakeGrid();
    grid.grid.columns = [
      {
        field: 'status',
        type: 'singleSelect',
        valueOptions: () => {
          grid.grid.unmount();
          return new Proxy(['open'], {
            get() {
              throw new Error('read after the grid left');
            },
          });
        },
      },
    ];
    await expect(resolver({ apiRef: { current: grid.api } })('q', '[]')).resolves.toMatchObject({
      conversationId: 'c1',
    });
    expect(sent).toHaveLength(1);
    expect(bodyOf().grid).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    fetch.mockRestore();
  });

  test("the app's column functions are called as MUI calls them: the column's methods, with { field }", async () => {
    const fetch = mockFetch();
    const grid = fakeGrid();
    const seen: unknown[] = [];
    grid.grid.columns = [
      {
        field: 'status',
        type: 'singleSelect',
        valueOptions(this: { field: string }, params: { field: string }) {
          seen.push(['valueOptions', this.field, params]);
          return [{ code: 'o', name: 'Open' }];
        },
        getOptionValue(this: { field: string }, option: unknown) {
          seen.push(['getOptionValue', this.field]);
          return (option as { code: string }).code;
        },
        getOptionLabel(this: { field: string }, option: unknown) {
          seen.push(['getOptionLabel', this.field]);
          return (option as { name: string }).name;
        },
      } as never,
    ];
    await resolver({ apiRef: { current: grid.api } })('q', '[]');
    expect(seen).toEqual([
      ['valueOptions', 'status', { field: 'status' }],
      ['getOptionValue', 'status'],
      ['getOptionLabel', 'status'],
    ]);
    expect(bodyOf().grid?.columns?.status?.options).toEqual([{ value: 'o', label: 'Open' }]);
    fetch.mockRestore();
  });

  test.each([
    [
      'setPivotActive throws',
      (api: GridApi) => {
        api.setPivotActive = () => {
          throw new Error('pivot refused');
        };
        return api;
      },
    ],
    [
      'no setPivotActive and no private API',
      (api: GridApi) => {
        const bare = { ...api } as Partial<GridApi>;
        delete bare.setPivotActive;
        return bare as GridApi;
      },
    ],
  ])('pivot mode on and %s: one warning, the answer goes to the grid', async (name, strip) => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const grid = fakeGrid();
    grid.api.state.pivoting.active = true;
    const onPrompt = resolver({ apiRef: { current: strip(grid.api) } });
    await expect(onPrompt('one', '[]')).resolves.toMatchObject({ conversationId: 'c1' });
    await expect(onPrompt('two', '[]')).resolves.toMatchObject({ conversationId: 'c1' });
    expect(sent).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    // One warning for the first question, naming every part it could not read, early or late.
    expect(String(warn.mock.calls[0]?.[0])).toContain('setPivotActive');
    if (name.startsWith('no setPivotActive')) {
      expect(String(warn.mock.calls[0]?.[0])).toContain('privateApi');
    }
    warn.mockRestore();
    fetch.mockRestore();
  });
});

describe('what the app gives is read once, inside the gate, and copied', () => {
  /** An array whose element reads are recorded, with whether each was inside the gate. */
  const recorded = <T>(items: T[]) => {
    const reads: { index: number; inside: boolean }[] = [];
    const array = new Proxy(items, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) {
          reads.push({ index: Number(key), inside: gate.depth > 0 });
        }
        return Reflect.get(target, key, receiver);
      },
    });
    return { array, reads };
  };

  test('a numeric filter value is copied inside the gate, not serialized from the app', async () => {
    const fetch = mockFetch();
    const grid = fakeGrid();
    const { array, reads } = recorded([1, 2]);
    grid.api.state.filter.filterModel = {
      items: [{ field: 'amount', operator: 'isAnyOf', value: array }],
    } as never;
    await resolver({ apiRef: { current: grid.api } })('q', '[]');
    expect(bodyOf().grid?.state?.filters).toEqual([
      { column: 'amount', operator: 'isAnyOf', value: [1, 2] },
    ]);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.filter((read) => !read.inside)).toEqual([]);
    fetch.mockRestore();
  });

  test('options past the 500th are never read', async () => {
    const fetch = mockFetch();
    const grid = fakeGrid();
    const { array, reads } = recorded(Array.from({ length: 600 }, (_, i) => `option ${i}`));
    grid.grid.columns = [{ field: 'status', type: 'singleSelect', valueOptions: array }];
    await resolver({ apiRef: { current: grid.api } })('q', '[]');
    expect(bodyOf().grid?.columns?.status?.options).toHaveLength(500);
    expect(Math.max(...reads.map((read) => read.index))).toBe(499);
    expect(reads.filter((read) => !read.inside)).toEqual([]);
    fetch.mockRestore();
  });
});

describe('of an option, only its value and label leave the browser, at most 500', () => {
  const derived = () =>
    JSON.stringify([
      { field: 'name', type: 'string', examples: [] },
      {
        field: 'region',
        type: 'singleSelect',
        derivedFrom: 'country',
        valueOptions: Array.from({ length: 501 }, (_, i) => ({
          value: `v${i}`,
          label: `Label ${i}`,
          internalId: `secret-${i}`,
        })),
      },
    ]);

  test.each([
    ['without apiRef', false],
    ['with apiRef', true],
  ])("MUI's context with a derived select, %s", async (_name, withRef) => {
    const fetch = mockFetch();
    const grid = fakeGrid();
    await resolver(withRef ? { apiRef: { current: grid.api } } : {})('q', derived());
    const context = JSON.parse(bodyOf().context) as { valueOptions?: object[] }[];
    const options = context[1]?.valueOptions ?? [];
    expect(options).toHaveLength(500);
    for (const option of options) expect(Object.keys(option).sort()).toEqual(['label', 'value']);
    expect(bodyOf().context).not.toContain('secret');
    fetch.mockRestore();
  });

  test("MUI's context without option lists goes as the grid built it", async () => {
    const fetch = mockFetch();
    const context = JSON.stringify([{ field: 'name', type: 'string', examples: ['Ann'] }]);
    await resolver()('q', context);
    expect(bodyOf().context).toBe(context);
    fetch.mockRestore();
  });
});

describe('a grid whose private props the helper cannot read', () => {
  const rootPropsOf = (api: object) => {
    const symbol = Object.getOwnPropertySymbols(api)[0] as symbol;
    return (Reflect.get(api, symbol) as { rootProps: Record<string, unknown> }).rootProps;
  };

  test.each([
    ['no private API', (api: GridApi) => ({ ...api })],
    [
      'a prop the tested release always has',
      (api: GridApi) => {
        delete rootPropsOf(api).rowGroupingColumnMode;
        return api;
      },
    ],
  ])('%s: one warning, the question goes ahead, the helper adapts nothing', async (_, strip) => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = answer({
      select: 2,
      grouping: [{ column: 'country' }],
      sorting: [{ column: 'country', direction: 'desc' }],
    });
    reply = () => json({ ok: true, data });
    const grid = fakeGrid();
    grid.grid.ids = ['a', 'b', 'c'];
    const onPrompt = resolver({ apiRef: { current: strip(grid.api) } });
    for (const question of ['one', 'two', 'three']) {
      // Sorting goes to the grid as the server sent it; selecting is skipped, not passed on: the
      // grid's own selection throws for more rows than its filters leave.
      await expect(onPrompt(question, '[]')).resolves.toEqual({ ...data, select: -1 });
    }
    await ticks();
    expect(sent).toHaveLength(3);
    expect(bodyOf().grid).toEqual({ disabled: ['charts'], state: {} });
    expect(grid.grid.selected).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(
      'This helper is tested with @mui/x-data-grid-premium 9.18.0: the grid may be a version it was not tested with, or a callback of yours threw',
    );
    expect(String(warn.mock.calls[0]?.[0])).toContain(
      "skips its own steps that depend on it (for the grid's settings or pivot mode: moving a grouped column's sort to the grouping column, selecting the top rows, keeping a chart's aggregation)",
    );
    warn.mockRestore();
    fetch.mockRestore();
  });

  test.each([
    ['state.pivoting.active', 'pivoting'],
    ['state.chartsIntegration.activeChartId', 'chartsIntegration'],
    ['state.filter.filterModel', 'filter'],
    ['state.sorting.sortModel', 'sorting'],
    ['state.rowGrouping.model', 'rowGrouping'],
    ['state.aggregation.model', 'aggregation'],
  ] as const)(
    'a grid where %s cannot be read: one warning, the rest is sent',
    async (name, key) => {
      const fetch = mockFetch();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const grid = fakeGrid();
      grid.grid.columns = [{ field: 'country', sortable: false }];
      Object.defineProperty(grid.api.state, key, {
        get() {
          throw new TypeError('moved');
        },
      });
      const onPrompt = resolver({ apiRef: { current: grid.api } });
      await expect(onPrompt('one', '[]')).resolves.toMatchObject({ conversationId: 'c1' });
      await expect(onPrompt('two', '[]')).resolves.toMatchObject({ conversationId: 'c1' });
      expect(sent).toHaveLength(2);
      const snapshot = bodyOf().grid;
      expect(snapshot?.columns).toEqual({ country: { sortable: false } });
      if (key === 'chartsIntegration') {
        expect(snapshot?.disabled).toBeUndefined();
        expect(snapshot?.state).toEqual({});
      } else {
        // Part of the view unreadable: the whole view is left out rather than sent half empty.
        expect(snapshot?.disabled).toEqual(['charts']);
        expect(snapshot?.state).toBeUndefined();
      }
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain(`could not be read or changed (${name}`);
      warn.mockRestore();
      fetch.mockRestore();
    },
  );

  test('a data source whose loading state cannot be read: no selection, one warning', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    reply = () => json({ ok: true, data: answer({ select: 2 }) });
    const grid = fakeGrid({ dataSource: {} });
    grid.grid.ids = ['a', 'b', 'c'];
    Object.defineProperty(grid.api.state, 'rows', {
      get() {
        throw new TypeError('moved');
      },
    });
    await resolver({ apiRef: { current: grid.api } })('q', '[]');
    await ticks();
    expect(grid.grid.selected).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(
      'could not be read or changed (state.rows.loading)',
    );
    warn.mockRestore();
    fetch.mockRestore();
  });

  test('with the props there, no warning, and the answer adapted to its grouping mode', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const grid = fakeGrid({ rowGroupingColumnMode: 'multiple' });
    reply = () =>
      json({
        ok: true,
        data: answer({
          grouping: [{ column: 'country' }],
          sorting: [{ column: 'country', direction: 'desc' }],
        }),
      });
    const result = await resolver({ apiRef: { current: grid.api } })('q', '[]');
    expect(bodyOf().grid).toBeDefined();
    expect(result.sorting).toEqual([
      { column: '__row_group_by_columns_group_country__', direction: 'desc' },
    ]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    fetch.mockRestore();
  });
});

describe('the one warning', () => {
  const failing = (grid: ReturnType<typeof fakeGrid>, key: 'chartsIntegration' | 'sorting') => {
    const error = new Error(`${key} moved`);
    Object.defineProperty(grid.api.state, key, {
      get() {
        throw error;
      },
    });
    return error;
  };

  test('belongs to the question that met the first failure, not the one that finished first', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    reply = async (index) => {
      if (index === 0) await gate;
      return json({ ok: true, data: answer() });
    };
    const first = fakeGrid();
    const chartError = failing(first, 'chartsIntegration');
    const apiRef: { current: GridApi | null } = { current: first.api };
    const onPrompt = resolver({ apiRef });
    const asked = onPrompt('one', '[]');
    await ticks();
    const second = fakeGrid();
    const sortingError = failing(second, 'sorting');
    apiRef.current = second.api;
    await onPrompt('two', '[]');
    await ticks();
    // The second question's own part: one short line, carrying its error.
    expect(warn.mock.calls).toEqual([
      [
        '@gridsay/mui-x-data-grid: state.sorting.sortModel could not be read or changed; skipped.',
        sortingError,
      ],
    ]);
    release();
    await asked;
    await ticks();
    expect(warn).toHaveBeenCalledTimes(2);
    const [message, ...thrown] = warn.mock.calls[1] ?? [];
    expect(String(message)).toContain('(state.chartsIntegration.activeChartId)');
    expect(thrown).toEqual([chartError]);
    expect(thrown).not.toContain(sortingError);
    warn.mockRestore();
    fetch.mockRestore();
  });

  test('is not lost when the question then fails', async () => {
    const fetch = stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const grid = fakeGrid();
    const chartError = failing(grid, 'chartsIntegration');
    await expect(resolver({ apiRef: { current: grid.api } })('q', '[]')).rejects.toMatchObject({
      code: CONNECTION_FAILED_CODE,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.slice(1)).toEqual([chartError]);
    warn.mockRestore();
    fetch.mockRestore();
  });

  test('a sort entry whose field moved: the view is left out, the question goes ahead', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const grid = fakeGrid();
    grid.api.state.sorting.sortModel = [{ sort: 'asc' } as never];
    await expect(resolver({ apiRef: { current: grid.api } })('q', '[]')).resolves.toMatchObject({
      conversationId: 'c1',
    });
    expect(bodyOf().grid?.state).toBeUndefined();
    await ticks();
    expect(String(warn.mock.calls[0]?.[0])).toContain('(state.sorting.sortModel)');
    expect(warn.mock.calls[0]?.[1]).toBeInstanceOf(TypeError);
    warn.mockRestore();
    fetch.mockRestore();
  });
});

describe('the grid changing or failing around an answer', () => {
  const gated = () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { gate, release };
  };
  const rootPropsOf = (api: GridApi) => {
    const symbol = Object.getOwnPropertySymbols(api)[0] as symbol;
    return (Reflect.get(api, symbol) as { rootProps: Record<string, unknown> }).rootProps;
  };
  const grouped = answer({
    grouping: [{ column: 'country' }],
    sorting: [{ column: 'country', direction: 'desc' }],
  });

  test('onPivotActiveChange throwing after pivot mode is off: the answer lands after the restore', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    reply = () => json({ ok: true, data: grouped });
    const grid = fakeGrid();
    grid.api.state.pivoting.active = true;
    const thrown = new Error('onPivotActiveChange failed');
    const leave = grid.api.setPivotActive;
    grid.api.setPivotActive = (active) => {
      leave(active);
      throw thrown;
    };
    let restored = false;
    const emit = grid.grid.emitRowsSet;
    grid.grid.emitRowsSet = () => {
      restored = true;
      emit();
    };
    const result = await resolver({ apiRef: { current: grid.api } })('q', '[]');
    // Returned only after the grid's restore, so the restore cannot erase the answer.
    expect(restored).toBe(true);
    expect(result.sorting).toEqual([
      { column: '__row_group_by_columns_group__', direction: 'desc' },
    ]);
    await ticks();
    expect(warn.mock.calls[0]?.slice(1)).toEqual([thrown]);
    warn.mockRestore();
    fetch.mockRestore();
  });

  test('a filter value with no text form is left out, and the question goes ahead', async () => {
    const fetch = mockFetch();
    const grid = fakeGrid();
    grid.api.state.filter.filterModel.items = [
      { field: 'tags', operator: 'isAnyOf', value: [Object.create(null)] },
      { field: 'country', operator: 'equals', value: 'Germany' },
    ];
    await expect(resolver({ apiRef: { current: grid.api } })('q', '[]')).resolves.toMatchObject({
      conversationId: 'c1',
    });
    expect(bodyOf().grid?.state?.filters).toEqual([
      { column: 'country', operator: 'equals', value: 'Germany' },
    ]);
    fetch.mockRestore();
  });

  test('a data source whose rows never announce themselves: no selection at the timeout', async () => {
    vi.useFakeTimers();
    const fetch = mockFetch();
    reply = () => json({ ok: true, data: answer({ select: 2 }) });
    const grid = fakeGrid({ dataSource: {} });
    grid.grid.ids = ['old-a', 'old-b'];
    grid.api.state.rows.loading = true;
    void resolver({ apiRef: { current: grid.api } })('q', '[]');
    await vi.advanceTimersByTimeAsync(10);
    // Loading cleared without rowsSet: the rows on the grid may still be the old page's.
    grid.api.state.rows.loading = false;
    await vi.advanceTimersByTimeAsync(16_000);
    expect(grid.grid.selected).toBeUndefined();
    vi.useRealTimers();
    fetch.mockRestore();
  });

  test('settings changed while the question was out: the answer follows the grid as it is now', async () => {
    const fetch = mockFetch();
    const { gate, release } = gated();
    reply = async () => {
      await gate;
      return json({ ok: true, data: grouped });
    };
    const grid = fakeGrid();
    const asked = resolver({ apiRef: { current: grid.api } })('q', '[]');
    await ticks();
    rootPropsOf(grid.api).rowGroupingColumnMode = 'multiple';
    release();
    expect((await asked).sorting).toEqual([
      { column: '__row_group_by_columns_group_country__', direction: 'desc' },
    ]);
    fetch.mockRestore();
  });

  test('a setting in a shape the tested grid never gives is a failure, not a guess', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    reply = () => json({ ok: true, data: answer({ select: 2 }) });
    const grid = fakeGrid({ rowSelection: { enabled: false } });
    grid.grid.ids = ['a', 'b', 'c'];
    await resolver({ apiRef: { current: grid.api } })('q', '[]');
    await ticks();
    expect(grid.grid.selected).toBeUndefined();
    expect(String(warn.mock.calls[0]?.[0])).toContain('rootProps.rowSelection');
    warn.mockRestore();
    fetch.mockRestore();
  });

  test("a late answer for an unmounted grid settles as from the grid's own resolver, without the helper's steps", async () => {
    const fetch = mockFetch();
    const { gate, release } = gated();
    reply = async (index) => {
      if (index === 0) {
        await gate;
        return json({ ok: true, data: answer({ grouping: [{ column: 'country' }] }) });
      }
      return json({ ok: true, data: answer() });
    };
    // Controlled grouping state, shared by both mounts: the grid applies a resolved answer to it
    // through its own change callback, as MUI does with `onRowGroupingModelChange`.
    const shared = { grouping: [] as string[] };
    const applied = (asked: Promise<PromptData>) =>
      asked.then((data) => {
        shared.grouping = data.grouping.map((g) => g.column);
      });
    const first = fakeGrid();
    const apiRef: { current: GridApi | null } = { current: first.api };
    const onPrompt = resolver({ apiRef });
    const late = applied(onPrompt('group by country', '[]'));
    await ticks();
    first.grid.unmount();
    apiRef.current = fakeGrid().api;
    await applied(onPrompt('show everything', '[]'));
    expect(shared.grouping).toEqual([]);
    release();
    // Settled with the answer as the server sent it: what the grid does with it is the grid's.
    await late;
    expect(shared.grouping).toEqual(['country']);
    expect(first.grid.pivotChanges).toEqual([]);
    expect(first.grid.listenerCount()).toBe(0);
    fetch.mockRestore();
  });

  test('a question that waited in line for a grid unmounted meanwhile is sent, settles, and reads nothing of it', async () => {
    const fetch = mockFetch();
    const { gate, release } = gated();
    reply = async (index) => {
      if (index === 0) await gate;
      return json({ ok: true, data: answer() });
    };
    const grid = fakeGrid();
    let reads = 0;
    const columns = grid.api.getAllColumns;
    grid.api.getAllColumns = () => {
      reads += 1;
      return columns();
    };
    const apiRef: { current: GridApi | null } = { current: grid.api };
    const onPrompt = resolver({ apiRef });
    const first = onPrompt('one', '[]');
    const second = onPrompt('two', '[]');
    await ticks();
    grid.grid.unmount();
    release();
    await expect(first).resolves.toMatchObject({ conversationId: 'c1' });
    await expect(second).resolves.toMatchObject({ conversationId: 'c1' });
    expect(grid.grid.listenerCount()).toBe(0);
    // Sent as from the grid's own resolver: the detached grid is not read again.
    expect(reads).toBe(1);
    expect(sent).toHaveLength(2);
    expect(bodyOf(1).grid).toBeUndefined();
    fetch.mockRestore();
  });

  test('two questions on successive grids failing on the same part: the first keeps its warning', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { gate, release } = gated();
    reply = async (index) => {
      if (index === 0) await gate;
      return json({ ok: true, data: answer() });
    };
    const failing = (grid: ReturnType<typeof fakeGrid>) => {
      const error = new Error('chart state moved');
      Object.defineProperty(grid.api.state, 'chartsIntegration', {
        get() {
          throw error;
        },
      });
      return error;
    };
    const first = fakeGrid();
    const firstError = failing(first);
    const apiRef: { current: GridApi | null } = { current: first.api };
    const onPrompt = resolver({ apiRef });
    const asked = onPrompt('one', '[]');
    await ticks();
    first.grid.unmount();
    const second = fakeGrid();
    failing(second);
    apiRef.current = second.api;
    await onPrompt('two', '[]');
    release();
    await asked;
    await ticks();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.slice(1)).toEqual([firstError]);
    warn.mockRestore();
    fetch.mockRestore();
  });
});

describe('one question at a time per grid, whatever number of resolvers', () => {
  const configurations: [string, Partial<PromptResolverOptions>][] = [
    ['the same configuration', {}],
    ['another URL', { url: '/api/other' }],
    ['another token', { getToken: () => 'someone-else' }],
    ['another tenant header', { headers: { 'x-tenant': 't2' } }],
    ['another publishable key', { publishableKey: 'pk_two' }],
  ];
  const asked: [string, string | undefined, string | undefined][] = [
    ['no id', undefined, undefined],
    ['the first with an id', 'from-grid', undefined],
    ['both with ids', 'from-grid', 'also-from-grid'],
  ];

  test.each(
    configurations.flatMap(([name, change]) =>
      asked.map(([given, one, two]) => [name, given, change, one, two] as const),
    ),
  )(
    'two resolvers for one grid, %s, %s: every request carries exactly the id the grid gave',
    async (_, __, change, one, two) => {
      const fetch = mockFetch();
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      reply = async (index) => {
        if (index === 0) await gate;
        return json({ ok: true, data: answer({ conversationId: `issued-${index}` }) });
      };
      const grid = fakeGrid();
      const base = { headers: { 'x-tenant': 't1' }, getToken: () => 'me' };
      const first = resolver({ apiRef: { current: grid.api }, ...base })('one', '[]', one);
      const second = resolver({ apiRef: { current: grid.api }, ...base, ...change })(
        'two',
        '[]',
        two,
      );
      await ticks();
      // One question at a time per grid, whatever number of resolvers.
      expect(sent).toHaveLength(1);
      release();
      await Promise.all([first, second]);
      expect(sent.map((_, index) => bodyOf(index).conversationId)).toEqual([one, two]);
      fetch.mockRestore();
    },
  );
});

describe('bounds', () => {
  test('a question waits at most QUEUE_WAIT_MS for a stalled one before it, then is sent', async () => {
    vi.useFakeTimers();
    const fetch = mockFetch();
    reply = (index) =>
      index === 0 ? new Promise<Response>(() => {}) : json({ ok: true, data: answer() });
    const grid = fakeGrid();
    const onPrompt = resolver({ apiRef: { current: grid.api } });
    void onPrompt('stalls', '[]');
    const second = onPrompt('then this', '[]');
    expect(QUEUE_WAIT_MS).toBe(60_000);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(second).resolves.toMatchObject({ conversationId: 'c1' });
    expect(sent).toHaveLength(2);
    vi.useRealTimers();
    fetch.mockRestore();
  });

  test('no timer outlives the questions it bounds', async () => {
    vi.useFakeTimers();
    const fetch = mockFetch();
    const grid = fakeGrid();
    const onPrompt = resolver({ apiRef: { current: grid.api } });
    const both = Promise.all([onPrompt('one', '[]'), onPrompt('two', '[]')]);
    await vi.advanceTimersByTimeAsync(1_000);
    await both;
    expect(vi.getTimerCount()).toBe(0);
    fetch.mockRestore();
  });

  test('a grid unmounted while a question waits behind a stalled one is not kept alive', async () => {
    const fetch = mockFetch();
    let fail: (error: Error) => void = () => {};
    reply = (index) =>
      index === 0
        ? new Promise<Response>((_, reject) => {
            fail = reject;
          })
        : json({ ok: true, data: answer() });
    let grid: ReturnType<typeof fakeGrid> | null = fakeGrid();
    const alive = new WeakRef(grid.api);
    const apiRef: { current: GridApi | null } = { current: grid.api };
    const onPrompt = resolver({ apiRef });
    const first = onPrompt('stalls', '[]').catch(() => undefined);
    const second = onPrompt('waits behind it', '[]');
    await ticks();
    // Unmounted: MUI clears the ref, and nothing of the app holds the grid any more.
    grid.grid.unmount();
    apiRef.current = null;
    grid = null;
    await ticks();
    await collect();
    expect(alive.deref()).toBeUndefined();
    // Let both settle, so nothing of this test runs on after it.
    fail(new TypeError('Failed to fetch'));
    await Promise.all([first, second]);
    fetch.mockRestore();
  });

  test('an error that references the grid does not keep it alive while a request stalls', async () => {
    const fetch = mockFetch();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let fail: (error: Error) => void = () => {};
    reply = (index) =>
      index === 0
        ? new Promise<Response>((_, reject) => {
            fail = reject;
          })
        : json({ ok: true, data: answer() });
    let grid: ReturnType<typeof fakeGrid> | null = fakeGrid();
    const alive = ((api: GridApi) => {
      // A read that throws an error holding the grid's API, as a stack or a cause may.
      Object.defineProperty(api.state, 'chartsIntegration', {
        get() {
          throw Object.assign(new Error('chart state moved'), { grid: api });
        },
      });
      return new WeakRef(api);
    })(grid.api);
    const apiRef: { current: GridApi | null } = { current: grid.api };
    const onPrompt = resolver({ apiRef });
    const first = onPrompt('stalls', '[]').catch(() => undefined);
    const second = onPrompt('waits behind it', '[]');
    await ticks();
    grid.grid.unmount();
    apiRef.current = null;
    grid = null;
    await ticks();
    await collect();
    expect(alive.deref()).toBeUndefined();
    fail(new TypeError('Failed to fetch'));
    await Promise.all([first, second]);
    warn.mockRestore();
    fetch.mockRestore();
  });

  test('an error the grid threw is let go once logged, while the resolver lives on', async () => {
    const fetch = mockFetch();
    const original = console.warn;
    const thrown: WeakRef<object>[] = [];
    console.warn = (...args: unknown[]) => {
      for (const arg of args) if (arg instanceof Error) thrown.push(new WeakRef(arg));
    };
    const grid = fakeGrid();
    Object.defineProperty(grid.api.state, 'chartsIntegration', {
      get() {
        throw new Error('chart state moved');
      },
    });
    const onPrompt = resolver({ apiRef: { current: grid.api } });
    await onPrompt('q', '[]');
    await ticks();
    console.warn = original;
    expect(thrown.length).toBeGreaterThan(0);
    await ticks();
    await collect();
    expect(thrown.every((ref) => ref.deref() === undefined)).toBe(true);
    // The resolver is still in use.
    expect(typeof onPrompt).toBe('function');
    fetch.mockRestore();
  });
});

describe('a grid unmounted while a question is out', () => {
  test('is not touched: no leaving pivot mode, no selection; its answer comes back as it is', async () => {
    const fetch = mockFetch();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    reply = async () => {
      await gate;
      return json({ ok: true, data: answer({ select: 2 }) });
    };
    const grid = fakeGrid();
    grid.grid.ids = ['a', 'b', 'c'];
    grid.api.state.pivoting.active = true;
    const apiRef: { current: GridApi | null } = { current: grid.api };
    const asked = resolver({ apiRef })('q', '[]');
    await ticks();
    grid.grid.unmount();
    release();
    // As the grid's own resolver would give it: `select` untouched, for the grid to apply.
    await expect(asked).resolves.toMatchObject({ select: 2 });
    await ticks();
    expect(grid.grid.pivotChanges).toEqual([]);
    expect(grid.grid.selected).toBeUndefined();
    fetch.mockRestore();
  });

  test("a new grid's question neither waits for the old grid's reply nor joins its conversation", async () => {
    const fetch = mockFetch();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    reply = async (index) => {
      if (index === 0) await gate;
      return json({ ok: true, data: answer({ select: 2, conversationId: `conv-${index}` }) });
    };
    const old = fakeGrid();
    old.grid.ids = ['a', 'b', 'c'];
    const apiRef: { current: GridApi | null } = { current: old.api };
    const onPrompt = resolver({ apiRef });
    const first = onPrompt('one', '[]');
    await ticks();
    // The old grid unmounts with its question out, and a new one mounts on the same apiRef.
    old.grid.unmount();
    const replacement = fakeGrid();
    replacement.grid.ids = ['x', 'y', 'z'];
    apiRef.current = replacement.api;
    await expect(onPrompt('two', '[]')).resolves.toMatchObject({ conversationId: 'conv-1' });
    expect(sent).toHaveLength(2);
    expect(bodyOf(1).conversationId).toBeUndefined();
    release();
    await expect(first).resolves.toMatchObject({ conversationId: 'conv-0' });
    await ticks();
    // The helper's steps touch neither grid for the old reply.
    expect(old.grid.selected).toBeUndefined();
    expect(replacement.grid.selected).toEqual(['x', 'y']);
    fetch.mockRestore();
  });

  test('does not hold up the next question on a new grid', async () => {
    const fetch = mockFetch();
    reply = () => json({ ok: true, data: answer({ select: 2 }) });
    // A data source still loading: the helper would wait up to 15 s for rows before selecting.
    const old = fakeGrid({ dataSource: {} });
    old.api.state.rows.loading = true;
    const apiRef: { current: GridApi | null } = { current: old.api };
    const onPrompt = resolver({ apiRef });
    await onPrompt('one', '[]');
    // Unmounted while the helper is already waiting for the old grid's rows.
    await ticks();
    old.grid.unmount();
    const replacement = fakeGrid();
    replacement.grid.ids = ['a', 'b', 'c'];
    apiRef.current = replacement.api;
    const started = Date.now();
    await onPrompt('two', '[]');
    expect(Date.now() - started).toBeLessThan(500);
    expect(old.grid.selected).toBeUndefined();
    await ticks();
    expect(replacement.grid.selected).toEqual(['a', 'b']);
    fetch.mockRestore();
  });

  test('after the answer is back, the delayed selection is skipped', async () => {
    const fetch = mockFetch();
    reply = () => json({ ok: true, data: answer({ select: 2 }) });
    const grid = fakeGrid();
    grid.grid.ids = ['a', 'b', 'c'];
    const apiRef: { current: GridApi | null } = { current: grid.api };
    await resolver({ apiRef })('q', '[]');
    grid.grid.unmount();
    await ticks();
    expect(grid.grid.selected).toBeUndefined();
    // Still mounted, the same answer selects.
    const mounted = fakeGrid();
    mounted.grid.ids = ['a', 'b', 'c'];
    await resolver({ apiRef: { current: mounted.api } })('q', '[]');
    await ticks();
    expect(mounted.grid.selected).toEqual(['a', 'b']);
    fetch.mockRestore();
  });
});

test('a headers function that throws rejects with a GridsayError, never its own text', async () => {
  const fetch = mockFetch();
  const thrown = new Error('session store unavailable');
  const onPrompt = resolver({
    headers: () => {
      throw thrown;
    },
  });
  const error = await onPrompt('q', '[]').catch((caught: unknown) => caught);
  // The grid shows the rejection's message to the user as it is.
  expect(error).toBeInstanceOf(GridsayError);
  expect(error).toMatchObject({ message: INVALID_ANSWER, code: 'unexpected_error' });
  expect((error as GridsayError).message).not.toContain('session store');
  expect((error as GridsayError).cause).toBe(thrown);
  expect(sent).toHaveLength(0);
  fetch.mockRestore();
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
    CANNOT_APPLY_CODE: 'cannot_apply',
    UNAUTHENTICATED_USER_CODE: 'unauthenticated_user',
    CONNECTION_FAILED_CODE: 'connection_failed',
    NOT_JSON_CODE: 'not_json',
    INVALID_ANSWER_CODE: 'invalid_answer',
    UNEXPECTED_ERROR_CODE: 'unexpected_error',
  });
  for (const [name, code] of Object.entries(codes)) {
    expect(code).toMatch(/^[a-z]+(_[a-z]+)*$/);
    // Shared on purpose: "not signed in" is one code, whether the helper or the gateway finds it.
    if (name === 'UNAUTHENTICATED_USER_CODE') expect(GATEWAY).toContain(code);
    else expect(GATEWAY).not.toContain(code);
  }
});
