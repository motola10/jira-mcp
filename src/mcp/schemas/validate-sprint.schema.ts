import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Validate Sprint Tool Schema
 * 
 * Schema for validate_sprint MCP tool input validation.
 * Defines required fields for validating sprint readiness and health.
 */

/**
 * Zod schema for validate_sprint tool input
 */
export const validateSprintSchema = z.object({
  sprint_id: z.string().min(1, 'Sprint ID is required').regex(/^\d+$/, 'Sprint ID must be a numeric string'),
});

export type ValidateSprintInput = z.infer<typeof validateSprintSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for validate_sprint tool input
 */
export function validateSprintSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      sprint_id: {
        type: 'string',
        description: 'Sprint ID (numeric string, e.g., "12345")',
        pattern: '^\\d+$',
      },
    },
    required: ['sprint_id'],
    description: 'Validate sprint readiness and health. Returns status and issues that need attention.',
  };
}