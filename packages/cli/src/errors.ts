import { z } from 'zod';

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

/** A failure with a sentence a person can act on. Never put a secret in `message` or `extra`. */
export class CliError extends Error {
  readonly code: CliErrorCode;
  readonly extra: Record<string, unknown>;

  constructor(code: CliErrorCode, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.extra = extra;
  }

  get exitCode(): number {
    return EXIT_CODES[this.code];
  }
}
