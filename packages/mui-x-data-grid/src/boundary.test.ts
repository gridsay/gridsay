/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import type { PromptData } from '@gridsay/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { gate, MEMBERS, type Member } from './boundary';
import type { GridApi } from './grid';
import { createPromptResolver } from './index';

/** Showing and hiding columns switched on, with the context MUI would post for these columns. */
const ON = { columnVisibility: true };
const CONTEXT = JSON.stringify([{ field: 'country' }, { field: 'amount' }, { field: 'status' }]);

/** Longer than any wait the helper starts (15 s for a data source's rows). */
const BOUND = 20_000;

type Mode = 'missing' | 'throws' | 'throws later';
/** `questions`: the questions (1-based) it applies to; left out, every question. */
type Fault = { member: Member; mode: Mode; questions?: number[] };
type Effect = 'pivotExit' | 'regroupSort' | 'select' | 'keepAggregation' | 'hide';
/** `pivot`: pivot mode on, a chart, grouping; `dataSource`: rows still loading. */
type Kind = 'pivot' | 'dataSource';

const CONTAINERS = new Set([
  'state',
  'state.filter',
  'state.sorting',
  'state.rowGrouping',
  'state.aggregation',
  'state.pivoting',
  'state.chartsIntegration',
  'state.rows',
  'state.columns',
]);
const FUNCTIONS = new Set<Member>([
  'getAllColumns',
  'getSortedRowIds',
  'getRowNode',
  'setRowSelectionModel',
  'setAggregationModel',
  'setPivotActive',
  'setColumnVisibilityModel',
  'subscribeEvent',
]);

/**
 * A grid behind a proxy: each listed member can be missing, throw on every use, or throw from its
 * second use on. Every member the helper touches is recorded, and any that is not listed.
 */
/**
 * Accesses that are not the helper's reads or writes: the connected check itself, and removing
 * its own listeners, the one thing it does on a grid that has left the document.
 */
const UNGATED = new Set(['rootElementRef', 'unsubscribe']);

