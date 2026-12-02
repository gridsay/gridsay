import {
  CONNECTION_FAILED,
  CONNECTION_FAILED_CODE,
  GridsayError,
  INVALID_ANSWER,
  type PromptRequest,
  type RequestHeaders,
  type RequestOptions,
  UNEXPECTED_ERROR_CODE,
} from '@gridsay/core';
import { promptOptionsOf, readResponse, requestHeaders } from '@gridsay/core/internal';
import { type GridApi, type Report, readSwitches, type Switches, untestedGrid } from './grid';
import { finish, oneAtATime, type PromptResolver } from './queue';
import { readSnapshot } from './snapshot';

export {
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
export type { PromptResolver } from './queue';

export type PromptResolverOptions = {
  /** Where the prompt is posted: your own proxy route, or the Gridsay gateway. */
  url: string;
  /** With it, the helper describes the grid to the server and adapts answers to the grid. */
  apiRef?: { readonly current: GridApi | null };
  /** Added to each request. */
  headers?: RequestHeaders | (() => RequestHeaders | Promise<RequestHeaders>);
  /** A publishable key, sent as `x-api-key`. */
  publishableKey?: string;
  /** The end user's token, fetched for every request and sent as a bearer token. */
  getToken?: RequestOptions['getToken'];
  additionalContext?: string;
  privateMode?: boolean;
  /** Your id for the end user. */
  referenceId?: string;
};

/** Replaces `unstable_gridDefaultPromptResolver` as the grid's `onPrompt`. */
export function createPromptResolver(options: PromptResolverOptions): PromptResolver {
  const { url, apiRef } = options;
  const promptOptions = promptOptionsOf(options);
  // One warning per resolver, printed once the first question that met an unreadable part of the
  // grid is done, naming every part that question could not read.
  let warned = false;
  const warn = (unread: string[]) => {
    if (warned || unread.length === 0) return;
    warned = true;
    console.warn(untestedGrid(unread));
  };

  async function send(
    query: string,
    context: string,
    conversationId: string | undefined,
    api: GridApi | null,
  ) {
    const body: PromptRequest = { context, query, conversationId, options: promptOptions };
    const unread: string[] = [];
    const report = (name: string) => {
      if (!unread.includes(name)) unread.push(name);
    };
    const switches = api ? readSwitches(api) : undefined;
    if (api && switches) {
      unread.push(...switches.missing);
      body.grid = readSnapshot(api, switches.on, report);
    }
    try {
      const sent = await ask(body, api, switches?.on, report);
      return { ...sent, applied: sent.applied.finally(() => warn(unread)) };
    } catch (error) {
      warn(unread);
      throw error;
    }
  }

  async function ask(
    body: PromptRequest,
    api: GridApi | null,
    on: Switches | undefined,
    report: Report,
  ) {
    const init = {
      method: 'POST',
      headers: await requestHeaders(options),
      body: JSON.stringify(body),
    };
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (cause) {
      throw new GridsayError(CONNECTION_FAILED, { code: CONNECTION_FAILED_CODE, cause });
    }
    const data = await readResponse(response);
    // Unmounted, or replaced, while the question was out: the helper no longer touches that grid.
    return finish(api, data, () => apiRef?.current === api, on, report);
  }

  // The grid shows a rejection's message as it is: what the page throws must not reach users.
  return oneAtATime(
    (query, context, conversationId, api) =>
      send(query, context, conversationId, api).catch((cause: unknown) => {
        if (cause instanceof GridsayError) throw cause;
        throw new GridsayError(INVALID_ANSWER, { code: UNEXPECTED_ERROR_CODE, cause });
      }),
    () => apiRef?.current ?? null,
  );
}
