import { z } from 'zod';

// The parts of the Gridsay API's shared schemas that the command-line endpoints use.

export const errorCodeSchema = z.enum([
  'invalid_request',
  'invalid_api_key',
  'origin_not_allowed',
  'unauthorized',
  'unauthenticated_user',
  'forbidden',
  'not_found',
  'rate_limited',
  'quota_exceeded',
  'billing_limit_exceeded',
  'query_not_understood',
  'context_too_large',
  'upstream_unavailable',
  'internal_error',
  'version_conflict',
  'action_refused',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** Every error body from the API. */
export const errorResponseSchema = z.object({
  ok: z.literal(false),
  message: z.string(),
  detail: z.string().optional(),
  code: errorCodeSchema,
  statusCode: z.number().int(),
  /** Seconds until a rate limit or quota frees up. */
  retryAfter: z.number().int().optional(),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

/** Secret keys stay on the customer's server; publishable keys ship in the browser. */
export const apiKeyTypeSchema = z.enum(['secret', 'publishable']);
export type ApiKeyType = z.infer<typeof apiKeyTypeSchema>;

export const API_KEY_PREFIX: Record<ApiKeyType, string> = {
  secret: 'sk_gs_',
  publishable: 'pk_gs_',
};

/** A key's tier: one answering tier, or `auto`, which chooses a tier for each question. */
export const keyTierSchema = z.enum(['fast', 'standard', 'max', 'auto']);
export type KeyTier = z.infer<typeof keyTierSchema>;

/** The highest tier a key set to `auto` may answer on. */
export const autoCeilingSchema = z.enum(['standard', 'max']);

export const gridLibrarySchema = z.enum(['mui-x', 'tanstack-table', 'ag-grid']);
export type GridLibrary = z.infer<typeof gridLibrarySchema>;

/** Why questions are being refused: the latest refusal and what to change. */
export const consoleRefusalSchema = z.object({
  status: z.number().int(),
  code: errorCodeSchema,
  createdAt: z.iso.datetime(),
  detail: z.string(),
});
export type ConsoleRefusal = z.infer<typeof consoleRefusalSchema>;