function testGrid(kind: Kind, ...faults: Fault[]) {
  /** Every access to the grid, whether it went through the gate, and a detach at the Nth. */
  const access = {
    count: 0,
    detachAt: Number.POSITIVE_INFINITY,
    detachedAt: -1,
    outside: [] as string[],
    after: [] as string[],
    /** How many times each member was touched. */
    reads: new Map<string, number>(),
  };
  // The set-up below resets once before question 1.
  let question = -1;
  const active = (member: string) =>
    faults.find((f) => f.member === member && (!f.questions || f.questions.includes(question)));
  const fault = faults[0];
  const injected = new Error(`injected: ${fault?.member}`);
  const touched = new Set<string>();
  const unknown = new Set<string>();
  const uses = new Map<string, number>();
  const effects = { pivotExit: 0, select: 0, keepAggregation: 0, hide: 0 };
  const listeners = {
    rowsSet: new Set<() => void>(),
    aggregationModelChange: new Set<() => void>(),
  };
  const root = { isConnected: true };
  const rootElementRef: { current: { isConnected: boolean } | null } = { current: root };
  const detach = () => {
    rootElementRef.current = null;
    root.isConnected = false;
    access.detachedAt = access.count;
  };
  /** One access by the helper: it must be inside the gate, and none may follow a detach. */
  const note = (member: string) => {
    if (UNGATED.has(member)) return;
    access.reads.set(member, (access.reads.get(member) ?? 0) + 1);
    if (gate.depth === 0) access.outside.push(member);
    if (access.detachedAt >= 0) access.after.push(member);
    access.count += 1;
    if (access.count === access.detachAt) detach();
  };

  /** An object whose every own property read is noted as an access. */
  const watched = <T extends object>(name: string, target: T): T =>
    new Proxy(target, {
      get(object, key, receiver) {
        if (typeof key === 'string' && Object.hasOwn(object, key)) note(`${name}.${key}`);
        return Reflect.get(object, key, receiver);
      },
    });
  const emit = (event: keyof typeof listeners) => {
    for (const listener of [...listeners[event]]) listener();
  };
  const state = {
    filter: { filterModel: { items: [] as unknown[] }, filteredRowsLookup: {} },
    sorting: { sortModel: [] as unknown[] },
    rowGrouping: { model: [] as string[] },
    aggregation: { model: {} as Record<string, string> },
    pivoting: {
      active: false,
      model: { columns: [], rows: [], values: [] },
      initialColumns: new Map([
        ['country', {}],
        ['amount', {}],
        ['status', {}],
      ]),
    },
    chartsIntegration: { activeChartId: '' },
    rows: { loading: false },
    columns: { columnVisibilityModel: {} as Record<string, boolean> },
  };
  const reset = () => {
    question += 1;
    state.pivoting.active = kind === 'pivot';
    state.chartsIntegration.activeChartId = kind === 'pivot' ? 'chart' : '';
    state.rows.loading = kind === 'dataSource';
    state.aggregation.model = {};
    state.columns.columnVisibilityModel = {};
    for (const key of Object.keys(effects) as (keyof typeof effects)[]) effects[key] = 0;
  };
  reset();
  const rootProps: Record<string, unknown> = {
    disableColumnFilter: false,
    disableColumnSorting: false,
    disableRowGrouping: false,
    disableAggregation: false,
    disablePivoting: false,
    rowSelection: true,
    rowGroupingColumnMode: 'multiple',
    disableColumnSelector: false,
    ...(kind === 'dataSource' ? { dataSource: {} } : {}),
  };
  const base: Record<string, unknown> = {
    getAllColumns: () => [
      { field: 'country' },
      { field: 'amount' },
      // The app's own column definition: every property read, every option read and every call
      // is an access, through the same gate.
      watched('column', {
        field: 'status',
        type: 'singleSelect',
        filterable: true,
        valueOptions: watched('option', ['open', 'closed']),
        getOptionValue: (option: unknown) => {
          note('call getOptionValue');
          return option;
        },
        getOptionLabel: (option: unknown) => {
          note('call getOptionLabel');
          return String(option);
        },
      }),
    ],
    getSortedRowIds: () => ['a', 'b', 'c'],
    getRowNode: () => ({ type: 'leaf' }),
    setRowSelectionModel: () => {
      effects.select += 1;
    },
    setAggregationModel: (model: Record<string, string>) => {
      effects.keepAggregation += 1;
      state.aggregation.model = model;
    },
    setPivotActive: (active: boolean) => {
      effects.pivotExit += 1;
      state.pivoting.active = active;
      setTimeout(() => emit('rowsSet'), 5);
    },
    setColumnVisibilityModel: (model: Record<string, boolean>) => {
      effects.hide += 1;
      state.columns.columnVisibilityModel = model;
    },
    subscribeEvent: (event: keyof typeof listeners, handler: () => void) => {
      listeners[event].add(handler);
      if (event === 'rowsSet' && state.rows.loading) {
        setTimeout(() => {
          state.rows.loading = false;
          emit('rowsSet');
        }, 5);
      }
      if (event === 'aggregationModelChange') {
        // The charts integration writes back a stale model a render later.
        setTimeout(() => {
          state.aggregation.model = {};
          emit('aggregationModelChange');
        }, 5);
      }
      return () => listeners[event].delete(handler);
    },
  };

  const failsNow = (member: string) => {
    const count = (uses.get(member) ?? 0) + 1;
    uses.set(member, count);
    const now = active(member);
    return now?.mode === 'throws' || (now?.mode === 'throws later' && count >= 2);
  };
  const missing = (member: string) => active(member)?.mode === 'missing';
  const known = (member: string): member is Member =>
    (MEMBERS as readonly string[]).includes(member);

  const leaf = (member: Member, value: unknown) => {
    touched.add(member);
    if (!FUNCTIONS.has(member)) note(member);
    if (missing(member)) return undefined;
    if (!FUNCTIONS.has(member)) {
      if (failsNow(member)) throw injected;
      return value;
    }
    return (...args: unknown[]) => {
      note(member);
      if (failsNow(member)) throw injected;
      const result = (value as (...a: unknown[]) => unknown)(...args);
      // Objects the grid returns are part of the boundary: their members are listed and fail too.
      if (result !== null && typeof result === 'object' && !Array.isArray(result)) {
        return wrap(result, `${member}().`);
      }
      if (member !== 'subscribeEvent') return result;
      touched.add('unsubscribe');
      if (missing('unsubscribe')) return undefined;
      return () => {
        if (failsNow('unsubscribe')) throw injected;
        (result as () => void)();
      };
    };
  };

  function wrap(target: object, prefix: string): object {
    return new Proxy(target, {
      has(object, key) {
        const path = `${prefix}${String(key)}`;
        return known(path) && missing(path) ? false : Reflect.has(object, key);
      },
      get(object, key) {
        if (typeof key === 'symbol') return Reflect.get(object, key);
        const path = `${prefix}${key}`;
        const value: unknown = Reflect.get(object, key);
        if (CONTAINERS.has(path)) return wrap(value as object, `${path}.`);
        if (known(path)) return leaf(path, value);
        unknown.add(path);
        return value;
      },
    });
  }

  const privateKey = Symbol('mui.api_private');
  const target: Record<string | symbol, unknown> = { ...base, state, rootElementRef };
  if (!missing('privateApi')) target[privateKey] = { rootProps: wrap(rootProps, 'rootProps.') };
  const api = new Proxy(wrap(target, ''), {
    get(object, key, receiver) {
      if (key !== privateKey) return Reflect.get(object, key, receiver);
      touched.add('privateApi');
      note('privateApi');
      if (failsNow('privateApi')) throw injected;
      return target[privateKey];
    },
  }) as GridApi;
  const listening = () => listeners.rowsSet.size + listeners.aggregationModelChange.size;
  return { api, injected, touched, unknown, effects, reset, access, detach, listening };
}

