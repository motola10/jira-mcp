import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Get Sprint Tool Schema
 *
 * Schema for get_sprint MCP tool input validation.
 * Accepts either sprint_id (direct lookup) or sprint_name + board_id (resolve by name on the board).
 * Exactly one of (sprint_id) or (sprint_name + board_id) must be provided.
 *
 * sprint_id type: number or numeric string (^\d+$), aligned with list_issues (number) and
 * validate_sprint (string ^\d+$) for consistency across sprint-related tools.
 */

const sprintIdSchema = z.union([
  z.number().int().positive(),
  z.string().min(1).regex(/^\d+$/, 'Sprint ID must be a numeric string'),
]);

export const getSprintSchema = z
  .object({
    sprint_id: sprintIdSchema.optional(),
    sprint_name: z.string().min(1, 'Sprint name is required when resolving by name').optional(),
    board_id: z.number().int().positive('board_id must be a positive integer').optional(),
  })
  .refine(
    (data) => {
      const byId = data.sprint_id != null;
      const byName = data.sprint_name != null && data.board_id != null;
      return (byId && !data.sprint_name && data.board_id == null) || (byName && data.sprint_id == null);
    },
    { message: 'Provide exactly one of: sprint_id, or (sprint_name + board_id). When using sprint_name, board_id is required.' }
  );

export type GetSprintInput = z.infer<typeof getSprintSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 *
 * @returns JSON Schema for get_sprint tool input
 */
export function getSprintSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      sprint_id: {
        type: 'number',
        description: 'Sprint ID for direct lookup (integer or numeric string accepted at runtime). Use this OR (sprint_name + board_id).',
      },
      sprint_name: {
        type: 'string',
        description: 'Sprint name for lookup on the board. Requires board_id. Exact match (case-sensitive).',
      },
      board_id: {
        type: 'number',
        description: 'Board ID (required when using sprint_name to scope the search).',
      },
    },
    description:
      'Get sprint metadata by ID or by name. Provide either sprint_id, or both sprint_name and board_id. Returns sprint_id, name, state, start_date, end_date, goal, origin_board_id, complete_date (when closed). Burn-down and velocity are omitted (per Jira API availability).',
  };
}
