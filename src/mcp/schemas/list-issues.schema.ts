import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * List Issues Tool Schema
 * 
 * Schema for list_issues MCP tool input validation.
 * Defines required and optional fields for querying Jira issues with filters.
 */

/**
 * Zod schema for list_issues tool input
 */
export const listIssuesSchema = z.object({
  project_key: z
    .string()
    .min(1, 'Project key is required')
    .regex(/^[A-Z][A-Z0-9]*$/, 'Project key must be uppercase letters and numbers (e.g., "BMAD")'),
  issue_types: z.array(z.string()).optional(),
  sprint_id: z.string().optional(),
  backlog_only: z.boolean().optional(),
  assignee_id: z.string().optional(),
  status: z.string().optional(),
});

export type ListIssuesInput = z.infer<typeof listIssuesSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for list_issues tool input
 */
export function listIssuesSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      project_key: {
        type: 'string',
        description: 'Jira project key (e.g., "BMAD")',
        pattern: '^[A-Z][A-Z0-9]*$',
      },
      issue_types: {
        type: 'array',
        description: 'Filter by issue types (e.g., ["Story", "Task"])',
        items: {
          type: 'string',
        },
      },
      sprint_id: {
        type: 'string',
        description: 'Filter by sprint ID (e.g., "12345")',
      },
      backlog_only: {
        type: 'boolean',
        description: 'If true, return only issues not in any sprint (backlog only)',
      },
      assignee_id: {
        type: 'string',
        description: 'Filter by assignee account ID (e.g., "dev_123")',
      },
      status: {
        type: 'string',
        description: 'Filter by status name (e.g., "In Progress")',
      },
    },
    required: ['project_key'],
    description: 'Query and discover Jira issues using filters',
  };
}
