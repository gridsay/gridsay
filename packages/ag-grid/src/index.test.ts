import type { AgGridPromptData, AgGridPromptRequest } from '@gridsay/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as api from './index';
import {
  type AgGridApi,
  type AgGridAssistantOptions,
  CANNOT_APPLY_CODE,
  CONNECTION_FAILED,
  CONNECTION_FAILED_CODE,
  createAgGridAssistant,
  GridsayError,
  INVALID_ANSWER,
  INVALID_ANSWER_CODE,
  NO_SCHEMA,
  NO_SCHEMA_CODE,
  NO_STATE,
  NO_STATE_CODE,
  NOT_JSON,
  NOT_JSON_CODE,
  type StructuredSchemaParams,
  UNAUTHENTICATED_USER,
  UNAUTHENTICATED_USER_CODE,
  UNEXPECTED_ERROR_CODE,
} from './index';

const SCHEMA = { type: 'object', properties: { sort: { type: 'object' } } };

/** AG Grid 36.3.0: omitted sections reset unless ignored; a missing pivot retains its mode. */
function fakeGrid(
  initial: Record<string, unknown> = { sort: { sortModel: [] }, scroll: { top: 0 } },
) {
  const grid = {
    state: initial,
    schemaParams: [] as (StructuredSchemaParams | undefined)[],
    sets: [] as { state: Record<string, unknown>; ignore: string[] | undefined }[],
    schema: SCHEMA as unknown,
    failSetState: false,
    /** How many more sections setState writes before it throws: a grid that refuses partway. */
    acceptWrites: Number.POSITIVE_INFINITY,
    /** Sections setState refuses, after writing the ones before them. */
    refuses: (_key: string, _value: unknown) => false,
    /** The columns the grid has, and whether each may group and pivot. */
    columns: { plan: { rowGroup: true, pivot: true } } as Record<
      string,
      { rowGroup: boolean; pivot: boolean }
    >,
  };
  const api: AgGridApi = {
    getStructuredSchema: (params) => {
      grid.schemaParams.push(params);
      return grid.schema;
    },
    getState: () => grid.state,
    getColumn: (key) => {
      const column = grid.columns[key];
      return column
        ? { isAllowRowGroup: () => column.rowGroup, isAllowPivot: () => column.pivot }
        : null;
    },
    setState: (state, ignore) => {
      grid.sets.push({ state, ignore });
      if (grid.failSetState) throw new Error('bad state');
      const previousPivot = grid.state.pivot;
      for (const key of new Set([...Object.keys(grid.state), ...Object.keys(state)])) {
        if (ignore?.includes(key)) continue;
        const value = state[key];
        if (grid.acceptWrites-- <= 0 || grid.refuses(key, value))
          throw new Error('refused partway');
        if (value == null) delete grid.state[key];
        else grid.state[key] = structuredClone(value);
      }
      if (!ignore?.includes('pivot')) {
        const pivot = state.pivot;
        const mode =
          pivot && typeof pivot === 'object' && 'pivotMode' in pivot
            ? pivot.pivotMode
            : previousPivot &&
              typeof previousPivot === 'object' &&
              'pivotMode' in previousPivot &&
              previousPivot.pivotMode;
        if (!mode) delete grid.state.pivot;
        else if (pivot == null) grid.state.pivot = { pivotMode: true, pivotColIds: [] };
      }
    },
  };
  return Object.assign(grid, { api });
}

