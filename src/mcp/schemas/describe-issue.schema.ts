import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Describe Issue Tool Schema
 * 
 * Schema for describe_issue MCP tool input validation.
 * Defines required field for retrieving Jira issue details.
 */

/**
 * Zod schema for describe_issue tool input
 */
export const describeIssueSchema = z.object({
  issue_key: z.string().min(1, 'Issue key is required').regex(/^[A-Z]+-\d+$/, 'Issue key must match pattern PROJ-123'),
});

export type DescribeIssueInput = z.infer<typeof describeIssueSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for describe_issue tool input
 */
export function describeIssueSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_key: {
        type: 'string',
        description: 'Jira issue key (e.g., "BMAD-132")',
        pattern: '^[A-Z]+-\\d+$',
      },
    },
    required: ['issue_key'],
    description: 'Retrieve complete issue details from Jira',
  };
}
