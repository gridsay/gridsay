import { randomBytes } from 'node:crypto';
import { constants, existsSync, lstatSync, realpathSync } from 'node:fs';
import { chmod, mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from './errors';
import { isInside, toPosix } from './paths';

// Every file the tool writes goes through here. A destination is checked by its real path and
// its parents' real paths, must not be a symbolic link, and is written without following one.

export type Destination = {
  /** The path as the tool names it, inside the project. */
  absolute: string;
  /** The same file through real parent folders: what is written, and what git is asked about. */
  real: string;
  /** `real`, relative to the real root, with forward slashes. */
  relative: string;
  exists: boolean;
};

const unsafe = (message: string) => new CliError('unsafe_path', message);

/** The nearest folder of `target` (itself or a parent) that exists. */
function existingAncestor(target: string): string {
  let directory = target;
  while (!existsSync(directory) && path.dirname(directory) !== directory)
    directory = path.dirname(directory);
  return directory;
}

/** The real path `target` would have once its missing folders are created. */
export function realPathOf(target: string): string {
  const ancestor = existingAncestor(target);
  return path.join(realpathSync(ancestor), path.relative(ancestor, target));
}

/**
 * Checks a destination inside `root` (a real path): its real parent folders must be inside the
 * root, and the destination itself must not be a symbolic link or anything but a file.
 */
export function destination(root: string, relative: string): Destination {
  const absolute = path.resolve(root, relative);
  const name = toPosix(path.relative(root, absolute));
  if (!isInside(root, absolute) || absolute === root)
    throw unsafe(`${name} is outside this project.`);
  const realParent = realPathOf(path.dirname(absolute));
  if (!isInside(root, realParent))
    throw unsafe(`${name} leads outside this project through a symbolic link.`);
  const real = path.join(realParent, path.basename(absolute));
  let exists = false;
  try {
    const stat = lstatSync(real);
    if (stat.isSymbolicLink())
      throw unsafe(`${name} is a symbolic link. init does not write through links; remove it.`);
    if (!stat.isFile()) throw unsafe(`${name} is not a file.`);
    exists = true;
  } catch (error) {
    if (error instanceof CliError) throw error;
  }
  return { absolute, real, relative: toPosix(path.relative(root, real)), exists };
}

/** Creates the destination's folders, then checks again that they did not lead out. */
async function makeParents(root: string, target: Destination) {
  await mkdir(path.dirname(target.real), { recursive: true });
  if (!isInside(root, realpathSync(path.dirname(target.real))))
    throw unsafe(`${target.relative} leads outside this project through a symbolic link.`);
}

/**
 * Replaces a file holding a secret: written to a new temporary file with an unpredictable name,
 * created exclusively and readable only by the user, then renamed over the destination. A rename
 * replaces a link rather than following it.
 */
export async function writePrivateFile(root: string, target: Destination, content: string) {
  await makeParents(root, target);
  const temporary = path.join(
    path.dirname(target.real),
    `.${path.basename(target.real)}.${randomBytes(8).toString('hex')}.tmp`,
  );
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(content);
    await handle.chmod(0o600);
  } catch (error) {
    await handle.close();
    await rm(temporary, { force: true });
    throw error;
  }
  await handle.close();
  try {
    await rename(temporary, target.real);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Creates a file that must not exist yet. False when something appeared there meanwhile. */
export async function createNewFile(root: string, target: Destination, content: string) {
  await makeParents(root, target);
  try {
    const handle = await open(target.real, 'wx', 0o644);
    await handle.writeFile(content);
    await handle.close();
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false;
    throw error;
  }
}

/** Appends to a file, or creates it, without following a link at its name. */
export async function appendToFile(root: string, target: Destination, text: string) {
  await makeParents(root, target);
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const handle = await open(
    target.real,
    constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | noFollow,
    0o644,
  );
  try {
    await handle.writeFile(text);
  } finally {
    await handle.close();
  }
}

/** Makes an existing file readable only by the user; returns its old mode if it changed. */
export async function makePrivate(file: string): Promise<number | null> {
  const mode = lstatSync(file).mode & 0o777;
  if (mode === 0o600) return null;
  await chmod(file, 0o600);
  return mode;
}
