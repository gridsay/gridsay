import type { PromptData } from '@gridsay/core';
import type { DataGridPremiumProps } from '@mui/x-data-grid-premium';
import { adapt, type GridApi } from './grid';

export type PromptResolver = NonNullable<DataGridPremiumProps['onPrompt']>;

/** An answer ready for the grid; `applied` settles once the helper's own changes are done. */
export type Sent = { response: PromptData; applied: Promise<void> };

type Send = (query: string, context: string, conversationId: string | undefined) => Promise<Sent>;
type Call = { asked?: string; received?: string };

export const finish = (api: GridApi | null, data: PromptData): Promise<Sent> | Sent =>
  api ? adapt(api, data) : { response: data, applied: Promise.resolve() };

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
