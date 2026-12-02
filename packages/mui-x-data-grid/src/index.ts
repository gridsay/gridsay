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
import { type GridApi, readSwitches, untestedGrid } from './grid';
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
  // One warning per resolver, for every part of the grid it could not read.
  let warned = false;
  const warn = (unread: string[]) => {
    if (warned || unread.length === 0) return;
    warned = true;
    console.warn(untestedGrid(unread));
  };
  const report = (name: string) => warn([name]);

  async function send(
    query: string,
    context: string,
    conversationId: string | undefined,
    api: GridApi | null,
  ) {
    const body: PromptRequest = { context, query, conversationId, options: promptOptions };
    const switches = api ? readSwitches(api) : undefined;
    if (api && switches) {
      const unread = [...switches.missing];
      body.grid = readSnapshot(api, switches.on, (name) => unread.push(name));
      warn(unread);
    }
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
    return finish(api, data, () => apiRef?.current === api, switches?.on, report);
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
