# Example: MUI X Data Grid Premium

A Next.js app with 500 generated employees in a `DataGridPremium` whose AI Assistant is answered by
Gridsay through `@gridsay/mui-x-data-grid`. The browser posts to the app's own route,
`app/api/ai-assistant/route.ts`, which adds your secret key and forwards to the gateway.

**You need your own MUI X licence.** Data Grid Premium is a commercial MUI package; without a
licence key the grid shows MUI's watermark and a console warning. Put your key in
`NEXT_PUBLIC_MUI_X_LICENSE_KEY` to remove them.

## Before you deploy: add your sign-in check

The route adds your **secret** key, so anyone who can reach it spends your credits. As shipped,
`app/api/ai-assistant/authorize.ts` lets requests through only under `pnpm dev` and refuses every
request anywhere else with a 401. Replace its body with your app's own sign-in check before you
deploy; the file shows the two-line shape. `app/api/ai-assistant/route.test.ts` checks that a production
request without the check never reaches Gridsay.

## Run it

1. From the repository root: `pnpm install`.
2. In this directory, copy `.env.example` to `.env.local` and set `GRIDSAY_SECRET_KEY` to a
   **secret** key from [gridsay.com/app/keys](https://gridsay.com/app/keys). `GRIDSAY_URL` is the
   gateway address the dashboard shows, `https://api.gridsay.com`.
3. `pnpm dev`, then open <http://localhost:3200>.
4. Open **AI Assistant** in the toolbar and ask "people in Germany or France earning over 100k,
   highest paid first", then "only remote ones".

Each question costs credits on your key.

## More

Full walkthrough: [gridsay.com/docs/quickstart](https://gridsay.com/docs/quickstart). To call
Gridsay from the browser with a publishable key instead of a route, see
[gridsay.com/docs/browser-keys](https://gridsay.com/docs/browser-keys).

Not affiliated with or endorsed by MUI or AG Grid. MUI and AG Grid are trademarks of their
respective owners.
