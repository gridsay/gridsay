import type { PromptData } from '@gridsay/core';
import type { Grid } from './boundary';
import { adapt, type GridApi } from './grid';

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

/** A question in line: the id the grid gave, the id the answer brought, and where it went. */
type Call = { asked?: string | undefined; received?: string | undefined; to: string };

/** The answer for the grid, adapted when there is a grid to adapt it to. */
export async function finish(grid: Grid | null, data: PromptData): Promise<Sent> {
  return grid ? adapt(grid, data) : { response: data, applied: Promise.resolve() };
}

type Send = (
  query: string,
  context: string,
  conversationId: string | undefined,
  api: GridApi | null,
) => Promise<Sent>;
type Line = { queue: Promise<unknown>; pending?: Call | undefined };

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

/** One prompt at a time per grid, so a follow-up is sent after the previous answer is on it. */
export function oneAtATime(
  send: Send,
  grid: () => GridApi | null,
  /** Where questions go: the endpoint, credentials and privacy setting, as one comparable value. */
  to: string,
): PromptResolver {
  const unbound: Line = { queue: Promise.resolve() };
  const lineOf = (api: GridApi | null) => {
    if (!api) return unbound;
    let line = lines.get(api);
    if (!line) {
      line = { queue: Promise.resolve() };
      lines.set(api, line);
    }
    return line;
  };
  return (query, context, conversationId) => {
    const api = grid();
    const own = lineOf(api);
    const previous = { queue: own.queue, call: own.pending };
    const call: Call = { asked: conversationId, to };
    own.pending = call;
    const result = atMost(previous.queue, QUEUE_WAIT_MS).then(async (): Promise<Sent> => {
      // A prompt typed before the first answer of a new conversation belongs to that conversation,
      // but only where that conversation lives: the same endpoint, credentials and privacy setting.
      const prev = previous.call;
      const id =
        prev && prev.to === to && prev.asked === conversationId
          ? (prev.received ?? conversationId)
          : conversationId;
      const sent = await send(query, context, id, api);
      call.received = sent.response.conversationId;
      return sent;
    });
    // Once the answer is back the grid knows its conversation id, so a prompt sent without one
    // starts a new conversation, even while the helper is still applying the answer.
    const settle = () => {
      if (own.pending === call) own.pending = undefined;
    };
    void result.then(settle, settle);
    own.queue = result.then((sent) => sent.applied).catch(() => undefined);
    return result.then((sent) => sent.response);
  };
}
