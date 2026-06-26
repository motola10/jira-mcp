import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Delete Issue Tool Schema
 * 
 * Schema for delete_issue MCP tool input validation.
 * Defines required field for deleting or archiving Jira issues.
 */

/**
 * Zod schema for delete_issue tool input
 */
export const deleteIssueSchema = z.object({
  issue_key: z.string().min(1, 'Issue key is required').regex(/^[A-Z]+-\d+$/, 'Issue key must match pattern PROJ-123'),
  correlation_id: z.string().optional(),
});

export type DeleteIssueInput = z.infer<typeof deleteIssueSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for delete_issue tool input
 */
export function deleteIssueSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_key: {
        type: 'string',
        description: 'Jira issue key to delete or archive (e.g., "BMAD-132")',
        pattern: '^[A-Z]+-\\d+$',
      },
      correlation_id: {
        type: 'string',
        description: 'Correlation ID for idempotency (optional)',
      },
    },
    required: ['issue_key'],
    description: 'Delete or archive a Jira issue. Behavior depends on Jira configuration (delete vs archive).',
  };
}
