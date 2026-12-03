// Runs each life-cycle scenario twice on a real, mounted MUI X Data Grid Premium: once with MUI's
// own resolver, once with this helper, both given the same replies. What the user and the app can
// observe must be identical: what each prompt resolved to, every call to the app's callbacks, the
// panel's conversation, and the live grid's final state. Where the grid's root is in the document,
// the helper's own steps make documented differences, each asserted below: leaving pivot mode
// before the answer, a grouped column's sort moved to the grouping column, and the top rows
// selected by the helper (all the rows that exist, where the grid's own selection throws). The
// wait for a data source's rows and the repair of a chart's aggregation need a data source and
// MUI's charts packages, which this repository does not have: the fake-grid tests in src/ cover
// them. By hand only (`pnpm --filter @gridsay/mui-x-data-grid compare`): it runs MUI X Premium,
// so it is not part of `pnpm test` or CI.
import {
  DataGridPremium,
  type GridApiPremium,
  unstable_gridDefaultPromptResolver as gridDefaultPromptResolver,
} from '@mui/x-data-grid-premium';
import {
  Activity,
  createElement as h,
  type RefObject,
  StrictMode,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createPromptResolver } from '../src/index';

type Variant =
  | 'unmount'
  | 'unmount, replacement'
  | 're-key'
  | 'ref object swapped'
  | 'two resolvers'
  | 'React 19 strict mode'
  | 'hidden with <Activity>'
  | 'portal target changed'
  | 'nothing';
type Point = 'queued' | 'in flight' | 'on reply';
type Mode = 'uncontrolled' | 'shared controlled';
type Reply =
  | 'filter, sort and group'
  | 'select the top row'
  | 'select more rows than exist'
  | 'sort a grouped column'
  | 'leave pivot mode'
  | 'an error';
type Resolver = 'stock' | 'helper';
type Ref = RefObject<GridApiPremium | null>;
type Entry = [string, unknown];

const VARIANTS: Variant[] = [
  'unmount',
  'unmount, replacement',
  're-key',
  'ref object swapped',
  'two resolvers',
  'React 19 strict mode',
  'hidden with <Activity>',
  'portal target changed',
];
const POINTS: Point[] = ['queued', 'in flight', 'on reply'];
const MODES: Mode[] = ['uncontrolled', 'shared controlled'];

const rows = [
  { id: 1, country: 'Germany', amount: 5, status: 'open' },
  { id: 2, country: 'France', amount: 9, status: 'closed' },
  { id: 3, country: 'Germany', amount: 7, status: 'open' },
];
/** The columns, with a label function of the app's that fails once its grid is disposed. */
const columnsFor = (life: { disposed: boolean }) => [
  { field: 'country', groupable: true },
  { field: 'amount', type: 'number' as const },
  {
    field: 'status',
    type: 'singleSelect' as const,
    // The app's functions use their receiver (the column) and their argument, as MUI calls them.
    valueOptions(this: { field: string }, params: { field: string }) {
      if (life.disposed) throw new Error('This column was disposed with its grid.');
      if (this.field !== 'status' || params.field !== 'status') throw new Error('Called wrongly.');
      return [
        { code: 'o', name: 'open' },
        { code: 'c', name: 'closed' },
      ];
    },
    getOptionValue(this: { field: string }, option: { code: string }) {
      if (life.disposed) throw new Error('This column was disposed with its grid.');
      if (this.field !== 'status') throw new Error('Called without its column.');
      return option.code;
    },
    getOptionLabel(this: { field: string }, option: { name: string }) {
      if (life.disposed) throw new Error('This column was disposed with its grid.');
      if (this.field !== 'status') throw new Error('Called without its column.');
      return option.name;
    },
  },
];

