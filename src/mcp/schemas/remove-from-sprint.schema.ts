import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Remove from Sprint Tool Schema
 * 
 * Schema for remove_from_sprint MCP tool input validation.
 * Defines required and optional fields for removing Jira issues from sprints and returning them to backlog.
 */

/**
 * Zod schema for remove_from_sprint tool input
 */
export const removeFromSprintSchema = z.object({
  issue_key: z.string().min(1, 'Issue key is required').regex(/^[A-Z]+-\d+$/, 'Issue key must match pattern PROJ-123'),
  correlation_id: z.string().optional(),
});

export type RemoveFromSprintInput = z.infer<typeof removeFromSprintSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for remove_from_sprint tool input
 */
export function removeFromSprintSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_key: {
        type: 'string',
        description: 'Jira issue key to remove from sprint (e.g., "BMAD-132")',
        pattern: '^[A-Z]+-\\d+$',
      },
      correlation_id: {
        type: 'string',
        description: 'Correlation ID for idempotency (optional)',
      },
    },
    required: ['issue_key'],
    description: 'Remove a Jira issue from its current sprint and return it to the backlog. If the issue is already in the backlog, the operation returns success (idempotent behavior).',
  };
}
