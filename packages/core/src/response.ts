import type { PromptData } from './contract';

export const CONNECTION_FAILED = 'The connection was interrupted. Try again.';
export const NOT_JSON = "The assistant couldn't respond. Try again.";
export const INVALID_ANSWER = "The assistant couldn't complete your request. Try again.";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => Number.isFinite(value);
const isListOf = <T>(value: unknown, check: (item: unknown) => item is T): value is T[] =>
  Array.isArray(value) && value.every(check);

const isSort = (value: unknown): value is PromptData['sorting'][number] =>
  isRecord(value) &&
  isString(value.column) &&
  (value.direction === 'asc' || value.direction === 'desc');

const FUNCTIONS: unknown[] = ['avg', 'sum', 'min', 'max', 'size'];
const isAggregation = (value: unknown): value is PromptData['aggregation'] =>
  isRecord(value) && Object.values(value).every((fn) => FUNCTIONS.includes(fn));

const isFilter = (value: unknown): value is PromptData['filters'][number] =>
  isRecord(value) &&
  isString(value.column) &&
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
      isListOf(value.rows, isString) &&
      isListOf(value.values, isAggregation)));

const isChart = (value: unknown): value is PromptData['chart'] =>
  value === null ||
  (isRecord(value) && isListOf(value.dimensions, isString) && isListOf(value.values, isString));

export function isPromptData(value: unknown): value is PromptData {
  return (
    isRecord(value) &&
    isString(value.conversationId) &&
    Number.isInteger(value.select) &&
    isListOf(value.filters, isFilter) &&
    (value.filterOperator === undefined ||
      value.filterOperator === 'and' ||
      value.filterOperator === 'or') &&
    isAggregation(value.aggregation) &&
    isListOf(value.sorting, isSort) &&
    isListOf(
      value.grouping,
      (item): item is { column: string } => isRecord(item) && isString(item.column),
    ) &&
    isPivoting(value.pivoting) &&
    isChart(value.chart)
  );
}

/** Reads the gateway's envelope; rejects with a message an end user can read. */
export async function readEnvelope(response: Response): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new Error(CONNECTION_FAILED);
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(NOT_JSON);
  }
  if (isRecord(body) && body.ok === false) {
    throw new Error(isString(body.message) && body.message ? body.message : INVALID_ANSWER);
  }
  if (!isRecord(body)) throw new Error(INVALID_ANSWER);
  return body;
}

/** Reads a prompt response; rejects with a message an end user can read. */
export async function readResponse(response: Response): Promise<PromptData> {
  const body = await readEnvelope(response);
  if (!isPromptData(body.data)) throw new Error(INVALID_ANSWER);
  return body.data;
}
