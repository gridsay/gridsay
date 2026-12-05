import type { PromptData } from './contract';
import { GridsayError, type GridsayErrorDetails } from './error';

export const CONNECTION_FAILED = 'The connection was interrupted. Try again.';
export const NOT_JSON = "The assistant couldn't respond. Try again.";
export const INVALID_ANSWER = "The assistant couldn't complete your request. Try again.";
export const UNAUTHENTICATED_USER = 'Sign in to use the assistant.';
/**
 * Not signed in: no token from `getToken`, or a 401 that names no other code. The gateway's own
 * code for the same thing, so one check covers both.
 */
export const UNAUTHENTICATED_USER_CODE = 'unauthenticated_user';
export const CONNECTION_FAILED_CODE = 'connection_failed';
export const NOT_JSON_CODE = 'not_json';
export const INVALID_ANSWER_CODE = 'invalid_answer';
/** Shared by the helpers that apply an answer themselves; each has its own message for it. */
export const CANNOT_APPLY_CODE = 'cannot_apply';
/**
 * Something in the page threw rather than the answer failing: your `headers` function, or (TanStack
 * Table) the table's own setup. The message is `INVALID_ANSWER`; `cause` holds what was thrown.
 */
export const UNEXPECTED_ERROR_CODE = 'unexpected_error';

/**
 * True for a plain object: not `null`, not an array.
 *
 * Not public: for the Gridsay table packages only, from `@gridsay/core/internal`. It may change
 * in any release; do not import it.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The gateway's own caps on what a grid sends: 500 entries per list, 255 characters per column.
// No real answer comes near them; a larger one is broken or hostile and is refused unread.
const MAX_ITEMS = 500;
const MAX_NAME = 255;

const isString = (value: unknown): value is string => typeof value === 'string';
const isName = (value: unknown): value is string => isString(value) && value.length <= MAX_NAME;
const isNumber = (value: unknown): value is number => Number.isFinite(value);
const isListOf = <T>(value: unknown, check: (item: unknown) => item is T): value is T[] =>
  Array.isArray(value) && value.length <= MAX_ITEMS && value.every(check);

const isSort = (value: unknown): value is PromptData['sorting'][number] =>
  isRecord(value) &&
  isName(value.column) &&
  (value.direction === 'asc' || value.direction === 'desc');

const FUNCTIONS: unknown[] = ['avg', 'sum', 'min', 'max', 'size'];
const isAggregation = (value: unknown): value is PromptData['aggregation'] =>
  isRecord(value) &&
  Object.keys(value).length <= MAX_ITEMS &&
  Object.entries(value).every(([column, fn]) => isName(column) && FUNCTIONS.includes(fn));

const isFilter = (value: unknown): value is PromptData['filters'][number] =>
  isRecord(value) &&
  isName(value.column) &&
  isString(value.operator) &&
  (isString(value.value) ||
    isNumber(value.value) ||
    typeof value.value === 'boolean' ||
    isListOf(value.value, isString) ||
    isListOf(value.value, isNumber));

const isPivoting = (value: unknown): value is PromptData['pivoting'] =>
  isRecord(value) &&
  (Object.keys(value).length === 0 ||
    (isListOf(value.columns, isSort) &&
      isListOf(value.rows, isName) &&
      isListOf(value.values, isAggregation)));

const isChart = (value: unknown): value is PromptData['chart'] =>
  value === null ||
  (isRecord(value) && isListOf(value.dimensions, isName) && isListOf(value.values, isName));

export function isPromptData(value: unknown): value is PromptData {
  return (
    isRecord(value) &&
    isName(value.conversationId) &&
    Number.isInteger(value.select) &&
    isListOf(value.filters, isFilter) &&
    (value.filterOperator === undefined ||
      value.filterOperator === 'and' ||
      value.filterOperator === 'or') &&
    isAggregation(value.aggregation) &&
    isListOf(value.sorting, isSort) &&
    isListOf(
      value.grouping,
      (item): item is { column: string } => isRecord(item) && isName(item.column),
    ) &&
    isPivoting(value.pivoting) &&
    isChart(value.chart) &&
    (value.hiddenColumns === undefined || isListOf(value.hiddenColumns, isName))
  );
}

const retryAfterOf = (body: Record<string, unknown>, response: Response) => {
  if (Number.isInteger(body.retryAfter)) return Number(body.retryAfter);
  const header = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
  return Number.isNaN(header) ? undefined : header;
};

/**
 * Reads the gateway's envelope; rejects with a `GridsayError` whose message an end user can read.
 *
 * Not public: for the Gridsay table packages only, from `@gridsay/core/internal`. It may change
 * in any release; do not import it.
 */
export async function readEnvelope(response: Response): Promise<Record<string, unknown>> {
  const { status } = response;
  let text: string;
  try {
    text = await response.text();
  } catch (cause) {
    throw new GridsayError(CONNECTION_FAILED, { code: CONNECTION_FAILED_CODE, status, cause });
  }
  let body: unknown;
  let notJson: { cause: unknown } | undefined;
  try {
    body = JSON.parse(text);
  } catch (cause) {
    notJson = { cause };
  }
  // A 401 means "not signed in" unless the body names another code, such as `invalid_api_key`.
  if (status === 401 && !(isRecord(body) && isString(body.code))) {
    const sent =
      isRecord(body) && isString(body.message) && body.message
        ? body.message
        : UNAUTHENTICATED_USER;
    const details: GridsayErrorDetails = { code: UNAUTHENTICATED_USER_CODE, status };
    if (isRecord(body) && isString(body.detail)) details.detail = body.detail;
    throw new GridsayError(sent, details);
  }
  if (notJson) {
    // Often a route path that does not exist: the status says which.
    throw new GridsayError(NOT_JSON, { code: NOT_JSON_CODE, status, cause: notJson.cause });
  }
  if (isRecord(body) && body.ok === false) {
    const sent = isString(body.message) && body.message ? body.message : undefined;
    const details: GridsayErrorDetails = { status };
    if (isString(body.code)) details.code = body.code;
    // No sentence from the server: ours, with our code unless the server sent one.
    else if (sent === undefined) details.code = INVALID_ANSWER_CODE;
    if (isString(body.detail)) details.detail = body.detail;
    const retryAfter = retryAfterOf(body, response);
    if (retryAfter !== undefined) details.retryAfter = retryAfter;
    throw new GridsayError(sent ?? INVALID_ANSWER, details);
  }
  if (!isRecord(body)) {
    throw new GridsayError(INVALID_ANSWER, { code: INVALID_ANSWER_CODE, status });
  }
  return body;
}

/**
 * Reads a prompt response; rejects with a `GridsayError` whose message an end user can read.
 *
 * Not public: for the Gridsay table packages only, from `@gridsay/core/internal`. It may change
 * in any release; do not import it.
 */
export async function readResponse(response: Response): Promise<PromptData> {
  const body = await readEnvelope(response);
  if (!isPromptData(body.data)) {
    throw new GridsayError(INVALID_ANSWER, { code: INVALID_ANSWER_CODE, status: response.status });
  }
  return body.data;
}
