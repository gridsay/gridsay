import { INVALID_ANSWER } from '@gridsay/core';
import { useCallback, useReducer, useRef, useState } from 'react';
import {
  type AssistantTable,
  createTableAssistant,
  type TableAssistant,
  type TableAssistantOptions,
} from './index';

export * from './index';

export type TableAssistantState = {
  /** Answers the question on the table. Resolves false when it could not; `error` then says why. */
  ask: (question: string) => Promise<boolean>;
  /** Puts back what the last answer changed. Returns false when there is nothing to undo. */
  undo: () => boolean;
  /** True when there is an applied answer to undo. A refusal leaves it unchanged. */
  canUndo: boolean;
  /** True while a question is being answered. */
  pending: boolean;
  /** Why the last question was not answered, as a sentence for the user; null otherwise. */
  error: string | null;
};

/** Reads through to the latest value, so the assistant made on the first render follows the props. */
function latest<T extends object>(ref: { readonly current: T }): T {
  return new Proxy(ref.current, { get: (_, key) => Reflect.get(ref.current, key) });
}

/** The table assistant for a React component: `ask`, `undo`, the pending state and the last error. */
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
  const [error, setError] = useState<string | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  const ask = useCallback(
    async (question: string) => {
      setError(null);
      setCount((n) => n + 1);
      try {
        await assistant.ask(question);
        return true;
      } catch (cause) {
        setError(cause instanceof Error && cause.message ? cause.message : INVALID_ANSWER);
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
  return { ask, undo, canUndo: assistant.canUndo, pending: count > 0, error };
}
