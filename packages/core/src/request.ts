import type { PromptOptions } from './contract';
import { GridsayError } from './error';
import {
  INVALID_ANSWER,
  UNAUTHENTICATED_USER,
  UNAUTHENTICATED_USER_CODE,
  UNEXPECTED_ERROR_CODE,
} from './response';

export type RequestHeaders = Record<string, string>;

/** What every helper takes to authenticate a request and to fill `options` of the prompt body. */
export type RequestOptions = {
  headers?: RequestHeaders | (() => RequestHeaders | Promise<RequestHeaders>) | undefined;
  publishableKey?: string | undefined;
  /** The end user's token. Nothing (`null`, `undefined` or `''`) means signed out. */
  getToken?: (() => string | null | undefined | Promise<string | null | undefined>) | undefined;
  additionalContext?: string | undefined;
  privateMode?: boolean | undefined;
  referenceId?: string | undefined;
};

/**
 * The `options` of the prompt body, from the helper's options.
 *
 * Not public: for the Gridsay table packages only, from `@gridsay/core/internal`. It may change
 * in any release; do not import it.
 */
export function promptOptionsOf(options: RequestOptions): PromptOptions {
  const { additionalContext, privateMode, referenceId } = options;
  const promptOptions: PromptOptions = {};
  if (additionalContext !== undefined) promptOptions.additionalContext = additionalContext;
  if (privateMode !== undefined) promptOptions.privateMode = privateMode;
  if (referenceId !== undefined) promptOptions.metadata = { referenceId };
  return promptOptions;
}

const named = (headers: RequestHeaders, name: string) =>
  Object.keys(headers).filter((key) => key.toLowerCase() === name);

function replace(headers: RequestHeaders, name: string, value: string) {
  for (const key of named(headers, name)) delete headers[key];
  headers[name] = value;
}

/**
 * Fetched for every request. Rejects with `UNAUTHENTICATED_USER` when `getToken` gives nothing or
 * throws, and with `UNEXPECTED_ERROR_CODE` when `headers` throws, so its text never reaches users.
 *
 * Not public: for the Gridsay table packages only, from `@gridsay/core/internal`. It may change
 * in any release; do not import it.
 */
export async function requestHeaders(options: RequestOptions): Promise<RequestHeaders> {
  const { publishableKey, getToken } = options;
  let extra: RequestHeaders | undefined;
  try {
    extra = typeof options.headers === 'function' ? await options.headers() : options.headers;
  } catch (cause) {
    throw new GridsayError(INVALID_ANSWER, { code: UNEXPECTED_ERROR_CODE, cause });
  }
  // Header names are case-insensitive: a caller's `Content-Type` replaces the default, and the
  // helper's own `x-api-key` and `authorization` replace a caller's in any spelling.
  const result: RequestHeaders = { ...extra };
  if (named(result, 'content-type').length === 0) result['content-type'] = 'application/json';
  if (publishableKey) replace(result, 'x-api-key', publishableKey);
  if (getToken) {
    let token: string | null | undefined;
    try {
      token = await getToken();
    } catch (cause) {
      throw new GridsayError(UNAUTHENTICATED_USER, { code: UNAUTHENTICATED_USER_CODE, cause });
    }
    if (!token) throw new GridsayError(UNAUTHENTICATED_USER, { code: UNAUTHENTICATED_USER_CODE });
    replace(result, 'authorization', `Bearer ${token}`);
  }
  return result;
}
