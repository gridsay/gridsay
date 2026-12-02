import type { PromptData } from '@gridsay/core';
import { adapt, type GridApi, type Mounted, type Switches } from './grid';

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

type Send = (query: string, context: string, conversationId: string | undefined) => Promise<Sent>;
type Call = { asked?: string; received?: string };

export const finish = (
  api: GridApi | null,
  data: PromptData,
  mounted: Mounted,
  on: Switches | undefined,
) =>
  api && mounted() ? adapt(api, data, mounted, on) : { response: data, applied: Promise.resolve() };

/** One prompt at a time, so a follow-up is sent after the previous answer is on the grid. */
export function oneAtATime(send: Send): PromptResolver {
  let queue: Promise<unknown> = Promise.resolve();
  let pending: Call | undefined;
  return (query, context, conversationId) => {
    const previous = { queue, call: pending };
    const call: Call = { asked: conversationId };
    pending = call;
    const result = previous.queue.then(async (): Promise<Sent> => {
      // A prompt typed before the first answer of a new conversation belongs to that conversation.
      const prev = previous.call;
      const id =
        prev && prev.asked === conversationId ? (prev.received ?? conversationId) : conversationId;
      const sent = await send(query, context, id);
      call.received = sent.response.conversationId;
      return sent;
    });
    // Once the answer is back the grid knows its conversation id, so a prompt sent without one
    // starts a new conversation, even while the helper is still applying the answer.
    const settle = () => {
      if (pending === call) pending = undefined;
    };
    void result.then(settle, settle);
    queue = result.then((sent) => sent.applied).catch(() => undefined);
    return result.then((sent) => sent.response);
  };
}
