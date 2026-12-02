import type { PromptRequest } from '@gridsay/core';
import {
  CONNECTION_FAILED,
  type Headers,
  promptOptionsOf,
  readResponse,
  requestHeaders,
} from '@gridsay/core';
import type { GridApi } from './grid';
import { finish, oneAtATime, type PromptResolver } from './queue';
import { readSnapshot } from './snapshot';

export { CONNECTION_FAILED, INVALID_ANSWER, NOT_JSON, SIGN_IN } from '@gridsay/core';
export type { PromptResolver } from './queue';

export type PromptResolverOptions = {
  /** Where the prompt is posted: your own proxy route, or the Gridsay gateway. */
  url: string;
  /** With it, the helper describes the grid to the server and adapts answers to the grid. */
  apiRef?: { readonly current: GridApi | null };
  /** Added to each request. */
  headers?: Headers | (() => Headers | Promise<Headers>);
  /** A publishable key, sent as `x-api-key`. */
  publishableKey?: string;
  /** The end user's token, fetched for every request and sent as a bearer token. */
  getToken?: () => string | Promise<string>;
  additionalContext?: string;
  privateMode?: boolean;
  /** Your id for the end user. */
  referenceId?: string;
};

/** Replaces `unstable_gridDefaultPromptResolver` as the grid's `onPrompt`. */
export function createPromptResolver(options: PromptResolverOptions): PromptResolver {
  const { url, apiRef } = options;
  const promptOptions = promptOptionsOf(options);

  async function send(query: string, context: string, conversationId: string | undefined) {
    const api = apiRef?.current ?? null;
    const body: PromptRequest = { context, query, conversationId, options: promptOptions };
    if (api) body.grid = readSnapshot(api);
    const init = {
      method: 'POST',
      headers: await requestHeaders(options),
      body: JSON.stringify(body),
    };
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch {
      throw new Error(CONNECTION_FAILED);
    }
    const data = await readResponse(response);
    return finish(api, data);
  }

  return oneAtATime(send);
}
