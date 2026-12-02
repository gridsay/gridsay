import type { AgGridPromptData, AgGridPromptRequest } from '@gridsay/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  type AgGridApi,
  type AgGridAssistantOptions,
  CONNECTION_FAILED,
  createAgGridAssistant,
  GridsayError,
  INVALID_ANSWER,
  NO_SCHEMA,
  NOT_JSON,
  SIGN_IN,
  type StructuredSchemaParams,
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
  };
  const api: AgGridApi = {
    getStructuredSchema: (params) => {
      grid.schemaParams.push(params);
      return grid.schema;
    },
    getState: () => grid.state,
    setState: (state, ignore) => {
      grid.sets.push({ state, ignore });
      if (grid.failSetState) throw new Error('bad state');
      const previousPivot = grid.state.pivot;
      for (const key of new Set([...Object.keys(grid.state), ...Object.keys(state)])) {
        if (ignore?.includes(key)) continue;
        const value = state[key];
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
    [
      'throws',
      () => {
        throw new Error('expired');
      },
    ],
  ])('asks to sign in, sending nothing, when getToken %s', async (_, getToken) => {
    const fetch = mockFetch();
    const { ask } = setup({ getToken });
    await expect(ask('q')).rejects.toThrow(SIGN_IN);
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
    await expect(ask('q')).resolves.toBe('Sorted by price, highest first.');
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
    await expect(ask('q')).resolves.toBe('There is no revenue column.');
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
      await expect(createAgGridAssistant(api, { url: '/api/ag-grid' }).ask('q')).rejects.toThrow(
        missing === 'schema' ? 'schema' : 'state',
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
  test("a GridsayError that keeps the gateway's code and status", async () => {
    const fetch = mockFetch();
    reply = () =>
      json(
        { ok: false, message: 'Not allowed here.', code: 'origin_not_allowed', statusCode: 403 },
        403,
      );
    const error = await setup()
      .ask('q')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({ code: 'origin_not_allowed', status: 403 });
    fetch.mockRestore();
  });

  test('a failed connection', async () => {
    const fetch = stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    const { ask, grid } = setup();
    await expect(ask('q')).rejects.toThrow(CONNECTION_FAILED);
    expect(grid.sets).toHaveLength(0);
    fetch.mockRestore();
  });

  test('a body that is not JSON', async () => {
    const fetch = mockFetch();
    reply = () => new Response('<html>', { status: 502 });
    await expect(setup().ask('q')).rejects.toThrow(NOT_JSON);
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
    await expect(ask('q')).rejects.toThrow(INVALID_ANSWER);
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

  test('a grid that rejects the answer is put back as it was', async () => {
    const fetch = mockFetch();
    const { ask, undo, grid } = setup();
    grid.failSetState = true;
    await expect(ask('q')).rejects.toThrow(INVALID_ANSWER);
    expect(grid.sets).toHaveLength(2);
    expect(grid.sets[1]).toEqual({
      state: {
        sort: { sortModel: [] },
        scroll: { top: 0 },
        pivot: { pivotMode: false, pivotColIds: [] },
      },
      ignore: ['scroll'],
    });
    expect(await undo()).toBe(false);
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
    await expect(ask('two')).resolves.toBe('Sorted by price, highest first.');
    fetch.mockRestore();
  });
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
