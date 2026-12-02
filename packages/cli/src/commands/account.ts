import type { Api } from '../api';
import type { Context } from '../context';
import {
  cliKeyListSchema,
  cliLogoutSchema,
  cliSessionSchema,
  cliSetupSchema,
} from '../contract/cli-auth';
import type { CredentialStore } from '../credentials';
import { CliError } from '../errors';
import type { Printer } from '../output';
import {
  currentSession,
  deviceName,
  formatTime,
  requireSession,
  showSignIn,
  startSignIn,
  waitForApproval,
  withSession,
} from '../session';

export type Tools = { ctx: Context; printer: Printer; api: Api; store: CredentialStore };

export function seconds(value: string | undefined, fallback: number, flag: string): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 86_400)
    throw new CliError('usage', `${flag} takes a whole number of seconds, such as ${flag} 90.`);
  return parsed;
}

export async function login(
  { ctx, printer, api, store }: Tools,
  flags: {
    noWait: boolean;
    continue: boolean;
    timeout?: string;
    deviceName?: string;
    noOpen: boolean;
  },
) {
  const timeout = seconds(flags.timeout, 600, '--timeout');
  if (flags.noWait && flags.continue)
    throw new CliError('usage', 'Use --no-wait to start a sign-in, or --continue to wait on one.');
  let pending = flags.continue ? (await store.read()).pending : undefined;
  if (flags.continue) {
    if (!pending)
      throw new CliError(
        'invalid_code',
        'There is no sign-in to continue. Run `gridsay login` to start one.',
      );
    if (Date.parse(pending.expiresAt) <= ctx.now()) {
      await store.clearPending();
      throw new CliError(
        'expired',
        'The sign-in ended unapproved. Run `gridsay login` to start again.',
      );
    }
  } else {
    const name = deviceName(flags.deviceName ?? ctx.hostname);
    if (flags.deviceName !== undefined && name !== flags.deviceName.trim())
      throw new CliError(
        'usage',
        "--device-name takes 1 to 64 letters, digits, spaces or ._()@'- characters.",
      );
    pending = await startSignIn(api, printer, store, name);
  }
  if (flags.noWait) {
    printer.say(`Open ${pending.verificationUriComplete}`);
    printer.say(`and check that it shows the code ${pending.userCode}.`);
    printer.say('Then run `gridsay login --continue`.');
    printer.result({
      ok: true,
      command: 'login',
      status: 'pending',
      userCode: pending.userCode,
      verificationUri: pending.verificationUri,
      verificationUriComplete: pending.verificationUriComplete,
      expiresAt: pending.expiresAt,
    });
    return;
  }
  showSignIn(ctx, printer, pending, !flags.noOpen && !flags.continue);
  const session = await waitForApproval(ctx, api, printer, store, pending, timeout);
  printer.say(
    `Signed in to ${session.organization.name} as ${session.user.email} until ${formatTime(session.expiresAt)}.`,
  );
  printer.result({
    ok: true,
    command: 'login',
    status: 'approved',
    organization: session.organization,
    user: { email: session.user.email },
    expiresAt: session.expiresAt,
  });
}

export async function whoami({ ctx, printer, api, store }: Tools) {
  const session = await requireSession(ctx, printer, store);
  const me = await withSession(store, session, (token) =>
    api.call({ method: 'GET', path: '/api/cli/me', token }, cliSessionSchema),
  );
  printer.say(`Signed in to ${me.organization.name} as ${me.user.email}`);
  printer.say(`until ${formatTime(me.expiresAt)}, to ${me.scopes.join(', ')}.`);
  printer.result({
    ok: true,
    command: 'whoami',
    user: me.user,
    organization: me.organization,
    scopes: me.scopes,
    expiresAt: me.expiresAt,
  });
}

export async function keys({ ctx, printer, api, store }: Tools) {
  const session = await requireSession(ctx, printer, store);
  const list = await withSession(store, session, (token) =>
    api.call({ method: 'GET', path: '/api/cli/keys', token }, cliKeyListSchema),
  );
  if (list.keys.length === 0) printer.say('This organization has no API keys yet.');
  for (const key of list.keys)
    printer.say(
      `${key.name}  ${key.type}  ${key.start ?? ''}…  ${key.tier ?? '?'}  created ${key.createdAt.slice(0, 10)}`,
    );
  printer.result({ ok: true, command: 'keys', keys: list.keys });
}

export async function verify(
  { ctx, printer, api, store }: Tools,
  flags: { since?: string; timeout?: string },
) {
  const timeout = seconds(flags.timeout, 120, '--timeout');
  if (flags.since !== undefined && Number.isNaN(Date.parse(flags.since)))
    throw new CliError('usage', '--since takes an ISO time, such as 2026-12-02T10:00:00Z.');
  const session = await requireSession(ctx, printer, store);
  const since =
    flags.since === undefined
      ? (
          await withSession(store, session, (token) =>
            api.call({ method: 'GET', path: '/api/cli/me', token }, cliSessionSchema),
          )
        ).createdAt
      : new Date(flags.since).toISOString();
  const deadline = ctx.now() + timeout * 1000;
  printer.say('Waiting for the first answered question. Ask your grid something in your app.');
  for (;;) {
    const setup = await withSession(store, session, (token) =>
      api.call(
        { method: 'GET', path: `/api/cli/setup?since=${encodeURIComponent(since)}`, token },
        cliSetupSchema,
      ),
    );
    if (setup.firstAnswerAt) {
      printer.say(`Answered at ${formatTime(setup.firstAnswerAt)}. Gridsay is connected.`);
      printer.result({
        ok: true,
        command: 'verify',
        status: 'answered',
        firstAnswerAt: setup.firstAnswerAt,
      });
      return;
    }
    if (ctx.now() + 5000 > deadline) {
      const refusal = setup.latestRefusal;
      throw new CliError(
        'timeout',
        refusal
          ? `No question answered yet. The latest was refused at ${formatTime(refusal.createdAt)} (${refusal.status} ${refusal.code}): ${refusal.detail}`
          : 'No question answered yet, and none refused. Check that your dev server runs and your grid calls the route, then run `gridsay verify` again.',
        { latestRefusal: refusal },
      );
    }
    await ctx.sleep(5000);
  }
}

export async function logout({ ctx, printer, api, store }: Tools) {
  const session = await currentSession(ctx, printer, store).catch((error: unknown) => {
    // An expired sign-in is already forgotten by currentSession; nothing is left to revoke.
    if (error instanceof CliError && error.code === 'not_signed_in') return null;
    throw error;
  });
  let revoked = false;
  if (session) {
    try {
      await api.call(
        { method: 'POST', path: '/api/cli/logout', token: session.token, body: {} },
        cliLogoutSchema,
      );
      revoked = true;
    } catch (error) {
      // Already expired or revoked: forgetting it is all that is left.
      if (!(error instanceof CliError && error.code === 'unauthorized')) throw error;
    }
  }
  await store.clearSession();
  await store.clearPending();
  printer.say(session ? 'Signed out.' : 'You were not signed in.');
  if (session?.fromEnv) printer.say('Unset GRIDSAY_CLI_TOKEN too: it no longer works.');
  printer.result({ ok: true, command: 'logout', status: 'signed_out', revoked });
}
