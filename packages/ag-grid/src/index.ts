import type { AgGridPromptData, AgGridPromptRequest } from '@gridsay/core';
import {
  CONNECTION_FAILED,
  INVALID_ANSWER,
  isRecord,
  promptOptionsOf,
  type RequestOptions,
  readEnvelope,
  requestHeaders,
} from '@gridsay/core';
import type { AgGridApi, StructuredSchemaParams } from './types';

export { CONNECTION_FAILED, INVALID_ANSWER, NOT_JSON, SIGN_IN } from '@gridsay/core';
export type { AgGridApi, StructuredSchemaFeature, StructuredSchemaParams } from './types';
export const NO_SCHEMA =
  "The assistant can't read this grid's schema. Register AiToolkitModule and GridStateModule.";
export const NO_STATE =
  "The assistant can't read this grid's state. Register AiToolkitModule and GridStateModule.";

export type AgGridAssistantOptions = RequestOptions & {
  /** Where the prompt is posted: your own proxy route, or the Gridsay gateway. */
  url: string;
  /** Passed to `getStructuredSchema`: what the schema leaves out, column descriptions, set values. */
  schema?: StructuredSchemaParams;
};

export type AgGridAssistant = {
  /** Answers the question on the grid and resolves with one sentence on what changed. */
  ask: (question: string) => Promise<string>;
  /**
   * Puts back what the last answer changed, leaving every other part of the grid as it is now.
   * Waits for earlier asks and undos, then resolves false when there is nothing to undo.
   */
  undo: () => Promise<boolean>;
};

const isAnswer = (value: unknown): value is AgGridPromptData =>
  isRecord(value) &&
  isRecord(value.gridState) &&
  Array.isArray(value.propertiesToIgnore) &&
  value.propertiesToIgnore.every((key) => typeof key === 'string') &&
  typeof value.explanation === 'string' &&
  typeof value.conversationId === 'string';

/** The AG Grid counterpart of `createPromptResolver`: give it the grid's API, ask in words. */
export function createAgGridAssistant(
  api: AgGridApi,
  options: AgGridAssistantOptions,
): AgGridAssistant {
  const promptOptions = promptOptionsOf(options);
  let conversationId: string | undefined;
  let last: { before: Record<string, unknown>; ignore: string[] } | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  function apply(state: Record<string, unknown>, ignore: string[]) {
    // AG Grid clears pivot columns for an absent/null pivot, but keeps pivot mode on.
    api.setState(
      state.pivot || ignore.includes('pivot')
        ? state
        : { ...state, pivot: { pivotMode: false, pivotColIds: [] } },
      ignore,
    );
  }

  function enqueue<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = queue.then(operation);
    queue = result.catch(() => undefined);
    return result;
  }

  async function send(query: string): Promise<string> {
    const schema = api.getStructuredSchema(options.schema);
    const state = api.getState();
    if (!isRecord(schema)) throw new Error(NO_SCHEMA);
    if (!isRecord(state)) throw new Error(NO_STATE);
    const body: AgGridPromptRequest = {
      query,
      schema,
      state,
      conversationId,
      options: promptOptions,
    };
    // Serialised now, and the state copied, so what the grid does next changes neither.
    const json = JSON.stringify(body);
    const before = structuredClone(state);
    const init = { method: 'POST', headers: await requestHeaders(options), body: json };
    let response: Response;
    try {
      response = await fetch(options.url, init);
    } catch {
      throw new Error(CONNECTION_FAILED);
    }
    const { data } = await readEnvelope(response);
    if (!isAnswer(data)) throw new Error(INVALID_ANSWER);

    const { gridState, propertiesToIgnore: ignore } = data;
    conversationId = data.conversationId;
    // A refusal sends back nothing to change; it must not replace what undo would restore.
    if (Object.keys(gridState).every((key) => ignore.includes(key))) return data.explanation;
    try {
      apply(gridState, ignore);
    } catch {
      try {
        apply(before, ignore);
      } catch {}
      throw new Error(INVALID_ANSWER);
    }
    last = { before, ignore };
    return data.explanation;
  }

  return {
    // One question at a time, so a follow-up is read from the grid after the previous answer is on it.
    ask(question) {
      return enqueue(() => send(question));
    },
    undo() {
      return enqueue(() => {
        if (!last) return false;
        const { before, ignore } = last;
        apply(before, ignore);
        last = undefined;
        return true;
      });
    },
  };
}
