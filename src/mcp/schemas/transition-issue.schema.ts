import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Transition Issue Tool Schema
 * 
 * Schema for transition_issue MCP tool input validation.
 * Defines required and optional fields for transitioning Jira issues through workflow states.
 */

/**
 * Zod schema for transition_issue tool input
 */
export const transitionIssueSchema = z.object({
  issue_key: z.string().min(1, 'Issue key is required').regex(/^[A-Z]+-\d+$/, 'Issue key must match pattern PROJ-123'),
  target_status: z.string().min(1, 'Target status is required'),
  correlation_id: z.string().optional(),
});

export type TransitionIssueInput = z.infer<typeof transitionIssueSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for transition_issue tool input
 */
export function transitionIssueSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_key: {
        type: 'string',
        description: 'Jira issue key to transition (e.g., "BMAD-132")',
        pattern: '^[A-Z]+-\\d+$',
      },
      target_status: {
        type: 'string',
        description: 'Human-readable target status name (e.g., "In Progress", "Done")',
      },
      correlation_id: {
        type: 'string',
        description: 'Correlation ID for idempotency (optional)',
      },
    },
    required: ['issue_key', 'target_status'],
    description: 'Transition a Jira issue through workflow states using human-readable status names. The tool resolves the status name to the appropriate Jira transition ID and executes the transition.',
  };
}
