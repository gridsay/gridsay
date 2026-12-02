import type { Api } from './api';
import type { Context } from './context';
import {
  CLI_AUTHORIZATION_TTL_SECONDS,
  type CliTokenPoll,
  cliAuthorizationSchema,
  cliDeviceNameSchema,
  cliLogoutSchema,
  cliTokenPollSchema,
  cliTokenSchema,
} from './contract/cli-auth';
import type { CredentialStore, PendingSignIn, StoredSession } from './credentials';
import { CliError } from './errors';
import { validId } from './external';
import type { Printer } from './output';

export type Session = { token: string; fromEnv: boolean };

/** At most this many polls in a row may fail to connect before the tool gives up. */
const NETWORK_RETRIES = 3;

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** The token for this command: `GRIDSAY_CLI_TOKEN`, else the saved sign-in if it is still valid. */
export async function currentSession(
  ctx: Context,
  printer: Printer,
  store: CredentialStore,
): Promise<Session | null> {
  const fromEnv = ctx.env.GRIDSAY_CLI_TOKEN?.trim();
  if (fromEnv) {
    printer.protect(fromEnv);
    if (!cliTokenSchema.safeParse(fromEnv).success)
      throw new CliError(
        'not_signed_in',
        'GRIDSAY_CLI_TOKEN is not a Gridsay sign-in token. Unset it and run `gridsay login`.',
      );
    return { token: fromEnv, fromEnv: true };
  }
  const { session } = await store.read();
  if (!session) return null;
  printer.protect(session.token);
  if (Date.parse(session.expiresAt) <= ctx.now()) {
    await store.clearSession();
    throw new CliError(
      'not_signed_in',
      `Your sign-in ended at ${formatTime(session.expiresAt)}; each lasts one hour. Run \`gridsay login\` to sign in again.`,
    );
  }
  return { token: session.token, fromEnv: false };
}

export async function requireSession(
  ctx: Context,
  printer: Printer,
  store: CredentialStore,
): Promise<Session> {
  const session = await currentSession(ctx, printer, store);
  if (!session)
    throw new CliError('not_signed_in', 'You are not signed in. Run `gridsay login` first.');
  return session;
}

/** Runs an authenticated call; a refused token is forgotten so the next command says so plainly. */
export async function withSession<T>(
  store: CredentialStore,
  session: Session,
  call: (token: string) => Promise<T>,
): Promise<T> {
  try {
    return await call(session.token);
  } catch (error) {
    if (error instanceof CliError && error.code === 'unauthorized' && !session.fromEnv)
      await store.clearSession();
    throw error;
  }
}

