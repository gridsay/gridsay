import type { PromptData } from '@gridsay/core';
import { adapt, type GridApi, type Mounted, type Report, type Switches } from './grid';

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

type Send = (
  query: string,
  context: string,
  conversationId: string | undefined,
  api: GridApi | null,
) => Promise<Sent>;
type Call = { asked?: string; received?: string };

export const finish = (
  api: GridApi | null,
  data: PromptData,
  mounted: Mounted,
  on: Switches | undefined,
  report: Report,
) =>
  api && mounted()
    ? adapt(api, data, mounted, on, report)
    : { response: data, applied: Promise.resolve() };

type Line = { api: GridApi | null; queue: Promise<unknown>; pending?: Call };

/**
 * One prompt at a time per grid, so a follow-up is sent after the previous answer is on the grid.
 * A new grid on the same `apiRef` starts its own line: it neither waits for the old grid's reply
 * nor joins its conversation.
 */
export function oneAtATime(send: Send, grid: () => GridApi | null): PromptResolver {
  let line: Line = { api: grid(), queue: Promise.resolve() };
  return (query, context, conversationId) => {
    const api = grid();
    if (api !== line.api) line = { api, queue: Promise.resolve() };
    const own = line;
    const previous = { queue: own.queue, call: own.pending };
    const call: Call = { asked: conversationId };
    own.pending = call;
    const result = previous.queue.then(async (): Promise<Sent> => {
      // A prompt typed before the first answer of a new conversation belongs to that conversation.
      const prev = previous.call;
      const id =
        prev && prev.asked === conversationId ? (prev.received ?? conversationId) : conversationId;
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