const ANSWERS: Record<Kind, PromptData> = {
  pivot: {
    conversationId: 'c1',
    select: 2,
    filters: [],
    aggregation: { amount: 'sum' },
    sorting: [{ column: 'country', direction: 'desc' }],
    grouping: [{ column: 'country' }],
    pivoting: {},
    chart: { dimensions: ['country'], values: ['amount'] },
  },
  dataSource: {
    conversationId: 'c1',
    select: 2,
    filters: [],
    aggregation: {},
    sorting: [],
    grouping: [],
    pivoting: {},
    chart: null,
    hiddenColumns: ['amount'],
  },
};

type Outcome = { answer?: PromptData; error?: unknown };

/** Two questions (or `count`), each given the bound to settle; the effects are the last one's. */
async function run(kind: Kind, faults: Fault[] = [], count = 2) {
  const grid = testGrid(kind, ...faults);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ ok: true, data: ANSWERS[kind] }, { status: 201 }),
  );
  const onPrompt = createPromptResolver({ url: '/r', apiRef: { current: grid.api }, features: ON });
  const outcomes: (Outcome | undefined)[] = [];
  for (let index = 0; index < count; index += 1) {
    const question = `question ${index + 1}`;
    grid.reset();
    let outcome: Outcome | undefined;
    void onPrompt(question, CONTEXT).then(
      (answer) => {
        outcome = { answer };
      },
      (error: unknown) => {
        outcome = { error };
      },
    );
    await vi.advanceTimersByTimeAsync(BOUND);
    outcomes.push(outcome);
  }
  const last = outcomes.at(-1);
  const done: Record<Effect, boolean> = {
    pivotExit: grid.effects.pivotExit > 0,
    select: grid.effects.select > 0,
    keepAggregation: grid.effects.keepAggregation > 0,
    hide: grid.effects.hide > 0,
    regroupSort: last?.answer?.sorting[0]?.column === '__row_group_by_columns_group_country__',
  };
  return { grid, warnings: warn.mock.calls, outcomes, done };
}

