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
import { type Failure, Grid, type Member } from './boundary';
import { type GridApi, gridWarning } from './grid';
import { finish, oneAtATime, type PromptResolver, type Question, type Sent } from './queue';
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

  /**
   * A question's life. Its grid is the API instance on `apiRef` when it is asked, whatever ref
   * object reaches it later. When that grid is gone, the question is abandoned in silence: its
   * request is aborted, nothing of a reply is applied, and its promise never settles, because the
   * grid would show a rejection in the conversation the next grid may share.
   */
  function begin(api: GridApi | null, query: string, context: string): Question {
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
    const grid = api
      ? new Grid(api, (failure) => {
          failures.push(failure);
          if (!owner.has(failure.member)) owner.set(failure.member, failures);
          holder ??= failures;
        })
      : null;
    const controller = new AbortController();
    let answer: (sent: Sent) => void = () => {};
    let refuse: (error: unknown) => void = () => {};
    const outcome = new Promise<Sent>((resolve, reject) => {
      answer = resolve;
      refuse = reject;
    });
    let close: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      close = resolve;
    });
    let ended = false;
    let abandoned = false;
    let stop: () => void = () => {};
    const end = () => {
      if (ended) return;
      ended = true;
      stop();
      flush();
      close();
      // Nothing of the question outlives it.
      answer = () => {};
      refuse = () => {};
    };
    const abandon = () => {
      if (abandoned) return;
      abandoned = true;
      controller.abort();
      end();
    };
    if (grid) stop = grid.watch(abandon);

    return {
      outcome,
      done,
      run(conversationId) {
        // A grid gone while this question waited in line: dropped without being sent.
        if (abandoned || grid?.gone()) return abandon();
        ask(grid, query, context, conversationId, controller.signal).then(
          (sent) => {
            if (abandoned || grid?.gone()) return abandon();
            answer(sent);
            void sent.applied.finally(end);
          },
          (error: unknown) => {
            if (abandoned || grid?.gone()) return abandon();
            const thrown =
              error instanceof GridsayError
                ? error
                : new GridsayError(INVALID_ANSWER, { code: UNEXPECTED_ERROR_CODE, cause: error });
            refuse(thrown);
            end();
          },
        );
      },
    };
  }

  async function ask(
    grid: Grid | null,
    query: string,
    context: string,
    conversationId: string | undefined,
    signal: AbortSignal,
  ): Promise<Sent> {
    const body: PromptRequest = { context, query, options: promptOptions };
    if (conversationId !== undefined) body.conversationId = conversationId;
    if (grid) {
      const columns = grid.columns();
      body.grid = readSnapshot(grid, columns, grid.switches());
    }
    const init = {
      method: 'POST',
      headers: await requestHeaders(requestOptions),
      body: JSON.stringify(body),
      signal,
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

  return oneAtATime(begin, () => apiRef?.current ?? null);
}
