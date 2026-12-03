import * as core from '@gridsay/core';
import {
  CONNECTION_FAILED_CODE,
  GridsayError,
  type PromptRequest,
  type RequestHeaders,
  type RequestOptions,
  UNEXPECTED_ERROR_CODE,
} from '@gridsay/core';
import { promptOptionsOf, readResponse, requestHeaders } from '@gridsay/core/internal';
import { type Failure, Grid, type Member } from './boundary';
import { type GridApi, gridWarning } from './grid';
import { finish, oneAtATime, type PromptResolver, type Sent } from './queue';
import { readSnapshot } from './snapshot';

export {
  CONNECTION_FAILED_CODE,
  GridsayError,
  INVALID_ANSWER_CODE,
  NOT_JSON_CODE,
  UNAUTHENTICATED_USER_CODE,
  UNEXPECTED_ERROR_CODE,
} from '@gridsay/core';

// The sentences may be reworded in a minor, so they are typed as text, not as their current
// words; the codes are the contract and keep their literal types.
export const CONNECTION_FAILED: string = core.CONNECTION_FAILED;
export const INVALID_ANSWER: string = core.INVALID_ANSWER;
export const NOT_JSON: string = core.NOT_JSON;
export const UNAUTHENTICATED_USER: string = core.UNAUTHENTICATED_USER;
export type { PromptResolver } from './queue';

export type PromptResolverOptions = {
  /** Where the prompt is posted: your own proxy route, or the Gridsay gateway. */
  url: string;
  /** With it, the helper describes the grid to the server and adapts answers to the grid. */
  apiRef?: { readonly current: GridApi | null } | undefined;
  /** Added to each request. */
  headers?: RequestHeaders | (() => RequestHeaders | Promise<RequestHeaders>) | undefined;
  /** A publishable key, sent as `x-api-key`. */
  publishableKey?: string | undefined;
  /** The end user's token, fetched for every request and sent as a bearer token. */
  getToken?: RequestOptions['getToken'] | undefined;
  additionalContext?: string | undefined;
  privateMode?: boolean | undefined;
  /** Your id for the end user. */
  referenceId?: string | undefined;
};

/**
 * Where a resolver's questions go, as one value two resolvers can compare: the URL, the publishable
 * key, the privacy setting, the reference id and the header values. A function (`headers` or
 * `getToken` given as one) counts by being set, not by identity: a resolver re-created on every
 * render gets a new function each time and must keep its conversation.
 */
function destinationOf(options: PromptResolverOptions): string {
  const { url, publishableKey, privateMode, referenceId, headers, getToken } = options;
  const headerValues =
    typeof headers === 'function'
      ? 'function'
      : headers
        ? Object.entries(headers)
            .map(([name, value]) => [name.toLowerCase(), value])
            .sort(([a = ''], [b = '']) => (a < b ? -1 : a > b ? 1 : 0))
        : null;
  return JSON.stringify([
    url,
    publishableKey ?? null,
    privateMode ?? false,
    referenceId ?? null,
    headerValues,
    getToken ? 'function' : null,
  ]);
}

/** These options admit an explicit `undefined`; core's, as published, do not: such entries go. */
function requestOptionsOf(options: PromptResolverOptions): RequestOptions {
  const result: RequestOptions = {};
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) Object.assign(result, { [key]: value });
  }
  return result;
}

/** Replaces `unstable_gridDefaultPromptResolver` as the grid's `onPrompt`. */
export function createPromptResolver(options: PromptResolverOptions): PromptResolver {
  const { url, apiRef } = options;
  const requestOptions = requestOptionsOf(options);
  const promptOptions = promptOptionsOf(requestOptions);
  // Each part of the grid that fails is reported once per resolver, by the first question to meet
  // it (its owner), once that question has settled, whatever it ended in. The first question to
  // meet any failure prints the full warning; other owners print one short line per part.
  // Ownership is taken when the failure happens, so an earlier error is never lost to a question
  // that settles first. Bounded by `MEMBERS`.
  let holder: Failure[] | undefined;
  const owner = new Map<Member, Failure[]>();

  async function send(
    query: string,
    context: string,
    conversationId: string | undefined,
    api: GridApi | null,
  ): Promise<Sent> {
    const failures: Failure[] = [];
    const flush = () => {
      const mine = failures.filter((f) => owner.get(f.member) === failures);
      if (mine.length === 0) return;
      if (holder === failures) {
        console.warn(gridWarning(mine.map((f) => f.member)), ...mine.map((f) => f.error));
        return;
      }
      const printed = new Set<Member>();
      for (const { member, error } of mine) {
        if (printed.has(member)) continue;
        printed.add(member);
        console.warn(
          `@gridsay/mui-x-data-grid: ${member} could not be read or changed; skipped.`,
          error,
        );
      }
    };
    /** Logs, then lets go of what was thrown: an error can hold on to a grid that is gone. */
    const report = () => {
      flush();
      failures.length = 0;
    };
    const grid = api
      ? new Grid(api, (failure) => {
          failures.push(failure);
          if (!owner.has(failure.member)) owner.set(failure.member, failures);
          holder ??= failures;
        })
      : null;
    try {
      const sent = await ask(grid, query, context, conversationId);
      return { ...sent, applied: sent.applied.finally(report) };
    } catch (error) {
      report();
      // The grid shows a rejection's message as it is: what the page throws must not reach users.
      if (error instanceof GridsayError) throw error;
      throw new GridsayError(INVALID_ANSWER, { code: UNEXPECTED_ERROR_CODE, cause: error });
    }
  }

  async function ask(
    grid: Grid | null,
    query: string,
    context: string,
    conversationId: string | undefined,
  ): Promise<Sent> {
    const body: PromptRequest = { context, query, options: promptOptions };
    if (conversationId !== undefined) body.conversationId = conversationId;
    // The helper reads the grid only while it is in the document; otherwise the question goes out
    // as from the grid's own resolver.
    if (grid?.connected()) {
      const columns = grid.columns();
      body.grid = readSnapshot(grid, columns, grid.switches());
    }
    const init = {
      method: 'POST',
      headers: await requestHeaders(requestOptions),
      body: JSON.stringify(body),
    };
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (cause) {
      throw new GridsayError(CONNECTION_FAILED, { code: CONNECTION_FAILED_CODE, cause });
    }
    const data = await readResponse(response);
    return finish(grid, data);
  }

  return oneAtATime(send, () => apiRef?.current ?? null, destinationOf(options));
}
