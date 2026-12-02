# Example: MUI X Data Grid Premium

A Next.js app with 500 generated employees in a `DataGridPremium` whose AI Assistant is answered by
Gridsay through `@gridsay/mui-x-data-grid`. The browser posts to the app's own route,
`app/api/ai-assistant/route.ts`, which adds your secret key and forwards to the gateway.

**You need your own MUI X licence.** Data Grid Premium is a commercial MUI package; without a
licence key the grid shows MUI's watermark and a console warning. Put your key in
`NEXT_PUBLIC_MUI_X_LICENSE_KEY` to remove them.

## Run it

1. From the repository root: `pnpm install`.
2. In this directory, copy `.env.example` to `.env.local` and set `GRIDSAY_SECRET_KEY` to a
   **secret** key from [gridsay.com/app/keys](https://gridsay.com/app/keys). `GRIDSAY_URL` is the
   gateway address the dashboard shows, `https://api.gridsay.com`.
3. `pnpm dev`, then open <http://localhost:3200>.
4. Open **AI Assistant** in the toolbar and ask "people in Germany or France earning over 100k,
   highest paid first", then "only remote ones".

Each question costs credits on your key. Before you deploy anything like this, put your own sign-in
check in front of the route.

Full walkthrough: [gridsay.com/docs/quickstart](https://gridsay.com/docs/quickstart). To call
Gridsay from the browser with a publishable key instead of a route, see
[gridsay.com/docs/browser-keys](https://gridsay.com/docs/browser-keys).
