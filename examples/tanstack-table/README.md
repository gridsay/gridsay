# Example: TanStack Table

A Next.js app over 200 generated orders in a TanStack Table v9 table, with a question box, undo
and a status line, using `@gridsay/tanstack-table`. The browser posts to the app's own route,
`app/api/tanstack-table/route.ts`, which adds your secret key and forwards to
`https://api.gridsay.com/api/v1/datagrid/prompt`.

Where this stands: [gridsay.com/features#status](https://gridsay.com/features#status). The package's
own README is `packages/tanstack-table/README.md`; the guide is
[gridsay.com/docs/tanstack-table](https://gridsay.com/docs/tanstack-table).

## Run it

You need Node.js 22.18 or later, pnpm 10 (`corepack enable` picks the version in the root
`package.json`) and a Gridsay **secret** key. Create one in the Gridsay console, under Keys.

1. From the root of a clean clone: `pnpm install`.
2. In this directory, copy `.env.example` to `.env.local` and set `GRIDSAY_SECRET_KEY` to your
   secret key. `GRIDSAY_URL` is already `https://api.gridsay.com`. The key stays on the server:
   only the route reads it.
3. `pnpm dev`, then open <http://localhost:3400>. The first start builds the packages the example
   uses, so it takes a little longer.
4. Try, in order (also under **Try a question**):
   1. "Orders from Germany over €500, biggest first"
   2. "Only the paid ones": builds on the previous answer.
   3. "Start over and select the first 5 orders, newest first"
   4. "Start over and group orders by status"
   5. "Make a chart of orders by country": a sentence back, and the table unchanged.
   6. **Undo**: restores the view before the last applied answer.

If the page says the assistant is not configured, set both variables in `.env.local` and restart
`pnpm dev`. Questions cost credits on your key; the package README says which are not charged.

## Before you deploy: add your sign-in check

The route adds your **secret** key, so anyone who can reach it spends your credits. As shipped,
`app/api/tanstack-table/authorize.ts` lets requests through only under `pnpm dev` and refuses every
request anywhere else with a 401. Replace its body with your app's own sign-in check before you
deploy; the file shows the two-line shape. `app/api/tanstack-table/route.test.ts` checks that a
production request without the check never reaches Gridsay, and that the route never follows a
redirect.

## Where to look

| File | What |
|---|---|
| `app/page.tsx` | `useTable({ …, defaultColumn: assistantColumn })`, `useTableAssistant(table, { url: '/api/tanstack-table' })` and the question box. |
| `src/table.ts` | The features the assistant may change, `assistantGroupedRowModel()` in place of TanStack's grouped row model, and the column meta (types, a description, singleSelect options). |
| `src/orders.ts` | 200 orders from a fixed seed. |
| `app/api/tanstack-table/authorize.ts` | Who may ask: replace it with your sign-in check before you deploy. |
| `app/api/tanstack-table/route.ts` | Adds the secret key and forwards to Gridsay. |

TanStack Table is MIT-licensed open source by its own maintainers, so no licence key is needed.
Gridsay is an independent product, not affiliated with or endorsed by the TanStack Table project.
