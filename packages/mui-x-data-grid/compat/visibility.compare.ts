// Shows and hides columns through the helper on a real, mounted MUI X Data Grid Premium, with each
// owner of the column visibility model: the grid itself, an app that controls the model and feeds
// each change back, and one that controls it and never does. By hand only, with the life-cycle
// comparison (`pnpm --filter @gridsay/mui-x-data-grid compare`): it runs MUI X Premium.
import {
  DataGridPremium,
  type GridApiPremium,
  type GridColDef,
  type GridColumnVisibilityModel,
} from '@mui/x-data-grid-premium';
import { createElement as h, type RefObject, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPromptResolver } from '../src/index';

type Owner = 'uncontrolled' | 'controlled, accepting' | 'controlled, read-only';
type Ref = RefObject<GridApiPremium | null>;

const rows = [
  { id: 1, country: 'Germany', amount: 5, status: 'open', note: 'a' },
  { id: 2, country: 'France', amount: 9, status: 'closed', note: 'b' },
];
// `status` is locked and starts hidden, as an app's id column might; `note` starts hidden.
const columns: GridColDef[] = [
  { field: 'country' },
  { field: 'amount', type: 'number' },
  { field: 'status', hideable: false },
  { field: 'note' },
];
const START: GridColumnVisibilityModel = { status: false, note: false };

const answerFor = (query: string) => ({
  conversationId: 'c1',
  select: -1,
  filters: [],
  aggregation: {},
  sorting: [],
  grouping: [],
  pivoting: {},
  chart: null,
  // The complete hidden set after the answer, the locked hidden column included.
  hiddenColumns: query === 'hide amount' ? ['status', 'note', 'amount'] : ['status'],
});

type HostProps = {
  owner: Owner;
  apiRef: Ref;
  onPrompt: ReturnType<typeof createPromptResolver>;
  record: (model: GridColumnVisibilityModel) => void;
  /** The app's columns, when it changes them. */
  columns?: GridColDef[];
};

function Host({ owner, apiRef, onPrompt, record, columns: own = columns }: HostProps) {
  const [model, setModel] = useState(START);
  const ownership =
    owner === 'uncontrolled'
      ? { initialState: { columns: { columnVisibilityModel: START } } }
      : { columnVisibilityModel: owner === 'controlled, accepting' ? model : START };
  return h(
    'div',
    { style: { width: 800, height: 400 } },
    h(DataGridPremium, {
      apiRef,
      rows,
      columns: own,
      aiAssistant: true,
      checkboxSelection: true,
      onPrompt,
      onColumnVisibilityModelChange: (next) => {
        record({ ...next });
        if (owner === 'controlled, accepting') setModel(next);
      },
      ...ownership,
    }),
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  // MUI's licence notice and React's warnings are not what is checked.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const ON = { columnVisibility: true };
const HIDDEN = { status: false, note: false, amount: false };
const ALL_SHOWN = { status: false };

test.each<[Owner, GridColumnVisibilityModel[]]>([
  ['uncontrolled', [HIDDEN, ALL_SHOWN]],
  ['controlled, accepting', [HIDDEN, ALL_SHOWN]],
  // The grid keeps the app's model: the panel still reports each answer as applied.
  ['controlled, read-only', [START, START]],
])('%s: "hide amount", then "show all columns"', async (owner, models) => {
  const bodies: { grid?: unknown }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    // Anything else the page fetches (the grid's telemetry) is not an answer.
    if (String(url) !== '/api') return new Response(null, { status: 204 });
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    return Response.json({ ok: true, data: answerFor(body.query) }, { status: 201 });
  });
  const changes: GridColumnVisibilityModel[] = [];
  const apiRef: Ref = { current: null };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onPrompt = createPromptResolver({ url: '/api', apiRef, features: ON });
  root.render(h(Host, { owner, apiRef, onPrompt, record: (model) => changes.push(model) }));
  await settle();
  const api = apiRef.current as GridApiPremium;

  const outcomes: string[] = [];
  const seen: GridColumnVisibilityModel[] = [];
  for (const question of ['hide amount', 'show all columns']) {
    const result = await api.aiAssistant.processPrompt(question);
    outcomes.push(result instanceof Error ? `error: ${result.message}` : 'answer');
    await settle();
    seen.push({ ...api.state.columns.columnVisibilityModel });
  }

  expect(outcomes).toEqual(['answer', 'answer']);
  expect(seen).toEqual(models);
  // One change per answer, each what the answer asked for, whoever owns the model.
  expect(changes).toEqual([HIDDEN, ALL_SHOWN]);
  // What the question sent: the locked column, the grid's own checkbox column left out.
  expect(bodies[0]?.grid).toEqual({
    accepts: ['hiddenColumns'],
    disabled: ['charts'],
    columns: { status: { hideable: false } },
    state: { hiddenColumns: ['status', 'note'] },
  });
  // The answers the grid keeps in its conversation carry no hiddenColumns.
  const stored = JSON.stringify(api.state.aiAssistant.conversations);
  expect(stored).toContain('"conversationId":"c1"');
  expect(stored).not.toContain('hiddenColumns');
  root.unmount();
  container.remove();
});

test('a column locked while the question is out: nothing shown, cannot_apply', async () => {
  const apiRef: Ref = { current: null };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onPrompt = createPromptResolver({ url: '/api', apiRef, features: ON });
  const changes: GridColumnVisibilityModel[] = [];
  const render = (own = columns) =>
    root.render(
      h(Host, {
        owner: 'uncontrolled',
        apiRef,
        onPrompt,
        record: (model) => changes.push(model),
        columns: own,
      }),
    );
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (String(url) !== '/api') return new Response(null, { status: 204 });
    // The app locks `note` while the question is out.
    render(columns.map((c) => (c.field === 'note' ? { ...c, hideable: false } : c)));
    await settle();
    return Response.json({ ok: true, data: answerFor('show all columns') }, { status: 201 });
  });
  render();
  await settle();
  const api = apiRef.current as GridApiPremium;
  const result = await api.aiAssistant.processPrompt('show all columns');
  await settle();
  expect(result).toBeInstanceOf(Error);
  expect({ ...api.state.columns.columnVisibilityModel }).toEqual(START);
  expect(changes).toEqual([]);
  root.unmount();
  container.remove();
});