const ALL: Effect[] = ['regroupSort', 'select', 'keepAggregation'];
/** Showing and hiding columns needs the settings and the view as the question saw them. */
const SETTINGS: Effect[] = [...ALL, 'hide'];
/** What must not happen once a member failed: the steps that depend on it. */
const DEPENDENTS: Partial<Record<Member, Effect[]>> = {
  privateApi: SETTINGS,
  getAllColumns: ['hide'],
  'rootProps.disableColumnFilter': SETTINGS,
  'rootProps.disableColumnSorting': SETTINGS,
  'rootProps.disableRowGrouping': SETTINGS,
  'rootProps.disableAggregation': SETTINGS,
  'rootProps.disablePivoting': SETTINGS,
  'rootProps.rowSelection': SETTINGS,
  'rootProps.rowGroupingColumnMode': SETTINGS,
  'rootProps.dataSource': SETTINGS,
  'rootProps.disableColumnSelector': ['hide'],
  'state.filter.filterModel': ['hide'],
  'state.sorting.sortModel': ['hide'],
  'state.rowGrouping.model': ['hide'],
  'state.pivoting.active': [...SETTINGS, 'pivotExit'],
  'state.columns.columnVisibilityModel': ['hide'],
  setColumnVisibilityModel: ['hide'],
  setPivotActive: ALL,
  subscribeEvent: [...ALL, 'pivotExit'],
  'state.rows.loading': ['select'],
  'state.filter.filteredRowsLookup': ['select'],
  getSortedRowIds: ['select'],
  getRowNode: ['select'],
  rootElementRef: [...SETTINGS, 'pivotExit'],
  'getRowNode().type': ['select'],
  setRowSelectionModel: ['select'],
  'state.chartsIntegration.activeChartId': ['keepAggregation'],
  'state.aggregation.model': ['keepAggregation', 'hide'],
  setAggregationModel: ['keepAggregation'],
};

/**
 * Failures met while showing or hiding columns for an answer (the dataSource grid's hides one):
 * the helper refuses that answer with cannot_apply rather than skip the step.
 */
const REFUSALS: [Member, Mode][] = [
  // The columns are read again before the change, to check none was removed or locked meanwhile.
  ['getAllColumns', 'throws later'],
  ['setColumnVisibilityModel', 'throws'],
  ['setColumnVisibilityModel', 'throws later'],
  ['state.columns.columnVisibilityModel', 'throws later'],
  ['state.pivoting.active', 'throws later'],
];
const refuses = (kind: Kind, member: Member, mode: Mode) =>
  kind === 'dataSource' && REFUSALS.some(([m, d]) => m === member && d === mode);

