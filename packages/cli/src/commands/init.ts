import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Api } from '../api';
import { type CliCreatedKey, cliCreatedKeySchema, cliSetupSchema } from '../contract/cli-auth';
import {
  type GridLibrary,
  gridLibrarySchema,
  type KeyTier,
  keyTierSchema,
} from '../contract/shared';
import { CliError } from '../errors';
import { externalText } from '../external';
import type { Printer } from '../output';
import type { InitOutput, NextStep } from '../output-schema';
import {
  detectProject,
  PACKAGE_MANAGERS,
  type PackageManager,
  type Project,
} from '../project/detect';
import { readEnvFile, resolveEnvFile, writeVariables } from '../project/env-file';
import { addToGitignore, ignoreStatus, refuseGitFailed, refuseTracked } from '../project/gitignore';
import { installCommand, manualSteps, nextSteps } from '../project/next-steps';
import { routeFiles, TABLES, type Table } from '../project/tables';
import { createNewFile, type Destination, destination, makePrivate } from '../safe-fs';
import {
  currentSession,
  deviceName,
  type Session,
  showSignIn,
  startSignIn,
  waitForApproval,
  withSession,
} from '../session';
import type { Tools } from './account';

export type InitFlags = {
  table?: string;
  packageManager?: string;
  name?: string;
  tier?: string;
  envFile?: string;
  force: boolean;
  dryRun: boolean;
  yes: boolean;
  /** Run the project's package manager, which runs the project's own code. */
  runPackageManager: boolean;
  noOpen: boolean;
};

type Action = 'write' | 'keep' | 'replace';
type FileAction = InitOutput['files'][number]['action'];

async function choose<T extends string>(
  { ctx, printer }: Tools,
  options: { flag: string; given: T | undefined; found: T[]; all: readonly T[]; what: string },
): Promise<T> {
  if (options.given) return options.given;
  if (options.found.length === 1 && options.found[0]) return options.found[0];
  const choices = options.found.length > 1 ? options.found : options.all;
  const unclear =
    options.found.length > 1
      ? `Found more than one ${options.what}: ${options.found.join(', ')}.`
      : `Could not tell the ${options.what}.`;
  if (!ctx.interactive || printer.json)
    throw new CliError(
      'choice_required',
      `${unclear} Pass ${choices.map((choice) => `${options.flag} ${choice}`).join(' or ')}.`,
    );
  for (;;) {
    const answer = (await ctx.ask(`${unclear} Which one? (${choices.join(', ')}) `)).trim();
    const picked = choices.find((choice) => choice === answer);
    if (picked) return picked;
  }
}

function parseFlags(flags: InitFlags) {
  const table = flags.table === undefined ? undefined : gridLibrarySchema.safeParse(flags.table);
  if (table && !table.success)
    throw new CliError('usage', '--table takes mui-x, tanstack-table or ag-grid.');
  const manager = PACKAGE_MANAGERS.find((name) => name === flags.packageManager);
  if (flags.packageManager !== undefined && !manager)
    throw new CliError('usage', '--package-manager takes npm, pnpm, yarn or bun.');
  const tier = flags.tier === undefined ? undefined : keyTierSchema.safeParse(flags.tier);
  if (tier && !tier.success)
    throw new CliError('usage', '--tier takes fast, standard, max or auto.');
  const name = flags.name?.trim();
  if (name !== undefined && (deviceName(name) !== name || name.length > 32))
    throw new CliError(
      'usage',
      "--name takes 1 to 32 letters, digits, spaces or ._()@'- characters.",
    );
  return {
    table: table?.data,
    manager,
    tier: (tier?.data ?? 'fast') satisfies KeyTier,
    name,
  };
}

/** An existing route file is never replaced: authorize.ts may hold the developer's sign-in check. */
async function fileAction(target: Destination, content: string): Promise<FileAction> {
  if (!target.exists) return 'create';
  return (await readFile(target.real, 'utf8')) === content ? 'unchanged' : 'keep';
}

