import { type Features, GridsayError, INVALID_ANSWER } from '@gridsay/core';
import { useCallback, useReducer, useRef, useState } from 'react';
import {
  type AssistantTable,
  createTableAssistant,
  RESET_CODE,
  type TableAssistant,
  type TableAssistantOptions,
  UNEXPECTED_ERROR_CODE,
} from './index';

export * from './index';

export type TableAssistantState = {
  /**
   * Answers the question on the table, with `features` over the page's for this question only.
   * Resolves false when it could not; `error` then says why, unless `reset()` was called before
   * the answer arrived.
   */
  ask: {
    (question: string): Promise<boolean>;
    (question: string, options: { features?: Features } | undefined): Promise<boolean>;
  };
  /**
   * Puts back what the last answer changed. Returns false, doing nothing, when there is nothing to
   * undo or a question is pending.
   */
  undo: () => boolean;
  /**
   * Starts a new conversation, forgets what `undo` would put back and clears `error`;
   * the table stays as it is. A question still waiting for its answer changes the table no further;
   * its request is not cancelled, so the server may still answer it, and charge for it.
   */
  reset: () => void;
  /** True when there is an applied answer to undo and `pending` is false. */
  canUndo: boolean;
  /** True while a question is being answered. */
  pending: boolean;
  /**
   * Why the last question was not answered; null otherwise. Show `error.message` to the user, and
   * read `code`, `status`, `retryAfter` and `detail` to tell failures apart.
   */
  error: GridsayError | null;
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
  const [error, setError] = useState<GridsayError | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  const ask = useCallback(
    async (question: string, options?: { features?: Features }) => {
      setError(null);
      setCount((n) => n + 1);
      try {
        await assistant.ask(question, options);
        setError(null);
        return true;
      } catch (cause) {
        if (cause instanceof GridsayError && cause.code === RESET_CODE) return false;
        // The assistant rejects only with a GridsayError; anything else never reaches the user as is.
        setError(
          cause instanceof GridsayError
            ? cause
            : new GridsayError(INVALID_ANSWER, { code: UNEXPECTED_ERROR_CODE, cause }),
        );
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
      setError(null);
      refresh();
    }
    return restored;
  }, [assistant]);
  const reset = useCallback(() => {
    assistant.reset();
    setError(null);
    refresh();
  }, [assistant]);
  return {
    ask,
    undo,
    reset,
    canUndo: assistant.canUndo,
    pending: count > 0,
    error,
  };
}
