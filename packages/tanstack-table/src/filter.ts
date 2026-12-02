import type { ColumnFilter } from '@gridsay/core';
import { isRecord } from '@gridsay/core/internal';

/** The column types the assistant knows, with the MUI X Data Grid's meaning. */
export type ColumnType = 'string' | 'number' | 'date' | 'dateTime' | 'boolean' | 'singleSelect';

const COLUMN_TYPES: readonly ColumnType[] = [
  'string',
  'number',
  'date',
  'dateTime',
  'boolean',
  'singleSelect',
];

const DATE_OPERATORS = ['is', 'not', 'after', 'onOrAfter', 'before', 'onOrBefore'];

export const OPERATORS: Record<ColumnType, readonly string[]> = {
  string: [
    'contains',
    'doesNotContain',
    'equals',
    'doesNotEqual',
    'startsWith',
    'endsWith',
    'isEmpty',
    'isNotEmpty',
    'isAnyOf',
  ],
  number: ['=', '!=', '>', '>=', '<', '<=', 'isEmpty', 'isNotEmpty', 'isAnyOf'],
  date: [...DATE_OPERATORS, 'isEmpty', 'isNotEmpty'],
  dateTime: [...DATE_OPERATORS, 'isEmpty', 'isNotEmpty'],
  boolean: ['is'],
  singleSelect: ['is', 'not', 'isAnyOf'],
};

/** One answered filter, with the column type it was checked against. */
export type StoredFilter = ColumnFilter & { type: ColumnType };

/** What the plugin keeps in a `columnFilters` entry. */
export type AssistantFilterValue = { logic: 'and' | 'or'; filters: StoredFilter[] };

type Test = (value: unknown) => boolean;
type Compiled = { logic: 'and' | 'or'; tests: { column: string; test: Test }[] };

export const isColumnType = (value: unknown): value is ColumnType =>
  COLUMN_TYPES.some((type) => type === value);

export const isAssistantFilterValue = (value: unknown): value is AssistantFilterValue =>
  isRecord(value) &&
  (value.logic === 'and' || value.logic === 'or') &&
  Array.isArray(value.filters) &&
  value.filters.every(
    (filter) =>
      isRecord(filter) &&
      typeof filter.column === 'string' &&
      typeof filter.operator === 'string' &&
      isColumnType(filter.type),
  );

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const collator = new Intl.Collator(undefined, { sensitivity: 'base', usage: 'search' });
const text = (value: unknown) => {
  if (typeof value !== 'string') throw new Error('Expected text');
  return value.trim();
};

function stringTest(operator: string, value: unknown): Test | null {
  if (operator === 'isEmpty') return (cell) => cell === '' || cell == null;
  if (operator === 'isNotEmpty') return (cell) => !(cell === '' || cell == null);
  if (operator === 'isAnyOf') {
    if (!Array.isArray(value) || value.length === 0) return null;
    const wanted = value.map(text);
    return (cell) =>
      cell != null && wanted.some((item) => collator.compare(item, String(cell)) === 0);
  }
  // Every other operator ignores an empty value, as the grid does.
  if (!value) return null;
  const wanted = text(value);
  const negate = operator === 'doesNotContain' || operator === 'doesNotEqual';
  switch (operator) {
    case 'contains':
    case 'doesNotContain': {
      const pattern = new RegExp(escapeRegExp(wanted), 'i');
      return (cell) => (cell == null ? negate : pattern.test(String(cell)) !== negate);
    }
    case 'equals':
    case 'doesNotEqual':
      return (cell) =>
        cell == null ? negate : (collator.compare(wanted, String(cell)) === 0) !== negate;
    case 'startsWith':
    case 'endsWith': {
      const source =
        operator === 'startsWith' ? `^${escapeRegExp(wanted)}` : `${escapeRegExp(wanted)}$`;
      const pattern = new RegExp(source, 'i');
      return (cell) => cell != null && pattern.test(String(cell));
    }
  }
  throw new Error(`Unknown operator ${operator}`);
}

// The grid's number column parses a filter value with `Number`, and '' as no value.
const parseNumber = (value: unknown) => (value === '' || value == null ? null : Number(value));
const cellNumber = (cell: unknown) => (cell == null ? null : Number(cell));

