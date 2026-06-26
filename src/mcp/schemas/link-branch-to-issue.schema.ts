import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Link Branch to Issue Tool Schema
 * 
 * Schema for link_branch_to_issue MCP tool input validation.
 * Defines required fields for linking code branches to Jira issues.
 */

/**
 * Zod schema for link_branch_to_issue tool input
 */
export const linkBranchToIssueSchema = z.object({
  issue_key: z.string().min(1, 'Issue key is required'),
  repo: z.string().min(1, 'Repository is required'),
  branch: z.string().min(1, 'Branch is required'),
});

export type LinkBranchToIssueInput = z.infer<typeof linkBranchToIssueSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for link_branch_to_issue tool input
 */
export function linkBranchToIssueSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      issue_key: {
        type: 'string',
        description: 'Jira issue key (e.g., "BMAD-132")',
      },
      repo: {
        type: 'string',
        description: 'Repository identifier (e.g., "backend-api", full URL, or name)',
      },
      branch: {
        type: 'string',
        description: 'Git branch name (e.g., "feature/BMAD-132-reset-password")',
      },
    },
    required: ['issue_key', 'repo', 'branch'],
    description: 'Link a code branch to a Jira issue for traceability',
  };
}
