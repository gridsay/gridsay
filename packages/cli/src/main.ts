import { parseArgs } from 'node:util';
import { createApi, DEFAULT_SITE, resolveSite, VERSION } from './api';
import { keys, login, logout, type Tools, verify, whoami } from './commands/account';
import { init } from './commands/init';
import type { Context } from './context';
import { createCredentialStore } from './credentials';
import { CliError } from './errors';
import { Printer } from './output';

const HELP = `gridsay: connect a project to Gridsay (https://gridsay.com)

Usage: gridsay <command> [flags]

  init      Set up this project: sign in if needed, create a secret key, write it to
            .env.local, add the server route, then print what is left: the install
            command (never run by the tool) and the change to make in your grid component.
              --table mui-x|tanstack-table|ag-grid   --env <file> (default .env.local)
              --package-manager npm|pnpm|yarn|bun (only picks the install command printed)
              --name <key name>   --tier fast|standard|max|auto
              --force (replace the variables if set)   --dry-run   --yes   --no-open
  verify    Wait for the first answered question.   --timeout <s> (120)   --since <ISO time>
  login     Sign in through your browser.   --no-wait   --continue   --timeout <s> (600)
            --device-name <name>   --no-open
  whoami    Show who you are signed in as.
  keys      List the organization's API keys (names and prefixes only).
  logout    Revoke the sign-in and forget it.

Flags for every command:
  --json    Print exactly one JSON object on stdout (schema: @gridsay/cli/output.schema.json).
            --help and --version print text, with or without --json.
  --debug   Show stack traces on unexpected errors.

The secret key is never printed, and the tool never runs your package manager.

Exit codes:
  0 done
  1 unexpected
  2 usage or a path outside the project
  3 not signed in, or the sign-in ended
  4 sign-in denied
  5 sign-in expired or invalid
  6 forbidden
  7 env file not ignored by git, or git unavailable
  8 network, API unavailable, or an answer the tool refuses
  10 still waiting at --timeout`;

const GLOBAL = {
  json: { type: 'boolean' },
  debug: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

const COMMANDS = {
  login: {
    'no-wait': { type: 'boolean' },
    continue: { type: 'boolean' },
    timeout: { type: 'string' },
    'device-name': { type: 'string' },
    'no-open': { type: 'boolean' },
  },
  whoami: {},
  keys: {},
  init: {
    table: { type: 'string' },
    'package-manager': { type: 'string' },
    name: { type: 'string' },
    tier: { type: 'string' },
    env: { type: 'string' },
    force: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    yes: { type: 'boolean', short: 'y' },
    'no-open': { type: 'boolean' },
  },
  verify: {
    since: { type: 'string' },
    timeout: { type: 'string' },
  },
  logout: {},
} as const;
type CommandName = keyof typeof COMMANDS;

const isCommand = (name: string | undefined): name is CommandName =>
  name !== undefined && Object.hasOwn(COMMANDS, name);

/** Runs one command and returns its exit code. Never throws. */
export async function main(argv: readonly string[], ctx: Context): Promise<number> {
  const name = argv.find((arg) => !arg.startsWith('-'));
  const wantsJson = argv.includes('--json');
  const printer = new Printer(ctx, { json: wantsJson, debug: argv.includes('--debug') });
  const command = isCommand(name) ? name : null;
  try {
    if (name !== undefined && !command)
      throw new CliError('usage', `Unknown command "${name}". Run gridsay --help.`);
    let values: Record<string, string | boolean | undefined>;
    let positionals: string[];
    try {
      ({ values, positionals } = parseArgs({
        args: [...argv],
        options: { ...GLOBAL, ...(command ? COMMANDS[command] : {}) },
        allowPositionals: true,
        strict: true,
      }));
    } catch (error) {
      throw new CliError(
        'usage',
        `${error instanceof Error ? error.message : 'Invalid arguments'}. Run gridsay --help.`,
      );
    }
    if (positionals.length > 1)
      throw new CliError('usage', `Unexpected "${positionals[1]}". Run gridsay --help.`);
    if (values.version) {
      ctx.stdout.write(`${VERSION}\n`);
      return 0;
    }
    if (values.help || !command) {
      ctx.stdout.write(`${HELP}\n`);
      return command || values.help ? 0 : 2;
    }

    const site = resolveSite(ctx);
    if (site !== DEFAULT_SITE)
      printer.notice(`Using ${site} (GRIDSAY_API_URL), not ${DEFAULT_SITE}.`);
    const tools: Tools = {
      ctx,
      printer,
      api: createApi(ctx, site),
      store: createCredentialStore(ctx, site),
    };
    const flag = (key: string) => values[key] === true;
    const text = (key: string) => (typeof values[key] === 'string' ? values[key] : undefined);
    switch (command) {
      case 'login':
        await login(tools, {
          noWait: flag('no-wait'),
          continue: flag('continue'),
          timeout: text('timeout'),
          deviceName: text('device-name'),
          noOpen: flag('no-open'),
        });
        break;
      case 'whoami':
        await whoami(tools);
        break;
      case 'keys':
        await keys(tools);
        break;
      case 'init':
        await init(tools, {
          table: text('table'),
          packageManager: text('package-manager'),
          name: text('name'),
          tier: text('tier'),
          envFile: text('env'),
          force: flag('force'),
          dryRun: flag('dry-run'),
          yes: flag('yes'),
          noOpen: flag('no-open'),
        });
        break;
      case 'verify':
        await verify(tools, { since: text('since'), timeout: text('timeout') });
        break;
      case 'logout':
        await logout(tools);
        break;
    }
    return 0;
  } catch (error) {
    return printer.fail(command, error);
  }
}
