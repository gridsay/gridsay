import { accessSync, constants, existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { isInside } from './paths';

// The programs the tool starts (git, the browser opener) are found by the tool itself: never in
// the project or its repository, where a committed `node_modules/.bin/git` or `git.cmd` would
// otherwise be run, and never through a shell.

/** The real path, with the case the file system stores (macOS paths are case-insensitive). */
const real = (target: string) => realpathSync.native(target);

/**
 * The folders a command run in `cwd` must not take programs from: the folder itself and every
 * folder above it that holds a `.git` or a `package.json`, a project or repository someone else
 * may have written.
 */
export function untrustedRoots(cwd: string): string[] {
  const start = real(cwd);
  const roots = [start];
  for (let current = start; path.dirname(current) !== current; current = path.dirname(current)) {
    const parent = path.dirname(current);
    if (existsSync(path.join(parent, '.git')) || existsSync(path.join(parent, 'package.json')))
      roots.push(parent);
  }
  return roots;
}

/**
 * A program from PATH: only absolute entries whose real path is outside `untrusted` and has no
 * `node_modules` folder in it (npx and package scripts put every parent's node_modules/.bin on
 * PATH). Returns the path as found on PATH, so a shim that decides by its own name still works;
 * the real path is used only to decide trust. Null when none qualifies.
 */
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
  const trusted = (target: string) =>
    !untrusted.some((root) => isInside(root, target)) &&
    !target.split(/[\\/]/).includes('node_modules');
  for (const entry of (value ?? '').split(windows ? ';' : ':')) {
    if (!entry || !paths.isAbsolute(entry)) continue;
    try {
      if (!trusted(real(entry))) continue;
      const file = paths.join(entry, windows ? `${name}.exe` : name);
      const target = real(file);
      if (!trusted(target) || !statSync(target).isFile()) continue;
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
    ...(windows ? ['SYSTEMROOT', 'COMSPEC', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH'] : []),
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
