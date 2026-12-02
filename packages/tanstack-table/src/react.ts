import { GridsayError, INVALID_ANSWER } from '@gridsay/core';
import { useCallback, useReducer, useRef, useState } from 'react';
import {
  type AssistantTable,
  createTableAssistant,
  RESET,
  type TableAssistant,
  type TableAssistantOptions,
} from './index';

export * from './index';

export type TableAssistantState = {
  /**
   * Answers the question on the table. Resolves false when it could not; `error` then says why,
   * unless `reset()` was called before the answer arrived.
   */
  ask: (question: string) => Promise<boolean>;
  /** Puts back what the last answer changed. Returns false when there is nothing to undo. */
  undo: () => boolean;
  /**
   * Starts a new conversation, forgets what `undo` would put back and clears `error` and `failure`;
   * the table stays as it is. A question still waiting for its answer never changes the table.
   */
  reset: () => void;
  /** True when there is an applied answer to undo. A refusal leaves it unchanged. */
  canUndo: boolean;
  /** True while a question is being answered. */
  pending: boolean;
  /** Why the last question was not answered, as a sentence for the user; null otherwise. */
  error: string | null;
  /** The whole error behind `error`, with its `code`, `status`, `retryAfter` and `detail`; null otherwise. */
  failure: GridsayError | null;
};

/** Reads through to the latest value, so the assistant made on the first render follows the props. */
function latest<T extends object>(ref: { readonly current: T }): T {
  return new Proxy(ref.current, { get: (_, key) => Reflect.get(ref.current, key) });
}

/** The table assistant for a React component: `ask`, `undo`, `reset`, the pending state and the last error. */
export function useTableAssistant(
  table: AssistantTable,
  options: TableAssistantOptions,
): TableAssistantState {
  const tableRef = useRef(table);
  const optionsRef = useRef(options);
  tableRef.current = table;
  optionsRef.current = options;
  // `useTable` hands out a new table object on every state change; the conversation and undo stay.
  const [assistant] = useState<TableAssistant>(() =>
    createTableAssistant(latest(tableRef), latest(optionsRef)),
  );
  const [count, setCount] = useState(0);
  const [failure, setFailure] = useState<GridsayError | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  const ask = useCallback(
    async (question: string) => {
      setFailure(null);
      setCount((n) => n + 1);
      try {
        await assistant.ask(question);
        return true;
      } catch (cause) {
        if (cause instanceof GridsayError && cause.message === RESET) return false;
        const message = cause instanceof Error && cause.message ? cause.message : INVALID_ANSWER;
        setFailure(cause instanceof GridsayError ? cause : new GridsayError(message, { cause }));
        return false;
      } finally {
        setCount((n) => n - 1);
      }
    },
    [assistant],
  );
  const undo = useCallback(() => {
    const restored = assistant.undo();
    if (restored) {
      setFailure(null);
      refresh();
    }
    return restored;
  }, [assistant]);
  const reset = useCallback(() => {
    assistant.reset();
    setFailure(null);
    refresh();
  }, [assistant]);
  return {
    ask,
    undo,
    reset,
    canUndo: assistant.canUndo,
    pending: count > 0,
    error: failure?.message ?? null,
    failure,
  };
}
