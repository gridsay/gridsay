import { z } from 'zod';
import packageJson from '../package.json' with { type: 'json' };
import type { Context } from './context';
import { errorResponseSchema } from './contract/shared';
import { CliError } from './errors';
import { externalText } from './external';

export const DEFAULT_SITE = 'https://gridsay.com';
export const VERSION = packageJson.version;

/**
 * The site the tool talks to: https://gridsay.com, or `GRIDSAY_API_URL` for testing. Never read
 * from a project file or a flag, so nothing in a repository can point the tool elsewhere.
 */
export function resolveSite(ctx: Context): string {
  const raw = ctx.env.GRIDSAY_API_URL?.trim();
  if (!raw) return DEFAULT_SITE;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError('usage', `GRIDSAY_API_URL is not a URL. Unset it to use ${DEFAULT_SITE}.`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw new CliError(
      'usage',
      'GRIDSAY_API_URL must use https (http only for localhost). Unset it to use https://gridsay.com.',
    );
  return url.origin;
}

type Call = {
  method: 'GET' | 'POST';
  path: string;
  token?: string;
  body?: unknown;
  /** Epoch milliseconds by which the answer must have arrived (from `--timeout`). */
  deadline?: number;
};

/** No single request waits longer than this, whatever the deadline. */
const REQUEST_TIMEOUT_MS = 30_000;

export function createApi(ctx: Context, site: string) {
  const host = new URL(site).host;

  async function call<T extends z.ZodType>(request: Call, schema: T): Promise<z.output<T>> {
    const remaining =
      request.deadline === undefined ? Number.POSITIVE_INFINITY : request.deadline - ctx.now();
    const passed = () =>
      new CliError('timeout', `Stopped waiting for ${host}: --timeout has passed.`);
    if (remaining <= 0) throw passed();
    const byDeadline = remaining <= REQUEST_TIMEOUT_MS;
    const signal = ctx.abortAfter(Math.min(remaining, REQUEST_TIMEOUT_MS));
    const stalled = () =>
      byDeadline
        ? passed()
        : new CliError(
            'network',
            `${host} did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds. Try again.`,
          );
    let response: Response;
    let body: unknown;
    try {
      response = await ctx.fetch(new URL(request.path, site), {
        method: request.method,
        headers: {
          accept: 'application/json',
          'user-agent': `gridsay-cli/${VERSION}`,
          ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(request.token ? { authorization: `Bearer ${request.token}` } : {}),
        },
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        redirect: 'error',
        signal,
      });
      body = await response.json().catch(() => undefined);
    } catch {
      if (signal.aborted) throw stalled();
      throw new CliError(
        'network',
        `Could not reach ${host}. Check your connection and try again.`,
      );
    }
    if (signal.aborted) throw stalled();
    if (response.ok) {
      const envelope = z.object({ ok: z.literal(true), data: z.unknown() }).safeParse(body);
      const parsed = envelope.success ? schema.safeParse(envelope.data.data) : undefined;
      if (parsed?.success) return parsed.data;
      throw new CliError(
        'invalid_response',
        `${host} answered in a form this version of @gridsay/cli does not understand. Update it and try again.`,
        {},
        { answeredOk: true },
      );
    }
    const failure = errorResponseSchema.safeParse(body);
    const retryAfter = failure.success ? failure.data.retryAfter : undefined;
    // The server's own words travel as data, never inside the tool's sentence.
    const external =
      failure.success && failure.data.message.trim()
        ? { external: { from: host, message: externalText(failure.data.message) } }
        : {};
    switch (response.status) {
      case 401:
        throw new CliError(
          'unauthorized',
          'Your sign-in expired or was revoked. Run `gridsay login` to sign in again.',
        );
      case 403:
        throw new CliError('forbidden', `${host} refused this (HTTP 403).`, external);
      case 429:
        throw new CliError(
          'rate_limited',
          `${host} is limiting requests${retryAfter ? `; try again in ${retryAfter} seconds` : '; try again in a few minutes'}.`,
          retryAfter ? { retryAfter } : {},
        );
      default:
        if (response.status >= 500)
          throw new CliError(
            'api_unavailable',
            `${host} is not answering right now (HTTP ${response.status}). Try again in a few minutes.`,
          );
        throw new CliError(
          'invalid_response',
          `${host} refused the request (HTTP ${response.status}). Update @gridsay/cli and try again.`,
          external,
        );
    }
  }

  return { site, host, call };
}

export type Api = ReturnType<typeof createApi>;
