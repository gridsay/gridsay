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
| [`@gridsay/ag-grid`](packages/ag-grid) | AG Grid's AI Toolkit (Enterprise) | Early access: the endpoint answers today and uses your credits, but is not supported yet; its behaviour and price may change |
| [`@gridsay/core`](packages/core) | What the table packages share: `GridsayError`, the error sentences, the wire types | Used by the packages above |
| [`@gridsay/cli`](packages/cli) | The `gridsay` command: signs in through your browser, creates a secret key, writes it to `.env.local` and adds the server route to a Next.js app | Not published yet |

The table packages and `@gridsay/core` are at 0.1.0. All packages are ESM only and MIT licensed;
their APIs may change before 1.0.

## Examples

| Example | Shows | Grid licence |
|---|---|---|
| [`examples/mui-x-data-grid`](examples/mui-x-data-grid) | `DataGridPremium` with the AI Assistant, answered through a Next.js route | Commercial: your own MUI X licence, or MUI's watermark shows |
| [`examples/tanstack-table`](examples/tanstack-table) | A TanStack Table with a question box and undo | None (MIT) |
| [`examples/ag-grid`](examples/ag-grid) | AG Grid Enterprise with an ask panel, history and undo | Commercial: your own AG Grid licence, or AG Grid's watermark shows. Early access |

Each example is a Next.js app. It needs a Gridsay **secret** key in `.env.local`
(see its `.env.example`) and runs with `pnpm dev` from its directory. Its server route refuses
every request outside `pnpm dev` until you put your app's own sign-in check in its `authorize.ts`:
read "Before you deploy" in the example's README.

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

## Planned for 0.1.x

Not in 0.1.0, and planned without a date:

- The answer's `meta` (the questions left, when the quota resets), typed and returned.
- A timeout, or an `AbortSignal`, for a question.
- A way to start a new conversation (`reset()`) in the TanStack Table and AG Grid packages.
- The React hook's `error`, which can outlive the question it describes.
- One `undo` across the packages: today it is synchronous in `@gridsay/tanstack-table` and
  returns a promise in `@gridsay/ag-grid`.

Not affiliated with or endorsed by MUI or AG Grid. MUI and AG Grid are trademarks of their
respective owners.

## Licence

[MIT](LICENSE)
