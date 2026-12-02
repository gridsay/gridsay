import type { Context } from './context';
import { CliError } from './errors';
import { quoted } from './external';
import type { ErrorOutput, Output } from './output-schema';

/**
 * Every byte the tool prints goes through here. Secrets the tool holds (the key it creates, the
 * sign-in token, the device code) are registered with `protect` the moment they arrive, and any
 * text containing one is redacted before it is written: a second line of defence behind never
 * passing them to output at all.
 */
export class Printer {
  readonly json: boolean;
  readonly debug: boolean;
  readonly #ctx: Context;
  readonly #secrets = new Set<string>();
  #printedJson = false;

  constructor(ctx: Context, options: { json: boolean; debug: boolean }) {
    this.#ctx = ctx;
    this.json = options.json;
    this.debug = options.debug;
  }

  protect(secret: string) {
    if (secret.length >= 8) this.#secrets.add(secret);
  }

  redact(text: string): string {
    let result = text;
    for (const secret of this.#secrets) result = result.split(secret).join('[redacted]');
    return result;
  }

  /** A line for a person, on stdout. Silent in JSON mode, where stdout holds only the result. */
  say(text = '') {
    if (!this.json) this.#ctx.stdout.write(`${this.redact(text)}\n`);
  }

  /** Outside text for a person, quoted under a label that says where it came from. */
  sayExternal(label: string, value: string) {
    this.say(`  ${label}: ${quoted(value)}`);
  }

  /** A line a person must see in either mode (a warning, a sign-in code), on stderr. */
  notice(text: string) {
    this.#ctx.stderr.write(`${this.redact(text)}\n`);
  }

  /** The command's one JSON object, in JSON mode. */
  result(output: Output) {
    if (!this.json || this.#printedJson) return;
    this.#printedJson = true;
    this.#ctx.stdout.write(`${this.redact(JSON.stringify(output))}\n`);
  }

  /** Reports a failure and returns its exit code. Stack traces only with `--debug`. */
  fail(command: string | null, error: unknown): number {
    const known =
      error instanceof CliError
        ? error
        : new CliError(
            'internal',
            'Something unexpected went wrong. Run again with --debug to see where, and report it at https://github.com/gridsay/gridsay/issues.',
          );
    if (this.debug && error instanceof Error && error.stack)
      this.#ctx.stderr.write(`${this.redact(error.stack)}\n`);
    if (this.json) {
      const output: ErrorOutput = {
        ok: false,
        command,
        code: known.code,
        message: known.message,
        ...known.extra,
      };
      this.result(output);
    } else {
      const lines = [`Error: ${known.message}`];
      const external = known.extra.external;
      if (external?.message)
        lines.push(`  Message from ${external.from}: ${quoted(external.message)}`);
      if (external?.latestRefusal)
        lines.push(`  Reason from ${external.from}: ${quoted(external.latestRefusal.detail)}`);
      this.#ctx.stderr.write(`${this.redact(lines.join('\n'))}\n`);
    }
    return known.exitCode;
  }
}
