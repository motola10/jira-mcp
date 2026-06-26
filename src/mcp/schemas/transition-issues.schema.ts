import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/** Batch size limit (epic risk mitigation) */
export const TRANSITION_ISSUES_BATCH_LIMIT = 50;

const issueKeyRegex = /^[A-Z]+-\d+$/;

/**
 * Transition Issues Tool Schema
 *
 * Schema for transition_issues MCP tool input validation.
 * Accepts multiple issue keys and target_status; optional correlation_id for idempotency.
 * Mutating: uses event logging (PRE/POST) and idempotency when correlation_id provided.
 */
export const transitionIssuesSchema = z.object({
  issue_keys: z
    .array(z.string().regex(issueKeyRegex, 'Each issue key must match pattern PROJ-123'))
    .min(1, 'At least one issue key is required')
    .max(
      TRANSITION_ISSUES_BATCH_LIMIT,
      `At most ${TRANSITION_ISSUES_BATCH_LIMIT} issue keys are allowed per request`
    ),
  target_status: z.string().min(1, 'Target status is required'),
  correlation_id: z.string().optional(),
});

export type TransitionIssuesInput = z.infer<typeof transitionIssuesSchema>;

/**
 * Per-issue result: success (with optional status for after_state) or error
 */
export const transitionIssuesResultItemSchema = z.union([
  z.object({
    transitioned: z.literal(true),
    status: z.string().optional(), // present in after_state for rollback
  }),
  z.object({
    error: z.object({
      code: z.string(),
      message: z.string(),
    }),
  }),
]);

export type TransitionIssuesResultItem = z.infer<typeof transitionIssuesResultItemSchema>;

/**
 * Output: results keyed by issue_key; partial success allowed (some transitioned, some failed)
 */
export type TransitionIssuesOutput = {
  results: Record<string, TransitionIssuesResultItem>;
};

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 *
 * @returns JSON Schema for transition_issues tool input
 */
export function transitionIssuesSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_keys: {
        type: 'array',
        description: 'Array of Jira issue keys to transition to the same target status.',
        items: { type: 'string', pattern: issueKeyRegex.source },
        minItems: 1,
        maxItems: TRANSITION_ISSUES_BATCH_LIMIT,
      },
      target_status: {
        type: 'string',
        description: 'Human-readable target status name (e.g., "In Progress", "Done").',
      },
      correlation_id: {
        type: 'string',
        description: 'Optional correlation ID for idempotency. When provided, duplicate requests return cached result.',
      },
    },
    required: ['issue_keys', 'target_status'],
    description:
      'Transition multiple Jira issues to the same target status in one call. Returns batch results (succeeded/failed per issue). Uses event logging and optional idempotency. Max 50 keys per request.',
  };
}
