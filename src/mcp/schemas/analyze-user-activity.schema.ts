import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Analyze User Activity Tool Schema
 * 
 * Schema for analyze_user_activity MCP tool input validation.
 * Defines required fields for analyzing a user's assigned work.
 */

/**
 * Zod schema for analyze_user_activity tool input
 */
export const analyzeUserActivitySchema = z.object({
  user_id: z
    .string()
    .min(1, 'User ID is required')
    .describe('Jira user account ID or username (e.g., "dev_123" or "557058:abc123def456")'),
});

export type AnalyzeUserActivityInput = z.infer<typeof analyzeUserActivitySchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for analyze_user_activity tool input
 */
export function analyzeUserActivitySchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      user_id: {
        type: 'string',
        description: 'Jira user account ID or username (e.g., "dev_123" or "557058:abc123def456")',
        minLength: 1,
      },
    },
    required: ['user_id'],
    description: 'Analyze a user\'s assigned work using workflow-derived categories',
  };
}
