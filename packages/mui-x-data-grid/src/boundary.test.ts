/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import type { PromptData } from '@gridsay/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MEMBERS, type Member } from './boundary';
import type { GridApi } from './grid';
import { createPromptResolver, GridsayError, UNEXPECTED_ERROR_CODE } from './index';

/** Longer than any wait the helper starts (15 s for a data source's rows). */
const BOUND = 20_000;

type Mode = 'missing' | 'throws' | 'throws later';
/** `questions`: the questions (1-based) it applies to; left out, every question. */
type Fault = { member: Member; mode: Mode; questions?: number[] };
type Effect = 'pivotExit' | 'regroupSort' | 'select' | 'keepAggregation';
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
]);
const FUNCTIONS = new Set<Member>([
  'getAllColumns',
  'getSortedRowIds',
  'getRowNode',
  'setRowSelectionModel',
  'setAggregationModel',
  'setPivotActive',
  'subscribeEvent',
]);

/**
 * A grid behind a proxy: each listed member can be missing, throw on every use, or throw from its
 * second use on. Every member the helper touches is recorded, and any that is not listed.
 */
function testGrid(kind: Kind, ...faults: Fault[]) {
  // The set-up below resets once before question 1.
  let question = -1;
  const active = (member: string) =>
    faults.find((f) => f.member === member && (!f.questions || f.questions.includes(question)));
  const fault = faults[0];
  const injected = new Error(`injected: ${fault?.member}`);
  const touched = new Set<string>();
  const unknown = new Set<string>();
  const uses = new Map<string, number>();
  const effects = { pivotExit: 0, select: 0, keepAggregation: 0 };
  const listeners = {
    rowsSet: new Set<() => void>(),
    aggregationModelChange: new Set<() => void>(),
    unmount: new Set<() => void>(),
    rootMount: new Set<() => void>(),
  };
  const root = { isConnected: true };
  const rootElementRef: { current: { isConnected: boolean } | null } = { current: root };
  /** Called before each use of a member: a test can make the grid go away at that point. */
  const at: { use?: (member: string, args: unknown[]) => void } = {};
  const emit = (event: keyof typeof listeners) => {
    for (const listener of [...listeners[event]]) listener();
  };
  const state = {
    filter: { filterModel: { items: [] as unknown[] }, filteredRowsLookup: {} },
    sorting: { sortModel: [] as unknown[] },
    rowGrouping: { model: [] as string[] },
    aggregation: { model: {} as Record<string, string> },
    pivoting: { active: false, model: { columns: [], rows: [], values: [] } },
    chartsIntegration: { activeChartId: '' },
    rows: { loading: false },
  };
  const reset = () => {
    question += 1;
    state.pivoting.active = kind === 'pivot';
    state.chartsIntegration.activeChartId = kind === 'pivot' ? 'chart' : '';
    state.rows.loading = kind === 'dataSource';
    state.aggregation.model = {};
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
    ...(kind === 'dataSource' ? { dataSource: {} } : {}),
  };
  const base: Record<string, unknown> = {
    getAllColumns: () => [{ field: 'country' }, { field: 'amount' }],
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
    if (missing(member)) return undefined;
    if (!FUNCTIONS.has(member)) {
      if (failsNow(member)) throw injected;
      return value;
    }
    return (...args: unknown[]) => {
      at.use?.(member, args);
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
      if (failsNow('privateApi')) throw injected;
      return target[privateKey];
    },
  }) as GridApi;
  const lifecycle = {
    /** As the grid does when React unmounts it: detaches its root, then publishes `unmount`. */
    unmount: () => {
      rootElementRef.current = null;
      root.isConnected = false;
      emit('unmount');
    },
    /** React 18's strict mode: `unmount` from the effect's cleanup; the root stays attached. */
    strictRemount18: () => emit('unmount'),
    /** React 19's strict mode: `unmount`, then the root attached again and `rootMount`. */
    strictRemount: () => {
      rootElementRef.current = null;
      emit('unmount');
      rootElementRef.current = root;
      emit('rootMount');
    },
    listenerCount: () => Object.values(listeners).reduce((sum, set) => sum + set.size, 0),
  };
  return { api, injected, touched, unknown, effects, reset, at, ...lifecycle };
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
  const onPrompt = createPromptResolver({ url: '/r', apiRef: { current: grid.api } });
  const outcomes: (Outcome | undefined)[] = [];
  for (let index = 0; index < count; index += 1) {
    const question = `question ${index + 1}`;
    grid.reset();
    let outcome: Outcome | undefined;
    void onPrompt(question, '[]').then(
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
    regroupSort: last?.answer?.sorting[0]?.column === '__row_group_by_columns_group_country__',
  };
  return { grid, warnings: warn.mock.calls, outcomes, done };
}

