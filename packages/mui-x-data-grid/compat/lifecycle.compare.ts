// Runs each life-cycle scenario twice on a real, mounted MUI X Data Grid Premium: once with MUI's
// own resolver, once with this helper, both given the same replies. What the user and the app can
// observe must be identical: what each prompt resolved to, every call to the app's callbacks, the
// panel's conversation, and the live grid's final state. The one allowed difference is the
// helper's own top-rows selection, and only where the grid's root was in the document when the
// reply came. By hand only (`pnpm --filter @gridsay/mui-x-data-grid compare`): it runs MUI X
// Premium, so it is not part of `pnpm test` or CI.
import {
  DataGridPremium,
  type GridApiPremium,
  unstable_gridDefaultPromptResolver as gridDefaultPromptResolver,
} from '@mui/x-data-grid-premium';
import { Activity, createElement as h, type RefObject, StrictMode, useState } from 'react';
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
  | 'portal target changed';
type Point = 'queued' | 'in flight' | 'on reply';
type Mode = 'uncontrolled' | 'shared controlled';
type Reply = 'filter, sort and group' | 'select the top row';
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
  { id: 1, country: 'Germany', amount: 5 },
  { id: 2, country: 'France', amount: 9 },
  { id: 3, country: 'Germany', amount: 7 },
];
const columns = [
  { field: 'country', groupable: true },
  { field: 'amount', type: 'number' as const },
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
  return reply === 'select the top row'
    ? { ...base, conversationId: 'c1', select: 1, filters: [], sorting: [], grouping: [] }
    : {
        ...base,
        conversationId: 'c1',
        filters: [{ column: 'country', operator: 'equals', value: 'Germany' }],
        sorting: [{ column: 'amount', direction: 'desc' }],
        grouping: [{ column: 'country' }],
      };
};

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
  record: (name: string, value: unknown) => void;
};

/** The app: state shared by every grid it mounts, a grid, and what the grid calls back. */
function Host(props: HostProps) {
  const [conversations, setConversations] = useState<unknown[]>([]);
  const [grouping, setGrouping] = useState<string[]>([]);
  const controlled = props.mode === 'shared controlled';
  if (!props.shown) return null;
  const grid = h(
    'div',
    { style: { width: 800, height: 400 } },
    h(DataGridPremium, {
      key: props.gridKey,
      apiRef: props.apiRef,
      rows,
      columns,
      aiAssistant: true,
      onPrompt: props.onPrompt as never,
      onFilterModelChange: (model) =>
        props.record(
          'onFilterModelChange',
          model.items.map((i) => [i.field, i.operator, i.value]),
        ),
      onSortModelChange: (model) => props.record('onSortModelChange', model),
      onRowSelectionModelChange: (model) =>
        props.record('onRowSelectionModelChange', [...model.ids]),
      onRowGroupingModelChange: (model) => {
        props.record('onRowGroupingModelChange', model);
        if (controlled) setGrouping(model);
      },
      onAiAssistantConversationsChange: (next) => {
        props.record('onAiAssistantConversationsChange', conversationsOf(next));
        if (controlled) setConversations(next);
      },
      ...(controlled
        ? { rowGroupingModel: grouping, aiAssistantConversations: conversations as never }
        : {}),
    }),
  );
  const shown = h(Activity, { mode: props.hidden ? 'hidden' : 'visible' }, grid);
  return props.portal ? createPortal(shown, props.portal) : shown;
}

type Observation = {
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
  let release = false;
  let beforeFirstReply: () => Promise<void> = async () => {};
  // Replies are read in the order their questions were sent: the most the helper's queue promises.
  let previousRead: Promise<void> = Promise.resolve();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    // Anything else the page fetches (the grid's telemetry, once per process) is not an answer.
    if (String(url) !== '/api') return new Response(null, { status: 204 });
    const question = String(JSON.parse(String(init?.body)).query);
    const body = JSON.stringify({ ok: true, data: answerFor(question, reply) });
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
  await wait(600);
  const settled = await Promise.all(
    outcomes.map((outcome) => Promise.race([outcome, wait(50).then(() => 'pending')])),
  );
  const final = stateOf(props.apiRef.current);
  root.unmount();
  container.remove();
  for (const portal of portals) portal.remove();
  vi.restoreAllMocks();
  return { outcomes: settled, calls, final, connectedAtReply };
}

/** The helper's own top-rows selection: allowed to differ only where the grid was connected. */
const withoutSelection = (o: Observation) => ({
  ...o,
  calls: o.calls.filter(([name]) => name !== 'onRowSelectionModelChange'),
  final: o.final && { ...o.final, selection: [] },
});

/**
 * The one scenario where the helper cannot match MUI's own resolver: a second resolver asks while
 * the first reply is being read, and the app keeps conversations in its own state. MUI's resolver
 * lets the two prompts overlap, and the grid writes the app's conversation state from stale props:
 * the first prompt's result is lost and it stays "Processing…". The helper keeps one question at a
 * time per grid, so the prompts never overlap. Everything else must still be identical.
 */
const withoutConversations = (o: Observation) => ({
  ...o,
  calls: o.calls.filter(([name]) => name !== 'onAiAssistantConversationsChange'),
  final: o.final && { ...o.final, conversations: [] },
});
const overlapping = (variant: Variant, point: Point, mode: Mode) =>
  variant === 'two resolvers' && point === 'on reply' && mode === 'shared controlled';

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  // MUI's licence notice and React's warnings are not what is compared.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const cases: [Variant, Point, Mode, Reply][] = [
  ...VARIANTS.flatMap((variant) =>
    POINTS.flatMap((point) =>
      MODES.map(
        (mode) => [variant, point, mode, 'filter, sort and group'] as [Variant, Point, Mode, Reply],
      ),
    ),
  ),
  ...VARIANTS.flatMap((variant) =>
    MODES.map(
      (mode) => [variant, 'in flight', mode, 'select the top row'] as [Variant, Point, Mode, Reply],
    ),
  ),
];

describe('the helper against MUI X 9.18.0 own resolver, on a real grid', () => {
  test.each(cases)('%s, %s, %s state, %s', async (variant, point, mode, reply) => {
    const stock = await run('stock', variant, point, mode, reply);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const helper = await run('helper', variant, point, mode, reply);
    if (overlapping(variant, point, mode)) {
      expect(withoutConversations(helper)).toEqual(withoutConversations(stock));
      const prompts = (helper.final?.conversations ?? []).flat();
      expect(prompts.length).toBeGreaterThan(0);
      for (const prompt of prompts) expect(prompt.variant).toBe('success');
    } else if (reply === 'select the top row' && helper.connectedAtReply) {
      expect(withoutSelection(helper)).toEqual(withoutSelection(stock));
    } else {
      expect(helper).toEqual(stock);
    }
  });
});
