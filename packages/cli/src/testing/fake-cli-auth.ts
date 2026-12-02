import { z } from 'zod';
import {
  CLI_AUTHORIZATION_TTL_SECONDS,
  CLI_KEYS_PER_TOKEN,
  CLI_POLL_INTERVAL_SECONDS,
  CLI_SCOPES,
  CLI_TOKEN_PREFIX,
  CLI_TOKEN_TTL_SECONDS,
  type CliAuthorization,
  type CliCreatedKey,
  type CliKey,
  type CliSession,
  type CliSetup,
  type CliTokenPoll,
  cliAuthorizationStartSchema,
  cliCreateKeyRequestSchema,
  cliSetupQuerySchema,
  cliTokenRequestSchema,
} from '../contract/cli-auth';
import {
  API_KEY_PREFIX,
  type ConsoleRefusal,
  type ErrorCode,
  type ErrorResponse,
} from '../contract/shared';
import {
  CLI_CLIENT_NAME,
  type CliAuthorizationReview,
  type CliEvent,
  type CliEvents,
  type CliTokenInfo,
  cliApproveRequestSchema,
  cliEventsQuerySchema,
  cliUserCodeInputSchema,
} from './console-contract';

/**
 * An in-memory stand-in for gridsay.com's command-line sign-in API, for testing the tool. Test
 * code only: every console request
 * counts as signed in as `FAKE_USER`, and nothing is persisted.
 */

export const FAKE_USER = { id: 'user_dev', name: 'Dev Example', email: 'dev@example.com' };
/** The console's active organization, where the fake user is an owner. */
export const FAKE_OWNED_ORGANIZATION = { id: 'org_acme', name: 'Acme', role: 'owner' };
/** An organization where the fake user is a member, so cannot approve. */
export const FAKE_MEMBER_ORGANIZATION = { id: 'org_beta', name: 'Beta', role: 'member' };
const organizations = [FAKE_OWNED_ORGANIZATION, FAKE_MEMBER_ORGANIZATION];
const approverRoles = new Set(['owner', 'admin']);

type Authorization = {
  deviceCode: string;
  userCode: string;
  deviceName: string | null;
  requestedFromIp: string | null;
  status: 'pending' | 'approved' | 'denied';
  expiresAt: number;
  lastPolledAt: number | null;
  claimed: boolean;
  organizationId: string | null;
};
type Token = {
  id: string;
  token: string;
  organizationId: string;
  deviceName: string | null;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
  keysCreated: number;
};
type Key = CliKey & { organizationId: string };
type Answer = { organizationId: string; at: number };
type Refusal = ConsoleRefusal & { organizationId: string };

export type FakeCliAuthOptions = {
  /** Milliseconds since the epoch; tests pass a clock they move. */
  now?: () => number;
  /** The site origin used in `verificationUri`. */
  appUrl?: string;
  /** The gateway origin `GET /api/cli/setup` reports. */
  gatewayUrl?: string;
  /** Decide every new sign-in by itself after `afterMs`, for running the tool without a browser. */
  autoResolve?: { outcome: 'approve' | 'deny'; afterMs: number };
  /** Starts per client address before 429, as the real limit. */
  startLimit?: number;
};

const userCodeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const deviceCodeAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function randomFrom(alphabet: string, length: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}
function randomBase64url(bytes: number) {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('base64url');
}

function ok(data: unknown, status = 200) {
  return Response.json({ ok: true, data }, { status, headers: { 'cache-control': 'no-store' } });
}
function error(statusCode: number, code: ErrorCode, message: string, retryAfter?: number) {
  const body: ErrorResponse = { ok: false, statusCode, code, message, retryAfter };
  return Response.json(body, { status: statusCode });
}
async function json(request: Request): Promise<unknown> {
  return request.json().catch(() => undefined);
}

