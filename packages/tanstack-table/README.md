# @gridsay/tanstack-table

The Gridsay assistant for TanStack Table v9: your users ask in plain words, and the table filters,
sorts, groups or selects the top rows. It describes your table to the server, posts the question,
and applies the answer to the table, all of it or none of it; `@gridsay/tanstack-table/react` adds
a hook with the pending state and the last error.

```sh
npm install @gridsay/tanstack-table @tanstack/react-table@^9.3.1
```

Works with **TanStack Table v9** (9.3.1 or later). It does not support v8, nor Material React
Table or Mantine React Table, which are built on v8. Peer dependencies: `@tanstack/table-core`
(installed with `@tanstack/react-table`) and, for the hook, `react` 18 or later.

## Usage

```tsx
import {
  assistantColumn,
  assistantGroupedRowModel,
  useTableAssistant,
} from '@gridsay/tanstack-table/react';
import {
  columnFilteringFeature,
  columnGroupingFeature,
  createColumnHelper,
  createFilteredRowModel,
  createSortedRowModel,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';

const features = tableFeatures({
  columnFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  columnGroupingFeature,
  groupedRowModel: assistantGroupedRowModel(), // in place of createGroupedRowModel(), if you group
  rowSelectionFeature,
});

type Order = { customer: string; country: string; total: number; placedAt: Date };

const columnHelper = createColumnHelper<typeof features, Order>();
const columns = columnHelper.columns([
  columnHelper.accessor('customer', { header: 'Customer' }),
  columnHelper.accessor('country', { header: 'Country' }),
  columnHelper.accessor('total', {
    header: 'Total',
    meta: { assistant: { description: 'Order total in euros' } },
  }),
  columnHelper.accessor('placedAt', { header: 'Placed' }),
]);

export function Orders({ data }: { data: Order[] }) {
  const table = useTable({
    features,
    columns,
    data,
    defaultColumn: assistantColumn, // the one line the assistant needs to filter and sort
  });
  const { ask, undo, canUndo, pending, error } = useTableAssistant(table, {
    url: '/api/tanstack-table',
  });
  // ask('orders over 500 from Germany, newest first') resolves true, or false with `error` set.
  return (
    <>
      <button type="button" disabled={pending} onClick={() => ask('orders from Germany')}>
        Ask
      </button>
      <button type="button" disabled={pending || !canUndo} onClick={() => undo()}>
        Undo
      </button>
      {error ? <p role="alert">{error}</p> : null}
      {/* Render table.getRowModel().rows here, as you do today. */}
    </>
  );
}
```

`/api/tanstack-table` is your server route that adds your secret key and forwards the body to
`https://api.gridsay.com/api/v1/datagrid/prompt`. Full walkthrough:
[gridsay.com/docs/tanstack-table](https://gridsay.com/docs/tanstack-table).

The hook returns `ask: (question: string) => Promise<boolean>`, `undo: () => boolean`,
`canUndo: boolean`, `pending: boolean` and `error: string | null`. Use `pending || !canUndo` to
disable an Undo button. A successful undo clears `error`; an undo with nothing to restore does not.

Without React, `createTableAssistant(table, options)` from `@gridsay/tanstack-table` returns `ask`,
which resolves when the answer is on the table and rejects with a sentence for the user, `undo`,
and a read-only `canUndo` getter. Read `assistant.canUndo` when needed rather than destructuring
it once. The options are `url`, `headers`, `publishableKey`, `getToken`, `additionalContext`,
`privateMode` and `referenceId`, as in `@gridsay/mui-x-data-grid`.

## Errors

`ask` from `createTableAssistant` rejects with a `GridsayError`: show its `message` to your user,
and read its `code` (such as `quota_exceeded` or `rate_limited`), `status`, `retryAfter` and
`detail` to see why. The hook's `error` is that message.

## How it behaves

- **Filters keep the rows the MUI X Data Grid keeps** for the same answer: every operator, AND
  and OR, empty cells, letter case and accents, dates to the day or the minute.
- **Rows sort as on the grid** for the same answer: empty cells first, numbers stored as text as
  numbers, letter case and accents, dates by their time, ties in the order of the data. So "the
  top five" are the same five rows.
- **`assistantColumn` is `filterFn: assistantFilter`, `sortFn: assistantSort` and
  `sortUndefined: false`.** Set it as `defaultColumn` or spread it into a column. A column with its
  own filter or sort function keeps it, and the assistant treats it as not filterable or not
  sortable. If no column has the filter function, the assistant says filtering is off, and the
  console says which line to add.
- **Groups form as on the grid with `assistantGroupedRowModel()`:** a row with no value for a
  grouping column skips that level, groups keep the order of the whole data whatever the filter,
  and rows come before groups. With TanStack's own grouped row model the assistant does not group.
- **What an answer changes:** filters, sorting, grouping, and selecting the first rows, each only
  when its feature is registered. Registered row models are needed for filtering (always on the
  client) and for grouping or sorting unless they are manual. Aggregation, pivoting and charts are
  never changed; the table tells the server they are off, so a question that needs a total gets a
  sentence back.
- **Column types** (`string`, `number`, `date`, `dateTime`, `boolean`, `singleSelect`) are read
  from the values: all numbers, all booleans, all dates (`date` when every one is at midnight), or
  ISO date strings; anything else is `string`. A type in `meta.assistant.type` wins. A
  `singleSelect` needs its options in `meta.assistant.options`.
- **Column meta:** `meta: { assistant: { type, description, options, examples } }`, all optional.
  `examples` are sent only when you set them: a list, or `true` for up to five values from the rows.
- **The answer replaces the filters**, including your search box (the global filter). A table that
  does not take the answer, for example because its state is controlled and the owner ignores the
  change, is put back and `ask` rejects.
- **`undo` puts back filters, sorting, grouping and selection**, then the page and the open groups.
  It keeps one answer, not a stack: `canUndo` starts false, becomes true after an applied answer,
  stays unchanged by a refusal, and becomes false after undo.

## Status

0.1.0, the first public release. TanStack Table questions are served today through the same
endpoint as the MUI X Data Grid. The API may change before 1.0. ESM only.

Example: [`examples/tanstack-table`](https://github.com/gridsay/gridsay/tree/main/examples/tanstack-table).

Not affiliated with or endorsed by MUI or AG Grid. MUI and AG Grid are trademarks of their
respective owners.

## Licence

MIT