const answerFor = (question: string, reply: Reply) => {
  const base = {
    select: -1,
    aggregation: {},
    pivoting: {},
    chart: null,
  };
  if (question !== 'first') {
    return {
      ...base,
      conversationId: `c-${question}`,
      filters: [{ column: 'country', operator: 'equals', value: 'France' }],
      sorting: [],
      grouping: [],
    };
  }
  const none = { ...base, conversationId: 'c1', filters: [], sorting: [], grouping: [] };
  if (reply === 'select the top row') return { ...none, select: 1 };
  if (reply === 'select more rows than exist') return { ...none, select: 5 };
  if (reply === 'sort a grouped column') {
    return {
      ...none,
      grouping: [{ column: 'country' }],
      sorting: [{ column: 'country', direction: 'desc' }],
    };
  }
  if (reply === 'leave pivot mode') {
    return {
      ...none,
      filters: [{ column: 'country', operator: 'equals', value: 'Germany' }],
      sorting: [{ column: 'amount', direction: 'desc' }],
    };
  }
  return {
    ...none,
    filters: [{ column: 'country', operator: 'equals', value: 'Germany' }],
    sorting: [{ column: 'amount', direction: 'desc' }],
    grouping: [{ column: 'country' }],
  };
};
const bodyFor = (question: string, reply: Reply) =>
  question === 'first' && reply === 'an error'
    ? { ok: false, code: 'query_not_understood', message: "I can't delete rows." }
    : { ok: true, data: answerFor(question, reply) };

