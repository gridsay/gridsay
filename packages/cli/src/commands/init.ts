import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type CliCreatedKey, cliCreatedKeySchema, cliSetupSchema } from '../contract/cli-auth';
import {
  type GridLibrary,
  gridLibrarySchema,
  type KeyTier,
  keyTierSchema,
} from '../contract/shared';
import { CliError } from '../errors';
import type { Printer } from '../output';
import type { InitOutput, NextStep } from '../output-schema';
import { isInside } from '../paths';
import {
  detectProject,
  PACKAGE_MANAGERS,
  type PackageManager,
  type Project,
} from '../project/detect';
import { readVariables, resolveEnvFile, writeVariables } from '../project/env-file';
import { addToGitignore, ignoreStatus, refuseTracked } from '../project/gitignore';
import { installCommand, manualSteps, nextSteps } from '../project/next-steps';
import { routeFiles, TABLES, type Table } from '../project/tables';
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
  noInstall: boolean;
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
  if (name !== undefined && (name.length === 0 || name.length > 32))
    throw new CliError('usage', '--name takes 1 to 32 characters.');
  return {
    table: table?.data,
    manager,
    tier: (tier?.data ?? 'fast') satisfies KeyTier,
    name,
  };
}

/** An existing route file is never replaced: authorize.ts may hold the developer's sign-in check. */
async function fileAction(root: string, file: string, content: string): Promise<FileAction> {
  const absolute = path.join(root, file);
  if (!existsSync(absolute)) return 'create';
  return (await readFile(absolute, 'utf8')) === content ? 'unchanged' : 'keep';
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
    install: string | null;
  },
): string[] {
  const lines = [
    `Setting up ${table.name} in this ${project.framework.name} project (${project.typescript ? 'TypeScript' : 'JavaScript'}). init will:`,
  ];
  if (plan.gitignoreLine) lines.push(`- add ${plan.gitignoreLine} to .gitignore`);
  const key = plan.variables.GRIDSAY_SECRET_KEY;
  if (key !== 'keep')
    lines.push(
      `- sign in to Gridsay if needed, and create a secret key named "${plan.keyName}"`,
      `- ${key === 'replace' ? 'replace' : 'write'} GRIDSAY_SECRET_KEY in ${plan.envFile} (the key is never printed)`,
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
  if (plan.install) lines.push(`- run ${plan.install}`);
  lines.push('It does not change your components: it prints that change at the end.');
  return lines;
}

function notPublished(output: string) {
  return /E404|ERR_PNPM_FETCH_404|404 Not Found|not found|No matching version|doesn't exist/i.test(
    output,
  );
}

