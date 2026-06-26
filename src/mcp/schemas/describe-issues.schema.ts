import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/** Batch size limit (epic risk mitigation) */
export const DESCRIBE_ISSUES_BATCH_LIMIT = 50;

const issueKeyRegex = /^[A-Z]+-\d+$/;

/**
 * Describe Issues Tool Schema
 *
 * Schema for describe_issues MCP tool input validation.
 * Accepts multiple issue keys and returns batch results keyed by issue_key.
 * Read-only; no event logging, no idempotency.
 */
export const describeIssuesSchema = z.object({
  issue_keys: z
    .array(z.string().regex(issueKeyRegex, 'Each issue key must match pattern PROJ-123'))
    .min(1, 'At least one issue key is required')
    .max(
      DESCRIBE_ISSUES_BATCH_LIMIT,
      `At most ${DESCRIBE_ISSUES_BATCH_LIMIT} issue keys are allowed per request`
    ),
});

export type DescribeIssuesInput = z.infer<typeof describeIssuesSchema>;

/**
 * Normalized issue shape (same as describe_issue single-issue response).
 * Missing keys may be omitted or present with error.
 */
export const describeIssuesItemSchema = z.union([
  z.object({
    issue_key: z.string(),
    issue_type: z.string(),
    summary: z.string(),
    description: z.string().optional(),
    status: z.string(),
    assignee: z.string().optional(),
    priority: z.string().optional(),
    sprint: z
      .object({
        id: z.number(),
        name: z.string(),
      })
      .optional(),
    sprint_id: z.number().nullable(),
    labels: z.array(z.string()),
    linked_branches: z.array(z.string()),
  }),
  z.object({
    error: z.object({
      code: z.string(),
      message: z.string(),
    }),
  }),
]);

export type DescribeIssuesItem = z.infer<typeof describeIssuesItemSchema>;

/**
 * Output: object keyed by issue_key, value = normalized issue or error object
 */
export type DescribeIssuesOutput = Record<string, DescribeIssuesItem>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 *
 * @returns JSON Schema for describe_issues tool input
 */
export function describeIssuesSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_keys: {
        type: 'array',
        description: 'Array of Jira issue keys to describe. Returns one result per key (normalized issue data or error).',
        items: { type: 'string', pattern: issueKeyRegex.source },
        minItems: 1,
        maxItems: DESCRIBE_ISSUES_BATCH_LIMIT,
      },
    },
    required: ['issue_keys'],
    description:
      'Describe multiple Jira issues in one call. Returns an object keyed by issue_key with normalized issue data or error per key. Read-only; partial results on 404/403. Max 50 keys per request.',
  };
}
