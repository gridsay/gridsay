import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { enclosingRoots, isInside } from './paths';

// The programs the tool starts (git, the browser opener) are found by the tool itself: never in
// the project or its repository, where a committed `node_modules/.bin/git` or `git.cmd` would
// otherwise be run, and never through a shell.

/** The folders a command run in `cwd` must not take programs from. */
export function untrustedRoots(cwd: string): string[] {
  return [realpathSync(cwd), ...enclosingRoots(cwd)];
}

/** A program by full real path, from absolute PATH entries outside `untrusted`; null if none. */
export function findProgram(
  name: string,
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
  untrusted: readonly string[],
): string | null {
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const value = Object.entries(env).find(([key]) =>
    (windows ? /^path$/i : /^PATH$/).test(key),
  )?.[1];
  const outside = (target: string) => !untrusted.some((root) => isInside(root, target));
  for (const entry of (value ?? '').split(windows ? ';' : ':')) {
    if (!entry || !paths.isAbsolute(entry)) continue;
    try {
      const directory = realpathSync(entry);
      if (!outside(directory)) continue;
      const file = realpathSync(paths.join(directory, windows ? `${name}.exe` : name));
      if (!outside(file) || !statSync(file).isFile()) continue;
      if (!windows) accessSync(file, constants.X_OK);
      return file;
    } catch {
      // Not there, or not runnable: try the next entry.
    }
  }
  return null;
}

/**
 * The environment a program gets: only what it needs to run. No GIT_* variable can point git
 * elsewhere, and none of the developer's tokens, ours included, reach it.
 */
export function programEnv(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
  extra: readonly string[] = [],
): Record<string, string> {
  const windows = platform === 'win32';
  const names = [
    'PATH',
    'HOME',
    'LANG',
    'TMPDIR',
    ...(windows ? ['SYSTEMROOT', 'COMSPEC'] : []),
    ...extra,
  ];
  const allowed = (key: string) => {
    const name = windows ? key.toUpperCase() : key;
    return names.includes(name) || name.startsWith('LC_');
  };
  return Object.fromEntries(
    Object.entries(env).flatMap(([key, value]) =>
      value !== undefined && allowed(key) ? [[key, value]] : [],
    ),
  );
}

/** The browser opener by full path, so the project folder is never searched for it. */
export function opener(
  platform: NodeJS.Platform,
  url: string,
  env: Record<string, string | undefined>,
  untrusted: readonly string[] = [],
): [string, string[]] | null {
  if (platform === 'darwin') return ['/usr/bin/open', [url]];
  if (platform === 'win32') {
    const systemRoot =
      Object.entries(env).find(([key]) => key.toUpperCase() === 'SYSTEMROOT')?.[1] ?? 'C:\\Windows';
    return [
      path.win32.join(systemRoot, 'System32', 'rundll32.exe'),
      ['url.dll,FileProtocolHandler', url],
    ];
  }
  const xdgOpen = findProgram('xdg-open', env, platform, untrusted);
  return xdgOpen ? [xdgOpen, [url]] : null;
}
