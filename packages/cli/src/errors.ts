import { z } from 'zod';
import type { ErrorOutput } from './output-schema';

/** Every error code the tool prints in JSON mode, with its exit code. Stable: agents branch on them. */
export const EXIT_CODES = {
  internal: 1,
  usage: 2,
  no_project: 2,
  choice_required: 2,
  confirmation_required: 2,
  unsafe_path: 2,
  not_signed_in: 3,
  unauthorized: 3,
  denied: 4,
  expired: 5,
  invalid_code: 5,
  forbidden: 6,
  env_not_ignored: 7,
  git_unavailable: 7,
  network: 8,
  rate_limited: 8,
  api_unavailable: 8,
  invalid_response: 8,
  timeout: 10,
} as const;

export const errorCodeSchema = z.enum(
  Object.keys(EXIT_CODES) as [keyof typeof EXIT_CODES, ...(keyof typeof EXIT_CODES)[]],
);
export type CliErrorCode = z.infer<typeof errorCodeSchema>;

/** What a failure carries besides its sentence; outside text only under `external`. */
export type ErrorExtra = Pick<ErrorOutput, 'retryAfter' | 'pending' | 'external'>;

/**
 * A failure with a sentence a person can act on, written by the tool itself. Never put a secret
 * in it, nor text from the server: that goes in `extra.external`, bounded.
 */
export class CliError extends Error {
  readonly code: CliErrorCode;
  readonly extra: ErrorExtra;
  /** The server answered with success, but the answer could not be used. */
  readonly answeredOk: boolean;

  constructor(
    code: CliErrorCode,
    message: string,
    extra: ErrorExtra = {},
    options: { answeredOk?: boolean } = {},
  ) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.extra = extra;
    this.answeredOk = options.answeredOk ?? false;
  }

  get exitCode(): number {
    return EXIT_CODES[this.code];
  }
}
