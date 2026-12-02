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
  headers?: RequestHeaders | (() => RequestHeaders | Promise<RequestHeaders>);
  publishableKey?: string;
  /** The end user's token. Nothing (`null`, `undefined` or `''`) means signed out. */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  additionalContext?: string;
  privateMode?: boolean;
  referenceId?: string;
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
  const result: RequestHeaders = { 'content-type': 'application/json', ...extra };
  if (publishableKey) result['x-api-key'] = publishableKey;
  if (getToken) {
    let token: string | null | undefined;
    try {
      token = await getToken();
    } catch (cause) {
      throw new GridsayError(UNAUTHENTICATED_USER, { code: UNAUTHENTICATED_USER_CODE, cause });
    }
    if (!token) throw new GridsayError(UNAUTHENTICATED_USER, { code: UNAUTHENTICATED_USER_CODE });
    result.authorization = `Bearer ${token}`;
  }
  return result;
}
