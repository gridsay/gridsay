import 'server-only';

/** The only place this app reads the environment. Set both variables in `.env.local`. */
export function loadEnv() {
  const url = process.env.GRIDSAY_URL;
  const key = process.env.GRIDSAY_SECRET_KEY;
  if (!url || !key) return null;
  return { GRIDSAY_URL: new URL(url).origin, GRIDSAY_SECRET_KEY: key };
}

/** True only under `next dev`. A production build, `next start` and tests are not development. */
export const isDevelopment = () => process.env.NODE_ENV === 'development';
