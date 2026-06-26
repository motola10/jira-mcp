import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Create Issue Tool Schema
 * 
 * Schema for create_issue MCP tool input validation.
 * Defines required and optional fields for creating Jira issues.
 */

/**
 * Zod schema for create_issue tool input
 */
export const createIssueSchema = z.object({
  issue_type: z.string().min(1, 'Issue type is required'),
  project_key: z.string().min(1, 'Project key is required'),
  summary: z.string().min(1, 'Summary is required'),
  description: z.string().optional(),
  epic_key: z.string().optional(),
  parent_key: z.string().regex(/^[A-Z]+-\d+$/, 'Parent key must be in format PROJECT-123').optional(),
  assignee_id: z.string().optional().describe(
    'Assignee account ID (e.g., "557058:abc123def456"). Required format for Jira API. Use search_user tool to find account IDs by email or name.'
  ),
  priority: z.string().optional(),
  labels: z.array(z.string()).optional(),
  sprint_id: z.number().int().positive().optional(),
  correlation_id: z.string().optional(),
}).refine(
  (data) => {
    // If issue_type is "Sub-task" or "Subtask", parent_key is required
    const isSubtask = data.issue_type === 'Sub-task' || data.issue_type === 'Subtask';
    if (isSubtask && !data.parent_key) {
      return false;
    }
    return true;
  },
  {
    message: 'parent_key is required when issue_type is "Sub-task" or "Subtask"',
    path: ['parent_key'],
  }
);

export type CreateIssueInput = z.infer<typeof createIssueSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for create_issue tool input
 */
export function createIssueSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_type: {
        type: 'string',
        description: 'Type of issue to create (e.g., "Story", "Task", "Bug", "Epic")',
      },
      project_key: {
        type: 'string',
        description: 'Project key (e.g., "BMAD")',
      },
      summary: {
        type: 'string',
        description: 'Issue summary/title',
      },
      description: {
        type: 'string',
        description: 'Issue description (optional)',
      },
      epic_key: {
        type: 'string',
        description: 'Epic key to link issue to (optional)',
      },
      parent_key: {
        type: 'string',
        description: 'Parent issue key for subtasks (required for Sub-task/Subtask issue types, optional otherwise). Format: PROJECT-123',
        pattern: '^[A-Z]+-\\d+$',
      },
      assignee_id: {
        type: 'string',
        description: 'Assignee account ID (e.g., "557058:abc123def456"). Required format for Jira API. Use search_user tool to find account IDs by email or name. (optional)',
      },
      priority: {
        type: 'string',
        description: 'Issue priority (e.g., "High", "Medium", "Low") (optional)',
      },
      labels: {
        type: 'array',
        items: {
          type: 'string',
        },
        description: 'Issue labels (optional)',
      },
      sprint_id: {
        type: 'number',
        description: 'Sprint ID to assign issue to (optional). If not provided, issue is placed in backlog.',
      },
      correlation_id: {
        type: 'string',
        description: 'Correlation ID for idempotency (optional)',
      },
    },
    required: ['issue_type', 'project_key', 'summary'],
    description: 'Create a new Jira issue (Epic, Story, Task, or Bug)',
  };
}
