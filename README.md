# Gridsay

Gridsay is a hosted backend that turns a user's question, in plain words, into the state of a data
grid: filters, sorting, grouping, selection and, where the grid has them, totals, pivots and charts.
Your page sends the question with what the grid allows and shows; Gridsay answers with state the
grid applies. This repository holds the open-source client packages and one runnable example per
table. See [gridsay.com](https://gridsay.com).

## Packages

| Package | For | Status |
|---|---|---|
| [`@gridsay/mui-x-data-grid`](packages/mui-x-data-grid) | MUI X Data Grid Premium AI Assistant | Served |
| [`@gridsay/tanstack-table`](packages/tanstack-table) | TanStack Table v9, with a React hook at `@gridsay/tanstack-table/react` | Served |
| [`@gridsay/ag-grid`](packages/ag-grid) | AG Grid's AI Toolkit (Enterprise) | Early access: the endpoint is not open to customers yet |
| [`@gridsay/core`](packages/core) | What the table packages share: request headers, answer checking, error sentences, wire types | Used by the packages above |

All packages are at 0.1.0, ESM only, MIT licensed. Their APIs may change before 1.0.

## Examples

| Example | Shows | Grid licence |
|---|---|---|
| [`examples/mui-x-data-grid`](examples/mui-x-data-grid) | `DataGridPremium` with the AI Assistant, answered through a Next.js route | Commercial: your own MUI X licence, or MUI's watermark shows |
| [`examples/tanstack-table`](examples/tanstack-table) | A TanStack Table with a question box and undo | None (MIT) |
| [`examples/ag-grid`](examples/ag-grid) | AG Grid Enterprise with an ask panel, history and undo | Commercial: your own AG Grid licence, or AG Grid's watermark shows. Early access |

Each example is a Next.js app. It needs a Gridsay **secret** key in `.env.local`
(see its `.env.example`) and runs with `pnpm dev` from its directory.

## Working on this repository

You need Node.js 22.18 or later and pnpm 10.

```sh
pnpm install
pnpm build        # every package and example, through Turborepo
pnpm typecheck
pnpm lint         # Biome
pnpm test         # Vitest
pnpm check:package  # publint and Are the Types Wrong on each package's packed result
pnpm check        # all of the above
```

Packages are built with [tsdown](https://tsdown.dev). Versions and release notes come from
[Changesets](https://github.com/changesets/changesets): run `pnpm changeset` with each change to a
package. See [CONTRIBUTING.md](CONTRIBUTING.md) and, for security reports, [SECURITY.md](SECURITY.md).

Not affiliated with or endorsed by MUI or AG Grid. MUI and AG Grid are trademarks of their
respective owners.

## Licence

[MIT](LICENSE)
