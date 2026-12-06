import type { Features, PromptOptions } from './contract';
import { GridsayError } from './error';
import {
  INVALID_ANSWER,
  isRecord,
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
 * The `options` of the prompt body, from the helper's options and the question's `featuresOf`.
 *
 * Not public: for the Gridsay table packages only, from `@gridsay/core/internal`. It may change
 * in any release; do not import it.
 */
export function promptOptionsOf(options: RequestOptions, features?: Features): PromptOptions {
  const { additionalContext, privateMode, referenceId } = options;
  const promptOptions: PromptOptions = {};
  if (additionalContext !== undefined) promptOptions.additionalContext = additionalContext;
  if (privateMode !== undefined) promptOptions.privateMode = privateMode;
  if (referenceId !== undefined) promptOptions.metadata = { referenceId };
  if (features !== undefined) promptOptions.features = features;
  return promptOptions;
}

const ABILITIES: Record<keyof Features, true> = {
  filtering: true,
  sorting: true,
  grouping: true,
  aggregation: true,
  pivoting: true,
  selection: true,
  charts: true,
  columnVisibility: true,
};
const isAbility = (name: string): name is keyof Features => Object.hasOwn(ABILITIES, name);
const abilityNames = Object.keys(ABILITIES).filter(isAbility);

function refuse(detail: string): never {
  throw new GridsayError(INVALID_ANSWER, { code: UNEXPECTED_ERROR_CODE, detail });
}

/**
 * The `features` of one question: the page's entries with the question's over them, `true` and
 * `false` only; undefined when none is left. A map Gridsay would answer with a 400 (an unknown
 * name, a value that is not a boolean) throws `UNEXPECTED_ERROR_CODE`, `detail` naming the entry.
 *
 * Not public: for the Gridsay table packages only, from `@gridsay/core/internal`. It may change
 * in any release; do not import it.
 */
export function featuresOf(page?: Features, question?: Features, unreadableVisibility?: 'omit') {
  const result: Features = {};
  for (const map of [page, question]) {
    // Untyped JavaScript may pass `null`, which 0.2.0 read as no map.
    if (map === undefined || map === null) continue;
    if (!isRecord(map)) refuse('features: not an object');
    for (const name of Object.keys(map)) {
      if (!isAbility(name)) refuse(`features: unknown name ${JSON.stringify(name)}`);
    }
    for (const name of abilityNames) {
      let value: unknown;
      try {
        value = map[name];
      } catch (cause) {
        if (name === 'columnVisibility' && unreadableVisibility === 'omit') continue;
        throw new GridsayError(INVALID_ANSWER, { code: UNEXPECTED_ERROR_CODE, cause });
      }
      if (value === undefined) continue;
      if (typeof value !== 'boolean') refuse(`features.${name}: not true or false`);
      result[name] = value;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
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
