import type {
  AggregationFunction,
  ColumnFilter,
  FilterValue,
  GridColumnLimits,
  GridFeature,
  GridSnapshot,
} from '@gridsay/core';
import { isRecord } from '@gridsay/core/internal';
import type { Grid, PivotModel, Switches } from './boundary';
import { type Column, SINGLE_GROUPING_FIELD, type Visibility } from './grid';

type Option = NonNullable<GridColumnLimits['options']>[number];
type State = NonNullable<GridSnapshot['state']>;

const FUNCTIONS: string[] = ['avg', 'sum', 'min', 'max', 'size'];
const isFunction = (fn: string): fn is AggregationFunction => FUNCTIONS.includes(fn);
// When pivoting, the grid names its value columns after cell values joined by this separator.
const PIVOT_SEPARATOR = '>->';
/** A column the grid generated, or one named after cell values: never written into the description. */
const isGenerated = (field: string) =>
  (field.startsWith('__') && field.endsWith('__')) || field.includes(PIVOT_SEPARATOR);

/** A filter operator as copied from a column: what the helper needs, and nothing reachable. */
type Operator = { value: unknown; requiresFilterValue: unknown };

/** A column as copied, once, from the app's definition. */
type Copied = { field: string; limits: GridColumnLimits; operators: Operator[]; hideable: boolean };

const OPTIONS = 500;
/** The gateway's cap on the hidden columns a grid sends. */
const HIDDEN = 500;
const AGGREGATION_FUNCTIONS = 32;
const OPERATORS = 64;

/**
 * One read of a property of something the app gave, with the grid checked just before it: nothing
 * the app holds is read once the grid has left the document.
 */
function at(grid: Grid, object: unknown, key: string | number): unknown {
  grid.still();
  return (object as Record<string | number, unknown>)[key];
}

/** At most `limit` elements of an array, each read once by index: no iterator, nothing past the limit. */
function firstOf(grid: Grid, given: unknown, limit: number): unknown[] {
  if (!Array.isArray(given)) return [];
  const length = Math.min(Number(at(grid, given, 'length')) || 0, limit);
  const copy: unknown[] = [];
  for (let i = 0; i < length; i++) copy.push(at(grid, given, i));
  return copy;
}

/** Calls one of the app's column functions as MUI does: as the column's method. */
function call(grid: Grid, fn: unknown, column: Column, argument: unknown): unknown {
  grid.still();
  return (fn as (this: Column, argument: unknown) => unknown).call(column, argument);
}

/**
 * A select column's options, read as MUI reads them: `valueOptions` called as the column's method
 * with `{ field }`, then the column's `getOptionValue` and `getOptionLabel` as its methods, once
 * per option, for at most the first 500 options. Without them, MUI's defaults for the type.
 */
function readOptions(grid: Grid, column: Column, field: string): Option[] {
  const valueOptions = at(grid, column, 'valueOptions');
  const getValue = at(grid, column, 'getOptionValue');
  const getLabel = at(grid, column, 'getOptionLabel');
  const given =
    typeof valueOptions === 'function' ? call(grid, valueOptions, column, { field }) : valueOptions;
  const options: Option[] = [];
  for (const option of firstOf(grid, given, OPTIONS)) {
    const object = isRecord(option);
    const value =
      typeof getValue === 'function'
        ? call(grid, getValue, column, option)
        : object
          ? at(grid, option, 'value')
          : option;
    const label =
      typeof getLabel === 'function'
        ? call(grid, getLabel, column, option)
        : object
          ? at(grid, option, 'label')
          : String(option);
    const text = typeof label === 'number' ? String(label) : label;
    if (typeof text !== 'string' || text.length > 255) continue;
    if (typeof value === 'number' || (typeof value === 'string' && value.length <= 255)) {
      options.push({ value, label: text });
    }
  }
  return options;
}

