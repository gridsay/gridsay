# Example: AG Grid AI Toolkit

A Next.js app with AG Grid Enterprise over 500 generated sales deals, and a panel beside it: the
question, the sentence that comes back, a line per change the grid made, a short history and undo.
The browser uses `createAgGridAssistant` from `@gridsay/ag-grid` and posts to the app's own route,
`app/api/ag-grid/route.ts`, which adds your secret key and forwards to
`https://api.gridsay.com/api/v1/aggrid/prompt`.

Where this stands: [gridsay.com/features#status](https://gridsay.com/features#status). The
package's own README is [`packages/ag-grid`](../../packages/ag-grid).

**You need your own AG Grid Enterprise licence.** This example installs AG Grid Enterprise from
npm; none of it is in this repository. Without a licence key, AG Grid prints a notice in the
console and may show a watermark. Hosting this app needs your own AG Grid Enterprise licence key
in `NEXT_PUBLIC_AG_GRID_LICENSE_KEY`. An app you publish must carry AG Grid's
copyright notice (EULA cl. 3.6).

## Before you deploy: add your sign-in check

The route adds your **secret** key, so anyone who can reach it spends your credits. As shipped,
`app/api/ag-grid/authorize.ts` lets requests through only under `pnpm dev` and refuses every
request anywhere else with a 401. Replace its body with your app's own sign-in check before you
deploy; the file shows the two-line shape. `app/api/ag-grid/route.test.ts` checks that a production
request without the check never reaches Gridsay.

## Run it

This example is for running on your own machine; CI leaves it out and never installs AG Grid Enterprise.

1. From the repository root: `pnpm install`.
2. In this directory, copy `.env.example` to `.env.local` and set `GRIDSAY_SECRET_KEY` to a
   **secret** key from [gridsay.com/app/keys](https://gridsay.com/app/keys). `GRIDSAY_URL` is the
   gateway address the dashboard shows, `https://api.gridsay.com`.
3. `pnpm dev`, then open <http://localhost:3300>. Add `?mode=dark` or `?mode=light` to pick a
   theme.
4. Ask "Enterprise deals in EMEA over $150k, biggest first", then "only the ones still open".

## Where to look

| File | What |
|---|---|
| `src/app.tsx` | The grid, the panel, history and undo, on `createAgGridAssistant`. |
| `src/grid-config.ts` | Columns, what the schema tells the model per column, and the theme. |
| `src/describe.ts` | Turns what changed in the grid's state into the panel's lines. |
| `src/deals.ts` | 500 deals from a fixed seed; Country and Discount start hidden. |
| `app/api/ag-grid/authorize.ts` | Who may ask: replace it with your sign-in check before you deploy. |
| `app/api/ag-grid/route.ts` | Adds the secret key and forwards to Gridsay. |

AG Grid is a trademark of AG Grid Ltd. Gridsay is an independent product, not affiliated with, sponsored or endorsed by AG Grid Ltd.