function describePlan(
  project: Project,
  table: Table,
  plan: {
    envFile: string;
    gitignoreLine: string | null;
    variables: Record<'GRIDSAY_URL' | 'GRIDSAY_SECRET_KEY', Action>;
    keyName: string;
    files: { path: string; action: FileAction }[];
    install: { command: string; run: boolean } | null;
  },
): string[] {
  const lines = [
    `Setting up ${table.name} in this ${project.framework.name} project (${project.typescript ? 'TypeScript' : 'JavaScript'}). init will:`,
  ];
  if (plan.install?.run)
    lines.push(
      `- run ${plan.install.command}, which runs this project's own code (package manager hooks and scripts), before anything else`,
    );
  if (plan.gitignoreLine) lines.push(`- add ${plan.gitignoreLine} to .gitignore`);
  const key = plan.variables.GRIDSAY_SECRET_KEY;
  if (key !== 'keep')
    lines.push(
      `- sign in to Gridsay if needed, and create a secret key named "${plan.keyName}"`,
      `- ${key === 'replace' ? 'replace' : 'write'} GRIDSAY_SECRET_KEY in ${plan.envFile}, readable only by you (the key is never printed)`,
    );
  else lines.push(`- keep GRIDSAY_SECRET_KEY, already set in ${plan.envFile}`);
  const url = plan.variables.GRIDSAY_URL;
  lines.push(
    url === 'keep'
      ? `- keep GRIDSAY_URL, already set in ${plan.envFile}`
      : `- ${url} GRIDSAY_URL in ${plan.envFile}`,
  );
  for (const file of plan.files)
    lines.push(
      file.action === 'create'
        ? `- create ${file.path}`
        : `- leave ${file.path} as it is${file.action === 'keep' ? ' (it differs; delete it to get the new one)' : ''}`,
    );
  if (plan.install && !plan.install.run)
    lines.push(
      `It does not run ${plan.install.command}: that runs this project's own code, so it is yours to run (or pass --run-package-manager).`,
    );
  lines.push('It does not change your components: it prints that change at the end.');
  return lines;
}

function notPublished(output: string) {
  return /E404|ERR_PNPM_FETCH_404|404 Not Found|not found|No matching version|doesn't exist/i.test(
    output,
  );
}

/** The gateway origin from the server, checked before it goes into the env file. */
function gatewayOrigin(api: Api, value: string): string {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw new CliError('invalid_response', `${api.host} sent a gateway address that is not https.`);
  return url.origin;
}

/** A created key is written only if it is exactly what a key looks like: one line, no spaces. */
const KEY_FORMAT = /^sk_gs_[A-Za-z0-9_-]{16,256}$/;