/** A reply whose body, read by either resolver, waits for `before` and then reports `after`. */
class LateResponse extends Response {
  constructor(
    body: string,
    private readonly before: () => Promise<void>,
    private readonly after: () => void,
  ) {
    super(body, { status: 200, headers: { 'content-type': 'application/json' } });
  }
  override async text() {
    await this.before();
    const text = await super.text();
    this.after();
    return text;
  }
  override async json() {
    await this.before();
    const value: unknown = await super.json();
    this.after();
    return value;
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Lets React and the grid finish what they scheduled. */
const settle = () => wait(60);

const conversationsOf = (value: unknown) =>
  (Array.isArray(value) ? value : []).map((conversation: { prompts?: unknown[] }) =>
    (conversation.prompts ?? []).map((prompt) => {
      const { value: text, variant, helperText, response } = prompt as Record<string, unknown>;
      const answer = response as { conversationId?: unknown } | undefined;
      return { text, variant, helperText, answer: answer?.conversationId };
    }),
  );

function stateOf(api: GridApiPremium | null) {
  if (!api) return null;
  const { state } = api;
  return {
    filters: state.filter.filterModel.items.map((i) => [i.field, i.operator, i.value]),
    sorting: state.sorting.sortModel,
    grouping: state.rowGrouping.model,
    selection: [...state.rowSelection.ids],
    pivot: state.pivoting.active,
    conversations: conversationsOf(state.aiAssistant.conversations),
  };
}

type HostProps = {
  gridKey: string;
  shown: boolean;
  apiRef: Ref;
  onPrompt: (prompt: string, context: string, conversationId?: string) => Promise<unknown>;
  mode: Mode;
  hidden: boolean;
  portal: Element | null;
  pivot: boolean;
  record: (name: string, value: unknown) => void;
};

type GridProps = Omit<HostProps, 'gridKey' | 'shown' | 'hidden' | 'portal' | 'mode'> & {
  controlled: { conversations: unknown[]; grouping: string[] } | null;
  setConversations: (next: unknown[]) => void;
  setGrouping: (next: string[]) => void;
};

/** One mounted grid: its columns' label function fails once this grid is disposed. */
function GridMount(props: GridProps) {
  const life = useMemo(() => ({ disposed: false }), []);
  useEffect(() => {
    life.disposed = false;
    return () => {
      life.disposed = true;
    };
  }, [life]);
  const columns = useMemo(() => columnsFor(life), [life]);
  const { controlled, record } = props;
  return h(DataGridPremium, {
    apiRef: props.apiRef,
    rows,
    columns,
    aiAssistant: true,
    onPrompt: props.onPrompt as never,
    initialState: props.pivot
      ? {
          rowGrouping: { model: ['country'] },
          pivoting: {
            enabled: true,
            model: {
              rows: [{ field: 'country' }],
              columns: [],
              values: [{ field: 'amount', aggFunc: 'sum' }],
            },
          },
        }
      : undefined,
    onFilterModelChange: (model) =>
      record(
        'onFilterModelChange',
        model.items.map((i) => [i.field, i.operator, i.value]),
      ),
    onSortModelChange: (model) => record('onSortModelChange', model),
    onRowSelectionModelChange: (model) => record('onRowSelectionModelChange', [...model.ids]),
    onRowGroupingModelChange: (model) => {
      record('onRowGroupingModelChange', model);
      if (controlled) props.setGrouping(model);
    },
    onAiAssistantConversationsChange: (next) => {
      record('onAiAssistantConversationsChange', conversationsOf(next));
      if (controlled) props.setConversations(next);
    },
    ...(controlled
      ? {
          rowGroupingModel: controlled.grouping,
          aiAssistantConversations: controlled.conversations as never,
        }
      : {}),
  });
}

/** The app: state shared by every grid it mounts, a grid, and what the grid calls back. */
function Host(props: HostProps) {
  const [conversations, setConversations] = useState<unknown[]>([]);
  const [grouping, setGrouping] = useState<string[]>([]);
  if (!props.shown) return null;
  const grid = h(
    'div',
    { style: { width: 800, height: 400 } },
    h(GridMount, {
      key: props.gridKey,
      apiRef: props.apiRef,
      onPrompt: props.onPrompt,
      pivot: props.pivot,
      record: props.record,
      controlled: props.mode === 'shared controlled' ? { conversations, grouping } : null,
      setConversations,
      setGrouping,
    }),
  );
  const shown = h(Activity, { mode: props.hidden ? 'hidden' : 'visible' }, grid);
  return props.portal ? createPortal(shown, props.portal) : shown;
}

type Observation = {
  /** Whether a request described the status column's options: the helper's, on a connected grid. */
  described: boolean;
  outcomes: string[];
  calls: Entry[];
  final: ReturnType<typeof stateOf>;
  connectedAtReply: boolean;
};

async function run(
  resolver: Resolver,
  variant: Variant,
  point: Point,
  mode: Mode,
  reply: Reply,
): Promise<Observation> {
  const calls: Entry[] = [];
  const record = (name: string, value: unknown) =>
    calls.push([name, JSON.parse(JSON.stringify(value ?? null))]);
  const pending: (() => void)[] = [];
  let described = false;
  let release = false;
  let beforeFirstReply: () => Promise<void> = async () => {};
  // Replies are read in the order their questions were sent: the most the helper's queue promises.
  let previousRead: Promise<void> = Promise.resolve();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    // Anything else the page fetches (the grid's telemetry, once per process) is not an answer.
    if (String(url) !== '/api') return new Response(null, { status: 204 });
    const sentBody = JSON.parse(String(init?.body));
    const question = String(sentBody.query);
    if (sentBody.grid?.columns?.status?.options?.length === 2) described = true;
    const body = JSON.stringify(bodyFor(question, reply));
    const after = previousRead;
    let read: () => void = () => {};
    previousRead = new Promise<void>((resolve) => {
      read = resolve;
    });
    const response = new LateResponse(
      body,
      async () => {
        await after;
        if (question === 'first' && point === 'on reply') await beforeFirstReply();
      },
      () => read(),
    );
    if (release) return response;
    return new Promise<Response>((resolve) => pending.push(() => resolve(response)));
  });

  const container = document.createElement('div');
  const portals = [document.createElement('div'), document.createElement('div')];
  document.body.append(container, ...portals);
  const root = createRoot(container);
  const refs: Ref[] = [{ current: null }, { current: null }];
  const resolverFor = (ref: Ref) =>
    resolver === 'stock'
      ? (prompt: string, context: string, conversationId?: string) =>
          gridDefaultPromptResolver('/api', prompt, context, conversationId)
      : createPromptResolver({ url: '/api', apiRef: ref });
  const props: HostProps = {
    gridKey: 'A',
    shown: true,
    apiRef: refs[0] as Ref,
    onPrompt: resolverFor(refs[0] as Ref),
    mode,
    hidden: false,
    portal: variant === 'portal target changed' ? (portals[0] as Element) : null,
    pivot: reply === 'leave pivot mode',
    record,
  };
  const render = async () => {
    const app = h(Host, { ...props });
    root.render(variant === 'React 19 strict mode' ? h(StrictMode, null, app) : app);
    await settle();
  };
  await render();
  const asked = refs[0]?.current as GridApiPremium;
  const outcomes: Promise<string>[] = [];
  const ask = (api: GridApiPremium | null | undefined, question: string) => {
    if (!api) return;
    outcomes.push(
      api.aiAssistant
        .processPrompt(question)
        .then((result) =>
          result instanceof Error
            ? `error: ${result.message}`
            : `answer: ${result?.conversationId}`,
        ),
    );
  };
  ask(asked, 'first');
  // The grid tells prompts apart by the millisecond they were asked in, as no user types faster.
  await wait(5);
  if (point === 'queued') ask(asked, 'second');
  await settle();

