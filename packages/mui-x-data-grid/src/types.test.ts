import type { PromptData } from '@gridsay/core';
import type {
  DataGridPremiumProps,
  GridApiPremium,
  GridApiPro,
  unstable_gridDefaultPromptResolver,
  useGridApiRef,
} from '@mui/x-data-grid-premium';
import type { RefObject } from 'react';
import { expect, test } from 'vitest';
import {
  type CONNECTION_FAILED,
  createPromptResolver,
  type INVALID_ANSWER,
  type INVALID_ANSWER_CODE,
  type NOT_JSON,
  type PromptResolver,
  type PromptResolverOptions,
  type UNAUTHENTICATED_USER,
} from './index';

// Compile-time checks, run by `tsc` against the grid's types at the tested version (devDependencies):
// if the grid's `onPrompt` or its API stops fitting what this package declares, typecheck fails.
type GridOnPrompt = NonNullable<DataGridPremiumProps['onPrompt']>;
const onPrompt: GridOnPrompt = createPromptResolver({ url: '/r' });
const withApiRef = (apiRef: ReturnType<typeof useGridApiRef>): PromptResolverOptions => ({
  url: '/r',
  apiRef,
});

// What 0.1.0, whose `PromptResolver` was the grid's own type, let callers write; it still compiles.
const fromGrid = (resolver: GridOnPrompt): PromptResolver => resolver;
// The stock resolver as the grid's docs wrap it (it takes a url first, so it never fit unwrapped).
const fromStock =
  (stock: typeof unstable_gridDefaultPromptResolver): PromptResolver =>
  (query, context, conversationId) =>
    stock('/api/ai-assistant', query, context, conversationId);
const premiumRef = (apiRef: RefObject<GridApiPremium>): PromptResolverOptions => ({
  url: '/r',
  apiRef,
});

// As in 0.1.0, a Data Grid Pro ref is not accepted: the helper drives Premium-only features.
const proRef = (apiRef: RefObject<GridApiPro>): PromptResolverOptions => ({
  url: '/r',
  // @ts-expect-error GridApiPro lacks what the helper drives (aggregation, pivoting).
  apiRef,
});

type Api = NonNullable<NonNullable<PromptResolverOptions['apiRef']>['current']>;
type Item<T extends readonly unknown[]> = T[number];

// Code that takes the grid's type from the options keeps what MUI 9.18.0's types allow.
const sameAsTheGrid = (api: Api) => {
  api.setRowSelectionModel({ type: 'exclude', ids: new Set(['a']) });
  api.setRowSelectionModel({ type: 'include', ids: new Set(['a']) }, 'multipleRowsSelection');
  api.setPivotActive((previous) => !previous);
  api.state.rowGrouping.model.push('country');
  api.state.filter.filterModel.items.push({ field: 'country', operator: 'isAnyOf', value: [] });
  api.state.pivoting.model.rows.push({ field: 'country' });
  const filtered: false | undefined = api.state.filter.filteredRowsLookup.a;
  const direction: 'asc' | 'desc' | null | undefined = api.state.sorting.sortModel[0]?.sort;
  // @ts-expect-error As in MUI, `sort` is required: it may be undefined, not absent.
  const unsorted: Item<Api['state']['sorting']['sortModel']> = { field: 'country' };
  const operator: Item<Api['state']['filter']['filterModel']['items']>['operator'] = 'isAnyOf';
  const label: string | undefined = api.getAllColumns()[0]?.getOptionLabel?.('Sales');
  interface Named {
    id: number;
    name: string;
  }
  const named: Named[] = [{ id: 1, name: 'One' }];
  const column: Item<ReturnType<Api['getAllColumns']>> = { field: 'code', valueOptions: named };
  return [filtered, direction, unsorted, operator, label, column];
};

// What 1.0.0 changes, listed in its release notes as breaking.
const breaking = (api: Api, options: PromptResolverOptions, answer: PromptData) => {
  // @ts-expect-error A filter value reads as `unknown` (MUI: `any`).
  api.state.filter.filterModel.items[0]?.value.trim();
  // @ts-expect-error `getOptionValue` returns `unknown` (MUI: `any`), as in 0.1.0: not a 1.0.0 change.
  api.getAllColumns()[0]?.getOptionValue?.('Sales').trim();
  // @ts-expect-error An answer's pivot is the whole model or `{}`, as Gridsay's `PromptData` says.
  const pivot: PromptData['pivoting'] = { rows: ['country'] };
  const option = api.getAllColumns()[0]?.valueOptions;
  const first = Array.isArray(option) ? option[0] : undefined;
  // @ts-expect-error An object option is any object (MUI: `any` members): test `'label' in option`.
  const optionLabel: unknown = typeof first === 'object' && first.label;
  // `logicOperator` is MUI's own prompt-response type for it, `'and' | 'or'`.
  const logic: 'and' | 'or' | undefined = api.state.filter.filterModel.logicOperator;
  // @ts-expect-error A value MUI never gives is not admitted.
  api.state.filter.filterModel.logicOperator = 'xor';
  // @ts-expect-error A row node is `{ type }` only (MUI: the whole tree node), as in 0.1.0.
  const depth: number | undefined = api.getRowNode('a')?.depth;
  // @ts-expect-error An option may be an explicit `undefined`: `in` no longer proves it is set.
  if ('publishableKey' in options) options.publishableKey.trim();
  return [pivot, answer, logic, depth, optionLabel];
};

