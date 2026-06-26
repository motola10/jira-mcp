import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * List Subtasks Tool Schema
 *
 * Schema for list_subtasks MCP tool input validation.
 * Defines required project_key and optional filters (sprint_id, status, assignee_id, parent_key).
 * No limit or pagination: returns the full result set in one response (better for AI/MCP).
 */

/**
 * Zod schema for list_subtasks tool input
 */
export const listSubtasksSchema = z.object({
  project_key: z
    .string()
    .min(1, 'Project key is required')
    .regex(/^[A-Z][A-Z0-9]*$/, 'Project key must be uppercase letters and numbers (e.g., "BMAD")'),
  sprint_id: z.number().int().positive().optional(),
  status: z.string().optional(),
  assignee_id: z.string().optional(),
  parent_key: z
    .string()
    .regex(/^[A-Z]+-\d+$/, 'Parent key must be in format PROJECT-NUMBER (e.g., "BMAD-132")')
    .optional(),
  filter_parent_by_status: z.boolean().optional().default(true),
});

export type ListSubtasksInput = z.infer<typeof listSubtasksSchema>;

/**
 * Standard subtask summary (same set as list_issues / get_subtasks with include_standard_fields)
 */
export const listSubtasksItemSchema = z.object({
  issue_key: z.string(),
  issue_type: z.string(),
  status: z.string(),
  assignee: z.string().nullable(),
  priority: z.string().nullable(),
  sprint_id: z.number().nullable(),
  summary: z.string(),
});

export type ListSubtasksItem = z.infer<typeof listSubtasksItemSchema>;

/**
 * List subtasks response shape (full result set: total === subtasks.length)
 */
export const listSubtasksResponseSchema = z.object({
  subtasks: z.array(listSubtasksItemSchema),
  total: z.number(),
});

export type ListSubtasksResponse = z.infer<typeof listSubtasksResponseSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 *
 * @returns JSON Schema for list_subtasks tool input
 */
export function listSubtasksSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      project_key: {
        type: 'string',
        description: 'Jira project key (e.g., "BMAD"). Required to scope which project\'s subtasks are queried.',
        pattern: '^[A-Z][A-Z0-9]*$',
      },
      sprint_id: {
        type: 'number',
        description: 'Filter by sprint ID (e.g., 35).',
      },
      status: {
        type: 'string',
        description: 'Filter by status name (e.g., "In Progress", "Done").',
      },
      assignee_id: {
        type: 'string',
        description: 'Filter by assignee Jira account ID (e.g., "557058:abc123def456").',
      },
      parent_key: {
        type: 'string',
        description: 'Filter by single parent issue key (e.g., "BMAD-132"). Returns only subtasks of this parent.',
        pattern: '^[A-Z]+-\\d+$',
      },
      filter_parent_by_status: {
        type: 'boolean',
        description:
          'When using sprint_id + status: if true (default), only parents in that status are included (e.g. "To Do" subtasks = subtasks of parents also in To Do). If false, all parents in the sprint are included (all subtasks in that status for the sprint).',
        default: true,
      },
    },
    required: ['project_key'],
    description:
      'List subtasks in a project with optional filters (sprint, status, assignee, parent). Returns full result set (no limit/pagination) with standard field set per subtask and total.',
  };
}
