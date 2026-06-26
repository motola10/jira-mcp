import { z } from 'zod';
import type { JSONSchema } from '@/types/mcp.js';

/**
 * Health Check Tool Schema
 * 
 * Health check tool accepts no input parameters (empty object schema).
 * This tool is used to verify the MCP server is operational.
 */

export const healthCheckSchema = z.object({});

export type HealthCheckInput = z.infer<typeof healthCheckSchema>;

/**
 * Convert Zod schema to JSON Schema for Tool Registry
 * 
 * @returns JSON Schema for health check tool input
 */
export function healthCheckSchemaToJSON(): JSONSchema {
  return {
    type: 'object',
    properties: {},
    required: [],
    description: 'Health check tool accepts no input parameters',
  };
}