export async function init(tools: Tools, rawFlags: InitFlags) {
  const { ctx, printer, api, store } = tools;
  const flags = parseFlags(rawFlags);
  const project = detectProject(ctx.cwd);
  const root = realpathSync(ctx.cwd);
  const notes = [...project.notes];
  const framework = project.framework;
  const projectOutput = (table: GridLibrary | null, manager: PackageManager | null) => ({
    framework: { id: framework.id, name: framework.name, supported: framework.supported },
    typescript: project.typescript,
    packageManager: manager,
    table,
  });

  if (!framework.supported) {
    const table = flags.table ?? (project.tables.length === 1 ? project.tables[0] : undefined);
    const steps = manualSteps(api.site, table ? TABLES[table] : null);
    printer.say(`This is ${framework.name}. ${framework.reason} Nothing was changed.`);
    printSteps(printer, 'To connect Gridsay by hand:', steps, notes);
    printer.result({
      ok: true,
      command: 'init',
      dryRun: rawFlags.dryRun,
      changed: false,
      project: projectOutput(table ?? null, project.packageManager),
      envFile: null,
      envFileMadePrivate: false,
      gitignore: { file: '.gitignore', added: null },
      variables: { GRIDSAY_URL: 'keep', GRIDSAY_SECRET_KEY: 'keep' },
      key: null,
      gatewayUrl: null,
      files: [],
      install: { command: null, status: 'skipped', message: framework.reason },
      nextSteps: steps,
      notes: [framework.reason, ...notes],
    });
    return;
  }

  const table =
    TABLES[
      await choose(tools, {
        flag: '--table',
        given: flags.table,
        found: project.tables,
        all: gridLibrarySchema.options,
        what: 'table',
      })
    ];
  if (table.note) notes.push(table.note);
  const alreadyInstalled = existsSync(path.join(root, 'node_modules', table.package));
  const runInstall = rawFlags.runPackageManager && !alreadyInstalled;
  const manager = runInstall
    ? await choose(tools, {
        flag: '--package-manager',
        given: flags.manager ?? project.packageManager ?? undefined,
        found: project.packageManagerCandidates,
        all: PACKAGE_MANAGERS,
        what: 'package manager',
      })
    : (flags.manager ?? project.packageManager);

  // Plan: everything below is read only until the plan is confirmed.
  const envFile = resolveEnvFile(root, rawFlags.envFile);
  const present = await readEnvFile(envFile);
  for (const secret of present.secrets) printer.protect(secret);
  const action = (set: boolean): Action => (set ? (rawFlags.force ? 'replace' : 'keep') : 'write');
  const variables = {
    GRIDSAY_URL: action(present.set.GRIDSAY_URL),
    GRIDSAY_SECRET_KEY: action(present.set.GRIDSAY_SECRET_KEY),
  };
  const writesEnv = variables.GRIDSAY_URL !== 'keep' || variables.GRIDSAY_SECRET_KEY !== 'keep';
  const ignore = await ignoreStatus(ctx, root, envFile.relative);
  if (ignore.kind === 'failed') {
    if (writesEnv) throw refuseGitFailed(envFile.relative);
    notes.push(
      `git could not be run, so init could not check that ${envFile.relative} is ignored.`,
    );
  }
  if (ignore.tracked) {
    if (writesEnv) throw refuseTracked(envFile.relative);
    notes.push(`${envFile.relative} is committed to git. Untrack it: it holds your secret key.`);
  }
  const gitignoreLine =
    ignore.kind === 'failed' || ignore.ignored || ignore.tracked ? null : `/${envFile.relative}`;
  if (gitignoreLine) destination(root, '.gitignore');
  const keyName = flags.name ?? `CLI · ${deviceName(ctx.hostname) ?? 'device'}`.slice(0, 32).trim();

  const planned = routeFiles(table, framework.appDir, project.typescript).map((file) => ({
    ...file,
    target: destination(root, file.path),
  }));
  const otherRoute = ['route.ts', 'route.js', 'route.tsx', 'route.jsx', 'route.mjs']
    .map((name) => `${framework.appDir}/api/${table.route}/${name}`)
    .find(
      (file) =>
        file !== planned[0]?.path &&
        lstatSync(path.join(root, file), { throwIfNoEntry: false }) !== undefined,
    );
  if (otherRoute) notes.push(`${otherRoute} already exists, so init leaves the route as it is.`);
  const files = await Promise.all(
    planned.map(async (file) => ({
      ...file,
      action: otherRoute ? ('keep' as const) : await fileAction(file.target, file.content),
    })),
  );
  const installText = alreadyInstalled
    ? null
    : installCommand(manager ?? 'npm', table.package).join(' ');

  const plan = describePlan(project, table, {
    envFile: envFile.relative,
    gitignoreLine,
    variables,
    keyName,
    files,
    install: installText ? { command: installText, run: runInstall } : null,
  });
  for (const line of plan) printer.say(line);
  printer.say();

  const authorizeFile = planned[1]?.path ?? '';
  const result: InitOutput = {
    ok: true,
    command: 'init',
    dryRun: rawFlags.dryRun,
    changed: false,
    project: projectOutput(table.id, manager ?? null),
    envFile: envFile.relative,
    envFileMadePrivate: false,
    gitignore: { file: '.gitignore', added: gitignoreLine },
    variables,
    key: null,
    gatewayUrl: null,
    files: files.map((file) => ({ path: file.path, action: file.action })),
    install: alreadyInstalled
      ? { command: null, status: 'skipped', message: `${table.package} is already installed.` }
      : { command: installText, status: runInstall ? 'planned' : 'not_run' },
    nextSteps: [],
    notes,
  };
  const steps = (envWritten: boolean, installed: boolean) =>
    nextSteps({
      table,
      typescript: project.typescript,
      authorizeFile,
      envFile: envFile.relative,
      envWritten,
      install:
        installText && !installed ? { command: installText, managerKnown: manager !== null } : null,
    });

  if (rawFlags.dryRun) {
    result.nextSteps = steps(false, false);
    printSteps(printer, 'Then, after init:', result.nextSteps, notes);
    printer.say();
    printer.say('Dry run: nothing was changed.');
    printer.result(result);
    return;
  }
  if (!rawFlags.yes) {
    if (!ctx.interactive || printer.json)
      throw new CliError(
        'confirmation_required',
        'init writes files and creates a key. Pass --yes to go ahead, or --dry-run to see the plan.',
      );
    const answer = (await ctx.ask('Go ahead? [y/N] ')).trim().toLowerCase();
    if (answer !== 'y' && answer !== 'yes') {
      printer.say('Nothing was changed.');
      return;
    }
  }

  // Apply. The package manager runs the project's code, so it runs first, before this command
  // has signed in, created a key or written one.
  let installed = false;
  if (runInstall && installText && manager) {
    const [command = '', ...args] = installCommand(manager, table.package);
    printer.say(`Running ${installText}…`);
    const outcome = await ctx.run(command, args, { cwd: root, timeoutMs: 300_000 });
    // Its output is never printed: it can hold anything, secrets included.
    if (outcome.code === 0) {
      installed = true;
      result.changed = true;
      result.install = { command: installText, status: 'installed' };
      printer.say(`Installed ${table.package}.`);
    } else if (notPublished(`${outcome.stdout}\n${outcome.stderr}`)) {
      result.install = {
        command: installText,
        status: 'not_published',
        message: `${table.package} is not on npm yet. init carries on; install it when it is published.`,
      };
      printer.say(result.install.message ?? '');
    } else {
      result.install = {
        command: installText,
        status: 'failed',
        message: `${installText} exited with status ${outcome.code ?? 'unknown'}. init carries on; run it yourself to see why.`,
      };
      printer.say(result.install.message ?? '');
    }
  }

  // Sign in before writing, so a sign-in that fails leaves the project untouched.
  const session = writesEnv ? await ensureSession(tools, rawFlags.noOpen) : null;
  if (gitignoreLine) {
    await addToGitignore(ctx, root, envFile.relative, gitignoreLine);
    result.changed = true;
    printer.say(`Added ${gitignoreLine} to .gitignore, so ${envFile.relative} is never committed.`);
  }
  let oldMode: number | null = null;
  if (session) {
    const setup = await withSession(store, session, (token) =>
      api.call({ method: 'GET', path: '/api/cli/setup', token }, cliSetupSchema),
    );
    const gateway = gatewayOrigin(api, setup.gatewayUrl);
    result.gatewayUrl = gateway;
    if (!setup.servedGrids.includes(table.id))
      notes.push(`This organization's gateway does not answer ${table.name} questions yet.`);
    let created: CliCreatedKey | null = null;
    if (variables.GRIDSAY_SECRET_KEY !== 'keep') {
      created = await withSession(store, session, (token) =>
        api.call(
          {
            method: 'POST',
            path: '/api/cli/keys',
            token,
            body: { name: keyName, tier: flags.tier },
          },
          cliCreatedKeySchema,
        ),
      );
      printer.protect(created.key);
      if (!KEY_FORMAT.test(created.key))
        throw new CliError(
          'invalid_response',
          `${api.host} sent a key that does not look like one, so it was not written. Delete the key "${keyName}" at ${api.site}/app/keys.`,
        );
      result.key = {
        id: externalText(created.id, 64),
        name: keyName,
        start: created.start === null ? null : externalText(created.start, 16),
      };
    }
    try {
      oldMode = await writeVariables(root, envFile, {
        GRIDSAY_URL: variables.GRIDSAY_URL === 'keep' ? undefined : gateway,
        GRIDSAY_SECRET_KEY: created?.key,
      });
    } catch (error) {
      if (error instanceof CliError) throw error;
      const reason = error instanceof Error && 'code' in error ? ` (${String(error.code)})` : '';
      const orphan = created
        ? ` The key "${keyName}" was created but not saved: delete it at ${api.site}/app/keys.`
        : '';
      throw new CliError('internal', `Could not write ${envFile.relative}${reason}.${orphan}`);
    }
    result.changed = true;
    const written = [
      result.key ? `GRIDSAY_SECRET_KEY (${result.key.start ?? 'sk_gs_'}…)` : null,
      variables.GRIDSAY_URL === 'keep' ? null : 'GRIDSAY_URL',
    ].filter(Boolean);
    printer.say(`Wrote ${written.join(' and ')} to ${envFile.relative}.`);
    if (variables.GRIDSAY_SECRET_KEY === 'replace')
      printer.say(`The key it replaced still works: delete it at ${api.site}/app/keys.`);
  } else {
    if (envFile.exists) oldMode = await makePrivate(envFile.real);
    printer.say(
      `Kept GRIDSAY_URL and GRIDSAY_SECRET_KEY in ${envFile.relative}; --force replaces them.`,
    );
  }
  if (oldMode !== null) {
    result.envFileMadePrivate = true;
    result.changed = true;
    printer.say(
      `${envFile.relative} was readable by others (0${oldMode.toString(8)}); it is now 0600.`,
    );
  }

  for (const file of files) {
    if (file.action !== 'create') continue;
    // Created only if still absent: a file that appeared meanwhile is the developer's.
    if (await createNewFile(root, destination(root, file.path), file.content)) {
      result.changed = true;
      printer.say(`Wrote ${file.path}.`);
    } else {
      notes.push(`${file.path} appeared while init ran; it was left as it is.`);
      const entry = result.files.find((candidate) => candidate.path === file.path);
      if (entry) entry.action = 'keep';
    }
  }

  result.nextSteps = steps(writesEnv, installed);
  printer.say();
  printSteps(printer, 'What is left:', result.nextSteps, notes);
  printer.result(result);
}

