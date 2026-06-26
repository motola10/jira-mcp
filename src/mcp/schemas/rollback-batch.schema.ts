import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Rollback Batch Tool Schema
 * 
 * Schema for rollback_batch MCP tool input validation.
 * Defines required fields for rolling back multiple AI actions within a time range.
 */

/**
 * Zod schema for rollback_batch tool input
 */
export const rollbackBatchSchema = z.object({
  from: z.string().datetime('from must be a valid ISO 8601 datetime string'),
  to: z.string().datetime('to must be a valid ISO 8601 datetime string'),
});

export type RollbackBatchInput = z.infer<typeof rollbackBatchSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for rollback_batch tool input
 */
export function rollbackBatchSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      from: {
        type: 'string',
        format: 'date-time',
        description: 'Start of time range (ISO 8601 datetime string, inclusive)',
      },
      to: {
        type: 'string',
        format: 'date-time',
        description: 'End of time range (ISO 8601 datetime string, inclusive)',
      },
    },
    required: ['from', 'to'],
    description: 'Rollback multiple AI actions within a time range',
  };
}
