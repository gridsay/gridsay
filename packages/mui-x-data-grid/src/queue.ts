import type { PromptData } from '@gridsay/core';
import type { Grid } from './boundary';
import { adapt, type GridApi, type Visibility } from './grid';

/**
 * The grid's `onPrompt`, declared here so a grid release cannot change it. A test checks it still
 * fits the grid's own prop at the tested version.
 */
export type PromptResolver = (
  prompt: string,
  context: string,
  conversationId?: string,
) => Promise<PromptData>;

/** An answer ready for the grid; `applied` settles once the helper's own changes are done. */
export type Sent = { response: PromptData; applied: Promise<void> };

/** The answer for the grid, adapted when there is a grid to adapt it to. */
export async function finish(
  grid: Grid | null,
  answer: PromptData,
  visibility: Visibility | undefined,
): Promise<Sent> {
  if (grid) return adapt(grid, answer, visibility);
  // Without a grid nothing was offered: a field only the helper applies is dropped.
  const { hiddenColumns, ...response } = answer;
  return { response, applied: Promise.resolve() };
}

type Send = (
  query: string,
  context: string,
  conversationId: string | undefined,
  grid: WeakRef<GridApi> | null,
) => Promise<Sent>;
type Line = { queue: Promise<unknown> };

/**
 * The one bound on the line: a question waits at most this long for the one before it on the same
 * grid, then is sent anyway. The request itself, like MUI's own resolver's, has no time limit.
 */
export const QUEUE_WAIT_MS = 60_000;

/** `promise`, or nothing once `ms` have passed; the timer never outlives it. */
function atMost(promise: Promise<unknown>, ms: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([promise, elapsed]).finally(() => clearTimeout(timer));
}

/**
 * One line per grid API instance, shared by every resolver created for that grid (the README's
 * `useMemo` makes a new one when `apiRef` changes), kept weakly: a grid that is gone takes its line.
 */
const lines = new WeakMap<GridApi, Line>();

const lineOf = (api: GridApi): Line => {
  let line = lines.get(api);
  if (!line) {
    line = { queue: Promise.resolve() };
    lines.set(api, line);
  }
  return line;
};

/**
 * One prompt at a time per grid, so a follow-up is sent after the previous answer is on it. Each
 * question carries exactly the conversation id the grid gave it, as with MUI's own resolver.
 */
export function oneAtATime(send: Send, grid: () => GridApi | null): PromptResolver {
  const unbound: Line = { queue: Promise.resolve() };
  return (query, context, conversationId) => {
    const api = grid();
    const own = api ? lineOf(api) : unbound;
    // Across the wait, only a weak reference: a grid unmounted meanwhile is not kept alive.
    const weak = api ? new WeakRef(api) : null;
    const result = atMost(own.queue, QUEUE_WAIT_MS).then(() =>
      send(query, context, conversationId, weak),
    );
    own.queue = result.then((sent) => sent.applied).catch(() => undefined);
    return result.then((sent) => sent.response);
  };
}
