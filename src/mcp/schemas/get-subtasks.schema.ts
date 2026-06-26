import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Get Subtasks Tool Schema
 *
 * Schema for get_subtasks MCP tool input validation.
 * Defines required fields for querying issue relationships (subtasks or epic children).
 * Optional include_standard_fields requests assignee and standard fields (key, type, status, assignee, priority, sprint_id).
 */

/** Minimal subtask item (default when include_standard_fields not set) */
export const getSubtasksItemMinimalSchema = z.object({
  issue_key: z.string(),
  summary: z.string(),
  status: z.string(),
  issue_type: z.string(),
});

/** Standard fields extension (when include_standard_fields is true) */
export const getSubtasksItemStandardFieldsSchema = getSubtasksItemMinimalSchema.extend({
  assignee: z.string().nullable(),
  priority: z.string().nullable().optional(),
  sprint_id: z.number().nullable().optional(),
});

export type GetSubtasksItemMinimal = z.infer<typeof getSubtasksItemMinimalSchema>;
export type GetSubtasksItemStandardFields = z.infer<typeof getSubtasksItemStandardFieldsSchema>;

/**
 * Zod schema for get_subtasks tool input
 */
export const getSubtasksSchema = z.object({
  issue_key: z
    .string()
    .min(1, 'Issue key is required')
    .regex(/^[A-Z]+-\d+$/, 'Issue key must be in format PROJECT-NUMBER (e.g., "BMAD-132")'),
  include_standard_fields: z.boolean().optional(),
});

export type GetSubtasksInput = z.infer<typeof getSubtasksSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 *
 * @returns JSON Schema for get_subtasks tool input
 */
export function getSubtasksSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_key: {
        type: 'string',
        description: 'Jira issue key (e.g., "BMAD-132")',
        pattern: '^[A-Z]+-\\d+$',
      },
      include_standard_fields: {
        type: 'boolean',
        description:
          'If true, response includes assignee and optional standard fields (priority, sprint_id). Default false preserves original shape (issue_key, summary, status, issue_type only).',
      },
    },
    required: ['issue_key'],
    description: 'Query issue relationships (subtasks of stories, stories in epics)',
  };
}
