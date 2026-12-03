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

type Call = { asked?: string | undefined; received?: string | undefined };

/** The answer for the grid, adapted when there is a grid to adapt it to. */
export async function finish(grid: Grid | null, data: PromptData): Promise<Sent> {
  return grid ? adapt(grid, data) : { response: data, applied: Promise.resolve() };
}

/** One question, from the moment it is asked; it watches its grid while it waits in line. */
export type Question = {
  /** Sends it, once the questions before it on the same grid are done. */
  run: (conversationId: string | undefined) => void;
  /** The answer. Never settles for a question abandoned because its grid is gone. */
  outcome: Promise<Sent>;
  /** Always settles: answered and applied, failed, or abandoned. */
  done: Promise<void>;
};

type Line = { queue: Promise<void>; pending?: Call | undefined };

/**
 * One prompt at a time per grid instance, so a follow-up is sent after the previous answer is on
 * the grid. Lines are kept per instance, weakly: a grid that is gone takes its line with it.
 */
export function oneAtATime(
  begin: (api: GridApi | null, query: string, context: string) => Question,
  grid: () => GridApi | null,
): PromptResolver {
  const lines = new WeakMap<GridApi, Line>();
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
    const question = begin(api, query, context);
    const previous = { queue: own.queue, call: own.pending };
    const call: Call = { asked: conversationId };
    own.pending = call;
    own.queue = question.done;
    void previous.queue.then(() => {
      // A prompt typed before the first answer of a new conversation belongs to that conversation.
      const prev = previous.call;
      question.run(
        prev && prev.asked === conversationId ? (prev.received ?? conversationId) : conversationId,
      );
    });
    // Once the answer is back the grid knows its conversation id, so a prompt sent without one
    // starts a new conversation, even while the helper is still applying the answer.
    const settle = () => {
      if (own.pending === call) own.pending = undefined;
    };
    const outcome = question.outcome.then((sent) => {
      call.received = sent.response.conversationId;
      return sent;
    });
    void outcome.then(settle, settle);
    void question.done.then(settle);
    return outcome.then((sent) => sent.response);
  };
}