export function createFakeCliAuth(options: FakeCliAuthOptions = {}) {
  const now = options.now ?? Date.now;
  const appUrl = options.appUrl ?? 'http://localhost:8797';
  const gatewayUrl = options.gatewayUrl ?? 'http://localhost:8797';
  const startLimit = options.startLimit ?? 10;
  const authorizations = new Map<string, Authorization>();
  const tokens = new Map<string, Token>();
  const keys: Key[] = [];
  const events: (CliEvent & { organizationId: string })[] = [];
  const answers: Answer[] = [];
  const refusals: Refusal[] = [];
  const starts = new Map<string, number>();
  let sequence = 0;
  const nextId = (prefix: string) => `${prefix}_${++sequence}`;
  const iso = (ms: number) => new Date(ms).toISOString();

  const byUserCode = (userCode: string) =>
    [...authorizations.values()].find((entry) => entry.userCode === userCode);

  function decide(entry: Authorization, outcome: 'approve' | 'deny', organizationId: string) {
    if (outcome === 'deny') {
      entry.status = 'denied';
      return;
    }
    entry.status = 'approved';
    entry.organizationId = organizationId;
    events.push({
      id: nextId('evt'),
      type: 'approved',
      createdAt: iso(now()),
      deviceName: entry.deviceName,
      user: FAKE_USER,
      organizationId,
    });
  }

  function resolveAutomatically() {
    if (!options.autoResolve) return;
    for (const entry of authorizations.values())
      if (
        entry.status === 'pending' &&
        now() >=
          entry.expiresAt - CLI_AUTHORIZATION_TTL_SECONDS * 1000 + options.autoResolve.afterMs
      )
        decide(entry, options.autoResolve.outcome, FAKE_OWNED_ORGANIZATION.id);
  }

  function bearer(request: Request): Token | Response {
    const value = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
    const token = value ? tokens.get(value) : undefined;
    if (!token || token.revokedAt !== null || token.expiresAt <= now())
      return error(401, 'unauthorized', 'Sign in again: run `gridsay login`.');
    token.lastUsedAt = now();
    return token;
  }

  const organizationRef = (id: string) => {
    const found = organizations.find((organization) => organization.id === id);
    return { id, name: found?.name ?? id };
  };

  // ---- The tool.

  async function startAuthorization(request: Request) {
    const address = request.headers.get('x-client-ip') ?? 'unknown';
    const count = (starts.get(address) ?? 0) + 1;
    starts.set(address, count);
    if (count > startLimit)
      return error(
        429,
        'rate_limited',
        'Too many sign-ins started. Try again in a few minutes.',
        600,
      );
    const parsed = cliAuthorizationStartSchema.safeParse((await json(request)) ?? {});
    if (!parsed.success)
      return error(400, 'invalid_request', "deviceName must be 1 to 64 letters, digits or ._()@'-");
    const raw = randomFrom(userCodeAlphabet, 8);
    const entry: Authorization = {
      deviceCode: randomFrom(deviceCodeAlphabet, 40),
      userCode: `${raw.slice(0, 4)}-${raw.slice(4)}`,
      deviceName: parsed.data.deviceName ?? null,
      requestedFromIp: request.headers.get('x-client-ip'),
      status: 'pending',
      expiresAt: now() + CLI_AUTHORIZATION_TTL_SECONDS * 1000,
      lastPolledAt: null,
      claimed: false,
      organizationId: null,
    };
    authorizations.set(entry.deviceCode, entry);
    const verificationUri = new URL('/app/cli', appUrl);
    const complete = new URL(verificationUri);
    complete.searchParams.set('code', entry.userCode);
    const data: CliAuthorization = {
      deviceCode: entry.deviceCode,
      userCode: entry.userCode,
      verificationUri: verificationUri.toString(),
      verificationUriComplete: complete.toString(),
      expiresAt: iso(entry.expiresAt),
      interval: CLI_POLL_INTERVAL_SECONDS,
    };
    return ok(data);
  }

  async function poll(request: Request) {
    const parsed = cliTokenRequestSchema.safeParse(await json(request));
    if (!parsed.success)
      return error(400, 'invalid_request', 'Send the deviceCode from the start.');
    resolveAutomatically();
    const entry = authorizations.get(parsed.data.deviceCode);
    const reply = (data: CliTokenPoll) => ok(data);
    if (!entry) return reply({ status: 'invalid' });
    // The server checks the interval before expiry and does not count a refused poll.
    if (
      entry.lastPolledAt !== null &&
      now() - entry.lastPolledAt < CLI_POLL_INTERVAL_SECONDS * 1000
    )
      return reply({ status: 'slow_down', interval: CLI_POLL_INTERVAL_SECONDS + 5 });
    entry.lastPolledAt = now();
    if (entry.expiresAt < now()) {
      authorizations.delete(entry.deviceCode);
      return reply({ status: 'expired' });
    }
    if (entry.status === 'pending')
      return reply({ status: 'pending', interval: CLI_POLL_INTERVAL_SECONDS });
    authorizations.delete(entry.deviceCode);
    if (entry.status === 'denied') return reply({ status: 'denied' });
    const organizationId = entry.organizationId ?? FAKE_OWNED_ORGANIZATION.id;
    const token: Token = {
      id: nextId('clitok'),
      token: `${CLI_TOKEN_PREFIX}${randomBase64url(32)}`,
      organizationId,
      deviceName: entry.deviceName,
      createdAt: now(),
      expiresAt: now() + CLI_TOKEN_TTL_SECONDS * 1000,
      lastUsedAt: null,
      revokedAt: null,
      keysCreated: 0,
    };
    tokens.set(token.token, token);
    return reply({
      status: 'approved',
      token: token.token,
      expiresAt: iso(token.expiresAt),
      scopes: [...CLI_SCOPES],
      organization: organizationRef(organizationId),
      user: FAKE_USER,
    });
  }

  function me(token: Token) {
    const data: CliSession = {
      tokenId: token.id,
      user: FAKE_USER,
      organization: organizationRef(token.organizationId),
      scopes: [...CLI_SCOPES],
      createdAt: iso(token.createdAt),
      expiresAt: iso(token.expiresAt),
    };
    return ok(data);
  }

  const publicKey = ({ organizationId: _, ...key }: Key): CliKey => key;

  async function createKey(request: Request, token: Token) {
    const parsed = cliCreateKeyRequestSchema.safeParse(await json(request));
    if (!parsed.success)
      return error(400, 'invalid_request', 'Name the key (1 to 32 characters) and pick a tier.');
    if (token.keysCreated >= CLI_KEYS_PER_TOKEN)
      return error(
        403,
        'forbidden',
        `This sign-in already created ${CLI_KEYS_PER_TOKEN} keys. Create more at /app/keys.`,
      );
    token.keysCreated += 1;
    const secret = `${API_KEY_PREFIX.secret}${randomBase64url(32)}`;
    const key: Key = {
      id: nextId('key'),
      name: parsed.data.name,
      type: 'secret',
      start: secret.slice(0, 12),
      tier: parsed.data.tier,
      createdAt: iso(now()),
      lastUsedAt: null,
      organizationId: token.organizationId,
    };
    keys.unshift(key);
    events.push({
      id: nextId('evt'),
      type: 'key_created',
      createdAt: iso(now()),
      deviceName: token.deviceName,
      tokenId: token.id,
      key: { id: key.id, name: key.name, start: key.start },
      organizationId: token.organizationId,
    });
    const data: CliCreatedKey = { ...publicKey(key), type: 'secret', key: secret };
    return ok(data, 201);
  }

  function firstAnswerAt(organizationId: string, since: number) {
    const found = answers
      .filter((answer) => answer.organizationId === organizationId && answer.at >= since)
      .sort((a, b) => a.at - b.at)[0];
    return found ? iso(found.at) : null;
  }

  function setup(url: URL, token: Token) {
    const parsed = cliSetupQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!parsed.success) return error(400, 'invalid_request', 'since must be an ISO time.');
    const since = parsed.data.since ? Date.parse(parsed.data.since) : 0;
    const own = keys.filter((key) => key.organizationId === token.organizationId);
    const answeredAt = firstAnswerAt(token.organizationId, since);
    const refusal = refusals
      .filter((entry) => entry.organizationId === token.organizationId)
      .filter((entry) => Date.parse(entry.createdAt) >= since)
      .map(({ organizationId: _, ...entry }) => entry)
      .at(-1);
    const data: CliSetup = {
      organization: organizationRef(token.organizationId),
      grid: 'mui-x',
      gatewayUrl,
      servedGrids: ['mui-x', 'tanstack-table'],
      keys: {
        secret: own.filter((key) => key.type === 'secret').length,
        publishable: own.filter((key) => key.type === 'publishable').length,
      },
      firstAnswerAt: answeredAt,
      latestRefusal: answeredAt === null && refusal ? refusal : null,
    };
    return ok(data);
  }

  function revoke(token: Token, by: 'console' | 'tool' | 'staff' | 'account') {
    token.revokedAt = now();
    events.push({
      id: nextId('evt'),
      type: 'revoked',
      createdAt: iso(now()),
      deviceName: token.deviceName,
      tokenId: token.id,
      by,
      organizationId: token.organizationId,
    });
  }

  // ---- The approval screen.

  /** The library's GET /device: ties an open request to whoever opens it first. */
  function claim(rawCode: string): Authorization | Response {
    const userCode = cliUserCodeInputSchema.safeParse(rawCode);
    const entry = userCode.success ? byUserCode(userCode.data) : undefined;
    if (!entry)
      return error(
        404,
        'not_found',
        'This code is not valid. Check it against your terminal, or start again.',
      );
    if (entry.status === 'pending') entry.claimed = true;
    return entry;
  }

  function review(rawCode: string) {
    resolveAutomatically();
    const entry = claim(rawCode);
    if (entry instanceof Response) return entry;
    let data: CliAuthorizationReview;
    if (entry.expiresAt < now()) data = { status: 'expired', userCode: entry.userCode };
    else if (entry.status !== 'pending') data = { status: entry.status, userCode: entry.userCode };
    else
      data = {
        status: 'pending',
        userCode: entry.userCode,
        clientName: CLI_CLIENT_NAME,
        deviceName: entry.deviceName,
        requestedFromIp: entry.requestedFromIp,
        expiresAt: iso(entry.expiresAt),
        scopes: [...CLI_SCOPES],
        tokenTtlSeconds: CLI_TOKEN_TTL_SECONDS,
        organizations: organizations.map(({ id, name, role }) => ({
          id,
          name,
          role,
          canApprove: approverRoles.has(role),
        })),
      };
    return ok(data);
  }

  async function approveOrDeny(request: Request, rawCode: string, outcome: 'approve' | 'deny') {
    let organizationId = '';
    if (outcome === 'approve') {
      const parsed = cliApproveRequestSchema.safeParse(await json(request));
      if (!parsed.success) return error(400, 'invalid_request', 'Choose an organization.');
      organizationId = parsed.data.organizationId;
    }
    const entry = claim(rawCode);
    if (entry instanceof Response) return entry;
    if (entry.expiresAt < now())
      return error(409, 'action_refused', 'This code has expired. Run the command again.');
    if (entry.status !== 'pending')
      return error(409, 'action_refused', `This sign-in was already ${entry.status}.`);
    if (outcome === 'approve') {
      const organization = organizations.find((candidate) => candidate.id === organizationId);
      if (!organization)
        return error(403, 'forbidden', 'You are not a member of this organization.');
      if (!approverRoles.has(organization.role))
        return error(
          403,
          'forbidden',
          'Only owners and admins can approve a command-line sign-in.',
        );
      decide(entry, 'approve', organizationId);
      return ok({ status: 'approved', organization: organizationRef(organizationId) });
    }
    decide(entry, 'deny', '');
    return ok({ status: 'denied' });
  }

  function tokenList() {
    const data: CliTokenInfo[] = [...tokens.values()]
      .filter(
        (token) =>
          token.organizationId === FAKE_OWNED_ORGANIZATION.id &&
          token.revokedAt === null &&
          token.expiresAt > now(),
      )
      .map((token) => ({
        id: token.id,
        start: token.token.slice(0, CLI_TOKEN_PREFIX.length + 4),
        deviceName: token.deviceName,
        approvedBy: FAKE_USER,
        createdFromIp: null,
        createdAt: iso(token.createdAt),
        expiresAt: iso(token.expiresAt),
        lastUsedAt: token.lastUsedAt === null ? null : iso(token.lastUsedAt),
      }));
    return ok({ tokens: data });
  }

  function eventList(url: URL) {
    const parsed = cliEventsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    const after = parsed.success ? Date.parse(parsed.data.after) : Number.NaN;
    if (!parsed.success || after < now() - 24 * 3600_000)
      return error(400, 'invalid_request', 'after must be an ISO time within the last 24 hours.');
    resolveAutomatically();
    const organizationId = FAKE_OWNED_ORGANIZATION.id;
    const data: CliEvents = {
      events: events
        .filter(
          (event) => event.organizationId === organizationId && Date.parse(event.createdAt) > after,
        )
        .slice(-100)
        .map(({ organizationId: _, ...event }) => event),
      pending: [...authorizations.values()]
        .filter((entry) => entry.claimed && entry.status === 'pending' && entry.expiresAt > now())
        .map((entry) => ({
          userCode: entry.userCode,
          deviceName: entry.deviceName,
          expiresAt: iso(entry.expiresAt),
        })),
      firstAnswerAt: firstAnswerAt(organizationId, after),
    };
    return ok(data);
  }

  // ---- Controls, for tests and for `/__fake/*` when run as a server.

  const controlSchema = z.object({
    userCode: z.string(),
    organizationId: z.string().optional(),
  });
  const control = {
    /** Approves as the fake owner, as if the screen's button was pressed. */
    approve(userCode: string, organizationId = FAKE_OWNED_ORGANIZATION.id) {
      const entry = byUserCode(userCode);
      if (entry?.status !== 'pending') throw new Error(`No pending sign-in ${userCode}`);
      entry.claimed = true;
      decide(entry, 'approve', organizationId);
    },
    deny(userCode: string) {
      const entry = byUserCode(userCode);
      if (entry?.status !== 'pending') throw new Error(`No pending sign-in ${userCode}`);
      entry.claimed = true;
      decide(entry, 'deny', '');
    },
    /** Makes a sign-in expire now, without moving the clock. */
    expire(userCode: string) {
      const entry = byUserCode(userCode);
      if (!entry) throw new Error(`No sign-in ${userCode}`);
      entry.expiresAt = now() - 1;
    },
    /** Records an answered question, as the gateway would. */
    answerQuestion(organizationId = FAKE_OWNED_ORGANIZATION.id) {
      answers.push({ organizationId, at: now() });
    },
    /** Records a refused question, as the gateway would. */
    refuseQuestion(
      refusal: Pick<ConsoleRefusal, 'status' | 'code' | 'detail'>,
      organizationId = FAKE_OWNED_ORGANIZATION.id,
    ) {
      refusals.push({ ...refusal, createdAt: iso(now()), organizationId });
    },
    /** Revokes as Gridsay staff would. */
    revokeAsStaff(tokenId: string) {
      const token = [...tokens.values()].find((candidate) => candidate.id === tokenId);
      if (!token) throw new Error(`No token ${tokenId}`);
      revoke(token, 'staff');
    },
  };

  async function handleControl(request: Request, action: string) {
    const parsed = controlSchema.safeParse((await json(request)) ?? {});
    try {
      if (action === 'answer') control.answerQuestion(parsed.data?.organizationId);
      else if (!parsed.success) return error(400, 'invalid_request', 'Send { userCode }.');
      else if (action === 'approve')
        control.approve(parsed.data.userCode, parsed.data.organizationId);
      else if (action === 'deny') control.deny(parsed.data.userCode);
      else if (action === 'expire') control.expire(parsed.data.userCode);
      else return error(404, 'not_found', 'Not found');
    } catch (cause) {
      return error(409, 'action_refused', cause instanceof Error ? cause.message : 'Refused');
    }
    return ok({ done: true });
  }

  async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    const control = path.match(/^\/__fake\/(\w+)$/);
    if (control?.[1] && method === 'POST') return handleControl(request, control[1]);

    if (path === '/api/cli/authorizations' && method === 'POST') return startAuthorization(request);
    if (path === '/api/cli/token' && method === 'POST') return poll(request);
    if (path.startsWith('/api/cli/')) {
      const token = bearer(request);
      if (token instanceof Response) return token;
      if (path === '/api/cli/me' && method === 'GET') return me(token);
      if (path === '/api/cli/keys' && method === 'GET')
        return ok({
          keys: keys.filter((key) => key.organizationId === token.organizationId).map(publicKey),
        });
      if (path === '/api/cli/keys' && method === 'POST') return createKey(request, token);
      if (path === '/api/cli/setup' && method === 'GET') return setup(url, token);
      if (path === '/api/cli/logout' && method === 'POST') {
        revoke(token, 'tool');
        return ok({ revoked: true });
      }
    }

    const authorization = path.match(
      /^\/api\/console\/cli\/authorizations\/([^/]+)(\/approve|\/deny)?$/,
    );
    if (authorization?.[1]) {
      const code = decodeURIComponent(authorization[1]);
      if (!authorization[2] && method === 'GET') return review(code);
      if (authorization[2] === '/approve' && method === 'POST')
        return approveOrDeny(request, code, 'approve');
      if (authorization[2] === '/deny' && method === 'POST')
        return approveOrDeny(request, code, 'deny');
    }
    if (path === '/api/console/cli/tokens' && method === 'GET') return tokenList();
    const revokeMatch = path.match(/^\/api\/console\/cli\/tokens\/([^/]+)$/);
    if (revokeMatch?.[1] && method === 'DELETE') {
      const token = [...tokens.values()].find(
        (candidate) => candidate.id === revokeMatch[1] && candidate.revokedAt === null,
      );
      if (!token) return error(404, 'not_found', 'This sign-in is already gone.');
      revoke(token, 'console');
      return ok({ revoked: true });
    }
    if (path === '/api/console/cli/events' && method === 'GET') return eventList(url);
    return error(404, 'not_found', 'Not found');
  }

  return { fetch, control };
}

export type FakeCliAuth = ReturnType<typeof createFakeCliAuth>;
