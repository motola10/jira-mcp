import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Assign to Sprint Tool Schema
 * 
 * Schema for assign_to_sprint MCP tool input validation.
 * Defines required and optional fields for assigning Jira issues to active sprints.
 */

/**
 * Zod schema for assign_to_sprint tool input
 */
export const assignToSprintSchema = z.object({
  issue_key: z.string().min(1, 'Issue key is required').regex(/^[A-Z]+-\d+$/, 'Issue key must match pattern PROJ-123'),
  sprint_id: z.string().min(1, 'Sprint ID is required').regex(/^\d+$/, 'Sprint ID must be a numeric string'),
  correlation_id: z.string().optional(),
});

export type AssignToSprintInput = z.infer<typeof assignToSprintSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for assign_to_sprint tool input
 */
export function assignToSprintSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_key: {
        type: 'string',
        description: 'Jira issue key to assign to sprint (e.g., "BMAD-132")',
        pattern: '^[A-Z]+-\\d+$',
      },
      sprint_id: {
        type: 'string',
        description: 'Sprint ID (numeric string, e.g., "12345")',
        pattern: '^\\d+$',
      },
      correlation_id: {
        type: 'string',
        description: 'Correlation ID for idempotency (optional)',
      },
    },
    required: ['issue_key', 'sprint_id'],
    description: 'Assign a Jira issue to an active sprint. The tool validates that the sprint exists and is active before assignment.',
  };
}