/** Every question settles with its answer, or, where `refused`, some with cannot_apply. */
function expectSettled(outcomes: (Outcome | undefined)[], refused: boolean) {
  for (const outcome of outcomes) {
    if (refused && outcome?.error) expect(outcome.error).toMatchObject({ code: 'cannot_apply' });
    else expect(outcome?.answer, String(outcome?.error)).toBeDefined();
  }
  if (refused) expect(outcomes.some((outcome) => outcome?.error)).toBe(true);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const controls = {} as Record<Kind, Set<string>>;

describe('a grid with nothing wrong', () => {
  test.each([
    ['pivot', ['pivotExit', 'regroupSort', 'select', 'keepAggregation']],
    ['dataSource', ['select', 'hide']],
  ] as const)(
    '%s: every step runs, no warning, no member outside the list',
    async (kind, steps) => {
      const { grid, warnings, outcomes, done } = await run(kind);
      expect(outcomes.every((outcome) => outcome?.answer)).toBe(true);
      for (const step of steps) expect(done[step], step).toBe(true);
      expect(warnings).toEqual([]);
      expect([...grid.unknown]).toEqual([]);
      controls[kind] = grid.touched;
    },
  );
});

const cases = (['pivot', 'dataSource'] as const).flatMap((kind) =>
  MEMBERS.flatMap((member) =>
    (['missing', 'throws', 'throws later'] as const).map((mode) => [kind, member, mode] as const),
  ),
);

describe('every member of the grid, failing', () => {
  test.each(cases)('%s grid, %s %s', async (kind, member, mode) => {
    // Members a grid of this kind never touches cannot fail there.
    const control = await run(kind);
    vi.restoreAllMocks();
    if (!control.grid.touched.has(member)) return;

    const { grid, warnings, outcomes, done } = await run(kind, [{ member, mode }]);
    expect([...grid.unknown]).toEqual([]);
    // Every question settles within the bound.
    expect(outcomes.every(Boolean)).toBe(true);

    if (member === 'rootProps.dataSource' && mode === 'missing') {
      // Optional: absent is "no data source", not a failure.
      expect(warnings).toEqual([]);
      return;
    }
    expectSettled(outcomes, refuses(kind, member, mode));
    expect(warnings).toHaveLength(1);
    const [message, ...thrown] = warnings[0] ?? [];
    expect(String(message)).toContain(member);
    expect(thrown.length).toBeGreaterThan(0);
    for (const error of thrown) expect(error).toBeInstanceOf(Error);
    if (mode !== 'missing') expect(thrown).toContain(grid.injected);
    for (const effect of DEPENDENTS[member] ?? []) expect(done[effect], effect).toBe(false);
  });
});

/** Fails on question 1 only, so the full warning is taken before the member under test fails. */
const OPENER: Member = 'state.rowGrouping.model';

describe('each part of the grid is reported once per resolver', () => {
  const later = (['pivot', 'dataSource'] as const).flatMap((kind) =>
    MEMBERS.filter((member) => member !== 'getAllColumns' && member !== OPENER).map(
      (member) => [kind, member] as const,
    ),
  );

  test.each(later)(
    '%s grid: %s failing on a later question prints one short line, then nothing',
    async (kind, member) => {
      const control = await run(kind);
      vi.restoreAllMocks();
      if (!control.grid.touched.has(member)) return;

      const { grid, warnings, outcomes } = await run(
        kind,
        [
          { member: OPENER, mode: 'throws', questions: [1] },
          { member, mode: 'throws', questions: [2, 3] },
        ],
        3,
      );
      expectSettled(outcomes, refuses(kind, member, 'throws'));
      // Question 1: the full warning. Question 2: one short line with its error. Question 3: nothing.
      expect(warnings).toHaveLength(2);
      expect(String(warnings[0]?.[0])).toContain(`(${OPENER})`);
      expect(warnings[1]).toEqual([
        `@gridsay/mui-x-data-grid: ${member} could not be read or changed; skipped.`,
        grid.injected,
      ]);
    },
  );
});

/** One question on a counting grid, which detaches at access `detachAt`. */
async function once(kind: Kind, detachAt: number, headersDetach = false) {
  const grid = testGrid(kind);
  grid.access.detachAt = detachAt;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  let body: { grid?: unknown } | undefined;
  let sentAfter = -1;
  let readsAtSend = new Map<string, number>();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    body = JSON.parse(String(init?.body));
    sentAfter = grid.access.count;
    readsAtSend = new Map(grid.access.reads);
    return Response.json({ ok: true, data: ANSWERS[kind] }, { status: 201 });
  });
  const onPrompt = createPromptResolver({
    url: '/r',
    apiRef: { current: grid.api },
    features: ON,
    // A `headers` function the grid detaches during, before it resolves.
    ...(headersDetach
      ? {
          headers: async () => {
            grid.detach();
            return {};
          },
        }
      : {}),
  });
  grid.reset();
  let outcome: Outcome | undefined;
  void onPrompt('q', CONTEXT).then(
    (answer) => {
      outcome = { answer };
    },
    (error: unknown) => {
      outcome = { error };
    },
  );
  await vi.advanceTimersByTimeAsync(BOUND);
  return {
    access: grid.access,
    readsAtSend,
    outcome,
    body,
    sentAfter,
    listening: grid.listening(),
  };
}

/** More than any question touches, so every access gets its turn; checked below. */
const MOST_ACCESSES = 120;

