import {
  assistantColumn,
  assistantGroupedRowModel,
  useTableAssistant,
} from '@gridsay/tanstack-table/react';
import {
  columnFilteringFeature,
  columnGroupingFeature,
  createFilteredRowModel,
  createSortedRowModel,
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
  groupedRowModel: assistantGroupedRowModel(),
});
const data = [{ name: 'Lamp' }, { name: 'Desk' }];
const columns = [{ id: 'name', accessorFn: (row: (typeof data)[number]) => row.name }];

export function App() {
  const table = useTable({ features, data, columns, defaultColumn: assistantColumn });
  const assistant = useTableAssistant(table, { url: '/api/prompt' });
  return (
    <main>
      <p>{assistant.pending ? 'Answering' : 'Ready'}</p>
      <ul>
        {table.getRowModel().rows.map((row) => (
          <li key={row.id}>{String(row.getValue('name'))}</li>
        ))}
      </ul>
    </main>
  );
}