  const change = async () => {
    if (variant === 'unmount') props.shown = false;
    if (variant === 'unmount, replacement' || variant === 're-key') props.gridKey = 'B';
    if (variant === 'ref object swapped') {
      props.apiRef = refs[1] as Ref;
      props.onPrompt = resolverFor(refs[1] as Ref);
    }
    if (variant === 'two resolvers') props.onPrompt = resolverFor(refs[0] as Ref);
    if (variant === 'hidden with <Activity>') props.hidden = true;
    if (variant === 'portal target changed') props.portal = portals[1] as Element;
    await render();
    if (variant === 'two resolvers') ask(refs[0]?.current, 'third');
  };
  let connectedAtReply = false;
  const replyComes = () => {
    connectedAtReply = asked.rootElementRef?.current?.isConnected === true;
  };
  if (point === 'on reply') {
    beforeFirstReply = async () => {
      beforeFirstReply = async () => {};
      await change();
      replyComes();
    };
  } else {
    await change();
    replyComes();
  }
  // The replies arrive in the order the questions were sent, each once the last is on the grid.
  release = true;
  for (let i = 0; i < 4; i += 1) {
    for (const respond of pending.splice(0)) {
      respond();
      await settle();
    }
    await settle();
  }
  // The replacement asks its own question; the hidden grid is shown again.
  if (variant === 'unmount, replacement' || variant === 're-key') {
    ask(props.apiRef.current, 'on the new grid');
    await settle();
  }
  if (variant === 'hidden with <Activity>') {
    props.hidden = false;
    await render();
  }
  // Leaving pivot mode waits up to a second for the grid's restore.
  await wait(reply === 'leave pivot mode' ? 1_500 : 600);
  const settled = await Promise.all(
    outcomes.map((outcome) => Promise.race([outcome, wait(50).then(() => 'pending')])),
  );
  const final = stateOf(props.apiRef.current);
  root.unmount();
  container.remove();
  for (const portal of portals) portal.remove();
  vi.restoreAllMocks();
  return { described, outcomes: settled, calls, final, connectedAtReply };
}

const without = (o: Observation, names: string[]) => ({
  ...o,
  calls: o.calls.filter(([name]) => !names.includes(name)),
});
const selections = (o: Observation) =>
  o.calls.filter(([name]) => name === 'onRowSelectionModelChange').map(([, ids]) => ids);
const promptsOf = (o: Observation) => (o.final?.conversations ?? []).flat();

/**
 * Where the grid's root was in the document when the reply came, the helper's own steps differ
 * from MUI's resolver, each as its README says. Asserted exactly; everything else is identical.
 */