/** Copies what the description needs from one column, reading each property once. */
function copyColumn(grid: Grid, column: Column): Copied | undefined {
  const field = at(grid, column, 'field');
  if (typeof field !== 'string' || isGenerated(field) || field.length > 255) return undefined;
  const type = at(grid, column, 'type');
  const limits: GridColumnLimits = {};
  for (const flag of ['filterable', 'sortable', 'groupable', 'pivotable', 'aggregable'] as const) {
    if (at(grid, column, flag) === false) limits[flag] = false;
  }
  // Sent only when the question lets the answer show and hide columns.
  const hideable = at(grid, column, 'hideable') !== false;
  const available = at(grid, column, 'availableAggregationFunctions');
  if (Array.isArray(available)) {
    limits.aggregationFunctions = firstOf(grid, available, AGGREGATION_FUNCTIONS).filter(
      (fn): fn is string => typeof fn === 'string' && fn.length <= 64,
    );
  }
  if (type === 'singleSelect' || type === 'multiSelect') {
    const options = readOptions(grid, column, field);
    if (options.length > 0) limits.options = options;
  }
  const operators = firstOf(grid, at(grid, column, 'filterOperators'), OPERATORS).map(
    (operator): Operator =>
      isRecord(operator)
        ? {
            value: at(grid, operator, 'value'),
            requiresFilterValue: at(grid, operator, 'requiresFilterValue'),
          }
        : { value: undefined, requiresFilterValue: undefined },
  );
  return { field, limits, operators, hideable };
}

/**
 * MUI's column context with each option list cut to its first 500 options, each to its value and
 * label: what else an app or `getPivotDerivedColumns` attaches to an option stays in the browser.
 * A context with no option list goes exactly as the grid built it.
 */
export function boundedContext(context: string): string {
  let columns: unknown;
  try {
    columns = JSON.parse(context);
  } catch {
    return context;
  }
  if (!Array.isArray(columns) || !columns.some((c) => isRecord(c) && 'valueOptions' in c)) {
    return context;
  }
  return JSON.stringify(
    columns.map((column) => {
      if (!isRecord(column) || !('valueOptions' in column)) return column;
      const { valueOptions, ...rest } = column;
      if (!Array.isArray(valueOptions)) return rest;
      const options = valueOptions.slice(0, OPTIONS).flatMap((option: unknown) => {
        const plain = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value);
        if (!isRecord(option)) return plain(option) ? [option] : [];
        const { value, label } = option;
        return plain(value) && (label === undefined || plain(label)) ? [{ value, label }] : [];
      });
      return { ...rest, valueOptions: options };
    }),
  );
}

function toFilterValue(value: unknown): FilterValue | undefined {
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  if (!Array.isArray(value)) return undefined;
  // Copied, element by element: nothing the app holds goes into the request by reference.
  const items: unknown[] = Array.from({ length: value.length }, (_, i) => value[i]);
  if (items.every((item) => typeof item === 'number')) return items as number[];
  const texts = items.map(toText);
  // A value the helper cannot put into words is left out rather than guessed.
  return texts.every((text) => text !== undefined) ? (texts as string[]) : undefined;
}

/** An element of a filter value as text, or undefined unless it is text, a number, a boolean or a date. */
function toText(value: unknown): string | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  return ['string', 'number', 'boolean'].includes(typeof value) ? String(value) : undefined;
}

function readFilters(
  items: NonNullable<ReturnType<Grid['filterModel']>>['items'],
  operators: Map<string, Operator[]>,
): ColumnFilter[] {
  return items.flatMap((item) => {
    if (isGenerated(item.field)) return [];
    const valueless =
      operators.get(item.field)?.find((o) => o.value === item.operator)?.requiresFilterValue ===
      false;
    const value = valueless ? '' : toFilterValue(item.value);
    // The grid ignores an item that still lacks its value.
    if (
      value === undefined ||
      (!valueless && (value === '' || (Array.isArray(value) && !value.length)))
    ) {
      return [];
    }
    return [{ column: item.field, operator: item.operator, value }];
  });
}

/**
 * The grid's current view, or undefined when part of it cannot be read: a partial state would
 * tell the server the missing part is empty, so it is left out whole.
 */
function readState(grid: Grid, operators: Map<string, Operator[]>): State | undefined {
  const filter = grid.filterModel();
  const sortModel = grid.sortModel();
  const rowGrouping = grid.rowGroupingModel();
  const aggregation = grid.aggregationModel();
  const active = grid.pivotActive();
  const model = active ? grid.pivotModel() : undefined;
  if (!filter || !sortModel || !rowGrouping || !aggregation || active === undefined)
    return undefined;
  if (active && !model) return undefined;

  const state: State = {};
  const filters = grid.column(() => readFilters(filter.items, operators));
  if (filters.length > 0) state.filters = filters;
  if (filters.length > 1 && filter.or) state.filterOperator = 'or';

  const grouping = active ? [] : rowGrouping.filter((field) => !isGenerated(field));
  const sorts = sortModel.flatMap((item) => {
    const column =
      item.field === SINGLE_GROUPING_FIELD
        ? grouping[0]
        : item.field.replace(/^__row_group_by_columns_group_(.+)__$/, '$1');
    return item.sort && column && !isGenerated(column) ? [{ column, direction: item.sort }] : [];
  });
  if (sorts.length > 0) state.sorting = sorts;

  if (model) {
    state.pivoting = readPivot(model);
    return state;
  }
  if (grouping.length > 0) state.grouping = grouping.map((column) => ({ column }));
  const functions = Object.entries(aggregation).flatMap(([field, fn]) =>
    isFunction(fn) && !isGenerated(field) ? [[field, fn] as const] : [],
  );
  if (functions.length > 0) state.aggregation = Object.fromEntries(functions);
  return state;
}