function numberTest(operator: string, raw: unknown): Test | null {
  if (operator === 'isEmpty') return (cell) => cell == null;
  if (operator === 'isNotEmpty') return (cell) => cell != null;
  const value = Array.isArray(raw) ? raw.map(parseNumber) : parseNumber(raw);
  if (operator === 'isAnyOf') {
    if (!Array.isArray(value) || value.length === 0) return null;
    return (cell) => cell != null && value.includes(Number(cell));
  }
  if (value == null || Number.isNaN(value)) return null;
  // As in JavaScript's own comparison, a one-item list compares as its item.
  const bound = Number(value);
  switch (operator) {
    case '=':
      return (cell) => cellNumber(cell) === value;
    case '!=':
      return (cell) => cellNumber(cell) !== value;
    case '>':
      return (cell) => cell != null && Number(cell) > bound;
    case '>=':
      return (cell) => cell != null && Number(cell) >= bound;
    case '<':
      return (cell) => cell != null && Number(cell) < bound;
    case '<=':
      return (cell) => cell != null && Number(cell) <= bound;
  }
  throw new Error(`Unknown operator ${operator}`);
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A cell as a date. A `YYYY-MM-DD` string is that day in local time, the day the cell shows. */
export function cellDate(cell: unknown): Date {
  if (cell instanceof Date) return new Date(cell.getTime());
  if (typeof cell === 'string') {
    const day = DATE_ONLY.exec(cell);
    if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
    return new Date(cell);
  }
  return new Date(typeof cell === 'number' ? cell : Number.NaN);
}

const COMPARE: Record<string, (cell: number, bound: number) => boolean> = {
  is: (cell, bound) => cell === bound,
  not: (cell, bound) => cell !== bound,
  after: (cell, bound) => cell > bound,
  onOrAfter: (cell, bound) => cell >= bound,
  before: (cell, bound) => cell < bound,
  onOrBefore: (cell, bound) => cell <= bound,
};

function dateTest(operator: string, value: unknown, withTime: boolean): Test | null {
  if (operator === 'isEmpty') return (cell) => cell == null;
  if (operator === 'isNotEmpty') return (cell) => cell != null;
  const compare = COMPARE[operator];
  if (!compare) throw new Error(`Unknown operator ${operator}`);
  if (!value) return null;
  // The grid passes the value to `new Date` as it is: a list reads as its text, `true` as 1.
  const bound = new Date(
    typeof value === 'string' || typeof value === 'number'
      ? value
      : typeof value === 'boolean'
        ? Number(value)
        : String(value),
  );
  if (withTime) {
    bound.setSeconds(0, 0);
  } else {
    // A date-only value parses as UTC midnight; the grid moves it to local midnight of that day.
    bound.setMinutes(bound.getMinutes() + bound.getTimezoneOffset());
    bound.setHours(0, 0, 0, 0);
  }
  const time = bound.getTime();
  // The grid compares to the minute or day for these, and to the millisecond for the rest.
  const truncate = operator === 'is' || operator === 'not' || (!withTime && operator !== 'before');
  return (cell) => {
    if (!cell) return false;
    const date = cellDate(cell);
    if (truncate) {
      if (withTime) date.setSeconds(0, 0);
      else date.setHours(0, 0, 0, 0);
    }
    return compare(date.getTime(), time);
  };
}

function booleanTest(operator: string, value: unknown): Test | null {
  if (operator !== 'is') throw new Error(`Unknown operator ${operator}`);
  const wanted = String(value).toLowerCase();
  if (wanted !== 'true' && wanted !== 'false') return null;
  return (cell) => Boolean(cell) === (wanted === 'true');
}

const optionValue = (value: unknown) => (isRecord(value) ? value.value : value);

function singleSelectTest(operator: string, value: unknown): Test | null {
  if (operator === 'isAnyOf') {
    if (!Array.isArray(value) || value.length === 0) return null;
    const wanted = value.map(optionValue);
    return (cell) => wanted.includes(optionValue(cell));
  }
  if (value == null || value === '') return null;
  const wanted = optionValue(value);
  if (operator === 'is') return (cell) => optionValue(cell) === wanted;
  if (operator === 'not') return (cell) => optionValue(cell) !== wanted;
  throw new Error(`Unknown operator ${operator}`);
}

/**
 * The test one filter makes on a cell, as the MUI X Data Grid makes it. `null` when the grid
 * would ignore the filter; throws when the grid could not apply it at all.
 */
export function compileFilter(filter: StoredFilter): Test | null {
  const { operator, value, type } = filter;
  if (!OPERATORS[type].includes(operator)) throw new Error(`Unknown operator ${operator}`);
  switch (type) {
    case 'string':
      return stringTest(operator, value);
    case 'number':
      return numberTest(operator, value);
    case 'date':
    case 'dateTime':
      return dateTest(operator, value, type === 'dateTime');
    case 'boolean':
      return booleanTest(operator, value);
    case 'singleSelect':
      return singleSelectTest(operator, value);
  }
}

function compile(value: AssistantFilterValue): Compiled {
  try {
    return {
      logic: value.logic,
      tests: value.filters.flatMap((filter) => {
        const test = compileFilter(filter);
        return test ? [{ column: filter.column, test }] : [];
      }),
    };
  } catch {
    // The plugin never stores such a value; one written by hand filters nothing.
    return { logic: value.logic, tests: [] };
  }
}

const isCompiled = (value: unknown): value is Compiled =>
  isRecord(value) && Array.isArray(value.tests);

type Row = { getValue: (columnId: string) => unknown };

function run(row: Row, { logic, tests }: Compiled) {
  if (tests.length === 0) return true;
  const passes = ({ column, test }: Compiled['tests'][number]) => test(row.getValue(column));
  return logic === 'or' ? tests.some(passes) : tests.every(passes);
}

/**
 * The plugin's filter function. Set it as `filterFn` on the columns the assistant may filter.
 * It reads the plugin's own filter values and keeps every row for any other value.
 */
export const assistantFilter = Object.assign(
  (row: Row, _columnId: string, filterValue: unknown): boolean => {
    if (isCompiled(filterValue)) return run(row, filterValue);
    if (isAssistantFilterValue(filterValue)) return run(row, compile(filterValue));
    return true;
  },
  {
    // Built once per filter rather than once per row.
    resolveFilterValue: (value: unknown): unknown =>
      isAssistantFilterValue(value) ? compile(value) : value,
  },
);