function expectDocumentedDifference(stock: Observation, helper: Observation, reply: Reply) {
  if (reply === 'select the top row') {
    // The helper asks the grid to select nothing, then selects the top row itself.
    expect(helper.final).toEqual(stock.final);
    expect(selections(helper)).toEqual([[], ...selections(stock)]);
    expect(without(helper, ['onRowSelectionModelChange'])).toEqual(
      without(stock, ['onRowSelectionModelChange']),
    );
    return;
  }
  if (reply === 'select more rows than exist') {
    // The grid's own selection throws; the helper selects the rows that exist.
    expect(stock.outcomes[0]).toMatch(/^error: /);
    expect(helper.outcomes[0]).toBe('answer: c1');
    expect(helper.final?.selection).toEqual([1, 2, 3]);
    return;
  }
  if (reply === 'sort a grouped column') {
    // Sorting a grouped column moves to the grouping column, so the groups reorder.
    expect(stock.final?.sorting).toEqual([{ field: 'country', sort: 'desc' }]);
    expect(helper.final?.sorting).toEqual([
      { field: '__row_group_by_columns_group__', sort: 'desc' },
    ]);
    expect(helper.outcomes).toEqual(stock.outcomes);
    return;
  }
  if (reply === 'leave pivot mode') {
    // The helper leaves pivot mode before the answer; with MUI's resolver the grid's restore of
    // its pre-pivot state lands on the answer and erases its filter and sort.
    expect(helper.final?.pivot).toBe(false);
    expect(helper.final?.filters).toEqual([['country', 'equals', 'Germany']]);
    expect(helper.final?.sorting).toEqual([{ field: 'amount', sort: 'desc' }]);
    expect(stock.final?.sorting).toEqual([]);
    expect(helper.outcomes).toEqual(stock.outcomes);
    return;
  }
  expect(helper).toEqual(stock);
}

/**
 * Two resolvers on one grid, the second asking while the first reply is being read, with the
 * conversation in the app's state. With either resolver the grid writes the app's conversation
 * from stale props, and the overlapping prompt is lost from the final conversation. The one
 * difference: with MUI's resolver the first prompt stays at "Processing…"; the helper, which keeps
 * one question at a time per grid, ends it as successful.
 */
const overlapping = (variant: Variant, point: Point, mode: Mode) =>
  variant === 'two resolvers' && point === 'on reply' && mode === 'shared controlled';

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  // MUI's licence notice and React's warnings are not what is compared.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const STEPS: Reply[] = [
  'select more rows than exist',
  'sort a grouped column',
  'leave pivot mode',
  'an error',
];
const cases: [Variant, Point, Mode, Reply][] = [
  ...VARIANTS.flatMap((variant) =>
    POINTS.flatMap((point) =>
      MODES.map(
        (mode) => [variant, point, mode, 'filter, sort and group'] as [Variant, Point, Mode, Reply],
      ),
    ),
  ),
  ...[...VARIANTS, 'nothing' as const].flatMap((variant) =>
    MODES.map(
      (mode) => [variant, 'in flight', mode, 'select the top row'] as [Variant, Point, Mode, Reply],
    ),
  ),
  // Each of the helper's own steps, and an error reply: on a grid that stays, one that unmounts,
  // and one hidden under <Activity>.
  ...STEPS.flatMap((reply) =>
    (['nothing', 'unmount', 'hidden with <Activity>'] as Variant[]).flatMap((variant) =>
      MODES.map((mode) => [variant, 'in flight', mode, reply] as [Variant, Point, Mode, Reply]),
    ),
  ),
];

describe('the helper against MUI X 9.18.0 own resolver, on a real grid', () => {
  test.each(cases)('%s, %s, %s state, %s', async (variant, point, mode, reply) => {
    const { described: stockDescribed, ...stock } = await run('stock', variant, point, mode, reply);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { described, ...helper } = await run('helper', variant, point, mode, reply);
    // MUI's resolver never describes the grid; the helper does while the grid is connected, with
    // the options its column functions give when called as MUI calls them.
    expect(stockDescribed).toBe(false);
    if (variant === 'nothing') expect(described).toBe(true);
    if (overlapping(variant, point, mode)) {
      const names = ['onAiAssistantConversationsChange'];
      const strip = (o: Observation) => ({
        ...without(o, names),
        final: o.final && { ...o.final, conversations: [] },
      });
      expect(strip(helper)).toEqual(strip(stock));
      expect(promptsOf(helper).map((prompt) => prompt.text)).toEqual(
        promptsOf(stock).map((prompt) => prompt.text),
      );
      expect(promptsOf(stock).map((prompt) => prompt.variant)).toEqual(['processing']);
      expect(promptsOf(helper).map((prompt) => prompt.variant)).toEqual(['success']);
    } else if (helper.connectedAtReply) {
      expectDocumentedDifference(stock, helper, reply);
    } else {
      expect(helper).toEqual(stock);
    }
  });
});
