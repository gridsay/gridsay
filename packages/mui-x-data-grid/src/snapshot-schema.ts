import { z } from 'zod';

// The gateway's validation of `grid` on /api/v1/datagrid/prompt, for tests only.
const columnFilter = z.object({
  column: z.string(),
  operator: z.string(),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.array(z.number())]),
});
const columnSort = z.object({ column: z.string(), direction: z.enum(['asc', 'desc']) });
const aggregation = z.record(z.string(), z.enum(['avg', 'sum', 'min', 'max', 'size']));

export const gridSnapshotSchema = z.object({
  accepts: z.array(z.string().max(64)).max(32).optional(),
  disabled: z
    .array(
      z.enum([
        'filtering',
        'sorting',
        'grouping',
        'aggregation',
        'pivoting',
        'selection',
        'charts',
      ]),
    )
    .optional(),
  columns: z
    .record(
      z.string().max(255),
      z.object({
        filterable: z.boolean().optional(),
        sortable: z.boolean().optional(),
        groupable: z.boolean().optional(),
        pivotable: z.boolean().optional(),
        aggregable: z.boolean().optional(),
        hideable: z.boolean().optional(),
        aggregationFunctions: z.array(z.string().max(64)).max(32).optional(),
        options: z
          .array(
            z.object({
              value: z.union([z.string().max(255), z.number()]),
              label: z.string().max(255),
            }),
          )
          .max(500)
          .optional(),
      }),
    )
    .optional(),
  state: z
    .object({
      filters: z.array(columnFilter),
      filterOperator: z.enum(['and', 'or']).optional(),
      aggregation,
      sorting: z.array(columnSort),
      grouping: z.array(z.object({ column: z.string() })),
      pivoting: z.union([
        z.object({
          columns: z.array(columnSort),
          rows: z.array(z.string()),
          values: z.array(aggregation),
        }),
        z.strictObject({}),
      ]),
      hiddenColumns: z.array(z.string().max(255)).max(500),
    })
    .partial()
    .optional(),
});
