import { loadEnv } from '../../../env';
import { authorize } from './authorize';

/**
 * Forwards the browser's request to Gridsay with your secret key and returns the answer as it came,
 * status included. Every question spends credits, so `authorize` runs first: see authorize.ts.
 */
export async function POST(request: Request) {
  const refused = await authorize(request);
  if (refused) return refused;
  const env = loadEnv();
  if (!env) {
    console.error('[Gridsay] Set GRIDSAY_URL and GRIDSAY_SECRET_KEY in .env.local, then restart.');
    return Response.json(
      { ok: false, message: 'The assistant is not configured. Please contact the app owner.' },
      { status: 500 },
    );
  }
  const origin = request.headers.get('origin');
  let response: Response;
  try {
    response = await fetch(`${env.GRIDSAY_URL}/api/v1/datagrid/prompt`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': env.GRIDSAY_SECRET_KEY,
        // A key restricted to your sites checks the browser's origin.
        ...(origin ? { origin } : {}),
      },
      body: await request.text(),
      // Never send the key on to wherever a redirect points.
      redirect: 'error',
    });
  } catch {
    console.error('[Gridsay] Could not reach the gateway. Check GRIDSAY_URL and your network.');
    return Response.json(
      { ok: false, message: 'The assistant cannot connect right now. Try again later.' },
      { status: 503 },
    );
  }
  return new Response(response.body, {
    status: response.status,
    headers: { 'content-type': 'application/json' },
  });
}
