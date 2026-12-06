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
type Copied = { field: string; type: unknown; limits: GridColumnLimits; operators: Operator[] };

/** A column as showing and hiding columns needs it; `hideable` undefined when unreadable. */
type Live = { field: string; control: boolean; hideable: boolean | undefined };

/** The grid's own columns, by their fields in the tested release; grouping columns by prefix. */
const OWN_COLUMNS = new Set([
  '__check__',
  '__detail_panel_toggle__',
  '__reorder__',
  '__tree_data_group__',
  '__formula_row_number__',
]);
const GROUPING_PREFIX = '__row_group_by_columns_group';
/**
 * A column no question shows or hides: the grid's own, its pivot value columns, one too long to
 * send, and `__proto__`, which no model can hold as a column.
 */
const isControl = (field: string) =>
  OWN_COLUMNS.has(field) ||
  field.startsWith(GROUPING_PREFIX) ||
  field.includes(PIVOT_SEPARATOR) ||
  field.length > 255 ||
  field === '__proto__';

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

/** While pivoting: the app's own limits the grid's columns then hide, when they could be read. */
type PivotSources = { limits: ReturnType<Grid['pivotSourceLimits']> };
/** The flags the grid sets to false on every column while pivoting. */
const overridden = (flag: string): flag is 'groupable' | 'aggregable' =>
  flag === 'groupable' || flag === 'aggregable';

/**
 * One of a column's flags. While pivoting, `groupable` and `aggregable` are as the grid kept them
 * aside; a column it did not keep (one added during the pivot) gives its own, and nothing is read
 * when what it kept cannot be.
 */
function limitOf(
  grid: Grid,
  column: Column,
  field: string,
  flag: 'filterable' | 'sortable' | 'groupable' | 'pivotable' | 'aggregable',
  pivot: PivotSources | undefined,
): unknown {
  if (!pivot || !overridden(flag)) return at(grid, column, flag);
  if (!pivot.limits) return undefined;
  const kept = pivot.limits.get(field);
  return kept ? kept[flag] : at(grid, column, flag);
}

/** Copies what the description needs from one column, reading each property once. */
function copyColumn(
  grid: Grid,
  column: Column,
  field: string,
  pivot?: PivotSources,
): Copied | undefined {
  if (isGenerated(field) || field.length > 255) return undefined;
  const type = at(grid, column, 'type');
  const limits: GridColumnLimits = {};
  for (const flag of ['filterable', 'sortable', 'groupable', 'pivotable', 'aggregable'] as const) {
    if (limitOf(grid, column, field, flag, pivot) === false) limits[flag] = false;
  }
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
  return { field, type, limits, operators };
}

/**
 * Reads what showing and hiding columns needs of a column, besides what `copyColumn` read: a read
 * that throws leaves `hideable` unknown, and the rest of the description as it is.
 */
function liveColumn(grid: Grid, column: Column, field: string, copied?: Copied): Live {
  if (isControl(field)) return { field, control: true, hideable: false };
  const read = (key: string) => grid.optional(() => at(grid, column, key));
  const type = copied ? { value: copied.type } : read('type');
  const hideable = read('hideable');
  return {
    field,
    // An actions column holds buttons, not values.
    control: type?.value === 'actions',
    hideable: type && hideable ? hideable.value !== false : undefined,
  };
}

/** The columns a question may show or hide now, read again; undefined when they cannot be. */
function changeableNow(grid: Grid): Set<string> | undefined {
  const live = grid.optional(() =>
    (firstOf(grid, grid.columns(), Number.POSITIVE_INFINITY) as Column[]).flatMap((column) => {
      const field = at(grid, column, 'field');
      return typeof field === 'string' ? [liveColumn(grid, column, field)] : [];
    }),
  )?.value;
  return live && new Set(live.filter((c) => !c.control && c.hideable).map((c) => c.field));
}

