import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * List AI Actions Tool Schema
 * 
 * Schema for list_ai_actions MCP tool input validation.
 * Defines optional filters for querying the audit trail.
 */

/**
 * Zod schema for list_ai_actions tool input
 */
export const listAiActionsSchema = z
  .object({
    filters: z
      .object({
        issue_key: z.string().optional(),
        from: z.string().datetime('from must be a valid ISO 8601 datetime string').optional(),
        to: z.string().datetime('to must be a valid ISO 8601 datetime string').optional(),
      })
      .refine(
        (data) => {
          // If both from and to are provided, validate that from is before to
          if (data.from && data.to) {
            const fromDate = new Date(data.from);
            const toDate = new Date(data.to);
            return fromDate < toDate;
          }
          return true;
        },
        {
          message: "If both 'from' and 'to' are provided, 'from' must be before 'to'",
        }
      )
      .optional(),
  })
  .default({});

export type ListAiActionsInput = z.infer<typeof listAiActionsSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for list_ai_actions tool input
 */
export function listAiActionsSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {
      filters: {
        type: 'object',
        properties: {
          issue_key: {
            type: 'string',
            description: 'Filter actions by Jira issue key (e.g., "BMAD-132")',
          },
          from: {
            type: 'string',
            format: 'date-time',
            description: 'Start of time range (ISO 8601 datetime string, inclusive). If not provided, queries all events.',
          },
          to: {
            type: 'string',
            format: 'date-time',
            description: 'End of time range (ISO 8601 datetime string, inclusive). If not provided, queries all events.',
          },
        },
        description: 'Optional filters for querying actions',
      },
    },
    description: 'Query the audit trail to review what actions were executed and when',
  };
}
