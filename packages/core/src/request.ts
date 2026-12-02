import type { PromptOptions } from './contract';

export const SIGN_IN = 'Sign in to use the assistant.';

export type Headers = Record<string, string>;

/** What every helper takes to authenticate a request and to fill `options` of the prompt body. */
export type RequestOptions = {
  headers?: Headers | (() => Headers | Promise<Headers>);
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

/** Fetched for every request; rejects with `SIGN_IN` when `getToken` gives nothing. */
export async function requestHeaders(options: RequestOptions): Promise<Headers> {
  const { publishableKey, getToken } = options;
  const extra = typeof options.headers === 'function' ? await options.headers() : options.headers;
  const result: Headers = { 'content-type': 'application/json', ...extra };
  if (publishableKey) result['x-api-key'] = publishableKey;
  if (getToken) {
    let token: string | undefined;
    try {
      token = await getToken();
    } catch {}
    if (!token) throw new Error(SIGN_IN);
    result.authorization = `Bearer ${token}`;
  }
  return result;
}
