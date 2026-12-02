import { isDevelopment } from '../../../env';

/**
 * Decides who may spend your Gridsay credits through this route. As shipped, it lets requests
 * through under `next dev` and refuses every request anywhere else, because anyone who can reach
 * the route could otherwise ask on your key. Replace the body with your app's own sign-in check:
 *
 *   const user = await getSignedInUser(request); // your sign-in, from its session cookie
 *   return user ? null : Response.json({ ok: false, code: 'unauthenticated_user', message: 'Sign in to use the assistant.' }, { status: 401 });
 *
 * Return `null` to let the request through, or the response to send instead.
 */
export async function authorize(_request: Request): Promise<Response | null> {
  if (isDevelopment()) return null;
  console.error(
    '[Gridsay] Refused: add your sign-in check to app/api/tanstack-table/authorize.ts.',
  );
  return Response.json(
    {
      ok: false,
      code: 'unauthenticated_user',
      statusCode: 401,
      message:
        "This example refuses requests outside development. Add your app's sign-in check to authorize.ts.",
    },
    { status: 401 },
  );
}
