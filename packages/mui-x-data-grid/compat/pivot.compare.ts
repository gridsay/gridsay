// Follow-up questions on a real, mounted MUI X Data Grid Premium in pivot mode, with hand-written
// answers: while pivoting, the grid shows every column with `groupable` and `aggregable` set to
// false; what the helper describes must be the app's own limits, so a question may still total a
// measure. By hand only, with the other comparisons (`pnpm --filter @gridsay/mui-x-data-grid
// compare`): it runs MUI X Premium.
import {
  DataGridPremium,
  type GridApiPremium,
  type GridColDef,
  type GridInitialState,
} from '@mui/x-data-grid-premium';
import { createElement as h, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPromptResolver } from '../src/index';

type Ref = RefObject<GridApiPremium | null>;
type Pivot = { rows: string[]; columns: { column: string; direction: string }[]; values: object[] };
type Body = {
  grid?: { columns?: unknown; state?: { pivoting?: Pivot; filters?: { column: string }[] } };
};

const rows = [
  {
    id: 1,
    country: 'Germany',
    status: 'Delivered',
    amount: 50,
    quantity: 2,
    paid: true,
    note: 'a',
  },
  { id: 2, country: 'France', status: 'Shipped', amount: 90, quantity: 1, paid: false, note: 'b' },
  { id: 3, country: 'Germany', status: 'Shipped', amount: 70, quantity: 3, paid: true, note: 'c' },
];
// `note` is the app's own: it cannot be totalled or grouped, in pivot mode or out of it.
const columns: GridColDef[] = [
  { field: 'country' },
  { field: 'status' },
  { field: 'amount', type: 'number' },
  { field: 'quantity', type: 'number' },
  { field: 'paid', type: 'boolean' },
  { field: 'note', aggregable: false, groupable: false },
];
const LIMITS = { note: { groupable: false, aggregable: false } };

const pivot = (across: [string, string], down: string, values: string[]): Pivot => ({
  rows: [down],
  columns: [{ column: across[0], direction: across[1] }],
  values: values.map((field) => ({ [field]: 'sum' })),
});
const PAID = [{ column: 'paid', operator: 'is', value: 'true' }];
const STEPS: [string, { pivoting: Pivot; filters?: typeof PAID }][] = [
  [
    'Show total amount by country, with statuses across the top.',
    { pivoting: pivot(['status', 'asc'], 'country', ['amount']) },
  ],
  [
    'Add total quantity beside amount.',
    { pivoting: pivot(['status', 'asc'], 'country', ['amount', 'quantity']) },
  ],
  [
    'Keep this table and show only paid orders.',
    { pivoting: pivot(['status', 'asc'], 'country', ['amount', 'quantity']), filters: PAID },
  ],
  [
    'Put the status headings in reverse alphabetical order.',
    { pivoting: pivot(['status', 'desc'], 'country', ['amount', 'quantity']), filters: PAID },
  ],
  [
    'Swap the axes and keep the paid-order amounts and quantities.',
    { pivoting: pivot(['country', 'asc'], 'status', ['amount', 'quantity']), filters: PAID },
  ],
];
const answerOf = (step: (typeof STEPS)[number][1]) => ({
  conversationId: 'c1',
  select: -1,
  filters: step.filters ?? [],
  aggregation: {},
  sorting: [],
  grouping: [],
  pivoting: step.pivoting,
  chart: null,
});