describe('every access goes through the one gate, and none follows a detach', () => {
  test.each(['pivot', 'dataSource'] as const)(
    '%s grid: every access is inside the gate',
    async (kind) => {
      const { access, outcome } = await once(kind, Number.POSITIVE_INFINITY);
      expect(access.outside).toEqual([]);
      expect(access.count).toBeGreaterThan(10);
      expect(access.count).toBeLessThan(MOST_ACCESSES);
      expect(outcome?.answer).toBeDefined();
    },
  );

  test.each(['pivot', 'dataSource'] as const)(
    "%s grid: the app's column is read once before the request, its functions called once per option",
    async (kind) => {
      // An answer that shows or hides columns reads the columns once more, as they are then.
      const { readsAtSend: reads } = await once(kind, Number.POSITIVE_INFINITY);
      const column = [...reads].filter(([member]) => /^(column|option)\./.test(member));
      expect(column.map(([member]) => member).sort()).toEqual(
        [
          'column.field',
          'column.filterOperators',
          'column.filterable',
          'column.getOptionLabel',
          'column.getOptionValue',
          'column.type',
          'column.valueOptions',
          'option.0',
          'option.1',
          'option.length',
        ].filter((member) => member !== 'column.filterOperators'),
      );
      for (const [member, count] of column) expect(count, member).toBe(1);
      expect(reads.get('call getOptionValue')).toBe(2);
      expect(reads.get('call getOptionLabel')).toBe(2);
    },
  );

  const turns = (['pivot', 'dataSource'] as const).flatMap((kind) =>
    Array.from({ length: MOST_ACCESSES }, (_, i) => [kind, i + 1] as const),
  );
  test.each(turns)('%s grid, detached at access %i', async (kind, turn) => {
    const control = await once(kind, Number.POSITIVE_INFINITY);
    vi.restoreAllMocks();
    if (turn > control.access.count) return;
    const { access, outcome, body, sentAfter, listening } = await once(kind, turn);
    expect(access.outside).toEqual([]);
    // Nothing of the grid is read or written once it is detached, but its listeners are removed.
    expect(access.after).toEqual([]);
    expect(listening).toBe(0);
    // The question goes out and settles as from the grid's own resolver.
    expect(outcome?.error).toBeUndefined();
    expect(outcome?.answer).toBeDefined();
    if (access.detachedAt >= 0 && access.detachedAt <= sentAfter) {
      expect(body?.grid).toBeUndefined();
    }
  });

  test.each(['pivot', 'dataSource'] as const)(
    '%s grid, detached while `headers()` is pending: no description, nothing touched after',
    async (kind) => {
      const { access, outcome, body } = await once(kind, Number.POSITIVE_INFINITY, true);
      expect(body?.grid).toBeUndefined();
      expect(access.after).toEqual([]);
      expect(outcome?.answer).toBeDefined();
    },
  );
});

describe('coverage', () => {
  test('the generated grids touch every listed member', () => {
    expect(new Set([...controls.pivot, ...controls.dataSource])).toEqual(new Set(MEMBERS));
  });
});

describe('the sources', () => {
  test('nothing outside the boundary touches the grid', () => {
    const dir = new URL('.', import.meta.url);
    const sources = readdirSync(dir).filter(
      (name) =>
        name.endsWith('.ts') &&
        !name.endsWith('.test.ts') &&
        !['boundary.ts', 'fake-grid.ts', 'snapshot-schema.ts'].includes(name),
    );
    expect(sources.length).toBeGreaterThan(3);
    const direct =
      /\bapi\s*\??\.|\.state\s*\??\.\s*(filter|sorting|rowGrouping|aggregation|pivoting|chartsIntegration|rows|columns)\b|getAllColumns|getSortedRowIds|getRowNode|setRowSelectionModel|setAggregationModel|setPivotActive|setColumnVisibilityModel|subscribeEvent|rootProps|api_private/;
    for (const name of sources) {
      const code = readFileSync(new URL(name, dir), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      // The type of what `apiRef` accepts lists the members; it calls none.
      const calls =
        name === 'grid.ts' ? code.replace(/export type GridApi = \{[\s\S]*?\n\};/, '') : code;
      expect(calls, name).not.toMatch(direct);
    }
  });
});
