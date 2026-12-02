import {
  type AgGridPromptData,
  type AgGridPromptRequest,
  CANNOT_APPLY_CODE,
  CONNECTION_FAILED,
  CONNECTION_FAILED_CODE,
  GridsayError,
  INVALID_ANSWER,
  INVALID_ANSWER_CODE,
  type RequestOptions,
  UNEXPECTED_ERROR_CODE,
} from '@gridsay/core';
import { isRecord, promptOptionsOf, readEnvelope, requestHeaders } from '@gridsay/core/internal';
import type { AgGridApi, AgGridColumn, StructuredSchemaParams } from './types';

export {
  CANNOT_APPLY_CODE,
  CONNECTION_FAILED,
  CONNECTION_FAILED_CODE,
  GridsayError,
  INVALID_ANSWER,
  INVALID_ANSWER_CODE,
  NOT_JSON,
  NOT_JSON_CODE,
  UNAUTHENTICATED_USER,
  UNAUTHENTICATED_USER_CODE,
  UNEXPECTED_ERROR_CODE,
} from '@gridsay/core';
export type {
  AgGridApi,
  AgGridColumn,
  StructuredSchemaFeature,
  StructuredSchemaParams,
} from './types';
export const NO_SCHEMA =
  "The assistant can't read this grid's schema. Register AiToolkitModule and GridStateModule.";
export const NO_STATE =
  "The assistant can't read this grid's state. Register AiToolkitModule and GridStateModule.";
export const NO_SCHEMA_CODE = 'no_schema';
export const NO_STATE_CODE = 'no_state';

export type AgGridAssistantOptions = RequestOptions & {
  /** Where the prompt is posted: your own proxy route, or the Gridsay gateway. */
  url: string;
  /** Passed to `getStructuredSchema`: what the schema leaves out, column descriptions, set values. */
  schema?: StructuredSchemaParams;
};

/** What `ask` resolves with. An object, so that later fields are additions. */
export type AgGridAnswer = {
  /** One sentence for the user on what changed, or why nothing did. */
  explanation: string;
};

export type AgGridAssistant = {
  /**
   * Answers the question on the grid and resolves with one sentence on what changed. Every failure
   * is a `GridsayError`. Applying is best effort: a grid that refuses partway may keep some changes.
   */
  ask: (question: string) => Promise<AgGridAnswer>;
  /**
   * Puts back what the last answer changed, leaving every other part of the grid as it is now.
   * Waits for earlier asks and undos, then resolves false when there is nothing to undo. Best
   * effort: when the grid refuses, it rejects with `CANNOT_APPLY_CODE` and keeps the snapshot to retry.
   */
  undo: () => Promise<boolean>;
};

/**
 * In pivot mode AG Grid 36 builds these sections from the pivot result columns, or leaves them out
 * when none can group or pivot, so no answer could leave pivot mode. The ones read before it can.
 */
const PIVOT_SECTIONS = ['pivot', 'rowGroup'];
const inPivotMode = (state: Record<string, unknown>) =>
  isRecord(state.pivot) && state.pivot.pivotMode === true;

function pivotSections(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  return Object.fromEntries(
    PIVOT_SECTIONS.filter((key) => key in properties).map((key) => [key, properties[key]]),
  );
}

/** Each remembered list, and what a column must still allow to stay in it. */
const COLUMN_LISTS = {
  rowGroup: { list: 'groupColIds', allows: (column: AgGridColumn) => column.isAllowRowGroup() },
  pivot: { list: 'pivotColIds', allows: (column: AgGridColumn) => column.isAllowPivot() },
} as const;

/** The remembered sections, naming only the columns the grid has now and that still allow it. */
function current(sections: Record<string, unknown>, api: AgGridApi): Record<string, unknown> {
  const result = { ...sections };
  for (const [key, rule] of Object.entries(COLUMN_LISTS)) {
    const section = sections[key];
    if (!isRecord(section) || !isRecord(section.properties)) continue;
    const list = section.properties[rule.list];
    if (!isRecord(list) || !isRecord(list.items) || !Array.isArray(list.items.enum)) continue;
    const ids = list.items.enum.filter((id) => {
      const column = typeof id === 'string' ? api.getColumn(id) : null;
      return column !== null && rule.allows(column);
    });
    const { enum: _, ...items } = list.items;
    // An empty enum is refused as admitting nothing; no item at all says the same and is not.
    const kept = ids.length
      ? { ...list, items: { ...items, enum: ids } }
      : { ...list, items, maxItems: 0 };
    result[key] = { ...section, properties: { ...section.properties, [rule.list]: kept } };
  }
  return result;
}

function withSections(schema: Record<string, unknown>, sections: Record<string, unknown>) {
  const required = Array.isArray(schema.required) ? schema.required : [];
  const added = Object.keys(sections);
  return {
    ...schema,
    properties: { ...(isRecord(schema.properties) ? schema.properties : {}), ...sections },
    required: [...required.filter((key) => !added.includes(key)), ...added],
  };
}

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
  // The pivot and row-group sections of the last schema read outside pivot mode.
  let outsidePivot: Record<string, unknown> = {};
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

  async function send(query: string): Promise<AgGridAnswer> {
    const schema = api.getStructuredSchema(options.schema);
    const state = api.getState();
    if (!isRecord(schema)) throw new GridsayError(NO_SCHEMA, { code: NO_SCHEMA_CODE });
    if (!isRecord(state)) throw new GridsayError(NO_STATE, { code: NO_STATE_CODE });
    const pivoting = inPivotMode(state);
    if (!pivoting) outsidePivot = pivotSections(schema);
    const body: AgGridPromptRequest = {
      query,
      schema: pivoting ? withSections(schema, current(outsidePivot, api)) : schema,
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
    } catch (cause) {
      throw new GridsayError(CONNECTION_FAILED, { code: CONNECTION_FAILED_CODE, cause });
    }
    const { data } = await readEnvelope(response);
    if (!isAnswer(data)) {
      throw new GridsayError(INVALID_ANSWER, {
        code: INVALID_ANSWER_CODE,
        status: response.status,
      });
    }

    const { gridState, propertiesToIgnore: ignore } = data;
    conversationId = data.conversationId;
    // A refusal sends back nothing to change; it must not replace what undo would restore.
    if (Object.keys(gridState).every((key) => ignore.includes(key))) {
      return { explanation: data.explanation };
    }
    try {
      apply(gridState, ignore);
    } catch (cause) {
      try {
        apply(before, ignore);
      } catch {
        // Part of the answer may still be on the grid: undo can try to put the snapshot back.
        last = { before, ignore };
      }
      // The grid refused the answer: the message stays this helper's, the code says what happened.
      throw new GridsayError(INVALID_ANSWER, { code: CANNOT_APPLY_CODE, cause });
    }
    last = { before, ignore };
    return { explanation: data.explanation };
  }

  return {
    // One question at a time, so a follow-up is read from the grid after the previous answer is on it.
    ask(question) {
      return enqueue(() =>
        send(question).catch((cause: unknown) => {
          // Reading or serialising the grid's schema or state threw: never reject with a raw error.
          if (cause instanceof GridsayError) throw cause;
          throw new GridsayError(INVALID_ANSWER, { code: UNEXPECTED_ERROR_CODE, cause });
        }),
      );
    },
    undo() {
      return enqueue(() => {
        if (!last) return false;
        const { before, ignore } = last;
        try {
          apply(before, ignore);
        } catch (cause) {
          throw new GridsayError(INVALID_ANSWER, { code: CANNOT_APPLY_CODE, cause });
        }
        last = undefined;
        return true;
      });
    },
  };
}
