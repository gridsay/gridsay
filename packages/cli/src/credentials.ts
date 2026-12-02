import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Context } from './context';
import { cliAuthorizationSchema, cliTokenSchema } from './contract/cli-auth';
import { CliError } from './errors';
import { isInside } from './paths';
import { realPathOf, writePrivateFile } from './safe-fs';

// The sign-in token, kept between commands in one file only the user can read, outside every
// project: $XDG_CONFIG_HOME/gridsay (default ~/.config/gridsay), or %APPDATA%\gridsay on Windows.

const sessionSchema = z.object({
  token: cliTokenSchema,
  expiresAt: z.iso.datetime(),
  organization: z.object({ id: z.string(), name: z.string() }),
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
});
export type StoredSession = z.infer<typeof sessionSchema>;

/** A sign-in started and not yet approved, so `login --continue` can wait on it. */
const pendingSchema = cliAuthorizationSchema;
export type PendingSignIn = z.infer<typeof pendingSchema>;

const fileSchema = z.object({
  version: z.literal(1),
  sites: z.record(
    z.string(),
    z.object({ session: sessionSchema.optional(), pending: pendingSchema.optional() }),
  ),
});
type CredentialsFile = z.infer<typeof fileSchema>;
type SiteEntry = CredentialsFile['sites'][string];

export function credentialsPath(ctx: Context): string {
  if (ctx.platform === 'win32') {
    const base = ctx.env.APPDATA || path.win32.join(ctx.homedir, 'AppData', 'Roaming');
    return path.win32.join(base, 'gridsay', 'credentials.json');
  }
  const base = ctx.env.XDG_CONFIG_HOME || path.join(ctx.homedir, '.config');
  return path.join(base, 'gridsay', 'credentials.json');
}

/** The project and the git repository the command runs in, by real path. */
function enclosingRoots(cwd: string): string[] {
  const roots = new Set<string>();
  let project = false;
  let repository = false;
  for (let directory = realpathSync(cwd); ; directory = path.dirname(directory)) {
    if (!project && existsSync(path.join(directory, 'package.json'))) {
      project = true;
      roots.add(directory);
    }
    if (!repository && existsSync(path.join(directory, '.git'))) {
      repository = true;
      roots.add(directory);
    }
    if (path.dirname(directory) === directory) return [...roots];
  }
}

export function createCredentialStore(ctx: Context, site: string) {
  const file = credentialsPath(ctx);
  const roots = enclosingRoots(ctx.cwd);
  // Checked by real path, before every write too: a link could lead the folder into a repository.
  const guard = () => {
    const real = realPathOf(file);
    if (roots.some((root) => isInside(root, real)))
      throw new CliError(
        'unsafe_path',
        `The sign-in would be saved in ${path.dirname(real)}, inside this project or its git repository, where it could be committed. Set XDG_CONFIG_HOME to a folder outside it.`,
      );
    return real;
  };
  guard();

  async function load(): Promise<CredentialsFile> {
    const text = await readFile(file, 'utf8').catch(() => undefined);
    if (text === undefined) return { version: 1, sites: {} };
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    const parsed = fileSchema.safeParse(json);
    // An unreadable file holds nothing usable; the next save replaces it.
    return parsed.success ? parsed.data : { version: 1, sites: {} };
  }

  async function save(update: (entry: SiteEntry) => SiteEntry) {
    const data = await load();
    const entry = update(data.sites[site] ?? {});
    if (entry.session || entry.pending) data.sites[site] = entry;
    else delete data.sites[site];
    if (Object.keys(data.sites).length === 0) {
      await rm(file, { force: true });
      return;
    }
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const real = guard();
    const directory = path.dirname(real);
    await writePrivateFile(
      directory,
      { absolute: file, real, relative: path.basename(real), exists: existsSync(real) },
      `${JSON.stringify(data, null, 2)}\n`,
    );
  }

  return {
    file,
    async read(): Promise<SiteEntry> {
      return (await load()).sites[site] ?? {};
    },
    saveSession: (session: StoredSession) => save(() => ({ session })),
    savePending: (pending: PendingSignIn) => save((entry) => ({ ...entry, pending })),
    clearPending: () => save(({ session }) => ({ session })),
    clearSession: () => save(({ pending }) => ({ pending })),
  };
}

export type CredentialStore = ReturnType<typeof createCredentialStore>;
