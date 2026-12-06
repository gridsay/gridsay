import * as core from '@gridsay/core';
import {
  CONNECTION_FAILED_CODE,
  type Features,
  GridsayError,
  type PromptRequest,
  type RequestHeaders,
  type RequestOptions,
  UNEXPECTED_ERROR_CODE,
} from '@gridsay/core';
import { featuresOf, promptOptionsOf, readResponse, requestHeaders } from '@gridsay/core/internal';
import { Grid } from './boundary';
import { type GridApi, gridWarning, type Visibility } from './grid';
import { finish, oneAtATime, type PromptResolver, type Sent } from './queue';
import { boundedContext, readSnapshot } from './snapshot';

export {
  CANNOT_APPLY_CODE,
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
  /**
   * What questions may change, sent with each one: `false` switches an ability off, `true` asks for
   * one your key allows only when asked. `columnVisibility: true` also lets questions show and
   * hide columns, on a grid that can take it (see the README).
   */
  features?: Features | undefined;
};

/**
 * A failure as the warning will need it. What was thrown can reach the grid, and the warning comes
 * only once the question settles, after an unbounded request: so the error itself is held weakly,
 * with its text taken now, and the warning shows the error if it is still there, else its text.
 */
type Held = { member: string; error: WeakRef<object> | undefined; text: string };

function hold(member: string, error: unknown): Held {
  let text: string;
  try {
    text =
      error instanceof Error
        ? `${error.name}: ${error.message}\n${error.stack ?? ''}`
        : String(error);
  } catch {
    text = 'An error that could not be read.';
  }
  const weak = typeof error === 'object' && error !== null ? new WeakRef(error) : undefined;
  return { member, error: weak, text };
}

const thrownOf = (held: Held): unknown => held.error?.deref() ?? held.text;

/**
 * None when the map cannot be read, as 1.1.0 read it: the request is then what 1.0.0 sends. A map
 * Gridsay would refuse fails the question.
 */
function featuresFrom(options: PromptResolverOptions): Features | undefined {
  try {
    return featuresOf(options.features);
  } catch (error) {
    if (error instanceof GridsayError) throw error;
    return undefined;
  }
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
  // Each part of the grid that fails is reported once per resolver, by the first question to meet
  // it (its owner), once that question has settled, whatever it ended in. The first question to
  // meet any failure prints the full warning; other owners print one short line per part.
  // Ownership is taken when the failure happens, so an earlier error is never lost to a question
  // that settles first. Bounded by `MEMBERS`.
  let holder: Held[] | undefined;
  const owner = new Map<string, Held[]>();

  async function send(
    query: string,
    context: string,
    conversationId: string | undefined,
    api: WeakRef<GridApi> | null,
  ): Promise<Sent> {
    const failures: Held[] = [];
    const flush = () => {
      const mine = failures.filter((f) => owner.get(f.member) === failures);
      if (mine.length === 0) return;
      if (holder === failures) {
        console.warn(gridWarning(mine.map((f) => f.member)), ...mine.map(thrownOf));
        return;
      }
      const printed = new Set<string>();
      for (const held of mine) {
        const { member } = held;
        if (printed.has(member)) continue;
        printed.add(member);
        console.warn(
          `@gridsay/mui-x-data-grid: ${member} could not be read or changed; skipped.`,
          thrownOf(held),
        );
      }
    };
    /** Logs, then lets go of what was thrown: an error can hold on to a grid that is gone. */
    const report = () => {
      flush();
      failures.length = 0;
    };
    const grid = api
      ? new Grid(api, (caught) => {
          const failure = hold(caught.member, caught.error);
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
    const features = featuresFrom(options);
    // Your `headers` and `getToken` first: the grid is described after them, with nothing awaited
    // between the description and the request.
    const headers = await requestHeaders(requestOptions);
    const body: PromptRequest = {
      context: boundedContext(context),
      query,
      options: promptOptionsOf(requestOptions, features),
    };
    if (conversationId !== undefined) body.conversationId = conversationId;
    let visibility: Visibility | undefined;
    // The context the request posts, only when showing and hiding columns is switched on.
    const offer = features?.columnVisibility === true ? body.context : undefined;
    // Only while the grid is in the document; found detached at any access, the description is
    // dropped and the question goes out as from the grid's own resolver.
    if (grid?.connected()) {
      try {
        const columns = grid.columns();
        const described = readSnapshot(grid, columns, grid.switches(), offer);
        // Checked once more after the last read: a grid that left during it is not described.
        if (!grid.detached && grid.connected()) {
          body.grid = described.snapshot;
          visibility = described.visibility;
        }
      } catch (error) {
        // Whatever was thrown, and whatever its class: the question goes out undescribed.
        grid.undescribed(error);
      }
    }
    const init = { method: 'POST', headers, body: JSON.stringify(body) };
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (cause) {
      throw new GridsayError(CONNECTION_FAILED, { code: CONNECTION_FAILED_CODE, cause });
    }
    const data = await readResponse(response);
    return finish(grid, data, visibility);
  }

  // An `apiRef` that throws when read is a grid the helper cannot see: reported once, not described.
  let unreadable = false;
  const gridOf = () => {
    try {
      return apiRef?.current ?? null;
    } catch (error) {
      if (!unreadable) console.warn(gridWarning(['apiRef.current']), error);
      unreadable = true;
      return null;
    }
  };
  return oneAtATime(send, gridOf);
}
