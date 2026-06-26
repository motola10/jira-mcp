import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Update Issue Tool Schema
 * 
 * Schema for update_issue MCP tool input validation.
 * Defines required and optional fields for updating Jira issues.
 */

/**
 * Zod schema for update_issue tool input
 */
export const updateIssueSchema = z.object({
  issue_key: z.string().min(1, 'Issue key is required').regex(/^[A-Z]+-\d+$/, 'Issue key must be in format PROJECT-123'),
  summary: z.string().min(1).optional(),
  description: z.string().optional(),
  priority: z.string().optional(),
  labels: z.array(z.string()).optional(),
  assignee: z.string().optional().describe(
    'Updated assignee. Accepts account ID (recommended, e.g., "557058:abc123def456"), email address (e.g., "user@example.com"), or display name (e.g., "John Doe"). Email and name are converted to account ID internally. Use search_user tool to find account IDs. Jira API only supports account ID format.'
  ),
  epic_key: z.string().regex(/^[A-Z]+-\d+$/, 'Epic key must be in format PROJECT-123').optional().nullable(),
  parent_key: z.string().regex(/^[A-Z]+-\d+$/, 'Parent key must be in format PROJECT-123').optional().nullable(),
  sprint_id: z.number().int().positive().optional().nullable(),
  correlation_id: z.string().optional(),
});

export type UpdateIssueInput = z.infer<typeof updateIssueSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for update_issue tool input
 */
export function updateIssueSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_key: {
        type: 'string',
        description: 'Jira issue key to update (e.g., "BMAD-132")',
        pattern: '^[A-Z]+-\\d+$',
      },
      summary: {
        type: 'string',
        description: 'Updated issue summary/title (optional)',
      },
      description: {
        type: 'string',
        description: 'Updated issue description (optional)',
      },
      priority: {
        type: 'string',
        description: 'Updated priority (e.g., "High", "Medium", "Low") (optional)',
      },
      labels: {
        type: 'array',
        items: {
          type: 'string',
        },
        description: 'Updated labels array (replaces existing labels) (optional)',
      },
      assignee: {
        type: 'string',
        description: 'Updated assignee. Accepts account ID (recommended, e.g., "557058:abc123def456"), email address (e.g., "user@example.com"), or display name (e.g., "John Doe"). Email and name are converted to account ID internally. Use search_user tool to find account IDs. Jira API only supports account ID format. (optional)',
      },
      epic_key: {
        type: 'string',
        description: 'Updated epic link (Jira issue key of parent epic) (optional). Set to null to remove epic link.',
        pattern: '^[A-Z]+-\\d+$',
      },
      parent_key: {
        type: 'string',
        description: 'Updated parent issue key (for subtasks) (optional). Set to null to remove parent link.',
        pattern: '^[A-Z]+-\\d+$',
      },
      sprint_id: {
        type: 'number',
        description: 'Updated sprint ID (moves issue to different sprint) (optional). Set to null to move to backlog.',
      },
      correlation_id: {
        type: 'string',
        description: 'Correlation ID for idempotency (optional)',
      },
    },
    required: ['issue_key'],
    description: 'Update existing Jira issue fields (summary, description, priority, labels, assignee, epic_key, parent_key, sprint_id)',
  };
}