/** The saved sign-in, or a new one when a person is at the terminal to approve it. */
async function ensureSession(
  { ctx, printer, api, store }: Tools,
  noOpen: boolean,
): Promise<Session> {
  const session = await currentSession(ctx, printer, store);
  if (session) return session;
  if (!ctx.interactive || printer.json)
    throw new CliError(
      'not_signed_in',
      'Sign in first: run `gridsay login` (agents: `gridsay login --no-wait --json`, then `gridsay login --continue --json`), then run init again.',
    );
  const pending = await startSignIn(api, printer, store, deviceName(ctx.hostname));
  showSignIn(ctx, printer, pending, !noOpen);
  const signedIn = await waitForApproval(ctx, api, printer, store, pending, 600);
  printer.say('Signed in.');
  printer.sayExternal(`Organization (from ${api.host})`, signedIn.organization.name);
  return { token: signedIn.token, fromEnv: false };
}

function printSteps(printer: Printer, heading: string, steps: NextStep[], notes: string[]) {
  printer.say(heading);
  steps.forEach((step, index) => {
    printer.say(`${index + 1}. ${step.title}${step.file ? ` (${step.file})` : ''}. ${step.detail}`);
    if (step.code) for (const line of step.code.split('\n')) printer.say(`     ${line}`);
  });
  for (const note of notes) printer.say(`Note: ${note}`);
}
