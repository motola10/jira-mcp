import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Search User Tool Schema
 * 
 * Schema for search_user MCP tool input validation.
 * Defines required and optional fields for searching Jira users.
 */

/**
 * Zod schema for search_user tool input
 */
export const searchUserSchema = z.object({
  query: z.string().min(1, 'Query is required and must be a non-empty string'),
  max_results: z.number().int().min(1).max(50).optional().default(10),
});

export type SearchUserInput = z.infer<typeof searchUserSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for search_user tool input
 */
export function searchUserSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Email address or display name to search for (e.g., "user@example.com" or "John Doe")',
        minLength: 1,
      },
      max_results: {
        type: 'number',
        description: 'Maximum number of results to return (default: 10, max: 50)',
        minimum: 1,
        maximum: 50,
        default: 10,
      },
    },
    required: ['query'],
    description: 'Search for Jira users by email address or display name',
  };
}
