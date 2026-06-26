/**
 * Re-export event types from schema for convenience
 */
export type { EventOperation, EventStatus } from '@/db/schema/index.js';

/**
 * Event ID type (UUID string)
 */
export type EventId = string;

// Command interface is now in @/core/execution/command.ts
// Re-export for convenience
export type { Command } from '@/core/execution/command.js';

/**
 * Execution result interface
 * 
 * Represents the result of executing a command, including success/failure status
 * and result data or error information.
 */
export interface ExecutionResult {
  /** Whether the execution was successful */
  success: boolean;
  /** Result data (if successful) */
  data?: Record<string, unknown>;
  /** Error information (if failed) */
  error?: {
    code: string;
    message: string;
  };
}
