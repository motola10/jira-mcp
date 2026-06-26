import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Rollback Action Tool Schema
 * 
 * Schema for rollback_action MCP tool input validation.
 * Defines required fields for rolling back a single AI action.
 */

/**
 * Zod schema for rollback_action tool input
 */
export const rollbackActionSchema = z.object({
  action_id: z.string().uuid('action_id must be a valid UUID'),
});

export type RollbackActionInput = z.infer<typeof rollbackActionSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for rollback_action tool input
 */
export function rollbackActionSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      action_id: {
        type: 'string',
        format: 'uuid',
        description: 'Event ID (UUID) of the action to rollback',
      },
    },
    required: ['action_id'],
    description: 'Rollback a single AI action by event ID',
  };
}
