import {
  type AssistantTable,
  assistantColumn,
  assistantGroupedRowModel,
} from '@gridsay/tanstack-table';
import {
  columnFilteringFeature,
  columnGroupingFeature,
  createColumnHelper,
  createExpandedRowModel,
  createFilteredRowModel,
  createSortedRowModel,
  rowExpandingFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
} from '@tanstack/react-table';
import { type Order, STATUSES } from './orders';

export const features = tableFeatures({
  columnFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  columnGroupingFeature,
  groupedRowModel: assistantGroupedRowModel(),
  rowExpandingFeature,
  expandedRowModel: createExpandedRowModel(),
  rowSelectionFeature,
});

const helper = createColumnHelper<typeof features, Order>();
export const columns = helper.columns([
  helper.accessor('id', { header: 'Order', enableGrouping: false }),
  helper.accessor('customer', { header: 'Customer' }),
  helper.accessor('product', { header: 'Product' }),
  helper.accessor('country', { header: 'Country' }),
  helper.accessor('status', {
    header: 'Status',
    meta: { assistant: { type: 'singleSelect', options: STATUSES } },
  }),
  helper.accessor('amount', {
    header: 'Amount',
    meta: { assistant: { type: 'number', description: 'Order total in EUR' } },
  }),
  helper.accessor('quantity', { header: 'Quantity' }),
  helper.accessor('placed', { header: 'Placed', meta: { assistant: { type: 'date' } } }),
  helper.accessor('paid', { header: 'Paid', meta: { assistant: { type: 'boolean' } } }),
  helper.accessor('note', { header: 'Note' }),
]);

// assistantColumn installs assistantFilter, assistantSort and the required empty-cell sort rule.
export { assistantColumn };

export function describeView(table: AssistantTable): string {
  const state = table.store.get();
  const parts: string[] = [];
  if (state.columnFilters?.length) parts.push('Filters applied');
  if (state.sorting?.length)
    parts.push(
      `Sorted by ${state.sorting.map((s) => `${s.id} ${s.desc ? 'descending' : 'ascending'}`).join(', ')}`,
    );
  if (state.grouping?.length) parts.push(`Grouped by ${state.grouping.join(', ')}`);
  const selected = Object.keys(state.rowSelection ?? {}).length;
  if (selected) parts.push(`${selected} orders selected`);
  return parts.length ? `${parts.join('. ')}.` : 'Showing all orders in their original order.';
}

export const suggestions = [
  'Orders from Germany over €500, biggest first',
  'Only the paid ones',
  'Start over and select the first 5 orders, newest first',
  'Start over and group orders by status',
  'Make a chart of orders by country',
];