const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  // MUI's licence notice and React's warnings are not what is checked.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** Mounts a grid, answers each question with its step, and gives what each request carried. */
async function run(
  steps: typeof STEPS,
  initialState?: GridInitialState,
  /** Done on the mounted grid before the first question; `render` renders it again. */
  before?: (api: GridApiPremium, render: (rowHeight: number) => void) => Promise<void>,
) {
  const bodies: Body[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    // Anything else the page fetches (the grid's telemetry) is not an answer.
    if (String(url) !== '/api') return new Response(null, { status: 204 });
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    const step = steps.find(([question]) => question === body.query)?.[1];
    return Response.json({ ok: true, data: step && answerOf(step) }, { status: 201 });
  });
  const apiRef: Ref = { current: null };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onPrompt = createPromptResolver({ url: '/api', apiRef });
  const render = (rowHeight = 52) =>
    root.render(
      h(
        'div',
        { style: { width: 900, height: 400 } },
        h(DataGridPremium, {
          apiRef,
          rows,
          columns,
          aiAssistant: true,
          onPrompt,
          initialState,
          rowHeight,
        }),
      ),
    );
  render();
  await settle();
  const api = apiRef.current as GridApiPremium;
  if (before) {
    await before(api, render);
    await settle();
  }
  const applied: unknown[] = [];
  for (const [question] of steps) {
    const result = await api.aiAssistant.processPrompt(question);
    expect(result, question).not.toBeInstanceOf(Error);
    await settle();
    const { model } = api.state.pivoting;
    applied.push({
      active: api.state.pivoting.active,
      rows: model.rows.map((r) => r.field),
      columns: model.columns.map((c) => [c.field, c.sort]),
      values: model.values.map((v) => [v.field, v.aggFunc]),
      filters: api.state.filter.filterModel.items.map((i) => i.field),
    });
  }
  root.unmount();
  container.remove();
  return { bodies, applied };
}

test('five questions, each answered: before each, the app’s limits and the pivot on screen', async () => {
  const { bodies, applied } = await run(STEPS);
  for (const [index, [question]] of STEPS.entries()) {
    const grid = bodies[index]?.grid;
    // The measures stay ones a question may total; the app's own restriction on `note` stays.
    expect(grid?.columns, question).toEqual(LIMITS);
    const previous = STEPS[index - 1]?.[1];
    expect(grid?.state?.pivoting, question).toEqual(previous?.pivoting);
    expect(
      grid?.state?.filters?.map((f) => f.column),
      question,
    ).toEqual(previous?.filters ? ['paid'] : undefined);
  }
  // The grid applied every step.
  expect(applied).toEqual(
    STEPS.map(([, step]) => ({
      active: true,
      rows: step.pivoting.rows,
      columns: step.pivoting.columns.map((c) => [c.column, c.direction]),
      values: step.pivoting.values.map((v) => Object.entries(v)[0]),
      filters: step.filters ? ['paid'] : [],
    })),
  );
});

test('a grid that starts in pivot mode: the first question already describes the app’s limits', async () => {
  const start = STEPS[0]?.[1].pivoting as Pivot;
  const initialState: GridInitialState = {
    pivoting: {
      enabled: true,
      model: {
        rows: start.rows.map((field) => ({ field })),
        columns: start.columns.map((c) => ({ field: c.column, sort: 'asc' as const })),
        values: [{ field: 'amount', aggFunc: 'sum' }],
      },
    },
  };
  const { bodies, applied } = await run(STEPS.slice(1, 2), initialState);
  expect(bodies[0]?.grid?.columns).toEqual(LIMITS);
  expect(bodies[0]?.grid?.state?.pivoting).toEqual(start);
  expect(applied[0]).toMatchObject({
    active: true,
    values: [
      ['amount', 'sum'],
      ['quantity', 'sum'],
    ],
  });
});

test('a column the app adds during the pivot keeps its own limits in the next request', async () => {
  const { bodies } = await run(STEPS.slice(1, 2), undefined, async (api, render) => {
    api.setPivotModel({
      rows: [{ field: 'country' }],
      columns: [{ field: 'status', sort: 'asc' }],
      values: [{ field: 'amount', aggFunc: 'sum' }],
    });
    api.setPivotActive(true);
    await settle();
    // Added while pivoting: the grid shows it, but does not keep it aside with the others.
    api.updateColumns([
      { field: 'added', type: 'number', sortable: false, groupable: false, aggregable: false },
    ]);
    render(40);
  });
  expect(bodies[0]?.grid?.state?.pivoting).toBeDefined();
  expect(bodies[0]?.grid?.columns).toEqual({
    ...LIMITS,
    added: { sortable: false, groupable: false, aggregable: false },
  });
});