const ALL: Effect[] = ['regroupSort', 'select', 'keepAggregation'];
/** What must not happen once a member failed: the steps that depend on it. */
const DEPENDENTS: Partial<Record<Member, Effect[]>> = {
  privateApi: ALL,
  'rootProps.disableColumnFilter': ALL,
  'rootProps.disableColumnSorting': ALL,
  'rootProps.disableRowGrouping': ALL,
  'rootProps.disableAggregation': ALL,
  'rootProps.disablePivoting': ALL,
  'rootProps.rowSelection': ALL,
  'rootProps.rowGroupingColumnMode': ALL,
  'rootProps.dataSource': ALL,
  'state.pivoting.active': [...ALL, 'pivotExit'],
  setPivotActive: ALL,
  subscribeEvent: [...ALL, 'pivotExit'],
  'state.rows.loading': ['select'],
  'state.filter.filteredRowsLookup': ['select'],
  getSortedRowIds: ['select'],
  getRowNode: ['select'],
  'getRowNode().type': ['select'],
  setRowSelectionModel: ['select'],
  'state.chartsIntegration.activeChartId': ['keepAggregation'],
  'state.aggregation.model': ['keepAggregation'],
  setAggregationModel: ['keepAggregation'],
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const controls = {} as Record<Kind, Set<string>>;
/** Members the lifecycle cases touched: `rootElementRef` is read only once a grid unmounts. */
const lifecycleTouched = new Set<string>();

describe('a grid with nothing wrong', () => {
  test.each([
    ['pivot', ['pivotExit', 'regroupSort', 'select', 'keepAggregation']],
    ['dataSource', ['select']],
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

    if (member === 'getAllColumns') {
      // The one read that refuses a question: nothing can be described without the columns.
      const refused = mode === 'throws later' ? outcomes.slice(1) : outcomes;
      for (const outcome of refused) {
        expect(outcome?.error).toBeInstanceOf(GridsayError);
        expect(outcome?.error).toMatchObject({ code: UNEXPECTED_ERROR_CODE });
      }
      return;
    }
    if (member === 'rootProps.dataSource' && mode === 'missing') {
      // Optional: absent is "no data source", not a failure.
      expect(warnings).toEqual([]);
      return;
    }
    for (const outcome of outcomes) expect(outcome?.answer, String(outcome?.error)).toBeDefined();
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
      expect(outcomes.every((outcome) => outcome?.answer)).toBe(true);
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

type Point =
  | 'queued'
  | 'in flight'
  | 'on reply'
  | 'leaving pivot mode'
  | 'waiting for rows'
  | "keeping a chart's aggregation"
  | 'selecting the top rows';
type Variant =
  | 'unmount'
  | 'unmount, replacement mounted'
  | 'unmount, root unreadable'
  | 'ref object swapped'
  | 'strict-mode remount'
  | 'strict-mode remount (React 18)';

/**
 * Points before the answer goes to the grid: the question must then never settle. The chart's
 * listener is taken as the helper's own steps start, before the answer is handed over.
 */
const EARLY = new Set<Point>([
  'queued',
  'in flight',
  'on reply',
  'leaving pivot mode',
  "keeping a chart's aggregation",
]);
/** For the points after it: the step that must not happen once the grid is gone. */
const STEP: Partial<Record<Point, Effect>> = {
  'waiting for rows': 'select',
  "keeping a chart's aggregation": 'keepAggregation',
  'selecting the top rows': 'select',
};
const POINTS: [Kind, Point][] = [
  ['pivot', 'queued'],
  ['dataSource', 'queued'],
  ['pivot', 'in flight'],
  ['dataSource', 'in flight'],
  ['pivot', 'on reply'],
  ['dataSource', 'on reply'],
  ['pivot', 'leaving pivot mode'],
  ['dataSource', 'waiting for rows'],
  ['pivot', "keeping a chart's aggregation"],
  ['pivot', 'selecting the top rows'],
  ['dataSource', 'selecting the top rows'],
];
const VARIANTS: Variant[] = [
  'unmount',
  'unmount, replacement mounted',
  'unmount, root unreadable',
  'ref object swapped',
  'strict-mode remount',
  'strict-mode remount (React 18)',
];

/** A reply whose body is read at the point "on reply". */
class LateResponse extends Response {
  constructor(
    body: string,
    private readonly read: () => void,
  ) {
    super(body, { status: 201, headers: { 'content-type': 'application/json' } });
  }
  override async text() {
    this.read();
    return super.text();
  }
}

describe('the grid goes away during a question', () => {
  const cases = POINTS.flatMap(([kind, point]) =>
    VARIANTS.map((variant) => [kind, point, variant] as const),
  );

  test.each(cases)('%s grid, %s, %s', async (kind, point, variant) => {
    const faults: Fault[] =
      variant === 'unmount, root unreadable' ? [{ member: 'rootElementRef', mode: 'throws' }] : [];
    const grid = testGrid(kind, ...faults);
    const replacement = testGrid(kind);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const apiRef: { current: GridApi | null } = { current: grid.api };
    let gone = false;
    const goAway = () => {
      if (gone) return;
      gone = true;
      if (variant === 'ref object swapped') {
        // The grid stays mounted; only the ref object the resolver holds was cleared.
        apiRef.current = null;
        return;
      }
      if (variant === 'strict-mode remount') return grid.strictRemount();
      if (variant === 'strict-mode remount (React 18)') return grid.strictRemount18();
      grid.unmount();
      if (variant === 'unmount, replacement mounted') apiRef.current = replacement.api;
    };
    grid.at.use = (member, args) => {
      const trigger =
        (point === 'leaving pivot mode' && member === 'setPivotActive') ||
        (point === 'waiting for rows' && member === 'subscribeEvent' && args[0] === 'rowsSet') ||
        (point === "keeping a chart's aggregation" &&
          member === 'subscribeEvent' &&
          args[0] === 'aggregationModelChange') ||
        (point === 'selecting the top rows' && member === 'getSortedRowIds');
      if (trigger) goAway();
    };

    const signals: { query: string; signal: AbortSignal | undefined }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const query = String(JSON.parse(String(init?.body)).query);
      const signal = init?.signal ?? undefined;
      signals.push({ query, signal });
      const old = query !== 'replacement';
      if (old && signals.length === 1 && (point === 'in flight' || point === 'queued')) goAway();
      const data = old
        ? ANSWERS[kind]
        : { ...ANSWERS[kind], grouping: [], sorting: [], conversationId: 'c-new' };
      const body = JSON.stringify({ ok: true, data });
      return new Promise<Response>((resolve, reject) => {
        // The old grid's reply comes late, after the replacement's answer.
        const timer = setTimeout(
          () =>
            resolve(
              point === 'on reply' && old
                ? new LateResponse(body, goAway)
                : new Response(body, { status: 201 }),
            ),
          old ? 200 : 20,
        );
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('The request was aborted.', 'AbortError'));
        });
      });
    });

    // The customer's controlled state, shared by both grids: the grid writes an answer, or the
    // error it was given, into it through its own callbacks, as MUI does for a settled prompt.
    const shared = { grouping: [] as string[], conversations: [] as string[] };
    const ask = (question: string) => {
      const outcome = { settled: false };
      void createdResolver(question).then(
        (answer) => {
          outcome.settled = true;
          shared.grouping = answer.grouping.map((g) => g.column);
          shared.conversations.push(`${question}: applied`);
        },
        (error: Error) => {
          outcome.settled = true;
          shared.conversations.push(`${question}: ${error.message}`);
        },
      );
      return outcome;
    };
    const onPrompt = createPromptResolver({ url: '/r', apiRef });
    const createdResolver = (question: string) => onPrompt(question, '[]');

    grid.reset();
    replacement.reset();
    const subject = ask('one');
    const queued = point === 'queued' ? ask('two') : undefined;
    for (let ms = 0; ms < BOUND && !gone; ms += 1) await vi.advanceTimersByTimeAsync(1);
    expect(gone, 'the point was reached').toBe(true);
    const fresh = variant === 'unmount, replacement mounted' ? ask('replacement') : undefined;
    await vi.advanceTimersByTimeAsync(BOUND);
    for (const name of grid.touched) lifecycleTouched.add(name);

    expect([...grid.unknown]).toEqual([]);
    if (variant === 'ref object swapped' || variant.startsWith('strict-mode remount')) {
      // The same grid instance, still mounted: its answers apply as if nothing happened.
      expect(subject.settled).toBe(true);
      if (queued) expect(queued.settled).toBe(true);
      expect(grid.effects.select).toBeGreaterThan(0);
      expect(warn).not.toHaveBeenCalled();
      return;
    }
    const mine = (question: string) =>
      shared.conversations.filter((entry) => entry.startsWith(`${question}:`));
    if (EARLY.has(point)) {
      // Abandoned in silence: never settled, so nothing of it reaches any grid or any state.
      expect(subject.settled).toBe(false);
      expect(mine('one')).toEqual([]);
      if (point === 'in flight') expect(signals[0]?.signal?.aborted).toBe(true);
    } else {
      // Its answer was given while the grid was there.
      expect(mine('one')).toEqual(['one: applied']);
    }
    // The helper's steps after the grid left do not run.
    const step = STEP[point];
    if (step === 'select') expect(grid.effects.select).toBe(0);
    if (step === 'keepAggregation') expect(grid.effects.keepAggregation).toBe(0);
    if (queued) {
      expect(queued.settled).toBe(false);
      expect(mine('two')).toEqual([]);
      expect(signals.map((s) => s.query)).not.toContain('two');
    }
    if (fresh) {
      expect(fresh.settled).toBe(true);
      expect(shared.conversations.at(-1)).toBe('replacement: applied');
      expect(shared.grouping).toEqual([]);
      expect(replacement.effects.select).toBeGreaterThan(0);
    }
    if (variant === 'unmount, root unreadable') {
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]).toContain(grid.injected);
    } else {
      expect(warn).not.toHaveBeenCalled();
    }
    // Nothing is retained: no listener on the old grid, no timer anywhere.
    expect(grid.listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('coverage', () => {
  test('the generated grids touch every listed member', () => {
    expect(new Set([...controls.pivot, ...controls.dataSource, ...lifecycleTouched])).toEqual(
      new Set(MEMBERS),
    );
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
      /\bapi\s*\??\.|\.state\s*\??\.\s*(filter|sorting|rowGrouping|aggregation|pivoting|chartsIntegration|rows)\b|getAllColumns|getSortedRowIds|getRowNode|setRowSelectionModel|setAggregationModel|setPivotActive|subscribeEvent|rootProps|api_private/;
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