/** The fields the posted context lists as data columns, not only as derived from another column. */
function dataColumnsOf(context: string): Set<string> {
  let entries: unknown;
  try {
    entries = JSON.parse(context);
  } catch {
    return new Set();
  }
  if (!Array.isArray(entries)) return new Set();
  return new Set(
    entries.flatMap((entry) =>
      isRecord(entry) && typeof entry.field === 'string' && entry.derivedFrom === undefined
        ? [entry.field]
        : [],
    ),
  );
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
function readState(
  grid: Grid,
  operators: Map<string, Operator[]>,
  active: boolean | undefined,
): State | undefined {
  const filter = grid.filterModel();
  const sortModel = grid.sortModel();
  const rowGrouping = grid.rowGroupingModel();
  const aggregation = grid.aggregationModel();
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

/**
 * What showing and hiding columns needs, when the grid can take it: the columns a question may
 * name are those the posted context lists as data columns and the grid has, other than its own
 * columns and actions columns; at least one of them must be one a question may change.
 */
function readVisibility(grid: Grid, live: Live[], context: string): Visibility | undefined {
  if (!grid.columnSelector()) return undefined;
  const model = grid.visibilityModel();
  if (!model || !grid.canSetVisibility()) return undefined;
  // Every hidden column the grid has counts, its own included.
  if (live.filter((c) => model[c.field] === false).length > HIDDEN) return undefined;
  const listed = dataColumnsOf(context);
  const columns = live.filter((c) => !c.control && listed.has(c.field));
  // A lock that could not be read is not guessed.
  if (columns.some((c) => c.hideable === undefined)) return undefined;
  const hideable = new Set(columns.filter((c) => c.hideable).map((c) => c.field));
  if (hideable.size === 0) return undefined;
  return {
    described: new Set(columns.map((c) => c.field)),
    hideable,
    hidden: new Set(columns.filter((c) => model[c.field] === false).map((c) => c.field)),
    changeable: () => changeableNow(grid),
  };
}

/**
 * What the grid allows and shows, from its columns, leaving out everything at its default and
 * whatever of the grid's own state cannot be read. `context`, the context the request posts, is
 * given only when the app switched on showing and hiding columns; `visibility` is then set when the
 * grid can take it.
 */
export function readSnapshot(
  grid: Grid,
  allColumns: Column[],
  on: Switches | undefined,
  context?: string,
): { snapshot: GridSnapshot; visibility: Visibility | undefined } {
  const disabled: GridFeature[] = [];
  // Settings the helper could not read are left out rather than guessed; the grid itself still
  // ignores the parts of an answer for features it has switched off, and a chart without one.
  if (on) disabled.push(...switchedOff(on));
  if (grid.activeChart() === '') disabled.push('charts');

  const active = grid.pivotActive();
  const pivot = active ? { limits: grid.pivotSourceLimits() } : undefined;
  // The app's column definitions, read once, inside the gate, into plain copies: a throw there, or
  // the grid gone by the end of that read, and nothing is described.
  const live: Live[] = [];
  const copied = grid.column(() => {
    const list = firstOf(grid, allColumns, Number.POSITIVE_INFINITY) as Column[];
    return list.flatMap((column) => {
      const field = at(grid, column, 'field');
      if (typeof field !== 'string') return [];
      const copy = copyColumn(grid, column, field, pivot);
      if (context !== undefined) live.push(liveColumn(grid, column, field, copy));
      return copy ?? [];
    });
  });
  const state = readState(grid, new Map(copied.map((c) => [c.field, c.operators])), active);
  // Only with the grid's settings read, the view sent and out of pivot mode (the state has a pivot
  // only then). Otherwise the request is exactly 1.0.0's.
  const visibility =
    context !== undefined && on && state && !state.pivoting
      ? readVisibility(grid, live, context)
      : undefined;
  const locked = new Set(
    [...(visibility?.described ?? [])].filter((field) => !visibility?.hideable.has(field)),
  );
  const columns: NonNullable<GridSnapshot['columns']> = {};
  for (const { field, limits } of copied) {
    const entry = locked.has(field) ? { ...limits, hideable: false } : limits;
    if (Object.keys(entry).length > 0) columns[field] = entry;
  }
  // A locked column the rest of the description leaves out, such as `__cost__`.
  for (const field of locked) {
    if (!Object.hasOwn(columns, field)) columns[field] = { hideable: false };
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
