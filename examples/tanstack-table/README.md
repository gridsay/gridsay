# Example: TanStack Table

A Next.js app over 200 generated orders in a TanStack Table v9 table, with a question box, undo
and a status line, using `@gridsay/tanstack-table`. The browser posts to the app's own route,
`app/api/tanstack-table/route.ts`, which adds your secret key and forwards to the gateway. TanStack
Table is MIT licensed; no grid licence is needed.

## Before you deploy: add your sign-in check

The route adds your **secret** key, so anyone who can reach it spends your credits. As shipped,
`app/api/tanstack-table/authorize.ts` lets requests through only under `pnpm dev` and refuses every
request anywhere else with a 401. Replace its body with your app's own sign-in check before you
deploy; the file shows the two-line shape. `app/api/tanstack-table/route.test.ts` checks that a production
request without the check never reaches Gridsay.

## Run it

1. From the repository root: `pnpm install`.
2. In this directory, copy `.env.example` to `.env.local` and set `GRIDSAY_SECRET_KEY` to a
   **secret** key from [gridsay.com/app/keys](https://gridsay.com/app/keys). `GRIDSAY_URL` is the
   gateway address the dashboard shows, `https://api.gridsay.com`.
3. `pnpm dev`, then open <http://localhost:3400>.
4. Try, in order (also under **Try a question**):
   1. "Orders from Germany over €500, biggest first"
   2. "Only the paid ones": builds on the previous answer.
   3. "Start over and select the first 5 orders, newest first"
   4. "Start over and group orders by status"
   5. "Make a chart of orders by country": a sentence back, and the table unchanged.
   6. **Undo**: restores the view before the last applied answer.

Each question costs credits on your key.

## Where to look

- `src/table.ts`: the features the assistant may change, `assistantGroupedRowModel()` in place of
  TanStack's grouped row model, and the column meta (types, a description, singleSelect options).
- `app/page.tsx`: `useTable({ …, defaultColumn: assistantColumn })` and
  `useTableAssistant(table, { url: '/api/tanstack-table' })`.

Full walkthrough: [gridsay.com/docs/tanstack-table](https://gridsay.com/docs/tanstack-table).
