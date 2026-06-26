import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

const issueKeyRegex = /^[A-Z]+-\d+$/;

/**
 * Get Subtasks Batch Tool Schema
 *
 * Schema for get_subtasks_batch MCP tool input validation.
 * Accepts multiple parent issue keys and returns all subtasks grouped by parent (no limit).
 */
export const getSubtasksBatchSchema = z.object({
  parent_keys: z
    .array(z.string().regex(issueKeyRegex, 'Each parent key must be in format PROJECT-NUMBER (e.g., "BMAD-132")'))
    .min(1, 'At least one parent key is required'),
  include_standard_fields: z.boolean().optional(),
});

export type GetSubtasksBatchInput = z.infer<typeof getSubtasksBatchSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 *
 * @returns JSON Schema for get_subtasks_batch tool input
 */
export function getSubtasksBatchSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      parent_keys: {
        type: 'array',
        description: 'Array of Jira issue keys (parent issues). Returns all subtasks or epic children grouped by parent (no limit).',
        items: { type: 'string', pattern: issueKeyRegex.source },
        minItems: 1,
      },
      include_standard_fields: {
        type: 'boolean',
        description:
          'If true, each subtask includes assignee and optional standard fields (priority, sprint_id). Default false.',
      },
    },
    required: ['parent_keys'],
    description:
      'Fetch subtasks (or epic children) for multiple parent issues in one call. Returns an object keyed by parent issue key with arrays of subtasks.',
  };
}
