import type { PromptOptions } from './contract';
import { GridsayError } from './error';
import { INVALID_ANSWER, UNEXPECTED_ERROR_CODE } from './response';

export const SIGN_IN = 'Sign in to use the assistant.';
export const SIGN_IN_CODE = 'sign_in';

export type RequestHeaders = Record<string, string>;

/** What every helper takes to authenticate a request and to fill `options` of the prompt body. */
export type RequestOptions = {
  headers?: RequestHeaders | (() => RequestHeaders | Promise<RequestHeaders>);
  publishableKey?: string;
  getToken?: () => string | Promise<string>;
  additionalContext?: string;
  privateMode?: boolean;
  referenceId?: string;
};

export function promptOptionsOf(options: RequestOptions): PromptOptions {
  const { additionalContext, privateMode, referenceId } = options;
  const promptOptions: PromptOptions = {};
  if (additionalContext !== undefined) promptOptions.additionalContext = additionalContext;
  if (privateMode !== undefined) promptOptions.privateMode = privateMode;
  if (referenceId !== undefined) promptOptions.metadata = { referenceId };
  return promptOptions;
}

/**
 * Fetched for every request. Rejects with `SIGN_IN` when `getToken` gives nothing or throws, and
 * with `UNEXPECTED_ERROR_CODE` when `headers` throws, so its text never reaches the user.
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
    let token: string | undefined;
    try {
      token = await getToken();
    } catch (cause) {
      throw new GridsayError(SIGN_IN, { code: SIGN_IN_CODE, cause });
    }
    if (!token) throw new GridsayError(SIGN_IN, { code: SIGN_IN_CODE });
    result.authorization = `Bearer ${token}`;
  }
  return result;
}
