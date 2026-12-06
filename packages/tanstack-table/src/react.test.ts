/// <reference lib="dom" />

import type { PromptData } from '@gridsay/core';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import {
  type ColumnVisibilityState,
  columnFilteringFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createSortedRowModel,
  rowSortingFeature,
  type SortingState,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import {
  assistantColumn,
  GridsayError,
  INVALID_ANSWER,
  type TableAssistantOptions,
  type TableAssistantState,
  UNEXPECTED_ERROR_CODE,
  useTableAssistant,
} from './react';

type Row = { id: string; name: string; price: number };
const DATA: Row[] = [
  { id: 'a', name: 'Lamp', price: 30 },
  { id: 'b', name: 'Desk', price: 200 },
  { id: 'c', name: 'Chair', price: 90 },
];

const features = tableFeatures({
  columnFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});
const hiding = tableFeatures({ ...features, columnVisibilityFeature });
const COLUMNS = [
  { id: 'name', accessorFn: (row: Row) => row.name },
  { id: 'price', accessorFn: (row: Row) => row.price },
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

let current: { assistant: TableAssistantState; ids: string[]; columns?: string[] } | undefined;
let extra: Partial<TableAssistantOptions> = {};

/** A table that holds its sorting in React state, as shadcn/ui's data table does. */
function Products() {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useTable({
    features,
    columns: COLUMNS,
    data: DATA,
    getRowId: (row) => row.id,
    defaultColumn: assistantColumn,
    state: { sorting },
    onSortingChange: setSorting,
  });
  const assistant = useTableAssistant(table, { url: '/api/prompt', ...extra });
  current = { assistant, ids: table.getRowModel().rows.map((row) => row.id) };
  return null;
}

/** The same table holding its column visibility in React state too. */
function ProductsWithColumns() {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>({});
  const table = useTable({
    features: hiding,
    columns: COLUMNS,
    data: DATA,
    getRowId: (row) => row.id,
    defaultColumn: assistantColumn,
    state: { sorting, columnVisibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
  });
  const assistant = useTableAssistant(table, {
    url: '/api/prompt',
    features: { columnVisibility: true },
    ...extra,
  });
  current = {
    assistant,
    ids: table.getRowModel().rows.map((row) => row.id),
    columns: table.getVisibleLeafColumns().map((column) => column.id),
  };
  return null;
}

let root: Root | undefined;

beforeAll(() => {
  GlobalRegistrator.register();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

afterEach(async () => {
  root?.unmount();
  current = undefined;
  extra = {};
  // Let React finish the work the unmount scheduled while the DOM globals still exist.
  await new Promise((resolve) => setTimeout(resolve, 20));
});

// React renders on its own scheduler here, as in a browser; `act` would hold those renders back
// while the assistant waits for the table to show its answer.
async function until(check: () => boolean) {
  const deadline = Date.now() + 2_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function render(component = Products) {
  root = createRoot(document.createElement('div'));
  root.render(createElement(component));
  await until(() => current !== undefined);
  return () => {
    if (!current) throw new Error('not rendered');
    return current;
  };
}

function reply(...responses: (Response | Promise<Response>)[]) {
  let index = 0;
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(
      async () => responses[Math.min(index++, responses.length - 1)] ?? Response.error(),
    );
}

const ok = (data: PromptData) => Response.json({ ok: true, data });

test('applies an answer to a table whose state React holds, and undoes it', async () => {
  // The answer waits until the test has seen `pending`: an instant one can come and go between polls.
  let send = () => {};
  const seen = new Promise<void>((resolve) => {
    send = resolve;
  });
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    await seen;
    return ok(answer({ sorting: [{ column: 'price', direction: 'desc' }] }));
  });
  const view = await render();
  expect(view().ids).toEqual(['a', 'b', 'c']);
  expect(view().assistant.pending).toBe(false);

  const asked = view().assistant.ask('most expensive first');
  await until(() => view().assistant.pending);
  send();
  expect(await asked).toBe(true);
  await until(() => !view().assistant.pending);
  expect(view().assistant.error).toBeNull();
  expect(view().ids).toEqual(['b', 'c', 'a']);

  expect(view().assistant.undo()).toBe(true);
  await until(() => view().ids.join() === 'a,b,c');
  fetchSpy.mockRestore();
});

test('ask sends the question’s features over the page’s; a map Gridsay would refuse is the error', async () => {
  extra = { features: { charts: false } };
  const fetchSpy = reply(ok(answer()));
  const view = await render();
  try {
    expect(await view().assistant.ask('by name', { features: { grouping: true } })).toBe(true);
    const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(body.options).toEqual({ features: { charts: false, grouping: true } });
    const wrong = JSON.parse('{"group":true}');
    expect(await view().assistant.ask('by name', { features: wrong })).toBe(false);
    await until(() => view().assistant.error !== null);
    expect(view().assistant.error).toMatchObject({
      message: INVALID_ANSWER,
      code: UNEXPECTED_ERROR_CODE,
      detail: 'features: unknown name "group"',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  } finally {
    fetchSpy.mockRestore();
  }
});

test('the hook’s ask works as an array callback', async () => {
  const fetchSpy = reply(ok(answer()), ok(answer()));
  try {
    const view = await render();
    expect(await Promise.all(['first', 'second'].map(view().assistant.ask))).toEqual([true, true]);
    expect(fetchSpy.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).options)).toEqual([
      {},
      {},
    ]);
  } finally {
    fetchSpy.mockRestore();
  }
});

test('gives the last error as a sentence, and clears it when the next question starts', async () => {
  let send = () => {};
  const seen = new Promise<void>((resolve) => {
    send = resolve;
  });
  const fetchSpy = reply(
    Response.json({ ok: false, message: 'There is no colour column.' }, { status: 422 }),
    seen.then(() => ok(answer())),
  );
  const view = await render();
  try {
    expect(await view().assistant.ask('red ones')).toBe(false);
    await until(() => view().assistant.error !== null);
    expect(view().assistant.error?.message).toBe('There is no colour column.');
    const asked = view().assistant.ask('all');
    await until(() => view().assistant.pending);
    // Cleared at the start, not only once the answer is on the table.
    expect(view().assistant.error).toBeNull();
    send();
    expect(await asked).toBe(true);
    await until(() => !view().assistant.pending);
    expect(view().assistant.error).toBeNull();
  } finally {
    fetchSpy.mockRestore();
  }
});

test('clears a refusal after a successful undo', async () => {
  let send = () => {};
  const seen = new Promise<void>((resolve) => {
    send = resolve;
  });
  const fetchSpy = reply(
    seen.then(() => ok(answer({ sorting: [{ column: 'price', direction: 'desc' }] }))),
    Response.json({ ok: false, message: 'There is no colour column.' }, { status: 422 }),
  );
  const view = await render();
  try {
    const asked = view().assistant.ask('most expensive first');
    await until(() => view().assistant.pending);
    send();
    expect(await asked).toBe(true);
    await until(() => !view().assistant.pending);
    expect(view().ids).toEqual(['b', 'c', 'a']);

    expect(await view().assistant.ask('red ones')).toBe(false);
    await until(() => !view().assistant.pending && view().assistant.error !== null);
    expect(view().assistant.error?.message).toBe('There is no colour column.');
    expect(view().assistant.undo()).toBe(true);
    await until(() => view().ids.join() === 'a,b,c');
    expect(view().assistant.error).toBeNull();
  } finally {
    fetchSpy.mockRestore();
  }
});

test('canUndo follows applied answers, survives refusals, and clears after undo', async () => {
  let send = () => {};
  const seen = new Promise<void>((resolve) => {
    send = resolve;
  });
  const refusal = () =>
    Response.json({ ok: false, message: 'There is no colour column.' }, { status: 422 });
  const fetchSpy = reply(
    refusal(),
    seen.then(() => ok(answer())),
    refusal(),
  );
  const view = await render();
  try {
    expect(view().assistant.canUndo).toBe(false);
    expect(await view().assistant.ask('red ones')).toBe(false);
    await until(() => !view().assistant.pending && view().assistant.error !== null);
    expect(view().assistant.canUndo).toBe(false);
    expect(view().assistant.undo()).toBe(false);
    expect(view().assistant.error?.message).toBe('There is no colour column.');

    const asked = view().assistant.ask('all');
    await until(() => view().assistant.pending);
    expect(view().assistant.canUndo).toBe(false);
    send();
    expect(await asked).toBe(true);
    await until(() => !view().assistant.pending);
    expect(view().assistant.canUndo).toBe(true);

    expect(await view().assistant.ask('red ones')).toBe(false);
    await until(() => !view().assistant.pending && view().assistant.error !== null);
    expect(view().assistant.canUndo).toBe(true);
    expect(view().assistant.undo()).toBe(true);
    await until(() => !view().assistant.canUndo);
    expect(view().assistant.undo()).toBe(false);
  } finally {
    fetchSpy.mockRestore();
  }
});

test('gives the whole error as error, and clears it on the next question', async () => {
  const fetchSpy = reply(
    Response.json(
      { ok: false, message: 'Too many questions.', code: 'rate_limited', retryAfter: 30 },
      { status: 429 },
    ),
    ok(answer()),
  );
  const view = await render();
  try {
    expect(view().assistant.error).toBeNull();
    expect('failure' in view().assistant).toBe(false);
    expect(await view().assistant.ask('red ones')).toBe(false);
    await until(() => view().assistant.error !== null);
    const { error } = view().assistant;
    expect(error).toBeInstanceOf(GridsayError);
    expect(error).toMatchObject({
      message: 'Too many questions.',
      code: 'rate_limited',
      status: 429,
      retryAfter: 30,
    });

    expect(await view().assistant.ask('all')).toBe(true);
    await until(() => view().assistant.error === null);
  } finally {
    fetchSpy.mockRestore();
  }
});

test('reset starts a new conversation, clears the error and undo, and keeps the view', async () => {
  const bodies: { conversationId?: string }[] = [];
  const answers = [
    ok(answer({ conversationId: 'c4', sorting: [{ column: 'price', direction: 'desc' }] })),
    Response.json({ ok: false, message: 'There is no colour column.' }, { status: 422 }),
    ok(answer()),
  ];
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return answers[bodies.length - 1] ?? Response.error();
  });
  const view = await render();
  try {
    expect(await view().assistant.ask('most expensive first')).toBe(true);
    await until(() => view().ids.join() === 'b,c,a');
    expect(await view().assistant.ask('red ones')).toBe(false);
    await until(() => view().assistant.error !== null && view().assistant.canUndo);

    view().assistant.reset();
    await until(() => !view().assistant.canUndo);
    expect(view().assistant.error).toBeNull();
    expect(view().assistant.undo()).toBe(false);
    expect(view().ids).toEqual(['b', 'c', 'a']);

    expect(await view().assistant.ask('all')).toBe(true);
    expect(bodies.map((body) => body.conversationId)).toEqual([undefined, 'c4', undefined]);
  } finally {
    fetchSpy.mockRestore();
  }
});

test('a question in flight when reset is called resolves false, with no error, and changes nothing', async () => {
  let send = () => {};
  const seen = new Promise<void>((resolve) => {
    send = resolve;
  });
  const fetchSpy = reply(
    seen.then(() => ok(answer({ sorting: [{ column: 'price', direction: 'desc' }] }))),
  );
  const view = await render();
  try {
    const asked = view().assistant.ask('most expensive first');
    await until(() => view().assistant.pending);
    view().assistant.reset();
    expect(await asked).toBe(false);
    await until(() => !view().assistant.pending);
    send();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view().ids).toEqual(['a', 'b', 'c']);
    expect(view().assistant.error).toBeNull();
    expect(view().assistant.canUndo).toBe(false);
  } finally {
    fetchSpy.mockRestore();
  }
});

test('never shows a raw error from the page to the user', async () => {
  extra = {
    headers: () => {
      throw new Error('session store unavailable');
    },
  };
  const view = await render();
  expect(await view().assistant.ask('q')).toBe(false);
  await until(() => view().assistant.error !== null);
  expect(view().assistant.error).toMatchObject({
    message: INVALID_ANSWER,
    code: UNEXPECTED_ERROR_CODE,
  });
  expect(view().assistant.error?.cause).toBeInstanceOf(Error);
});

test('a question that succeeds clears the error of the one before it', async () => {
  const fetchSpy = reply(
    Response.json({ ok: false, message: 'There is no colour column.' }, { status: 422 }),
    ok(answer()),
  );
  const view = await render();
  try {
    const first = view().assistant.ask('red ones');
    const second = view().assistant.ask('all');
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    // Let React render every update the two questions made.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view().assistant.error).toBeNull();
  } finally {
    fetchSpy.mockRestore();
  }
});

test('canUndo is false while a question is pending, and undo does nothing then', async () => {
  let send = () => {};
  const seen = new Promise<void>((resolve) => {
    send = resolve;
  });
  const fetchSpy = reply(
    ok(answer({ sorting: [{ column: 'price', direction: 'desc' }] })),
    seen.then(() => ok(answer({ sorting: [{ column: 'price', direction: 'asc' }] }))),
  );
  const view = await render();
  try {
    expect(await view().assistant.ask('most expensive first')).toBe(true);
    await until(() => view().assistant.canUndo);
    const asked = view().assistant.ask('cheapest first');
    await until(() => view().assistant.pending);
    expect(view().assistant.canUndo).toBe(false);
    expect(view().assistant.undo()).toBe(false);
    send();
    expect(await asked).toBe(true);
    await until(() => !view().assistant.pending);
    expect(view().assistant.canUndo).toBe(true);
    await until(() => view().ids.join() === 'a,c,b');
  } finally {
    fetchSpy.mockRestore();
  }
});

test('hides a column held in React state with the sorting, and undo puts both back', async () => {
  const fetchSpy = reply(
    ok(answer({ hiddenColumns: ['price'], sorting: [{ column: 'price', direction: 'desc' }] })),
  );
  const view = await render(ProductsWithColumns);
  try {
    expect(await view().assistant.ask('hide price, dearest first')).toBe(true);
    await until(() => !view().assistant.pending);
    expect(view().columns).toEqual(['name']);
    expect(view().ids).toEqual(['b', 'c', 'a']);
    expect(view().assistant.undo()).toBe(true);
    await until(() => view().ids.join() === 'a,b,c' && view().columns?.join() === 'name,price');
  } finally {
    fetchSpy.mockRestore();
  }
});
