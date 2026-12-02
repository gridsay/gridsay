import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { chmod, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from '../errors';
import { isInside, toPosix } from '../paths';

export const VARIABLES = ['GRIDSAY_URL', 'GRIDSAY_SECRET_KEY'] as const;
export type Variable = (typeof VARIABLES)[number];

/** Values that only hold the place of a real one, as in the examples' .env.example. */
const PLACEHOLDERS = new Set(['', 'your-secret-key', '""', "''"]);

const lineOf = (name: string) => new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=(.*)$`);

/** The env file, resolved inside the project; refuses a path or link that leads out of it. */
export function resolveEnvFile(root: string, requested: string | undefined) {
  const relative = requested ?? '.env.local';
  const absolute = path.resolve(root, relative);
  const outside = () =>
    new CliError(
      'unsafe_path',
      `${relative} is outside this project. Pass an --env-file inside ${root}.`,
    );
  if (!isInside(root, absolute) || absolute === root) throw outside();
  if (existsSync(absolute)) {
    if (
      lstatSync(absolute).isSymbolicLink() &&
      !isInside(realpathSync(root), realpathSync(absolute))
    )
      throw outside();
    if (!lstatSync(absolute).isFile() && !lstatSync(absolute).isSymbolicLink())
      throw new CliError('unsafe_path', `${relative} is not a file.`);
  }
  if (!existsSync(path.dirname(absolute)))
    throw new CliError('unsafe_path', `The folder for ${relative} does not exist.`);
  return { absolute, relative: toPosix(path.relative(root, absolute)) };
}

/** Which of the variables already hold a real value. Never returns the values. */
export async function readVariables(file: string): Promise<Record<Variable, boolean>> {
  const text = existsSync(file) ? await readFile(file, 'utf8') : '';
  const lines = text.split(/\r?\n/);
  const isSet = (name: Variable) =>
    lines.some((line) => {
      const match = line.match(lineOf(name));
      return match !== null && !PLACEHOLDERS.has((match[1] ?? '').trim());
    });
  return { GRIDSAY_URL: isSet('GRIDSAY_URL'), GRIDSAY_SECRET_KEY: isSet('GRIDSAY_SECRET_KEY') };
}

/**
 * Sets the variables in the env file: replaces a variable's line where it is, else appends it.
 * Writes through a temporary file, so a failure leaves the old file whole; a new file is 0600.
 */
export async function writeVariables(file: string, values: Partial<Record<Variable, string>>) {
  const exists = existsSync(file);
  const text = exists ? await readFile(file, 'utf8') : '';
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/);
  const appended: string[] = [];
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const index = lines.findIndex((line) => lineOf(name).test(line));
    if (index >= 0) lines[index] = `${name}=${value}`;
    else appended.push(`${name}=${value}`);
  }
  if (appended.length > 0) {
    if (lines.length > 0 && lines.at(-1)?.trim() !== '') lines.push('');
    lines.push('# Gridsay, written by gridsay init. Server only: never commit this file.');
    lines.push(...appended);
  }
  const target = exists ? realpathSync(file) : file;
  const mode = exists ? (await stat(target)).mode & 0o777 : 0o600;
  const temporary = `${target}.gridsay-${process.pid}.tmp`;
  await writeFile(temporary, `${lines.join(newline)}${newline}`, { mode });
  await chmod(temporary, mode);
  await rename(temporary, target);
}
