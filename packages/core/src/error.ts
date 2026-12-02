export type GridsayErrorDetails = {
  code?: string;
  status?: number;
  retryAfter?: number;
  detail?: string;
  cause?: unknown;
};

/** What the helpers reject with. `message` is a sentence for the end user; the rest is for you. */
export class GridsayError extends Error {
  override readonly name = 'GridsayError';
  /**
   * The gateway's code, such as `rate_limited`, or one of the helper's own, such as `not_json`
   * (exported as `NOT_JSON_CODE`). Compare codes, never messages: the messages may change.
   */
  readonly code?: string;
  /** The HTTP status, when a response arrived. */
  readonly status?: number;
  /** Seconds to wait before asking again, for a rate limit or a quota. */
  readonly retryAfter?: number;
  /** The gateway's explanation for the developer. Never show it to end users. */
  readonly detail?: string;

  constructor(message: string, details: GridsayErrorDetails = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    if (details.code !== undefined) this.code = details.code;
    if (details.status !== undefined) this.status = details.status;
    if (details.retryAfter !== undefined) this.retryAfter = details.retryAfter;
    if (details.detail !== undefined) this.detail = details.detail;
  }
}
