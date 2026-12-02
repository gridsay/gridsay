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
import { type Failure, Grid, type Member, type Switches } from './boundary';
import { type GridApi, gridWarning } from './grid';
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
  // Each part of the grid that fails is reported once per resolver, when the question that met it
  // has settled, whatever it ended in: the first question to meet a failure prints the full
  // warning, later questions one short line per part not reported yet. Bounded by `MEMBERS`.
  let holder: Failure[] | undefined;
  const reported = new Set<Member>();

  async function send(
    query: string,
    context: string,
    conversationId: string | undefined,
    api: GridApi | null,
  ) {
    const failures: Failure[] = [];
    const flush = () => {
      const fresh = failures.filter((f) => !reported.has(f.member));
      if (holder === failures && fresh.length > 0) {
        console.warn(gridWarning(fresh.map((f) => f.member)), ...fresh.map((f) => f.error));
      } else {
        for (const { member, error } of fresh) {
          if (reported.has(member)) continue;
          console.warn(
            `@gridsay/mui-x-data-grid: ${member} could not be read or changed; skipped.`,
            error,
          );
          reported.add(member);
        }
      }
      for (const { member } of fresh) reported.add(member);
    };
    const grid = api
      ? new Grid(
          api,
          () => apiRef?.current === api,
          (failure) => {
            failures.push(failure);
            holder ??= failures;
          },
        )
      : null;
    try {
      const body: PromptRequest = { context, query, conversationId, options: promptOptions };
      let on: Switches | undefined;
      if (grid) {
        const columns = grid.columns();
        on = grid.switches();
        body.grid = readSnapshot(grid, columns, on);
      }
      const sent = await ask(body, grid, on);
      return { ...sent, applied: sent.applied.finally(flush) };
    } catch (error) {
      flush();
      throw error;
    }
  }

  async function ask(body: PromptRequest, grid: Grid | null, on: Switches | undefined) {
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
    return finish(grid, data, on);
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