function readPivot(model: PivotModel) {
  return {
    columns: model.columns
      .filter((c) => !c.hidden && !isGenerated(c.field))
      .map((c) => ({ column: c.field, direction: c.sort ?? ('asc' as const) })),
    rows: model.rows.filter((r) => !r.hidden && !isGenerated(r.field)).map((r) => r.field),
    values: model.values.flatMap((v) =>
      !v.hidden && !isGenerated(v.field) && isFunction(v.aggFunc) ? [{ [v.field]: v.aggFunc }] : [],
    ),
  };
}

function switchedOff(on: Switches): GridFeature[] {
  const off: GridFeature[] = [];
  if (!on.filtering) off.push('filtering');
  if (!on.sorting) off.push('sorting');
  if (!on.grouping) off.push('grouping');
  if (!on.aggregation) off.push('aggregation');
  if (!on.pivoting) off.push('pivoting');
  if (!on.selection) off.push('selection');
  return off;
}

/** The described columns hidden now, when the grid's model can be read and set; at most 500. */
function readVisibility(grid: Grid, copied: Copied[]): Visibility | undefined {
  const model = grid.visibilityModel();
  if (!model || !grid.canSetVisibility()) return undefined;
  const hidden = new Set(copied.filter((c) => model[c.field] === false).map((c) => c.field));
  if (hidden.size > HIDDEN) return undefined;
  return {
    described: new Set(copied.map((c) => c.field)),
    hideable: new Set(copied.filter((c) => c.hideable).map((c) => c.field)),
    hidden,
  };
}

/**
 * What the grid allows and shows, from its columns, leaving out everything at its default and
 * whatever of the grid's own state cannot be read. `visibility` is set when the request lets the
 * answer show and hide columns.
 */
export function readSnapshot(
  grid: Grid,
  allColumns: Column[],
  on: Switches | undefined,
): { snapshot: GridSnapshot; visibility: Visibility | undefined } {
  const disabled: GridFeature[] = [];
  // Settings the helper could not read are left out rather than guessed; the grid itself still
  // ignores the parts of an answer for features it has switched off, and a chart without one.
  if (on) disabled.push(...switchedOff(on));
  if (grid.activeChart() === '') disabled.push('charts');

  // The app's column definitions, read once, inside the gate, into plain copies: a throw there, or
  // the grid gone by the end of that read, and nothing is described.
  const copied = grid.column(() => {
    const list = firstOf(grid, allColumns, Number.POSITIVE_INFINITY) as Column[];
    return list.flatMap((column) => copyColumn(grid, column) ?? []);
  });
  const state = readState(grid, new Map(copied.map((c) => [c.field, c.operators])));
  // Only with the view sent, out of pivot mode (the state has a pivot only then) and with the
  // column panel on. Otherwise the request is exactly 1.0.0's.
  const visibility =
    state && !state.pivoting && on?.columnSelector ? readVisibility(grid, copied) : undefined;
  const columns: NonNullable<GridSnapshot['columns']> = {};
  for (const { field, limits, hideable } of copied) {
    const entry = visibility && !hideable ? { ...limits, hideable: false } : limits;
    if (Object.keys(entry).length > 0) columns[field] = entry;
  }

  const snapshot: GridSnapshot = {};
  if (visibility) snapshot.accepts = ['hiddenColumns'];
  if (disabled.length > 0) snapshot.disabled = disabled;
  if (Object.keys(columns).length > 0) snapshot.columns = columns;
  // Sent even when empty: the server takes it over the conversation's last answer. Left out only
  // when it cannot be read, so the server keeps the conversation's last answer instead.
  if (state) {
    if (visibility?.hidden.size) state.hiddenColumns = [...visibility.hidden];
    snapshot.state = state;
  }
  return { snapshot, visibility };
}