const answer = (patch: Partial<AgGridPromptData> = {}): AgGridPromptData => ({
  gridState: { sort: { sortModel: [{ colId: 'price', sort: 'desc' }] } },
  propertiesToIgnore: ['scroll'],
  explanation: 'Sorted by price, highest first.',
  conversationId: 'c1',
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

const bodyOf = (index = 0): AgGridPromptRequest => JSON.parse(String(sent[index]?.init.body));
const headersOf = (index = 0) => new Headers(sent[index]?.init.headers);
const ticks = () => new Promise((resolve) => setTimeout(resolve, 10));
const setup = (options: Partial<AgGridAssistantOptions> = {}, grid = fakeGrid()) => ({
  grid,
  ...createAgGridAssistant(grid.api, { url: '/api/ag-grid', ...options }),
});

afterEach(() => {
  reply = () => json({ ok: true, data: answer() });
});

describe('request', () => {
  test('posts the schema, the state and the question, and sends no conversation at first', async () => {
    const fetch = mockFetch();
    const { ask } = setup();
    await ask('most expensive first');
    expect(sent[0]?.url).toBe('/api/ag-grid');
    expect(sent[0]?.init.method).toBe('POST');
    expect(headersOf().get('content-type')).toBe('application/json');
    expect(bodyOf()).toEqual({
      query: 'most expensive first',
      schema: SCHEMA,
      state: { sort: { sortModel: [] }, scroll: { top: 0 } },
      options: {},
    });
    fetch.mockRestore();
  });

  test('passes the schema options to getStructuredSchema', async () => {
    const fetch = mockFetch();
    const params: StructuredSchemaParams = {
      exclude: ['pivot'],
      columns: { country: { description: 'Where the order ships', includeSetValues: true } },
    };
    const { ask, grid } = setup({ schema: params });
    await ask('q');
    expect(grid.schemaParams).toEqual([params]);
    fetch.mockRestore();
  });

  test('sends the options of the stock resolver', async () => {
    const fetch = mockFetch();
    const { ask } = setup({
      additionalContext: 'Prices are in EUR',
      privateMode: true,
      referenceId: 'u1',
    });
    await ask('q');
    expect(bodyOf().options).toEqual({
      additionalContext: 'Prices are in EUR',
      privateMode: true,
      metadata: { referenceId: 'u1' },
    });
    fetch.mockRestore();
  });

  test('reads the schema and the state again for every question', async () => {
    const fetch = mockFetch();
    const { ask, grid } = setup();
    await ask('one');
    await ask('two');
    expect(grid.schemaParams).toHaveLength(2);
    expect(bodyOf(1).state).toEqual({
      sort: { sortModel: [{ colId: 'price', sort: 'desc' }] },
      scroll: { top: 0 },
    });
    fetch.mockRestore();
  });

  test('carries the conversation id into the next question', async () => {
    const fetch = mockFetch();
    const { ask } = setup();
    await ask('one');
    await ask('two');
    expect(bodyOf(0).conversationId).toBeUndefined();
    expect(bodyOf(1).conversationId).toBe('c1');
    fetch.mockRestore();
  });
});

describe('pivot mode', () => {
  const section = (ids: string[]) => ({
    type: ['object', 'null'],
    properties: { groupColIds: { type: 'array', items: { enum: ids } } },
  });
  const outside = {
    type: 'object',
    required: ['sort', 'pivot', 'rowGroup'],
    properties: { sort: { type: 'object' }, pivot: section(['plan']), rowGroup: section(['plan']) },
  };
  // AG Grid 36.3.0 in pivot mode with enablePivot and enableRowGroup set per column.
  const inside = {
    type: 'object',
    required: ['sort'],
    properties: { sort: { type: 'object', description: 'pivot result columns' } },
  };
  const pivoted = () => ({ pivot: { pivotMode: true, pivotColIds: ['plan'] } });

  test('sends the pivot and row-group sections read before pivot mode, so it can be left', async () => {
    const fetch = mockFetch();
    const { ask, grid } = setup();
    grid.schema = outside;
    await ask('split by plan');
    grid.schema = inside;
    grid.state = pivoted();
    await ask('turn the pivot off');
    expect(bodyOf(1).schema).toEqual({
      type: 'object',
      required: ['sort', 'pivot', 'rowGroup'],
      properties: {
        sort: { type: 'object', description: 'pivot result columns' },
        pivot: outside.properties.pivot,
        rowGroup: outside.properties.rowGroup,
      },
    });
    fetch.mockRestore();
  });

  test('replaces the sections AG builds from the pivot result columns', async () => {
    const fetch = mockFetch();
    const { ask, grid } = setup();
    grid.schema = outside;
    await ask('one');
    grid.schema = {
      ...inside,
      required: ['sort', 'pivot'],
      properties: { ...inside.properties, pivot: section(['pivot_plan_Pro_revenue']) },
    };
    grid.state = pivoted();
    await ask('two');
    expect(bodyOf(1).schema).toMatchObject({
      required: ['sort', 'pivot', 'rowGroup'],
      properties: { pivot: outside.properties.pivot, rowGroup: outside.properties.rowGroup },
    });
    fetch.mockRestore();
  });

  test("sends the grid's own schema outside pivot mode, and in it when nothing was read before", async () => {
    const fetch = mockFetch();
    const { ask, grid } = setup();
    grid.schema = inside;
    grid.state = pivoted();
    await ask('one');
    expect(bodyOf(0).schema).toEqual(inside);
    grid.schema = outside;
    grid.state = {};
    await ask('two');
    expect(bodyOf(1).schema).toEqual(outside);
    fetch.mockRestore();
  });

  test('names only the columns the grid has now and that still allow grouping or pivoting', async () => {
    const fetch = mockFetch();
    const { ask, grid } = setup();
    const lists = {
      ...outside,
      properties: {
        ...outside.properties,
        pivot: {
          type: ['object', 'null'],
          properties: {
            pivotColIds: { type: 'array', items: { enum: ['owner', 'plan', 'region'] } },
          },
        },
        rowGroup: section(['owner', 'plan', 'region']),
      },
    };
    grid.columns = {
      owner: { rowGroup: true, pivot: true },
      plan: { rowGroup: true, pivot: true },
      region: { rowGroup: true, pivot: true },
    };
    grid.schema = lists;
    await ask('one');
    // In pivot mode region is removed, plan may no longer group and owner may no longer pivot.
    grid.columns = {
      owner: { rowGroup: true, pivot: false },
      plan: { rowGroup: false, pivot: true },
    };
    grid.schema = inside;
    grid.state = pivoted();
    await ask('two');
    expect(bodyOf(1).schema).toMatchObject({
      properties: {
        pivot: { properties: { pivotColIds: { items: { enum: ['plan'] } } } },
        rowGroup: { properties: { groupColIds: { items: { enum: ['owner'] } } } },
      },
    });
    // With none left, only an empty list fits, which still turns the pivot off.
    grid.columns = {};
    grid.state = pivoted();
    await ask('three');
    expect(bodyOf(2).schema).toMatchObject({
      properties: {
        pivot: { properties: { pivotColIds: { type: 'array', items: {}, maxItems: 0 } } },
        rowGroup: { properties: { groupColIds: { type: 'array', items: {}, maxItems: 0 } } },
      },
    });
    fetch.mockRestore();
  });

  test('never adds a section the schema options left out', async () => {
    const fetch = mockFetch();
    const { ask, grid } = setup({ schema: { exclude: ['pivot', 'rowGroup'] } });
    grid.schema = SCHEMA;
    await ask('one');
    grid.state = pivoted();
    await ask('two');
    expect(bodyOf(1).schema).toEqual({ ...SCHEMA, required: [] });
    fetch.mockRestore();
  });
});

describe('authentication', () => {
  test('sends a publishable key, a token, and your headers', async () => {
    const fetch = mockFetch();
    const { ask } = setup({
      publishableKey: 'pk_test',
      getToken: async () => 'tok',
      headers: () => ({ 'x-tenant': 't1' }),
    });
    await ask('q');
    expect(headersOf().get('x-api-key')).toBe('pk_test');
    expect(headersOf().get('authorization')).toBe('Bearer tok');
    expect(headersOf().get('x-tenant')).toBe('t1');
    fetch.mockRestore();
  });

  test.each([
    ['returns nothing', () => ''],
    // As auth libraries return it for a signed-out user: must compile, and is refused the same way.
    ['resolves to null', async (): Promise<string | null> => null],
    ['returns undefined', () => undefined],
    [
      'throws',
      () => {
        throw new Error('expired');
      },
    ],
  ])('asks to sign in, sending nothing, when getToken %s', async (_, getToken) => {
    const fetch = mockFetch();
    const { ask } = setup({ getToken });
    await expect(ask('q')).rejects.toMatchObject({
      message: UNAUTHENTICATED_USER,
      code: UNAUTHENTICATED_USER_CODE,
    });
    expect(sent).toHaveLength(0);
    fetch.mockRestore();
  });
});

test('the fake resets omitted sections and preserves only ignored ones', () => {
  const grid = fakeGrid({
    filter: { filterModel: { country: 'DE' } },
    rowGroup: { groupColIds: ['country'] },
    scroll: { top: 10 },
  });
  grid.api.setState({ sort: { sortModel: [] } }, ['scroll']);
  expect(grid.state).toEqual({ sort: { sortModel: [] }, scroll: { top: 10 } });
});

describe('answer', () => {
  test('applies it with the properties to ignore and resolves with the explanation', async () => {
    const fetch = mockFetch();
    const { ask, grid } = setup();
    await expect(ask('q')).resolves.toEqual({ explanation: 'Sorted by price, highest first.' });
    expect(grid.sets).toEqual([
      {
        state: { ...answer().gridState, pivot: { pivotMode: false, pivotColIds: [] } },
        ignore: ['scroll'],
      },
    ]);
    expect(grid.state.sort).toEqual({ sortModel: [{ colId: 'price', sort: 'desc' }] });
    fetch.mockRestore();
  });

  test('leaves the grid alone when everything is ignored, and tells why', async () => {
    const fetch = mockFetch();
    reply = () =>
      json({
        ok: true,
        data: answer({
          gridState: { sort: { sortModel: [] } },
          propertiesToIgnore: ['sort'],
          explanation: 'There is no revenue column.',
        }),
      });
    const { ask, grid } = setup();
    await expect(ask('q')).resolves.toEqual({ explanation: 'There is no revenue column.' });
    expect(grid.sets).toHaveLength(0);
    fetch.mockRestore();
  });
});

describe('module diagnostics', () => {
  test.each(['schema', 'state'] as const)(
    'names both modules when the %s is unavailable',
    async (missing) => {
      const fetch = mockFetch();
      const grid = fakeGrid();
      const api = {
        ...grid.api,
        ...(missing === 'schema'
          ? { getStructuredSchema: () => undefined }
          : { getState: () => undefined }),
      };
      await expect(
        createAgGridAssistant(api, { url: '/api/ag-grid' }).ask('q'),
      ).rejects.toMatchObject(
        missing === 'schema'
          ? { message: NO_SCHEMA, code: NO_SCHEMA_CODE }
          : { message: NO_STATE, code: NO_STATE_CODE },
      );
      try {
        await createAgGridAssistant(api, { url: '/api/ag-grid' }).ask('q');
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        if (error instanceof Error) {
          expect(error.message).toContain('AiToolkitModule');
          expect(error.message).toContain('GridStateModule');
        }
      }
      expect(sent).toHaveLength(0);
      fetch.mockRestore();
    },
  );
});

describe('errors', () => {
  test.each(['origin_not_allowed', 'a_code_this_helper_does_not_know'])(
    "a GridsayError that keeps the gateway's code %s, status and sentence",
    async (code) => {
      const fetch = mockFetch();
      reply = () => json({ ok: false, message: 'Not allowed here.', code, statusCode: 403 }, 403);
      const { ask, grid } = setup();
      const error = await ask('q').catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(GridsayError);
      expect(error).toMatchObject({ message: 'Not allowed here.', code, status: 403 });
      expect(grid.sets).toHaveLength(0);
      fetch.mockRestore();
    },
  );

  test('a failed connection', async () => {
    const fetch = stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    const { ask, grid } = setup();
    await expect(ask('q')).rejects.toMatchObject({
      message: CONNECTION_FAILED,
      code: CONNECTION_FAILED_CODE,
    });
    expect(grid.sets).toHaveLength(0);
    fetch.mockRestore();
  });

  test('a body that is not JSON', async () => {
    const fetch = mockFetch();
    reply = () => new Response('<html>', { status: 502 });
    await expect(setup().ask('q')).rejects.toMatchObject({
      message: NOT_JSON,
      code: NOT_JSON_CODE,
    });
    fetch.mockRestore();
  });

  test('the message of a failure envelope, as it is', async () => {
    const fetch = mockFetch();
    reply = () => json({ ok: false, message: 'You have used all your questions this month.' }, 429);
    await expect(setup().ask('q')).rejects.toThrow('You have used all your questions this month.');
    reply = () => json({ ok: false }, 500);
    await expect(setup().ask('q')).rejects.toThrow(INVALID_ANSWER);
    fetch.mockRestore();
  });

  test.each([
    ['no data', { ok: true }],
    ['a state that is not an object', { ok: true, data: answer({ gridState: [] as never }) }],
    [
      'ignore that is not a list of names',
      { ok: true, data: { ...answer(), propertiesToIgnore: [1] } },
    ],
    ['no explanation', { ok: true, data: { ...answer(), explanation: undefined } }],
  ])('an answer with %s leaves the grid as it was', async (_, body) => {
    const fetch = mockFetch();
    reply = () => json(body);
    const { ask, grid } = setup();
    await expect(ask('q')).rejects.toMatchObject({
      message: INVALID_ANSWER,
      code: INVALID_ANSWER_CODE,
    });
    expect(grid.sets).toHaveLength(0);
    fetch.mockRestore();
  });

  test('a grid without the AI Toolkit says so, and nothing is sent', async () => {
    const fetch = mockFetch();
    const grid = fakeGrid();
    grid.schema = undefined;
    await expect(setup({}, grid).ask('q')).rejects.toThrow(NO_SCHEMA);
    expect(sent).toHaveLength(0);
    fetch.mockRestore();
  });

  test('a grid that rejects the answer and its rollback keeps the snapshot for undo', async () => {
    const fetch = mockFetch();
    const { ask, undo, grid } = setup();
    grid.failSetState = true;
    await expect(ask('q')).rejects.toMatchObject({
      message: INVALID_ANSWER,
      code: CANNOT_APPLY_CODE,
    });
    expect(grid.sets).toHaveLength(2);
    expect(grid.sets[1]).toEqual({
      state: {
        sort: { sortModel: [] },
        scroll: { top: 0 },
        pivot: { pivotMode: false, pivotColIds: [] },
      },
      ignore: ['scroll'],
    });
    await expect(undo()).rejects.toMatchObject({ code: CANNOT_APPLY_CODE });
    grid.failSetState = false;
    expect(await undo()).toBe(true);
    fetch.mockRestore();
  });

  test('an error does not block the next question', async () => {
    const fetch = mockFetch();
    reply = (index) =>
      index === 0
        ? json({ ok: false, message: 'Slow down.' }, 429)
        : json({ ok: true, data: answer() });
    const { ask } = setup();
    await expect(ask('one')).rejects.toThrow('Slow down.');
    await expect(ask('two')).resolves.toEqual({
      explanation: 'Sorted by price, highest first.',
    });
    fetch.mockRestore();
  });
});

describe('partial writes: applying and undoing are best effort', () => {
  const INITIAL = { sort: { sortModel: [] }, scroll: { top: 0 } };
  const PARTLY = answer({
    gridState: { sort: { sortModel: [{ colId: 'price', sort: 'asc' }] }, filter: { f: 1 } },
  });

  test('a grid that refuses partway is put back when the rollback goes through', async () => {
    const fetch = mockFetch();
    reply = () => json({ ok: true, data: PARTLY });
    const { ask, undo, grid } = setup({}, fakeGrid(structuredClone(INITIAL)));
    // The answer's sort is written, then its filter refused; the rollback removes no filter.
    grid.refuses = (key, value) => key === 'filter' && value !== undefined;
    await expect(ask('q')).rejects.toMatchObject({ code: CANNOT_APPLY_CODE });
    expect(grid.state).toEqual(INITIAL);
    expect(await undo()).toBe(false);
    fetch.mockRestore();
  });

  test('when the rollback is refused too, part of the answer stays, and undo retries it', async () => {
    const fetch = mockFetch();
    reply = () => json({ ok: true, data: PARTLY });
    const { ask, undo, grid } = setup({}, fakeGrid(structuredClone(INITIAL)));
    grid.acceptWrites = 1;
    await expect(ask('q')).rejects.toMatchObject({ code: CANNOT_APPLY_CODE });
    expect(grid.state).toEqual({ ...INITIAL, sort: PARTLY.gridState.sort });
    grid.acceptWrites = Number.POSITIVE_INFINITY;
    expect(await undo()).toBe(true);
    expect(grid.state).toEqual(INITIAL);
    fetch.mockRestore();
  });

  test('an undo refused partway leaves part of the answer, keeps its snapshot and can be retried', async () => {
    const fetch = mockFetch();
    reply = () => json({ ok: true, data: PARTLY });
    const { ask, undo, grid } = setup({}, fakeGrid(structuredClone(INITIAL)));
    await ask('q');
    grid.acceptWrites = 1;
    await expect(undo()).rejects.toMatchObject({ code: CANNOT_APPLY_CODE });
    expect(grid.state).toEqual({ ...INITIAL, filter: { f: 1 } });
    grid.acceptWrites = Number.POSITIVE_INFINITY;
    expect(await undo()).toBe(true);
    expect(grid.state).toEqual(INITIAL);
    expect(await undo()).toBe(false);
    fetch.mockRestore();
  });
});

describe('unexpected failures', () => {
  test.each([
    [
      'reading the schema',
      (grid: ReturnType<typeof fakeGrid>) => {
        grid.api.getStructuredSchema = () => {
          throw new Error('boom');
        };
      },
    ],
    [
      'reading the state',
      (grid: ReturnType<typeof fakeGrid>) => {
        grid.api.getState = () => {
          throw new Error('boom');
        };
      },
    ],
    [
      'serialising the state',
      (grid: ReturnType<typeof fakeGrid>) => {
        grid.state = { sort: { size: 1n } };
      },
    ],
  ])(
    '%s throws: a GridsayError with unexpected_error and the cause, and nothing is sent',
    async (_, prepare) => {
      const fetch = mockFetch();
      const grid = fakeGrid();
      prepare(grid);
      const error = await setup({}, grid)
        .ask('q')
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(GridsayError);
      expect(error).toMatchObject({ message: INVALID_ANSWER, code: UNEXPECTED_ERROR_CODE });
      expect((error as Error).cause).toBeInstanceOf(Error);
      expect(sent).toHaveLength(0);
      fetch.mockRestore();
    },
  );
});

describe('one question at a time', () => {
  test('a second question waits for the first answer to be on the grid', async () => {
    const fetch = mockFetch();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    reply = async (index) => {
      if (index === 0) await gate;
      return json({ ok: true, data: answer({ conversationId: `c${index + 1}` }) });
    };
    const { ask } = setup();
    const first = ask('one');
    const second = ask('and then this');
    await ticks();
    expect(sent).toHaveLength(1);
    release();
    await Promise.all([first, second]);
    expect(sent).toHaveLength(2);
    expect(bodyOf(1).conversationId).toBe('c1');
    expect(bodyOf(1).state).toEqual({
      sort: { sortModel: [{ colId: 'price', sort: 'desc' }] },
      scroll: { top: 0 },
    });
    fetch.mockRestore();
  });
});

describe('undo', () => {
  test('waits behind an in-flight answer and runs before the next question', async () => {
    const fetch = mockFetch();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    reply = async (index) => {
      if (index === 1) await gate;
      return json({
        ok: true,
        data: answer({
          gridState: {
            sort: { sortModel: [{ colId: index === 0 ? 'price' : 'name', sort: 'asc' }] },
          },
        }),
      });
    };
    const { ask, undo, grid } = setup();
    await ask('one');
    const second = ask('two');
    await ticks();
    const undone = undo();
    const third = ask('three');
    release();
    await second;
    expect(await undone).toBe(true);
    await third;
    expect(bodyOf(2).state?.sort).toEqual({ sortModel: [{ colId: 'price', sort: 'asc' }] });
    expect(await undo()).toBe(true);
    expect(grid.state.sort).toEqual({ sortModel: [{ colId: 'price', sort: 'asc' }] });
    fetch.mockRestore();
  });

  test.each([undefined, null])(
    'turns pivot mode off for an answer with pivot %s, then restores it',
    async (pivot) => {
      const fetch = mockFetch();
      const initial = {
        pivot: { pivotMode: true, pivotColIds: ['country'] },
        sort: { sortModel: [] },
      };
      const { ask, undo, grid } = setup({}, fakeGrid(structuredClone(initial)));
      reply = () =>
        json({
          ok: true,
          data: answer({
            gridState: { sort: { sortModel: [] }, ...(pivot === null ? { pivot } : {}) },
          }),
        });
      await ask('leave pivot');
      expect(grid.state.pivot).toBeUndefined();
      expect(await undo()).toBe(true);
      expect(grid.state.pivot).toEqual(initial.pivot);
      fetch.mockRestore();
    },
  );

  test('undo leaves pivot mode when the saved state has no pivot section', async () => {
    const fetch = mockFetch();
    const { ask, undo, grid } = setup();
    reply = () =>
      json({
        ok: true,
        data: answer({ gridState: { pivot: { pivotMode: true, pivotColIds: ['country'] } } }),
      });
    await ask('pivot');
    expect(await undo()).toBe(true);
    expect(grid.state.pivot).toBeUndefined();
    fetch.mockRestore();
  });

  test('keeps pivot mode when pivot is ignored', async () => {
    const fetch = mockFetch();
    const pivot = { pivotMode: true, pivotColIds: ['country'] };
    const { ask, undo, grid } = setup({}, fakeGrid({ pivot }));
    reply = () => json({ ok: true, data: answer({ propertiesToIgnore: ['pivot'] }) });
    await ask('sort');
    expect(grid.state.pivot).toEqual(pivot);
    await undo();
    expect(grid.state.pivot).toEqual(pivot);
    fetch.mockRestore();
  });

  test('puts back what the last answer changed and nothing else', async () => {
    const fetch = mockFetch();
    const { ask, undo, grid } = setup();
    await ask('q');
    grid.state.scroll = { top: 400 };
    expect(await undo()).toBe(true);
    expect(grid.state).toEqual({ sort: { sortModel: [] }, scroll: { top: 400 } });
    expect(grid.sets.at(-1)?.ignore).toEqual(['scroll']);
    fetch.mockRestore();
  });

  test('has nothing to undo at first, and a second undo has nothing either', async () => {
    const fetch = mockFetch();
    const { ask, undo } = setup();
    expect(await undo()).toBe(false);
    await ask('q');
    expect(await undo()).toBe(true);
    expect(await undo()).toBe(false);
    fetch.mockRestore();
  });

  test('restores the state from before the last answer only', async () => {
    const fetch = mockFetch();
    reply = (index) =>
      json({
        ok: true,
        data: answer({
          gridState: {
            sort: { sortModel: [{ colId: index === 0 ? 'price' : 'name', sort: 'asc' }] },
          },
        }),
      });
    const { ask, undo, grid } = setup();
    await ask('one');
    await ask('two');
    await undo();
    expect(grid.state.sort).toEqual({ sortModel: [{ colId: 'price', sort: 'asc' }] });
    fetch.mockRestore();
  });

  test('after a failed question, puts back the last answer that was applied', async () => {
    const fetch = mockFetch();
    reply = (index) =>
      index === 0 ? json({ ok: true, data: answer() }) : json({ ok: false, message: 'No.' }, 502);
    const { ask, undo, grid } = setup();
    await ask('one');
    const pending = ask('two');
    const undone = undo();
    await expect(pending).rejects.toThrow('No.');
    expect(await undone).toBe(true);
    expect(grid.state.sort).toEqual({ sortModel: [] });
    fetch.mockRestore();
  });

  test('a grid that refuses the undo rejects with cannot_apply, and it can be undone again', async () => {
    const fetch = mockFetch();
    const { ask, undo, grid } = setup();
    await ask('q');
    grid.failSetState = true;
    const error = await undo().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({ message: INVALID_ANSWER, code: CANNOT_APPLY_CODE });
    expect((error as Error).cause).toEqual(new Error('bad state'));
    grid.failSetState = false;
    expect(await undo()).toBe(true);
    expect(grid.state.sort).toEqual({ sortModel: [] });
    fetch.mockRestore();
  });

  test('is not replaced by an answer that changed nothing', async () => {
    const fetch = mockFetch();
    reply = (index) =>
      index === 0
        ? json({ ok: true, data: answer() })
        : json({
            ok: true,
            data: answer({ propertiesToIgnore: ['sort'], gridState: { sort: {} } }),
          });
    const { ask, undo, grid } = setup();
    await ask('one');
    await ask('refused');
    expect(await undo()).toBe(true);
    expect(grid.state.sort).toEqual({ sortModel: [] });
    fetch.mockRestore();
  });
});

test('a headers function that throws rejects with a GridsayError, never its own text', async () => {
  const fetch = mockFetch();
  const thrown = new Error('session store unavailable');
  const { ask, grid } = setup({
    headers: () => {
      throw thrown;
    },
  });
  const error = await ask('q').catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(GridsayError);
  expect(error).toMatchObject({ message: INVALID_ANSWER, code: 'unexpected_error' });
  expect((error as GridsayError).cause).toBe(thrown);
  expect(sent).toHaveLength(0);
  expect(grid.sets).toHaveLength(0);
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
    UNAUTHENTICATED_USER_CODE: 'unauthenticated_user',
    CONNECTION_FAILED_CODE: 'connection_failed',
    NOT_JSON_CODE: 'not_json',
    INVALID_ANSWER_CODE: 'invalid_answer',
    UNEXPECTED_ERROR_CODE: 'unexpected_error',
    CANNOT_APPLY_CODE: 'cannot_apply',
    NO_SCHEMA_CODE: 'no_schema',
    NO_STATE_CODE: 'no_state',
  });
  for (const [name, code] of Object.entries(codes)) {
    expect(code).toMatch(/^[a-z]+(_[a-z]+)*$/);
    // Shared on purpose: "not signed in" is one code, whether the helper or the gateway finds it.
    if (name === 'UNAUTHENTICATED_USER_CODE') expect(GATEWAY).toContain(code);
    else expect(GATEWAY).not.toContain(code);
  }
});