// A stand-in for the grid typed by hand as 1.0.0's `GridApi`, without the members 1.1.0 reads to
// show and hide columns: it still fits, with `strict` and with `exactOptionalPropertyTypes`.
type RowId = string | number;
type ValueOption = string | number | object;
type GridApiAt100 = {
  getAllColumns: () => {
    field: string;
    type?: string;
    filterable?: boolean;
    sortable?: boolean;
    groupable?: boolean;
    pivotable?: boolean;
    aggregable?: boolean;
    availableAggregationFunctions?: string[];
    filterOperators?: readonly { value: string; requiresFilterValue?: boolean }[];
    valueOptions?: ValueOption[] | ((params: { field: string }) => ValueOption[]);
    getOptionValue?: (option: ValueOption) => unknown;
    getOptionLabel?: (option: ValueOption) => string;
  }[];
  getSortedRowIds: () => RowId[];
  getRowNode: (id: RowId) => { type: string } | null;
  setRowSelectionModel: (
    model: { type: 'include' | 'exclude'; ids: Set<RowId> },
    reason?: 'singleRowSelection' | 'multipleRowsSelection',
  ) => void;
  setAggregationModel: (model: Record<string, string>) => void;
  setPivotActive: (active: boolean | ((prev: boolean) => boolean)) => void;
  subscribeEvent: (event: 'rowsSet' | 'aggregationModelChange', handler: () => void) => () => void;
  rootElementRef: { readonly current: { readonly isConnected: boolean } | null };
  state: {
    filter: {
      filteredRowsLookup: Record<RowId, false>;
      filterModel: {
        items: { id?: number | string; field: string; operator: string; value?: unknown }[];
        logicOperator?: 'and' | 'or';
      };
    };
    sorting: { sortModel: readonly { field: string; sort: 'asc' | 'desc' | null | undefined }[] };
    rowGrouping: { model: string[] };
    aggregation: { model: Record<string, string> };
    pivoting: {
      active: boolean;
      model: {
        columns: { field: string; sort?: 'asc' | 'desc'; hidden?: boolean }[];
        rows: { field: string; hidden?: boolean }[];
        values: { field: string; aggFunc: string; hidden?: boolean }[];
      };
    };
    chartsIntegration: { activeChartId: string };
    rows: { loading?: boolean };
  };
};
const handWritten = (api: GridApiAt100): PromptResolverOptions => ({
  url: '/r',
  apiRef: { current: api },
});
// The same stand-in with a `state.columns` of its own, which 1.0.0 never read: it still fits.
type GridApiAt100WithColumns = Omit<GridApiAt100, 'state'> & {
  state: GridApiAt100['state'] & { columns: { orderedFields: string[] } };
};
const handWrittenWithColumns = (api: GridApiAt100WithColumns): PromptResolverOptions => ({
  url: '/r',
  apiRef: { current: api },
});
// Stand-ins with members 1.0.0 never read that may be `undefined`: they still fit with
// `exactOptionalPropertyTypes`.
type ColumnAt100 = ReturnType<GridApiAt100['getAllColumns']>[number];
type GridApiAt100WithHideable = Omit<GridApiAt100, 'getAllColumns'> & {
  getAllColumns: () => (ColumnAt100 & { hideable: boolean | undefined })[];
};
const handWrittenWithHideable = (api: GridApiAt100WithHideable): PromptResolverOptions => ({
  url: '/r',
  apiRef: { current: api },
});
const handWrittenWithoutSetter = (
  api: GridApiAt100 & { setColumnVisibilityModel: undefined },
): PromptResolverOptions => ({ url: '/r', apiRef: { current: api } });

// `features` as 1.1.0 typed it, an explicit `undefined` included: it still fits, with
// `exactOptionalPropertyTypes`. A name Gridsay does not know is not admitted.
const featuresAt110 = (flag: boolean | undefined): PromptResolverOptions[] => [
  { url: '/r', features: { columnVisibility: flag } },
  { url: '/r', features: undefined },
  // @ts-expect-error Not one of the eight names.
  { url: '/r', features: { chart: false } },
];

// The sentences may be reworded in a minor: code holding one must accept other words. The codes
// are the contract and keep their literal types.
const reworded: [
  typeof CONNECTION_FAILED,
  typeof INVALID_ANSWER,
  typeof NOT_JSON,
  typeof UNAUTHENTICATED_USER,
] = ['Other words.', 'Other words.', 'Other words.', 'Other words.'];
const code: typeof INVALID_ANSWER_CODE = 'invalid_answer';
// @ts-expect-error A code is its literal.
const otherCode: typeof INVALID_ANSWER_CODE = 'other';

test("the package's own types fit the grid's onPrompt and apiRef", () => {
  expect(typeof onPrompt).toBe('function');
  expect(withApiRef({ current: null }).apiRef?.current).toBeNull();
  expect([
    fromGrid,
    fromStock,
    premiumRef,
    proRef,
    sameAsTheGrid,
    breaking,
    handWritten,
    handWrittenWithColumns,
    handWrittenWithHideable,
    handWrittenWithoutSetter,
    featuresAt110,
    reworded,
    code,
    otherCode,
  ]).toHaveLength(14);
});