export async function init(tools: Tools, rawFlags: InitFlags) {
  const { ctx, printer, api, store } = tools;
  const flags = parseFlags(rawFlags);
  const project = detectProject(ctx.cwd);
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
  const alreadyInstalled = existsSync(path.join(ctx.cwd, 'node_modules', table.package));
  const manager =
    rawFlags.noInstall || alreadyInstalled
      ? (flags.manager ?? project.packageManager)
      : await choose(tools, {
          flag: '--package-manager',
          given: flags.manager ?? project.packageManager ?? undefined,
          found: project.packageManagerCandidates,
          all: PACKAGE_MANAGERS,
          what: 'package manager',
        });

  // Plan: everything below is read only until the plan is confirmed.
  const envFile = resolveEnvFile(ctx.cwd, rawFlags.envFile);
  const present = await readVariables(envFile.absolute);
  const action = (set: boolean): Action => (set ? (rawFlags.force ? 'replace' : 'keep') : 'write');
  const variables = {
    GRIDSAY_URL: action(present.GRIDSAY_URL),
    GRIDSAY_SECRET_KEY: action(present.GRIDSAY_SECRET_KEY),
  };
  const writesEnv = variables.GRIDSAY_URL !== 'keep' || variables.GRIDSAY_SECRET_KEY !== 'keep';
  const ignore = await ignoreStatus(ctx, ctx.cwd, envFile.relative);
  if (ignore.tracked) {
    if (writesEnv) throw refuseTracked(envFile.relative);
    notes.push(`${envFile.relative} is committed to git. Untrack it: it holds your secret key.`);
  }
  const gitignoreLine = ignore.ignored || ignore.tracked ? null : `/${envFile.relative}`;
  const keyName = flags.name ?? `CLI · ${deviceName(ctx.hostname) ?? 'device'}`.slice(0, 32).trim();

  const planned = routeFiles(table, framework.appDir, project.typescript);
  const routeDirectory = path.join(ctx.cwd, framework.appDir, 'api', table.route);
  let existing = routeDirectory;
  while (!existsSync(existing)) existing = path.dirname(existing);
  if (!isInside(realpathSync(ctx.cwd), realpathSync(existing)))
    throw new CliError('unsafe_path', `${framework.appDir}/api leads outside this project.`);
  const otherRoute = ['route.ts', 'route.js', 'route.tsx', 'route.jsx', 'route.mjs']
    .map((name) => `${framework.appDir}/api/${table.route}/${name}`)
    .find((file) => file !== planned[0]?.path && existsSync(path.join(ctx.cwd, file)));
  if (otherRoute) notes.push(`${otherRoute} already exists, so init leaves the route as it is.`);
  const files = await Promise.all(
    planned.map(async (file) => ({
      ...file,
      action: otherRoute ? ('keep' as const) : await fileAction(ctx.cwd, file.path, file.content),
    })),
  );
  const install =
    alreadyInstalled || rawFlags.noInstall || !manager
      ? null
      : installCommand(manager, table.package);
  const installText = install?.join(' ') ?? null;

  const plan = describePlan(project, table, {
    envFile: envFile.relative,
    gitignoreLine,
    variables,
    keyName,
    files,
    install: installText,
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
    gitignore: { file: '.gitignore', added: gitignoreLine },
    variables,
    key: null,
    gatewayUrl: null,
    files: files.map(({ path: file, action: fileAction }) => ({ path: file, action: fileAction })),
    install: {
      command: installText,
      status: install ? 'planned' : 'skipped',
      ...(alreadyInstalled ? { message: `${table.package} is already installed.` } : {}),
    },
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
      install: alreadyInstalled
        ? null
        : {
            command: installText ?? installCommand(manager ?? 'npm', table.package).join(' '),
            done: installed,
          },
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

  // Apply. Sign in first, so a sign-in that fails leaves the project untouched.
  const session = writesEnv ? await ensureSession(tools, rawFlags.noOpen) : null;
  if (gitignoreLine) {
    await addToGitignore(ctx, ctx.cwd, envFile.relative, gitignoreLine);
    result.changed = true;
    printer.say(`Added ${gitignoreLine} to .gitignore, so ${envFile.relative} is never committed.`);
  }
  if (session) {
    const setup = await withSession(store, session, (token) =>
      api.call({ method: 'GET', path: '/api/cli/setup', token }, cliSetupSchema),
    );
    result.gatewayUrl = setup.gatewayUrl;
    if (!setup.servedGrids.includes(table.id))
      notes.push(
        `${setup.organization.name}'s gateway does not answer ${table.name} questions yet.`,
      );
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
      result.key = { id: created.id, name: created.name, start: created.start };
    }
    try {
      await writeVariables(envFile.absolute, {
        GRIDSAY_URL: variables.GRIDSAY_URL === 'keep' ? undefined : setup.gatewayUrl,
        GRIDSAY_SECRET_KEY: created?.key,
      });
    } catch (error) {
      const reason = error instanceof Error && 'code' in error ? ` (${String(error.code)})` : '';
      const orphan = created
        ? ` The key "${created.name}" was created but not saved: delete it at ${api.site}/app/keys.`
        : '';
      throw new CliError('internal', `Could not write ${envFile.relative}${reason}.${orphan}`);
    }
    result.changed = true;
    const written = [
      created ? `GRIDSAY_SECRET_KEY (${created.start ?? 'sk_gs_'}…)` : null,
      variables.GRIDSAY_URL === 'keep' ? null : 'GRIDSAY_URL',
    ].filter(Boolean);
    printer.say(`Wrote ${written.join(' and ')} to ${envFile.relative}.`);
    if (variables.GRIDSAY_SECRET_KEY === 'replace')
      printer.say(`The key it replaced still works: delete it at ${api.site}/app/keys.`);
  } else {
    printer.say(
      `Kept GRIDSAY_URL and GRIDSAY_SECRET_KEY in ${envFile.relative}; --force replaces them.`,
    );
  }

  for (const file of files) {
    if (file.action !== 'create') continue;
    await mkdir(routeDirectory, { recursive: true });
    await writeFile(path.join(ctx.cwd, file.path), file.content);
    result.changed = true;
  }
  const writtenFiles = files.filter((file) => file.action === 'create');
  if (writtenFiles.length > 0)
    printer.say(`Wrote ${writtenFiles.map((file) => file.path).join(', ')}.`);

  let installed = false;
  if (install) {
    const [command = '', ...args] = install;
    printer.say(`Running ${installText}…`);
    const outcome = await ctx.run(command, args, { cwd: ctx.cwd, timeoutMs: 300_000 });
    if (outcome.code === 0) {
      installed = true;
      result.changed = true;
      result.install = { command: installText, status: 'installed' };
      printer.say(`Installed ${table.package}.`);
    } else if (notPublished(`${outcome.stdout}\n${outcome.stderr}`)) {
      result.install = {
        command: installText,
        status: 'not_published',
        message: `${table.package} is not on npm yet. Everything else is set up; install it when it is published.`,
      };
      printer.say(result.install.message ?? '');
    } else {
      const tail = outcome.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300);
      result.install = {
        command: installText,
        status: 'failed',
        message: `${installText} failed${tail ? `: ${tail}` : ''}. Everything else is set up; run it again yourself.`,
      };
      printer.say(result.install.message ?? '');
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
  printer.say(`Signed in to ${signedIn.organization.name} as ${signedIn.user.email}.`);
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