/** The machine's name as the approval screen shows it, cut to what the server accepts. */
export function deviceName(raw: string): string | undefined {
  const cleaned = raw
    .replace(/[^\p{L}\p{N} ._()@'-]/gu, '-')
    .trim()
    .slice(0, 64)
    .trim();
  return cliDeviceNameSchema.safeParse(cleaned).success ? cleaned : undefined;
}

export type SignInOptions = {
  deviceName: string | undefined;
  open: boolean;
  timeoutSeconds: number;
};

/** Starts a sign-in and saves it, so `login --continue` can pick it up. */
export async function startSignIn(
  api: Api,
  printer: Printer,
  store: CredentialStore,
  name: string | undefined,
): Promise<PendingSignIn> {
  const started = await api.call(
    {
      method: 'POST',
      path: '/api/cli/authorizations',
      body: name ? { deviceName: name } : {},
    },
    cliAuthorizationSchema,
  );
  printer.protect(started.deviceCode);
  const pending = checkedLinks(api, started);
  await store.savePending(pending);
  return pending;
}

/** The longest sign-in link the tool prints or opens. */
const MAX_LINK = 200;

/**
 * The links a person is sent to, as the contract gives them: on the site the tool talks to,
 * exactly `/app/cli`, and the same with only `?code=<the user code>`. Anything else is refused.
 */
function checkedLinks(api: Api, started: PendingSignIn): PendingSignIn {
  const page = new URL('/app/cli', api.site).href;
  const refuse = () =>
    new CliError(
      'invalid_response',
      `${api.host} sent a sign-in link that is not its sign-in page. Nothing was approved; do not open it.`,
    );
  if (
    started.verificationUri.length > MAX_LINK ||
    started.verificationUriComplete.length > MAX_LINK
  )
    throw refuse();
  const uri = new URL(started.verificationUri);
  const complete = new URL(started.verificationUriComplete);
  const parameters = [...complete.searchParams.keys()];
  if (
    uri.href !== page ||
    `${complete.origin}${complete.pathname}` !== page ||
    complete.hash !== '' ||
    parameters.length !== 1 ||
    parameters[0] !== 'code' ||
    complete.searchParams.get('code') !== started.userCode
  )
    throw refuse();
  const link = new URL(page);
  link.searchParams.set('code', started.userCode);
  return { ...started, verificationUri: page, verificationUriComplete: link.href };
}

export function showSignIn(ctx: Context, printer: Printer, pending: PendingSignIn, open: boolean) {
  const lines = [
    'Approve this sign-in in your browser:',
    `  ${pending.verificationUriComplete}`,
    `  Check that the page shows the code ${pending.userCode}.`,
    `  Waiting until ${formatTime(pending.expiresAt)}. Press Ctrl+C to stop.`,
  ];
  for (const line of lines) {
    if (printer.json) printer.notice(line);
    else printer.say(line);
  }
  if (open && ctx.stdoutIsTTY) ctx.openUrl(pending.verificationUriComplete);
}

/** Polls a started sign-in until it is decided, expires, or `timeoutSeconds` pass. */
export async function waitForApproval(
  ctx: Context,
  api: Api,
  printer: Printer,
  store: CredentialStore,
  pending: PendingSignIn,
  timeoutSeconds: number,
): Promise<StoredSession> {
  printer.protect(pending.deviceCode);
  const deadline = ctx.now() + timeoutSeconds * 1000;
  let interval = pending.interval;
  let failures = 0;
  const stillPending = {
    pending: {
      userCode: pending.userCode,
      verificationUriComplete: pending.verificationUriComplete,
      expiresAt: pending.expiresAt,
    },
  };
  for (;;) {
    if (ctx.now() + interval * 1000 > deadline)
      throw new CliError(
        'timeout',
        `Still waiting for approval of ${pending.userCode}. Run \`gridsay login --continue\` to keep waiting.`,
        stillPending,
      );
    await ctx.sleep(interval * 1000);
    let poll: CliTokenPoll;
    try {
      poll = await api.call(
        {
          method: 'POST',
          path: '/api/cli/token',
          body: { deviceCode: pending.deviceCode },
          deadline,
        },
        cliTokenPollSchema,
      );
      failures = 0;
    } catch (error) {
      if (error instanceof CliError && error.code === 'timeout')
        throw new CliError(
          'timeout',
          `Still waiting for approval of ${pending.userCode}. Run \`gridsay login --continue\` to keep waiting.`,
          stillPending,
        );
      if (error instanceof CliError && error.code === 'network' && ++failures < NETWORK_RETRIES)
        continue;
      if (error instanceof CliError && error.code === 'rate_limited') {
        interval = Math.max(interval, Number(error.extra.retryAfter ?? 0) || interval * 2);
        continue;
      }
      if (error instanceof CliError && error.code === 'network')
        throw new CliError(
          'network',
          `Lost the connection to ${api.host} while waiting for approval. Run \`gridsay login --continue\` to keep waiting.`,
          stillPending,
        );
      throw error;
    }
    switch (poll.status) {
      case 'pending':
        interval = Math.max(interval, poll.interval);
        continue;
      case 'slow_down':
        interval = poll.interval;
        continue;
      case 'denied':
        await store.clearPending();
        throw new CliError(
          'denied',
          'The sign-in was denied in the browser. Nothing was given access.',
        );
      case 'expired':
        await store.clearPending();
        throw new CliError(
          'expired',
          `Nobody approved the sign-in within ${CLI_AUTHORIZATION_TTL_SECONDS / 60} minutes. Run \`gridsay login\` to start again.`,
        );
      case 'invalid':
        await store.clearPending();
        throw new CliError(
          'invalid_code',
          'This sign-in is no longer valid: it was already used, or it ended. Run `gridsay login` to start again.',
        );
      case 'approved': {
        printer.protect(poll.token);
        await store.clearPending();
        // Checked before the token is kept: a refused answer leaves nothing usable behind.
        if (!validId(poll.organization.id) || !validId(poll.user.id)) {
          const revoked = await api
            .call(
              { method: 'POST', path: '/api/cli/logout', token: poll.token, body: {} },
              cliLogoutSchema,
            )
            .then(
              () => true,
              () => false,
            );
          throw new CliError(
            'invalid_response',
            `${api.host} approved the sign-in but sent an identifier in a form the tool does not accept, so the sign-in was not kept. ${revoked ? 'The sign-in was revoked.' : `The tool could not revoke it: it ends by itself within the hour, or revoke it at ${api.site}/app/keys under "Command-line sign-ins".`} Update @gridsay/cli and try again.`,
          );
        }
        const session: StoredSession = {
          token: poll.token,
          expiresAt: poll.expiresAt,
          organization: poll.organization,
          user: poll.user,
        };
        await store.saveSession(session);
        return session;
      }
    }
  }
}
